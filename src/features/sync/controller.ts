/**
 * Sync controller: login / logout / syncNow / cancel / status for the browser
 * client, driven entirely through the core's SyncService RPC.
 *
 * Flow (mirrors the desktop Anki sync UI, adapted to the relay endpoint):
 *   SyncLogin -> save { username, hkey, relayUrl, targetUrl }
 *   syncNow:
 *     SyncCollection({ auth, sync_media: false })
 *       NO_CHANGES / NORMAL_SYNC -> save timestamp, then media sync
 *       FULL_DOWNLOAD -> FullUploadOrDownload(upload=false) -> media sync
 *       FULL_UPLOAD   -> FullUploadOrDownload(upload=true)  -> media sync
 *       FULL_SYNC     -> ask user (upload/download/cancel)   -> as above
 *     media: SyncMedia(auth) -> poll MediaSyncStatus until active=false
 *     full sync: afterFullSync() reopens the profile so the UI sees the new collection
 *
 * A single runtime store (`getSyncRuntimeState` / `subscribeSyncRuntime`) lets
 * the main window toolbar observe sync progress without coupling to the dialog.
 */
import { anki } from "@/core";
import {
  SYNC_SERVICE,
  type FullSyncChoice,
  type FullSyncConfirmInfo,
  type FullSyncRequestInfo,
  type MediaLogEntry,
  type MediaSyncProgress,
  type MediaSyncStatusResponse,
  type SyncAccount,
  type SyncActionOptions,
  type SyncActionSource,
  type SyncAuth,
  type SyncAuthResponse,
  type SyncCollectionResponse,
  type SyncConnectionMode,
  type SyncEvent,
  type SyncEventListener,
  type SyncLoginOptions,
  type SyncLoginResult,
  type SyncNowOptions,
  type SyncPhase,
  type SyncProgress,
  type SyncProgressInfo,
  type SyncRequired,
  type SyncResult,
  type SyncRpcClient,
  type SyncRuntimeState,
  type SyncStatusCheckOptions,
  type SyncStatusCheckResult,
  type SyncStatusResponse,
  type SyncMediaOutcome,
  type ToolbarSyncState,
} from "./types.ts";
import {
  buildSyncEndpoint,
  connectionModeOf,
  DEFAULT_RELAY_URL,
  DEFAULT_TARGET_URL,
  normalizeRelayBase,
  resolveEndpointUpdate,
  tryNormalizeTargetBase,
} from "./endpoint.ts";
import {
  buildSyncAuth,
  clearSyncAccount,
  getSyncAccount,
  normalizeSyncAccount,
  normalizeSyncEndpoints,
  setLastEndpointSettings,
  setSyncAccount,
  updateSyncAccount,
} from "./account.ts";
import { classifySyncError } from "./errors.ts";
import {
  formatMediaLogProgress,
  formatMediaProgressText,
  syncDownloadingText,
  syncUploadingText,
} from "./format.ts";
import { getSyncPrefs } from "./prefs.ts";
import { checkRelayReachability, RelayUnreachableError } from "./preflight.ts";
import {
  closeSyncOverlay,
  getSyncOverlayState,
  setSyncOverlayState,
} from "./overlay-store.ts";
import { currentSyncProfileId } from "./profile.ts";
import { flushMediaSync } from "@/features/plugins/mediaSync";

/* ==========================================================================
 * Runtime store
 * ========================================================================== */

const INITIAL_RUNTIME: SyncRuntimeState = {
  profileId: null,
  account: null,
  phase: "idle",
  message: "",
  detail: null,
  media: null,
  serverMessage: null,
  error: null,
  errorDetail: null,
  errorKind: null,
  fullSyncRequired: false,
  fullSyncPrompt: null,
  fullSyncChoice: null,
  progress: null,
  mediaLog: [],
  busy: false,
  syncing: false,
  mediaSyncing: false,
  lastResult: null,
};

let runtimeState: SyncRuntimeState = { ...INITIAL_RUNTIME };
const runtimeListeners = new Set<() => void>();

function emitRuntime(): void {
  for (const listener of [...runtimeListeners]) {
    try {
      listener();
    } catch {
      // Ignore listener errors.
    }
  }
}

function setRuntime(patch: Partial<SyncRuntimeState>): void {
  runtimeState = { ...runtimeState, ...patch };
  emitRuntime();
}

/** Current snapshot of the sync runtime store. */
export function getSyncRuntimeState(): SyncRuntimeState {
  return runtimeState;
}

/** Subscribe to runtime changes (for useSyncExternalStore / toolbar). */
export function subscribeSyncRuntime(listener: () => void): () => void {
  runtimeListeners.add(listener);
  return () => {
    runtimeListeners.delete(listener);
  };
}

/* ==========================================================================
 * Small helpers
 * ========================================================================== */

interface ActiveRun {
  profileId: string;
  client: SyncRpcClient;
  cancelled: boolean;
  phase: SyncPhase;
  /** Resolves a pending full-sync prompt (choice → "cancel", confirm → false). */
  choiceCancel: (() => void) | null;
}

let activeRun: ActiveRun | null = null;
let loginInFlight = false;

/**
 * Background media sync (desktop Anki MediaSyncer flow).
 *
 * The collection/full sync already completed and its modal closed; this task
 * keeps `activeRun` occupied until media finishes so a second Sync click opens
 * the media log instead of starting another run. `runtime.mediaSyncing` keeps
 * the toolbar sync spinner active while `phase` remains `"done"` and the main
 * window stays interactive. On wasm, `SyncMedia` blocks the core worker until
 * it completes (WASI preview1 has no threads); the page UI itself is not
 * blocked by a modal any more, mirroring the original desktop behaviour as
 * closely as the single-threaded wasm runtime allows.
 */
async function runBackgroundMediaTask(args: {
  run: ActiveRun;
  client: SyncRpcClient;
  auth: SyncAuth;
  options: SyncNowOptions;
  result: SyncResult;
}): Promise<void> {
  const { run, client, auth, options, result } = args;
  run.phase = "media";
  const outcome: SyncMediaOutcome = { synced: false, background: true };
  const logMedia = (text: string): void => {
    setRuntime({ mediaLog: appendMediaLog(runtimeState.mediaLog, text) });
  };
  const pollMs = Math.max(10, options.mediaPollIntervalMs ?? 300);
  const timeoutMs = Math.max(100, options.mediaTimeoutMs ?? 120_000);
  let finalMessage = result.message ?? "同步完成。";
  logMedia("媒体同步开始…");
  setRuntime({ mediaSyncing: true, media: null, progress: { text: "媒体同步开始…" }, detail: "媒体同步开始…" });
  try {
    try {
      // On wasm this blocks the core worker until media sync finishes; on
      // desktop-like runtimes it starts the core's background task and returns.
      await rpc(client, "SyncMedia", auth);
    } catch (err) {
      if (run.cancelled) {
        outcome.cancelled = true;
        outcome.error = "媒体同步已中止。";
      } else {
        const failure = mediaFailureText(err, connectionModeOf(runtimeState.account));
        outcome.error = failure.error;
        outcome.cancelled = failure.interrupted;
      }
      logMedia(outcome.error);
      return;
    }
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (run.cancelled) {
        outcome.cancelled = true;
        outcome.error = "媒体同步已中止。";
        logMedia(outcome.error);
        try {
          await rpc(client, "AbortMediaSync", {});
        } catch {
          // ignore
        }
        return;
      }
      let status: MediaSyncStatusResponse;
      try {
        status = (await rpc<MediaSyncStatusResponse>(client, "MediaSyncStatus", {})) ?? { active: false };
      } catch (err) {
        if (run.cancelled) {
          outcome.cancelled = true;
          outcome.error = "媒体同步已中止。";
        } else {
          const failure = mediaFailureText(err, connectionModeOf(runtimeState.account));
          outcome.error = failure.error;
          outcome.cancelled = failure.interrupted;
        }
        logMedia(outcome.error);
        return;
      }
      const progress = normalizeMediaProgress(status.progress);
      if (progress) {
        outcome.progress = progress;
        logMedia(formatMediaLogProgress(progress));
        setRuntime({ media: progress, progress: { text: formatMediaProgressText(progress) } });
      }
      if (!status.active) {
        outcome.synced = true;
        logMedia("媒体同步完成。");
        return;
      }
      if (Date.now() >= deadline) {
        outcome.error = "媒体同步超时，已跳过；集合数据已同步。";
        logMedia(outcome.error);
        try {
          await rpc(client, "AbortMediaSync", {});
        } catch {
          // ignore
        }
        return;
      }
      await sleep(pollMs);
    }
  } finally {
    const previous = runtimeState.lastResult ?? result;
    const mediaError = outcome.error && !outcome.cancelled ? outcome.error : undefined;
    if (mediaError) finalMessage = "同步完成；媒体同步未完成。";
    const updated: SyncResult = {
      ...previous,
      media: outcome,
      ...(mediaError ? { message: finalMessage } : {}),
    };
    setRuntime({
      mediaSyncing: false,
      media: outcome.progress ?? runtimeState.media,
      progress: null,
      detail: null,
      lastResult: updated,
      ...(mediaError ? { message: finalMessage } : {}),
    });
    if (mediaError) {
      try {
        if (typeof window !== "undefined") window.__ankiUi?.notify?.(mediaError, "error");
      } catch {
        // Best-effort non-modal warning.
      }
    }
    try {
      if (typeof window !== "undefined") {
        window.ankiWebPlugins?.emit("sync:media-finished", { ok: !outcome.error && !outcome.cancelled });
      }
    } catch {
      // Plugin bridge is optional.
    }
    if (activeRun === run) activeRun = null;
  }
}

/* Global sync events (host refresh / notifications). */
const syncEventListeners = new Set<SyncEventListener>();

/** Subscribe to sync lifecycle events (started/synced/error/cancelled). */
export function subscribeSyncEvents(listener: SyncEventListener): () => void {
  syncEventListeners.add(listener);
  return () => {
    syncEventListeners.delete(listener);
  };
}

function emitSyncEvent(event: SyncEvent): void {
  for (const listener of [...syncEventListeners]) {
    try {
      listener(event);
    } catch {
      // Listener errors must not break the sync.
    }
  }
}

/** Local wall-clock "HH:MM:SS" for the media log. */
function logTime(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

const MAX_MEDIA_LOG = 100;

/** Append a media log line (drops consecutive duplicates, keeps the last 100). */
function appendMediaLog(log: MediaLogEntry[], text: string): MediaLogEntry[] {
  const trimmed = text.trim();
  if (!trimmed) return log;
  const last = log[log.length - 1];
  if (last && last.text === trimmed) return log;
  return [...log, { time: logTime(), text: trimmed }].slice(-MAX_MEDIA_LOG);
}

function defaultSyncClient(): SyncRpcClient {
  return anki as unknown as SyncRpcClient;
}

function getProfileId(client?: SyncRpcClient): string | null {
  try {
    const state = client?.getState?.();
    if (state && typeof state.profileId === "string" && state.profileId) return state.profileId;
  } catch {
    // fall through
  }
  return currentSyncProfileId();
}

async function rpc<T>(client: SyncRpcClient, method: string, request?: unknown): Promise<T> {
  return await client.rpc<T>(SYNC_SERVICE, method, request ?? {});
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const REQUIRED_NAMES: SyncRequired[] = [
  "NO_CHANGES",
  "NORMAL_SYNC",
  "FULL_SYNC",
  "FULL_DOWNLOAD",
  "FULL_UPLOAD",
];

function parseRequired(value: unknown): SyncRequired | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return REQUIRED_NAMES[value] ?? null;
  }
  if (typeof value === "string") {
    const upper = value.trim().toUpperCase();
    if (!upper) return null;
    for (const name of REQUIRED_NAMES) {
      if (upper === name || upper.endsWith("_" + name) || upper.endsWith(name)) return name;
    }
    const asNumber = Number(upper);
    if (Number.isInteger(asNumber)) return REQUIRED_NAMES[asNumber] ?? null;
  }
  return null;
}

function normalizeMediaProgress(progress: MediaSyncProgress | null | undefined): MediaSyncProgress | null {
  if (!progress || typeof progress !== "object") return null;
  const checked = typeof progress.checked === "string" ? progress.checked : "";
  const added = typeof progress.added === "string" ? progress.added : "";
  const removed = typeof progress.removed === "string" ? progress.removed : "";
  if (!checked && !added && !removed) return null;
  return { checked, added, removed };
}

function emitProgress(options: SyncNowOptions, progress: SyncProgress): void {
  try {
    options.onProgress?.(progress);
  } catch {
    // Listener errors must not break the sync.
  }
}

function mediaFailureText(
  err: unknown,
  mode: SyncConnectionMode = "relay",
): { error: string; interrupted: boolean } {
  const info = classifySyncError(err, "media", { mode });
  if (info.interrupted) return { error: "媒体同步已中止。", interrupted: true };
  if (info.network) return { error: "媒体同步未完成：无法连接同步服务器。", interrupted: false };
  if (info.auth) return { error: "媒体同步未完成：登录已过期，请重新登录。", interrupted: false };
  return { error: "媒体同步失败，集合数据已同步。", interrupted: false };
}

/* ==========================================================================
 * Account refresh
 * ========================================================================== */

/**
 * Re-read the account for a profile from localStorage into the runtime store.
 * Call when the dialog opens or the active profile changes.
 */
export function refreshSyncAccount(profileId?: string | null): SyncAccount | null {
  const pid = profileId ?? currentSyncProfileId();
  const account = getSyncAccount(pid ?? undefined);
  const switched = runtimeState.profileId !== pid && !activeRun;
  setRuntime({
    profileId: pid,
    account,
    ...(switched
      ? {
          phase: "idle" as SyncPhase,
          message: "",
          detail: null,
          media: null,
          serverMessage: null,
          error: null,
          errorDetail: null,
          errorKind: null,
          fullSyncRequired: false,
          fullSyncPrompt: null,
          fullSyncChoice: null,
          progress: null,
          mediaLog: [] as MediaLogEntry[],
          busy: false,
          syncing: false,
          lastResult: null,
        }
      : {}),
  });
  return account;
}

/** Clear a stale error banner without touching the account. */
export function clearSyncError(): void {
  setRuntime({
    error: null,
    errorDetail: null,
    errorKind: null,
    ...(runtimeState.phase === "error" ? { phase: "idle" as SyncPhase, message: "" } : {}),
  });
}

/* ==========================================================================
 * Login / logout
 * ========================================================================== */

/**
 * Log in to the target sync server through the relay. On success the account
 * (hkey + endpoints) is saved for the profile. Does not start a sync.
 */
export async function login(options: SyncLoginOptions): Promise<SyncLoginResult> {
  if (activeRun) {
    return { ok: false, error: "正在同步中，请等待当前同步完成后再登录。", errorKind: "BUSY" };
  }
  if (loginInFlight) {
    return { ok: false, error: "正在登录，请稍候。", errorKind: "BUSY" };
  }
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) {
    const error = "尚未打开用户配置，无法登录同步账户。";
    setRuntime({ phase: "error", message: error, error, errorDetail: null, errorKind: "NO_PROFILE", busy: false, syncing: false, mediaSyncing: false, fullSyncRequired: false });
    return { ok: false, error, errorKind: "NO_PROFILE" };
  }

  const username = (options.username ?? "").trim();
  const password = options.password ?? "";
  const fail = (error: string, errorKind: string): SyncLoginResult => {
    setRuntime({
      profileId,
      account: getSyncAccount(profileId),
      phase: "error",
      message: error,
      detail: null,
      media: null,
      serverMessage: null,
      error,
      errorDetail: null,
      errorKind,
      fullSyncRequired: false,
      busy: false,
      syncing: false,
      mediaSyncing: false,
    });
    return { ok: false, error, errorKind };
  };
  if (!username || !password) {
    return fail("请输入用户名和密码。", "VALIDATION");
  }
  const mode: SyncConnectionMode = options.mode === "direct" ? "direct" : "relay";
  let relayUrl: string;
  let targetUrl: string;
  if (mode === "direct") {
    // Direct mode only talks to the target sync server; the relay address is
    // not validated (it is kept only for switching back to relay mode later).
    const targetBase = tryNormalizeTargetBase(
      options.targetUrl?.trim() ? options.targetUrl : DEFAULT_TARGET_URL,
    );
    if (!targetBase) {
      return fail("同步服务器地址格式不正确，请输入 http(s) 地址，例如 https://sync.ankiweb.net/ 或 http://localhost:27701/。", "VALIDATION");
    }
    relayUrl = normalizeRelayBase(options.relayUrl?.trim() ? options.relayUrl : DEFAULT_RELAY_URL);
    targetUrl = targetBase + "/";
  } else {
    const endpoints = normalizeSyncEndpoints({
      relayUrl: options.relayUrl?.trim() ? options.relayUrl : DEFAULT_RELAY_URL,
      targetUrl: options.targetUrl?.trim() ? options.targetUrl : DEFAULT_TARGET_URL,
    });
    if ("error" in endpoints) {
      return endpoints.error === "relay"
        ? fail("转发服务器地址格式不正确，请输入形如 http://127.0.0.1:8081/ 的地址（只填协议、主机和端口，不要带路径）。", "VALIDATION")
        : fail("同步服务器地址格式不正确，请输入 http(s) 地址，例如 https://sync.ankiweb.net/ 或 http://localhost:27701/。", "VALIDATION");
    }
    relayUrl = endpoints.relayUrl;
    targetUrl = endpoints.targetUrl;
  }
  const endpoint = buildSyncEndpoint(mode, relayUrl, targetUrl);

  loginInFlight = true;
  setRuntime({
    profileId,
    account: getSyncAccount(profileId),
    phase: "login",
    message: "正在登录同步服务器…",
    detail: null,
    media: null,
    serverMessage: null,
    error: null,
    errorDetail: null,
    errorKind: null,
    fullSyncRequired: false,
    fullSyncPrompt: null,
    fullSyncChoice: null,
    progress: null,
    busy: true,
    syncing: true,
    mediaSyncing: false,
    lastResult: null,
  });

  try {
    // 0) Lightweight relay reachability preflight: distinguish "relay/Cloudflare
    //    cannot reach the target" (e.g. Workers cannot fetch a bare IP) from
    //    "wrong credentials" BEFORE calling SyncLogin (core maps HTTP 403 from
    //    the relay to Auth). Network/CORS failures of the probe fall back to
    //    the normal login path; only explicit relay/edge errors fail here.
    //    Direct mode skips the relay probe: there is no relay in the path and
    //    CORS failures are reported by the core as NETWORK_ERROR (mapped to a
    //    direct-specific hint in errors.ts).
    if (mode !== "direct") {
      const probe = await checkRelayReachability(relayUrl, targetUrl, {
        ...(options.preflightFetch ? { fetchImpl: options.preflightFetch } : {}),
        ...(options.preflightTimeoutMs !== undefined ? { timeoutMs: options.preflightTimeoutMs } : {}),
      });
      if (!probe.ok) throw new RelayUnreachableError(probe.failure);
    }
    const authRes = (await rpc<SyncAuthResponse>(client, "SyncLogin", { username, password, endpoint })) ?? ({} as SyncAuthResponse);
    const hkey = typeof authRes.hkey === "string" ? authRes.hkey.trim() : "";
    if (!hkey) {
      throw new Error("SyncLogin returned an empty hkey");
    }
    if (authRes.endpoint) {
      const patch = resolveEndpointUpdate({ relayUrl, targetUrl }, authRes.endpoint, mode);
      if (patch) {
        if (patch.relayUrl) relayUrl = patch.relayUrl;
        if (patch.targetUrl) targetUrl = patch.targetUrl;
      }
    }
    const existing = getSyncAccount(profileId);
    const sameAccount =
      existing !== null &&
      existing.username === username &&
      connectionModeOf(existing) === mode &&
      existing.relayUrl === relayUrl &&
      existing.targetUrl === targetUrl;
    const account: SyncAccount = {
      username,
      hkey,
      relayUrl,
      targetUrl,
      mode,
      lastSyncAt: sameAccount ? existing.lastSyncAt : null,
      hostNumber: sameAccount ? existing.hostNumber : null,
    };
    const saved = setSyncAccount(account, profileId) ?? account;
    // Remember mode + addresses for the next login / auth-expiry re-login.
    setLastEndpointSettings({ mode, relayUrl, targetUrl });
    setRuntime({
      profileId,
      account: saved,
      phase: "idle",
      message: "登录成功。",
      detail: null,
      media: null,
      serverMessage: null,
      error: null,
      errorDetail: null,
      errorKind: null,
      fullSyncRequired: false,
      fullSyncPrompt: null,
      fullSyncChoice: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: false,
    });
    return { ok: true, account: saved };
  } catch (err) {
    const info = classifySyncError(err, "login", { mode });
    setRuntime({
      profileId,
      account: getSyncAccount(profileId),
      phase: "error",
      message: info.title,
      detail: null,
      media: null,
      serverMessage: null,
      error: info.title,
      errorDetail: info.detail,
      errorKind: info.kind,
      fullSyncRequired: false,
      fullSyncPrompt: null,
      fullSyncChoice: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: false,
    });
    return { ok: false, error: info.title, errorKind: info.kind, errorDetail: info.detail ?? undefined };
  } finally {
    loginInFlight = false;
  }
}

/** Remove the stored credentials for a profile (logout / switch account). */
export function logout(profileId?: string): void {
  if (activeRun) void cancelSync();
  const pid = profileId ?? runtimeState.profileId ?? currentSyncProfileId();
  if (pid) clearSyncAccount(pid);
  if (getSyncOverlayState().kind === "login") {
    pendingActionOptions = null;
    closeSyncOverlay();
  }
  setRuntime({
    profileId: pid ?? runtimeState.profileId,
    account: null,
    phase: "idle",
    message: "已注销同步账户。",
    detail: null,
    media: null,
    serverMessage: null,
    error: null,
    errorDetail: null,
    errorKind: null,
    fullSyncRequired: false,
    fullSyncPrompt: null,
    fullSyncChoice: null,
    progress: null,
    busy: false,
    syncing: false,
    mediaSyncing: false,
    lastResult: null,
  });
}

/* ==========================================================================
 * Full sync / profile reopen
 * ========================================================================== */

/**
 * Reopen the current profile after a full sync (FullUploadOrDownload).
 *
 * The core replaces its collection in place during a full sync; closing and
 * reopening the profile makes the worker flush persisted files and reload the
 * new collection, so the UI's cached decks/cards are guaranteed to come from
 * the new collection. Best-effort: close errors are ignored and reopen is
 * still attempted. Pass a custom `client` only in tests.
 */
export async function afterFullSync(profileId?: string, client?: SyncRpcClient): Promise<void> {
  const target = client ?? defaultSyncClient();
  const pid = profileId ?? getProfileId(target);
  if (!pid) return;
  const closeProfile = target.closeProfile;
  const openProfile = target.openProfile;
  if (typeof closeProfile !== "function" || typeof openProfile !== "function") return;
  let current: string | null = null;
  try {
    current = target.getState?.()?.profileId ?? currentSyncProfileId();
  } catch {
    current = null;
  }
  // The user switched to another profile while syncing: do not disturb it.
  if (current && current !== pid) return;
  try {
    await closeProfile.call(target);
  } catch {
    // Still attempt to reopen.
  }
  await openProfile.call(target, pid);
}

/* ==========================================================================
 * syncNow
 * ========================================================================== */

/**
 * Run a full sync cycle for the current profile's saved account.
 *
 * - Returns { status: "full-sync-required" } when the server requires a full
 *   sync and no `onFullSyncRequired` callback is provided. The caller can call
 *   syncNow({ fullSyncChoice: "upload" | "download" }) to continue.
 * - FULL_DOWNLOAD / FULL_UPLOAD are executed without an extra prompt.
 * - Media sync is best-effort: a media failure/timeout is reported in
 *   result.media and never turns a successful collection sync into an error.
 */
export async function syncNow(options: SyncNowOptions = {}): Promise<SyncResult> {
  if (activeRun) {
    return {
      status: "error",
      error: "已有同步任务正在进行，请稍候。",
      errorKind: "BUSY",
      account: runtimeState.account,
    };
  }
  if (loginInFlight) {
    return { status: "error", error: "正在登录，请稍候。", errorKind: "BUSY", account: runtimeState.account };
  }
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) {
    const error = "尚未打开用户配置，无法同步。";
    const result: SyncResult = { status: "error", error, errorKind: "NO_PROFILE", account: null };
    setRuntime({ phase: "error", message: error, detail: null, media: null, serverMessage: null, error, errorDetail: null, errorKind: "NO_PROFILE", fullSyncRequired: false, busy: false, syncing: false, mediaSyncing: false, lastResult: result });
    return result;
  }
  const storedAccount = getSyncAccount(profileId);
  if (!storedAccount) {
    const error = "尚未登录同步账户，请先登录。";
    const result: SyncResult = { status: "error", error, errorKind: "NOT_LOGGED_IN", account: null };
    setRuntime({ profileId, account: null, phase: "error", message: error, detail: null, media: null, serverMessage: null, error, errorDetail: null, errorKind: "NOT_LOGGED_IN", fullSyncRequired: false, busy: false, syncing: false, mediaSyncing: false, lastResult: result });
    return result;
  }
  let account: SyncAccount = storedAccount;

  const syncMedia = options.syncMedia !== false;
  const reopenAfterFullSync = options.reopenAfterFullSync !== false;
  const source: SyncActionSource = options.source ?? "manual";
  const run: ActiveRun = { profileId, client, cancelled: false, phase: "collection", choiceCancel: null };
  activeRun = run;

  let auth: SyncAuth = buildSyncAuth(account);
  const mode = connectionModeOf(account);
  let hostNumber: number | undefined = account.hostNumber ?? undefined;
  let serverMessage: string | undefined;
  let fullSync = false;
  let reopened = false;
  let mediaOutcome: SyncMediaOutcome = { synced: false, skipped: true };
  const backgroundRun = options.backgroundMedia === true;
  let mediaHandedOff = false;

  setRuntime({
    profileId,
    account,
    phase: "collection",
    message: "正在同步…",
    detail: null,
    media: null,
    serverMessage: null,
    error: null,
    errorDetail: null,
    errorKind: null,
    fullSyncRequired: false,
    fullSyncPrompt: null,
    fullSyncChoice: null,
    progress: null,
    mediaLog: [],
    busy: true,
    syncing: true,
    mediaSyncing: false,
    lastResult: null,
  });
  emitSyncEvent({ type: "started", source });
  emitProgress(options, { phase: "collection", message: "正在同步…" });

  const setPhase = (
    phase: SyncPhase,
    message: string,
    extra: { detail?: string | null; media?: MediaSyncProgress | null; progress?: SyncProgressInfo | null } = {},
  ): void => {
    run.phase = phase;
    const detail = extra.detail ?? null;
    const media = extra.media !== undefined ? extra.media : phase === "media" ? runtimeState.media : null;
    const progress =
      extra.progress !== undefined ? extra.progress : phase === "media" ? runtimeState.progress : null;
    setRuntime({
      profileId,
      account,
      phase,
      message,
      detail,
      media,
      progress,
      fullSyncRequired: phase === "full-choice",
      busy: true,
      syncing: true,
    });
    emitProgress(options, { phase, message, ...(detail ? { detail } : {}), ...(media ? { media } : {}) });
  };

  /** Append one line to the media log (dedupes consecutive identical lines). */
  const logMedia = (text: string): void => {
    const next = appendMediaLog(runtimeState.mediaLog, text);
    if (next !== runtimeState.mediaLog) setRuntime({ mediaLog: next });
  };

  const savePatch = (patch: Partial<SyncAccount>): void => {
    const updated = updateSyncAccount(patch, profileId) ?? normalizeSyncAccount({ ...account, ...patch });
    if (!updated) return;
    account = updated;
    auth = buildSyncAuth(updated);
    setRuntime({ account: updated });
  };

  const applyNewEndpoint = (newEndpoint?: string | null): void => {
    if (!newEndpoint) return;
    const patch = resolveEndpointUpdate(account, newEndpoint, connectionModeOf(account));
    if (patch) savePatch(patch);
  };

  const finishCancelled = (extra: Partial<SyncResult> = {}): SyncResult => {
    const result: SyncResult = {
      status: "cancelled",
      message: "同步已取消。",
      ...(fullSync ? { fullSync: true } : {}),
      account,
      ...extra,
    };
    setRuntime({
      profileId,
      account,
      phase: "cancelled",
      message: "同步已取消。",
      detail: null,
      media: null,
      error: null,
      errorDetail: null,
      errorKind: null,
      fullSyncRequired: false,
      fullSyncPrompt: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: false,
      lastResult: result,
    });
    emitProgress(options, { phase: "cancelled", message: "同步已取消。" });
    emitSyncEvent({ type: "cancelled", source, result });
    return result;
  };

  const finishError = (err: unknown): SyncResult => {
    const info = classifySyncError(err, "sync", { mode: connectionModeOf(account) });
    if (info.interrupted) return finishCancelled();
    let currentAccount: SyncAccount | null = account;
    if (info.auth) {
      // Session expired / credentials rejected: drop the saved hkey and ask for login again.
      clearSyncAccount(profileId);
      currentAccount = null;
    }
    const result: SyncResult = {
      status: "error",
      error: info.title,
      errorKind: info.kind,
      ...(info.auth ? { auth: true } : {}),
      ...(info.detail ? { errorDetail: info.detail } : {}),
      account: currentAccount,
    };
    setRuntime({
      profileId,
      account: currentAccount,
      phase: "error",
      message: info.title,
      detail: null,
      media: null,
      error: info.title,
      errorDetail: info.detail,
      errorKind: info.kind,
      fullSyncRequired: false,
      fullSyncPrompt: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: false,
      lastResult: result,
    });
    emitProgress(options, { phase: "error", message: info.title, ...(info.detail ? { detail: info.detail } : {}) });
    emitSyncEvent({ type: "error", source, result });
    return result;
  };

  const runMedia = async (): Promise<SyncMediaOutcome> => {
    const outcome: SyncMediaOutcome = { synced: false };
    const pollMs = Math.max(10, options.mediaPollIntervalMs ?? 300);
    const timeoutMs = Math.max(100, options.mediaTimeoutMs ?? 120_000);
    setPhase("media", "媒体同步开始…", { media: null });
    logMedia("媒体同步开始…");
    setRuntime({ progress: { text: "媒体同步开始…" } });
    try {
      // On wasm this blocks until the media sync finishes; on desktop-like
      // runtimes it starts a background task and returns immediately.
      await rpc(client, "SyncMedia", auth);
    } catch (err) {
      if (run.cancelled) {
        outcome.cancelled = true;
        outcome.error = "媒体同步已中止。";
        logMedia(outcome.error);
        return outcome;
      }
      const failure = mediaFailureText(err, connectionModeOf(account));
      outcome.error = failure.error;
      outcome.cancelled = failure.interrupted;
      logMedia(outcome.error);
      return outcome;
    }
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (run.cancelled) {
        outcome.cancelled = true;
        outcome.error = "媒体同步已中止。";
        logMedia(outcome.error);
        try {
          await rpc(client, "AbortMediaSync", {});
        } catch {
          // ignore
        }
        return outcome;
      }
      let status: MediaSyncStatusResponse;
      try {
        status = (await rpc<MediaSyncStatusResponse>(client, "MediaSyncStatus", {})) ?? { active: false };
      } catch (err) {
        if (run.cancelled) {
          outcome.cancelled = true;
          outcome.error = "媒体同步已中止。";
          logMedia(outcome.error);
          return outcome;
        }
        const failure = mediaFailureText(err, connectionModeOf(account));
        outcome.error = failure.error;
        outcome.cancelled = failure.interrupted;
        logMedia(outcome.error);
        return outcome;
      }
      const progress = normalizeMediaProgress(status.progress);
      if (progress) {
        outcome.progress = progress;
        logMedia(formatMediaLogProgress(progress));
        setPhase("media", "媒体同步开始…", { media: progress });
        setRuntime({ progress: { text: formatMediaProgressText(progress) } });
      }
      if (!status.active) {
        outcome.synced = true;
        logMedia("媒体同步完成。");
        setRuntime({ progress: null });
        return outcome;
      }
      if (Date.now() >= deadline) {
        outcome.error = "媒体同步超时，已跳过；集合数据已同步。";
        logMedia(outcome.error);
        try {
          await rpc(client, "AbortMediaSync", {});
        } catch {
          // ignore
        }
        return outcome;
      }
      await sleep(pollMs);
    }
  };

  try {
    // 0) Relay reachability preflight. A relay/Cloudflare failure must NOT be
    //    treated as an auth error and must not clear the saved hkey; credentials
    //    are untouched. Probe timeouts fail fast; probe network/CORS errors fall
    //    back to the normal path (which reports genuine network errors).
    //    Direct mode skips the relay probe (no relay in the path; CORS/network
    //    failures are reported by the core and mapped to direct hints).
    if (mode !== "direct") {
      const probe = await checkRelayReachability(account.relayUrl, account.targetUrl, {
        ...(options.preflightFetch ? { fetchImpl: options.preflightFetch } : {}),
        ...(options.preflightTimeoutMs !== undefined ? { timeoutMs: options.preflightTimeoutMs } : {}),
      });
      if (!probe.ok) throw new RelayUnreachableError(probe.failure);
    }

    // 1) Collection sync. sync_media is always false: media sync is started
    //    explicitly below so a collection sync failure can never leave a
    //    background media sync running, and so wasm (blocking XHR) shows a
    //    clear "media" phase.
    let collection: SyncCollectionResponse;
    try {
      collection =
        (await rpc<SyncCollectionResponse>(client, "SyncCollection", { auth, sync_media: false })) ??
        ({} as SyncCollectionResponse);
    } catch (err) {
      return finishError(err);
    }
    applyNewEndpoint(collection.newEndpoint);
    if (typeof collection.hostNumber === "number" && Number.isFinite(collection.hostNumber)) {
      hostNumber = collection.hostNumber;
    }
    if (typeof collection.serverMessage === "string" && collection.serverMessage.trim()) {
      serverMessage = collection.serverMessage;
      setRuntime({ serverMessage });
    }
    let required: SyncRequired = parseRequired(collection.required) ?? "NO_CHANGES";

    // 2) Resolve full-sync requirements.
    const requiredByServer: SyncRequired = required;
    if (required === "FULL_SYNC") {
      let choice: FullSyncChoice;
      if (options.onFullSyncRequired) {
        setRuntime({ fullSyncPrompt: "conflict" });
        setPhase("full-choice", "需要完整同步。");
        choice = await promptFullSync(
          options.onFullSyncRequired,
          { source: "collection", serverMessage, serverMediaUsn: collection.serverMediaUsn },
          run,
          setPhase,
        );
        setRuntime({ fullSyncPrompt: null, fullSyncChoice: choice });
      } else if (options.fullSyncChoice === "upload" || options.fullSyncChoice === "download") {
        choice = options.fullSyncChoice;
        setRuntime({ fullSyncChoice: choice });
      } else {
        const result: SyncResult = {
          status: "full-sync-required",
          fullSync: true,
          ...(serverMessage ? { serverMessage } : {}),
          ...(hostNumber !== undefined ? { hostNumber } : {}),
          account,
        };
        setRuntime({
          profileId,
          account,
          phase: "full-choice",
          message: "需要完整同步。",
          detail: null,
          media: null,
          fullSyncRequired: true,
          fullSyncPrompt: null,
          progress: null,
          busy: false,
          syncing: false,
          mediaSyncing: false,
          lastResult: result,
        });
        emitProgress(options, { phase: "full-choice", message: "需要完整同步。" });
        return result;
      }
      if (run.cancelled || choice === "cancel") {
        return finishCancelled();
      }
      required = choice === "upload" ? "FULL_UPLOAD" : "FULL_DOWNLOAD";
    }

    // 2b) FULL_DOWNLOAD / FULL_UPLOAD confirmations (desktop
    //     sync-confirm-empty-download / sync-confirm-empty-upload). Only asked
    //     when the server itself reported FULL_DOWNLOAD/FULL_UPLOAD (not after
    //     the user already chose upload/download in the conflict dialog), and
    //     only when the caller provides a handler; without one the previous
    //     behaviour (execute directly) is preserved.
    if (requiredByServer === "FULL_DOWNLOAD" || requiredByServer === "FULL_UPLOAD") {
      const mode: "download" | "upload" = required === "FULL_DOWNLOAD" ? "download" : "upload";
      const confirm = mode === "download" ? options.onFullDownloadConfirm : options.onFullUploadConfirm;
      if (confirm) {
        setRuntime({
          fullSyncPrompt: mode === "download" ? "confirm-download" : "confirm-upload",
        });
        setPhase("full-choice", "需要完整同步。");
        const ok = await promptFullConfirm(
          confirm,
          { mode, targetUrl: account.targetUrl, ...(serverMessage ? { serverMessage } : {}) },
          run,
          setPhase,
        );
        setRuntime({ fullSyncPrompt: null, fullSyncChoice: ok && !run.cancelled ? mode : "cancel" });
        if (run.cancelled || !ok) return finishCancelled();
      } else {
        setRuntime({ fullSyncChoice: mode });
      }
    }

    // 3) Execute full sync or finish the normal path, then media + reopen.
    if (required === "FULL_UPLOAD" || required === "FULL_DOWNLOAD") {
      fullSync = true;
      const upload = required === "FULL_UPLOAD";
      setRuntime({ fullSyncPrompt: null });
      setPhase(
        upload ? "full-upload" : "full-download",
        upload ? syncUploadingText(account.targetUrl) : syncDownloadingText(account.targetUrl),
      );
      try {
        // serverUsn is intentionally omitted: the core then skips its own
        // background media sync and media is synced explicitly via SyncMedia.
        await rpc(client, "FullUploadOrDownload", { auth, upload });
      } catch (err) {
        return finishError(err);
      }
      savePatch({ lastSyncAt: Date.now(), ...(hostNumber !== undefined ? { hostNumber } : {}) });
      if (!backgroundRun && syncMedia && !run.cancelled) {
        mediaOutcome = await runMedia();
      }
      if (reopenAfterFullSync) {
        try {
          await afterFullSync(profileId, client);
          reopened = true;
        } catch {
          // Best-effort; the caller's onSynced refresh still runs.
          reopened = false;
        }
      }
    } else {
      // Normal sync completed. Note: core's SyncCollection response always
      // reports required=NO_CHANGES here (it describes what is *still* required
      // after the call, not whether changes were transferred), so a NO_CHANGES
      // response does not mean "nothing changed" — report a plain completion.
      savePatch({ lastSyncAt: Date.now(), ...(hostNumber !== undefined ? { hostNumber } : {}) });
      if (!backgroundRun && syncMedia && !run.cancelled) {
        mediaOutcome = await runMedia();
      }
    }

    // 4) Success.
    const backgroundMedia = backgroundRun && syncMedia && !run.cancelled;
    let message: string;
    if (backgroundMedia) {
      message = "同步完成。";
    } else if (mediaOutcome.error) {
      message = "同步完成；媒体同步未完成。";
    } else {
      message = "同步完成。";
    }
    const result: SyncResult = {
      status: "synced",
      fullSync,
      message,
      ...(serverMessage ? { serverMessage } : {}),
      media: backgroundMedia ? { synced: false, background: true } : mediaOutcome,
      account,
      ...(hostNumber !== undefined ? { hostNumber } : {}),
      ...(reopened ? { reopened: true } : {}),
    };
    setRuntime({
      profileId,
      account,
      phase: "done",
      message,
      detail: null,
      media: backgroundMedia ? null : (mediaOutcome.progress ?? null),
      error: null,
      errorDetail: null,
      errorKind: null,
      fullSyncRequired: false,
      fullSyncPrompt: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: backgroundMedia,
      lastResult: result,
    });
    emitProgress(options, { phase: "done", message });
    emitSyncEvent({ type: "synced", source, result });
    if (backgroundMedia) {
      mediaHandedOff = true;
      void runBackgroundMediaTask({ run, client, auth, options, result });
    }
    return result;
  } catch (err) {
    // Unexpected failure (e.g. a bug or a non-Error rejection).
    return finishError(err);
  } finally {
    if (!mediaHandedOff && activeRun === run) activeRun = null;
  }
}

async function promptFullSync(
  handler: (info: FullSyncRequestInfo) => FullSyncChoice | Promise<FullSyncChoice>,
  info: FullSyncRequestInfo,
  run: ActiveRun,
  setPhase: (phase: SyncPhase, message: string, extra?: { detail?: string | null; media?: MediaSyncProgress | null }) => void,
): Promise<FullSyncChoice> {
  setPhase("full-choice", "需要完整同步。");
  let resolveCancel: (() => void) | null = null;
  const cancellation = new Promise<FullSyncChoice>((resolve) => {
    resolveCancel = () => resolve("cancel");
  });
  run.choiceCancel = () => {
    resolveCancel?.();
  };
  try {
    const choice = await Promise.race([Promise.resolve().then(() => handler(info)), cancellation]);
    if (run.cancelled) return "cancel";
    return choice === "upload" || choice === "download" ? choice : "cancel";
  } catch {
    return "cancel";
  } finally {
    run.choiceCancel = null;
  }
}

/**
 * Ask the user to confirm a FULL_DOWNLOAD / FULL_UPLOAD. Resolves true to
 * proceed, false to cancel (also resolves false when cancelSync() is called
 * while waiting). Mirrors promptFullSync().
 */
async function promptFullConfirm(
  handler: (info: FullSyncConfirmInfo) => boolean | Promise<boolean>,
  info: FullSyncConfirmInfo,
  run: ActiveRun,
  setPhase: (phase: SyncPhase, message: string, extra?: { detail?: string | null; media?: MediaSyncProgress | null; progress?: SyncProgressInfo | null }) => void,
): Promise<boolean> {
  setPhase("full-choice", "需要完整同步。");
  let resolveCancel: (() => void) | null = null;
  const cancellation = new Promise<boolean>((resolve) => {
    resolveCancel = () => resolve(false);
  });
  run.choiceCancel = () => {
    resolveCancel?.();
  };
  try {
    const ok = await Promise.race([Promise.resolve().then(() => handler(info)), cancellation]);
    if (run.cancelled) return false;
    return ok === true;
  } catch {
    return false;
  } finally {
    run.choiceCancel = null;
  }
}

/**
 * Request cancellation of the in-flight sync (AbortSync) or media sync
 * (AbortMediaSync). When the user is deciding on a full sync, this resolves
 * the pending choice as "cancel".
 */
export async function cancelSync(): Promise<void> {
  const run = activeRun;
  if (!run) return;
  run.cancelled = true;
  if (run.choiceCancel) {
    const resolve = run.choiceCancel;
    run.choiceCancel = null;
    // If a global overlay prompt is waiting, resolve it through the overlay so
    // the dialog closes with the cancelled selection.
    if (pendingPromptKind === "conflict") {
      resolveFullSyncChoice("cancel");
    } else if (pendingPromptKind === "confirm-download" || pendingPromptKind === "confirm-upload") {
      resolveFullSyncConfirm(false);
    } else {
      resolve();
    }
    return;
  }
  const isMedia = run.phase === "media";
  setRuntime({ detail: isMedia ? "正在中止媒体同步…" : "正在中止同步…" });
  try {
    if (isMedia) await rpc(run.client, "AbortMediaSync", {});
    else await rpc(run.client, "AbortSync", {});
  } catch {
    // Best-effort: aborts are only meaningful while an RPC is in flight.
  }
}

/* ==========================================================================
 * Global sync action / overlay orchestration
 *
 * syncAction() is the unified entry point for the toolbar / hotkey / menu:
 *   - logged in  -> start sync in the background (no dialog); full-sync
 *                   choices/confirmations are shown by <SyncOverlay/>.
 *   - not logged -> open the 280x203 login dialog (SyncOverlay); after a
 *                   successful login it closes and the sync starts immediately.
 * ========================================================================== */

let pendingActionOptions: SyncActionOptions | null = null;
let pendingChoiceResolve: ((choice: FullSyncChoice) => void) | null = null;
let pendingConfirmResolve: ((ok: boolean) => void) | null = null;
let pendingPromptKind: "conflict" | "confirm-download" | "confirm-upload" | null = null;
let autoOnCloseInstalled = false;
let autoCloseHandled = false;
const autoOpenHandled = new Set<string>();

function overlayTargetUrl(fallback?: string | null): string {
  return fallback ?? runtimeState.account?.targetUrl ?? DEFAULT_TARGET_URL;
}

function requestOverlayFullChoice(info: FullSyncRequestInfo): Promise<FullSyncChoice> {
  const targetUrl = overlayTargetUrl();
  return new Promise<FullSyncChoice>((resolve) => {
    pendingChoiceResolve = resolve;
    pendingConfirmResolve = null;
    pendingPromptKind = "conflict";
    setSyncOverlayState({
      kind: "full-choice",
      targetUrl,
      serverMessage: info.serverMessage ?? null,
      serverMediaUsn: info.serverMediaUsn,
    });
  });
}

function requestOverlayFullConfirm(mode: "download" | "upload", info: FullSyncConfirmInfo): Promise<boolean> {
  const targetUrl = overlayTargetUrl(info.targetUrl);
  return new Promise<boolean>((resolve) => {
    pendingConfirmResolve = resolve;
    pendingChoiceResolve = null;
    pendingPromptKind = mode === "download" ? "confirm-download" : "confirm-upload";
    setSyncOverlayState({
      kind: "full-confirm",
      mode,
      targetUrl,
      serverMessage: info.serverMessage ?? null,
    });
  });
}

/**
 * Resolve the full-sync conflict prompt (called by SyncOverlay buttons, or
 * internally when the sync is cancelled). Closes the overlay.
 */
export function resolveFullSyncChoice(choice: FullSyncChoice): void {
  const resolve = pendingChoiceResolve;
  pendingChoiceResolve = null;
  pendingPromptKind = null;
  const st = getSyncOverlayState();
  if (st.kind === "full-choice" || st.kind === "full-confirm") closeSyncOverlay();
  const normalized: FullSyncChoice = choice === "upload" || choice === "download" ? choice : "cancel";
  resolve?.(normalized);
}

/** Resolve the FULL_DOWNLOAD/FULL_UPLOAD confirmation prompt (true = proceed). */
export function resolveFullSyncConfirm(ok: boolean): void {
  const resolve = pendingConfirmResolve;
  pendingConfirmResolve = null;
  pendingPromptKind = null;
  const st = getSyncOverlayState();
  if (st.kind === "full-confirm" || st.kind === "full-choice") closeSyncOverlay();
  resolve?.(ok === true);
}

/**
 * Dismiss the currently open overlay (Esc / close button): prompt overlays act
 * like clicking cancel/no; the login dialog simply closes.
 */
export function dismissSyncOverlay(): void {
  const st = getSyncOverlayState();
  if (st.kind === "none") return;
  if (st.kind === "full-choice") {
    resolveFullSyncChoice("cancel");
    return;
  }
  if (st.kind === "full-confirm") {
    resolveFullSyncConfirm(false);
    return;
  }
  if (st.kind === "login") {
    pendingActionOptions = null;
  }
  closeSyncOverlay();
}

/** Open the 280x203 login dialog (e.g. from Preferences / explicit entry). */
export function openSyncLoginOverlay(): void {
  const client = defaultSyncClient();
  const profileId = getProfileId(client);
  if (profileId && getSyncAccount(profileId)) {
    void syncAction();
    return;
  }
  pendingActionOptions = null;
  setSyncOverlayState({ kind: "login", reason: "manual" });
}

/** Called by SyncOverlay after the login dialog logs in successfully. */
export async function handleLoginOverlaySuccess(): Promise<void> {
  const options = pendingActionOptions ?? {};
  pendingActionOptions = null;
  if (getSyncOverlayState().kind === "login") closeSyncOverlay();
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client) ?? runtimeState.profileId;
  if (!profileId) return;
  await runGlobalSync({ ...options, client, profileId }, { profileId, client });
}

async function runGlobalSync(
  options: SyncActionOptions,
  ctx: { profileId: string; client: SyncRpcClient },
): Promise<SyncResult | null> {
  const source: SyncActionSource = options.source ?? "toolbar";
  const canPrompt = source === "toolbar" || source === "hotkey" || source === "menu";
  const showOverlayMessages = source !== "manual" && source !== "preferences";
  let promptShown = false;
  let result: SyncResult;
  try {
    result = await syncNow({
      syncMedia: options.syncMedia ?? getSyncPrefs().syncMedia,
      backgroundMedia: options.backgroundMedia ?? true,
      profileId: ctx.profileId,
      client: ctx.client,
      source,
      reopenAfterFullSync: options.reopenAfterFullSync,
      ...(options.preflightFetch ? { preflightFetch: options.preflightFetch } : {}),
      ...(options.preflightTimeoutMs !== undefined ? { preflightTimeoutMs: options.preflightTimeoutMs } : {}),
      onFullSyncRequired: (info) => {
        promptShown = true;
        return requestOverlayFullChoice(info);
      },
      onFullDownloadConfirm: (info) => {
        promptShown = true;
        return requestOverlayFullConfirm("download", info);
      },
      onFullUploadConfirm: (info) => {
        promptShown = true;
        return requestOverlayFullConfirm("upload", info);
      },
    });
  } finally {
    // Never leave a prompt overlay behind after the run ends.
    const st = getSyncOverlayState();
    if (st.kind === "full-choice" || st.kind === "full-confirm") closeSyncOverlay();
    pendingChoiceResolve = null;
    pendingConfirmResolve = null;
    pendingPromptKind = null;
  }
  // Auth error: credentials were cleared; prompt to log in again (except for
  // unattended auto sync, which just leaves the error in the status bar).
  if (result.status === "error" && result.auth && canPrompt && !getSyncAccount(ctx.profileId)) {
    pendingActionOptions = { ...options, client: ctx.client, profileId: ctx.profileId };
    setSyncOverlayState({ kind: "login", reason: "auth-expired" });
  }
  if ((result.status === "synced" || result.status === "no-changes") && showOverlayMessages) {
    if (result.serverMessage && !promptShown) {
      setSyncOverlayState({ kind: "server-message", message: result.serverMessage });
    }
    try {
      await options.onSynced?.({
        fullSync: result.fullSync === true,
        status: result.status,
        ...(result.media ? { mediaSynced: result.media.synced } : {}),
        ...(result.reopened ? { reopened: true } : {}),
      });
    } catch {
      // A failing host callback must not break the sync.
    }
  }
  return result;
}

/**
 * Unified entry point for toolbar / hotkey / menu "同步":
 *   - logged in: starts the sync in the background (returns the result)
 *   - not logged in: opens the login overlay (returns null); after login the
 *     sync starts automatically (see handleLoginOverlaySuccess)
 *   - already syncing: no-op (opens the media log while media is syncing, like
 *     desktop Anki); returns null.
 */
export async function syncAction(options: SyncActionOptions = {}): Promise<SyncResult | null> {
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) {
    const error = "尚未打开用户配置，无法同步。";
    const result: SyncResult = { status: "error", error, errorKind: "NO_PROFILE", account: null };
    setRuntime({
      phase: "error",
      message: error,
      detail: null,
      media: null,
      serverMessage: null,
      error,
      errorDetail: null,
      errorKind: "NO_PROFILE",
      fullSyncRequired: false,
      fullSyncPrompt: null,
      progress: null,
      busy: false,
      syncing: false,
      mediaSyncing: false,
      lastResult: result,
    });
    return result;
  }
  if (activeRun) {
    if (runtimeState.mediaSyncing) openMediaLog();
    return null;
  }
  if (loginInFlight) return null;
  try {
    // Make sure plugin registry/settings media files include the latest local
    // edits before SyncCollection/SyncMedia run.
    await flushMediaSync();
  } catch {
    /* plugin media sync is best-effort */
  }
  refreshSyncAccount(profileId);
  const account = getSyncAccount(profileId);
  if (!account) {
    pendingActionOptions = { ...options, client, profileId };
    setSyncOverlayState({ kind: "login", reason: "manual" });
    return null;
  }
  return await runGlobalSync({ ...options, client, profileId }, { profileId, client });
}

/**
 * Auto-sync on profile open (desktop autoSync / "账户启动和关闭时自动同步").
 * Call once after the main window has opened the profile. Idempotent: runs at
 * most once per profile per page load, and never in popup windows (?popup=1)
 * or when the preference is disabled / not logged in. Also installs the
 * best-effort pagehide/beforeunload auto-sync-on-close listener.
 */
export async function autoSyncOnOpen(
  options: {
    onSynced?: SyncActionOptions["onSynced"];
    client?: SyncRpcClient;
    profileId?: string;
    force?: boolean;
  } = {},
): Promise<void> {
  installAutoSyncOnClose();
  if (typeof location !== "undefined") {
    try {
      if (new URLSearchParams(location.search).get("popup") === "1") return;
    } catch {
      // ignore malformed location
    }
  }
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) return;
  if (!options.force) {
    if (autoOpenHandled.has(profileId)) return;
    autoOpenHandled.add(profileId);
  }
  const prefs = getSyncPrefs();
  if (!prefs.autoOnOpen) return;
  const account = getSyncAccount(profileId);
  if (!account) return;
  if (activeRun || loginInFlight) return;
  await runGlobalSync(
    {
      source: "auto",
      syncMedia: prefs.syncMedia,
      profileId,
      client,
      onSynced: options.onSynced,
    },
    { profileId, client },
  );
}

/**
 * Best-effort auto-sync before close/refresh (desktop autoSync close half).
 * Never shows dialogs: full-sync / confirmations are cancelled silently. On a
 * real page unload the async RPC may not finish, so web-shell may call this
 * before a graceful close; installAutoSyncOnClose() also wires pagehide.
 */
export async function autoSyncOnClose(
  options: { client?: SyncRpcClient; profileId?: string } = {},
): Promise<void> {
  if (typeof location !== "undefined") {
    try {
      if (new URLSearchParams(location.search).get("popup") === "1") return;
    } catch {
      // ignore
    }
  }
  const prefs = getSyncPrefs();
  if (!prefs.autoOnClose) return;
  if (activeRun || loginInFlight) return;
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) return;
  const account = getSyncAccount(profileId);
  if (!account) return;
  await syncNow({
    syncMedia: prefs.syncMedia,
    profileId,
    client,
    source: "auto",
    onFullSyncRequired: () => "cancel",
    onFullDownloadConfirm: () => false,
    onFullUploadConfirm: () => false,
  });
}

/** Install the pagehide/beforeunload best-effort auto-sync-on-close handler. */
export function installAutoSyncOnClose(): void {
  if (autoOnCloseInstalled) return;
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  autoOnCloseInstalled = true;
  const handler = () => {
    if (autoCloseHandled) return;
    autoCloseHandled = true;
    void autoSyncOnClose();
  };
  window.addEventListener("pagehide", handler);
  window.addEventListener("beforeunload", handler);
}

/** Open the media sync log dialog (desktop sync-media-log-button / MediaSyncDialog). */
export function openMediaLog(): void {
  setSyncOverlayState({ kind: "media-log" });
}

/** Close the media sync log dialog (if open). */
export function closeMediaLog(): void {
  if (getSyncOverlayState().kind === "media-log") closeSyncOverlay();
}

/* ==========================================================================
 * Status / toolbar helpers
 * ========================================================================== */

/**
 * Optional network status check (SyncStatus). Updates the saved target if the
 * server reports a newEndpoint. Swallows nothing: errors are returned.
 */
export async function checkSyncStatus(options: SyncStatusCheckOptions = {}): Promise<SyncStatusCheckResult> {
  const client = options.client ?? defaultSyncClient();
  const profileId = options.profileId ?? getProfileId(client);
  if (!profileId) {
    return { ok: false, error: "尚未打开用户配置。", errorKind: "NO_PROFILE", account: null };
  }
  const account = getSyncAccount(profileId);
  if (!account) {
    return { ok: false, error: "尚未登录同步账户。", errorKind: "NOT_LOGGED_IN", account: null };
  }
  try {
    const res = (await rpc<SyncStatusResponse>(client, "SyncStatus", buildSyncAuth(account))) ?? ({} as SyncStatusResponse);
    let current = account;
    if (res.newEndpoint) {
      const patch = resolveEndpointUpdate(account, res.newEndpoint, connectionModeOf(account));
      if (patch) {
        current = updateSyncAccount(patch, profileId) ?? normalizeSyncAccount({ ...account, ...patch }) ?? account;
        setRuntime({ account: current });
      }
    }
    const parsed = parseRequired(res.required);
    const required: "NO_CHANGES" | "NORMAL_SYNC" | "FULL_SYNC" =
      parsed === "FULL_SYNC" || parsed === "FULL_DOWNLOAD" || parsed === "FULL_UPLOAD"
        ? "FULL_SYNC"
        : parsed === "NORMAL_SYNC"
          ? "NORMAL_SYNC"
          : "NO_CHANGES";
    return { ok: true, required, account: current };
  } catch (err) {
    const info = classifySyncError(err, "sync", { mode: connectionModeOf(account) });
    if (info.auth) {
      clearSyncAccount(profileId);
      setRuntime({ account: null });
    }
    return {
      ok: false,
      error: info.title,
      errorKind: info.kind,
      errorDetail: info.detail ?? undefined,
      account: info.auth ? null : account,
    };
  }
}

/**
 * Map the runtime store + stored account onto the main window's toolbar
 * SyncState shape ({ status, message?, account? }). Useful for
 * store.refreshSync(): `const sync = toToolbarSyncState()`.
 */
export function getToolbarSyncState(profileId?: string | null): ToolbarSyncState {
  const pid = profileId ?? runtimeState.profileId ?? currentSyncProfileId();
  const stored = getSyncAccount(pid ?? undefined);
  const sameProfile = runtimeState.profileId === pid || pid === null;
  const account = stored ?? (sameProfile ? runtimeState.account : null);
  const accountName = account?.username;
  if (sameProfile && (runtimeState.syncing || runtimeState.mediaSyncing)) {
    return { status: "syncing", ...(accountName ? { account: accountName } : {}) };
  }
  if (sameProfile && runtimeState.phase === "error") {
    return {
      status: "error",
      ...(accountName ? { account: accountName } : {}),
      ...(runtimeState.error ? { message: runtimeState.error } : {}),
    };
  }
  if (sameProfile && runtimeState.fullSyncRequired) {
    return { status: "full", ...(accountName ? { account: accountName } : {}) };
  }
  if (!account) return { status: "idle" };
  return { status: "idle", ...(accountName ? { account: accountName } : {}) };
}
