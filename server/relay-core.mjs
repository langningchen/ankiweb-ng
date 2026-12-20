// Anki Web NG 同步转发核心（relay core）
//
// 本模块从 server/relay.mjs 提取，供两个入口复用：
//   - server/relay.mjs：独立转发服务器（默认 127.0.0.1:8081，行为保持不变）
//   - server/app.mjs：同源合并服务（静态 dist/ + /t/ 转发 + /health，默认 127.0.0.1:4173）
//
// relay 只做 HTTP 转发：不存储数据、不解析同步协议、不做认证。
// 目标选择优先级：
//   1. 路径 /t/<base64url(targetBase)>/<rest>  ->  <targetBase>/<rest>
//      （也兼容反向代理挂载前缀，例如 /relay/t/<token>/...）
//   2. 请求头 X-Anki-Target: <url>（路径不是 /t/ 时）->  <url>/<原路径>
//   3. 环境变量 RELAY_TARGET（默认空，空则返回 400）->  <RELAY_TARGET>/<原路径>
// 例外：/health 由 relay 自己返回 200 JSON，不转发。
// CORS 预检（带 Access-Control-Request-Method 或 Origin 的 OPTIONS）不转发，直接 204。

import http from 'node:http';
import https from 'node:https';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8081;
export const DEFAULT_MAX_BODY_BYTES = 256 * 1024 * 1024; // 256MB
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;
const MAX_LOGGED_PATH = 160;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

// 不向上游转发的请求头（hop-by-hop 之外）：
// - host：按上游重设
// - origin / referer / cookie：避免泄露浏览器页面来源与 cookie
// - x-anki-target：relay 内部控制头
const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'origin',
  'referer',
  'cookie',
  'x-anki-target',
]);

const CORS_BASE_ALLOW_HEADERS = ['content-type', 'anki-sync', 'anki-original-size', 'x-anki-target'];
const CORS_EXPOSE_HEADERS = 'anki-original-size, location, content-type, x-anki-relay-error';

const NODE_UNREACHABLE_HINT =
  'The sync server is unreachable from this relay. Check the target URL/port and network connectivity, or run the relay on a host that can reach it.';
const NODE_TIMEOUT_HINT =
  'The sync server did not respond in time. Check the target server or increase RELAY_UPSTREAM_TIMEOUT_MS.';

export function createLogger(prefix = 'relay') {
  return (message) => {
    process.stdout.write(`[${prefix}] ${new Date().toISOString()} ${message}\n`);
  };
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

export function truncatePath(path) {
  if (typeof path !== 'string') return '';
  return path.length > MAX_LOGGED_PATH ? path.slice(0, MAX_LOGGED_PATH) + '…' : path;
}

/**
 * 解析并校验上游目标 URL。
 * 只接受 http:// 或 https:// 绝对 URL；可带路径；禁止 query/hash/凭据。
 * 返回 { url, base, basePath, host, hostname, port, protocol }，其中 basePath 已去掉末尾 '/'（根路径为 ''）。
 */
export function parseTargetBase(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { error: 'target is empty' };
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: 'target is not a valid absolute URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: 'target protocol must be http: or https:' };
  }
  if (url.username || url.password) {
    return { error: 'target must not contain credentials' };
  }
  if (url.search || url.hash) {
    return { error: 'target must not contain query string or fragment' };
  }
  const basePath = url.pathname.replace(/\/+$/, ''); // '' or '/anki'
  const base = `${url.protocol}//${url.host}${basePath}`;
  return {
    url,
    base,
    basePath,
    host: url.host, // 含非默认端口
    hostname: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || undefined,
    protocol: url.protocol,
  };
}

/** 解析 /t/ 之后的部分（<token>/<rest>）；返回 { target, restPath } 或 { error }。 */
function parseTargetTokenPath(afterT) {
  const slashIdx = afterT.indexOf('/');
  const token = slashIdx === -1 ? afterT : afterT.slice(0, slashIdx);
  let restPath = slashIdx === -1 ? '' : afterT.slice(slashIdx);
  if (restPath === '') restPath = '/';
  if (!restPath.startsWith('/')) return { error: 'invalid target path' };
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(token)) {
    return { error: 'invalid target token (expect base64url)' };
  }
  const unpadded = token.replace(/=+$/, '');
  let decoded;
  try {
    decoded = Buffer.from(unpadded, 'base64url').toString('utf8');
  } catch {
    return { error: 'invalid target token (expect base64url)' };
  }
  const target = parseTargetBase(decoded);
  if (target.error) return { error: `invalid target token: ${target.error}` };
  return { target, restPath };
}

/**
 * 从请求路径解析目标；返回 { target, restPath } 或 { error }，不是 /t/ 路径时返回 null。
 *
 * 约定路径为 /t/<base64url(targetBase)>/<rest>。此外兼容 relay 挂载在子路径下的情况
 * （例如前面有反向代理前缀 /relay/t/<token>/...）：仅当 /t/ 后面的 token 能解码为合法
 * http(s) 目标时才识别，并忽略 /t/ 之前的挂载前缀，把 <rest> 转发到 <targetBase>。
 */
export function resolvePathTarget(pathname) {
  if (pathname.startsWith('/t/')) {
    return parseTargetTokenPath(pathname.slice(3));
  }
  let idx = pathname.indexOf('/t/');
  while (idx > 0) {
    const parsed = parseTargetTokenPath(pathname.slice(idx + 3));
    if (parsed && !parsed.error) return parsed;
    idx = pathname.indexOf('/t/', idx + 1);
  }
  return null;
}

/**
 * 合并服务用来判断某个路径是否应交给 relay 处理（其余交给静态 dist/）。
 * 与 relay 的 /t/ 路径解析保持一致；/health 始终由 relay 处理。
 */
export function isRelayRoutePath(pathname) {
  if (typeof pathname !== 'string') return false;
  if (pathname === '/health') return true;
  if (pathname.startsWith('/t/')) return true;
  if (pathname.startsWith('/relay/t/')) return true;
  return resolvePathTarget(pathname) !== null;
}

export function isAllowedHost(target, allowedHosts) {
  if (allowedHosts.length === 0) return true;
  return allowedHosts.includes(target.host.toLowerCase()) || allowedHosts.includes(target.hostname.toLowerCase());
}

/* ---- Upstream redirect handling ------------------------------------------
 * Sync servers may answer a protocol request with 308 + Location pointing at
 * a different server base (AnkiWeb: https://sync.ankiweb.net/ -> https://sync26.ankiweb.net/).
 * The desktop core handles that by re-targeting its endpoint, but browser XHR
 * auto-follows 3xx responses; an absolute cross-origin Location would bypass
 * the relay and fail CORS (or hit the new host's root path). The relay keeps
 * the redirect same-origin instead: Location is rewritten to /t/<new base>/<same rest path>,
 * and the server base mapping is cached so later protocol requests skip the
 * extra redirect round trip. */

const REDIRECT_BASE_CACHE_TTL_MS = 10 * 60 * 1000;
const REDIRECT_BASE_CACHE_MAX = 64;
const redirectBaseCache = new Map();

function base64UrlEncode(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function lookupCachedRedirectBase(base) {
  const entry = redirectBaseCache.get(base);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    redirectBaseCache.delete(base);
    return null;
  }
  return entry.base;
}

function rememberCachedRedirectBase(fromBase, toBase) {
  if (!fromBase || !toBase || fromBase === toBase) return;
  redirectBaseCache.delete(fromBase);
  redirectBaseCache.set(fromBase, { base: toBase, expiresAt: Date.now() + REDIRECT_BASE_CACHE_TTL_MS });
  while (redirectBaseCache.size > REDIRECT_BASE_CACHE_MAX) {
    const oldest = redirectBaseCache.keys().next().value;
    if (oldest === undefined) break;
    redirectBaseCache.delete(oldest);
  }
}

/** Rewrite an upstream 307/308 Location to a same-origin relay URL. */
function rewriteRedirectLocation({ location, upstreamUrl, restPath, search, pathname, allowedHosts }) {
  if (typeof location !== 'string' || location.trim() === '') return null;
  let resolved;
  try {
    resolved = new URL(location.trim(), upstreamUrl);
  } catch {
    return null;
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
  if (resolved.username || resolved.password) return null;
  // A bare server base (e.g. https://sync26.ankiweb.net/) means "use this server"
  // for the same protocol path (core meta_with_redirect re-joins sync/<method>).
  const isServerBase =
    (resolved.pathname === '/' || resolved.pathname === '') && !resolved.search && !resolved.hash;
  const newTarget = parseTargetBase(resolved.origin);
  if (newTarget.error) return null;
  const newRestPath = isServerBase ? restPath || '/' : resolved.pathname || '/';
  const newSearch = isServerBase ? search || '' : resolved.search || '';
  let prefix = '';
  const marker = typeof pathname === 'string' ? pathname.indexOf('/t/') : -1;
  if (marker > 0) prefix = pathname.slice(0, marker);
  let rewritten =
    prefix + '/t/' + base64UrlEncode(newTarget.base) + (newRestPath.startsWith('/') ? newRestPath : '/' + newRestPath);
  if (newSearch) rewritten += newSearch.startsWith('?') ? newSearch : '?' + newSearch;
  const cacheBase = isServerBase && isAllowedHost(newTarget, allowedHosts) ? newTarget.base : null;
  return { location: rewritten, cacheBase };
}

export function corsHeaders(req) {
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-expose-headers': CORS_EXPOSE_HEADERS,
    'access-control-max-age': '600',
  };
  const allow = [...CORS_BASE_ALLOW_HEADERS];
  const requested = String((req.headers && req.headers['access-control-request-headers']) || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of requested) {
    if (!allow.includes(h)) allow.push(h);
  }
  headers['access-control-allow-headers'] = allow.join(', ');
  if (String((req.headers && req.headers['access-control-request-private-network']) || '').toLowerCase() === 'true') {
    headers['access-control-allow-private-network'] = 'true';
  }
  return headers;
}

function sendJson(req, res, status, payload, extraHeaders = {}) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    ...corsHeaders(req),
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * 统一 relay 错误响应：JSON {error, code, detail?, hint?, ...extra} + x-anki-relay-error: <code> + CORS。
 * 真实目标返回的 4xx/5xx（例如 AnkiWeb/fixture 的 403）不走这里，仍原样透传。
 */
function sendRelayError(req, res, status, info, extraHeaders = {}) {
  const payload = { error: String(info.error), code: String(info.code) };
  if (info.detail !== undefined && info.detail !== null && info.detail !== '') payload.detail = String(info.detail);
  if (info.hint !== undefined && info.hint !== null && info.hint !== '') payload.hint = String(info.hint);
  for (const key of Object.keys(info)) {
    if (key === 'error' || key === 'code' || key === 'detail' || key === 'hint') continue;
    if (info[key] !== undefined) payload[key] = info[key];
  }
  sendJson(req, res, status, payload, { 'x-anki-relay-error': String(info.code), ...extraHeaders });
}

function isCorsHeader(name) {
  return name.startsWith('access-control-');
}

/**
 * 创建 relay 服务（供测试直接调用；作为主程序运行时由 server/relay.mjs 的 main() 调用）。
 */
export function createRelay(config = {}) {
  const {
    host = DEFAULT_HOST,
    port = DEFAULT_PORT,
    allowedHosts = [],
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
    insecureTls = false,
    defaultTarget = null,
    logger = createLogger('relay'),
  } = config;

  const server = http.createServer((req, res) => {
    handleRelayRequest(req, res, { allowedHosts, maxBodyBytes, upstreamTimeoutMs, insecureTls, defaultTarget, logger });
  });
  // 客户端发出的畸形请求（解析失败等）不能导致进程崩溃。
  server.on('clientError', (err, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    } else {
      socket.destroy();
    }
  });
  server.on('error', (err) => {
    logger(`server error: ${err.code || ''} ${err.message}`);
  });
  return server;
}

/**
 * 处理一个转发请求（含 /health、/t/ 目标解析、CORS 预检、流式转发）。
 * 调用方负责只把 relay 路径（或 relay 独立服务收到的所有请求）交给它。
 */
export function handleRelayRequest(req, res, cfg = {}) {
  const logger = cfg.logger || createLogger('relay');
  const allowedHosts = cfg.allowedHosts || [];
  const maxBodyBytes = cfg.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const upstreamTimeoutMs = cfg.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const insecureTls = cfg.insecureTls ?? false;
  const defaultTarget = cfg.defaultTarget ?? null;

  const start = nowMs();
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://relay.local');
  } catch {
    req.resume();
    sendRelayError(req, res, 400, { error: 'invalid request url', code: 'invalid-request' });
    logRequest(logger, req, '-', '/', 400, start, 0, 0);
    return;
  }
  const pathname = parsedUrl.pathname;
  const search = parsedUrl.search || '';

  // /health 由 relay 自己处理，不转发。
  if (pathname === '/health') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const payload = {
        status: 'ok',
        service: 'anki-sync-relay',
        uptimeSec: Math.round(process.uptime()),
      };
      const body = Buffer.from(JSON.stringify(payload));
      const headers = {
        ...corsHeaders(req),
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(body.length),
      };
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      req.resume();
      logRequest(logger, req, 'relay', '/health', 200, start, 0, body.length);
    } else {
      sendJson(req, res, 405, { error: 'method not allowed for /health' }, { allow: 'GET, HEAD' });
      req.resume();
      logRequest(logger, req, 'relay', '/health', 405, start, 0, 0);
    }
    return;
  }

  // 1) 解析目标：/t/ 路径 > X-Anki-Target > RELAY_TARGET
  let target = null;
  let restPath = pathname;
  let targetSource = '';
  let targetError = null;

  const pathTarget = resolvePathTarget(pathname);
  if (pathTarget) {
    if (pathTarget.error) {
      targetError = pathTarget.error;
    } else {
      target = pathTarget.target;
      restPath = pathTarget.restPath;
      targetSource = 'path';
    }
  } else {
    const headerTarget = req.headers['x-anki-target'];
    if (headerTarget !== undefined) {
      const raw = Array.isArray(headerTarget) ? headerTarget[0] : headerTarget;
      const parsed = parseTargetBase(raw);
      if (parsed.error) {
        targetError = `invalid X-Anki-Target: ${parsed.error}`;
      } else {
        target = parsed;
        targetSource = 'header';
      }
    } else if (defaultTarget) {
      target = defaultTarget;
      targetSource = 'env';
    } else {
      targetError = 'no sync target: use /t/<base64url(target)>/... path, X-Anki-Target header, or RELAY_TARGET';
    }
  }

  if (targetError) {
    req.resume();
    sendRelayError(req, res, 400, {
      error: targetError,
      code: 'invalid-target',
      detail: targetError,
      hint: 'Use /t/<base64url(http(s)://host[:port][/path])>/... with an absolute http/https target (no credentials, query string or fragment).',
    });
    logRequest(logger, req, '-', pathname, 400, start, 0, 0);
    return;
  }
  if (!isAllowedHost(target, allowedHosts)) {
    req.resume();
    sendRelayError(req, res, 403, {
      error: 'target host is not in RELAY_ALLOWED_HOSTS',
      code: 'target-not-allowed',
      host: target.host,
      hint: 'Add the target host to RELAY_ALLOWED_HOSTS or remove the allowlist.',
    });
    logRequest(logger, req, target.host, pathname, 403, start, 0, 0);
    return;
  }

  // Follow a previously seen server-base redirect directly (skip the extra 307/308 round trip).
  const requestedTargetBase = target.base;
  const cachedRedirectBase = lookupCachedRedirectBase(target.base);
  if (cachedRedirectBase) {
    const redirected = parseTargetBase(cachedRedirectBase);
    if (!redirected.error && isAllowedHost(redirected, allowedHosts)) target = redirected;
  }

  // 2) CORS 预检：不转发上游，直接 204（上面已完成 target 合法性校验）
  const isPreflight =
    req.method === 'OPTIONS' &&
    (req.headers['access-control-request-method'] !== undefined || req.headers['origin'] !== undefined);
  if (isPreflight) {
    const headers = {
      ...corsHeaders(req),
      'content-length': '0',
    };
    res.writeHead(204, headers);
    res.end();
    req.resume();
    logRequest(logger, req, target.host, restPath, 204, start, 0, 0);
    return;
  }

  // 3) 构造上游请求
  const finalPath = `${target.basePath}${restPath}` || '/';
  const upstreamPath = finalPath + search;
  const upstreamUrl = `${target.protocol}//${target.host}${upstreamPath}`;

  const outHeaders = {};
  for (const [rawName, rawValue] of Object.entries(req.headers)) {
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP.has(name) || STRIPPED_REQUEST_HEADERS.has(name)) continue;
    if (rawValue === undefined) continue;
    outHeaders[name] = rawValue;
  }
  outHeaders.host = target.host;

  // 请求体大小限制（先看 content-length；无 content-length 时在流式读取中计数）
  const declaredLength = Number(req.headers['content-length']);
  if (maxBodyBytes > 0 && Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    req.resume();
    sendRelayError(
      req,
      res,
      413,
      {
        error: 'request body too large',
        code: 'request-body-too-large',
        maxBodyBytes,
        detail: 'maxBodyBytes=' + maxBodyBytes,
        hint: 'Request body exceeds RELAY_MAX_BODY_BYTES.',
      },
      { connection: 'close' },
    );
    logRequest(logger, req, target.host, restPath, 413, start, declaredLength, 0);
    return;
  }

  const transport = target.protocol === 'https:' ? https : http;
  const requestOptions = {
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    method: req.method,
    path: upstreamPath,
    headers: outHeaders,
    // 不启用连接池：同步请求通常较大且不频繁，避免 keep-alive 套接字闲置影响超时/退出。
    agent: false,
  };
  if (target.protocol === 'https:') {
    requestOptions.rejectUnauthorized = !insecureTls;
  }

  let finished = false;
  let upstreamReq = null;
  let upstreamRes = null;
  let reqBytes = 0;
  let resBytes = 0;
  let timedOut = false;
  let responded = false;
  let clientGone = false;
  const upstreamHost = target.host;
  const loggedPath = truncatePath(restPath);

  function finishLog(status) {
    if (finished) return;
    finished = true;
    logRequest(logger, req, upstreamHost, loggedPath, status, start, reqBytes, resBytes);
  }

  function cleanup() {
    if (upstreamReq && !upstreamReq.destroyed) {
      try {
        upstreamReq.destroy();
      } catch {
        /* ignore */
      }
    }
  }

  function respondUpstreamError(status, payload) {
    if (responded) {
      finishLog(status);
      return;
    }
    responded = true;
    if (res.headersSent) {
      res.destroy();
      finishLog(status);
      return;
    }
    const extra = payload && payload.code ? { 'x-anki-relay-error': String(payload.code) } : {};
    sendJson(req, res, status, payload, extra);
    finishLog(status);
  }

  // 客户端断开/出错时，及时中止上游请求，避免资源泄漏与未捕获异常。
  req.on('error', () => {
    clientGone = true;
    cleanup();
    finishLog(499);
  });
  res.on('error', () => {
    clientGone = true;
    cleanup();
    finishLog(499);
  });
  res.on('close', () => {
    if (!res.writableFinished) {
      clientGone = true;
      cleanup();
      if (upstreamRes && !upstreamRes.destroyed) upstreamRes.destroy();
      finishLog(res.headersSent ? res.statusCode : 499);
    }
  });

  upstreamReq = transport.request(requestOptions, (upstreamResponse) => {
    upstreamRes = upstreamResponse;
    if (clientGone || res.destroyed) {
      upstreamResponse.destroy();
      finishLog(499);
      return;
    }
    responded = true;
    res.statusCode = upstreamResponse.statusCode || 502;
    if (upstreamResponse.statusMessage) res.statusMessage = upstreamResponse.statusMessage;

    const responseHeaders = {};
    for (const [rawName, rawValue] of Object.entries(upstreamResponse.headers)) {
      const name = rawName.toLowerCase();
      if (HOP_BY_HOP.has(name)) continue;
      if (isCorsHeader(name)) continue; // 统一由 relay 注入，避免重复
      if (rawValue === undefined) continue;
      responseHeaders[name] = rawValue;
    }
    if ((res.statusCode === 307 || res.statusCode === 308) && upstreamResponse.headers.location !== undefined) {
      const rawLocation = Array.isArray(upstreamResponse.headers.location)
        ? upstreamResponse.headers.location[0]
        : upstreamResponse.headers.location;
      const rewritten = rewriteRedirectLocation({
        location: rawLocation,
        upstreamUrl,
        restPath,
        search,
        pathname,
        allowedHosts,
      });
      if (rewritten) {
        responseHeaders.location = rewritten.location;
        if (rewritten.cacheBase) {
          rememberCachedRedirectBase(requestedTargetBase, rewritten.cacheBase);
          rememberCachedRedirectBase(target.base, rewritten.cacheBase);
        }
      }
    }
    Object.assign(responseHeaders, corsHeaders(req));
    // 上游若未给 content-length（chunked），Node 会自动重新使用 chunked 编码。
    if (responseHeaders['content-length'] === undefined) {
      delete responseHeaders['transfer-encoding'];
    }
    res.writeHead(upstreamResponse.statusCode || 502, responseHeaders);

    upstreamResponse.on('data', (chunk) => {
      resBytes += chunk.length;
    });
    upstreamResponse.on('error', () => {
      if (!res.writableEnded) res.destroy();
      finishLog(502);
    });
    upstreamResponse.on('aborted', () => {
      if (!res.writableEnded) res.destroy();
      finishLog(502);
    });
    upstreamResponse.on('end', () => {
      finishLog(res.statusCode);
    });
    upstreamResponse.pipe(res);
  });

  if (upstreamTimeoutMs > 0) {
    upstreamReq.setTimeout(upstreamTimeoutMs, () => {
      timedOut = true;
      upstreamReq.destroy(new Error('upstream timeout'));
    });
  }

  upstreamReq.on('error', (err) => {
    if (clientGone) {
      finishLog(499);
      return;
    }
    if (timedOut) {
      respondUpstreamError(504, {
        error: 'upstream timeout',
        code: 'upstream-timeout',
        detail: 'upstream timeout after ' + upstreamTimeoutMs + 'ms',
        hint: NODE_TIMEOUT_HINT,
      });
    } else if (!responded) {
      respondUpstreamError(502, {
        error: 'upstream connection failed',
        code: 'upstream-unreachable',
        detail: err && (err.code || err.message) ? err.code || err.message : 'unknown error',
        hint: NODE_UNREACHABLE_HINT,
      });
    } else {
      // 响应已开始后上游中断：只能中断客户端响应。
      if (!res.writableEnded) res.destroy();
      finishLog(502);
    }
  });

  // 流式转发请求体，同时统计字节数并执行上限检查。
  req.on('data', (chunk) => {
    reqBytes += chunk.length;
    if (maxBodyBytes > 0 && reqBytes > maxBodyBytes) {
      if (!responded) {
        responded = true;
        cleanup();
        if (!res.headersSent) {
          sendRelayError(
            req,
            res,
            413,
            {
              error: 'request body too large',
              code: 'request-body-too-large',
              maxBodyBytes,
              detail: 'maxBodyBytes=' + maxBodyBytes,
              hint: 'Request body exceeds RELAY_MAX_BODY_BYTES.',
            },
            { connection: 'close' },
          );
        } else {
          res.destroy();
        }
        finishLog(413);
      } else {
        cleanup();
      }
      req.unpipe?.();
      req.resume();
      return;
    }
    if (upstreamReq && !upstreamReq.destroyed && !responded) {
      upstreamReq.write(chunk);
    }
  });
  req.on('end', () => {
    if (upstreamReq && !upstreamReq.destroyed && !responded) {
      upstreamReq.end();
    }
  });
}

function logRequest(logger, req, targetHost, path, status, start, reqBytes, resBytes) {
  const elapsed = nowMs() - start;
  logger(
    `${req.method} ${targetHost} ${truncatePath(path)} -> ${status} ${elapsed}ms req=${reqBytes}B res=${resBytes}B`,
  );
}

function parsePositiveInt(value, fallback, { allowZero = false } = {}) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) return null;
  if (!allowZero && n === 0) return null;
  return n;
}

/**
 * 从环境变量解析 relay 选项（不含 HOST/PORT），供 relay 与合并服务共用。
 * 成功返回 { options, defaultTargetRaw }，失败返回 { error }。
 */
export function loadRelayOptionsFromEnv(env = process.env) {
  const maxBodyBytes = parsePositiveInt(env.RELAY_MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES, { allowZero: true });
  if (maxBodyBytes === null) {
    return { error: 'RELAY_MAX_BODY_BYTES must be a non-negative integer (bytes)' };
  }
  const upstreamTimeoutMs = parsePositiveInt(env.RELAY_UPSTREAM_TIMEOUT_MS, DEFAULT_UPSTREAM_TIMEOUT_MS, {
    allowZero: true,
  });
  if (upstreamTimeoutMs === null) {
    return { error: 'RELAY_UPSTREAM_TIMEOUT_MS must be a non-negative integer (ms)' };
  }
  const allowedHosts = String(env.RELAY_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const insecureTls = ['1', 'true', 'yes', 'on'].includes(String(env.RELAY_INSECURE_TLS || '').toLowerCase());

  let defaultTarget = null;
  let defaultTargetRaw = '';
  if (env.RELAY_TARGET && env.RELAY_TARGET.trim() !== '') {
    defaultTargetRaw = env.RELAY_TARGET.trim();
    const parsed = parseTargetBase(defaultTargetRaw);
    if (parsed.error) {
      return { error: `invalid RELAY_TARGET: ${parsed.error}` };
    }
    defaultTarget = parsed;
  }

  return {
    options: {
      allowedHosts,
      maxBodyBytes,
      upstreamTimeoutMs,
      insecureTls,
      defaultTarget,
    },
    defaultTargetRaw,
  };
}

export function loadConfigFromEnv(env = process.env) {
  const host = env.RELAY_HOST || DEFAULT_HOST;
  const port = parsePositiveInt(env.RELAY_PORT, DEFAULT_PORT, { allowZero: true });
  if (port === null || port > 65535) {
    return { error: 'RELAY_PORT must be an integer between 0 and 65535' };
  }
  const loaded = loadRelayOptionsFromEnv(env);
  if (loaded.error) return loaded;
  return {
    config: {
      host,
      port,
      ...loaded.options,
    },
    defaultTargetRaw: loaded.defaultTargetRaw,
  };
}
