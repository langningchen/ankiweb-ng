/**
 * Browser-local preferences owned by the options module.
 *
 * "Check for updates" mirrors desktop Anki's update.check_for_updates profile
 * option. The desktop app honours it on startup; in the browser we persist it
 * under an ankiweb-ng.* key so the startup / manual update check (and future
 * web-shell startup logic) can consult it via getCheckUpdatesPref().
 */
export const CHECK_UPDATES_STORAGE_KEY = "ankiweb-ng.checkUpdates";

export function getCheckUpdatesPref(): boolean {
    try {
        const raw = window.localStorage.getItem(CHECK_UPDATES_STORAGE_KEY);
        if (raw === "0" || raw === "false") return false;
    } catch {
        /* storage unavailable */
    }
    return true;
}

export function setCheckUpdatesPref(value: boolean): void {
    try {
        window.localStorage.setItem(CHECK_UPDATES_STORAGE_KEY, value ? "1" : "0");
    } catch {
        /* storage unavailable */
    }
}
