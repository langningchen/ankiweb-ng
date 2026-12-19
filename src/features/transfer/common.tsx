import type { ReactNode } from "react";
import { ErrorIcon, InfoIcon, WarningIcon } from "@/ui";
import { anki } from "@/core";

/* ==========================================================================
 * Shared constants, icons and helpers for the transfer dialogs
 * (import, export, media check and backup).
 * ========================================================================== */

export const EXPORT_DIR = "/anki/exports";
export const IMPORT_DIR = "/anki/imports";
export const BACKUP_DIR = "/anki/backups";

/**
 * Re-open the collection after an operation that closed it (e.g.
 * ImportExportService.ExportCollectionPackage). anki.openProfile() short-circuits
 * when the same profile is still the engine's current profile, so it cannot be
 * used here; call CollectionService.OpenCollection directly with the current
 * profile's virtual paths. This keeps the profile/lock intact, so other Anki
 * windows sharing the core stay usable.
 */
export async function reopenCurrentCollection(): Promise<void> {
    const profileId = anki.getState().profileId;
    if (!profileId) throw new Error("没有打开的账户");
    const dir = `/anki/profiles/${profileId}`;
    await anki.rpc("CollectionService", "OpenCollection", {
        collectionPath: `${dir}/collection.anki2`,
        mediaFolderPath: `${dir}/collection.media`,
        mediaDbPath: `${dir}/collection.media.db2`,
    });
}

/** Anki app icon used in the dialog title bar (matches the shell dialogs). */
export function DialogAppIcon() {
    return <img src="/anki.png" width={16} height={16} alt="" draggable={false} data-no-drag />;
}

/** Qt standard "Cancel" glyph: red cross. */
export function CancelGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="#d0342c" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
    );
}

/** Qt standard "Ok" glyph: green check mark. */
export function CheckGlyph({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.2 8.6l3.6 3.6L13.8 3.6" fill="none" stroke="#1f9d3f" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

export type BannerTone = "error" | "success" | "warning" | "info";

export interface StatusBannerProps {
    tone: BannerTone;
    children: ReactNode;
    testId?: string;
}

/** Inline status / error / warning banner used inside the dialogs. */
export function StatusBanner({ tone, children, testId }: StatusBannerProps) {
    const icon =
        tone === "error" ? (
            <ErrorIcon size={14} />
        ) : tone === "success" ? (
            <CheckGlyph size={14} />
        ) : tone === "warning" ? (
            <WarningIcon size={14} />
        ) : (
            <InfoIcon size={14} />
        );
    return (
        <div
            className={`transfer-banner transfer-banner--${tone}`}
            role={tone === "error" ? "alert" : "status"}
            data-testid={testId}
        >
            <span className="transfer-banner__icon" aria-hidden="true">
                {icon}
            </span>
            <div className="transfer-banner__text">{children}</div>
        </div>
    );
}

export interface SpinnerProps {
    label?: string;
}

/** Small inline busy indicator. */
export function Spinner({ label }: SpinnerProps) {
    return (
        <span className="transfer-progress" role="status">
            <span className="transfer-spinner" aria-hidden="true" />
            {label ? <span>{label}</span> : null}
        </span>
    );
}

/** Centered loading pane for dialogs that load their content on open. */
export function LoadingPane({ label }: { label: string }) {
    return (
        <div className="transfer-pane" role="status">
            <span className="transfer-spinner transfer-spinner--lg" aria-hidden="true" />
            <span>{label}</span>
        </div>
    );
}

/* ==========================================================================
 * Error / formatting helpers
 * ========================================================================== */

/** Convert any thrown error into a clean user-facing message. */
export function errorText(err: unknown): string {
    let msg = "";
    if (err instanceof Error && err.message) {
        msg = err.message;
    } else if (typeof err === "string") {
        msg = err;
    } else if (err && typeof err === "object" && "message" in err) {
        const value = (err as { message?: unknown }).message;
        msg = typeof value === "string" ? value : String(value ?? "");
    } else if (err != null) {
        msg = String(err);
    }
    msg = msg.replace(/^rpc\s+/i, "").trim();
    return msg || "未知错误";
}

/**
 * The WASI runtime currently cannot fsync a parent directory, so exporting
 * directly into "/anki/exports/..." fails with "Is a directory (os error 31)".
 * We recognise that error to retry with a bare filename at the VFS root.
 */
export function isParentDirError(err: unknown): boolean {
    return /Is a directory|os error 31|EISDIR/i.test(errorText(err));
}

export function isCollectionNotOpenError(err: unknown): boolean {
    return /CollectionNotOpen|collection\b.*not open|not open.*collection/i.test(errorText(err));
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    const units = ["KB", "MB", "GB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Local timestamp in the official export filename style: 2026-12-17@21-05-08. */
export function fileStamp(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}@${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/** Replace characters that are not allowed in export filenames (official behaviour). */
export function sanitizeFileComponent(name: string): string {
    return name.replace(/[\\/?<>:*|"^]/g, "_").replace(/\s+/g, " ").trim();
}

/** Build a safe virtual filename under /anki/imports from a local file name. */
export function safeImportName(filename: string): string {
    const base = filename.replace(/^.*[\\/]/, "");
    let safe = base
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/[\\/:*?"<>|]/g, "_")
        .replace(/\s+/g, "_")
        .replace(/_+/g, "_")
        .replace(/^[._]+|_+$/g, "");
    if (!safe) safe = "import.apkg";
    if (safe.length > 120) {
        const dot = safe.lastIndexOf(".");
        const ext = dot > 0 ? safe.slice(dot) : "";
        safe = safe.slice(0, Math.max(1, 120 - ext.length)) + ext;
    }
    return safe;
}

/** Make sure the core has been initialised before running a command. */
export async function ensureReady(): Promise<void> {
    if (!anki.getState().initialized) {
        await anki.init();
    }
}

/* ==========================================================================
 * File transfer helpers
 * ========================================================================== */

/** Trigger a browser download for the given bytes. */
export function downloadBytes(
    bytes: Uint8Array,
    filename: string,
    mime = "application/octet-stream",
): void {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Call an export RPC, preferring /anki/exports/<fileName>. If the runtime
 * rejects a path with a parent directory (WASI fsync limitation), retry with a
 * bare filename at the VFS root. Collection-package exports temporarily close
 * the collection, so the caller can ask for a reopen before the retry.
 */
export async function runExportWithFallback<T>(
    fileName: string,
    call: (outPath: string) => Promise<T>,
    options: { reopenBeforeRetry?: boolean } = {},
): Promise<T> {
    const inExports = `${EXPORT_DIR}/${fileName}`;
    try {
        return await call(inExports);
    } catch (err) {
        if (!isParentDirError(err)) throw err;
        if (options.reopenBeforeRetry) {
            try {
                await reopenCurrentCollection();
            } catch {
                // The retried RPC below will surface any remaining error.
            }
        }
        try {
            return await call(fileName);
        } catch (retryErr) {
            if (options.reopenBeforeRetry && isCollectionNotOpenError(retryErr)) {
                await reopenCurrentCollection();
                return await call(fileName);
            }
            throw retryErr;
        }
    }
}

/** Read a file produced by an export RPC (either under /anki/exports or the VFS root). */
export async function readExportedFile(fileName: string): Promise<Uint8Array> {
    const inExports = `${EXPORT_DIR}/${fileName}`;
    const existsInExports = await anki.fileExists(inExports).catch(() => false);
    if (existsInExports) return await anki.readFile(inExports);
    return await anki.readFile(`/${fileName}`);
}

/**
 * Write an imported package into the virtual filesystem. If the write RPC
 * rejects after the file was already created (a persistence race in the
 * runtime), treat the file as written when it exists.
 */
export async function writeImportFile(path: string, bytes: Uint8Array): Promise<void> {
    try {
        await anki.writeFile(path, bytes);
    } catch (err) {
        const exists = await anki.fileExists(path).catch(() => false);
        if (!exists) throw err;
    }
}

export type ExportScope = "all" | "current";

/** oneof ExportLimit encoding for ExportAnkiPackage / ExportNoteCsv. */
export function exportLimit(scope: ExportScope, deckId?: number): { wholeCollection: Record<string, never> } | { deckId: number } {
    if (scope === "current" && deckId != null) return { deckId };
    return { wholeCollection: {} };
}
