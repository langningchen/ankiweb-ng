#!/usr/bin/env node
// Anki Web NG 同源合并服务（应用预览 + 同步转发）
//
// 同一个 Node（18+，零依赖）HTTP 服务同时提供：
//   1. 静态文件：dist/ 构建产物（SPA 回退 index.html；hash 资源可缓存；index.html 不缓存；禁止 ../ 路径穿越）
//   2. 同步转发：/t/<base64url(target)>/<rest>（relay 同语义）、/relay/t/... 兼容前缀、/health
//
// 默认监听 HOST=127.0.0.1 PORT=4173（可用 --host/--port 或 HOST/PORT 环境变量覆盖）。
// 转发相关环境变量与 server/relay.mjs 相同：
//   RELAY_ALLOWED_HOSTS / RELAY_MAX_BODY_BYTES / RELAY_UPSTREAM_TIMEOUT_MS / RELAY_INSECURE_TLS / RELAY_TARGET
//
// 用法：
//   pnpm build && node server/app.mjs
//   node server/app.mjs --port 4173 --host 127.0.0.1
//   APP_DIST_DIR=/path/to/dist node server/app.mjs
//
// 注意：本文件只是本地/自托管 Node 入口；Cloudflare Workers 部署见 worker/index.mjs 与 docs/CLOUDFLARE.md。

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createLogger,
  handleRelayRequest,
  isRelayRoutePath,
  loadRelayOptionsFromEnv,
  truncatePath,
} from './relay-core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_APP_HOST = '127.0.0.1';
const DEFAULT_APP_PORT = 4173;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.zst': 'application/zstd',
};

function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function sendText(res, status, text, extraHeaders = {}) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': String(body.length),
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function logStatic(logger, req, pathname, status, start, bytes) {
  const elapsed = nowMs() - start;
  logger(`${req.method} ${truncatePath(pathname)} -> ${status} ${elapsed}ms ${bytes}B`);
}

/**
 * 把原始请求路径解码/规范化为安全的路径段。
 * 显式拒绝 ../、反斜杠、NUL 与畸形百分号编码（即使 URL 解析器会先归一化 ..）。
 */
function decodeStaticPath(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/')) return { error: 'invalid path', status: 400 };
  const rawPath = rawUrl.split('?')[0].split('#')[0];
  if (rawPath.includes('\0') || rawPath.includes('\\')) return { error: 'invalid path', status: 400 };
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { error: 'invalid path encoding', status: 400 };
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return { error: 'invalid path', status: 400 };
  const segments = [];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return { error: 'path traversal is forbidden', status: 403 };
    segments.push(seg);
  }
  return { segments };
}

function looksLikeAssetPath(segments) {
  if (segments.length === 0) return false;
  if (segments[0] === 'assets' || segments[0] === 'i18n') return true;
  return segments[segments.length - 1].includes('.');
}

function cacheControlFor(pathname, ext, isIndex) {
  if (isIndex || ext === '.html') return 'no-cache, no-store, must-revalidate';
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (pathname === '/media-sw.js') return 'no-cache';
  return 'public, max-age=3600';
}

function parseSingleRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null; // 多段或不支持的格式：忽略 Range，返回完整文件
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'invalid';
  if (size === 0) return 'invalid';
  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) return 'invalid';
    if (rawEnd === '') {
      end = size - 1;
    } else {
      end = Math.min(Number(rawEnd), size - 1);
      if (!Number.isSafeInteger(end) || end < start) return 'invalid';
    }
  }
  return { start, end };
}

async function resolveStaticFile(distRoot, segments) {
  const rel = segments.length === 0 ? 'index.html' : segments.join('/');
  const filePath = path.resolve(distRoot, rel);
  if (filePath !== distRoot && !filePath.startsWith(distRoot + path.sep)) {
    return { forbidden: true };
  }
  try {
    const st = await fsp.stat(filePath);
    if (st.isFile()) {
      return { filePath, size: st.size, isIndex: rel === 'index.html', rel };
    }
    if (st.isDirectory()) {
      const indexFile = path.join(filePath, 'index.html');
      try {
        const ist = await fsp.stat(indexFile);
        if (ist.isFile()) {
          return { filePath: indexFile, size: ist.size, isIndex: rel === '', rel: `${rel}/index.html` };
        }
      } catch {
        /* not a directory index */
      }
    }
  } catch {
    /* not found */
  }
  return null;
}

async function serveFile(req, res, distRoot, file, pathname, logger) {
  const start = nowMs();
  const ext = path.extname(file.filePath).toLowerCase();
  const headers = {
    'content-type': mimeFor(file.filePath),
    'cache-control': cacheControlFor(pathname, ext, file.isIndex),
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  };
  let status = 200;
  let startByte = 0;
  let endByte = file.size - 1;
  const rangeHeader = req.headers.range;
  if (rangeHeader !== undefined) {
    const parsed = parseSingleRange(rangeHeader, file.size);
    if (parsed === 'invalid') {
      res.writeHead(416, {
        'content-type': 'text/plain; charset=utf-8',
        'content-range': `bytes */${file.size}`,
        'content-length': '0',
        'x-content-type-options': 'nosniff',
      });
      res.end();
      logStatic(logger, req, pathname, 416, start, 0);
      return;
    }
    if (parsed) {
      status = 206;
      startByte = parsed.start;
      endByte = parsed.end;
      headers['content-range'] = `bytes ${startByte}-${endByte}/${file.size}`;
    }
  }
  const contentLength = file.size === 0 ? 0 : endByte - startByte + 1;
  headers['content-length'] = String(contentLength);
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || contentLength === 0) {
    res.end();
    logStatic(logger, req, pathname, status, start, 0);
    return;
  }
  await new Promise((resolve) => {
    const stream = fs.createReadStream(file.filePath, { start: startByte, end: endByte });
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    stream.on('error', () => {
      if (!res.destroyed) res.destroy();
      done();
    });
    res.on('close', () => {
      stream.destroy();
      done();
    });
    stream.on('end', () => {
      if (!res.writableEnded) res.end();
      done();
    });
    stream.pipe(res);
  });
  logStatic(logger, req, pathname, status, start, contentLength);
}

async function handleStaticRequest(req, res, { distRoot, logger }) {
  const start = nowMs();
  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', 'http://app.local').pathname;
  } catch {
    req.resume();
    sendText(res, 400, 'Bad Request');
    logStatic(logger, req, '/', 400, start, 0);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    req.resume();
    sendText(res, 405, 'Method Not Allowed', { allow: 'GET, HEAD' });
    logStatic(logger, req, pathname, 405, start, 0);
    return;
  }
  req.resume();

  const decoded = decodeStaticPath(req.url || '/');
  if (decoded.error) {
    sendText(res, decoded.status, decoded.error === 'path traversal is forbidden' ? 'Forbidden' : 'Bad Request');
    logStatic(logger, req, pathname, decoded.status, start, 0);
    return;
  }
  const { segments } = decoded;

  const file = await resolveStaticFile(distRoot, segments);
  if (file && file.forbidden) {
    sendText(res, 403, 'Forbidden');
    logStatic(logger, req, pathname, 403, start, 0);
    return;
  }
  if (file) {
    await serveFile(req, res, distRoot, file, pathname, logger);
    return;
  }

  // 缺失的静态资源（带扩展名，或 /assets/、/i18n/ 下）返回 404；其余无扩展名路径按 SPA 路由回退 index.html。
  if (looksLikeAssetPath(segments)) {
    sendText(res, 404, 'Not Found');
    logStatic(logger, req, pathname, 404, start, 0);
    return;
  }
  const indexFile = await resolveStaticFile(distRoot, []);
  if (!indexFile || !indexFile.filePath) {
    sendText(res, 404, 'Not Found');
    logStatic(logger, req, pathname, 404, start, 0);
    return;
  }
  await serveFile(req, res, distRoot, { ...indexFile, isIndex: true }, pathname, logger);
}

/**
 * 创建同源合并服务（静态 dist/ + relay）。返回 http.Server；调用方负责 listen。
 */
export function createAppServer(config = {}) {
  const distDir = path.resolve(config.distDir || path.join(REPO_ROOT, 'dist'));
  const logger = config.logger || createLogger('app');
  const relayLogger = config.relayLogger || createLogger('relay');
  const relayConfig = {
    allowedHosts: [],
    maxBodyBytes: undefined,
    upstreamTimeoutMs: undefined,
    insecureTls: false,
    defaultTarget: null,
    ...(config.relay || {}),
    logger: relayLogger,
  };
  const distRoot = fs.realpathSync(distDir);

  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://app.local').pathname;
    } catch {
      req.resume();
      sendText(res, 400, 'Bad Request');
      return;
    }
    if (isRelayRoutePath(pathname)) {
      handleRelayRequest(req, res, relayConfig);
      return;
    }
    handleStaticRequest(req, res, { distRoot, logger }).catch((err) => {
      logger(`static handler error: ${err && err.message ? err.message : err}`);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else if (!res.destroyed) res.destroy();
    });
  });
  server.on('clientError', (err, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    } else {
      socket.destroy();
    }
  });
  return { server, distDir: distRoot, relayConfig };
}

function usage() {
  return [
    '用法: node server/app.mjs [选项]',
    '',
    '同源合并服务：提供 dist/ 静态应用与 /t/ 同步转发、/health。',
    '',
    '选项:',
    '  --host <地址>   监听地址（默认 HOST 或 127.0.0.1）',
    '  --port <端口>   监听端口（默认 PORT 或 4173；0 表示随机端口）',
    '  --dir <目录>    dist 目录（默认 APP_DIST_DIR 或仓库根目录 dist/）',
    '  -h, --help      显示本帮助',
    '',
    '环境变量: HOST / PORT / APP_DIST_DIR；转发配置 RELAY_ALLOWED_HOSTS、RELAY_MAX_BODY_BYTES、',
    '          RELAY_UPSTREAM_TIMEOUT_MS、RELAY_INSECURE_TLS、RELAY_TARGET（同 server/relay.mjs）。',
  ].join('\n');
}

function parsePort(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 65535) return null;
  return n;
}

export function parseAppArgs(argv, env = process.env) {
  const result = {
    host: env.HOST || DEFAULT_APP_HOST,
    port: parsePort(env.PORT, DEFAULT_APP_PORT),
    distDir: env.APP_DIST_DIR || path.join(REPO_ROOT, 'dist'),
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const inlineValue = eq === -1 ? null : arg.slice(eq + 1);
    const takeValue = () => {
      if (inlineValue !== null) return inlineValue;
      if (i + 1 >= argv.length) return null;
      i += 1;
      return argv[i];
    };
    if (name === '-h' || name === '--help') {
      result.help = true;
      continue;
    }
    if (name === '--host') {
      const value = takeValue();
      if (value === null || value === '') return { error: '--host requires a value' };
      result.host = value;
    } else if (name === '--port') {
      const value = takeValue();
      const parsed = parsePort(value, null);
      if (value === null || parsed === null) return { error: '--port must be an integer between 0 and 65535' };
      result.port = parsed;
    } else if (name === '--dir' || name === '--dist') {
      const value = takeValue();
      if (value === null || value === '') return { error: `${name} requires a directory` };
      result.distDir = value;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  if (result.port === null) return { error: 'PORT must be an integer between 0 and 65535' };
  return result;
}

async function main() {
  const log = createLogger('app');
  const args = parseAppArgs(process.argv.slice(2), process.env);
  if (args.error) {
    process.stderr.write(`[app] error: ${args.error}\n${usage()}\n`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(usage() + '\n');
    return;
  }
  const loaded = loadRelayOptionsFromEnv(process.env);
  if (loaded.error) {
    log(`configuration error: ${loaded.error}`);
    process.exit(1);
  }
  const distDir = path.resolve(args.distDir);
  let indexPath = path.join(distDir, 'index.html');
  let distReady = false;
  try {
    distReady = fs.statSync(distDir).isDirectory() && fs.statSync(indexPath).isFile();
  } catch {
    distReady = false;
  }
  if (!distReady) {
    log(`error: dist/ not found or missing index.html: ${distDir}`);
    log('请先运行 "pnpm build" 生成 dist/，或用 --dir/APP_DIST_DIR 指定构建产物目录');
    process.exit(1);
  }

  const appLog = log;
  const relayLog = createLogger('relay');
  const { server } = createAppServer({
    distDir,
    logger: appLog,
    relayLogger: relayLog,
    relay: loaded.options,
  });

  server.once('error', (err) => {
    appLog(`server error: ${err.code || ''} ${err.message}`);
    process.exit(1);
  });

  server.once('listening', () => {
    const address = server.address();
    const shownHost =
      typeof address === 'object' && address
        ? address.family === 'IPv6'
          ? `[${address.address}]`
          : address.address
        : args.host;
    const shownPort = typeof address === 'object' && address ? address.port : args.port;
    appLog(`listening on http://${shownHost}:${shownPort}`);
    appLog(
      `config: dist=${distDir} allowedHosts=${
        loaded.options.allowedHosts.length ? loaded.options.allowedHosts.join(',') : '(any)'
      } maxBodyBytes=${loaded.options.maxBodyBytes || 'unlimited'} upstreamTimeoutMs=${
        loaded.options.upstreamTimeoutMs || 'unlimited'
      } insecureTls=${loaded.options.insecureTls}`,
    );
  });

  server.listen(args.port, args.host);

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    appLog(`received ${signal}, shutting down`);
    server.close(() => {
      appLog('closed');
      process.exit(0);
    });
    const timer = setTimeout(() => {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      process.exit(0);
    }, 3000);
    timer.unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    process.stdout.write(`[app] fatal: ${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  });
}
