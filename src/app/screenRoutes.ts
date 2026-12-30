import type { WindowKind } from "./store";

/**
 * URL routes, popup helpers and window-mode switches for Anki's separate
 * screens (添加 / 浏览 / 统计 / 牌组选项).
 *
 * Model (see docs/audit/screen-refactor.md):
 *  - UI click on 添加/浏览/统计/牌组选项 opens a real browser window (popup)
 *    at /add?popup=1 etc. The window shares the collection core with the main
 *    window (SharedWorker when available, storage/focus sync otherwise).
 *  - Deep links (/browse, /stats, ...) and window.__ankiUi.navigate() default
 *    to the in-page ScreenLayer stack so tests and direct links keep working.
 *  - ?windows=inapp, localStorage ankiweb-ng.windows=inapp or
 *    window.__ankiForceInAppWindows = true force the in-page stack everywhere.
 *  - If window.open is blocked (returns null) openWindow falls back to the
 *    in-page stack automatically.
 */

export interface ScreenRoute {
    kind: WindowKind;
    params: Record<string, unknown>;
}

const SCREEN_PATHS: Record<Exclude<WindowKind, "deckOptions">, string> = {
    add: "/add",
    browse: "/browse",
    stats: "/stats",
    pluginCatalog: "/plugin-catalog",
};

/** localStorage key that forces in-page screens ("inapp"). */
export const WINDOWS_MODE_STORAGE_KEY = "ankiweb-ng.windows";
/** Query parameter that forces in-page screens (?windows=inapp). */
export const IN_APP_QUERY_VALUE = "inapp";

export type WindowsMode = "popup" | "inapp";

/** Stored preference for how Add / Browse / Stats / Deck Options open. */
export function getWindowsMode(): WindowsMode {
    try {
        return window.localStorage.getItem(WINDOWS_MODE_STORAGE_KEY) === IN_APP_QUERY_VALUE ? "inapp" : "popup";
    } catch {
        return "popup";
    }
}

export function setWindowsMode(mode: WindowsMode): void {
    try {
        if (mode === "inapp") window.localStorage.setItem(WINDOWS_MODE_STORAGE_KEY, IN_APP_QUERY_VALUE);
        else window.localStorage.removeItem(WINDOWS_MODE_STORAGE_KEY);
    } catch {
        /* storage unavailable (privacy mode) */
    }
}

/** True when this document was opened as an independent browser window. */
export function isPopupLocation(search: string = window.location.search): boolean {
    try {
        return new URLSearchParams(search).get("popup") === "1";
    } catch {
        return false;
    }
}

/** True when UI actions must open screens in the current page instead of popups. */
export function isInAppMode(search: string = window.location.search): boolean {
    try {
        const params = new URLSearchParams(search);
        if (params.get("windows") === IN_APP_QUERY_VALUE) return true;
    } catch {
        /* ignore */
    }
    const forced = (window as unknown as { __ankiForceInAppWindows?: boolean }).__ankiForceInAppWindows;
    if (forced === true) return true;
    try {
        if (window.localStorage.getItem(WINDOWS_MODE_STORAGE_KEY) === IN_APP_QUERY_VALUE) return true;
    } catch {
        /* localStorage can be unavailable (privacy mode) */
    }
    return false;
}

function numberParam(query: URLSearchParams, key: string): number | undefined {
    const raw = query.get(key);
    if (raw == null || raw === "") return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
}

/** Serializes a screen + its params into a URL path (+ query). */
export function screenPath(kind: WindowKind, params: Record<string, unknown> = {}, options: { popup?: boolean } = {}): string {
    const query = new URLSearchParams();
    if (kind === "deckOptions") {
        if (params.deckId != null && params.deckId !== "") query.set("deck", String(params.deckId));
    } else if (kind === "add") {
        if (params.deckId != null && params.deckId !== "") query.set("deck", String(params.deckId));
        if (params.copyNoteId != null && params.copyNoteId !== "") query.set("copyNote", String(params.copyNoteId));
    } else if (kind === "browse") {
        const search = typeof params.initialSearch === "string" ? params.initialSearch : typeof params.search === "string" ? params.search : "";
        if (search) query.set("search", search);
    } else if (kind === "stats") {
        if (typeof params.search === "string" && params.search) query.set("search", params.search);
        if (typeof params.days === "number" && Number.isFinite(params.days)) query.set("days", String(params.days));
    }
    if (options.popup) query.set("popup", "1");
    const base = kind === "deckOptions" ? "/deck-options" : SCREEN_PATHS[kind];
    const qs = query.toString();
    return base + (qs ? `?${qs}` : "");
}

/** Parses a screen URL (pathname + search) back into { kind, params }. */
export function parseScreenLocation(
    pathname: string = window.location.pathname,
    search: string = window.location.search,
): ScreenRoute | null {
    const query = new URLSearchParams(search);
    if (pathname === "/add") {
        const params: Record<string, unknown> = {};
        const deck = numberParam(query, "deck");
        if (deck != null) params.deckId = deck;
        const copyNote = numberParam(query, "copyNote");
        if (copyNote != null) params.copyNoteId = copyNote;
        return { kind: "add", params };
    }
    if (pathname === "/browse") {
        const searchText = query.get("search");
        return { kind: "browse", params: searchText ? { initialSearch: searchText } : {} };
    }
    if (pathname === "/stats") {
        const params: Record<string, unknown> = {};
        const searchText = query.get("search");
        const days = numberParam(query, "days");
        if (searchText) params.search = searchText;
        if (days != null) params.days = days;
        return { kind: "stats", params };
    }
    if (pathname === "/deck-options") {
        const deck = numberParam(query, "deck");
        return { kind: "deckOptions", params: deck != null ? { deckId: deck } : {} };
    }
    if (pathname === "/plugin-catalog") {
        return { kind: "pluginCatalog", params: {} };
    }
    return null;
}

/** Browser window name: same target reuses/focuses the existing window; decks differ. */
export function windowName(kind: WindowKind, params: Record<string, unknown> = {}): string {
    if (kind === "deckOptions") {
        const deckId = params.deckId;
        return deckId != null && deckId !== "" ? `anki-deck-options-${String(deckId)}` : "anki-deck-options";
    }
    return `anki-${kind}`;
}

/** Target sizes for the independent browser windows (clamped to the screen). */
const POPUP_SIZES: Record<WindowKind, { width: number; height: number }> = {
    add: { width: 900, height: 750 },
    browse: { width: 1300, height: 900 },
    stats: { width: 950, height: 900 },
    deckOptions: { width: 950, height: 900 },
    pluginCatalog: { width: 760, height: 700 },
};

/** window.open features: sized, centred, resizable popup capped to the available screen. */
export function popupFeatures(kind: WindowKind): string {
    const screenObj = (typeof window !== "undefined" ? window.screen : undefined) as
        | (Screen & { availLeft?: number; availTop?: number })
        | undefined;
    const availWidth = Math.max(640, Math.floor(screenObj?.availWidth ?? 1280));
    const availHeight = Math.max(480, Math.floor(screenObj?.availHeight ?? 840));
    const target = POPUP_SIZES[kind];
    const margin = 24;
    const width = Math.max(320, Math.min(target.width, availWidth - margin * 2));
    const height = Math.max(240, Math.min(target.height, availHeight - margin * 2));
    const availLeft = Number.isFinite(screenObj?.availLeft) ? Number(screenObj?.availLeft) : 0;
    const availTop = Number.isFinite(screenObj?.availTop) ? Number(screenObj?.availTop) : 0;
    const left = Math.max(0, Math.round(availLeft + (availWidth - width) / 2));
    const top = Math.max(0, Math.round(availTop + (availHeight - height) / 2));
    return ["popup=yes", "resizable=yes", "scrollbars=yes", `width=${width}`, `height=${height}`, `left=${left}`, `top=${top}`].join(",");
}

/** localStorage key written by popup windows before unloading to poke other windows. */
export const DATA_CHANGED_STORAGE_KEY = "ankiweb-ng.data-changed";

/** Signals other same-origin windows that collection data may have changed. */
export function broadcastDataChanged(): void {
    try {
        window.localStorage.setItem(DATA_CHANGED_STORAGE_KEY, `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);
    } catch {
        /* storage unavailable: focus refresh still covers the common case */
    }
}
