import { useEffect } from "react";
import { useAppStore } from "./store";
import * as actions from "./actions";
import { triggerSync } from "./syncBridge";
import { getSyncRuntimeState } from "@/features/sync";

function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function inOverlayOrWindow(target: EventTarget | null): boolean {
    // A separate Anki screen (添加/浏览/统计/牌组选项) owns its own shortcuts;
    // the main window's non-global shortcuts do not apply while it is shown.
    if (document.querySelector(".screen-layer") !== null) return true;
    return target instanceof Element && target.closest(".ui-window, .ui-menu, .ui-dialog-layer") !== null;
}

/**
 * Global keyboard shortcuts matching the accelerators shown in the menus and
 * cursor tooltips (D/A/B/T/Y, "/", F, F1, F11, Ctrl+P, Ctrl+Shift+N, …).
 * Skipped while typing in fields or while a menu/dialog/window owns the keys.
 */
export function useAppHotkeys(): void {
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            const state = useAppStore.getState();
            if (state.exited) return;
            // Anki blocks interaction with the main window while the modal
            // sync progress is shown; only its Abort button/dialogs handle keys.
            if (getSyncRuntimeState().syncing) return;
            const typing = isTypingTarget(e.target);
            const menuOpen = document.querySelector(".ui-menu") !== null;
            const ctrl = e.ctrlKey || e.metaKey;
            const shift = e.shiftKey;
            const key = e.key.toLowerCase();

            // Escape: leave overview / review (dialogs, windows and menus handle their own).
            if (e.key === "Escape") {
                if (menuOpen || state.dialog || typing) return;
                if (inOverlayOrWindow(e.target) || inOverlayOrWindow(document.activeElement)) return;
                if (state.view === "review" || state.view === "overview") {
                    e.preventDefault();
                    state.backToDecks();
                }
                return;
            }

            if (ctrl && !e.altKey) {
                if (key === "q") {
                    e.preventDefault();
                    actions.exitAction();
                } else if (key === "p" && !shift) {
                    e.preventDefault();
                    state.openDialog("preferences");
                } else if (key === "e" && !shift) {
                    e.preventDefault();
                    state.openDialog("export", { deckId: state.activeDeckId ?? undefined });
                } else if (shift && key === "i") {
                    e.preventDefault();
                    state.openDialog("import");
                } else if (shift && key === "p") {
                    e.preventDefault();
                    state.openDialog("switchProfile");
                } else if (shift && key === "n") {
                    e.preventDefault();
                    state.openDialog("noteTypes");
                } else if (shift && key === "a") {
                    e.preventDefault();
                    state.openDialog("addons");
                } else if (key === "z" && !shift) {
                    if (!typing) {
                        e.preventDefault();
                        actions.undoAction();
                    }
                } else if ((key === "z" && shift) || key === "y") {
                    if (!typing) {
                        e.preventDefault();
                        actions.redoAction();
                    }
                } else if (key === "0") {
                    e.preventDefault();
                    actions.resetZoom();
                }
                return;
            }

            if (typing || state.dialog || menuOpen || e.altKey || ctrl) return;
            if (inOverlayOrWindow(document.activeElement)) return;

            if (e.key === "F1") {
                e.preventDefault();
                actions.openHelp();
                return;
            }
            if (e.key === "F11") {
                e.preventDefault();
                actions.toggleFullscreen();
                return;
            }
            if (e.key === "/") {
                e.preventDefault();
                state.openDialog("studyDeck");
                return;
            }
            if (key === "d") {
                e.preventDefault();
                state.setView("decks");
                return;
            }
            if (key === "a") {
                e.preventDefault();
                state.openWindow("add");
                return;
            }
            if (key === "b") {
                e.preventDefault();
                state.openWindow("browse");
                return;
            }
            if (key === "t") {
                e.preventDefault();
                state.openWindow("stats");
                return;
            }
            if (key === "y") {
                e.preventDefault();
                triggerSync();
                return;
            }
            if (key === "f") {
                e.preventDefault();
                state.openDialog("createFiltered");
                return;
            }

            if (state.view === "overview") {
                const target = e.target;
                const onControl = target instanceof Element && target.closest("button, a, input, select, textarea") !== null;
                if ((e.key === "Enter" || key === "s") && !onControl) {
                    e.preventDefault();
                    state.startReview();
                    return;
                }
                if (key === "o") {
                    e.preventDefault();
                    const id = state.activeDeckId ?? state.currentDeckId;
                    if (id != null) state.openWindow("deckOptions", { deckId: id });
                    return;
                }
                if (key === "c") {
                    e.preventDefault();
                    state.openDialog("customStudy", { deckId: state.activeDeckId ?? undefined });
                    return;
                }
            }
        };

        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);
}
