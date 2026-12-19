// Unit tests for the anki_net import module (synchronous HTTP bridge).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAnkiNetImports, createSyncXhrHandler, createDefaultNetHandler, decodeHttpRequest, encodeHttpRequest,
  encodeHttpResponse, decodeHttpResponse, parseRawHeaders, validateHttpUrl,
  type AnkiHttpRequest, type AnkiHttpResponse, type AnkiNetHost, type XhrLike,
} from '../../src/runtime/ankiNet.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

class FakeHost implements AnkiNetHost {
  memory = new Uint8Array(256 * 1024);
  nextAlloc = 4096;
  allocs: Array<{ ptr: number; len: number }> = [];
  freed: Array<[number, number]> = [];
  requests: AnkiHttpRequest[] = [];
  response: AnkiHttpResponse | (() => AnkiHttpResponse) = { status: 200, headers: [], body: new Uint8Array(0) };
  readMemory(): Uint8Array {
    return this.memory;
  }
  alloc(len: number): number {
    const ptr = this.nextAlloc;
    this.nextAlloc += Math.max(len, 1) + ((8 - (len % 8)) % 8);
    this.allocs.push({ ptr, len });
    return ptr;
  }
  writeMemory(ptr: number, bytes: Uint8Array): void {
    this.memory.set(bytes, ptr);
  }
  free(ptr: number, len: number): void {
    this.freed.push([ptr, len]);
  }
  httpRequest(request: AnkiHttpRequest): AnkiHttpResponse {
    this.requests.push(request);
    return typeof this.response === 'function' ? this.response() : this.response;
  }
  readOut(outPtr: number): { ptr: number; len: number; flag: number } {
    const dv = new DataView(this.memory.buffer);
    return { ptr: dv.getUint32(outPtr, true), len: dv.getUint32(outPtr + 4, true), flag: dv.getUint32(outPtr + 8, true) };
  }
}

test('encode/decodeHttpRequest round-trips url, method, headers and body', () => {
  const request: AnkiHttpRequest = {
    url: 'https://example.test/sync/status?x=1',
    method: 'POST',
    headers: [['anki-sync', '{"v":11}'], ['Content-Type', 'application/octet-stream'], ['X-Empty', '']],
    body: new Uint8Array([1, 2, 3, 250, 255]),
  };
  const bytes = encodeHttpRequest(request);
  // Layout check: u32 url_len, url, u32 method_len, method, u32 n_headers, ...
  const dv = new DataView(bytes.buffer);
  assert.equal(dv.getUint32(0, true), request.url.length);
  const decoded = decodeHttpRequest(bytes);
  assert.deepEqual(decoded, request);
  // UTF-8 multi-byte url/header values.
  const utf8 = encodeHttpRequest({ url: 'http://127.0.0.1:8081/t/中文/', method: 'GET', headers: [['X-名', '值']], body: new Uint8Array(0) });
  const decodedUtf8 = decodeHttpRequest(utf8);
  assert.equal(decodedUtf8.url, 'http://127.0.0.1:8081/t/中文/');
  assert.deepEqual(decodedUtf8.headers, [['X-名', '值']]);
});

test('decodeHttpRequest rejects truncated or absurd buffers', () => {
  const good = encodeHttpRequest({ url: 'http://a.test/', method: 'GET', headers: [], body: new Uint8Array(0) });
  for (const cut of [0, 2, 4, 6, good.length - 1]) {
    assert.throws(() => decodeHttpRequest(good.slice(0, cut)), /truncated|expected u32/);
  }
  const hugeHeaderCount = new Uint8Array(4 * 4);
  const dv = new DataView(hugeHeaderCount.buffer);
  dv.setUint32(0, 0, true); // url_len 0
  dv.setUint32(4, 0, true); // method_len 0
  dv.setUint32(8, 99_999, true); // n_headers
  dv.setUint32(12, 0, true);
  assert.throws(() => decodeHttpRequest(hugeHeaderCount), /too many request headers/);
});

test('encode/decodeHttpResponse preserves status, headers and binary body', () => {
  const response: AnkiHttpResponse = {
    status: 418,
    headers: [['Content-Type', 'application/octet-stream'], ['Anki-Original-Size', '12345']],
    body: new Uint8Array([0, 255, 128, 127]),
  };
  const bytes = encodeHttpResponse(response);
  // i32 status little-endian at offset 0.
  assert.equal(new DataView(bytes.buffer).getInt32(0, true), 418);
  assert.deepEqual(decodeHttpResponse(bytes), response);
});

test('parseRawHeaders handles CRLF/LF, colons in values and duplicates', () => {
  const raw = 'Content-Type: application/json\r\nAnki-Original-Size: 42\r\nLocation: http://a.test/x:y\nX-Dup: 1\r\nX-Dup: 2\r\nBadLine\r\n\r\n';
  assert.deepEqual(parseRawHeaders(raw), [
    ['Content-Type', 'application/json'],
    ['Anki-Original-Size', '42'],
    ['Location', 'http://a.test/x:y'],
    ['X-Dup', '1'],
    ['X-Dup', '2'],
  ]);
  assert.deepEqual(parseRawHeaders(''), []);
});

test('validateHttpUrl only allows absolute http/https URLs', () => {
  assert.equal(validateHttpUrl('http://127.0.0.1:8081/t/abc/'), null);
  assert.equal(validateHttpUrl('https://sync.ankiweb.net/'), null);
  assert.match(validateHttpUrl('') ?? '', /empty URL/);
  assert.match(validateHttpUrl('/relative') ?? '', /invalid URL/);
  assert.match(validateHttpUrl('file:///etc/passwd') ?? '', /unsupported URL scheme/);
  assert.match(validateHttpUrl('javascript:alert(1)') ?? '', /unsupported URL scheme/);
  assert.match(validateHttpUrl('ftp://example.test/') ?? '', /unsupported URL scheme/);
});

test('http_request writes the framed response and returns 0', () => {
  const host = new FakeHost();
  const imports = createAnkiNetImports(host);
  const req = encodeHttpRequest({ url: 'http://relay.test/t/x/sync/status', method: 'POST', headers: [['anki-sync', '{}']], body: enc.encode('payload') });
  host.memory.set(req, 1024);
  host.response = { status: 200, headers: [['content-type', 'application/json'], ['anki-original-size', '7']], body: enc.encode('{"ok":1}') };
  const ret = imports.http_request(1024, req.length, 64);
  assert.equal(ret, 0);
  const out = host.readOut(64);
  assert.equal(out.flag, 0);
  assert.ok(out.ptr >= 4096 && out.len > 0);
  assert.equal(host.requests.length, 1);
  assert.deepEqual(host.requests[0], { url: 'http://relay.test/t/x/sync/status', method: 'POST', headers: [['anki-sync', '{}']], body: enc.encode('payload') });
  const raw = host.memory.slice(out.ptr, out.ptr + out.len);
  const decoded = decodeHttpResponse(raw);
  assert.equal(decoded.status, 200);
  assert.deepEqual(decoded.headers, [['content-type', 'application/json'], ['anki-original-size', '7']]);
  assert.equal(dec.decode(decoded.body), '{"ok":1}');
  // Non-2xx HTTP responses are still normal responses (return 0).
  host.response = { status: 403, headers: [], body: enc.encode('denied') };
  assert.equal(imports.http_request(1024, req.length, 64), 0);
  const out2 = host.readOut(64);
  assert.equal(out2.flag, 0);
  assert.equal(decodeHttpResponse(host.memory.slice(out2.ptr, out2.ptr + out2.len)).status, 403);
});

test('http_request reports transport failures as UTF-8 text with flag 1', () => {
  const host = new FakeHost();
  const imports = createAnkiNetImports(host);
  const req = encodeHttpRequest({ url: 'http://relay.test/sync/status', method: 'POST', headers: [], body: new Uint8Array(0) });
  host.memory.set(req, 1024);
  host.response = () => {
    throw new Error('HTTP POST request to http://relay.test/sync/status failed: network error, CORS blocked, or request aborted');
  };
  const ret = imports.http_request(1024, req.length, 64);
  assert.equal(ret, 1);
  const out = host.readOut(64);
  assert.equal(out.flag, 1);
  const text = dec.decode(host.memory.slice(out.ptr, out.ptr + out.len));
  assert.match(text, /network error, CORS blocked/);
  assert.match(text, /relay\.test/);
});

test('http_request rejects unsupported schemes and malformed requests without throwing', () => {
  const host = new FakeHost();
  const imports = createAnkiNetImports(host);
  const ftp = encodeHttpRequest({ url: 'ftp://relay.test/x', method: 'GET', headers: [], body: new Uint8Array(0) });
  host.memory.set(ftp, 1024);
  assert.equal(imports.http_request(1024, ftp.length, 64), 1);
  const out = host.readOut(64);
  assert.equal(out.flag, 1);
  assert.match(dec.decode(host.memory.slice(out.ptr, out.ptr + out.len)), /unsupported URL scheme/);
  assert.equal(host.requests.length, 0, 'handler must not be called for unsupported schemes');
  // Truncated request buffer.
  const bad = new Uint8Array(6);
  host.memory.set(bad, 2048);
  assert.equal(imports.http_request(2048, bad.length, 64), 1);
  assert.match(dec.decode(host.memory.slice(host.readOut(64).ptr, host.readOut(64).ptr + host.readOut(64).len)), /invalid anki_net request/);
  // Out-of-bounds pointer.
  assert.equal(imports.http_request(host.memory.length - 2, 100, 64), 1);
});

test('http_release frees the buffer through the host (and tolerates null)', () => {
  const host = new FakeHost();
  const imports = createAnkiNetImports(host);
  imports.http_release(4096, 128);
  imports.http_release(0, 0);
  assert.deepEqual(host.freed, [[4096, 128], [0, 0]]);
});

class MockXhr implements XhrLike {
  static last: MockXhr | null = null;
  static behavior: {
    throwOnOpen?: Error;
    throwOnSend?: Error;
    throwOnHeader?: string;
    status?: number;
    response?: unknown;
    rawHeaders?: string;
  } = {};
  openArgs: [string, string, boolean] | null = null;
  headers: Array<[string, string]> = [];
  sentBody: unknown = 'NOT_SENT';
  responseType = '';
  withCredentials = true;
  status = 0;
  response: unknown = null;
  rawHeaders = '';
  constructor() {
    MockXhr.last = this;
  }
  open(method: string, url: string, async: boolean): void {
    if (MockXhr.behavior.throwOnOpen) throw MockXhr.behavior.throwOnOpen;
    this.openArgs = [method, url, async];
  }
  setRequestHeader(name: string, value: string): void {
    if (MockXhr.behavior.throwOnHeader === name) throw new Error('Refused to set unsafe header');
    this.headers.push([name, value]);
  }
  send(body?: unknown): void {
    if (MockXhr.behavior.throwOnSend) throw MockXhr.behavior.throwOnSend;
    this.sentBody = body;
    this.status = MockXhr.behavior.status ?? 200;
    this.response = MockXhr.behavior.response ?? new ArrayBuffer(0);
    this.rawHeaders = MockXhr.behavior.rawHeaders ?? '';
  }
  abort(): void {}
  getAllResponseHeaders(): string {
    return this.rawHeaders;
  }
}

test('sync XHR handler performs a synchronous request and decodes headers/body', () => {
  MockXhr.behavior = {
    status: 200,
    throwOnHeader: 'Forbidden',
    response: enc.encode('hello').buffer,
    rawHeaders: 'content-type: application/octet-stream\r\nanki-original-size: 5\r\nlocation: http://relay.test/next\r\n',
  };
  const handler = createSyncXhrHandler({ XMLHttpRequestImpl: MockXhr as unknown as new () => XhrLike });
  const body = new Uint8Array([9, 8, 7]);
  const response = handler({ url: 'http://relay.test/t/abc/sync/status', method: 'post', headers: [['anki-sync', '{}'], ['Content-Type', 'application/octet-stream'], ['Forbidden', 'x']], body });
  const xhr = MockXhr.last!;
  assert.deepEqual(xhr.openArgs, ['POST', 'http://relay.test/t/abc/sync/status', false]);
  assert.equal(xhr.responseType, 'arraybuffer');
  assert.equal(xhr.withCredentials, false);
  assert.deepEqual(xhr.headers, [['anki-sync', '{}'], ['Content-Type', 'application/octet-stream']]);
  assert.equal(xhr.sentBody, body);
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers, [['content-type', 'application/octet-stream'], ['anki-original-size', '5'], ['location', 'http://relay.test/next']]);
  assert.equal(dec.decode(response.body), 'hello');
});

test('sync XHR handler sends no body for empty GET and errors clearly on failures', () => {
  MockXhr.behavior = { status: 200, response: new ArrayBuffer(0), rawHeaders: '' };
  const handler = createSyncXhrHandler({ XMLHttpRequestImpl: MockXhr as unknown as new () => XhrLike });
  handler({ url: 'http://relay.test/health', method: '', headers: [], body: new Uint8Array(0) });
  assert.deepEqual(MockXhr.last!.openArgs, ['GET', 'http://relay.test/health', false]);
  assert.equal(MockXhr.last!.sentBody, null);

  // status 0 (network error / CORS blocked).
  MockXhr.behavior = { status: 0, response: null, rawHeaders: '' };
  assert.throws(() => handler({ url: 'http://relay.test/sync', method: 'POST', headers: [], body: new Uint8Array(1) }), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /HTTP POST request to http:\/\/relay\.test\/sync failed/);
    assert.match(err.message, /network error, CORS blocked/);
    return true;
  });
  // send() throws (CORS/network).
  MockXhr.behavior = { throwOnSend: new Error('Failed to fetch') };
  assert.throws(() => handler({ url: 'http://relay.test/sync', method: 'POST', headers: [], body: new Uint8Array(1) }), /failed: Failed to fetch/);
  // open() throws.
  MockXhr.behavior = { throwOnOpen: new Error('bad url') };
  assert.throws(() => handler({ url: 'http://relay.test/sync', method: 'GET', headers: [], body: new Uint8Array(0) }), /failed: bad url/);
  MockXhr.behavior = {};
});

test('default net handler reports transport failure in Node', () => {
  const handler = createDefaultNetHandler();
  assert.throws(() => handler({ url: 'http://relay.test/', method: 'GET', headers: [], body: new Uint8Array(0) }), /sync HTTP is not available in this environment/);
});
