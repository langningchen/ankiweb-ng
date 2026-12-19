/**
 * Appearance / theme management.
 *
 * Preference is persisted in localStorage under `ankiweb-ng.theme`
 * ("system" | "light" | "dark", default "system"). The resolved theme is
 * mirrored to <html data-theme="light|dark"> (see styles/tokens.css) and
 * <html style="color-scheme">. `system` follows prefers-color-scheme live.
 */
export const THEME_STORAGE_KEY = "ankiweb-ng.theme";
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<(resolved: ResolvedTheme, preference: ThemePreference) => void>();
let mediaQuery: MediaQueryList | null = null;
let mediaBound = false;

function storageGet(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function storageSet(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        /* ignore */
    }
}

function systemPrefersDark(): boolean {
    try {
        return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
    } catch {
        return false;
    }
}

/** Stored preference ("system" by default; unknown values fall back to "system"). */
export function getThemePreference(): ThemePreference {
    const raw = storageGet(THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

/** Resolve a preference to the concrete theme currently in effect. */
export function resolveTheme(preference: ThemePreference = getThemePreference()): ResolvedTheme {
    if (preference === "dark") return "dark";
    if (preference === "light") return "light";
    return systemPrefersDark() ? "dark" : "light";
}

/** The theme currently applied to the document. */
export function getTheme(): ResolvedTheme {
    return resolveTheme(getThemePreference());
}

/** Alias used by some callers: the concrete theme in effect. */
export const getResolvedTheme = getTheme;

function notify(resolved: ResolvedTheme, preference: ThemePreference): void {
    for (const listener of listeners) {
        try {
            listener(resolved, preference);
        } catch (err) {
            console.warn("[theme] listener failed", err);
        }
    }
}

/** Apply the given (or stored) preference to <html> and return the resolved theme. */
export function applyTheme(preference: ThemePreference = getThemePreference()): ResolvedTheme {
    const resolved = resolveTheme(preference);
    if (typeof document !== "undefined") {
        const root = document.documentElement;
        root.dataset.theme = resolved;
        root.style.colorScheme = resolved;
    }
    return resolved;
}

/**
 * Change the theme. Persists the preference (unless persist=false), applies it
 * immediately (no reload needed) and notifies listeners. Returns the resolved theme.
 */
export function setTheme(preference: ThemePreference, options: { persist?: boolean } = {}): ResolvedTheme {
    const next: ThemePreference = preference === "light" || preference === "dark" || preference === "system" ? preference : "system";
    if (options.persist !== false) storageSet(THEME_STORAGE_KEY, next);
    const resolved = applyTheme(next);
    notify(resolved, next);
    return resolved;
}

/** Subscribe to theme changes (setTheme or system preference change). Returns an unsubscribe fn. */
export function onThemeChange(listener: (resolved: ResolvedTheme, preference: ThemePreference) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * Initialise the theme at boot: apply the stored preference and keep "system"
 * in sync with the OS setting in real time. Idempotent.
 */
export function initTheme(): ResolvedTheme {
    const preference = getThemePreference();
    const resolved = applyTheme(preference);
    if (!mediaBound && typeof window !== "undefined" && typeof window.matchMedia === "function") {
        mediaBound = true;
        try {
            mediaQuery = window.matchMedia(DARK_QUERY);
            const onChange = () => {
                const pref = getThemePreference();
                if (pref === "system") {
                    const next = applyTheme("system");
                    notify(next, "system");
                }
            };
            if (typeof mediaQuery.addEventListener === "function") mediaQuery.addEventListener("change", onChange);
            else if (typeof (mediaQuery as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener === "function") {
                (mediaQuery as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(onChange);
            }
        } catch {
            /* matchMedia unavailable */
        }
    }
    return resolved;
}

/** Test / tooling surface (exposed as window.__ankiTheme in main.tsx). */
export const themeDebug = {
    getPreference: getThemePreference,
    getTheme,
    resolveTheme,
    setTheme,
    applyTheme,
    onThemeChange,
    THEME_STORAGE_KEY,
};
