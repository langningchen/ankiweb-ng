// Collection backup tests: explicit backup(), automatic pre-close backup, and failure tolerance.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnkiEngine } from '../../src/core/engine.ts';
import { MemoryStorage } from '../../src/runtime/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const wasmPath = process.env.ANKI_WASM ?? path.join(root, 'public', 'anki_core.wasm');
const wasmAvailable = fs.existsSync(wasmPath);

function makeEngine(storage: MemoryStorage, extra: Record<string, unknown> = {}): AnkiEngine {
  return new AnkiEngine({ storage, loadWasm: async () => fs.readFileSync(wasmPath), persistDebounceMs: 10, ...extra });
}

function backupFiles(storage: MemoryStorage): Array<{ path: string; size: number }> {
  return storage
    .snapshot()
    .filter((f) => f.owner === '' && f.path.startsWith('/anki/backups/') && f.path.endsWith('.colpkg'))
    .map((f) => ({ path: f.path, size: f.data.length }));
}

test('backup() creates a .colpkg in /anki/backups and is skipped when nothing changed', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const engine = makeEngine(storage);
  try {
    await engine.init({ preferredLangs: ['zh-CN'] });
    // No profile open: explicit backup is a safe no-op.
    assert.equal(await engine.backup({ force: true }), false);
    await engine.openProfile('default');
    const tpl = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl.name = '备份测试牌组';
    await engine.rpc('DecksService', 'AddDeck', tpl);
    // No backup exists yet and the collection changed -> forced backup succeeds.
    assert.equal(await engine.backup({ force: true }), true);
    let files = backupFiles(storage);
    assert.equal(files.length, 1);
    assert.match(files[0].path, /^\/anki\/backups\/backup-\d{4}-\d{2}-\d{2}-.+\.colpkg$/);
    assert.ok(files[0].size > 1000, 'backup should contain a compressed collection');
    // Nothing changed since the last backup -> skipped even with force.
    assert.equal(await engine.backup({ force: true }), false);
    // Change the collection again; interval dedup (force=false) keeps skipping because a
    // recent backup exists, while force=true creates a new one.
    const tpl2 = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl2.name = '备份测试牌组2';
    await engine.rpc('DecksService', 'AddDeck', tpl2);
    // Collection change detection uses timestamps with 1s resolution (and the backup file
    // name uses the local wall clock), so wait for the clock to tick before backing up again.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(await engine.backup({ force: false }), false);
    assert.equal(await engine.backup({ force: true }), true);
    files = backupFiles(storage);
    assert.equal(files.length, 2);
    await engine.closeProfile();
    // Backup files are global (owner '') and survive reopening.
    const engine2 = makeEngine(storage);
    await engine2.init({ preferredLangs: ['zh-CN'] });
    await engine2.openProfile('default');
    const listed = await engine2.listDir('/anki/backups');
    assert.equal(listed.filter((f) => f.name.endsWith('.colpkg')).length, 2);
    await engine2.closeProfile();
  } finally {
    engine.dispose();
  }
});

test('closing/switching a profile automatically creates a due backup', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const engine = makeEngine(storage);
  try {
    await engine.init({ preferredLangs: ['zh-CN'] });
    await engine.openProfile('default');
    const tpl = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl.name = '关闭前自动备份';
    await engine.rpc('DecksService', 'AddDeck', tpl);
    assert.equal(backupFiles(storage).length, 0);
    await engine.closeProfile();
    const files = backupFiles(storage);
    assert.equal(files.length, 1, 'closeProfile should have created one backup in /anki/backups');
    assert.ok(files[0].size > 1000);
    // Switching profiles goes through closeProfile as well.
    await engine.openProfile('default');
    const tpl2 = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl2.name = '切换前自动备份';
    await engine.rpc('DecksService', 'AddDeck', tpl2);
    const other = await engine.createProfile('备份切换测试');
    await engine.openProfile(other.id);
    // A recent backup exists, so the close-on-switch is deduplicated by the core.
    assert.equal(backupFiles(storage).length, 1);
    await engine.closeProfile();
  } finally {
    engine.dispose();
  }
});

test('backup failures never block closing or switching profiles', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const engine = makeEngine(storage, { backup: { folder: '/anki/imports/blocked' } });
  try {
    await engine.init({ preferredLangs: ['zh-CN'] });
    // Occupy the configured backup folder path with a regular file so the backup fails.
    await engine.writeFile('/anki/imports/blocked', 'not a directory');
    await engine.openProfile('default');
    const tpl = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl.name = '备份失败不阻断';
    await engine.rpc('DecksService', 'AddDeck', tpl);
    // Explicit call surfaces the failure...
    await assert.rejects(() => engine.backup({ force: true }));
    // ...but closing the profile still succeeds and releases the profile.
    await engine.closeProfile();
    assert.equal(engine.getState().profileId, null);
    const profile = await engine.openProfile('default');
    assert.equal(profile.id, 'default');
    await engine.closeProfile();
    assert.equal(engine.getState().profileId, null);
    assert.equal(backupFiles(storage).length, 0);
  } finally {
    engine.dispose();
  }
});

test('backup can be disabled via the engine option', async (t) => {
  if (!wasmAvailable) return t.skip('public/anki_core.wasm not built yet');
  const storage = new MemoryStorage();
  const engine = makeEngine(storage, { backup: { enabled: false } });
  try {
    await engine.init({ preferredLangs: ['zh-CN'] });
    await engine.openProfile('default');
    const tpl = await engine.rpc<Record<string, any>>('DecksService', 'NewDeck', {});
    tpl.name = '禁用自动备份';
    await engine.rpc('DecksService', 'AddDeck', tpl);
    await engine.closeProfile();
    assert.equal(backupFiles(storage).length, 0);
  } finally {
    engine.dispose();
  }
});
