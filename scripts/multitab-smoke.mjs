#!/usr/bin/env node
// Browser multi-tab profile lock smoke test: opens two tabs and verifies mutual exclusion,
// takeover and release notifications through the real Web Locks + BroadcastChannel path.
// Usage: node scripts/multitab-smoke.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server = null;
let browser = null;
let exitCode = 0;
let stepCount = 0;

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

function check(name, value) {
  stepCount++;
  console.log('  ✓ ' + name + (value !== undefined ? ': ' + JSON.stringify(value) : ''));
}
function assert(cond, message) {
  if (!cond) throw new Error('assertion failed: ' + message);
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function main() {
  const { chromium } = await import('@playwright/test');
  const { createServer } = await import('vite');
  server = await createServer({ root, logLevel: 'error', server: { port: 5198, strictPort: false, host: '127.0.0.1' } });
  await server.listen();
  const address = server.httpServer && server.httpServer.address();
  const port = address && typeof address === 'object' ? address.port : 5198;
  const db = 'ankiweb-ng-multitab-' + Date.now();
  const url = 'http://127.0.0.1:' + port + '/wasi-tabs.html?db=' + encodeURIComponent(db);
  console.log('multitab-smoke: url=' + url);

  const executablePath = findChromium();
  browser = await chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true });
  const context = await browser.newContext();
  const pageA = await context.newPage();
  const pageB = await context.newPage();
  for (const [name, page] of [['A', pageA], ['B', pageB]]) {
    page.on('pageerror', (err) => console.log('  page ' + name + ' [pageerror] ' + err.message));
    page.on('console', (msg) => { if (msg.type() === 'error') console.log('  page ' + name + ' [console.error] ' + msg.text().slice(0, 300)); });
  }
  await pageA.goto(url, { waitUntil: 'domcontentloaded' });
  await pageA.waitForFunction(() => window.__ready || window.__initError, null, { timeout: 90000 });
  const initA = await pageA.evaluate(() => window.__initError);
  assert(!initA, 'page A init failed: ' + JSON.stringify(initA));
  await pageB.goto(url, { waitUntil: 'domcontentloaded' });
  await pageB.waitForFunction(() => window.__ready || window.__initError, null, { timeout: 90000 });
  const initB = await pageB.evaluate(() => window.__initError);
  assert(!initB, 'page B init failed: ' + JSON.stringify(initB));

  // 1) Tab A opens the default profile (lock acquired through Web Locks).
  const openA = await pageA.evaluate(() => window.__op('openProfile'));
  assert(openA.ok && openA.result.id === 'default', 'A should open default: ' + JSON.stringify(openA));
  const diagA = await pageA.evaluate(() => window.__diag());
  assert(diagA.lockKind === 'web-locks', 'expected Web Locks backend, got ' + diagA.lockKind);
  check('tab A opened default', { lockKind: diagA.lockKind, tabId: diagA.lockTabId.slice(0, 8) + '…' });

  // 2) Tab B is rejected with the locked error.
  const openB = await pageB.evaluate(() => window.__op('openProfile', 'default'));
  assert(!openB.ok, 'B should be rejected while A holds the lock');
  assert(openB.error.code === 'locked', 'expected code locked, got ' + JSON.stringify(openB.error));
  assert(openB.error.name === 'AnkiProfileLockedError', 'expected AnkiProfileLockedError, got ' + openB.error.name);
  assert(openB.error.message === '该账户已在其他标签页打开', 'unexpected message: ' + openB.error.message);
  assert(openB.error.profileId === 'default', 'profileId should be default');
  assert(openB.error.canTakeOver === true, 'canTakeOver should be true');
  const stateB = await pageB.evaluate(() => window.__state());
  assert(stateB.profileId === null, 'B must stay closed after rejection');
  check('tab B rejected', openB.error);

  // 3) Takeover from tab B closes tab A and hands over the profile.
  const takeoverB = await pageB.evaluate(() => window.__op('openProfile', 'default', { takeover: true }));
  assert(takeoverB.ok && takeoverB.result.id === 'default', 'B takeover should succeed: ' + JSON.stringify(takeoverB));
  await sleep(150);
  const stateA = await pageA.evaluate(() => window.__state());
  assert(stateA.profileId === null, 'A should be closed after takeover, state=' + JSON.stringify(stateA));
  const eventsA = await pageA.evaluate(() => ({ lock: window.lockEvents, profile: window.profileEvents }));
  assert(eventsA.profile.some((e) => e.action === 'closed' && e.profileId === 'default'), 'A should emit profile closed');
  assert(eventsA.lock.some((e) => e.action === 'takeover-request' && e.fromOtherTab === true), 'A should receive takeover-request');
  const diagB = await pageB.evaluate(() => window.__diag());
  assert(diagB.profileId === 'default' && diagB.lockKind === 'web-locks', 'B should hold the profile and lock');
  const treeB = await pageB.evaluate(() => window.__op('rpc', 'DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) }));
  assert(treeB.ok && (treeB.result.children || []).length >= 1, 'B should read DeckTree after takeover');
  check('tab B took over; tab A closed', { aState: stateA.profileId, bState: diagB.profileId, deckTreeChildren: treeB.result.children.length });

  // 4) While B holds it, A is rejected too.
  const openA2 = await pageA.evaluate(() => window.__op('openProfile', 'default'));
  assert(!openA2.ok && openA2.error.code === 'locked', 'A should be rejected while B holds the lock');
  check('tab A rejected while B holds', { code: openA2.error.code, message: openA2.error.message });

  // 5) Closing in tab B notifies tab A; tab A can then open.
  const lockEventsBefore = await pageA.evaluate(() => window.lockEvents.length);
  const tabBId = diagB.lockTabId;
  const closeB = await pageB.evaluate(() => window.__op('closeProfile'));
  assert(closeB.ok, 'B closeProfile failed');
  await sleep(200);
  const released = await pageA.evaluate((before) => window.lockEvents.slice(before), lockEventsBefore);
  assert(released.some((e) => e.action === 'released' && e.fromOtherTab === true && e.tabId === tabBId && e.profileId === 'default'), 'A should be notified of the release: ' + JSON.stringify(released));
  check('tab A notified of release', released.filter((e) => e.action === 'released'));
  const openA3 = await pageA.evaluate(() => window.__op('openProfile', 'default'));
  assert(openA3.ok && openA3.result.id === 'default', 'A should open after B released: ' + JSON.stringify(openA3));
  await pageA.evaluate(() => window.__op('closeProfile'));
  check('tab A opened after release', { profileId: openA3.result.id });

  console.log('multitab-smoke: PASS (' + stepCount + ' checks)');
}

try {
  await main();
} catch (err) {
  exitCode = 1;
  console.error('multitab-smoke: FAIL - ' + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exit(exitCode);
