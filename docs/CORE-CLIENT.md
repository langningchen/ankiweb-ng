# Anki Web NG — Core Runtime and Frontend Client API

This document is for UI/feature developers and explains how to call the official Anki Rust core (wasm32-wasip1) from frontend code.
The core runtime runs entirely in a Web Worker: the wasm instance, the WASI runtime, the in-memory virtual file system (VFS), and IndexedDB persistence.
The main thread communicates asynchronously with the Worker through `AnkiClient` in `src/core/client.ts` and never touches wasm directly.

> Quick start: `import { anki } from '@/core';` (or `import { anki } from '@/core/index.ts'`).
> For ready-to-run examples, see "Examples" below and `scripts/smoke-wasm.mjs`.

## 1. Architecture and File Structure

```
src/runtime/             # Pure runtime (runs in both browser / Node, no protobuf dependency)
  vfs.ts                 # In-memory POSIX-style file system (path tree + fd table + dirty-file events)
  wasi.ts                # wasi_snapshot_preview1 implementation (based on Vfs, including poll_oneoff/clock/random)
  wasiConstants.ts       # WASI errno / filetype / oflags and other constants (matching wasi-sdk 35)
  ankiCore.ts            # Loads wasm and wraps the C ABI: anki_alloc/free/init/rpc/version
  ankiNet.ts             # anki_net import module: synchronous HTTP bridge (http_request/http_release + sync XHR)
  storage.ts             # AnkiStorage interface, ownerOfPath, MemoryStorage (for tests), default profile constants
  idbStorage.ts          # IndexedDB implementation (database name ankiweb-ng)
  errors.ts              # AnkiError / AnkiRpcError / AnkiInitError and Worker serialization
  timezone.ts            # Derives POSIX TZ strings with DST rules via Intl (e.g. EST5EDT4,M3.2.0/2,M11.1.0/2)
  profileLock.ts         # Cross-tab mutual exclusion for the same profile (Web Locks + BroadcastChannel; in-memory hub for Node tests)
src/core/                # Frontend client + protocol layer
  index.ts               # Public entry: exports the anki singleton, types, error classes, RPC_SERVICES
  client.ts              # AnkiClient (main thread, Worker bridge; SharedWorker by default, falls back to Dedicated Worker)
  engine.ts              # AnkiEngine (orchestration inside Worker/Node: core + Vfs + storage + profiles)
  proto.ts               # protobufjs encode/decode, service/method resolution, BackendError decoding
  types.ts               # Public types such as InitOptions / AnkiEvent / AnkiApi
  proto/services.generated.ts  # service/method numeric index table (from core/rpc-services.json)
  proto/bundle.generated.ts    # protobufjs JSON descriptors for all protos (about 117KB)
  backendAdapter.ts      # Real CollectionBackend implementation (DeckTree/GetDeck/SetCurrentDeck/...)
  bootstrap.ts           # install(), called from main.tsx via import.meta.glob
src/workers/
  anki.shared.worker.ts  # SharedWorker entry (default transport): one AnkiEngine shared per origin; serial queue + event broadcast + window attachment protection
  anki.worker.ts         # Dedicated Worker entry (fallback/single-window lock mode): owns AnkiEngine + IdbStorage
  workerCore.ts          # Engine host shared by Dedicated/Shared Worker (creates AnkiEngine, op dispatch)
  protocol.ts            # Main thread <-> Worker message types (including SharedWorker ping/pong/detach control messages)
scripts/
  gen-core.mjs           # Generates the proto bundle and service mapping (node scripts/gen-core.mjs)
  smoke-wasm.mjs         # Real wasm Node smoke test (npm run smoke:wasm)
  browser-smoke.mjs      # Real browser smoke test (headless Chromium + Vite dev) (node scripts/browser-smoke.mjs)
  multitab-smoke.mjs     # Real browser two-tab exclusion/takeover/release-notification smoke test (forces Dedicated fallback mode)
  sharedworker-smoke.mjs # Real browser multi-window shared-core smoke test (default SharedWorker: attach/visibility/event broadcast/switch protection/close survival/persistence/fallback)
  sync-smoke.mjs         # Real browser sync smoke test (sync XHR anki_net → relay → upstream fixture upload/download)
tests/core/              # Node native tests (npm run test:core)
```

### Data Flow

1. Before mounting, `main.tsx` calls `install()` via `import.meta.glob('/src/core/bootstrap.{ts,tsx}')`.
2. `install()` → `anki.init()` → Worker creates `AnkiEngine` → `fetch` `public/anki_core.wasm` →
   instantiate wasm (inject WASI imports + `anki_net` HTTP bridge) → `anki_init({"preferredLangs":[...],"server":false})` → open IndexedDB.
   **In the browser, SharedWorker is used by default (`src/workers/anki.shared.worker.ts`, name `anki-core`)**: all windows/popups on the same origin share one
   AnkiEngine (one wasm core, one in-memory VFS, one IndexedDB store); if `SharedWorker` is unavailable or construction fails, it automatically falls back to a Dedicated Worker.
3. `install()` calls `anki.openProfile(options.profileId)`: when the id is omitted, the engine resolves "last opened profile (`lastProfileId`) → first profile →
   auto-create default profile", so the main window and popups all attach to **the same opened profile** (`openProfile` for the same profile is idempotent in shared mode).
   On completion it registers the real backend via `setBackend(real)` and `useAppStore.getState().attachBackend(real)`, and exposes the debug entry point on `window.__anki` (each window has its own `__anki`).
4. After that, every `anki.rpc(...)` from the UI is a Worker message; the Worker executes wasm RPC synchronously (a single Worker runs serially, and requests from all windows share the same serial queue),
   persists file changes to IndexedDB, and then returns the result. Responses are sent only to the requesting window; `rpc` / `profile` / `storage` / `state` / `lock` events are broadcast to all connected windows.

## 2. Loading wasm and Initializing under Vite dev / preview

- wasm file location: `public/anki_core.wasm`, produced and copied by `core/scripts/build-wasm.sh` in core-wasm.
  Vite serves it as-is at the site root.
- Default client wasm URL: `new URL(import.meta.env.BASE_URL + 'anki_core.wasm', location.href)`,
  e.g. `http://localhost:5173/anki_core.wasm` under dev and `http://localhost:4173/anki_core.wasm` under preview.
  If deployed under a subpath, `BASE_URL` takes effect; you can also override it explicitly with `anki.init({ wasmUrl: '...' })`.
- Worker creation (Vite natively supports both `new ...Worker(new URL(..., import.meta.url), { type: 'module' })` forms; `vite.config.ts` already sets `worker.format: 'es'`):
  - Default: `new SharedWorker(new URL('../workers/anki.shared.worker.ts', import.meta.url), { type: 'module', name: 'anki-core' })`;
    Vite dev serves the module shared worker directly, and production builds emit `dist/assets/anki.shared.worker-*.js` separately.
  - Fallback: `new Worker(new URL('../workers/anki.worker.ts', import.meta.url), { type: 'module', name: 'anki-core' })`
    (`ankiWorkerUrlPlugin` in `vite.config.ts` rewrites that literal into a `?worker&url` import; `AnkiClient`'s `createWorker`/`workerUrl` still follow this path).
  - Use `new AnkiClient({ useSharedWorker: false })` to force the Dedicated fallback; `sharedWorkerUrl`/`sharedWorkerName` override the SharedWorker entry/instance name.
- Because the Worker is a module worker, Vite dev needs no extra configuration; be sure to access it over HTTP(S) (do not open dist via `file://`).
- The first load fetches about 36MB of wasm and compiles it (about 0.2s init measured on this machine; in the browser it depends on cache and device).
  Initialization is idempotent: repeated `anki.init()` / `install()` calls reuse the same Worker.
- Run `pnpm build` before `preview` (`dist/anki_core.wasm` is copied from `public/`).
- IndexedDB database name: `ankiweb-ng` (current version 1), with three stores: `profiles`, `files`, `meta`.

### Initialization Failure Behavior

- When `anki.init()` fails it throws `AnkiInitError` (`code: 'init'`), with a message that states the cause, e.g.:
  `Failed to fetch Anki core wasm from http://.../anki_core.wasm: HTTP 404 ... Has public/anki_core.wasm been built?`,
  `anki_init failed: ...`, `Anki core wasm is missing required export(s): ...`.
- When `install()` (bootstrap) fails, it does **not** throw to main.tsx: it logs the error with `console.error`, keeps the mock backend so the UI can still render,
  and dispatches an `anki-install-error` event on `window` (`detail: { code, message }`); `getInstallError()` is also available for querying.
  Pass `install({ throwOnError: true })` to throw instead.
- For debugging, run `await __anki.getDiagnostics()` in DevTools to inspect wasm version, unknown imports, WASI errors, stdout/stderr, and dirty-file count.

## 3. Client API (`import { anki } from '@/core'`)

### 3.1 Lifecycle and Profiles

```ts
await anki.init({ preferredLangs?, wasmUrl?, env?, timezone?, dbName? }); // -> { version, wasmBytes, preferredLangs, server }
const profiles = await anki.listProfiles();                  // ProfileRecord[] { id, name, createdAt, updatedAt }
const p = await anki.createProfile('Study User');            // name must be non-empty and unique; may pass { id } ([A-Za-z0-9_-]{1,64})
await anki.deleteProfile(p.id);                              // deletes the profile record and all its files (closes the current profile first)
const opened = await anki.openProfile(p.id);                 // omit id: last used / first / auto-create id='default' name='Default'; explicitly passing 'default' on a fresh database also auto-creates it
await anki.openProfile(p.id, { takeover: true });           // when the same profile is open in another tab, ask it to close and take over (see below)
await anki.takeOverProfile(p.id);                            // equivalent to openProfile(p.id, { takeover: true })
await anki.backup({ force?: boolean, folder?: string });     // CollectionService.CreateBackup; returns whether a backup was actually created; false when no profile is open
await anki.closeProfile();                                   // automatically attempts a backup before closing (the core dedupes by modification time/min interval; failure does not block), then CloseCollection and force flush
// Compatibility aliases: openCollection(id?) / closeCollection()
```

**Language (preferredLangs)**: `init` no longer hardcodes the language; when `preferredLangs` is omitted/empty, the core falls back (via the `LANG=C.UTF-8` environment).
`install()` in `bootstrap.ts` resolves in this priority order: `options.preferredLangs` > `localStorage['ankiweb-ng.lang']`
 (consistent with `LANGUAGE_STORAGE_KEY` in `src/i18n/runtime.ts`; the value may be `"en-US"`, `"zh-CN"` or a JSON array) > `<html lang="en-US">` > `navigator.languages` > `[]`;
`main.tsx` passes `preferredLangs` explicitly from `corePreferredLangs()`. When no valid stored choice exists, the UI's `getLanguage()` auto-detects the first supported locale from `navigator.languages` (exact tag → base language → Chinese script/region mapping `zh-Hans`→`zh-CN`, `zh-Hant`/`zh-TW`/`zh-HK`/`zh-MO`→`zh-TW`; unsupported entries are skipped; fallback `en-US`), so the core receives the same locale. Switching language requires re-`init` (a page reload takes effect).

**Multi-window shared core (SharedWorker by default)**: the main window and popups opened via `window.open` (`/add`, `/browse`, `/stats`, `/deck-options?popup=1`) share the same origin,
so by default they connect to the same SharedWorker (same URL+name) and thus share one `AnkiEngine`: the same collection, the same in-memory VFS, and the same set of serial queues. Key points:
- Calls such as `openProfile('default')` in each window are idempotent for the current profile; the second/third window attaches directly with no lock screen/Web Locks exclusion;
- Changes (RPCs) from one window are immediately visible to others; `rpc` events are broadcast to all windows, and popups/main window refresh accordingly (the App also has focus/visibility/storage refresh);
- **All windows share the same currently open profile**. If other live windows are still attached to the current profile, any request from any window to **switch profile**, call `closeProfile()`,
  or delete the current profile is rejected with `AnkiProfileLockedError` (`code='locked'`, `canTakeOver=false`, message like
  "This collection is in use in another Anki window; close the other Anki windows before switching accounts."); the UI shows it as "Unable to open account: ... / Unable to delete account: ...";
  read/write RPCs, creating profiles, switching/deleting non-current profiles, and backup/flush are not restricted;
- Closing a window only performs `anki.backup()` + `anki.flush()` (`pagehide`/`beforeunload` in `bootstrap.ts`) and does **not** call `closeProfile()`;
  the SharedWorker stays alive while other windows remain; after all windows close, the browser terminates the SharedWorker (data has already been written to IndexedDB by autoPersist after RPCs,
  and a new window reads it again);
- Window attachment detection: each window is marked attached after a successful `openProfile`; window unload/`terminate()` sends a `{op:'detach'}` control message;
  when determining whether other windows are still attached, the SharedWorker sends `{requestId:0,ping}` liveness probes to other attached ports (clients reply `{op:'pong'}`, and a 400ms timeout treats them as closed),
  so even a window that closed abnormally without sending detach will not block switching forever; on bfcache restore (`pageshow persisted`) the client calls `openProfile` again to attach;
- In the SharedWorker the engine is created with `profileLock: null`, so `getDiagnostics().lockKind === 'none'`; `getDiagnostics().transport` is
  `'shared-worker' | 'dedicated-worker' | 'custom'`; `AnkiClient` adds `getTransport()`;
- The first `init` decides wasm/language/timezone/`dbName` (later windows' `init` reuse the cached `InitResult`); `dbName` can also be an `AnkiClient` constructor option (for fallback/smoke tests).

**Multi-tab mutual exclusion in fallback mode (Dedicated Worker)**: used when `SharedWorker` is unavailable (e.g. some Safari/old browsers, non-secure contexts), construction fails, or explicitly
with `new AnkiClient({ useSharedWorker: false })`, each window uses an independent Dedicated Worker plus the existing Web Locks/BroadcastChannel locking:
under the same browser origin, `openProfile` first acquires the profile lock (`navigator.locks`, lock name `ankiweb-ng:profile:<id>`;
older environments without Web Locks fall back to a BroadcastChannel lease lock). A second tab opening the same profile receives
`AnkiProfileLockedError` (`code='locked'`, `profileId`, `canTakeOver=true`, default message "This account is already open in another tab"),
and remains closed itself. When `openProfile(id, { takeover: true })` is called, the current holder receives
`takeover-request` in a `lock` event and automatically calls `closeProfile()` (backup/flush first, then release the lock); the taker waits for the lock to be released (1500ms by default) and then opens;
if the holder does not respond, an error is reported: "This account is already open in another tab, and the other tab did not respond to the takeover request." On close/release, BroadcastChannel
notifies other tabs with a `lock` event `released` (`fromOtherTab: true`). Node/test environments have no lock by default; pass to `AnkiEngine` options
`profileLock: null` (disable) or `createMemoryProfileLockHub().createLock('tab-a')` (for multi-tab tests). `getDiagnostics()` reports
`lockKind` (`'web-locks' | 'broadcast' | 'memory' | 'none'`) and `lockTabId`.

**Automatic backup**: before `CloseCollection`, `closeProfile()` (including switching profiles and `deleteProfile` closing the current profile) calls
`CollectionService.CreateBackup({ backupFolder: '/anki/backups', force: false, waitForCompletion: true })`;
the engine ensures the backup directory exists first. The core only actually creates a backup when the collection has changed since the last backup and the minimum backup interval is met (rotating old backups per backup preferences),
so a normal close is usually just a fast check. A backup failure only emits an `rpc` failure event and does not block closing/switching. Adjust with the `AnkiEngine` constructor option
`backup: { enabled?: boolean, folder?: string, force?: boolean }`, or have the UI call `anki.backup({ force: true })` explicitly;
`bootstrap.ts` also makes a best-effort `anki.backup()` + `anki.flush()` on `pagehide`/`beforeunload` (completion before page unload is not guaranteed).
Backup files live under the global `/anki/backups/backup-<time>.colpkg` (empty owner; retained across profiles and persisted across restarts).

Internal steps of `openProfile(id)`:
1. Resolve the target profile; if it is the same as the currently opened profile, return immediately (idempotent: no reopen, no lock reacquire). Otherwise, if a profile is already open, call `closeProfile()` first (backup, flush, release lock).
   In SharedWorker mode, if the target differs from the current profile and other live windows are still attached to the current profile, before calling the engine the coordinator rejects with
   `AnkiProfileLockedError` (`canTakeOver=false`, "please close other Anki windows first"), and will not silently switch out the collection other windows are using.
2. Restore the profile's files from IndexedDB (including `collection.anki2`, `collection.anki2-wal`, `collection.anki2-shm`,
   `collection.media/**`, `collection.media.db2`, `collection.anki2.lock/**`, etc.) into the in-memory VFS.
3. Ensure directories `/anki/profiles/<id>/` and `/anki/profiles/<id>/collection.media` exist.
4. Call `CollectionService.OpenCollection` with:
   - `collectionPath`: `/anki/profiles/<id>/collection.anki2`
   - `mediaFolderPath`: `/anki/profiles/<id>/collection.media`
   - `mediaDbPath`: `/anki/profiles/<id>/collection.media.db2`
5. Update the `lastProfileId` metadata and force flush, then return `ProfileRecord`.

### 3.2 RPC Calls (Recommended)

```ts
const tree = await anki.rpc('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) });
const deck = await anki.rpc('DecksService', 'GetCurrentDeck', {});
await anki.rpc('DecksService', 'SetCurrentDeck', { did: 1 });
const queued = await anki.rpc('SchedulerService', 'GetQueuedCards', { fetchLimit: 1 });
await anki.rpc('SchedulerService', 'AnswerCard', { cardId: cardId, rating: 'GOOD' }); // enums accept string names
const bytes = await anki.rpcRaw('DecksService', 'DeckTree', new Uint8Array(0));      // raw request/response bytes
```

- `rpc<T>(service, method, request?)`: `request` is a plain JS object (or raw `Uint8Array` bytes, or omitted),
  and returns a plain JS object (`T` is only a type annotation; at runtime it is the protobufjs decode result).
- `call(...)` is an alias of `rpc(...)`.
- **Service names**: the proto service names from `core/rpc-services.json` with the `Backend` prefix removed, such as
  `DecksService`, `CardsService`, `NotesService`, `CollectionService`, `SchedulerService`, `ConfigService`,
  `MediaService`, `ImportExportService`, `NotetypesService`, `TagsService`, `StatsService`, `SearchService`,
  `CardRenderingService`, `DeckConfigService`, `I18nService`, etc. (22 in total; see `src/core/proto/services.generated.ts` for the full list).
  Forms such as `decks`, `Decks`, `BackendDecksService`, and `backend_decks_service` are also accepted.
- **Method names**: the original rpc names in the proto (PascalCase), such as `DeckTree`, `GetQueuedCards`, `AnswerCard`, `OpenCollection`;
  camelCase / snake_case (`deckTree`, `deck_tree`, `open_collection`) are also accepted.
- **Data conventions (important)**:
  - Field names are always **camelCase** (protobuf3 JSON mapping), e.g. `deckId`, `newName`, `cardId`, `fetchLimit`.
  - Enum fields decode to **string names** (e.g. `'GOOD'`, `'BROWSER'`, `'NOT_FOUND_ERROR'`); requests accept either string names or numbers.
  - 64-bit integers (int64/uint64) decode to **JS numbers** (Anki IDs/timestamps are within the safe integer range); requests may pass number/string.
  - `bytes` fields decode to `Uint8Array`; pass `Uint8Array` in requests.
  - Unset fields are populated with default values (`defaults: true`); repeated fields are always arrays, and map fields are plain objects.
  - `oneof` fields appear as ordinary fields (inactive members are `null` or the default value), with no `$case` wrapper.
  - Empty messages (`generic.Empty`) may omit the request or pass `{}`, and the response is `{}`.
  - Unrecognized keys in a request object are ignored by protobufjs (misspelled fields do not error; check against types/docs).
- Timestamp note: fields like `int64 now` in protos are usually **seconds** (Anki `TimestampSecs`), not milliseconds. For example,
  `DecksService.DeckTree({ now })` passes `Math.floor(Date.now() / 1000)`.
- For the full service/method list (with numeric indices and request/response type names), import `RPC_SERVICES` to inspect it, or see
  `core/proto/anki/*.proto` and `src/core/proto/services.generated.ts`.
  Common methods like `SchedulerService.AnswerCard` are in `core/proto/anki/scheduler.proto`.
- After updating `proto` files, run `node scripts/gen-core.mjs` to regenerate (it prefers `core/rpc-services.json`).

### 3.3 Virtual File System File Transfer (Import/Export/Media)

All paths may be written as absolute `/anki/...` paths or as paths relative to `/anki` (`imports/x.apkg` ≡ `/anki/imports/x.apkg`).
Writes create parent directories automatically; file size is limited only by browser memory/IndexedDB quota.

```ts
await anki.writeFile('/anki/imports/deck.apkg', uint8arrayOrArrayBufferOrString);
const bytes: Uint8Array = await anki.readFile('/anki/imports/deck.apkg');
await anki.removeFile('/anki/imports/deck.apkg');          // files only; directories produce an fs error
await anki.removeDir('/anki/exports/old', { recursive: true });
const entries = await anki.listDir('/anki/imports');        // [{ name, type: 'file'|'dir', size, mtimeMs }]
await anki.makeDir('/anki/exports/nested');
if (await anki.fileExists('/anki/exports/out.apkg')) { /* ... */ }
const st = await anki.statFile('/anki/exports/out.apkg');   // { type, size, mtimeMs } | null
await anki.flush();                                          // explicitly wait for persistence to finish (usually unnecessary)
```

**Import .apkg / .csv flow example:**

```ts
const input: HTMLInputElement = ...;
const file = input.files![0];
const bytes = new Uint8Array(await file.arrayBuffer());
const path = '/anki/imports/' + file.name;
await anki.writeFile(path, bytes);
// ImportAnkiPackageRequest { package_path, options }; for options, first get defaults with GetImportAnkiPackagePresets.
const options = await anki.rpc('ImportExportService', 'GetImportAnkiPackagePresets', {});
await anki.rpc('ImportExportService', 'ImportAnkiPackage', { packagePath: path, options });
```

**Export .apkg flow example:**

```ts
const outPath = '/anki/exports/export.apkg';
// ExportAnkiPackageRequest { out_path, options: { with_scheduling, with_deck_configs, with_media, legacy }, limit? }
await anki.rpc('ImportExportService', 'ExportAnkiPackage', {
  outPath,
  options: { withScheduling: true, withDeckConfigs: true, withMedia: true, legacy: false },
});
const bytes = await anki.readFile(outPath);
// Trigger download with Blob + URL.createObjectURL; exported files persist under /anki/exports until removed with removeFile/removeDir.
```

(Request/response fields follow `core/proto/anki/import_export.proto`: `ImportAnkiPackageRequest { packagePath, options }`,
`ExportAnkiPackageRequest { outPath, options, limit? }`; both return import/export statistics; use `__anki.rpc(...)` in DevTools for interactive debugging.)

**Persistence rules:**

- `/anki/profiles/<id>/**`: owned by profile `<id>`, private to that profile; owner = `<id>` when written to IndexedDB.
- All other `/anki/**` paths (such as `/anki/imports/**`, `/anki/exports/**`, `/tmp/**`): global files (owner = `''`),
  **not** cleaned up when closing/switching/deleting profiles; only explicit `removeFile`/`removeDir` deletes them.
- Before each RPC returns, files modified/deleted by that RPC are **immediately** written to IndexedDB (WAL and main DB committed atomically in the same transaction);
  filesystem write operations (writeFile, etc.) are also persisted before completing; a 1-second debounce is an additional fallback, and `closeProfile()` / `flush()` force persistence.
- SQLite files such as `collection.anki2-wal`, `collection.anki2-shm`, and `collection.anki2-journal` are persisted alongside the main DB;
  on profile close `CloseCollection` checkpoints the WAL, and deletion events are likewise synced to IndexedDB.
- After a page refresh: re-running `init()` + `openProfile()` restores all files from IndexedDB (including a not-yet-checkpointed WAL).
  `bootstrap.ts` also registers a best-effort `flush()` on `pagehide`/`beforeunload`.

### 3.4 Events and State

```ts
const offRpc = anki.onRpc((ev) => {
  // ev: { type:'rpc', service, method, ok, durationMs, error?: { code, message, kind?, service?, method? } }
  if (ev.ok) refreshCurrentView();
});
const off = anki.subscribe((ev) => {
  // 'rpc' | 'profile' | 'storage' | 'state' | 'lock'
  // profile: { type:'profile', action:'opened'|'closed'|'created'|'deleted', profile?, profileId? }
  // storage: { type:'storage', action:'flushed'|'error', files?, error? }
  // state:   { type:'state', state: { initialized, profileId, busy } }
  // lock:    { type:'lock', action:'acquired'|'released'|'takeover-request'|'lost', profileId, tabId?, fromOtherTab? }
});
offRpc(); off();
const state = anki.getState();          // { initialized, profileId, busy }
const lastError = anki.getLastError();  // ErrorSummary | null
const diag = await anki.getDiagnostics(); // includes unknownImports / wasiLastError / net('sync-xhr'|'custom'|'unavailable') / lockKind / lockTabId
```

Both successful and failed RPCs trigger an `rpc` event (`durationMs` is useful for performance observation).
`busy` in `getState()` indicates whether Worker requests are pending.

### 3.5 Error Structure

All errors are `AnkiError` or its subclasses (`src/runtime/errors.ts`); across Workers, `serializeError`/`deserializeError` preserve the structure:

| Class | `code` | Extra fields | Scenario |
| --- | --- | --- | --- |
| `AnkiRpcError` | `'rpc'` | `kind` (BackendError.Kind string name, e.g. `'NOT_FOUND_ERROR'`, `'DB_ERROR'`, `'INVALID_INPUT'`), `service`, `method`, `context?`, `backtrace?` | Core returns status 1 (BackendError protobuf) or status 2 (text error; in that case `kind='UNKNOWN'`) |
| `AnkiInitError` | `'init'` | — | wasm load failure, `anki_init` failure, storage open failure, API called before initialization |
| `AnkiError` | `'protocol'` | — | Unknown service/method, request encoding failure, Worker message anomaly |
| `AnkiError` | `'fs'` | — | File not found / is a directory / permissions, etc. (message contains `ENOENT`, etc.) |
| `AnkiError` | `'storage'` | — | IndexedDB read/write failure |
| `AnkiProfileLockedError` | `'locked'` | `profileId`, `canTakeOver` (true=can request takeover) | In fallback mode, the same profile is already open in another tab (`canTakeOver=true`; default `message` is "This account is already open in another tab", and the takeover-timeout message includes "and the other tab did not respond to the takeover request"); in shared-core mode, switching/closing/deleting the current profile while other windows are still using it (`canTakeOver=false`, message includes "please close other Anki windows first") |
| `AnkiError` | `'wasm'` / `'trap'` | — | wasm instantiation failure, missing exports, `proc_exit`/trap |

`BackendError.message` is localized text from the core (e.g. "The database has an inconsistency problem. Please use the 'Check Database' operation. No such deck: '999'"),
which can be shown directly to the user; `kind` is suitable for branching; `service`/`method` help with locating the source.

```ts
import { AnkiRpcError } from '@/core';
try {
  await anki.rpc('DecksService', 'GetDeck', { did: 999 });
} catch (err) {
  if (err instanceof AnkiRpcError) console.warn(err.kind, err.message, err.service, err.method);
  else throw err;
}
```

## 4. Integration with the UI Shell (`src/core/bootstrap.ts` / `backendAdapter.ts`)

- `main.tsx`'s `import.meta.glob('/src/core/bootstrap.{ts,tsx}')` finds `src/core/bootstrap.ts` and `await install()`s it.
- `install()` resolves `preferredLangs` (`options.preferredLangs` > `localStorage['ankiweb-ng.lang']` > `<html lang>` > `navigator.languages` > `[]`; with no stored preference the app resolves the system language to a supported UI locale first),
  `LANGUAGE_STORAGE_KEY = 'ankiweb-ng.lang'` (consistent with `src/i18n/runtime.ts`; also accepts the aliases `ankiweb-ng:language` and `ankiweb-ng.language`).
- After `install()` succeeds:
  1. `setBackend(backend)` registers with `src/app/backend.ts`;
  2. `useAppStore.getState().attachBackend(backend)` replaces the mock backend captured at store module initialization and triggers `refreshAll()`;
  3. `window.__anki = anki` serves as the browser debugging entry point.
- On failure it keeps the mock backend and dispatches the `window` event `'anki-install-error'` (`detail: { code, message }`).
- `createAnkiBackend(anki)` implements `CollectionBackend`:
  - `getDeckBrowser()`: concurrently calls `DecksService.DeckTree({ now: seconds })`, `DecksService.GetCurrentDeck({})`,
    `SchedulerService.StudiedToday({})`; converts the core-returned `DeckTreeNode` (`name` is only the last segment, including the synthetic root node deckId=0)
    into the full-path names (`parent::child`) and top-level list that the UI needs.
  - `getOverview(deckId)`: `DeckTree` for counts + `DecksService.GetDeck({ did })` for `normal.description` (full deck names are joined from parent paths in the tree).
  - `selectDeck` → `SetCurrentDeck`; `createDeck` → `NewDeck` then rename via `AddDeck`; `renameDeck` → `RenameDeck`;
    `deleteDeck` → `RemoveDecks`; `setDeckCollapsed` → `SetDeckCollapsed({ scope: 'BROWSER' })`.
  - `getSyncState()` returns `{ status: 'idle' }`; `sync()` returns `{ status: 'idle', message: 'Sync is not yet supported in the browser version' }` (legacy implementation; sync capability is now provided by the core wasm's `SyncService.*`: sync XHR through `anki_net` via the relay; see `src/features/sync/` and Section 6).
- To use the client directly elsewhere, `import { anki } from '@/core'`, or `import { AnkiClient } from '@/core'` to create an independent instance (`new AnkiClient()`).

## 5. Testing and Debugging

```bash
npm run test:core        # node --test tests/core/*.test.ts (Node 24 native TS, no browser)
npm run smoke:wasm       # Real wasm smoke test: init + openProfile + DeckTree + persistence reopen (SKIP when wasm is missing; --require forces failure)
node scripts/browser-smoke.mjs   # Real browser smoke test: headless Chromium opens /wasi-smoke.html (full Worker + wasm + IndexedDB chain)
node scripts/multitab-smoke.mjs # Real browser multi-tab smoke test: two pages exclusion/takeover/release notification (forces Dedicated fallback mode)
node scripts/sharedworker-smoke.mjs # Real browser multi-window shared-core smoke test: three pages share SharedWorker, mutual data visibility, event broadcast, switch/close/delete protection, close survival, persistence, Dedicated fallback
node scripts/sync-smoke.mjs     # Real browser sync smoke test: sync XHR anki_net → relay → upstream fixture (upload decks → new profile download verification; SKIP when fixture is missing, --require forces failure)
node scripts/gen-core.mjs   # Regenerate the proto bundle and services mapping (after proto / rpc-services.json changes)
npx tsc --noEmit -p tsconfig.json   # Type check
```

Contents of `tests/core/`:
- `wasi.test.ts`: directly calls WASI imports to verify fd/path/clock/poll/args/environ/proc_exit and other protocols.
- `vfs.test.ts`: VFS path normalization, owner attribution, fd lifecycle, rename/unlink, readdir, persistence events.
- `proto.test.ts`: service/method indices (`DecksService=9`, `DeckTree=4`, `OpenCollection=3/0`...), alias resolution, encode/decode, BackendError decoding.
- `ankiNet.test.ts`: `anki_net` encode/decode (request/response/header parsing/URL validation), `createAnkiNetImports` success/failure/out-of-bounds/release behavior under a fake host, sync XHR handler (fake XMLHttpRequest: method/url/async/headers/withCredentials/responseType, error text).
- `timezone.test.ts`: Intl → POSIX TZ rules (New York/Berlin/London/Sydney/Auckland/Shanghai/Kolkata and 14 other time zones), compared with Intl every 6h throughout the year and at transition seconds; `TZ=America/New_York` subprocess check.
- `wasi-tz.test.ts`: a C probe compiled with wasi-sdk (`tests/core/fixtures/tz_probe.wasm`, source `tz_probe.c`) verifies local time and DST transitions for `EST5EDT4,...`/`CET-1CEST-2,...`/`<+08>-8`/`UTC0` against real wasi-libc `localtime_r`.
- `profileLock.test.ts`: two engines under an in-memory lock hub simulate two tabs: reject with `AnkiProfileLockedError`, takeover closes the old tab, release notification, takeover timeout, error serialization, Node lockless behavior.
- `backup.test.ts`: `backup({force})` creates and persists `.colpkg`, auto-backup deduplication on profile close/switch, backup failure does not block close, `backup.enabled=false`.
- Shared core (SharedWorker) is covered by the real-browser script `scripts/sharedworker-smoke.mjs` + `public/wasi-shared-smoke.html` (3 same-origin pages share a core, no lock screen,
  data/events visible across windows, switching/closing/deleting the current profile is rejected with "please close other Anki windows first", other windows keep working after one closes, a new window reads persisted data after all close,
  `{useSharedWorker:false}` falls back to Dedicated Worker with `lockKind='web-locks'`); `multitab-smoke.mjs` uses `wasi-tabs.html` (`useSharedWorker:false`) to cover fallback lock screen/takeover/release.
  To test the fallback lock screen in e2e, force Dedicated mode in the test context with `context.addInitScript(() => { delete window.SharedWorker; })`.
- Real app scenarios (ad-hoc/manual verification): click "Add" in the main window to open the `/add?popup=1` popup; both windows have `getDiagnostics().transport === 'shared-worker'`, `lockKind === 'none'`,
  the same `profileId`, and see each other's decks; the popup keeps working after the main window closes; a new window restores data after all close; the production build (`vite build` + `vite preview`) also passes.
- `real-wasm.test.ts`: real wasm integration (initialization, first DB creation, DeckTree/GetCurrentDeck, BackendError, deck create/rename/delete,
  persistence reopen, multi-profile isolation and deletion, FS transfer API, initialization failure modes); auto-skips when `public/anki_core.wasm` is missing.
  Also checks that wasm import modules are limited to `wasi_snapshot_preview1` + `anki_net` (`http_request`/`http_release`), plus `diagnostics.net/lockKind`.
- `scripts/smoke-wasm.mjs`: standalone-script real smoke test, outputting timing, profile file list, deck tree, error structure, reopen verification, and diagnostics;
  use `ANKI_LOG=1` to view core stdout/stderr.

Browser smoke/debug page: after `pnpm dev`, visit `http://localhost:5173/wasi-smoke.html` (source in `public/wasi-smoke.html`).
It runs the full chain in a separate database `ankiweb-ng-smoke`: init → openProfile → DeckTree → AddDeck →
BackendError decoding → file transfer → close → create a second AnkiClient and reopen to verify IndexedDB persistence; results are written to `window.__result`.
Headless run: `node scripts/browser-smoke.mjs` (automatically starts the Vite dev server + Chromium; use `ANKI_SMOKE_URL` to point at an existing server and `CHROMIUM_PATH` to specify the browser).

Browser debugging: after starting `pnpm dev` and opening the page, use `__anki` in the DevTools Console:

```js
await __anki.getState()
await __anki.getDiagnostics()
await __anki.rpc('DecksService', 'DeckTree', { now: Math.floor(Date.now() / 1000) })
await __anki.listDir('/anki/profiles/default')
const bytes = await __anki.readFile('/anki/exports/export.apkg')
```

If `__anki` does not exist, `install()` failed: check the Console for the `[anki] Failed to initialise...` error,
and confirm `public/anki_core.wasm` exists, the page is accessed over HTTP, and the browser supports WebAssembly and IndexedDB.

## 6. Known Limitations and Caveats

- **Networking (anki_net)**: wasm issues synchronous HTTP through the `anki_net` import module (`http_request(req_ptr, req_len, out_ptr) -> i32`, `http_release(ptr, len)`);
  the request LE layout is `[u32 url_len+url, u32 method_len+method, u32 n_headers+[u32 klen+k + u32 vlen+v]*, u32 body_len+body]`;
  inside the Worker it uses synchronous `XMLHttpRequest` (`open(method,url,false)`, `responseType='arraybuffer'`, `withCredentials=false`, absolute http/https URLs only,
  forbidden headers skipped); on success, the wasm `anki_alloc` allocates a buffer written as `i32 status + u32 n_headers+headers + u32 body_len+body`, and `out_ptr` is written
  `[resp_ptr, resp_len, 0]` with return value 0 (4xx/5xx also count as responses); on transport failure (network/CORS/DNS/timeout) it returns 1 with a plain UTF-8 error text buffer
  (including `HTTP <METHOD> <url> failed: ...`, CORS/network error descriptions), `out_ptr[2]=1`, freed by the core via `http_release` → `anki_free`.
  The default Node/non-browser handler throws "sync HTTP is not available in this environment" (mapped by the core to a network error); you can inject a custom synchronous implementation through `AnkiEngine`'s
  `netHandler` (for tests/Node scripts using curl etc.). Sync requests go through the relay forward server (endpoint of the form
  `http://127.0.0.1:8081/t/<base64url(targetBase)>/`, passed in `SyncLogin`'s `endpoint` field; the relay handles CORS preflight and
  `Access-Control-Expose-Headers: anki-original-size, location, content-type`). Non-sync network RPCs such as `AnkiwebService`/`GithubService`/`AnkiHubService`
  remain unavailable.
- **Import/Export/Media**: local media files, MediaService (AddMediaFile/CheckMedia, etc.), and local-file flows of ImportExportService are available;
  features requiring URL download or OS functions are unavailable.
- **Timezones**: wasi-libc does not ship IANA tzdata, so at startup the runtime uses the browser/Node `Intl` to derive a POSIX `TZ` with DST rules
  (e.g. `America/New_York` → `EST5EDT4,M3.2.0/2,M11.1.0/2`, `Europe/Berlin` → `CET-1CEST-2,M3.5.0/2,M10.5.0/3`,
  southern hemisphere `Australia/Sydney` → `AEST-10AEDT-11,M10.1.0/2,M4.1.0/3`, fixed offsets like `Asia/Shanghai` → `<+08>-8`, `Asia/Kolkata` → `<+05:30>-5:30`)
  and passes it in the WASI environment variable `TZ`; `derivePosixTimezone()` / `describePosixTimezone()` / `getUtcOffsetMinutes()` in `timezone.ts` are reusable standalone,
  and `init({ timezone })` can override it explicitly (e.g. `'EST5EDT4,M3.2.0/2,M11.1.0/2'`). It has been verified with a C probe compiled against wasi-libc that `localtime_r` offsets are correct at winter/summer/spring-forward/fall-back moments;
  the core wasm also consumes this string through its own POSIX TZ parser (`SchedTimingToday` changes with `TZ`; asserted in `real-wasm.test.ts`).
- **Single serial Worker (shared by all windows)**: RPCs execute serially in message order; during one long RPC (e.g. a large import or sync), other requests from all windows queue up.
  The main-thread UI is not blocked. In shared mode, wasm/VFS reside in the SharedWorker, and no window touches wasm directly.
- **Memory and persistence**: the entire profile's files stay in memory while open (including the WAL); writes to IndexedDB use structured cloning, so large file imports/exports copy bytes.
  Be aware of browser storage quota and per-file size limits (large .apkg files may be memory-limited).
- **Multi-window/multi-tab semantics**: under the default SharedWorker, all windows of the same origin share one core and **the same currently open profile**:
  `openProfile` for the same profile attaches directly; switching/closing/deleting the current profile while other windows are attached is rejected (`AnkiProfileLockedError`, `canTakeOver=false`,
  message "please close other Anki windows first"); closing a window only backs up + flushes and does not close the collection. When SharedWorker is unavailable/construction fails/explicit `useSharedWorker:false`, it falls back
  to a Dedicated Worker + `profileLock.ts` exclusion/takeover (the lock page appears only in that fallback mode); different browsers/different origins naturally cannot share a core or exclude each other (each has its own SharedWorker and Web Locks domain).
  The SharedWorker lifecycle is managed by the browser (it ends after the last port closes); `?mock` mode does not start the core; bfcache restore relies on client `pageshow` re-attachment (best effort);
  a frozen/crashed window does not send `detach`, so switching relies on the pre-switch liveness probe (400ms timeout) to detect it.
- **Profile directory writes**: core-created lock/temp directories such as `/anki/profiles/<id>/collection.anki2.lock` are kept in both the VFS and IndexedDB;
  the core's own `collection.anki2.lock` check has only one copy in single-core shared mode, so no cross-window exclusion is needed.
- **Backup directory**: automatic backups are written to the global `/anki/backups/backup-<YYYY-MM-DD-HH.MM.SS>.colpkg` (empty owner; persisted with global files and not deleted when deleting a profile);
  the directory must already exist (the engine calls `ensureDir` automatically); backups run synchronously inside the Worker (wasm has no background threads), so backing up a large collection makes that `closeProfile` slightly slower, but failure does not block it.
- **wasm version**: `anki_version()` returns the core version string (e.g. `25.06 (...)`); the runtime exposes it in `getDiagnostics().version`.

## 7. Extension Guide

- Adding a new UI feature: prefer calling `anki.rpc(service, method, req)` directly; look up method names and request/response fields in `core/proto/anki/*.proto`.
  Use camelCase proto field names; use proto enum value string names for enums.
- When proto or `core/rpc-services.json` changes: run `node scripts/gen-core.mjs`, then `npm run test:core`.
- When the core wasm changes: replace `public/anki_core.wasm`, then run `npm run test:core` and `npm run smoke:wasm` (the real wasm integration tests cover it).
- When you need a new high-level method: add the op and forwarding in `src/core/engine.ts`/`client.ts`/`workers/protocol.ts` together;
  or compose directly with `anki.rpc` in the business layer.
