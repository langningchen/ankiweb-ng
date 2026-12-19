import { useEffect, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import "./window.css";

/* ==========================================================================
 * Dialog (modal)
 *
 * Anki's dialogs are separate OS windows on the desktop. In the browser we do
 * not imitate Windows chrome (caption bar, close button, dragging): the
 * browser is the windowing system. Only Anki's internal client area is
 * rendered. Escape closes, Tab is trapped inside, and focus returns to the
 * trigger.
 * ========================================================================== */

export interface DialogProps {
    open: boolean;
    /** Used as the accessible name only; no visible caption bar is rendered. */
    title: ReactNode;
    /** Kept for API compatibility; ignored (no OS caption bar). */
    icon?: ReactNode;
    onClose: () => void;
    children: ReactNode;
    footer?: ReactNode;
    width?: number | string;
    height?: number | string;
    minWidth?: number;
    maxWidth?: number | string;
    className?: string;
    bodyClassName?: string;
    /** Close when clicking the dimmed backdrop. Defaults to false (Windows behaviour). */
    closeOnOverlay?: boolean;
    closeOnEsc?: boolean;
    /** Kept for API compatibility; ignored (no OS caption bar). */
    showCloseButton?: boolean;
    testId?: string;
    ariaLabel?: string;
}

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapFocus(e: KeyboardEvent, root: HTMLElement | null) {
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
    );
    if (items.length === 0) {
        e.preventDefault();
        root.focus({ preventScroll: true });
        return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
        if (active === first || !root.contains(active)) {
            e.preventDefault();
            last.focus({ preventScroll: true });
        }
    } else if (active === last || !root.contains(active)) {
        e.preventDefault();
        first.focus({ preventScroll: true });
    }
}

export function Dialog({
    open,
    title,
    onClose,
    children,
    footer,
    width = 480,
    height,
    minWidth,
    maxWidth,
    className,
    bodyClassName,
    closeOnOverlay = false,
    closeOnEsc = true,
    testId,
    ariaLabel,
}: DialogProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const closeOnEscRef = useRef(closeOnEsc);
    closeOnEscRef.current = closeOnEsc;

    // Capture the element that had focus *before* the dialog commits. React's
    // autoFocus on an input inside the dialog runs during commit, so reading
    // document.activeElement in the effect below would already return the input.
    const previousFocusRef = useRef<HTMLElement | null>(null);
    if (open && previousFocusRef.current === null && typeof document !== "undefined") {
        const active = document.activeElement;
        previousFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    }

    useEffect(() => {
        if (!open) previousFocusRef.current = null;
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const previous = previousFocusRef.current;
        const focusTimer = window.setTimeout(() => {
            const root = panelRef.current;
            if (!root) return;
            const body = root.querySelector<HTMLElement>(".ui-window__body");
            const preferred =
                root.querySelector<HTMLElement>("[data-autofocus]") ??
                root.querySelector<HTMLElement>("[autofocus]") ??
                body?.querySelector<HTMLElement>(FOCUSABLE) ??
                root.querySelector<HTMLElement>(".ui-window__footer " + FOCUSABLE) ??
                root.querySelector<HTMLElement>(FOCUSABLE) ??
                root;
            preferred.focus({ preventScroll: true });
        }, 0);

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            // Layered dialogs (e.g. preferences + sync overlay media log): only
            // the topmost layer (last .ui-dialog-layer in the DOM) handles
            // Escape / Tab, so Escape closes the newest dialog, not the first.
            const root = panelRef.current;
            const layer = root?.closest(".ui-dialog-layer");
            const layers = document.querySelectorAll(".ui-dialog-layer");
            if (!root || !layer || layers.length === 0 || layers[layers.length - 1] !== layer) return;
            if (e.key === "Escape" && closeOnEscRef.current) {
                e.preventDefault();
                e.stopPropagation();
                onCloseRef.current();
            } else if (e.key === "Tab") {
                trapFocus(e, panelRef.current);
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => {
            window.clearTimeout(focusTimer);
            document.removeEventListener("keydown", onKeyDown);
            // Restore focus to the trigger (if it is still in the document and
            // visible) unless focus has already been moved elsewhere on purpose.
            if (previous && document.contains(previous)) {
                const activeNow = document.activeElement;
                const focusLost = activeNow === null || activeNow === document.body;
                if (focusLost || (activeNow instanceof Element && activeNow.closest(".ui-dialog-layer"))) {
                    previous.focus({ preventScroll: true });
                }
            }
            previousFocusRef.current = null;
        };
    }, [open]);

    if (!open) return null;

    const style: CSSProperties = {
        width,
        height,
        minWidth,
        maxWidth,
    };
    const label = ariaLabel ?? (typeof title === "string" ? title : undefined);

    return createPortal(
        <div className="ui-dialog-layer">
            <div
                className="ui-overlay"
                onPointerDown={(e) => {
                    if (e.target === e.currentTarget && closeOnOverlay) onClose();
                }}
            />
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                tabIndex={-1}
                className={cn("ui-window", "ui-dialog", className)}
                style={style}
                data-testid={testId}
            >
                <div className={cn("ui-window__body", bodyClassName)}>{children}</div>
                {footer ? <div className="ui-window__footer">{footer}</div> : null}
            </div>
        </div>,
        document.body,
    );
}
