#!/usr/bin/env node
// End-to-end sync test for the wasm core using the real frontend AnkiEngine
// with a curl-backed synchronous anki_net handler.
//
// Usage: node core/scripts/sync-test.mjs <endpoint-url> [user] [pass]
//   endpoint-url must end with '/', e.g. http://127.0.0.1:27701/ or
//   http://127.0.0.1:8081/t/<base64url(target)>/
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AnkiEngine } from "../../src/core/engine.ts";
import { MemoryStorage } from "../../src/runtime/storage.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const wasmPath = process.env.ANKI_WASM ?? path.join(root, "public", "anki_core.wasm");
const endpoint = process.argv[2] ?? "http://127.0.0.1:27701/";
const username = process.argv[3] ?? "test";
const password = process.argv[4] ?? "test";

let curlCounter = 0;
function curlNetHandler(request) {
  const id = curlCounter++;
  const headerFile = path.join(os.tmpdir(), `anki-net-${process.pid}-${id}.h`);
  const bodyFile = path.join(os.tmpdir(), `anki-net-${process.pid}-${id}.b`);
  const args = [
    "-sS",
    "--max-time",
    "120",
    "-X",
    request.method,
    "-D",
    headerFile,
    "-o",
    bodyFile,
    "-w",
    "%{http_code}",
    "-H",
    "Expect:",
    "--data-binary",
    "@-",
  ];
  for (const [key, value] of request.headers) {
    args.push("-H", `${key}: ${value}`);
  }
  args.push(request.url);
  try {
    const out = execFileSync("curl", args, {
      input: Buffer.from(request.body),
      maxBuffer: 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const status = Number.parseInt(out.toString("utf8").trim(), 10);
    const rawHeaders = fs.readFileSync(headerFile, "utf8");
    const blocks = rawHeaders.split(/\r?\n\r?\n/).filter((b) => b.trim().length > 0);
    const lastBlock = blocks[blocks.length - 1] ?? "";
    const headers = [];
    for (const line of lastBlock.split(/\r?\n/)) {
      if (!line || /^HTTP\//i.test(line)) continue;
      const idx = line.indexOf(":");
      if (idx > 0) headers.push([line.slice(0, idx).trim(), line.slice(idx + 1).trim()]);
    }
    const body = new Uint8Array(fs.readFileSync(bodyFile));
    return { status, headers, body };
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : "";
    const msg = stderr || (err && err.message ? String(err.message) : String(err));
    throw new Error(msg);
  } finally {
    try { fs.unlinkSync(headerFile); } catch {}
    try { fs.unlinkSync(bodyFile); } catch {}
  }
}

function makeEngine(label) {
  const storage = new MemoryStorage();
  const engine = new AnkiEngine({
    storage,
    loadWasm: async () => fs.readFileSync(wasmPath),
    persistDebounceMs: 20,
    netHandler: curlNetHandler,
    onEvent: (ev) => {
      if (ev.type === "rpc" && !ev.ok) {
        console.log(`  [${label} rpc FAIL] ${ev.service}.${ev.method}: ${ev.error?.message}`);
      }
    },
  });
  return { engine, storage };
}

const profileDir = "/anki/profiles/default";

async function addNote(engine, front, back) {
  const names = await engine.rpc("NotetypesService", "GetNotetypeNames", {});
  const entries = names.entries ?? [];
  const basic =
    entries.find((e) => typeof e.name === "string" && e.name.includes("问答题") && !e.name.includes("（")) ??
    entries.find((e) => typeof e.name === "string" && e.name.includes("Basic")) ??
    entries[0];
  if (!basic) throw new Error("no notetype");
  const note = await engine.rpc("NotesService", "NewNote", { ntid: basic.id });
  note.fields = note.fields.map((_, i) => (i === 0 ? front : back));
  const added = await engine.rpc("NotesService", "AddNote", { note, deckId: 1 });
  return added.noteId;
}

async function cardCount(engine) {
  const res = await engine.rpc("SearchService", "SearchCards", { search: "deck:current" });
  return (res.ids ?? []).length;
}

async function mediaSync(engine, label, auth) {
  await engine.rpc("SyncService", "SyncMedia", auth);
  for (let i = 0; i < 10; i++) {
    const status = await engine.rpc("SyncService", "MediaSyncStatus", {});
    if (!status.active) {
      console.log(`  [${label}] media status active=${status.active} progress=${JSON.stringify(status.progress ?? null)}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("media sync did not finish");
}

async function openFresh(label) {
  const { engine, storage } = makeEngine(label);
  await engine.init({ preferredLangs: ["zh-CN"], timezone: "CST-8" });
  await engine.openProfile();
  return { engine, storage };
}

const log = (...args) => console.log(...args);

let failed = false;
try {
  log("sync-test: wasm=" + wasmPath);
  log("sync-test: endpoint=" + endpoint);

  // --- Engine A: initial upload flow ---
  const A = await openFresh("A");
  // Login failure first
  try {
    await A.engine.rpc("SyncService", "SyncLogin", {
      username,
      password: password + "-wrong",
      endpoint,
    });
    throw new Error("wrong password login unexpectedly succeeded");
  } catch (err) {
    log("A: wrong password error kind=" + err.kind + " message=" + JSON.stringify(String(err.message)));
    if (err.kind !== "SYNC_AUTH_ERROR") throw new Error("expected SYNC_AUTH_ERROR, got " + err.kind);
  }
  const loginA = await A.engine.rpc("SyncService", "SyncLogin", { username, password, endpoint });
  log("A: login ok hkey=" + String(loginA.hkey).slice(0, 8) + "… endpoint=" + loginA.endpoint);
  if (!loginA.hkey) throw new Error("missing hkey");
  const authA = { hkey: loginA.hkey, endpoint: loginA.endpoint || endpoint };

  await addNote(A.engine, "Sync Q1", "Sync A1");
  log("A: cards before sync =", await cardCount(A.engine));
  const statusA = await A.engine.rpc("SyncService", "SyncStatus", authA);
  log("A: SyncStatus =", statusA.required);
  let colA = await A.engine.rpc("SyncService", "SyncCollection", { auth: authA, syncMedia: false });
  log("A: SyncCollection (fresh) =", colA.required, colA.serverMessage ? "msg=" + colA.serverMessage : "");
  if (colA.required === "FULL_SYNC" || colA.required === "FULL_UPLOAD") {
    await A.engine.rpc("SyncService", "FullUploadOrDownload", { auth: authA, upload: true });
    log("A: full upload done");
  } else if (colA.required !== "NO_CHANGES") {
    throw new Error("unexpected initial collection state for A: " + colA.required);
  }
  // collection reopened after full upload; add media and sync it
  await A.engine.rpc("MediaService", "AddMediaFile", {
    desiredName: "sync-test.txt",
    data: new TextEncoder().encode("hello sync media"),
  });
  await mediaSync(A.engine, "A", authA);
  colA = await A.engine.rpc("SyncService", "SyncCollection", { auth: authA, syncMedia: false });
  log("A: SyncCollection (after upload) =", colA.required);

  // --- Engine B: fresh local, full download ---
  const B = await openFresh("B");
  const loginB = await B.engine.rpc("SyncService", "SyncLogin", { username, password, endpoint });
  const authB = { hkey: loginB.hkey, endpoint: loginB.endpoint || endpoint };
  log("B: cards before sync =", await cardCount(B.engine));
  let colB = await B.engine.rpc("SyncService", "SyncCollection", { auth: authB, syncMedia: false });
  log("B: SyncCollection (fresh local) =", colB.required, colB.serverMessage ? "msg=" + colB.serverMessage : "");
  if (colB.required === "FULL_SYNC" || colB.required === "FULL_DOWNLOAD") {
    await B.engine.rpc("SyncService", "FullUploadOrDownload", { auth: authB, upload: false });
    log("B: full download done");
  } else if (colB.required !== "NO_CHANGES") {
    throw new Error("unexpected initial collection state for B: " + colB.required);
  }
  log("B: cards after download =", await cardCount(B.engine));
  if ((await cardCount(B.engine)) !== 1) throw new Error("B should have 1 card after full download");
  await mediaSync(B.engine, "B", authB);
  const mediaPath = profileDir + "/collection.media/sync-test.txt";
  const stat = await B.engine.statFile(mediaPath);
  log("B: downloaded media stat =", JSON.stringify(stat));
  if (!stat || stat.type !== "file") throw new Error("media file not downloaded to B");
  const mediaBytes = await B.engine.readFile(mediaPath);
  if (new TextDecoder().decode(mediaBytes) !== "hello sync media") throw new Error("media content mismatch");

  // --- Incremental sync: both sides add notes ---
  await addNote(A.engine, "Sync Q2", "Sync A2");
  await addNote(B.engine, "Sync Q3", "Sync B3");
  // A pushes its new note
  colA = await A.engine.rpc("SyncService", "SyncCollection", { auth: authA, syncMedia: false });
  log("A: incremental #1 =", colA.required);
  // B pulls A's note and pushes its own
  colB = await B.engine.rpc("SyncService", "SyncCollection", { auth: authB, syncMedia: false });
  log("B: incremental #1 =", colB.required);
  // A pulls B's note
  colA = await A.engine.rpc("SyncService", "SyncCollection", { auth: authA, syncMedia: false });
  log("A: incremental #2 =", colA.required);
  const countA = await cardCount(A.engine);
  const countB = await cardCount(B.engine);
  log("A: cards after incremental =", countA, "B: cards after incremental =", countB);
  if (countA !== 3 || countB !== 3) throw new Error(`expected 3 cards on both sides, got A=${countA} B=${countB}`);

  // Abort/no-op methods
  await A.engine.rpc("SyncService", "AbortSync", {});
  await A.engine.rpc("SyncService", "AbortMediaSync", {});
  log("A: AbortSync/AbortMediaSync ok");

  // --- Transport failure mapping (closed port) ---
  let netErr;
  try {
    await A.engine.rpc("SyncService", "SyncLogin", {
      username,
      password,
      endpoint: "http://127.0.0.1:1/",
    });
  } catch (err) {
    netErr = err;
  }
  log("A: transport error kind=" + netErr?.kind + " message=" + JSON.stringify(String(netErr?.message).slice(0, 160)));
  if (!netErr || netErr.kind !== "NETWORK_ERROR") throw new Error("expected NETWORK_ERROR for closed port");

  await A.engine.closeProfile();
  await B.engine.closeProfile();
  A.engine.dispose();
  B.engine.dispose();
  log("SYNC TEST OK");
} catch (err) {
  failed = true;
  console.error("SYNC TEST FAIL:", err && err.stack ? err.stack : err);
  if (err && err.kind) console.error("  kind=" + err.kind);
}
process.exit(failed ? 1 : 0);
