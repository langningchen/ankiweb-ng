/**
 * Browser-level "Distractions" preferences (Preferences → Appearance → Distractions).
 *
 * Stored in localStorage as JSON under `ankiweb-ng.distractions` and mirrored
 * to <html data-anki-*="1|0"> attributes so plain CSS (distractions.css) can
 * hide the review bars, disable motion and switch to the minimalist look
 * without re-rendering React. Applied at startup from src/main.tsx.
 */
export const DISTRACTIONS_STORAGE_KEY = "ankiweb-ng.distractions";

export interface DistractionPrefs {
    /** Hide the menu bar and top navigation pill while in the review view. */
    hideTopBar: boolean;
    /** Hide the reviewer bottom bar (edit/more/ratings/counts); keyboard shortcuts still work. */
    hideBottomBar: boolean;
    /** Disable UI animations/transitions. Desktop default: checked. */
    reduceMotion: boolean;
    /** Flatter, more compact look: no pill background/shadow, smaller radii, no shadows. */
    minimalist: boolean;
}

export const DEFAULT_DISTRACTION_PREFS: DistractionPrefs = {
    hideTopBar: false,
    hideBottomBar: false,
    reduceMotion: true,
    minimalist: false,
};

function storage(): Storage | null {
    try {
        if (typeof localStorage !== "undefined") return localStorage;
    } catch {
        // Accessing localStorage can throw in sandboxed iframes / private mode.
    }
    return null;
}

function toBool(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

/** Coerce a stored/partial value into a complete DistractionPrefs object. */
export function normalizeDistractionPrefs(raw: unknown): DistractionPrefs {
    const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return {
        hideTopBar: toBool(data.hideTopBar, DEFAULT_DISTRACTION_PREFS.hideTopBar),
        hideBottomBar: toBool(data.hideBottomBar, DEFAULT_DISTRACTION_PREFS.hideBottomBar),
        reduceMotion: toBool(data.reduceMotion, DEFAULT_DISTRACTION_PREFS.reduceMotion),
        minimalist: toBool(data.minimalist, DEFAULT_DISTRACTION_PREFS.minimalist),
    };
}

/** Read the stored distraction preferences (defaults when unset/unavailable). */
export function getDistractionPrefs(): DistractionPrefs {
    const store = storage();
    if (!store) return { ...DEFAULT_DISTRACTION_PREFS };
    try {
        const raw = store.getItem(DISTRACTIONS_STORAGE_KEY);
        if (!raw) return { ...DEFAULT_DISTRACTION_PREFS };
        return normalizeDistractionPrefs(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_DISTRACTION_PREFS };
    }
}

/** Mirror the preference onto <html data-anki-*> for the CSS rules. */
export function applyDistractionPrefs(prefs: DistractionPrefs = getDistractionPrefs()): DistractionPrefs {
    const normalized = normalizeDistractionPrefs(prefs);
    if (typeof document !== "undefined") {
        const root = document.documentElement;
        root.dataset.ankiHideTopBar = normalized.hideTopBar ? "1" : "0";
        root.dataset.ankiHideBottomBar = normalized.hideBottomBar ? "1" : "0";
        root.dataset.ankiReduceMotion = normalized.reduceMotion ? "1" : "0";
        root.dataset.ankiMinimalist = normalized.minimalist ? "1" : "0";
    }
    return normalized;
}

/** Persist a partial update, apply it immediately and return the resulting prefs. */
export function setDistractionPrefs(patch: Partial<DistractionPrefs>): DistractionPrefs {
    const current = getDistractionPrefs();
    const next = normalizeDistractionPrefs({ ...current, ...patch });
    const store = storage();
    if (store) {
        try {
            store.setItem(DISTRACTIONS_STORAGE_KEY, JSON.stringify(next));
        } catch {
            /* storage unavailable / quota exceeded */
        }
    }
    return applyDistractionPrefs(next);
}
