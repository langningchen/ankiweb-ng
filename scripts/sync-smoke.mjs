#!/usr/bin/env node
// End-to-end sync smoke test in a real browser: sync XHR anki_net bridge + relay + upstream sync server.
// Starts (or reuses) the test-only upstream fixture and the relay, opens public/wasi-sync-smoke.html
// in headless Chromium, uploads a deck, then downloads it into a fresh profile and verifies DeckTree.
// Usage: node scripts/sync-smoke.mjs [--require]
// Env: SYNC_SMOKE_UPSTREAM_URL=http://127.0.0.1:27701/  (reuse an already-running upstream; user/pass test:test)
//      CHROMIUM_PATH=...  override browser binary
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const requireAll = args.has('--require');
const fixtureBin = process.env.SYNC_SMOKE_FIXTURE_BIN || path.join(root, 'server', 'test-fixtures', 'upstream-sync-server', 'bin', 'test-upstream-sync-server');
const relayJs = path.join(root, 'server', 'relay.mjs');

let server = null;
let browser = null;
let fixtureProc = null;
let relayProc = null;
let fixtureBase = null;
let exitCode = 0;

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function waitTcp(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect({ host: '127.0.0.1', port });
      sock.once('connect', () => { sock.destroy(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) reject(new Error('timeout waiting for 127.0.0.1:' + port));
        else setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

async function waitHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error('timeout waiting for ' + url);
}

function collectLogs(proc, sink) {
  proc.stdout?.on('data', (chunk) => sink.push(String(chunk)));
  proc.stderr?.on('data', (chunk) => sink.push(String(chunk)));
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  let entries = [];
  try { entries = fs.readdirSync(cache).sort().reverse(); } catch { return undefined; }
  for (const entry of entries) {
    for (const candidate of [
      path.join(cache, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(cache, entry, 'chrome-linux64', 'chrome'),
      path.join(cache, entry, 'chrome-linux', 'chrome'),
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

async function createUpstream() {
  const external = process.env.SYNC_SMOKE_UPSTREAM_URL;
  if (external) return { url: external.replace(/\/+$/, '') + '/', logs: [] };
  if (!fs.existsSync(fixtureBin)) return null;
  const port = await freePort();
  fixtureBase = fs.mkdtempSync(path.join(os.tmpdir(), 'anki-sync-smoke-'));
  const logs = [];
  fixtureProc = spawn(fixtureBin, [], {
    env: { ...process.env, TEST_USER1: 'test:test', TEST_PORT: String(port), TEST_HOST: '127.0.0.1', TEST_BASE: fixtureBase },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  collectLogs(fixtureProc, logs);
  await waitTcp(port, 15000);
  return { url: 'http://127.0.0.1:' + port + '/', logs };
}

async function createRelay(upstreamUrl, fixturePort) {
  const port = await freePort();
  const logs = [];
  relayProc = spawn(process.execPath, [relayJs], {
    env: {
      ...process.env,
      RELAY_HOST: '127.0.0.1',
      RELAY_PORT: String(port),
      RELAY_TARGET: upstreamUrl,
      RELAY_ALLOWED_HOSTS: '127.0.0.1:' + fixturePort + ',127.0.0.1',
      RELAY_UPSTREAM_TIMEOUT_MS: '30000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  collectLogs(relayProc, logs);
  await waitHealth('http://127.0.0.1:' + port + '/health', 10000);
  return { port, logs };
}

async function main() {
  const upstream = await createUpstream();
  if (!upstream) {
    console.log('sync-smoke: SKIP - upstream fixture binary not built (' + fixtureBin + ') and SYNC_SMOKE_UPSTREAM_URL not set.');
    if (requireAll) process.exitCode = 1;
    return;
  }
  const upstreamUrl = new URL(upstream.url);
  const upstreamPort = Number(upstreamUrl.port || 80);
  const relayInfo = await createRelay(upstream.url, upstreamPort);
  const token = Buffer.from(upstream.url.replace(/\/+$/, '')).toString('base64url');
  const endpoint = 'http://127.0.0.1:' + relayInfo.port + '/t/' + token + '/';
  console.log('sync-smoke: upstream=' + upstream.url + ' relay=' + endpoint);

  const { chromium } = await import('@playwright/test');
  const { createServer } = await import('vite');
  server = await createServer({ root, logLevel: 'error', server: { port: 5196, strictPort: false, host: '127.0.0.1' } });
  await server.listen();
  const address = server.httpServer && server.httpServer.address();
  const vitePort = address && typeof address === 'object' ? address.port : 5196;
  const db = 'ankiweb-ng-sync-' + Date.now();
  const url = 'http://127.0.0.1:' + vitePort + '/wasi-sync-smoke.html?endpoint=' + encodeURIComponent(endpoint) + '&user=test&pass=test&db=' + encodeURIComponent(db);
  console.log('sync-smoke: opening ' + url);

  const executablePath = findChromium();
  browser = await chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.log('  page [pageerror] ' + err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') console.log('  page [console.error] ' + msg.text().slice(0, 400)); });
  page.on('requestfailed', (req) => { if (req.url().startsWith('http://127.0.0.1:' + relayInfo.port)) console.log('  [requestfailed] ' + req.method() + ' ' + req.url().slice(0, 160) + ' :: ' + (req.failure() && req.failure().errorText)); });
  page.on('request', (req) => { if (req.url().startsWith('http://127.0.0.1:' + relayInfo.port)) console.log('  [request] ' + req.method() + ' ' + req.url().slice(0, 160)); });
  page.on('response', (res) => { if (res.url().startsWith('http://127.0.0.1:' + relayInfo.port)) console.log('  [response] ' + res.status() + ' ' + res.url().slice(0, 160)); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__result && (window.__result.ok || window.__result.error), null, { timeout: 150000 });
  const result = await page.evaluate(() => window.__result);
  for (const step of result.steps || []) console.log('  ✓ ' + step.name + (step.value !== undefined ? ': ' + JSON.stringify(step.value) : ''));
  if (!result.ok) {
    exitCode = 1;
    console.error('sync-smoke: FAIL - ' + JSON.stringify(result.error));
    if (relayInfo.logs.length) console.error('relay logs:\n' + relayInfo.logs.join('').slice(-1200));
    if (upstream.logs.length) console.error('upstream logs:\n' + upstream.logs.join('').slice(-1200));
  } else {
    console.log('sync-smoke: PASS in ' + result.elapsedMs + 'ms (' + (result.steps || []).length + ' steps)');
  }
}

try {
  await main();
} catch (err) {
  exitCode = 1;
  console.error('sync-smoke: ERROR - ' + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
  for (const proc of [relayProc, fixtureProc]) {
    if (proc && !proc.killed) { try { proc.kill('SIGTERM'); } catch { /* ignore */ } }
  }
  if (fixtureBase) { try { fs.rmSync(fixtureBase, { recursive: true, force: true }); } catch { /* ignore */ } }
}
process.exit(exitCode || process.exitCode || 0);
