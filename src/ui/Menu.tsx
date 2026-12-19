import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { CheckIcon, ChevronRightIcon } from "./icons";
import { isChineseLanguage } from "@/i18n";
import "./menu.css";

/* ==========================================================================
 * Menu model
 * ========================================================================== */

export interface MenuItemDef {
    type?: "item";
    id?: string;
    /** Label without the mnemonic suffix, e.g. "导出". */
    label: ReactNode;
    /** Mnemonic letter rendered as "(E)" and underlined while Alt is held. */
    accel?: string;
    /** Right-aligned shortcut hint, e.g. "Ctrl+E". */
    shortcut?: string;
    icon?: ReactNode;
    disabled?: boolean;
    danger?: boolean;
    /** Checkable item: shows a check mark when true. */
    checked?: boolean;
    /** Toggle-group name for radio-style checkable items. */
    group?: string;
    onSelect?: () => void;
    submenu?: MenuEntry[];
    testId?: string;
}

export interface MenuSeparatorDef {
    type: "separator";
    id?: string;
}

export type MenuEntry = MenuItemDef | MenuSeparatorDef;

export function isSeparator(entry: MenuEntry): entry is MenuSeparatorDef {
    return entry.type === "separator";
}

export const menuSeparator: MenuSeparatorDef = { type: "separator" };

/* ==========================================================================
 * Mnemonic visibility (Alt key)
 * ========================================================================== */

let altHeld = false;
let altListenersBound = false;
const altSubscribers = new Set<() => void>();

function setAltHeld(value: boolean) {
    if (altHeld === value) return;
    altHeld = value;
    altSubscribers.forEach((fn) => fn());
}

function bindAltListeners() {
    if (altListenersBound || typeof window === "undefined") return;
    altListenersBound = true;
    window.addEventListener("keydown", (e) => {
        if (e.key === "Alt") setAltHeld(true);
    });
    window.addEventListener("keyup", (e) => {
        if (e.key === "Alt") setAltHeld(false);
    });
    window.addEventListener("blur", () => setAltHeld(false));
}

/** Returns true while the Alt key is held (used to underline mnemonics). */
export function useAltHeld(): boolean {
    bindAltListeners();
    const [held, setHeld] = useState(altHeld);
    useEffect(() => {
        const update = () => setHeld(altHeld);
        altSubscribers.add(update);
        update();
        return () => {
            altSubscribers.delete(update);
        };
    }, []);
    return held;
}

/* ==========================================================================
 * Label helpers
 * ========================================================================== */

/**
 * Renders a label with its mnemonic. Chinese UI shows "(E)" in parentheses
 * (matching Anki's zh-CN desktop UI); Latin menus keep the clean label and
 * underline the mnemonic letter in place while Alt is held (Windows style).
 */
export function MnemonicLabel({ label, accel, underline }: { label: ReactNode; accel?: string; underline: boolean }) {
    if (!accel) return <>{label}</>;
    if (!isChineseLanguage()) {
        if (underline && typeof label === "string") {
            const index = label.toLowerCase().indexOf(accel.toLowerCase());
            if (index >= 0) {
                return (
                    <>
                        {label.slice(0, index)}
                        <span className="ui-accel is-underlined">{label[index]}</span>
                        {label.slice(index + 1)}
                    </>
                );
            }
        }
        return <>{label}</>;
    }
    return (
        <>
            {label}(<span className={cn("ui-accel", underline && "is-underlined")}>{accel}</span>)
        </>
    );
}

/** Plain-text variant for aria-label / tooltips: "导出(E)" in Chinese, "Export" otherwise. */
export function mnemonicText(label: string, accel?: string): string {
    return accel && isChineseLanguage() ? `${label}(${accel})` : label;
}

/* ==========================================================================
 * MenuPanel
 * ========================================================================== */

export interface MenuPanelProps {
    entries: MenuEntry[];
    onClose: () => void;
    /** Inline positioning. Top-level panels are clamped to the viewport. */
    style?: CSSProperties;
    className?: string;
    /** Focus the panel when it mounts (enables keyboard navigation). */
    autoFocus?: boolean;
    /** 0 = top-level dropdown, >0 = nested submenu. */
    depth?: number;
    /** Called on ArrowLeft/ArrowRight at depth 0 to move between top-level menus. */
    onNavigateTop?: (dir: -1 | 1) => void;
    /** Called to close a nested submenu and return focus to its parent. */
    onDismissSubmenu?: () => void;
    testId?: string;
    ariaLabel?: string;
}

interface OpenSubmenu {
    index: number;
    viaKeyboard: boolean;
}

function firstEnabled(entries: MenuEntry[], from: number, dir: 1 | -1): number {
    const n = entries.length;
    if (n === 0) return -1;
    let idx = from;
    for (let i = 0; i < n; i++) {
        idx = (idx + dir + n) % n;
        const entry = entries[idx];
        if (!isSeparator(entry) && !entry.disabled) return idx;
    }
    return -1;
}

/**
 * A single dropdown menu surface. Handles arrow keys, type-ahead-free
 * navigation, hover highlighting, submenus and Escape/Enter semantics.
 */
export function MenuPanel({
    entries,
    onClose,
    style,
    className,
    autoFocus,
    depth = 0,
    onNavigateTop,
    onDismissSubmenu,
    testId,
    ariaLabel,
}: MenuPanelProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [openSub, setOpenSub] = useState<OpenSubmenu | null>(null);
    const [clamped, setClamped] = useState<{ left: number; top: number } | null>(null);
    // Submenu (depth > 0) viewport flipping: open to the left when it would
    // overflow the right edge; shift up when it would overflow the bottom.
    const [subLayout, setSubLayout] = useState<{ flipLeft: boolean; top: number } | null>(null);
    const alt = useAltHeld();
    const showMnemonics = alt || autoFocus === true;

    // Clamp top-level (viewport-positioned) menus so they never overflow.
    const numericLeft = typeof style?.left === "number" ? style.left : null;
    const numericTop = typeof style?.top === "number" ? style.top : null;
    const useClamp = depth === 0 && numericLeft !== null && numericTop !== null && style?.position !== "absolute";
    useLayoutEffect(() => {
        if (!useClamp) {
            setClamped((prev) => (prev === null ? prev : null));
            return;
        }
        const el = panelRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        let left = numericLeft as number;
        let top = numericTop as number;
        if (left + rect.width > window.innerWidth - 4) left = Math.max(4, window.innerWidth - rect.width - 4);
        if (top + rect.height > window.innerHeight - 4) top = Math.max(4, window.innerHeight - rect.height - 4);
        setClamped((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
    }, [useClamp, numericLeft, numericTop]);

    const finalStyle = useClamp && clamped && style ? { ...style, left: clamped.left, top: clamped.top } : style;

    // Shared submenu placement: measure the panel once after mount (layout
    // effect, before paint) and flip it to the parent's left side when the
    // natural right-side position would cross the viewport's right edge, or
    // move it up when it would cross the bottom edge. Works for any nesting
    // depth and for every consumer (menus, context menus, 旗标 submenus).
    const subAbsolute = depth > 0 && style?.position === "absolute";
    useLayoutEffect(() => {
        if (!subAbsolute) {
            setSubLayout((prev) => (prev === null ? prev : null));
            return;
        }
        const el = panelRef.current;
        const row = el?.parentElement;
        if (!el || !row) return;
        const rect = el.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const baseTop = typeof style?.top === "number" ? style.top : -5;
        // Natural right-side placement: parent row's right edge + 1px margin.
        const naturalLeft = rowRect.right + 1;
        const flipLeft = naturalLeft + rect.width > window.innerWidth - 4;
        let top = baseTop;
        const naturalTop = rowRect.top + top;
        if (naturalTop + rect.height > window.innerHeight - 4) {
            top -= naturalTop + rect.height - (window.innerHeight - 4);
        }
        const shiftedTop = rowRect.top + top;
        if (shiftedTop < 4) top += 4 - shiftedTop;
        setSubLayout((prev) => (prev && prev.flipLeft === flipLeft && prev.top === top ? prev : { flipLeft, top }));
    }, [subAbsolute, style]);

    useEffect(() => {
        if (autoFocus) {
            panelRef.current?.focus({ preventScroll: true });
        }
    }, [autoFocus]);

    const activate = useCallback(
        (index: number, viaKeyboard: boolean) => {
            const entry = entries[index];
            if (!entry || isSeparator(entry) || entry.disabled) return;
            if (entry.submenu && entry.submenu.length > 0) {
                setOpenSub((prev) => (prev && prev.index === index && prev.viaKeyboard === viaKeyboard ? prev : { index, viaKeyboard }));
                return;
            }
            entry.onSelect?.();
            onClose();
        },
        [entries, onClose],
    );

    const onItemHover = useCallback(
        (index: number) => {
            const entry = entries[index];
            if (!entry || isSeparator(entry) || entry.disabled) return;
            setActiveIndex(index);
            if (entry.submenu && entry.submenu.length > 0) {
                setOpenSub((prev) => (prev && prev.index === index ? prev : { index, viaKeyboard: false }));
            } else {
                setOpenSub((prev) => (prev === null ? prev : null));
            }
        },
        [entries],
    );

    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        const key = e.key;
        const activeEntry = activeIndex >= 0 ? entries[activeIndex] : undefined;
        const activeIsSubmenu = !!activeEntry && !isSeparator(activeEntry) && !!activeEntry.submenu?.length;

        switch (key) {
            case "ArrowDown":
            case "ArrowUp": {
                e.preventDefault();
                e.stopPropagation();
                setOpenSub(null);
                const dir = key === "ArrowDown" ? 1 : -1;
                const start = activeIndex < 0 ? (dir === 1 ? -1 : 0) : activeIndex;
                const next = firstEnabled(entries, start, dir);
                if (next >= 0) setActiveIndex(next);
                break;
            }
            case "Home":
            case "End": {
                e.preventDefault();
                e.stopPropagation();
                setOpenSub(null);
                const next = firstEnabled(entries, key === "Home" ? -1 : 0, key === "Home" ? 1 : -1);
                if (next >= 0) setActiveIndex(next);
                break;
            }
            case "Enter":
            case " ": {
                if (activeIndex >= 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    activate(activeIndex, true);
                }
                break;
            }
            case "ArrowRight": {
                e.preventDefault();
                e.stopPropagation();
                if (activeIsSubmenu) {
                    setOpenSub({ index: activeIndex, viaKeyboard: true });
                } else if (depth === 0 && onNavigateTop) {
                    onNavigateTop(1);
                } else if (depth > 0) {
                    onDismissSubmenu?.();
                }
                break;
            }
            case "ArrowLeft": {
                e.preventDefault();
                e.stopPropagation();
                if (depth > 0) {
                    onDismissSubmenu?.();
                } else if (onNavigateTop) {
                    onNavigateTop(-1);
                }
                break;
            }
            case "Escape": {
                e.preventDefault();
                e.stopPropagation();
                onClose();
                break;
            }
            case "Tab": {
                e.preventDefault();
                e.stopPropagation();
                onClose();
                break;
            }
            default:
                break;
        }
    };

    return (
        <div
            ref={panelRef}
            className={cn(
                "ui-menu",
                depth > 0 && "ui-menu--nested",
                entries.some((e) => !isSeparator(e) && e.submenu && e.submenu.length > 0) && "ui-menu--has-submenu",
                className,
            )}
            role="menu"
            aria-label={ariaLabel}
            tabIndex={-1}
            style={finalStyle}
            onKeyDown={onKeyDown}
            data-testid={testId}
            data-depth={depth}
        >
            {entries.map((entry, index) => {
                if (isSeparator(entry)) {
                    return <div key={entry.id ?? `sep-${index}`} className="ui-menu__separator" role="separator" />;
                }
                const hasSub = !!entry.submenu && entry.submenu.length > 0;
                const active = index === activeIndex;
                const submenuOpen = openSub?.index === index && hasSub;
                return (
                    <div
                        key={entry.id ?? `item-${index}`}
                        className="ui-menu__row"
                        onMouseEnter={() => onItemHover(index)}
                    >
                        <button
                            type="button"
                            role={entry.checked != null ? "menuitemcheckbox" : "menuitem"}
                            aria-checked={entry.checked != null ? !!entry.checked : undefined}
                            aria-disabled={entry.disabled || undefined}
                            aria-haspopup={hasSub ? "menu" : undefined}
                            aria-expanded={hasSub ? submenuOpen : undefined}
                            disabled={entry.disabled}
                            tabIndex={-1}
                            className={cn(
                                "ui-menu__item",
                                active && "is-active",
                                entry.disabled && "is-disabled",
                                entry.danger && "is-danger",
                            )}
                            data-testid={entry.testId}
                            data-menu-item={entry.id ?? (typeof entry.label === "string" ? entry.label : undefined)}
                            onClick={(e) => {
                                e.stopPropagation();
                                activate(index, false);
                            }}
                        >
                            <span className="ui-menu__check" aria-hidden="true">
                                {entry.checked ? <CheckIcon size={13} strokeWidth={1.8} /> : null}
                            </span>
                            {entry.icon ? <span className="ui-menu__icon">{entry.icon}</span> : null}
                            <span className="ui-menu__label">
                                {typeof entry.label === "string" || typeof entry.label === "number" ? (
                                    <MnemonicLabel label={entry.label} accel={entry.accel} underline={showMnemonics} />
                                ) : (
                                    entry.label
                                )}
                            </span>
                            {entry.shortcut ? <span className="ui-menu__shortcut">{entry.shortcut}</span> : null}
                            {hasSub ? <ChevronRightIcon size={12} className="ui-menu__chevron" /> : null}
                        </button>
                        {submenuOpen && entry.submenu ? (
                            <MenuPanel
                                entries={entry.submenu}
                                depth={depth + 1}
                                autoFocus={!!openSub?.viaKeyboard}
                                onClose={onClose}
                                onDismissSubmenu={() => {
                                    setOpenSub(null);
                                    panelRef.current?.focus({ preventScroll: true });
                                }}
                                className="ui-menu--submenu"
                                style={
                                    subLayout?.flipLeft
                                        ? { position: "absolute", top: subLayout.top, right: "100%", marginRight: 1 }
                                        : { position: "absolute", top: subLayout?.top ?? -5, left: "100%", marginLeft: 1 }
                                }
                            />
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}

/* ==========================================================================
 * Dropdown portal (anchored or floating)
 * ========================================================================== */

export interface FloatingMenuProps {
    open: boolean;
    anchor?: { left: number; top: number } | null;
    entries: MenuEntry[];
    onClose: () => void;
    onNavigateTop?: (dir: -1 | 1) => void;
    testId?: string;
    ariaLabel?: string;
    autoFocus?: boolean;
    /** Fixed minimum width so each top-level menu matches Anki's layout. */
    minWidth?: number;
}

/** Renders a top-level dropdown menu in a portal. */
export function FloatingMenu({ open, anchor, entries, onClose, onNavigateTop, testId, ariaLabel, autoFocus = true, minWidth }: FloatingMenuProps) {
    const style = useMemo<CSSProperties | undefined>(
        () => (anchor ? { left: anchor.left, top: anchor.top, minWidth } : undefined),
        [anchor?.left, anchor?.top, minWidth],
    );
    if (!open || !anchor) return null;
    return createPortal(
        <MenuPanel
            entries={entries}
            onClose={onClose}
            style={style}
            onNavigateTop={onNavigateTop}
            autoFocus={autoFocus}
            testId={testId}
            ariaLabel={ariaLabel}
        />,
        document.body,
    );
}

/* ==========================================================================
 * ContextMenu
 * ========================================================================== */

export interface ContextMenuProps {
    open: boolean;
    x: number;
    y: number;
    entries: MenuEntry[];
    onClose: () => void;
    testId?: string;
    ariaLabel?: string;
}

/** Right-click menu. Closes on outside pointerdown, Escape, resize or blur. */
export function ContextMenu({ open, x, y, entries, onClose, testId, ariaLabel }: ContextMenuProps) {
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element | null;
            if (target?.closest(".ui-menu")) return;
            onClose();
        };
        const onDismiss = () => onClose();
        // Defer registration so the opening click/contextmenu event does not close it.
        const id = window.setTimeout(() => {
            window.addEventListener("pointerdown", onPointerDown, true);
            window.addEventListener("resize", onDismiss);
            window.addEventListener("blur", onDismiss);
        }, 0);
        return () => {
            window.clearTimeout(id);
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("resize", onDismiss);
            window.removeEventListener("blur", onDismiss);
        };
    }, [open, onClose]);

    if (!open) return null;
    return createPortal(
        <MenuPanel
            entries={entries}
            onClose={onClose}
            style={{ left: x, top: y }}
            autoFocus
            className="ui-menu--context"
            testId={testId}
            ariaLabel={ariaLabel}
        />,
        document.body,
    );
}
