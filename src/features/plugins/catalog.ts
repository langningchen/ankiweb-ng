/**
 * Anki Web NG built-in plugin catalog.
 *
 * These are unofficial, user-made web recreations of popular desktop add-ons,
 * maintained by the Anki Web NG project. They are NOT Anki official plugins and
 * are not affiliated with Anki or the original add-on authors.
 *
 * Each entry maps to a single-file ES module shipped in `public/plugins/`.
 * The `name` field must match the `manifest.name` exported by that file so the
 * Add-ons dialog can detect an already-installed copy. Names and descriptions
 * are kept English-first; the dialog chrome is localized via __t.
 */

export interface BuiltinPluginEntry {
    /** Stable short id (also the file basename without `.js`). */
    slug: string;
    /** Script file name under `public/plugins/`. */
    file: string;
    /** English display name; must equal the plugin module's manifest.name. */
    name: string;
    /** English description of the unofficial web port. */
    description: string;
    /** Reference to the desktop add-on this is an unofficial recreation of. */
    original: string;
}

export const BUILTIN_PLUGINS: BuiltinPluginEntry[] = [
    {
        slug: "auto-sync",
        file: "auto-sync.js",
        name: "Auto Sync",
        description:
            "Automatically syncs after operations and while idle, avoids interrupting reviews or open windows, and provides options, a draggable log window and a Tools menu entry.",
        original: "Auto Sync (id 501542723)",
    },
    {
        slug: "enhance-main-window",
        file: "enhance-main-window.js",
        name: "Enhance main window",
        description:
            "Adds statistics columns to the deck browser (today's study load, review/learn/new counts by state, due, mature/young, flags, progress bars and more) with per-column visibility, drag reordering, subtree scope, colors, hover details and JSON config editing/export.",
        original: "Enhance main window (id 877182321)",
    },
    {
        slug: "fsrs-helper",
        file: "fsrs-helper.js",
        name: "FSRS Helper",
        description:
            "Reschedule, postpone/advance, disperse siblings, easy days, schedule breaks, future-due stats, stats-page injection, fsrs-D/S/R template filters, a sortable Browser Target R column, Tools menu entries and external links.",
        original: "FSRS Helper (open-spaced-repetition/fsrs4anki-helper)",
    },
    {
        slug: "hide-mouse-cursor",
        file: "hide-mouse-cursor.js",
        name: "Hide Mouse Cursor",
        description:
            "Hides the mouse cursor during review or fullscreen and restores it on mouse movement; while hidden it swallows click/hover/wheel events and clears hover tooltips. Configure via the bottom-left button or Tools menu.",
        original: "Hide Mouse Cursor (id 694959714)",
    },
    {
        slug: "progress-bar",
        file: "progress-bar.js",
        name: "Progress Bar",
        description:
            "Review progress bar showing passed/total, percentage, remaining cards and estimated time left, with V1/V2/V3 counting, gradient themes, reverse progress, colors and weights; supports undo/redo rollback.",
        original: "Progress Bar for Anki (Shige mod)",
    },
    {
        slug: "review-heatmap",
        file: "review-heatmap.js",
        name: "Review Heatmap",
        description:
            "GitHub-style review heatmap and future due forecast on the deck browser, overview and stats windows, with year/timeline modes, streak stats, themes, ignored dates, excluded decks, SQL filtering and the Snanki mini-game.",
        original: "Review Heatmap (id 1771074083)",
    },
    {
        slug: "swiftanki",
        file: "swiftanki.js",
        name: "SwiftAnki",
        description:
            "Deck browser shortcuts: arrow/K/J navigation, collapse/expand, O for the options menu, S/Enter to open, D to return, A to add, B to browse, T for stats, Y to sync, plus a shortcut help panel.",
        original: "SwiftAnki",
    },
    {
        slug: "toggle-front-back",
        file: "toggle-front-back.js",
        name: "Toggle front and back card",
        description:
            "In the reviewer, press c or Ctrl+; to truly toggle between the question (front) and answer (back); press again to restore.",
        original: "Toggle front and back card (id 1240106570)",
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
