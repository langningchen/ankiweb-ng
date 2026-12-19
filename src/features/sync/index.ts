export { SyncDialog } from "./SyncDialog";
export type { SyncDialogProps } from "./SyncDialog";
export { default as SyncDialogDefault } from "./SyncDialog";

export {
  DIRECT_ALTERNATIVE_HINT,
  DIRECT_PROBE_TIMEOUT_MS,
  RELAY_PREFLIGHT_TIMEOUT_MS,
  RelayUnreachableError,
  checkRelayReachability,
  isMixedContentRisk,
  probeDirectTarget,
  relayProbeUrl,
} from "./preflight";
export type {
  DirectProbeKind,
  DirectProbeResult,
  RelayFailureInfo,
  RelayPreflightFailure,
  RelayPreflightOptions,
  RelayPreflightResult,
} from "./preflight";
export { SyncOverlay } from "./SyncOverlay";
export type { SyncOverlayProps } from "./SyncOverlay";
export { RichTextView } from "./rich-text";
export type { RichTextViewProps } from "./rich-text";

export {
  DEFAULT_RELAY_URL,
  DEFAULT_TARGET_URL,
  base64UrlEncode,
  base64UrlDecode,
  buildDirectEndpoint,
  buildRelayEndpoint,
  buildSyncEndpoint,
  connectionModeOf,
  normalizeRelayBase,
  normalizeTargetBase,
  parseRelayEndpoint,
  resolveEndpointUpdate,
  targetBaseOf,
  tryNormalizeRelayBase,
  tryNormalizeTargetBase,
} from "./endpoint";
export type { EndpointUpdate, RelayEndpointInfo } from "./endpoint";

export {
  LAST_ENDPOINT_STORAGE_KEY,
  SYNC_STORAGE_PREFIX,
  buildSyncAuth,
  clearSyncAccount,
  getLastEndpointSettings,
  getSyncAccount,
  getSyncAuth,
  normalizeSyncAccount,
  normalizeSyncEndpoints,
  setLastEndpointSettings,
  setSyncAccount,
  syncStorageKey,
  updateSyncAccount,
} from "./account";

export {
  afterFullSync,
  autoSyncOnClose,
  autoSyncOnOpen,
  cancelSync,
  checkSyncStatus,
  clearSyncError,
  closeMediaLog,
  dismissSyncOverlay,
  getSyncRuntimeState,
  getToolbarSyncState,
  handleLoginOverlaySuccess,
  installAutoSyncOnClose,
  login,
  logout,
  openMediaLog,
  openSyncLoginOverlay,
  refreshSyncAccount,
  resolveFullSyncChoice,
  resolveFullSyncConfirm,
  subscribeSyncEvents,
  subscribeSyncRuntime,
  syncAction,
  syncNow,
} from "./controller";

export {
  closeSyncOverlay,
  getSyncOverlayState,
  isSyncOverlayOpen,
  setSyncOverlayState,
  subscribeSyncOverlay,
} from "./overlay-store";
export type { SyncOverlayState } from "./overlay-store";

export {
  DEFAULT_SYNC_PREFS,
  SYNC_PREF_KEYS,
  getAutoSyncPrefs,
  getSyncPrefs,
  refreshSyncPrefs,
  setAutoSyncPrefs,
  setSyncPrefs,
  subscribeSyncPrefs,
} from "./prefs";
export type { AutoSyncPrefs, SyncPrefs } from "./prefs";

export { useAutoSyncPrefs, useSyncOverlayState, useSyncPrefs, useSyncRuntime } from "./hooks";
export { formatSyncTime, formatMediaLogProgress, formatMediaProgressText } from "./format";
export * from "./types";