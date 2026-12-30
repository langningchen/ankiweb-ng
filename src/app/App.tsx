import { useEffect, useRef, useState } from "react";
import { Button, WinCloseIcon, cn } from "@/ui";
import { __t } from "@/i18n";
import { MainWindow } from "@/shell/MainWindow";
import { windowRegistry } from "@/shell/windows/registry";
import { useAppStore } from "./store";
import type { DialogKind, MainView, WindowKind } from "./store";
import { useAppHotkeys } from "./hotkeys";
import { DialogLayer, ToastHost } from "./dialogs";
import { SyncOverlayHost, triggerAutoSyncOnClose, triggerSync, useSyncAutoBridge, useSyncRefreshBridge } from "./syncBridge";
import { isWindowKind } from "./backend";
import { initPlugins } from "@/features/plugins";
import { runAutoUpdateCheck } from "./CheckUpdatesDialog";
import {
    DATA_CHANGED_STORAGE_KEY,
    broadcastDataChanged,
    parseScreenLocation,
    screenPath,
} from "./screenRoutes";
import ankiLogo from "@/assets/anki-logo-thin.png";
import ankiIcon from "@/assets/anki.png";
import "./app.css";
import "@/shell/windows/windows.css";

/* --------------------------------------------------------------------------
 * Screen layer for Anki's separate windows (添加 / 浏览 / 统计 / 牌组选项).
 *
 * Two presentations share one component:
 *  - Independent browser window (?popup=1, store.standalone): only the Anki
 *    client area, filling 100vw x 100vh. No web back bar; closing the last
 *    screen closes the browser window (store.closeWindow).
 *  - In-page fallback / deep links (same browser tab): a slim web-native back
 *    bar (34px) plus the client area filling the rest of the viewport.
 * -------------------------------------------------------------------------- */

function ScreenLayer() {
    const windows = useAppStore((s) => s.windows);
    const activeWindowId = useAppStore((s) => s.activeWindowId);
    const standalone = useAppStore((s) => s.standalone);
    const fullscreen = useAppStore((s) => s.fullscreen);
    const closeWindow = useAppStore((s) => s.closeWindow);
    const active = windows.find((w) => w.id === activeWindowId) ?? windows[windows.length - 1] ?? null;

    // Escape returns to the main window only in the in-page stack; inside a
    // dedicated browser window the content owns Escape (and the OS/browser
    // window owns closing), so we never close the popup on a stray Escape.
    useEffect(() => {
        if (!active || standalone) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            const state = useAppStore.getState();
            if (state.dialog) return;
            if (e.target instanceof Element && e.target.closest(".ui-menu, .ui-dialog-layer")) return;
            e.preventDefault();
            state.closeWindow(active.id);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [active, standalone]);

    if (!active) return null;
    const def = windowRegistry[active.kind];
    if (!def) return null;
    const Component = def.component;
    const title = def.title(active.params);

    return (
        <div
            className={cn("screen-layer", standalone && "is-standalone")}
            data-testid="screen-layer"
            data-standalone={standalone ? "1" : undefined}
        >
            {standalone ? null : (
                <div className={cn("screen-nav", fullscreen && "screen-nav--fullscreen")} data-testid="screen-nav">
                    {fullscreen ? (
                        <>
                            <div className="screen-nav__caption" data-testid="screen-title">
                                <img
                                    className="screen-nav__icon"
                                    src={ankiIcon}
                                    alt=""
                                    aria-hidden="true"
                                    draggable={false}
                                />
                                <span className="screen-nav__title">{__t(title)}</span>
                            </div>
                            <button
                                type="button"
                                className="screen-nav__close"
                                data-testid="screen-back"
                                aria-label="返回"
                                title="返回"
                                onClick={() => closeWindow(active.id)}
                            >
                                <WinCloseIcon size={10} />
                            </button>
                        </>
                    ) : (
                        <button
                            type="button"
                            className="screen-nav__back"
                            data-testid="screen-back"
                            onClick={() => closeWindow(active.id)}
                        >
                            <span aria-hidden="true">←</span> 返回
                        </button>
                    )}
                </div>
            )}
            <div className="screen-stage">
                <div
                    className="screen-frame"
                    data-testid={`window-${active.kind}`}
                    data-screen={active.kind}
                    role="region"
                    aria-label={title}
                >
                    <Component key={active.id} window={active} params={active.params} />
                </div>
            </div>
        </div>
    );
}

/* --------------------------------------------------------------------------
 * Exit screen (文件 > 退出)
 * -------------------------------------------------------------------------- */

function ExitScreen() {
    const relaunch = useAppStore((s) => s.relaunch);
    const exitApp = useAppStore((s) => s.exitApp);
    return (
        <div className="exit-screen" data-testid="exit-screen" role="dialog" aria-label="Anki 已退出">
            <div className="exit-screen__panel">
                <img className="exit-screen__logo" src={ankiLogo} alt="Anki" draggable={false} />
                <h1 className="exit-screen__title">Anki 已退出</h1>
                <p className="exit-screen__text">当前浏览器标签页无法由脚本自动关闭，您可以手动关闭它，或重新启动 Anki。</p>
                <div className="exit-screen__actions">
                    <Button variant="primary" data-autofocus data-testid="relaunch" onClick={relaunch}>
                        重新启动
                    </Button>
                    <Button
                        onClick={() => {
                            exitApp();
                        }}
                    >
                        保持退出状态
                    </Button>
                </div>
            </div>
        </div>
    );
}

/* --------------------------------------------------------------------------
 * App root
 * -------------------------------------------------------------------------- */

/** Throttle for cross-window data refreshes (focus / visibility / storage signal). */
const REFRESH_THROTTLE_MS = 450;

export function App() {
    const view = useAppStore((s) => s.view);
    const exited = useAppStore((s) => s.exited);
    const fullscreen = useAppStore((s) => s.fullscreen);
    const standalone = useAppStore((s) => s.standalone);
    const hasScreen = useAppStore((s) => s.windows.length > 0);
    const activeScreen = useAppStore((s) => s.windows.find((w) => w.id === s.activeWindowId) ?? s.windows[s.windows.length - 1] ?? null);
    const bootedRef = useRef(false);

    useAppHotkeys();
    useSyncRefreshBridge();
    useSyncAutoBridge(standalone);

    // Keep the URL in sync with the active screen in the in-page stack (push on
    // open, replace when closing so browser Back does not re-open a screen
    // closed via 返回/Esc). Independent popup windows keep their ?popup=1 URL.
    useEffect(() => {
        if (!bootedRef.current || standalone) return;
        let desired = activeScreen ? screenPath(activeScreen.kind, activeScreen.params) : "/";
        // Keep session flags (mock runtime, forced in-app windows) across screen URLs.
        const currentSearch = new URLSearchParams(window.location.search);
        const preservedParts: string[] = [];
        for (const key of ["mock", "windows"]) {
            const value = currentSearch.get(key);
            if (value == null) continue;
            // Valueless flags like "?mock" must stay valueless ("mock", not "mock=").
            preservedParts.push(value === "" ? key : `${key}=${encodeURIComponent(value)}`);
        }
        const preservedQs = preservedParts.join("&");
        if (preservedQs) desired += (desired.includes("?") ? "&" : "?") + preservedQs;
        const current = window.location.pathname + window.location.search;
        if (desired === current) return;
        const wasScreen = parseScreenLocation(window.location.pathname, window.location.search) !== null;
        if (!activeScreen && wasScreen) window.history.replaceState(null, "", desired);
        else window.history.pushState({ ankiScreen: activeScreen?.id ?? null }, "", desired);
    }, [activeScreen, standalone]);

    // Browser Back/Forward navigates between the main window and in-page screens.
    useEffect(() => {
        if (standalone) return;
        const onPopState = () => {
            const route = parseScreenLocation(window.location.pathname, window.location.search);
            const state = useAppStore.getState();
            if (route) {
                state.openWindow(route.kind, route.params, { inApp: true });
            } else {
                for (const w of [...state.windows]) state.closeWindow(w.id);
            }
        };
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [standalone]);

    // Initial data load + deep links (?view=overview&window=add&dialog=preferences)
    // and popup routes (/add?popup=1 ...). Deep links always open in-page screens;
    // popup documents already start with their screen pre-seeded by the store.
    useEffect(() => {
        let cancelled = false;
        const initialRoute = parseScreenLocation(window.location.pathname, window.location.search);
        if (initialRoute) {
            useAppStore.getState().openWindow(initialRoute.kind, initialRoute.params, { inApp: true });
        }
        const boot = async () => {
            const state = useAppStore.getState();
            await state.refreshAll();
            if (cancelled) return;
            const params = new URLSearchParams(window.location.search);
            const viewParam = params.get("view");
            const windowParam = params.get("window");
            const dialogParam = params.get("dialog");
            if (!standalone) {
                if (viewParam === "overview") {
                    const id = useAppStore.getState().activeDeckId ?? useAppStore.getState().currentDeckId;
                    if (id != null) await useAppStore.getState().openDeck(id);
                } else if (viewParam === "review") {
                    useAppStore.getState().startReview();
                } else if (viewParam && ["decks", "overview", "review"].includes(viewParam)) {
                    useAppStore.getState().setView(viewParam as MainView);
                }
                if (!initialRoute && windowParam) {
                    const kinds = windowParam.split(",");
                    for (const kind of kinds) {
                        if (isWindowKind(kind)) useAppStore.getState().openWindow(kind, undefined, { inApp: true });
                    }
                }
            }
            if (dialogParam) {
                useAppStore.getState().openDialog(dialogParam as DialogKind, {});
            }
            bootedRef.current = true;
        };
        void boot();
        return () => {
            cancelled = true;
        };
    }, [standalone]);

    // Cross-window data sync without relying on SharedWorker events: whenever
    // this window regains focus / becomes visible (main window after a popup
    // closes, or a popup after the main window edited something), refresh the
    // shared collection data (deck list, counts, overview) with a small
    // throttle. Popups also poke other windows via a storage signal on unload.
    // Never touches local edit fields: only the store is refreshed, and an
    // in-progress review session is left alone.
    useEffect(() => {
        let timer: number | null = null;
        let last = 0;
        const runRefresh = () => {
            if (document.visibilityState === "hidden") return;
            const state = useAppStore.getState();
            if (state.exited) return;
            void state.refreshAll().then(() => {
                const current = useAppStore.getState();
                if (!current.standalone && current.view === "overview") {
                    // Reload the overview counts/description shown over the deck browser.
                    useAppStore.setState({ studyRefreshKey: (current.studyRefreshKey ?? 0) + 1 });
                }
            });
        };
        const schedule = () => {
            const now = Date.now();
            const wait = Math.max(0, REFRESH_THROTTLE_MS - (now - last));
            if (timer != null) window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                timer = null;
                last = Date.now();
                runRefresh();
            }, wait);
        };
        const onVisibility = () => {
            if (document.visibilityState === "visible") schedule();
        };
        const onStorage = (e: StorageEvent) => {
            if (e.key === DATA_CHANGED_STORAGE_KEY) schedule();
        };
        const onPageHide = () => {
            if (standalone) {
                broadcastDataChanged();
            } else {
                // Best-effort autoSyncOnClose() only for the main window (not popups).
                triggerAutoSyncOnClose();
            }
        };
        window.addEventListener("focus", schedule);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("storage", onStorage);
        window.addEventListener("pagehide", onPageHide);
        return () => {
            if (timer != null) window.clearTimeout(timer);
            window.removeEventListener("focus", schedule);
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("storage", onStorage);
            window.removeEventListener("pagehide", onPageHide);
        };
    }, [standalone]);

    // Title for independent browser windows (the browser tab/window title).
    useEffect(() => {
        if (!standalone || !activeScreen) return;
        const def = windowRegistry[activeScreen.kind];
        if (def) document.title = `${def.title(activeScreen.params)} - Anki`;
    }, [standalone, activeScreen]);

    // Hooks for the Anki runtime: window.__ankiUi.navigate(...) etc.
    useEffect(() => {
        window.__ankiUi = {
            navigate: (screen, params) => {
                const state = useAppStore.getState();
                if (screen === "deckBrowser" || screen === "decks") state.setView("decks");
                else if (["overview", "review"].includes(screen)) state.setView(screen as MainView);
                // Programmatic navigation keeps the in-page stack (tests / deep links).
                else if (isWindowKind(screen)) state.openWindow(screen, params, { inApp: true });
            },
            openDialog: (dialog, params) => {
                useAppStore.getState().openDialog(dialog as DialogKind, params);
            },
            refresh: () => {
                void useAppStore.getState().refreshAll();
            },
            // Browser plugin API (features/plugins): toasts go through ToastHost.
            notify: (text, tone) => {
                useAppStore.getState().notify(text, (tone ?? "info") as "info" | "success" | "error");
            },
            openWindow: (kind, params) => {
                if (isWindowKind(kind)) useAppStore.getState().openWindow(kind, params ?? {});
            },
            // Programmatic sync trigger (used by the unofficial Auto Sync plugin; works even
            // when the toolbar button is not in the DOM, e.g. under an in-page screen).
            syncNow: () => {
                triggerSync();
            },
            // Reviewer back-side toggle (used by the unofficial Toggle front/back plugin).
            reviewerShowQuestion: () => {
                try {
                    window.dispatchEvent(new CustomEvent("ankiweb-ng:reviewer-show-question"));
                } catch {
                    /* ignore */
                }
            },
        };
        return () => {
            delete window.__ankiUi;
        };
    }, []);

    // Browser JS plugins: initialize the plugin runtime once after mount (every
    // window loads the user's installed plugins from localStorage), then emit
    // `main:ready` once (after initPlugins resolves) and announce screen changes.
    const [pluginsReady, setPluginsReady] = useState(false);
    useEffect(() => {
        let cancelled = false;
        void Promise.resolve(initPlugins())
            .then(() => {
                if (cancelled) return;
                setPluginsReady(true);
                window.ankiWebPlugins?.emit("main:ready", { view: useAppStore.getState().view });
            })
            .catch(() => {
                if (!cancelled) setPluginsReady(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // `screen:opened` plugin event: main window decks/overview/review and every
    // separate screen (in-page or popup).
    const lastScreenKeyRef = useRef<string | null>(null);
    useEffect(() => {
        if (!pluginsReady) return;
        const screenName = standalone || hasScreen ? (activeScreen?.kind ?? null) : "main";
        if (!screenName) return;
        const params = activeScreen?.params ?? {};
        const key = `${screenName}:${JSON.stringify(params)}`;
        if (lastScreenKeyRef.current === key) return;
        lastScreenKeyRef.current = key;
        window.ankiWebPlugins?.emit("screen:opened", { screen: screenName, params });
    }, [pluginsReady, standalone, hasScreen, activeScreen]);

    // Startup auto update check (首选项 → 检查程序更新, default on; 24h throttle;
    // skipped in popups / offline / automation; manual 帮助 → 检查更新 is unconditional).
    useEffect(() => {
        if (standalone) return;
        void runAutoUpdateCheck();
    }, [standalone]);

    // Surface core install failures as a toast (mock data stays usable).
    useEffect(() => {
        const onError = (event: Event) => {
            const detail = (event as CustomEvent<{ message?: string }>).detail;
            useAppStore.getState().notify(`Anki 核心初始化失败，已使用演示数据${detail?.message ? `：${detail.message}` : ""}`, "error");
        };
        window.addEventListener("anki-install-error", onError);
        return () => window.removeEventListener("anki-install-error", onError);
    }, []);

    // Keep the shell's fullscreen flag in sync with the browser. While in
    // JavaScript-initiated fullscreen, lock the keyboard so browser shortcuts
    // (e.g. Ctrl+Shift+N) reach the app; Chrome then requires holding Esc for
    // about two seconds to leave fullscreen (the standard keyboard-lock exit).
    useEffect(() => {
        type KeyboardLock = { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void };
        const keyboard = (): KeyboardLock | undefined =>
            typeof navigator !== "undefined" ? (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard : undefined;
        const onFsChange = () => {
            const active = document.fullscreenElement !== null;
            useAppStore.getState().setFullscreen(active);
            const kbd = keyboard();
            if (!kbd) return;
            if (active) {
                try {
                    void kbd
                        .lock?.()
                        .then(() => {
                            if (document.fullscreenElement !== null) {
                                useAppStore.getState().notify("全屏已锁定快捷键；长按 Esc 约 2 秒退出全屏。", "info");
                            }
                        })
                        .catch(() => undefined);
                } catch {
                    /* Keyboard Lock unsupported or permission denied. */
                }
            } else {
                try {
                    kbd.unlock?.();
                } catch {
                    /* ignore */
                }
            }
        };
        document.addEventListener("fullscreenchange", onFsChange);
        return () => {
            document.removeEventListener("fullscreenchange", onFsChange);
            try {
                keyboard()?.unlock?.();
            } catch {
                /* ignore */
            }
        };
    }, []);

    return (
        <div
            className={cn("app-root", fullscreen && "is-fullscreen", standalone && "is-standalone")}
            data-testid="app-root"
            data-view={view}
            data-has-screen={hasScreen ? "1" : undefined}
            data-standalone={standalone ? "1" : undefined}
        >
            {standalone ? <ScreenLayer /> : hasScreen ? <ScreenLayer /> : <MainWindow />}
            <DialogLayer />
            <SyncOverlayHost />
            <ToastHost />
            {exited ? <ExitScreen /> : null}
        </div>
    );
}
