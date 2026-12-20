/**
 * Global sync overlay store.
 *
 * The sync flow no longer depends on SyncDialog being mounted: toolbar/hotkey
 * sync is driven by the controller, and <SyncOverlay/> (mounted once at the App
 * root) renders the transient dialogs:
 *   - login:          280x203 "需要账号" dialog (via SyncDialog login view)
 *   - full-choice:    FULL_SYNC conflict dialog (upload / download / cancel)
 *   - full-confirm:   FULL_DOWNLOAD / FULL_UPLOAD confirmation (yes / no)
 *   - server-message: server_message rich-text dialog
 *   - media-log:      media sync log dialog (openMediaLog())
 */
export type SyncOverlayState =
  | { kind: "none" }
  | { kind: "login"; reason?: "manual" | "auth-expired" }
  | {
      kind: "full-choice";
      targetUrl: string;
      serverMessage?: string | null;
      serverMediaUsn?: number;
    }
  | {
      kind: "full-confirm";
      mode: "download" | "upload";
      targetUrl: string;
      serverMessage?: string | null;
    }
  | { kind: "server-message"; message: string }
  | { kind: "media-log" };

const INITIAL: SyncOverlayState = { kind: "none" };

let overlayState: SyncOverlayState = INITIAL;
const overlayListeners = new Set<() => void>();

function emitOverlay(): void {
  for (const listener of [...overlayListeners]) {
    try {
      listener();
    } catch {
      // Ignore listener errors.
    }
  }
}

/** Current overlay state. */
export function getSyncOverlayState(): SyncOverlayState {
  return overlayState;
}

/** Replace the overlay state. */
export function setSyncOverlayState(next: SyncOverlayState): void {
  overlayState = next;
  emitOverlay();
}

/** Subscribe to overlay state changes. */
export function subscribeSyncOverlay(listener: () => void): () => void {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}

/** Close any overlay (without resolving an underlying prompt — controller does that). */
export function closeSyncOverlay(): void {
  if (overlayState.kind !== "none") setSyncOverlayState(INITIAL);
}

/** True when an overlay dialog is currently open. */
export function isSyncOverlayOpen(): boolean {
  return overlayState.kind !== "none";
}
