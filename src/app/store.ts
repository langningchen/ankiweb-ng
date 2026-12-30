import { create } from "zustand";
import { getToolbarSyncState, subscribeSyncRuntime } from "@/features/sync";
import { isInAppMode, isPopupLocation, parseScreenLocation, popupFeatures, screenPath, windowName } from "./screenRoutes";
import { DEFAULT_DECK_ID, getBackend, isWindowKind, onBackendChange, setBackend as registerBackend } from "./backend";
import type { CollectionBackend, DeckTreeNode, OverviewData, SyncState } from "./backend";
// Registers the built-in mock backend factory (used until the real adapter attaches).
import "./mockBackend";

/** Popup windows opened by this main window, keyed by window name (for reusing
 *  an already-open popup and forwarding new parameters to it). */
const popupWindows = new Map<string, Window>();

/* ==========================================================================
 * Public types (stable interface for feature modules)
 * ========================================================================== */

/** Screens rendered inside the main window. */
export type MainView = "decks" | "overview" | "review";

/** Modeless child windows opened above the main window. */
export type WindowKind = "add" | "browse" | "stats" | "deckOptions" | "pluginCatalog";

/** Modal dialogs managed by the shell / feature modules. */
export type DialogKind =
    | "createDeck"
    | "renameDeck"
    | "deleteDeck"
    | "studyDeck"
    | "customStudy"
    | "deckDescription"
    | "createFiltered"
    | "emptyCards"
    | "checkDatabase"
    | "checkMedia"
    | "noteTypes"
    | "editCurrent"
    | "checkUpdates"
    | "switchProfile"
    | "createBackup"
    | "restoreBackup"
    | "import"
    | "export"
    | "preferences"
    | "sync"
    | "about"
    | "addons"
    | "pluginSettings";

/**
 * Anything `setView` accepts: a main-window screen, or a child window kind
 * (in which case the window is opened instead of switching the main view).
 */
export type ViewTarget = MainView | WindowKind;

export interface WindowInstance {
    /** Stable id, e.g. "browse" or "deckOptions:12". */
    id: string;
    kind: WindowKind;
    params: Record<string, unknown>;
    x: number;
    y: number;
    z: number;
}

export interface DialogInstance {
    kind: DialogKind;
    params: Record<string, unknown>;
}

export interface ToastState {
    id: number;
    text: string;
    tone: "info" | "success" | "error";
}

export interface AppState {
    /* ---- data ---- */
    backend: CollectionBackend;
    view: MainView;
    /** Deck the user is currently viewing/studying (may differ from collection's current deck). */
    activeDeckId: number | null;
    /** Collection's currently selected deck id. */
    currentDeckId: number | null;
    decks: DeckTreeNode[];
    studiedToday: string;
    deckDataLoaded: boolean;
    loadingDecks: boolean;
    collapsedOverrides: Record<number, boolean>;
    overview: OverviewData | null;
    loadingOverview: boolean;
    sync: SyncState;
    /** Bumped when data changes underneath an open overview/review screen (e.g. after sync). */
    studyRefreshKey: number;

    /* ---- windows & dialogs ---- */
    windows: WindowInstance[];
    activeWindowId: string | null;
    dialog: DialogInstance | null;
    toast: ToastState | null;
    fullscreen: boolean;
    /** True after 文件 > 退出; shows the exit screen until 重新启动. */
    exited: boolean;
    /**
     * True when this page is an independent browser window opened with
     * ?popup=1: only the ScreenLayer is rendered, there is no back bar, and
     * closing the last screen closes the browser window.
     */
    standalone: boolean;

    /* ---- actions ---- */
    /** Replace the data backend (used by the Anki runtime adapter). */
    attachBackend: (backend: CollectionBackend) => void;
    /** Switch main view, or open a child window when given a WindowKind. */
    setView: (target: ViewTarget) => void;
    setActiveDeck: (deckId: number) => Promise<void>;
    /** Select a deck, load its overview and switch to the overview screen. */
    openDeck: (deckId: number) => Promise<void>;
    backToDecks: () => void;
    startReview: () => void;
    toggleDeckCollapsed: (deckId: number) => void;
    refreshDecks: () => Promise<void>;
    refreshOverview: (deckId?: number) => Promise<void>;
    refreshAll: () => Promise<void>;
    refreshSync: () => Promise<void>;
    createDeck: (name: string) => Promise<number>;
    renameDeck: (deckId: number, name: string) => Promise<void>;
    deleteDeck: (deckId: number) => Promise<void>;
    /** Move a deck under another deck (0 = top level). */
    reparentDeck: (deckId: number, newParentId: number) => Promise<void>;
    syncNow: () => Promise<void>;
    /**
     * Opens a separate screen. By default a browser window (popup) is opened
     * sharing the collection core; when popups are blocked, disabled
     * (?windows=inapp / ankiweb-ng.windows=inapp / __ankiForceInAppWindows) or
     * options.inApp is set, the in-page ScreenLayer stack is used instead.
     */
    openWindow: (kind: WindowKind, params?: Record<string, unknown>, options?: { inApp?: boolean }) => string;
    closeWindow: (id: string) => void;
    focusWindow: (id: string) => void;
    openDialog: (kind: DialogKind, params?: Record<string, unknown>) => void;
    closeDialog: () => void;
    notify: (text: string, tone?: ToastState["tone"]) => void;
    dismissToast: () => void;
    setFullscreen: (value: boolean) => void;
    exitApp: () => void;
    relaunch: () => void;
}

/* ==========================================================================
 * Helpers
 * ========================================================================== */

function applyCollapsed(nodes: DeckTreeNode[], overrides: Record<number, boolean>): DeckTreeNode[] {
    return nodes.map((node) => ({
        ...node,
        collapsed: overrides[node.id] ?? node.collapsed,
        children: applyCollapsed(node.children, overrides),
    }));
}

function findNode(nodes: DeckTreeNode[], deckId: number): DeckTreeNode | null {
    for (const node of nodes) {
        if (node.id === deckId) return node;
        const hit = findNode(node.children, deckId);
        if (hit) return hit;
    }
    return null;
}

function patchNode(nodes: DeckTreeNode[], deckId: number, patch: Partial<DeckTreeNode>): DeckTreeNode[] {
    return nodes.map((node) => {
        if (node.id === deckId) return { ...node, ...patch };
        return node.children.length ? { ...node, children: patchNode(node.children, deckId, patch) } : node;
    });
}

function errorMessage(err: unknown): string {
    if (err instanceof Error) return err.message;
    return String(err);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 0;
/** Guards against re-entrancy when attachBackend registers the backend again. */
let registeringBackend = false;

/* ==========================================================================
 * Store
 * ========================================================================== */

/** Stable window id: "add"/"browse"/"stats", "deckOptions:<deckId>". */
function windowIdFor(kind: WindowKind, params: Record<string, unknown>, state: Pick<AppState, "activeDeckId" | "currentDeckId">): string {
    return kind === "deckOptions" ? `deckOptions:${String(params.deckId ?? state.activeDeckId ?? state.currentDeckId ?? "current")}` : kind;
}

/** ?popup=1 windows render only their screen from the very first frame. */
const initialStandalone = typeof window !== "undefined" && isPopupLocation();
function initialStandaloneWindows(): WindowInstance[] {
    if (!initialStandalone) return [];
    const route = parseScreenLocation();
    if (!route) return [];
    const params = route.kind === "deckOptions" && route.params.deckId == null ? { ...route.params, deckId: 1 } : route.params;
    const id = windowIdFor(route.kind, params, { activeDeckId: null, currentDeckId: null });
    return [{ id, kind: route.kind, params, x: 0, y: 0, z: 101 }];
}
const initialWindows = initialStandaloneWindows();

export const useAppStore = create<AppState>()((set, get) => ({
    backend: getBackend(),
    view: "decks",
    activeDeckId: null,
    currentDeckId: null,
    decks: [],
    studiedToday: "",
    deckDataLoaded: false,
    loadingDecks: false,
    collapsedOverrides: {},
    overview: null,
    loadingOverview: false,
    sync: { status: "idle" },
    studyRefreshKey: 0,

    windows: initialWindows,
    activeWindowId: initialWindows.length > 0 ? initialWindows[0].id : null,
    dialog: null,
    toast: null,
    fullscreen: false,
    exited: false,
    standalone: initialStandalone,

    attachBackend: (backend) => {
        if (get().backend === backend) return;
        registeringBackend = true;
        try {
            registerBackend(backend);
        } finally {
            registeringBackend = false;
        }
        set({ backend, deckDataLoaded: false, activeDeckId: null, overview: null, view: "decks" });
        void get().refreshAll();
    },

    setView: (target) => {
        if (isWindowKind(target)) {
            get().openWindow(target, target === "deckOptions" ? { deckId: get().activeDeckId ?? undefined } : {});
            return;
        }
        const state = get();
        const previous = state.view;
        if (previous === target) return;
        set({ view: target });
        if (target === "overview") {
            const id = state.activeDeckId ?? state.currentDeckId;
            if (state.overview?.deckId !== id || !state.overview) {
                void get().refreshOverview(id ?? undefined);
            }
        } else if (target === "decks") {
            void get().refreshDecks();
        } else if (target === "review") {
            // Review needs the overview counts for the active deck as well.
            if (!state.overview) void get().refreshOverview();
        }
    },

    setActiveDeck: async (deckId) => {
        set({ activeDeckId: deckId });
        try {
            await get().backend.selectDeck(deckId);
        } catch (err) {
            get().notify(errorMessage(err), "error");
        }
        await get().refreshDecks();
        if (get().view === "overview" || get().view === "review") {
            await get().refreshOverview(deckId);
        }
    },

    openDeck: async (deckId) => {
        set({ activeDeckId: deckId, view: "overview" });
        try {
            await get().backend.selectDeck(deckId);
        } catch (err) {
            get().notify(errorMessage(err), "error");
        }
        await Promise.all([get().refreshDecks(), get().refreshOverview(deckId)]);
    },

    backToDecks: () => {
        set({ view: "decks" });
        void get().refreshDecks();
    },

    startReview: () => {
        set({ view: "review" });
    },

    toggleDeckCollapsed: (deckId) => {
        const node = findNode(get().decks, deckId);
        if (!node) return;
        const next = !node.collapsed;
        set((state) => ({
            collapsedOverrides: { ...state.collapsedOverrides, [deckId]: next },
            decks: patchNode(state.decks, deckId, { collapsed: next }),
        }));
        const backend = get().backend;
        if (backend.setDeckCollapsed) {
            void backend.setDeckCollapsed(deckId, next).catch(() => undefined);
        }
    },

    refreshDecks: async () => {
        const backend = get().backend;
        set({ loadingDecks: true });
        try {
            const data = await backend.getDeckBrowser();
            if (get().backend !== backend) return;
            const overrides = get().collapsedOverrides;
            set((state) => ({
                decks: applyCollapsed(data.decks, overrides),
                currentDeckId: data.currentDeckId,
                studiedToday: data.studiedToday,
                activeDeckId: state.activeDeckId ?? data.currentDeckId,
                deckDataLoaded: true,
            }));
        } catch (err) {
            if (get().backend === backend) get().notify(errorMessage(err), "error");
        } finally {
            if (get().backend === backend) set({ loadingDecks: false });
        }
    },

    refreshOverview: async (deckId) => {
        const backend = get().backend;
        const id = deckId ?? get().activeDeckId ?? get().currentDeckId ?? DEFAULT_DECK_ID;
        set({ loadingOverview: true });
        try {
            const overview = await backend.getOverview(id);
            if (get().backend !== backend) return;
            // Ignore stale responses after the user picked another deck.
            const stillCurrent = (get().activeDeckId ?? get().currentDeckId) === id || get().activeDeckId === null;
            if (stillCurrent) {
                set((state) => ({ overview, activeDeckId: state.activeDeckId ?? overview.deckId }));
            }
        } catch (err) {
            if (get().backend === backend) get().notify(errorMessage(err), "error");
        } finally {
            if (get().backend === backend) set({ loadingOverview: false });
        }
    },

    refreshAll: async () => {
        await Promise.all([get().refreshDecks(), get().refreshSync()]);
        if (get().view === "overview") await get().refreshOverview();
    },

    refreshSync: async () => {
        try {
            set({ sync: getToolbarSyncState() });
        } catch {
            /* Sync status is best-effort; errors surface when the user syncs. */
        }
    },

    createDeck: async (name) => {
        const id = await get().backend.createDeck(name);
        await get().refreshDecks();
        return id;
    },

    renameDeck: async (deckId, name) => {
        await get().backend.renameDeck(deckId, name);
        await get().refreshDecks();
        if (get().overview?.deckId === deckId) await get().refreshOverview(deckId);
    },

    deleteDeck: async (deckId) => {
        await get().backend.deleteDeck(deckId);
        const state = get();
        if (state.activeDeckId === deckId) {
            set({ activeDeckId: null, overview: null, view: "decks" });
        }
        await get().refreshDecks();
        if (get().view === "overview" && get().activeDeckId) await get().refreshOverview();
    },

    reparentDeck: async (deckId, newParentId) => {
        const backend = get().backend;
        if (typeof backend.reparentDeck !== "function") {
            throw new Error("当前后端不支持移动牌组。");
        }
        await backend.reparentDeck(deckId, newParentId);
        await get().refreshDecks();
        if (get().view === "overview" && get().activeDeckId) await get().refreshOverview();
    },

    syncNow: async () => {
        const state = get();
        if (state.sync.status === "syncing") return;
        set({ sync: { ...state.sync, status: "syncing" } });
        try {
            const next = await state.backend.sync();
            if (get().backend !== state.backend) return;
            set({ sync: next });
            await get().refreshDecks();
            if (next.status === "error") {
                get().notify(next.message ?? "同步失败。", "error");
            } else {
                get().notify("同步完成。", "success");
            }
        } catch (err) {
            if (get().backend !== state.backend) return;
            set({ sync: { status: "error", message: errorMessage(err), account: state.sync.account } });
            get().notify(`同步失败：${errorMessage(err)}`, "error");
        }
    },

    openWindow: (kind, params = {}, options = {}) => {
        const state = get();
        // 牌组选项 always needs a concrete deck id (used for the popup URL, window
        // name and window id).
        const effectiveParams =
            kind === "deckOptions" && params.deckId == null
                ? { ...params, deckId: state.activeDeckId ?? state.currentDeckId ?? 1 }
                : params;
        const id = windowIdFor(kind, effectiveParams, state);
        // Default behaviour for UI actions: a real browser window (popup) that
        // shares the collection core. Deep links / window.__ankiUi.navigate pass
        // options.inApp; ?windows=inapp & friends force the in-page stack.
        // While the app is in JS fullscreen, opening a browser popup would make
        // Chrome exit fullscreen (a fullscreen page may not own a second window),
        // so fullscreen actions reuse the in-page ScreenLayer and keep fullscreen.
        const fullscreenActive =
            state.fullscreen || (typeof document !== "undefined" && document.fullscreenElement !== null);
        // "Get Add-ons…" always opens a real browser window (never an in-app dialog),
        // unless it is an explicit deep link (options.inApp).
        const forcePopup = kind === "pluginCatalog" && !options.inApp;
        if (forcePopup || (!options.inApp && !isInAppMode() && !fullscreenActive)) {
            let url = screenPath(kind, effectiveParams, { popup: true });
            // Keep the demo runtime flag for ?mock sessions (no effect in production).
            try {
                if (new URLSearchParams(window.location.search).has("mock")) {
                    url += `${url.includes("?") ? "&" : "?"}mock`;
                }
            } catch {
                /* ignore */
            }
            const name = windowName(kind, effectiveParams);
            const features = popupFeatures(kind);
            // Reuse an already-open popup for the same screen and forward the new
            // parameters (e.g. clicking another heatmap day re-searches an open
            // Browse popup) instead of leaving it on the old search.
            const existingPopup = popupWindows.get(name);
            if (existingPopup && !existingPopup.closed) {
                try {
                    existingPopup.focus();
                    existingPopup.postMessage({ type: "ankiweb-ng:open-window", kind, params: effectiveParams }, window.location.origin);
                } catch {
                    /* popup may be cross-origin or closed */
                }
                return id;
            }
            let popup: Window | null = null;
            try {
                popup = window.open(url, name, features);
            } catch {
                popup = null;
            }
            if (popup) {
                popupWindows.set(name, popup);
                try {
                    popup.focus();
                } catch {
                    /* focus may be refused; the window is still open */
                }
                // The main window stays on its current view; the popup owns its screen.
                return id;
            }
            // Popup blocked / unsupported → fall through to the in-page stack so
            // the feature is never lost.
        }
        params = effectiveParams;
        const existing = state.windows.find((w) => w.id === id);
        const topZ = state.windows.reduce((max, w) => Math.max(max, w.z), 100);
        if (existing) {
            set({
                windows: state.windows.map((w) =>
                    w.id === id ? { ...w, params: { ...w.params, ...params }, z: topZ + 1 } : w,
                ),
                activeWindowId: id,
            });
            return id;
        }
        const index = state.windows.length;
        // The browser window is much wider than the others; anchor it near the
        // left edge so it fits a 1280x840 viewport without being clipped.
        const cascade =
            kind === "browse"
                ? { x: 40 + (index % 3) * 20, y: 24 + (index % 3) * 18 }
                : { x: 104 + (index % 5) * 30, y: 70 + (index % 5) * 28 };
        const win: WindowInstance = { id, kind, params, ...cascade, z: topZ + 1 };
        set({ windows: [...state.windows, win], activeWindowId: id });
        return id;
    },

    closeWindow: (id) => {
        const state = get();
        const remaining = state.windows.filter((w) => w.id !== id);
        let activeWindowId = state.activeWindowId;
        if (activeWindowId === id) {
            const top = remaining.reduce<WindowInstance | null>((best, w) => (!best || w.z > best.z ? w : best), null);
            activeWindowId = top ? top.id : null;
        }
        set({ windows: remaining, activeWindowId });
        // Independent browser window (?popup=1): closing its last screen closes
        // the window itself (Anki's Add/Stats/DeckOptions have no return screen).
        if (state.standalone && remaining.length === 0) {
            window.setTimeout(() => {
                try {
                    window.close();
                } catch {
                    /* ignore */
                }
                window.setTimeout(() => {
                    if (!window.closed) {
                        try {
                            window.location.replace("/");
                        } catch {
                            /* ignore */
                        }
                    }
                }, 150);
            }, 0);
        }
    },

    focusWindow: (id) => {
        const state = get();
        const target = state.windows.find((w) => w.id === id);
        if (!target) return;
        const topZ = state.windows.reduce((max, w) => Math.max(max, w.z), 100);
        if (state.activeWindowId === id && target.z === topZ) return;
        set({
            windows: state.windows.map((w) => (w.id === id ? { ...w, z: topZ + 1 } : w)),
            activeWindowId: id,
        });
    },

    openDialog: (kind, params = {}) => {
        set({ dialog: { kind, params } });
    },

    closeDialog: () => {
        set({ dialog: null });
    },

    notify: (text, tone = "info") => {
        if (toastTimer) clearTimeout(toastTimer);
        const toast: ToastState = { id: ++toastSeq, text, tone };
        set({ toast });
        toastTimer = setTimeout(() => {
            if (get().toast?.id === toast.id) set({ toast: null });
            toastTimer = null;
        }, 2600);
    },

    dismissToast: () => {
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = null;
        set({ toast: null });
    },

    setFullscreen: (value) => {
        set({ fullscreen: value });
    },

    exitApp: () => {
        set({ exited: true, windows: [], activeWindowId: null, dialog: null, toast: null });
        // Browsers only allow scripts to close windows they opened; ignore failures.
        try {
            window.close();
        } catch {
            /* ignore */
        }
    },

    relaunch: () => {
        set({ exited: false, view: "decks", activeDeckId: null, overview: null });
        void get().refreshAll();
    },
}));

/* Keep the main-window toolbar sync indicator in step with the sync feature. */
subscribeSyncRuntime(() => {
    try {
        useAppStore.setState({ sync: getToolbarSyncState() });
    } catch {
        /* best effort */
    }
});

/* When the Anki runtime registers a real backend (even after the store was
 * created with the mock), adopt it and refresh all data. */
onBackendChange((backend) => {
    if (registeringBackend) return;
    const state = useAppStore.getState();
    if (state.backend !== backend) state.attachBackend(backend);
});

/* ==========================================================================
 * Selectors & convenience hooks
 * ========================================================================== */

/** Deck name for the active deck (from the overview or the deck tree). */
export function selectActiveDeckName(state: AppState): string {
    const id = state.activeDeckId ?? state.currentDeckId;
    if (state.overview && state.overview.deckId === id) return state.overview.deckName;
    if (id == null) return "";
    const find = (nodes: DeckTreeNode[]): string | null => {
        for (const node of nodes) {
            if (node.id === id) return node.name;
            const hit = find(node.children);
            if (hit) return hit;
        }
        return null;
    };
    return find(state.decks) ?? "";
}

export function selectDeckById(state: AppState, deckId: number | null): DeckTreeNode | null {
    if (deckId == null) return null;
    return findNode(state.decks, deckId);
}
