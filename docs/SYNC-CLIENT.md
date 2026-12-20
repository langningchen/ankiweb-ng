# SYNC-CLIENT: Sync Client (features/sync) — Upstream Parity + Global Flow + Relay Preflight

> Modules: `src/features/sync/**`, `src/shell/StatusBar.tsx` (SyncStatusIndicator), `src/i18n/dict/en-US/sync.json`.
> Upstream reference: `core/qt/aqt/sync.py`, `core/qt/aqt/main.py` (`on_sync_button_clicked`/`maybe_auto_sync_on_open_close`), `core/qt/aqt/preferences.py`, `core/qt/aqt/mediasync.py`, `core/ftl/core/sync.ftl` and zh-CN. Audit report: `docs/audit/sync.md`.

## 1. Architecture and Data Flow

```
toolbar-sync / Y shortcut / menu
        │  triggerSync() (src/app/syncBridge.tsx)
        ▼
syncAction()  ── not logged in ──▶ <SyncOverlay/> login dialog (SyncDialog 280×203)
        │                        │ Login succeeded (SyncLogin)
        │                        ▼
        │                 Close login dialog → start syncing immediately
        └─ logged in ──▶ runGlobalSync() → syncNow()
                             │ 0) relay reachability preflight (GET <endpoint>/health)
                             │ 1) SyncCollection(sync_media=false)
                             │ 2) FULL_SYNC → <SyncOverlay/> conflict choice
                             │    FULL_DOWNLOAD/FULL_UPLOAD → <SyncOverlay/> confirmation
                             │ 3) FullUploadOrDownload → afterFullSync(close/open profile)
                             │ 4) SyncMedia + MediaSyncStatus (background after collection;
                             │    toolbar spinner + media log, main window stays interactive)
                             ▼
                  event subscribeSyncEvents → App bridge refreshAll()
                  runtime store useSyncRuntime() → centred SyncStatusIndicator (progress/abort/done)
```

- Operation does not depend on SyncDialog being mounted: `<SyncOverlay/>` (mounted once at the App root, `SyncOverlayHost` in `src/app/syncBridge.tsx`) handles the login dialog/conflict/confirmation/server messages/media log; the centred indicator handles foreground progress and abort.
- Relay endpoint rule (`endpoint.ts`, maintained by cloudflare): `<relayBase>/t/<base64url(targetBase)>/`; by default the relay is the current origin in the browser (Node/SSR falls back to `http://127.0.0.1:8081/`), and the default target is `https://sync.ankiweb.net/`.
- The signed-in panel `SyncDialog` is retained only for explicit-open scenarios (Preferences/manual); the toolbar flow no longer opens it.
- **Connection mode (added after sync-complete)**: accounts carry `mode: "relay" | "direct"` (legacy accounts/default to relay). relay = via the forward server (`<relay>/t/<b64(target)>/`); direct = the browser talks directly to the sync server (endpoint=target base, bypassing the forward server; advanced/experimental, for expert users, see §6.4). The default remains relay.
- This module did not modify `src/app/**`, `src/features/options/**`, or `e2e/**`; `endpoint.ts` only gained the direct-endpoint helpers needed by this module.

## 2. File List

```
src/features/sync/
  endpoint.ts        Relay endpoint construction/normalization (cloudflare; see the cloudflare doc)
  account.ts         localStorage account: ankiweb-ng.sync.<profileId>
  prefs.ts           Sync preferences: ankiweb-ng.sync.autoOnOpen / autoOnClose / syncMedia (default "1")
  types.ts           Account/RPC/runtime/event/preflight types
  preflight.ts       relay reachability preflight (GET <endpoint>/health) + relay error classification; direct diagnostics probeDirectTarget/isMixedContentRisk (test direct connection)
  errors.ts          Error mapping (auth/network/relay/...; does not misclassify relay failures as auth)
  format.ts          Time, AnkiWeb/sync-server wording variants, media progress/confirmation/conflict text
  rich-text.tsx      Safe rich text for server messages (allowlist rendering)
  controller.ts      login/syncNow/cancel/checkSyncStatus/syncAction/auto/events/runtime store
  overlay-store.ts   overlay state store
  SyncOverlay.tsx    Global overlay: login/conflict/confirmation/server messages/media log
  SyncDialog.tsx     280×203 login view (slightly wider than original 250) + "Server..." secondary view + signed-in manual panel
  hooks.ts           useSyncRuntime / useSyncOverlayState / useSyncPrefs / useAutoSyncPrefs
  sync.css           Dialog/overlay/rich-text/media-log/bottom-bar indicator styles
  index.ts           Public exports
  __tests__/sync-controller.test.ts   54 unit tests
  __tests__/__preview__.html/.tsx     Manual SyncDialog mock preview (18 check groups)
  __tests__/__preview__-overlay.html/.tsx Global syncAction/SyncOverlay mock preview (11 groups)
  __harness.html/.tsx                 Real wasm core integration harness
```

## 3. Storage

- Account (per profile): `ankiweb-ng.sync.<profileId>` = `{username, hkey, relayUrl, targetUrl, mode, lastSyncAt, hostNumber}`; `mode: "relay" | "direct"` (legacy accounts without mode → normalized to `"relay"`).
- Last connection settings (no credentials; remembered across logout/auth expiry): `ankiweb-ng.sync.lastEndpoint` = `{mode, relayUrl, targetUrl}`; written on successful login; with no account, the login/"Server..." form pre-fills from it (so direct users do not silently fall back to relay after auth expiry).
- Preferences (global): `ankiweb-ng.sync.autoOnOpen`, `ankiweb-ng.sync.autoOnClose`, `ankiweb-ng.sync.syncMedia` (`"1"`/`"0"`, **all enabled by default**, matching desktop defaults `autoSync`/`syncMedia` = True).
- Preflight/media logs are not persisted (in memory; cleared on refresh).

## 4. Public API (`@/features/sync`)

### 4.1 Host / web-shell (already wired in `src/app/syncBridge.tsx`)
| Export | Description |
| --- | --- |
| `SyncOverlay` | React component; mounted once at the App root; renders all global sync dialogs; no required props (`client?` is for tests only). |
| `syncAction(options?)` | Unified entry point. Not logged in → open login overlay (returns null; automatically continues syncing after login); logged in → sync in background and return `SyncResult`; already in progress → return null (opens media log if media sync is in progress). `options: { source?, syncMedia?, profileId?, client?, onSynced?, reopenAfterFullSync?, preflightFetch?, preflightTimeoutMs? }`. |
| `subscribeSyncEvents(fn)` | Events: `{type:"started",source}` / `{type:"synced"|"error"|"cancelled",source,result}`; the App bridge calls `refreshAll()` when it receives `synced`. |
| `autoSyncOnOpen({onSynced?,client?,profileId?,force?})` | Called after the profile is ready in the main window; at most once per profile per page; not triggered for `?popup=1`; not triggered when prefs.autoOnOpen is off / not logged in / in progress; the first call installs the pagehide/beforeunload autoOnClose listener. |
| `autoSyncOnClose({client?,profileId?})` | Best-effort before close/refresh; shows no prompts (FULL_SYNC/confirmation silently cancelled); completion during page unload is not guaranteed; already triggered automatically by pagehide, and web-shell may also explicitly await it on graceful close. |
| `installAutoSyncOnClose()` | Manually install the pagehide/beforeunload listeners (autoSyncOnOpen calls this automatically). |
| `openSyncLoginOverlay()` | Opens only the login dialog (optional). |
| `dismissSyncOverlay()` / `resolveFullSyncChoice(choice)` / `resolveFullSyncConfirm(ok)` | Used internally by the overlay; Esc/close go through dismiss (conflict→cancel, confirmation→no). |
| `openMediaLog()` / `closeMediaLog()` | Open/close the media log dialog. |
| `useSyncRuntime()` / `getSyncRuntimeState()` / `subscribeSyncRuntime` | Runtime store: `{profileId, account, phase, message, detail, media, progress, serverMessage, error, errorDetail, errorKind, fullSyncRequired, fullSyncPrompt, fullSyncChoice, mediaLog, busy, syncing, lastResult}`. |
| `getToolbarSyncState(profileId?)` | Maps to `{status:"idle"|"normal"|"full"|"syncing"|"error", message?, account?}` (store subscribes). |

### 4.2 options-ui (wired into PreferencesDialog)
| Export | Description |
| --- | --- |
| `getAutoSyncPrefs()` | `{autoOnOpen, autoOnClose}` (convenience copy, not a stable snapshot). |
| `setAutoSyncPrefs(patch)` | Partial update; writes localStorage, notifies subscribers, returns the new value. |
| `getSyncPrefs()` | `{autoOnOpen, autoOnClose, syncMedia}`; **frozen stable snapshot** (can be used directly as useSyncExternalStore getSnapshot). |
| `setSyncPrefs(patch)` | Partial update; returns the new snapshot. |
| `subscribeSyncPrefs(fn)` / `useSyncPrefs()` / `useAutoSyncPrefs()` | Subscribe/React hooks (`useSyncPrefs` uses the stable snapshot, avoiding getSnapshot loops). |
| `openMediaLog()` | Synchronous function, void, never throws; opens the media log dialog (requires `<SyncOverlay/>` to be mounted). |
| `login/logout/syncNow/cancelSync/useSyncRuntime/...` | Reused by the Preferences sync page for login/logout/sync now/status (existing). |

### 4.3 Other Exports
`SyncDialog` (props: `open,onClose,onSynced?,handleFullSyncReopen?,profileId?,client?,autoSyncOnLogin?,onLoginSuccess?`; `autoSyncOnLogin` defaults to true, overlay login uses false), `RichTextView`, `checkRelayReachability`, `relayProbeUrl`, `RelayUnreachableError`, `RELAY_PREFLIGHT_TIMEOUT_MS`, `DIRECT_ALTERNATIVE_HINT`, `probeDirectTarget`, `isMixedContentRisk`, `DIRECT_PROBE_TIMEOUT_MS` (direct diagnostics), `buildDirectEndpoint`, `buildSyncEndpoint`, `connectionModeOf`, `getLastEndpointSettings`, `setLastEndpointSettings`, `LAST_ENDPOINT_STORAGE_KEY`, `formatSyncTime`, `formatMediaProgressText`, `formatMediaLogProgress`, endpoint/account helpers, all types (including `SyncConnectionMode`, `SyncEndpointSettings`, `DirectProbeKind`, `DirectProbeResult`).

- `login(options)` adds `mode?: "relay" | "direct"` (defaults to relay). For direct, only the sync server address is validated (the relay server is not validated, only saved so you can switch back to relay); no relay preflight; endpoint=target base; `mode` is saved in the account and written to lastEndpoint.
- `buildSyncEndpoint(mode, relayUrl, targetUrl)`: relay→`buildRelayEndpoint`; direct→`buildDirectEndpoint(targetUrl)` (target base + trailing slash, supports path prefixes). `buildSyncAuth(account)` builds the endpoint from `account.mode`.
- `resolveEndpointUpdate(account, newEndpoint, mode)`: in direct, ignores the relay shape `/t/<token>/...` and treats any other absolute http(s) URL as the new target (keeping mode/relayUrl); relay behavior is unchanged.
- `probeDirectTarget(targetUrl, {fetchImpl?, timeoutMs?})`: used by "Test Direct"; `GET <target>/health` (no-store, omit, 5s default timeout); returns `{kind: "ok"|"http-error"|"timeout"|"mixed-content"|"network"|"invalid", status?, message}`, never throws (see §6.4).
- `isMixedContentRisk(targetUrl, location?)`: HTTPS page + non-loopback HTTP target → true (loopback localhost/127.x/[::1]/0.0.0.0 is not mixed content).

## 5. Sync Flow (controller)

### 5.1 `login({username,password,mode?,relayUrl?,targetUrl?,profileId?,client?,preflightFetch?,preflightTimeoutMs?})`
1. Validate username/password/endpoint formats (relay mode requires both addresses; direct mode validates only the sync server address).
2. **relay preflight** (§6, relay mode only): on failure throw `RelayUnreachableError`, do not call `SyncLogin`, do not save the account, and return `{ok:false, errorKind:"RELAY_UNREACHABLE", error, errorDetail}`. direct mode skips preflight (no relay; CORS/network failures surface as core NETWORK_ERROR, see §6.4/§7).
3. `SyncLogin` (core; endpoint=`buildSyncEndpoint(mode, relay, target)`) → save `{username,hkey,relayUrl,targetUrl,mode,lastSyncAt,hostNumber}`; and write `ankiweb-ng.sync.lastEndpoint`.
4. Failure classification in §7 (including mode: direct 403→credential error, 5xx→server error, network/CORS/mixed content→direct-specific errors, abnormal response/missing expose headers→direct hint).

### 5.2 `syncNow(options)` Order
1. If in progress / logging in → BUSY; no profile → NO_PROFILE; not logged in → NOT_LOGGED_IN.
2. Start: runtime phase=collection "Syncing...", `emitSyncEvent(started)`; `options.source` defaults to manual.
3. **relay preflight** (§6, relay mode only): failure→`finishError(RelayUnreachableError)`: **do not clear hkey**, do not call SyncCollection, do not reopen profile, `result.auth` absent, `errorKind="RELAY_UNREACHABLE"`, emit `error` event. direct mode skips preflight and calls SyncCollection directly via the target endpoint from `buildSyncAuth(account)`.
4. `SyncCollection({auth, sync_media:false})`:
   - `NO_CHANGES`/`NORMAL_SYNC` → save lastSyncAt/hostNumber → media → done.
   - `FULL_DOWNLOAD`/`FULL_UPLOAD` → if the caller provides `onFullDownloadConfirm`/`onFullUploadConfirm`: prompt (phase=full-choice "A full sync is required."; runtime `fullSyncPrompt="confirm-download"|"confirm-upload"`); otherwise execute directly (preserves old behavior, used by the manual SyncDialog). Returns false/cancel → `cancelled`, do not call FullUploadOrDownload, do not reopen profile.
   - `FULL_SYNC` → if `onFullSyncRequired` is provided: prompt (`fullSyncPrompt="conflict"`) → choice; without callback and without `fullSyncChoice` → return `{status:"full-sync-required"}` (runtime phase=full-choice, busy=false); cancel → cancelled.
   - Choosing in the conflict dialog requires no second confirmation (matches desktop).
5. Full sync: `FullUploadOrDownload({auth, upload})` (no server_usn passed; media synced explicitly) → `afterFullSync(profileId, client)` (closeProfile→openProfile; skipped if the profile changed; still attempts open if close fails) → `reopened`.
6. Media (if syncMedia and not cancelled): `SyncMedia` (blocking wasm) → `MediaSyncStatus` polling (desktop-style transfer); record `mediaLog` (start/progress/done/failure/timeout/abort, max 100 lines); progress text in `runtime.progress.text`; media failure is only a non-fatal warning.
   - `syncNow` default (`backgroundMedia` false) awaits media and returns its outcome in `result.media` (manual/Preferences/autoSyncOnClose/tests).
   - `runGlobalSync` (toolbar/hotkey/menu/auto-open) and the Preferences "Sync now" button pass `backgroundMedia: true`: after the collection/full sync completes, `result.media = {synced:false, background:true}`, runtime `phase="done"`, `syncing=false`, `mediaSyncing=true`; `activeRun` stays occupied while the detached background task runs `SyncMedia`/`MediaSyncStatus`. The toolbar spinner keeps spinning (`getToolbarSyncState()` includes `mediaSyncing`), the main window is not inert, and a second Sync click opens `dialog-sync-media-log` instead of starting a new run. On completion the task updates `runtime.lastResult.media`, `mediaLog`, `media`, clears `mediaSyncing`; media failures notify non-modally (`window.__ankiUi.notify(error, "error")`) and set the message to "Sync complete; media sync unfinished.".
   - On wasm/WASI, `SyncMedia` still runs synchronously inside the core worker (no threads, synchronous HTTP bridge); only the page UI/modal is freed — core RPCs queue until media sync returns. This is the closest match to desktop Anki's MediaSyncer background thread.
7. Success: `result = {status:"synced", fullSync?, message, serverMessage?, media?, account, hostNumber?, reopened?}`; runtime phase=done; `emitSyncEvent(synced)`; manual `SyncDialog` also calls `onSynced`. **Unified completion copy**: both normal/full collection sync success show "Sync complete." (or "Sync complete; media sync unfinished." when media did not finish). Note that the core's `required=NO_CHANGES` returned after a successful `SyncCollection` means "no work remains afterward", not "no data was transferred", so "No changes to sync" is no longer shown based on it; `SyncResult.status` still retains no-changes only for compatibility with old callers/tests and is no longer produced.
8. Cancel: phase=cancelled; `emitSyncEvent(cancelled)`.
9. Any error: `finishError` (auth→clear hkey and set `result.auth=true`; relay→§6; others→§7); `emitSyncEvent(error)`.

`cancelSync()`: while in collection→`AbortSync`; while in media→`AbortMediaSync`; while waiting on a conflict/confirmation prompt→resolve as cancel/no and close overlay; update detail to "Aborting sync..." / "Aborting media sync...".

`syncAction()`: see §4.1; `runGlobalSync` injects `onFullSyncRequired/onFullDownloadConfirm/onFullUploadConfirm` (overlay); on auth error with source toolbar/hotkey/menu→clear hkey then automatically open the login overlay (`reason:"auth-expired"`, auto-resume sync after re-login); source=auto does not pop up the login dialog; on success with server_message: if a prompt dialog was shown this time the message is shown inside it, otherwise pop up `dialog-sync-message`.

`autoSyncOnOpen/autoSyncOnClose`: see §4.1; auto sync does not pop up the login dialog or duplicate prompts.

`checkSyncStatus()`: existing (SyncStatus + save newEndpoint; clear hkey on auth error); not part of the automatic sync flow (optional).

## 6. Relay Reachability Preflight and Self-hosted Sync Servers (Important)

### 6.1 Why This Is Needed
The core (`anki`) maps HTTP 403 from `/sync/hostKey` to `SyncErrorKind::Auth`. When a self-hosted target sync server is only reachable through a Cloudflare Worker/proxy, and Workers cannot reach bare IP addresses/non-standard ports (Cloudflare `error code: 1003/1010`) or the upstream is unreachable/edge errors occur, the old behavior misreported relay failures as "Incorrect username or password, please try again."—the credentials were actually correct.

### 6.2 Client Preflight (`preflight.ts`)
Before login and before each sync, `GET <relay>/t/<base64url(target)>/health` (`fetch`, `cache:"no-store"`, `credentials:"omit"`, default timeout 6000ms). Determination:

| Probe response | Determination |
| --- | --- |
| Contains response header `x-anki-relay-error` (requires CORS expose; the relay/Worker already exposes it) | **Relay failure** (`RELAY_UNREACHABLE`) → do not call SyncLogin/SyncCollection, do not clear hkey |
| 4xx/5xx and JSON contains relay fields `{error, code, detail, hint}` (e.g. Worker/relay `raw-ip-unsupported`, `cloudflare-edge-error`, `upstream-unreachable`, `upstream-timeout`, `target-not-allowed`, `invalid-target`, `relay-config-error`, `request-body-too-large`; also supports old Worker `{error:"upstream connection failed"|"upstream timeout", detail}`) | **Relay failure** |
| 403 and body matches `/^error code:\s*\d+/` (edge error passed through by an outdated Worker/Cloudflare) | **Relay failure** (`raw-ip-unsupported`, displays the error code) |
| Cloudflare edge status 520-527 (no JSON) | **Relay failure** (`cloudflare-edge-error`) |
| Normal responses such as 2xx/3xx/401/403(ordinary)/404/405 (real AnkiWeb may have no `/health`; self-hosted servers may return 404/405) | Continue the normal flow (SyncLogin 403 is still treated as auth) |
| Preflight's own network/CORS failure (TypeError, etc.) | Fall back to the normal flow (does not break servers whose /health lacks CORS; subsequent SyncLogin network errors are handled as existing network errors) |
| Preflight timeout (AbortError/TimeoutError) | **Relay failure**: title "Timed out connecting to the sync server" |

Relay failure mapping (`preflight.ts:describeFailure`):
- `raw-ip-unsupported` / old 403 `error code: 1003/1010` / detail contains 1003/1010:
  - Title: **Forward server cannot reach the sync server**
  - Detail: "The current forward server (Cloudflare Workers) cannot directly access bare IP addresses or non-standard ports (<code>). Expose the sync server via an HTTPS domain or Cloudflare Tunnel, or change the forward server in the client's 'Server...' to a self-hosted relay that can reach this sync server." + forward-server `hint`
- `cloudflare-edge-error` / 520-527: same title as above; detail "The Cloudflare edge node returned an error (HTTP <status>). ..."
- `upstream-unreachable`: same title as above; detail "The forward server cannot connect to the target sync server (<reason>). Check whether the sync server address and port are publicly reachable, or use a self-hosted relay that can reach that address." + hint
- `upstream-timeout` / 504: title "Timed out connecting to the sync server"
- Configuration class (target not in allowlist / invalid target / request too large): title "Forward server configuration error"
- Other relay errors: title "Forward server returned an error"
- Preflight timeout: title "Timed out connecting to the sync server"

All copy has English versions in `src/i18n/dict/en-US/sync.json` (89 entries in total; `i18n-extract --area sync` missing 0).

`classifySyncError`: when it receives `RelayUnreachableError` (`kind:"RELAY_UNREACHABLE"`) or the message contains `x-anki-relay-error`/`raw-ip-unsupported`/`cloudflare-edge-error`/`upstream-unreachable`/`error code: 1003/1010`, it returns `{kind:"RELAY_UNREACHABLE", relay:true, network:true, auth:false, title, detail}`, and never goes through authTitle. Signed-in sync hitting a relay failure: **keeps hkey**, does not open the login dialog, the bottom bar shows "Sync failed" + title/detail; the manual login dialog/sync errors show the relay title and detail.

### 6.3 Limitations and Solutions When a Self-hosted Sync Server Is Deployed via Cloudflare (no specific user addresses/credentials)
- **Limitation**: Cloudflare Workers' `fetch()` forbids direct access to bare IP literals (IPv4/IPv6) and non-standard ports (e.g. `http://<IP>:8080/`); it yields Cloudflare `error code: 1003/1010` or is proxied as 403/520. Even if the target server itself is publicly reachable, the Worker cannot act as its reverse proxy.
- **Solutions (choose one)**:
  1. Give the sync server an **HTTPS domain** (standard port 443) pointing to it (DNS A/AAAA + TLS certificate, or reverse proxy); in the client's "Server..." set the sync server to `https://sync.example.com/` (the official Anki sync protocol requires an HTTPS domain; no path/credentials).
  2. Use **Cloudflare Tunnel** (cloudflared) to expose a local/LAN `http://127.0.0.1:<port>` as an HTTPS domain, then enter that domain.
  3. Run a **self-hosted relay** on a machine that can reach the target address (`node server/relay.mjs`, configure `RELAY_ALLOWED_HOSTS` etc.), and in the client's "Server..." change the **forward server** to that relay's address (e.g. `https://relay.example.com/` or `http://<relay-host>:<port>/`), while the sync server remains the target address (which may be `http://<IP>:<port>/`). The Node relay is not subject to Workers' bare-IP restriction.
  4. A self-hosted relay can also be deployed together with the frontend on the same-origin server that can reach the sync server (combined service `server/app.mjs`); the default forward server (current origin) then works.
- Client "Server..." entry: top-right "Server..." in the login dialog → forward server / sync server / restore default addresses; after reset, the forward server returns to the current site origin (or the Node fallback 8081). Preferences → Sync page "Server Settings..." works the same way.
- How to recognize it: if the login dialog shows "Forward server cannot access the sync server..." instead of "Incorrect username or password", the credentials were **not** deemed wrong—the problem is the forwarding chain/target reachability; handle it per 1-4 above and retry. For real AnkiWeb or any sync server reachable by the relay, a wrong password still shows the core's official copy "Incorrect username or password, please try again."
- Security: do not write real sync-server credentials or internal/private sensitive addresses into logs/repos/issues/tests; use temporary environment variables or temporary scripts for debugging. All addresses in this document are placeholder examples.

### 6.4 Client Direct Connection (Advanced, for Expert Users/Experimental)

**Positioning**: bypasses the forward server/Cloudflare (no Worker/relay); the browser (the wasm core's Worker sync XHR) sends Anki sync protocol requests directly to the "sync server". Suitable for technical users who can handle CORS/HTTPS themselves, for troubleshooting local-network/local HTTP deployments, or for scenarios where the collection and hkey should not pass through a third-party relay. The default remains server forwarding; legacy accounts migrate to relay; users must explicitly select "Client direct connection (advanced)" in "Server...".

**Entry points and testids ("Server..." view of the login dialog only, `SyncDialog`)**:
- `sync-servers-view` adds `data-mode="relay"|"direct"`; the `sync-direct-hint` block is rendered only in direct mode. The server dialog is 560px wide; the connection-mode radios and the direct warning hints (CORS / mixed content / AnkiWeb) are on single rows, and `.sync-servers` has a fixed min-height (200px) so switching modes causes no dialog resize/layout shift.
- Connection-mode radio group (radiogroup `sync-connection-mode`): `sync-mode-relay` "Forward via server (default)" / `sync-mode-direct` "Client direct connection (advanced)". Default relay; switching clears errors and direct-test results.
- relay mode: `sync-relay-url`, `sync-target-url`, buttons/behavior unchanged; hints are one short line each (“只填协议、主机和端口。” / “默认 AnkiWeb；也可填自建地址。”).
- direct mode: hides `sync-relay-url` (retaining its value for switching back to relay), keeps `sync-target-url` (target may be HTTP/HTTPS; only target format is validated); shows:
  - `sync-direct-hint`: one short line only (“需目标允许跨域（CORS）。”); long CORS/Expose-Headers/mixed-content paragraphs are intentionally not rendered in the UI.
  - `sync-direct-mixed-warning`: short line (“HTTPS 页面不能直连 HTTP 目标。”), shown only when the current page is HTTPS and the target is an HTTP non-loopback address.
  - `sync-direct-ankiweb-warning`: short line (“AnkiWeb 不支持浏览器直连。”), shown when the target is AnkiWeb/official servers; entering it is allowed, not blocked.
  - `sync-direct-test` button ("Test Direct" / "Testing...") + `sync-direct-test-result` (`data-status` = `ok` | `http-error` | `timeout` | `mixed-content` | `network` | `invalid`, `role=status`): `GET <target>/health` (no-store, omit, 5s timeout); result is plain coloured text with no background/padding box, rendered inline to the right of the Test button (`.sync-direct__test` is a wrapping row, so showing a result causes no dialog resize/shift); result copy is very short ("连接成功（HTTP {0}）。" / "服务器返回 HTTP {0}。" / "连接超时。" / "直连失败：混合内容或跨域被拦截。" / "直连失败：跨域被拦截或网络不可达。" / "地址无效。"); does not block saving/login, diagnostics only.
  - "Restore default addresses" keeps the current mode and only resets addresses (target back to AnkiWeb); existing buttons such as `sync-servers-back`/`sync-login` are unchanged.
- Login success/logout/auth expiry: the form pre-fills mode/relay/target from account → lastEndpoint → defaults; a direct account that expires keeps direct/target after re-login.

**Target-side CORS requirements (hard requirements for the core wasm transport; all are mandatory)**:
1. Preflight: `OPTIONS /sync/*`, `OPTIONS /msync/*` (and optionally `/health`) return **2xx (204)** with:
   - `Access-Control-Allow-Origin: <app origin>` (or `*`; sync requests use withCredentials=false and send no cookies)
   - `Access-Control-Allow-Methods: GET, POST, OPTIONS`
   - `Access-Control-Allow-Headers: anki-sync, content-type` (or echo `Access-Control-Request-Headers`)
   - `Access-Control-Expose-Headers: anki-original-size, location, content-type`
   - When the target is on a private network (e.g. 192.168/10.x): `Access-Control-Allow-Private-Network: true` (Chrome Private Network Access; on both preflight and actual responses)
2. Actual response (POST/GET): `Access-Control-Allow-Origin` (same value) + `Access-Control-Expose-Headers: anki-original-size, location, content-type` (at minimum `anki-original-size` MUST be exposed! Cross-origin XHR cannot read that non-safelisted response header by default, and the core reports `missing original size` → the UI shows "Check Database / abnormal sync server response" instead of a credential error; `location` is used for 308 redirects). Note: `sync.ankiweb.net` may answer `POST /sync/meta` with `308 Location: https://sync26.ankiweb.net/` (numbered shard). The bundled relay rewrites that `Location` to a same-origin `/t/<token26>/sync/meta` so browser XHR follows it through the relay and caches the base; a custom relay must do the same (a raw cross-origin `Location` is auto-followed by XHR and fails CORS).
3. Do not rewrite the target's own status codes: target 403 still becomes a credential error per the Anki protocol; 5xx becomes a server error.
4. HTTPS page → HTTP target is mixed content (active content), blocked directly by browsers (handling of "allow insecure content" differs by browser and must be tested); loopback addresses (localhost/127.x/[::1]) are not subject to the mixed-content restriction. For direct mode, prefer **HTTPS targets** (HTTPS domain or Cloudflare Tunnel), or use it from a **local HTTP page** (e.g. self-hosted preview/local dev).

**Reference configuration (placeholder addresses; nginx example, Caddy is analogous)**:
```nginx
# Add CORS in front of the sync server (does not change Anki protocol paths/status codes)
server {
  listen 443 ssl;
  server_name sync.example.com;
  ssl_certificate     /etc/letsencrypt/live/sync.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/sync.example.com/privkey.pem;

  # Preflight: return 204 directly (do not forward to sync servers that only accept POST)
  location ~ ^/(sync|msync|health) {
    if ($request_method = OPTIONS) {
      add_header Access-Control-Allow-Origin "$http_origin" always;
      add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
      add_header Access-Control-Allow-Headers "anki-sync, content-type, anki-original-size" always;
      add_header Access-Control-Expose-Headers "anki-original-size, location, content-type" always;
      add_header Access-Control-Allow-Private-Network "true" always;
      add_header Access-Control-Max-Age "600" always;
      add_header Vary "Origin" always;
      return 204;
    }
  }

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_http_version 1.1;
    proxy_request_buffering off;
    # Actual responses must also carry CORS (including the mandatory exposed anki-original-size)
    add_header Access-Control-Allow-Origin "$http_origin" always;
    add_header Access-Control-Expose-Headers "anki-original-size, location, content-type" always;
    add_header Access-Control-Allow-Private-Network "true" always;
    add_header Vary "Origin" always;
  }
}
```
Caddy can use the `header` directive to return 204 for OPTIONS on `/sync/*`, `/msync/*` with the same headers and reverse-proxy the rest to the sync server. Cloudflare Tunnel only turns an HTTP target into an HTTPS domain and **does not add CORS headers automatically**; the reverse-proxy/server configuration above or a browser extension is still required. When the target itself supports CORS (self-hosted/modified sync server), no reverse proxy is needed. **Browser extension (secondary path, for experts)**: merely "modifying response headers" is usually not enough—official/default servers return 405 for OPTIONS, so an extension/environment that can simulate/intercept the OPTIONS preflight (return 204 + the CORS/Expose headers above) and inject `Access-Control-Allow-Origin` + `Access-Control-Expose-Headers` into actual responses is needed; also extensions generally cannot bypass mixed content; whether different extensions take effect on Worker requests must be self-tested. This document does not bind/recommend any specific extension; header-editor-style tools that only modify request/response headers are basically not viable. The official AnkiWeb server does not support direct browser connections (OPTIONS 405); please keep using server forwarding.

**Direct-mode diagnostics and error mapping (`preflight.ts` + `errors.ts`)**:
- "Test Direct" results (short UI copy only; long technical hints are not rendered in the dialog): `ok` → "连接成功（HTTP {0}）。" (HTTP 2xx/3xx/401/403/404/405 readable cross-origin); `http-error` → "服务器返回 HTTP {0}。" (HTTP 5xx); `timeout` → "连接超时。"; `mixed-content` → "直连失败：混合内容或跨域被拦截。" (HTTPS page + non-loopback HTTP + fetch failure); `network` → "直连失败：跨域被拦截或网络不可达。"; `invalid` → "地址无效。". If `/health` is not allowed cross-origin but `/sync/*` is, sync may still work.
- Login/sync (direct, skipping relay preflight):
  - 403/auth → official credential copy (same as relay); rules for clearing hkey/not saving accounts are unchanged.
  - Core `NETWORK_ERROR` or message with network/CORS hints → title "Cannot connect to the sync server", detail = direct hints (HTTPS/mixed content, OPTIONS preflight, ACAO, `Access-Control-Expose-Headers: anki-original-size, location, content-type`, extensions/local HTTP pages) + original error; **no** forward-server/Cloudflare copy; does not clear a signed-in hkey, does not open the login dialog.
  - Core 5xx (`SYNC_OTHER_ERROR` and "service error"/"encountered a problem") → use the core's localized server error directly as the title (e.g. "AnkiWeb service error, please try again later."), not a credential error or relay error.
  - Abnormal response ("Check Database"/ sanity / original size / decode zstd, commonly due to missing `Access-Control-Expose-Headers` or the target returning 400) → title "Abnormal sync server response (client direct connection)" + detail with direct CORS/Expose hints + original message.
  - `classifySyncError(err, context, { mode })`: in direct mode, skip relay/Cloudflare marker heuristics; relay behavior is unchanged.
- direct does not call relay preflight (no `x-anki-relay-error`/Cloudflare errors); `checkSyncStatus` likewise uses `account.mode` and direct `resolveEndpointUpdate`.

## 7. Error Message Mapping (`errors.ts`)

| Condition | Message (Chinese) | Behavior |
| --- | --- | --- |
| `RELAY_UNREACHABLE` / preflight relay failure / message contains relay markers | Title/detail in §6.2 ("Forward server cannot access the sync server", "Timed out connecting to the sync server", "Forward server configuration error", "Forward server returned an error") | **Do not clear hkey, do not treat as auth, do not open the login dialog**; result `errorKind:"RELAY_UNREACHABLE"`; event `error` |
| `SYNC_AUTH_ERROR` / `AUTH_ERROR` | Prefer the core's already-localized Chinese (wrong password/invalid hkey from the real core both return "Incorrect username or password, please try again."); if no Chinese, login "Incorrect username or password, or the account does not exist. Please check and try again." / sync "Login has expired or account verification failed. Please log in again." | Login failure does not save the account; sync auth error clears hkey; manual/toolbar/hotkey→open login overlay and prompt; auto→status only |
| `NETWORK_ERROR` / message contains connection refused, timeout, DNS, offline, Failed to fetch, CORS, etc. | Cannot connect to the sync server; please check the forward server address and network connection. | Keep credentials; attach original details |
| `INTERRUPTED` / interrupted, aborted, cancelled | Sync cancelled. | Status cancelled |
| Unknown RPC service/method, not implemented, unsupported | The current core does not support sync (SyncService unavailable). | Prompt |
| (direct) `NETWORK_ERROR` / network/CORS hints | "Cannot connect to the sync server" + direct hints (HTTPS/mixed content, OPTIONS preflight, ACAO, Expose-Headers, extensions/local HTTP) + original error | Do not clear hkey, do not open login dialog; `network:true, auth:false` |
| (direct) core 5xx "service error" | Original localized server error (e.g. "AnkiWeb service error, please try again later.") | Server error; not credential/not relay |
| (direct) abnormal response (check database/sanity/original size/decode) | "Abnormal sync server response (client direct connection)" + CORS Expose-Headers hint + original error | Commonly due to missing `Access-Control-Expose-Headers` or target 400 |
| `SYNC_SERVER_MESSAGE` | Original server message | Login/sync error |
| Other `SYNC_OTHER_ERROR` / unknown | Login failed, please check the server address or try again later. / Sync failed, please try again later. | Attach original details |
| Media step error | Media sync failed, collection data has been synced. / Media sync unfinished: cannot connect to the sync server. / ...login expired... / timed out... / aborted. | Non-fatal warning; does not change collection success status |

Fields: `classifySyncError(err, "login"|"sync"|"media", { mode?: "relay"|"direct" }) → {kind, raw, title, detail, auth, network, relay, interrupted, unsupported, serverMessage}`; mode defaults to relay (old behavior unchanged). In direct mode, relay error markers are not considered in the decision.

## 8. UI / testid / Behavior

### 8.1 Login Dialog (not logged in, `dialog-sync`, 280×203)
- `sync-login-view`, `sync-username` (autofocus), `sync-password`, `sync-login` ("OK", green check, `.is-default`; while logging in "Logging in..."), `sync-dialog-close` ("Cancel" red X); Enter submits; Esc closes.
- Help text: `You need a free account to sync your collection. Please ` + link "Sign up" (`https://ankiweb.net/account/signup`, new tab) + `, then log in below.`; title "Account required" 24px bold.
- `sync-error`: validation/login/relay/auth errors show below the help text; cleared on edit; field values are kept.
- Top-right "Server..." (`sync-servers-open`) → `sync-servers-view`: `sync-relay-url`, `sync-target-url`, help text, "Restore default addresses" `sync-reset-endpoints`, "Back" `sync-servers-back` (560 wide; single-row radios/hints, fixed min-height so relay/direct do not shift the dialog).
- Login success: the overlay closes automatically and starts syncing immediately (when `SyncDialog` is opened manually, `autoSyncOnLogin=true` by default continues syncing inside the dialog).

### 8.2 Overlay Dialogs (`<SyncOverlay/>`)
| Scenario | Dialog testid | Content / testids | Buttons |
| --- | --- | --- | --- |
| FULL_SYNC conflict | `dialog-sync-full` | `sync-full-prompt`; official conflict explanation (AnkiWeb/sync-server variants); optional `sync-server-message` (rich text) | `sync-full-upload` (upload to AnkiWeb/sync server), `sync-full-download` (download from AnkiWeb/sync server), `sync-full-cancel` (Cancel, default focus); Esc=cancel |
| FULL_DOWNLOAD / FULL_UPLOAD confirmation | `dialog-sync-confirm` | `sync-full-confirm` (`data-mode="download"|"upload"`); official confirmation copy (AnkiWeb/sync-server variants); optional `sync-server-message` | `sync-full-confirm-yes` (Yes, default), `sync-full-confirm-no` (No); Esc=no |
| Server message (normal sync) | `dialog-sync-message` | `sync-server-message-dialog`, title "Server message", `RichTextView` safe rich text (`sync-rich-text`) | `sync-server-message-close` (default focus); Esc=close |
| Media log | `dialog-sync-media-log` | `sync-media-log-dialog`; `sync-media-log` lines "HH:MM:SS: text"; when empty "No media sync records yet." | `sync-media-log-abort` (only while media sync is active), `sync-media-log-close`; Esc=close |

Esc/close all go through `dismissSyncOverlay()`; the conflict/confirmation choices also apply to `cancelSync()` and the bottom-bar "Abort".

### 8.3 Centred Sync Progress (`StatusBar.SyncStatusIndicator`)
- Mounted by `MainWindow` (not inside the deck-browser bottom bar). `data-testid="sync-status"` keeps `data-status` (store: idle/syncing/error/full/normal) and `data-phase` (runtime: login/collection/full-choice/full-upload/full-download/media/done/error/cancelled; absent when idle) and stays mounted in idle (`visibility: hidden`) so `data-phase` transitions remain observable.
- syncing: `sync-status-layer.is-blocking` is a fixed, centred modal with a backdrop; the menu bar/toolbar/content become `inert`, global hotkeys and study shortcuts are ignored, focus moves into the modal and returns afterwards. Label = `detail ?? media progress ?? message` ("Logging in to sync server...", "Syncing...", "A full sync is required.", "Uploading to sync server...", "Downloading from sync server...", "Media sync starting...", "Aborting sync..." etc.), shows `sync-progress-bar` and `sync-abort` (abort→cancelSync); `role=dialog`, `aria-modal=true` on the layer, `aria-busy` on the status node. The modal is **suppressed** while a sync overlay dialog (`login`, `full-choice`, `full-confirm`, `server-message`, `media-log`) is open and during `phase="login"`/`"full-choice"`, so the login dialog no longer overlaps a progress card behind it. Full-sync prompts render above the dialog layer (z-index 1000 > 900).
- background media: `syncing=false`, `phase="done"`, `mediaSyncing=true` (exposed as `data-media-syncing="1"` on `sync-status`); the centered modal is closed, the toolbar spinner stays on via `getToolbarSyncState()`, and `dialog-sync-media-log` shows the background log/Abort (`canAbort` also accepts `mediaSyncing`).
- done: `data-status="idle"` + `data-phase="done"`, label unified as "Sync complete." (or "Sync complete; media sync unfinished." when media did not finish). A successful sync hides immediately — no lingering centred completion notice (`.is-notice`/`is-blocking` are absent, the node/attributes stay mounted but visually hidden). The core's `required=NO_CHANGES` after a successful `SyncCollection` does not mean no data was transferred, so "No changes to sync" is no longer shown. Exact download byte/percentage progress remains unavailable while the blocking wasm sync RPC runs (indeterminate bar + phase text only).
- error: centred notice with label "Sync failed", title=error detail (stays until the next sync); cancelled: `data-phase="cancelled"` (hidden but assertable); idle: hidden.
- Sources: `.sync-status-layer*`, `.sync-indicator*` in `src/features/sync/sync.css`; `syncStatus` wait helpers in `e2e/sync.spec.ts` / `e2e/merged-server.spec.ts` still select `main-window [data-testid="sync-status"]`.

### 8.4 Direct Connection Options in the Server View (`SyncDialog` server view)
- `sync-servers-view[data-mode]`, `sync-connection-mode`, `sync-mode-relay`, `sync-mode-direct`, `sync-direct-hint`, `sync-direct-mixed-warning`, `sync-direct-ankiweb-warning`, `sync-direct-test`, `sync-direct-test-result[data-status]` (details in §6.4). In relay mode these direct-only elements are not rendered, and `sync-relay-url`/`sync-target-url`/button behavior is unchanged; the login dialog body (280×203) is untouched, and the signed-in manual panel is untouched (still shows only the forward-server row, no mode controls).

### 8.5 Safe Rich Text for Server Messages (`rich-text.tsx`)
`DOMParser` parse → allowlisted tags: b/strong/i/em/u/s/p/br/div/span/ul/ol/li/a/code/pre/h1-h4/blockquote; `script/style/iframe/object/embed` dropped; unknown tags unwrapped to text; `a` only http/https/mailto with `target="_blank" rel="noopener noreferrer"`, other protocols (such as `javascript:`) degrade to plain text; non-HTML/parse failure→plain text. Never uses `dangerouslySetInnerHTML`.

### 8.6 Signed-in Manual Panel (`SyncDialog`, explicit open only)
Retained testids: `sync-signed-in-view`, `sync-account-card`, `sync-account`, `sync-relay-current`, `sync-last-sync`, `sync-status` (with `data-phase`), `sync-progress`, `sync-server-message`, `sync-media-warning`, `sync-full-prompt/upload/download/cancel`, `sync-now`, `sync-cancel`, `sync-logout`, `sync-dialog-close`, `sync-error`; `sync-full-confirm-*` does not apply to the manual panel (manual execution runs FULL_DOWNLOAD/UPLOAD directly, preserving old behavior; conflict choice is still inline). Manual scenarios do not pop up `<SyncOverlay/>`'s server-message/media-log dialogs.

## 9. Verified (2026-12-18)

### 9.0 Client Direct Connection + Unified Completion Copy (follow-up after sync-complete)
- **Unit tests 66/66 pass** (`node --experimental-strip-types --test src/features/sync/__tests__/sync-controller.test.ts`; original 54 + 1 updated NO_CHANGES expectation + 11 new direct/direct-diagnostic tests):
  - endpoint/account: `buildDirectEndpoint`/`buildSyncEndpoint`/`connectionModeOf`; legacy accounts without mode→relay; direct account endpoint=target base; `resolveEndpointUpdate` direct updates target and ignores relay shape, relay behavior unchanged; lastEndpoint get/set (no credentials).
  - login direct: skip preflight (injected fetch not called), endpoint=target base, save mode=direct + lastEndpoint; validate target only (invalid target→VALIDATION, no RPC, relay not validated).
  - error mapping: direct network/CORS → "Cannot connect to the sync server" + direct hints (including Expose-Headers/mixed content/extensions, excluding forward server/Cloudflare, not auth); direct 5xx → core server error text (not auth/not relay; the same error in relay mode still goes through the old generic path); direct abnormal response (check database) → "Abnormal sync server response (client direct connection)" + Expose-Headers hint; direct 403 → official "Incorrect username or password, please try again."
  - syncNow direct: no preflight, endpoint=target, network failure keeps hkey/no login overlay, auth failure clears hkey; success unifies "Sync complete." and keeps mode; newEndpoint updates target and ignores relay shape.
  - `isMixedContentRisk` (https+http non-loopback true, loopback/HTTP page/https target false); `probeDirectTarget` ok/404/405 hints, http-error, timeout, mixed-content, network (including AnkiWeb hint), invalid, HTTPS page mixed content and loopback addresses; ok copy includes Expose-Headers hint.
  - relay preflight raw-ip/edge copy appends a "Advanced: ... client direct connection ..." hint.
- **Real wasm + local HTTP page + CORS wrapper proxy + fixture direct integration** (`/tmp/sync-direct-check.mjs`, all 48 items pass):
  - CORS wrapper (`/tmp/cors-wrapper.mjs`, simulating target-side CORS: OPTIONS 204 + ACAO/ACAM/ACAH/ACAEH(anki-original-size, location, content-type)/ACAPN, forwarding to fixture with hop-by-hop stripping) on :27747, fixture :27746, page http://127.0.0.1:4212.
  - D1: default relay (radio/relay inputs visible, no direct hints) → select direct (relay inputs hidden, target kept, direct hints/test button shown, AnkiWeb target warning shown, HTTP page has no mixed warning) → "Restore default addresses" keeps direct and returns to AnkiWeb (warning reappears) → fill in wrapper address → "Test Direct" `data-status=ok` "HTTP 200" → login (1 local card/empty remote → FULL_UPLOAD confirmation) → Yes → done, message unified as "Sync complete." → account `mode:"direct"`, target=wrapper address, hkey saved → RPCs SyncLogin/SyncCollection/FullUploadOrDownload/SyncMedia all ok → wrapper log confirms requests go directly to target: POST `/sync/hostKey` (with `anki-sync`), `/sync/upload`, etc., `/msync/`, **no `/t/` forwarding path at all**; page/unexpected console errors 0.
  - D1 incremental+media: add card with image → sync again → completion copy "Sync complete." ("No changes to sync" no longer appears), mode/target kept, lastSyncAt advances, `/sync/*` and `/msync/*` go directly to target, media log has start/progress/done.
  - D2 wrong password (direct via wrapper) → `sync-error` shows official "Incorrect username or password, please try again.", no direct/server/forward copy, stays on login view, no account, SyncLogin `SYNC_AUTH_ERROR`.
  - D3 no-CORS target (direct to bare fixture :27746): "Test Direct" `data-status=network` (includes cross-origin/CORS/extension hint); login → `sync-error` "Cannot connect to the sync server" + "Client direct connection mode" + CORS/mixed-content/Expose-Headers hints + original Failed to load; excludes "Incorrect username or password"/"forward server"/"Cloudflare"; no account, stays on login view, SyncLogin `NETWORK_ERROR`.
  - D4 5xx target (CORS-wrapped 500 endpoint): "Test Direct" `http-error` "HTTP 500"; login → `sync-error` "AnkiWeb service error, please try again later." (not credential/not relay), no account, SyncLogin `SYNC_OTHER_ERROR`.
- **relay mode real regression** (`/tmp/sync-relay-smoke.mjs`, all 6 items pass): default relay radio + `sync-relay-url` visible, no direct hints rendered; relay :8137 + fixture :27740: preflight→SyncLogin→FULL_UPLOAD confirmation→done "Sync complete."; account `mode:"relay"`; no page error.
- **mock preview regression**: `__preview__-overlay` (11 groups) and `__preview__` (18 groups, no-changes scenario assertion updated to unified "Sync complete." and status=synced) all pass.
- **Static checks**: `pnpm typecheck` passes; `i18n-extract --area sync` missing 0 (`en-US/sync.json` 121 entries). Per lead instruction this round **did not re-build/dist** (QA finalization in progress; lead/QA will run `pnpm build && pnpm deploy:cloudflare` at the end).
- **Screenshots**: `19-direct-settings-ankiweb-warning.png`, `20-direct-settings-test-ok.png`, `21-direct-media-log.png`, `22-direct-wrong-password.png`, `23-direct-test-no-cors.png`, `24-direct-no-cors-error.png`, `25-direct-server-error.png`.
- **Not done/limitations**: mixed-content blocking for an HTTPS page connecting directly to an HTTP target, and real browser-extension behavior, are documented and need real-browser verification after deployment (local unit/page tests only verified HTTP pages, the CORS proxy path, mixed-content detection, and copy); official AnkiWeb direct connection is unsupported (OPTIONS 405).
- Incidental fix (observed by QA): after a normal sync the bottom bar no longer incorrectly shows "No changes to sync"; `/tmp/sync-preview-check.mjs`, unit tests, and audit have been updated accordingly.

- **Unit tests 54/54 pass**: `node --experimental-strip-types --test src/features/sync/__tests__/sync-controller.test.ts`. Includes 49 existing/global-flow tests + 5 preflight tests:
  - 502 JSON `raw-ip-unsupported` (with `x-anki-relay-error`) → do not call SyncLogin, do not save account, return `RELAY_UNREACHABLE`, title "Forward server cannot access the sync server", no "Incorrect username or password", probe URL = `<relay>/t/<b64(origin+port)>/health`;
  - 503/502 `upstream-unreachable` (no header, with hint), `cloudflare-edge-error`, old Worker 403 text `error code: 1003`, current Worker 502 `{error:"upstream connection failed",detail:"error code: 1003"}`, old Worker 504 upstream timeout, 403 `target-not-allowed` JSON, 520 edge error → corresponding title/detail, do not call SyncLogin, do not save account;
  - probe 200/404/ordinary 403/probe TypeError → continue to `SyncLogin`; `SyncLogin` 403 auth still shows "Incorrect username or password";
  - probe timeout (60ms injected) → "Timed out connecting to the sync server", do not call SyncLogin;
  - signed-in sync preflight failure: `errorKind=RELAY_UNREACHABLE`, `auth` absent, do not call SyncCollection, hkey kept, runtime account kept; `syncAction` does not open the login overlay and hkey is kept.
- **Real wasm + local Node relay(:8137) + fixture preflight integration** (`/tmp/sync-preflight-real-check.mjs`, all pass):
  - target `http://127.0.0.1:1/` (relay upstream ECONNREFUSED → 502 JSON `upstream-unreachable`): the login dialog shows "Forward server cannot access the sync server / Forward server cannot connect to the target sync server (ECONNREFUSED)...", **no "Incorrect username or password"**, stays in the login dialog, neither `SyncLogin` nor `SyncCollection` is called, no account saved, no page error (only the browser's network log for the 502);
  - normal target (fixture): preflight passes→SyncLogin→FULL_DOWNLOAD confirmation→download succeeds→account saved; after changing the saved account target to unreachable, click sync: hkey kept, no SyncLogin/SyncCollection, no login dialog, error event, runtime error is relay unreachable rather than auth.
- **Original global flow real integration** (relay :8137 + script-managed fixture :27739; `/tmp/sync-global-real-check.mjs`) still all pass: login overlay (280×203)→wrong password official message→FULL_UPLOAD confirmation (custom copy)→incremental+media log→new context FULL_DOWNLOAD confirmation→schema bump triggers real FULL_SYNC conflict overlay (custom copy/default cancel)→download→auth expiry re-login auto-resumes sync→autoSyncOnOpen on/off; no page error throughout.
- **Main window App integration** (`/tmp/sync-app-global-check.mjs`) still all pass: `toolbar-sync`→login overlay→confirmation→done; bottom-bar indicator state sequence (syncing/login/collection/full-choice/full-upload/media + abort + bar → idle/done "Sync complete." visible); deck row refreshes after normal sync (0→1); signed-in `toolbar-sync` syncs directly without dialogs; reload with account auto-syncs (SyncCollection→done, lastSyncAt updated); `?popup=1` does not auto-sync.
- **mock preview**: `__preview__-overlay.html` (11 groups) and `__preview__.html` (18 groups) all pass (preflight in mock preview, due to same-origin Vite proxy having no relay, returns 502 empty body→falls back to normal flow by design; the script ignores the browser's network log for the failed probe).
- **Static/build**: `pnpm typecheck` passes; `pnpm build` succeeds; temporary preview verified the sync flow with build artifacts (login overlay 280×203→FULL_UPLOAD confirmation→done→bottom bar "Sync complete."→deck row 1). `node scripts/i18n-extract.mjs --area sync` missing 0 (`en-US/sync.json` 89 entries; 121 entries after direct-connection additions).
- **Not done**: end-to-end with a real user's self-hosted server and credentials (not written into repo/tests/docs per security requirements; to be verified by the user or lead with temporary environment variables); post-deployment Cloudflare Worker testing (cloudflare/lead responsible; the client is covered by unit tests for new worker/relay-core error codes/headers and old Worker behavior).
- Screenshots: `docs/audit/shots/sync/08..18` (including 18-relay-unreachable.png).

## 10. e2e Migration Suggestions (qa-e2e)
1. Not logged in: `toolbar-sync` → `dialog-sync` login dialog → (optional `sync-servers-open/relay/target/back`) → enter username/password → `sync-login` → login dialog hidden → wait for `dialog-sync-confirm` (`sync-full-confirm[data-mode]` → `sync-full-confirm-yes/no`) or `dialog-sync-full` (`sync-full-upload/download/cancel`) or `sync-status[data-phase="done"]`.
2. Logged in: `toolbar-sync` does not show `dialog-sync`; during foreground sync you can assert `sync-abort`/`sync-progress-bar`/`sync-status-layer.is-blocking`; on completion wait for `sync-status[data-phase="done"]` AND `data-media-syncing` to clear (background media settles with the toolbar spinner, `settleSync` in `e2e/sync.spec.ts` waits for both). Hold the main-thread relay health probe (`**/t/**/health`) to keep the foreground modal on screen for interaction/geometry assertions. During login hold the same probe to assert `sync-status-layer` is not `is-blocking` and `sync-status` is hidden behind the login dialog.
3. Wrong password: login dialog `sync-error` visible, copy contains "Incorrect username or password", still on `sync-login-view`, no account written.
4. Relay unreachable: use `target=http://127.0.0.1:1/` (local relay) or mock 502 JSON, assert `sync-error` contains "Forward server cannot access the sync server" and not "Incorrect username or password", no `SyncLogin` RPC, no account written.
5. Auto sync: reloading with an account triggers auto sync (autoOnOpen=true by default); to avoid auto sync, write `localStorage.setItem('ankiweb-ng.sync.autoOnOpen','0')` before navigation (addInitScript); `?popup=1` does not auto-sync.
6. Logout/sync now: via the Preferences sync page (`pref-sync-now`/`pref-sync-logout`, already wired in options-ui); the old `sync-now`/`sync-logout` exist only when the old `SyncDialog` is explicitly opened.
7. Client direct connection (new, optional): `sync-servers-open` → `sync-mode-direct` → assert `sync-servers-view` `data-mode=direct`, `sync-relay-url` not visible, `sync-direct-hint`/`sync-direct-test` visible → fill `sync-target-url` → click `sync-direct-test` → `sync-direct-test-result[data-status]` (ok/http-error/network/timeout/mixed-content/invalid) → `sync-servers-back` → normal login: on success account `mode:"direct"`, SyncLogin/SyncCollection go directly to target (no `/t/`); on failure assert copy per §6.4 (403 credential / 5xx server error / CORS network direct error, all excluding "forward server"); `sync-mode-relay` switches back (relay inputs reappear). The existing `sync.spec.ts` flow with default relay needs no changes.

## 11. Known Limitations / Notes
- Under wasm, SyncCollection/FullUploadOrDownload/SyncMedia block the worker: progress bytes cannot be polled in parallel; full/collection phases use an indeterminate progress bar + phase text, and media shows core counts; "Media sync starting..." goes straight to done (MediaSyncStatus is already active=false on the first poll); `progress.transferred/total/percent` are reserved and unused.
- Preflight adds one extra GET before each login/sync (6s timeout); if the /health probe fails due to network/CORS, it falls back to the normal flow (the real network error is then reported by SyncLogin); a timeout is directly judged as "Timed out connecting to the sync server".
- Auto sync close is best-effort (page unload cannot wait for async RPCs; web-shell can explicitly await `autoSyncOnClose()` on graceful close); auto sync failure does not pop up a modal and only goes to the bottom bar/events.
- Server-message rich text is an allowlisted subset (not full HTML/Qt rich text); it does not load images/external resources (only `<a>` is clickable).
- The media log keeps only the most recent sync in memory (max 100 lines), cleared on page refresh.
- Preflight only recognizes "explicit relay errors"; if an old deployment's Worker returns plain-text 502/504 for /health without JSON/headers, preflight falls back and the core may still report network/other errors (new Worker/relay already standardize JSON+headers).
- Client direct connection (advanced/experimental): depends on target-side CORS (OPTIONS 2xx + ACAO/ACAM/ACAH + **ACAEH: anki-original-size, location, content-type** + private-network ACAPN) or a browser extension/environment; an HTTPS page connecting directly to an HTTP target is blocked as mixed content (extensions generally cannot bypass it); official AnkiWeb does not support direct browser connections (OPTIONS 405); "Test Direct" only probes `/health`, and ok does not guarantee POST Expose-Headers are correct (error mapping will report "Abnormal sync server response (client direct connection)").
- direct mode "no relay/Cloudflare copy": in direct, errors do not go through relay preflight, and relay-marker heuristics are disabled.
- Unified completion copy: `required=NO_CHANGES` from SyncCollection no longer displays "No changes to sync"; it no longer distinguishes whether data was actually transferred this time (the core does not provide that information).
- Old dist/live frontend does not yet include direct mode or the new completion copy; a final build+deploy is required.
