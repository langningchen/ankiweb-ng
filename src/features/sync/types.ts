/**
 * Shared types for the sync feature (account storage, RPC contract, runtime state).
 * Proto source of truth: core/proto/anki/sync.proto.
 */

/** RPC service name used for all sync calls (see src/core/proto/services.generated.ts). */
export const SYNC_SERVICE = "SyncService";

/**
 * Account persisted per profile in localStorage under `ankiweb-ng.sync.<profileId>`.
 *
 * The core never sees relayUrl/targetUrl directly: it is given a derived relay
 * endpoint `<relayUrl>t/<base64url(targetBase)>/` (see endpoint.ts).
 */
/**
 * How the client reaches the target sync server:
 *  - "relay":  via the configured relay/Worker endpoint (<relay>/t/<b64(target)>/).
 *  - "direct": the browser talks to the target sync server itself (advanced;
 *              requires target CORS/preflight support or a browser extension /
 *              local HTTP page environment).
 */
export type SyncConnectionMode = "relay" | "direct";

/** Last used connection settings (remembered across logout / auth expiry). */
export interface SyncEndpointSettings {
  mode: SyncConnectionMode;
  relayUrl: string;
  targetUrl: string;
}

export interface SyncAccount {
  username: string;
  /** Session key returned by SyncLogin. Treated as a secret. */
  hkey: string;
  /** Relay server base URL with a trailing slash, e.g. http://127.0.0.1:8081/ */
  relayUrl: string;
  /** Target sync server base URL with a trailing slash, e.g. https://sync.ankiweb.net/ */
  targetUrl: string;
  /**
   * Connection mode. Normalized accounts always carry this; accounts stored by
   * older versions have no `mode` and are treated as "relay".
   */
  mode?: SyncConnectionMode;
  /** Epoch milliseconds of the last successful sync; null if never synced. */
  lastSyncAt: number | null;
  hostNumber: number | null;
}

/** SyncAuth protobuf message (request side). */
export interface SyncAuth {
  hkey: string;
  endpoint?: string;
  ioTimeoutSecs?: number;
}

/** SyncAuth protobuf message (SyncLogin response). */
export interface SyncAuthResponse {
  hkey: string;
  endpoint?: string;
  ioTimeoutSecs?: number;
}

export type SyncRequired =
  | "NO_CHANGES"
  | "NORMAL_SYNC"
  | "FULL_SYNC"
  | "FULL_DOWNLOAD"
  | "FULL_UPLOAD";

export interface SyncStatusResponse {
  required: SyncRequired;
  newEndpoint?: string;
}

export interface SyncCollectionResponse {
  hostNumber?: number;
  serverMessage?: string;
  required: SyncRequired;
  newEndpoint?: string;
  serverMediaUsn?: number;
}

export interface MediaSyncProgress {
  checked: string;
  added: string;
  removed: string;
}

export interface MediaSyncStatusResponse {
  active: boolean;
  progress?: MediaSyncProgress;
}

/**
 * Subset of the Anki client (`anki`) used by the sync controller. Injecting a
 * fake client in tests/preview keeps the controller independent from wasm.
 */
export interface SyncRpcClient {
  rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T>;
  getState?(): { profileId?: string | null };
  closeProfile?(): Promise<void>;
  openProfile?(id?: string): Promise<unknown>;
}

export type SyncPhase =
  | "idle"
  | "login"
  | "checking"
  | "collection"
  | "full-choice"
  | "full-upload"
  | "full-download"
  | "media"
  | "done"
  | "error"
  | "cancelled";

export interface SyncProgress {
  phase: SyncPhase;
  message: string;
  detail?: string;
  media?: MediaSyncProgress;
}

/** Live progress shown in the status bar / overlay while syncing. */
export interface SyncProgressInfo {
  /** Localized progress line, e.g. "已检查：3；已新增：1↑ 0↓；已删除：0↑ 1↓". */
  text?: string;
  /** Full-sync transferred bytes (only when the transport exposes progress). */
  transferred?: number;
  /** Full-sync total bytes (only when the transport exposes progress). */
  total?: number;
  /** 0..100 when determinable. */
  percent?: number;
}

/** Relay failure info attached to RelayUnreachableError (see preflight.ts). */
export interface RelayFailureLike {
  code: string;
  status: number;
  title: string;
  detail: string;
  origin?: string;
  error?: string;
  hint?: string;
}

/** One line in the media log dialog (mirrors desktop MediaSyncDialog). */
export interface MediaLogEntry {
  /** Local wall-clock time "HH:MM:SS". */
  time: string;
  /** Already localized log text. */
  text: string;
}

export type FullSyncChoice = "upload" | "download" | "cancel";

export interface FullSyncRequestInfo {
  source: "collection";
  serverMessage?: string;
  serverMediaUsn?: number;
}

/** Info passed when the server asks to confirm FULL_DOWNLOAD/FULL_UPLOAD. */
export interface FullSyncConfirmInfo {
  mode: "download" | "upload";
  targetUrl: string;
  serverMessage?: string;
}

export interface SyncMediaOutcome {
  /** Media sync finished normally. */
  synced: boolean;
  /** Media sync was handed off to run in the background after the collection sync. */
  background?: boolean;
  /** Media sync was disabled for this run. */
  skipped?: boolean;
  /** Cancelled by the user; collection sync still succeeded. */
  cancelled?: boolean;
  /** Friendly Chinese warning when media sync failed or timed out. */
  error?: string;
  progress?: MediaSyncProgress;
}

export interface SyncResult {
  status: "synced" | "no-changes" | "full-sync-required" | "cancelled" | "error";
  /** True when a FullUploadOrDownload ran (successfully or not for cancelled/error after it). */
  fullSync?: boolean;
  serverMessage?: string;
  /** Friendly Chinese status message (defined for synced/no-changes/cancelled). */
  message?: string;
  /** Friendly Chinese error message. */
  error?: string;
  errorKind?: string;
  /** True when the failure was an authentication error (saved hkey was cleared). */
  auth?: boolean;
  errorDetail?: string;
  media?: SyncMediaOutcome;
  account?: SyncAccount | null;
  hostNumber?: number;
  /** Whether afterFullSync() (profile reopen) ran after a full sync. */
  reopened?: boolean;
}

export interface SyncNowOptions {
  /** Sync media after the collection sync (default true). */
  syncMedia?: boolean;
  /**
   * Run media sync detached in the background after the collection sync
   * (original Anki flow: the collection progress closes, the toolbar spinner
   * keeps spinning and the media log tracks progress). Default false: await
   * media sync as part of the returned SyncResult.
   */
  backgroundMedia?: boolean;
  onProgress?: (progress: SyncProgress) => void;
  /**
   * Called when the server requires a full sync and the user must choose.
   * When omitted, syncNow() returns { status: "full-sync-required" } and the
   * caller may retry with `fullSyncChoice` set.
   */
  onFullSyncRequired?: (info: FullSyncRequestInfo) => FullSyncChoice | Promise<FullSyncChoice>;
  /**
   * Called before FULL_UPLOAD is executed (empty remote collection). Return
   * false to cancel without touching local/remote data. When omitted,
   * FULL_UPLOAD runs without a confirmation step (previous behaviour).
   */
  onFullUploadConfirm?: (info: FullSyncConfirmInfo) => boolean | Promise<boolean>;
  /**
   * Called before FULL_DOWNLOAD is executed (empty local collection). Return
   * false to cancel without touching local/remote data. When omitted,
   * FULL_DOWNLOAD runs without a confirmation step (previous behaviour).
   */
  onFullDownloadConfirm?: (info: FullSyncConfirmInfo) => boolean | Promise<boolean>;
  /** Shortcut for programmatic callers; ignored when onFullSyncRequired is set. */
  fullSyncChoice?: "upload" | "download";
  /** Origin of this sync run (used for events and auth-error handling). Default "manual". */
  source?: SyncActionSource;
  /** Override the relay reachability probe fetch (tests only). */
  preflightFetch?: typeof fetch;
  /** Override the relay reachability probe timeout in ms (default 6000; tests only). */
  preflightTimeoutMs?: number;
  profileId?: string;
  client?: SyncRpcClient;
  /** Poll interval for MediaSyncStatus (ms). Default 300. */
  mediaPollIntervalMs?: number;
  /** Max time to wait for media sync to finish (ms). Default 120000. */
  mediaTimeoutMs?: number;
  /** Reopen the profile after a full sync (default true). */
  reopenAfterFullSync?: boolean;
}

export interface SyncLoginOptions {
  username: string;
  password: string;
  /**
   * Connection mode; defaults to "relay". "direct" talks to the target sync
   * server directly (skips the relay preflight).
   */
  mode?: SyncConnectionMode;
  /** Override the relay reachability probe fetch (tests only). */
  preflightFetch?: typeof fetch;
  /** Override the relay reachability probe timeout in ms (default 6000; tests only). */
  preflightTimeoutMs?: number;
  /** Relay server address; defaults to http://127.0.0.1:8081/ */
  relayUrl?: string;
  /** Target sync server address; defaults to https://sync.ankiweb.net/ */
  targetUrl?: string;
  profileId?: string;
  client?: SyncRpcClient;
}

export interface SyncLoginResult {
  ok: boolean;
  account?: SyncAccount;
  error?: string;
  errorKind?: string;
  errorDetail?: string;
}

export interface SyncRuntimeState {
  profileId: string | null;
  account: SyncAccount | null;
  phase: SyncPhase;
  message: string;
  detail: string | null;
  media: MediaSyncProgress | null;
  serverMessage: string | null;
  /** Friendly error shown in the dialog's sync-error box. */
  error: string | null;
  errorDetail: string | null;
  errorKind: string | null;
  fullSyncRequired: boolean;
  /** Pending full-sync dialog kind while waiting for the user; null otherwise. */
  fullSyncPrompt: "conflict" | "confirm-download" | "confirm-upload" | null;
  /** Last full-sync choice made by the user in the current/last run. */
  fullSyncChoice: FullSyncChoice | null;
  /** Progress info for the status bar (media counts; full-sync bytes when known). */
  progress: SyncProgressInfo | null;
  /** Recent media sync log lines (oldest first, max 100). */
  mediaLog: MediaLogEntry[];
  /** Login or sync in flight. */
  busy: boolean;
  /** Sync in flight (toolbar spinner). */
  syncing: boolean;
  /**
   * Background media sync in flight after the collection sync completed
   * (desktop Anki MediaSyncer: toolbar spinner + media log; main window stays
   * interactive, the centered sync modal is closed).
   */
  mediaSyncing: boolean;
  lastResult: SyncResult | null;
}

export interface SyncStatusCheckResult {
  ok: boolean;
  required?: "NO_CHANGES" | "NORMAL_SYNC" | "FULL_SYNC";
  account?: SyncAccount | null;
  error?: string;
  errorKind?: string;
  errorDetail?: string;
}

export interface SyncStatusCheckOptions {
  profileId?: string;
  client?: SyncRpcClient;
}

/** Minimal shape matching the app's toolbar SyncState (src/app/backend.ts). */
export interface ToolbarSyncState {
  status: "idle" | "normal" | "full" | "syncing" | "error";
  message?: string;
  account?: string;
}

/** Info passed to SyncDialog's onSynced callback after a successful sync. */
export interface SyncSyncedInfo {
  fullSync: boolean;
  status: "synced" | "no-changes";
  mediaSynced?: boolean;
  /** True when the profile was closed and reopened after a full sync. */
  reopened?: boolean;
}

/** Origin of a sync run (toolbar/hotkey/menu/auto/manual/preferences). */
export type SyncActionSource = "toolbar" | "hotkey" | "menu" | "auto" | "manual" | "preferences";

/** Options for the unified sync entry point syncAction(). */
export interface SyncActionOptions {
  /** Who triggered the sync (affects auth-error handling and events). Default "toolbar". */
  source?: SyncActionSource;
  /** Override the media-sync preference for this run (default: getSyncPrefs().syncMedia). */
  syncMedia?: boolean;
  /** Run media sync in the background after collection sync (default true). */
  backgroundMedia?: boolean;
  profileId?: string;
  client?: SyncRpcClient;
  /** Called after a successful sync (synced/no-changes) — refresh decks/overview here. */
  onSynced?: (info: SyncSyncedInfo) => void | Promise<void>;
  /** Reopen the profile after a full sync (default true). */
  reopenAfterFullSync?: boolean;
  /** Override the relay reachability probe fetch (tests only). */
  preflightFetch?: typeof fetch;
  /** Override the relay reachability probe timeout in ms (default 6000; tests only). */
  preflightTimeoutMs?: number;
}

/** Global sync lifecycle events (for host refresh / notifications). */
export type SyncEvent =
  | { type: "started"; source: SyncActionSource }
  | { type: "synced"; source: SyncActionSource; result: SyncResult }
  | { type: "error"; source: SyncActionSource; result: SyncResult }
  | { type: "cancelled"; source: SyncActionSource; result: SyncResult };

export type SyncEventListener = (event: SyncEvent) => void;
