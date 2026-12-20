import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "../../ui";

export type NotifyTone = "info" | "success" | "error";
export type Notify = (text: string, tone?: NotifyTone) => void;

interface TooltipState {
    id: number;
    text: string;
    tone: NotifyTone;
}

/**
 * Anki-style transient tooltip (shown near the top centre of the study area).
 * Returns a stable notify() callback plus the element to render.
 */
export function useStudyTooltip(): { notify: Notify; tooltip: ReactNode } {
    const [state, setState] = useState<TooltipState | null>(null);
    const seqRef = useRef(0);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearTimer = useCallback(() => {
        if (timerRef.current != null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    useEffect(() => clearTimer, [clearTimer]);

    const notify = useCallback<Notify>(
        (text, tone = "info") => {
            const trimmed = String(text ?? "").trim();
            if (!trimmed) return;
            clearTimer();
            const id = ++seqRef.current;
            setState({ id, text: trimmed, tone });
            timerRef.current = setTimeout(
                () => {
                    setState((prev) => (prev && prev.id === id ? null : prev));
                    timerRef.current = null;
                },
                tone === "error" ? 4500 : 2400,
            );
        },
        [clearTimer],
    );

    const tooltip = state ? (
        <div
            className={cn("study-tooltip", `study-tooltip--${state.tone}`)}
            role="status"
            aria-live="polite"
            data-testid="study-tooltip"
            data-tone={state.tone}
        >
            {state.text}
        </div>
    ) : null;

    return { notify, tooltip };
}

/** True when a menu/dialog (or a focused child window) should own the keyboard. */
export function hasBlockingOverlay(): boolean {
    if (typeof document === "undefined") return false;
    if (document.querySelector(".ui-menu, .ui-dialog-layer, .sync-status-layer.is-blocking")) return true;
    const active = document.activeElement;
    if (active instanceof Element && active.closest(".ui-window")) return true;
    return false;
}

export function Spinner({ label }: { label?: string }) {
    return (
        <div className="study-loading" role="status" data-testid="study-loading">
            <span className="study-spinner" aria-hidden="true" />
            {label ? <span className="study-loading__label">{label}</span> : null}
        </div>
    );
}

export function ErrorBox({
    message,
    detail,
    onRetry,
    retryLabel = "重试",
    testId = "study-error",
}: {
    message: string;
    detail?: string;
    onRetry?: () => void;
    retryLabel?: string;
    testId?: string;
}) {
    return (
        <div className="study-errorbox" role="alert" data-testid={testId}>
            <div className="study-errorbox__title">{message}</div>
            {detail ? <div className="study-errorbox__detail">{detail}</div> : null}
            {onRetry ? (
                <button type="button" className="study-pill-btn study-pill-btn--sm" onClick={onRetry} data-testid={`${testId}-retry`}>
                    {retryLabel}
                </button>
            ) : null}
        </div>
    );
}

/** A small trailing ▾ triangle matching the reviewer's 更多 button. */
export function DownTriangle() {
    return (
        <svg className="study-down-triangle" width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
            <path d="M0 0h8L4 5z" fill="currentColor" />
        </svg>
    );
}

export function OkGlyph() {
    return (
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 8.5l3.2 3.2 7.3-7.4" fill="none" stroke="#1f7a1f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

export function CancelGlyph() {
    return (
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="#333" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

export function CloseGlyph() {
    return (
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="#222" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

/** Official light flag colours (fallback when --flag-* is unavailable). */
const FLAG_FALLBACK = ["", "#ef4444", "#fb923c", "#4ade80", "#3b82f6", "#e879f9", "#2dd4bf", "#a855f7"];

export function FlagGlyph({ flag, className }: { flag: number; className?: string }) {
    // Official flag colours come from core/qt/aqt/flags.py + _vars.scss `flag-1..7`
    // (light/dark pairs in src/styles/tokens.css, synced with
    // src/generated/original-flags.json). Shape/testids unchanged; fill is set via
    // style because var() is not reliable in SVG presentation attributes.
    const index = Number.isInteger(flag) && flag >= 1 && flag <= 7 ? flag : 1;
    const color = "var(--flag-" + index + ", " + FLAG_FALLBACK[index] + ")";
    return (
        <svg className={className} width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" data-flag={flag}>
            <path d="M5 3v18" stroke="#111" strokeWidth="2" strokeLinecap="round" />
            <path d="M6 4h12l-3 4 3 4H6z" style={{ fill: color }} stroke="#111" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
    );
}

export function MarkGlyph({ className }: { className?: string }) {
    return (
        <svg className={className} width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
            <path
                d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9z"
                fill="#facc15"
                stroke="#111"
                strokeWidth="1.2"
                strokeLinejoin="round"
            />
        </svg>
    );
}

/**
 * Tracks the app's light/dark theme (`<html data-theme="light|dark">`, mirrored
 * from the appearance store, see src/appearance/theme.ts). Used to put the
 * desktop `nightMode` class on the card host so official night-mode card CSS
 * and the base `.nightMode` rules apply.
 */
export function useIsDarkTheme(): boolean {
    const read = () => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";
    const [dark, setDark] = useState(read);
    useEffect(() => {
        if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
        const root = document.documentElement;
        const update = () => setDark(root.getAttribute("data-theme") === "dark");
        update();
        const observer = new MutationObserver(update);
        observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
        return () => observer.disconnect();
    }, []);
    return dark;
}
