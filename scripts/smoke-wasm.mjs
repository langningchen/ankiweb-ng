#!/usr/bin/env node
// Real-wasm smoke test for the browser Anki core runtime (runs in Node).
// Usage: node scripts/smoke-wasm.mjs [--require] [--keep]
//   --require  exit non-zero when public/anki_core.wasm is missing (default: skip + exit 0)
//   --keep     keep the temporary collection files and print their paths
// Environment: ANKI_WASM overrides the wasm path.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnkiEngine } from '../src/core/engine.ts';
import { MemoryStorage } from '../src/runtime/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wasmPath = process.env.ANKI_WASM ?? path.join(root, 'public', 'anki_core.wasm');
const args = new Set(process.argv.slice(2));
const requireWasm = args.has('--require');

if (!fs.existsSync(wasmPath)) {
  console.log('smoke-wasm: SKIP - ' + wasmPath + ' does not exist yet.');
  process.exit(requireWasm ? 1 : 0);
}

const storage = new MemoryStorage();
const rpcLog = [];
function makeEngine(label) {
  return new AnkiEngine({
    storage,
    loadWasm: async () => fs.readFileSync(wasmPath),
    persistDebounceMs: 200,
    onEvent: (ev) => {
      if (ev.type === 'rpc') {
        rpcLog.push(ev);
        if (!ev.ok) console.log('  [rpc FAIL] ' + ev.service + '.' + ev.method + ' ' + ev.durationMs + 'ms: ' + (ev.error && ev.error.message));
      } else if (ev.type === 'profile') {
        console.log('  [profile ' + ev.action + '] ' + (ev.profile ? ev.profile.id + ' (' + ev.profile.name + ')' : ev.profileId));
      } else if (ev.type === 'storage' && ev.action === 'error') {
        console.log('  [storage error] ' + (ev.error && ev.error.message));
      }
    },
    onLog: (line, stream) => {
      if (process.env.ANKI_LOG) process.stderr.write('[' + stream + '] ' + line);
    },
  });
}

function printTree(node, indent = 0, maxDepth = 3) {
  if (!node || indent > maxDepth) return;
  console.log('  ' + ' '.repeat(indent * 2) + '- ' + JSON.stringify(node.name) + ' id=' + node.deckId + ' new=' + node.newCount + ' learn=' + node.learnCount + ' review=' + node.reviewCount);
  for (const child of node.children || []) printTree(child, indent + 1, maxDepth);
}

let exitCode = 0;
try {
  console.log('smoke-wasm: wasm=' + wasmPath + ' (' + Math.round(fs.statSync(wasmPath).size / 1024 / 1024) + ' MB)');
  const engine = makeEngine('first');
  const t0 = Date.now();
  const info = await engine.init({ preferredLangs: ['zh-CN'] });
  console.log('smoke-wasm: init ok in ' + (Date.now() - t0) + 'ms, version=' + info.version + ', preferredLangs=' + info.preferredLangs.join(','));
  const profiles0 = await engine.listProfiles();
  console.log('smoke-wasm: profiles before=' + JSON.stringify(profiles0));
  const tOpen = Date.now();
  const profile = await engine.openProfile();
  console.log('smoke-wasm: openProfile(' + profile.id + ') ok in ' + (Date.now() - tOpen) + 'ms');
  const files = await engine.listDir('/anki/profiles/' + profile.id);
  console.log('smoke-wasm: profile files=' + JSON.stringify(files.map((f) => f.name + (f.type === 'dir' ? '/' : ':' + f.size))));
  const now = Math.floor(Date.now() / 1000);
  const tree = await engine.rpc('DecksService', 'DeckTree', { now });
  console.log('smoke-wasm: DeckTree name=' + JSON.stringify(tree.name) + ' deckId=' + tree.deckId + ' children=' + (tree.children ? tree.children.length : 0));
  printTree(tree);
  const current = await engine.rpc('DecksService', 'GetCurrentDeck', {});
  console.log('smoke-wasm: GetCurrentDeck name=' + JSON.stringify(current.name) + ' id=' + current.id);
  const counts = await engine.rpc('SchedulerService', 'CountsForDeckToday', { did: current.id });
  console.log('smoke-wasm: CountsForDeckToday=' + JSON.stringify(counts));
  try {
    await engine.rpc('DecksService', 'GetDeck', { did: 999999999 });
    console.log('smoke-wasm: WARN GetDeck(unknown) did not fail as expected');
  } catch (err) {
    console.log('smoke-wasm: expected error structure: code=' + err.code + ' kind=' + err.kind + ' message=' + JSON.stringify(String(err.message).slice(0, 80)));
  }
  const written = await engine.writeFile('/anki/imports/probe.txt', new TextEncoder().encode('hello-anki'));
  const readBack = new TextDecoder().decode(await engine.readFile('/anki/imports/probe.txt'));
  console.log('smoke-wasm: import file exists=' + (await engine.fileExists('/anki/imports/probe.txt')) + ' content=' + JSON.stringify(readBack));
  void written;
  const backupCreated = await engine.backup({ force: true });
  const backupFiles = await engine.listDir('/anki/backups');
  console.log('smoke-wasm: backup(force=true) created=' + backupCreated + ' files=' + JSON.stringify(backupFiles.map((f) => f.name + ':' + f.size)));
  await engine.flush();
  await engine.closeProfile();
  console.log('smoke-wasm: closed first engine');

  // Re-open with a fresh engine + fresh wasm instance using the same persisted storage.
  const engine2 = makeEngine('second');
  await engine2.init({ preferredLangs: ['zh-CN'] });
  const profiles = await engine2.listProfiles();
  console.log('smoke-wasm: profiles after reopen=' + JSON.stringify(profiles.map((p) => p.id + ':' + p.name)));
  const tReopen = Date.now();
  await engine2.openProfile(profile.id);
  console.log('smoke-wasm: reopen persisted collection ok in ' + (Date.now() - tReopen) + 'ms');
  const tree2 = await engine2.rpc('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
  console.log('smoke-wasm: persisted DeckTree name=' + JSON.stringify(tree2.name) + ' children=' + (tree2.children ? tree2.children.length : 0));
  const probe = new TextDecoder().decode(await engine2.readFile('/anki/imports/probe.txt'));
  console.log('smoke-wasm: global import file persisted=' + JSON.stringify(probe));
  const backupsAfterRestart = await engine2.listDir('/anki/backups');
  console.log('smoke-wasm: backups persisted across restart=' + JSON.stringify(backupsAfterRestart.map((f) => f.name + ':' + f.size)));
  const diag = engine2.getDiagnostics();
  console.log('smoke-wasm: diagnostics=' + JSON.stringify({ unknownImports: diag.unknownImports, wasiLastError: diag.wasiLastError, dirtyWrites: diag.dirtyWrites, dirtyDeletes: diag.dirtyDeletes, net: diag.net, lockKind: diag.lockKind }));
  const importModules = [...new Set(WebAssembly.Module.imports(new WebAssembly.Module(fs.readFileSync(wasmPath))).map((i) => i.module))].sort();
  console.log('smoke-wasm: wasm import modules=' + JSON.stringify(importModules));
  const allowedModules = new Set(['wasi_snapshot_preview1', 'anki_net']);
  const unexpectedModules = importModules.filter((m) => !allowedModules.has(m));
  await engine2.closeProfile();
  const failed = rpcLog.filter((e) => !e.ok);
  console.log('smoke-wasm: rpc calls=' + rpcLog.length + ' (failed=' + failed.length + '), total=' + (Date.now() - t0) + 'ms');
  if (diag.unknownImports.length > 0 || diag.wasiLastError || unexpectedModules.length > 0) {
    exitCode = 1;
    console.error('smoke-wasm: FAIL runtime reported unknown imports, wasi errors, or unexpected wasm import modules: ' + JSON.stringify({ unknownImports: diag.unknownImports, wasiLastError: diag.wasiLastError, unexpectedModules }));
  }
  console.log('smoke-wasm: PASS');
} catch (err) {
  exitCode = 1;
  console.error('smoke-wasm: FAIL - ' + (err && err.stack ? err.stack : err));
  if (err && err.kind) console.error('  kind=' + err.kind + ' code=' + err.code);
}
process.exit(exitCode);
