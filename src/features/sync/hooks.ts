import { useSyncExternalStore } from "react";
import { getSyncRuntimeState, subscribeSyncRuntime } from "./controller.ts";
import {
  getSyncOverlayState,
  subscribeSyncOverlay,
  type SyncOverlayState,
} from "./overlay-store.ts";
import { getSyncPrefs, subscribeSyncPrefs, type AutoSyncPrefs, type SyncPrefs } from "./prefs.ts";
import type { SyncRuntimeState } from "./types.ts";

/** Subscribe a React component to the sync runtime store. */
export function useSyncRuntime(): SyncRuntimeState {
  return useSyncExternalStore(subscribeSyncRuntime, getSyncRuntimeState, getSyncRuntimeState);
}

/** Subscribe a React component to the global sync overlay state. */
export function useSyncOverlayState(): SyncOverlayState {
  return useSyncExternalStore(subscribeSyncOverlay, getSyncOverlayState, getSyncOverlayState);
}

/**
 * Subscribe a React component to the sync preferences (auto-sync, media).
 * getSyncPrefs() returns a stable frozen snapshot, so this is loop-safe.
 */
export function useSyncPrefs(): SyncPrefs {
  return useSyncExternalStore(subscribeSyncPrefs, getSyncPrefs, getSyncPrefs);
}

/** Auto-sync preferences only ({ autoOnOpen, autoOnClose }). */
export function useAutoSyncPrefs(): AutoSyncPrefs {
  const prefs = useSyncPrefs();
  return { autoOnOpen: prefs.autoOnOpen, autoOnClose: prefs.autoOnClose };
}
