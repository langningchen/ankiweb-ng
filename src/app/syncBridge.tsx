import { useEffect } from "react";
import {
    autoSyncOnClose,
    autoSyncOnOpen,
    subscribeSyncEvents,
    syncAction,
    SyncOverlay,
} from "@/features/sync";
import { emitPluginEvent } from "@/features/plugins";
import { useAppStore } from "./store";

/**
 * Shell-side wiring of the sync feature module (sync-ui public API):
 *  - triggerSync(): unified entry for the toolbar 同步 button and Y hotkey.
 *  - <SyncOverlay/>: mounted once at the App root (login / full-sync prompts /
 *    server message / media log dialogs).
 *  - useSyncRefreshBridge(): refresh collection data after every sync.
 *  - useSyncAutoBridge()/triggerAutoSyncOnClose(): auto sync on open/close for
 *    the main window only (sync-ui also guards ?popup=1 itself).
 */

export function triggerSync(): void {
    void syncAction();
}

export function SyncOverlayHost() {
    return <SyncOverlay />;
}

/** Refresh deck/count/overview data whenever a sync finishes. */
export function useSyncRefreshBridge(): void {
    useEffect(() => {
        return subscribeSyncEvents((event) => {
            try {
                emitPluginEvent("sync:finished", event);
            } catch {
                /* ignore plugin errors */
            }
            if (event && event.type === "synced") {
                void useAppStore.getState().refreshAll();
            }
        });
    }, []);
}

/** Main-window only: autoSyncOnOpen() once after the profile is ready. */
export function useSyncAutoBridge(standalone: boolean): void {
    useEffect(() => {
        if (standalone) return;
        void autoSyncOnOpen().catch(() => undefined);
    }, [standalone]);
}

/** Best-effort autoSyncOnClose() before the main window unloads (never in popups). */
export function triggerAutoSyncOnClose(): void {
    void autoSyncOnClose().catch(() => undefined);
}
