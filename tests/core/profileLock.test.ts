// Multi-tab profile exclusivity tests using the in-memory lock hub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnkiEngine } from '../../src/core/engine.ts';
import { MemoryStorage } from '../../src/runtime/storage.ts';
import { createMemoryProfileLockHub } from '../../src/runtime/profileLock.ts';
import { AnkiProfileLockedError, serializeError, deserializeError, errorToPlain } from '../../src/runtime/errors.ts';
import type { AnkiEvent } from '../../src/core/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const wasmPath = process.env.ANKI_WASM ?? path.join(root, 'public', 'anki_core.wasm');
const wasmAvailable = fs.existsSync(wasmPath);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Tab {
  engine: AnkiEngine;
  events: AnkiEvent[];
}

function makeTab(storage: MemoryStorage, hub: ReturnType<typeof createMemoryProfileLockHub>, tabId: string, takeoverTimeoutMs = 1500): Tab {
  const events: AnkiEvent[] = [];
  const engine = new AnkiEngine({
    storage,
    loadWasm: async () => fs.readFileSync(wasmPath),
    persistDebounceMs: 20,
    profileLock: hub.createLock(tabId, { takeoverTimeoutMs }),
    onEvent: (event) => events.push(event),
  });
  return { engine, events };
}

test('second tab is rejected with 该账户已在其他标签页打开 and takeover closes the first tab', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const hub = createMemoryProfileLockHub();
  const a = makeTab(storage, hub, 'tab-a');
  const b = makeTab(storage, hub, 'tab-b');
  const c = makeTab(storage, hub, 'tab-c');
  try {
    await a.engine.init({ preferredLangs: ['zh-CN'] });
    await b.engine.init({ preferredLangs: ['zh-CN'] });
    await c.engine.init({ preferredLangs: ['zh-CN'] });

    const opened = await a.engine.openProfile('default');
    assert.equal(opened.id, 'default');
    assert.equal(hub.heldBy('default'), 'tab-a');
    assert.equal(a.engine.getDiagnostics().lockKind, 'memory');

    // Second tab gets a structured 'locked' error and stays closed.
    await assert.rejects(
      () => b.engine.openProfile('default'),
      (err: unknown) => {
        assert.ok(err instanceof AnkiProfileLockedError, 'expected AnkiProfileLockedError, got ' + String(err));
        assert.equal(err.name, 'AnkiProfileLockedError');
        assert.equal(err.code, 'locked');
        assert.equal(err.message, '该账户已在其他标签页打开');
        assert.equal(err.profileId, 'default');
        assert.equal(err.canTakeOver, true);
        return true;
      },
    );
    assert.equal(b.engine.getState().profileId, null);
    assert.equal(hub.heldBy('default'), 'tab-a');
    // First tab can keep working.
    const tree = await a.engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
    assert.ok((tree.children ?? []).length >= 1);

    // Takeover: ask tab A to close; B then acquires the lock and opens the collection.
    b.events.length = 0;
    const taken = await b.engine.openProfile('default', { takeover: true });
    assert.equal(taken.id, 'default');
    assert.equal(b.engine.getState().profileId, 'default');
    assert.equal(hub.heldBy('default'), 'tab-b');
    await delay(30);
    assert.equal(a.engine.getState().profileId, null, 'first tab should have closed its collection');
    assert.ok(a.events.some((e) => e.type === 'profile' && e.action === 'closed' && e.profileId === 'default'));
    assert.ok(a.events.some((e) => e.type === 'lock' && e.action === 'takeover-request' && e.fromOtherTab === true && e.tabId === 'tab-b'));
    assert.ok(a.events.some((e) => e.type === 'lock' && e.action === 'released' && e.profileId === 'default' && e.tabId === 'tab-a'));
    assert.ok(b.events.some((e) => e.type === 'lock' && e.action === 'acquired' && e.profileId === 'default' && e.tabId === 'tab-b'));
    const treeB = await b.engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
    assert.ok((treeB.children ?? []).length >= 1);

    // Releasing notifies other tabs; a third tab can then open the profile.
    await b.engine.closeProfile();
    assert.equal(hub.heldBy('default'), null);
    await delay(30);
    const releasedEvents = c.events.filter((e) => e.type === 'lock' && e.action === 'released' && e.tabId === 'tab-b');
    assert.equal(releasedEvents.length, 1, 'other tabs should be notified when the lock is released');
    assert.equal((releasedEvents[0] as { fromOtherTab?: boolean }).fromOtherTab, true);
    const openedC = await c.engine.openProfile('default');
    assert.equal(openedC.id, 'default');
    assert.equal(hub.heldBy('default'), 'tab-c');
    await c.engine.closeProfile();
    // Rejected takeover attempt must not leave a stale lock behind.
    assert.equal(hub.heldBy('default'), null);
  } finally {
    a.engine.dispose();
    b.engine.dispose();
    c.engine.dispose();
    hub.closeAll();
  }
});

test('takeover times out with a clear error when the holding tab does not respond', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const hub = createMemoryProfileLockHub();
  const blocker = hub.createLock('blocker');
  const tab = makeTab(storage, hub, 'tab-d', 250);
  try {
    await tab.engine.init({ preferredLangs: ['zh-CN'] });
    await tab.engine.createProfile('测试', { id: 'default' });
    await blocker.tryAcquire('default'); // holder with no callbacks: never yields
    assert.equal(hub.heldBy('default'), 'blocker');
    const started = Date.now();
    await assert.rejects(
      () => tab.engine.openProfile('default', { takeover: true }),
      (err: unknown) => {
        assert.ok(err instanceof AnkiProfileLockedError);
        assert.equal(err.code, 'locked');
        assert.equal(err.profileId, 'default');
        assert.match(err.message, /该账户已在其他标签页打开/);
        assert.match(err.message, /未响应接管请求/);
        return true;
      },
    );
    assert.ok(Date.now() - started >= 200, 'takeover should wait for the timeout');
    assert.equal(tab.engine.getState().profileId, null);
    assert.equal(hub.heldBy('default'), 'blocker');
    // Once the blocker releases, a normal open succeeds.
    blocker.close();
    assert.equal(hub.heldBy('default'), null);
    const opened = await tab.engine.openProfile('default');
    assert.equal(opened.id, 'default');
    await tab.engine.closeProfile();
  } finally {
    blocker.close();
    tab.engine.dispose();
    hub.closeAll();
  }
});

test('AnkiProfileLockedError survives worker serialization', () => {
  const original = new AnkiProfileLockedError('p1', '该账户已在其他标签页打开', { canTakeOver: false });
  const serialized = serializeError(original);
  assert.equal(serialized.name, 'AnkiProfileLockedError');
  assert.equal(serialized.code, 'locked');
  assert.equal(serialized.profileId, 'p1');
  assert.equal(serialized.canTakeOver, false);
  assert.equal(serialized.message, '该账户已在其他标签页打开');
  const restored = deserializeError(serialized);
  assert.ok(restored instanceof AnkiProfileLockedError);
  assert.equal(restored.code, 'locked');
  assert.equal(restored.profileId, 'p1');
  assert.equal(restored.canTakeOver, false);
  const plain = errorToPlain(original);
  assert.equal(plain.code, 'locked');
  assert.equal(plain.profileId, 'p1');
  assert.equal(plain.canTakeOver, false);
});

test('Node engines without an injected lock keep the single-tab behaviour', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const engine = new AnkiEngine({ storage: new MemoryStorage(), loadWasm: async () => fs.readFileSync(wasmPath) });
  await engine.init({ preferredLangs: ['zh-CN'] });
  assert.equal(engine.getDiagnostics().lockKind, 'none');
  const profile = await engine.openProfile();
  assert.equal(profile.id, 'default');
  await engine.closeProfile();
  engine.dispose();
});
