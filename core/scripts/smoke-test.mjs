#!/usr/bin/env node
// Smoke test for anki_core.wasm using Node's built-in WASI preview1 runtime.
// Usage: node core/scripts/smoke-test.mjs [path/to/anki_core.wasm]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WASI } from "node:wasi";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath =
  process.argv[2] ||
  path.resolve(here, "../dist/anki_core.wasm");

const services = JSON.parse(
  fs.readFileSync(path.resolve(here, "../rpc-services.json"), "utf8"),
).services;
function serviceIndex(name) {
  const svc = services.find((s) => s.name === name);
  if (!svc) throw new Error("unknown service " + name);
  return svc;
}
function methodIndex(serviceName, methodName) {
  const svc = serviceIndex(serviceName);
  const m = svc.methods.find((m) => m.name === methodName);
  if (!m) throw new Error("unknown method " + serviceName + "." + methodName);
  return { service: svc.index, method: m.index };
}

// --- Tiny protobuf helpers -------------------------------------------------
function varint(value) {
  let n = BigInt(value);
  if (n < 0n) n = BigInt.asUintN(64, n);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return out;
}
function tag(field, wire) {
  return varint((field << 3) | wire);
}
function fieldVarint(field, value) {
  return [...tag(field, 0), ...varint(value)];
}
function fieldBytes(field, bytes) {
  return [...tag(field, 2), ...varint(bytes.length), ...bytes];
}
function fieldString(field, str) {
  return fieldBytes(field, [...Buffer.from(str, "utf8")]);
}
function concat(...parts) {
  return Uint8Array.from(parts.flat());
}
function decodeFields(bytes) {
  const fields = [];
  let i = 0;
  const readVarint = () => {
    let result = 0n;
    let shift = 0n;
    while (true) {
      if (i >= bytes.length) throw new Error("truncated varint");
      const b = bytes[i++];
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7n;
    }
    return result;
  };
  while (i < bytes.length) {
    const key = Number(readVarint());
    const field = key >> 3;
    const wire = key & 7;
    if (wire === 0) {
      fields.push({ field, wire, value: Number(readVarint()) });
    } else if (wire === 2) {
      const len = Number(readVarint());
      fields.push({ field, wire, value: bytes.subarray(i, i + len) });
      i += len;
    } else if (wire === 1) {
      fields.push({ field, wire, value: bytes.subarray(i, i + 8) });
      i += 8;
    } else if (wire === 5) {
      fields.push({ field, wire, value: bytes.subarray(i, i + 4) });
      i += 4;
    } else {
      throw new Error("unsupported wire type " + wire);
    }
  }
  return fields;
}
function decodeDeckNode(bytes) {
  const fields = decodeFields(bytes);
  const get = (num) => fields.filter((f) => f.field === num);
  const node = {
    deck_id: get(1)[0]?.value ?? 0,
    name: get(2)[0] ? Buffer.from(get(2)[0].value).toString("utf8") : "",
    level: get(4)[0]?.value ?? 0,
    total_in_deck: get(13)[0]?.value ?? 0,
    total_including_children: get(14)[0]?.value ?? 0,
    new_count: get(8)[0]?.value ?? 0,
    children: get(3).map((f) => decodeDeckNode(f.value)),
  };
  return node;
}
function describeDeck(node, indent = 0) {
  const lines = [
    `${" ".repeat(indent)}- name=${JSON.stringify(node.name)} id=${node.deck_id} level=${node.level} new=${node.new_count} total=${node.total_in_deck}/${node.total_including_children}`,
  ];
  for (const child of node.children) lines.push(...describeDeck(child, indent + 2));
  return lines;
}

// --- Load and instantiate --------------------------------------------------
const moduleBytes = fs.readFileSync(wasmPath);
const module = new WebAssembly.Module(moduleBytes);
const imports = WebAssembly.Module.imports(module).map((i) => `${i.module}.${i.name}`);
const exportsList = WebAssembly.Module.exports(module).map((e) => e.name);
console.log("wasm:", wasmPath, `(${(moduleBytes.length / 1024 / 1024).toFixed(1)} MiB)`);
const allowedImports = (n) =>
  n.startsWith("wasi_snapshot_preview1.") ||
  n === "anki_net.http_request" ||
  n === "anki_net.http_release";
console.log("imports:", imports.length, "WASI+anki_net only:", imports.every(allowedImports));
const badImports = imports.filter((n) => !allowedImports(n));
if (badImports.length) throw new Error("unexpected imports: " + badImports.join(", "));
if (!imports.includes("anki_net.http_request") || !imports.includes("anki_net.http_release")) {
  throw new Error("missing anki_net imports");
}
for (const name of ["memory", "anki_alloc", "anki_free", "anki_init", "anki_rpc", "anki_version"]) {
  if (!exportsList.includes(name)) throw new Error("missing export " + name);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "anki-wasi-"));
const tmpDir = path.join(dataDir, "tmp");
fs.mkdirSync(path.join(dataDir, "collection.media"), { recursive: true });
fs.mkdirSync(tmpDir, { recursive: true });
const wasi = new WASI({
  version: "preview1",
  args: ["anki_core"],
  env: {},
  preopens: { "/data": dataDir, "/tmp": tmpDir },
});
const instance = new WebAssembly.Instance(module, {
  wasi_snapshot_preview1: wasi.wasiImport,
  anki_net: {
    http_request: () => 1,
    http_release: () => {},
  },
});
wasi.initialize(instance);
const { memory } = instance.exports;
const ex = instance.exports;
const mem = () => new Uint8Array(memory.buffer);

function allocWrite(bytes) {
  const ptr = ex.anki_alloc(bytes.length);
  mem().set(bytes, ptr);
  return ptr;
}
function readPacked(packed, free = true) {
  const v = BigInt(packed);
  const ptr = Number(v >> 32n);
  const len = Number(v & 0xffffffffn);
  const out = mem().slice(ptr, ptr + len);
  if (free && ptr !== 0) ex.anki_free(ptr, len);
  return out;
}
const decoder = new TextDecoder();

// --- anki_version ---
const versionStr = decoder.decode(readPacked(ex.anki_version()));
console.log("version:", versionStr);

// --- anki_init ---
function initBackend(obj) {
  const req = Buffer.from(JSON.stringify(obj), "utf8");
  const ptr = allocWrite(req);
  try {
    const out = decoder.decode(readPacked(ex.anki_init(ptr, req.length)));
    return JSON.parse(out);
  } finally {
    ex.anki_free(ptr, req.length);
  }
}
const initRes = initBackend({ preferredLangs: ["zh-CN"], server: false });
console.log("init:", JSON.stringify(initRes));
if (!initRes.ok) throw new Error("init failed");

// --- RPC helper ---
function rpc(service, method, input = new Uint8Array()) {
  const ptr = allocWrite(input);
  let packed;
  try {
    packed = ex.anki_rpc(service, method, ptr, input.length);
  } finally {
    if (input.length > 0) ex.anki_free(ptr, input.length);
  }
  const out = readPacked(packed);
  const status = out[0];
  const payload = out.subarray(1);
  return { status, payload };
}

// --- OpenCollection ---
const collectionPath = "/data/collection.anki2";
const mediaFolderPath = "/data/collection.media";
const mediaDbPath = "/data/collection.media.db2";
const openReq = concat(
  fieldString(1, collectionPath),
  fieldString(2, mediaFolderPath),
  fieldString(3, mediaDbPath),
);
const { service: colService, method: openMethod } = methodIndex("CollectionService", "OpenCollection");
let res = rpc(colService, openMethod, openReq);
console.log("OpenCollection:", "service", colService, "method", openMethod, "status", res.status, "payload", res.payload.length);
if (res.status !== 0) {
  console.log("payload hex:", Buffer.from(res.payload).toString("hex"));
  throw new Error("OpenCollection failed");
}

// --- DecksService.DeckTree ---
const { service: deckService, method: deckTreeMethod } = methodIndex("DecksService", "DeckTree");
res = rpc(deckService, deckTreeMethod, new Uint8Array());
console.log("DeckTree:", "service", deckService, "method", deckTreeMethod, "status", res.status, "payload", res.payload.length);
if (res.status !== 0) {
  console.log("payload hex:", Buffer.from(res.payload).toString("hex"));
  throw new Error("DeckTree failed");
}
const tree = decodeDeckNode(res.payload);
console.log("DeckTree result:");
console.log(describeDeck(tree).join("\n"));

// --- Some local collection operations ---
// ConfigService.GetConfigJson -> generic.Json { val }
const { service: configService, method: getConfigMethod } = methodIndex("ConfigService", "GetConfigJson");
res = rpc(configService, getConfigMethod, fieldString(1, "curDeck"));
console.log("GetConfigJson(curDeck):", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("GetConfigJson failed");

// DecksService.GetCurrentDeck (generic.Empty -> Deck)
const { service: s2, method: getCurrentDeckMethod } = methodIndex("DecksService", "GetCurrentDeck");
res = rpc(s2, getCurrentDeckMethod, new Uint8Array());
console.log("GetCurrentDeck:", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("GetCurrentDeck failed");

// --- NotetypesService.GetNotetypeNames ---
const { service: notetypesService, method: getNotetypeNamesMethod } = methodIndex("NotetypesService", "GetNotetypeNames");
res = rpc(notetypesService, getNotetypeNamesMethod, new Uint8Array());
console.log("GetNotetypeNames:", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("GetNotetypeNames failed");
const notetypeEntries = decodeFields(res.payload)
  .filter((f) => f.field === 1)
  .map((f) => {
    const nf = decodeFields(f.value);
    return {
      id: nf.find((x) => x.field === 1)?.value ?? 0,
      name: Buffer.from(nf.find((x) => x.field === 2)?.value ?? []).toString("utf8"),
    };
  });
console.log("notetypes:", notetypeEntries.map((n) => `${n.name}(${n.id})`).join(", "));
if (!notetypeEntries.length) throw new Error("no notetypes returned");

// --- NotesService.NewNote + AddNote ---
const basicNotetype = notetypeEntries[0];
const { service: notesService, method: newNoteMethod } = methodIndex("NotesService", "NewNote");
res = rpc(notesService, newNoteMethod, fieldVarint(1, basicNotetype.id));
console.log("NewNote:", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("NewNote failed");
const newNoteFields = decodeFields(res.payload);
const fieldCount = newNoteFields.filter((f) => f.field === 7).length;
const noteFields = [];
for (let i = 0; i < fieldCount; i++) noteFields.push(fieldString(7, i === 0 ? "Smoke question" : "Smoke answer"));
const noteBytes = concat(fieldVarint(3, basicNotetype.id), ...noteFields);
const addNoteReq = concat(fieldBytes(1, noteBytes), fieldVarint(2, 1));
const { service: addNoteSvc, method: addNoteMethod } = methodIndex("NotesService", "AddNote");
res = rpc(addNoteSvc, addNoteMethod, addNoteReq);
console.log("AddNote:", "service", addNoteSvc, "method", addNoteMethod, "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("AddNote failed");
const addNoteResp = decodeFields(res.payload);
const addedNoteId = addNoteResp.find((f) => f.field === 2)?.value ?? 0;
console.log("added note id:", addedNoteId);

// --- SearchService.SearchCards ---
const { service: searchService, method: searchCardsMethod } = methodIndex("SearchService", "SearchCards");
res = rpc(searchService, searchCardsMethod, fieldString(1, "deck:current"));
console.log("SearchCards(deck:current):", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("SearchCards failed");
const searchIds = [];
for (const f of decodeFields(res.payload)) {
  if (f.field !== 1) continue;
  let i = 0;
  const readVarint = () => {
    let result = 0n, shift = 0n;
    while (true) {
      const b = f.value[i++];
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return result;
      shift += 7n;
    }
  };
  while (i < f.value.length) searchIds.push(Number(readVarint()));
}
console.log("search card ids:", searchIds.join(",") || "(none)");
if (!searchIds.length) throw new Error("expected at least one card after AddNote");

// --- SchedulerService.GetQueuedCards ---
const { service: schedService, method: queuedCardsMethod } = methodIndex("SchedulerService", "GetQueuedCards");
res = rpc(schedService, queuedCardsMethod, fieldVarint(1, 5));
console.log("GetQueuedCards:", "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("GetQueuedCards failed");

// --- MediaService.AddMediaFile (exercises media DB + WASI filesystem) ---
{
  const { service: mediaService, method: addMediaMethod } = methodIndex("MediaService", "AddMediaFile");
  const req = concat(fieldString(1, "smoke.txt"), fieldBytes(2, [...Buffer.from("hello from wasm media")]));
  res = rpc(mediaService, addMediaMethod, req);
  console.log("AddMediaFile:", "status", res.status, "payload", res.payload.length);
  if (res.status !== 0) throw new Error("AddMediaFile failed");
  const stored = decodeFields(res.payload).find((f) => f.field === 1)?.value;
  const storedName = Buffer.from(stored ?? []).toString("utf8");
  console.log("stored media name:", storedName);
  if (!fs.existsSync(path.join(dataDir, "collection.media", storedName))) {
    throw new Error("media file not written on host filesystem");
  }
  // Adding the same content with the same name again must be deduplicated
  // without calling std::fs::canonicalize (unsupported on WASI preview1).
  res = rpc(mediaService, addMediaMethod, req);
  if (res.status !== 0) throw new Error("AddMediaFile (duplicate) failed");
  const storedAgain = Buffer.from(
    decodeFields(res.payload).find((f) => f.field === 1)?.value ?? [],
  ).toString("utf8");
  console.log("AddMediaFile duplicate:", storedAgain);
  if (storedAgain !== storedName) throw new Error("duplicate media name mismatch");
}

// --- CollectionService.CreateBackup ---
{
  fs.mkdirSync(path.join(dataDir, "backups"), { recursive: true });
  const { service, method } = methodIndex("CollectionService", "CreateBackup");
  const req = concat(
    fieldString(1, "/data/backups"),
    fieldVarint(2, 1),
    fieldVarint(3, 1),
  );
  res = rpc(service, method, req);
  console.log("CreateBackup:", "service", service, "method", method, "status", res.status, "payload", res.payload.length);
  if (res.status !== 0) throw new Error("CreateBackup failed");
}

// --- CloseCollection ---
const { service: closeService, method: closeMethod } = methodIndex("CollectionService", "CloseCollection");
res = rpc(closeService, closeMethod, new Uint8Array());
console.log("CloseCollection:", "service", closeService, "method", closeMethod, "status", res.status, "payload", res.payload.length);
if (res.status !== 0) throw new Error("CloseCollection failed");

// --- Error path: DeckTree with closed collection -> status 1 BackendError ---
res = rpc(deckService, deckTreeMethod, new Uint8Array());
console.log("DeckTree after close:", "status", res.status, "payload", res.payload.length, "(expected status 1)");
if (res.status !== 1) throw new Error("expected backend error status 1");

// --- Unknown service -> status 1 BackendError (InvalidServiceIndex) ---
res = rpc(999, 0, new Uint8Array());
console.log("Unknown service:", "status", res.status, "payload", res.payload.length, "(expected status 1)");
if (res.status !== 1) throw new Error("expected backend error status 1 for bad service");

fs.rmSync(dataDir, { recursive: true, force: true });
console.log("SMOKE TEST OK");
