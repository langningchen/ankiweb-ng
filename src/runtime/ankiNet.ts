// anki_net import module for the Anki wasm core: a synchronous HTTP bridge used by
// the official SyncService. In a Web Worker it is backed by synchronous XMLHttpRequest;
// in Node/tests an injectable netHandler can be supplied (default: transport failure).
//
// Wire formats (little-endian):
//   request  = u32 url_len, url, u32 method_len, method,
//              u32 n_headers, [u32 klen, k, u32 vlen, v]*, u32 body_len, body
//   response = i32 status, u32 n_headers, [u32 klen, k, u32 vlen, v]*,
//              u32 body_len, body                       (success, return 0)
//   failure  = UTF-8 error text                      (transport error, return 1)
//   out_ptr  = 3 x u32: [resp_ptr, resp_len, flag] where flag 0=response, 1=error text
// Response buffers are allocated with the wasm anki_alloc export and must be freed
// by the guest through anki_net.http_release(ptr, len).
import { AnkiError } from './errors.ts';

export interface AnkiHttpRequest {
  url: string;
  method: string;
  headers: Array<[string, string]>;
  body: Uint8Array;
}

export interface AnkiHttpResponse {
  status: number;
  headers: Array<[string, string]>;
  body: Uint8Array;
}

/** Synchronous HTTP handler: returns an HTTP response or throws on transport failure. */
export type AnkiNetHandler = (request: AnkiHttpRequest) => AnkiHttpResponse;

export interface AnkiNetImports {
  http_request(req_ptr: number, req_len: number, out_ptr: number): number;
  http_release(ptr: number, len: number): void;
}

export interface AnkiNetHost {
  /** Current wasm linear memory bytes (may be a fresh view after memory growth). */
  readMemory(): Uint8Array;
  /** Calls the wasm anki_alloc export. */
  alloc(length: number): number;
  /** Copies bytes into wasm memory at ptr (refreshing the memory view). */
  writeMemory(ptr: number, bytes: Uint8Array): void;
  /** Calls the wasm anki_free export. */
  free(ptr: number, length: number): void;
  httpRequest(request: AnkiHttpRequest): AnkiHttpResponse;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function writeU32(dv: DataView, off: number, value: number): number {
  dv.setUint32(off, value >>> 0, true);
  return off + 4;
}

/** Returns an error message when the URL is not an absolute http(s) URL, else null. */
export function validateHttpUrl(rawUrl: string): string | null {
  if (!rawUrl) return 'empty URL';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return 'invalid URL: ' + rawUrl.slice(0, 200);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'unsupported URL scheme "' + parsed.protocol + '" (only http/https are allowed)';
  }
  return null;
}

export function decodeHttpRequest(bytes: Uint8Array): AnkiHttpRequest {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  const remaining = () => bytes.byteLength - off;
  const takeU32 = (): number => {
    if (remaining() < 4) throw new Error('truncated request (expected u32 at offset ' + off + ')');
    const v = dv.getUint32(off, true);
    off += 4;
    return v;
  };
  const takeBytes = (len: number): Uint8Array => {
    if (len > remaining()) throw new Error('truncated request (need ' + len + ' bytes at offset ' + off + ', have ' + remaining() + ')');
    const out = bytes.slice(off, off + len);
    off += len;
    return out;
  };
  const takeString = (): string => {
    const len = takeU32();
    return decoder.decode(takeBytes(len));
  };
  const url = takeString();
  const method = takeString();
  const headerCount = takeU32();
  if (headerCount > 4096) throw new Error('too many request headers: ' + headerCount);
  const headers: Array<[string, string]> = [];
  for (let i = 0; i < headerCount; i++) {
    const name = takeString();
    const value = takeString();
    headers.push([name, value]);
  }
  const bodyLen = takeU32();
  const body = takeBytes(bodyLen);
  return { url, method, headers, body };
}

export function encodeHttpRequest(request: AnkiHttpRequest): Uint8Array {
  const enc = (s: string) => encoder.encode(s);
  const url = enc(request.url);
  const method = enc(request.method);
  const headerBytes = request.headers.map(([k, v]) => [enc(k), enc(v)] as [Uint8Array, Uint8Array]);
  let size = 4 + url.length + 4 + method.length + 4 + 4 + request.body.length;
  for (const [k, v] of headerBytes) size += 4 + k.length + 4 + v.length;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let off = 0;
  off = writeU32(dv, off, url.length); out.set(url, off); off += url.length;
  off = writeU32(dv, off, method.length); out.set(method, off); off += method.length;
  off = writeU32(dv, off, headerBytes.length);
  for (const [k, v] of headerBytes) {
    off = writeU32(dv, off, k.length); out.set(k, off); off += k.length;
    off = writeU32(dv, off, v.length); out.set(v, off); off += v.length;
  }
  off = writeU32(dv, off, request.body.length); out.set(request.body, off);
  return out;
}

export function encodeHttpResponse(response: AnkiHttpResponse): Uint8Array {
  const headers = response.headers.map(([k, v]) => [encoder.encode(k), encoder.encode(v)] as [Uint8Array, Uint8Array]);
  let size = 4 + 4 + 4 + response.body.length;
  for (const [k, v] of headers) size += 4 + k.length + 4 + v.length;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let off = 0;
  dv.setInt32(0, response.status | 0, true);
  off = 4;
  off = writeU32(dv, off, headers.length);
  for (const [k, v] of headers) {
    off = writeU32(dv, off, k.length); out.set(k, off); off += k.length;
    off = writeU32(dv, off, v.length); out.set(v, off); off += v.length;
  }
  off = writeU32(dv, off, response.body.length);
  out.set(response.body, off);
  return out;
}

export function decodeHttpResponse(bytes: Uint8Array): AnkiHttpResponse {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 8) throw new Error('truncated response');
  let off = 0;
  const status = dv.getInt32(0, true);
  off = 4;
  const remaining = () => bytes.byteLength - off;
  const takeU32 = (): number => {
    if (remaining() < 4) throw new Error('truncated response');
    const v = dv.getUint32(off, true);
    off += 4;
    return v;
  };
  const takeBytes = (len: number): Uint8Array => {
    if (len > remaining()) throw new Error('truncated response');
    const out = bytes.slice(off, off + len);
    off += len;
    return out;
  };
  const headerCount = takeU32();
  const headers: Array<[string, string]> = [];
  for (let i = 0; i < headerCount; i++) {
    const name = decoder.decode(takeBytes(takeU32()));
    const value = decoder.decode(takeBytes(takeU32()));
    headers.push([name, value]);
  }
  const body = takeBytes(takeU32());
  return { status, headers, body };
}

/** Parses the raw `getAllResponseHeaders()` text into [name, value] pairs. */
export function parseRawHeaders(raw: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (name) out.push([name, value]);
  }
  return out;
}

export interface XhrLike {
  open(method: string, url: string, async: boolean): void;
  setRequestHeader(name: string, value: string): void;
  send(body?: unknown): void;
  abort(): void;
  getAllResponseHeaders(): string;
  status: number;
  statusText?: string;
  response?: unknown;
  responseType?: string;
  withCredentials?: boolean;
  timeout?: number;
}

export interface SyncXhrHandlerOptions {
  /** Override the XMLHttpRequest constructor (for tests). */
  XMLHttpRequestImpl?: new () => XhrLike;
}

/**
 * Creates a synchronous HTTP handler backed by XMLHttpRequest. Must be used inside
 * a Web Worker (sync XHR is only allowed there without blocking the UI thread).
 * Connects with withCredentials=false; only http/https URLs are allowed.
 */
export function createSyncXhrHandler(options: SyncXhrHandlerOptions = {}): AnkiNetHandler {
  return (request: AnkiHttpRequest): AnkiHttpResponse => {
    const XhrCtor = options.XMLHttpRequestImpl ?? (globalThis as { XMLHttpRequest?: new () => XhrLike }).XMLHttpRequest;
    if (!XhrCtor) throw new Error('sync HTTP is not available in this environment');
    const urlError = validateHttpUrl(request.url);
    if (urlError) throw new Error(urlError);
    const method = (request.method || 'GET').toUpperCase();
    let xhr: XhrLike;
    try {
      xhr = new XhrCtor();
    } catch (err) {
      throw new Error('Failed to create XMLHttpRequest: ' + messageOf(err));
    }
    try {
      xhr.open(method, request.url, false);
    } catch (err) {
      throw new Error('HTTP ' + method + ' request to ' + request.url + ' failed: ' + messageOf(err));
    }
    try {
      xhr.responseType = 'arraybuffer';
    } catch {
      // Synchronous XHR on the main thread does not allow responseType; body is decoded as text.
    }
    try {
      xhr.withCredentials = false;
    } catch {
      // Ignore: credential mode defaults to no cross-origin credentials.
    }
    for (const [name, value] of request.headers) {
      try {
        xhr.setRequestHeader(name, value);
      } catch {
        // Forbidden or invalid header for XHR: skip it rather than failing the request.
      }
    }
    const body = request.body && request.body.length > 0 ? request.body : null;
    try {
      xhr.send(body);
    } catch (err) {
      throw new Error('HTTP ' + method + ' request to ' + request.url + ' failed: ' + messageOf(err));
    }
    let status = 0;
    try {
      status = xhr.status | 0;
    } catch {
      status = 0;
    }
    if (status === 0) {
      throw new Error('HTTP ' + method + ' request to ' + request.url + ' failed: network error, CORS blocked, or request aborted');
    }
    let responseBody: Uint8Array;
    try {
      const raw = xhr.response;
      if (raw instanceof ArrayBuffer) responseBody = new Uint8Array(raw.slice(0));
      else if (raw instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && raw instanceof SharedArrayBuffer)) responseBody = new Uint8Array(raw as ArrayBuffer).slice();
      else if (ArrayBuffer.isView(raw)) responseBody = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice();
      else if (typeof raw === 'string') responseBody = encoder.encode(raw);
      else responseBody = new Uint8Array(0);
    } catch {
      responseBody = new Uint8Array(0);
    }
    let rawHeaders = '';
    try {
      rawHeaders = xhr.getAllResponseHeaders() || '';
    } catch {
      rawHeaders = '';
    }
    return { status, headers: parseRawHeaders(rawHeaders), body: responseBody };
  };
}

/** Default handler: sync XHR when XMLHttpRequest exists (Worker), else transport failure. */
export function createDefaultNetHandler(): AnkiNetHandler {
  if (typeof XMLHttpRequest !== 'undefined') return createSyncXhrHandler();
  return () => {
    throw new Error('sync HTTP is not available in this environment');
  };
}

/** Builds the wasm `anki_net` import functions over the given host. */
export function createAnkiNetImports(host: AnkiNetHost): AnkiNetImports {
  const writeOut = (outPtr: number, respPtr: number, respLen: number, flag: number): void => {
    const out = new Uint8Array(12);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, respPtr >>> 0, true);
    dv.setUint32(4, respLen >>> 0, true);
    dv.setUint32(8, flag >>> 0, true);
    host.writeMemory(outPtr >>> 0, out);
  };
  const writeBuffer = (bytes: Uint8Array): { ptr: number; len: number } => {
    const len = bytes.length;
    const ptr = host.alloc(len) >>> 0;
    if (len > 0) {
      if (ptr === 0) throw new Error('anki_alloc returned a null pointer');
      host.writeMemory(ptr, bytes);
    }
    return { ptr, len };
  };

  const fail = (outPtr: number, message: string): number => {
    const text = message && message.length > 0 ? message : 'HTTP transport error';
    const bytes = encoder.encode(text);
    const { ptr, len } = writeBuffer(bytes);
    writeOut(outPtr, ptr, len, 1);
    return 1;
  };

  return {
    http_request(reqPtr: number, reqLen: number, outPtr: number): number {
      try {
        const memory = host.readMemory();
        const start = reqPtr >>> 0;
        const length = reqLen >>> 0;
        if (start + length > memory.byteLength) {
          return fail(outPtr, 'invalid anki_net request buffer (out of bounds)');
        }
        const requestBytes = memory.slice(start, start + length);
        let request: AnkiHttpRequest;
        try {
          request = decodeHttpRequest(requestBytes);
        } catch (err) {
          return fail(outPtr, 'invalid anki_net request: ' + messageOf(err));
        }
        const urlError = validateHttpUrl(request.url);
        if (urlError) return fail(outPtr, urlError);
        let response: AnkiHttpResponse;
        try {
          response = host.httpRequest(request);
        } catch (err) {
          return fail(outPtr, messageOf(err));
        }
        if (!response || typeof response.status !== 'number' || !Number.isFinite(response.status)) {
          return fail(outPtr, 'invalid HTTP response from anki_net handler');
        }
        let encoded: Uint8Array;
        try {
          encoded = encodeHttpResponse({ status: response.status | 0, headers: response.headers ?? [], body: response.body ?? new Uint8Array(0) });
        } catch (err) {
          return fail(outPtr, 'failed to encode HTTP response: ' + messageOf(err));
        }
        let written: { ptr: number; len: number };
        try {
          written = writeBuffer(encoded);
        } catch (err) {
          return fail(outPtr, 'failed to allocate HTTP response buffer: ' + messageOf(err));
        }
        writeOut(outPtr, written.ptr, written.len, 0);
        return 0;
      } catch (err) {
        try {
          return fail(outPtr, 'anki_net internal error: ' + messageOf(err));
        } catch {
          return 1;
        }
      }
    },
    http_release(ptr: number, len: number): void {
      try {
        host.free(ptr >>> 0, len >>> 0);
      } catch {
        // Freeing must never trap the guest.
      }
    },
  };
}
