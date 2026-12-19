import type { ReactNode } from "react";
import { useAppStore } from "@/app/store";
import { cancelSync, useSyncRuntime } from "@/features/sync";
import { zhCN } from "@/locales";
import { cn } from "@/ui";
import "@/features/sync/sync.css";

/**
 * Sync state shown in the bottom-right status area of the main window.
 *
 * Mirrors desktop Anki's status-bar progress: while syncing it shows the
 * current stage / progress text, a small indeterminate bar and an "中止"
 * (Abort) button wired to cancelSync(). After a sync finishes the completion
 * message stays visible briefly as the "同步完成。" notice. When idle it falls
 * back to the previous store-driven label (hidden by shell.css for idle).
 */
export function SyncStatusIndicator({ className }: { className?: string }) {
    const sync = useAppStore((s) => s.sync);
    const runtime = useSyncRuntime();
    const syncing = runtime.syncing;
    const mediaProgress = runtime.phase === "media" ? runtime.progress?.text ?? null : null;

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
    } else if (runtime.phase === "done" && runtime.message) {
        label = runtime.message;
    } else if (runtime.phase === "error" && runtime.error) {
        label = "同步失败";
    } else {
        label = storeLabel;
    }

    const title = syncing
        ? runtime.detail ?? mediaProgress ?? (runtime.message || label)
        : runtime.phase === "error" && runtime.error
          ? runtime.error
          : runtime.phase === "done" && runtime.message
            ? runtime.message
            : sync.message ?? label;

    const phaseAttr = runtime.phase === "idle" ? undefined : runtime.phase;

    return (
        <div
            className={cn("status-text", "sync-indicator", `is-${sync.status}`, className)}
            data-testid="sync-status"
            data-status={sync.status}
            data-phase={phaseAttr}
            role="status"
            aria-live="polite"
            aria-busy={syncing || undefined}
            title={title}
        >
            <span className="status-text__dot" aria-hidden="true" />
            <span className="status-text__label">{label}</span>
            {syncing ? (
                <span
                    className="sync-indicator__bar"
                    data-testid="sync-progress-bar"
                    role="progressbar"
                    aria-label="同步进度"
                >
                    <span aria-hidden="true" />
                </span>
            ) : null}
            {syncing ? (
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
    );
}
