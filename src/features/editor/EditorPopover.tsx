import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Input } from "@/ui";

/* ==========================================================================
 * Lightweight anchored popover used by the editor toolbar (colors, alignment,
 * clear formatting, gear options). Rendered in a portal so dialogs never clip it.
 * ========================================================================== */

export interface EditorPopoverProps {
    open: boolean;
    anchor: HTMLElement | null;
    onClose: () => void;
    children: ReactNode;
    className?: string;
    align?: "left" | "right" | "center";
    width?: number;
    /** Keep focus/selection in the editor when clicking inside (default true). */
    preserveFocus?: boolean;
    testId?: string;
}

const VIEWPORT_MARGIN = 6;

export function EditorPopover({
    open,
    anchor,
    onClose,
    children,
    className,
    align = "left",
    width,
    preserveFocus = true,
    testId,
}: EditorPopoverProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const [style, setStyle] = useState<CSSProperties>({ position: "fixed", left: -9999, top: -9999, visibility: "hidden" });

    useLayoutEffect(() => {
        if (!open || !anchor) return;
        const place = () => {
            const panel = panelRef.current;
            if (!panel) return;
            const rect = anchor.getBoundingClientRect();
            const panelRect = panel.getBoundingClientRect();
            const w = width ?? panelRect.width;
            let left = align === "right" ? rect.right - w : align === "center" ? rect.left + rect.width / 2 - w / 2 : rect.left;
            left = Math.max(VIEWPORT_MARGIN, Math.min(left, window.innerWidth - w - VIEWPORT_MARGIN));
            let top = rect.bottom + 4;
            if (top + panelRect.height > window.innerHeight - VIEWPORT_MARGIN) {
                top = Math.max(VIEWPORT_MARGIN, rect.top - panelRect.height - 4);
            }
            setStyle({ position: "fixed", left, top, width, zIndex: 3200, visibility: "visible" });
        };
        place();
        window.addEventListener("resize", place);
        return () => window.removeEventListener("resize", place);
    }, [open, anchor, align, width]);

    useEffect(() => {
        if (!open) return;
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Node | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (anchor?.contains(target)) return;
            onClose();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                onClose();
            }
        };
        const id = window.setTimeout(() => {
            window.addEventListener("pointerdown", onPointerDown, true);
            window.addEventListener("keydown", onKeyDown, true);
        }, 0);
        return () => {
            window.clearTimeout(id);
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [open, anchor, onClose]);

    if (!open) return null;

    return createPortal(
        <div
            ref={panelRef}
            className={`ed-popover${className ? " " + className : ""}`}
            style={style}
            role="dialog"
            data-testid={testId}
            onMouseDown={preserveFocus ? (e) => e.preventDefault() : undefined}
            onContextMenu={(e) => e.preventDefault()}
        >
            {children}
        </div>,
        document.body,
    );
}

/* ==========================================================================
 * Small modal prompt / confirm used inside the editor dialogs (rename, add
 * note type, delete confirmation ...). Stacks above the parent dialog.
 * ========================================================================== */

export interface PromptDialogProps {
    open: boolean;
    title: string;
    label?: string;
    defaultValue?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    busy?: boolean;
    /** Validation error shown under the input (keeps the dialog open). */
    error?: string | null;
    /** Test id for the text input (defaults to "editor-prompt-input"). */
    inputTestId?: string;
    onConfirm: (value: string) => void;
    onCancel: () => void;
    /** Called whenever the user edits the input; useful for clearing `error`. */
    onValueChange?: (value: string) => void;
    testId?: string;
}

export function PromptDialog({
    open,
    title,
    label,
    defaultValue = "",
    confirmLabel = "确定",
    cancelLabel = "取消",
    busy = false,
    error = null,
    inputTestId = "editor-prompt-input",
    onConfirm,
    onCancel,
    onValueChange,
    testId = "editor-prompt",
}: PromptDialogProps) {
    const [value, setValue] = useState(defaultValue);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (open) {
            setValue(defaultValue);
            const id = window.setTimeout(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            }, 0);
            return () => window.clearTimeout(id);
        }
        return undefined;
    }, [open, defaultValue]);

    const submit = useCallback(() => {
        if (busy) return;
        onConfirm(value);
    }, [busy, onConfirm, value]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (!busy) onCancel();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [open, busy, onCancel]);

    if (!open) return null;

    return createPortal(
        <div className="ed-prompt-layer" data-testid={testId}>
            <div className="ed-prompt-backdrop" />
            <div className="ed-prompt ui-window" role="dialog" aria-modal="true" aria-label={title}>
                <div className="ed-prompt__title">{title}</div>
                <div className="ed-prompt__body">
                    {label ? <label className="ed-prompt__label">{label}</label> : null}
                    <Input
                        ref={inputRef}
                        value={value}
                        invalid={!!error}
                        onChange={(e) => {
                            setValue(e.target.value);
                            onValueChange?.(e.target.value);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                e.stopPropagation();
                                submit();
                            }
                        }}
                        disabled={busy}
                        data-testid={inputTestId}
                        aria-label={label ?? title}
                    />
                    {error ? (
                        <div className="ed-prompt__error" role="alert" data-testid="editor-prompt-error">
                            {error}
                        </div>
                    ) : null}
                </div>
                <div className="ed-prompt__footer">
                    <Button onClick={onCancel} disabled={busy} data-testid="editor-prompt-cancel">
                        {cancelLabel}
                    </Button>
                    <Button variant="primary" onClick={submit} disabled={busy} data-testid="editor-prompt-ok">
                        {confirmLabel}
                    </Button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

export interface ChoiceDialogButton {
    label: string;
    value: string;
    variant?: "primary" | "default";
    nature?: "danger" | "normal";
    testId?: string;
}

export interface ChoiceDialogProps {
    open: boolean;
    title: string;
    message?: ReactNode;
    buttons: ChoiceDialogButton[];
    onSelect: (value: string) => void;
    onCancel: () => void;
    testId?: string;
}

/** Small modal with an arbitrary set of action buttons (e.g. 保存 / 放弃 / 取消). */
export function ChoiceDialog({ open, title, message, buttons, onSelect, onCancel, testId = "editor-choice" }: ChoiceDialogProps) {
    const firstRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!open) return;
        const id = window.setTimeout(() => firstRef.current?.focus(), 0);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onCancel();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            window.clearTimeout(id);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [open, onCancel]);
    if (!open) return null;
    return createPortal(
        <div className="ed-prompt-layer ed-prompt-layer--choice" data-testid={testId}>
            <div className="ed-prompt-backdrop" />
            <div className="ed-prompt ui-window ed-prompt--confirm" role="dialog" aria-modal="true" aria-label={title}>
                <div className="ed-prompt__title">{title}</div>
                {message != null && message !== "" ? (
                    <div className="ed-prompt__body">
                        <div className="ed-prompt__message">{message}</div>
                    </div>
                ) : null}
                <div className="ed-prompt__footer">
                    {buttons.map((button, index) => (
                        <Button
                            key={button.value}
                            ref={index === 0 ? firstRef : undefined}
                            variant={button.variant === "primary" ? "primary" : undefined}
                            className={button.nature === "danger" ? "ed-btn-danger" : undefined}
                            onClick={() => onSelect(button.value)}
                            data-testid={button.testId ?? `${testId}-${button.value}`}
                        >
                            {button.label}
                        </Button>
                    ))}
                </div>
            </div>
        </div>,
        document.body,
    );
}

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    message: ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    testId?: string;
}

export function ConfirmDialog({
    open,
    title,
    message,
    confirmLabel = "确定",
    cancelLabel = "取消",
    danger = false,
    busy = false,
    onConfirm,
    onCancel,
    testId = "editor-confirm",
}: ConfirmDialogProps) {
    const okRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!open) return;
        const id = window.setTimeout(() => okRef.current?.focus(), 0);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (!busy) onCancel();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            window.clearTimeout(id);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [open, busy, onCancel]);

    if (!open) return null;

    return createPortal(
        <div className="ed-prompt-layer" data-testid={testId}>
            <div className="ed-prompt-backdrop" />
            <div className="ed-prompt ed-prompt--confirm ui-window" role="alertdialog" aria-modal="true" aria-label={title}>
                <div className="ed-prompt__title">{title}</div>
                <div className="ed-prompt__body ed-prompt__message">{message}</div>
                <div className="ed-prompt__footer">
                    <Button onClick={onCancel} disabled={busy} data-testid={`${testId}-cancel`}>
                        {cancelLabel}
                    </Button>
                    <Button
                        ref={okRef}
                        variant={danger ? "danger" : "primary"}
                        onClick={onConfirm}
                        disabled={busy}
                        data-testid="editor-confirm-ok"
                    >
                        {confirmLabel}
                    </Button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
