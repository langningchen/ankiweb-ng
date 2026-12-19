#!/usr/bin/env node
// Anki Web NG 同步转发服务器（relay）独立入口
//
// 转发逻辑位于 server/relay-core.mjs（与同源合并服务 server/app.mjs 共用）。
// 本文件保留独立 relay 的命令行与启动行为：默认监听 127.0.0.1:8081。
//
// 环境变量：
//   RELAY_HOST              监听地址，默认 127.0.0.1
//   RELAY_PORT              监听端口，默认 8081（0 表示随机端口，启动日志打印实际端口）
//   RELAY_TARGET            默认上游（http/https 绝对 URL，可带路径；默认空）
//   RELAY_ALLOWED_HOSTS     逗号分隔的上游 host 白名单（默认空=允许任意 http/https）
//   RELAY_MAX_BODY_BYTES    单个请求体上限（字节），默认 268435456（256MB；0=不限制）
//   RELAY_UPSTREAM_TIMEOUT_MS  上游连接/响应超时（毫秒），默认 120000；0=不限制
//   RELAY_INSECURE_TLS      设为 1/true 时跳过上游 HTTPS 证书校验（仅用于自签证书的自建服务）

import { pathToFileURL } from 'node:url';
import { createRelay, createLogger, loadConfigFromEnv } from './relay-core.mjs';

export {
  createRelay,
  handleRelayRequest,
  isRelayRoutePath,
  loadConfigFromEnv,
  parseTargetBase,
  resolvePathTarget,
} from './relay-core.mjs';

const log = createLogger('relay');

async function main() {
  const loaded = loadConfigFromEnv(process.env);
  if (loaded.error) {
    log(`configuration error: ${loaded.error}`);
    process.exit(1);
  }
  const { config, defaultTargetRaw } = loaded;
  const server = createRelay({ ...config, logger: log });

  server.once('listening', () => {
    const address = server.address();
    const shownHost =
      typeof address === 'object' && address
        ? address.family === 'IPv6'
          ? `[${address.address}]`
          : address.address
        : config.host;
    const shownPort = typeof address === 'object' && address ? address.port : config.port;
    log(`listening on http://${shownHost}:${shownPort}`);
    log(
      `config: defaultTarget=${defaultTargetRaw || '(none)'} allowedHosts=${
        config.allowedHosts.length ? config.allowedHosts.join(',') : '(any)'
      } maxBodyBytes=${config.maxBodyBytes || 'unlimited'} upstreamTimeoutMs=${
        config.upstreamTimeoutMs || 'unlimited'
      } insecureTls=${config.insecureTls}`,
    );
  });

  server.listen(config.port, config.host);

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`received ${signal}, shutting down`);
    server.close(() => {
      log('closed');
      process.exit(0);
    });
    // 强制关闭仍未结束的 keep-alive/流式连接，避免退出挂起。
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
    log(`fatal: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}
