import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/app/store";
import { cancelSync, useSyncOverlayState, useSyncRuntime } from "@/features/sync";
import { zhCN } from "@/locales";
import { cn } from "@/ui";
import "@/features/sync/sync.css";

/** How long the completion / failure notice stays on screen (Qt tooltip: 3s). */
const NOTICE_MS = 3000;

/**
 * Main-window sync progress, centred like desktop Anki's application-modal
 * progress dialog (aqt/progress.py). While syncing, the layer dims the window,
 * blocks all interaction (MainWindow marks its regions inert) and shows the
 * current stage, an indeterminate bar and an Abort button wired to
 * cancelSync(). After a run finishes the completion or failure notice stays
 * centred for a few seconds, then hides. The node remains mounted in idle so
 * `data-status` / `data-phase` transitions stay observable.
 */
export function SyncStatusIndicator({ className }: { className?: string }) {
    const sync = useAppStore((s) => s.sync);
    const runtime = useSyncRuntime();
    const overlay = useSyncOverlayState();
    const syncing = runtime.syncing;
    const phase = runtime.phase;
    const overlayOpen = overlay.kind !== "none";
    // Login and full-sync choice/confirmation are their own modal dialogs; the
    // centred progress card must not sit behind them (they overlap the login
    // window and other prompts). Background media sync has its own spinner /
    // media log and never blocks the main window.
    const blocking = syncing && !overlayOpen && phase !== "login" && phase !== "full-choice";
    const mediaProgress = phase === "media" ? runtime.progress?.text ?? null : null;
    const layerRef = useRef<HTMLDivElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);
    const [doneVisible, setDoneVisible] = useState(false);

    useEffect(() => {
        if (syncing || phase !== "done" || !runtime.message) {
            setDoneVisible(false);
            return;
        }
        setDoneVisible(true);
        const timer = window.setTimeout(() => setDoneVisible(false), NOTICE_MS);
        return () => window.clearTimeout(timer);
    }, [syncing, phase, runtime.message]);

    // Move keyboard focus into the modal progress layer as soon as sync starts;
    // the main-window regions become inert so no underlying control can run.
    // When the run ends, return focus to the control that had it before sync.
    useEffect(() => {
        if (!blocking) return;
        previousFocusRef.current =
            document.activeElement instanceof HTMLElement && document.activeElement !== document.body
                ? document.activeElement
                : null;
        layerRef.current?.focus({ preventScroll: true });
        return () => {
            const layer = layerRef.current;
            const previous = previousFocusRef.current;
            const active = document.activeElement;
            // Don't steal focus from a dialog (full-sync prompt, etc.) opened meanwhile.
            if (
                previous &&
                previous.isConnected &&
                !(previous instanceof HTMLButtonElement && previous.disabled) &&
                (!active || active === document.body || active === layer) &&
                document.querySelector(".ui-dialog-layer") === null
            ) {
                previous.focus({ preventScroll: true });
            }
            previousFocusRef.current = null;
        };
    }, [blocking]);

    const storeLabel =
        sync.status === "syncing"
            ? zhCN.sync.syncing
            : sync.status === "normal"
              ? zhCN.sync.syncRequired
              : sync.status === "full"
                ? zhCN.sync.fullSyncRequired
                : sync.status === "error"
                  ? "同步失败"
                  : zhCN.sync.synced;

    let label: string;
    if (syncing) {
        // Phase/detail text (e.g. "正在同步…", "正在上传到 AnkiWeb…",
        // "正在中止同步…"); media phases also show the core progress counts.
        label = runtime.detail ?? mediaProgress ?? (runtime.message || "正在同步…");
    } else if (phase === "done" && runtime.message) {
        label = runtime.message;
    } else if (phase === "error" && runtime.error) {
        label = "同步失败";
    } else {
        label = storeLabel;
    }

    const title = syncing
        ? runtime.detail ?? mediaProgress ?? (runtime.message || label)
        : phase === "error" && runtime.error
          ? runtime.error
          : phase === "done" && runtime.message
            ? runtime.message
            : sync.message ?? label;

    const showError = !syncing && !overlayOpen && phase === "error";
    const showDone = !syncing && !overlayOpen && phase === "done" && doneVisible;
    const notice = showError || showDone;
    const active = blocking || notice;
    const phaseAttr = phase === "idle" ? undefined : phase;

    return (
        <div
            ref={layerRef}
            className={cn(
                "sync-status-layer",
                blocking && "is-blocking",
                notice && "is-notice",
                !active && "is-idle",
            )}
            data-testid="sync-status-layer"
            role={blocking ? "dialog" : undefined}
            aria-modal={blocking ? true : undefined}
            aria-label={blocking ? zhCN.actions.sync : undefined}
            aria-hidden={!active || undefined}
            tabIndex={blocking ? -1 : undefined}
        >
            <div className="sync-status-backdrop" aria-hidden="true" />
            <div
                className={cn("status-text", "sync-indicator", `is-${sync.status}`, className, syncing && "is-modal")}
                data-testid="sync-status"
                data-status={sync.status}
                data-phase={phaseAttr}
                data-media-syncing={runtime.mediaSyncing ? "1" : undefined}
                role="status"
                aria-live="polite"
                aria-busy={blocking || undefined}
                title={title}
            >
                <span className="status-text__dot" aria-hidden="true" />
                <span className="status-text__label">{label}</span>
                {blocking ? (
                    <span
                        className="sync-indicator__bar"
                        data-testid="sync-progress-bar"
                        role="progressbar"
                        aria-label="同步进度"
                    >
                        <span aria-hidden="true" />
                    </span>
                ) : null}
                {blocking ? (
                    <button
                        type="button"
                        className="sync-indicator__abort"
                        data-testid="sync-abort"
                        onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void cancelSync();
                        }}
                    >
                        中止
                    </button>
                ) : null}
            </div>
        </div>
    );
}
