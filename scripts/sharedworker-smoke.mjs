#!/usr/bin/env node
// Browser smoke test for the SharedWorker transport: several same-origin pages share
// one Anki core / one collection. Verifies idempotent openProfile across windows, data
// visibility + event broadcast, window-usage guards for switch/close/delete, surviving
// window closes, persistence after all windows close, and the dedicated fallback.
// Usage: node scripts/sharedworker-smoke.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server = null;
let browser = null;
let exitCode = 0;
let checks = 0;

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
  checks++;
  console.log('  ✓ ' + name + (value !== undefined ? ': ' + JSON.stringify(value) : ''));
}
function assert(cond, message) {
  if (!cond) throw new Error('assertion failed: ' + message);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openPage(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log('  [pageerror] ' + err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') console.log('  [console.error] ' + msg.text().slice(0, 300)); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready || window.__initError, null, { timeout: 90000 });
  const initError = await page.evaluate(() => window.__initError);
  assert(!initError, 'page init failed: ' + JSON.stringify(initError));
  return page;
}

function op(page, name, ...args) {
  return page.evaluate(([n, a]) => window.__op(n, ...a), [name, args]);
}

async function deckNames(page) {
  const tree = await op(page, 'rpc', 'DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert(tree.ok, 'DeckTree failed: ' + JSON.stringify(tree));
  const names = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.name) names.push(node.name);
    for (const c of node.children || []) walk(c);
  };
  walk(tree.result);
  return names;
}

async function addDeck(page, name) {
  const tpl = await op(page, 'rpc', 'DecksService', 'NewDeck', {});
  assert(tpl.ok, 'NewDeck failed: ' + JSON.stringify(tpl));
  tpl.result.name = name;
  const added = await op(page, 'rpc', 'DecksService', 'AddDeck', tpl.result);
  assert(added.ok, 'AddDeck failed: ' + JSON.stringify(added));
  return added.result;
}

async function main() {
  const { chromium } = await import('@playwright/test');
  const { createServer } = await import('vite');
  server = await createServer({ root, logLevel: 'error', server: { port: 5197, strictPort: false, host: '127.0.0.1' } });
  await server.listen();
  const address = server.httpServer && server.httpServer.address();
  const port = address && typeof address === 'object' ? address.port : 5197;
  const db = 'ankiweb-ng-shared-' + Date.now();
  const url = 'http://127.0.0.1:' + port + '/wasi-shared-smoke.html?db=' + encodeURIComponent(db);
  console.log('sharedworker-smoke: url=' + url);

  const executablePath = findChromium();
  browser = await chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true });
  const context = await browser.newContext();

  // --- 1) Three windows connect to the same SharedWorker and open the same profile ---
  const pageA = await openPage(context, url);
  const pageB = await openPage(context, url);
  const pageC = await openPage(context, url);
  for (const [name, page] of [['A', pageA], ['B', pageB], ['C', pageC]]) {
    const transport = await page.evaluate(() => window.__transport());
    assert(transport === 'shared-worker', name + ' should use the SharedWorker transport, got ' + transport);
  }
  const openA = await op(pageA, 'openProfile', 'default');
  assert(openA.ok && openA.result.id === 'default', 'A openProfile(default) should create/open it: ' + JSON.stringify(openA));
  const openB = await op(pageB, 'openProfile', 'default');
  assert(openB.ok && openB.result.id === 'default', 'B openProfile(default) should attach idempotently (no lock error): ' + JSON.stringify(openB));
  const openC = await op(pageC, 'openProfile', 'default');
  assert(openC.ok && openC.result.id === 'default', 'C openProfile(default) should attach idempotently: ' + JSON.stringify(openC));
  for (const [name, page] of [['A', pageA], ['B', pageB], ['C', pageC]]) {
    const diag = await page.evaluate(() => window.__diag());
    assert(diag.transport === 'shared-worker', name + ' diagnostics.transport should be shared-worker, got ' + diag.transport);
    assert(diag.lockKind === 'none', name + ' shared mode must not hold a cross-tab profile lock, got lockKind=' + diag.lockKind);
    assert(diag.unknownImports.length === 0 && !diag.wasiLastError, name + ' diagnostics clean: ' + JSON.stringify({ unknownImports: diag.unknownImports, wasiLastError: diag.wasiLastError }));
    const state = await page.evaluate(() => window.__state());
    assert(state.profileId === 'default', name + ' state.profileId should be default, got ' + state.profileId);
  }
  check('three windows share one core and open default without locks', { transport: 'shared-worker', lockKind: 'none', profileId: 'default' });

  // --- 2) Mutations in one window are visible to the others; events broadcast ---
  await addDeck(pageA, '共享牌组A');
  assert((await deckNames(pageB)).includes('共享牌组A'), 'B should see the deck added in A');
  assert((await deckNames(pageC)).includes('共享牌组A'), 'C should see the deck added in A');
  await addDeck(pageC, '共享牌组C');
  const namesB = await deckNames(pageB);
  assert(namesB.includes('共享牌组A') && namesB.includes('共享牌组C'), 'B should see decks from A and C: ' + JSON.stringify(namesB));
  await sleep(100);
  const bEvents = await pageB.evaluate(() => ({ profile: window.events, rpc: window.rpcEvents }));
  assert(bEvents.profile.some((e) => e.type === 'profile' && e.action === 'opened'), 'B should receive the profile opened event broadcast from the shared engine');
  assert(bEvents.rpc.some((e) => e.service === 'DecksService' && e.method === 'AddDeck' && e.ok), 'B should receive rpc events from A/C (broadcast to all ports)');
  check('cross-window visibility + event broadcast', { decksInB: namesB, profileEventsInB: bEvents.profile.length, rpcEventsInB: bEvents.rpc.length });

  // --- 3) Guard: another live window keeps the profile; switch/close/delete are refused ---
  const other = await op(pageA, 'createProfile', '另一个账户');
  assert(other.ok, 'createProfile failed: ' + JSON.stringify(other));
  const otherId = other.result.id;
  const switchA = await op(pageA, 'openProfile', otherId);
  assert(!switchA.ok && switchA.error.code === 'locked', 'switching profile while B/C are attached should be refused: ' + JSON.stringify(switchA));
  assert(switchA.error.canTakeOver === false, 'shared guard error must not offer takeover');
  assert(/请先关闭其它 Anki 窗口/.test(switchA.error.message), 'friendly message expected, got: ' + switchA.error.message);
  const closeA = await op(pageA, 'closeProfile');
  assert(!closeA.ok && closeA.error.code === 'locked', 'closing the profile while B/C are attached should be refused: ' + JSON.stringify(closeA));
  const deleteA = await op(pageA, 'deleteProfile', 'default');
  assert(!deleteA.ok && deleteA.error.code === 'locked', 'deleting the open profile while B/C are attached should be refused: ' + JSON.stringify(deleteA));
  assert((await pageA.evaluate(() => window.__state())).profileId === 'default', 'A must still use default after refused operations');
  assert((await deckNames(pageB)).includes('共享牌组C'), 'B must keep working after refused operations');
  check('profile switch/close/delete refused while other windows use it', { message: switchA.error.message });

  // --- 4) Closing one window keeps the SharedWorker and the collection alive ---
  await pageC.close();
  await sleep(150);
  const namesB2 = await deckNames(pageB);
  assert(namesB2.includes('共享牌组A') && namesB2.includes('共享牌组C'), 'B should keep working after C closed');
  const diagB = await pageB.evaluate(() => window.__diag());
  assert(diagB.transport === 'shared-worker' && diagB.profileId === 'default', 'B should still be attached to the shared core');
  // Removing a non-current profile is allowed while other windows hold the current one.
  const deleteOther = await op(pageB, 'deleteProfile', otherId);
  assert(deleteOther.ok, 'deleting a non-current profile should work under the shared core: ' + JSON.stringify(deleteOther));
  check('SharedWorker survives closing a window; non-current profile delete works', { decksInB: namesB2, transport: diagB.transport });

  // --- 5) After the other windows are gone, switching profiles is allowed ---
  await pageB.close();
  // page.close() without runBeforeUnload does not fire pagehide, so this exercises the
  // liveness probe: the dead B port answers no ping and is dropped after the timeout.
  const other2 = await op(pageA, 'createProfile', '切换目标账户');
  assert(other2.ok, 'createProfile(switch target) failed: ' + JSON.stringify(other2));
  const switchA2 = await op(pageA, 'openProfile', other2.result.id);
  assert(switchA2.ok && switchA2.result.id === other2.result.id, 'A should switch once the other windows are gone: ' + JSON.stringify(switchA2));
  const diagOther = await pageA.evaluate(() => window.__diag());
  assert(diagOther.profileId === other2.result.id, 'A should now be on the new profile');
  const namesOther = await deckNames(pageA);
  assert(!namesOther.includes('共享牌组A'), 'a freshly opened profile must not see the old profile\'s decks: ' + JSON.stringify(namesOther));
  const back = await op(pageA, 'openProfile', 'default');
  assert(back.ok && back.result.id === 'default', 'A should switch back to default: ' + JSON.stringify(back));
  const namesBack = await deckNames(pageA);
  assert(namesBack.includes('共享牌组A') && namesBack.includes('共享牌组C'), 'data of default should still be there after switching back: ' + JSON.stringify(namesBack));
  check('closed windows stop blocking profile switching; switch + switch back work', { profileId: back.result.id, decks: namesBack });

  // --- 6) Persistence after every window closed: a new window re-reads IndexedDB ---
  const addedPersist = await addDeck(pageA, '持久化牌组');
  assert(addedPersist, 'addDeck(持久化牌组) failed');
  await op(pageA, 'flush');
  await pageA.close();
  await sleep(300);
  const pageD = await openPage(context, url);
  const transportD = await pageD.evaluate(() => window.__transport());
  assert(transportD === 'shared-worker', 'new window should use shared-worker transport, got ' + transportD);
  const openD = await op(pageD, 'openProfile', 'default');
  assert(openD.ok && openD.result.id === 'default', 'new window should open the persisted default profile: ' + JSON.stringify(openD));
  const namesD = await deckNames(pageD);
  assert(namesD.includes('共享牌组A') && namesD.includes('持久化牌组'), 'new window should see persisted decks: ' + JSON.stringify(namesD));
  const profilesD = await op(pageD, 'listProfiles');
  assert(profilesD.ok && profilesD.result.some((p) => p.id === 'default'), 'listProfiles should include default');
  await pageD.close();
  check('data persists after all windows close and a new window reopens', { decks: namesD });

  // --- 7) Fallback: { useSharedWorker: false } uses a dedicated worker with the profile lock ---
  const fallbackContext = await browser.newContext();
  const fallbackUrl = 'http://127.0.0.1:' + port + '/wasi-shared-smoke.html?dedicated=1&db=' + encodeURIComponent(db + '-dedicated');
  const pageF = await openPage(fallbackContext, fallbackUrl);
  const transportF = await pageF.evaluate(() => window.__transport());
  assert(transportF === 'dedicated-worker', 'dedicated fallback should use dedicated-worker transport, got ' + transportF);
  const openF = await op(pageF, 'openProfile', 'default');
  assert(openF.ok && openF.result.id === 'default', 'dedicated fallback openProfile failed: ' + JSON.stringify(openF));
  const diagF = await pageF.evaluate(() => window.__diag());
  assert(diagF.transport === 'dedicated-worker', 'fallback diagnostics.transport should be dedicated-worker');
  assert(diagF.lockKind !== 'none', 'dedicated fallback must keep the cross-tab profile lock, got lockKind=' + diagF.lockKind);
  check('dedicated fallback keeps per-window worker + profile lock', { transport: diagF.transport, lockKind: diagF.lockKind });
  await pageF.close();
  await fallbackContext.close();
  await context.close();
  console.log('sharedworker-smoke: PASS (' + checks + ' checks)');
}

try {
  await main();
} catch (err) {
  exitCode = 1;
  console.error('sharedworker-smoke: FAIL - ' + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await server.close().catch(() => {});
}
process.exit(exitCode);
