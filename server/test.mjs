// server/test.mjs — relay 自动化测试（仅使用 Node 内置模块）
//
// 运行：node server/test.mjs
//
// 测试会：
// 1. 启动本地 mock 上游 HTTP 服务（模拟 /sync/hostKey、/sync/meta、/msync/*、308 重定向、二进制响应等）；
// 2. 以子进程方式启动 server/relay.mjs（RELAY_PORT=0 随机端口）；
// 3. 通过真实 HTTP 请求验证转发、CORS、目标选择优先级、错误处理、大小限制、超时等行为。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELAY_SCRIPT = path.join(__dirname, 'relay.mjs');
const FIXTURE_BIN = path.join(__dirname, 'test-fixtures', 'upstream-sync-server', 'bin', 'test-upstream-sync-server');
const HAS_FIXTURE = fs.existsSync(FIXTURE_BIN);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpRequest(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

/** 启动 mock 上游服务；handler(req, res, body, record) 可通过 setHandler 替换。 */
async function startMockUpstream(initialHandler) {
  let handler = initialHandler || defaultHandler;
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const record = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
        finishedAt: Date.now(),
      };
      requests.push(record);
      handler(req, res, body, record);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    setHandler(fn) {
      handler = fn;
    },
    reset() {
      requests.length = 0;
    },
    async close() {
      await new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}

function defaultHandler(req, res, body) {
  const url = new URL(req.url, 'http://upstream.local');
  if (url.pathname === '/sync/meta') {
    const payload = Buffer.from(JSON.stringify({ meta: true, path: url.pathname, query: url.search }));
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-length': String(payload.length),
      'anki-original-size': String(payload.length),
      'access-control-allow-origin': 'http://upstream.invalid',
    });
    res.end(payload);
    return;
  }
  const payload = Buffer.from(JSON.stringify({ ok: true, path: url.pathname, query: url.search }));
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(payload.length) });
  res.end(payload);
}

/** 启动 relay 子进程，返回 baseUrl 与 stop()。 */
async function startRelay(envOverrides = {}) {
  const env = {
    ...process.env,
    RELAY_HOST: '127.0.0.1',
    RELAY_PORT: '0',
    ...envOverrides,
  };
  // 避免继承外部 RELAY_TARGET/白名单影响测试
  for (const key of ['RELAY_TARGET', 'RELAY_ALLOWED_HOSTS', 'RELAY_MAX_BODY_BYTES', 'RELAY_UPSTREAM_TIMEOUT_MS', 'RELAY_INSECURE_TLS']) {
    if (!(key in envOverrides)) delete env[key];
  }
  const child = spawn(process.execPath, [RELAY_SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d.toString()));
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const baseUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`relay did not start in time; stdout=${stdout} stderr=${stderr}`)), 5000);
    const onData = () => {
      const match = stdout.match(/listening on (http:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve(match[1]);
      }
    };
    child.stdout.on('data', onData);
    onData();
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`relay exited early code=${code} signal=${signal} stdout=${stdout} stderr=${stderr}`));
    });
  });
  return {
    baseUrl,
    child,
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      const result = await Promise.race([exited.then(() => 'exited'), sleep(4000).then(() => 'timeout')]);
      if (result === 'timeout') {
        child.kill('SIGKILL');
        await exited;
      }
    },
  };
}

function b64url(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function assertCors(headers) {
  assert.equal(headers['access-control-allow-origin'], '*', 'Access-Control-Allow-Origin');
  assert.equal(headers['access-control-allow-methods'], 'GET, POST, OPTIONS', 'Access-Control-Allow-Methods');
  assert.equal(headers['access-control-max-age'], '600', 'Access-Control-Max-Age');
  assert.equal(
    headers['access-control-expose-headers'],
    'anki-original-size, location, content-type, x-anki-relay-error',
    'Access-Control-Expose-Headers',
  );
  const allowHeaders = headers['access-control-allow-headers'] || '';
  for (const h of ['content-type', 'anki-sync', 'anki-original-size', 'x-anki-target']) {
    assert.ok(allowHeaders.includes(h), `Access-Control-Allow-Headers should include ${h}: ${allowHeaders}`);
  }
}

function assertRelayError(res, status, code) {
  assert.equal(res.status, status, 'relay error HTTP status');
  assertCors(res.headers);
  assert.equal(res.headers['x-anki-relay-error'], code, 'x-anki-relay-error header');
  const json = JSON.parse(res.body.toString('utf8'));
  assert.equal(json.code, code, 'relay error JSON code');
  assert.ok(json.error, 'relay error JSON error');
  return json;
}

test('GET /health 由 relay 自己返回 200 JSON（带 CORS）', async () => {
  const relay = await startRelay();
  try {
    const res = await httpRequest(`${relay.baseUrl}/health`);
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.match(res.headers['content-type'], /application\/json/);
    const json = JSON.parse(res.body.toString('utf8'));
    assert.equal(json.status, 'ok');
    assert.equal(json.service, 'anki-sync-relay');
  } finally {
    await relay.stop();
  }
});

test('/t/<token>/sync/meta 转发：method/path/query/二进制 body/anki-sync 头保留，响应原样，CORS 注入', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    // 二进制 body（含 0x00 与 zstd magic 样式的字节）
    const reqBody = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01, 0xff, 0x7f, 0x80, 0x41, 0x42, 0x00]);
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta?foo=bar&baz=1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'anki-sync': '{"v":"anki,0.1.0","k":"test-hkey","c":"test-client","s":"skey-1"}',
        'anki-original-size': '1234',
        accept: 'application/octet-stream',
        origin: 'http://localhost:5173',
        referer: 'http://localhost:5173/study',
        cookie: 'session=secret-cookie',
        'x-custom-kept': 'yes',
        'content-length': String(reqBody.length),
      },
      body: reqBody,
    });

    // 响应
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.equal(res.headers['content-type'], 'application/json');
    assert.equal(res.headers['anki-original-size'], String(res.body.length));
    // 上游的 CORS 头被替换而不是重复
    assert.equal(res.headers['access-control-allow-origin'], '*');
    const json = JSON.parse(res.body.toString('utf8'));
    assert.equal(json.meta, true);
    assert.equal(json.path, '/sync/meta');
    assert.equal(json.query, '?foo=bar&baz=1');

    // 上游收到的请求
    assert.equal(upstream.requests.length, 1);
    const got = upstream.requests[0];
    assert.equal(got.method, 'POST');
    assert.equal(got.url, '/sync/meta?foo=bar&baz=1');
    assert.deepEqual(got.body, reqBody, '二进制请求体应原样转发');
    assert.equal(got.headers['anki-sync'], '{"v":"anki,0.1.0","k":"test-hkey","c":"test-client","s":"skey-1"}');
    assert.equal(got.headers['content-type'], 'application/octet-stream');
    assert.equal(got.headers['anki-original-size'], '1234');
    assert.equal(got.headers['accept'], 'application/octet-stream');
    assert.equal(got.headers['x-custom-kept'], 'yes');
    // host 重设为上游 host
    assert.equal(got.headers.host, `127.0.0.1:${upstream.port}`);
    // 不转发 origin/referer/cookie/x-anki-target
    assert.equal(got.headers.origin, undefined);
    assert.equal(got.headers.referer, undefined);
    assert.equal(got.headers.cookie, undefined);
    assert.equal(got.headers['x-anki-target'], undefined);
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('响应体二进制原样、GET /msync/begin?query 保留 query 与 GET 方法', async () => {
  const upstream = await startMockUpstream((req, res, body, record) => {
    if (req.url.startsWith('/msync/begin')) {
      const payload = Buffer.from([0x00, 0x01, 0x02, 0xfe, 0xff, 0x10, 0x20]);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(payload.length),
        'anki-original-size': '999',
      });
      res.end(payload);
      return;
    }
    defaultHandler(req, res, body, record);
  });
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/msync/begin?k=hostkey123&v=client-ver`, {
      method: 'GET',
      headers: { 'anki-sync': '{"v":"v","k":"k","c":"c","s":"s"}' },
    });
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.deepEqual(res.body, Buffer.from([0x00, 0x01, 0x02, 0xfe, 0xff, 0x10, 0x20]));
    assert.equal(res.headers['anki-original-size'], '999');
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].method, 'GET');
    assert.equal(upstream.requests[0].url, '/msync/begin?k=hostkey123&v=client-ver');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('OPTIONS 预检返回 204 且不转发上游；非法 target 仍返回 400', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/hostKey`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, anki-sync',
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.body.length, 0);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 0, '预检不应转发上游');

    // 预检也校验 target 合法性
    const bad = await httpRequest(`${relay.baseUrl}/t/%%%/sync/hostKey`, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST' },
    });
    assert.equal(bad.status, 400);
    assertCors(bad.headers);
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('非预检 OPTIONS 作为普通方法转发上游（保留 method）', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, { method: 'OPTIONS' });
    assert.equal(res.status, 200);
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].method, 'OPTIONS');
    assert.equal(upstream.requests[0].url, '/sync/meta');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('X-Anki-Target 请求头选择上游（不转发 x-anki-target 头），路径原样转发', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const res = await httpRequest(`${relay.baseUrl}/sync/meta?from=header`, {
      method: 'POST',
      headers: {
        'x-anki-target': upstream.url,
        'anki-sync': '{"k":"abc"}',
        cookie: 'a=b',
        origin: 'http://localhost:5173',
        'content-type': 'application/octet-stream',
      },
      body: Buffer.from('payload'),
    });
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].method, 'POST');
    assert.equal(upstream.requests[0].url, '/sync/meta?from=header');
    assert.equal(upstream.requests[0].body.toString(), 'payload');
    assert.equal(upstream.requests[0].headers['x-anki-target'], undefined);
    assert.equal(upstream.requests[0].headers.cookie, undefined);
    assert.equal(upstream.requests[0].headers.origin, undefined);
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('RELAY_TARGET 默认上游、优先级（/t/ > X-Anki-Target > RELAY_TARGET）与带路径 target', async () => {
  const upstreamA = await startMockUpstream();
  const upstreamB = await startMockUpstream();
  const relay = await startRelay({ RELAY_TARGET: upstreamA.url });
  try {
    // 仅 RELAY_TARGET
    let res = await httpRequest(`${relay.baseUrl}/sync/meta?via=env`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(upstreamA.requests.length, 1);
    assert.equal(upstreamA.requests[0].url, '/sync/meta?via=env');

    // X-Anki-Target 覆盖 RELAY_TARGET
    res = await httpRequest(`${relay.baseUrl}/sync/meta?via=header`, {
      method: 'POST',
      headers: { 'x-anki-target': upstreamB.url },
    });
    assert.equal(res.status, 200);
    assert.equal(upstreamB.requests.length, 1);
    assert.equal(upstreamB.requests[0].url, '/sync/meta?via=header');

    // /t/ 路径覆盖 X-Anki-Target 与 RELAY_TARGET；target 带路径前缀
    const token = b64url(`${upstreamB.url}/anki`);
    res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta?via=path`, {
      method: 'POST',
      headers: { 'x-anki-target': upstreamA.url },
    });
    assert.equal(res.status, 200);
    assert.equal(upstreamB.requests.length, 2);
    assert.equal(upstreamB.requests[1].url, '/anki/sync/meta?via=path');
    assert.equal(upstreamA.requests.length, 1, '/t/ 路径不应使用 X-Anki-Target');

    // target 末尾带 '/' 也能正确拼接（token 解码为 upstreamA.url + '/'）
    const tokenSlash = b64url(`${upstreamA.url}/`);
    res = await httpRequest(`${relay.baseUrl}/t/${tokenSlash}/sync/meta`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(upstreamA.requests[1].url, '/sync/meta');
  } finally {
    await relay.stop();
    await upstreamA.close();
    await upstreamB.close();
  }
});

test('无效 target / 无 target 返回 400 JSON（带 CORS）', async () => {
  const relay = await startRelay();
  try {
    const cases = [
      '/t/not-base64!!!/sync/meta',
      `/t/${b64url('ftp://example.com')}/sync/meta`,
      `/t/${b64url('not-a-url')}/sync/meta`,
      '/sync/meta',
      '/sync/meta?x=1',
    ];
    for (const p of cases) {
      const res = await httpRequest(`${relay.baseUrl}${p}`, { method: 'POST' });
      assert.equal(res.status, 400, `path ${p} should be 400`);
      assertCors(res.headers);
      assert.match(res.headers['content-type'], /application\/json/);
      const json = JSON.parse(res.body.toString('utf8'));
      assert.ok(typeof json.error === 'string' && json.error.length > 0);
    }

    // 无效 X-Anki-Target
    const res = await httpRequest(`${relay.baseUrl}/sync/meta`, {
      method: 'POST',
      headers: { 'x-anki-target': 'ftp://example.com' },
    });
    assert.equal(res.status, 400);
    assertCors(res.headers);
  } finally {
    await relay.stop();
  }
});

test('RELAY_ALLOWED_HOSTS 白名单：拒绝返回 403，命中返回 200', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay({ RELAY_ALLOWED_HOSTS: 'sync.ankiweb.net' });
  try {
    const token = b64url(upstream.url);
    let res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, { method: 'POST' });
    assert.equal(res.status, 403);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 0);

    res = await httpRequest(`${relay.baseUrl}/sync/meta`, {
      method: 'POST',
      headers: { 'x-anki-target': upstream.url },
    });
    assert.equal(res.status, 403);

    // 白名单允许 host:port 或 hostname
    const relay2 = await startRelay({ RELAY_ALLOWED_HOSTS: `example.com, 127.0.0.1:${upstream.port}` });
    try {
      res = await httpRequest(`${relay2.baseUrl}/t/${token}/sync/meta`, { method: 'POST' });
      assert.equal(res.status, 200);
      assert.equal(upstream.requests.length, 1);
    } finally {
      await relay2.stop();
    }
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('上游 308 重定向改写为同源 relay Location（保留路径与 body，不跟随）', async () => {
  const upstream = await startMockUpstream((req, res) => {
    res.writeHead(308, {
      location: 'https://sync.example.com/new-location',
      'content-type': 'text/plain',
      'content-length': '9',
    });
    res.end('redirect!');
  });
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, { method: 'POST' });
    assert.equal(res.status, 308);
    assert.equal(res.headers.location, `/t/${b64url('https://sync.example.com')}/new-location`);
    assert.equal(res.body.toString(), 'redirect!');
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 1, 'relay 不应自动跟随重定向');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('上游 308 指向新服务器根地址：Location 保留原协议路径，并缓存服务器映射', async () => {
  const upstreamB = await startMockUpstream((req, res) => {
    const body = Buffer.from(JSON.stringify({ ok: true, path: req.url }));
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-length': String(body.length),
      'anki-original-size': String(body.length),
    });
    res.end(body);
  });
  const upstreamA = await startMockUpstream((req, res) => {
    res.writeHead(308, { location: upstreamB.url + '/', 'content-length': '0' });
    res.end();
  });
  const relay = await startRelay();
  try {
    const tokenA = b64url(upstreamA.url);
    const tokenB = b64url(upstreamB.url);
    let res = await httpRequest(`${relay.baseUrl}/t/${tokenA}/sync/meta?v=1`, { method: 'POST', body: 'payload' });
    assert.equal(res.status, 308);
    assert.equal(res.headers.location, `/t/${tokenB}/sync/meta?v=1`);
    assertCors(res.headers);
    assert.equal(upstreamA.requests.length, 1, '第一次请求命中旧服务器');
    assert.equal(upstreamB.requests.length, 0, 'relay 不跟随重定向');

    // 浏览器跟随改写后的同源 Location（POST body 由 308 保留）
    res = await httpRequest(`${relay.baseUrl}${res.headers.location}`, { method: 'POST', body: 'payload' });
    assert.equal(res.status, 200);
    assert.equal(upstreamB.requests.length, 1);
    assert.equal(upstreamB.requests[0].url, '/sync/meta?v=1');

    // 旧目标再次请求时直接命中缓存的 sync26 基址，不再多一次 308 往返
    upstreamA.reset();
    res = await httpRequest(`${relay.baseUrl}/t/${tokenA}/sync/meta?v=2`, { method: 'POST', body: 'payload' });
    assert.equal(res.status, 200);
    assert.equal(upstreamA.requests.length, 0);
    assert.equal(upstreamB.requests.length, 2);
    assert.equal(upstreamB.requests[1].url, '/sync/meta?v=2');
  } finally {
    await relay.stop();
    await upstreamA.close();
    await upstreamB.close();
  }
});

test('上游不可达返回 502 JSON（带 CORS）；上游超时返回 504 JSON（带 CORS）', async () => {
  // 找一个已经关闭的端口
  const tmp = http.createServer();
  await new Promise((resolve) => tmp.listen(0, '127.0.0.1', resolve));
  const closedPort = tmp.address().port;
  await new Promise((resolve) => tmp.close(resolve));

  const relay = await startRelay({ RELAY_UPSTREAM_TIMEOUT_MS: '200' });
  try {
    let res = await httpRequest(`${relay.baseUrl}/t/${b64url(`http://127.0.0.1:${closedPort}`)}/sync/meta`, {
      method: 'POST',
      body: Buffer.from('x'),
    });
    assert.equal(res.status, 502);
    assertCors(res.headers);
    const json = JSON.parse(res.body.toString('utf8'));
    assert.equal(json.error, 'upstream connection failed');
    assert.equal(json.code, 'upstream-unreachable');
    assert.ok(json.detail, '502 detail');
    assert.ok(json.hint, '502 hint');
    assert.equal(res.headers['x-anki-relay-error'], 'upstream-unreachable');
  } finally {
    await relay.stop();
  }

  // 上游接收请求但永不响应 -> 504
  const hanging = http.createServer(() => {
    /* 故意不响应 */
  });
  await new Promise((resolve) => hanging.listen(0, '127.0.0.1', resolve));
  const hangingPort = hanging.address().port;
  const relay2 = await startRelay({ RELAY_UPSTREAM_TIMEOUT_MS: '200' });
  try {
    const res = await httpRequest(`${relay2.baseUrl}/t/${b64url(`http://127.0.0.1:${hangingPort}`)}/sync/meta`, {
      method: 'POST',
      body: Buffer.from('x'),
    });
    assert.equal(res.status, 504);
    assertCors(res.headers);
    const json = JSON.parse(res.body.toString('utf8'));
    assert.equal(json.error, 'upstream timeout');
    assert.equal(json.code, 'upstream-timeout');
    assert.ok(json.detail, '504 detail');
    assert.ok(json.hint, '504 hint');
    assert.equal(res.headers['x-anki-relay-error'], 'upstream-timeout');
  } finally {
    await relay2.stop();
    hanging.closeAllConnections?.();
    await new Promise((resolve) => hanging.close(resolve));
  }
});

test('RELAY_MAX_BODY_BYTES 限制：超限返回 413（带 CORS）', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay({ RELAY_MAX_BODY_BYTES: '1024' });
  try {
    const token = b64url(upstream.url);
    // 带 content-length 超限
    const big = Buffer.alloc(2048, 0x41);
    let res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/upload`, {
      method: 'POST',
      headers: { 'content-length': String(big.length), 'content-type': 'application/octet-stream' },
      body: big,
    });
    assert.equal(res.status, 413);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 0);

    // 小块请求仍可通过
    const small = Buffer.from('ok');
    res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, {
      method: 'POST',
      headers: { 'content-length': String(small.length) },
      body: small,
    });
    assert.equal(res.status, 200);
    assert.equal(upstream.requests.length, 1);
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('relay 日志不包含请求体/凭据/query，仅记录方法、目标 host、路径、状态、耗时、字节数', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const secretBody = 'super-secret-password-body';
    const res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/hostKey?k=secret-hkey-in-query`, {
      method: 'POST',
      headers: { 'anki-sync': '{"k":"secret-hkey-in-header"}' },
      body: Buffer.from(secretBody),
    });
    assert.equal(res.status, 200);
    // 等待日志刷新
    await sleep(50);
    const logs = relay.stdout;
    assert.ok(logs.includes('POST'), '日志应包含方法');
    assert.ok(logs.includes(`127.0.0.1:${upstream.port}`), '日志应包含目标 host');
    assert.ok(logs.includes('/sync/hostKey'), '日志应包含路径');
    assert.ok(logs.includes('-> 200'), '日志应包含状态');
    assert.ok(!logs.includes(secretBody), '日志不应包含请求体');
    assert.ok(!logs.includes('secret-hkey-in-query'), '日志不应包含 query');
    assert.ok(!logs.includes('secret-hkey-in-header'), '日志不应包含 anki-sync 头内容');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('SIGTERM 优雅退出', async () => {
  const relay = await startRelay();
  const exited = new Promise((resolve) => relay.child.once('exit', (code, signal) => resolve({ code, signal })));
  relay.child.kill('SIGTERM');
  const result = await Promise.race([exited, sleep(4000).then(() => 'timeout')]);
  assert.notEqual(result, 'timeout', 'relay 应在 SIGTERM 后及时退出');
  assert.equal(result.code, 0, '应正常退出（exit code 0）');
  assert.ok(relay.stdout.includes('shutting down') || relay.stdout.includes('closed'));
});
// ---------------------------------------------------------------------------
// 以下为真实同步协议端到端测试：relay -> 官方核心 SimpleServer fixture 上游
// fixture 仅测试用，不是产品后端；二进制路径：server/test-fixtures/upstream-sync-server/bin/。
// ---------------------------------------------------------------------------

function waitForFixtureListening(child, getOutput) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`fixture did not start in time: ${getOutput()}`));
    }, 10000);
    const check = () => {
      const match = getOutput().match(/listening on (http:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`fixture exited early code=${code} signal=${signal}: ${getOutput()}`));
    });
  });
}

async function startFixture() {
  if (!HAS_FIXTURE) throw new Error(`fixture binary not found: ${FIXTURE_BIN}`);
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anki-upstream-fixture-'));
  const baseEnv = { ...process.env };
  for (const key of Object.keys(baseEnv)) {
    if (key.startsWith('SYNC_') || key.startsWith('TEST_')) delete baseEnv[key];
  }
  const spawnFixture = async (port) => {
    const env = {
      ...baseEnv,
      TEST_HOST: '127.0.0.1',
      TEST_PORT: String(port),
      TEST_BASE: baseDir,
      TEST_USER1: 'test:test',
      RUST_LOG: 'info',
    };
    const child = spawn(FIXTURE_BIN, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d.toString()));
    child.stderr.on('data', (d) => (output += d.toString()));
    const url = await waitForFixtureListening(child, () => output);
    return { child, url, get output() { return output; } };
  };

  let fixture;
  let usedPort = Number(process.env.TEST_FIXTURE_PORT || 27701);
  try {
    fixture = await spawnFixture(usedPort);
  } catch (err) {
    // 默认端口 27701 被占用时回退到随机端口（仍验证同一 fixture 协议链路）
    if (usedPort === 0) throw err;
    usedPort = 0;
    fixture = await spawnFixture(0);
  }
  return {
    url: fixture.url,
    child: fixture.child,
    baseDir,
    get output() {
      return fixture.output;
    },
    async stop() {
      if (fixture.child.exitCode === null) {
        const exited = new Promise((resolve) => fixture.child.once('exit', resolve));
        fixture.child.kill('SIGTERM');
        const result = await Promise.race([exited.then(() => 'exited'), sleep(3000).then(() => 'timeout')]);
        if (result === 'timeout') {
          fixture.child.kill('SIGKILL');
          await exited;
        }
      }
      fs.rmSync(baseDir, { recursive: true, force: true });
    },
  };
}

test(
  '真实协议端到端：relay -> 官方核心 SimpleServer fixture（/health、zstd 登录、/sync/meta、403 透传）',
  { skip: HAS_FIXTURE ? false : `fixture binary not built (${FIXTURE_BIN})` },
  async () => {
    const fixture = await startFixture();
    const relay = await startRelay();
    try {
      const token = b64url(fixture.url);
      const syncHeader = (key = '') => JSON.stringify({ v: 11, k: key, c: 'relay-test', s: 'relay-test-session' });
      const zstdJson = (obj) => zstdCompressSync(Buffer.from(JSON.stringify(obj)));

      // 1) 经 relay 访问上游 /health（官方路由）-> 200
      let res = await httpRequest(`${relay.baseUrl}/t/${token}/health`);
      assert.equal(res.status, 200);
      assertCors(res.headers);

      // 2) 真实登录：zstd 压缩的 {"u","p"} -> 200，响应为 zstd 压缩的 {"key": "<sha1(user:pass)>"}
      res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/hostKey`, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'anki-sync': syncHeader(),
          origin: 'http://localhost:5173',
          cookie: 'should-not-be-forwarded=1',
        },
        body: zstdJson({ u: 'test', p: 'test' }),
      });
      assert.equal(res.status, 200, `login should succeed: ${res.body.toString('utf8')}`);
      assertCors(res.headers);
      const originalSize = Number(res.headers['anki-original-size']);
      assert.ok(originalSize > 0, '响应应带 anki-original-size（zstd 响应）');
      const loginText = zstdDecompressSync(res.body);
      assert.equal(loginText.length, originalSize);
      const loginJson = JSON.parse(loginText.toString('utf8'));
      const expectedKey = crypto.createHash('sha1').update('test:test').digest('hex');
      assert.equal(loginJson.key, expectedKey, 'host key 应为 sha1(user:pass) 十六进制');

      // 3) 携带 hkey 的协议请求：/sync/meta -> 200，zstd 响应可解压为 SyncMeta JSON
      res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'anki-sync': syncHeader(loginJson.key),
        },
        body: zstdJson({ v: 11, cv: 'relay-test' }),
      });
      assert.equal(res.status, 200, `meta should succeed: ${res.body.toString('utf8')}`);
      assertCors(res.headers);
      const metaJson = JSON.parse(zstdDecompressSync(res.body).toString('utf8'));
      assert.ok(typeof metaJson.usn === 'number', 'SyncMeta 应包含 usn');
      assert.ok(typeof metaJson.mod === 'number', 'SyncMeta 应包含 mod');
      assert.ok(typeof metaJson.ts === 'number', 'SyncMeta 应包含 ts');

      // 4) 无效凭据：上游返回 403，经 relay 原样透传（带 CORS）
      res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/hostKey`, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'anki-sync': syncHeader(),
        },
        body: zstdJson({ u: 'test', p: 'wrong-password' }),
      });
      assert.equal(res.status, 403, '无效凭据应由上游返回 403 并透传');
      assertCors(res.headers);

      // 5) 无效 hkey：上游返回 403，经 relay 原样透传
      res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'anki-sync': syncHeader('not-a-valid-hkey'),
        },
        body: zstdJson({ v: 11, cv: 'relay-test' }),
      });
      assert.equal(res.status, 403, '无效 hkey 应由上游返回 403 并透传');
      assertCors(res.headers);
    } finally {
      await relay.stop();
      await fixture.stop();
    }
  },
);

// ---------------------------------------------------------------------------
// 误报修复：上游不可达 / Cloudflare 边缘错误（1003/1010/520 等）归一为 502 JSON，
// 不把边缘 403 透传成凭据错误；真实目标 403/400 仍原样透传。
// ---------------------------------------------------------------------------

const WORKER_MODULE_URL = pathToFileURL(path.join(__dirname, '..', 'worker', 'index.mjs')).href;

test('真实上游 403/400 原样透传，不标记为 relay 错误（Node relay 不把目标 403 改写成 502）', async () => {
  const upstream = await startMockUpstream((req, res) => {
    if (req.url === '/sync/hostKey') {
      const payload = Buffer.from('403');
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': String(payload.length),
      });
      res.end(payload);
      return;
    }
    if (req.url === '/sync/meta') {
      const payload = Buffer.from('400');
      res.writeHead(400, {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': String(payload.length),
      });
      res.end(payload);
      return;
    }
    const payload = Buffer.from('error code: 1010');
    res.writeHead(403, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(payload.length),
    });
    res.end(payload);
  });
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    let res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/hostKey`, {
      method: 'POST',
      body: Buffer.from('x'),
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers['x-anki-relay-error'], undefined);
    assert.equal(res.body.toString('utf8'), '403');
    assertCors(res.headers);

    res = await httpRequest(`${relay.baseUrl}/t/${token}/sync/meta`, {
      method: 'POST',
      body: Buffer.from('x'),
    });
    assert.equal(res.status, 400);
    assert.equal(res.headers['x-anki-relay-error'], undefined);
    assert.equal(res.body.toString('utf8'), '400');

    // Node relay 直连上游：上游自己的 403 即使 body 含 error code 文本也原样透传（不做 CF 边缘改写）
    res = await httpRequest(`${relay.baseUrl}/t/${token}/edge`, {
      method: 'POST',
      body: Buffer.from('x'),
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers['x-anki-relay-error'], undefined);
    assert.equal(res.body.toString('utf8'), 'error code: 1010');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('Worker 纯函数：裸 IP 检测与 Cloudflare 边缘错误分类', async () => {
  const worker = await import(WORKER_MODULE_URL);
  for (const host of [
    '127.0.0.1',
    '192.0.2.10',
    '192.0.2.10',
    '0.0.0.0',
    '255.255.255.255',
    '::1',
    '[::1]',
    '2001:db8::1',
    '[2001:db8::1]',
  ]) {
    assert.equal(worker.isBareIpHostname(host), true, host + ' should be a bare IP');
  }
  for (const host of ['sync.ankiweb.net', 'example.com', 'localhost', 'my-host.local', '256.1.1.1', '1.2.3', '']) {
    assert.equal(worker.isBareIpHostname(host), false, host + ' should not be a bare IP');
  }

  const headers = (obj = {}) => new Headers(obj);
  const edge = (over = {}) =>
    worker.isCloudflareEdgeErrorResponse({
      status: 403,
      contentType: 'text/plain',
      bodyText: '',
      headers: headers(),
      ...over,
    });
  // Cloudflare 生成的错误
  assert.equal(edge({ bodyText: 'error code: 1010' }), true);
  assert.equal(edge({ bodyText: 'error code: 1003' }), true);
  assert.equal(
    edge({ contentType: 'text/plain; charset=utf-8', bodyText: 'error code: 1010' + String.fromCharCode(10) }),
    true,
  );
  assert.equal(edge({ status: 520, bodyText: 'error code: 520' }), true);
  assert.equal(edge({ status: 522, contentType: 'text/html', bodyText: '<html>origin down</html>' }), true);
  assert.equal(edge({ status: 524 }), true);
  assert.equal(edge({ status: 530 }), true);
  assert.equal(edge({ status: 502, bodyText: 'error code: 502' }), true);
  assert.equal(edge({ headers: headers({ 'cf-mitigated': 'challenge' }) }), true);
  assert.equal(edge({ contentType: 'text/html', bodyText: '<div id="cf-error-details">bad gateway</div>' }), true);
  // 真实目标响应 / 非边缘错误不能误判
  assert.equal(edge({ bodyText: '403' }), false);
  assert.equal(edge({ contentType: 'text/plain; charset=utf-8', bodyText: '400' }), false);
  assert.equal(edge({ contentType: 'application/octet-stream', bodyText: 'error code: 1010' }), false);
  assert.equal(edge({ contentType: 'application/json', bodyText: '{"error":"auth"}' }), false);
  assert.equal(edge({ status: 500, contentType: 'text/html', bodyText: '<h1>nginx 500</h1>' }), false);
  assert.equal(edge({ status: 502, contentType: 'text/html', bodyText: '<h1>Bad Gateway</h1>' }), false);
  assert.equal(edge({ status: 400, contentType: 'text/plain', bodyText: 'error code: 1010' }), false);
  assert.equal(edge({ status: 200, contentType: 'text/plain', bodyText: 'error code: 1010' }), false);
});

test('Worker handler：裸 IP/Cloudflare 边缘错误归一为 502 JSON；真实目标 403/400 透传；502/504/413 统一结构', async () => {
  const worker = await import(WORKER_MODULE_URL);
  const env = {
    RELAY_ALLOWED_HOSTS: '',
    RELAY_MAX_BODY_BYTES: '1024',
    RELAY_UPSTREAM_TIMEOUT_MS: '200',
  };
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const u = new URL(String(url));
    if (u.pathname === '/edge-1010') {
      return new Response('error code: 1010', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (u.pathname === '/edge-520') {
      return new Response('error code: 520', {
        status: 520,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    if (u.pathname === '/real-403') {
      return new Response('403', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': '3' },
      });
    }
    if (u.pathname === '/real-400') {
      return new Response('400', {
        status: 400,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': '3' },
      });
    }
    if (u.hostname === 'old-sync.example.com' && u.pathname === '/sync/meta') {
      return new Response(null, {
        status: 308,
        headers: { location: 'http://sync26.example.com/' },
      });
    }
    if (u.hostname === 'sync26.example.com' && u.pathname === '/sync/meta') {
      return new Response('shard-meta', {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'anki-original-size': '10' },
      });
    }
    if (u.pathname === '/sync/meta') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'anki-original-size': '11',
          'access-control-allow-origin': 'http://upstream.invalid',
          'x-upstream-header': 'kept',
        },
      });
    }
    if (u.pathname === '/slow') {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    }
    if (u.pathname === '/throw') {
      throw new TypeError('Network connection lost.');
    }
    if (u.pathname === '/drain') {
      if (init.body) {
        const reader = init.body.getReader();
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      }
      return new Response('drained', { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    return new Response('ok', { status: 200 });
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const ipToken = b64url('http://192.0.2.10:8080');
    let res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + ipToken + '/health'),
      env,
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-anki-relay-error'), 'raw-ip-unsupported');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.ok(
      String(res.headers.get('access-control-expose-headers')).includes('x-anki-relay-error'),
      'CORS expose x-anki-relay-error',
    );
    let json = await res.json();
    assert.equal(json.code, 'raw-ip-unsupported');
    assert.equal(json.error, 'upstream target is a bare IP address');
    assert.match(json.detail, /192.0.2.10:8080/);
    assert.match(json.hint, /Tunnel/);
    assert.equal(calls.length, 0, 'bare IP must not call fetch');

    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + b64url('http://[2001:db8::1]:8080') + '/health'),
      env,
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-anki-relay-error'), 'raw-ip-unsupported');
    assert.equal(calls.length, 0);

    const domainToken = b64url('http://sync.example.com:8080');
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/edge-1010', {
        headers: { origin: 'https://anki.langningchen.com', cookie: 'a=1', 'x-anki-target': 'http://127.0.0.1:1' },
      }),
      env,
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-anki-relay-error'), 'cloudflare-edge-error');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    json = await res.json();
    assert.equal(json.code, 'cloudflare-edge-error');
    assert.equal(json.error, 'upstream unreachable from Cloudflare edge');
    assert.match(json.detail, /403/);
    assert.match(json.detail, /error code: 1010/);
    assert.match(json.hint, /Tunnel/);
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.url, 'http://sync.example.com:8080/edge-1010');
    assert.equal(call.init.redirect, 'manual');
    assert.equal(call.init.headers.get('host'), null);
    assert.equal(call.init.headers.get('origin'), null);
    assert.equal(call.init.headers.get('cookie'), null);
    assert.equal(call.init.headers.get('x-anki-target'), null);
    assert.equal(call.init.headers.get('accept-encoding'), null);

    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/edge-520'),
      env,
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-anki-relay-error'), 'cloudflare-edge-error');
    json = await res.json();
    assert.equal(json.code, 'cloudflare-edge-error');
    assert.match(json.detail, /520/);

    // 真实目标 403 "403" / 400 "400" 原样透传，不带 x-anki-relay-error
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/real-403'),
      env,
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('x-anki-relay-error'), null);
    assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(await res.text(), '403');

    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/real-400'),
      env,
    );
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('x-anki-relay-error'), null);
    assert.equal(await res.text(), '400');

    // 正常 200 透传：保留 anki-original-size / 自定义头，剥离上游 ACAO 并注入 relay CORS
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/sync/meta', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'anki-sync': '{"v":11}' },
        body: 'abc',
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('anki-original-size'), '11');
    assert.equal(res.headers.get('x-upstream-header'), 'kept');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('x-anki-relay-error'), null);
    const lastCall = calls[calls.length - 1];
    assert.equal(lastCall.init.method, 'POST');
    assert.equal(lastCall.init.headers.get('anki-sync'), '{"v":11}');
    assert.equal(await res.text(), JSON.stringify({ ok: true }));

    // fetch 抛错 -> 502 upstream-unreachable
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/throw'),
      env,
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('x-anki-relay-error'), 'upstream-unreachable');
    json = await res.json();
    assert.equal(json.code, 'upstream-unreachable');
    assert.equal(json.error, 'upstream connection failed');
    assert.ok(json.detail);
    assert.ok(json.hint);

    // 超时 -> 504 upstream-timeout
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/slow'),
      env,
    );
    assert.equal(res.status, 504);
    assert.equal(res.headers.get('x-anki-relay-error'), 'upstream-timeout');
    json = await res.json();
    assert.equal(json.code, 'upstream-timeout');
    assert.equal(json.error, 'upstream timeout');
    assert.ok(json.detail);
    assert.ok(json.hint);

    // 请求体超限 -> 413 request-body-too-large（带 header）
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/sync/meta', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'content-length': '2000' },
        body: 'x'.repeat(2000),
      }),
      env,
    );
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('x-anki-relay-error'), 'request-body-too-large');
    json = await res.json();
    assert.equal(json.code, 'request-body-too-large');
    assert.equal(json.maxBodyBytes, 1024);

    // 流式请求体超限（无 content-length）也归一为 413（上游读取 body 期间 limiter 报错）
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/drain', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: 'x'.repeat(2000),
      }),
      env,
    );
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('x-anki-relay-error'), 'request-body-too-large');
    json = await res.json();
    assert.equal(json.code, 'request-body-too-large');

    // 白名单 403 / 非法 target 400 也带统一 code + header
    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/' + domainToken + '/health'),
      { ...env, RELAY_ALLOWED_HOSTS: 'sync.ankiweb.net' },
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('x-anki-relay-error'), 'target-not-allowed');
    json = await res.json();
    assert.equal(json.code, 'target-not-allowed');

    res = await worker.default.fetch(
      new Request('https://anki.langningchen.com/t/@@@/health'),
      env,
    );
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('x-anki-relay-error'), 'invalid-target');
    json = await res.json();
    assert.equal(json.code, 'invalid-target');

    // 上游 308 指向新服务器根地址：Location 改写为同源 relay 路径（保留原协议路径与 query）
    const oldToken = b64url('http://old-sync.example.com');
    const newToken = b64url('http://sync26.example.com');
    calls.length = 0;
    res = await worker.default.fetch(
      new Request(`https://anki.langningchen.com/t/${oldToken}/sync/meta?k=1`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'anki-sync': '{"v":11}' },
        body: 'abc',
      }),
      env,
    );
    assert.equal(res.status, 308);
    assert.equal(res.headers.get('location'), `/t/${newToken}/sync/meta?k=1`);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://old-sync.example.com/sync/meta?k=1');

    // 旧目标再次请求时使用缓存的 sync26 基址，直接返回最终 200
    res = await worker.default.fetch(
      new Request(`https://anki.langningchen.com/t/${oldToken}/sync/meta?k=2`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'anki-sync': '{"v":11}' },
        body: 'abc',
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'shard-meta');
    assert.equal(calls[calls.length - 1].url, 'http://sync26.example.com/sync/meta?k=2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('客户端中途断开不会导致 relay 崩溃，上游连接会被中止', async () => {
  let upstreamReqRecord = null;
  const upstream = await startMockUpstream((req, res) => {
    upstreamReqRecord = req;
    // 故意慢响应；客户端会在收到响应前断开
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('late response');
      }
    }, 1000);
  });
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const url = new URL(`${relay.baseUrl}/t/${token}/sync/meta`);
    await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream', 'content-length': '4' },
        },
        () => {
          /* 不应到达 */
        },
      );
      req.on('error', () => resolve());
      req.write('part');
      // 模拟客户端中途断开
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 80);
    });
    await sleep(150);
    // relay 仍然健康，且能继续正常服务
    const health = await httpRequest(`${relay.baseUrl}/health`);
    assert.equal(health.status, 200);
    // 上游连接最终会因客户端断开而关闭（aborted/destroyed），至少 relay 不崩溃
    assert.equal(relay.child.exitCode, null, 'relay 不应因客户端断开而退出');
    assert.ok(upstreamReqRecord, '上游应收到请求');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});

test('chunked 请求体超过 RELAY_MAX_BODY_BYTES 时返回 413（带 CORS）', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay({ RELAY_MAX_BODY_BYTES: '1024' });
  try {
    const token = b64url(upstream.url);
    const url = new URL(`${relay.baseUrl}/t/${token}/sync/upload`);
    const res = await new Promise((resolve, reject) => {
      // 不设置 content-length，由 Node 使用 chunked 传输
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
        },
        (response) => {
          const chunks = [];
          response.on('data', (c) => chunks.push(c));
          response.on('end', () =>
            resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }),
          );
        },
      );
      req.on('error', reject);
      // 分多块发送 4KB，超过 1024 上限
      for (let i = 0; i < 4; i++) req.write(Buffer.alloc(1024, 0x42));
      req.end();
    });
    assert.equal(res.status, 413);
    assertCors(res.headers);
    const json = JSON.parse(res.body.toString('utf8'));
    assert.equal(json.error, 'request body too large');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});
test('挂载前缀兼容：/relay/t/<token>/sync/meta 忽略前缀并转发到上游 /sync/meta', async () => {
  const upstream = await startMockUpstream();
  const relay = await startRelay();
  try {
    const token = b64url(upstream.url);
    const res = await httpRequest(`${relay.baseUrl}/relay/t/${token}/sync/meta?x=1`, { method: 'POST' });
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].url, '/sync/meta?x=1');
  } finally {
    await relay.stop();
    await upstream.close();
  }
});
// ---------------------------------------------------------------------------
// 同源合并服务（server/app.mjs）：静态 dist/ + /t/ 转发 + /health
// ---------------------------------------------------------------------------

const APP_SCRIPT = path.join(__dirname, 'app.mjs');

function makeTestDist() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anki-app-dist-'));
  const dist = path.join(root, 'dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'i18n'), { recursive: true });
  fs.writeFileSync(
    path.join(dist, 'index.html'),
    '<!doctype html><html><body><div id="root">APP_INDEX_MARKER</div><script type="module" src="/assets/index-abc123.js"></script></body></html>',
  );
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc123.js'), 'console.log("asset-marker");\n');
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.css'), 'body{color:red}\n');
  fs.writeFileSync(path.join(dist, 'i18n', 'zh-CN.json'), JSON.stringify({ hello: '你好' }));
  fs.writeFileSync(
    path.join(dist, 'anki_core.wasm'),
    Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d]), Buffer.alloc(1024, 7)]),
  );
  fs.writeFileSync(path.join(dist, 'favicon.ico'), Buffer.from([0, 0, 1, 0]));
  fs.writeFileSync(path.join(dist, 'media-sw.js'), 'self.addEventListener("install", function () {});\n');
  // 位于 dist 之外的“秘密文件”，用于验证路径穿越无法读到它
  fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP_SECRET_OUTSIDE_DIST');
  return {
    root,
    dist,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

/** 启动合并服务（server/app.mjs）子进程，返回 baseUrl 与 stop()。 */
async function startApp({ distDir, envOverrides = {} } = {}) {
  const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', ...envOverrides };
  for (const key of [
    'RELAY_TARGET',
    'RELAY_ALLOWED_HOSTS',
    'RELAY_MAX_BODY_BYTES',
    'RELAY_UPSTREAM_TIMEOUT_MS',
    'RELAY_INSECURE_TLS',
  ]) {
    if (!(key in envOverrides)) delete env[key];
  }
  const args = [APP_SCRIPT, '--host', '127.0.0.1', '--port', '0'];
  if (distDir) args.push('--dir', distDir);
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d.toString()));
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const baseUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('app did not start in time; stdout=' + stdout + ' stderr=' + stderr)),
      5000,
    );
    const onData = () => {
      const match = stdout.match(/listening on (http:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve(match[1]);
      }
    };
    child.stdout.on('data', onData);
    onData();
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error('app exited early code=' + code + ' signal=' + signal + ' stdout=' + stdout + ' stderr=' + stderr));
    });
  });
  return {
    baseUrl,
    child,
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      const result = await Promise.race([exited.then(() => 'exited'), sleep(4000).then(() => 'timeout')]);
      if (result === 'timeout') {
        child.kill('SIGKILL');
        await exited;
      }
    },
  };
}

/** 发送未经过 URL 归一化的原始路径（用于路径穿越测试）。 */
function rawHttpRequest(baseUrl, rawPath, { method = 'GET', headers = {}, body = null } = {}) {
  const base = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: base.hostname, port: base.port, path: rawPath, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
        });
      },
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('合并服务：静态 dist/、MIME、缓存头、HEAD/Range 与 /health', async () => {
  const fx = makeTestDist();
  const app = await startApp({ distDir: fx.dist });
  try {
    // 首页：index.html 不缓存
    let res = await httpRequest(app.baseUrl + '/');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.match(String(res.headers['cache-control']), /no-cache|no-store/);
    assert.ok(res.body.toString('utf8').includes('APP_INDEX_MARKER'));

    // hash 资源：可长期缓存
    res = await httpRequest(app.baseUrl + '/assets/index-abc123.js');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.match(String(res.headers['cache-control']), /immutable/);
    assert.match(res.body.toString('utf8'), /asset-marker/);

    res = await httpRequest(app.baseUrl + '/assets/app-abc123.css');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/css; charset=utf-8');

    // 公共 JSON / wasm / 其它资源
    res = await httpRequest(app.baseUrl + '/i18n/zh-CN.json');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), { hello: '你好' });

    res = await httpRequest(app.baseUrl + '/anki_core.wasm');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/wasm');
    assert.equal(Number(res.headers['content-length']), 1028);
    assert.equal(res.body.length, 1028);
    assert.equal(res.body[0], 0x00);
    assert.equal(res.body[1], 0x61);

    // HEAD 无 body，有 content-length
    res = await httpRequest(app.baseUrl + '/anki_core.wasm', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(Number(res.headers['content-length']), 1028);
    assert.equal(res.body.length, 0);

    // Range -> 206；越界 -> 416
    res = await httpRequest(app.baseUrl + '/anki_core.wasm', { headers: { range: 'bytes=0-3' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers['content-range'], 'bytes 0-3/1028');
    assert.equal(res.body.length, 4);
    assert.equal(res.body.toString('hex'), '0061736d');
    res = await httpRequest(app.baseUrl + '/anki_core.wasm', { headers: { range: 'bytes=1024-' } });
    assert.equal(res.status, 206);
    assert.equal(res.body.length, 4);
    res = await httpRequest(app.baseUrl + '/anki_core.wasm', { headers: { range: 'bytes=99999-' } });
    assert.equal(res.status, 416);

    // media-sw.js 不长期缓存
    res = await httpRequest(app.baseUrl + '/media-sw.js');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.match(String(res.headers['cache-control']), /no-cache/);

    // /health 与 relay 相同（带 CORS）
    res = await httpRequest(app.baseUrl + '/health');
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    const health = JSON.parse(res.body.toString('utf8'));
    assert.equal(health.status, 'ok');
    assert.equal(health.service, 'anki-sync-relay');
    res = await httpRequest(app.baseUrl + '/health', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 0);
    res = await httpRequest(app.baseUrl + '/health', { method: 'POST' });
    assert.equal(res.status, 405);
    assertCors(res.headers);

    // 静态日志不记录 query
    await httpRequest(app.baseUrl + '/?secret=STATIC_QUERY_SECRET_MARKER');
    assert.ok(!app.stdout.includes('STATIC_QUERY_SECRET_MARKER'), '静态日志不应包含 query');
  } finally {
    await app.stop();
    fx.cleanup();
  }
});

test('合并服务：SPA 回退、404 与路径穿越防护', async () => {
  const fx = makeTestDist();
  const app = await startApp({ distDir: fx.dist });
  try {
    // SPA 深链回退 index.html（不缓存）
    for (const p of ['/browse', '/options?x=1', '/decks/123/study']) {
      const res = await httpRequest(app.baseUrl + p);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
      assert.ok(res.body.toString('utf8').includes('APP_INDEX_MARKER'), p);
      assert.match(String(res.headers['cache-control']), /no-cache|no-store/, p);
    }

    // 缺失静态资源 404（不回退 index）
    for (const p of ['/assets/missing-abc.js', '/i18n/missing.json', '/missing.wasm', '/assets/']) {
      const res = await httpRequest(app.baseUrl + p);
      assert.equal(res.status, 404, p);
      assert.ok(!res.body.toString('utf8').includes('APP_INDEX_MARKER'), p);
    }

    // 路径穿越 / 编码穿越 / 反斜杠 / 畸形编码
    const attacks = [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/assets/..%2f..%2fsecret.txt',
      '/assets/%2e%2e/%2e%2e/secret.txt',
      '/..%5csecret.txt',
      '/%',
    ];
    for (const p of attacks) {
      const res = await rawHttpRequest(app.baseUrl, p);
      assert.ok(
        res.status === 400 || res.status === 403 || res.status === 404,
        p + ' -> ' + res.status,
      );
      assert.ok(!res.body.toString('utf8').includes('TOP_SECRET'), p + ' leaked secret');
      assert.ok(!res.body.toString('utf8').includes('APP_INDEX_MARKER'), p + ' should not fall back to index');
    }

    // 非 GET/HEAD 静态路径 405
    let res = await httpRequest(app.baseUrl + '/browse', { method: 'POST', body: 'x' });
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, 'GET, HEAD');

    // 带 query 的静态资源正常
    res = await httpRequest(app.baseUrl + '/assets/index-abc123.js?v=1');
    assert.equal(res.status, 200);
  } finally {
    await app.stop();
    fx.cleanup();
  }
});

test('合并服务：/t/ 与 /relay/t/ 转发（mock 上游）、308 透传、错误映射与白名单/大小限制', async () => {
  const upstream = await startMockUpstream((req, res, body) => {
    if (req.url.startsWith('/redirect')) {
      res.writeHead(308, { location: 'https://sync.example/shard', 'content-length': '0' });
      res.end();
      return;
    }
    const payload = Buffer.from(JSON.stringify({ ok: true, path: req.url }));
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-length': String(payload.length),
      'anki-original-size': String(payload.length),
      'access-control-allow-origin': 'http://upstream.invalid',
      'x-upstream-header': 'kept',
    });
    res.end(payload);
  });
  const fxA = makeTestDist();
  const app = await startApp({ distDir: fxA.dist });
  const fxB = makeTestDist();
  const allowlisted = await startApp({
    distDir: fxB.dist,
    envOverrides: { RELAY_ALLOWED_HOSTS: 'sync.ankiweb.net' },
  });
  const fxC = makeTestDist();
  const limited = await startApp({
    distDir: fxC.dist,
    envOverrides: { RELAY_MAX_BODY_BYTES: '64' },
  });
  try {
    const token = b64url(upstream.url);
    const body = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01, 0x02, 0x03]);
    let res = await httpRequest(app.baseUrl + '/t/' + token + '/sync/meta?x=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'anki-sync': '{"v":11,"k":"hk"}',
        origin: 'http://localhost:4173',
        referer: 'http://localhost:4173/',
        cookie: 'secret-cookie=1',
        'x-anki-target': 'http://127.0.0.1:1',
      },
      body,
    });
    assert.equal(res.status, 200);
    assertCors(res.headers);
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.equal(res.headers['anki-original-size'], String(res.body.length));
    assert.equal(res.headers['x-upstream-header'], 'kept');
    assert.equal(upstream.requests.length, 1);
    const rec = upstream.requests[0];
    assert.equal(rec.method, 'POST');
    assert.equal(rec.url, '/sync/meta?x=1');
    assert.equal(rec.headers['content-type'], 'application/octet-stream');
    assert.equal(rec.headers['anki-sync'], '{"v":11,"k":"hk"}');
    assert.equal(rec.headers.origin, undefined);
    assert.equal(rec.headers.referer, undefined);
    assert.equal(rec.headers.cookie, undefined);
    assert.equal(rec.headers['x-anki-target'], undefined);
    assert.equal(rec.headers.host, new URL(upstream.url).host);
    assert.deepEqual(rec.body, body);
    assert.equal(res.body.toString('utf8'), JSON.stringify({ ok: true, path: '/sync/meta?x=1' }));

    // 挂载前缀兼容：/relay/t/
    upstream.reset();
    res = await httpRequest(app.baseUrl + '/relay/t/' + token + '/sync/meta?y=2');
    assert.equal(res.status, 200);
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].url, '/sync/meta?y=2');

    // 308 重定向不跟随，Location 改写为同源 relay URL
    upstream.reset();
    res = await httpRequest(app.baseUrl + '/t/' + token + '/redirect', { method: 'POST', body: 'abc' });
    assert.equal(res.status, 308);
    assert.equal(res.headers.location, `/t/${b64url('https://sync.example')}/shard`);
    assertCors(res.headers);
    assert.equal(upstream.requests.length, 1);

    // CORS 预检 204 不转发
    upstream.reset();
    res = await httpRequest(app.baseUrl + '/t/' + token + '/sync/meta', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:4173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'anki-sync, x-custom',
      },
    });
    assert.equal(res.status, 204);
    assertCors(res.headers);
    assert.ok(String(res.headers['access-control-allow-headers']).includes('x-custom'));
    assert.equal(upstream.requests.length, 0);

    // 非法 target / 非法协议 / 不可达上游
    res = await httpRequest(app.baseUrl + '/t/@@@/sync/meta');
    assert.equal(res.status, 400);
    assertCors(res.headers);
    res = await httpRequest(app.baseUrl + '/t/' + b64url('ftp://sync.example') + '/sync/meta');
    assert.equal(res.status, 400);
    res = await httpRequest(app.baseUrl + '/t/' + b64url('http://127.0.0.1:1') + '/sync/meta');
    assert.equal(res.status, 502);
    assertCors(res.headers);
    assert.equal(JSON.parse(res.body.toString('utf8')).error, 'upstream connection failed');

    // 白名单拒绝（另一个 app 实例）
    const blocked = await httpRequest(allowlisted.baseUrl + '/t/' + token + '/sync/meta');
    assert.equal(blocked.status, 403);
    assertCors(blocked.headers);
    assert.equal(JSON.parse(blocked.body.toString('utf8')).host, new URL(upstream.url).host);

    // 请求体上限 413（另一个 app 实例；content-length 预检）
    const tooLarge = await httpRequest(limited.baseUrl + '/t/' + token + '/sync/meta', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': '65' },
      body: Buffer.alloc(65, 1),
    });
    assert.equal(tooLarge.status, 413);
    assertCors(tooLarge.headers);
    assert.equal(JSON.parse(tooLarge.body.toString('utf8')).error, 'request body too large');
    // 未超限的小请求转发成功
    upstream.reset();
    res = await httpRequest(limited.baseUrl + '/t/' + token + '/sync/meta', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': '4' },
      body: Buffer.alloc(4, 2),
    });
    assert.equal(res.status, 200);
    assert.equal(upstream.requests.length, 1);
  } finally {
    await app.stop();
    await allowlisted.stop();
    await limited.stop();
    fxA.cleanup();
    fxB.cleanup();
    fxC.cleanup();
    await upstream.close();
  }
});

test('合并服务：SIGTERM 优雅退出；dist 缺失时提示先 pnpm build 并以非 0 退出', async () => {
  const fx = makeTestDist();
  const app = await startApp({ distDir: fx.dist });
  const exited = new Promise((resolve) => app.child.once('exit', (code, signal) => resolve({ code, signal })));
  app.child.kill('SIGTERM');
  const result = await Promise.race([exited, sleep(4000).then(() => 'timeout')]);
  fx.cleanup();
  assert.notEqual(result, 'timeout', 'app 应在 SIGTERM 后及时退出');
  assert.equal(result.code, 0, 'app 应正常退出（exit code 0）');
  assert.ok(app.stdout.includes('shutting down') || app.stdout.includes('closed'));

  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'anki-app-empty-'));
  try {
    const env = { ...process.env, HOST: '127.0.0.1', PORT: '0' };
    const child = spawn(process.execPath, [APP_SCRIPT, '--port', '0', '--dir', empty], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (out += d.toString()));
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve('timeout');
      }, 4000);
      child.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    assert.equal(code, 1, '缺少 dist 应以 1 退出: ' + out);
    assert.match(out, /pnpm build/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test(
  '合并服务：/t/ 转发到官方协议 fixture（zstd 登录 200、错误凭据 403 透传）',
  { skip: HAS_FIXTURE ? false : 'fixture binary not built (' + FIXTURE_BIN + ')' },
  async () => {
    const fixture = await startFixture();
    const fx = makeTestDist();
    const app = await startApp({ distDir: fx.dist });
    try {
      const token = b64url(fixture.url);
      const syncHeader = JSON.stringify({ v: 11, k: '', c: 'app-test', s: 'app-test-session' });
      const zstdJson = (obj) => zstdCompressSync(Buffer.from(JSON.stringify(obj)));

      let res = await httpRequest(app.baseUrl + '/t/' + token + '/sync/hostKey', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'anki-sync': syncHeader },
        body: zstdJson({ u: 'test', p: 'wrong-password' }),
      });
      assert.equal(res.status, 403, '无效凭据应由 fixture 返回 403 并透传');

      res = await httpRequest(app.baseUrl + '/t/' + token + '/sync/hostKey', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'anki-sync': syncHeader },
        body: zstdJson({ u: 'test', p: 'test' }),
      });
      assert.equal(res.status, 200, '登录应成功: ' + res.body.toString('utf8'));
      assertCors(res.headers);
      const originalSize = Number(res.headers['anki-original-size']);
      const loginText = zstdDecompressSync(res.body);
      assert.equal(loginText.length, originalSize);
      const loginJson = JSON.parse(loginText.toString('utf8'));
      assert.equal(loginJson.key, crypto.createHash('sha1').update('test:test').digest('hex'));
    } finally {
      await app.stop();
      fx.cleanup();
      await fixture.stop();
    }
  },
);
