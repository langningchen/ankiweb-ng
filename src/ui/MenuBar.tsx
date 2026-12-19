import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "./cn";
import { FloatingMenu, MnemonicLabel, mnemonicText, useAltHeld } from "./Menu";
import type { MenuEntry } from "./Menu";
import "./menu.css";

export interface MenuBarMenu {
    id: string;
    label: string;
    /** Mnemonic letter (Alt+F opens 文件). */
    accel?: string;
    items: MenuEntry[];
    disabled?: boolean;
    testId?: string;
    /** Minimum dropdown width in px (matches Anki's menu metrics). */
    minWidth?: number;
}

export interface MenuBarProps {
    menus: MenuBarMenu[];
    className?: string;
    ariaLabel?: string;
    testId?: string;
}

interface Anchor {
    left: number;
    top: number;
}

/**
 * Windows/Qt style menu bar.
 * - Click or Alt+letter opens a menu; F10 focuses the bar.
 * - While open, hovering switches menus, Left/Right cycles top-level menus.
 * - Escape, outside click, window blur/resize close the menu.
 */
export function MenuBar({ menus, className, ariaLabel = "菜单栏", testId }: MenuBarProps) {
    const [openId, setOpenId] = useState<string | null>(null);
    const [anchor, setAnchor] = useState<Anchor | null>(null);
    const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
    const openIdRef = useRef<string | null>(null);
    openIdRef.current = openId;
    const alt = useAltHeld();
    const showMnemonics = alt || openId !== null;

    const computeAnchor = useCallback((id: string): Anchor | null => {
        const btn = buttonRefs.current.get(id);
        if (!btn) return null;
        const rect = btn.getBoundingClientRect();
        return { left: Math.round(rect.left), top: Math.round(rect.bottom) + 1 };
    }, []);

    const openMenu = useCallback(
        (id: string) => {
            const next = computeAnchor(id);
            if (!next) return;
            setAnchor(next);
            setOpenId(id);
        },
        [computeAnchor],
    );

    const close = useCallback(() => {
        const activeEl = document.activeElement;
        const focusedInMenu = activeEl instanceof Element && activeEl.closest(".ui-menu") !== null;
        const current = openIdRef.current;
        setOpenId(null);
        setAnchor(null);
        if (focusedInMenu && current) {
            buttonRefs.current.get(current)?.focus({ preventScroll: true });
        }
    }, []);

    // Close when clicking outside, resizing, or when the window loses focus.
    useEffect(() => {
        if (!openId) return;
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element | null;
            if (target?.closest(".ui-menu")) return;
            if (target?.closest("[data-menubar-id]")) return;
            close();
        };
        const onDismiss = () => close();
        document.addEventListener("pointerdown", onPointerDown, true);
        window.addEventListener("resize", onDismiss);
        window.addEventListener("blur", onDismiss);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("resize", onDismiss);
            window.removeEventListener("blur", onDismiss);
        };
    }, [openId, close]);

    // Alt+<mnemonic> and F10 keyboard activation.
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            if (e.key === "F10" && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                const first = menus.find((m) => !m.disabled);
                if (first) {
                    if (openIdRef.current === first.id) close();
                    else openMenu(first.id);
                    buttonRefs.current.get(first.id)?.focus({ preventScroll: true });
                }
                return;
            }
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
                const hit = menus.find((m) => !m.disabled && m.accel && m.accel.toUpperCase() === e.key.toUpperCase());
                if (hit) {
                    e.preventDefault();
                    openMenu(hit.id);
                }
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [menus, openMenu, close]);

    const navigateTop = useCallback(
        (dir: -1 | 1) => {
            const current = openIdRef.current;
            if (!current) return;
            const enabled = menus.filter((m) => !m.disabled);
            if (!enabled.length) return;
            const index = enabled.findIndex((m) => m.id === current);
            const next = enabled[(index + dir + enabled.length) % enabled.length];
            openMenu(next.id);
        },
        [menus, openMenu],
    );

    return (
        <div
            className={cn("ui-menubar", openId !== null && "is-open", className)}
            role="menubar"
            aria-label={ariaLabel}
            data-testid={testId}
        >
            {menus.map((menu) => {
                const isOpen = openId === menu.id;
                return (
                    <div key={menu.id} className="ui-menubar__entry" role="none">
                        <button
                            ref={(el) => {
                                if (el) buttonRefs.current.set(menu.id, el);
                                else buttonRefs.current.delete(menu.id);
                            }}
                            type="button"
                            role="menuitem"
                            aria-haspopup="menu"
                            aria-expanded={isOpen}
                            aria-label={mnemonicText(menu.label, menu.accel)}
                            data-menubar-id={menu.id}
                            data-testid={menu.testId}
                            disabled={menu.disabled}
                            className={cn("ui-menubar__item", isOpen && "is-open")}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (isOpen) close();
                                else openMenu(menu.id);
                            }}
                            onMouseEnter={() => {
                                if (openId && openId !== menu.id && !menu.disabled) openMenu(menu.id);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (!isOpen) openMenu(menu.id);
                                    else {
                                        const next = computeAnchor(menu.id);
                                        if (next) setAnchor(next);
                                    }
                                } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                                    e.preventDefault();
                                    const enabled = menus.filter((m) => !m.disabled);
                                    const index = enabled.findIndex((m) => m.id === menu.id);
                                    const next = enabled[(index + (e.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length];
                                    if (next) {
                                        openMenu(next.id);
                                        buttonRefs.current.get(next.id)?.focus({ preventScroll: true });
                                    }
                                } else if (e.key === "Escape") {
                                    close();
                                }
                            }}
                        >
                            <MnemonicLabel label={menu.label} accel={menu.accel} underline={showMnemonics} />
                        </button>
                        {isOpen ? (
                            <FloatingMenu
                                key={menu.id}
                                open
                                anchor={anchor}
                                entries={menu.items}
                                onClose={close}
                                onNavigateTop={navigateTop}
                                minWidth={menu.minWidth}
                                testId={menu.testId ? `${menu.testId}-menu` : undefined}
                                ariaLabel={mnemonicText(menu.label, menu.accel)}
                            />
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}
