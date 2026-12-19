# Anki Rust core → wasm32-wasip1 port

This directory contains the official Anki Rust core (upstream commit
`d0d3522d3a27abab0b35cc192a90a85033fdc474`, copied from `core/rslib`, `core/proto`,
`core/ftl`) plus a small C ABI bridge crate in `core/wasm` that compiles the
backend for the browser.

The build produces:

- `core/dist/anki_core.wasm` (also copied to `public/anki_core.wasm`)
- `core/rpc-services.json` (backend service/method index metadata)
- `core/.cargo-target` build cache (outside `core/`, reusable across builds)

Build with:

```bash
core/scripts/build-wasm.sh
```

The script downloads protoc 25.3 into `.toolchains/protoc` if it is missing,
uses the wasi-sdk in `.toolchains/wasi-sdk-35.0-x86_64-linux` (override with
`WASI_SDK_DIR`) to compile bundled SQLite C sources, and runs
`cargo build -p anki_wasm --release --target wasm32-wasip1`. Rust 1.99.0 is
selected by `core/rust-toolchain.toml`.

## C ABI (`core/wasm`)

The module exports the wasm linear memory as `memory` and the following
`extern "C"` functions (all pointers are 32-bit offsets into `memory`):

| Export | Signature | Description |
| --- | --- | --- |
| `anki_alloc` | `(len: u32) -> u32` | Allocate a zeroed `len`-byte input buffer. |
| `anki_free` | `(ptr: u32, len: u32)` | Free a buffer allocated by `anki_alloc` or returned in a packed result. |
| `anki_init` | `(ptr: u32, len: u32) -> u64` | Initialize the backend from UTF-8 JSON `{"preferredLangs":["zh-CN"],"server":false}`. Returns packed JSON `{"ok":true}` or `{"ok":false,"error":"..."}`. |
| `anki_rpc` | `(service: u32, method: u32, ptr: u32, len: u32) -> u64` | Run a protobuf RPC via `Backend::run_service_method`. Input is request protobuf bytes. Output is a packed buffer of `1 status byte + payload`: status `0` = success (response protobuf); `1` = failure (BackendError protobuf returned by the backend); `2` = UTF-8 panic/other error text. |
| `anki_version` | `() -> u64` | Packed UTF-8 core version string. |

Packed `u64` return values are `(ptr << 32) | len`. The caller copies the bytes
out of wasm memory and may free the buffer with `anki_free(ptr, len)`.

RPC indices are the ones generated for `Backend::run_service_method` (odd
indices; see `rpc-services.json`). For example:

- `OpenCollection`: service `3` (CollectionService), method `0`
- `CloseCollection`: service `3`, method `1`
- `SyncService`: service `1` (`SyncLogin` 0, `AbortMediaSync` 1, `MediaSyncStatus` 2,
  `SyncLogin` 3, `SyncStatus` 4, `SyncCollection` 5, `FullUploadOrDownload` 6,
  `AbortSync` 7, `SetCustomCertificate` 8 — exact list in `rpc-services.json`)

The even-indexed `Collection::run_service_method` dispatch exists in the
generated Rust code but is not exposed over the ABI; the frontend always talks
to the `Backend` handle. `BackendFrontendService` is excluded from dispatch in
upstream `rust_interface.rs`, so it is also excluded from `rpc-services.json`.

### `anki_net` wasm import module (sync transport)

On wasm the official sync client code is kept, but `reqwest`/Tokio networking
is replaced by a synchronous HTTP bridge provided by the JS host as the wasm
import module `anki_net` (implemented in `src/runtime/ankiNet.ts`):

- `http_request(req_ptr: u32, req_len: u32, out_ptr: u32) -> i32`
- `http_release(ptr: u32, len: u32)`

All integers are little-endian. Request buffer:
`u32 url_len + url + u32 method_len + method + u32 n_headers +
[u32 klen + k + u32 vlen + v]* + u32 body_len + body`.
Response buffer (host-allocated with wasm `anki_alloc`):
`i32 status + u32 n_headers + [u32 klen + k + u32 vlen + v]* + u32 body_len + body`.
`out_ptr` receives `[u32 resp_ptr, u32 resp_len, u32 flag]` (flag 0 = HTTP
response for any status incl. 4xx/5xx, flag 1 = UTF-8 transport error text when
`http_request` returns 1). The guest always releases the response buffer via
`http_release(ptr, len)` (the host then calls wasm `anki_free`).

Browser Worker implementation uses synchronous `XMLHttpRequest` (http/https
only, `withCredentials=false`). Node/tests inject a synchronous `netHandler`.
The Rust transport in `rslib/src/sync/http_client/wasm.rs`:

- builds the official `anki-sync` header `{v,k,c,s}` and `Content-Type:
  application/octet-stream`, zstd-compresses the request body, POSTs to the
  endpoint, requires `anki-original-size`, and zstd-decompresses the response;
- handles HTTP 308 by turning a `location` header into `HttpError`
  `PERMANENT_REDIRECT` (consumed by `meta_with_redirect`; the XHR host may also
  follow redirects itself);
- maps transport failures to `AnkiError::NetworkError` (Timeout/Offline/Other
  based on the error text) and HTTP 4xx/5xx statuses to the same `SyncErrorKind`
  mapping as desktop (`403`/`401` → `AuthFailed`/`SYNC_AUTH_ERROR`, `409` →
  `Conflict`, `5xx` → `ServerError`, `400` → `DatabaseCheckRequired`, …);
- reads request/response headers case-insensitively (`anki-original-size`,
  `location`);
- resolves the sync base URL as: explicit `SyncAuth/SyncLoginRequest.endpoint`
  → environment variable `ANKI_SYNC_SERVER` → `http://127.0.0.1:8080/` on wasm;
  `normalize_sync_endpoint` ensures a trailing slash so path prefixes such as
  the relay endpoint `http://host:8081/t/<base64url(target)>/` are preserved by
  `base.join("sync/")` / `base.join("msync/")`.

### `rpc-services.json`

Generated by `core/rslib/build.rs` using `anki_proto_gen::get_services` — the
same function that generates the Rust dispatcher — so indices always match
`Backend::run_service_method`:

```json
{
  "services": [
    {
      "name": "CardsService",
      "index": 5,
      "methods": [
        { "name": "GetCard", "index": 0 }
      ]
    }
  ]
}
```

Names are the proto service names with the `Backend` prefix removed (suffix
`Service` kept); method names are the original PascalCase proto RPC names.
Each service includes its backend-only trait methods (e.g.
`SchedulerService.ComputeFsrsParamsFromItems`) followed by the delegating
methods with their generated indices (`collection_method_index +
trait_method_count`), sorted by index.

## Changes to upstream code (and why)

### Workspace / dependency configuration

- `core/Cargo.toml`: trimmed workspace members to `rslib`, `rslib/i18n`,
  `rslib/io`, `rslib/proto`, `rslib/proto_gen`, `wasm` (the reference copy did
  not include `pylib/rsbridge`, `build/*`, `tools/minilints`, etc.).
  Changed workspace `tokio` features to `sync,macros,io-util,rt,time` — the
  only feature set Tokio allows on wasm (upstream enabled `fs`,
  `rt-multi-thread`, `signal`).
- `core/.version`: added `25.06` — upstream reads this file at compile time in
  `rslib/src/version.rs`; dotfiles were not included in the copied reference
  tree.
- `core/rslib/Cargo.toml`: moved network/log dependencies
  (`async-compression`, `axum`, `axum-client-ip`, `axum-extra`, `hyper`,
  `reqwest`, `rustls-pemfile`, `tokio-util`, `tower-http`, `tracing-appender`)
  into `[target.'cfg(not(target_arch = "wasm32"))'.dependencies]`, and
  `reqwest`/`wiremock` dev-dependencies into the non-wasm target table.
  `tracing-appender` does not compile for wasm (its `symlink` dep is not
  available on WASI), and `reqwest`/`axum` pull Tokio features forbidden on
  wasm. Added `http = "1"` (shared `StatusCode` without axum), `libc = "0.2"`
  (WASI `localtime_r` for timezone support), and `serde_json` as a build
  dependency for `rpc-services.json`.
- `core/rslib/build.rs`: after generating `backend.rs`, also write
  `core/rpc-services.json` from `get_services`.

### Sync enabled on wasm

The official sync client logic (collection sync, full upload/download, login,
status, media sync, protocol structs) is unchanged and compiled on wasm. Only
the platform-specific transport and host/thread bits differ:

- `rslib/src/sync/mod.rs`: `http_server` remains non-wasm; `collection`,
  `error`, `http_client`, `login`, `media`, `request`, `response`, `version`
  are enabled on wasm.
- `rslib/src/sync/collection/*` and `rslib/src/sync/media/*`: all client
  modules re-enabled on wasm (`changes`, `chunks`, `download`, `finish`,
  `meta`, `normal`, `protocol`, `start`, `status`, `upload`; media `begin`,
  `changes`, `download`, `protocol`, `sanity`, `syncer`, `upload`, `zip`, media
  client database). Server-only code in these files is gated:
  `sync/collection/upload.rs` `IntoResponse`; `sync/media/database/mod.rs`
  `server` module; `sync/request/mod.rs` axum `FromRequest` extractor and
  multipart; `sync/request/header_and_stream.rs` axum `Header` impl and
  async-compression stream helpers; `sync/response.rs` `make_response`;
  `sync/error.rs` axum `IntoResponse`.
- `rslib/src/sync/error.rs`: uses `http::StatusCode` directly and adds a wasm
  `From<HttpError> for AnkiError` with the desktop status mapping plus a
  `TransportError` source wrapping JS transport errors.
- `rslib/src/sync/http_client/mod.rs`: native reqwest client moved under
  `mod native` with `HttpClient = reqwest::Client`; wasm uses
  `HttpClient = ()` and `mod wasm` (the blocking `anki_net` transport above).
  Both implement `SyncProtocol`/`MediaSyncProtocol` via shared
  `http_client/protocol.rs`.
- `rslib/src/sync/login.rs`: uses `ammonia::Url` instead of `reqwest::Url`,
  takes `HttpClient`, adds `normalize_sync_endpoint` (trailing slash preserving
  path prefixes), and returns the effective endpoint in `SyncAuth.endpoint`.
- `rslib/src/sync/collection/download.rs` / `upload.rs`: take `HttpClient`;
  wasm full download buffers the decompressed collection into the temp file
  (no `tokio::fs`), upload uses `upload_with_progress` on the wasm transport.
- `rslib/src/sync/media/protocol.rs`: uses `ammonia::Url`.
- `rslib/src/media/mod.rs`: `MediaManager::sync_media` re-enabled with
  `HttpClient`.
- `rslib/src/backend/sync.rs`: file-level non-wasm cfg removed; uses
  `ammonia::Url`/`HttpClient`/`self.sync_http_client()`; `SyncAuth` endpoint
  validation preserves path prefixes and requires http/https; `sync_login_inner`
  echoes the effective endpoint; on wasm `SyncMedia` runs synchronously and
  stores the result for the next `MediaSyncStatus` call (official semantics:
  first status call reports any media error, then `active=false`);
  `AbortSync`/`AbortMediaSync` keep their official state handling but cannot
  preempt a blocking synchronous XHR (the worker is blocked), so they are
  best-effort no-ops during an in-flight request; `set_custom_certificate`
  returns false on wasm.
- `rslib/src/backend/mod.rs`: sync state/abort handle/media sync result fields
  are enabled on wasm; `web_client` remains non-wasm and `sync_http_client()`
  returns `()` on wasm; `runtime_handle` uses a current-thread Tokio runtime on
  wasm.
- `rslib/src/backend/ankiweb.rs`, `github.rs`, `ankihub.rs`: remain file-level
  non-wasm (AnkiHub, AnkiWeb add-on info/update check, GitHub release
  downloads stay unsupported in wasm).
- `rslib/src/backend/wasm_stubs.rs`: only stubs `BackendAnkiHubService`,
  `BackendAnkiwebService`, `BackendGithubService` now; `BackendSyncService` is
  the real implementation.
- `rslib/src/deckconfig/service.rs`, `rslib/src/scheduler/fsrs/simulator.rs`:
  replaced `into_par_iter()` (rayon) with sequential `into_iter()`. (fsrs-rs
  itself uses rayon, whose 1.13+ fallback runs on the current thread on wasm.)

### Other wasm runtime compatibility fixes

- `rslib/src/lib.rs`: `ankihub` module excluded on wasm.
- `rslib/src/log.rs`: on wasm, `set_global_logger` configures console logging
  only (no `tracing-appender` file writer/rotation).
- `rslib/src/updates.rs`: on wasm only `DownloadUpdateProgress` remains;
  update directory/network download functions are non-wasm.
- `rslib/src/editor.rs`: on wasm `retrieve_url` returns an “unsupported” error;
  URL download helper (reqwest/url) is non-wasm.
- `rslib/src/sync/error.rs` / `rslib/src/error/network.rs`: reqwest error
  conversions are non-wasm; wasm maps `HttpError`/transport failures in
  `sync/error.rs`.
- `rslib/src/collection/backup.rs` + `rslib/src/backend/collection.rs`:
  `std::thread::spawn` panics on wasm32-wasip1 ("failed to spawn thread:
  Unsupported"). `Collection::maybe_backup_now` performs the backup
  synchronously on wasm, and `BackendCollectionService::create_backup` calls it
  directly (the non-wasm build keeps the background thread + join handle).
- `rslib/src/scheduler/fsrs/params.rs`: the progress-reporting background
  thread is not spawned on wasm; parameter computation runs synchronously with
  the progress handler still configured.
- `rslib/io/src/lib.rs`:
  - `new_tempfile()` uses `/tmp` on wasm because `std::env::temp_dir()` panics
    on WASI preview1 ("not supported by WASI yet") and WASI has no ambient temp
    dir. The browser WASI runtime preopens `/tmp`.
  - `atomic_rename()` skips `std::path::absolute()` on wasm (unsupported) and
    does not open/sync the parent directory on WASI preview1 (opening a
    directory as a file fails with `EISDIR`); the file itself is still synced.
- `rslib/src/media/files.rs`: `add_data_to_folder_uniquely` skips
  `std::fs::canonicalize` on wasm (unsupported by WASI preview1) and uses the
  target file name directly for duplicate-content deduplication.

### Timezone / scheduler fix

`rslib/src/timestamp.rs`: chrono's `Local` on `wasm32-wasip1` uses a fixed UTC
fallback, and the wasi-libc linked into Rust's `wasm32-wasip1` sysroot also
ignores `TZ` (its `localtime_r` always returns UTC — verified with a small
Rust probe; the newer wasi-sdk 35 C library used for SQLite does support `TZ`).
As a result the scheduler ignored the POSIX `TZ` passed through the WASI
environment (same `nextDayAt` for every timezone). On wasm,
`local_datetime()` and `local_utc_offset()` now parse the `TZ` environment
variable with a built-in POSIX TZ parser (standard/DST names, signed
`[+-]hh[:mm[:ss]]` offsets, default 1h DST offset, `M<m>.<w>.<d>[/time]`,
`Jn` and `n` rules, northern and southern hemisphere transitions) and build a
`DateTime<FixedOffset>`, while native builds keep using chrono `Local`.
This makes `SchedTimingToday`/rollover/creation offset honor the browser
timezone including DST rules (e.g. `EST5EDT4,M3.2.0/2,M11.1.0/2`). Verified with
the real wasm at 2026-12-17T14:00Z: UTC -> nextDayAt 2026-12-18T04:00Z;
America/New_York -> 2026-12-18T09:00Z (04:00 EST); Asia/Shanghai ->
2026-12-17T20:00Z (04:00 CST); Europe/Berlin -> 2026-12-18T03:00Z (04:00 CET).
Parser DST transitions were also checked standalone against winter/summer and
spring/fall transition instants for New York, Berlin and Sydney.

### New files

- `core/wasm/Cargo.toml`, `core/wasm/src/lib.rs`: C ABI cdylib crate
  (name `anki_core`).
- `core/rslib/src/sync/http_client/wasm.rs`: blocking `anki_net` transport.
- `core/scripts/build-wasm.sh`: reproducible build script.
- `core/scripts/smoke-test.mjs`: basic wasm smoke test (Node `node:wasi` +
  stub `anki_net`).
- `core/scripts/sync-test.mjs`: end-to-end sync test using the real frontend
  `AnkiEngine` with a curl-backed synchronous `netHandler`.
- `core/rpc-services.json`: generated service/method metadata.
- `core/WASM-PORT.md`: this document.

### Localization fix for .apkg default-deck import

- `rslib/src/import_export/package/apkg/import/decks.rs` (`DeckContext::get_deck_by_name`):
  upstream's exporter builds its temporary collection with the default
  (English) locale, so a package exported without scheduling data carries the
  temp collection's id-1 deck named "Default". In a target collection whose
  stock default deck is localized (for example "系统默认" under zh-CN), the
  plain name lookup created a duplicate "Default" deck on import. When the
  imported deck has id 1 and the raw name "Default" while the target's stock
  default deck still uses the localized default name, the importer now maps it
  to the existing default deck by identity. Verified with a fresh-profile
  export/import round-trip: the imported collection contains only "系统默认"
  with the original card count.

## Known limitations on wasm

- AnkiHub, AnkiWeb add-on info/update checks and GitHub release downloads are
  still unavailable (BackendError “not supported in the wasm build”);
  `MediaService.AddMediaFromUrl` / URL-based imports return an unsupported
  error (bytes and local WASI paths work). Updates download is non-wasm.
- `AbortSync`/`AbortMediaSync` cannot interrupt an in-flight blocking
  synchronous XHR (worker is blocked); they remain no-ops while a request is
  running and report `Interrupted` only when an abort is observed between
  steps.
- `SyncMedia` runs synchronously to completion (WASI preview1 has no threads);
  a media failure is surfaced by the next `MediaSyncStatus` call, matching the
  desktop “next status call throws” semantics.
- No network sockets or threads are imported from wasm. Imports are 29
  `wasi_snapshot_preview1` functions plus `anki_net.http_request` and
  `anki_net.http_release`.
- The WASI host must preopen `/tmp` (temporary files during backup/export/
  import) in addition to the data/profile directories, and must provide
  `anki_net`. The browser runtime in `src/runtime/vfs.ts` preopens `/tmp`,
  `/anki`, etc., and `src/runtime/ankiNet.ts` provides `anki_net`.
- Backups run synchronously on wasm (no background thread).

## Verification

`core/scripts/smoke-test.mjs` loads `core/dist/anki_core.wasm` with Node 24's
`node:wasi` (preopens `/data` and `/tmp`, stub `anki_net`), checks imports/
exports, and runs:

- `anki_init` with `preferredLangs: ["zh-CN"]`, `anki_version`
- `OpenCollection` (service 3, method 0) on a fresh WASI collection
- `DecksService.DeckTree` (service 9, method 4): root + localized `系统默认`
- `ConfigService.GetConfigJson` (`curDeck`), `DecksService.GetCurrentDeck`
- `NotetypesService.GetNotetypeNames`, `NotesService.NewNote` + `AddNote`,
  `SearchService.SearchCards` (`deck:current`), `SchedulerService.GetQueuedCards`
- `MediaService.AddMediaFile` (WASI file + media DB) and duplicate dedup
- `CollectionService.CreateBackup` (synchronous colpkg backup)
- `CloseCollection` (service 3, method 1); RPCs after close and unknown indices
  return status 1 (BackendError protobuf).

`core/scripts/sync-test.mjs <endpoint> test test` uses the real frontend
`AnkiEngine`/WASI runtime with a curl-backed synchronous `netHandler` and
verifies against the test upstream fixture (`server/test-fixtures/
upstream-sync-server`, official `SimpleServer`):

- wrong password → BackendError `SYNC_AUTH_ERROR`; successful `SyncLogin` echoes
  the effective endpoint;
- `SyncStatus` → `FULL_SYNC`; fresh collection `SyncCollection` → `FULL_UPLOAD`,
  `FullUploadOrDownload(upload=true)`, then `NO_CHANGES`;
- media upload (`SyncMedia` + `MediaSyncStatus` active=false progress) and media
  download on the second engine with byte-identical content;
- second fresh local profile: `SyncCollection` → `FULL_DOWNLOAD`,
  `FullUploadOrDownload(upload=false)`, collection reopens with 1 card;
- incremental sync after both sides add notes merges to 3 cards on both sides;
- `AbortSync`/`AbortMediaSync` succeed; closed port maps to `NETWORK_ERROR` with
  the transport detail in the message.

The same wasm has been exercised in the browser through `relay.mjs`
(`http://127.0.0.1:8081/t/<base64url(target)>/` path-prefix endpoint) against
the fixture server: login, full upload/download, media sync, incremental sync
and collection persistence work with the real synchronous XHR `anki_net` host.

`node scripts/smoke-wasm.mjs --require` and the `tests/core` suite pass with the
current `public/anki_core.wasm` (61/61 tests, including the `SchedTimingToday`
timezone test for UTC/New York/Shanghai/London and the `anki_net` import
module tests). The sync end-to-end test was run both directly against the
fixture and through the relay path-prefix endpoint
`http://127.0.0.1:8081/t/<base64url(target)>/` with fresh users; both passed.
