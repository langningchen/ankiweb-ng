/**
 * Progress Bar (review progress bar) - unofficial web port
 *
 * Unofficial web port. Not affiliated with Anki or the original authors.
 * Independent single-file browser plugin modeled on the features and options of
 * the original Progress Bar for Anki (Shige fork):
 *   - Counting modes V1/V2/V3/V3-All (deck remaining + reviewed today / session fallback)
 *   - Bar text: done / total, percent, cards left, estimated time left (tunable timing)
 *   - Appearance: bar color, gradient themes (21 presets + custom 3 colors), background/opacity,
 *     inside/outside text colors, inverted progress, border radius, thickness, overall opacity
 *   - Remaining-card include flags and weights, position (top/bottom), hide bar
 *   - Settings entries: bar, gear, right-click, main-window button, Shift+P
 * No external libraries or network requests; settings stay in local browser storage.
 */

export const manifest = {
    name: "Progress Bar",
    version: "2.2.0",
    author: "Unofficial web port by the Anki Web NG project",
    description: "Unofficial web port of the desktop add-on Progress Bar for Anki (1708250053). Not affiliated with Anki or the original authors. Shows a progress bar while reviewing, on the deck browser and on the deck overview with V1/V2/V3/V3-All counting modes, done/total, percentage, cards left, estimated time left, gradient themes, native-style approximations, Waiting state, SQL-backed stats, undo/redo rollback and a tabbed settings panel.",
};

const STORAGE_KEY = "ankiweb-ng.plugin.progress-bar";
const BAR_ATTR = "data-awp";
const BAR_VALUE = "progress-bar";
const PANEL_VALUE = "progress-bar-panel";
const ENTRY_VALUE = "progress-bar-entry";
const PROGRESS_TYPES = ["type_A", "type_B", "type_V3", "type_V3_all_deck"];
const STYLE_NAMES = ["", "Fusion", "Windows", "WindowsVista", "macOS"];
const RPC_MIN_GAP_MS = 500;
const RPC_STALE_MS = 15000;

const DEFAULT_CONFIG = {
    // Display and position (maps to original hide_Progressbar / show_progress_bar_on_bottom etc.)
    visible: true,
    position: "top",
    progressbarType: "type_A",
    showNumber: false,
    showPercent: false,
    showLeftCards: true,
    showLeftTime: true,
    // Remaining-card include flags and weights (original default: new card weight 2)
    includeNew: true,
    includeReview: true,
    includeLearn: true,
    includeNewAfterRevs: true,
    weightNew: 2,
    weightReview: 1,
    weightLearn: 1,
    // Appearance (original Bar / Background / Gradient / Text Colors)
    foregroundColor: "#3399cc",
    useGradation: true,
    chunkColorLeft: "#3399cc",
    chunkColorCenter: "#4cedff",
    chunkColorRight: "#3399cc",
    gradientTheme: "custom",
    backgroundColor: "#000000",
    backgroundOpacity: 0,
    textColorLight: "#000000",
    textColorDark: "#ffffff",
    invertTF: false,
    borderRadius: 0,
    thickness: 20,
    opacity: 1,
    styleName: "",
    // Time estimate (original Time Left / days_to_consider)
    secMinPerCard: 3,
    secMaxPerCard: 60,
    daysToConsider: 4,
};

// Original GRADIENT_THEMES presets (21 themes)
const GRADIENT_THEMES = {
    "Default (Blue)": { left: "#1e6fa3", center: "#2eacc8", right: "#1e6fa3" },
    "Blue": { left: "#0066cc", center: "#00ccff", right: "#0066cc" },
    "Ocean": { left: "#004e89", center: "#1a7ba0", right: "#004e89" },
    "Cyan": { left: "#1abc9c", center: "#48dbfb", right: "#1abc9c" },
    "Green": { left: "#27ae60", center: "#2ecc71", right: "#27ae60" },
    "Emerald": { left: "#1b5e20", center: "#66bb6a", right: "#1b5e20" },
    "Lime": { left: "#7cb342", center: "#9ccc65", right: "#7cb342" },
    "Yellow": { left: "#f39c12", center: "#ffd54f", right: "#f39c12" },
    "Sunset": { left: "#ff6b35", center: "#ff9a56", right: "#ff6b35" },
    "Orange": { left: "#d84315", center: "#ff6e40", right: "#d84315" },
    "Coral": { left: "#d32f2f", center: "#ff5252", right: "#d32f2f" },
    "Red": { left: "#c41c3b", center: "#ff4081", right: "#c41c3b" },
    "Pink": { left: "#c2185b", center: "#ff80ab", right: "#c2185b" },
    "Magenta": { left: "#a81b7e", center: "#ff4081", right: "#a81b7e" },
    "Purple": { left: "#6a1b9a", center: "#9c27b0", right: "#6a1b9a" },
    "Indigo": { left: "#3f3b9b", center: "#7e57c2", right: "#3f3b9b" },
    "DeepPurple": { left: "#312c81", center: "#5e35b1", right: "#312c81" },
    "Lavender": { left: "#663399", center: "#b19cd9", right: "#663399" },
    "Twilight": { left: "#2c1b47", center: "#8a2be2", right: "#2c1b47" },
    "Steel": { left: "#1a1a2e", center: "#16213e", right: "#1a1a2e" },
    "Cyber": { left: "#0a1428", center: "#0d3757", right: "#0a1428" },
};
const THEME_NAMES = Object.keys(GRADIENT_THEMES);

function isHexColor(value) {
    return typeof value === "string" && (/^#[0-9a-fA-F]{3}$/.test(value) || /^#[0-9a-fA-F]{6}$/.test(value));
}

function normalizeHex(value, fallback) {
    if (!isHexColor(value)) return fallback;
    if (value.length === 4) {
        return ("#" + value[1] + value[1] + value[2] + value[2] + value[3] + value[3]).toLowerCase();
    }
    return value.toLowerCase();
}

function clampNumber(value, min, max, fallback) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function parseNumericString(value) {
    if (typeof value === "number") return value;
    if (typeof value !== "string") return undefined;
    const cleaned = value.replace(/[^0-9.-]/g, "");
    if (!cleaned) return undefined;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : undefined;
}

function hexToRgb(hex) {
    const h = normalizeHex(hex, "#000000");
    return {
        r: parseInt(h.slice(1, 3), 16) || 0,
        g: parseInt(h.slice(3, 5), 16) || 0,
        b: parseInt(h.slice(5, 7), 16) || 0,
    };
}

function isLightColor(hex) {
    const c = hexToRgb(hex);
    return (Math.max(c.r, c.g, c.b) + Math.min(c.r, c.g, c.b)) / 2 > 128;
}

function formatNumber(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    const s = String(n);
    let out = "";
    for (let i = 0; i < s.length; i += 1) {
        if (i > 0 && (s.length - i) % 3 === 0) out += ",";
        out += s[i];
    }
    return out;
}

function pickFirst(obj, names) {
    if (!obj || typeof obj !== "object") return undefined;
    for (let i = 0; i < names.length; i += 1) {
        const v = obj[names[i]];
        if (v !== undefined && v !== null) return v;
    }
    return undefined;
}

function isThemeName(name) {
    return typeof name === "string" && Object.prototype.hasOwnProperty.call(GRADIENT_THEMES, name);
}

function matchThemeToColors(left, center, right) {
    for (let i = 0; i < THEME_NAMES.length; i += 1) {
        const name = THEME_NAMES[i];
        const t = GRADIENT_THEMES[name];
        if (t.left === left && t.center === center && t.right === right) return name;
    }
    return "custom";
}

function sanitizeConfig(raw) {
    const out = { ...DEFAULT_CONFIG };
    if (!raw || typeof raw !== "object") return out;
    const src = raw;
    const boolAliases = {
        showNumber: ["showNumber"],
        showPercent: ["showPercent"],
        showLeftCards: ["showLeftCards", "show_left_cards"],
        showLeftTime: ["showLeftTime", "show_left_time"],
        includeNew: ["includeNew"],
        includeReview: ["includeReview", "include_review"],
        includeLearn: ["includeLearn", "include_learn"],
        includeNewAfterRevs: ["includeNewAfterRevs", "include_new_after_revs"],
        useGradation: ["useGradation", "use_gradation"],
        invertTF: ["invertTF"],
    };
    const boolKeys = Object.keys(boolAliases);
    for (let i = 0; i < boolKeys.length; i += 1) {
        const key = boolKeys[i];
        const names = boolAliases[key];
        for (let j = 0; j < names.length; j += 1) {
            if (typeof src[names[j]] === "boolean") {
                out[key] = src[names[j]];
                break;
            }
        }
    }
    const visibleRaw = pickFirst(src, ["visible"]);
    if (typeof visibleRaw === "boolean") out.visible = visibleRaw;
    else if (typeof src.hide_Progressbar === "boolean") out.visible = !src.hide_Progressbar;
    const posRaw = pickFirst(src, ["position"]);
    if (posRaw === "bottom" || posRaw === "top") out.position = posRaw;
    else if (typeof src.show_progress_bar_on_bottom === "boolean") out.position = src.show_progress_bar_on_bottom ? "bottom" : "top";
    const typeRaw = pickFirst(src, ["progressbarType"]);
    if (typeof typeRaw === "string" && PROGRESS_TYPES.indexOf(typeRaw) >= 0) out.progressbarType = typeRaw;
    out.weightNew = Math.round(clampNumber(pickFirst(src, ["weightNew", "weight_new"]), 1, 20, DEFAULT_CONFIG.weightNew));
    out.weightReview = Math.round(clampNumber(pickFirst(src, ["weightReview", "weight_review"]), 1, 20, DEFAULT_CONFIG.weightReview));
    out.weightLearn = Math.round(clampNumber(pickFirst(src, ["weightLearn", "weight_learn"]), 1, 20, DEFAULT_CONFIG.weightLearn));
    out.foregroundColor = normalizeHex(pickFirst(src, ["foregroundColor"]), DEFAULT_CONFIG.foregroundColor);
    out.backgroundColor = normalizeHex(pickFirst(src, ["backgroundColor"]), DEFAULT_CONFIG.backgroundColor);
    out.chunkColorLeft = normalizeHex(pickFirst(src, ["chunkColorLeft", "chunk_color_left"]), DEFAULT_CONFIG.chunkColorLeft);
    out.chunkColorCenter = normalizeHex(pickFirst(src, ["chunkColorCenter", "chunk_color_center"]), DEFAULT_CONFIG.chunkColorCenter);
    out.chunkColorRight = normalizeHex(pickFirst(src, ["chunkColorRight", "chunk_color_right"]), DEFAULT_CONFIG.chunkColorRight);
    const themeRaw = pickFirst(src, ["gradientTheme"]);
    if (isThemeName(themeRaw)) {
        out.gradientTheme = themeRaw;
        const t = GRADIENT_THEMES[themeRaw];
        out.chunkColorLeft = normalizeHex(t.left, out.chunkColorLeft);
        out.chunkColorCenter = normalizeHex(t.center, out.chunkColorCenter);
        out.chunkColorRight = normalizeHex(t.right, out.chunkColorRight);
    } else if (themeRaw === "custom") {
        out.gradientTheme = "custom";
    } else {
        out.gradientTheme = matchThemeToColors(out.chunkColorLeft, out.chunkColorCenter, out.chunkColorRight);
    }
    out.textColorLight = normalizeHex(pickFirst(src, ["textColorLight", "text_color_light"]), DEFAULT_CONFIG.textColorLight);
    out.textColorDark = normalizeHex(pickFirst(src, ["textColorDark", "text_color_dark"]), DEFAULT_CONFIG.textColorDark);
    if (
        typeof src.textColor === "string" &&
        isHexColor(src.textColor) &&
        src.textColorLight === undefined &&
        src.textColorDark === undefined &&
        src.text_color_light === undefined &&
        src.text_color_dark === undefined
    ) {
        out.textColorLight = normalizeHex(src.textColor, DEFAULT_CONFIG.textColorLight);
        out.textColorDark = normalizeHex(src.textColor, DEFAULT_CONFIG.textColorDark);
    }
    out.backgroundOpacity = clampNumber(pickFirst(src, ["backgroundOpacity"]), 0, 1, DEFAULT_CONFIG.backgroundOpacity);
    out.opacity = clampNumber(pickFirst(src, ["opacity"]), 0.3, 1, DEFAULT_CONFIG.opacity);
    out.borderRadius = Math.round(clampNumber(pickFirst(src, ["borderRadius"]), 0, 9, DEFAULT_CONFIG.borderRadius));
    let thicknessRaw = pickFirst(src, ["thickness"]);
    if (thicknessRaw === undefined) thicknessRaw = pickFirst(src, ["maxWidth"]);
    out.thickness = Math.round(clampNumber(parseNumericString(thicknessRaw), 4, 50, DEFAULT_CONFIG.thickness));
    out.secMinPerCard = Math.round(clampNumber(pickFirst(src, ["secMinPerCard", "sec_min_per_card"]), 1, 300, DEFAULT_CONFIG.secMinPerCard));
    out.secMaxPerCard = Math.round(clampNumber(pickFirst(src, ["secMaxPerCard", "sec_max_per_card"]), 1, 300, DEFAULT_CONFIG.secMaxPerCard));
    if (out.secMaxPerCard < out.secMinPerCard) out.secMaxPerCard = out.secMinPerCard;
    out.daysToConsider = Math.round(clampNumber(pickFirst(src, ["daysToConsider", "days_to_consider"]), 1, 60, DEFAULT_CONFIG.daysToConsider));
    const styleRaw = pickFirst(src, ["styleName", "style_name"]);
    if (typeof styleRaw === "string" && STYLE_NAMES.indexOf(styleRaw) >= 0) out.styleName = styleRaw;
    else out.styleName = "";
    return out;
}

function loadConfig() {
    let parsed = null;
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            const text = window.localStorage.getItem(STORAGE_KEY);
            if (text) parsed = JSON.parse(text);
        }
    } catch (err) {
        parsed = null;
    }
    return sanitizeConfig(parsed);
}

function saveConfig(cfg) {
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
        }
    } catch (err) {
        /* Silently ignore storage failures (quota / private mode) */
    }
}

function nowMs() {
    return Date.now ? Date.now() : new Date().getTime();
}

function errorText(err) {
    if (!err) return "";
    if (typeof err === "string") return err;
    if (typeof err.message === "string") return err.message;
    return String(err);
}

const STYLE_TEXT = `
/* Progress Bar (unofficial web port) styles; class prefix awp-pb- */
.awp-pb-root {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 30;
    display: block;
    pointer-events: none;
    font-family: var(--font-ui, system-ui, sans-serif);
    line-height: 1;
    user-select: none;
    -webkit-user-select: none;
}
.awp-pb-root[data-pos="top"] { top: 0; }
.awp-pb-root[data-pos="bottom"] { bottom: 12px; }
.awp-pb-root[data-hidden="true"] { top: 0 !important; bottom: auto !important; }
.awp-pb-track {
    position: relative;
    display: block;
    width: 100%;
    height: var(--awp-pb-h, 20px);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--awp-pb-radius, 0px);
    background: var(--awp-pb-bg, rgba(0, 0, 0, 0));
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    text-align: center;
    cursor: pointer;
    overflow: hidden;
    pointer-events: auto;
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
}
.awp-pb-root[data-hidden="true"] .awp-pb-track { display: none; }
.awp-pb-track:focus-visible { outline: 2px solid var(--accent, #2f73e5); outline-offset: -2px; }
.awp-pb-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: var(--awp-pb-pct, 0%);
    max-width: 100%;
    background: var(--awp-pb-fill, #3399cc);
    pointer-events: none;
    transition: width 180ms ease-out;
}
.awp-pb-root[data-invert="true"] .awp-pb-fill { left: auto; right: 0; }
.awp-pb-text {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
    z-index: 1;
    display: block;
    box-sizing: border-box;
    line-height: var(--awp-pb-h, 20px);
    padding: 0 34px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: center;
    pointer-events: none;
}
.awp-pb-text--outside { color: var(--awp-pb-text-outside, var(--fg, #1f2328)); }
.awp-pb-text--inside {
    color: var(--awp-pb-text-inside, var(--fg, #1f2328));
    clip-path: inset(0 calc(100% - var(--awp-pb-pct, 0%)) 0 0);
}
.awp-pb-root[data-invert="true"] .awp-pb-text--inside {
    clip-path: inset(0 0 0 calc(100% - var(--awp-pb-pct, 0%)));
}
.awp-pb-root[data-thin="true"] .awp-pb-text { display: none; }
.awp-pb-gear {
    position: absolute;
    right: 4px;
    top: calc((var(--awp-pb-h, 20px) - 22px) / 2);
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 50%;
    background: var(--canvas-elevated, #ffffff);
    color: var(--fg, #1f2328);
    font-size: 14px;
    line-height: 20px;
    text-align: center;
    cursor: pointer;
    pointer-events: auto;
    opacity: 0.62;
    transition: opacity 120ms ease;
    box-sizing: border-box;
    appearance: none;
    -webkit-appearance: none;
}
.awp-pb-gear:hover, .awp-pb-gear:focus-visible { opacity: 1; }
.awp-pb-root[data-hidden="true"] .awp-pb-gear { top: 4px; right: 6px; }
[data-testid="reviewer"][data-awp-pb="top"] .study-review__stage:not(.is-congrats) {
    padding-top: calc(24px + var(--awp-pb-h, 20px) + 4px);
}
[data-testid="reviewer"][data-awp-pb="bottom"] .study-review__stage:not(.is-congrats) {
    padding-bottom: calc(20px + var(--awp-pb-h, 20px) + 6px);
}
[data-testid="reviewer"][data-awp-pb="top"] .study-review__flag,
[data-testid="reviewer"][data-awp-pb="top"] .study-review__mark {
    top: calc(var(--awp-pb-h, 20px) + 2px);
}
[data-testid="reviewer"]:has(.awp-pb-root[data-hidden="true"]) .study-review__flag {
    right: 38px;
}
.awp-pb-main-entry {
    position: absolute;
    right: 12px;
    top: 4px;
    z-index: 5;
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 10px;
    box-sizing: border-box;
    font-family: var(--font-ui, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 600;
    color: var(--fg, #1f2328);
    background: var(--canvas-elevated, #ffffff);
    border: 1px solid var(--border-subtle, #e4e4e4);
    border-radius: 999px;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    cursor: pointer;
    white-space: nowrap;
}
.awp-pb-main-entry:hover { border-color: var(--accent, #2f73e5); }
.awp-pb-panel {
    position: fixed;
    z-index: 1300;
    width: min(380px, calc(100vw - 24px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-family: var(--font-ui, system-ui, sans-serif);
    font-size: 12px;
    line-height: 1.4;
}
.awp-pb-panel-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    background: var(--dialog-bg, #f0f0f0);
    border-bottom: 1px solid var(--dialog-border, #9d9d9d);
}
.awp-pb-panel-title { font-weight: 600; font-size: 13px; color: var(--fg, #1f2328); }
.awp-pb-panel-close {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--fg, #1f2328);
    font-size: 13px;
    line-height: 22px;
    cursor: pointer;
}
.awp-pb-panel-close:hover { background: var(--canvas-dim, rgba(0, 0, 0, 0.08)); }
.awp-pb-panel-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px;
    background: var(--canvas-elevated, #ffffff);
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.awp-pb-panel-body:focus { outline: none; }
.awp-pb-section { display: flex; flex-direction: column; gap: 6px; }
.awp-pb-section-title {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--fg, #1f2328);
    opacity: 0.65;
    border-bottom: 1px solid var(--border-subtle, #e4e4e4);
    padding-bottom: 3px;
}
.awp-pb-check { display: flex; align-items: center; gap: 6px; color: var(--fg, #1f2328); cursor: pointer; }
.awp-pb-check input { margin: 0; }
.awp-pb-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--fg, #1f2328); }
.awp-pb-row-label { flex: 0 0 auto; }
.awp-pb-row input[type="color"] {
    width: 44px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
}
.awp-pb-row input[type="number"] {
    width: 64px;
    padding: 2px 4px;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 4px;
    background: var(--canvas-inset, #ffffff);
    color: var(--fg, #1f2328);
    font: inherit;
}
.awp-pb-row select {
    padding: 2px 4px;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 4px;
    background: var(--canvas-inset, #ffffff);
    color: var(--fg, #1f2328);
    font: inherit;
    max-width: 210px;
}
.awp-pb-range-wrap { display: flex; align-items: center; gap: 6px; flex: 1 1 auto; justify-content: flex-end; min-width: 0; }
.awp-pb-range-wrap input[type="range"] { width: 110px; min-width: 0; accent-color: var(--accent, #2f73e5); }
.awp-pb-range-value { flex: 0 0 42px; text-align: right; font-variant-numeric: tabular-nums; opacity: 0.8; }
.awp-pb-seg { display: inline-flex; border: 1px solid var(--border, #c4c4c4); border-radius: 5px; overflow: hidden; }
.awp-pb-seg-btn {
    padding: 3px 12px;
    border: 0;
    background: transparent;
    color: var(--fg, #1f2328);
    font: inherit;
    cursor: pointer;
}
.awp-pb-seg-btn + .awp-pb-seg-btn { border-left: 1px solid var(--border, #c4c4c4); }
.awp-pb-seg-btn.is-active { background: var(--accent, #2f73e5); color: #ffffff; }
.awp-pb-choice-group { display: flex; flex-direction: column; gap: 4px; }
.awp-pb-choice-title { font-weight: 600; color: var(--fg, #1f2328); }
.awp-pb-choice { display: flex; align-items: flex-start; gap: 6px; cursor: pointer; color: var(--fg, #1f2328); }
.awp-pb-choice input { margin: 2px 0 0 0; }
.awp-pb-choice-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.awp-pb-choice-label { font-size: 12px; }
.awp-pb-choice-desc { font-size: 10px; opacity: 0.62; line-height: 1.35; }
.awp-pb-note { margin: 0; font-size: 10.5px; line-height: 1.55; color: var(--fg, #1f2328); opacity: 0.78; }
.awp-pb-notes { display: flex; flex-direction: column; gap: 5px; padding-top: 4px; }
.awp-pb-advanced summary { cursor: pointer; font-weight: 600; opacity: 0.75; padding: 2px 0; }
.awp-pb-advanced-body { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }
.awp-pb-summary {
    padding: 6px 8px;
    border-radius: 5px;
    background: var(--canvas-dim, rgba(0, 0, 0, 0.04));
    font-size: 11px;
    line-height: 1.5;
    color: var(--fg, #1f2328);
    opacity: 0.88;
}
.awp-pb-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.awp-pb-btn {
    flex: 1 1 auto;
    min-width: 104px;
    padding: 5px 8px;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 5px;
    background: var(--canvas-elevated, #ffffff);
    color: var(--fg, #1f2328);
    font: inherit;
    cursor: pointer;
}
.awp-pb-btn:hover { border-color: var(--accent, #2f73e5); }
.awp-pb-panel-foot {
    flex: 0 0 auto;
    padding: 5px 12px 6px;
    background: var(--dialog-bg, #f0f0f0);
    border-top: 1px solid var(--border-subtle, #e4e4e4);
    font-size: 10px;
    line-height: 1.4;
    color: var(--fg, #1f2328);
    opacity: 0.62;
    text-align: center;
    user-select: none;
}
.awp-pb-root[data-dock="true"] {
    position: relative;
    left: auto;
    right: auto;
    top: auto !important;
    bottom: auto !important;
    z-index: 4;
    width: 100%;
    flex: 0 0 auto;
    margin: 0;
}
.awp-pb-root[data-waiting="true"] .awp-pb-fill {
    left: -34%;
    right: auto !important;
    width: 32%;
    animation: awp-pb-indeterminate 1.15s ease-in-out infinite;
}
.awp-pb-root[data-waiting="true"] .awp-pb-text--inside {
    display: none;
}
@keyframes awp-pb-indeterminate {
    0% { left: -34%; }
    100% { left: 102%; }
}
.awp-pb-root[data-style="Fusion"] .awp-pb-track {
    border-radius: 2px !important;
    background: var(--canvas-inset, #ffffff) !important;
    border: 1px solid var(--border-strong, #858585) !important;
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.18);
}
.awp-pb-root[data-style="Fusion"] .awp-pb-fill {
    background: var(--awp-pb-fill-solid, #3399cc) !important;
    box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.18);
}
.awp-pb-root[data-style="Windows"] .awp-pb-track {
    border-radius: 0 !important;
    background: var(--canvas, #f5f5f5) !important;
    border: 2px groove var(--border, #c4c4c4) !important;
    box-shadow: none;
}
.awp-pb-root[data-style="Windows"] .awp-pb-fill {
    background: var(--awp-pb-fill-solid, #3399cc) !important;
    box-shadow: inset 1px 1px 0 rgba(255, 255, 255, 0.45), inset -1px -1px 0 rgba(0, 0, 0, 0.25);
}
.awp-pb-root[data-style="WindowsVista"] .awp-pb-track {
    border-radius: 4px !important;
    background: linear-gradient(180deg, #f2f7fd 0%, #ffffff 55%, #e8eff8 100%) !important;
    border: 1px solid #8ba6c4 !important;
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.12);
}
:root[data-theme="dark"] .awp-pb-root[data-style="WindowsVista"] .awp-pb-track {
    background: linear-gradient(180deg, #333a42 0%, #22272d 100%) !important;
    border-color: #55606c !important;
}
.awp-pb-root[data-style="WindowsVista"] .awp-pb-fill {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.55) 0%, rgba(255, 255, 255, 0.08) 45%, rgba(0, 0, 0, 0.12) 100%), var(--awp-pb-fill-solid, #3399cc) !important;
}
.awp-pb-root[data-style="macOS"] .awp-pb-track {
    border-radius: 999px !important;
    background: var(--canvas-dim, rgba(0, 0, 0, 0.08)) !important;
    border: 1px solid var(--border-subtle, #e4e4e4) !important;
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.12);
}
.awp-pb-root[data-style="macOS"] .awp-pb-fill {
    background: var(--awp-pb-fill-solid, #3399cc) !important;
}
.awp-pb-tabs {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 6px 10px 0;
    background: var(--dialog-bg, #f0f0f0);
    border-bottom: 1px solid var(--dialog-border, #9d9d9d);
}
.awp-pb-tab {
    border: 1px solid transparent;
    border-bottom: 0;
    border-radius: 5px 5px 0 0;
    padding: 3px 9px;
    background: transparent;
    color: var(--fg, #1f2328);
    font: inherit;
    font-size: 11px;
    line-height: 1.4;
    cursor: pointer;
    opacity: 0.72;
}
.awp-pb-tab.is-active {
    background: var(--canvas-elevated, #ffffff);
    border-color: var(--border-subtle, #e4e4e4);
    opacity: 1;
    font-weight: 600;
}
.awp-pb-tab:hover { opacity: 1; }
.awp-pb-tabpanel {
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.awp-pb-links {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.awp-pb-link-btn {
    flex: 1 1 100%;
    text-align: left;
}
.awp-pb-log-status {
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 10.5px;
    line-height: 1.55;
    padding: 6px 8px;
    border-radius: 5px;
    background: var(--canvas-dim, rgba(0, 0, 0, 0.04));
    color: var(--fg, #1f2328);
    opacity: 0.85;
}
@media (prefers-reduced-motion: reduce) {
    .awp-pb-fill { transition: none; }
    .awp-pb-root[data-waiting="true"] .awp-pb-fill {
        animation: none;
        left: 0 !important;
        width: 100%;
        opacity: 0.4;
    }
}
`;

export default function setup(ankiApi) {
    const api = ankiApi || {};
    if (typeof document === "undefined" || typeof window === "undefined" || !document.body) {
        return function noop() {};
    }

    let cfg = loadConfig();
    let disposed = false;
    let warned = false;
    let rootEl = null;
    let trackEl = null;
    let fillEl = null;
    let textOutsideEl = null;
    let textInsideEl = null;
    let gearEl = null;
    let entryEl = null;
    let panelEl = null;
    let panelRefs = null;
    let observer = null;
    let resizeObserver = null;
    let resizeTarget = null;
    let fallbackStyleEl = null;
    let removeStyle = null;
    let syncScheduled = false;
    let rafHandle = null;
    let rafIsTimeout = false;
    const offs = [];
    let session = createSession();
    let deckState = new Map();
    let doneHistory = [];
    let undoneBatches = [];
    let deckStateResetPending = true;
    let lastProgressKey = progressConfigKey();
    let lastView = "";
    let waitingRefreshTimer = null;
    let waitingProfileTimer = null;
    const rpcData = {
        deckTreeReady: false,
        currentDeckId: null,
        currentDeckName: "",
        topDeckIds: [],
        deckCounts: new Map(),
        deckChildren: new Map(),
        allCounts: null,
        todayAll: null,
        todayDeck: null,
        todayAllSource: "",
        todayDeckSource: "",
        todayAt: 0,
        avgSec: null,
        avgKey: "",
        avgAttemptAt: 0,
        avgSource: "",
        sqlAvailable: null,
        sqlFailAt: 0,
        deckSource: "",
        snapView: "",
        lastError: "",
    };
    const rpc = { inFlight: false, pending: false, ok: false, failCount: 0, lastStart: 0, lastEnd: 0, lastOkAt: 0, lastAnswerAt: 0, lastError: "", dirty: true, timer: null, gen: 0, version: 0, waitingRefresh: false, waitingProfile: false };
    function createSession() {
        return {
            reviewerEl: null,
            phase: "",
            initialRaw: null,
            preDoneByType: { new: 0, learning: 0, review: 0, unknown: 0 },
            doneMap: new Map(),
            answerLog: [],
            undoneAnswers: [],
            attempts: 0,
            totalMs: 0,
            currentCard: null,
            lastRaw: null,
            completed: false,
            initialized: false,
        };
    }

    function progressConfigKey() {
        return [
            cfg.progressbarType,
            cfg.includeNew ? 1 : 0,
            cfg.includeReview ? 1 : 0,
            cfg.includeLearn ? 1 : 0,
            cfg.includeNewAfterRevs ? 1 : 0,
            cfg.weightNew,
            cfg.weightReview,
            cfg.weightLearn,
            cfg.secMinPerCard,
            cfg.secMaxPerCard,
            cfg.daysToConsider,
            cfg.showLeftTime ? 1 : 0,
        ].join("|");
    }

    function avgCacheKey() {
        return [cfg.secMinPerCard, cfg.secMaxPerCard, cfg.daysToConsider, cfg.showLeftTime ? 1 : 0].join("|");
    }

    function avgRequestDays() {
        return Math.max(1, Math.min(365, Math.round(cfg.daysToConsider)));
    }

    function rpcAvailable() {
        return typeof api.rpc === "function" && !!api.anki;
    }

    function markRpcDirty() {
        rpc.dirty = true;
        rpc.version += 1;
    }

    function rpcRetryDelay() {
        const base = Math.min(8000, 400 * Math.pow(2, Math.min(6, rpc.failCount)));
        return Math.max(600, base);
    }

    function getReviewer() {
        return document.querySelector(`[data-testid="reviewer"]`);
    }

    function hasOtherLayerOpen() {
        return !!(document.querySelector(".ui-dialog-layer") || document.querySelector(".screen-layer") || document.querySelector(".ui-menu") || document.querySelector(".sync-status-layer.is-blocking"));
    }

    function hasShortcutBlocker() {
        if (hasOtherLayerOpen()) return true;
        return !!document.querySelector(".ui-window");
    }

    function isDarkTheme() {
        try {
            return !!document.documentElement && document.documentElement.getAttribute("data-theme") === "dark";
        } catch (err) {
            return false;
        }
    }

    function notifyHost(text, tone) {
        if (api && typeof api.notify === "function") {
            try {
                api.notify(text, tone || "info");
            } catch (err) {
                /* Ignore host notification failures */
            }
        }
    }

    function isTypingTarget(target) {
        if (!target || typeof target !== "object") return false;
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
        return target.isContentEditable === true;
    }

    function createEl(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function scheduleSync() {
        if (disposed || syncScheduled) return;
        syncScheduled = true;
        const runner = () => {
            syncScheduled = false;
            rafHandle = null;
            sync();
        };
        if (typeof window.requestAnimationFrame === "function") {
            rafIsTimeout = false;
            rafHandle = window.requestAnimationFrame(runner);
        } else {
            rafIsTimeout = true;
            rafHandle = window.setTimeout(runner, 16);
        }
    }

    function cancelScheduledSync() {
        if (!syncScheduled) return;
        syncScheduled = false;
        if (rafHandle !== null) {
            if (rafIsTimeout) window.clearTimeout(rafHandle);
            else if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(rafHandle);
            rafHandle = null;
        }
    }

    function ensureRoot() {
        if (rootEl) return rootEl;
        const root = document.createElement("div");
        root.setAttribute(BAR_ATTR, BAR_VALUE);
        root.className = "awp-pb-root";
        root.setAttribute("data-pos", cfg.position === "bottom" ? "bottom" : "top");
        root.setAttribute("data-hidden", "true");
        root.setAttribute("data-dock", "false");
        root.setAttribute("data-waiting", "false");
        root.setAttribute("data-style", cfg.styleName || "default");
        root.setAttribute("data-invert", cfg.invertTF ? "true" : "false");
        root.setAttribute("data-thin", cfg.thickness < 14 ? "true" : "false");
        const track = document.createElement("button");
        track.type = "button";
        track.className = "awp-pb-track";
        track.title = "Open progress bar settings (Shift+P)";
        track.setAttribute("aria-label", "Review progress bar. Click to open progress bar settings.");
        const fill = document.createElement("span");
        fill.className = "awp-pb-fill";
        const textOutside = document.createElement("span");
        textOutside.className = "awp-pb-text awp-pb-text--outside";
        const textInside = document.createElement("span");
        textInside.className = "awp-pb-text awp-pb-text--inside";
        textInside.setAttribute("aria-hidden", "true");
        track.appendChild(fill);
        track.appendChild(textOutside);
        track.appendChild(textInside);
        const gear = document.createElement("button");
        gear.type = "button";
        gear.className = "awp-pb-gear";
        gear.textContent = "⚙";
        gear.title = "Progress bar settings (Shift+P)";
        gear.setAttribute("aria-label", "Progress bar settings");
        track.addEventListener("click", (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            openPanel();
        });
        gear.addEventListener("click", (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            if (panelEl) closePanel();
            else openPanel();
        });
        root.addEventListener("contextmenu", (e) => {
            const target = e.target;
            if (target && typeof target.closest === "function" && target.closest(".awp-pb-track, .awp-pb-gear")) {
                e.preventDefault();
                openPanel();
            }
        });
        root.appendChild(track);
        root.appendChild(gear);
        rootEl = root;
        trackEl = track;
        fillEl = fill;
        textOutsideEl = textOutside;
        textInsideEl = textInside;
        gearEl = gear;
        return root;
    }

    function ensureMainEntry() {
        const toolbar = document.querySelector(`[data-testid="top-toolbar"]`);
        if (!toolbar) {
            if (entryEl && entryEl.parentNode) entryEl.parentNode.removeChild(entryEl);
            return;
        }
        if (!entryEl) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "awp-pb-main-entry";
            btn.setAttribute(BAR_ATTR, ENTRY_VALUE);
            btn.setAttribute("data-testid", "awp-progress-bar-entry");
            btn.textContent = "Progress Bar";
            btn.title = "Progress Bar settings (unofficial web port - not affiliated with Anki)";
            btn.addEventListener("click", (e) => {
                if (e) {
                    e.preventDefault();
                    e.stopPropagation();
                }
                if (panelEl) closePanel();
                else openPanel();
            });
            entryEl = btn;
        }
        if (entryEl.parentNode !== toolbar) {
            if (entryEl.parentNode) entryEl.parentNode.removeChild(entryEl);
            toolbar.appendChild(entryEl);
        }
    }

    function attachRoot(reviewer) {
        const root = ensureRoot();
        root.setAttribute("data-dock", "false");
        if (root.parentNode !== reviewer) {
            if (root.parentNode) root.parentNode.removeChild(root);
            reviewer.appendChild(root);
        }
        if (resizeObserver && resizeTarget !== reviewer) {
            try {
                resizeObserver.disconnect();
                resizeObserver.observe(reviewer);
            } catch (err) {
                /* Ignore observer failures */
            }
            resizeTarget = reviewer;
        }
    }

    function detachRoot() {
        if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
        if (resizeObserver) {
            try {
                resizeObserver.disconnect();
            } catch (err) {
                /* Ignore */
            }
        }
        resizeTarget = null;
    }

    function applyReviewerAttrs(reviewer, visible) {
        if (!reviewer || typeof reviewer.getAttribute !== "function") return;
        if (visible) {
            const pos = cfg.position === "bottom" ? "bottom" : "top";
            if (reviewer.getAttribute("data-awp-pb") !== pos) reviewer.setAttribute("data-awp-pb", pos);
            const h = cfg.thickness + "px";
            if (reviewer.style && reviewer.style.getPropertyValue("--awp-pb-h") !== h) reviewer.style.setProperty("--awp-pb-h", h);
        } else {
            if (reviewer.hasAttribute("data-awp-pb")) reviewer.removeAttribute("data-awp-pb");
            if (reviewer.style && reviewer.style.getPropertyValue("--awp-pb-h")) reviewer.style.removeProperty("--awp-pb-h");
        }
    }

    function newSession(reviewer) {
        const prev = session.reviewerEl;
        session = createSession();
        session.reviewerEl = reviewer || null;
        if (prev && prev !== reviewer) applyReviewerAttrs(prev, false);
        if (reviewer) applyReviewerAttrs(reviewer, false);
        if (rootEl) rootEl.setAttribute("data-hidden", "true");
        deckStateResetPending = true;
        markRpcDirty();
    }

    function initSession(raw) {
        session.initialRaw = {
            new: Math.max(0, Math.round(Number(raw.new) || 0)),
            learning: Math.max(0, Math.round(Number(raw.learning) || 0)),
            review: Math.max(0, Math.round(Number(raw.review) || 0)),
        };
        const snap = { new: 0, learning: 0, review: 0, unknown: 0 };
        session.doneMap.forEach((entry) => {
            const type = entry && entry.type ? entry.type : "unknown";
            snap[type] = (snap[type] || 0) + 1;
        });
        session.preDoneByType = snap;
        session.initialized = true;
        session.completed = false;
    }

    function computeAvgSec() {
        const minSec = Math.max(1, Number(cfg.secMinPerCard) || 3);
        const maxSec = Math.max(minSec, Number(cfg.secMaxPerCard) || 60);
        if (session.attempts <= 0) return minSec;
        const rawAvg = session.totalMs / session.attempts / 1000;
        if (!Number.isFinite(rawAvg)) return minSec;
        return Math.min(maxSec, Math.max(minSec, rawAvg));
    }

    function includeNewActive(rawReview, forV3) {
        if (cfg.includeNew) return true;
        if (!cfg.includeNewAfterRevs) return false;
        if (forV3) {
            const reviewRemain = cfg.includeReview ? rawReview : 0;
            return reviewRemain === 0;
        }
        return rawReview === 0;
    }

    function computeSessionStats() {
        const raw = session.initialRaw || { new: 0, learning: 0, review: 0 };
        const pre = session.preDoneByType || { new: 0, learning: 0, review: 0, unknown: 0 };
        const hasNew = includeNewActive(raw.review || 0, true);
        const includeOf = (type) => {
            if (type === "new") return hasNew;
            if (type === "learning") return !!cfg.includeLearn;
            if (type === "review") return !!cfg.includeReview;
            return true;
        };
        const weightOf = (type) => {
            if (!includeOf(type)) return 0;
            if (type === "new") return Number(cfg.weightNew) || 1;
            if (type === "learning") return Number(cfg.weightLearn) || 1;
            if (type === "review") return Number(cfg.weightReview) || 1;
            return 1;
        };
        const types = ["new", "learning", "review"];
        let totalCards = 0;
        let totalWeight = 0;
        for (let i = 0; i < types.length; i += 1) {
            const type = types[i];
            if (!includeOf(type)) continue;
            const count = Math.max(0, raw[type] || 0) + Math.max(0, pre[type] || 0);
            totalCards += count;
            totalWeight += count * weightOf(type);
        }
        if (pre.unknown) {
            const extra = Math.max(0, pre.unknown);
            totalCards += extra;
            totalWeight += extra;
        }
        let doneCards = 0;
        let doneWeight = 0;
        session.doneMap.forEach((entry) => {
            const type = entry && entry.type ? entry.type : "unknown";
            if (type === "unknown") {
                doneCards += 1;
                doneWeight += 1;
            } else if (includeOf(type)) {
                doneCards += 1;
                doneWeight += weightOf(type);
            }
        });
        const displayedDone = Math.min(doneCards, totalCards);
        const remainingCards = Math.max(0, totalCards - doneCards);
        let fraction = 0;
        if (totalWeight > 0) fraction = doneWeight / totalWeight;
        else if (totalCards > 0) fraction = doneCards / totalCards;
        fraction = Math.min(1, Math.max(0, fraction));
        return {
            totalCards,
            doneCards: displayedDone,
            remainingCards,
            totalWeight,
            doneWeight,
            fraction,
            avgSec: computeAvgSec(),
        };
    }

    function readCounts(reviewer) {
        const countsEl = reviewer.querySelector(`[data-testid="reviewer-counts"]`);
        if (!countsEl) return null;
        const readOne = (testId) => {
            const el = countsEl.querySelector(`[data-testid="${testId}"]`);
            if (!el) return null;
            const digits = String(el.textContent || "").replace(/[^0-9]/g, "");
            if (!digits) return null;
            const value = parseInt(digits, 10);
            return Number.isFinite(value) ? value : null;
        };
        const n = readOne("review-count-new");
        const l = readOne("review-count-learn");
        const r = readOne("review-count-review");
        if (n === null || l === null || r === null) return null;
        return { new: n, learning: l, review: r };
    }

    function readQueueType(reviewer) {
        const countsEl = reviewer.querySelector(`[data-testid="reviewer-counts"]`);
        if (!countsEl) return null;
        const active = (testId, type) => {
            const el = countsEl.querySelector(`[data-testid="${testId}"]`);
            if (!el) return null;
            if (el.classList && el.classList.contains("is-current")) return type;
            if (el.querySelector("u")) return type;
            return null;
        };
        return active("review-count-new", "new") || active("review-count-learn", "learning") || active("review-count-review", "review");
    }

    function readCardId(reviewer) {
        const el = reviewer.querySelector(`[data-testid="review-card-content"]`);
        if (!el) return null;
        const rawId = el.getAttribute("data-card-id");
        if (!rawId) return null;
        const id = Number(rawId);
        return Number.isFinite(id) ? id : null;
    }

    function syncCurrentCard(reviewer, phase) {
        if (phase !== "question" && phase !== "answer") return;
        const cardId = readCardId(reviewer);
        if (cardId === null) return;
        const card = session.currentCard;
        if (!card || card.cardId !== cardId) {
            const type = phase === "question" ? readQueueType(reviewer) : null;
            session.currentCard = {
                cardId,
                key: "id:" + cardId,
                type: type || "unknown",
                attemptStart: nowMs(),
                answered: false,
                attemptCounted: false,
            };
            return;
        }
        if (phase === "question") {
            const t = readQueueType(reviewer);
            if (t) card.type = t;
            if (card.answered) {
                card.answered = false;
                card.attemptStart = nowMs();
                card.attemptCounted = false;
            }
        }
    }

    function markCurrentAnswered() {
        let card = session.currentCard;
        if (!card) {
            const reviewer = getReviewer();
            if (!reviewer) return;
            const phase = reviewer.getAttribute("data-phase") || "";
            if (phase !== "answer") return;
            const cardId = readCardId(reviewer);
            if (cardId === null) return;
            card = {
                cardId,
                key: "id:" + cardId,
                type: "unknown",
                attemptStart: nowMs(),
                answered: false,
                attemptCounted: false,
            };
            session.currentCard = card;
        }
        if (card.answered) {
            scheduleSync();
            return;
        }
        card.answered = true;
        let durationMs = 0;
        let counted = false;
        if (!card.attemptCounted) {
            card.attemptCounted = true;
            counted = true;
            durationMs = Math.max(0, nowMs() - card.attemptStart);
            session.attempts += 1;
            session.totalMs += durationMs;
        }
        let added = false;
        if (!session.doneMap.has(card.key)) {
            session.doneMap.set(card.key, { type: card.type || "unknown" });
            added = true;
        }
        session.answerLog.push({ key: card.key, added: added, counted: counted, durationMs: durationMs, type: card.type || "unknown" });
        if (session.answerLog.length > 200) session.answerLog.shift();
        rpc.lastAnswerAt = nowMs();
        markRpcDirty();
        scheduleSync();
    }

    function buildDeckSnapshot(tree) {
        if (!tree || typeof tree !== "object") return null;
        const deckCounts = new Map();
        const deckChildren = new Map();
        const topDeckIds = [];
        const readCountsOf = (node) => ({
            new: Math.max(0, Math.round(Number(node.newCount) || 0)),
            learning: Math.max(0, Math.round(Number(node.learnCount) || 0)),
            review: Math.max(0, Math.round(Number(node.reviewCount) || 0)),
            filtered: !!node.filtered,
        });
        const walk = (node, isTop) => {
            if (!node || typeof node !== "object") return;
            const id = Math.round(Number(node.deckId) || 0);
            if (id > 0) {
                deckCounts.set(id, readCountsOf(node));
                if (isTop) topDeckIds.push(id);
            }
            const kids = Array.isArray(node.children) ? node.children : [];
            if (id > 0) {
                const childIds = [];
                for (let i = 0; i < kids.length; i += 1) {
                    const kidId = Math.round(Number(kids[i] && kids[i].deckId) || 0);
                    if (kidId > 0) childIds.push(kidId);
                }
                deckChildren.set(id, childIds);
            }
            for (let i = 0; i < kids.length; i += 1) walk(kids[i], id === 0);
        };
        const rootId = Math.round(Number(tree.deckId) || 0);
        const rootKids = Array.isArray(tree.children) ? tree.children : [];
        if (rootId === 0) {
            for (let i = 0; i < rootKids.length; i += 1) walk(rootKids[i], true);
        } else {
            walk(tree, true);
        }
        let allCounts = null;
        if (topDeckIds.length > 0) {
            allCounts = { new: 0, learning: 0, review: 0 };
            for (let i = 0; i < topDeckIds.length; i += 1) {
                const c = deckCounts.get(topDeckIds[i]);
                if (!c) continue;
                allCounts.new += c.new;
                allCounts.learning += c.learning;
                allCounts.review += c.review;
            }
        } else if (rootId > 0 && deckCounts.has(rootId)) {
            const c = deckCounts.get(rootId);
            allCounts = { new: c.new, learning: c.learning, review: c.review };
        } else if (rootId === 0) {
            allCounts = readCountsOf(tree);
        }
        deckChildren.set(0, topDeckIds.slice());
        return { deckCounts, deckChildren, topDeckIds, allCounts };
    }

    function remainTypeAB(counts) {
        let remain = 0;
        if (cfg.includeReview) remain += counts.review * cfg.weightReview;
        if (cfg.includeLearn) remain += counts.learning * cfg.weightLearn;
        if (includeNewActive(counts.review, false)) remain += counts.new * cfg.weightNew;
        return remain;
    }

    function remainTypeV3(counts) {
        let remain = 0;
        if (cfg.includeReview) remain += counts.review * cfg.weightReview;
        if (cfg.includeLearn) remain += counts.learning * cfg.weightLearn;
        if (includeNewActive(counts.review, true)) remain += counts.new * cfg.weightNew;
        return remain;
    }

    function updateDeckEntry(deckId, remain, isUpdateTotal) {
        const cur = deckState.get(deckId);
        if (!cur) {
            deckState.set(deckId, { total: Math.max(0, remain), done: 0 });
            return;
        }
        let total = cur.total;
        let done = cur.done;
        if (isUpdateTotal) total = done + remain;
        else if (remain + done > total) total = done + remain;
        else done = total - remain;
        total = Math.max(0, total);
        done = Math.max(0, Math.min(total, done));
        deckState.set(deckId, { total, done });
    }

    function applyDeckState(deckCounts, isUpdateTotal) {
        const changed = [];
        deckCounts.forEach((counts, deckId) => {
            const before = deckState.get(deckId);
            const beforeDone = before ? before.done : 0;
            updateDeckEntry(deckId, remainTypeAB(counts), isUpdateTotal);
            const after = deckState.get(deckId);
            if (!isUpdateTotal && after && after.done > beforeDone) {
                changed.push({ id: deckId, delta: after.done - beforeDone });
            }
        });
        if (changed.length > 0) {
            doneHistory.push(changed);
            if (doneHistory.length > 100) doneHistory.shift();
        }
    }

    function topDeckStateTotals() {
        let total = 0;
        let done = 0;
        if (rpcData.topDeckIds.length > 0) {
            for (let i = 0; i < rpcData.topDeckIds.length; i += 1) {
                const st = deckState.get(rpcData.topDeckIds[i]);
                if (st) {
                    total += st.total;
                    done += st.done;
                }
            }
        } else if (deckState.size > 0) {
            deckState.forEach((st) => {
                total += st.total;
                done += st.done;
            });
        }
        return { total, done };
    }

    function computeAvgFromGraphs(resp) {
        if (!resp || typeof resp !== "object") return null;
        const reviews = resp.reviews;
        if (!reviews || typeof reviews !== "object") return null;
        const count = reviews.count;
        const time = reviews.time;
        if (!count || typeof count !== "object") return null;
        const days = Math.max(1, Math.round(Number(cfg.daysToConsider) || 4));
        const minDay = -(days - 1);
        const kinds = ["learn", "relearn", "young", "mature", "filtered"];
        let totalCount = 0;
        let totalMs = 0;
        const keys = Object.keys(count);
        for (let i = 0; i < keys.length; i += 1) {
            const day = Number(keys[i]);
            if (!Number.isFinite(day)) continue;
            if (day > 0 || day < minDay) continue;
            const c = count[keys[i]] || {};
            const t = (time && time[keys[i]]) || {};
            for (let k = 0; k < kinds.length; k += 1) {
                totalCount += Number(c[kinds[k]]) || 0;
                totalMs += Number(t[kinds[k]]) || 0;
            }
        }
        const minSec = Math.max(1, Number(cfg.secMinPerCard) || 3);
        const maxSec = Math.max(minSec, Number(cfg.secMaxPerCard) || 60);
        if (totalCount <= 0) return minSec;
        const avg = totalMs / 1000 / totalCount;
        if (!Number.isFinite(avg)) return minSec;
        return Math.min(maxSec, Math.max(minSec, avg));
    }

    function resetRpcData() {
        rpc.gen += 1;
        if (rpc.timer !== null) {
            try {
                window.clearTimeout(rpc.timer);
            } catch (err) {
                /* Ignore */
            }
            rpc.timer = null;
        }
        rpcData.deckTreeReady = false;
        rpcData.currentDeckId = null;
        rpcData.currentDeckName = "";
        rpcData.topDeckIds = [];
        rpcData.deckCounts = new Map();
        rpcData.deckChildren = new Map();
        rpcData.allCounts = null;
        rpcData.todayAll = null;
        rpcData.todayDeck = null;
        rpcData.todayAllSource = "";
        rpcData.todayDeckSource = "";
        rpcData.todayAt = 0;
        rpcData.avgSec = null;
        rpcData.avgKey = "";
        rpcData.avgAttemptAt = 0;
        rpcData.avgSource = "";
        rpcData.sqlFailAt = 0;
        rpcData.deckSource = "";
        rpcData.snapView = "";
        rpcData.lastError = "";
        rpc.waitingRefresh = false;
        rpc.waitingProfile = false;
        rpc.ok = false;
        rpc.failCount = 0;
        rpc.lastOkAt = 0;
        rpc.lastStart = 0;
        rpc.lastEnd = 0;
        rpc.lastAnswerAt = 0;
        rpc.lastError = "";
        markRpcDirty();
        rpc.pending = false;
        rpc.inFlight = false;
        rpc.version += 1;
    }

    function requestRpcRefresh(wait) {
        if (disposed || !rpcAvailable()) return;
        if (rpc.inFlight) return;
        const now = nowMs();
        const gap = rpc.failCount > 0 ? rpcRetryDelay() : RPC_MIN_GAP_MS;
        const lastActivity = Math.max(rpc.lastStart || 0, rpc.lastEnd || 0);
        const earliest = Math.max(lastActivity + gap, (rpc.lastAnswerAt || 0) + 250, now + (wait || 0));
        const delay = Math.max(0, earliest - now);
        if (delay <= 0) {
            doRpcRefresh();
            return;
        }
        if (rpc.timer !== null) return;
        rpc.timer = window.setTimeout(() => {
            rpc.timer = null;
            if (disposed) return;
            if (rpc.inFlight) return;
            doRpcRefresh();
        }, delay);
    }

    function maybeRefreshRpc(view) {
        if (!rpcAvailable()) return;
        if (!view) return;
        if (rpc.inFlight) return;
        const now = nowMs();
        const stale = rpc.lastOkAt > 0 && now - rpc.lastOkAt > RPC_STALE_MS;
        if (!rpc.dirty && !stale && rpc.ok) return;
        requestRpcRefresh(0);
    }

    function sqlStringToBytes(str) {
        if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
        const bytes = [];
        for (let i = 0; i < str.length; i += 1) bytes.push(str.charCodeAt(i) & 255);
        return bytes;
    }

    function sqlBytesToString(value) {
        if (value === null || value === undefined) return "";
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (trimmed.indexOf("{") === 0 || trimmed.indexOf("[") === 0) return value;
            if (typeof atob === "function") {
                try {
                    const bin = atob(value);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
                } catch (err) {
                    /* fall through */
                }
            }
            return value;
        }
        if (typeof TextDecoder !== "undefined") {
            try {
                if (typeof Uint8Array !== "undefined" && value instanceof Uint8Array) return new TextDecoder().decode(value);
                if (Array.isArray(value)) return new TextDecoder().decode(new Uint8Array(value));
                if (value && value.type === "Buffer" && Array.isArray(value.data)) return new TextDecoder().decode(new Uint8Array(value.data));
                if (typeof value.length === "number") return new TextDecoder().decode(new Uint8Array(value));
            } catch (err) {
                /* ignore */
            }
        }
        return "";
    }

    async function runDbQuery(sql, args) {
        if (!rpcAvailable()) throw new Error("core unavailable");
        const payload = JSON.stringify({ kind: "query", sql: sql, args: args || [], first_row_only: false });
        const res = await api.rpc("AnkidroidService", "RunDbCommand", { json: sqlStringToBytes(payload) });
        let raw = res;
        if (res && typeof res === "object" && res.json !== undefined && !Array.isArray(res) && !(typeof Uint8Array !== "undefined" && res instanceof Uint8Array)) raw = res.json;
        const text = sqlBytesToString(raw);
        if (!text) throw new Error("empty db response");
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
        throw new Error("unexpected db response");
    }

    function clampAvgSec(count, ms) {
        const minSec = Math.max(1, Number(cfg.secMinPerCard) || 3);
        const maxSec = Math.max(minSec, Number(cfg.secMaxPerCard) || 60);
        if (!(Number(count) > 0)) return minSec;
        const avg = Number(ms) / 1000 / Number(count);
        if (!Number.isFinite(avg)) return minSec;
        return Math.min(maxSec, Math.max(minSec, avg));
    }

    function canUseSql(now) {
        if (rpcData.sqlAvailable === true) return true;
        if (rpcData.sqlAvailable === false && now - rpcData.sqlFailAt < 30000) return false;
        return true;
    }

    function markSqlUnavailable(now) {
        rpcData.sqlAvailable = false;
        rpcData.sqlFailAt = now;
    }

    function collectDeckSubtree(rootId, deckChildren) {
        const out = [];
        const stack = [rootId];
        const seen = {};
        while (stack.length > 0) {
            const id = stack.pop();
            const k = String(id);
            if (seen[k]) continue;
            seen[k] = true;
            out.push(id);
            const kids = deckChildren && typeof deckChildren.get === "function" ? deckChildren.get(id) : null;
            if (kids && kids.length) {
                for (let i = 0; i < kids.length; i += 1) stack.push(kids[i]);
            }
        }
        return out;
    }

    function clearWaitingTimers() {
        if (waitingRefreshTimer !== null) {
            try {
                window.clearTimeout(waitingRefreshTimer);
            } catch (err) {
                /* ignore */
            }
            waitingRefreshTimer = null;
        }
        if (waitingProfileTimer !== null) {
            try {
                window.clearTimeout(waitingProfileTimer);
            } catch (err) {
                /* ignore */
            }
            waitingProfileTimer = null;
        }
    }

    function setWaitingRefresh(on) {
        rpc.waitingRefresh = !!on;
        if (waitingRefreshTimer !== null) {
            try {
                window.clearTimeout(waitingRefreshTimer);
            } catch (err) {
                /* ignore */
            }
            waitingRefreshTimer = null;
        }
        if (on) {
            waitingRefreshTimer = window.setTimeout(() => {
                waitingRefreshTimer = null;
                if (disposed) return;
                rpc.waitingRefresh = false;
                scheduleSync();
            }, 4000);
        }
    }

    function setWaitingProfile(on) {
        rpc.waitingProfile = !!on;
        if (waitingProfileTimer !== null) {
            try {
                window.clearTimeout(waitingProfileTimer);
            } catch (err) {
                /* ignore */
            }
            waitingProfileTimer = null;
        }
        if (on) {
            waitingProfileTimer = window.setTimeout(() => {
                waitingProfileTimer = null;
                if (disposed) return;
                rpc.waitingProfile = false;
                scheduleSync();
            }, 1500);
        }
    }

    function isWaitingNow() {
        return !!(rpc.waitingRefresh || rpc.waitingProfile);
    }

    async function doRpcRefresh() {
        if (disposed || rpc.inFlight || !rpcAvailable()) return;
        if (rpc.timer !== null) {
            try {
                window.clearTimeout(rpc.timer);
            } catch (err) {
                /* ignore */
            }
            rpc.timer = null;
        }
        rpc.inFlight = true;
        rpc.lastStart = nowMs();
        const gen = rpc.gen;
        const version = rpc.version;
        const wrap = (promise) => promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
        try {
            const nowSec = Math.floor(nowMs() / 1000);
            const base = await Promise.all([
                wrap(api.rpc("DecksService", "DeckTree", { now: nowSec })),
                wrap(api.rpc("DecksService", "GetCurrentDeck", {})),
            ]);
            if (disposed || gen !== rpc.gen) return;
            const treeRes = base[0];
            const currentRes = base[1];
            let snapshot = null;
            if (treeRes && treeRes.ok) snapshot = buildDeckSnapshot(treeRes.value);
            if (snapshot) {
                let newDeckId = rpcData.currentDeckId;
                if (currentRes && currentRes.ok && currentRes.value && typeof currentRes.value === "object") {
                    const id = Math.round(Number(currentRes.value.id) || 0);
                    if (id > 0) newDeckId = id;
                    if (typeof currentRes.value.name === "string") rpcData.currentDeckName = currentRes.value.name;
                }
                const deckChanged = rpcData.currentDeckId !== null && newDeckId !== null && rpcData.currentDeckId !== newDeckId;
                applyDeckState(snapshot.deckCounts, deckStateResetPending || deckChanged);
                deckStateResetPending = false;
                rpcData.deckTreeReady = true;
                rpcData.topDeckIds = snapshot.topDeckIds;
                rpcData.deckCounts = snapshot.deckCounts;
                rpcData.deckChildren = snapshot.deckChildren;
                rpcData.allCounts = snapshot.allCounts;
                rpcData.currentDeckId = newDeckId;
                rpcData.deckSource = "rpc";
            }
            const view = getCurrentView();
            const eachScope = view === "overview" || view === "review";
            const mode = cfg.progressbarType;
            const needTodayAll = mode === "type_B" || mode === "type_V3_all_deck" || (mode === "type_V3" && !eachScope);
            const needTodayDeck = mode === "type_V3" && eachScope;
            const avgKey = avgCacheKey();
            const nowBefore = nowMs();
            const needAvg = !!cfg.showLeftTime && (rpcData.avgKey !== avgKey || (rpcData.avgSec === null && nowBefore - rpcData.avgAttemptAt > 10000));
            const needTiming = needTodayAll || needTodayDeck || needAvg;
            let nextDayAt = 0;
            if (needTiming) {
                const timingRes = await wrap(api.rpc("SchedulerService", "SchedTimingToday", {}));
                if (disposed || gen !== rpc.gen) return;
                if (timingRes && timingRes.ok && timingRes.value) nextDayAt = Number(timingRes.value.nextDayAt) || 0;
            }
            let todayAll = null;
            let todayDeck = null;
            let avgSec = null;
            let todayAllSource = "";
            let todayDeckSource = "";
            let avgSource = "";
            let graphNeedAll = needTodayAll;
            let graphNeedDeck = needTodayDeck;
            let graphNeedAvg = needAvg;
            const now = nowMs();
            if (nextDayAt > 0 && (needTodayAll || needTodayDeck || needAvg) && canUseSql(now)) {
                const pending = [];
                let sqlPieces = 0;
                const cutoffMs = (nextDayAt - 86400) * 1000;
                if (needTodayAll) {
                    const q = mode === "type_B"
                        ? "SELECT COUNT(*) FROM revlog WHERE id > ? AND ease >= 1"
                        : "SELECT COUNT(*) FROM revlog WHERE id > ? AND ease > 0 AND time >= 1";
                    sqlPieces += 1;
                    pending.push({ key: "all", p: runDbQuery(q, [cutoffMs]).then((rows) => ({ ok: true, value: rows && rows[0] ? Number(rows[0][0]) : null }), (error) => ({ ok: false, error: error })) });
                }
                if (needTodayDeck) {
                    sqlPieces += 1;
                    let deckIds = null;
                    let filtered = false;
                    if (snapshot && rpcData.currentDeckId !== null && rpcData.deckCounts.has(rpcData.currentDeckId)) {
                        const cur = rpcData.deckCounts.get(rpcData.currentDeckId);
                        filtered = !!(cur && cur.filtered);
                        deckIds = collectDeckSubtree(rpcData.currentDeckId, rpcData.deckChildren);
                    }
                    if (deckIds && deckIds.length > 0) {
                        const ph = [];
                        for (let i = 0; i < deckIds.length; i += 1) ph.push("?");
                        const cond = filtered
                            ? "(cards.did IN (" + ph.join(", ") + ") OR revlog.type = 3)"
                            : "cards.did IN (" + ph.join(", ") + ")";
                        const q = "SELECT COUNT(*) FROM revlog JOIN cards ON revlog.cid = cards.id WHERE revlog.id > ? AND revlog.ease > 0 AND revlog.time >= 1 AND " + cond;
                        pending.push({ key: "deck", p: runDbQuery(q, [cutoffMs].concat(deckIds)).then((rows) => ({ ok: true, value: rows && rows[0] ? Number(rows[0][0]) : null }), (error) => ({ ok: false, error: error })) });
                    } else {
                        pending.push({ key: "deck", p: Promise.resolve({ ok: false, error: new Error("deck ids unavailable") }) });
                    }
                }
                if (needAvg) {
                    sqlPieces += 1;
                    const days = Math.max(1, Math.round(Number(cfg.daysToConsider) || 4));
                    const avgCutoffMs = (nextDayAt - 86400 * days) * 1000;
                    pending.push({ key: "avg", p: runDbQuery("SELECT COUNT(*), COALESCE(SUM(time), 0) FROM revlog WHERE id > ?", [avgCutoffMs]).then((rows) => ({ ok: true, value: rows && rows[0] ? { count: Number(rows[0][0]) || 0, ms: Number(rows[0][1]) || 0 } : null }), (error) => ({ ok: false, error: error })) });
                }
                if (pending.length > 0) {
                    const sqlResults = await Promise.all(pending.map((item) => item.p));
                    if (disposed || gen !== rpc.gen) return;
                    let sqlOkPieces = 0;
                    for (let i = 0; i < pending.length; i += 1) {
                        const key = pending[i].key;
                        const res = sqlResults[i];
                        if (key === "all") {
                            if (res && res.ok && res.value !== null && Number.isFinite(Number(res.value))) {
                                todayAll = Math.max(0, Math.round(Number(res.value)));
                                todayAllSource = "sql";
                                graphNeedAll = false;
                                sqlOkPieces += 1;
                            }
                        } else if (key === "deck") {
                            if (res && res.ok && res.value !== null && Number.isFinite(Number(res.value))) {
                                todayDeck = Math.max(0, Math.round(Number(res.value)));
                                todayDeckSource = "sql";
                                graphNeedDeck = false;
                                sqlOkPieces += 1;
                            }
                        } else if (key === "avg") {
                            if (res && res.ok && res.value) {
                                avgSec = clampAvgSec(res.value.count, res.value.ms);
                                avgSource = "sql";
                                graphNeedAvg = false;
                                sqlOkPieces += 1;
                            }
                        }
                    }
                    if (sqlOkPieces > 0) {
                        rpcData.sqlAvailable = true;
                    } else if (sqlPieces > 0) {
                        markSqlUnavailable(now);
                        rpcData.lastError = "Read-only SQL unavailable; fell back";
                    }
                }
            }
            const graphJobs = [];
            if (graphNeedAll) graphJobs.push({ key: "all", p: wrap(api.rpc("StatsService", "Graphs", { search: "", days: 1 })) });
            if (graphNeedDeck) graphJobs.push({ key: "deck", p: wrap(api.rpc("StatsService", "Graphs", { search: "deck:current", days: 1 })) });
            if (graphNeedAvg) graphJobs.push({ key: "avg", p: wrap(api.rpc("StatsService", "Graphs", { search: "", days: avgRequestDays() })) });
            if (graphJobs.length > 0) {
                const graphResults = await Promise.all(graphJobs.map((job) => job.p));
                if (disposed || gen !== rpc.gen) return;
                for (let i = 0; i < graphJobs.length; i += 1) {
                    const key = graphJobs[i].key;
                    const res = graphResults[i];
                    if (key === "all") {
                        if (res && res.ok && res.value && res.value.today) {
                            todayAll = Math.max(0, Math.round(Number(res.value.today.answerCount) || 0));
                            todayAllSource = "graphs";
                        }
                    } else if (key === "deck") {
                        if (res && res.ok && res.value && res.value.today) {
                            todayDeck = Math.max(0, Math.round(Number(res.value.today.answerCount) || 0));
                            todayDeckSource = "graphs";
                        }
                    } else if (key === "avg") {
                        if (res && res.ok) {
                            const avg = computeAvgFromGraphs(res.value);
                            if (avg !== null) {
                                avgSec = avg;
                                avgSource = "graphs";
                            }
                        }
                    }
                }
            }
            const nowAfter = nowMs();
            if (needTodayAll) {
                rpcData.todayAll = todayAll;
                rpcData.todayAllSource = todayAllSource;
                rpcData.todayAt = nowAfter;
            }
            if (needTodayDeck) {
                rpcData.todayDeck = todayDeck;
                rpcData.todayDeckSource = todayDeckSource;
                rpcData.todayAt = nowAfter;
            }
            if (needAvg) {
                rpcData.avgAttemptAt = nowAfter;
                if (avgSec !== null) {
                    rpcData.avgSec = avgSec;
                    rpcData.avgKey = avgKey;
                    rpcData.avgSource = avgSource;
                }
            }
            const ready = !!snapshot && rpcData.deckTreeReady;
            if (ready) {
                rpc.ok = true;
                rpc.failCount = 0;
                rpc.lastOkAt = nowAfter;
                rpcData.snapView = getCurrentView();
                const errs = [];
                if (needTodayAll && todayAllSource === "") errs.push("Reviewed today (all decks) unavailable");
                if (needTodayDeck && todayDeckSource === "") errs.push("Reviewed today (current deck) unavailable");
                if (needAvg && avgSource === "") errs.push("Average time unavailable");
                rpcData.lastError = errs.length > 0 ? errs.join("; ") : (rpcData.sqlAvailable === false ? "Read-only SQL unavailable; fell back" : "");
                rpc.dirty = rpc.version !== version;
            } else {
                rpc.ok = false;
                rpc.failCount = Math.min(6, rpc.failCount + 1);
                rpcData.lastError = errorText(treeRes && treeRes.error) || "DeckTree unavailable";
            }
        } catch (err) {
            if (!disposed && gen === rpc.gen) {
                rpc.failCount = Math.min(6, rpc.failCount + 1);
                rpc.lastError = errorText(err);
                rpcData.lastError = rpc.lastError;
                rpc.ok = false;
            }
        } finally {
            if (gen === rpc.gen) {
                rpc.inFlight = false;
                rpc.lastEnd = nowMs();
                if (rpc.waitingRefresh) setWaitingRefresh(false);
                if (rpc.waitingProfile && rpc.ok) setWaitingProfile(false);
                if (!disposed) scheduleSync();
            }
        }
    }

    function getCurrentView() {
        const main = document.querySelector(`[data-testid="main-window"]`);
        const attr = main ? main.getAttribute("data-view") || "" : "";
        if (attr === "review" || getReviewer()) return "review";
        if (attr === "decks" || attr === "overview") return attr;
        return "";
    }

    function getDockContainer(view) {
        if (view === "decks") return document.querySelector(`[data-testid="deck-browser"]`);
        if (view === "overview") {
            return document.querySelector(`[data-testid="overview-view"]`) || document.querySelector(`.study-overview`);
        }
        return null;
    }

    function attachDock(container) {
        if (!container) return;
        const root = ensureRoot();
        root.setAttribute("data-dock", "true");
        if (cfg.position === "bottom") {
            if (container.lastElementChild !== root) container.appendChild(root);
        } else if (container.firstElementChild !== root) {
            container.insertBefore(root, container.firstElementChild);
        }
        if (resizeObserver && resizeTarget !== container) {
            try {
                resizeObserver.disconnect();
                resizeObserver.observe(container);
            } catch (err) {
                /* ignore */
            }
            resizeTarget = container;
        }
    }

    function parseCountEl(el) {
        if (!el) return null;
        const digits = String(el.textContent || "").replace(/[^0-9]/g, "");
        if (!digits) return null;
        const n = parseInt(digits, 10);
        return Number.isFinite(n) ? n : null;
    }

    function readDomSnapshot(view) {
        if (view === "decks") {
            const container = document.querySelector(`[data-testid="deck-browser"]`);
            if (!container) return null;
            const rows = container.querySelectorAll(".deck-row");
            if (!rows || rows.length === 0) return null;
            const deckCounts = new Map();
            const topDeckIds = [];
            let currentDeckId = null;
            for (let i = 0; i < rows.length; i += 1) {
                const row = rows[i];
                const id = Math.round(Number(row.getAttribute("data-deck-id")) || 0);
                if (id <= 0) continue;
                const n = parseCountEl(row.querySelector(`[data-testid^="deck-count-new-"]`));
                const l = parseCountEl(row.querySelector(`[data-testid^="deck-count-learn-"]`));
                const r = parseCountEl(row.querySelector(`[data-testid^="deck-count-review-"]`));
                if (n === null || l === null || r === null) continue;
                deckCounts.set(id, { new: n, learning: l, review: r, filtered: false });
                const indent = row.querySelector(".deck-row__indent");
                let width = 0;
                if (indent && indent.style) width = parseFloat(String(indent.style.width || "0")) || 0;
                if (width <= 0.5) topDeckIds.push(id);
                if (row.classList && row.classList.contains("is-current")) currentDeckId = id;
            }
            if (deckCounts.size === 0) return null;
            if (topDeckIds.length === 0) deckCounts.forEach((c, id) => topDeckIds.push(id));
            const allCounts = { new: 0, learning: 0, review: 0 };
            for (let i = 0; i < topDeckIds.length; i += 1) {
                const c = deckCounts.get(topDeckIds[i]);
                if (!c) continue;
                allCounts.new += c.new;
                allCounts.learning += c.learning;
                allCounts.review += c.review;
            }
            return { source: "dom", view: view, deckCounts: deckCounts, deckChildren: new Map(), topDeckIds: topDeckIds, allCounts: allCounts, currentDeckId: currentDeckId };
        }
        if (view === "overview") {
            const root = document.querySelector(`[data-testid="overview-view"]`);
            if (!root) return null;
            const n = parseCountEl(root.querySelector(`[data-testid="overview-count-new"]`));
            const l = parseCountEl(root.querySelector(`[data-testid="overview-count-learn"]`));
            const r = parseCountEl(root.querySelector(`[data-testid="overview-count-review"]`));
            if (n === null || l === null || r === null) return null;
            const titleEl = root.querySelector(`[data-testid="overview-title"]`);
            const title = titleEl ? String(titleEl.textContent || "").trim() : "deck";
            const key = "overview:" + title;
            const counts = { new: n, learning: l, review: r, filtered: false };
            const deckCounts = new Map();
            deckCounts.set(key, counts);
            return { source: "dom", view: view, deckCounts: deckCounts, deckChildren: new Map(), topDeckIds: [key], allCounts: counts, currentDeckId: key };
        }
        return null;
    }

    function getActiveSnapshot(view) {
        if (rpc.ok && rpcData.deckTreeReady) {
            if (view === "overview" && rpcData.snapView !== "overview") return readDomSnapshot("overview");
            if (view === "review" && rpcData.snapView !== "review") return null;
            return {
                source: "rpc",
                deckCounts: rpcData.deckCounts,
                deckChildren: rpcData.deckChildren,
                topDeckIds: rpcData.topDeckIds,
                allCounts: rpcData.allCounts,
                currentDeckId: rpcData.currentDeckId,
            };
        }
        if (view === "decks" || view === "overview") return readDomSnapshot(view);
        return null;
    }

    function topTotalsFromState(ids) {
        let total = 0;
        let done = 0;
        if (ids && ids.length > 0) {
            for (let i = 0; i < ids.length; i += 1) {
                const st = deckState.get(ids[i]);
                if (st) {
                    total += st.total;
                    done += st.done;
                }
            }
        }
        return { total: total, done: done };
    }

    function modeLabel() {
        if (cfg.progressbarType === "type_B") return "V2 All Decks";
        if (cfg.progressbarType === "type_V3") return "V3 Each Deck";
        if (cfg.progressbarType === "type_V3_all_deck") return "V3 All Decks";
        return "V1 Each Deck";
    }

    function makeStats(done, max, remain, source, rpcAvgSec) {
        const safeMax = Math.max(1, Math.round(Number(max) || 0));
        const safeDone = Math.min(safeMax, Math.max(0, Math.round(Number(done) || 0)));
        const safeRemain = Math.max(0, Math.round(Number(remain) || 0));
        const fraction = Math.min(1, Math.max(0, safeDone / safeMax));
        const pct = safeMax > 0 ? Math.floor((100 * safeDone) / safeMax) : 100;
        const avgSec = typeof rpcAvgSec === "number" && Number.isFinite(rpcAvgSec) ? rpcAvgSec : computeAvgSec();
        return { done: safeDone, max: safeMax, remain: safeRemain, fraction: fraction, pct: pct, avgSec: avgSec, source: source };
    }

    function computeModeStats(view, snapshot) {
        if (!snapshot) return null;
        const mode = cfg.progressbarType;
        const each = view === "overview" || view === "review";
        const curId = snapshot.currentDeckId;
        const hasCur = curId !== null && curId !== undefined;
        const reviewedAll = typeof rpcData.todayAll === "number" && Number.isFinite(rpcData.todayAll) ? rpcData.todayAll : null;
        const reviewedDeck = typeof rpcData.todayDeck === "number" && Number.isFinite(rpcData.todayDeck) ? rpcData.todayDeck : null;
        const rpcAvg = typeof rpcData.avgSec === "number" && Number.isFinite(rpcData.avgSec) ? rpcData.avgSec : null;
        const source = snapshot.source === "dom" ? "dom" : "rpc";
        const top = topTotalsFromState(snapshot.topDeckIds);
        if (mode === "type_A") {
            let max = 0;
            let done = 0;
            if (each && hasCur) {
                const st = deckState.get(curId);
                if (st) {
                    max = st.total;
                    done = st.done;
                }
            } else {
                max = top.total;
                done = top.done;
            }
            max = Math.round(max);
            done = Math.round(done);
            if (max <= 0) {
                max = 1;
                done = 1;
            }
            return makeStats(done, max, Math.max(0, max - done), source, rpcAvg);
        }
        if (mode === "type_B") {
            const remain = Math.max(0, Math.round(top.total - top.done));
            const reviewed = reviewedAll !== null ? Math.max(0, Math.round(reviewedAll)) : Math.max(0, Math.round(top.done));
            const max = remain + reviewed;
            if (Math.round(top.total) === 0 || max <= 0) return makeStats(1, 1, 0, source, rpcAvg);
            return makeStats(reviewed, max, remain, source, rpcAvg);
        }
        if (mode === "type_V3" || mode === "type_V3_all_deck") {
            const eachMode = mode === "type_V3" && each;
            let reviewed = 0;
            let counts = null;
            let fallbackDone = 0;
            if (eachMode) {
                if (hasCur) {
                    const st = deckState.get(curId);
                    fallbackDone = st ? st.done : 0;
                    counts = snapshot.deckCounts ? snapshot.deckCounts.get(curId) || null : null;
                }
                if (!counts) counts = snapshot.allCounts;
                reviewed = reviewedDeck !== null ? reviewedDeck : fallbackDone;
            } else {
                fallbackDone = top.done;
                counts = snapshot.allCounts;
                reviewed = reviewedAll !== null ? reviewedAll : fallbackDone;
            }
            reviewed = Math.max(0, Math.round(reviewed));
            const remain = counts ? remainTypeV3(counts) : 0;
            const max = reviewed + remain;
            if (max <= 0) return makeStats(1, 1, 0, source, rpcAvg);
            return makeStats(reviewed, max, remain, source, rpcAvg);
        }
        return null;
    }

    function computeSessionUnified() {
        const s = computeSessionStats();
        const max = Math.max(0, Math.round(s.totalWeight));
        const doneRaw = Math.max(0, Math.round(s.doneWeight));
        const done = Math.min(max, doneRaw);
        const remain = Math.max(0, max - doneRaw);
        const fraction = max > 0 ? Math.min(1, doneRaw / max) : 0;
        const pct = max > 0 ? Math.floor((100 * doneRaw) / max) : 0;
        const avgSec = typeof rpcData.avgSec === "number" && Number.isFinite(rpcData.avgSec) ? rpcData.avgSec : s.avgSec;
        return { done: done, max: max, remain: remain, fraction: fraction, pct: pct, avgSec: avgSec, source: "session" };
    }

    function computeBaseStats(view) {
        const snapshot = getActiveSnapshot(view);
        const modeStats = computeModeStats(view, snapshot);
        if (modeStats) return modeStats;
        if (view === "review" && session.initialized) return computeSessionUnified();
        return null;
    }

    function buildText(stats, completed) {
        const parts = [];
        const pct = completed ? 100 : stats.pct;
        if (completed) {
            if (cfg.showNumber && cfg.showPercent) parts.push(formatNumber(stats.max) + " / " + formatNumber(stats.max) + " (100%)");
            else if (cfg.showNumber) parts.push(formatNumber(stats.max) + " / " + formatNumber(stats.max));
            else if (cfg.showPercent) parts.push("100%");
            if (parts.length === 0 || cfg.showLeftCards || cfg.showLeftTime) parts.push("Round complete");
            return parts.join(" | ");
        }
        if (cfg.showNumber && cfg.showPercent) parts.push(formatNumber(stats.done) + " / " + formatNumber(stats.max) + " (" + pct + "%)");
        else if (cfg.showNumber) parts.push(formatNumber(stats.done) + " / " + formatNumber(stats.max));
        else if (cfg.showPercent) parts.push(pct + "%");
        if (cfg.showLeftCards) parts.push("Left " + formatNumber(stats.remain) + " cards");
        if (cfg.showLeftTime) {
            if (stats.remain <= 0) {
                parts.push("Est. 0 min left");
            } else {
                const minutes = Math.floor((stats.remain * stats.avgSec) / 60);
                if (minutes <= 0) parts.push("<1 min left");
                else if (minutes >= 60) parts.push("Est. " + Math.floor(minutes / 60) + " h " + (minutes % 60) + " min left");
                else parts.push("Est. " + minutes + " min left");
            }
        }
        return parts.join(" | ");
    }

    function resolveInsideTextColor() {
        const fillMain = cfg.useGradation ? cfg.chunkColorCenter : cfg.foregroundColor;
        return isLightColor(fillMain) ? cfg.textColorLight : cfg.textColorDark;
    }

    function resolveOutsideTextColor() {
        const alpha = Math.round(cfg.backgroundOpacity * 255);
        if (alpha <= 75) return isDarkTheme() ? cfg.textColorDark : cfg.textColorLight;
        return isLightColor(cfg.backgroundColor) ? cfg.textColorLight : cfg.textColorDark;
    }

    function render(view, reviewer) {
        const root = rootEl;
        if (!root || !root.parentNode) return;
        const isReview = view === "review";
        const isDock = view === "decks" || view === "overview";
        const phase = isReview && reviewer ? reviewer.getAttribute("data-phase") || "" : "";
        const isActive = isReview && (phase === "question" || phase === "answer");
        const isCongrats = isReview && phase === "congrats";
        const base = isActive || isCongrats || isDock ? computeBaseStats(view) : null;
        let showBar = false;
        let waiting = false;
        if (cfg.visible) {
            if (isDock) {
                if (!base || isWaitingNow()) {
                    showBar = true;
                    waiting = true;
                } else {
                    showBar = true;
                }
            } else if (isReview) {
                if (isWaitingNow()) {
                    showBar = true;
                    waiting = true;
                } else if (base) {
                    if (isActive) showBar = !(base.source === "session" && base.max <= 0);
                    else if (isCongrats) showBar = session.initialized || base.max > 1 || base.remain > 0;
                }
            }
        }
        const hiddenText = showBar ? "false" : "true";
        if (root.getAttribute("data-hidden") !== hiddenText) root.setAttribute("data-hidden", hiddenText);
        const waitingText = waiting && showBar ? "true" : "false";
        if (root.getAttribute("data-waiting") !== waitingText) root.setAttribute("data-waiting", waitingText);
        const thinText = cfg.thickness < 14 ? "true" : "false";
        if (root.getAttribute("data-thin") !== thinText) root.setAttribute("data-thin", thinText);
        const invertText = cfg.invertTF ? "true" : "false";
        if (root.getAttribute("data-invert") !== invertText) root.setAttribute("data-invert", invertText);
        const styleKey = cfg.styleName || "default";
        if (root.getAttribute("data-style") !== styleKey) root.setAttribute("data-style", styleKey);
        const pos = cfg.position === "bottom" ? "bottom" : "top";
        if (root.getAttribute("data-pos") !== pos) root.setAttribute("data-pos", pos);
        const opacityText = String(cfg.opacity);
        if (root.style.opacity !== opacityText) root.style.opacity = opacityText;
        root.style.setProperty("--awp-pb-h", cfg.thickness + "px");
        const dockText = isDock ? "true" : "false";
        if (root.getAttribute("data-dock") !== dockText) root.setAttribute("data-dock", dockText);
        if (isDock) {
            if (root.style.top !== "") root.style.top = "";
            if (root.style.bottom !== "") root.style.bottom = "";
        } else {
            if (pos === "bottom") {
                let off = 12;
                if (reviewer) {
                    const rb = reviewer.querySelector(`[data-testid="reviewer-bar"]`);
                    if (rb && rb.getBoundingClientRect) {
                        const rr = reviewer.getBoundingClientRect();
                        const br = rb.getBoundingClientRect();
                        if (rr.height > 0 && br.height > 0) off = Math.max(0, Math.round(rr.bottom - br.top));
                    }
                }
                const offText = off + "px";
                if (root.style.bottom !== offText) root.style.bottom = offText;
                if (root.style.top !== "") root.style.top = "";
            } else {
                if (root.style.top !== "0px") root.style.top = "0px";
                if (root.style.bottom !== "") root.style.bottom = "";
            }
        }
        if (isReview && reviewer) applyReviewerAttrs(reviewer, showBar);
        const styleName = cfg.styleName || "";
        const fillCss = styleName !== ""
            ? cfg.foregroundColor
            : cfg.useGradation
                ? "linear-gradient(90deg, " + cfg.chunkColorLeft + " 0%, " + cfg.chunkColorCenter + " 50%, " + cfg.chunkColorRight + " 100%)"
                : cfg.foregroundColor;
        if (root.__awpFill !== fillCss) {
            root.__awpFill = fillCss;
            root.style.setProperty("--awp-pb-fill", fillCss);
        }
        if (root.__awpFillSolid !== cfg.foregroundColor) {
            root.__awpFillSolid = cfg.foregroundColor;
            root.style.setProperty("--awp-pb-fill-solid", cfg.foregroundColor);
        }
        const rgb = hexToRgb(cfg.backgroundColor);
        const bgCss = "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", " + cfg.backgroundOpacity + ")";
        if (root.__awpBg !== bgCss) {
            root.__awpBg = bgCss;
            root.style.setProperty("--awp-pb-bg", bgCss);
        }
        let insideColor;
        let outsideColor;
        if (styleName !== "") {
            const styleText = isDarkTheme() ? cfg.textColorDark : cfg.textColorLight;
            insideColor = styleText;
            outsideColor = styleText;
        } else {
            insideColor = resolveInsideTextColor();
            outsideColor = resolveOutsideTextColor();
        }
        if (root.__awpTextIn !== insideColor) {
            root.__awpTextIn = insideColor;
            root.style.setProperty("--awp-pb-text-inside", insideColor);
        }
        if (root.__awpTextOut !== outsideColor) {
            root.__awpTextOut = outsideColor;
            root.style.setProperty("--awp-pb-text-outside", outsideColor);
        }
        const radiusCss = cfg.borderRadius + "px";
        if (root.__awpRadius !== radiusCss) {
            root.__awpRadius = radiusCss;
            root.style.setProperty("--awp-pb-radius", radiusCss);
        }
        if (!showBar) return;
        if (waiting) {
            const wtext = "Waiting...";
            if (textOutsideEl && textOutsideEl.__awpText !== wtext) {
                textOutsideEl.__awpText = wtext;
                textOutsideEl.textContent = wtext;
            }
            if (textInsideEl && textInsideEl.__awpText !== wtext) {
                textInsideEl.__awpText = wtext;
                textInsideEl.textContent = wtext;
            }
            if (trackEl) {
                if (trackEl.style.getPropertyValue("--awp-pb-pct") !== "0.0%") trackEl.style.setProperty("--awp-pb-pct", "0.0%");
                if (trackEl.__awpAria !== "waiting") {
                    trackEl.__awpAria = "waiting";
                    trackEl.setAttribute("aria-label", "Waiting for progress data. Click to open progress bar settings.");
                    trackEl.title = "Waiting... (click for progress bar settings, Shift+P)";
                }
            }
            return;
        }
        if (!base) return;
        const completed = isCongrats;
        let stats = base;
        if (completed) {
            stats = { done: base.max, max: base.max, remain: 0, fraction: 1, pct: 100, avgSec: base.avgSec, source: base.source };
        }
        const fraction = Math.min(1, Math.max(0, stats.fraction));
        const width = (fraction * 100).toFixed(1) + "%";
        if (trackEl && trackEl.style.getPropertyValue("--awp-pb-pct") !== width) {
            trackEl.style.setProperty("--awp-pb-pct", width);
        }
        const text = buildText(stats, completed);
        if (textOutsideEl && textOutsideEl.__awpText !== text) {
            textOutsideEl.__awpText = text;
            textOutsideEl.textContent = text;
        }
        if (textInsideEl && textInsideEl.__awpText !== text) {
            textInsideEl.__awpText = text;
            textInsideEl.textContent = text;
        }
        if (trackEl) {
            const pct = completed ? 100 : stats.pct;
            const aria = completed
                ? "Review round complete. Click to open progress bar settings."
                : "Review progress " + pct + "%, done " + stats.done + " / " + stats.max + ". Click to open progress bar settings.";
            if (trackEl.__awpAria !== aria) {
                trackEl.__awpAria = aria;
                trackEl.setAttribute("aria-label", aria);
                trackEl.title = "Done " + stats.done + " / " + stats.max + ". Click for progress bar settings (Shift+P).";
            }
        }
    }
    function openPanel() {
        if (disposed || panelEl) return;

        const panel = document.createElement("div");
        panel.className = "awp-pb-panel ui-window";
        panel.setAttribute(BAR_ATTR, PANEL_VALUE);
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "false");
        panel.setAttribute("aria-label", "Progress Bar settings (unofficial web port)");
        panel.setAttribute("tabindex", "-1");

        const refs = { updaters: [], summary: null, gradInputs: [], themeSelect: null, logStatus: null };

        const head = createEl("div", "awp-pb-panel-head");
        head.appendChild(createEl("span", "awp-pb-panel-title", "Progress Bar settings"));
        const closeBtn = createEl("button", "awp-pb-panel-close", "✕");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Close settings");
        closeBtn.title = "Close (Esc)";
        closeBtn.addEventListener("click", () => closePanel());
        head.appendChild(closeBtn);
        panel.appendChild(head);

        const tabsDef = [
            ["display", "1 Display"],
            ["look", "2 Look and Time"],
            ["calc", "3 Counting"],
            ["log", "Log"],
            ["links", "Links"],
        ];
        const tabBar = createEl("div", "awp-pb-tabs");
        const tabPanels = {};
        const tabButtons = [];
        for (let i = 0; i < tabsDef.length; i += 1) {
            const id = tabsDef[i][0];
            const btn = createEl("button", "awp-pb-tab", tabsDef[i][1]);
            btn.type = "button";
            btn.setAttribute("role", "tab");
            btn.addEventListener("click", () => showTab(id));
            tabBar.appendChild(btn);
            tabButtons.push({ id: id, btn: btn });
        }
        panel.appendChild(tabBar);

        const body = createEl("div", "awp-pb-panel-body");
        body.setAttribute("tabindex", "-1");
        for (let i = 0; i < tabsDef.length; i += 1) {
            const id = tabsDef[i][0];
            const tp = createEl("div", "awp-pb-tabpanel");
            tp.setAttribute("data-tab", id);
            tabPanels[id] = tp;
            body.appendChild(tp);
        }
        function showTab(id) {
            for (let i = 0; i < tabButtons.length; i += 1) {
                const item = tabButtons[i];
                const active = item.id === id;
                if (item.btn.classList) item.btn.classList.toggle("is-active", active);
                item.btn.setAttribute("aria-selected", active ? "true" : "false");
            }
            for (let i = 0; i < tabsDef.length; i += 1) {
                const key = tabsDef[i][0];
                const tp = tabPanels[key];
                if (tp && tp.style) tp.style.display = key === id ? "" : "none";
            }
        }
        showTab("display");

        const addSection = (tabId, title) => {
            const sec = createEl("div", "awp-pb-section");
            if (title) sec.appendChild(createEl("div", "awp-pb-section-title", title));
            const parent = tabPanels[tabId] || tabPanels.display;
            parent.appendChild(sec);
            return sec;
        };

        const addNote = (parent, text) => {
            const p = createEl("p", "awp-pb-note", text);
            parent.appendChild(p);
            return p;
        };

        const addCheck = (parent, labelText, key) => {
            const label = createEl("label", "awp-pb-check");
            const input = document.createElement("input");
            input.type = "checkbox";
            input.checked = !!cfg[key];
            input.addEventListener("change", () => {
                cfg[key] = input.checked;
                onConfigChanged();
            });
            label.appendChild(input);
            label.appendChild(createEl("span", "awp-pb-check-text", labelText));
            parent.appendChild(label);
            refs.updaters.push(() => { input.checked = !!cfg[key]; });
            return input;
        };

        const addColor = (parent, labelText, key, afterChange) => {
            const row = createEl("label", "awp-pb-row");
            row.appendChild(createEl("span", "awp-pb-row-label", labelText));
            const input = document.createElement("input");
            input.type = "color";
            input.value = normalizeHex(cfg[key], DEFAULT_CONFIG[key] || "#000000");
            input.addEventListener("input", () => {
                const value = normalizeHex(String(input.value || ""), "");
                if (!value) return;
                cfg[key] = value;
                if (afterChange) afterChange(value);
                onConfigChanged();
            });
            row.appendChild(input);
            parent.appendChild(row);
            refs.updaters.push(() => { input.value = normalizeHex(cfg[key], DEFAULT_CONFIG[key] || "#000000"); });
            return { input: input, row: row };
        };

        const addRange = (parent, labelText, key, min, max, step, display, toConfig, fromConfig) => {
            const row = createEl("label", "awp-pb-row");
            row.appendChild(createEl("span", "awp-pb-row-label", labelText));
            const wrap = createEl("span", "awp-pb-range-wrap");
            const input = document.createElement("input");
            input.type = "range";
            input.min = String(min);
            input.max = String(max);
            input.step = String(step);
            const out = createEl("span", "awp-pb-range-value");
            const read = () => (fromConfig ? fromConfig(cfg[key]) : Number(cfg[key]));
            const write = (value) => {
                input.value = String(value);
                out.textContent = display(value);
            };
            write(read());
            input.addEventListener("input", () => {
                const rawValue = Number(input.value);
                if (!Number.isFinite(rawValue)) return;
                cfg[key] = toConfig ? toConfig(rawValue) : rawValue;
                out.textContent = display(rawValue);
                onConfigChanged();
            });
            wrap.appendChild(input);
            wrap.appendChild(out);
            row.appendChild(wrap);
            parent.appendChild(row);
            refs.updaters.push(() => { write(read()); });
            return input;
        };

        const addNumber = (parent, labelText, key, min, max) => {
            const row = createEl("label", "awp-pb-row");
            row.appendChild(createEl("span", "awp-pb-row-label", labelText));
            const input = document.createElement("input");
            input.type = "number";
            input.min = String(min);
            input.max = String(max);
            input.step = "1";
            input.value = String(cfg[key]);
            input.addEventListener("change", () => {
                let value = Math.round(clampNumber(Number(input.value), min, max, cfg[key]));
                if (key === "secMaxPerCard" && value < cfg.secMinPerCard) value = cfg.secMinPerCard;
                if (key === "secMinPerCard" && value > cfg.secMaxPerCard) value = cfg.secMaxPerCard;
                cfg[key] = value;
                onConfigChanged();
                for (let i = 0; i < refs.updaters.length; i += 1) refs.updaters[i]();
            });
            row.appendChild(input);
            parent.appendChild(row);
            refs.updaters.push(() => { input.value = String(cfg[key]); });
            return input;
        };

        const addSelect = (parent, labelText, key, options, onChange) => {
            const row = createEl("label", "awp-pb-row");
            row.appendChild(createEl("span", "awp-pb-row-label", labelText));
            const select = document.createElement("select");
            for (let i = 0; i < options.length; i += 1) {
                const opt = document.createElement("option");
                opt.value = options[i][0];
                opt.textContent = options[i][1];
                select.appendChild(opt);
            }
            select.value = cfg[key];
            select.addEventListener("change", () => {
                cfg[key] = select.value;
                if (onChange) onChange(select.value);
                onConfigChanged();
            });
            row.appendChild(select);
            parent.appendChild(row);
            refs.updaters.push(() => { select.value = cfg[key]; });
            return select;
        };

        const addChoice = (parent, titleText, key, options) => {
            const group = createEl("div", "awp-pb-choice-group");
            group.appendChild(createEl("div", "awp-pb-choice-title", titleText));
            const items = [];
            const update = () => {
                for (let i = 0; i < items.length; i += 1) items[i].input.checked = cfg[key] === items[i].value;
            };
            for (let i = 0; i < options.length; i += 1) {
                const value = options[i][0];
                const label = createEl("label", "awp-pb-choice");
                const input = document.createElement("input");
                input.type = "radio";
                input.name = "awp-pb-" + key;
                input.value = value;
                input.addEventListener("change", () => {
                    if (!input.checked) return;
                    cfg[key] = value;
                    onConfigChanged();
                });
                label.appendChild(input);
                const textWrap = createEl("span", "awp-pb-choice-text");
                textWrap.appendChild(createEl("span", "awp-pb-choice-label", options[i][1]));
                if (options[i][2]) textWrap.appendChild(createEl("span", "awp-pb-choice-desc", options[i][2]));
                label.appendChild(textWrap);
                group.appendChild(label);
                items.push({ value: value, input: input });
            }
            update();
            refs.updaters.push(update);
            parent.appendChild(group);
        };

        const markCustomTheme = () => {
            cfg.gradientTheme = "custom";
            if (refs.themeSelect) refs.themeSelect.value = "custom";
        };

        // Tab 1: display + colors/gradient
        const secDisplay = addSection("display", "Display and position");
        addCheck(secDisplay, "Show progress bar (when hidden, use the gear or the main-window button to open settings)", "visible");
        const posRow = createEl("div", "awp-pb-row");
        posRow.appendChild(createEl("span", "awp-pb-row-label", "Position"));
        const seg = createEl("div", "awp-pb-seg");
        const posButtons = [];
        const syncSeg = () => {
            for (let i = 0; i < posButtons.length; i += 1) {
                const item = posButtons[i];
                const active = cfg.position === item.value;
                if (item.btn.classList) item.btn.classList.toggle("is-active", active);
                item.btn.setAttribute("aria-pressed", active ? "true" : "false");
            }
        };
        [["top", "Top"], ["bottom", "Bottom"]].forEach((pair) => {
            const btn = createEl("button", "awp-pb-seg-btn", pair[1]);
            btn.type = "button";
            btn.addEventListener("click", () => {
                cfg.position = pair[0];
                onConfigChanged();
                syncSeg();
            });
            seg.appendChild(btn);
            posButtons.push({ value: pair[0], btn: btn });
        });
        posRow.appendChild(seg);
        secDisplay.appendChild(posRow);
        refs.updaters.push(syncSeg);
        syncSeg();
        addCheck(secDisplay, "Card count (done / total)", "showNumber");
        addCheck(secDisplay, "Percent", "showPercent");
        addCheck(secDisplay, "Cards left", "showLeftCards");
        addCheck(secDisplay, "Estimated time left", "showLeftTime");
        const secColors = addSection("display", "Look: colors and gradient");
        addColor(secColors, "Bar color", "foregroundColor");
        addCheck(secColors, "Use gradient", "useGradation");
        const themeOptions = [["custom", "Custom"]];
        for (let i = 0; i < THEME_NAMES.length; i += 1) themeOptions.push([THEME_NAMES[i], THEME_NAMES[i]]);
        const themeSelect = addSelect(secColors, "Gradient theme", "gradientTheme", themeOptions, (value) => {
            if (value === "custom") return;
            const t = GRADIENT_THEMES[value];
            if (!t) return;
            cfg.chunkColorLeft = t.left;
            cfg.chunkColorCenter = t.center;
            cfg.chunkColorRight = t.right;
            for (let i = 0; i < refs.updaters.length; i += 1) refs.updaters[i]();
        });
        refs.themeSelect = themeSelect;
        const gradLeft = addColor(secColors, "Gradient left", "chunkColorLeft", markCustomTheme);
        const gradCenter = addColor(secColors, "Gradient center", "chunkColorCenter", markCustomTheme);
        const gradRight = addColor(secColors, "Gradient right", "chunkColorRight", markCustomTheme);
        refs.gradInputs = [gradLeft.input, gradCenter.input, gradRight.input];
        addColor(secColors, "Background color", "backgroundColor");
        addRange(secColors, "Background opacity", "backgroundOpacity", 0, 100, 1, (v) => v + "%", (v) => v / 100, (v) => Math.round(v * 100));
        addColor(secColors, "Text color on light background", "textColorLight");
        addColor(secColors, "Text color on dark background", "textColorDark");
        addNote(secColors, "Text color is picked automatically from the two colors above based on the brightness of the bar fill and background; with a nearly transparent background it follows the page light/dark theme (matches the original Text Color Light/Dark and custom paint).");

        // Tab 2: time + shape + native style approximation
        const secTime = addSection("look", "Time estimate (Time Left)");
        addNumber(secTime, "Min seconds per card", "secMinPerCard", 1, 300);
        addNumber(secTime, "Max seconds per card", "secMaxPerCard", 1, 300);
        addNumber(secTime, "Average days to consider (days_to_consider)", "daysToConsider", 1, 60);
        addNote(secTime, "With the Anki core available, time left = remaining (with weights) x average seconds per card over the last N days (read-only SQL on revlog first, falling back to StatsService.Graphs, then the session average), clamped to the min/max above.");
        const secShape = addSection("look", "Shape and style");
        addRange(secShape, "Border radius", "borderRadius", 0, 9, 1, (v) => v + "px", null, null);
        addRange(secShape, "Thickness (bar height)", "thickness", 4, 50, 1, (v) => v + "px", null, null);
        addRange(secShape, "Overall opacity", "opacity", 30, 100, 1, (v) => v + "%", (v) => v / 100, (v) => Math.round(v * 100));
        addCheck(secShape, "Invert progress (fill right to left)", "invertTF");
        addSelect(secShape, "Native-style bar (style_name, approximated)", "styleName", [
            ["", "Default (custom drawn)"],
            ["Fusion", "Fusion"],
            ["Windows", "Windows"],
            ["WindowsVista", "WindowsVista"],
            ["macOS", "macOS"],
        ]);
        addNote(secShape, "The original combo box offers Default plus built-in system style names (platform dependent); browsers cannot use system widgets, so this uses approximate CSS for the Fusion / Windows / WindowsVista / macOS looks. Like the original, non-Default styles ignore the custom gradient, inside/outside text colors and border radius, and follow the light/dark theme for text.");

        // Tab 3: calculation modes + remaining cards
        const secType = addSection("calc", "Counting method (Calculation Method)");
        addChoice(secType, "Calculation method", "progressbarType", [
            ["type_A", "V1: Each deck (resets on restart)", "Accumulates remaining cards per deck; reloading the page acts as a restart and resets the totals. The deck browser shows all decks; the overview and reviewer show the current deck."],
            ["type_B", "V2: All decks (kept after restart)", "Reviewed today (from the review log) + remaining cards across all decks; preserved across reloads."],
            ["type_V3", "V3: Each deck (latest)", "Reviewed today in this deck (from the review log) + remaining cards in this deck; the deck browser uses all decks."],
            ["type_V3_all_deck", "V3: All decks (latest)", "Reviewed today across all decks (from the review log) + remaining cards across all decks."],
        ]);
        addNote(secType, "V1/V2 deck totals live in page memory (reloading acts like restarting Anki); V2/V3 reviewed-today counts come from the core review log (read-only SQL on revlog first, Graphs fallback) and survive reloads. Without the core, the bar falls back to page DOM counts and in-page accumulation.");
        const secRemain = addSection("calc", "Remaining cards and weights (Remaining Cards)");
        addCheck(secRemain, "Include review cards", "includeReview");
        addNumber(secRemain, "Review weight", "weightReview", 1, 20);
        addCheck(secRemain, "Include learning cards", "includeLearn");
        addNumber(secRemain, "Learn weight", "weightLearn", 1, 20);
        addCheck(secRemain, "Include new cards", "includeNew");
        addNumber(secRemain, "New-card weight (original default 2)", "weightNew", 1, 20);
        addCheck(secRemain, "Include new cards after all reviews are complete", "includeNewAfterRevs");
        addNote(secRemain, "Matches the original Remaining Cards include flags and weights; V1/V2 test the raw review remain count for new cards, while V3 uses the review remain after the include-review filter (same as the original).");

        // Tab 4: log / about / credits
        const secLog = addSection("log", "Status and data sources");
        const summaryEl = createEl("div", "awp-pb-summary", "");
        refs.summary = summaryEl;
        tabPanels.log.appendChild(summaryEl);
        const logStatusEl = createEl("div", "awp-pb-log-status", "");
        refs.logStatus = logStatusEl;
        tabPanels.log.appendChild(logStatusEl);
        const secNotes = addSection("log", "Notes and limitations");
        addNote(secNotes, "Unofficial web port - not affiliated with Anki or the original authors. Features and options are modeled on the original Progress Bar for Anki (Shige fork).");
        addNote(secNotes, "Progress bar locations: main-window deck browser, deck overview and reviewer (matching the original main-window docked bar); statistics, browse, add and deck-options windows do not show it.");
        addNote(secNotes, "Counting source: with the Anki core available, deck counts come from DecksService.DeckTree / GetCurrentDeck; reviewed-today and average-time values prefer read-only SELECT queries on revlog via AnkidroidService.RunDbCommand (same SQL semantics as the original Time Left), falling back to StatsService.Graphs, then page DOM counts and in-page accumulation.");
        addNote(secNotes, "Waiting...: shown while data is loading, resetting or switching profiles, when the core is unavailable, or during a manual refresh (the original busy state during resetRequired/initialization); it returns to normal once data is ready.");
        addNote(secNotes, "Undo/redo: listens to host undo:done / redo:done events (scope app/review). Undoing an answer pops the latest answer batch, as in the original on_undo_done, and rolls back V1/V2 deck totals and the no-core session done count (weight-aware, never below 0), then refreshes deck counts; V2/V3 reviewed-today counts come from revlog and correct themselves on refresh after undo/redo; other operations and redo trigger at least a refresh. Limitations: answers made before the plugin loaded have no history to roll back; history clears across reloads (matching done_history reset on restart); undoing a non-answer operation refreshes without rolling back.");
        addNote(secNotes, "Limitations: native progress-bar styles (style_name) are approximated with CSS in the browser; desktop rating/update popups are not shown automatically (to avoid nagging) and their links and changelog live in this panel; the original addons tab fetches a remote page, while this plugin never makes automatic network requests and only opens external links when a button is clicked; the bar does not check for updates online.");
        const secChangelog = addSection("log", "Log / changelog / credits");
        addNote(secChangelog, "Original Progress Bar changelog (summary): 2024-01-13 first release (Anki 23+ fix); 2024-04-05 improved settings window; 2024-07-07 click bar to open settings, hide bar; 2024-08-14 bottom bar and addons tab; 2024-11-11 3-color gradient and estimated time left; 2026-04-17 cards-left text, undo support, V3 bar, inverted progress, automatic text color, weights and time limits.");
        addNote(secChangelog, "Original authors and credits: nest0r/Ja-Dark? (2017), SebastienGllmt (2017), Glutanimate (2017-2018), liuzikai (2018-2020), BluMist (2022), Shigeyuki (2024-2026); original license GNU AGPLv3 or later. This file is an independent single-file browser plugin, not affiliated with those authors or Anki.");
        addNote(secChangelog, "Web port updates: v3 added docked bars on the deck browser and overview, the Waiting... state, exact read-only SQL stats, style_name approximations, tabbed settings (Display / Look and Time / Counting / Log / Links) and original link buttons; v4 adapted host undo:done / redo:done to restore the original on_undo_done rollback.");

        // Tab 5: links (external only on user click)
        const secLinks = addSection("links", "Buttons / tabs from the original settings window");
        const addLinkButton = (parent, label, url) => {
            const btn = createEl("button", "awp-pb-btn awp-pb-link-btn", label);
            btn.type = "button";
            btn.title = url;
            btn.addEventListener("click", () => {
                try {
                    if (typeof window.open === "function") window.open(url, "_blank", "noopener,noreferrer");
                    else notifyHost("Unable to open link: " + url, "error");
                } catch (err) {
                    notifyHost("Unable to open link: " + url, "error");
                }
            });
            parent.appendChild(btn);
            return btn;
        };
        const linksWrap = createEl("div", "awp-pb-links");
        secLinks.appendChild(linksWrap);
        addLinkButton(linksWrap, "Rate this add-on (review the original on AnkiWeb)", "https://ankiweb.net/shared/review/1708250053");
        addLinkButton(linksWrap, "Become a Patreon (support original author Shigeyuki)", "https://www.patreon.com/Shigeyuki");
        addLinkButton(linksWrap, "Report (original issue tracker page)", "https://shigeyukey.github.io/shige-addons-wiki/progress-bar.html#report");
        addLinkButton(linksWrap, "Shige Add-ons (original addons tab content)", "https://shigeyukey.github.io/shige-addons-wiki/");
        addNote(secLinks, "These buttons mirror RateThis / Become a Patreon / Report and the addons tab from the original settings window. The original addons tab fetches remote HTML and may show rating/update popups on startup; this plugin makes no automatic network requests or popups and only opens the link in a new browser tab when a button is clicked.");

        const actions = createEl("div", "awp-pb-actions");
        const resetSessionBtn = createEl("button", "awp-pb-btn", "Reset session stats");
        resetSessionBtn.type = "button";
        resetSessionBtn.addEventListener("click", () => {
            const reviewer = getReviewer();
            newSession(reviewer);
            deckState.clear();
            doneHistory = [];
            undoneBatches = [];
            deckStateResetPending = true;
            rpc.lastStart = 0;
            rpc.lastEnd = 0;
            rpc.lastAnswerAt = 0;
            markRpcDirty();
            requestRpcRefresh(0);
            scheduleSync();
            updatePanelSummary();
            notifyHost("Session stats reset", "success");
        });
        const resetDecksBtn = createEl("button", "awp-pb-btn", "Reset deck totals");
        resetDecksBtn.type = "button";
        resetDecksBtn.addEventListener("click", () => {
            deckState.clear();
            doneHistory = [];
            undoneBatches = [];
            deckStateResetPending = true;
            rpc.lastStart = 0;
            rpc.lastEnd = 0;
            markRpcDirty();
            requestRpcRefresh(0);
            scheduleSync();
            updatePanelSummary();
            notifyHost("Deck totals reset", "success");
        });
        const refreshBtn = createEl("button", "awp-pb-btn", "Refresh progress data");
        refreshBtn.type = "button";
        refreshBtn.addEventListener("click", () => {
            if (!rpcAvailable()) {
                notifyHost("Anki core not detected: using page counts / session stats", "info");
                scheduleSync();
                return;
            }
            rpcData.sqlFailAt = 0;
            rpc.failCount = 0;
            setWaitingRefresh(true);
            markRpcDirty();
            rpc.lastStart = 0;
            rpc.lastEnd = 0;
            rpc.lastAnswerAt = 0;
            requestRpcRefresh(0);
            scheduleSync();
            notifyHost("Refreshing progress data", "info");
        });
        const resetConfigBtn = createEl("button", "awp-pb-btn", "Restore defaults");
        resetConfigBtn.type = "button";
        resetConfigBtn.addEventListener("click", () => {
            cfg = { ...DEFAULT_CONFIG };
            saveConfig(cfg);
            lastProgressKey = progressConfigKey();
            deckStateResetPending = true;
            markRpcDirty();
            rpcData.sqlFailAt = 0;
            rpc.lastStart = 0;
            rpc.lastEnd = 0;
            for (let i = 0; i < refs.updaters.length; i += 1) refs.updaters[i]();
            updatePanelDependent(refs);
            scheduleSync();
            notifyHost("Defaults restored", "info");
        });
        actions.appendChild(resetSessionBtn);
        actions.appendChild(resetDecksBtn);
        actions.appendChild(refreshBtn);
        actions.appendChild(resetConfigBtn);
        body.appendChild(actions);

        panel.appendChild(body);
        panel.appendChild(createEl("div", "awp-pb-panel-foot", "Unofficial web port - not affiliated with Anki | Click the bar or gear to open this panel; Shift+P toggles it"));

        panel.addEventListener("mousedown", (e) => {
            const target = e.target;
            if (target && typeof target.closest === "function" && target.closest("input, select, button, textarea, a, summary, label")) return;
            if (target === body) return;
            e.preventDefault();
            try {
                panel.focus({ preventScroll: true });
            } catch (err) {
                /* ignore */
            }
        });
        panel.addEventListener("keydown", (e) => { e.stopPropagation(); });
        panel.addEventListener("contextmenu", (e) => { e.stopPropagation(); });

        panelRefs = refs;
        panelEl = panel;
        document.body.appendChild(panel);
        positionPanel();
        updatePanelSummary();
        updatePanelDependent(refs);
        try {
            panel.focus({ preventScroll: true });
        } catch (err) {
            /* ignore */
        }
    }

    function closePanel() {
        if (panelEl && panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
        panelEl = null;
        panelRefs = null;
    }

    function updatePanelDependent(refsArg) {
        const refs = refsArg || panelRefs;
        if (!refs) return;
        const gradInputs = refs.gradInputs || [];
        for (let i = 0; i < gradInputs.length; i += 1) {
            const input = gradInputs[i];
            if (!input) continue;
            input.disabled = !cfg.useGradation;
            input.style.opacity = cfg.useGradation ? "" : "0.45";
        }
        if (refs.themeSelect) refs.themeSelect.disabled = !cfg.useGradation;
    }

    function positionPanel() {
        if (!panelEl) return;
        const vh = window.innerHeight || 768;
        panelEl.style.right = "12px";
        panelEl.style.left = "auto";
        let top = 12;
        let bottom = 12;
        let anchored = false;
        const root = rootEl;
        if (root && root.isConnected) {
            const rect = root.getBoundingClientRect();
            if (rect.height > 0) {
                anchored = true;
                if (cfg.position === "bottom") bottom = Math.max(12, Math.round(vh - rect.top + 8));
                else top = Math.max(12, Math.round(rect.bottom + 8));
            } else {
                top = 34;
            }
        } else {
            top = 44;
        }
        const useBottom = anchored && cfg.position === "bottom";
        if (useBottom) {
            panelEl.style.top = "auto";
            panelEl.style.bottom = bottom + "px";
        } else {
            panelEl.style.top = top + "px";
            panelEl.style.bottom = "auto";
        }
        const available = useBottom ? vh - bottom - 12 : vh - top - 12;
        const maxHeight = Math.max(180, Math.min(Math.round(vh * 0.85), available));
        panelEl.style.maxHeight = maxHeight + "px";
    }

    function reviewedSourceLabel(view) {
        const mode = cfg.progressbarType;
        const each = view === "overview" || view === "review";
        let src = "";
        if (mode === "type_B" || mode === "type_V3_all_deck" || (mode === "type_V3" && !each)) src = rpcData.todayAllSource;
        else if (mode === "type_V3") src = rpcData.todayDeckSource;
        if (mode === "type_A") return "Not needed (V1 uses deck remaining totals)";
        if (src === "sql") return "Read-only SQL on revlog (AnkidroidService.RunDbCommand)";
        if (src === "graphs") return "StatsService.Graphs (fallback)";
        return "In-page accumulation / session estimate (fallback)";
    }

    function avgSourceLabel() {
        if (rpcData.avgSource === "sql") return "Read-only SQL on revlog (AnkidroidService.RunDbCommand)";
        if (rpcData.avgSource === "graphs") return "StatsService.Graphs (fallback)";
        return "Session average time / minimum estimate";
    }

    function updatePanelLog() {
        if (!panelEl || !panelRefs || !panelRefs.logStatus) return;
        const NL = String.fromCharCode(10);
        const view = getCurrentView();
        const snap = view ? getActiveSnapshot(view) : null;
        const lines = [];
        lines.push("Status / data sources");
        lines.push("View: " + (view === "decks" ? "Deck browser" : view === "overview" ? "Deck overview" : view === "review" ? "Reviewer" : "None"));
        lines.push("Counting: " + modeLabel() + " (" + cfg.progressbarType + ")");
        lines.push("Anki core: " + (rpcAvailable() ? "available" : "unavailable (api.anki is null; using DOM / session fallback)"));
        lines.push("Deck count source: " + (snap ? (snap.source === "rpc" ? "DecksService.DeckTree + GetCurrentDeck" : "Page DOM counts (fallback)") : "No data yet" + (isWaitingNow() ? " (Waiting...)" : "")));
        lines.push("Reviewed-today source: " + reviewedSourceLabel(view));
        lines.push("Average-time source: " + avgSourceLabel());
        lines.push("Read-only SQL: " + (rpcData.sqlAvailable === true ? "available (AnkidroidService.RunDbCommand)" : rpcData.sqlAvailable === false ? "unavailable; fell back to Graphs (retry in 30s)" : "not tried yet"));
        if (rpcData.avgSec !== null) {
            lines.push("Cached average time: " + Math.round(rpcData.avgSec * 10) / 10 + " s/card (" + cfg.daysToConsider + " days, clamped to " + cfg.secMinPerCard + "-" + cfg.secMaxPerCard + " s)");
        }
        if (rpcData.lastError) lines.push("Last error/fallback: " + rpcData.lastError);
        const base = view ? computeBaseStats(view) : null;
        if (base) lines.push("Stats: done " + base.done + " / total " + base.max + ", left " + base.remain + ", avg " + Math.round(base.avgSec * 10) / 10 + " s/card, source " + base.source);
        const text = lines.join(NL);
        if (panelRefs.logStatus.__awpText !== text) {
            panelRefs.logStatus.__awpText = text;
            panelRefs.logStatus.textContent = text;
        }
    }

    function updatePanelSummary() {
        if (!panelEl || !panelRefs || !panelRefs.summary) return;
        let text;
        const view = getCurrentView();
        const base = view ? computeBaseStats(view) : null;
        if (!view) {
            text = "Not on the deck browser, overview or reviewer: the bar lives in the main window, and settings apply immediately.";
        } else if (isWaitingNow() || ((view === "decks" || view === "overview") && !base)) {
            text = "Waiting... (waiting for / refreshing progress data)";
        } else if (!base) {
            text = "No progress data yet: waiting for cards or decks to load, or for the Anki core.";
        } else {
            const avg = Math.round(base.avgSec * 10) / 10;
            const src = base.source === "rpc" ? "Anki core (" + modeLabel() + ")" : base.source === "dom" ? "Page DOM counts (core data not ready/unavailable; fallback)" : "Current session (core unavailable or not ready; fallback)";
            const pct = Math.round(base.fraction * 100);
            text = "Current progress: " + formatNumber(base.done) + " / " + formatNumber(base.max) + " (" + pct + "%), left " + formatNumber(base.remain) + ", avg " + avg + " s/card. Source: " + src + ".";
            if (view === "review") {
                const reviewer = getReviewer();
                if (reviewer && reviewer.getAttribute("data-phase") === "congrats") text += " Round complete.";
            }
        }
        if (!rpcAvailable()) text += " Anki core not detected: using page counts / session estimate.";
        if (panelRefs.summary.__awpText !== text) {
            panelRefs.summary.__awpText = text;
            panelRefs.summary.textContent = text;
        }
        updatePanelLog();
    }

    function onConfigChanged() {
        cfg = sanitizeConfig(cfg);
        saveConfig(cfg);
        const key = progressConfigKey();
        if (key !== lastProgressKey) {
            lastProgressKey = key;
            deckStateResetPending = true;
            markRpcDirty();
            rpc.lastStart = 0;
            rpc.lastEnd = 0;
        }
        updatePanelDependent();
        scheduleSync();
    }

    // Localized operation names are built from code points so the source stays ASCII/Latin.
    const OP_ANSWER_PATTERNS = [
        String.fromCharCode(0x56de, 0x7b54),
        String.fromCharCode(0x30ab, 0x30fc, 0x30c9, 0x3078, 0x306e, 0x56de, 0x7b54),
        "answer card",
        "answer-card",
        "answer_card",
        "answercard",
        "answer",
        "répond",
        "antwort",
        "responder",
        "respond",
        "risposta",
        "resposta",
        "ответ",
        "cevap",
        "odpov",
    ];
    const OP_KO_CARD = String.fromCharCode(0xce74, 0xb4dc);
    const OP_KO_REPLY = String.fromCharCode(0xb2f5, 0xbcc0);
    const OP_NONANSWER_PATTERNS = [
        "edit",
        String.fromCharCode(0x7f16, 0x8f91),
        "delete",
        String.fromCharCode(0x5220, 0x9664),
        "remove",
        String.fromCharCode(0x79fb, 0x9664),
        "note",
        String.fromCharCode(0x7b14, 0x8bb0),
        "deck",
        String.fromCharCode(0x724c, 0x7ec4),
        "option",
        String.fromCharCode(0x9009, 0x9879),
        "config",
        String.fromCharCode(0x914d, 0x7f6e),
        "suspend",
        String.fromCharCode(0x6682, 0x505c),
        "bury",
        String.fromCharCode(0x6401, 0x7f6e),
        "flag",
        String.fromCharCode(0x6807, 0x8bb0),
        "tag",
        String.fromCharCode(0x6807, 0x7b7e),
        "import",
        String.fromCharCode(0x5bfc, 0x5165),
        "export",
        String.fromCharCode(0x5bfc, 0x51fa),
        "rename",
        String.fromCharCode(0x91cd, 0x547d, 0x540d),
        "add",
        String.fromCharCode(0x6dfb, 0x52a0),
        "create",
        String.fromCharCode(0x521b, 0x5efa),
        "reset",
        String.fromCharCode(0x91cd, 0x7f6e),
        "undo",
        String.fromCharCode(0x64a4, 0x9500),
        "redo",
        String.fromCharCode(0x91cd, 0x505a),
        "set due",
        String.fromCharCode(0x4fee, 0x6539, 0x5230, 0x671f),
        "forget",
        String.fromCharCode(0x5fd8, 0x8bb0),
    ];

    function isAnswerOperation(operation) {
        const op = String(operation || "");
        if (!op) return false;
        if (op.indexOf(OP_KO_CARD) >= 0 && op.indexOf(OP_KO_REPLY) >= 0) return true;
        const lower = op.toLowerCase();
        for (let i = 0; i < OP_ANSWER_PATTERNS.length; i += 1) {
            const k = OP_ANSWER_PATTERNS[i];
            if (op.indexOf(k) >= 0 || lower.indexOf(k.toLowerCase()) >= 0) return true;
        }
        return false;
    }

    function looksNonAnswerOperation(operation) {
        const lower = String(operation || "").toLowerCase();
        if (!lower) return false;
        for (let i = 0; i < OP_NONANSWER_PATTERNS.length; i += 1) {
            const k = OP_NONANSWER_PATTERNS[i];
            if (lower.indexOf(k.toLowerCase()) >= 0) return true;
        }
        return false;
    }

    function shouldRollbackUndo(scope, operation) {
        if (isAnswerOperation(operation)) return true;
        if (scope !== "review") return false;
        if (!operation) return true;
        return !looksNonAnswerOperation(operation);
    }

    function rollbackDeckHistory() {
        if (doneHistory.length === 0) return false;
        const batch = doneHistory.pop();
        undoneBatches.push(batch);
        if (undoneBatches.length > 100) undoneBatches.shift();
        for (let i = 0; i < batch.length; i += 1) {
            const item = batch[i];
            const id = item && typeof item === "object" ? item.id : item;
            const delta = item && typeof item === "object" && typeof item.delta === "number" ? item.delta : 1;
            const st = deckState.get(id);
            if (!st) continue;
            deckState.set(id, { total: st.total, done: Math.max(0, st.done - delta) });
        }
        return true;
    }

    function rollbackSessionAnswer() {
        if (!session.answerLog || session.answerLog.length === 0) return false;
        const rec = session.answerLog.pop();
        if (session.undoneAnswers) {
            session.undoneAnswers.push(rec);
            if (session.undoneAnswers.length > 100) session.undoneAnswers.shift();
        }
        if (rec.added) session.doneMap.delete(rec.key);
        if (rec.counted) {
            session.attempts = Math.max(0, session.attempts - 1);
            session.totalMs = Math.max(0, session.totalMs - (rec.durationMs || 0));
        }
        if (session.currentCard && session.currentCard.key === rec.key) {
            session.currentCard.answered = false;
            session.currentCard.attemptCounted = false;
            session.currentCard.attemptStart = nowMs();
        }
        return true;
    }

    function redoSessionAnswer() {
        if (!session.undoneAnswers || session.undoneAnswers.length === 0) return false;
        const rec = session.undoneAnswers.pop();
        if (rec.added) session.doneMap.set(rec.key, { type: rec.type || "unknown" });
        if (rec.counted) {
            session.attempts += 1;
            session.totalMs += rec.durationMs || 0;
        }
        if (session.answerLog) {
            session.answerLog.push(rec);
            if (session.answerLog.length > 200) session.answerLog.shift();
        }
        return true;
    }

    function onUndoDone(payload) {
        if (disposed) return;
        const obj = payload && typeof payload === "object" ? payload : {};
        const scope = obj.scope ? String(obj.scope) : "";
        const operation = obj.operation !== null && obj.operation !== undefined ? String(obj.operation) : "";
        if (obj.direction && String(obj.direction) !== "undo") {
            onRedoDone(payload);
            return;
        }
        if (shouldRollbackUndo(scope, operation)) {
            rollbackDeckHistory();
            rollbackSessionAnswer();
        }
        rpc.lastAnswerAt = 0;
        rpc.lastStart = 0;
        rpc.lastEnd = 0;
        markRpcDirty();
        if (rpcAvailable()) requestRpcRefresh(0);
        scheduleSync();
    }

    function onRedoDone(payload) {
        if (disposed) return;
        const obj = payload && typeof payload === "object" ? payload : {};
        const scope = obj.scope ? String(obj.scope) : "";
        const operation = obj.operation !== null && obj.operation !== undefined ? String(obj.operation) : "";
        const answerLike = isAnswerOperation(operation) || (scope === "review" && (!operation || !looksNonAnswerOperation(operation)));
        if (answerLike) {
            redoSessionAnswer();
            undoneBatches = [];
        }
        rpc.lastAnswerAt = 0;
        rpc.lastStart = 0;
        rpc.lastEnd = 0;
        markRpcDirty();
        if (rpcAvailable()) requestRpcRefresh(0);
        scheduleSync();
    }

    function sync() {
        if (disposed) return;
        try {
            ensureMainEntry();
            const view = getCurrentView();
            if (view !== lastView) {
                lastView = view;
                markRpcDirty();
                deckStateResetPending = true;
                rpc.lastStart = 0;
                rpc.lastEnd = 0;
                rpc.lastAnswerAt = 0;
            }
            const reviewer = getReviewer();
            if (view === "review" && reviewer) {
                if (session.reviewerEl !== reviewer) newSession(reviewer);
                const phase = reviewer.getAttribute("data-phase") || "";
                if ((phase === "question" || phase === "answer") && session.completed) newSession(reviewer);
                if (phase === "congrats" && session.initialized) session.completed = true;
                attachRoot(reviewer);
                if (panelEl && hasOtherLayerOpen()) closePanel();
                const raw = phase === "question" ? readCounts(reviewer) : null;
                if (phase === "question" && raw) session.lastRaw = raw;
                if ((phase === "question" || phase === "answer") && !session.initialized) {
                    const initial = phase === "question" ? raw : session.lastRaw;
                    if (initial) initSession(initial);
                }
                syncCurrentCard(reviewer, phase);
                session.phase = phase;
                if (rpc.ok && rpcData.deckTreeReady && deckStateResetPending) {
                    applyDeckState(rpcData.deckCounts, true);
                    deckStateResetPending = false;
                }
            } else {
                if (session.reviewerEl) newSession(null);
                const dockContainer = (view === "decks" || view === "overview") ? getDockContainer(view) : null;
                if (dockContainer && cfg.visible) {
                    attachDock(dockContainer);
                } else if (rootEl && rootEl.parentNode) {
                    detachRoot();
                }
                if (panelEl && hasOtherLayerOpen()) closePanel();
                const snapDock = dockContainer && cfg.visible ? getActiveSnapshot(view) : null;
                if (snapDock && !rpc.waitingProfile) {
                    if (snapDock.source === "dom") {
                        if (deckStateResetPending) {
                            applyDeckState(snapDock.deckCounts, true);
                            deckStateResetPending = false;
                        } else {
                            applyDeckState(snapDock.deckCounts, false);
                        }
                    } else if (deckStateResetPending && rpc.ok && rpcData.deckTreeReady) {
                        applyDeckState(snapDock.deckCounts, true);
                        deckStateResetPending = false;
                    }
                }
                session.phase = view;
            }
            render(view, reviewer);
            maybeRefreshRpc(view);
            if (panelEl) {
                positionPanel();
                updatePanelSummary();
            }
        } catch (err) {
            if (!disposed && !warned && typeof console !== "undefined" && typeof console.warn === "function") {
                warned = true;
                console.warn("[progress-bar] sync failed:", err);
            }
        }
    }

    function onMutations(records) {
        if (disposed) return;
        let answered = false;
        if (records) {
            for (let i = 0; i < records.length; i += 1) {
                const rec = records[i];
                if (rec.type === "attributes" && rec.attributeName === "data-answering" && rec.oldValue !== "true") answered = true;
            }
        }
        if (answered) {
            try {
                markCurrentAnswered();
            } catch (err) {
                /* ignore */
            }
        }
        scheduleSync();
    }

    function onDocumentClickCapture(e) {
        if (disposed) return;
        const target = e.target;
        if (!target || typeof target.closest !== "function") return;
        if (!target.closest(`[data-testid^="review-rating-"]`)) return;
        const reviewer = getReviewer();
        if (!reviewer) return;
        if ((reviewer.getAttribute("data-phase") || "") !== "answer") return;
        if (reviewer.getAttribute("data-answering") === "true") return;
        markCurrentAnswered();
    }

    function onDocumentPointerDown(e) {
        if (disposed || !panelEl) return;
        const target = e.target;
        if (!target || typeof target.closest !== "function") return;
        if (target.closest(`[data-awp="${PANEL_VALUE}"]`)) return;
        if (target.closest(`[data-awp="${BAR_VALUE}"]`)) return;
        if (target.closest(`[data-awp="${ENTRY_VALUE}"]`)) return;
        closePanel();
    }

    function onWindowKeyDown(e) {
        if (disposed) return;
        if (e.defaultPrevented) return;
        const key = e.key;
        const isP = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (key === "P" || key === "p");
        const target = e.target;
        if (panelEl) {
            if (key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                closePanel();
                return;
            }
            if (isP) {
                e.preventDefault();
                e.stopPropagation();
                closePanel();
            }
            return;
        }
        if (!isP) return;
        if (isTypingTarget(target)) return;
        if (hasShortcutBlocker()) return;
        if (!getReviewer() && !document.querySelector(`[data-testid="main-window"]`)) return;
        e.preventDefault();
        e.stopPropagation();
        openPanel();
    }

    function onWindowResize() {
        scheduleSync();
    }

    function onHostEvent(payload) {
        if (disposed) return;
        const screen = payload && typeof payload === "object" ? payload.screen : null;
        if (screen && screen !== "main" && screen !== "review") closePanel();
        markRpcDirty();
        deckStateResetPending = true;
        rpc.lastStart = 0;
        rpc.lastEnd = 0;
        rpc.lastAnswerAt = 0;
        scheduleSync();
    }

    function onReviewerEvent(payload) {
        if (disposed) return;
        const side = payload && typeof payload === "object" ? payload.side : null;
        if (side !== "answer") markRpcDirty();
        scheduleSync();
    }

    function onProfileChanged() {
        if (disposed) return;
        const reviewer = getReviewer();
        newSession(reviewer);
        deckState.clear();
        doneHistory = [];
        undoneBatches = [];
        deckStateResetPending = true;
        resetRpcData();
        rpc.failCount = 0;
        setWaitingProfile(true);
        closePanel();
        rpc.lastStart = 0;
        rpc.lastEnd = 0;
        scheduleSync();
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        cancelScheduledSync();
        clearWaitingTimers();
        if (rpc.timer !== null) {
            try {
                window.clearTimeout(rpc.timer);
            } catch (err) {
                /* ignore */
            }
            rpc.timer = null;
        }
        try {
            if (observer) observer.disconnect();
        } catch (err) {
            /* ignore */
        }
        observer = null;
        try {
            if (resizeObserver) resizeObserver.disconnect();
        } catch (err) {
            /* ignore */
        }
        resizeObserver = null;
        resizeTarget = null;
        try { document.removeEventListener("click", onDocumentClickCapture, true); } catch (err) { /* ignore */ }
        try { document.removeEventListener("mousedown", onDocumentPointerDown, true); } catch (err) { /* ignore */ }
        try { window.removeEventListener("keydown", onWindowKeyDown, true); } catch (err) { /* ignore */ }
        try { window.removeEventListener("resize", onWindowResize); } catch (err) { /* ignore */ }
        try { document.removeEventListener("fullscreenchange", onWindowResize); } catch (err) { /* ignore */ }
        for (let i = 0; i < offs.length; i += 1) {
            try {
                if (typeof offs[i] === "function") offs[i]();
            } catch (err) {
                /* ignore */
            }
        }
        offs.length = 0;
        closePanel();
        try {
            const attributed = document.querySelectorAll(`[data-testid="reviewer"][data-awp-pb]`);
            for (let i = 0; i < attributed.length; i += 1) {
                attributed[i].removeAttribute("data-awp-pb");
                if (attributed[i].style) attributed[i].style.removeProperty("--awp-pb-h");
            }
        } catch (err) {
            /* ignore */
        }
        try {
            if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
        } catch (err) {
            /* ignore */
        }
        try {
            if (entryEl && entryEl.parentNode) entryEl.parentNode.removeChild(entryEl);
        } catch (err) {
            /* ignore */
        }
        rootEl = null;
        trackEl = null;
        fillEl = null;
        textOutsideEl = null;
        textInsideEl = null;
        gearEl = null;
        entryEl = null;
        try {
            if (typeof removeStyle === "function") removeStyle();
        } catch (err) {
            /* ignore */
        }
        removeStyle = null;
        try {
            if (fallbackStyleEl && fallbackStyleEl.parentNode) fallbackStyleEl.parentNode.removeChild(fallbackStyleEl);
        } catch (err) {
            /* ignore */
        }
        fallbackStyleEl = null;
        session = createSession();
        deckState = new Map();
        doneHistory = [];
        undoneBatches = [];
        lastView = "";
    }

    // Remove nodes left over from a previous load (hot reload / re-enable)
    try {
        const stale = document.querySelectorAll(`[data-awp="${BAR_VALUE}"], [data-awp="${PANEL_VALUE}"], [data-awp="${ENTRY_VALUE}"]`);
        for (let i = 0; i < stale.length; i += 1) {
            if (stale[i].parentNode) stale[i].parentNode.removeChild(stale[i]);
        }
    } catch (err) {
        /* ignore */
    }

    try {
        if (typeof api.addGlobalStyle === "function") removeStyle = api.addGlobalStyle(STYLE_TEXT);
    } catch (err) {
        removeStyle = null;
    }
    if (typeof removeStyle !== "function") {
        try {
            fallbackStyleEl = document.createElement("style");
            fallbackStyleEl.setAttribute(BAR_ATTR, "progress-bar-style");
            fallbackStyleEl.textContent = STYLE_TEXT;
            (document.head || document.documentElement).appendChild(fallbackStyleEl);
        } catch (err) {
            fallbackStyleEl = null;
        }
    }

    try {
        if (typeof window.MutationObserver === "function") {
            observer = new window.MutationObserver(onMutations);
            observer.observe(document.documentElement || document.body, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: ["data-phase", "data-answering", "data-theme", "data-view"],
                attributeOldValue: true,
            });
        }
    } catch (err) {
        observer = null;
    }
    try {
        if (typeof window.ResizeObserver === "function") {
            resizeObserver = new window.ResizeObserver(() => { scheduleSync(); });
        }
    } catch (err) {
        resizeObserver = null;
    }

    document.addEventListener("click", onDocumentClickCapture, true);
    document.addEventListener("mousedown", onDocumentPointerDown, true);
    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("resize", onWindowResize);
    document.addEventListener("fullscreenchange", onWindowResize);

    if (typeof api.on === "function") {
        try {
            offs.push(api.on("main:ready", onHostEvent));
            offs.push(api.on("screen:opened", onHostEvent));
            offs.push(api.on("reviewer:show-question", onReviewerEvent));
            offs.push(api.on("reviewer:show-answer", onReviewerEvent));
            offs.push(api.on("card:rendered", onReviewerEvent));
            offs.push(api.on("profile:changed", onProfileChanged));
            offs.push(api.on("undo:done", onUndoDone));
            offs.push(api.on("redo:done", onRedoDone));
        } catch (err) {
            /* ignore */
        }
    }

    if (typeof api.registerSettingsOpener === "function") {
        try {
            api.registerSettingsOpener(openPanel);
        } catch (err) {
            /* ignore */
        }
    }

    scheduleSync();
    return dispose;
}
