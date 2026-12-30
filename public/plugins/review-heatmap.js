/**
 * Review Heatmap — unofficial web port (unofficial web port - not affiliated with Anki)
 *
 * Disclaimer: this file is a user-made plugin for the ankiweb-ng browser port of Anki.
 * It is not an official Anki product, and is not affiliated with, authorized by, or
 * endorsed by the author of the desktop Review Heatmap add-on. It approximates the
 * original with Yearly Overview / Continuous Timeline (9 months) modes, previous/next
 * navigation and back-to-today, Shift shortcuts, future due forecast, streaks and stats
 * bar, hover tooltips, click-a-day to open Browse, the five original color themes with
 * light/dark support, main/deck/stats screen injection, history/forecast limits,
 * ignore-before date and excluded decks. History filters (exclude deleted cards / manual
 * reschedules) use read-only RunDbCommand SQL with the original revlog semantics
 *
 * (falling back to StatsService.Graphs when unavailable). It also provides the original
 * support/contribution links and the Snanki mini-game opened by Shift+clicking the heart.
 * Single-file ES module: no external dependencies or network requests; only the public plugin
 * API and localStorage are used. All UI nodes use the awp-rh- prefix and are cleaned up on unload.
 */

export const manifest = {
    name: "Review Heatmap",
    version: "3.0.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Review Heatmap (1771074083). Not affiliated with Anki or the original authors. Shows a GitHub-style review heatmap and future due forecast on the deck browser, deck overview and stats window, with Yearly Overview / Continuous Timeline modes, navigation, current/longest streaks, daily average and days learned stats, hover tooltips, click-a-day Browse queries, light/dark themes, five original color themes, first day of week, history/forecast limits, ignore-before date, excluded decks, read-only SQL filters for deleted cards and manual reschedules, contribution links and the Snanki mini-game (Shift+click the heart).",
};

const STORAGE_KEY = "ankiweb-ng.plugin.review-heatmap";
const ROOT_IDS = { deckbrowser: "awp-rh-root", overview: "awp-rh-root-overview", stats: "awp-rh-root-stats" };
const ROOT_SELECTOR = "#awp-rh-root, #awp-rh-root-overview, #awp-rh-root-stats";
const ROOT_ATTR = "data-awp-rh-root";
const TOOLTIP_ATTR = "data-awp-rh-tooltip";
const MODAL_ATTR = "data-awp-rh-modal";
const SVG_NS = "http://www.w3.org/2000/svg";
const CACHE_TTL = 10000;
const FORECAST_LIMIT_MAX = 73000;
const THEME_ORDER = ["lime", "olive", "ice", "magenta", "flame"];
const THEMES = {
    lime: { label: "Lime (default)", light: ["#d6e685", "#bddb7a", "#a4d06f", "#8cc665", "#74ba58", "#5cae4c", "#44a340", "#378f36", "#2a7b2c", "#1e6823"] },
    olive: { label: "Olive", light: ["#dae289", "#bbd179", "#9cc069", "#8ab45d", "#78a851", "#669d45", "#648b3f", "#637939", "#4f6e30", "#3b6427"] },
    ice: { label: "Ice", light: ["#a8d5f6", "#95c8f3", "#82bbf0", "#70afee", "#5da2eb", "#4a95e8", "#3889e6", "#257ce3", "#126fe0", "#0063de"] },
    magenta: { label: "Magenta", light: ["#fde0dd", "#fcc5c0", "#fa9fb5", "#f768a1", "#ea4e9c", "#dd3497", "#ae017e", "#7a0177", "#610070", "#49006a"] },
    flame: { label: "Flame", light: ["#ffeda0", "#fed976", "#feb24c", "#fd8d3c", "#fc6d33", "#fc4e2a", "#e31a1c", "#d00d21", "#bd0026", "#800026"] },
};
const FORECAST_GREYS_LIGHT = ["#525252", "#616161", "#707070", "#7F7F7F", "#8E8E8E", "#9D9D9D", "#ACACAC", "#BBBBBB", "#CACACA", "#D9D9D9"];
const FORECAST_GREYS_DARK = ["#5d5f5f", "#585a5a", "#535555", "#4e5050", "#494b4b", "#444646", "#3f4141", "#3a3c3c", "#353737", "#313232"];
const EMPTY_LIGHT = "#eaeaea";
const EMPTY_DARK = "#222222";
const LEGEND_FACTORS = [0.125, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];
const RANGE_LABELS = { year: "Yearly Overview (by year)", months: "Continuous Timeline (9 months)" };
const DEFAULT_CONFIG = {
    palette: "lime",
    mode: "year",
    firstDay: 1,
    display: { deckbrowser: true, overview: true, stats: true },
    statsvis: true,
    limhist: 0,
    limfcst: 0,
    ignoreBefore: "",
    limcdel: false,
    limresched: true,
    excludedDecks: [],
    legend: true,
    snanki: { highscore: 0, lives: 0, lastplayed: 0 },
};
const GRID = { left: 16, cell: 10, step: 12, right: 3, bottom: 2, radius: 0, yearTop: 16, monthTop: 2, monthLabelH: 15, blockGap: 14 };
const LINKS = {
    description: "https://ankiweb.net/shared/info/1771074083",
    rate: "https://ankiweb.net/shared/review/1771074083",
    patreon: "https://www.patreon.com/glutanimate",
    bepatron: "https://www.patreon.com/bePatron?u=7522179",
    coffee: "http://ko-fi.com/glutanimate",
    twitter: "https://twitter.com/glutanimate",
    youtube: "https://www.youtube.com/c/glutanimate",
    help: "https://github.com/glutanimate/review-heatmap/wiki",
    changelog: "https://github.com/glutanimate/review-heatmap/blob/main/CHANGELOG.md",
    repo: "https://github.com/glutanimate/review-heatmap",
};
const SNANKI = { version: "0.1.0", startingLives: 3, cell: 12, width: 300, height: 300, headerHeight: 24, tickMs: 100 };
const WEEKDAYS_ZH = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_SHORT_ZH = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAYS_SHORT_EN = ["S", "M", "T", "W", "T", "F", "S"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const VIEW_LABELS = { deckbrowser: "main screen", overview: "deck screen", stats: "stats screen" };

const PLUGIN_CSS = [
    ".awp-rh-root { box-sizing: border-box; width: 100%; margin: 0 auto 14px; color: var(--fg, #020202); font-size: 12px; line-height: 1.4; }",
    ".awp-rh-root *, .awp-rh-tooltip *, .awp-rh-backdrop * { box-sizing: border-box; }",
    ".stats-scroll > .awp-rh-root { margin: 0 auto 1em; padding: 0 1em; }",
    ".awp-rh-panel { background: var(--canvas-glass, rgba(255, 255, 255, 0.4)); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 12px; box-shadow: var(--elevation-1, 0 2px 6px rgba(20, 20, 20, 0.12)); padding: 8px 12px 6px; transition: box-shadow var(--transition, 180ms) ease-in-out; -webkit-user-select: none; user-select: none; }",
    ".awp-rh-panel:hover { box-shadow: var(--elevation-2, 0 4px 12px rgba(20, 20, 20, 0.16)); }",
    ".awp-rh-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }",
    ".awp-rh-title { font-size: 13px; font-weight: 700; color: var(--fg, #020202); white-space: nowrap; }",
    ".awp-rh-badge { font-size: 10px; line-height: 16px; padding: 0 5px; border-radius: 999px; border: 1px solid var(--border-subtle, #e4e4e4); color: var(--fg-subtle, #737373); white-space: nowrap; }",
    ".awp-rh-caption { font-size: 10.5px; color: var(--fg-subtle, #737373); white-space: nowrap; font-variant-numeric: tabular-nums; }",
    ".awp-rh-controls { display: inline-flex; align-items: center; gap: 2px; }",
    ".awp-rh-icon-btn { appearance: none; -webkit-appearance: none; border: 1px solid transparent; background: transparent; color: var(--fg-subtle, #737373); width: 24px; height: 24px; padding: 0; border-radius: 6px; cursor: pointer; font: inherit; font-size: 13px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }",
    ".awp-rh-icon-btn:hover:not(:disabled) { color: var(--fg, #020202); background: var(--button-bg, #f0f0f0); border-color: var(--border-subtle, #e4e4e4); }",
    ".awp-rh-icon-btn:disabled, .awp-rh-icon-btn[aria-disabled=\"true\"] { opacity: 0.35; cursor: default; }",
    ".awp-rh-icon-btn:focus-visible { outline: 2px solid var(--focus-border, var(--accent, #2f73e5)); outline-offset: 1px; }",
    ".awp-rh-gear { margin-left: 0; font-size: 15px; }",
    ".awp-rh-modal-close { margin-left: 0; }",
    ".awp-rh-stats { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; margin: 3px 0 4px; font-size: 11.5px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-stat { white-space: nowrap; }",
    ".awp-rh-stat-label { margin-right: 2px; }",
    ".awp-rh-stat b { color: var(--fg, #020202); font-weight: 700; font-variant-numeric: tabular-nums; }",
    ".awp-rh-unit { font-size: 10.5px; }",
    ".awp-rh-svg-wrap { display: flex; justify-content: center; }",
    ".awp-rh-svg { display: block; width: 100%; height: auto; max-width: 100%; overflow: visible; }",
    ".awp-rh-month, .awp-rh-weekday { fill: var(--fg-subtle, #999999); font-family: inherit; font-size: 10px; -webkit-user-select: none; user-select: none; pointer-events: none; }",
    ".awp-rh-weekday { font-size: 9.5px; }",
    ".awp-rh-cell { transition: fill 120ms ease; }",
    ".awp-rh-cell:not(.awp-rh-cell--future) { cursor: pointer; }",
    ".awp-rh-cell:not(.awp-rh-cell--future):hover { stroke: var(--fg, #020202); stroke-width: 1px; }",
    ".awp-rh-cell--today { stroke: var(--state-learn, #dc2626); stroke-width: 1.2; }",
    ".awp-rh-cell--today:hover { stroke: var(--state-learn, #dc2626); }",
    ".awp-rh-cell--selected { stroke: var(--accent, #2f73e5); stroke-width: 1.6; }",
    ".awp-rh-cell--future { cursor: default; }",
    ".awp-rh-cell--forecast { stroke: var(--fg-subtle, #737373); stroke-width: 0.7; stroke-opacity: 0.55; }",
    ".awp-rh-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 10px; margin-top: 5px; min-height: 14px; font-size: 10px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-legend { display: inline-flex; align-items: center; gap: 3px; }",
    ".awp-rh-legend-label { font-size: 9.5px; }",
    ".awp-rh-swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; }",
    ".awp-rh-swatch--forecast { stroke: var(--fg-subtle, #737373); stroke-width: 0.6; }",
    ".awp-rh-status { font-size: 10px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-disclaimer { margin-left: auto; color: var(--fg-faint, #afafaf); font-size: 10px; white-space: nowrap; }",
    ".awp-rh-collapsed { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 6px 12px; background: var(--canvas-glass, rgba(255, 255, 255, 0.4)); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 12px; box-shadow: var(--elevation-1, 0 2px 6px rgba(20, 20, 20, 0.12)); font-size: 11px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-text-btn { appearance: none; -webkit-appearance: none; border: 1px solid var(--border, #c4c4c4); background: var(--button-bg, #fcfcfc); color: var(--fg, #020202); font: inherit; font-size: 11px; line-height: 18px; padding: 0 8px; border-radius: 5px; cursor: pointer; }",
    ".awp-rh-text-btn:hover:not(:disabled) { border-color: var(--button-hover-border, #999999); }",
    ".awp-rh-text-btn:disabled { opacity: 0.5; cursor: default; }",
    ".awp-rh-text-btn:focus-visible { outline: 2px solid var(--focus-border, var(--accent, #2f73e5)); outline-offset: 1px; }",
    ".awp-rh-text-btn.awp-rh-primary { background: var(--button-primary-bg, #306bec); border-color: var(--button-primary-bg, #306bec); color: var(--fg-on-accent, #ffffff); }",
    ".awp-rh-text-btn.awp-rh-primary:hover:not(:disabled) { border-color: var(--button-primary-hover-start, #3b82f6); }",
    ".awp-rh-tooltip { position: fixed; z-index: 2147483000; pointer-events: none; width: max-content; max-width: 240px; padding: 8px 10px; border-radius: 2px; background: #222222; color: #f0f0f0; font-size: 12px; line-height: 1.4; text-align: center; box-shadow: 2px 2px 2px rgba(0, 0, 0, 0.2); }",
    ".awp-rh-tip-date { font-weight: 400; white-space: nowrap; }",
    ".awp-rh-tip-value { font-size: 11.5px; }",
    ".awp-rh-tip-value b { font-weight: 700; color: #ffffff; }",
    ".awp-rh-backdrop { position: fixed; inset: 0; z-index: 2147482000; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, 0.38); }",
    ".awp-rh-modal { width: min(460px, 100%); max-height: min(88vh, 760px); overflow: auto; padding: 14px 16px 10px; background: var(--canvas-elevated, #ffffff); color: var(--fg, #020202); border: 1px solid var(--border, #c4c4c4); border-radius: 10px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35); font-size: 13px; line-height: 1.45; }",
    ".awp-rh-modal:focus { outline: none; }",
    ".awp-rh-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }",
    ".awp-rh-modal-title { font-size: 14px; font-weight: 700; }",
    ".awp-rh-group { margin-top: 10px; padding-top: 6px; border-top: 1px solid var(--border-subtle, #e4e4e4); }",
    ".awp-rh-group:first-of-type { border-top: none; margin-top: 4px; padding-top: 0; }",
    ".awp-rh-group-title { margin-bottom: 2px; font-size: 12px; font-weight: 700; color: var(--fg, #020202); }",
    ".awp-rh-field { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 0; border-bottom: 1px solid var(--border-subtle, #e4e4e4); cursor: pointer; }",
    ".awp-rh-field:last-of-type { border-bottom: none; }",
    ".awp-rh-field--disabled { opacity: 0.62; cursor: default; }",
    ".awp-rh-field-label { font-size: 12.5px; color: var(--fg, #020202); }",
    ".awp-rh-field-hint { display: block; font-size: 10.5px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-field-control { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }",
    ".awp-rh-select, .awp-rh-number, .awp-rh-date { font: inherit; font-size: 12px; color: var(--fg, #020202); background: var(--button-bg, #fcfcfc); border: 1px solid var(--border, #c4c4c4); border-radius: 5px; padding: 2px 6px; }",
    ".awp-rh-select { min-width: 140px; }",
    ".awp-rh-number { width: 76px; }",
    ".awp-rh-date { width: 132px; }",
    ".awp-rh-select:focus-visible, .awp-rh-number:focus-visible, .awp-rh-date:focus-visible { outline: 2px solid var(--focus-border, #2f73e5); outline-offset: 1px; }",
    ".awp-rh-checkbox { width: 15px; height: 15px; margin: 0; accent-color: var(--accent, #2f73e5); cursor: pointer; }",
    ".awp-rh-checkbox:disabled { cursor: default; }",
    ".awp-rh-subnote { margin: 4px 0 0; font-size: 10.5px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-deck-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 5px; }",
    ".awp-rh-deck-list { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }",
    ".awp-rh-deck-chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 4px 1px 7px; border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 999px; font-size: 11px; color: var(--fg, #020202); background: var(--canvas-inset, transparent); }",
    ".awp-rh-deck-chip button { appearance: none; border: none; background: transparent; color: var(--fg-subtle, #737373); cursor: pointer; font: inherit; font-size: 12px; line-height: 1; padding: 0 2px; }",
    ".awp-rh-deck-chip button:hover { color: var(--fg, #020202); }",
    ".awp-rh-deck-empty { font-size: 11px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-deck-select { max-width: 220px; }",
    ".awp-rh-limits { margin: 8px 0 0; padding: 6px 8px; border-radius: 6px; background: var(--canvas-inset, rgba(127, 127, 127, 0.08)); font-size: 10.5px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-limits ul { margin: 3px 0 0; padding-left: 16px; }",
    ".awp-rh-limits li { margin: 1px 0; }",
    ".awp-rh-modal-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }",
    ".awp-rh-modal-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: 10px; padding-top: 6px; border-top: 1px solid var(--border-subtle, #e4e4e4); font-size: 10px; color: var(--fg-faint, #afafaf); }",
    ".awp-rh-heart { font-size: 14px; }",
    ".awp-rh-actions-left { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }",
    ".awp-rh-contrib-modal { width: min(500px, 100%); }",
    ".awp-rh-link-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }",
    ".awp-rh-contrib-note { margin: 6px 0 0; font-size: 11px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-contrib-secret { margin-top: 10px; padding: 8px 10px; border-radius: 6px; background: var(--canvas-inset, rgba(127, 127, 127, 0.08)); font-size: 11.5px; color: var(--fg-subtle, #737373); }",
    ".awp-rh-contrib-secret .awp-rh-text-btn { margin-top: 5px; }",
    ".awp-rh-snanki { width: 332px; max-width: 100%; padding: 10px 14px 8px; background: var(--canvas-elevated, #ffffff); color: var(--fg, #020202); border: 1px solid var(--border, #c4c4c4); border-radius: 10px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35); font-size: 12px; line-height: 1.4; }",
    ".awp-rh-snanki-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }",
    ".awp-rh-snanki-title { font-size: 13px; font-weight: 700; }",
    ".awp-rh-snanki-canvas { display: block; width: 300px; height: 300px; max-width: 100%; margin: 0 auto; border-radius: 3px; background: #61b1b2; image-rendering: pixelated; }",
    ".awp-rh-snanki-hint { margin-top: 6px; font-size: 10.5px; color: var(--fg-subtle, #737373); text-align: center; }",
    ".awp-rh-snanki-goal { margin-top: 4px; font-size: 10.5px; color: var(--fg-subtle, #737373); text-align: center; }",
    ".awp-rh-snanki-foot { margin-top: 6px; padding-top: 5px; border-top: 1px solid var(--border-subtle, #e4e4e4); font-size: 10px; color: var(--fg-faint, #afafaf); text-align: center; }",
    "@media (max-width: 460px) { .awp-rh-disclaimer { margin-left: 0; } .awp-rh-controls { margin-left: 0; } .awp-rh-field { flex-wrap: wrap; } }",
].join(String.fromCharCode(10));

/* ------------------------------------------------------------ pure helpers */

function svgNode(name, attrs) {
    const el = document.createElementNS(SVG_NS, name);
    if (attrs) {
        const keys = Object.keys(attrs);
        for (let i = 0; i < keys.length; i++) el.setAttribute(keys[i], String(attrs[keys[i]]));
    }
    return el;
}

function startOfLocalDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function addDays(date, days) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days); }
function dayDiff(from, to) {
    const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((b - a) / 86400000);
}
function addMonths(y, m, delta) {
    const d = new Date(y, m + delta, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
}
function monthIndex(p) { return p.y * 12 + p.m; }
function monthFromIndex(i) { const y = Math.floor(i / 12); return { y: y, m: i - y * 12 }; }
function startOfWeek(date, firstDay) {
    const day = startOfLocalDay(date);
    const delta = (day.getDay() - firstDay + 7) % 7;
    return addDays(day, -delta);
}
function endOfWeek(date, firstDay) { return addDays(startOfWeek(date, firstDay), 6); }
function parseISODate(text) {
    if (typeof text !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const date = new Date(y, mo - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
    return date;
}
function formatISODate(date) {
    const m = date.getMonth() + 1, d = date.getDate();
    return date.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d;
}
function isZhUi() {
    try {
        const lang = (document.documentElement && document.documentElement.getAttribute("lang")) || "zh";
        return lang.toLowerCase().indexOf("zh") === 0;
    } catch (err) { return true; }
}
function formatDateLabel(date) {
    return WEEKDAYS_EN[date.getDay()] + ", " + MONTHS_EN[date.getMonth()] + " " + date.getDate() + ", " + date.getFullYear();
}
function monthLabel(date) { return MONTHS_EN[date.getMonth()]; }
function monthRangeLabel(start, count) {
    const end = addMonths(start.y, start.m, count - 1);
    return MONTHS_EN[start.m] + " " + start.y + " – " + MONTHS_EN[end.m] + " " + end.y;
}
function yearLabel(year) { return String(year); }
function quoteSearchValue(value) {
    return "\"" + String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"") + "\"";
}
function parseRollover(value) {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n >= 0 && n <= 23 ? n : 4;
}
function todayFor(rollover) {
    const r = parseRollover(rollover);
    return startOfLocalDay(new Date(Date.now() - r * 3600000));
}
function dayKeyForTime(ms, rollover) {
    const r = parseRollover(rollover);
    return formatISODate(startOfLocalDay(new Date(ms - r * 3600000)));
}
function tzOffsetSecondsAt(ms) { return -new Date(ms).getTimezoneOffset() * 60; }
function tzIntervals(startMs, endMs) {
    const out = [];
    if (!(endMs > startMs)) return out;
    const stepMs = 7 * 86400000;
    let segStart = startMs;
    let offset = tzOffsetSecondsAt(startMs);
    let cursor = startMs;
    while (cursor < endMs) {
        const next = Math.min(endMs, cursor + stepMs);
        const nextOffset = tzOffsetSecondsAt(next);
        if (nextOffset !== offset) {
            let lo = cursor, hi = next;
            while (hi - lo > 1000) {
                const mid = Math.floor((lo + hi) / 2);
                if (tzOffsetSecondsAt(mid) === offset) lo = mid; else hi = mid;
            }
            if (hi > segStart) out.push({ startMs: segStart, endMs: hi, offsetSec: offset });
            segStart = hi;
            offset = tzOffsetSecondsAt(hi);
            cursor = hi;
            continue;
        }
        cursor = next;
    }
    if (segStart < endMs) out.push({ startMs: segStart, endMs: endMs, offsetSec: offset });
    return out;
}
function parseDeckSearch(search) {
    const s = String(search == null ? "" : search).trim();
    if (!s) return { mode: "all" };
    if (s === "deck:current") return { mode: "current" };
    const m = /^deck:"((?:[^"\\]|\\.)*)"$/.exec(s);
    if (m) return { mode: "deck", deckName: m[1].replace(/\\(.)/g, "$1") };
    return { mode: "unsupported" };
}
function cloneConfig(cfg) {
    return {
        palette: cfg.palette,
        mode: cfg.mode,
        firstDay: cfg.firstDay,
        display: { deckbrowser: !!cfg.display.deckbrowser, overview: !!cfg.display.overview, stats: !!cfg.display.stats },
        statsvis: !!cfg.statsvis,
        limhist: cfg.limhist,
        limfcst: cfg.limfcst,
        ignoreBefore: cfg.ignoreBefore,
        limcdel: !!cfg.limcdel,
        limresched: !!cfg.limresched,
        excludedDecks: cfg.excludedDecks.slice(),
        legend: cfg.legend !== false,
        snanki: { highscore: cfg.snanki.highscore, lives: cfg.snanki.lives, lastplayed: cfg.snanki.lastplayed },
    };
}
function normalizeConfig(raw) {
    const c = raw && typeof raw === "object" ? raw : {};
    const legacyShow = typeof c.show === "boolean" ? c.show : true;
    const disp = c.display && typeof c.display === "object" ? c.display : null;
    const display = {
        deckbrowser: disp ? (disp.deckbrowser !== false) : legacyShow,
        overview: disp ? (disp.overview !== false) : true,
        stats: disp ? (disp.stats !== false) : true,
    };
    const palette = typeof c.palette === "string" && Object.prototype.hasOwnProperty.call(THEMES, c.palette) ? c.palette : DEFAULT_CONFIG.palette;
    const mode = c.mode === "months" || c.mode === "year" ? c.mode : DEFAULT_CONFIG.mode;
    const firstDay = c.firstDay === 0 || c.firstDay === 1 ? c.firstDay : DEFAULT_CONFIG.firstDay;
    let limhist = Number(c.limhist);
    if (!Number.isFinite(limhist) || limhist < 0) limhist = 0;
    limhist = Math.min(Math.floor(limhist), 100000);
    let limfcst = Number(c.limfcst);
    if (!Number.isFinite(limfcst) || limfcst < 0) limfcst = 0;
    limfcst = Math.min(Math.floor(limfcst), FORECAST_LIMIT_MAX);
    const ignoreBefore = parseISODate(c.ignoreBefore) ? c.ignoreBefore : "";
    const excluded = [];
    if (Array.isArray(c.excludedDecks)) {
        for (let i = 0; i < c.excludedDecks.length; i++) {
            const name = typeof c.excludedDecks[i] === "string" ? c.excludedDecks[i].trim() : "";
            if (name && excluded.indexOf(name) < 0) excluded.push(name);
        }
    }
    let snHigh = Math.trunc(Number(c.snanki && c.snanki.highscore));
    if (!Number.isFinite(snHigh) || snHigh < 0) snHigh = 0;
    let snLives = Math.trunc(Number(c.snanki && c.snanki.lives));
    if (!Number.isFinite(snLives) || snLives < 0) snLives = 0;
    let snLast = Math.trunc(Number(c.snanki && c.snanki.lastplayed));
    if (!Number.isFinite(snLast) || snLast < 0) snLast = 0;
    return {
        palette: palette,
        mode: mode,
        firstDay: firstDay,
        display: display,
        statsvis: typeof c.statsvis === "boolean" ? c.statsvis : DEFAULT_CONFIG.statsvis,
        limhist: limhist,
        limfcst: limfcst,
        ignoreBefore: ignoreBefore,
        limcdel: typeof c.limcdel === "boolean" ? c.limcdel : DEFAULT_CONFIG.limcdel,
        limresched: typeof c.limresched === "boolean" ? c.limresched : DEFAULT_CONFIG.limresched,
        excludedDecks: excluded,
        legend: typeof c.legend === "boolean" ? c.legend : DEFAULT_CONFIG.legend,
        snanki: { highscore: snHigh, lives: snLives, lastplayed: snLast },
    };
}
function loadConfig() {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return normalizeConfig(null);
        return normalizeConfig(JSON.parse(raw));
    } catch (err) { return normalizeConfig(null); }
}
function saveConfig(cfg) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch (err) {}
}
function isDarkTheme() {
    try {
        const de = document.documentElement;
        if (!de) return false;
        const attr = (de.getAttribute("data-theme") || "").toLowerCase();
        if (attr === "dark") return true;
        if (attr === "light") return false;
        if (de.classList && (de.classList.contains("night_mode") || de.classList.contains("dark"))) return true;
        if (typeof window !== "undefined" && typeof window.matchMedia === "function") return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch (err) { return false; }
    return false;
}
function themeColors(key, dark) {
    const t = THEMES[key] || THEMES.lime;
    return dark ? t.light.slice().reverse() : t.light.slice();
}
function cellLevel(count, thresholds) {
    for (let i = 0; i < thresholds.length; i++) if (count <= thresholds[i]) return i;
    return 9;
}
function forecastLevel(due, thresholds) {
    for (let i = 0; i < thresholds.length; i++) if (due <= thresholds[i]) return 9 - i;
    return 0;
}
function parseGraphs(response) {
    const reviews = new Map();
    const due = new Map();
    const counts = response && response.reviews && response.reviews.count;
    if (counts && typeof counts === "object") {
        const stateKeys = ["learn", "relearn", "young", "mature", "filtered"];
        const keys = Object.keys(counts);
        for (let k = 0; k < keys.length; k++) {
            const offset = Math.trunc(Number(keys[k]));
            if (!Number.isFinite(offset) || offset > 0) continue;
            const item = counts[keys[k]];
            let value = 0;
            if (item && typeof item === "object") {
                let any = false;
                for (let i = 0; i < stateKeys.length; i++) {
                    const raw = Number(item[stateKeys[i]]);
                    if (Number.isFinite(raw)) { value += raw; any = true; }
                }
                if (!any) {
                    const total = Number(item.total);
                    if (Number.isFinite(total)) value = total;
                }
            } else if (typeof item === "number") value = item;
            if (!Number.isFinite(value) || value <= 0) continue;
            const rounded = Math.round(value);
            if (rounded > 0) reviews.set(offset, (reviews.get(offset) || 0) + rounded);
        }
    }
    const future = response && response.futureDue && response.futureDue.futureDue;
    if (future && typeof future === "object") {
        const keys = Object.keys(future);
        for (let k = 0; k < keys.length; k++) {
            const offset = Math.trunc(Number(keys[k]));
            if (!Number.isFinite(offset) || offset < 0) continue;
            const raw = Number(future[keys[k]]);
            if (!Number.isFinite(raw) || raw <= 0) continue;
            const rounded = Math.round(raw);
            if (rounded > 0) due.set(offset, (due.get(offset) || 0) + rounded);
        }
    }
    return { reviews: reviews, due: due, rolloverHour: parseRollover(response && response.rolloverHour) };
}
function avgShade(value, thresholds) {
    if (value <= thresholds[0]) return null;
    for (let i = 1; i < thresholds.length; i++) if (value <= thresholds[i]) return i - 1;
    return 8;
}
function percentShade(pct) {
    if (pct <= 0) return null;
    if (pct <= 25) return 0;
    if (pct <= 50) return 1;
    if (pct <= 60) return 2;
    if (pct <= 70) return 3;
    if (pct <= 80) return 4;
    if (pct <= 85) return 5;
    if (pct <= 90) return 6;
    if (pct <= 95) return 7;
    return 8;
}
function streakShade(value) {
    if (value <= 0) return null;
    if (value <= 14) return 1;
    if (value <= 30) return 3;
    if (value <= 90) return 5;
    if (value <= 180) return 8;
    return 9;
}

export default function setup(api) {
    if (typeof document === "undefined" || typeof window === "undefined" || !document.body) {
        return function noop() {};
    }
    if (!api || typeof api !== "object") api = {};
    const doc = document;
    const win = window;

    try {
        doc.querySelectorAll(ROOT_SELECTOR + ", [" + TOOLTIP_ATTR + "], [" + MODAL_ATTR + "], [data-awp-rh-snanki]").forEach(function (node) {
            try { node.remove(); } catch (err) {}
        });
    } catch (err) {}

    let alive = true;
    let config = loadConfig();
    let lastAppliedMode = config.mode;
    let rolloverHour = 4;
    let snankiState = null;
    let currentDark = isDarkTheme();
    let tooltipEl = null;
    let modalBackdrop = null;
    let modalKeyHandler = null;
    let modalTrigger = null;
    let modalSync = null;
    let reconcileTimer = null;
    let refreshTimer = null;
    let themeObserver = null;
    let domObserver = null;
    let mediaQuery = null;
    let mediaHandler = null;
    let removeStyle = null;
    const unsubs = [];
    const dataCache = new Map();
    const mounts = new Map();
    const deckTreeCache = { names: [], children: new Map(), loadedAt: 0, loading: false, failed: false, waiters: [] };

    /* ---------------------------------------------------------------- style */

    function injectStyle() {
        try {
            if (typeof api.addGlobalStyle === "function") {
                removeStyle = api.addGlobalStyle(PLUGIN_CSS);
                return;
            }
        } catch (err) {}
        try {
            const style = doc.createElement("style");
            style.setAttribute("data-awp-rh-style", "1");
            style.textContent = PLUGIN_CSS;
            doc.head.appendChild(style);
            removeStyle = function () { try { style.remove(); } catch (err) {} };
        } catch (err) {}
    }

    /* ------------------------------------------------------------- tooltip */

    function ensureTooltip() {
        if (tooltipEl && tooltipEl.isConnected) return tooltipEl;
        tooltipEl = doc.createElement("div");
        tooltipEl.className = "awp-rh-tooltip";
        tooltipEl.setAttribute("role", "tooltip");
        tooltipEl.setAttribute(TOOLTIP_ATTR, "1");
        tooltipEl.style.display = "none";
        doc.body.appendChild(tooltipEl);
        return tooltipEl;
    }

    function positionTooltip(ev) {
        if (!tooltipEl) return;
        const pad = 10;
        const box = tooltipEl.getBoundingClientRect();
        let x = ev.clientX + 14;
        let y = ev.clientY - box.height - 10;
        if (x + box.width + pad > win.innerWidth) x = ev.clientX - box.width - 14;
        if (x < pad) x = pad;
        if (y < pad) y = ev.clientY + 18;
        if (y + box.height + pad > win.innerHeight) y = Math.max(pad, win.innerHeight - box.height - pad);
        tooltipEl.style.left = Math.round(x) + "px";
        tooltipEl.style.top = Math.round(y) + "px";
    }

    function showTooltip(ev, cell) {
        const tip = ensureTooltip();
        const label = cell.getAttribute("data-label") || "";
        const kind = cell.getAttribute("data-kind") || "past";
        const count = Number(cell.getAttribute("data-count")) || 0;
        const isDue = kind === "forecast" || kind === "future";
        tip.replaceChildren();
        const dateLine = doc.createElement("div");
        dateLine.className = "awp-rh-tip-date";
        dateLine.textContent = label;
        const valueLine = doc.createElement("div");
        valueLine.className = "awp-rh-tip-value";
        const strong = doc.createElement("b");
        strong.textContent = String(count);
        valueLine.appendChild(strong);
        let suffix;
        if (isDue) suffix = count === 1 ? "card due" : "cards due";
        else suffix = count === 1 ? "review" : "reviews";
        valueLine.appendChild(doc.createTextNode(" " + suffix));
        tip.appendChild(dateLine);
        tip.appendChild(valueLine);
        const tag = cell.getAttribute("data-offset") || "";
        tip.setAttribute("data-awp-rh-offset", (kind === "forecast" ? "d" : "r") + tag);
        tip.style.display = "block";
        positionTooltip(ev);
    }

    function hideTooltip() {
        if (tooltipEl) {
            tooltipEl.style.display = "none";
            tooltipEl.removeAttribute("data-awp-rh-offset");
        }
    }

    function cellTarget(target) {
        if (!target || typeof target.getAttribute !== "function") return null;
        if (!target.classList || !target.classList.contains("awp-rh-cell")) return null;
        if (target.getAttribute("data-offset") === null) return null;
        return target;
    }

    function onPointerMove(ev) {
        const cell = cellTarget(ev.target);
        if (!cell) { hideTooltip(); return; }
        const kind = cell.getAttribute("data-kind") || "past";
        const tag = (kind === "forecast" ? "d" : "r") + (cell.getAttribute("data-offset") || "");
        const same = tooltipEl && tooltipEl.style.display !== "none" && tooltipEl.getAttribute("data-awp-rh-offset") === tag;
        if (same) positionTooltip(ev);
        else showTooltip(ev, cell);
    }

    function openDay(kind, offset) {
        const query = kind === "due" ? "\"prop:due=" + offset + "\"" : "\"prop:rated=" + offset + "\"";
        try {
            if (typeof api.openWindow !== "function") throw new Error("openWindow unavailable");
            api.openWindow("browse", { initialSearch: query, search: query });
            return;
        } catch (err) { /* fall back to opening browser without query */ }
        try {
            if (typeof api.openWindow === "function") { api.openWindow("browse"); return; }
        } catch (err2) {}
        try { if (typeof api.notify === "function") api.notify("Cannot open the Browse window (unofficial Review Heatmap plugin)", "error"); } catch (err3) {}
    }

    /* ----------------------------------------------------------- data cache */

    function emptyEntry() {
        return { reviews: new Map(), due: new Map(), loaded: false, loading: false, error: false, loadedAt: 0, lastAttemptAt: 0, inFlight: null, rolloverHour: rolloverHour, historySource: "", fallbackReason: "", graphsFailed: false };
    }
    function entryKey(ctx) { return ctx.key; }
    function getEntry(ctx) {
        const key = entryKey(ctx);
        let entry = dataCache.get(key);
        if (!entry) { entry = emptyEntry(); dataCache.set(key, entry); }
        return entry;
    }
    function stringToBytes(str) {
        if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
        const bytes = [];
        for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xff);
        return bytes;
    }
    function bytesToString(value) {
        if (value == null) return "";
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed === "null") return value;
            if (typeof atob === "function") {
                try {
                    const bin = atob(value);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    return new TextDecoder().decode(bytes);
                } catch (err) { /* fall through */ }
            }
            return value;
        }
        if (typeof TextDecoder !== "undefined") {
            try {
                if (value instanceof Uint8Array) return new TextDecoder().decode(value);
                if (Array.isArray(value)) return new TextDecoder().decode(new Uint8Array(value));
                if (value && value.type === "Buffer" && Array.isArray(value.data)) return new TextDecoder().decode(new Uint8Array(value.data));
                if (value && typeof value.length === "number") return new TextDecoder().decode(new Uint8Array(value));
            } catch (err) { /* ignore */ }
        }
        return "";
    }
    async function runDbQuery(sql, args) {
        if (!api || typeof api.rpc !== "function") throw new Error("rpc unavailable");
        const payload = JSON.stringify({ kind: "query", sql: sql, args: args || [], first_row_only: false });
        const res = await api.rpc("AnkidroidService", "RunDbCommand", { json: stringToBytes(payload) });
        let raw = res;
        if (res && typeof res === "object" && !(res instanceof Uint8Array) && !Array.isArray(res) && res.json !== undefined) raw = res.json;
        const text = bytesToString(raw);
        if (!text) return [];
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
        return [];
    }
    async function queryDeckRows() {
        const rows = await runDbQuery("SELECT id, name FROM decks ORDER BY id", []);
        const out = [];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (!row) continue;
            const id = Number(Array.isArray(row) ? row[0] : row.id);
            const name = Array.isArray(row) ? row[1] : row.name;
            if (Number.isFinite(id) && typeof name === "string" && name) out.push({ id: Math.trunc(id), name: name });
        }
        return out;
    }
    async function resolveSqlDeckClause(ctx) {
        const scope = ctx.sqlScope || { mode: "all" };
        if (scope.mode === "unsupported") return { ok: false, reason: "custom-search" };
        if (scope.mode === "all") return { ok: true, clause: "" };
        const decks = await queryDeckRows();
        if (!decks.length) return { ok: false, reason: "sql-error" };
        if (scope.mode === "exclude") {
            const names = config.excludedDecks;
            const excludedIds = [];
            for (let i = 0; i < decks.length; i++) {
                const name = decks[i].name;
                for (let j = 0; j < names.length; j++) {
                    const ex = names[j];
                    if (name === ex || name.indexOf(ex + "::") === 0) { excludedIds.push(decks[i].id); break; }
                }
            }
            const allowed = [];
            for (let i = 0; i < decks.length; i++) if (excludedIds.indexOf(decks[i].id) < 0) allowed.push(decks[i].id);
            if (!allowed.length) return { ok: true, clause: "cid IN (SELECT id FROM cards WHERE 1 = 0)" };
            return { ok: true, clause: "cid IN (SELECT id FROM cards WHERE did IN (" + allowed.join(",") + "))" };
        }
        let target = "";
        if (scope.mode === "deck") target = scope.deckName || "";
        else if (scope.mode === "current") {
            try {
                const cur = await api.rpc("DecksService", "GetCurrentDeck", {});
                target = cur && typeof cur.name === "string" ? cur.name.trim() : "";
            } catch (err) { target = ""; }
        }
        if (!target) return { ok: false, reason: "no-deck" };
        const ids = [];
        for (let i = 0; i < decks.length; i++) if (decks[i].name === target || decks[i].name.indexOf(target + "::") === 0) ids.push(decks[i].id);
        if (!ids.length) return { ok: false, reason: "no-deck" };
        return { ok: true, clause: "cid IN (SELECT id FROM cards WHERE did IN (" + ids.join(",") + "))" };
    }
    async function loadSqlHistory(ctx, roll) {
        const filter = await resolveSqlDeckClause(ctx);
        if (!filter.ok) return { ok: false, reason: filter.reason || "sql-error" };
        const where = [];
        if (config.limresched) where.push("ease >= 1");
        if (filter.clause) where.push(filter.clause);
        else if (ctx.sqlScope && ctx.sqlScope.mode === "all" && config.limcdel) where.push("cid IN (SELECT id FROM cards)");
        const today = todayFor(roll);
        const hasCutoff = ctx.cutoffOffset !== null && ctx.cutoffOffset !== undefined;
        const cutoffDate = hasCutoff ? addDays(today, ctx.cutoffOffset) : null;
        const cutoffKey = cutoffDate ? Math.floor(Date.UTC(cutoffDate.getFullYear(), cutoffDate.getMonth(), cutoffDate.getDate()) / 1000) : null;
        const nowMs = Date.now();
        const startMs = hasCutoff ? (cutoffKey - 172800) * 1000 : Date.UTC(2000, 0, 1);
        const endMs = nowMs + 86400000;
        const map = new Map();
        if (!(endMs > startMs)) return { ok: true, reviews: map };
        const intervals = tzIntervals(startMs, endMs);
        if (!intervals.length) return { ok: true, reviews: map };
        const rollSec = parseRollover(roll) * 3600;
        const parts = [];
        for (let i = 0; i < intervals.length; i++) {
            const iv = intervals[i];
            const o = Math.trunc(iv.offsetSec);
            const dayExpr = "CAST(STRFTIME('%s', id / 1000 - (" + rollSec + ") + (" + o + "), 'unixepoch', 'start of day') AS int)";
            const segWhere = where.concat(["id >= " + Math.trunc(iv.startMs), "id < " + Math.trunc(iv.endMs)]);
            parts.push("SELECT " + dayExpr + " AS day, COUNT() AS cnt FROM revlog WHERE " + segWhere.join(" AND ") + " GROUP BY day");
        }
        const inner = parts.join(" UNION ALL ");
        let sql;
        if (hasCutoff) sql = "SELECT day, SUM(cnt) AS cnt FROM (" + inner + ") WHERE day >= " + Math.trunc(cutoffKey) + " GROUP BY day ORDER BY day";
        else sql = "SELECT day, SUM(cnt) AS cnt FROM (" + inner + ") GROUP BY day ORDER BY day";
        const rows = await runDbQuery(sql, []);
        const todayParts = [today.getFullYear(), today.getMonth(), today.getDate()];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (!row) continue;
            const day = Number(Array.isArray(row) ? row[0] : row.day);
            const cnt = Number(Array.isArray(row) ? row[1] : row.cnt);
            if (!Number.isFinite(day) || !Number.isFinite(cnt) || cnt <= 0) continue;
            if (hasCutoff && day < cutoffKey) continue;
            const d = new Date(day * 1000);
            const offset = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(todayParts[0], todayParts[1], todayParts[2])) / 86400000);
            if (!Number.isFinite(offset) || offset > 0) continue;
            if (hasCutoff && offset < ctx.cutoffOffset) continue;
            map.set(offset, (map.get(offset) || 0) + Math.round(cnt));
        }
        return { ok: true, reviews: map };
    }
    async function loadEntryData(ctx) {
        const out = { ok: false, reviews: new Map(), due: new Map(), rolloverHour: rolloverHour, historySource: "", fallbackReason: "", graphsFailed: false };
        let graphs = null;
        try {
            if (typeof api.rpc !== "function") throw new Error("rpc unavailable");
            const response = await api.rpc("StatsService", "Graphs", { search: ctx.search, days: ctx.days });
            graphs = parseGraphs(response);
            out.rolloverHour = graphs.rolloverHour;
            out.due = graphs.due;
        } catch (err) { out.graphsFailed = true; }
        if (api.anki) {
            if (ctx.sqlScope && ctx.sqlScope.mode === "unsupported") {
                out.fallbackReason = "custom-search";
            } else {
                try {
                    const sqlResult = await loadSqlHistory(ctx, out.rolloverHour);
                    if (sqlResult.ok) { out.reviews = sqlResult.reviews; out.historySource = "sql"; out.fallbackReason = ""; out.ok = true; }
                    else out.fallbackReason = sqlResult.reason || "sql-error";
                } catch (err) { out.fallbackReason = "sql-error"; }
            }
        } else {
            out.fallbackReason = "sql-unavailable";
        }
        if (out.historySource !== "sql" && graphs) { out.reviews = graphs.reviews; out.historySource = "graphs"; out.ok = true; }
        if (out.historySource === "sql") out.ok = true;
        return out;
    }
    function ensureEntry(ctx, force, maxAgeMs) {
        const entry = getEntry(ctx);
        if (!alive) return entry;
        if (entry.inFlight) return entry;
        const ttl = typeof maxAgeMs === "number" ? maxAgeMs : CACHE_TTL;
        if (!force) {
            if (entry.loading) return entry;
            if (entry.loaded && !entry.error && Date.now() - entry.loadedAt < ttl) return entry;
            if (entry.error && Date.now() - entry.lastAttemptAt < 10000) return entry;
        }
        entry.lastAttemptAt = Date.now();
        entry.loading = true;
        entry.inFlight = loadEntryData(ctx).then(function (res) {
            if (!alive) return;
            entry.rolloverHour = res.rolloverHour;
            entry.historySource = res.historySource;
            entry.fallbackReason = res.fallbackReason;
            entry.graphsFailed = res.graphsFailed;
            if (res.rolloverHour !== rolloverHour) { rolloverHour = res.rolloverHour; scheduleReconcile(30); }
            if (res.ok) {
                entry.reviews = res.reviews;
                entry.due = res.due;
                entry.loaded = true;
                entry.error = false;
                entry.loadedAt = Date.now();
            } else {
                entry.reviews = new Map();
                entry.due = new Map();
                entry.loaded = false;
                entry.error = true;
            }
        }, function () {
            if (!alive) return;
            entry.reviews = new Map();
            entry.due = new Map();
            entry.loaded = false;
            entry.error = true;
            entry.fallbackReason = "sql-error";
        }).then(function () {
            entry.loading = false;
            entry.inFlight = null;
            if (alive) renderAllMounts();
        });
        return entry;
    }

    /* ------------------------------------------------------------- deck tree */

    function flattenDeckTree(node) {
        const names = [];
        const children = new Map();
        function walk(n, depth) {
            if (!n || typeof n !== "object" || depth > 12) return;
            const name = typeof n.name === "string" ? n.name : "";
            const kids = Array.isArray(n.children) ? n.children : [];
            if (name) {
                if (names.indexOf(name) < 0) names.push(name);
                const childNames = [];
                for (let i = 0; i < kids.length; i++) if (kids[i] && typeof kids[i].name === "string") childNames.push(kids[i].name);
                children.set(name, childNames);
            }
            for (let i = 0; i < kids.length; i++) walk(kids[i], depth + 1);
        }
        walk(node, 0);
        return { names: names, children: children };
    }
    function flushDeckWaiters() {
        const waiters = deckTreeCache.waiters.splice(0);
        for (let i = 0; i < waiters.length; i++) { try { waiters[i](); } catch (err) {} }
    }
    function loadDeckTree(force, onDone) {
        if (!alive) return;
        const now = Date.now();
        if (!force && deckTreeCache.names.length > 0 && now - deckTreeCache.loadedAt < 30000) { if (onDone) onDone(); return; }
        if (deckTreeCache.loading) { if (onDone) deckTreeCache.waiters.push(onDone); return; }
        if (typeof api.rpc !== "function") { deckTreeCache.failed = true; if (onDone) onDone(); return; }
        deckTreeCache.loading = true;
        if (onDone) deckTreeCache.waiters.push(onDone);
        let pending;
        try { pending = Promise.resolve(api.rpc("DecksService", "DeckTree", { now: Math.floor(Date.now() / 1000) })); }
        catch (err) { pending = Promise.reject(err); }
        pending.then(function (tree) {
            if (!alive) return;
            const parsed = flattenDeckTree(tree);
            deckTreeCache.names = parsed.names;
            deckTreeCache.children = parsed.children;
            deckTreeCache.loadedAt = Date.now();
            deckTreeCache.failed = false;
            deckTreeCache.loading = false;
            flushDeckWaiters();
            scheduleReconcile(10);
        }, function () {
            if (!alive) return;
            deckTreeCache.loading = false;
            deckTreeCache.failed = true;
            flushDeckWaiters();
        });
    }

    /* ------------------------------------------------------------- contexts */

    function collectExcluded(name, set, depth) {
        if (!name || set.has(name) || depth > 12) return;
        set.add(name);
        const kids = deckTreeCache.children.get(name) || [];
        for (let i = 0; i < kids.length; i++) collectExcluded(kids[i], set, depth + 1);
    }
    function buildMainSearch() {
        const set = new Set();
        for (let i = 0; i < config.excludedDecks.length; i++) collectExcluded(config.excludedDecks[i], set, 0);
        const parts = [];
        set.forEach(function (name) { parts.push("-deck:" + quoteSearchValue(name)); });
        return parts.join(" ");
    }
    function statsContextFromDom() {
        const panel = doc.querySelector('[data-testid="stats-panel"]');
        if (!panel) return { search: "deck:current", days: 365 };
        let search = "deck:current";
        const coll = panel.querySelector('[data-testid="stats-scope-collection"]');
        const input = panel.querySelector('[data-testid="stats-search-input"]');
        if (coll && coll.checked) search = "";
        else if (input && typeof input.value === "string") { const v = input.value.trim(); search = v || "deck:current"; }
        let days = 365;
        const all = panel.querySelector('[data-testid="stats-range-all"]');
        if (all && all.checked) days = 0;
        return { search: search, days: days };
    }
    function overviewDeckName() {
        const ov = doc.querySelector('[data-testid="overview-view"]');
        const title = ov ? ov.querySelector('[data-testid="overview-title"]') : null;
        return title && typeof title.textContent === "string" ? title.textContent.trim() : "";
    }
    function overviewSearch() {
        const text = overviewDeckName();
        if (text) return "deck:" + quoteSearchValue(text);
        return "deck:current";
    }
    function sqlFlagKey() {
        return "r" + (config.limresched ? "1" : "0") + "d" + (config.limcdel ? "1" : "0");
    }
    function buildContext(view, today) {
        if (view === "stats") {
            const s = statsContextFromDom();
            const scope = parseDeckSearch(s.search);
            return {
                view: "stats",
                search: s.search,
                days: s.days,
                cutoffOffset: s.days > 0 ? -s.days : null,
                limfcst: s.days > 0 ? s.days : 0,
                sqlScope: scope,
                key: "stats|" + s.search + "|" + s.days + "|" + sqlFlagKey(),
            };
        }
        let cutoff = null;
        if (config.limhist > 0) cutoff = -config.limhist;
        const ib = config.ignoreBefore ? parseISODate(config.ignoreBefore) : null;
        if (ib) {
            const off = dayDiff(today, ib);
            if (cutoff === null || off > cutoff) cutoff = off;
        }
        const days = cutoff === null ? 0 : Math.max(1, -cutoff + 1);
        let search = "";
        let scope = { mode: "all" };
        if (view === "overview") {
            const name = overviewDeckName();
            search = name ? "deck:" + quoteSearchValue(name) : "deck:current";
            scope = { mode: "deck", deckName: name };
        } else {
            search = buildMainSearch();
            scope = config.excludedDecks.length ? { mode: "exclude" } : { mode: "all" };
        }
        return { view: view, search: search, days: days, cutoffOffset: cutoff, limfcst: config.limfcst, sqlScope: scope, key: view + "|" + search + "|" + days + "|" + sqlFlagKey() };
    }
    function filteredData(entry, ctx) {
        const reviews = new Map();
        const cutoff = ctx.cutoffOffset;
        entry.reviews.forEach(function (count, offset) {
            if (count <= 0 || offset > 0) return;
            if (cutoff !== null && offset < cutoff) return;
            reviews.set(offset, count);
        });
        const due = new Map();
        entry.due.forEach(function (count, offset) {
            if (count > 0 && offset >= 0) due.set(offset, count);
        });
        return { reviews: reviews, due: due };
    }
    function computeSummary(data) {
        let total = 0, activeDays = 0, minOffset = null;
        const active = [];
        data.reviews.forEach(function (count, offset) {
            if (count <= 0 || offset > 0) return;
            total += count;
            activeDays += 1;
            active.push(offset);
            if (minOffset === null || offset < minOffset) minOffset = offset;
        });
        active.sort(function (a, b) { return a - b; });
        const activeSet = new Set(active);
        let longest = 0, run = 0, prev = null;
        for (let i = 0; i < active.length; i++) {
            const off = active[i];
            if (prev !== null && off === prev + 1) run += 1; else run = 1;
            if (run > longest) longest = run;
            prev = off;
        }
        let current = 0;
        let cursor = activeSet.has(0) ? 0 : activeSet.has(-1) ? -1 : null;
        while (cursor !== null && activeSet.has(cursor)) { current += 1; cursor -= 1; }
        const daysTotal = minOffset === null ? 1 : -minOffset + 1;
        const pct = daysTotal <= 1 ? 100 : Math.round((activeDays / daysTotal) * 100);
        const avg = Math.round(total / Math.max(activeDays, 1));
        return { total: total, activeDays: activeDays, avg: avg, pct: pct, longest: longest, current: current, minOffset: minOffset };
    }
    function computeBounds(data, today, summary, limfcst) {
        const minOffset = summary.minOffset === null ? 0 : Math.min(0, summary.minOffset);
        let maxDueOffset = 0;
        data.due.forEach(function (count, offset) {
            if (count <= 0 || offset <= 0) return;
            if (limfcst > 0 && offset > limfcst) return;
            if (offset > maxDueOffset) maxDueOffset = offset;
        });
        const minDate = addDays(today, minOffset);
        const maxDate = addDays(today, Math.max(0, maxDueOffset));
        return {
            minDate: minDate,
            maxDate: maxDate,
            minYear: minDate.getFullYear(),
            maxYear: Math.max(today.getFullYear(), maxDate.getFullYear()),
            minMonth: { y: minDate.getFullYear(), m: minDate.getMonth() },
            maxMonth: { y: maxDate.getFullYear(), m: maxDate.getMonth() },
        };
    }
    function defaultNav(today) {
        return { year: today.getFullYear(), startMonth: addMonths(today.getFullYear(), today.getMonth(), -4) };
    }
    function clampNav(nav, bounds, today) {
        if (!nav) nav = defaultNav(today);
        if (!Number.isFinite(nav.year)) nav.year = today.getFullYear();
        nav.year = Math.min(bounds.maxYear, Math.max(bounds.minYear, nav.year));
        let idx = nav.startMonth ? monthIndex(nav.startMonth) : monthIndex(addMonths(today.getFullYear(), today.getMonth(), -4));
        const minIdx = monthIndex(bounds.minMonth), maxIdx = monthIndex(bounds.maxMonth);
        if (!Number.isFinite(idx)) idx = minIdx;
        if (idx < minIdx) idx = minIdx;
        if (idx > maxIdx) idx = maxIdx;
        nav.startMonth = monthFromIndex(idx);
        return nav;
    }
    function navAvailability(bounds, nav, mode) {
        if (mode === "year") return { canPrev: nav.year > bounds.minYear, canNext: nav.year < bounds.maxYear };
        const idx = monthIndex(nav.startMonth), minIdx = monthIndex(bounds.minMonth), maxIdx = monthIndex(bounds.maxMonth);
        return { canPrev: idx > minIdx, canNext: idx + 9 <= maxIdx };
    }
    function valueAt(date, today, data, ctx) {
        const offset = dayDiff(today, date);
        if (offset > 0) {
            const due = data.due.get(offset) || 0;
            const ok = ctx.limfcst <= 0 || offset <= ctx.limfcst;
            if (due > 0 && ok) return { kind: "forecast", count: due, offset: offset };
            return { kind: "future", count: 0, offset: offset };
        }
        if (offset === 0) {
            const review = data.reviews.get(0) || 0;
            if (review > 0) return { kind: "review", count: review, offset: 0 };
            const due = data.due.get(0) || 0;
            if (due > 0) return { kind: "forecast", count: due, offset: 0 };
            return { kind: "past", count: 0, offset: 0 };
        }
        const review = data.reviews.get(offset) || 0;
        if (review > 0) return { kind: "review", count: review, offset: offset };
        return { kind: "past", count: 0, offset: offset };
    }
    /* ------------------------------------------------------------ rendering */

    function makeTextButton(label, handler, extraClass) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "awp-rh-text-btn" + (extraClass ? " " + extraClass : "");
        btn.textContent = label;
        btn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            try { handler(ev); } catch (err) {}
        });
        return btn;
    }

    function makeStat(label, valueText, unit, shade, colors, title) {
        const wrap = doc.createElement("span");
        wrap.className = "awp-rh-stat";
        wrap.title = title;
        const lab = doc.createElement("span");
        lab.className = "awp-rh-stat-label";
        lab.textContent = label + " ";
        const b = doc.createElement("b");
        b.textContent = valueText;
        if (shade !== null && shade >= 0 && colors[shade]) b.style.color = colors[shade];
        wrap.appendChild(lab);
        wrap.appendChild(b);
        if (unit) {
            const u = doc.createElement("span");
            u.className = "awp-rh-unit";
            u.textContent = " " + unit;
            wrap.appendChild(u);
        }
        return wrap;
    }

    function buildStatsLine(summary, colors, thresholds) {
        const row = doc.createElement("div");
        row.className = "awp-rh-stats";
        row.appendChild(makeStat("Daily average", String(summary.avg), "cards", avgShade(summary.avg, thresholds), colors, "Average reviews per active day"));
        row.appendChild(makeStat("Days learned", summary.pct + "%", "", percentShade(summary.pct), colors, "Percentage of days with review activity across the review history"));
        row.appendChild(makeStat("Longest streak", String(summary.longest), "days", streakShade(summary.longest), colors, "Longest consecutive streak of review activity (all review types included)"));
        row.appendChild(makeStat("Current streak", String(summary.current), "days", streakShade(summary.current), colors, "Current review streak (counts if there is activity today or yesterday)"));
        row.appendChild(makeStat("Total reviews", String(summary.total), "reviews", null, colors, "Total reviews in the current stats scope"));
        return row;
    }

    function buildLegend(colors, emptyColor, forecastColors) {
        const legend = doc.createElement("span");
        legend.className = "awp-rh-legend";
        legend.title = "Darker colors mean more reviews that day; grey cells show future due cards. Levels are scaled to the active-day average.";
        const less = doc.createElement("span");
        less.className = "awp-rh-legend-label";
        less.textContent = "Less";
        legend.appendChild(less);
        const swatchColors = [emptyColor, colors[2], colors[4], colors[6], colors[8], colors[9]];
        for (let i = 0; i < swatchColors.length; i++) {
            const sw = doc.createElement("span");
            sw.className = "awp-rh-swatch";
            sw.style.backgroundColor = swatchColors[i];
            legend.appendChild(sw);
        }
        const more = doc.createElement("span");
        more.className = "awp-rh-legend-label";
        more.textContent = "More";
        legend.appendChild(more);
        const dueLabel = doc.createElement("span");
        dueLabel.className = "awp-rh-legend-label";
        dueLabel.textContent = "Due";
        legend.appendChild(dueLabel);
        const dueSw = doc.createElement("span");
        dueSw.className = "awp-rh-swatch awp-rh-swatch--forecast";
        dueSw.style.backgroundColor = forecastColors[2];
        legend.appendChild(dueSw);
        return legend;
    }

    function createCell(mount, x, y, cell, colors, thresholds, emptyColor, forecastColors) {
        let fill = emptyColor;
        if (cell.kind === "review") fill = colors[cellLevel(cell.count, thresholds)];
        else if (cell.kind === "forecast") fill = forecastColors[forecastLevel(cell.count, thresholds)];
        let cls = "awp-rh-cell";
        if (cell.kind === "future") cls += " awp-rh-cell--future";
        if (cell.kind === "forecast") cls += " awp-rh-cell--forecast";
        if (cell.offset === 0) cls += " awp-rh-cell--today";
        if (mount.selectedOffset === cell.offset) cls += " awp-rh-cell--selected";
        const rect = svgNode("rect", {
            "class": cls,
            "x": x,
            "y": y,
            "width": GRID.cell,
            "height": GRID.cell,
            "rx": GRID.radius,
            "ry": GRID.radius,
            "fill": fill,
        });
        rect.setAttribute("data-offset", String(cell.offset));
        rect.setAttribute("data-count", String(cell.count));
        rect.setAttribute("data-kind", cell.kind);
        rect.setAttribute("data-label", formatDateLabel(cell.date));
        return rect;
    }

    function onSvgClick(ev, mount) {
        const cell = cellTarget(ev.target);
        if (!cell) return;
        ev.preventDefault();
        ev.stopPropagation();
        const kind = cell.getAttribute("data-kind") || "past";
        const offset = Number(cell.getAttribute("data-offset"));
        if (!Number.isFinite(offset)) return;
        if (kind === "future") return;
        if (mount.selectedOffset !== offset) {
            const svg = mount.root ? mount.root.querySelector("svg") : null;
            if (svg) {
                const prev = svg.querySelector(".awp-rh-cell--selected");
                if (prev) prev.classList.remove("awp-rh-cell--selected");
            }
            cell.classList.add("awp-rh-cell--selected");
            mount.selectedOffset = offset;
        }
        if (kind === "forecast") openDay("due", offset);
        else openDay("rated", offset);
    }

    function attachSvgEvents(svg, mount) {
        function safe(fn) { return function (ev) { try { fn(ev); } catch (err) {} }; }
        svg.addEventListener("pointerover", safe(onPointerMove));
        svg.addEventListener("pointermove", safe(onPointerMove));
        svg.addEventListener("pointerleave", safe(hideTooltip));
        svg.addEventListener("pointercancel", safe(hideTooltip));
        svg.addEventListener("click", safe(function (ev) { onSvgClick(ev, mount); }));
    }

    function appendWeekdayLabels(svg, top, firstDay) {
        const zh = isZhUi();
        for (let r = 0; r < 7; r++) {
            const actual = (firstDay + r) % 7;
            const label = svgNode("text", {
                "class": "awp-rh-weekday",
                "x": GRID.left - 4,
                "y": top + r * GRID.step + GRID.cell / 2,
                "text-anchor": "end",
                "dominant-baseline": "central",
            });
            label.textContent = zh ? WEEKDAYS_SHORT_ZH[actual] : WEEKDAYS_SHORT_EN[actual];
            svg.appendChild(label);
        }
    }

    function buildYearSvg(mount, today, data, ctx, colors, thresholds, emptyColor, forecastColors, year, firstDay) {
        const jan1 = new Date(year, 0, 1);
        const dec31 = new Date(year, 11, 31);
        const gridStart = startOfWeek(jan1, firstDay);
        const gridEnd = startOfWeek(dec31, firstDay);
        const weeks = Math.round(dayDiff(gridStart, gridEnd) / 7) + 1;
        const top = GRID.yearTop;
        const viewW = GRID.left + (weeks - 1) * GRID.step + GRID.cell + GRID.right;
        const viewH = top + 6 * GRID.step + GRID.cell + GRID.bottom;
        const svg = svgNode("svg", {
            "class": "awp-rh-svg",
            "viewBox": "0 0 " + viewW + " " + viewH,
            "role": "img",
            "aria-label": "Review heatmap: " + yearLabel(year) + "; hover for daily counts, click a day to open its reviews in Browse",
        });
        svg.style.maxWidth = viewW + "px";
        appendWeekdayLabels(svg, top, firstDay);
        let prevMonth = -1;
        let lastLabelWeek = -100;
        for (let w = 0; w < weeks; w++) {
            let firstDate = null;
            for (let r = 0; r < 7; r++) {
                const d = addDays(gridStart, w * 7 + r);
                if (d.getFullYear() === year) { firstDate = d; break; }
            }
            if (!firstDate) continue;
            const m = firstDate.getMonth();
            if (m !== prevMonth) {
                if (w - lastLabelWeek >= 2) {
                    const label = svgNode("text", { "class": "awp-rh-month", "y": top - 5 });
                    let x = GRID.left + w * GRID.step;
                    if (x + 24 > viewW) { x = viewW - 1; label.setAttribute("text-anchor", "end"); }
                    label.setAttribute("x", String(x));
                    label.textContent = monthLabel(firstDate);
                    svg.appendChild(label);
                    lastLabelWeek = w;
                }
                prevMonth = m;
            }
        }
        for (let w = 0; w < weeks; w++) {
            for (let r = 0; r < 7; r++) {
                const date = addDays(gridStart, w * 7 + r);
                if (date.getFullYear() !== year) continue;
                const info = valueAt(date, today, data, ctx);
                const cell = { date: date, kind: info.kind, count: info.count, offset: info.offset };
                svg.appendChild(createCell(mount, GRID.left + w * GRID.step, top + r * GRID.step, cell, colors, thresholds, emptyColor, forecastColors));
            }
        }
        attachSvgEvents(svg, mount);
        return { svg: svg, viewW: viewW };
    }

    function buildMonthsSvg(mount, today, data, ctx, colors, thresholds, emptyColor, forecastColors, startMonth, firstDay) {
        const top = GRID.monthTop;
        const svg = svgNode("svg", { "class": "awp-rh-svg", "role": "img" });
        appendWeekdayLabels(svg, top, firstDay);
        let x = GRID.left;
        let lastEnd = GRID.left;
        const baseIdx = monthIndex(startMonth);
        for (let i = 0; i < 9; i++) {
            const m = monthFromIndex(baseIdx + i);
            const first = new Date(m.y, m.m, 1);
            const last = new Date(m.y, m.m + 1, 0);
            const bStart = startOfWeek(first, firstDay);
            const bEnd = startOfWeek(last, firstDay);
            const wcount = Math.round(dayDiff(bStart, bEnd) / 7) + 1;
            const blockX = x;
            for (let w = 0; w < wcount; w++) {
                for (let r = 0; r < 7; r++) {
                    const date = addDays(bStart, w * 7 + r);
                    if (date.getMonth() !== m.m || date.getFullYear() !== m.y) continue;
                    const info = valueAt(date, today, data, ctx);
                    const cell = { date: date, kind: info.kind, count: info.count, offset: info.offset };
                    svg.appendChild(createCell(mount, blockX + w * GRID.step, top + r * GRID.step, cell, colors, thresholds, emptyColor, forecastColors));
                }
            }
            const blockW = (wcount - 1) * GRID.step + GRID.cell;
            const label = svgNode("text", {
                "class": "awp-rh-month",
                "x": blockX + blockW / 2,
                "y": top + 6 * GRID.step + GRID.cell + 8,
                "text-anchor": "middle",
            });
            label.textContent = monthLabel(first);
            svg.appendChild(label);
            lastEnd = blockX + blockW;
            x = blockX + blockW + GRID.blockGap;
        }
        const viewW = lastEnd + GRID.right;
        const viewH = top + 6 * GRID.step + GRID.cell + GRID.monthLabelH + GRID.bottom;
        svg.setAttribute("viewBox", "0 0 " + viewW + " " + viewH);
        svg.setAttribute("aria-label", "Review heatmap: " + monthRangeLabel(startMonth, 9) + "; hover for daily counts, click a day to open its reviews in Browse");
        svg.style.maxWidth = viewW + "px";
        attachSvgEvents(svg, mount);
        return { svg: svg, viewW: viewW };
    }

    function buildControls(mount, availability) {
        const controls = doc.createElement("span");
        controls.className = "awp-rh-controls";
        function button(action, label, glyph, title, disabled) {
            const b = doc.createElement("button");
            b.type = "button";
            b.className = "awp-rh-icon-btn";
            b.setAttribute("data-awp-rh", action);
            b.setAttribute("aria-label", label);
            b.title = title;
            b.textContent = glyph;
            if (disabled) {
                b.setAttribute("aria-disabled", "true");
                b.classList.add("awp-rh-icon-btn--muted");
            }
            b.addEventListener("click", function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                try {
                    if (action === "nav-home") {
                        if (ev.shiftKey) updateConfig({ mode: config.mode === "year" ? "months" : "year" });
                        else navigateMount(mount, "today");
                    } else if (action === "nav-prev") navigateMount(mount, ev.shiftKey ? "first" : "prev");
                    else navigateMount(mount, ev.shiftKey ? "last" : "next");
                } catch (err) {}
            });
            return b;
        }
        controls.appendChild(button("nav-prev", "Previous", "◀", "Previous page (Shift+click to jump to the earliest)", !availability.canPrev));
        controls.appendChild(button("nav-home", "Today", "●", "Back to today (Shift+click to switch display mode)", false));
        controls.appendChild(button("nav-next", "Next", "▶", "Next page (Shift+click to jump to the latest)", !availability.canNext));
        return controls;
    }

    function buildCollapsedBar() {
        const bar = doc.createElement("div");
        bar.className = "awp-rh-collapsed";
        const text = doc.createElement("span");
        text.textContent = "Review heatmap hidden";
        const showBtn = makeTextButton("Show", function () { updateConfig({ display: { deckbrowser: true } }); });
        showBtn.setAttribute("data-awp-rh", "show");
        const settingsBtn = makeTextButton("Settings", function (ev) { openSettings(ev.currentTarget); });
        settingsBtn.setAttribute("data-awp-rh", "open-settings");
        const disclaimer = doc.createElement("span");
        disclaimer.className = "awp-rh-disclaimer";
        disclaimer.textContent = "Unofficial web port - not affiliated with Anki";
        bar.appendChild(text);
        bar.appendChild(showBtn);
        bar.appendChild(settingsBtn);
        bar.appendChild(disclaimer);
        return bar;
    }

    function renderMount(mount) {
        if (!alive || !mount || !mount.root || !mount.root.isConnected) return;
        hideTooltip();
        const view = mount.view;
        const showHeatmap = !!config.display[view];
        const showStats = showHeatmap || !!config.statsvis;
        if (view === "deckbrowser" && !showHeatmap && !showStats) {
            mount.root.style.maxWidth = "620px";
            mount.root.replaceChildren(buildCollapsedBar());
            return;
        }
        const today = todayFor(rolloverHour);
        const ctx = mount.ctx || buildContext(view, today);
        let entry = getEntry(ctx);
        if (!entry.loaded && !entry.loading && !entry.error) entry = ensureEntry(ctx, false);
        const data = filteredData(entry, ctx);
        const summary = computeSummary(data);
        const bounds = computeBounds(data, today, summary, ctx.limfcst);
        const dark = isDarkTheme();
        currentDark = dark;
        const colors = themeColors(config.palette, dark);
        const scale = Math.max(20, summary.avg);
        const thresholds = LEGEND_FACTORS.map(function (f) { return f * scale; });
        const emptyColor = dark ? EMPTY_DARK : EMPTY_LIGHT;
        const forecastColors = dark ? FORECAST_GREYS_DARK : FORECAST_GREYS_LIGHT;
        let nav = mount.nav;
        if (!nav || mount.navMode !== config.mode) {
            nav = defaultNav(today);
            mount.nav = nav;
            mount.navMode = config.mode;
        }
        clampNav(nav, bounds, today);
        const availability = navAvailability(bounds, nav, config.mode);

        let svg = null;
        let viewW = 0;
        let caption = "";
        if (showHeatmap) {
            if (config.mode === "months") {
                const built = buildMonthsSvg(mount, today, data, ctx, colors, thresholds, emptyColor, forecastColors, nav.startMonth, config.firstDay);
                svg = built.svg;
                viewW = built.viewW;
                caption = monthRangeLabel(nav.startMonth, 9);
            } else {
                const built = buildYearSvg(mount, today, data, ctx, colors, thresholds, emptyColor, forecastColors, nav.year, config.firstDay);
                svg = built.svg;
                viewW = built.viewW;
                caption = yearLabel(nav.year);
            }
        }

        const panel = doc.createElement("section");
        panel.className = "awp-rh-panel";
        panel.setAttribute("aria-label", "Review heatmap (" + VIEW_LABELS[view] + ", unofficial web port)");
        panel.setAttribute("data-awp-rh-view", view);

        const head = doc.createElement("div");
        head.className = "awp-rh-head";
        const titleRow = doc.createElement("div");
        titleRow.className = "awp-rh-title-row";
        const title = doc.createElement("span");
        title.className = "awp-rh-title";
        title.textContent = "Review heatmap";
        const badge = doc.createElement("span");
        badge.className = "awp-rh-badge";
        badge.textContent = "Unofficial web port";
        badge.title = "Unofficial web port - not affiliated with Anki or the original author";
        titleRow.appendChild(title);
        titleRow.appendChild(badge);
        if (caption) {
            const cap = doc.createElement("span");
            cap.className = "awp-rh-caption";
            cap.textContent = caption;
            titleRow.appendChild(cap);
        }
        const spacer = doc.createElement("span");
        spacer.className = "awp-rh-spacer";
        spacer.style.flex = "1 1 auto";
        titleRow.appendChild(spacer);
        if (showHeatmap) titleRow.appendChild(buildControls(mount, availability));
        if (!showHeatmap && showStats) {
            const showBtn = makeTextButton("Show heatmap", function () {
                const patch = { display: {} };
                patch.display[view] = true;
                updateConfig(patch);
            });
            showBtn.setAttribute("data-awp-rh", "show");
            titleRow.appendChild(showBtn);
        }
        const gear = doc.createElement("button");
        gear.type = "button";
        gear.className = "awp-rh-icon-btn awp-rh-gear";
        gear.setAttribute("data-awp-rh", "open-settings");
        gear.setAttribute("aria-label", "Heatmap settings");
        gear.title = "Options (Shift+click to cycle color themes)";
        gear.textContent = "⚙";
        gear.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            try {
                if (ev.shiftKey) {
                    const idx = THEME_ORDER.indexOf(config.palette);
                    updateConfig({ palette: THEME_ORDER[(idx + 1) % THEME_ORDER.length] });
                } else {
                    openSettings(gear);
                }
            } catch (err) {}
        });
        titleRow.appendChild(gear);
        const heart = doc.createElement("button");
        heart.type = "button";
        heart.className = "awp-rh-icon-btn awp-rh-heart";
        heart.setAttribute("data-awp-rh", "contrib");
        heart.setAttribute("aria-label", "Support & contributions");
        heart.title = "Support & contributions (Shift+click to open the Snanki mini-game)";
        heart.textContent = "♥";
        heart.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            try {
                if (ev.shiftKey) openSnanki(heart);
                else openContribDialog(heart);
            } catch (err) {}
        });
        titleRow.appendChild(heart);
        head.appendChild(titleRow);
        panel.appendChild(head);

        if (showStats) panel.appendChild(buildStatsLine(summary, colors, thresholds));

        if (svg) {
            const svgWrap = doc.createElement("div");
            svgWrap.className = "awp-rh-svg-wrap";
            svgWrap.appendChild(svg);
            panel.appendChild(svgWrap);
        }

        const footer = doc.createElement("div");
        footer.className = "awp-rh-foot";
        if (showHeatmap && config.legend) footer.appendChild(buildLegend(colors, emptyColor, forecastColors));
        let statusText = "";
        if ((entry.loading && !entry.loaded) || (!entry.loaded && !entry.loading && !entry.error)) statusText = "Loading review history…";
        else if (entry.error && !entry.loaded) statusText = "Could not read review history; showing an empty grid";
        else if (entry.loaded && summary.total === 0 && data.due.size === 0) statusText = "No review history yet";
        if (!statusText && entry.loaded && entry.graphsFailed) statusText = "Due forecast data is temporarily unavailable";
        if (!statusText && entry.loaded && entry.fallbackReason === "custom-search") statusText = "Custom search: history comes from the stats API (SQL filters not applicable)";
        else if (!statusText && entry.loaded && (entry.fallbackReason === "sql-error" || entry.fallbackReason === "sql-unavailable" || entry.fallbackReason === "no-deck")) statusText = "Read-only SQL unavailable: history fell back to the stats API (filter switches have no effect)";
        if (!showHeatmap && showStats) statusText = statusText ? statusText + " · Review heatmap hidden, showing stats only" : "Review heatmap hidden, showing stats only";
        if (statusText) {
            const status = doc.createElement("span");
            status.className = "awp-rh-status";
            status.textContent = statusText;
            footer.appendChild(status);
        }
        const disclaimer = doc.createElement("span");
        disclaimer.className = "awp-rh-disclaimer";
        disclaimer.textContent = "Unofficial web port - not affiliated with Anki";
        footer.appendChild(disclaimer);
        panel.appendChild(footer);

        const maxWidth = viewW > 0 ? viewW + 28 : 440;
        mount.root.style.maxWidth = Math.max(340, maxWidth) + "px";
        mount.root.replaceChildren(panel);
    }

    function renderAllMounts() {
        if (!alive) return;
        mounts.forEach(function (mount) {
            try { renderMount(mount); } catch (err) {}
        });
    }

    function navigateMount(mount, action) {
        if (!alive || !mount) return;
        const today = todayFor(rolloverHour);
        const ctx = mount.ctx || buildContext(mount.view, today);
        const entry = getEntry(ctx);
        const data = filteredData(entry, ctx);
        const summary = computeSummary(data);
        const bounds = computeBounds(data, today, summary, ctx.limfcst);
        let nav = mount.nav || defaultNav(today);
        clampNav(nav, bounds, today);
        if (config.mode === "year") {
            if (action === "prev") nav.year = Math.max(bounds.minYear, nav.year - 1);
            else if (action === "next") nav.year = Math.min(bounds.maxYear, nav.year + 1);
            else if (action === "first") nav.year = bounds.minYear;
            else if (action === "last") nav.year = bounds.maxYear;
            else if (action === "today") nav.year = today.getFullYear();
        } else {
            const minIdx = monthIndex(bounds.minMonth), maxIdx = monthIndex(bounds.maxMonth);
            let idx = monthIndex(nav.startMonth);
            if (action === "prev") {
                const n = idx - 9;
                idx = n >= minIdx ? n : (idx > minIdx ? minIdx : idx);
            } else if (action === "next") {
                const n = idx + 9;
                if (n <= maxIdx) idx = n;
            } else if (action === "first") idx = minIdx;
            else if (action === "last") idx = maxIdx;
            else if (action === "today") {
                const def = monthIndex(addMonths(today.getFullYear(), today.getMonth(), -4));
                idx = Math.min(maxIdx, Math.max(minIdx, def));
            }
            nav.startMonth = monthFromIndex(idx);
        }
        mount.nav = nav;
        try { renderMount(mount); } catch (err) {}
    }
    /* -------------------------------------------------------------- config */

    function updateConfig(patch) {
        if (!patch || typeof patch !== "object") return;
        const next = cloneConfig(config);
        const keys = Object.keys(patch);
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            if (k === "display") {
                const d = patch.display || {};
                if (d.deckbrowser !== undefined) next.display.deckbrowser = !!d.deckbrowser;
                if (d.overview !== undefined) next.display.overview = !!d.overview;
                if (d.stats !== undefined) next.display.stats = !!d.stats;
            } else if (k === "excludedDecks") {
                next.excludedDecks = Array.isArray(patch.excludedDecks) ? patch.excludedDecks.slice() : [];
            } else {
                next[k] = patch[k];
            }
        }
        config = normalizeConfig(next);
        if (config.mode !== lastAppliedMode) {
            lastAppliedMode = config.mode;
            mounts.forEach(function (m) { m.nav = null; m.navMode = null; });
        }
        saveConfig(config);
        reconcileMounts();
        renderAllMounts();
        if (typeof modalSync === "function") { try { modalSync(); } catch (err) {} }
    }

    /* ------------------------------------------------------------ mounting */

    function createMount(view) {
        return { view: view, root: null, ctx: null, ctxKey: "", entryRef: null, nav: null, navMode: null, selectedOffset: null };
    }
    function unmountMount(view) {
        const mount = mounts.get(view);
        if (!mount) return;
        if (mount.root) { try { mount.root.remove(); } catch (err) {} }
        mounts.delete(view);
    }
    function wantsMount(view) {
        if (view === "deckbrowser") return true;
        return !!config.display[view] || !!config.statsvis;
    }
    function getAnchorForView(view) {
        if (view === "deckbrowser") {
            const browser = doc.querySelector('[data-testid="deck-browser"]');
            if (!browser) return null;
            const host = browser.querySelector(".deck-browser__scroll") || browser;
            const before = host.querySelector("table.deck-table") || host.querySelector("table") || host.querySelector('[data-testid="studied-today"]') || host.firstChild || null;
            return { host: host, before: before };
        }
        if (view === "overview") {
            const ov = doc.querySelector('[data-testid="overview-view"]');
            if (!ov) return null;
            const host = ov.querySelector(".study-overview__inner") || ov.querySelector(".study-overview__scroll") || ov;
            return { host: host, before: null };
        }
        if (view === "stats") {
            const panel = doc.querySelector('[data-testid="stats-panel"]');
            if (!panel) return null;
            const host = panel.querySelector('[data-testid="stats-scroll"]') || panel.querySelector(".stats-scroll");
            if (!host) return null;
            const grid = host.querySelector('[data-testid="stats-grid"]') || host.querySelector(".stats-grid");
            const before = grid || host.firstChild || null;
            return { host: host, before: before };
        }
        return null;
    }
    function indexInChildren(el, child) {
        const kids = el.children;
        if (!kids) return -1;
        for (let i = 0; i < kids.length; i++) if (kids[i] === child) return i;
        return -1;
    }
    function isRootAttached(root, anchor) {
        if (root.parentNode !== anchor.host) return false;
        const ri = indexInChildren(anchor.host, root);
        if (ri < 0) return false;
        if (anchor.before && anchor.before !== root) {
            const bi = indexInChildren(anchor.host, anchor.before);
            if (bi >= 0 && ri > bi) return false;
        } else if (!anchor.before) {
            if (ri !== anchor.host.children.length - 1) return false;
        }
        return true;
    }
    function reconcileMounts() {
        if (!alive) return;
        const today = todayFor(rolloverHour);
        let dirty = false;
        const views = ["deckbrowser", "overview", "stats"];
        for (let vi = 0; vi < views.length; vi++) {
            const view = views[vi];
            const anchor = getAnchorForView(view);
            const want = !!anchor && wantsMount(view);
            if (!want) {
                if (mounts.has(view)) unmountMount(view);
                continue;
            }
            let mount = mounts.get(view);
            const isNew = !mount;
            if (!mount) { mount = createMount(view); mounts.set(view, mount); }
            const id = ROOT_IDS[view];
            let stale = null;
            try { stale = doc.getElementById(id); } catch (err) {}
            if (stale && stale !== mount.root) { try { stale.remove(); } catch (err) {} }
            if (!mount.root) {
                mount.root = doc.createElement("div");
                mount.root.id = id;
                mount.root.className = "awp-rh-root";
                mount.root.setAttribute(ROOT_ATTR, view);
                dirty = true;
            }
            const root = mount.root;
            if (!isRootAttached(root, anchor)) {
                try {
                    if (anchor.before && anchor.before.parentNode === anchor.host) anchor.host.insertBefore(root, anchor.before);
                    else anchor.host.appendChild(root);
                    dirty = true;
                } catch (err) {}
            }
            const ctx = buildContext(view, today);
            if (isNew || !mount.ctx || mount.ctxKey !== ctx.key) {
                const firstLoad = isNew || !mount.entryRef;
                mount.ctx = ctx;
                mount.ctxKey = ctx.key;
                mount.entryRef = ensureEntry(ctx, false, firstLoad ? 2000 : undefined);
                dirty = true;
            } else {
                mount.ctx = ctx;
            }
            if (!mount.nav || mount.navMode !== config.mode) {
                mount.nav = defaultNav(today);
                mount.navMode = config.mode;
                dirty = true;
            }
            if (isNew) dirty = true;
        }
        if (dirty) renderAllMounts();
    }
    function scheduleReconcile(delay) {
        if (!alive || reconcileTimer != null) return;
        reconcileTimer = win.setTimeout(function () {
            reconcileTimer = null;
            try { reconcileMounts(); } catch (err) {}
        }, typeof delay === "number" ? delay : 60);
    }
    function refreshAll(force, delay) {
        if (!alive) return;
        if (refreshTimer != null) win.clearTimeout(refreshTimer);
        refreshTimer = win.setTimeout(function () {
            refreshTimer = null;
            if (!alive) return;
            try {
                reconcileMounts();
                const today = todayFor(rolloverHour);
                mounts.forEach(function (mount) {
                    const ctx = buildContext(mount.view, today);
                    const keyChanged = mount.ctxKey !== ctx.key;
                    mount.ctx = ctx;
                    mount.ctxKey = ctx.key;
                    if (keyChanged || !mount.entryRef) mount.entryRef = ensureEntry(ctx, force);
                    else if (force) ensureEntry(ctx, true);
                    else {
                        const entry = getEntry(ctx);
                        if (!entry.loaded && !entry.loading && !entry.error) ensureEntry(ctx, false);
                    }
                });
                renderAllMounts();
            } catch (err) {}
        }, typeof delay === "number" ? delay : 150);
    }

    /* ------------------------------------------------------------- settings */

    function createGroup(title) {
        const group = doc.createElement("section");
        group.className = "awp-rh-group";
        const h = doc.createElement("div");
        h.className = "awp-rh-group-title";
        h.textContent = title;
        group.appendChild(h);
        return group;
    }
    function createField(labelText, controlEl, hintText, disabled) {
        const row = doc.createElement("label");
        row.className = "awp-rh-field" + (disabled ? " awp-rh-field--disabled" : "");
        const labWrap = doc.createElement("span");
        const lab = doc.createElement("span");
        lab.className = "awp-rh-field-label";
        lab.textContent = labelText;
        labWrap.appendChild(lab);
        if (hintText) {
            const hint = doc.createElement("span");
            hint.className = "awp-rh-field-hint";
            hint.textContent = hintText;
            labWrap.appendChild(hint);
        }
        const ctrl = doc.createElement("span");
        ctrl.className = "awp-rh-field-control";
        ctrl.appendChild(controlEl);
        row.appendChild(labWrap);
        row.appendChild(ctrl);
        return row;
    }
    function makeCheckbox(checked, onChange, disabled) {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "awp-rh-checkbox";
        input.checked = !!checked;
        if (disabled) input.disabled = true;
        input.addEventListener("change", function () { try { onChange(!!input.checked); } catch (err) {} });
        return input;
    }
    function makeSelect(options, value, onChange, extraClass) {
        const select = doc.createElement("select");
        select.className = "awp-rh-select" + (extraClass ? " " + extraClass : "");
        for (let i = 0; i < options.length; i++) {
            const opt = doc.createElement("option");
            opt.value = String(options[i].value);
            opt.textContent = options[i].label;
            select.appendChild(opt);
        }
        select.value = String(value);
        select.addEventListener("change", function () { try { onChange(select.value); } catch (err) {} });
        return select;
    }
    function makeNumber(value, min, max, onChange) {
        const input = doc.createElement("input");
        input.type = "number";
        input.className = "awp-rh-number";
        input.min = String(min);
        input.max = String(max);
        input.step = "1";
        input.value = String(value);
        input.addEventListener("change", function () {
            let n = Number(input.value);
            if (!Number.isFinite(n) || n < min) n = min;
            n = Math.floor(n);
            if (n > max) n = max;
            input.value = String(n);
            try { onChange(n); } catch (err) {}
        });
        return input;
    }
    function makeDateInput(value, onChange) {
        const input = doc.createElement("input");
        input.type = "date";
        input.className = "awp-rh-date";
        input.value = value || "";
        input.addEventListener("change", function () { try { onChange(input.value || ""); } catch (err) {} });
        return input;
    }
    function makeSubnote(text) {
        const p = doc.createElement("p");
        p.className = "awp-rh-subnote";
        p.textContent = text;
        return p;
    }

    function closeSettings() {
        if (modalKeyHandler) {
            try { doc.removeEventListener("keydown", modalKeyHandler, true); } catch (err) {}
            modalKeyHandler = null;
        }
        if (modalBackdrop) {
            try { modalBackdrop.remove(); } catch (err) {}
            modalBackdrop = null;
        }
        modalSync = null;
        const trigger = modalTrigger;
        modalTrigger = null;
        if (trigger && trigger.isConnected && typeof trigger.focus === "function") {
            try { trigger.focus(); } catch (err) {}
        }
    }

    function openSettings(trigger) {
        if (!alive) return;
        closeSettings();
        hideTooltip();
        modalTrigger = trigger || null;
        const backdrop = doc.createElement("div");
        backdrop.className = "awp-rh-backdrop";
        backdrop.setAttribute(MODAL_ATTR, "1");
        const dialog = doc.createElement("div");
        dialog.className = "awp-rh-modal";
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-label", "Review heatmap settings");
        dialog.tabIndex = -1;

        const head = doc.createElement("div");
        head.className = "awp-rh-modal-head";
        const title = doc.createElement("div");
        title.className = "awp-rh-modal-title";
        title.textContent = "Review heatmap settings";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "awp-rh-icon-btn awp-rh-modal-close";
        closeBtn.setAttribute("aria-label", "Close settings");
        closeBtn.title = "Close";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", function (ev) { ev.preventDefault(); try { closeSettings(); } catch (err) {} });
        head.appendChild(title);
        head.appendChild(closeBtn);
        dialog.appendChild(head);

        const controls = {};

        /* --- appearance --- */
        const gAppearance = createGroup("Heatmap appearance");
        const paletteOptions = THEME_ORDER.map(function (key) { return { value: key, label: THEMES[key].label }; });
        controls.palette = makeSelect(paletteOptions, config.palette, function (value) { updateConfig({ palette: value }); });
        gAppearance.appendChild(createField("Color scheme", controls.palette, "The original five theme palettes; light and dark themes switch shades automatically"));
        const modeOptions = [{ value: "year", label: RANGE_LABELS.year }, { value: "months", label: RANGE_LABELS.months }];
        controls.mode = makeSelect(modeOptions, config.mode, function (value) { updateConfig({ mode: value }); });
        gAppearance.appendChild(createField("Calendar mode", controls.mode, "Yearly Overview follows the calendar year; Continuous Timeline shows 9 months at once"));
        const dayOptions = [{ value: 1, label: "Monday (default, as original)" }, { value: 0, label: "Sunday" }];
        controls.firstDay = makeSelect(dayOptions, config.firstDay, function (value) { updateConfig({ firstDay: Number(value) }); });
        gAppearance.appendChild(createField("First day of week", controls.firstDay, "Which weekday starts each week"));
        controls.legend = makeCheckbox(config.legend, function (checked) { updateConfig({ legend: checked }); });
        gAppearance.appendChild(createField("Show color legend", controls.legend, "Show the Less-to-More and Due scales at the bottom of the panel"));
        dialog.appendChild(gAppearance);

        /* --- visibility --- */
        const gVisibility = createGroup("Heatmap visibility");
        controls.deckbrowser = makeCheckbox(config.display.deckbrowser, function (checked) { updateConfig({ display: { deckbrowser: checked } }); });
        gVisibility.appendChild(createField("Main screen", controls.deckbrowser, "The deck browser shown after startup"));
        controls.overview = makeCheckbox(config.display.overview, function (checked) { updateConfig({ display: { overview: checked } }); });
        gVisibility.appendChild(createField("Deck screen", controls.overview, "The overview shown after clicking a deck (current deck only)"));
        controls.stats = makeCheckbox(config.display.stats, function (checked) { updateConfig({ display: { stats: checked } }); });
        gVisibility.appendChild(createField("Stats screen", controls.stats, "Top of the stats window (follows the stats scope and time range)"));
        dialog.appendChild(gVisibility);

        /* --- streak visibility --- */
        const gStreak = createGroup("Streak visibility");
        controls.statsvis = makeCheckbox(config.statsvis, function (checked) { updateConfig({ statsvis: checked }); });
        gStreak.appendChild(createField("Show streaks and stats even when the heatmap is disabled", controls.statsvis, "Overrides the visibility options above; shows only the daily average / days learned / streak stats bar"));
        dialog.appendChild(gStreak);

        /* --- history & forecast --- */
        const gHistory = createGroup("History & forecast");
        controls.limhist = makeNumber(config.limhist, 0, 100000, function (value) { updateConfig({ limhist: value }); });
        gHistory.appendChild(createField("History limit (days)", controls.limhist, "Limit how many past days are included; 0 = unlimited"));
        controls.limfcst = makeNumber(config.limfcst, 0, FORECAST_LIMIT_MAX, function (value) { updateConfig({ limfcst: value }); });
        gHistory.appendChild(createField("Forecast limit (days)", controls.limfcst, "Limit how many future due days are shown; 0 = unlimited"));
        controls.ignoreBefore = makeDateInput(config.ignoreBefore, function (value) { updateConfig({ ignoreBefore: value }); });
        const dateWrap = doc.createElement("span");
        dateWrap.className = "awp-rh-field-control";
        dateWrap.appendChild(controls.ignoreBefore);
        const clearDateBtn = makeTextButton("Clear", function () { controls.ignoreBefore.value = ""; updateConfig({ ignoreBefore: "" }); });
        dateWrap.appendChild(clearDateBtn);
        const dateRow = doc.createElement("label");
        dateRow.className = "awp-rh-field";
        const dateLabWrap = doc.createElement("span");
        const dateLab = doc.createElement("span");
        dateLab.className = "awp-rh-field-label";
        dateLab.textContent = "Ignore data before this date";
        const dateHint = doc.createElement("span");
        dateHint.className = "awp-rh-field-hint";
        dateHint.textContent = "Exclude early records from when you were still learning Anki; empty = do not ignore";
        dateLabWrap.appendChild(dateLab);
        dateLabWrap.appendChild(dateHint);
        dateRow.appendChild(dateLabWrap);
        dateRow.appendChild(dateWrap);
        gHistory.appendChild(dateRow);
        gHistory.appendChild(makeSubnote("History/forecast limits and ignore-before date apply only to the main and deck screens; the stats screen follows the stats window's own deck/time range."));
        dialog.appendChild(gHistory);

        /* --- history filters (read-only SQL) --- */
        const gFilters = createGroup("History filters (read-only SQL)");
        controls.limcdel = makeCheckbox(config.limcdel, function (checked) { updateConfig({ limcdel: checked }); });
        gFilters.appendChild(createField("Exclude deleted cards from history", controls.limcdel, "Read-only SQL: cid IN (SELECT id FROM cards); falls back with no effect when SQL is unavailable"));
        controls.limresched = makeCheckbox(config.limresched, function (checked) { updateConfig({ limresched: checked }); });
        gFilters.appendChild(createField("Exclude manual reschedules from history", controls.limresched, "Read-only SQL: ease >= 1 (enabled by default in the original)"));
        gFilters.appendChild(makeSubnote("These two original filters use read-only AnkidroidService.RunDbCommand (SELECT only) with the original revlog SQL semantics; when the core lacks SQL support or the query fails, history falls back to StatsService.Graphs and the panel shows a downgrade notice, in which case the filter switches have no effect."));
        dialog.appendChild(gFilters);

        /* --- excluded decks --- */
        const gDecks = createGroup("Exclude decks from the main heatmap");
        const deckListEl = doc.createElement("div");
        deckListEl.className = "awp-rh-deck-list";
        const deckRowEl = doc.createElement("div");
        deckRowEl.className = "awp-rh-deck-row";
        gDecks.appendChild(deckListEl);
        gDecks.appendChild(deckRowEl);
        gDecks.appendChild(makeSubnote("Excluded decks (including child decks) are left out of the main-screen heatmap and stats; a deck's own heatmap still works when opened on the deck screen."));
        dialog.appendChild(gDecks);

        function renderDeckExclusions() {
            try { deckListEl.replaceChildren(); } catch (err) { return; }
            const excluded = config.excludedDecks;
            if (excluded.length === 0) {
                const empty = doc.createElement("span");
                empty.className = "awp-rh-deck-empty";
                empty.textContent = "(no decks excluded)";
                deckListEl.appendChild(empty);
            } else {
                for (let i = 0; i < excluded.length; i++) {
                    (function (name) {
                        const chip = doc.createElement("span");
                        chip.className = "awp-rh-deck-chip";
                        const text = doc.createElement("span");
                        text.textContent = name;
                        const rm = doc.createElement("button");
                        rm.type = "button";
                        rm.setAttribute("aria-label", "Remove excluded deck " + name);
                        rm.title = "Remove";
                        rm.textContent = "✕";
                        rm.addEventListener("click", function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            updateConfig({ excludedDecks: config.excludedDecks.filter(function (n) { return n !== name; }) });
                        });
                        chip.appendChild(text);
                        chip.appendChild(rm);
                        deckListEl.appendChild(chip);
                    })(excluded[i]);
                }
            }
            try { deckRowEl.replaceChildren(); } catch (err) { return; }
            if (deckTreeCache.names.length > 0) {
                const available = deckTreeCache.names.filter(function (n) { return excluded.indexOf(n) < 0; });
                if (available.length > 0) {
                    const select = makeSelect(available.map(function (n) { return { value: n, label: n }; }), available[0], function () {}, "awp-rh-deck-select");
                    const addBtn = makeTextButton("Add exclusion", function () {
                        const name = select.value;
                        if (name) updateConfig({ excludedDecks: config.excludedDecks.concat([name]) });
                    });
                    deckRowEl.appendChild(select);
                    deckRowEl.appendChild(addBtn);
                } else {
                    const all = doc.createElement("span");
                    all.className = "awp-rh-deck-empty";
                    all.textContent = "All decks are excluded";
                    deckRowEl.appendChild(all);
                }
            } else {
                const manual = doc.createElement("input");
                manual.type = "text";
                manual.className = "awp-rh-select awp-rh-deck-select";
                manual.placeholder = "Enter deck name";
                manual.setAttribute("aria-label", "Deck name");
                const addBtn = makeTextButton("Add exclusion", function () {
                    const name = manual.value.trim();
                    if (name) updateConfig({ excludedDecks: config.excludedDecks.concat([name]) });
                });
                deckRowEl.appendChild(manual);
                deckRowEl.appendChild(addBtn);
                if (deckTreeCache.failed || !deckTreeCache.loading) {
                    const retry = makeTextButton("Load deck list", function () { loadDeckTree(true, function () { renderDeckExclusions(); }); });
                    deckRowEl.appendChild(retry);
                }
                const hint = doc.createElement("span");
                hint.className = "awp-rh-deck-empty";
                hint.textContent = deckTreeCache.loading ? "Loading deck list…" : "Could not load the deck list; enter a deck name manually (add child decks separately)";
                deckRowEl.appendChild(hint);
            }
        }
        modalSync = renderDeckExclusions;

        /* --- about & limitations --- */
        const gAbout = createGroup("About & limitations");
        const limits = doc.createElement("div");
        limits.className = "awp-rh-limits";
        const intro = doc.createElement("div");
        intro.textContent = "Unofficial web port, not affiliated with Anki or the original desktop add-on author (Glutanimate), and not endorsed or authorized by them.";
        const ul = doc.createElement("ul");
        const notes = [
            "Review history is read through read-only SQL (AnkidroidService.RunDbCommand, SELECT only) with the original revlog SQL semantics; when the core lacks SQL support or the query fails, history falls back to StatsService.Graphs and the panel shows a notice.",
            "Forecast cells (grey scale) come from futureDue in StatsService.Graphs and show how many cards are due each future day; the visible future range depends on the futureDue data returned by the core.",
            "History limit, forecast limit and ignore-before date apply to the main and deck screens as in the original; the stats screen follows the stats window's own deck/time range.",
            "Excluding deleted cards (cid IN (SELECT id FROM cards)) and manual reschedules (ease >= 1) apply when SQL is available; excluded decks filter both the search query and the SQL deck filter (including child decks).",
            "Clicking a review day opens Browse with prop:rated=0/-N; clicking a forecast day uses prop:due=N. The host merges params into an already-open Browse window and refreshes its search (including popup message forwarding).",
            "The heart button opens Support & contributions links (external pages are opened with window.open only when you click, never automatically); Shift+click the heart or use the button in the contributions panel to open the Snanki mini-game (lives, score, best score and daily reset).",
            "The heatmap can appear on the deck browser, deck overview and stats window; everything is read-only and never modifies decks or review logs (Snanki best score/lives are stored inside the same plugin settings object).",
        ];
        for (let i = 0; i < notes.length; i++) {
            const li = doc.createElement("li");
            li.textContent = notes[i];
            ul.appendChild(li);
        }
        limits.appendChild(intro);
        limits.appendChild(ul);
        gAbout.appendChild(limits);
        dialog.appendChild(gAbout);

        function syncControls() {
            try {
                controls.palette.value = String(config.palette);
                controls.mode.value = String(config.mode);
                controls.firstDay.value = String(config.firstDay);
                controls.legend.checked = !!config.legend;
                controls.deckbrowser.checked = !!config.display.deckbrowser;
                controls.overview.checked = !!config.display.overview;
                controls.stats.checked = !!config.display.stats;
                controls.statsvis.checked = !!config.statsvis;
                controls.limhist.value = String(config.limhist);
                controls.limfcst.value = String(config.limfcst);
                controls.ignoreBefore.value = config.ignoreBefore || "";
                controls.limcdel.checked = !!config.limcdel;
                controls.limresched.checked = !!config.limresched;
            } catch (err) {}
            renderDeckExclusions();
        }

        const actions = doc.createElement("div");
        actions.className = "awp-rh-modal-actions";
        const resetBtn = makeTextButton("Restore defaults", function () {
            const keepSnanki = config.snanki;
            config = normalizeConfig(null);
            config.snanki = { highscore: keepSnanki.highscore, lives: keepSnanki.lives, lastplayed: keepSnanki.lastplayed };
            lastAppliedMode = config.mode;
            mounts.forEach(function (m) { m.nav = null; m.navMode = null; });
            saveConfig(config);
            syncControls();
            reconcileMounts();
            renderAllMounts();
        });
        const contribBtn = makeTextButton("Support & contributions…", function (ev) { openContribDialog(ev && ev.currentTarget ? ev.currentTarget : null); });
        const doneBtn = makeTextButton("Close", function () { closeSettings(); }, "awp-rh-primary");
        const actionsLeft = doc.createElement("span");
        actionsLeft.className = "awp-rh-actions-left";
        actionsLeft.appendChild(resetBtn);
        actionsLeft.appendChild(contribBtn);
        actions.appendChild(actionsLeft);
        actions.appendChild(doneBtn);
        dialog.appendChild(actions);

        const foot = doc.createElement("div");
        foot.className = "awp-rh-modal-foot";
        const f1 = doc.createElement("span");
        f1.textContent = "Unofficial web port - not affiliated with Anki";
        const f2 = doc.createElement("span");
        f2.textContent = "Web port of the original Review Heatmap add-on (author: Glutanimate); this plugin is not affiliated with the original author";
        foot.appendChild(f1);
        foot.appendChild(f2);
        dialog.appendChild(foot);

        backdrop.appendChild(dialog);
        modalBackdrop = backdrop;
        doc.body.appendChild(backdrop);
        modalKeyHandler = function (ev) {
            if (ev.key === "Escape" || ev.key === "Esc") {
                ev.preventDefault();
                ev.stopPropagation();
                closeSettings();
            }
        };
        doc.addEventListener("keydown", modalKeyHandler, true);
        backdrop.addEventListener("click", function (ev) { if (ev.target === backdrop) closeSettings(); });
        win.setTimeout(function () {
            if (modalBackdrop === backdrop) { try { controls.palette.focus(); } catch (err) {} }
        }, 0);
        renderDeckExclusions();
        loadDeckTree(false, function () { if (modalBackdrop === backdrop) renderDeckExclusions(); });
    }

    /* --------------------------------------------- support / contributions */

    function safeOpenExternal(url) {
        try {
            const opened = win.open(url, "_blank", "noopener,noreferrer");
            if (opened && typeof opened.focus === "function") { try { opened.focus(); } catch (err) {} }
            return true;
        } catch (err) { return false; }
    }

    function makeLinkButton(label, url, key) {
        const btn = makeTextButton(label, function () { safeOpenExternal(url); });
        btn.setAttribute("data-awp-rh-link", key || "");
        btn.title = url;
        return btn;
    }

    function openContribDialog(trigger) {
        if (!alive) return;
        closeSettings();
        hideTooltip();
        modalTrigger = trigger || null;
        const backdrop = doc.createElement("div");
        backdrop.className = "awp-rh-backdrop";
        backdrop.setAttribute(MODAL_ATTR, "1");
        backdrop.setAttribute("data-awp-rh-modal-kind", "contrib");
        const dialog = doc.createElement("div");
        dialog.className = "awp-rh-modal awp-rh-contrib-modal";
        dialog.setAttribute("role", "dialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-label", "Support & contributions");
        dialog.tabIndex = -1;

        const head = doc.createElement("div");
        head.className = "awp-rh-modal-head";
        const title = doc.createElement("div");
        title.className = "awp-rh-modal-title";
        title.textContent = "Support & contributions · Review Heatmap";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "awp-rh-icon-btn awp-rh-modal-close";
        closeBtn.setAttribute("aria-label", "Close contributions & support");
        closeBtn.title = "Close";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", function (ev) { ev.preventDefault(); try { closeSettings(); } catch (err) {} });
        head.appendChild(title);
        head.appendChild(closeBtn);
        dialog.appendChild(head);

        function note(text) {
            const p = doc.createElement("p");
            p.className = "awp-rh-contrib-note";
            p.textContent = text;
            return p;
        }

        dialog.appendChild(note("The original desktop add-on Review Heatmap was developed by Aristotelis P. (Glutanimate) from 2016 to 2022. This web version is a user-made unofficial port, not affiliated with, endorsed by, or authorized by the original author or Anki. If you enjoy the original add-on's ideas, you can support the original author through the links below."));
        dialog.appendChild(note("The links below only open a new browser tab when you click them (window.open); this plugin never accesses the network automatically or requests external resources in the background."));

        const linkGrid = doc.createElement("div");
        linkGrid.className = "awp-rh-link-grid";
        const links = [
            { label: "Original add-on page (AnkiWeb)", url: LINKS.description, key: "description" },
            { label: "Rate the original add-on", url: LINKS.rate, key: "rate" },
            { label: "Support the original author on Patreon", url: LINKS.patreon, key: "patreon" },
            { label: "Become a Patreon patron", url: LINKS.bepatron, key: "bepatron" },
            { label: "Buy the original author a coffee on Ko-fi", url: LINKS.coffee, key: "coffee" },
            { label: "Original author on Twitter", url: LINKS.twitter, key: "twitter" },
            { label: "Original author on YouTube", url: LINKS.youtube, key: "youtube" },
            { label: "Help docs (Wiki)", url: LINKS.help, key: "help" },
            { label: "Changelog", url: LINKS.changelog, key: "changelog" },
            { label: "Original source repository", url: LINKS.repo, key: "repo" },
        ];
        for (let i = 0; i < links.length; i++) linkGrid.appendChild(makeLinkButton(links[i].label, links[i].url, links[i].key));
        dialog.appendChild(linkGrid);

        const info = snankiInfo();
        const secret = doc.createElement("div");
        secret.className = "awp-rh-contrib-secret";
        const secretTitle = doc.createElement("div");
        secretTitle.textContent = "Secret mini-game Snanki: in the original, Shift+click the heart button at the bottom right of the heatmap (requires some reviews done today).";
        const secretGoal = doc.createElement("div");
        secretGoal.textContent = info.doneToday < info.goal
            ? "Reviews done today: " + info.doneToday + " (original goal: at least " + info.goal + " cards; you can still play here)."
            : "Reviews done today: " + info.doneToday + " (original goal: " + info.goal + " cards); ready to play.";
        const secretBtn = makeTextButton("Open the Snanki mini-game", function () { closeSettings(); openSnanki(trigger || null); });
        secretBtn.setAttribute("data-awp-rh", "open-snanki");
        secret.appendChild(secretTitle);
        secret.appendChild(secretGoal);
        secret.appendChild(secretBtn);
        dialog.appendChild(secret);

        const credits = doc.createElement("div");
        credits.className = "awp-rh-limits";
        credits.textContent = "Original author: Aristotelis P. (Glutanimate); the original used d3.js (Mike Bostock, BSD) and cal-heatmap (Wan Qi Chen, MIT). This web port is an independent rewrite and does not include those third-party libraries. Original additional terms/license belong to the original author.";
        dialog.appendChild(credits);

        const actions = doc.createElement("div");
        actions.className = "awp-rh-modal-actions";
        const ghost = doc.createElement("span");
        const doneBtn = makeTextButton("Close", function () { closeSettings(); }, "awp-rh-primary");
        actions.appendChild(ghost);
        actions.appendChild(doneBtn);
        dialog.appendChild(actions);

        const foot = doc.createElement("div");
        foot.className = "awp-rh-modal-foot";
        const f1 = doc.createElement("span");
        f1.textContent = "Unofficial web port - not affiliated with Anki";
        const f2 = doc.createElement("span");
        f2.textContent = "Web port of the original Review Heatmap add-on (author: Glutanimate); this plugin is not affiliated with the original author";
        foot.appendChild(f1);
        foot.appendChild(f2);
        dialog.appendChild(foot);

        backdrop.appendChild(dialog);
        modalBackdrop = backdrop;
        doc.body.appendChild(backdrop);
        modalKeyHandler = function (ev) {
            if (ev.key === "Escape" || ev.key === "Esc") { ev.preventDefault(); ev.stopPropagation(); closeSettings(); }
        };
        doc.addEventListener("keydown", modalKeyHandler, true);
        backdrop.addEventListener("click", function (ev) { if (ev.target === backdrop) closeSettings(); });
        win.setTimeout(function () { if (modalBackdrop === backdrop) { try { closeBtn.focus(); } catch (err) {} } }, 0);
    }

    /* ----------------------------------------------------------- Snanki game */

    function snankiInfo() {
        const order = ["deckbrowser", "overview", "stats"];
        let chosen = null;
        for (let i = 0; i < order.length; i++) {
            const m = mounts.get(order[i]);
            if (!m || !m.ctx) continue;
            const e = getEntry(m.ctx);
            if (!e.loaded) continue;
            const data = filteredData(e, m.ctx);
            const summary = computeSummary(data);
            chosen = { summary: summary, todayCount: data.reviews.get(0) || 0 };
            if (order[i] === "deckbrowser") break;
        }
        if (!chosen) chosen = { summary: { total: 0, activeDays: 0, avg: 0, pct: 0, longest: 0, current: 0, minOffset: null }, todayCount: 0 };
        return {
            goal: Math.max(1, Math.round(chosen.summary.avg / 2)),
            doneToday: chosen.todayCount,
            longest: chosen.summary.longest,
            current: chosen.summary.current,
            avg: chosen.summary.avg,
        };
    }

    function persistSnanki(st) {
        if (!st) return;
        config.snanki = {
            highscore: Math.max(0, Math.floor(Number(st.highscore) || 0)),
            lives: Math.max(0, Math.floor(Number(st.lives) || 0)),
            lastplayed: Math.floor(Date.now() / 1000),
        };
        saveConfig(config);
    }

    function snankiPlaceFood(st) {
        for (let tries = 0; tries < 300; tries++) {
            const fx = Math.floor(Math.random() * 24) * SNANKI.cell;
            const fy = (2 + Math.floor(Math.random() * 22)) * SNANKI.cell;
            let occupied = false;
            for (let i = 0; i < st.snakeArray.length; i++) {
                if (st.snakeArray[i][0] === fx && st.snakeArray[i][1] === fy) { occupied = true; break; }
            }
            if (occupied) continue;
            st.foodX = fx;
            st.foodY = fy;
            st.foodPlaced = true;
            return;
        }
        st.foodX = 0;
        st.foodY = 24;
        st.foodPlaced = true;
    }

    function snankiRepaint(st) {
        const c = st.ctx2d;
        if (!c) return;
        const W = SNANKI.width, H = SNANKI.height;
        c.clearRect(0, 0, W, H);
        c.fillStyle = "#61b1b2";
        c.fillRect(0, 0, W, H);
        c.fillStyle = "#3e7a78";
        c.fillRect(0, 0, W, SNANKI.headerHeight);
        c.fillStyle = "#ffffff";
        c.font = "10px 'Courier New', monospace";
        c.textAlign = "left";
        c.textBaseline = "alphabetic";
        c.fillText("LIVES: " + st.lives, 4, 17);
        c.fillText("SCORE: " + st.score, 120, 17);
        c.fillText("BEST: " + st.highscore, 230, 17);
        if (!st.foodPlaced) snankiPlaceFood(st);
        c.fillStyle = "#ffdd55";
        c.fillRect(st.foodX, st.foodY, SNANKI.cell, SNANKI.cell);
        c.fillStyle = "#ffffff";
        for (let i = 0; i < st.snakeArray.length; i++) {
            const seg = st.snakeArray[i];
            if (seg[1] < SNANKI.headerHeight) continue;
            c.fillRect(seg[0], seg[1], SNANKI.cell, SNANKI.cell);
        }
        if (st.isOver) {
            c.fillStyle = "rgba(97, 177, 178, 0.78)";
            c.fillRect(0, SNANKI.headerHeight, W, H - SNANKI.headerHeight);
            c.fillStyle = "#002203";
            c.textAlign = "center";
            let lines;
            if (st.lives > 0) {
                lines = ["GAME OVER"];
                if (st.newHigh) lines.push("", "New high score! 1 life replenished.");
                lines.push("", "Press space to play again");
            } else {
                lines = [
                    "GAME OVER",
                    "",
                    "You're out of lives for today,",
                    "but tomorrow is another day :)",
                    "",
                    "Tip: Get more lives by",
                    "keeping up with your reviews!",
                    "",
                    "Pro-Tip: Pledge your support on Patreon",
                    "and get access to other secret",
                    "features and add-ons :)",
                    "",
                    "Click here to go to",
                    "patreon.com/glutanimate",
                ];
            }
            c.font = "10px 'Courier New', monospace";
            let y = SNANKI.headerHeight + (st.lives <= 0 ? 16 : 30);
            for (let i = 0; i < lines.length; i++) {
                if (lines[i]) c.fillText(lines[i], W / 2, y, W - 16);
                y += 12;
            }
        } else if (st.isPaused) {
            c.fillStyle = "#002203";
            c.textAlign = "center";
            c.font = "12px 'Courier New', monospace";
            c.fillText("PAUSED", W / 2, H / 2 + 4);
            c.font = "10px 'Courier New', monospace";
            c.fillText("Press P to resume", W / 2, H / 2 + 20);
        }
    }

    function snankiPause(st) {
        st.isPaused = true;
        if (st.timer != null) { try { win.clearInterval(st.timer); } catch (err) {} st.timer = null; }
        snankiRepaint(st);
    }

    function snankiStartLoop(st) {
        if (st.timer != null) { try { win.clearInterval(st.timer); } catch (err) {} st.timer = null; }
        st.isPaused = false;
        st.timer = win.setInterval(function () {
            if (!snankiState || snankiState !== st) return;
            if (st.isPaused || st.isOver) return;
            snankiMove(st, st.lastKeyPress);
            snankiRepaint(st);
        }, SNANKI.tickMs);
    }

    function snankiNewGame(st) {
        if (!st) return;
        if (st.lives < 1) {
            if (st.timer != null) { try { win.clearInterval(st.timer); } catch (err) {} st.timer = null; }
            st.isPaused = true;
            st.isOver = true;
            st.newHigh = false;
            snankiRepaint(st);
            return;
        }
        st.score = 0;
        st.snakeX = 12;
        st.snakeY = 36;
        st.lastKeyPress = "RIGHT";
        st.snakeArray = [[12, 36], [0, 36], [-12, 36]];
        st.foodX = 0;
        st.foodY = 0;
        st.foodPlaced = false;
        st.isPaused = false;
        st.isOver = false;
        st.newHigh = false;
        st.speed = SNANKI.tickMs;
        if (st.canvas && st.canvas.style) st.canvas.style.cursor = "default";
        snankiStartLoop(st);
        snankiRepaint(st);
    }

    function snankiDie(st) {
        snankiPause(st);
        st.isOver = true;
        st.lives -= 1;
        if (st.score > st.highscore) {
            st.lives += 1;
            st.highscore = st.score;
            st.newHigh = true;
        } else {
            st.newHigh = false;
        }
        if (st.canvas && st.canvas.style) st.canvas.style.cursor = st.lives <= 0 ? "pointer" : "default";
        persistSnanki(st);
        snankiRepaint(st);
    }

    function snankiMove(st, dir) {
        const step = SNANKI.cell;
        let nx = st.snakeX, ny = st.snakeY;
        if (dir === "UP") ny -= step;
        else if (dir === "DOWN") ny += step;
        else if (dir === "LEFT") nx -= step;
        else nx += step;
        const eating = st.foodPlaced && nx === st.foodX && ny === st.foodY;
        const body = eating ? st.snakeArray : st.snakeArray.slice(0, -1);
        let hit = nx > 288 || ny > 288 || nx < 0 || ny < SNANKI.headerHeight;
        if (!hit) {
            for (let i = 0; i < body.length; i++) {
                if (body[i][0] === nx && body[i][1] === ny) { hit = true; break; }
            }
        }
        if (hit) { snankiDie(st); return; }
        st.snakeX = nx;
        st.snakeY = ny;
        st.snakeArray.unshift([nx, ny]);
        if (eating) {
            st.score += 1;
            st.foodPlaced = false;
        } else {
            st.snakeArray.pop();
        }
    }

    function closeSnanki() {
        const st = snankiState;
        if (!st) return;
        snankiState = null;
        if (st.timer != null) { try { win.clearInterval(st.timer); } catch (err) {} st.timer = null; }
        if (st.keyHandler) { try { win.removeEventListener("keydown", st.keyHandler, true); } catch (err) {} st.keyHandler = null; }
        persistSnanki(st);
        if (st.backdrop) { try { st.backdrop.remove(); } catch (err) {} }
        const trig = st.trigger;
        if (trig && trig.isConnected && typeof trig.focus === "function") { try { trig.focus(); } catch (err) {} }
    }

    function openSnanki(trigger) {
        if (!alive) return;
        closeSettings();
        closeSnanki();
        hideTooltip();
        const info = snankiInfo();
        const roll = parseRollover(rolloverHour);
        const prev = config.snanki || { highscore: 0, lives: 0, lastplayed: 0 };
        let highscore = Math.max(0, Math.floor(Number(prev.highscore) || 0));
        let lives = Math.max(0, Math.floor(Number(prev.lives) || 0));
        const nowKey = dayKeyForTime(Date.now(), roll);
        const lastKey = prev.lastplayed > 0 ? dayKeyForTime(prev.lastplayed * 1000, roll) : "";
        if (!prev.lastplayed || lastKey !== nowKey) {
            lives = SNANKI.startingLives + Math.round(0.1 * Math.sqrt(Math.max(0, info.longest))) + Math.round(0.5 * Math.sqrt(Math.max(0, info.current)));
        }
        const backdrop = doc.createElement("div");
        backdrop.className = "awp-rh-backdrop";
        backdrop.setAttribute("data-awp-rh-snanki", "1");
        const box = doc.createElement("div");
        box.className = "awp-rh-snanki";
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-modal", "true");
        box.setAttribute("aria-label", "Snanki mini-game");
        const head = doc.createElement("div");
        head.className = "awp-rh-snanki-head";
        const title = doc.createElement("div");
        title.className = "awp-rh-snanki-title";
        title.textContent = "Snanki v" + SNANKI.version + " (unofficial web port)";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "awp-rh-icon-btn awp-rh-modal-close";
        closeBtn.setAttribute("data-awp-rh", "snanki-close");
        closeBtn.setAttribute("aria-label", "Close Snanki");
        closeBtn.title = "Close (Esc)";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", function (ev) { ev.preventDefault(); try { closeSnanki(); } catch (err) {} });
        head.appendChild(title);
        head.appendChild(closeBtn);
        box.appendChild(head);

        const canvas = doc.createElement("canvas");
        canvas.className = "awp-rh-snanki-canvas";
        const dpr = Math.min(2, Math.max(1, Number(win.devicePixelRatio) || 1));
        canvas.width = SNANKI.width * dpr;
        canvas.height = SNANKI.height * dpr;
        canvas.style.width = SNANKI.width + "px";
        canvas.style.height = SNANKI.height + "px";
        let ctx2d = null;
        try {
            ctx2d = canvas.getContext ? canvas.getContext("2d") : null;
            if (ctx2d && typeof ctx2d.setTransform === "function") ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        } catch (err) { ctx2d = null; }
        box.appendChild(canvas);

        const hint = doc.createElement("div");
        hint.className = "awp-rh-snanki-hint";
        hint.textContent = "Arrow keys / WASD move · P pause · Space restart · Esc close (original: Qt mini-game by Glutanimate)";
        box.appendChild(hint);
        const goalLine = doc.createElement("div");
        goalLine.className = "awp-rh-snanki-goal";
        if (info.doneToday < info.goal) {
            goalLine.textContent = "Psst! You found the hidden mini-game: reviews done today " + info.doneToday + " / original goal " + info.goal + " (the original asks you to review first; you can still play here).";
        } else {
            goalLine.textContent = "Reviews today " + info.doneToday + " / goal " + info.goal + ", lives reset based on your streaks.";
        }
        box.appendChild(goalLine);
        const foot = doc.createElement("div");
        foot.className = "awp-rh-snanki-foot";
        foot.textContent = "Unofficial web port - not affiliated with Anki · original author Glutanimate";
        box.appendChild(foot);
        backdrop.appendChild(box);

        const st = {
            highscore: highscore,
            lives: lives,
            score: 0,
            snakeX: 12,
            snakeY: 36,
            snakeArray: [[12, 36], [0, 36], [-12, 36]],
            lastKeyPress: "RIGHT",
            foodX: 0,
            foodY: 0,
            foodPlaced: false,
            isPaused: false,
            isOver: false,
            speed: SNANKI.tickMs,
            timer: null,
            canvas: canvas,
            ctx2d: ctx2d,
            backdrop: backdrop,
            box: box,
            trigger: trigger || null,
            newHigh: false,
            keyHandler: null,
        };
        canvas.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (st.isOver && st.lives <= 0) safeOpenExternal(LINKS.bepatron);
        });
        backdrop.addEventListener("click", function (ev) { if (ev.target === backdrop) closeSnanki(); });
        st.keyHandler = function (ev) {
            if (!snankiState || snankiState !== st) return;
            if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
            const key = ev.key || "";
            const lower = key.length === 1 ? key.toLowerCase() : key;
            const isEsc = key === "Escape" || key === "Esc";
            const isP = lower === "p";
            const isSpace = key === " " || key === "Spacebar" || key === "Space";
            try { ev.preventDefault(); ev.stopPropagation(); if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); } catch (err) {}
            if (isEsc) { closeSnanki(); return; }
            if (st.isOver) {
                if (isSpace) snankiNewGame(st);
                return;
            }
            if (isP) {
                if (st.isPaused) { if (st.lives > 0) { snankiStartLoop(st); snankiRepaint(st); } }
                else snankiPause(st);
                return;
            }
            if (isSpace) { if (st.isPaused) snankiNewGame(st); return; }
            if (st.isPaused) return;
            if (key === "ArrowUp" || lower === "w") { if (st.lastKeyPress !== "UP" && st.lastKeyPress !== "DOWN") st.lastKeyPress = "UP"; }
            else if (key === "ArrowDown" || lower === "s") { if (st.lastKeyPress !== "DOWN" && st.lastKeyPress !== "UP") st.lastKeyPress = "DOWN"; }
            else if (key === "ArrowLeft" || lower === "a") { if (st.lastKeyPress !== "LEFT" && st.lastKeyPress !== "RIGHT") st.lastKeyPress = "LEFT"; }
            else if (key === "ArrowRight" || lower === "d") { if (st.lastKeyPress !== "RIGHT" && st.lastKeyPress !== "LEFT") st.lastKeyPress = "RIGHT"; }
        };
        win.addEventListener("keydown", st.keyHandler, true);
        doc.body.appendChild(backdrop);
        snankiState = st;
        if (lives >= 1) snankiNewGame(st);
        else {
            st.isPaused = true;
            st.isOver = true;
            if (canvas.style) canvas.style.cursor = "pointer";
            snankiRepaint(st);
        }
        try { closeBtn.focus(); } catch (err) {}
    }
    /* ------------------------------------------------------------ lifecycle */

    function listen(name, handler) {
        try {
            if (typeof api.on !== "function") return;
            const off = api.on(name, function (payload) {
                if (!alive) return;
                try { handler(payload); } catch (err) {}
            });
            if (typeof off === "function") unsubs.push(off);
        } catch (err) {}
    }
    function onWindowScroll() { hideTooltip(); }
    function onDocumentChange() { scheduleReconcile(120); }
    function onDocumentKeydown(ev) {
        if (!ev || ev.key !== "Enter") return;
        const t = ev.target;
        if (t && typeof t.getAttribute === "function" && t.getAttribute("data-testid") === "stats-search-input") scheduleReconcile(150);
    }

    injectStyle();

    listen("main:ready", function () {
        scheduleReconcile(0);
        let needForce = false;
        mounts.forEach(function (m) {
            if (!m.ctx) return;
            const e = getEntry(m.ctx);
            if (e.error && !e.loading) needForce = true;
        });
        refreshAll(needForce, 150);
    });
    listen("screen:opened", function (payload) {
        const screen = payload && typeof payload === "object" ? payload.screen : null;
        scheduleReconcile(0);
        if (screen === "main" || screen === "decks") refreshAll(true, 250);
    });
    listen("sync:finished", function (payload) {
        if (!payload || typeof payload !== "object") return;
        if (payload.type === "synced" || payload.ok === true) refreshAll(true, 100);
    });
    listen("profile:changed", function () {
        dataCache.clear();
        deckTreeCache.names = [];
        deckTreeCache.children = new Map();
        deckTreeCache.loadedAt = 0;
        deckTreeCache.failed = false;
        mounts.forEach(function (m) { m.entryRef = null; m.ctx = null; m.ctxKey = ""; });
        scheduleReconcile(50);
        refreshAll(true, 100);
    });

    try {
        themeObserver = new MutationObserver(function () {
            const dark = isDarkTheme();
            if (dark === currentDark) return;
            currentDark = dark;
            hideTooltip();
            renderAllMounts();
        });
        themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    } catch (err) { themeObserver = null; }

    try {
        if (typeof win.matchMedia === "function") {
            mediaQuery = win.matchMedia("(prefers-color-scheme: dark)");
            mediaHandler = function () {
                const dark = isDarkTheme();
                if (dark === currentDark) return;
                currentDark = dark;
                hideTooltip();
                renderAllMounts();
            };
            if (typeof mediaQuery.addEventListener === "function") mediaQuery.addEventListener("change", mediaHandler);
            else if (typeof mediaQuery.addListener === "function") mediaQuery.addListener(mediaHandler);
        }
    } catch (err) { mediaQuery = null; mediaHandler = null; }

    try {
        domObserver = new MutationObserver(function () {
            if (!alive) return;
            scheduleReconcile(60);
        });
        domObserver.observe(doc.body, { childList: true, subtree: true, characterData: true });
    } catch (err) { domObserver = null; }

    try { doc.addEventListener("change", onDocumentChange, true); } catch (err) {}
    try { doc.addEventListener("keydown", onDocumentKeydown, true); } catch (err) {}
    try { win.addEventListener("scroll", onWindowScroll, true); } catch (err) {}

    if (typeof api.registerSettingsOpener === "function") {
        try { api.registerSettingsOpener(function () { openSettings(null); }); } catch (err) {}
    }

    loadDeckTree(false);
    reconcileMounts();

    return function dispose() {
        if (!alive) return;
        alive = false;
        dataCache.clear();
        try { closeSnanki(); } catch (err) {}
        try { closeSettings(); } catch (err) {}
        try { hideTooltip(); } catch (err) {}
        if (tooltipEl) { try { tooltipEl.remove(); } catch (err) {} tooltipEl = null; }
        if (reconcileTimer != null) { try { win.clearTimeout(reconcileTimer); } catch (err) {} reconcileTimer = null; }
        if (refreshTimer != null) { try { win.clearTimeout(refreshTimer); } catch (err) {} refreshTimer = null; }
        if (themeObserver) { try { themeObserver.disconnect(); } catch (err) {} themeObserver = null; }
        if (domObserver) { try { domObserver.disconnect(); } catch (err) {} domObserver = null; }
        if (mediaQuery && mediaHandler) {
            try {
                if (typeof mediaQuery.removeEventListener === "function") mediaQuery.removeEventListener("change", mediaHandler);
                else if (typeof mediaQuery.removeListener === "function") mediaQuery.removeListener(mediaHandler);
            } catch (err) {}
        }
        mediaQuery = null;
        mediaHandler = null;
        try { doc.removeEventListener("change", onDocumentChange, true); } catch (err) {}
        try { doc.removeEventListener("keydown", onDocumentKeydown, true); } catch (err) {}
        try { win.removeEventListener("scroll", onWindowScroll, true); } catch (err) {}
        for (let i = 0; i < unsubs.length; i++) { try { unsubs[i](); } catch (err) {} }
        unsubs.length = 0;
        mounts.forEach(function (mount) { if (mount.root) { try { mount.root.remove(); } catch (err) {} } });
        mounts.clear();
        try {
            doc.querySelectorAll(ROOT_SELECTOR + ", [" + TOOLTIP_ATTR + "], [" + MODAL_ATTR + "], [data-awp-rh-snanki]").forEach(function (node) {
                try { node.remove(); } catch (err) {}
            });
        } catch (err) {}
        if (typeof removeStyle === "function") { try { removeStyle(); } catch (err) {} }
        removeStyle = null;
    };
}
