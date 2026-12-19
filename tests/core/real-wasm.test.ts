// Integration tests against the real Anki wasm core (public/anki_core.wasm).
// Skipped automatically when the wasm artifact has not been built yet.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnkiEngine } from '../../src/core/engine.ts';
import { MemoryStorage } from '../../src/runtime/storage.ts';
import { AnkiError, AnkiInitError, AnkiRpcError } from '../../src/runtime/errors.ts';
import { derivePosixTimezone, getUtcOffsetMinutes } from '../../src/runtime/timezone.ts';
import type { AnkiEvent, RpcEvent } from '../../src/core/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const wasmPath = process.env.ANKI_WASM ?? path.join(root, 'public', 'anki_core.wasm');
const wasmAvailable = fs.existsSync(wasmPath);

const storage = new MemoryStorage();
let engine: AnkiEngine;
let events: AnkiEvent[] = [];
let rpcEvents: RpcEvent[] = [];
const profileDir = '/anki/profiles/default';

function collectNames(node: any, out: string[] = []): string[] {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.name === 'string' && node.name) out.push(node.name);
  for (const child of node.children ?? []) collectNames(child, out);
  return out;
}

function findNode(node: any, deckId: number): any {
  if (!node || typeof node !== 'object') return null;
  if (node.deckId === deckId) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, deckId);
    if (found) return found;
  }
  return null;
}

function createEngine(storageBackend = storage): AnkiEngine {
  return new AnkiEngine({
    storage: storageBackend,
    loadWasm: async () => fs.readFileSync(wasmPath),
    persistDebounceMs: 50,
    onEvent: (ev) => {
      events.push(ev);
      if (ev.type === 'rpc') rpcEvents.push(ev);
    },
  });
}

before(async () => {
  if (!wasmAvailable) return;
  engine = createEngine();
  await engine.init({ preferredLangs: ['zh-CN'], timezone: 'CST-8' });
});

after(async () => {
  if (!wasmAvailable) return;
  await engine.closeProfile().catch(() => {});
});

test('real wasm: init reports version and core identity', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const info = await engine.init();
  assert.ok(info.version.length > 0, 'version string should not be empty');
  assert.ok(info.wasmBytes > 1_000_000, 'wasm size should be substantial');
  assert.deepEqual(info.preferredLangs, ['zh-CN']);
  assert.equal(info.server, false);
  const state = engine.getState();
  assert.equal(state.initialized, true);
  assert.equal(state.profileId, null);
  const diag = engine.getDiagnostics();
  assert.deepEqual(diag.unknownImports, []);
  assert.equal(diag.wasiLastError, null);
  // init is idempotent
  const again = await engine.init();
  assert.equal(again.version, info.version);
});

test('real wasm: first openProfile creates the default profile and collection', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  assert.deepEqual(await engine.listProfiles(), []);
  const profile = await engine.openProfile();
  assert.equal(profile.id, 'default');
  assert.equal(profile.name, '默认');
  assert.equal(engine.getState().profileId, 'default');
  const files = await engine.listDir(profileDir);
  const names = files.map((f) => f.name);
  assert.ok(names.includes('collection.anki2'), 'collection.anki2 should exist, got ' + JSON.stringify(names));
  assert.ok(names.includes('collection.media'), 'collection.media dir should exist, got ' + JSON.stringify(names));
  const col = await engine.statFile(profileDir + '/collection.anki2');
  assert.ok(col && col.type === 'file' && col.size > 0);
  // The WAL file and/or main DB must already be persisted before any explicit flush.
  const persisted = storage.snapshot().map((f) => f.path);
  assert.ok(persisted.some((p) => p.startsWith(profileDir + '/collection.anki2')), 'collection files should be persisted: ' + JSON.stringify(persisted));
});

test('real wasm: DeckTree and GetCurrentDeck return real collection data', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const tree = await engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.equal(tree.deckId, 0, 'wire root node has deckId 0');
  assert.ok(Array.isArray(tree.children) && tree.children.length >= 1);
  const defaultDeck = tree.children.find((c: any) => c.deckId === 1);
  assert.ok(defaultDeck, 'default deck (id 1) should exist');
  assert.equal(typeof defaultDeck.name, 'string');
  assert.ok(defaultDeck.name.length > 0);
  assert.equal(typeof defaultDeck.newCount, 'number');
  const current = await engine.rpc<Record<string, any>>('DecksService', 'GetCurrentDeck', {});
  assert.equal(current.id, 1);
  // rpcRaw returns the same protobuf bytes that rpc() decodes.
  const raw = await engine.rpcRaw('DecksService', 'DeckTree', new Uint8Array(0));
  assert.ok(raw instanceof Uint8Array && raw.length > 0);
  // Method name aliases resolve to the same RPC.
  const aliased = await engine.rpc('decks', 'deck_tree', { now: Math.floor(Date.now() / 1000) });
  assert.equal((aliased as Record<string, unknown>).deckId, 0);
  // RPC events are emitted with timing + ok flag.
  const last = rpcEvents[rpcEvents.length - 1];
  assert.ok(last && last.service === 'DecksService' && last.ok === true);
  assert.equal(typeof last.durationMs, 'number');
});

test('real wasm: BackendError protobufs become AnkiRpcError with kind + message', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  await assert.rejects(
    () => engine.rpc('DecksService', 'GetDeck', { did: 999_999_999 }),
    (err: unknown) => {
      assert.ok(err instanceof AnkiRpcError, 'expected AnkiRpcError, got ' + String(err));
      assert.equal(err.code, 'rpc');
      assert.equal(err.kind, 'NOT_FOUND_ERROR');
      assert.equal(err.service, 'DecksService');
      assert.equal(err.method, 'GetDeck');
      assert.ok(err.message.length > 0);
      return true;
    },
  );
  const failed = rpcEvents.filter((e) => !e.ok);
  assert.ok(failed.length >= 1);
  assert.equal(failed[failed.length - 1]!.error?.kind, 'NOT_FOUND_ERROR');
  // Unknown service/method are rejected before touching wasm.
  await assert.rejects(() => engine.rpc('NopeService', 'X', {}), (err: unknown) => err instanceof AnkiError && err.code === 'protocol');
  await assert.rejects(() => engine.rpc('DecksService', 'NopeMethod', {}), (err: unknown) => err instanceof AnkiError && err.code === 'protocol');
});

test('real wasm: deck mutations persist to IndexedDB-compatible storage and survive reopen', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const created = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
  created.name = '日语::JLPT N2';
  const added = await engine.rpc<Record<string, any>>('DecksService', 'AddDeck', created);
  const deckId = added.id as number;
  assert.ok(deckId > 1, 'new deck id should be > 1');
  await engine.rpc('DecksService', 'RenameDeck', { deckId, newName: '日语::JLPT N2::词汇' });
  await engine.rpc('DecksService', 'SetCurrentDeck', { did: deckId });
  const current = await engine.rpc<Record<string, any>>('DecksService', 'GetCurrentDeck', {});
  assert.equal(current.id, deckId);
  const tree = await engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  // Wire DeckTreeNode.name carries only the leaf segment; the path is the chain of ancestors.
  const names = collectNames(tree);
  assert.ok(names.includes('词汇'), 'renamed deck should appear in DeckTree: ' + JSON.stringify(names));
  assert.ok(names.includes('日语') && names.includes('JLPT N2'), 'parent segments should be in the tree: ' + JSON.stringify(names));
  const found = findNode(tree, deckId);
  assert.ok(found, 'deck node should be present in the tree');
  assert.equal(found.name, '词汇');
  // Without an explicit flush the WAL should already be in storage after the RPC.
  const persistedAfterRpc = storage.snapshot().filter((f) => f.path.startsWith(profileDir + '/collection.anki2'));
  assert.ok(persistedAfterRpc.length > 0);

  // Close (checkpoints the WAL) and reopen with a brand-new engine + wasm instance.
  await engine.closeProfile();
  assert.equal(engine.getState().profileId, null);
  // Profile files are dropped from the in-memory FS on close, but remain in storage.
  assert.equal(await engine.fileExists(profileDir + '/collection.anki2'), false);
  const reopened = createEngine();
  await reopened.init({ preferredLangs: ['zh-CN'] });
  const profile = await reopened.openProfile('default');
  assert.equal(profile.id, 'default');
  const tree2 = await reopened.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  const names2 = collectNames(tree2);
  assert.ok(names2.includes('词汇'), 'deck should persist after reopen: ' + JSON.stringify(names2));
  assert.ok(findNode(tree2, deckId), 'renamed deck id should persist after reopen');
  const current2 = await reopened.rpc<Record<string, any>>('DecksService', 'GetCurrentDeck', {});
  assert.equal(current2.id, deckId);
  await reopened.rpc('DecksService', 'SetCurrentDeck', { did: 1 });
  await reopened.rpc('DecksService', 'RemoveDecks', { dids: [deckId] });
  const tree3 = await reopened.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.equal(findNode(tree3, deckId), null, 'removed deck should disappear from DeckTree');
  await reopened.closeProfile();
});

test('real wasm: virtual filesystem transfer API and persistence scoping', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  // engine currently has no open profile after the previous test.
  const profile = await engine.openProfile('default');
  const pkg = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]);
  await engine.writeFile('/anki/imports/upload.apkg', pkg);
  await engine.writeFile('exports/result.csv', 'front,back\n你好,hello\n');
  assert.equal(await engine.fileExists('/anki/imports/upload.apkg'), true);
  assert.equal(await engine.fileExists('/anki/exports/result.csv'), true);
  const read = await engine.readFile('/anki/imports/upload.apkg');
  assert.deepEqual([...read], [...pkg]);
  assert.equal(new TextDecoder().decode(await engine.readFile('/anki/exports/result.csv')), 'front,back\n你好,hello\n');
  const listing = await engine.listDir('/anki/imports');
  assert.ok(listing.some((e) => e.name === 'upload.apkg' && e.type === 'file' && e.size === pkg.length));
  await engine.makeDir('/anki/exports/nested/deep');
  assert.ok((await engine.listDir('/anki/exports')).some((e) => e.name === 'nested' && e.type === 'dir'));
  const stat = await engine.statFile('/anki/imports/upload.apkg');
  assert.ok(stat && stat.type === 'file' && stat.size === pkg.length);
  assert.equal(await engine.statFile('/anki/imports/nope'), null);
  // Errors are structured with code 'fs'.
  await assert.rejects(() => engine.readFile('/anki/imports/nope'), (err: unknown) => err instanceof AnkiError && err.code === 'fs' && /ENOENT/.test(err.message));
  await assert.rejects(() => engine.removeFile('/anki/imports'), (err: unknown) => err instanceof AnkiError && err.code === 'fs');
  // Global files survive close + reopen, and are not owned by the profile.
  await engine.flush();
  const globalPaths = storage.snapshot().filter((f) => f.owner === '').map((f) => f.path);
  assert.ok(globalPaths.includes('/anki/imports/upload.apkg'));
  assert.ok(globalPaths.includes('/anki/exports/result.csv'));
  await engine.closeProfile();
  await engine.openProfile(profile.id);
  assert.deepEqual([...(await engine.readFile('/anki/imports/upload.apkg'))], [...pkg]);
  // Removing a file deletes it from persistence too.
  await engine.removeFile('/anki/imports/upload.apkg');
  assert.equal(await engine.fileExists('/anki/imports/upload.apkg'), false);
  assert.equal(storage.snapshot().some((f) => f.path === '/anki/imports/upload.apkg'), false);
  await engine.removeDir('/anki/exports/nested', { recursive: true });
  assert.equal(await engine.fileExists('/anki/exports/nested'), false);
});

test('real wasm: multiple profiles are isolated and deleting a profile keeps global files', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  // Work in the default profile and add a deck to verify persistence across profile switches.
  await engine.openProfile('default');
  const created = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
  created.name = '跨配置测试';
  const added = await engine.rpc<Record<string, any>>('DecksService', 'AddDeck', created);
  const deckId = added.id as number;
  assert.ok(deckId > 1);

  const second = await engine.createProfile('学习用户');
  assert.notEqual(second.id, 'default');
  await assert.rejects(() => engine.createProfile('学习用户'), (err: unknown) => err instanceof AnkiError && err.code === 'protocol');
  await assert.rejects(() => engine.createProfile('  '), (err: unknown) => err instanceof AnkiError && err.code === 'protocol');
  // Switching profiles closes the current collection and loads the other one.
  await engine.openProfile(second.id);
  assert.equal(engine.getState().profileId, second.id);
  const files = await engine.listDir('/anki/profiles/' + second.id);
  assert.ok(files.some((f) => f.name === 'collection.anki2'));
  const tree = await engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.deepEqual(collectNames(tree), ['系统默认'], 'fresh profile should only have the default deck');
  // Global file written before switching is still available; the other profile's imports dir is separate from profiles.
  assert.equal(await engine.fileExists('/anki/imports/dummy.tmp'), false);
  // The second profile's files are persisted under its own folder.
  const persisted = storage.snapshot().map((f) => f.path);
  assert.ok(persisted.some((p) => p.startsWith('/anki/profiles/' + second.id + '/collection.anki2')));
  assert.ok(!persisted.some((p) => p.startsWith('/anki/profiles/' + second.id + '/') && p.includes('/日语/')));

  // Switch back to the default profile; the deck added earlier is still there.
  await engine.openProfile('default');
  const treeBack = await engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  const found = findNode(treeBack, deckId);
  assert.ok(found && found.name === '跨配置测试', 'default profile decks should survive a profile switch: ' + JSON.stringify(collectNames(treeBack)));
  // Deleting the second profile removes its files but keeps global files and other profiles.
  await engine.deleteProfile(second.id);
  const remainingProfiles = await engine.listProfiles();
  assert.deepEqual(remainingProfiles.map((p) => p.id), ['default']);
  const afterDelete = storage.snapshot().map((f) => f.path);
  assert.equal(afterDelete.some((p) => p.startsWith('/anki/profiles/' + second.id + '/')), false);
  assert.ok(afterDelete.some((p) => p.startsWith('/anki/profiles/default/collection.anki2')));
  assert.ok(afterDelete.includes('/anki/exports/result.csv'), 'global export file must not be deleted with a profile');
  // Switch back and forth once more: the collection is still usable after deleting another profile.
  const treeStill = await engine.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.ok(findNode(treeStill, deckId));
  // Cleanup: remove the test deck and the remaining export file, then close.
  await engine.rpc('DecksService', 'RemoveDecks', { dids: [deckId] });
  await engine.removeFile('/anki/exports/result.csv');
  await engine.closeProfile();
});
test('real wasm: profile metadata remembers the last opened profile', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const fresh = createEngine();
  await fresh.init({ preferredLangs: ['zh-CN'] });
  const profile = await fresh.openProfile(); // should reopen the last profile without an id
  assert.equal(profile.id, 'default');
  const tree = await fresh.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.ok((tree.children ?? []).length >= 1);
  await fresh.closeProfile();
});

test('real wasm: opening the implicit default profile on a fresh database creates it', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const fresh = createEngine(new MemoryStorage());
  await fresh.init({ preferredLangs: ['zh-CN'] });
  const profile = await fresh.openProfile('default');
  assert.equal(profile.id, 'default');
  assert.equal(profile.name, '默认');
  const tree = await fresh.rpc<Record<string, any>>('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  assert.ok((tree.children ?? []).length >= 1);
  await assert.rejects(() => fresh.openProfile('does-not-exist'), (err: unknown) => err instanceof AnkiError && err.code === 'protocol' && /does not exist/.test(err.message));
  await fresh.closeProfile();
});

test('real wasm: init failure modes raise clear errors', async () => {
  const missing = new AnkiEngine({
    storage: new MemoryStorage(),
    loadWasm: async () => {
      throw new Error('network down');
    },
  });
  await assert.rejects(() => missing.init(), (err: unknown) => {
    assert.ok(err instanceof AnkiInitError, 'expected AnkiInitError');
    assert.equal(err.code, 'init');
    assert.match(err.message, /Failed to load Anki core wasm/);
    assert.match(err.message, /network down/);
    return true;
  });
  const empty = new AnkiEngine({ storage: new MemoryStorage(), loadWasm: async () => new Uint8Array(0) });
  await assert.rejects(() => empty.init(), (err: unknown) => err instanceof AnkiInitError && /empty or invalid/.test(err.message));
  const garbage = new AnkiEngine({ storage: new MemoryStorage(), loadWasm: async () => new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) });
  await assert.rejects(() => garbage.init(), (err: unknown) => err instanceof AnkiInitError && /Failed to instantiate|not a valid|magic/i.test(err.message + ' ' + String((err as { cause?: { message?: string } }).cause?.message ?? '')));
  // RPC before init is rejected with a clear message.
  const uninit = new AnkiEngine({ storage: new MemoryStorage(), loadWasm: async () => new Uint8Array(0) });
  await assert.rejects(() => uninit.listProfiles(), (err: unknown) => err instanceof AnkiInitError && /not initialized/.test(err.message));
});

test('real wasm: import modules are limited to WASI + anki_net; diagnostics report net/lock state', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const module = new WebAssembly.Module(fs.readFileSync(wasmPath));
  const imports = WebAssembly.Module.imports(module);
  const modules = [...new Set(imports.map((i) => i.module))].sort();
  assert.ok(modules.includes('wasi_snapshot_preview1'), 'wasm should import WASI');
  for (const mod of modules) {
    assert.ok(mod === 'wasi_snapshot_preview1' || mod === 'anki_net', 'unexpected wasm import module: ' + mod);
  }
  const netNames = imports.filter((i) => i.module === 'anki_net').map((i) => i.name).sort();
  if (netNames.length > 0) {
    assert.deepEqual(netNames, ['http_release', 'http_request'], 'the only anki_net imports should be the HTTP bridge');
  }
  const diag = engine.getDiagnostics();
  assert.deepEqual(diag.unknownImports, [], 'all wasm imports must be satisfied by the runtime');
  assert.equal(diag.wasiLastError, null);
  assert.equal(diag.net, 'unavailable'); // Node default: no synchronous HTTP bridge unless injected
  assert.equal(diag.lockKind, 'none'); // Node default: no cross-tab lock
  assert.equal(diag.lockTabId, null);
});

test('real wasm: SchedTimingToday follows the DST-aware POSIX TZ passed via init({ timezone })', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  async function timingFor(timezone: string): Promise<number> {
    const fresh = createEngine(new MemoryStorage());
    try {
      await fresh.init({ preferredLangs: ['zh-CN'], timezone });
      await fresh.openProfile('default');
      const timing = await fresh.rpc<{ nextDayAt: number }>('SchedulerService', 'SchedTimingToday', {});
      await fresh.closeProfile();
      return timing.nextDayAt;
    } finally {
      fresh.dispose();
    }
  }
  const utcNext = await timingFor('UTC0');
  // Sanity: UTC rollover is at 04:00 UTC (default rollover hour).
  assert.equal(utcNext % 86400, 4 * 3600);
  const nyPosix = derivePosixTimezone(new Date(), 'America/New_York');
  const nyNext = await timingFor(nyPosix);
  // Next 04:00 local New York expressed in UTC = 04:00 UTC - current DST offset.
  const nyOffsetMin = getUtcOffsetMinutes(utcNext * 1000, 'America/New_York');
  assert.equal(nyNext - utcNext, -nyOffsetMin * 60 + 0, 'New York rollover should use the local DST offset: ' + nyPosix);
  const shanghaiNext = await timingFor(derivePosixTimezone(new Date(), 'Asia/Shanghai'));
  assert.equal(shanghaiNext - utcNext, -8 * 3600, 'Shanghai (UTC+8) rollover is 8h before UTC rollover');
  // London in December is GMT (offset 0) / in summer BST (+60): derived rule must agree with Intl at the rollover instant.
  const londonNext = await timingFor(derivePosixTimezone(new Date(), 'Europe/London'));
  const londonOffsetMin = getUtcOffsetMinutes(utcNext * 1000, 'Europe/London');
  assert.equal(londonNext - utcNext, -londonOffsetMin * 60 + 0, 'London rollover should use the derived DST rule');
});

test('real wasm: engine wires an injected synchronous net handler (diagnostics.net = custom)', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const custom = new AnkiEngine({
    storage: new MemoryStorage(),
    loadWasm: async () => fs.readFileSync(wasmPath),
    netHandler: () => {
      throw new Error('offline');
    },
  });
  try {
    await custom.init({ preferredLangs: ['zh-CN'] });
    const diag = custom.getDiagnostics();
    assert.equal(diag.net, 'custom');
    assert.equal(diag.lockKind, 'none');
    assert.deepEqual(diag.unknownImports, []);
    // The collection still works; only sync requests would use the handler.
    const profile = await custom.openProfile('default');
    assert.equal(profile.id, 'default');
    await custom.closeProfile();
  } finally {
    custom.dispose();
  }
});