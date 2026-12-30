/**
 * Anki Web NG built-in plugin catalog.
 *
 * These are unofficial, user-made web recreations of popular desktop add-ons,
 * maintained by the Anki Web NG project. They are NOT Anki official plugins and
 * are not affiliated with Anki or the original add-on authors.
 *
 * Each entry maps to a single-file ES module shipped in `public/plugins/`.
 * `name` and `version` must match the module's exported manifest so installed
 * copies can be detected and refreshed when a newer build ships.
 */

export interface BuiltinPluginEntry {
    /** Stable short id (also the file basename without `.js`). */
    slug: string;
    /** Script file name under `public/plugins/`. */
    file: string;
    /** English display name; must equal the plugin module's manifest.name. */
    name: string;
    /** Catalog version; must equal the plugin module's manifest.version. */
    version: string;
    /** Short English description of the unofficial web port. */
    description: string;
    /** Reference to the desktop add-on this is an unofficial recreation of. */
    original: string;
}

export const BUILTIN_PLUGINS: BuiltinPluginEntry[] = [
    {
        slug: "auto-sync",
        file: "auto-sync.js",
        name: "Auto Sync",
        version: "3.1.0",
        description: "Syncs automatically after operations and while idle, with options and a log window.",
        original: "Auto Sync (501542723)",
    },
    {
        slug: "enhance-main-window",
        file: "enhance-main-window.js",
        name: "Enhance main window",
        version: "4.1.0",
        description: "Adds customizable statistics columns to the deck browser.",
        original: "Enhance main window (877182321)",
    },
    {
        slug: "fsrs-helper",
        file: "fsrs-helper.js",
        name: "FSRS Helper",
        version: "1.1.0",
        description: "Reschedule, postpone/advance, disperse siblings, easy days and FSRS stats tools.",
        original: "FSRS Helper (759844606)",
    },
    {
        slug: "hide-mouse-cursor",
        file: "hide-mouse-cursor.js",
        name: "Hide Mouse Cursor",
        version: "1.3.0",
        description: "Hides the mouse cursor during review or fullscreen.",
        original: "Hide Mouse Cursor (694959714)",
    },
    {
        slug: "progress-bar",
        file: "progress-bar.js",
        name: "Progress Bar",
        version: "2.4.0",
        description: "Shows review progress (passed/total, percentage, remaining time) with themes.",
        original: "Progress Bar for Anki (1708250053)",
    },
    {
        slug: "review-heatmap",
        file: "review-heatmap.js",
        name: "Review Heatmap",
        version: "3.2.0",
        description: "GitHub-style review heatmap and future due forecast.",
        original: "Review Heatmap (1771074083)",
    },
    {
        slug: "swiftanki",
        file: "swiftanki.js",
        name: "SwiftAnki",
        version: "1.3.0",
        description: "Keyboard navigation and shortcuts for the deck browser.",
        original: "SwiftAnki (1467361433)",
    },
    {
        slug: "toggle-front-back",
        file: "toggle-front-back.js",
        name: "Toggle front and back card",
        version: "1.1.0",
        description: "Press c or Ctrl+; to toggle between the question and answer.",
        original: "Toggle front and back card (1240106570)",
    },
];

/** Absolute URL of a built-in plugin script for the given app origin/base URL. */
export function builtinPluginUrl(entry: BuiltinPluginEntry, origin: string, baseUrl = "/"): string {
    const base = baseUrl && baseUrl.endsWith("/") ? baseUrl : `${baseUrl || "/"}/`;
    return new URL(`${base}plugins/${entry.file}`, origin).toString();
}

/** Whether an installed plugin record corresponds to this catalog entry. */
export function isBuiltinPluginInstalled(
    entry: BuiltinPluginEntry,
    installed: Array<{ name: string }>,
): boolean {
    return installed.some((plugin) => plugin.name === entry.name);
}

/** Find the catalog entry for an installed record (including legacy pre-English names). */
export function findBuiltinPluginEntry(name: string): BuiltinPluginEntry | null {
    const text = String(name ?? "");
    for (const entry of BUILTIN_PLUGINS) {
        if (text === entry.name || text.includes(entry.name)) return entry;
    }
    return null;
}
