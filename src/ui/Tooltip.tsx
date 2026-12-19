import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";

export interface TooltipProps {
    /** Tooltip body. Strings are rendered as-is; use <span className="anki-kbd"> for keys. */
    content: ReactNode;
    children: ReactNode;
    placement?: "top" | "bottom" | "left" | "right";
    /** Delay before showing, in ms. */
    delay?: number;
    disabled?: boolean;
    className?: string;
    wrapperClassName?: string;
}

const GAP = 6;
const MARGIN = 4;

/**
 * Anki/Qt style hover tooltip. Rendered in a portal so it is never clipped by
 * scroll containers or window frames.
 */
export function Tooltip({ content, children, placement = "bottom", delay = 350, disabled, className, wrapperClassName }: TooltipProps) {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState({ left: -9999, top: -9999 });
    const triggerRef = useRef<HTMLSpanElement>(null);
    const tipRef = useRef<HTMLDivElement>(null);
    const timerRef = useRef<number | null>(null);

    const clearTimer = () => {
        if (timerRef.current != null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    };

    const show = useCallback(() => {
        if (disabled) return;
        clearTimer();
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            setOpen(true);
        }, delay);
    }, [delay, disabled]);

    const hide = useCallback(() => {
        clearTimer();
        setOpen(false);
    }, []);

    useEffect(() => clearTimer, []);

    const place = useCallback(() => {
        const trigger = triggerRef.current;
        const tip = tipRef.current;
        if (!trigger || !tip) return;
        const r = trigger.getBoundingClientRect();
        const t = tip.getBoundingClientRect();
        let left = r.left + r.width / 2 - t.width / 2;
        let top = r.bottom + GAP;
        if (placement === "top") top = r.top - t.height - GAP;
        else if (placement === "left") {
            left = r.left - t.width - GAP;
            top = r.top + r.height / 2 - t.height / 2;
        } else if (placement === "right") {
            left = r.right + GAP;
            top = r.top + r.height / 2 - t.height / 2;
        }
        left = Math.max(MARGIN, Math.min(left, window.innerWidth - t.width - MARGIN));
        top = Math.max(MARGIN, Math.min(top, window.innerHeight - t.height - MARGIN));
        setPos({ left, top });
    }, [placement]);

    useLayoutEffect(() => {
        if (open) place();
    }, [open, place, content]);

    useEffect(() => {
        if (!open) return;
        const dismiss = () => setOpen(false);
        window.addEventListener("scroll", dismiss, true);
        window.addEventListener("resize", dismiss);
        window.addEventListener("pointerdown", dismiss, true);
        return () => {
            window.removeEventListener("scroll", dismiss, true);
            window.removeEventListener("resize", dismiss);
            window.removeEventListener("pointerdown", dismiss, true);
        };
    }, [open]);

    return (
        <>
            <span
                ref={triggerRef}
                className={cn("ui-tooltip-trigger", wrapperClassName)}
                onMouseEnter={show}
                onMouseLeave={hide}
                onFocus={show}
                onBlur={hide}
                onPointerDown={hide}
            >
                {children}
            </span>
            {open
                ? createPortal(
                      <div
                          ref={tipRef}
                          role="tooltip"
                          className={cn("ui-tooltip", className)}
                          style={{ left: pos.left, top: pos.top }}
                      >
                          {content}
                      </div>,
                      document.body,
                  )
                : null}
        </>
    );
}

/** Convenience wrapper for shortcut tooltips: "快捷键：D". */
export function ShortcutTooltip({ shortcut, children, placement = "bottom" }: { shortcut: string; children: ReactNode; placement?: TooltipProps["placement"] }) {
    return (
        <Tooltip content={`快捷键：${shortcut}`} placement={placement}>
            {children}
        </Tooltip>
    );
}
