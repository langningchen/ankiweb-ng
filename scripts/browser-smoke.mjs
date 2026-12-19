#!/usr/bin/env node
// Browser smoke test: runs public/wasi-smoke.html in headless Chromium against a Vite dev server.
// Verifies the real wasm core inside a Web Worker + IndexedDB persistence end-to-end.
// Usage: node scripts/browser-smoke.mjs [--keep-server]
// Environment: ANKI_SMOKE_URL=http://.../wasi-smoke.html reuses an already-running dev/preview server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server = null;
let browser = null;
let exitCode = 0;

// The Playwright package version may not match the browser revision installed in
// the cache, so look for any usable Chromium binary before falling back to default.
function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  let entries = [];
  try {
    entries = fs.readdirSync(cache).sort().reverse();
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const candidates = [
      path.join(cache, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(cache, entry, 'chrome-linux64', 'chrome'),
      path.join(cache, entry, 'chrome-linux', 'chrome'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

async function main() {
  const { chromium } = await import('@playwright/test');
  let url = process.env.ANKI_SMOKE_URL;
  if (!url) {
    const { createServer } = await import('vite');
    server = await createServer({
      root,
      logLevel: 'error',
      server: { port: 5199, strictPort: false, host: '127.0.0.1' },
    });
    await server.listen();
    const address = server.httpServer && server.httpServer.address();
    const port = address && typeof address === 'object' ? address.port : 5199;
    url = 'http://127.0.0.1:' + port + '/wasi-smoke.html';
  }
  console.log('browser-smoke: opening ' + url);
  const executablePath = findChromium();
  browser = await chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true });
  const page = await browser.newPage();
  const consoleLines = [];
  page.on('console', (msg) => {
    const line = '[' + msg.type() + '] ' + msg.text();
    consoleLines.push(line);
    if (process.env.ANKI_LOG || msg.type() === 'error' || msg.type() === 'warning') console.log('  page ' + line.slice(0, 400));
  });
  page.on('pageerror', (err) => {
    consoleLines.push('[pageerror] ' + err.message);
    console.log('  page [pageerror] ' + err.message);
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__result && (window.__result.ok || window.__result.error), null, { timeout: 90000 });
  const result = await page.evaluate(() => window.__result);
  for (const step of result.steps || []) {
    console.log('  ✓ ' + step.name + (step.value !== undefined ? ': ' + JSON.stringify(step.value) : ''));
  }
  if (!result.ok) {
    console.error('browser-smoke: FAIL - ' + JSON.stringify(result.error));
    exitCode = 1;
  } else {
    console.log('browser-smoke: PASS in ' + result.elapsedMs + 'ms (' + (result.steps || []).length + ' steps)');
  }
}

try {
  await main();
} catch (err) {
  exitCode = 1;
  console.error('browser-smoke: ERROR - ' + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exit(exitCode);
