// Anki Web NG Cloudflare Worker 入口：静态资产（dist/）与同源同步转发（/t/）合一
//
// 部署：pnpm build && wrangler deploy（配置见根目录 wrangler.toml；说明见 docs/CLOUDFLARE.md）
//
// 路由：
//   /health                         -> 200 JSON（不转发）
//   /t/<base64url(target)>/<rest>   -> 转发到 <target>/<rest>（与 server/relay-core.mjs 同语义）
//   /relay/t/<base64url(target)>/.. -> 兼容前缀（忽略 /relay）
//   其它路径                         -> env.ASSETS.fetch(request)（静态文件 + SPA 回退，由 assets 配置处理）
//
// 说明：Worker 只做 HTTP 转发，不存储数据、不解析同步协议、不做认证。
// - 不跟随重定向（redirect: "manual"），透传上游状态码（含 308）与 Location/anki-original-size 等响应头。
// - 剥离 host/origin/referer/cookie/x-anki-target 与 hop-by-hop / Cloudflare 边缘头；保留 content-type、anki-sync 等。
// - Worker 无法访问 localhost/内网地址；自建同步服务器必须公网可达（本地 fixture 只在 server/test.mjs 测试）。
// - RELAY_ALLOWED_HOSTS 可在 wrangler.toml [vars] 或 dashboard/secret 配置，默认空=允许任意 http/https（公网建议白名单）。

const DEFAULT_MAX_BODY_BYTES = 256 * 1024 * 1024; // 256MB（仍受 Cloudflare 平台请求体上限约束）
const DEFAULT_UPSTREAM_TIMEOUT_MS = 120000;
const START_TIME = Date.now();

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

// 不向上游转发的请求头：
// - host：Workers 禁止手动设置 Host，且由上游地址决定
// - origin / referer / cookie：避免泄露浏览器页面来源与 cookie
// - x-anki-target：relay 内部控制头（Worker 只按 /t/ 路径选目标）
// - accept-encoding：让上游返回未压缩响应，避免运行时自动解压与透传头不一致
// - cf-* / x-forwarded-* / x-real-ip / true-client-ip / cdn-loop：不向自建上游泄露边缘信息
const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'origin',
  'referer',
  'cookie',
  'x-anki-target',
  'accept-encoding',
  'x-real-ip',
  'true-client-ip',
  'cdn-loop',
]);
const STRIPPED_REQUEST_PREFIXES = ['cf-', 'x-forwarded-'];

const CORS_BASE_ALLOW_HEADERS = ['content-type', 'anki-sync', 'anki-original-size', 'x-anki-target'];
const CORS_EXPOSE_HEADERS = 'anki-original-size, location, content-type, x-anki-relay-error';

// Cloudflare 边缘/Cloudflare 生成的错误状态码（不是目标同步服务器返回的协议响应）
const EDGE_ERROR_STATUSES = new Set([520, 521, 522, 523, 524, 525, 526, 527, 530]);

const RAW_IP_HINT =
  'Cloudflare Workers cannot fetch bare IP addresses. Give the sync server a public domain name with HTTPS (e.g. nginx on 443 reverse-proxying to the sync port) or expose it via Cloudflare Tunnel (cloudflared), or use a self-hosted relay (node server/relay.mjs / server/app.mjs) and point the client relay URL at it.';
const EDGE_ERROR_HINT =
  'Cloudflare could not reach the sync server. Use a public HTTPS domain name (not a bare IP), expose the server via Cloudflare Tunnel (cloudflared), or use a self-hosted relay (node server/relay.mjs / server/app.mjs) that can reach it.';
const UNREACHABLE_HINT =
  'The sync server could not be reached from this Cloudflare Worker. Check the target URL/port and that the server is publicly reachable; alternatively expose it via Cloudflare Tunnel or use a self-hosted relay.';
const TIMEOUT_HINT =
  'The sync server did not respond in time. Check the target server or increase RELAY_UPSTREAM_TIMEOUT_MS.';

function base64UrlDecode(token) {
  try {
    const clean = token.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(clean)) return null;
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

/** 解析并校验上游目标 URL（与 server/relay-core.mjs parseTargetBase 相同规则）。 */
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
  const basePath = url.pathname.replace(/\/+$/, '');
  const base = url.protocol + '//' + url.host + basePath;
  return {
    url,
    base,
    basePath,
    host: url.host,
    hostname: url.hostname.replace(/^\[|\]$/g, ''),
    protocol: url.protocol,
  };
}

function parseTargetTokenPath(afterT) {
  const slashIdx = afterT.indexOf('/');
  const token = slashIdx === -1 ? afterT : afterT.slice(0, slashIdx);
  let restPath = slashIdx === -1 ? '' : afterT.slice(slashIdx);
  if (restPath === '') restPath = '/';
  if (!restPath.startsWith('/')) return { error: 'invalid target path' };
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(token)) {
    return { error: 'invalid target token (expect base64url)' };
  }
  const decoded = base64UrlDecode(token.replace(/=+$/, ''));
  if (decoded === null) return { error: 'invalid target token (expect base64url)' };
  const target = parseTargetBase(decoded);
  if (target.error) return { error: 'invalid target token: ' + target.error };
  return { target, restPath };
}

/** 从请求路径解析目标；返回 { target, restPath } 或 { error }，不是 /t/ 路径时返回 null。 */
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

function isAllowedHost(target, allowedHosts) {
  if (allowedHosts.length === 0) return true;
  return allowedHosts.includes(target.host.toLowerCase()) || allowedHosts.includes(target.hostname.toLowerCase());
}

/* ---- Upstream redirect handling (same semantics as server/relay-core.mjs) --
 * Upstream 307/308 server-base redirects (AnkiWeb shards: sync.ankiweb.net ->
 * sync26.ankiweb.net) are rewritten to same-origin /t/<new base>/<rest> URLs
 * so browser XHR follows them through the relay instead of failing CORS.
 * The base mapping is cached per isolate; correctness does not depend on it. */

const REDIRECT_BASE_CACHE_TTL_MS = 10 * 60 * 1000;
const REDIRECT_BASE_CACHE_MAX = 64;
const redirectBaseCache = new Map();

function base64UrlEncode(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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

function corsHeaders(request) {
  const headers = new Headers();
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  headers.set('access-control-expose-headers', CORS_EXPOSE_HEADERS);
  headers.set('access-control-max-age', '600');
  const allow = CORS_BASE_ALLOW_HEADERS.slice();
  const requested = String(request.headers.get('access-control-request-headers') || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of requested) {
    if (!allow.includes(h)) allow.push(h);
  }
  headers.set('access-control-allow-headers', allow.join(', '));
  if (String(request.headers.get('access-control-request-private-network') || '').toLowerCase() === 'true') {
    headers.set('access-control-allow-private-network', 'true');
  }
  return headers;
}

function jsonResponse(request, status, payload, extraHeaders) {
  const headers = corsHeaders(request);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  if (extraHeaders) {
    for (const name of Object.keys(extraHeaders)) headers.set(name, extraHeaders[name]);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

/**
 * 统一 relay 错误响应：JSON {error, code, detail?, hint?, ...extra} + x-anki-relay-error: <code> + CORS。
 * 保持旧字段（error/maxBodyBytes/host 等）以兼容现有调用方与测试。
 */
function relayErrorResponse(request, status, info, extraHeaders) {
  const payload = { error: String(info.error), code: String(info.code) };
  if (info.detail !== undefined && info.detail !== null && info.detail !== '') payload.detail = String(info.detail);
  if (info.hint !== undefined && info.hint !== null && info.hint !== '') payload.hint = String(info.hint);
  for (const key of Object.keys(info)) {
    if (key === 'error' || key === 'code' || key === 'detail' || key === 'hint') continue;
    if (info[key] !== undefined) payload[key] = info[key];
  }
  const headers = { ...(extraHeaders || {}), 'x-anki-relay-error': String(info.code) };
  return jsonResponse(request, status, payload, headers);
}

/**
 * 判断 hostname 是否为裸 IP 字面量（IPv4 或 IPv6，可带方括号）。Cloudflare Workers 的 fetch
 * 不允许直接访问裸 IP（会返回 403 error code 1003/1010），因此需要提前归类为 502。
 */
export function isBareIpHostname(hostname) {
  if (typeof hostname !== 'string') return false;
  let host = hostname.trim();
  if (host === '') return false;
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.includes(':')) {
    // IPv6 字面量（忽略 zone id），只接受十六进制/冒号/点（IPv4-mapped）
    const v6 = host.split('%')[0];
    return v6.includes(':') && /^[0-9a-f:.]+$/i.test(v6);
  }
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key !== undefined ? headers[key] : null;
}

/**
 * 判断上游响应是否是 Cloudflare 边缘/代理错误，而不是目标同步服务器自己的响应。
 * 只对可疑状态码（403/429/5xx、520-530、cf-mitigated）读取 body 前缀再判断，避免误伤
 * 真实的目标 403/400（如 AnkiWeb 的 text/plain "403"/"400" 或带 sync 头的响应）。
 */
export function isCloudflareEdgeErrorResponse({ status, contentType, bodyText, headers } = {}) {
  if (EDGE_ERROR_STATUSES.has(status)) return true;
  if (headerValue(headers, 'cf-mitigated')) return true;
  const ct = typeof contentType === 'string' ? contentType.toLowerCase() : '';
  const text = typeof bodyText === 'string' ? bodyText : '';
  const suspiciousStatus = status === 403 || status === 429 || (status >= 500 && status <= 599);
  if (!suspiciousStatus) return false;
  if (ct.startsWith('text/plain')) {
    // Cloudflare 生成的 "error code: 1010" / "error code: 1003" 等
    return /^\s*error code:\s*\d+/i.test(text);
  }
  if (ct.startsWith('text/html')) {
    // Cloudflare 错误/挑战页面特征（普通目标 nginx 403 页面不含这些标记）
    return (
      /cf-error-details/i.test(text) ||
      /error code:\s*\d+/i.test(text) ||
      /Attention Required!\s*\|\s*Cloudflare/i.test(text) ||
      /Just a moment\.\.\./i.test(text)
    );
  }
  return false;
}

/**
 * 读取上游响应体前缀用于边缘错误检测；若不是边缘错误，replayBody() 可无损重建响应体
 * （前缀 + 剩余流），保证真实目标响应原样透传。
 */
async function readUpstreamPrefix(upstream, maxBytes) {
  if (!upstream.body) {
    return {
      text: '',
      bytes: new Uint8Array(0),
      finished: true,
      cancel: async () => {},
      replayBody: () => null,
    };
  }
  const reader = upstream.body.getReader();
  const chunks = [];
  let total = 0;
  let finished = false;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) {
      finished = true;
      break;
    }
    if (value && value.byteLength) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  };
  if (finished) {
    return {
      text,
      bytes,
      finished,
      cancel,
      replayBody: () => (bytes.byteLength > 0 ? bytes : null),
    };
  }
  const replayBody = () =>
    new ReadableStream({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(bytes);
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) controller.close();
          else if (value && value.byteLength) controller.enqueue(value);
        } catch (err) {
          controller.error(err);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
  return { text, bytes, finished, cancel, replayBody };
}

function handleHealth(request) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const payload = JSON.stringify({
      status: 'ok',
      service: 'anki-sync-relay',
      runtime: 'cloudflare-workers',
      uptimeSec: Math.round((Date.now() - START_TIME) / 1000),
    });
    const headers = corsHeaders(request);
    headers.set('content-type', 'application/json; charset=utf-8');
    headers.set('cache-control', 'no-store');
    headers.set('content-length', String(new TextEncoder().encode(payload).byteLength));
    return new Response(request.method === 'HEAD' ? null : payload, { status: 200, headers });
  }
  return jsonResponse(request, 405, { error: 'method not allowed for /health' }, { allow: 'GET, HEAD' });
}

/**
 * 提供 anki_core.wasm（约 35 MB，超过 Workers 静态资产单文件 25 MiB 上限）。
 *
 * 构建脚本 worker/prepare-assets.mjs 会生成 dist/anki_core.wasm.gz（约 10 MB），
 * 并通过 dist/.assetsignore 把原始 .wasm 排除出 Workers 资产上传；本函数把
 * /anki_core.wasm 请求映射到 .wasm.gz 资产，带 Content-Encoding: gzip 返回，
 * 浏览器 fetch 会自动解压得到原始 wasm 字节。本地 Node 合并服务仍直接提供原始 .wasm。
 */
async function handleWasmAsset(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const gzUrl = new URL(request.url);
  gzUrl.pathname = '/anki_core.wasm.gz';
  gzUrl.search = '';
  let assetRes = null;
  try {
    assetRes = await env.ASSETS.fetch(
      new Request(gzUrl.toString(), { method: 'GET', headers: { 'accept-encoding': 'identity' } }),
    );
  } catch {
    assetRes = null;
  }
  if (!assetRes || !assetRes.ok) {
    // 没有预压缩资产（例如未运行 prepare-assets 的 wrangler dev）：回退到原始资产。
    return env.ASSETS.fetch(request);
  }
  const headers = new Headers();
  headers.set('content-type', 'application/wasm');
  headers.set('content-encoding', 'gzip');
  headers.set('cache-control', 'public, max-age=3600');
  headers.set('x-content-type-options', 'nosniff');
  const length = assetRes.headers.get('content-length');
  if (length) headers.set('content-length', length);
  const etag = assetRes.headers.get('etag');
  if (etag) headers.set('etag', etag);
  if (request.method === 'HEAD') {
    if (assetRes.body) {
      try {
        assetRes.body.cancel();
      } catch {
        /* ignore */
      }
    }
    // encodeBody: "manual" 防止 Workers 运行时按 Content-Encoding 再次压缩（否则会双重 gzip）。
    return new Response(null, { status: 200, headers, encodeBody: "manual" });
  }
  return new Response(assetRes.body, { status: 200, headers, encodeBody: "manual" });
}

function parseNonNegInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) return null;
  return n;
}

function loadRelayConfig(env) {
  const e = env || {};
  const allowedHosts = String(e.RELAY_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const maxBodyBytes = parseNonNegInt(e.RELAY_MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES);
  if (maxBodyBytes === null) {
    return { error: 'RELAY_MAX_BODY_BYTES must be a non-negative integer (bytes)' };
  }
  const upstreamTimeoutMs = parseNonNegInt(e.RELAY_UPSTREAM_TIMEOUT_MS, DEFAULT_UPSTREAM_TIMEOUT_MS);
  if (upstreamTimeoutMs === null) {
    return { error: 'RELAY_UPSTREAM_TIMEOUT_MS must be a non-negative integer (ms)' };
  }
  return { config: { allowedHosts, maxBodyBytes, upstreamTimeoutMs } };
}

async function handleRelay(request, env, url) {
  const loaded = loadRelayConfig(env);
  if (loaded.error) {
    return relayErrorResponse(request, 500, {
      error: 'relay configuration error: ' + loaded.error,
      code: 'relay-config-error',
      detail: loaded.error,
      hint: 'Fix the RELAY_* variables in wrangler.toml or the Cloudflare dashboard.',
    });
  }
  const config = loaded.config;
  const pathname = url.pathname;
  const search = url.search || '';

  const pathTarget = resolvePathTarget(pathname);
  let target = null;
  let restPath = pathname;
  let targetError = null;
  if (pathTarget) {
    if (pathTarget.error) targetError = pathTarget.error;
    else {
      target = pathTarget.target;
      restPath = pathTarget.restPath;
    }
  } else {
    targetError = 'no sync target: use /t/<base64url(target)>/... path';
  }
  if (targetError) {
    return relayErrorResponse(request, 400, {
      error: targetError,
      code: 'invalid-target',
      detail: targetError,
      hint: 'Use /t/<base64url(http(s)://host[:port][/path])>/... with an absolute http/https target (no credentials, query string or fragment).',
    });
  }
  if (!isAllowedHost(target, config.allowedHosts)) {
    return relayErrorResponse(request, 403, {
      error: 'target host is not in RELAY_ALLOWED_HOSTS',
      code: 'target-not-allowed',
      host: target.host,
      hint: 'Add the target host to RELAY_ALLOWED_HOSTS or remove the allowlist.',
    });
  }

  // Follow a previously seen server-base redirect directly (skip the extra 307/308 round trip).
  const requestedTargetBase = target.base;
  const cachedRedirectBase = lookupCachedRedirectBase(target.base);
  if (cachedRedirectBase) {
    const redirected = parseTargetBase(cachedRedirectBase);
    if (!redirected.error && isAllowedHost(redirected, config.allowedHosts)) target = redirected;
  }

  // CORS 预检：不转发上游，直接 204（上面已完成 target 合法性校验）
  const isPreflight =
    request.method === 'OPTIONS' &&
    (request.headers.has('access-control-request-method') || request.headers.has('origin'));
  if (isPreflight) {
    const headers = corsHeaders(request);
    headers.set('content-length', '0');
    return new Response(null, { status: 204, headers });
  }

  // 裸 IP 目标：Cloudflare Workers fetch 会拒绝（1003/1010）——直接归为 502，
  // 避免把 Cloudflare 边缘 403 透传给同步核心后被误判为凭据错误。
  if (isBareIpHostname(target.hostname) || isBareIpHostname(target.host)) {
    return relayErrorResponse(request, 502, {
      error: 'upstream target is a bare IP address',
      code: 'raw-ip-unsupported',
      detail:
        'Cloudflare Workers cannot fetch bare IP targets (' +
        target.host +
        '); use a domain name with HTTPS or Cloudflare Tunnel',
      hint: RAW_IP_HINT,
    });
  }

  const upstreamUrl = target.base + restPath + search;
  const outHeaders = new Headers();
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || STRIPPED_REQUEST_HEADERS.has(lower)) continue;
    if (STRIPPED_REQUEST_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;
    outHeaders.set(name, value);
  }
  // 注意：不设置 Host（Workers 不允许手动设置）；由运行时按 upstreamUrl 生成。

  const maxBodyBytes = config.maxBodyBytes;
  const declaredLength = Number(request.headers.get('content-length'));
  if (maxBodyBytes > 0 && Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    return relayErrorResponse(
      request,
      413,
      {
        error: 'request body too large',
        code: 'request-body-too-large',
        maxBodyBytes,
        detail: 'maxBodyBytes=' + maxBodyBytes,
        hint: 'Request body exceeds RELAY_MAX_BODY_BYTES (or the Cloudflare platform request body limit).',
      },
      { connection: 'close' },
    );
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body = null;
  let exceeded = false;
  if (hasBody && request.body) {
    if (maxBodyBytes > 0) {
      let seen = 0;
      const limiter = new TransformStream({
        transform(chunk, controller) {
          seen += chunk.byteLength;
          if (seen > maxBodyBytes) {
            exceeded = true;
            controller.error(new Error('request body too large'));
            return;
          }
          controller.enqueue(chunk);
        },
      });
      body = request.body.pipeThrough(limiter);
    } else {
      body = request.body;
    }
  }

  const abortController = new AbortController();
  let timedOut = false;
  let timer = null;
  if (config.upstreamTimeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, config.upstreamTimeoutMs);
  }

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      headers: outHeaders,
      body: hasBody ? body : undefined,
      redirect: 'manual',
      signal: abortController.signal,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (exceeded) {
      return relayErrorResponse(
        request,
        413,
        {
          error: 'request body too large',
          code: 'request-body-too-large',
          maxBodyBytes,
          detail: 'maxBodyBytes=' + maxBodyBytes,
          hint: 'Request body exceeds RELAY_MAX_BODY_BYTES (or the Cloudflare platform request body limit).',
        },
        { connection: 'close' },
      );
    }
    if (timedOut || (err && (err.name === 'AbortError' || err.name === 'TimeoutError'))) {
      return relayErrorResponse(request, 504, {
        error: 'upstream timeout',
        code: 'upstream-timeout',
        detail: 'upstream request timed out after ' + config.upstreamTimeoutMs + 'ms',
        hint: TIMEOUT_HINT,
      });
    }
    const detail = err && (err.code || err.message) ? String(err.code || err.message) : 'unknown error';
    return relayErrorResponse(request, 502, {
      error: 'upstream connection failed',
      code: 'upstream-unreachable',
      detail,
      hint: UNREACHABLE_HINT,
    });
  }
  if (timer) clearTimeout(timer);
  // 流式请求体超限时 fetch 可能仍返回上游响应（请求体被截断）；统一按 413 处理并放弃上游响应。
  if (exceeded) {
    if (upstream.body) {
      try {
        await upstream.body.cancel();
      } catch {
        /* ignore */
      }
    }
    return relayErrorResponse(
      request,
      413,
      {
        error: 'request body too large',
        code: 'request-body-too-large',
        maxBodyBytes,
        detail: 'maxBodyBytes=' + maxBodyBytes,
        hint: 'Request body exceeds RELAY_MAX_BODY_BYTES (or the Cloudflare platform request body limit).',
      },
      { connection: 'close' },
    );
  }

  // 检测 Cloudflare 边缘/代理错误（520-530、403/429 "error code: N"、cf-mitigated），
  // 避免把边缘错误透传成 403 给同步核心而被误判为“用户名或密码错误”。
  // 仅对可疑状态码读取 body 前缀；真实目标响应通过 replayBody() 无损重建后原样透传。
  const upstreamStatus = upstream.status;
  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  const suspiciousStatus =
    upstreamStatus === 403 || upstreamStatus === 429 || (upstreamStatus >= 500 && upstreamStatus <= 599);
  const needsInspection =
    EDGE_ERROR_STATUSES.has(upstreamStatus) ||
    upstream.headers.has('cf-mitigated') ||
    (suspiciousStatus && (contentType.startsWith('text/plain') || contentType.startsWith('text/html')));
  let inspected = null;
  if (needsInspection) {
    inspected = await readUpstreamPrefix(upstream, EDGE_ERROR_STATUSES.has(upstreamStatus) ? 4096 : 65536);
    if (
      isCloudflareEdgeErrorResponse({
        status: upstreamStatus,
        contentType,
        bodyText: inspected.text,
        headers: upstream.headers,
      })
    ) {
      await inspected.cancel();
      const snippet = inspected.text.replace(/\s+/g, ' ').trim().slice(0, 200);
      const detail = 'upstream status ' + upstreamStatus + (snippet ? ': ' + snippet : '');
      return relayErrorResponse(request, 502, {
        error: 'upstream unreachable from Cloudflare edge',
        code: 'cloudflare-edge-error',
        detail,
        hint: EDGE_ERROR_HINT,
      });
    }
  }

  const responseHeaders = new Headers();
  for (const [name, value] of upstream.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    if (lower.startsWith('access-control-')) continue;
    responseHeaders.set(name, value);
  }
  if ((upstream.status === 307 || upstream.status === 308) && upstream.headers.has('location')) {
    const rewritten = rewriteRedirectLocation({
      location: upstream.headers.get('location'),
      upstreamUrl,
      restPath,
      search,
      pathname,
      allowedHosts: config.allowedHosts,
    });
    if (rewritten) {
      responseHeaders.set('location', rewritten.location);
      if (rewritten.cacheBase) {
        rememberCachedRedirectBase(requestedTargetBase, rewritten.cacheBase);
        rememberCachedRedirectBase(target.base, rewritten.cacheBase);
      }
    }
  }
  const cors = corsHeaders(request);
  for (const [name, value] of cors) responseHeaders.set(name, value);

  const nullBodyStatus = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  let responseBody = upstream.body;
  if (inspected) responseBody = inspected.replayBody();
  if (nullBodyStatus || method === 'HEAD') responseBody = null;
  return new Response(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    if (pathname === '/health') {
      return handleHealth(request);
    }
    if (pathname === '/anki_core.wasm') {
      return handleWasmAsset(request, env);
    }
    if (
      pathname.startsWith('/t/') ||
      pathname.startsWith('/relay/t/') ||
      resolvePathTarget(pathname) !== null
    ) {
      return handleRelay(request, env, url);
    }
    return env.ASSETS.fetch(request);
  },
};
