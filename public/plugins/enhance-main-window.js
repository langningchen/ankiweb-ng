/**
 * Enhance main window - unofficial web port
 *
 * Unofficial web port; not affiliated with Anki or the original desktop add-on authors.
 * Desktop original: Enhance main window (add-on 877182321, original author Arthur Milchior).
 * This is a single-file browser ES module plugin using only the public plugin API, RPC and DOM observation.
 * It makes no external network requests; settings live in localStorage key ankiweb-ng.plugin.enhance-main-window.
 * Every custom panel shows the visible "Unofficial web port - not affiliated with Anki" disclaimer.
 *
 * Round 2: full column catalog (all 34 desktop config columns plus derived columns), per-column header/color/overlay/
 * absolute/percent/subdeck settings, absolute/percent/both display modes, progress bars, flags, deck-name coloring,
 * deck option-group names, cap value, thousands separators, zero handling, deck modifier symbols and auto refresh.
 * Round 3: HTML5 drag reordering (settings panel + table headers, keeping up/down buttons), config JSON view/edit/
 * validate/copy/download/import (compatible with legacy web configs and the desktop config.json format), and exact
 * statistics ported from desktop tree.py/node.py via read-only AnkidroidService.RunDbCommand SELECT (including
 * learning-now countdown, learning-today split, subdeck=false, repeated, notes/marked/leech and more), with automatic
 * fallback to the RPC search/deck-tree path and a degradation notice when SQL is unavailable.
 * Round 4: deck-row drag reparenting is provided by the web host and does not conflict with this plugin (column drag
 * lives only in the settings panel and table headers); header/cell tooltips use a custom HTML multi-line overlay
 * (supporting <br> and common safe inline tags, viewport auto-positioning, hidden on mouse leave/scroll/click/blur/unload),
 */

export const manifest = {
    name: "Enhance main window",
    version: "4.0.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Enhance main window (877182321). Not affiliated with Anki or the original authors. " +
        "Adds all original statistics columns to the deck browser (today, review/learning/new by state, due/due tomorrow, undue, mature/young, notes/cards, marked, leech, reviewed/repeated today, repeated, flags, progress bars and more), " +
        "with per-column visibility and drag/button ordering, absolute/percent/both, subdeck scope, header/color/overlay, cap value, thousands separators, zero handling, deck-name coloring and modifier symbols, deck option-group name, auto refresh and JSON config edit/import/export; " +
        "read-only exact SQL statistics are preferred (automatically falling back to the RPC search plan when unavailable), custom multi-line HTML tooltips are included, " +
        "deck-row drag reparenting is provided by the web host while column order is adjusted here by drag or buttons, and settings stay local; " +
        "original desktop add-on: Enhance main window (877182321).",
};

const SLUG = "enhance-main-window";
const STORAGE_KEY = "ankiweb-ng.plugin." + SLUG;
const DISCLAIMER = "Unofficial web port - not affiliated with Anki";
const TABLE_SELECTOR = '[data-testid="deck-table"]';
const CATALOG_VERSION = 2;
const CONFIG_VERSION = 2;

const MAX_EXT_ROWS = 120;
const MAX_CONCURRENT_JOBS = 2;
const SEARCH_TTL_MS = 60 * 1000;
const NOTES_TTL_MS = 60 * 1000;
const STATS_TTL_SHORT_MS = 90 * 1000;
const STATS_TTL_LONG_MS = 300 * 1000;
const OPTION_TTL_MS = 120 * 1000;
const FAIL_TTL_MS = 15 * 1000;
const CACHE_PRUNE_LIMIT = 4000;

const FLAG_QUERIES = ["flag:0", "flag:1", "flag:2", "flag:3", "flag:4"];
const FLAG_COLOR_KEYS = { 1: "red", 2: "orange", 3: "green", 4: "blue" };

function slugOf(name) {
    return String(name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function col(name, key, label, header, overlay, color, opt) {
    const o = opt || {};
    return {
        name: name,
        key: key || slugOf(name),
        label: label,
        header: header,
        overlay: overlay,
        color: color === undefined ? null : color,
        percent: o.percent === true,
        absolute: o.absolute !== false,
        subdeck: o.subdeck !== false,
        orig: o.orig === true,
        web: o.web === true,
        width: o.width || 64,
        names: o.names || null,
        tag: o.tag || "tree",
    };
}

/**
 * Column definitions mirroring the original plugin (order aligned with config.json / strings.py).
 * orig: present=true in the desktop default config; web: shown by default in the web port (sensible subset).
 * header/overlay/color come from the original config.json and strings.py defaults.
 */
const COLUMN_CATALOG = [
    col("today", "today", "Today", "Today", "Total cards to review today (new + learning + due)", "red", { orig: true, web: true, width: 60 }),
    col("cards seen today", "cards-seen-today", "Seen today", "Today", "Non-new cards you will see today", "red", { orig: false, width: 56 }),
    col("learning card", "learning-card", "Learning (cards)", "Learning<br/>cards", "Cards in learning (new cards seen again or recently forgotten)", null, { orig: false, width: 68 }),
    col("learning later", "learning-later", "Learning later", "Learning<br/>later", "Learning cards due later (reviewed recently or with many steps left)", null, { orig: false, width: 68 }),
    col("learning all", "learning-all", "Learning all", "Learning<br/>all", "Learning cards due now (in parentheses, those due later)", null, { orig: true, width: 72 }),
    col("learning now", "learning-now", "Learning now", "Learning<br/>now", "Learning cards due now (shows a countdown to the next card when 0)", null, { orig: false, web: true, width: 68 }),
    col("learning today", "learning-today", "Learning today", "Learning<br/>today", "Learning cards due today or later today", null, { orig: false, width: 68 }),
    col("review", "review", "Due (today/all)", "Due<br/>today (all)", "Review cards you will see today (in parentheses, those not visible today)", "green", { orig: true, web: true, width: 76 }),
    col("review due", "review-due", "Due all", "Due<br/>all", "Review cards due today (excluding learning cards)", "green", { orig: false, width: 64 }),
    col("review today", "review-today", "Due today", "Due<br/>today", "Review cards you will see today", "green", { orig: false, width: 64 }),
    col("review later", "review-later", "Review later", "Review<br/>later", "Cards that must be reviewed but are hidden by the daily limit", null, { orig: false, width: 64 }),
    col("unseen new", "unseen-new", "New (unseen)", "New<br/>(unseen)", "New cards you will see today (in parentheses, unseen cards not visible today)", null, { orig: true, width: 68 }),
    col("unseen", "unseen", "Unseen all", "Unseen<br/>all", "Cards never answered (excluding buried/suspended)", null, { orig: false, width: 64 }),
    col("unseen later", "unseen-later", "Unseen later", "Unseen<br/>later", "Cards never answered but not visible today", null, { orig: false, width: 64 }),
    col("new today", "new-today", "New today", "New<br/>today", "New cards to learn today", null, { orig: false, web: true, width: 64 }),
    col("buried/suspended", "buried-suspended", "Buried/Suspended", "Buried/<br/>Suspended", "Buried cards (hidden today) and suspended cards (hidden unless unsuspended in the browser)", null, { orig: true, width: 72 }),
    col("buried", "buried", "Buried", "Buried", "Buried cards (hidden today, or a sibling card was seen)", null, { orig: false, width: 56 }),
    col("suspended", "suspended", "Suspended", "Suspended", "Suspended cards (hidden unless unsuspended in the browser)", null, { orig: false, width: 60 }),
    col("notes/cards", "notes-cards", "Notes/Cards", "Notes/<br/>Cards", "Notes/cards in the deck", "black", { orig: true, width: 72 }),
    col("cards", "cards", "Total cards", "Total", "Total cards in the deck", "black", { orig: false, web: true, width: 60 }),
    col("notes", "notes", "Total notes", "Notes", "Total notes in the deck", "black", { orig: false, width: 60 }),
    col("mature/young", "mature-young", "Mature/Young", "Mature/<br/>Young", "Reviewed cards: interval >=3 weeks / <3 weeks", null, { orig: true, width: 72 }),
    col("undue", "undue", "Undue", "Undue", "Reviewed cards not due yet", null, { orig: false, width: 60 }),
    col("mature", "mature", "Mature", "Mature", "Reviewed cards with an interval of at least 3 weeks", null, { orig: false, width: 56 }),
    col("young", "young", "Young", "Young", "Reviewed cards with an interval under 3 weeks", null, { orig: false, width: 56 }),
    col("marked", "marked", "Marked notes", "Marked", "Notes tagged marked", "purple", { orig: true, percent: true, width: 64 }),
    col("leech", "leech", "Leech notes", "Leech", "Notes tagged leech (leech cards)", "purple", { orig: false, percent: true, width: 56 }),
    col("reviewed today", "reviewed-today", "Reviewed today", "Reviewed<br/>today", "Cards reviewed today", "magenta", { orig: false, width: 68 }),
    col("repeated today", "repeated-today", "Repeated today", "Repeated<br/>today", "Number of question views (reviews) today", "magenta", { orig: false, width: 64 }),
    col("reviewed today/repeated today", "reviewed-repeated-today", "Reviewed/Repeated today", "Rev/Rep<br/>today", "Cards reviewed and review count today", "magenta", { orig: true, width: 76 }),
    col("repeated", "repeated", "Repeated total", "Repeated", "Total number of times questions from this deck were seen", null, { orig: true, width: 56 }),
    col("bar", "bar-today", "Bar: today", "Today", null, null, {
        orig: true, width: 86, tag: "bar", names: ["review today", "learning card", "new today", "reviewed today"],
    }),
    col("bar", "bar-total", "Bar: total", "Total", null, null, {
        orig: true, width: 86, tag: "bar", names: ["mature", "young", "learning card", "unseen", "buried", "suspended"],
    }),
    col("due tomorrow", "due-tomorrow", "Due tomorrow", "Due<br/>tomorrow", "Review cards due tomorrow (new or lapsed cards seen today may increase this count)", "green", { orig: true, width: 64 }),
    col("all flags", "all-flags", "Flags 0-4", "Flags", "Card count for each flag (0-4)", null, { orig: false, width: 88 }),
    col("flags", "flags", "Flags 1-4", "Flags", "Card count for each flag (1-4)", null, { orig: true, width: 80 }),
    col("flag 0", "flag-0", "Flag 0", "Flag 0", "Cards with flag 0 (no flag)", null, { orig: false, width: 56 }),
    col("flag 1", "flag-1", "Flag 1", "Flag 1", "Cards with flag 1", "Red", { orig: false, width: 56 }),
    col("flag 2", "flag-2", "Flag 2", "Flag 2", "Cards with flag 2", null, { orig: false, width: 56 }),
    col("flag 3", "flag-3", "Flag 3", "Flag 3", "Cards with flag 3", null, { orig: false, width: 56 }),
    col("flag 4", "flag-4", "Flag 4", "Flag 4", "Cards with flag 4", null, { orig: false, width: 56 }),
];

const ORIGINAL_CONFIG_ORDER = [
    ["today", true],
    ["cards-seen-today", false],
    ["learning-card", false],
    ["learning-later", false],
    ["learning-all", true],
    ["learning-now", false],
    ["review", true],
    ["review-due", false],
    ["review-today", false],
    ["unseen-new", true],
    ["unseen", false],
    ["new-today", false],
    ["buried-suspended", true],
    ["buried", false],
    ["suspended", false],
    ["notes-cards", true],
    ["cards", false],
    ["notes", false],
    ["mature-young", true],
    ["undue", false],
    ["mature", false],
    ["young", false],
    ["marked", true],
    ["leech", false],
    ["reviewed-today", false],
    ["repeated-today", false],
    ["reviewed-repeated-today", true],
    ["repeated", true],
    ["bar-today", true],
    ["bar-total", true],
    ["due-tomorrow", true],
    ["all-flags", false],
    ["flags", true],
    ["flag-1", false],
];

const CATALOG_BY_KEY = {};
const CATALOG_BY_NAME = {};
for (let i = 0; i < COLUMN_CATALOG.length; i++) {
    const def = COLUMN_CATALOG[i];
    CATALOG_BY_KEY[def.key] = def;
    if (!CATALOG_BY_NAME[def.name]) CATALOG_BY_NAME[def.name] = [];
    CATALOG_BY_NAME[def.name].push(def);
}

const TREE_ONLY_NAMES = {
    "today": true,
    "cards seen today": true,
    "learning now": true,
    "review today": true,
    "review due": true,
    "review later": true,
    "unseen": true,
    "unseen later": true,
    "new today": true,
    "cards": true,
    "review": true,
    "unseen new": true,
};

const SOURCE_MAP = {
    "learning card": ["cards"],
    "learning later": ["cards"],
    "learning all": ["cards"],
    "learning today": ["cards"],
    "buried": ["cards"],
    "suspended": ["cards"],
    "buried/suspended": ["cards"],
    "mature": ["cards"],
    "young": ["cards"],
    "mature/young": ["cards"],
    "undue": ["cards"],
    "due tomorrow": ["cards"],
    "reviewed today": ["cards"],
    "repeated today": ["stats"],
    "repeated": ["stats"],
    "reviewed today/repeated today": ["cards", "stats"],
    "marked": ["notes"],
    "leech": ["notes"],
    "notes": ["notes"],
    "notes/cards": ["notes"],
    "flags": ["cards"],
    "all flags": ["cards"],
    "flag 0": ["cards"],
    "flag 1": ["cards"],
    "flag 2": ["cards"],
    "flag 3": ["cards"],
    "flag 4": ["cards"],
};

const BAR_METRIC_NAMES = [
    "today", "cards seen today", "learning card", "learning later", "learning now",
    "review due", "review today", "review later", "unseen", "unseen later", "new today",
    "buried", "suspended", "cards", "notes", "undue", "mature", "young", "marked",
    "leech", "reviewed today", "repeated today", "repeated", "due tomorrow",
    "flag 0", "flag 1", "flag 2", "flag 3", "flag 4",
];
const BAR_NAME_SET = {};
for (let i = 0; i < BAR_METRIC_NAMES.length; i++) BAR_NAME_SET[BAR_METRIC_NAMES[i]] = true;

const NUMERIC_NAMES = {
    "today": true, "cards seen today": true, "learning card": true, "learning later": true,
    "learning now": true, "review due": true, "review today": true, "review later": true,
    "unseen": true, "unseen later": true, "new today": true, "buried": true, "suspended": true,
    "cards": true, "notes": true, "undue": true, "mature": true, "young": true,
    "marked": true, "leech": true, "reviewed today": true, "repeated today": true,
    "repeated": true, "due tomorrow": true,
    "flag 0": true, "flag 1": true, "flag 2": true, "flag 3": true, "flag 4": true,
};

const PAIR_DEFS = {
    "buried/suspended": ["buried", "suspended"],
    "notes/cards": ["notes", "cards"],
    "mature/young": ["mature", "young"],
    "reviewed today/repeated today": ["reviewed today", "repeated today"],
};

const NOWLATER_DEFS = {
    "review": ["review today", "review later"],
    "unseen new": ["new today", "unseen later"],
    "learning today": ["learning now", "learning later today"],
};

const NAMED_COLOR_MAP = {
    red: "var(--state-learn, #dc2626)",
    green: "var(--state-review, #16a34a)",
    blue: "var(--state-new, #3b82f6)",
    orange: "var(--state-buried, #f59e0b)",
    black: "var(--fg, #222)",
    grey: "var(--fg-subtle, #777)",
    gray: "var(--fg-subtle, #777)",
    purple: "var(--awp-emw-c-purple, #a855f7)",
    magenta: "var(--awp-emw-c-magenta, #d946ef)",
    learn: "var(--state-learn, #dc2626)",
    relearn: "var(--state-learn, #dc2626)",
    unseen: "var(--state-new, #3b82f6)",
    new: "var(--state-new, #3b82f6)",
    susp: "var(--state-buried, #f59e0b)",
    young: "var(--awp-emw-c-young, #16a34a)",
    mature: "var(--state-review, #16a34a)",
    cum: "var(--accent, #2f73e5)",
};

function cssColor(raw) {
    if (raw === null || raw === undefined) return "";
    const text = String(raw).trim();
    if (!text) return "";
    const mapped = NAMED_COLOR_MAP[text.toLowerCase()];
    return mapped || text;
}

function clampInt(value, min, max) {
    let n = Number(value);
    if (!Number.isFinite(n)) n = min;
    n = Math.round(n);
    if (n < min) n = min;
    if (n > max) n = max;
    return n;
}

function quoteSearchValue(value) {
    return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function deckSearchPrefix(name) {
    return "deck:" + quoteSearchValue(name);
}

function isFiniteNumber(v) {
    return typeof v === "number" && Number.isFinite(v);
}

function stripBrText(value) {
    return String(value === null || value === undefined ? "" : value)
        .replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function decodeTipEntities(text) {
    return String(text)
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
}

function renderTipHtml(container, html) {
    while (container.firstChild) container.removeChild(container.firstChild);
    let source = String(html === null || html === undefined ? "" : html);
    source = source.replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, "");
    const allowed = {
        b: 1, strong: 1, i: 1, em: 1, u: 1, s: 1, del: 1, code: 1, span: 1, div: 1, p: 1,
        small: 1, font: 1, mark: 1, sub: 1, sup: 1,
    };
    const tokens = source.split(/(<[^>]*>)/g);
    const stack = [container];
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token) continue;
        if (token.charAt(0) === "<" && token.charAt(token.length - 1) === ">") {
            const inner = token.slice(1, -1).trim();
            if (/^br\b/i.test(inner)) {
                stack[stack.length - 1].appendChild(document.createElement("br"));
                continue;
            }
            const close = inner.charAt(0) === "/";
            const m = /^\/?\s*([a-zA-Z][a-zA-Z0-9]*)/.exec(inner);
            if (!m) continue;
            const tag = m[1].toLowerCase();
            if (!allowed[tag]) continue;
            if (close) {
                if (stack.length > 1) stack.pop();
                continue;
            }
            const elTag = tag === "strong" ? "b" : tag === "em" ? "i" : tag;
            const node = document.createElement(elTag);
            stack[stack.length - 1].appendChild(node);
            stack.push(node);
            continue;
        }
        const text = decodeTipEntities(token);
        if (text) stack[stack.length - 1].appendChild(document.createTextNode(text));
    }
}

function conditionString(cond, string, parenthesis) {
    if (!cond) return "";
    let ret = string !== null && string !== undefined ? String(string) : String(cond);
    if (parenthesis) ret = "(+" + ret + ")";
    return ret;
}

function nowLater(first, second) {
    return conditionString(first) + conditionString(second, null, true);
}

function errorMessage(err) {
    let text = "";
    if (err && typeof err === "object" && typeof err.message === "string") text = err.message;
    else if (typeof err === "string") text = err;
    else text = "Unknown error";
    text = text.replace(/\s+/g, " ").trim();
    if (text.length > 140) text = text.slice(0, 137) + "...";
    return text;
}

function isTypingTarget(target) {
    if (!target || typeof target !== "object") return false;
    if (typeof Element !== "undefined" && target instanceof Element) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
        if (target.isContentEditable === true) return true;
        if (target.closest && target.closest('[contenteditable="true"], [contenteditable=""]')) return true;
    }
    return false;
}

function numberOrNull(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null && text !== undefined) node.textContent = text;
    return node;
}

function setTextIfChanged(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
}

function addClass(node, cls) {
    if (!node) return;
    const list = String(node.className || "")
        .split(/\s+/)
        .filter(Boolean);
    if (list.indexOf(cls) < 0) list.push(cls);
    node.className = list.join(" ");
}

function removeClass(node, cls) {
    if (!node) return;
    const list = String(node.className || "")
        .split(/\s+/)
        .filter(Boolean)
        .filter(function (c) {
            return c !== cls;
        });
    node.className = list.join(" ");
}

function findOwnChild(parent, id) {
    const kids = parent.children;
    for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
        if (ch.getAttribute && ch.getAttribute("data-awp-emw-col") === id) return ch;
    }
    return null;
}

function findChildByClass(parent, className) {
    const kids = parent.children;
    for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
        if (ch.classList && ch.classList.contains(className)) return ch;
    }
    return null;
}

function sanitizeBarNames(list) {
    const out = [];
    const seen = {};
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
        let n = typeof list[i] === "string" ? list[i].trim() : "";
        if (n === "new") n = "new today";
        if (!n || !BAR_NAME_SET[n] || seen[n]) continue;
        seen[n] = true;
        out.push(n);
    }
    return out;
}

function uniqueId(base, used) {
    let id = base || "col";
    if (!used[id]) {
        used[id] = true;
        return id;
    }
    let n = 2;
    while (used[id + "#" + n]) n++;
    id = id + "#" + n;
    used[id] = true;
    return id;
}

function sourcesForName(name) {
    if (TREE_ONLY_NAMES[name]) return [];
    return SOURCE_MAP[name] || [];
}

function sourcesForEntry(entry) {
    if (entry.name === "bar") {
        const set = {};
        const names = entry.names || [];
        for (let i = 0; i < names.length; i++) {
            const srcs = sourcesForName(names[i]);
            for (let j = 0; j < srcs.length; j++) set[srcs[j]] = true;
        }
        return Object.keys(set);
    }
    return sourcesForName(entry.name);
}

function makeInstance(def, opts) {
    const o = opts || {};
    const inst = {
        id: o.id || def.key,
        name: def.name,
        visible: typeof o.visible === "boolean" ? o.visible : def.web === true,
        header: typeof o.header === "string" && o.header !== "" ? o.header : null,
        color: typeof o.color === "string" && o.color !== "" ? o.color : o.color === null ? null : def.color,
        overlay: o.overlay === false ? "" : typeof o.overlay === "string" ? o.overlay : null,
        absolute: typeof o.absolute === "boolean" ? o.absolute : def.absolute !== false,
        percent: typeof o.percent === "boolean" ? o.percent : def.percent === true,
        subdeck: typeof o.subdeck === "boolean" ? o.subdeck : def.subdeck !== false,
    };
    if (def.name === "bar") {
        inst.names = sanitizeBarNames(o.names);
        if (!inst.names.length) inst.names = (def.names || []).slice();
    }
    return inst;
}

function resetInstanceToDefaults(entry) {
    const defs = CATALOG_BY_NAME[entry.name] || [];
    let def = defs[0] || null;
    if (entry.name === "bar" && defs.length > 1) {
        for (let i = 0; i < defs.length; i++) {
            if (defs[i].names && entry.names && defs[i].names.join("|") === entry.names.join("|")) {
                def = defs[i];
                break;
            }
        }
    }
    if (!def) return entry;
    const keep = { id: entry.id, visible: entry.visible };
    const fresh = makeInstance(def, { id: keep.id, visible: keep.visible });
    for (const key in fresh) entry[key] = fresh[key];
    return entry;
}

function makeDefaultConfig() {
    const columns = [];
    for (let i = 0; i < COLUMN_CATALOG.length; i++) columns.push(makeInstance(COLUMN_CATALOG[i], {}));
    return {
        version: CONFIG_VERSION,
        catalogVersion: CATALOG_VERSION,
        columns: columns,
        capValue: null,
        dotInNumbers: true,
        hideParent: false,
        hideParentWhenShown: false,
        option: true,
        doColorEmpty: true,
        colorEmpty: "red",
        colorEmptyDescendant: "green",
        doColorMarked: true,
        markedBg: "powderblue",
        endedMarkedBg: "yellow",
        endSymbol: ";",
        givenUpSymbol: "/",
        pauseSymbol: "=",
        bookSymbol: "{",
        defaultColumnColor: "grey",
        zeroMode: "hide",
        zeroColor: "",
        useColors: true,
        allowExtended: true,
        useSql: true,
        refreshSec: 30,
    };
}

function normalizeZeroMode(value) {
    if (value === "dim" || value === "hide" || value === "show" || value === "color" || value === "normal") {
        return value === "normal" ? "show" : value;
    }
    return "hide";
}

function normalizeGlobal(raw, cfg) {
    if (!raw || typeof raw !== "object") return;
    if (raw.capValue === null || raw.capValue === undefined || raw.capValue === "") cfg.capValue = null;
    else if (Number.isFinite(Number(raw.capValue))) {
        const n = Math.round(Number(raw.capValue));
        cfg.capValue = n < 0 ? null : clampInt(n, 0, 1000000000);
    }
    if (typeof raw.dotInNumbers === "boolean") cfg.dotInNumbers = raw.dotInNumbers;
    if (typeof raw.hideParent === "boolean") cfg.hideParent = raw.hideParent;
    if (typeof raw.hideParentWhenShown === "boolean") cfg.hideParentWhenShown = raw.hideParentWhenShown;
    if (typeof raw.option === "boolean") cfg.option = raw.option;
    if (typeof raw.doColorEmpty === "boolean") cfg.doColorEmpty = raw.doColorEmpty;
    if (typeof raw.colorEmpty === "string" && raw.colorEmpty.trim()) cfg.colorEmpty = raw.colorEmpty.trim();
    if (typeof raw.colorEmptyDescendant === "string" && raw.colorEmptyDescendant.trim()) {
        cfg.colorEmptyDescendant = raw.colorEmptyDescendant.trim();
    }
    if (typeof raw.doColorMarked === "boolean") cfg.doColorMarked = raw.doColorMarked;
    if (typeof raw.markedBg === "string" && raw.markedBg.trim()) cfg.markedBg = raw.markedBg.trim();
    if (typeof raw.endedMarkedBg === "string" && raw.endedMarkedBg.trim()) {
        cfg.endedMarkedBg = raw.endedMarkedBg.trim();
    }
    if (typeof raw.endSymbol === "string") cfg.endSymbol = raw.endSymbol;
    if (typeof raw.givenUpSymbol === "string") cfg.givenUpSymbol = raw.givenUpSymbol;
    if (typeof raw.pauseSymbol === "string") cfg.pauseSymbol = raw.pauseSymbol;
    if (typeof raw.bookSymbol === "string") cfg.bookSymbol = raw.bookSymbol;
    if (typeof raw.defaultColumnColor === "string" && raw.defaultColumnColor.trim()) {
        cfg.defaultColumnColor = raw.defaultColumnColor.trim();
    }
    if (typeof raw.zeroMode === "string") cfg.zeroMode = normalizeZeroMode(raw.zeroMode);
    if (typeof raw.zeroColor === "string") cfg.zeroColor = raw.zeroColor.trim();
    if (typeof raw.useColors === "boolean") cfg.useColors = raw.useColors;
    if (typeof raw.allowExtended === "boolean") cfg.allowExtended = raw.allowExtended;
    if (typeof raw.useSql === "boolean") cfg.useSql = raw.useSql;
    if (raw.refreshSec !== null && raw.refreshSec !== undefined && Number.isFinite(Number(raw.refreshSec))) {
        cfg.refreshSec = clampInt(Number(raw.refreshSec), 0, 3600);
    }
}

function normalizeColumnsList(rawList, usedIds) {
    const out = [];
    if (!Array.isArray(rawList)) return out;
    for (let i = 0; i < rawList.length; i++) {
        const item = rawList[i];
        if (!item || typeof item !== "object") continue;
        let name = typeof item.name === "string" ? item.name.trim() : "";
        if (name === "new") name = "new today";
        if (!name || !CATALOG_BY_NAME[name]) continue;
        const base = CATALOG_BY_NAME[name][0];
        let id = typeof item.id === "string" && item.id ? item.id : base.key;
        id = uniqueId(id, usedIds);
        const entry = {
            id: id,
            name: name,
            visible: typeof item.visible === "boolean" ? item.visible : false,
            header: typeof item.header === "string" && item.header !== "" ? item.header : null,
            color: typeof item.color === "string" && item.color !== "" ? item.color : null,
            overlay: item.overlay === false ? "" : typeof item.overlay === "string" ? item.overlay : null,
            absolute: typeof item.absolute === "boolean" ? item.absolute : true,
            percent: typeof item.percent === "boolean" ? item.percent : false,
            subdeck: typeof item.subdeck === "boolean" ? item.subdeck : true,
        };
        if (name === "bar") {
            const names = sanitizeBarNames(item.names);
            entry.names = names.length ? names : (base.names || []).slice();
        }
        out.push(entry);
    }
    return out;
}

function migrateLegacyConfig(raw) {
    const cfg = makeDefaultConfig();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
    normalizeGlobal(raw, cfg);
    cfg.option = typeof raw.option === "boolean" ? raw.option : true;
    if (typeof raw.colors === "boolean") cfg.useColors = raw.colors;
    if (typeof raw.zeroMode === "string") {
        cfg.zeroMode = raw.zeroMode === "normal" ? "show" : normalizeZeroMode(raw.zeroMode);
    } else {
        cfg.zeroMode = "hide";
    }
    if (raw.capValue !== undefined) {
        const n = Number(raw.capValue);
        cfg.capValue = Number.isFinite(n) && n >= 1 ? clampInt(n, 0, 1000000000) : null;
    }
    const oldMap = {
        today: "today",
        new: "new-today",
        learn: "learning-card",
        review: "review",
        cards: "cards",
        marked: "marked",
        suspended: "suspended",
        buried: "buried",
        flags: "flags",
        bar: "bar-today",
    };
    const list = [];
    const usedIds = {};
    const seenKeys = {};
    if (Array.isArray(raw.columns)) {
        for (let i = 0; i < raw.columns.length; i++) {
            const item = raw.columns[i];
            const oldId = typeof item === "string" ? item : item && typeof item === "object" ? item.id || item.name : null;
            const key = oldId ? oldMap[oldId] : null;
            if (!key || seenKeys[key] || !CATALOG_BY_KEY[key]) continue;
            seenKeys[key] = true;
            const def = CATALOG_BY_KEY[key];
            const visible = item && typeof item === "object" && typeof item.visible === "boolean" ? item.visible : true;
            const inst = makeInstance(def, { visible: visible });
            inst.id = uniqueId(def.key, usedIds);
            list.push(inst);
        }
    }
    for (let i = 0; i < COLUMN_CATALOG.length; i++) {
        const def = COLUMN_CATALOG[i];
        if (def.name === "bar" && seenKeys["bar-today"]) continue;
        if (seenKeys[def.key]) continue;
        const inst = makeInstance(def, { visible: false });
        inst.id = uniqueId(def.key, usedIds);
        list.push(inst);
    }
    cfg.columns = list;
    cfg.version = CONFIG_VERSION;
    cfg.catalogVersion = CATALOG_VERSION;
    return cfg;
}

function normalizeConfig(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return makeDefaultConfig();
    if (raw.version !== CONFIG_VERSION) return migrateLegacyConfig(raw);
    const cfg = makeDefaultConfig();
    normalizeGlobal(raw, cfg);
    const usedIds = {};
    let columns = normalizeColumnsList(raw.columns, usedIds);
    if (!Array.isArray(raw.columns)) columns = makeDefaultConfig().columns;
    if (raw.catalogVersion !== CATALOG_VERSION) {
        const hasName = {};
        for (let i = 0; i < columns.length; i++) hasName[columns[i].name] = true;
        for (let i = 0; i < COLUMN_CATALOG.length; i++) {
            const def = COLUMN_CATALOG[i];
            if (def.name === "bar" && hasName["bar"]) continue;
            if (hasName[def.name]) continue;
            const inst = makeInstance(def, { visible: false });
            inst.id = uniqueId(def.key, usedIds);
            columns.push(inst);
        }
    }
    cfg.columns = columns;
    cfg.catalogVersion = CATALOG_VERSION;
    return cfg;
}

function loadConfig() {
    try {
        if (typeof localStorage !== "undefined") {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                const cfg = normalizeConfig(parsed);
                if (!parsed || typeof parsed !== "object" || parsed.version !== CONFIG_VERSION || parsed.catalogVersion !== CATALOG_VERSION) {
                    persistConfig(cfg);
                }
                return cfg;
            }
        }
    } catch (err) {
        // Silently fall back to defaults when storage is corrupt or unavailable.
    }
    return makeDefaultConfig();
}

function persistConfig(cfg) {
    try {
        if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch (err) {
        // Ignore quota / private-mode write failures.
    }
}

function flattenDeckTree(raw) {
    const map = new Map();
    if (!raw || typeof raw !== "object") return map;
    const rootId = numberOrNull(raw.deckId !== undefined && raw.deckId !== null ? raw.deckId : raw.id);
    const roots = rootId === 0 && Array.isArray(raw.children) ? raw.children : [raw];
    const order = [];
    const walk = function (node, parentName, parentId, depth) {
        if (!node || typeof node !== "object") return;
        const rawName = typeof node.name === "string" ? node.name : "";
        const fullName =
            parentName && rawName
                ? rawName.indexOf("::") >= 0
                    ? rawName
                    : parentName + "::" + rawName
                : rawName;
        const id = numberOrNull(node.deckId !== undefined && node.deckId !== null ? node.deckId : node.id);
        if (id === null) return;
        const levelRaw = numberOrNull(node.level);
        const info = {
            id: id,
            name: fullName,
            leaf: rawName,
            level: levelRaw !== null && levelRaw > 0 ? levelRaw : depth,
            collapsed: !!node.collapsed,
            filtered: !!node.filtered,
            parentId: parentId,
            childIds: [],
            newCount: numberOrNull(node.newCount !== undefined ? node.newCount : node.new_count) || 0,
            learnCount: numberOrNull(node.learnCount !== undefined ? node.learnCount : node.learn_count) || 0,
            reviewCount: numberOrNull(node.reviewCount !== undefined ? node.reviewCount : node.review_count) || 0,
            newUncapped: numberOrNull(node.newUncapped !== undefined ? node.newUncapped : node.new_uncapped) || 0,
            reviewUncapped: numberOrNull(node.reviewUncapped !== undefined ? node.reviewUncapped : node.review_uncapped) || 0,
            intradayLearning: numberOrNull(node.intradayLearning !== undefined ? node.intradayLearning : node.intraday_learning) || 0,
            interdayLearningUncapped:
                numberOrNull(node.interdayLearningUncapped !== undefined ? node.interdayLearningUncapped : node.interday_learning_uncapped) || 0,
            totalInDeck: numberOrNull(node.totalInDeck !== undefined ? node.totalInDeck : node.total_in_deck) || 0,
            totalIncludingChildren:
                numberOrNull(node.totalIncludingChildren !== undefined ? node.totalIncludingChildren : node.total_including_children) || 0,
            subtree: { newUncapped: 0, reviewUncapped: 0, intraday: 0, interday: 0 },
            descIds: [],
        };
        map.set(id, info);
        order.push(id);
        if (parentId !== null) {
            const parent = map.get(parentId);
            if (parent) parent.childIds.push(id);
        }
        const children = Array.isArray(node.children) ? node.children : [];
        for (let i = 0; i < children.length; i++) walk(children[i], fullName, id, depth + 1);
    };
    for (let i = 0; i < roots.length; i++) walk(roots[i], "", null, 1);
    for (let i = order.length - 1; i >= 0; i--) {
        const info = map.get(order[i]);
        let n = info.newUncapped;
        let r = info.reviewUncapped;
        let i1 = info.intradayLearning;
        let i2 = info.interdayLearningUncapped;
        for (let k = 0; k < info.childIds.length; k++) {
            const child = map.get(info.childIds[k]);
            if (!child) continue;
            n += child.subtree.newUncapped;
            r += child.subtree.reviewUncapped;
            i1 += child.subtree.intraday;
            i2 += child.subtree.interday;
        }
        info.subtree = { newUncapped: n, reviewUncapped: r, intraday: i1, interday: i2 };
        const desc = [info.id];
        for (let k = 0; k < info.childIds.length; k++) {
            const child = map.get(info.childIds[k]);
            if (child && child.descIds && child.descIds.length) desc.push.apply(desc, child.descIds);
        }
        info.descIds = desc;
    }
    return map;
}

function removeStaleArtifacts() {
    if (typeof document === "undefined") return;
    const tips = document.querySelectorAll('[data-awp-emw-tooltip="1"]');
    for (let i = tips.length - 1; i >= 0; i--) {
        if (tips[i].parentNode) tips[i].parentNode.removeChild(tips[i]);
    }
    const panels = document.querySelectorAll('[data-awp-emw-panel="1"]');
    for (let i = panels.length - 1; i >= 0; i--) {
        if (panels[i].parentNode) panels[i].parentNode.removeChild(panels[i]);
    }
    const entries = document.querySelectorAll("[data-awp-emw-entry]");
    for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].parentNode) entries[i].parentNode.removeChild(entries[i]);
    }
    const ownNodes = document.querySelectorAll("[data-awp-emw-col]");
    for (let i = ownNodes.length - 1; i >= 0; i--) {
        if (ownNodes[i].parentNode) ownNodes[i].parentNode.removeChild(ownNodes[i]);
    }
    const tables = document.querySelectorAll("table.deck-table, table" + TABLE_SELECTOR);
    for (let i = 0; i < tables.length; i++) {
        const table = tables[i];
        if (table.hasAttribute("data-awp-emw")) table.removeAttribute("data-awp-emw");
        if (table.style && table.style.getPropertyValue("--awp-emw-extra")) {
            table.style.removeProperty("--awp-emw-extra");
        }
    }
    const scrollers = document.querySelectorAll("[data-awp-emw-orig-ox]");
    for (let i = 0; i < scrollers.length; i++) {
        const node = scrollers[i];
        node.style.overflowX = node.getAttribute("data-awp-emw-orig-ox") || "";
        node.removeAttribute("data-awp-emw-orig-ox");
    }
    const spacers = document.querySelectorAll("td[data-awp-emw-orig-colspan]");
    for (let i = 0; i < spacers.length; i++) {
        const td = spacers[i];
        td.setAttribute("colspan", td.getAttribute("data-awp-emw-orig-colspan") || "5");
        td.removeAttribute("data-awp-emw-orig-colspan");
    }
    const hiddenRows = document.querySelectorAll("tr[data-awp-emw-hidden]");
    for (let i = 0; i < hiddenRows.length; i++) hiddenRows[i].removeAttribute("data-awp-emw-hidden");
    const styledRows = document.querySelectorAll("tr[data-awp-emw-deck-style]");
    for (let i = 0; i < styledRows.length; i++) {
        const row = styledRows[i];
        row.removeAttribute("data-awp-emw-deck-style");
        if (row.style) {
            row.style.removeProperty("--awp-emw-deck-fg");
            row.style.removeProperty("--awp-emw-deck-bg");
        }
    }
}

const CSS_LINES = [
    ":root {",
    "    --awp-emw-c-marked: #a855f7;",
    "    --awp-emw-c-buried: #b45309;",
    "    --awp-emw-c-purple: #a855f7;",
    "    --awp-emw-c-magenta: #d946ef;",
    "    --awp-emw-c-young: #16a34a;",
    "    --awp-emw-c-flag1: #dc2626;",
    "    --awp-emw-c-flag2: #d97706;",
    "    --awp-emw-c-flag3: #16a34a;",
    "    --awp-emw-c-flag4: #2563eb;",
    "}",
    'html[data-theme="dark"] {',
    "    --awp-emw-c-marked: #c084fc;",
    "    --awp-emw-c-buried: #fbbf24;",
    "    --awp-emw-c-purple: #c084fc;",
    "    --awp-emw-c-magenta: #e879f9;",
    "    --awp-emw-c-young: #22c55e;",
    "    --awp-emw-c-flag1: #f87171;",
    "    --awp-emw-c-flag2: #fbbf24;",
    "    --awp-emw-c-flag3: #4ade80;",
    "    --awp-emw-c-flag4: #60a5fa;",
    "}",
    'table.deck-table[data-awp-emw="1"] {',
    "    width: calc(518px + var(--awp-emw-extra, 0px)) !important;",
    "    max-width: none !important;",
    "}",
    "table.deck-table th.awp-enhance-main-window-th {",
    "    height: 43px;",
    "    padding: 6px 2px 0 !important;",
    "    font-size: 11px !important;",
    "    font-weight: 700;",
    "    line-height: 14px;",
    "    vertical-align: middle;",
    "    color: var(--fg, #222);",
    "    text-align: center;",
    "    white-space: nowrap;",
    "    cursor: pointer;",
    "    -webkit-user-select: none;",
    "    user-select: none;",
    "}",
    "table.deck-table th.awp-enhance-main-window-th:hover {",
    "    color: var(--accent, #2f73e5);",
    "}",
    "table.deck-table td.awp-enhance-main-window-cell {",
    "    padding: 4px 2px !important;",
    "    font-size: 13px;",
    "    line-height: 22px;",
    "    text-align: center;",
    "    white-space: nowrap;",
    "    font-variant-numeric: tabular-nums;",
    "    color: var(--fg, #222);",
    "    overflow: hidden;",
    "    text-overflow: ellipsis;",
    "}",
    "table.deck-table td.awp-enhance-main-window-cell.is-option {",
    "    font-size: 12px;",
    "    color: var(--fg-subtle, #777);",
    "}",
    "table.deck-table td.awp-enhance-main-window-cell.is-zero {",
    "    opacity: 0.45;",
    "}",
    "table.deck-table td.awp-enhance-main-window-cell.is-loading,",
    "table.deck-table td.awp-enhance-main-window-cell.is-unavailable {",
    "    color: var(--fg-subtle, #777) !important;",
    "    font-size: 12px;",
    "}",
    'tr.deck-row[data-awp-emw-hidden="1"] > td.deck-row__count,',
    'tr.deck-row[data-awp-emw-hidden="1"] > td.awp-enhance-main-window-cell:not(.is-option) {',
    "    visibility: hidden;",
    "}",
    'tr.deck-row[data-awp-emw-deck-style="1"] .deck-row__name {',
    "    color: var(--awp-emw-deck-fg, inherit);",
    "    background-color: var(--awp-emw-deck-bg, transparent);",
    "    border-radius: 3px;",
    "}",
    ".awp-enhance-main-window-sep {",
    "    color: var(--fg-subtle, #777);",
    "}",
    ".awp-enhance-main-window-flagnum {",
    "    font-weight: 600;",
    "}",
    ".awp-enhance-main-window-bar {",
    "    position: relative;",
    "    display: inline-flex;",
    "    width: 56px;",
    "    height: 14px;",
    "    line-height: 14px;",
    "    vertical-align: middle;",
    "    border-radius: 4px;",
    "    background: var(--canvas-dim, rgba(0, 0, 0, 0.08));",
    "    overflow: hidden;",
    "}",
    ".awp-enhance-main-window-bar-seg {",
    "    display: inline-block;",
    "    height: 100%;",
    "    flex: 0 0 auto;",
    "}",
    "button.pill-btn.awp-enhance-main-window-entry {",
    "    border-color: var(--accent-soft, rgba(47, 115, 229, 0.45));",
    "}",
    ".awp-enhance-main-window-backdrop {",
    "    position: fixed;",
    "    inset: 0;",
    "    z-index: 6400;",
    "    display: flex;",
    "    align-items: center;",
    "    justify-content: center;",
    "    padding: 16px;",
    "    background: rgba(0, 0, 0, 0.32);",
    "    font-family: var(--font-ui, sans-serif);",
    "}",
    ".awp-enhance-main-window-panel {",
    "    display: flex;",
    "    flex-direction: column;",
    "    width: min(760px, 100%);",
    "    max-height: min(90vh, 820px);",
    "    overflow: hidden;",
    "    background: var(--dialog-bg, var(--canvas-elevated, #f0f0f0));",
    "    color: var(--fg, #222);",
    "    border: 1px solid var(--dialog-border, #9d9d9d);",
    "    border-radius: var(--radius-lg, 12px);",
    "    box-shadow: var(--dialog-shadow, 0 12px 34px rgba(0, 0, 0, 0.3));",
    "    font-size: 13px;",
    "    line-height: 1.45;",
    "}",
    ".awp-enhance-main-window-head {",
    "    display: flex;",
    "    align-items: center;",
    "    justify-content: space-between;",
    "    gap: 8px;",
    "    padding: 12px 16px;",
    "    border-bottom: 1px solid var(--border-subtle, #ddd);",
    "}",
    ".awp-enhance-main-window-title {",
    "    font-size: 15px;",
    "    font-weight: 700;",
    "}",
    ".awp-enhance-main-window-body {",
    "    display: flex;",
    "    flex-direction: column;",
    "    gap: 14px;",
    "    padding: 12px 16px;",
    "    overflow-y: auto;",
    "}",
    ".awp-enhance-main-window-note {",
    "    margin: 0;",
    "    padding: 8px 10px;",
    "    font-size: 12px;",
    "    color: var(--fg-subtle, #777);",
    "    background: var(--canvas-dim, rgba(0, 0, 0, 0.05));",
    "    border-radius: var(--radius-md, 8px);",
    "}",
    ".awp-enhance-main-window-section {",
    "    display: flex;",
    "    flex-direction: column;",
    "    gap: 8px;",
    "}",
    ".awp-enhance-main-window-section-head {",
    "    display: flex;",
    "    align-items: center;",
    "    justify-content: space-between;",
    "    gap: 8px;",
    "    flex-wrap: wrap;",
    "}",
    ".awp-enhance-main-window-section-title {",
    "    margin: 0;",
    "    font-size: 13px;",
    "    font-weight: 700;",
    "}",
    ".awp-enhance-main-window-cols {",
    "    list-style: none;",
    "    margin: 0;",
    "    padding: 0;",
    "    display: flex;",
    "    flex-direction: column;",
    "    gap: 4px;",
    "}",
    ".awp-enhance-main-window-col-item {",
    "    padding: 5px 8px;",
    "    background: var(--canvas-elevated, var(--dialog-content-bg, #fff));",
    "    border: 1px solid var(--border-subtle, #ddd);",
    "    border-radius: var(--radius-md, 8px);",
    "}",
    ".awp-enhance-main-window-col-main {",
    "    display: flex;",
    "    align-items: center;",
    "    gap: 8px;",
    "    flex-wrap: wrap;",
    "}",
    ".awp-enhance-main-window-col-label {",
    "    display: inline-flex;",
    "    align-items: center;",
    "    gap: 6px;",
    "    font-weight: 600;",
    "    cursor: pointer;",
    "    min-width: 150px;",
    "}",
    ".awp-enhance-main-window-col-label input {",
    "    accent-color: var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-col-type {",
    "    font-size: 10px;",
    "    color: var(--fg-subtle, #777);",
    "    white-space: nowrap;",
    "}",
    ".awp-enhance-main-window-col-tag {",
    "    font-size: 10px;",
    "    padding: 1px 6px;",
    "    border-radius: 999px;",
    "    color: var(--fg-subtle, #777);",
    "    background: var(--canvas-dim, rgba(0, 0, 0, 0.05));",
    "    white-space: nowrap;",
    "}",
    ".awp-enhance-main-window-col-order {",
    "    display: inline-flex;",
    "    gap: 3px;",
    "    margin-left: auto;",
    "}",
    ".awp-enhance-main-window-col-config {",
    "    display: flex;",
    "    flex-direction: column;",
    "    gap: 6px;",
    "    margin: 6px 0 0 22px;",
    "    padding: 8px;",
    "    background: var(--canvas-dim, rgba(0, 0, 0, 0.04));",
    "    border-radius: var(--radius, 5px);",
    "}",
    ".awp-enhance-main-window-col-config .awp-enhance-main-window-field {",
    "    gap: 6px;",
    "}",
    ".awp-enhance-main-window-col-actions {",
    "    display: flex;",
    "    align-items: center;",
    "    gap: 6px;",
    "    flex-wrap: wrap;",
    "}",
    ".awp-enhance-main-window-field {",
    "    display: flex;",
    "    align-items: center;",
    "    gap: 8px;",
    "    flex-wrap: wrap;",
    "}",
    ".awp-enhance-main-window-field > span:first-child {",
    "    min-width: 96px;",
    "}",
    '.awp-enhance-main-window-field input[type="number"],',
    '.awp-enhance-main-window-field input[type="text"] {',
    "    height: 28px;",
    "    padding: 2px 6px;",
    "    font: inherit;",
    "    color: var(--fg, #222);",
    "    background: var(--canvas-inset, #fff);",
    "    border: 1px solid var(--border, #c4c4c4);",
    "    border-radius: var(--radius, 5px);",
    "    min-width: 90px;",
    "}",
    '.awp-enhance-main-window-field input[type="number"] {',
    "    width: 110px;",
    "}",
    '.awp-enhance-main-window-field input[type="text"].is-wide {',
    "    flex: 1 1 220px;",
    "    min-width: 160px;",
    "}",
    '.awp-enhance-main-window-field input[type="checkbox"] {',
    "    accent-color: var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-field select {",
    "    height: 28px;",
    "    padding: 2px 6px;",
    "    font: inherit;",
    "    color: var(--fg, #222);",
    "    background: var(--canvas-inset, #fff);",
    "    border: 1px solid var(--border, #c4c4c4);",
    "    border-radius: var(--radius, 5px);",
    "}",
    ".awp-enhance-main-window-hint {",
    "    font-size: 11px;",
    "    color: var(--fg-subtle, #777);",
    "}",
    ".awp-enhance-main-window-btn {",
    "    appearance: none;",
    "    display: inline-flex;",
    "    align-items: center;",
    "    justify-content: center;",
    "    min-height: 28px;",
    "    padding: 3px 10px;",
    "    font: inherit;",
    "    font-size: 12px;",
    "    color: var(--fg, #222);",
    "    background: var(--button-bg, #fcfcfc);",
    "    border: 1px solid var(--border, #c4c4c4);",
    "    border-radius: var(--radius, 5px);",
    "    cursor: pointer;",
    "}",
    ".awp-enhance-main-window-btn:hover {",
    "    border-color: var(--button-hover-border, #999);",
    "}",
    ".awp-enhance-main-window-btn:disabled {",
    "    opacity: 0.4;",
    "    cursor: default;",
    "}",
    ".awp-enhance-main-window-btn.is-primary {",
    "    color: var(--fg-on-accent, #fff);",
    "    background: var(--accent, #2f73e5);",
    "    border-color: var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-btn.is-icon {",
    "    min-height: 24px;",
    "    height: 24px;",
    "    width: 26px;",
    "    padding: 0;",
    "    font-size: 12px;",
    "    line-height: 1;",
    "}",
    ".awp-enhance-main-window-btn.is-icon.is-active {",
    "    border-color: var(--accent, #2f73e5);",
    "    color: var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-actions {",
    "    display: flex;",
    "    align-items: center;",
    "    gap: 8px;",
    "    flex-wrap: wrap;",
    "}",
    ".awp-enhance-main-window-status {",
    "    font-size: 11px;",
    "    color: var(--fg-subtle, #777);",
    "    word-break: break-word;",
    "}",
    ".awp-enhance-main-window-notice {",
    "    font-size: 12px;",
    "    color: var(--awp-emw-c-buried, #b45309);",
    "    background: var(--accent-softer, rgba(245, 158, 11, 0.08));",
    "    border: 1px solid var(--border-subtle, #ddd);",
    "    border-radius: var(--radius, 5px);",
    "    padding: 6px 8px;",
    "}",
    ".awp-enhance-main-window-notice[hidden] {",
    "    display: none;",
    "}",
    ".awp-enhance-main-window-foot {",
    "    padding: 7px 16px;",
    "    font-size: 11px;",
    "    color: var(--fg-subtle, #777);",
    "    text-align: right;",
    "    border-top: 1px solid var(--border-subtle, #ddd);",
    "}",
    "@media (max-width: 560px) {",
    "    .awp-enhance-main-window-panel {",
    "        max-height: 94vh;",
    "    }",
    "    .awp-enhance-main-window-col-label {",
    "        min-width: 0;",
    "    }",
    "    .awp-enhance-main-window-field > span:first-child {",
    "        min-width: 0;",
    "    }",
    "}",
    ".awp-enhance-main-window-drag-handle {",
    "    display: inline-flex;",
    "    align-items: center;",
    "    justify-content: center;",
    "    width: 22px;",
    "    height: 24px;",
    "    padding: 0;",
    "    border: 1px solid var(--border, #c4c4c4);",
    "    border-radius: var(--radius, 5px);",
    "    color: var(--fg-subtle, #777);",
    "    background: var(--button-bg, #fcfcfc);",
    "    cursor: grab;",
    "    -webkit-user-select: none;",
    "    user-select: none;",
    "    touch-action: none;",
    "    font-size: 12px;",
    "    line-height: 1;",
    "}",
    ".awp-enhance-main-window-drag-handle:active {",
    "    cursor: grabbing;",
    "}",
    ".awp-enhance-main-window-col-item.is-dragging {",
    "    opacity: 0.45;",
    "}",
    ".awp-enhance-main-window-col-item.is-drop-before {",
    "    box-shadow: inset 0 2px 0 0 var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-col-item.is-drop-after {",
    "    box-shadow: inset 0 -2px 0 0 var(--accent, #2f73e5);",
    "}",
    "table.deck-table th.awp-enhance-main-window-th.is-dragging {",
    "    opacity: 0.45;",
    "}",
    "table.deck-table th.awp-enhance-main-window-th.is-drop-before {",
    "    box-shadow: inset 2px 0 0 0 var(--accent, #2f73e5);",
    "}",
    "table.deck-table th.awp-enhance-main-window-th.is-drop-after {",
    "    box-shadow: inset -2px 0 0 0 var(--accent, #2f73e5);",
    "}",
    ".awp-enhance-main-window-json-area {",
    "    width: 100%;",
    "    min-height: 170px;",
    "    max-height: 320px;",
    "    resize: vertical;",
    "    box-sizing: border-box;",
    "    padding: 8px;",
    "    font-family: var(--font-mono, monospace);",
    "    font-size: 11px;",
    "    line-height: 1.5;",
    "    color: var(--fg, #222);",
    "    background: var(--canvas-inset, #fff);",
    "    border: 1px solid var(--border, #c4c4c4);",
    "    border-radius: var(--radius, 5px);",
    "    white-space: pre;",
    "    tab-size: 2;",
    "}",
    ".awp-enhance-main-window-json-status {",
    "    font-size: 11px;",
    "    color: var(--state-review, #16a34a);",
    "    white-space: pre-wrap;",
    "    word-break: break-word;",
    "}",
    ".awp-enhance-main-window-json-status.is-error {",
    "    color: var(--state-learn, #dc2626);",
    "}",
    ".awp-enhance-main-window-json-status:empty {",
    "    display: none;",
    "}",
    ".awp-enhance-main-window-tooltip {",
    "    position: fixed;",
    "    z-index: 6500;",
    "    max-width: min(340px, calc(100vw - 16px));",
    "    padding: 6px 9px;",
    "    font-family: var(--font-ui, sans-serif);",
    "    font-size: 12px;",
    "    line-height: 1.5;",
    "    color: var(--tooltip-fg, #1a1a1a);",
    "    background: var(--tooltip-bg, #ffffe1);",
    "    border: 1px solid var(--tooltip-border, #767676);",
    "    border-radius: 6px;",
    "    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);",
    "    text-align: left;",
    "    white-space: normal;",
    "    word-break: break-word;",
    "    pointer-events: none;",
    "}",
    ".awp-enhance-main-window-tooltip[hidden] {",
    "    display: none;",
    "}",
    ".awp-enhance-main-window-tooltip-body {",
    "    margin: 0;",
    "}",
    ".awp-enhance-main-window-tooltip-body b,",
    ".awp-enhance-main-window-tooltip-body strong {",
    "    font-weight: 700;",
    "}",
    ".awp-enhance-main-window-tooltip-meta {",
    "    margin-top: 3px;",
    "    padding-top: 3px;",
    "    font-size: 11px;",
    "    opacity: 0.75;",
    "    border-top: 1px solid currentColor;",
    "}",
    ".awp-enhance-main-window-tooltip-meta[hidden] {",
    "    display: none;",
    "}",
];

const CSS = CSS_LINES.join("\n");


/* ================= Read-only SQL exact statistics (ported from desktop tree.py queries) ================= */
const SQL_CARD_FIELDS = [
    "flag0", "flag1", "flag2", "flag3", "flag4", "due_tomorrow",
    "learn_now_today", "learn_today_past", "learn_later_today", "learn_future",
    "learn_today_reps_today", "learn_today_reps_past", "learn_reps_today", "learn_reps_past",
    "review_due", "reviewed_today", "unseen", "buried", "suspended", "cards",
    "undue", "mature", "young",
];
const SQL_NEXT_LEARN_INDEX = 24;

const SQL_CARDS_SQL =
    "SELECT did, " +
    "SUM(CASE WHEN (flags & 7) = 0 THEN 1 ELSE 0 END) AS flag0, " +
    "SUM(CASE WHEN (flags & 7) = 1 THEN 1 ELSE 0 END) AS flag1, " +
    "SUM(CASE WHEN (flags & 7) = 2 THEN 1 ELSE 0 END) AS flag2, " +
    "SUM(CASE WHEN (flags & 7) = 3 THEN 1 ELSE 0 END) AS flag3, " +
    "SUM(CASE WHEN (flags & 7) = 4 THEN 1 ELSE 0 END) AS flag4, " +
    "SUM(CASE WHEN queue IN (2, 3) AND due = ?3 THEN 1 ELSE 0 END) AS due_tomorrow, " +
    "SUM(CASE WHEN queue = 1 AND due <= ?2 THEN 1 ELSE 0 END) AS learn_now_today, " +
    "SUM(CASE WHEN queue = 3 AND due <= ?1 THEN 1 ELSE 0 END) AS learn_today_past, " +
    "SUM(CASE WHEN queue = 1 AND due > ?2 THEN 1 ELSE 0 END) AS learn_later_today, " +
    "SUM(CASE WHEN queue = 3 AND due > ?1 THEN 1 ELSE 0 END) AS learn_future, " +
    "SUM(CASE WHEN queue = 1 THEN left / 1000 ELSE 0 END) AS learn_today_reps_today, " +
    "SUM(CASE WHEN queue = 3 THEN left / 1000 ELSE 0 END) AS learn_today_reps_past, " +
    "SUM(CASE WHEN queue = 1 THEN mod % 1000 ELSE 0 END) AS learn_reps_today, " +
    "SUM(CASE WHEN queue = 3 THEN mod % 1000 ELSE 0 END) AS learn_reps_past, " +
    "SUM(CASE WHEN queue = 2 AND due <= ?1 THEN 1 ELSE 0 END) AS review_due, " +
    "SUM(CASE WHEN queue = 2 AND due > 0 AND due - ivl = ?1 THEN 1 ELSE 0 END) AS reviewed_today, " +
    "SUM(CASE WHEN queue = 0 THEN 1 ELSE 0 END) AS unseen, " +
    "SUM(CASE WHEN queue IN (-2, -3) THEN 1 ELSE 0 END) AS buried, " +
    "SUM(CASE WHEN queue = -1 THEN 1 ELSE 0 END) AS suspended, " +
    "COUNT(*) AS cards, " +
    "SUM(CASE WHEN queue = 2 AND due > ?1 THEN 1 ELSE 0 END) AS undue, " +
    "SUM(CASE WHEN queue = 2 AND ivl >= 21 THEN 1 ELSE 0 END) AS mature, " +
    "SUM(CASE WHEN queue = 2 AND ivl > 0 AND ivl < 21 THEN 1 ELSE 0 END) AS young, " +
    "MIN(CASE WHEN queue = 1 THEN due ELSE NULL END) AS next_learn_due " +
    "FROM cards GROUP BY did";

const SQL_REPEATED_TODAY_SQL =
    "SELECT cards.did AS did, COUNT(*) AS c FROM revlog INNER JOIN cards ON revlog.cid = cards.id WHERE revlog.id > ?1 GROUP BY cards.did";
const SQL_REPEATED_ALL_SQL =
    "SELECT cards.did AS did, COUNT(*) AS c FROM revlog INNER JOIN cards ON revlog.cid = cards.id GROUP BY cards.did";
const SQL_NOTES_OWN_SQL = "SELECT did, COUNT(DISTINCT nid) AS c FROM cards GROUP BY did";
const SQL_MULTI_NOTES_SQL =
    "SELECT nid, did FROM cards WHERE nid IN (SELECT nid FROM cards GROUP BY nid HAVING COUNT(DISTINCT did) > 1)";
const SQL_MARKED_SQL =
    "SELECT cards.did AS did, notes.id AS nid FROM notes INNER JOIN cards ON cards.nid = notes.id WHERE notes.tags LIKE '%marked%' AND notes.tags NOT LIKE '%notMain%'";
const SQL_LEECH_SQL =
    "SELECT cards.did AS did, notes.id AS nid FROM notes INNER JOIN cards ON cards.nid = notes.id WHERE notes.tags LIKE '%leech%' AND notes.tags NOT LIKE '%notMain%'";

const SQL_METRIC_NAMES = {
    "new today": true, "new": true, "review today": true, "learning now": true,
    "learning later today": true, "learning future": true, "learning later": true,
    "learning card": true, "learning today": true, "review due": true, "review later": true,
    "unseen": true, "unseen later": true, "cards seen today": true, "today": true, "cards": true,
    "buried": true, "suspended": true, "undue": true, "mature": true, "young": true,
    "reviewed today": true, "due tomorrow": true,
    "flag 0": true, "flag 1": true, "flag 2": true, "flag 3": true, "flag 4": true,
    "notes": true, "marked": true, "leech": true, "repeated today": true, "repeated": true,
};

function sqlEmptyOwn() {
    const out = { nextLearnDue: 0 };
    for (let i = 0; i < SQL_CARD_FIELDS.length; i++) out[SQL_CARD_FIELDS[i]] = 0;
    return out;
}

/* ================= Config JSON (view / validate / import-export) ================= */
function catalogDefForEntry(entry) {
    const defs = CATALOG_BY_NAME[entry.name] || [];
    if (!defs.length) return null;
    if (defs.length === 1) return defs[0];
    for (let i = 0; i < defs.length; i++) {
        if (defs[i].key === entry.id) return defs[i];
        if (defs[i].names && entry.names && defs[i].names.join("|") === entry.names.join("|")) return defs[i];
    }
    return defs[0];
}

function configToJsonText(cfg) {
    return JSON.stringify(cfg, null, 2);
}

function buildDesktopExportConfig(cfg) {
    const out = {};
    out["hide values of parent decks"] = !!cfg.hideParent;
    out["hide values of parent decks when subdecks are shown"] = !!cfg.hideParentWhenShown;
    out["default column color"] = cfg.defaultColumnColor;
    out["option"] = !!cfg.option;
    out["cap value"] = cfg.capValue === undefined ? null : cfg.capValue;
    out["color empty"] = cfg.colorEmpty;
    out["color empty descendant"] = cfg.colorEmptyDescendant;
    out["marked background color"] = cfg.markedBg;
    out["ended marked background color"] = cfg.endedMarkedBg;
    out["end symbol"] = cfg.endSymbol;
    out["book symbol"] = cfg.bookSymbol;
    out["given up symbol"] = cfg.givenUpSymbol;
    out["pause symbol"] = cfg.pauseSymbol;
    out["do color marked"] = !!cfg.doColorMarked;
    out["do color empty"] = !!cfg.doColorEmpty;
    out["dot in numbers"] = !!cfg.dotInNumbers;
    out["color zero"] = cfg.zeroMode === "hide" ? false : cfg.zeroMode === "color" ? cfg.zeroColor || true : true;
    out["refresh rate"] = cfg.refreshSec;
    const cols = [];
    for (let i = 0; i < cfg.columns.length; i++) {
        const entry = cfg.columns[i];
        const def = catalogDefForEntry(entry);
        const o = {
            description: def ? stripBrText(def.overlay || def.label) : entry.name,
            present: !!entry.visible,
            name: entry.name,
            header: entry.header === null ? null : entry.header,
            color: entry.color === null ? null : entry.color,
            overlay: entry.overlay,
            absolute: !!entry.absolute,
            percent: !!entry.percent,
            subdeck: entry.subdeck !== false,
        };
        if (entry.name === "bar") o.names = (entry.names || []).slice();
        cols.push(o);
    }
    out.columns = cols;
    return out;
}

function validateV2Config(raw) {
    const errors = [];
    const boolKeys = ["dotInNumbers", "hideParent", "hideParentWhenShown", "option", "doColorEmpty", "doColorMarked", "useColors", "allowExtended", "useSql"];
    for (let i = 0; i < boolKeys.length; i++) {
        const k = boolKeys[i];
        if (raw[k] !== undefined && typeof raw[k] !== "boolean") errors.push(k + " must be a boolean");
    }
    const strKeys = ["colorEmpty", "colorEmptyDescendant", "markedBg", "endedMarkedBg", "endSymbol", "givenUpSymbol", "pauseSymbol", "bookSymbol", "defaultColumnColor", "zeroColor"];
    for (let i = 0; i < strKeys.length; i++) {
        const k = strKeys[i];
        if (raw[k] !== undefined && typeof raw[k] !== "string") errors.push(k + " must be a string");
    }
    if (raw.capValue !== undefined && raw.capValue !== null) {
        if (typeof raw.capValue !== "number" || !Number.isFinite(raw.capValue) || raw.capValue < 0) {
            errors.push("capValue must be null or a non-negative number");
        }
    }
    if (raw.zeroMode !== undefined && !["hide", "show", "dim", "color", "normal"].includes(raw.zeroMode)) {
        errors.push("zeroMode must be hide / show / dim / color");
    }
    if (raw.refreshSec !== undefined) {
        if (typeof raw.refreshSec !== "number" || !Number.isFinite(raw.refreshSec) || raw.refreshSec < 0 || raw.refreshSec > 3600) {
            errors.push("refreshSec must be a number between 0 and 3600");
        }
    }
    if (!Array.isArray(raw.columns)) {
        errors.push("columns must be an array");
    } else {
        const ids = {};
        for (let i = 0; i < raw.columns.length; i++) {
            const item = raw.columns[i];
            if (!item || typeof item !== "object" || Array.isArray(item)) {
                errors.push("columns[" + i + "] must be an object");
                continue;
            }
            let name = item.name;
            if (name === "new") name = "new today";
            if (typeof name !== "string" || !CATALOG_BY_NAME[name]) {
                errors.push("columns[" + i + "] unknown column name: " + String(item.name));
                continue;
            }
            const label = "columns[" + i + "] (" + name + ")";
            const colBool = ["visible", "absolute", "percent", "subdeck"];
            for (let k = 0; k < colBool.length; k++) {
                if (item[colBool[k]] !== undefined && typeof item[colBool[k]] !== "boolean") {
                    errors.push(label + " " + colBool[k] + " must be a boolean");
                }
            }
            if (item.header !== undefined && item.header !== null && typeof item.header !== "string") {
                errors.push(label + " header must be a string or null");
            }
            if (item.color !== undefined && item.color !== null && typeof item.color !== "string") {
                errors.push(label + " color must be a string or null");
            }
            if (item.overlay !== undefined && item.overlay !== null && item.overlay !== false && typeof item.overlay !== "string") {
                errors.push(label + " overlay must be a string, false or null");
            }
            if (item.id !== undefined) {
                if (typeof item.id !== "string" || item.id === "") errors.push(label + " id must be a non-empty string");
                else if (ids[item.id]) errors.push(label + " duplicate id: " + item.id);
                else ids[item.id] = true;
            }
            if (name === "bar" && item.names !== undefined) {
                if (!Array.isArray(item.names)) errors.push(label + " names must be an array of strings");
                else {
                    if (!item.names.length) errors.push(label + " names must not be empty");
                    for (let k = 0; k < item.names.length; k++) {
                        let nm = typeof item.names[k] === "string" ? item.names[k].trim() : "";
                        if (nm === "new") nm = "new today";
                        if (!BAR_NAME_SET[nm]) errors.push(label + " names contains an unsupported column: " + String(item.names[k]));
                    }
                }
            }
        }
    }
    if (errors.length) return { ok: false, error: errors.join("; ") };
    const clean = {};
    for (const key in raw) clean[key] = raw[key];
    clean.version = CONFIG_VERSION;
    clean.catalogVersion = CATALOG_VERSION;
    const cfg = normalizeConfig(clean);
    return { ok: true, config: cfg, format: "v2" };
}

function importDesktopConfig(raw) {
    const errors = [];
    const cfg = makeDefaultConfig();
    const boolMap = [
        ["hide values of parent decks", "hideParent"],
        ["hide values of parent decks when subdecks are shown", "hideParentWhenShown"],
        ["option", "option"],
        ["do color marked", "doColorMarked"],
        ["do color empty", "doColorEmpty"],
        ["dot in numbers", "dotInNumbers"],
    ];
    for (let i = 0; i < boolMap.length; i++) {
        const src = boolMap[i][0];
        const dst = boolMap[i][1];
        if (raw[src] !== undefined) {
            if (typeof raw[src] !== "boolean") errors.push(src + " must be a boolean");
            else cfg[dst] = raw[src];
        }
    }
    const strMap = [
        ["color empty", "colorEmpty"],
        ["color empty descendant", "colorEmptyDescendant"],
        ["marked background color", "markedBg"],
        ["ended marked background color", "endedMarkedBg"],
        ["end symbol", "endSymbol"],
        ["book symbol", "bookSymbol"],
        ["given up symbol", "givenUpSymbol"],
        ["pause symbol", "pauseSymbol"],
        ["default column color", "defaultColumnColor"],
    ];
    for (let i = 0; i < strMap.length; i++) {
        const src = strMap[i][0];
        const dst = strMap[i][1];
        if (raw[src] !== undefined && raw[src] !== null) {
            if (typeof raw[src] !== "string") errors.push(src + " must be a string");
            else cfg[dst] = raw[src];
        }
    }
    if (raw["cap value"] !== undefined) {
        if (raw["cap value"] === null) cfg.capValue = null;
        else if (typeof raw["cap value"] === "number" && Number.isFinite(raw["cap value"])) {
            cfg.capValue = raw["cap value"] < 0 ? null : Math.round(raw["cap value"]);
        } else errors.push("cap value must be a number or null");
    }
    if (raw["color zero"] !== undefined) {
        const cz = raw["color zero"];
        if (typeof cz === "boolean") cfg.zeroMode = cz ? "show" : "hide";
        else if (typeof cz === "string") {
            cfg.zeroMode = "color";
            cfg.zeroColor = cz;
        } else errors.push("color zero must be a boolean or color string");
    }
    if (raw["refresh rate"] !== undefined) {
        if (typeof raw["refresh rate"] !== "number" || !Number.isFinite(raw["refresh rate"])) errors.push("refresh rate must be a number");
        else cfg.refreshSec = clampInt(raw["refresh rate"], 0, 3600);
    }
    cfg.useSql = true;
    if (!Array.isArray(raw.columns)) {
        errors.push("columns must be an array");
    } else {
        const used = {};
        const list = [];
        for (let i = 0; i < raw.columns.length; i++) {
            const item = raw.columns[i];
            if (!item || typeof item !== "object" || Array.isArray(item)) {
                errors.push("columns[" + i + "] must be an object");
                continue;
            }
            let name = item.name;
            if (name === "new") name = "new today";
            if (typeof name !== "string" || !CATALOG_BY_NAME[name]) {
                errors.push("columns[" + i + "] unknown column name: " + String(item.name));
                continue;
            }
            const label = "columns[" + i + "] (" + name + ")";
            const base = CATALOG_BY_NAME[name][0];
            if (item.present !== undefined && typeof item.present !== "boolean") errors.push(label + " present must be a boolean");
            if (item.header !== undefined && item.header !== null && typeof item.header !== "string") errors.push(label + " header must be a string or null");
            if (item.color !== undefined && item.color !== null && typeof item.color !== "string") errors.push(label + " color must be a string or null");
            if (item.overlay !== undefined && item.overlay !== null && item.overlay !== false && typeof item.overlay !== "string") {
                errors.push(label + " overlay must be a string, false or null");
            }
            const cBools = ["absolute", "percent", "subdeck"];
            for (let k = 0; k < cBools.length; k++) {
                if (item[cBools[k]] !== undefined && typeof item[cBools[k]] !== "boolean") errors.push(label + " " + cBools[k] + " must be a boolean");
            }
            let names = null;
            if (name === "bar") {
                if (item.names !== undefined) {
                    if (!Array.isArray(item.names)) errors.push(label + " names must be an array of strings");
                    else {
                        names = [];
                        for (let k = 0; k < item.names.length; k++) {
                            let nm = typeof item.names[k] === "string" ? item.names[k].trim() : "";
                            if (nm === "new") nm = "new today";
                            if (!BAR_NAME_SET[nm]) errors.push(label + " names contains an unsupported column: " + String(item.names[k]));
                            else if (names.indexOf(nm) < 0) names.push(nm);
                        }
                        if (!names.length) errors.push(label + " names must not be empty");
                    }
                } else names = (base.names || []).slice();
            }
            const percent = item.percent === true;
            const entry = {
                id: uniqueId(base.key, used),
                name: name,
                visible: item.present !== undefined ? !!item.present : true,
                header: typeof item.header === "string" && item.header !== "" ? item.header : null,
                color: typeof item.color === "string" && item.color !== "" ? item.color : null,
                overlay: item.overlay === false ? "" : typeof item.overlay === "string" ? item.overlay : null,
                absolute: typeof item.absolute === "boolean" ? item.absolute : !percent,
                percent: percent,
                subdeck: item.subdeck !== false,
            };
            if (name === "bar") entry.names = names && names.length ? names : (base.names || []).slice();
            list.push(entry);
        }
        cfg.columns = list;
    }
    if (errors.length) return { ok: false, error: errors.join("; ") };
    cfg.version = CONFIG_VERSION;
    cfg.catalogVersion = CATALOG_VERSION;
    return { ok: true, config: cfg, format: "desktop" };
}

function importLegacyWebConfig(raw) {
    if (!Array.isArray(raw.columns)) return null;
    const oldKnown = { today: 1, new: 1, learn: 1, review: 1, cards: 1, marked: 1, suspended: 1, buried: 1, flags: 1, bar: 1 };
    for (let i = 0; i < raw.columns.length; i++) {
        const item = raw.columns[i];
        const id = typeof item === "string" ? item : item && typeof item === "object" ? item.id || item.name : null;
        if (typeof id !== "string" || (!oldKnown[id] && !CATALOG_BY_NAME[id])) {
            return { ok: false, error: "Legacy web config columns[" + i + "] contains an unknown column id: " + String(id) };
        }
    }
    return { ok: true, config: migrateLegacyConfig(raw), format: "v1" };
}

function looksLikeDesktopConfig(raw) {
    if ("hide values of parent decks" in raw || "cap value" in raw || "color empty" in raw || "do color empty" in raw || "dot in numbers" in raw) return true;
    if (Array.isArray(raw.columns)) {
        for (let i = 0; i < raw.columns.length; i++) {
            const item = raw.columns[i];
            if (!item || typeof item !== "object") continue;
            if ("present" in item || "description" in item) return true;
            if (typeof item.name === "string" && !("id" in item) && !("visible" in item)) return true;
        }
    }
    return false;
}

function parseConfigJsonText(text) {
    let clean = String(text === null || text === undefined ? "" : text).replace(/^\uFEFF/, "").trim();
    if (!clean) return { ok: false, error: "Configuration is empty" };
    let parsed;
    try {
        parsed = JSON.parse(clean);
    } catch (err) {
        return { ok: false, error: "JSON syntax error: " + errorMessage(err) };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "Configuration must be a JSON object" };
    }
    if (parsed.version === CONFIG_VERSION) return validateV2Config(parsed);
    if (looksLikeDesktopConfig(parsed)) return importDesktopConfig(parsed);
    if (Array.isArray(parsed.columns)) {
        const legacy = importLegacyWebConfig(parsed);
        if (legacy) return legacy;
    }
    return { ok: false, error: "Unsupported config format: expected this plugin's config (version: 2), a legacy web config, or the desktop plugin's config.json format" };
}

function bytesToString(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[" || trimmed === "null") return value;
        if (typeof atob === "function") {
            try {
                const bin = atob(value);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                return new TextDecoder().decode(bytes);
            } catch (err) {
                // Continue treating the value as a plain string.
            }
        }
        return value;
    }
    if (typeof TextDecoder !== "undefined") {
        try {
            if (value instanceof Uint8Array) return new TextDecoder().decode(value);
            if (Array.isArray(value)) return new TextDecoder().decode(new Uint8Array(value));
            if (value && value.type === "Buffer" && Array.isArray(value.data)) return new TextDecoder().decode(new Uint8Array(value.data));
            if (value.data && Array.isArray(value.data)) return new TextDecoder().decode(new Uint8Array(value.data));
            if (value && typeof value.length === "number") return new TextDecoder().decode(new Uint8Array(value));
        } catch (err) {
            // Ignore decode failures.
        }
    }
    return "";
}

function stringToBytes(str) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
    const bytes = [];
    for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xff);
    return bytes;
}

export default function setup(api) {
    if (!api || typeof api !== "object" || typeof document === "undefined") {
        return function () {};
    }

    let disposed = false;
    let config = loadConfig();
    let panel = null;
    let observer = null;
    let removeStyle = null;
    let jsonDraft = null;
    let jsonStatus = "";
    let jsonStatusError = false;
    let panelDrag = null;
    let headerDrag = null;
    let suppressHeaderClickUntil = 0;
    let tooltipEl = null;
    let tooltipBody = null;
    let tooltipMeta = null;
    let hoverTipTarget = null;
    let focusTipTarget = null;
    let activeTipTarget = null;

    const state = {
        tree: { status: "idle", error: "", at: 0, count: 0, map: new Map() },
        oversize: false,
        statsDays: 1,
        epoch: 1,
        searchCache: new Map(),
        searchFail: new Map(),
        statsCache: new Map(),
        statsFail: new Map(),
        optionCache: new Map(),
        optionFail: new Map(),
        optionConfigCache: new Map(),
        health: {
            cards: { unavailable: false, lastError: "", errors: 0 },
            notes: { unavailable: false, lastError: "", errors: 0 },
            stats: { unavailable: false, lastError: "", errors: 0 },
            option: { unavailable: false, lastError: "", errors: 0 },
        },
        jobsPending: new Map(),
        jobsInflight: new Set(),
        activeJobs: 0,
        lastBaseSig: "",
        lastTreeAttempt: 0,
        lastHealthReset: 0,
        timer: 0,
        treeDebounce: 0,
        sqlDebounce: 0,
        raf: 0,
        refreshInFlight: false,
        refreshAgain: false,
        sql: {
            status: "idle",
            error: "",
            at: 0,
            fetching: false,
            fetchAgain: false,
            data: null,
            requestedSig: "",
            lastAttempt: 0,
        },
    };

    try {
        removeStaleArtifacts();
    } catch (err) {
        // Ignore stale-cleanup errors.
    }

    try {
        if (typeof api.addGlobalStyle === "function") removeStyle = api.addGlobalStyle(CSS);
    } catch (err) {
        removeStyle = null;
    }

    try {
        ensureTooltipEl();
    } catch (err) {
        tooltipEl = null;
    }

    function saveConfig() {
        persistConfig(config);
    }

    function okResult(value) {
        return { ok: true, value: value };
    }

    function pendingResult() {
        return { ok: false, status: "loading" };
    }

    function errorResult(message) {
        return { ok: false, status: "error", message: message || "" };
    }

    function coreReady() {
        try {
            return !!(api && api.anki);
        } catch (err) {
            return false;
        }
    }

    function hasTable() {
        return document.querySelector(TABLE_SELECTOR) !== null;
    }

    function sourceUsable(src) {
        if (src === "option") {
            return !!(config.option && coreReady() && !state.oversize && !state.health.option.unavailable);
        }
        if (!config.allowExtended || !coreReady() || state.oversize) return false;
        const h = state.health[src];
        return !(h && h.unavailable);
    }

    function sourceReason(src) {
        if (src === "option") {
            if (!config.option) return "Option group disabled";
            if (!coreReady()) return "Core not ready";
            if (state.oversize) return "Too many deck rows";
            const h = state.health.option;
            if (h.unavailable) return h.lastError ? "Repeated failures (" + h.lastError + ")" : "Repeated failures";
            return "Unavailable";
        }
        if (!config.allowExtended) return "Extended statistics disabled";
        if (!coreReady()) return "Core not ready";
        if (state.oversize) return "Too many deck rows (over " + MAX_EXT_ROWS + " rows)";
        const h = state.health[src];
        if (h && h.unavailable) return h.lastError ? "Repeated failures (" + h.lastError + ")" : "Repeated failures";
        return "Unavailable";
    }

    function softResetHealth() {
        const sources = ["cards", "notes", "stats", "option"];
        for (let i = 0; i < sources.length; i++) {
            const h = state.health[sources[i]];
            h.unavailable = false;
            h.lastError = "";
            h.errors = 0;
        }
        state.searchFail.clear();
        state.statsFail.clear();
        state.optionFail.clear();
    }

    function clearAllCaches() {
        state.epoch += 1;
        state.searchCache.clear();
        state.statsCache.clear();
        state.optionCache.clear();
        state.optionConfigCache.clear();
        state.jobsPending.clear();
        softResetHealth();
        state.sql.data = null;
        state.sql.requestedSig = "";
        if (state.sql.status === "ok" || state.sql.status === "error" || state.sql.status === "loading") state.sql.status = "idle";
        state.sql.error = "";
    }

    /* ---------------- Read-only SQL exact statistics: RPC helpers and snapshot ---------------- */

    function decodeDbResponse(res) {
        let raw = res;
        if (res && typeof res === "object" && !(res instanceof Uint8Array) && !Array.isArray(res) && res.json !== undefined) raw = res.json;
        if (Array.isArray(raw)) {
            if (raw.length === 0) return [];
            if (Array.isArray(raw[0])) return raw;
        }
        if (raw && typeof raw === "object" && !(raw instanceof Uint8Array) && Array.isArray(raw.rows)) return raw.rows;
        if (typeof raw === "string") {
            const trimmed = raw.trim();
            if (!trimmed) throw new Error("Database query returned an empty response");
            if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") return JSON.parse(trimmed);
            const decoded = bytesToString(raw).trim();
            if (!decoded) throw new Error("Database query returned an empty response");
            return JSON.parse(decoded);
        }
        const text = bytesToString(raw).trim();
        if (!text) throw new Error("Database query returned an empty response");
        return JSON.parse(text);
    }

    function dbRun(request) {
        let payload;
        try {
            payload = stringToBytes(JSON.stringify(request));
        } catch (err) {
            return Promise.reject(err);
        }
        return Promise.resolve()
            .then(function () {
                if (typeof api.rpc !== "function") throw new Error("RPC unavailable");
                return api.rpc("AnkidroidService", "RunDbCommand", { json: payload });
            })
            .then(decodeDbResponse);
    }

    function dbQuery(sql, args) {
        return dbRun({ kind: "query", sql: sql, args: args || [], first_row_only: false }).then(function (res) {
            if (Array.isArray(res)) return res;
            if (res && Array.isArray(res.rows)) return res.rows;
            return [];
        });
    }

    function nameSqlParts(name, needs) {
        if (name === "notes" || name === "notes/cards") needs.notes = true;
        else if (name === "marked") needs.marked = true;
        else if (name === "leech") needs.leech = true;
        else if (name === "repeated" || name === "repeated today" || name === "reviewed today/repeated today") needs.repeated = true;
    }

    function computeSqlNeeds() {
        const needs = { repeated: false, notes: false, marked: false, leech: false };
        if (config.useColors && config.doColorMarked) needs.marked = true;
        for (let i = 0; i < config.columns.length; i++) {
            const entry = config.columns[i];
            if (!entry.visible) continue;
            if (entry.name === "bar") {
                const names = entry.names || [];
                for (let j = 0; j < names.length; j++) nameSqlParts(names[j], needs);
            } else nameSqlParts(entry.name, needs);
        }
        return needs;
    }

    function sqlNeedSig(needs) {
        return (needs.repeated ? "R" : "-") + (needs.notes ? "N" : "-") + (needs.marked ? "M" : "-") + (needs.leech ? "L" : "-");
    }

    function sqlModeExpected() {
        return !!(config.useSql && coreReady() && typeof api.rpc === "function");
    }

    function sqlCanUse() {
        return !!(config.useSql && coreReady() && state.sql.status === "ok" && state.sql.data);
    }

    function refreshSqlSoon(delay) {
        if (disposed) return;
        if (state.sqlDebounce) {
            window.clearTimeout(state.sqlDebounce);
            state.sqlDebounce = 0;
        }
        state.sqlDebounce = window.setTimeout(function () {
            state.sqlDebounce = 0;
            if (disposed) return;
            refreshSql();
        }, Math.max(0, delay || 0));
    }

    function sqlBuildSnapshot(meta, needs, results, needSig) {
        const snap = {
            today: meta.today,
            nextDayAt: meta.nextDayAt,
            learnAheadSecs: meta.learnAhead,
            nowSecs: meta.nowSecs,
            cutoff: meta.cutoff,
            own: new Map(),
            repeatedTodayOwn: new Map(),
            repeatedAllOwn: new Map(),
            notesOwn: new Map(),
            multiNotes: new Map(),
            markedSets: null,
            leechSets: null,
            parts: { repeated: false, notes: false, marked: false, leech: false },
            requestedSig: needSig,
            partial: false,
            subAgg: new Map(),
            subNotes: new Map(),
            subMarked: new Map(),
            subLeech: new Map(),
            treeMap: null,
            at: Date.now(),
        };
        let idx = 0;
        const cardsRes = results[idx++];
        if (!cardsRes || !cardsRes.ok) throw new Error((cardsRes && cardsRes.error) || "cards query failed");
        const rows = cardsRes.rows || [];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const did = Number(row[0]);
            if (!Number.isFinite(did)) continue;
            const obj = sqlEmptyOwn();
            for (let k = 0; k < SQL_CARD_FIELDS.length; k++) {
                const v = Number(row[k + 1]);
                obj[SQL_CARD_FIELDS[k]] = Number.isFinite(v) ? v : 0;
            }
            const nd = Number(row[SQL_NEXT_LEARN_INDEX]);
            obj.nextLearnDue = Number.isFinite(nd) ? nd : 0;
            snap.own.set(did, obj);
        }
        if (needs.repeated) {
            const rt = results[idx++];
            const ra = results[idx++];
            if (rt && rt.ok && ra && ra.ok) {
                snap.parts.repeated = true;
                const tr = rt.rows || [];
                for (let i = 0; i < tr.length; i++) {
                    const did = Number(tr[i][0]);
                    const c = Number(tr[i][1]);
                    if (Number.isFinite(did)) snap.repeatedTodayOwn.set(did, Number.isFinite(c) ? c : 0);
                }
                const ar = ra.rows || [];
                for (let i = 0; i < ar.length; i++) {
                    const did = Number(ar[i][0]);
                    const c = Number(ar[i][1]);
                    if (Number.isFinite(did)) snap.repeatedAllOwn.set(did, Number.isFinite(c) ? c : 0);
                }
            } else snap.partial = true;
        }
        if (needs.notes) {
            const no = results[idx++];
            const mn = results[idx++];
            if (no && no.ok && mn && mn.ok) {
                snap.parts.notes = true;
                const nr = no.rows || [];
                for (let i = 0; i < nr.length; i++) {
                    const did = Number(nr[i][0]);
                    const c = Number(nr[i][1]);
                    if (Number.isFinite(did)) snap.notesOwn.set(did, Number.isFinite(c) ? c : 0);
                }
                const mr = mn.rows || [];
                for (let i = 0; i < mr.length; i++) {
                    const nid = Number(mr[i][0]);
                    const did = Number(mr[i][1]);
                    if (!Number.isFinite(nid) || !Number.isFinite(did)) continue;
                    let list = snap.multiNotes.get(nid);
                    if (!list) {
                        list = [];
                        snap.multiNotes.set(nid, list);
                    }
                    if (list.indexOf(did) < 0) list.push(did);
                }
            } else snap.partial = true;
        }
        if (needs.marked) {
            const mk = results[idx++];
            if (mk && mk.ok) {
                snap.parts.marked = true;
                snap.markedSets = new Map();
                const mr = mk.rows || [];
                for (let i = 0; i < mr.length; i++) {
                    const did = Number(mr[i][0]);
                    const nid = Number(mr[i][1]);
                    if (!Number.isFinite(did) || !Number.isFinite(nid)) continue;
                    let set = snap.markedSets.get(did);
                    if (!set) {
                        set = new Set();
                        snap.markedSets.set(did, set);
                    }
                    set.add(nid);
                }
            } else snap.partial = true;
        }
        if (needs.leech) {
            const lc = results[idx++];
            if (lc && lc.ok) {
                snap.parts.leech = true;
                snap.leechSets = new Map();
                const lr = lc.rows || [];
                for (let i = 0; i < lr.length; i++) {
                    const did = Number(lr[i][0]);
                    const nid = Number(lr[i][1]);
                    if (!Number.isFinite(did) || !Number.isFinite(nid)) continue;
                    let set = snap.leechSets.get(did);
                    if (!set) {
                        set = new Set();
                        snap.leechSets.set(did, set);
                    }
                    set.add(nid);
                }
            } else snap.partial = true;
        }
        return snap;
    }

    function refreshSql() {
        if (disposed) return;
        if (!hasTable()) return;
        state.sql.lastAttempt = Date.now();
        if (!config.useSql) {
            state.sql.status = "disabled";
            state.sql.error = "";
            state.sql.data = null;
            scheduleSync();
            return;
        }
        if (!coreReady() || typeof api.rpc !== "function") {
            state.sql.status = "unavailable";
            state.sql.error = typeof api.rpc !== "function" ? "RPC unavailable" : "Core not ready";
            state.sql.data = null;
            scheduleSync();
            return;
        }
        if (state.sql.fetching) {
            state.sql.fetchAgain = true;
            return;
        }
        state.sql.fetching = true;
        const epoch = state.epoch;
        if (!state.sql.data) state.sql.status = "loading";
        scheduleSync();
        const needs = computeSqlNeeds();
        const needSig = sqlNeedSig(needs);
        const attempt = state.sql.lastAttempt;
        const timingPromise = api.rpc("SchedulerService", "SchedTimingToday", {});
        const prefsPromise = api.rpc("ConfigService", "GetPreferences", {}).catch(function () {
            return null;
        });
        Promise.all([timingPromise, prefsPromise])
            .then(function (arr) {
                if (disposed || state.epoch !== epoch || state.sql.lastAttempt !== attempt) return null;
                const timing = arr[0] || {};
                const prefs = arr[1];
                const today = Number(timing.daysElapsed) || 0;
                const nextDayAt = Number(timing.nextDayAt) || 0;
                let learnAhead = 1200;
                if (
                    prefs &&
                    prefs.scheduling &&
                    prefs.scheduling.learnAheadSecs !== undefined &&
                    Number.isFinite(Number(prefs.scheduling.learnAheadSecs))
                ) {
                    learnAhead = Number(prefs.scheduling.learnAheadSecs);
                }
                const nowSecs = Math.floor(Date.now() / 1000);
                const cutoff = nowSecs + learnAhead;
                const tomorrow = today + 1;
                const yesterdayLimitMs = (nextDayAt - 86400) * 1000;
                const meta = { today: today, nextDayAt: nextDayAt, learnAhead: learnAhead, nowSecs: nowSecs, cutoff: cutoff };
                function capture(sql, args) {
                    return dbQuery(sql, args).then(
                        function (rows) {
                            return { ok: true, rows: rows };
                        },
                        function (err) {
                            return { ok: false, error: errorMessage(err) };
                        }
                    );
                }
                const tasks = [capture(SQL_CARDS_SQL, [today, cutoff, tomorrow])];
                if (needs.repeated) {
                    tasks.push(capture(SQL_REPEATED_TODAY_SQL, [yesterdayLimitMs]));
                    tasks.push(capture(SQL_REPEATED_ALL_SQL, []));
                }
                if (needs.notes) {
                    tasks.push(capture(SQL_NOTES_OWN_SQL, []));
                    tasks.push(capture(SQL_MULTI_NOTES_SQL, []));
                }
                if (needs.marked) tasks.push(capture(SQL_MARKED_SQL, []));
                if (needs.leech) tasks.push(capture(SQL_LEECH_SQL, []));
                return Promise.all(tasks).then(function (results) {
                    if (disposed || state.epoch !== epoch || state.sql.lastAttempt !== attempt) return null;
                    return sqlBuildSnapshot(meta, needs, results, needSig);
                });
            })
            .then(function (snap) {
                if (!snap || disposed || state.epoch !== epoch || state.sql.lastAttempt !== attempt) return;
                state.sql.data = snap;
                state.sql.status = "ok";
                state.sql.error = "";
                state.sql.at = Date.now();
                state.sql.requestedSig = needSig;
            })
            .catch(function (err) {
                if (disposed || state.epoch !== epoch || state.sql.lastAttempt !== attempt) return;
                state.sql.status = "error";
                state.sql.error = errorMessage(err);
                state.sql.data = null;
                state.sql.requestedSig = "";
            })
            .then(function () {
                state.sql.fetching = false;
                if (disposed) return;
                scheduleSync();
                if (state.sql.fetchAgain) {
                    state.sql.fetchAgain = false;
                    refreshSqlSoon(120);
                }
            });
    }

    function sqlEmptyOwnCached() {
        return sqlEmptyOwn();
    }

    function sqlAggFor(ctx, scope) {
        const data = state.sql.data;
        if (!data) return null;
        if (scope === "own") {
            const own = data.own.get(ctx.deckId);
            return own || sqlEmptyOwnCached();
        }
        const info = ctx.info;
        if (!info) return null;
        if (data.treeMap !== state.tree.map) {
            data.treeMap = state.tree.map;
            data.subAgg.clear();
            data.subNotes.clear();
            data.subMarked.clear();
            data.subLeech.clear();
        }
        let agg = data.subAgg.get(info.id);
        if (agg) return agg;
        agg = sqlEmptyOwn();
        const ids = info.descIds || [info.id];
        for (let i = 0; i < ids.length; i++) {
            const o = data.own.get(ids[i]);
            if (!o) continue;
            for (let k = 0; k < SQL_CARD_FIELDS.length; k++) {
                const f = SQL_CARD_FIELDS[k];
                agg[f] += o[f];
            }
            if (o.nextLearnDue && (!agg.nextLearnDue || o.nextLearnDue < agg.nextLearnDue)) agg.nextLearnDue = o.nextLearnDue;
        }
        data.subAgg.set(info.id, agg);
        return agg;
    }

    function sqlNotesCountFor(ctx, scope) {
        const data = state.sql.data;
        if (!data || !data.parts.notes) return null;
        if (scope === "own") return data.notesOwn.get(ctx.deckId) || 0;
        const info = ctx.info;
        if (!info) return null;
        if (data.treeMap !== state.tree.map) sqlAggFor(ctx, scope);
        if (data.subNotes.has(info.id)) return data.subNotes.get(info.id);
        const ids = info.descIds || [info.id];
        let total = 0;
        for (let i = 0; i < ids.length; i++) total += data.notesOwn.get(ids[i]) || 0;
        if (data.multiNotes.size > 0) {
            const idSet = {};
            for (let i = 0; i < ids.length; i++) idSet[ids[i]] = true;
            data.multiNotes.forEach(function (dids) {
                let k = 0;
                for (let j = 0; j < dids.length; j++) if (idSet[dids[j]]) k += 1;
                if (k > 1) total -= k - 1;
            });
        }
        data.subNotes.set(info.id, total);
        return total;
    }

    function sqlSetCountFor(ctx, scope, which) {
        const data = state.sql.data;
        if (!data) return null;
        const sets = which === "marked" ? data.markedSets : data.leechSets;
        if (!data.parts[which] || !sets) return null;
        if (scope === "own") {
            const s = sets.get(ctx.deckId);
            return s ? s.size : 0;
        }
        const info = ctx.info;
        if (!info) return null;
        if (data.treeMap !== state.tree.map) sqlAggFor(ctx, scope);
        const memo = which === "marked" ? data.subMarked : data.subLeech;
        if (memo.has(info.id)) return memo.get(info.id);
        const ids = info.descIds || [info.id];
        const seen = new Set();
        for (let i = 0; i < ids.length; i++) {
            const s = sets.get(ids[i]);
            if (!s) continue;
            s.forEach(function (v) {
                seen.add(v);
            });
        }
        const count = seen.size;
        memo.set(info.id, count);
        return count;
    }

    const SQL_FALLBACK = { ok: false, status: "fallback" };

    function sqlRepeatedCountFor(ctx, scope, which) {
        const data = state.sql.data;
        if (!data || !data.parts.repeated) return null;
        const map = which === "all" ? data.repeatedAllOwn : data.repeatedTodayOwn;
        if (scope === "own") return map.get(ctx.deckId) || 0;
        const info = ctx.info;
        if (!info) return null;
        const ids = info.descIds || [info.id];
        let total = 0;
        for (let i = 0; i < ids.length; i++) total += map.get(ids[i]) || 0;
        return total;
    }

    function sqlMetric(ctx, name, scope) {
        const data = state.sql.data;
        if (!data) return null;
        const info = ctx.info;
        const agg = function () {
            return sqlAggFor(ctx, scope);
        };
        switch (name) {
            case "new today":
            case "new": {
                if (!info) return SQL_FALLBACK;
                if (scope === "sub") return okResult(info.newCount);
                let sum = 0;
                for (let i = 0; i < info.childIds.length; i++) {
                    const c = state.tree.map.get(info.childIds[i]);
                    if (c) sum += c.newCount;
                }
                return okResult(Math.max(0, info.newCount - sum));
            }
            case "review today": {
                if (!info) return SQL_FALLBACK;
                if (scope === "sub") return okResult(info.reviewCount);
                let sum = 0;
                for (let i = 0; i < info.childIds.length; i++) {
                    const c = state.tree.map.get(info.childIds[i]);
                    if (c) sum += c.reviewCount;
                }
                return okResult(Math.max(0, info.reviewCount - sum));
            }
            case "learning now": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_now_today + a.learn_today_past);
            }
            case "learning later today": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_later_today);
            }
            case "learning future": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_future);
            }
            case "learning later": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_later_today + a.learn_future);
            }
            case "learning card": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_now_today + a.learn_today_past + a.learn_later_today + a.learn_future);
            }
            case "learning today": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.learn_later_today + a.learn_now_today + a.learn_today_past);
            }
            case "review due": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.review_due);
            }
            case "review later": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                const rt = sqlMetric(ctx, "review today", scope);
                if (!rt || !rt.ok) return SQL_FALLBACK;
                return okResult(Math.max(0, a.review_due - rt.value));
            }
            case "unseen": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.unseen);
            }
            case "unseen later": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                const nt = sqlMetric(ctx, "new today", scope);
                if (!nt || !nt.ok) return SQL_FALLBACK;
                return okResult(Math.max(0, a.unseen - nt.value));
            }
            case "cards seen today": {
                const lt = sqlMetric(ctx, "learning today", scope);
                if (!lt || !lt.ok) return SQL_FALLBACK;
                const rt = sqlMetric(ctx, "review today", scope);
                if (!rt || !rt.ok) return SQL_FALLBACK;
                return okResult(lt.value + rt.value);
            }
            case "today": {
                const cs = sqlMetric(ctx, "cards seen today", scope);
                if (!cs || !cs.ok) return SQL_FALLBACK;
                const nt = sqlMetric(ctx, "new today", scope);
                if (!nt || !nt.ok) return SQL_FALLBACK;
                return okResult(cs.value + nt.value);
            }
            case "cards": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a.cards);
            }
            case "buried":
            case "suspended":
            case "undue":
            case "mature":
            case "young":
            case "reviewed today":
            case "due tomorrow": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a[name === "reviewed today" ? "reviewed_today" : name === "due tomorrow" ? "due_tomorrow" : name]);
            }
            case "flag 0":
            case "flag 1":
            case "flag 2":
            case "flag 3":
            case "flag 4": {
                const a = agg();
                if (!a) return SQL_FALLBACK;
                return okResult(a["flag" + name.slice(5)]);
            }
            case "notes": {
                const c = sqlNotesCountFor(ctx, scope);
                return c === null ? SQL_FALLBACK : okResult(c);
            }
            case "marked": {
                const c = sqlSetCountFor(ctx, scope, "marked");
                return c === null ? SQL_FALLBACK : okResult(c);
            }
            case "leech": {
                const c = sqlSetCountFor(ctx, scope, "leech");
                return c === null ? SQL_FALLBACK : okResult(c);
            }
            case "repeated today": {
                const c = sqlRepeatedCountFor(ctx, scope, "today");
                return c === null ? SQL_FALLBACK : okResult(c);
            }
            case "repeated": {
                const c = sqlRepeatedCountFor(ctx, scope, "all");
                return c === null ? SQL_FALLBACK : okResult(c);
            }
            default:
                return null;
        }
    }

    function sqlTimeDueFor(ctx, scope) {
        const data = state.sql.data;
        if (!data) return 0;
        if (scope === "own") {
            const own = data.own.get(ctx.deckId);
            return own ? own.nextLearnDue || 0 : 0;
        }
        const a = sqlAggFor(ctx, scope);
        return a ? a.nextLearnDue || 0 : 0;
    }

    function sqlCountdownText(ctx, scope) {
        if (!sqlCanUse()) return "";
        const due = sqlTimeDueFor(ctx, scope);
        if (!due) return "";
        let remaining = due - Math.floor(Date.now() / 1000);
        if (remaining < 0) remaining = 0;
        if (remaining >= 60) return "[" + Math.floor(remaining / 60) + "m]";
        return "[" + remaining + "s]";
    }

    function recordJobError(key, err) {
        const src = key.split("|")[0];
        const message = errorMessage(err);
        const now = Date.now();
        if (src === "cards" || src === "notes") state.searchFail.set(key, { at: now, message: message });
        else if (src === "stats") state.statsFail.set(key, { at: now, message: message });
        else if (src === "option") state.optionFail.set(key, { at: now, message: message });
        const h = state.health[src] || state.health.cards;
        h.errors += 1;
        h.lastError = message;
        if (h.errors >= 3) h.unavailable = true;
    }

    function enqueueJob(key, run) {
        if (disposed) return;
        if (state.jobsPending.has(key) || state.jobsInflight.has(key)) return;
        state.jobsPending.set(key, run);
        pumpJobs();
    }

    function pumpJobs() {
        if (disposed) return;
        while (state.activeJobs < MAX_CONCURRENT_JOBS && state.jobsPending.size > 0) {
            const first = state.jobsPending.keys().next();
            if (first.done) break;
            const key = first.value;
            const run = state.jobsPending.get(key);
            state.jobsPending.delete(key);
            if (state.jobsInflight.has(key)) continue;
            state.jobsInflight.add(key);
            state.activeJobs += 1;
            const epoch = state.epoch;
            let promise;
            try {
                promise = Promise.resolve(run(epoch));
            } catch (err) {
                promise = Promise.reject(err);
            }
            Promise.resolve(promise)
                .catch(function (err) {
                    if (disposed || state.epoch !== epoch) return;
                    recordJobError(key, err);
                })
                .then(function () {
                    state.activeJobs = Math.max(0, state.activeJobs - 1);
                    state.jobsInflight.delete(key);
                    if (disposed) return;
                    scheduleSync();
                    pumpJobs();
                });
        }
    }

    function enqueueSearch(kind, search, key) {
        enqueueJob(key, function (epoch) {
            const method = kind === "notes" ? "SearchNotes" : "SearchCards";
            return api.rpc("SearchService", method, { search: search }).then(function (res) {
                if (disposed || state.epoch !== epoch) return;
                if (!res || typeof res !== "object") throw new Error("Unexpected search statistics response format");
                const count = Array.isArray(res.ids) ? res.ids.length : 0;
                state.searchCache.set(key, { count: count, at: Date.now() });
                state.searchFail.delete(key);
                const h = state.health[kind];
                if (h) {
                    h.errors = 0;
                    h.lastError = "";
                }
            });
        });
    }

    function readSearch(kind, search) {
        if (!sourceUsable(kind)) return errorResult(sourceReason(kind));
        const key = kind + "|" + search;
        const now = Date.now();
        const ttl = kind === "notes" ? NOTES_TTL_MS : SEARCH_TTL_MS;
        const cached = state.searchCache.get(key);
        if (cached) {
            if (now - cached.at >= ttl) enqueueSearch(kind, search, key);
            return okResult(cached.count);
        }
        const failed = state.searchFail.get(key);
        if (failed && now - failed.at < FAIL_TTL_MS) return errorResult(failed.message || "Search statistics failed");
        if (state.jobsPending.has(key) || state.jobsInflight.has(key)) return pendingResult();
        enqueueSearch(kind, search, key);
        return pendingResult();
    }

    function sumReviewCount(entry) {
        if (typeof entry === "number") return entry;
        if (!entry || typeof entry !== "object") return 0;
        let total = 0;
        const keys = Object.keys(entry);
        for (let i = 0; i < keys.length; i++) {
            const v = entry[keys[i]];
            if (typeof v === "number" && Number.isFinite(v)) total += v;
        }
        return total;
    }

    function enqueueStats(search, days, key) {
        enqueueJob(key, function (epoch) {
            return api.rpc("StatsService", "Graphs", { search: search, days: days }).then(function (res) {
                if (disposed || state.epoch !== epoch) return;
                if (!res || typeof res !== "object") throw new Error("Unexpected graphs response format");
                const reviews = res.reviews && res.reviews.count && typeof res.reviews.count === "object" ? res.reviews.count : {};
                let today = 0;
                let all = 0;
                const keys = Object.keys(reviews);
                for (let i = 0; i < keys.length; i++) {
                    const sum = sumReviewCount(reviews[keys[i]]);
                    all += sum;
                    if (keys[i] === "0") today = sum;
                }
                state.statsCache.set(key, { today: today, all: all, at: Date.now() });
                state.statsFail.delete(key);
                state.health.stats.errors = 0;
                state.health.stats.lastError = "";
            });
        });
    }

    function readStats(search, days) {
        if (!sourceUsable("stats")) return errorResult(sourceReason("stats"));
        const key = "stats|" + search + "|" + days;
        const now = Date.now();
        const ttl = days === 0 ? STATS_TTL_LONG_MS : STATS_TTL_SHORT_MS;
        const cached = state.statsCache.get(key);
        if (cached) {
            if (now - cached.at >= ttl) enqueueStats(search, days, key);
            return okResult({ today: cached.today, all: cached.all });
        }
        const failed = state.statsFail.get(key);
        if (failed && now - failed.at < FAIL_TTL_MS) return errorResult(failed.message || "Statistics failed");
        if (state.jobsPending.has(key) || state.jobsInflight.has(key)) return pendingResult();
        enqueueStats(search, days, key);
        return pendingResult();
    }

    function enqueueOption(deckId, key) {
        enqueueJob(key, function (epoch) {
            return api.rpc("DecksService", "GetDeck", { did: deckId }).then(function (deck) {
                if (disposed || state.epoch !== epoch) return;
                if (!deck || typeof deck !== "object") throw new Error("Deck not found");
                if (deck.filtered) {
                    state.optionCache.set(key, { name: "Filtered", at: Date.now() });
                    state.optionFail.delete(key);
                    state.health.option.errors = 0;
                    state.health.option.lastError = "";
                    return;
                }
                const rawId = deck.normal && deck.normal.configId !== undefined ? Number(deck.normal.configId) : 0;
                if (!Number.isFinite(rawId) || rawId <= 0) throw new Error("Deck option group not found");
                const cachedCfg = state.optionConfigCache.get(rawId);
                const namePromise =
                    cachedCfg && Date.now() - cachedCfg.at < OPTION_TTL_MS
                        ? Promise.resolve(cachedCfg.name)
                        : api.rpc("DeckConfigService", "GetDeckConfig", { dcid: rawId }).then(function (cfg) {
                              if (disposed || state.epoch !== epoch) return null;
                              const nm = cfg && typeof cfg.name === "string" ? cfg.name : "#" + rawId;
                              state.optionConfigCache.set(rawId, { name: nm, at: Date.now() });
                              return nm;
                          });
                return namePromise.then(function (name) {
                    if (disposed || state.epoch !== epoch || name === null) return;
                    state.optionCache.set(key, { name: name, at: Date.now() });
                    state.optionFail.delete(key);
                    state.health.option.errors = 0;
                    state.health.option.lastError = "";
                });
            });
        });
    }

    function readOption(deckId, info) {
        if (!config.option) return errorResult("Option group display disabled");
        if (info && info.filtered) return okResult("Filtered");
        if (!sourceUsable("option")) return errorResult(sourceReason("option"));
        const key = "option|" + deckId;
        const now = Date.now();
        const cached = state.optionCache.get(key);
        if (cached) {
            if (now - cached.at >= OPTION_TTL_MS) enqueueOption(deckId, key);
            return okResult(cached.name);
        }
        const failed = state.optionFail.get(key);
        if (failed && now - failed.at < FAIL_TTL_MS) return errorResult(failed.message || "Failed to read option group");
        if (state.jobsPending.has(key) || state.jobsInflight.has(key)) return pendingResult();
        enqueueOption(deckId, key);
        return pendingResult();
    }

    function readBaseCounts(row, deckId) {
        const pick = function (kind, idx) {
            const byId = row.querySelector('[data-testid="deck-count-' + kind + "-" + deckId + '"]');
            if (byId) {
                const n = parseInt(String(byId.textContent || "").replace(/[^0-9-]/g, ""), 10);
                return Number.isFinite(n) ? n : null;
            }
            const spans = row.querySelectorAll("td.deck-row__count > span");
            const fallback = spans[idx];
            if (fallback) {
                const n = parseInt(String(fallback.textContent || "").replace(/[^0-9-]/g, ""), 10);
                return Number.isFinite(n) ? n : null;
            }
            return null;
        };
        return { new: pick("new", 0), learn: pick("learn", 1), review: pick("review", 2) };
    }

    function buildRowContext(row) {
        const deckId = Number(row.getAttribute("data-deck-id"));
        if (!Number.isFinite(deckId)) return null;
        const info = state.tree.map.get(deckId) || null;
        let domName = "";
        let domLevel = 0;
        try {
            const link = row.querySelector(".deck-row__name");
            if (link) {
                const t = link.getAttribute("title");
                if (t) domName = String(t);
            }
            const indent = row.querySelector(".deck-row__indent");
            if (indent) {
                const w = parseFloat(indent.style.width || "0");
                if (Number.isFinite(w) && w >= 0) domLevel = Math.round(w / 22) + 1;
            }
        } catch (err) {
            // Ignore DOM observation errors.
        }
        const domBase = readBaseCounts(row, deckId);
        const treePending = state.tree.status === "idle" || state.tree.status === "loading";
        return {
            row: row,
            deckId: deckId,
            info: info,
            domName: domName,
            domLevel: domLevel || 1,
            domBase: domBase,
            memo: new Map(),
            statsDays: state.statsDays,
            treePending: treePending,
        };
    }

    function treeMissing(ctx) {
        if (ctx.treePending) return pendingResult();
        return errorResult(state.tree.error || "Deck tree unavailable");
    }

    function treeValue(ctx, scope, pick, pickDom) {
        if (ctx.info) return okResult(pick(ctx.info));
        if (pickDom) {
            const v = pickDom(ctx.domBase);
            if (v !== null && v !== undefined && Number.isFinite(v)) return okResult(v);
        }
        return treeMissing(ctx);
    }

    function sumResults(results) {
        let total = 0;
        for (let i = 0; i < results.length; i++) {
            const r = results[i];
            if (!r.ok) return r;
            total += r.value;
        }
        return okResult(total);
    }

    function subtractResults(a, b) {
        if (!a.ok) return a;
        if (!b.ok) return b;
        return okResult(Math.max(0, a.value - b.value));
    }

    function scopeSearch(ctx, scope) {
        if (scope === "own") return "did:" + ctx.deckId;
        const name = ctx.info && ctx.info.name ? ctx.info.name : ctx.domName;
        if (!name) return null;
        return deckSearchPrefix(name);
    }

    function cardsSearchMetric(ctx, scope, query) {
        const prefix = scopeSearch(ctx, scope);
        if (!prefix) return errorResult("Deck name unknown");
        return readSearch("cards", query ? prefix + " " + query : prefix);
    }

    function notesSearchMetric(ctx, scope, query) {
        const prefix = scopeSearch(ctx, scope);
        if (!prefix) return errorResult("Deck name unknown");
        return readSearch("notes", query ? prefix + " " + query : prefix);
    }

    function statsMetric(ctx, scope, wantAll) {
        const prefix = scopeSearch(ctx, scope);
        if (!prefix) return errorResult("Deck name unknown");
        const r = readStats(prefix, ctx.statsDays);
        if (!r.ok) return r;
        if (wantAll) {
            if (r.value.all === null || r.value.all === undefined) return errorResult("Statistics range insufficient");
            return okResult(r.value.all);
        }
        return okResult(r.value.today || 0);
    }

    function resolveMetric(ctx, name, scope) {
        const mk = scope + "\u0001" + name;
        if (ctx.memo.has(mk)) return ctx.memo.get(mk);
        const result = computeMetric(ctx, name, scope);
        ctx.memo.set(mk, result);
        return result;
    }

    function computeMetric(ctx, name, scope) {
        if (sqlModeExpected()) {
            if (state.sql.status === "ok" && state.sql.data) {
                const sqlRes = sqlMetric(ctx, name, scope);
                if (sqlRes) {
                    if (sqlRes.ok) return sqlRes;
                    if (sqlRes.status !== "fallback") return sqlRes;
                }
            } else if (state.sql.status === "loading" || state.sql.status === "idle") {
                if (SQL_METRIC_NAMES[name]) return pendingResult();
            }
        }
        switch (name) {
            case "new today":
            case "new":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.newCount : i.newUncapped;
                    },
                    function (d) {
                        return d.new;
                    }
                );
            case "review today":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.reviewCount : i.reviewUncapped;
                    },
                    function (d) {
                        return d.review;
                    }
                );
            case "learning now":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.subtree.intraday + i.subtree.interday : i.intradayLearning + i.interdayLearningUncapped;
                    },
                    function (d) {
                        return d.learn;
                    }
                );
            case "cards seen today":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.learnCount + i.reviewCount : i.intradayLearning + i.interdayLearningUncapped + i.reviewUncapped;
                    },
                    function (d) {
                        return d.learn + d.review;
                    }
                );
            case "today":
                return sumResults([resolveMetric(ctx, "new today", scope), resolveMetric(ctx, "cards seen today", scope)]);
            case "unseen":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.subtree.newUncapped : i.newUncapped;
                    },
                    function (d) {
                        return d.new;
                    }
                );
            case "review due":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.subtree.reviewUncapped : i.reviewUncapped;
                    },
                    function (d) {
                        return d.review;
                    }
                );
            case "cards":
                return treeValue(
                    ctx,
                    scope,
                    function (i) {
                        return scope === "sub" ? i.totalIncludingChildren : i.totalInDeck;
                    },
                    null
                );
            case "review later":
                return subtractResults(resolveMetric(ctx, "review due", scope), resolveMetric(ctx, "review today", scope));
            case "unseen later":
                return subtractResults(resolveMetric(ctx, "unseen", scope), resolveMetric(ctx, "new today", scope));
            case "learning later today":
                return subtractResults(resolveMetric(ctx, "learning today", scope), resolveMetric(ctx, "learning now", scope));
            case "learning later":
                return subtractResults(resolveMetric(ctx, "learning card", scope), resolveMetric(ctx, "learning now", scope));
            case "learning future":
                return subtractResults(resolveMetric(ctx, "learning card", scope), resolveMetric(ctx, "learning today", scope));
            case "learning card":
                return cardsSearchMetric(ctx, scope, "is:learn -is:suspended -is:buried");
            case "learning today":
                return cardsSearchMetric(ctx, scope, "is:learn prop:due=0");
            case "buried":
                return cardsSearchMetric(ctx, scope, "is:buried");
            case "suspended":
                return cardsSearchMetric(ctx, scope, "is:suspended");
            case "mature":
                return cardsSearchMetric(ctx, scope, "is:review -is:learn -is:suspended -is:buried prop:ivl>=21");
            case "young":
                return cardsSearchMetric(ctx, scope, "is:review -is:learn -is:suspended -is:buried prop:ivl>0 prop:ivl<21");
            case "undue":
                return cardsSearchMetric(ctx, scope, "is:review -is:learn -is:suspended -is:buried prop:due>0");
            case "due tomorrow":
                return cardsSearchMetric(ctx, scope, "prop:due=1 -is:suspended -is:buried");
            case "reviewed today":
                return cardsSearchMetric(ctx, scope, "rated:1 is:review -is:learn -is:suspended -is:buried");
            case "marked":
                return notesSearchMetric(ctx, scope, "tag:marked");
            case "leech":
                return notesSearchMetric(ctx, scope, "tag:leech");
            case "notes":
                return notesSearchMetric(ctx, scope, "");
            case "repeated today":
                return statsMetric(ctx, scope, false);
            case "repeated":
                return statsMetric(ctx, scope, true);
            case "flag 0":
                return cardsSearchMetric(ctx, scope, "flag:0");
            case "flag 1":
                return cardsSearchMetric(ctx, scope, "flag:1");
            case "flag 2":
                return cardsSearchMetric(ctx, scope, "flag:2");
            case "flag 3":
                return cardsSearchMetric(ctx, scope, "flag:3");
            case "flag 4":
                return cardsSearchMetric(ctx, scope, "flag:4");
            default:
                return errorResult("Unknown column");
        }
    }

    function peekCachedSearch(kind, search) {
        const c = state.searchCache.get(kind + "|" + search);
        return c ? c.count : null;
    }

    function formatInt(n) {
        const rounded = Math.round(n);
        if (config.dotInNumbers) return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        return String(rounded);
    }

    function formatAbs(n) {
        if (typeof n !== "number" || !Number.isFinite(n)) return "";
        const cap = config.capValue;
        if (cap === 0) return n === 0 ? "0" : "+";
        if (cap !== null && cap !== undefined && cap > 0 && n >= cap) return String(cap) + "+";
        return formatInt(n);
    }

    function absString(n) {
        return n === 0 ? "" : formatAbs(n);
    }

    function pctText(n, denom) {
        if (n === 0) return "0%";
        if (!denom) return String(n) + "/" + String(denom || 0) + " ?";
        return Math.trunc((100 * n) / denom) + "%";
    }

    function componentText(n, entry, denom) {
        if (entry.percent) {
            const pct = pctText(n, denom);
            if (entry.absolute) return n === 0 ? "" : formatAbs(n) + "|" + pct;
            return pct;
        }
        return n === 0 ? "" : formatAbs(n);
    }

    function resolveColor(entry) {
        if (!config.useColors) return "";
        let raw = entry && entry.color !== null && entry.color !== undefined ? entry.color : null;
        if (raw === null || raw === "") {
            const name = entry && entry.name ? String(entry.name) : "";
            if (name.indexOf("learning") >= 0) raw = "learn";
            else if (name.indexOf("unseen") >= 0) raw = "unseen";
            else if (name.indexOf("new") >= 0) raw = "new";
            else if (name.indexOf("suspend") >= 0) raw = "susp";
            else if (name.indexOf("young") >= 0) raw = "young";
            else if (name.indexOf("mature") >= 0) raw = "mature";
            else if (name.indexOf("buried") >= 0) raw = "susp";
            else if (name.indexOf("repeated") >= 0) raw = "cum";
            else raw = config.defaultColumnColor || "grey";
        }
        return cssColor(raw);
    }

    function overlayFor(entry, def) {
        if (entry && entry.overlay !== null && entry.overlay !== undefined) return entry.overlay;
        return def ? def.overlay : null;
    }

    function headerFor(entry, def) {
        if (entry && entry.header !== null && entry.header !== undefined) return entry.header;
        return def ? def.header : "";
    }

    function chooseDef(entry) {
        const defs = CATALOG_BY_NAME[entry.name] || [];
        if (!defs.length) return { width: 64, header: "", overlay: "", label: entry.name, names: [] };
        if (defs.length === 1) return defs[0];
        for (let i = 0; i < defs.length; i++) {
            if (defs[i].key === entry.id) return defs[i];
            if (defs[i].names && entry.names && defs[i].names.join("|") === entry.names.join("|")) return defs[i];
        }
        return defs[0];
    }

    function cellTitle(valueText, overlay) {
        const ov = stripBrText(overlay || "");
        const val = valueText === null || valueText === undefined ? "" : String(valueText);
        if (ov && val) return ov + " (" + val + ")";
        return ov || val || "";
    }

    function joinTitle(prefix, overlay) {
        const ov = stripBrText(overlay || "");
        return ov ? prefix + " · " + ov : prefix;
    }

    function finalizeTextModel(text, isZero, color, overlay, extraCls) {
        let value = text === null || text === undefined ? "" : String(text);
        let cls = extraCls || "";
        let finalColor = config.useColors ? color || "" : "";
        if (isZero) {
            const mode = config.zeroMode;
            if (mode === "hide") {
                value = "";
            } else {
                if (value === "") value = "0";
                if (mode === "dim") cls += " is-zero";
                else if (mode === "color" && config.useColors && config.zeroColor) {
                    finalColor = cssColor(config.zeroColor);
                }
            }
        }
        const html = overlay === null || overlay === undefined || overlay === false ? "" : String(overlay);
        return {
            k: "text",
            text: value,
            cls: cls.trim(),
            color: finalColor,
            title: cellTitle(value, overlay),
            tipHtml: html,
            tipMeta: value,
        };
    }

    function resultFailureModel(r, overlay) {
        const html = overlay === null || overlay === undefined || overlay === false ? "" : String(overlay);
        if (r && r.status === "loading") {
            return {
                k: "text",
                text: "…",
                cls: "is-loading",
                color: "",
                title: joinTitle("Calculating...", overlay),
                tipHtml: html,
                tipMeta: "Calculating...",
            };
        }
        const msg = r && r.message ? " (" + r.message + ")" : "";
        return {
            k: "text",
            text: "—",
            cls: "is-unavailable",
            color: "",
            title: joinTitle("Unavailable" + msg, overlay),
            tipHtml: html,
            tipMeta: "Unavailable" + msg,
        };
    }

    function buildNumericModel(ctx, entry, def, name, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const r = resolveMetric(ctx, name, scope);
        if (!r.ok) return resultFailureModel(r, overlay);
        if (name === "learning now" && r.value === 0) {
            const cd = sqlCountdownText(ctx, scope);
            if (cd) return finalizeTextModel(cd, false, colorRaw, overlay, "");
        }
        let denom = null;
        if (entry.percent) {
            const dr = resolveMetric(ctx, "cards", scope);
            if (!dr.ok) return resultFailureModel(dr, overlay);
            denom = dr.value;
        }
        let text = componentText(r.value, entry, denom);
        if (text === "") text = "0";
        const isZero = text === "0" || text === "0%" || text === "";
        return finalizeTextModel(text, isZero, colorRaw, overlay, "");
    }

    function buildPairModel(ctx, entry, def, pair, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const r1 = resolveMetric(ctx, pair[0], scope);
        if (!r1.ok) return resultFailureModel(r1, overlay);
        const r2 = resolveMetric(ctx, pair[1], scope);
        if (!r2.ok) return resultFailureModel(r2, overlay);
        let denom = null;
        if (entry.percent) {
            const dr = resolveMetric(ctx, "cards", scope);
            if (!dr.ok) return resultFailureModel(dr, overlay);
            denom = dr.value;
        }
        const t1 = componentText(r1.value, entry, denom);
        const t2 = componentText(r2.value, entry, denom);
        const text = conditionString(t1 || t2, t1 + "/" + t2);
        const isZero = text === "" || text === "0" || text === "0%";
        return finalizeTextModel(text, isZero, colorRaw, overlay, "");
    }

    function buildNowLaterModel(ctx, entry, def, pair, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const r1 = resolveMetric(ctx, pair[0], scope);
        if (!r1.ok) return resultFailureModel(r1, overlay);
        const r2 = resolveMetric(ctx, pair[1], scope);
        if (!r2.ok) return resultFailureModel(r2, overlay);
        let denom = null;
        if (entry.percent) {
            const dr = resolveMetric(ctx, "cards", scope);
            if (!dr.ok) return resultFailureModel(dr, overlay);
            denom = dr.value;
        }
        let t1;
        if (pair[0] === "learning now" && r1.value === 0) {
            const cd = sqlCountdownText(ctx, scope);
            t1 = cd ? cd : componentText(r1.value, entry, denom);
        } else {
            t1 = componentText(r1.value, entry, denom);
        }
        const t2 = componentText(r2.value, entry, denom);
        const text = nowLater(t1, t2);
        const isZero = text === "" || text === "0" || text === "0%";
        return finalizeTextModel(text, isZero, colorRaw, overlay, "");
    }

    function buildLearningAllModel(ctx, entry, def, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const rNow = resolveMetric(ctx, "learning now", scope);
        if (!rNow.ok) return resultFailureModel(rNow, overlay);
        const rLT = resolveMetric(ctx, "learning later today", scope);
        if (!rLT.ok) return resultFailureModel(rLT, overlay);
        const rFut = resolveMetric(ctx, "learning future", scope);
        if (!rFut.ok) return resultFailureModel(rFut, overlay);
        let sNow = absString(rNow.value);
        if (rNow.value === 0) {
            const cd = sqlCountdownText(ctx, scope);
            if (cd) sNow = cd;
        }
        const sLT = absString(rLT.value);
        const sFut = absString(rFut.value);
        let later;
        if (sFut) later = nowLater(sLT, sFut);
        else later = conditionString(sLT, null, true);
        const text = nowLater(sNow, later);
        const isZero = text === "" || text === "0" || text === "0%";
        return finalizeTextModel(text, isZero, colorRaw, overlay, "");
    }

    function buildFlagsModel(ctx, entry, def, includeZero, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const values = [];
        const results = [];
        const start = includeZero ? 0 : 1;
        for (let i = start; i <= 4; i++) {
            const r = resolveMetric(ctx, "flag " + i, scope);
            if (!r.ok) return resultFailureModel(r, overlay);
            values[i] = r.value;
            results.push(r);
        }
        const tokens = [];
        let anyFlag = false;
        if (includeZero) {
            const s0 = values[0] === 0 ? "" : formatAbs(values[0]);
            tokens.push({ text: s0, flag: 0 });
            if (values[0] > 0) anyFlag = true;
        }
        for (let i = 1; i <= 4; i++) {
            const s = values[i] === 0 ? "" : formatAbs(values[i]);
            if (s) anyFlag = true;
            tokens.push({ text: s, flag: i });
        }
        const joined = tokens
            .map(function (t) {
                return t.text;
            })
            .join("/");
        if (!anyFlag) {
            return finalizeTextModel("", true, colorRaw, overlay, "");
        }
        return {
            k: "flags",
            tokens: tokens,
            cls: "",
            color: config.useColors ? "" : "",
            title: cellTitle(joined, overlay),
            tipHtml: overlay ? String(overlay) : "",
            tipMeta: joined,
        };
    }

    function resolveBarColor(name) {
        let found = null;
        for (let i = 0; i < config.columns.length; i++) {
            if (config.columns[i].name === name) found = config.columns[i];
        }
        if (found) return resolveColor(found);
        return resolveColor({ name: name, color: null });
    }

    function resolveBarOverlayHtml(name) {
        let found = null;
        for (let i = 0; i < config.columns.length; i++) {
            if (config.columns[i].name === name) found = config.columns[i];
        }
        const defs = CATALOG_BY_NAME[name];
        const def = defs && defs[0] ? defs[0] : null;
        const raw = found ? overlayFor(found, def) : def && def.overlay ? def.overlay : null;
        if (raw === null || raw === undefined || raw === false) return "";
        return String(raw);
    }

    function resolveBarOverlay(name) {
        return stripBrText(resolveBarOverlayHtml(name));
    }

    function buildBarModel(ctx, entry, def, scope) {
        const overlay = overlayFor(entry, def);
        const colorRaw = resolveColor(entry);
        const names = Array.isArray(entry.names) ? entry.names : [];
        if (!names.length) return finalizeTextModel("", true, colorRaw, overlay, "");
        const values = [];
        let total = 0;
        for (let i = 0; i < names.length; i++) {
            const r = resolveMetric(ctx, names[i], scope);
            if (!r.ok) return resultFailureModel(r, overlay);
            values.push({ name: names[i], value: r.value });
            total += r.value;
        }
        if (total <= 0) {
            return finalizeTextModel("", true, colorRaw, overlay, "");
        }
        const segments = [];
        const summary = [];
        for (let i = 0; i < values.length; i++) {
            const v = values[i];
            if (v.value <= 0) continue;
            const pct = (v.value * 100) / total;
            const label = config.dotInNumbers ? formatInt(v.value) : String(Math.round(v.value));
            const ovl = resolveBarOverlay(v.name);
            const ovlHtml = resolveBarOverlayHtml(v.name);
            segments.push({
                percent: pct,
                color: config.useColors ? resolveBarColor(v.name) : "",
                title: label + ": " + (ovl || v.name),
                overlayHtml: ovlHtml,
                meta: "Count " + label,
            });
            summary.push(v.name + "=" + label);
        }
        const summaryText = summary.join(" · ");
        return {
            k: "bar",
            segments: segments,
            cls: "",
            color: "",
            title: summaryText || cellTitle("", overlay),
            tipHtml: overlay ? String(overlay) : "",
            tipMeta: summaryText,
            aria: summaryText,
        };
    }

    function buildOptionModel(ctx) {
        const overlay = "Deck option group name (desktop option setting)";
        const r = readOption(ctx.deckId, ctx.info);
        if (!r.ok) return resultFailureModel(r, overlay);
        return {
            k: "text",
            text: r.value || "",
            cls: "is-option",
            color: "",
            title: cellTitle(r.value || "", overlay),
            tipHtml: overlay,
            tipMeta: r.value || "",
        };
    }

    function buildCellModel(col, ctx) {
        if (col.isOption) return buildOptionModel(ctx);
        const entry = col.entry;
        const def = col.def;
        const name = entry.name;
        const scope = entry.subdeck === false ? "own" : "sub";
        if (NUMERIC_NAMES[name]) return buildNumericModel(ctx, entry, def, name, scope);
        if (PAIR_DEFS[name]) return buildPairModel(ctx, entry, def, PAIR_DEFS[name], scope);
        if (NOWLATER_DEFS[name]) return buildNowLaterModel(ctx, entry, def, NOWLATER_DEFS[name], scope);
        if (name === "learning all") return buildLearningAllModel(ctx, entry, def, scope);
        if (name === "flags") return buildFlagsModel(ctx, entry, def, false, scope);
        if (name === "all flags") return buildFlagsModel(ctx, entry, def, true, scope);
        if (name === "bar") return buildBarModel(ctx, entry, def, scope);
        return finalizeTextModel("—", false, "", "", "is-unavailable");
    }

    function applyCellModel(cell, model) {
        if (!model) return;
        const sig = JSON.stringify(model);
        if (cell.getAttribute("data-awp-emw-sig") === sig) return;
        cell.setAttribute("data-awp-emw-sig", sig);
        cell.className = "awp-enhance-main-window-cell" + (model.cls ? " " + model.cls : "");
        if (cell.getAttribute("tabindex") !== "-1") cell.setAttribute("tabindex", "-1");
        cell.setAttribute("aria-label", model.title || "");
        if (cell.hasAttribute("title")) cell.removeAttribute("title");
        const tipHtml = model.tipHtml ? String(model.tipHtml) : "";
        cell._awpTip = tipHtml ? { html: tipHtml, meta: model.tipMeta || "", title: model.title || "" } : null;
        if (cell.style) {
            if (model.color && config.useColors) cell.style.color = model.color;
            else if (cell.style.color) cell.style.color = "";
        }
        while (cell.firstChild) cell.removeChild(cell.firstChild);
        if (model.k === "bar") {
            const bar = el("span", "awp-enhance-main-window-bar");
            bar.setAttribute("role", "img");
            bar.setAttribute("aria-label", model.aria || "Progress bar");
            const segments = model.segments || [];
            for (let i = 0; i < segments.length; i++) {
                const seg = segments[i];
                if (!(seg.percent > 0)) continue;
                const part = el("span", "awp-enhance-main-window-bar-seg");
                part.style.width = String(seg.percent) + "%";
                if (seg.color) part.style.backgroundColor = seg.color;
                if (seg.title) part.setAttribute("aria-label", seg.title);
                part._awpTip = seg.overlayHtml ? { html: seg.overlayHtml, meta: seg.meta || "", title: seg.title || "" } : null;
                bar.appendChild(part);
            }
            cell.appendChild(bar);
        } else if (model.k === "flags") {
            const tokens = model.tokens || [];
            for (let i = 0; i < tokens.length; i++) {
                if (i > 0) cell.appendChild(el("span", "awp-enhance-main-window-sep", "/"));
                const token = tokens[i];
                if (!token.text) continue;
                const span = el("span", "awp-enhance-main-window-flagnum", token.text);
                if (token.flag >= 1 && token.flag <= 4 && config.useColors) {
                    span.style.color = cssColor(FLAG_COLOR_KEYS[token.flag]);
                }
                cell.appendChild(span);
            }
        } else {
            cell.textContent = model.text === null || model.text === undefined ? "" : String(model.text);
        }
        if (activeTipTarget === cell) updateTooltip(true);
    }

    function ensureTooltipEl() {
        if (tooltipEl) return tooltipEl;
        const elTip = el("div", "awp-enhance-main-window-tooltip");
        elTip.setAttribute("data-awp-emw-tooltip", "1");
        elTip.setAttribute("role", "tooltip");
        elTip.hidden = true;
        elTip.style.display = "none";
        tooltipBody = el("div", "awp-enhance-main-window-tooltip-body");
        tooltipMeta = el("div", "awp-enhance-main-window-tooltip-meta");
        tooltipMeta.hidden = true;
        elTip.appendChild(tooltipBody);
        elTip.appendChild(tooltipMeta);
        const host = document.body || document.documentElement;
        if (host) host.appendChild(elTip);
        tooltipEl = elTip;
        return tooltipEl;
    }

    function findTipTarget(node) {
        if (!node || node.nodeType !== 1) return null;
        const table = node.closest ? node.closest(TABLE_SELECTOR) : null;
        if (!table) return null;
        const seg = node.closest(".awp-enhance-main-window-bar-seg");
        if (seg && seg._awpTip) return seg;
        const cell = node.closest("td.awp-enhance-main-window-cell");
        if (cell && cell._awpTip) return cell;
        const th = node.closest("th.awp-enhance-main-window-th");
        if (th && th._awpTip) return th;
        return null;
    }

    function positionTooltip(target) {
        if (!tooltipEl || !target) return;
        let rect = { left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 };
        let trect = { width: 0, height: 0 };
        try {
            rect = target.getBoundingClientRect();
            trect = tooltipEl.getBoundingClientRect();
        } catch (err) {
            // Ignore measurement errors.
        }
        const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
        const vh = window.innerHeight || document.documentElement.clientHeight || 768;
        const gap = 8;
        const tw = trect.width || 160;
        const tht = trect.height || 40;
        let top = rect.bottom + gap;
        if (top + tht > vh - gap && rect.top - tht - gap >= gap) top = rect.top - tht - gap;
        if (top + tht > vh - gap) top = Math.max(gap, vh - gap - tht);
        if (top < gap) top = gap;
        let left = rect.left + rect.width / 2 - tw / 2;
        if (left < gap) left = gap;
        if (left + tw > vw - gap) left = Math.max(gap, vw - gap - tw);
        tooltipEl.style.left = Math.round(left) + "px";
        tooltipEl.style.top = Math.round(top) + "px";
    }

    function hideTooltipEl() {
        activeTipTarget = null;
        if (tooltipEl) {
            tooltipEl.hidden = true;
            tooltipEl.style.display = "none";
        }
    }

    function updateTooltip(force) {
        const target = focusTipTarget || hoverTipTarget;
        if (!target || !target._awpTip) {
            hideTooltipEl();
            return;
        }
        const tip = target._awpTip;
        const hasHtml = !!tip.html;
        const hasMeta = !!tip.meta;
        if (!hasHtml && !(tip.allowMetaOnly && hasMeta)) {
            hideTooltipEl();
            return;
        }
        ensureTooltipEl();
        if (!force && target === activeTipTarget) return;
        activeTipTarget = target;
        renderTipHtml(tooltipBody, hasHtml ? tip.html : "");
        tooltipBody.hidden = !hasHtml;
        tooltipMeta.textContent = hasMeta ? tip.meta : "";
        tooltipMeta.hidden = !hasMeta;
        tooltipEl.hidden = false;
        tooltipEl.style.display = "block";
        positionTooltip(target);
    }

    function hideTooltipAndClear() {
        hoverTipTarget = null;
        focusTipTarget = null;
        hideTooltipEl();
    }

    function onTooltipMouseOver(e) {
        const target = findTipTarget(e.target);
        if (target) {
            if (hoverTipTarget !== target) {
                hoverTipTarget = target;
                updateTooltip(false);
            }
        } else if (hoverTipTarget) {
            hoverTipTarget = null;
            updateTooltip(false);
        }
    }

    function onTooltipMouseOut(e) {
        if (!hoverTipTarget) return;
        const related = e.relatedTarget;
        if (related && typeof hoverTipTarget.contains === "function" && hoverTipTarget.contains(related)) return;
        hoverTipTarget = null;
        updateTooltip(false);
    }

    function onTooltipFocusIn(e) {
        const target = findTipTarget(e.target);
        if (target) {
            focusTipTarget = target;
            updateTooltip(false);
        }
    }

    function onTooltipFocusOut(e) {
        if (!focusTipTarget) return;
        const related = e.relatedTarget;
        if (related && typeof focusTipTarget.contains === "function" && focusTipTarget.contains(related)) return;
        focusTipTarget = null;
        updateTooltip(false);
    }

    function onTooltipScroll() {
        if (activeTipTarget) hideTooltipAndClear();
    }

    function onTooltipClick() {
        if (activeTipTarget || (tooltipEl && !tooltipEl.hidden)) hideTooltipAndClear();
    }

    function onTooltipKeydown(e) {
        if (String(e.key) === "Escape" && activeTipTarget) hideTooltipAndClear();
    }

    function onTooltipResize() {
        if (activeTipTarget) hideTooltipAndClear();
    }

    function setRowHidden(row, hide) {
        if (hide) {
            if (row.getAttribute("data-awp-emw-hidden") !== "1") row.setAttribute("data-awp-emw-hidden", "1");
        } else if (row.hasAttribute("data-awp-emw-hidden")) {
            row.removeAttribute("data-awp-emw-hidden");
        }
    }

    function symbolIn(name, symbol) {
        return typeof symbol === "string" && symbol.length > 0 && String(name).indexOf(symbol) >= 0;
    }

    function collectDecor(memo, info) {
        if (!info) return null;
        if (memo.has(info.id)) return memo.get(info.id);
        const ended = symbolIn(info.name, config.endSymbol);
        const givenUp = symbolIn(info.name, config.givenUpSymbol);
        const pause = symbolIn(info.name, config.pauseSymbol);
        const isEmpty = info.subtree.newUncapped === 0;
        let hasEmptyDesc = isEmpty;
        const childDecor = [];
        for (let i = 0; i < info.childIds.length; i++) {
            const ci = state.tree.map.get(info.childIds[i]);
            if (!ci) continue;
            const cd = collectDecor(memo, ci);
            if (cd) childDecor.push(cd);
        }
        if (!isEmpty) {
            for (let i = 0; i < childDecor.length; i++) {
                const cd = childDecor[i];
                if (cd.hasEmptyDesc && !cd.ended && !cd.givenUp && !cd.pause) {
                    hasEmptyDesc = true;
                    break;
                }
            }
        }
        const result = { isEmpty: isEmpty, hasEmptyDesc: hasEmptyDesc, ended: ended, givenUp: givenUp, pause: pause };
        memo.set(info.id, result);
        return result;
    }

    function hasEndedMarkedDescendant(info, decorMemo, markedMemo) {
        if (!info) return false;
        if (markedMemo.has(info.id)) return markedMemo.get(info.id);
        let result = false;
        const sqlData = sqlCanUse() ? state.sql.data : null;
        const useSqlSets = !!(sqlData && sqlData.parts.marked && sqlData.markedSets);
        for (let i = 0; i < info.childIds.length; i++) {
            const ci = state.tree.map.get(info.childIds[i]);
            if (!ci) continue;
            const cd = collectDecor(decorMemo, ci);
            let own;
            if (useSqlSets) {
                const ms = sqlData.markedSets.get(ci.id);
                own = ms ? ms.size : 0;
            } else {
                own = peekCachedSearch("notes", "did:" + ci.id + " tag:marked");
            }
            if (own !== null && own > 0 && cd && cd.ended) {
                result = true;
                break;
            }
            if (hasEndedMarkedDescendant(ci, decorMemo, markedMemo)) {
                result = true;
                break;
            }
        }
        markedMemo.set(info.id, result);
        return result;
    }

    function setRowDecor(row, fg, bg) {
        const style = row.style;
        if (!style) return;
        if (fg || bg) {
            if (row.getAttribute("data-awp-emw-deck-style") !== "1") row.setAttribute("data-awp-emw-deck-style", "1");
            if (fg) {
                if (style.getPropertyValue("--awp-emw-deck-fg") !== fg) style.setProperty("--awp-emw-deck-fg", fg);
            } else if (style.getPropertyValue("--awp-emw-deck-fg")) style.removeProperty("--awp-emw-deck-fg");
            if (bg) {
                if (style.getPropertyValue("--awp-emw-deck-bg") !== bg) style.setProperty("--awp-emw-deck-bg", bg);
            } else if (style.getPropertyValue("--awp-emw-deck-bg")) style.removeProperty("--awp-emw-deck-bg");
        } else {
            if (row.hasAttribute("data-awp-emw-deck-style")) row.removeAttribute("data-awp-emw-deck-style");
            if (style.getPropertyValue("--awp-emw-deck-fg")) style.removeProperty("--awp-emw-deck-fg");
            if (style.getPropertyValue("--awp-emw-deck-bg")) style.removeProperty("--awp-emw-deck-bg");
        }
    }

    function applyDeckDecor(ctx, decorMemo, markedMemo) {
        let fg = "";
        let bg = "";
        const info = ctx.info;
        if (config.useColors && info && (config.doColorEmpty || config.doColorMarked)) {
            const decor = collectDecor(decorMemo, info);
            if (config.doColorEmpty && decor) {
                if (decor.isEmpty) {
                    if (!decor.ended && !decor.givenUp && !decor.pause) {
                        fg = cssColor(config.colorEmpty || "red");
                    }
                } else if (decor.hasEmptyDesc && !decor.ended && !decor.givenUp && !decor.pause) {
                    fg = cssColor(config.colorEmptyDescendant || "green");
                }
            }
            const sqlDecorPending = config.useSql && coreReady() && (state.sql.status === "loading" || state.sql.status === "idle");
            if (config.doColorMarked && decor && !sqlDecorPending) {
                let ownMarked = false;
                let haveMarked = false;
                if (sqlCanUse() && state.sql.data.parts.marked) {
                    const ms = state.sql.data.markedSets.get(ctx.deckId);
                    ownMarked = !!(ms && ms.size > 0);
                    haveMarked = true;
                }
                if (!haveMarked && sourceUsable("notes")) {
                    const own = readSearch("notes", "did:" + ctx.deckId + " tag:marked");
                    if (own.ok) {
                        ownMarked = own.value > 0;
                        haveMarked = true;
                    }
                }
                if (haveMarked && ownMarked) {
                    let endedMarked = decor.ended;
                    if (!endedMarked) endedMarked = hasEndedMarkedDescendant(info, decorMemo, markedMemo);
                    bg = cssColor(endedMarked ? config.endedMarkedBg || "yellow" : config.markedBg || "powderblue");
                }
            }
        }
        setRowDecor(ctx.row, fg, bg);
    }

    function namePartCoveredBySql(snap, name) {
        if (name === "notes" || name === "notes/cards") return !!snap.parts.notes;
        if (name === "marked") return !!snap.parts.marked;
        if (name === "leech") return !!snap.parts.leech;
        if (name === "repeated" || name === "repeated today" || name === "reviewed today/repeated today") return !!snap.parts.repeated;
        return true;
    }

    function entrySourceSqlCovered(entry, src) {
        if (!(config.useSql && coreReady() && typeof api.rpc === "function")) return false;
        if (state.sql.status === "error" || state.sql.status === "unavailable" || state.sql.status === "disabled") return false;
        const snap = state.sql.data;
        if (!snap) return state.sql.status === "loading" || state.sql.status === "idle";
        if (entry.name === "bar") {
            const names = entry.names || [];
            for (let i = 0; i < names.length; i++) {
                const nsrc = sourcesForName(names[i]);
                if (nsrc.indexOf(src) < 0) continue;
                if (!namePartCoveredBySql(snap, names[i])) return false;
            }
            return true;
        }
        return namePartCoveredBySql(snap, entry.name);
    }

    function entryUsable(entry) {
        const sources = sourcesForEntry(entry);
        for (let i = 0; i < sources.length; i++) {
            if (sourceUsable(sources[i])) continue;
            if (entrySourceSqlCovered(entry, sources[i])) continue;
            return false;
        }
        return true;
    }

    function getEffectiveColumns() {
        const out = [];
        for (let i = 0; i < config.columns.length; i++) {
            const entry = config.columns[i];
            if (!entry.visible) continue;
            const defs = CATALOG_BY_NAME[entry.name];
            if (!defs || !defs.length) continue;
            const def = chooseDef(entry);
            const sources = sourcesForEntry(entry);
            if (!entryUsable(entry)) continue;
            out.push({
                id: entry.id,
                name: entry.name,
                entry: entry,
                def: def,
                sources: sources,
                width: def.width || 64,
                isOption: false,
                header: headerFor(entry, def),
            });
        }
        if (config.option && sourceUsable("option")) {
            out.push({
                id: "option-group",
                name: "option-group",
                entry: null,
                def: { width: 96, label: "Option group", header: "Options", overlay: "Deck option group name (desktop option setting)" },
                sources: ["option"],
                width: 96,
                isOption: true,
                header: "Options",
            });
        }
        return out;
    }

    function ensureRowCells(ctx, cols) {
        const row = ctx.row;
        const info = ctx.info;
        const level = info && info.level > 0 ? info.level : ctx.domLevel;
        let shown = false;
        const next = row.nextElementSibling;
        if (next && next.getAttribute && next.getAttribute("data-deck-id") !== null) {
            const nextId = Number(next.getAttribute("data-deck-id"));
            const nextInfo = state.tree.map.get(nextId) || null;
            let nextLevel = nextInfo && nextInfo.level > 0 ? nextInfo.level : 0;
            if (!nextLevel) {
                try {
                    const indent = next.querySelector(".deck-row__indent");
                    const w = indent ? parseFloat(indent.style.width || "0") : 0;
                    if (Number.isFinite(w) && w >= 0) nextLevel = Math.round(w / 22) + 1;
                } catch (err) {
                    nextLevel = 0;
                }
            }
            if (nextLevel > level) shown = true;
        }
        const hasChildren = info ? info.childIds.length > 0 : shown;
        const hide = (config.hideParent && hasChildren) || (config.hideParentWhenShown && shown);
        setRowHidden(row, hide);

        const desired = {};
        for (let i = 0; i < cols.length; i++) desired[cols[i].id] = true;
        for (let i = row.children.length - 1; i >= 0; i--) {
            const ch = row.children[i];
            const own = ch.getAttribute ? ch.getAttribute("data-awp-emw-col") : null;
            if (own && !desired[own]) row.removeChild(ch);
        }
        let ordered = true;
        let prev = null;
        for (let i = 0; i < cols.length; i++) {
            const cell = findOwnChild(row, cols[i].id);
            if (!cell) {
                ordered = false;
                break;
            }
            if (prev && prev.nextElementSibling !== cell) {
                ordered = false;
                break;
            }
            prev = cell;
        }
        if (!ordered) {
            const anchor = findChildByClass(row, "deck-row__opts");
            for (let i = 0; i < cols.length; i++) {
                const col = cols[i];
                let cell = findOwnChild(row, col.id);
                if (!cell) {
                    cell = document.createElement("td");
                    cell.className = "awp-enhance-main-window-cell" + (col.isOption ? " is-option" : "");
                    cell.setAttribute("data-awp-emw-col", col.id);
                }
                if (anchor) row.insertBefore(cell, anchor);
                else row.appendChild(cell);
            }
        }
        for (let i = 0; i < cols.length; i++) {
            const cell = findOwnChild(row, cols[i].id);
            if (!cell) continue;
            applyCellModel(cell, buildCellModel(cols[i], ctx));
        }
    }

    function setHeaderContent(th, headerText) {
        while (th.firstChild) th.removeChild(th.firstChild);
        const raw = String(headerText === null || headerText === undefined ? "" : headerText);
        const parts = raw.split(/<br\s*\/?>/i);
        for (let i = 0; i < parts.length; i++) {
            if (i > 0) th.appendChild(document.createElement("br"));
            const text = parts[i].replace(/<[^>]*>/g, "");
            if (text) th.appendChild(document.createTextNode(text));
        }
    }

    function ensureHead(table, cols) {
        const headRow = table.querySelector("thead tr");
        if (!headRow) return;
        const desired = {};
        for (let i = 0; i < cols.length; i++) desired[cols[i].id] = true;
        for (let i = headRow.children.length - 1; i >= 0; i--) {
            const ch = headRow.children[i];
            const own = ch.getAttribute ? ch.getAttribute("data-awp-emw-col") : null;
            if (own && !desired[own]) headRow.removeChild(ch);
        }
        let ordered = true;
        let prev = null;
        for (let i = 0; i < cols.length; i++) {
            const th = findOwnChild(headRow, cols[i].id);
            if (!th) {
                ordered = false;
                break;
            }
            if (prev && prev.nextElementSibling !== th) {
                ordered = false;
                break;
            }
            prev = th;
        }
        if (!ordered && cols.length) {
            const anchor = findChildByClass(headRow, "deck-table__th-opts");
            for (let i = 0; i < cols.length; i++) {
                const col = cols[i];
                let th = findOwnChild(headRow, col.id);
                if (!th) {
                    th = document.createElement("th");
                    th.className = "awp-enhance-main-window-th";
                    th.setAttribute("data-awp-emw-col", col.id);
                    th.setAttribute("scope", "col");
                }
                if (anchor) headRow.insertBefore(th, anchor);
                else headRow.appendChild(th);
            }
        }
        for (let i = 0; i < cols.length; i++) {
            const col = cols[i];
            const th = findOwnChild(headRow, col.id);
            if (!th) continue;
            const headerText = col.header;
            if (th.getAttribute("data-awp-emw-header") !== headerText) {
                th.setAttribute("data-awp-emw-header", headerText);
                setHeaderContent(th, headerText);
            }
            const draggable = col.isOption ? "false" : "true";
            if (th.getAttribute("draggable") !== draggable) th.setAttribute("draggable", draggable);
            if (th.getAttribute("tabindex") !== "0") th.setAttribute("tabindex", "0");
            const tipOverlay = col.isOption
                ? col.def && col.def.overlay
                    ? col.def.overlay
                    : ""
                : col.entry
                ? overlayFor(col.entry, col.def)
                : col.def && col.def.overlay
                ? col.def.overlay
                : "";
            const tipHtml = tipOverlay === null || tipOverlay === undefined || tipOverlay === false ? "" : String(tipOverlay);
            const metaHint = col.isOption ? "Click to open settings" : "Click to open settings - drag the header to reorder columns";
            const label = col.def && col.def.label ? col.def.label : col.name;
            const aria = label + (tipHtml ? ": " + stripBrText(tipHtml) : "") + ". " + metaHint;
            const tipKey = tipHtml + "|" + metaHint + "|" + aria;
            if (th._awpTipKey !== tipKey) {
                th._awpTipKey = tipKey;
                th._awpTip = { html: tipHtml, meta: metaHint, allowMetaOnly: true, title: aria };
                th.setAttribute("aria-label", aria);
                if (th.hasAttribute("title")) th.removeAttribute("title");
                if (activeTipTarget === th) updateTooltip(true);
            }
        }
    }

    function ensureColgroup(table, cols) {
        const colgroup = table.querySelector("colgroup");
        if (!colgroup) return;
        const desired = {};
        for (let i = 0; i < cols.length; i++) desired[cols[i].id] = true;
        for (let i = colgroup.children.length - 1; i >= 0; i--) {
            const ch = colgroup.children[i];
            const own = ch.getAttribute ? ch.getAttribute("data-awp-emw-col") : null;
            if (own && !desired[own]) colgroup.removeChild(ch);
        }
        if (!cols.length) return;
        let ordered = true;
        let prev = null;
        for (let i = 0; i < cols.length; i++) {
            const col = findOwnChild(colgroup, cols[i].id);
            if (!col) {
                ordered = false;
                break;
            }
            if (prev && prev.nextElementSibling !== col) {
                ordered = false;
                break;
            }
            prev = col;
        }
        if (!ordered) {
            const anchor = findChildByClass(colgroup, "deck-table__col-opts");
            for (let i = 0; i < cols.length; i++) {
                const item = cols[i];
                let col = findOwnChild(colgroup, item.id);
                if (!col) {
                    col = document.createElement("col");
                    col.className = "awp-enhance-main-window-col";
                    col.setAttribute("data-awp-emw-col", item.id);
                }
                if (anchor) colgroup.insertBefore(col, anchor);
                else colgroup.appendChild(col);
            }
        }
        for (let i = 0; i < cols.length; i++) {
            const item = cols[i];
            const col = findOwnChild(colgroup, item.id);
            if (col && col.style) {
                const w = item.width + "px";
                if (col.style.width !== w) col.style.width = w;
            }
        }
    }

    function ensureSpacer(table, extraCount) {
        const td = table.querySelector("tr.deck-table__spacer > td");
        if (!td) return;
        const stored = td.getAttribute("data-awp-emw-orig-colspan");
        if (extraCount > 0) {
            if (stored === null) td.setAttribute("data-awp-emw-orig-colspan", td.getAttribute("colspan") || "5");
            const base = parseInt(td.getAttribute("data-awp-emw-orig-colspan") || "5", 10) || 5;
            const target = String(base + extraCount);
            if (td.getAttribute("colspan") !== target) td.setAttribute("colspan", target);
        } else if (stored !== null) {
            const base = parseInt(stored, 10) || 5;
            if (td.getAttribute("colspan") !== String(base)) td.setAttribute("colspan", String(base));
            td.removeAttribute("data-awp-emw-orig-colspan");
        }
    }

    function setTableLook(table, cols) {
        let totalWidth = 0;
        for (let i = 0; i < cols.length; i++) totalWidth += cols[i].width || 64;
        if (cols.length > 0) {
            if (table.getAttribute("data-awp-emw") !== "1") table.setAttribute("data-awp-emw", "1");
            const extra = totalWidth + "px";
            if (table.style.getPropertyValue("--awp-emw-extra") !== extra) table.style.setProperty("--awp-emw-extra", extra);
        } else {
            if (table.hasAttribute("data-awp-emw")) table.removeAttribute("data-awp-emw");
            if (table.style.getPropertyValue("--awp-emw-extra")) table.style.removeProperty("--awp-emw-extra");
        }
        const scroller = table.closest ? table.closest(".deck-browser__scroll") : null;
        if (scroller) {
            if (cols.length > 0) {
                if (!scroller.hasAttribute("data-awp-emw-orig-ox")) {
                    scroller.setAttribute("data-awp-emw-orig-ox", scroller.style.overflowX || "");
                }
                if (scroller.style.overflowX !== "auto") scroller.style.overflowX = "auto";
            } else if (scroller.hasAttribute("data-awp-emw-orig-ox")) {
                scroller.style.overflowX = scroller.getAttribute("data-awp-emw-orig-ox") || "";
                scroller.removeAttribute("data-awp-emw-orig-ox");
            }
        }
    }

    function ensureEntry() {
        let actions = document.querySelector('[data-testid="deck-browser-bottom"] .deck-browser__actions');
        if (!actions) actions = document.querySelector(".deck-browser__actions");
        let btn = document.querySelector("[data-awp-emw-entry]");
        if (!actions) {
            if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
            return;
        }
        if (!btn) {
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "pill-btn awp-enhance-main-window-entry";
            btn.setAttribute("data-awp-emw-entry", "1");
            btn.setAttribute("data-testid", "awp-enhance-main-window-entry");
            btn.textContent = "Enhance columns";
            btn.title = "Enhance main window column settings (unofficial web port, not affiliated with Anki)";
        }
        if (btn.parentNode !== actions || actions.lastElementChild !== btn) actions.appendChild(btn);
    }

    function syncTable() {
        if (disposed) return;
        const table = document.querySelector(TABLE_SELECTOR);
        if (!table) return;
        ensureEntry();
        const rawRows = table.querySelectorAll("tbody tr.deck-row");
        const rows = [];
        for (let i = 0; i < rawRows.length; i++) {
            if (rawRows[i].getAttribute("data-deck-id") !== null) rows.push(rawRows[i]);
        }
        state.oversize = rows.length > MAX_EXT_ROWS;
        const cols = getEffectiveColumns();
        let allTime = false;
        for (let i = 0; i < cols.length; i++) {
            if (cols[i].name === "repeated") allTime = true;
            else if (cols[i].name === "bar" && cols[i].entry && Array.isArray(cols[i].entry.names) && cols[i].entry.names.indexOf("repeated") >= 0) {
                allTime = true;
            }
        }
        state.statsDays = allTime ? 0 : 1;
        if (config.useSql && coreReady() && state.sql.status === "ok" && state.sql.data) {
            const needs = computeSqlNeeds();
            const needSig = sqlNeedSig(needs);
            const req = state.sql.requestedSig || "";
            let missing = false;
            for (let i = 0; i < 4; i++) {
                if (needSig.charAt(i) !== "-" && req.charAt(i) === "-") missing = true;
            }
            if (missing && Date.now() - state.sql.lastAttempt > 1500) refreshSqlSoon(0);
        }
        setTableLook(table, cols);
        ensureColgroup(table, cols);
        ensureHead(table, cols);
        ensureSpacer(table, cols.length);

        const ctxs = [];
        for (let i = 0; i < rows.length; i++) {
            const ctx = buildRowContext(rows[i]);
            if (ctx) ctxs.push(ctx);
        }
        const decorMemo = new Map();
        const markedMemo = new Map();
        for (let i = 0; i < ctxs.length; i++) {
            try {
                ensureRowCells(ctxs[i], cols);
                applyDeckDecor(ctxs[i], decorMemo, markedMemo);
            } catch (err) {
                // A single failing row does not affect other rows.
            }
        }
        const sigParts = [];
        for (let i = 0; i < ctxs.length; i++) {
            const c = ctxs[i];
            sigParts.push(
                c.deckId +
                    ":" +
                    (c.domBase.new === null ? "" : c.domBase.new) +
                    ":" +
                    (c.domBase.learn === null ? "" : c.domBase.learn) +
                    ":" +
                    (c.domBase.review === null ? "" : c.domBase.review)
            );
        }
        const sig = sigParts.join(";");
        if (sig !== state.lastBaseSig) {
            const first = state.lastBaseSig === "";
            state.lastBaseSig = sig;
            refreshTreeSoon(first ? 0 : 500);
        }
        updatePanelStatus();
    }

    function scheduleSync() {
        if (disposed) return;
        if (state.raf) return;
        try {
            state.raf = window.requestAnimationFrame(function () {
                state.raf = 0;
                if (disposed) return;
                try {
                    syncTable();
                } catch (err) {
                    // A single render failure does not affect the host page.
                }
            });
        } catch (err) {
            state.raf = 0;
            try {
                syncTable();
            } catch (e2) {
                // Ignore.
            }
        }
    }

    function refreshTreeSoon(delay) {
        if (disposed) return;
        if (state.treeDebounce) {
            window.clearTimeout(state.treeDebounce);
            state.treeDebounce = 0;
        }
        state.treeDebounce = window.setTimeout(function () {
            state.treeDebounce = 0;
            if (disposed) return;
            refreshTree();
            if (config.useSql) refreshSql();
        }, Math.max(0, delay || 0));
    }

    function refreshTree() {
        if (disposed) return;
        if (!hasTable()) return;
        state.lastTreeAttempt = Date.now();
        if (!coreReady() || typeof api.rpc !== "function") {
            state.tree.status = "unavailable";
            state.tree.error = typeof api.rpc !== "function" ? "RPC unavailable" : "Core not ready";
            scheduleSync();
            return;
        }
        if (state.refreshInFlight) {
            state.refreshAgain = true;
            return;
        }
        state.refreshInFlight = true;
        if (state.tree.map.size === 0) state.tree.status = "loading";
        scheduleSync();
        let promise;
        try {
            promise = api.rpc("DecksService", "DeckTree", { now: Math.floor(Date.now() / 1000) });
        } catch (err) {
            promise = Promise.reject(err);
        }
        Promise.resolve(promise)
            .then(function (raw) {
                if (disposed) return;
                const map = flattenDeckTree(raw);
                state.tree.map = map;
                state.tree.count = map.size;
                state.tree.status = "ok";
                state.tree.error = "";
                state.tree.at = Date.now();
            })
            .catch(function (err) {
                if (disposed) return;
                state.tree.status = "error";
                state.tree.error = errorMessage(err);
            })
            .then(function () {
                state.refreshInFlight = false;
                if (disposed) return;
                scheduleSync();
                if (state.refreshAgain) {
                    state.refreshAgain = false;
                    refreshTreeSoon(150);
                }
            });
    }

    function pruneMap(map, maxTtl) {
        if (map.size <= CACHE_PRUNE_LIMIT) return;
        const now = Date.now();
        const keys = Array.from(map.keys());
        for (let i = 0; i < keys.length; i++) {
            const v = map.get(keys[i]);
            if (v && v.at !== undefined && now - v.at > maxTtl) map.delete(keys[i]);
        }
        if (map.size > CACHE_PRUNE_LIMIT) {
            let over = map.size - CACHE_PRUNE_LIMIT;
            const rest = Array.from(map.keys());
            for (let i = 0; i < rest.length && over > 0; i++) {
                map.delete(rest[i]);
                over -= 1;
            }
        }
    }

    function pruneCaches() {
        pruneMap(state.searchCache, Math.max(SEARCH_TTL_MS, NOTES_TTL_MS) * 2);
        pruneMap(state.statsCache, STATS_TTL_LONG_MS * 2);
        pruneMap(state.optionCache, OPTION_TTL_MS * 2);
        pruneMap(state.optionConfigCache, OPTION_TTL_MS * 2);
        pruneMap(state.searchFail, FAIL_TTL_MS * 4);
        pruneMap(state.statsFail, FAIL_TTL_MS * 4);
        pruneMap(state.optionFail, FAIL_TTL_MS * 4);
    }

    function tick() {
        if (disposed) return;
        if (document.visibilityState === "hidden") return;
        if (!hasTable()) return;
        const now = Date.now();
        let unhealthy = false;
        const sources = ["cards", "notes", "stats", "option"];
        for (let i = 0; i < sources.length; i++) {
            const h = state.health[sources[i]];
            if (h.unavailable || h.errors > 0 || h.lastError) unhealthy = true;
        }
        const hasFail = state.searchFail.size > 0 || state.statsFail.size > 0 || state.optionFail.size > 0;
        if ((unhealthy || hasFail) && now - state.lastHealthReset > 30000) {
            state.lastHealthReset = now;
            softResetHealth();
            scheduleSync();
        }
        if (config.useSql && coreReady() && state.sql.status === "error" && now - state.sql.lastAttempt > 30000) {
            refreshSql();
        }
        const interval = Math.max(0, config.refreshSec) * 1000;
        if (interval > 0 && now - state.lastTreeAttempt >= interval) {
            refreshTree();
            if (config.useSql) refreshSql();
        }
        pruneCaches();
        scheduleSync();
    }


    function findColumnById(id) {
        for (let i = 0; i < config.columns.length; i++) {
            if (config.columns[i].id === id) return config.columns[i];
        }
        return null;
    }

    function findColumnIndex(id) {
        for (let i = 0; i < config.columns.length; i++) {
            if (config.columns[i].id === id) return i;
        }
        return -1;
    }

    function usedIdsMap() {
        const used = {};
        for (let i = 0; i < config.columns.length; i++) used[config.columns[i].id] = true;
        return used;
    }

    function sourceTagText(entry) {
        const srcs = sourcesForEntry(entry);
        const map = { cards: "Search", notes: "Notes", stats: "Stats" };
        if (!srcs.length) return entry.name === "bar" ? "Progress bar" : "Deck tree";
        const parts = [];
        for (let i = 0; i < srcs.length; i++) parts.push(map[srcs[i]] || srcs[i]);
        return (entry.name === "bar" ? "Progress bar: " : "") + parts.join("+");
    }

    function sourceStatusText(src, label) {
        if (src === "option" && !config.option) return "Off";
        if (src !== "option" && !config.allowExtended) return "Off";
        if (!coreReady()) return "Not ready";
        if (state.oversize) return "Skipped (too many rows)";
        const h = state.health[src];
        if (h && h.unavailable) return "Degraded (" + (h.lastError || "repeated failures") + ")";
        return "Available";
    }

    function sqlStatusText() {
        if (!config.useSql) return "Off";
        if (!coreReady()) return "Not ready";
        if (state.sql.status === "idle" || state.sql.status === "loading") return state.sql.fetching ? "Loading..." : "Pending";
        if (state.sql.status === "ok") {
            const age = state.sql.at ? Math.max(0, Math.round((Date.now() - state.sql.at) / 1000)) + "s ago" : "";
            return "Loaded" + (age ? " (" + age + ")" : "") + (state.sql.data && state.sql.data.partial ? ", partial fallback" : "");
        }
        if (state.sql.status === "error") return "Degraded (" + (state.sql.error || "query failed") + ")";
        if (state.sql.status === "unavailable") return "Unavailable (" + (state.sql.error || "core not ready") + ")";
        if (state.sql.status === "disabled") return "Off";
        return state.sql.status;
    }

    function buildStatusText() {
        const parts = [];
        parts.push("Core: " + (coreReady() ? "ready" : "not ready"));
        parts.push("Exact SQL: " + sqlStatusText());
        const t = state.tree;
        if (t.status === "ok") parts.push("Deck tree: synced (" + t.count + ")");
        else if (t.status === "loading") parts.push("Deck tree: loading...");
        else if (t.status === "error") {
            parts.push("Deck tree: refresh failed" + (t.error ? " (" + t.error + ")" : "") + (t.map.size ? ", using previous data" : ""));
        } else if (t.status === "unavailable") parts.push("Deck tree: unavailable" + (t.error ? " (" + t.error + ")" : ""));
        else parts.push("Deck tree: not loaded yet");
        parts.push("SearchCards: " + sourceStatusText("cards", "SearchCards"));
        parts.push("SearchNotes: " + sourceStatusText("notes", "SearchNotes"));
        parts.push("Graphs: " + sourceStatusText("stats", "Graphs"));
        parts.push("Option group: " + sourceStatusText("option", "option group"));
        const queued = state.activeJobs + state.jobsPending.size;
        if (queued > 0) parts.push("Stats queue: " + queued);
        return parts.join(" · ");
    }

    function buildNoticeText() {
        const out = [];
        if (!coreReady()) {
            out.push("Anki core not detected (demo/mock mode or core not ready): only columns derivable directly from the deck tree or row counts are shown; search, exact SQL statistics and option group columns are unavailable");
        } else if (config.useSql) {
            if (state.sql.status === "error") {
                out.push("Exact SQL statistics unavailable (" + (state.sql.error || "query failed") + "); fell back to the RPC search/deck tree approach (some statistics are approximate)");
            } else if (state.sql.status === "ok" && state.sql.data && state.sql.data.partial) {
                out.push("Some SQL queries failed; affected columns fell back to the RPC search approach");
            }
        }
        const reasons = {};
        for (let i = 0; i < config.columns.length; i++) {
            const entry = config.columns[i];
            if (!entry.visible) continue;
            if (entryUsable(entry)) continue;
            const srcs = sourcesForEntry(entry);
            for (let j = 0; j < srcs.length; j++) {
                if (!sourceUsable(srcs[j]) && !entrySourceSqlCovered(entry, srcs[j])) {
                    reasons[sourceReason(srcs[j])] = true;
                }
            }
        }
        if (config.option && !sourceUsable("option")) reasons[sourceReason("option")] = true;
        const list = [];
        for (const key in reasons) if (reasons[key]) list.push(key);
        if (list.length) out.push("Some columns are temporarily hidden: " + list.join("; "));
        if (!out.length) return "";
        return out.join(". ") + ". Retrying automatically; you can also click \"Refresh data\".";
    }

    function updatePanelStatus() {
        if (!panel) return;
        if (panel.statusEl) setTextIfChanged(panel.statusEl, buildStatusText());
        if (panel.noticeEl) {
            const notice = buildNoticeText();
            setTextIfChanged(panel.noticeEl, notice);
            const hidden = !notice;
            if (panel.noticeEl.hidden !== hidden) panel.noticeEl.hidden = hidden;
        }
    }

    function makeField(labelText, control, hint) {
        const label = el("label", "awp-enhance-main-window-field");
        if (labelText) label.appendChild(el("span", "", labelText));
        label.appendChild(control);
        if (hint) label.appendChild(el("span", "awp-enhance-main-window-hint", hint));
        return label;
    }

    function makeOptCheck(key, labelText) {
        const label = el("label", "awp-enhance-main-window-field");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!config[key];
        input.setAttribute("data-awp-opt", key);
        input.setAttribute("data-awp-focus", "opt:" + key);
        label.appendChild(input);
        label.appendChild(el("span", "awp-enhance-main-window-field-text", labelText));
        return label;
    }

    function makeOptText(key, value, placeholder) {
        const input = document.createElement("input");
        input.type = "text";
        input.value = value === null || value === undefined ? "" : String(value);
        if (placeholder) input.placeholder = placeholder;
        input.setAttribute("data-awp-opt", key);
        input.setAttribute("data-awp-focus", "opt:" + key);
        return input;
    }

    function makeOptNumber(key, value, placeholder, min, max, step) {
        const input = document.createElement("input");
        input.type = "number";
        input.value = value === null || value === undefined ? "" : String(value);
        if (placeholder) input.placeholder = placeholder;
        if (min !== undefined) input.min = String(min);
        if (max !== undefined) input.max = String(max);
        if (step !== undefined) input.step = String(step);
        input.setAttribute("data-awp-opt", key);
        input.setAttribute("data-awp-focus", "opt:" + key);
        return input;
    }

    function makeOptSelect(key, options, value) {
        const select = document.createElement("select");
        select.setAttribute("data-awp-opt", key);
        select.setAttribute("data-awp-focus", "opt:" + key);
        for (let i = 0; i < options.length; i++) {
            const o = document.createElement("option");
            o.value = options[i][0];
            o.textContent = options[i][1];
            if (value === options[i][0]) o.selected = true;
            select.appendChild(o);
        }
        return select;
    }

    function makeColInput(entry, field, type, value, placeholder) {
        const input = document.createElement("input");
        input.type = type;
        if (type === "checkbox") input.checked = !!value;
        else input.value = value === null || value === undefined ? "" : String(value);
        if (placeholder) input.placeholder = placeholder;
        input.setAttribute("data-awp-col-opt", field);
        input.setAttribute("data-awp-col-id", entry.id);
        input.setAttribute("data-awp-focus", "col:" + entry.id + ":" + field);
        return input;
    }

    function makeColCheck(entry, field, labelText, checked) {
        const label = el("label", "awp-enhance-main-window-field");
        const input = makeColInput(entry, field, "checkbox", checked);
        label.appendChild(input);
        label.appendChild(el("span", "awp-enhance-main-window-field-text", labelText));
        return { label: label, input: input };
    }

    function makeColButton(entry, field, labelText, attrName) {
        const btn = el("button", "awp-enhance-main-window-btn", labelText);
        btn.type = "button";
        btn.setAttribute(attrName, entry.id);
        btn.setAttribute("data-awp-focus", "col:" + entry.id + ":" + field);
        return btn;
    }

    function buildColumnConfig(entry, def) {
        const box = el("div", "awp-enhance-main-window-col-config");

        const headerInput = makeColInput(entry, "header", "text", entry.header === null ? "" : entry.header, "Default: " + stripBrText(def.header || ""));
        headerInput.className = "is-wide";
        box.appendChild(makeField("Header", headerInput, "Supports <br> line breaks; leave empty for the default header"));

        const colorInput = makeColInput(
            entry,
            "color",
            "text",
            entry.color === null ? "" : entry.color,
            def.color ? "Default: " + def.color : "Default: automatic by column name"
        );
        colorInput.className = "is-wide";
        box.appendChild(makeField("Color", colorInput, "Color name or #rrggbb; leave empty to pick automatically with the desktop rules"));

        const ovDefault = makeColCheck(entry, "overlayDefault", "Use the default hover text (uncheck to customize or leave empty to disable)", entry.overlay === null);
        box.appendChild(ovDefault.label);
        const ovInput = makeColInput(
            entry,
            "overlay",
            "text",
            entry.overlay === null ? stripBrText(def.overlay || "") : entry.overlay,
            "Leave empty to disable the hover text"
        );
        ovInput.className = "is-wide";
        ovInput.disabled = entry.overlay === null;
        box.appendChild(makeField("Hover text", ovInput, ""));

        const modeRow = el("div", "awp-enhance-main-window-actions");
        modeRow.appendChild(makeColCheck(entry, "absolute", "Absolute count", entry.absolute).label);
        modeRow.appendChild(makeColCheck(entry, "percent", "Percent (denominator = total cards; with both checked shows count|percent)", entry.percent).label);
        box.appendChild(modeRow);

        box.appendChild(makeColCheck(entry, "subdeck", "Include subdecks (uncheck to count this deck only)", entry.subdeck).label);

        if (entry.name === "bar") {
            const namesInput = makeColInput(entry, "names", "text", (entry.names || []).join(", "), "Comma-separated column names");
            namesInput.className = "is-wide";
            box.appendChild(makeField("Bar segments", namesInput, "Available: " + BAR_METRIC_NAMES.join(", ")));
            const presetRow = el("div", "awp-enhance-main-window-actions");
            const pToday = el("button", "awp-enhance-main-window-btn", "Preset: today progress");
            pToday.type = "button";
            pToday.setAttribute("data-awp-bar-preset", "bar-today");
            pToday.setAttribute("data-awp-col-id", entry.id);
            pToday.setAttribute("data-awp-focus", "col:" + entry.id + ":preset-today");
            const pTotal = el("button", "awp-enhance-main-window-btn", "Preset: total distribution");
            pTotal.type = "button";
            pTotal.setAttribute("data-awp-bar-preset", "bar-total");
            pTotal.setAttribute("data-awp-col-id", entry.id);
            pTotal.setAttribute("data-awp-focus", "col:" + entry.id + ":preset-total");
            presetRow.appendChild(pToday);
            presetRow.appendChild(pTotal);
            box.appendChild(presetRow);
        }

        const actions = el("div", "awp-enhance-main-window-col-actions");
        actions.appendChild(makeColButton(entry, "dup", "Duplicate this column", "data-awp-col-dup"));
        actions.appendChild(makeColButton(entry, "reset", "Restore this column's defaults", "data-awp-col-reset"));
        actions.appendChild(makeColButton(entry, "remove", "Remove this column", "data-awp-col-remove"));
        box.appendChild(actions);
        return box;
    }

    function buildColumnItem(entry, def, index, total) {
        const li = el("li", "awp-enhance-main-window-col-item");
        li.setAttribute("data-col-item", entry.id);
        const main = el("div", "awp-enhance-main-window-col-main");
        const label = el("label", "awp-enhance-main-window-col-label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!entry.visible;
        cb.setAttribute("data-awp-col-check", entry.id);
        cb.setAttribute("data-awp-focus", "col:" + entry.id + ":check");
        label.appendChild(cb);
        label.appendChild(el("span", "awp-enhance-main-window-col-name", def.label));
        main.appendChild(label);
        main.appendChild(el("span", "awp-enhance-main-window-col-type", entry.name));
        main.appendChild(el("span", "awp-enhance-main-window-col-tag", sourceTagText(entry)));
        const order = el("span", "awp-enhance-main-window-col-order");
        const up = el("button", "awp-enhance-main-window-btn is-icon", "↑");
        up.type = "button";
        up.setAttribute("data-awp-col-up", entry.id);
        up.setAttribute("data-awp-focus", "col:" + entry.id + ":up");
        up.setAttribute("aria-label", "Move up " + def.label);
        up.title = "Move up " + def.label;
        if (columnNeighborIndex(index, -1) < 0) up.disabled = true;
        const down = el("button", "awp-enhance-main-window-btn is-icon", "↓");
        down.type = "button";
        down.setAttribute("data-awp-col-down", entry.id);
        down.setAttribute("data-awp-focus", "col:" + entry.id + ":down");
        down.setAttribute("aria-label", "Move down " + def.label);
        down.title = "Move down " + def.label;
        if (columnNeighborIndex(index, 1) < 0) down.disabled = true;
        const toggle = el("button", "awp-enhance-main-window-btn is-icon" + (panel.expandedId === entry.id ? " is-active" : ""), "⚙");
        toggle.type = "button";
        toggle.setAttribute("data-awp-col-toggle", entry.id);
        toggle.setAttribute("data-awp-focus", "col:" + entry.id + ":toggle");
        toggle.setAttribute("aria-label", "Expand column settings " + def.label);
        toggle.title = "Expand/collapse this column's settings";
        const handle = el("span", "awp-enhance-main-window-drag-handle", "≡");
        handle.setAttribute("data-awp-col-drag", entry.id);
        handle.setAttribute("data-awp-focus", "col:" + entry.id + ":drag");
        handle.setAttribute("draggable", "true");
        handle.setAttribute("role", "img");
        handle.setAttribute("aria-label", "Drag to reorder " + def.label);
        handle.title = "Drag to reorder (use the up/down buttons with the keyboard)";
        order.appendChild(handle);
        order.appendChild(up);
        order.appendChild(down);
        order.appendChild(toggle);
        main.appendChild(order);
        li.appendChild(main);
        if (panel.expandedId === entry.id) li.appendChild(buildColumnConfig(entry, def));
        return li;
    }

    function buildPanelShell() {
        const root = el("div", "awp-enhance-main-window-backdrop");
        root.setAttribute("data-awp", "enhance-main-window");
        root.setAttribute("data-awp-emw-panel", "1");

        const card = el("div", "awp-enhance-main-window-panel");
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-modal", "true");
        card.setAttribute("aria-label", "Enhance main window column settings (unofficial web port)");

        const head = el("div", "awp-enhance-main-window-head");
        head.appendChild(el("div", "awp-enhance-main-window-title", "Enhance main window - deck enhancement columns"));
        const closeBtn = el("button", "awp-enhance-main-window-btn is-icon awp-enhance-main-window-close", "×");
        closeBtn.type = "button";
        closeBtn.setAttribute("data-awp-act", "close");
        closeBtn.setAttribute("data-awp-focus", "act:close");
        closeBtn.setAttribute("aria-label", "Close the settings panel");
        closeBtn.title = "Close (Esc)";
        head.appendChild(closeBtn);

        const body = el("div", "awp-enhance-main-window-body");
        const foot = el("div", "awp-enhance-main-window-foot", DISCLAIMER);

        card.appendChild(head);
        card.appendChild(body);
        card.appendChild(foot);
        root.appendChild(card);
        return { root: root, body: body, closeBtn: closeBtn };
    }

    function findFocusTarget(root, key) {
        const nodes = root.querySelectorAll("[data-awp-focus]");
        for (let i = 0; i < nodes.length; i++) {
            if (nodes[i].getAttribute("data-awp-focus") === key) return nodes[i];
        }
        return null;
    }

    function rebuildPanelBody(focusKey) {
        if (!panel) return;
        const body = panel.body;
        const prevScroll = body.scrollTop;
        let key = focusKey || "";
        if (!key) {
            const active = document.activeElement;
            if (active && active.closest && active.closest('[data-awp-emw-panel="1"]')) {
                key = active.getAttribute("data-awp-focus") || "";
            }
        }
        while (body.firstChild) body.removeChild(body.firstChild);

        body.appendChild(
            el(
                "p",
                "awp-enhance-main-window-note",
                "Unofficial web port; not affiliated with Anki or the original desktop add-on authors. Changes only how the deck browser page is displayed, never decks or cards; settings are stored in this browser (mirrored by the host settings sync)."
            )
        );

        const colsSection = el("section", "awp-enhance-main-window-section");
        const colsHead = el("div", "awp-enhance-main-window-section-head");
        colsHead.appendChild(el("h3", "awp-enhance-main-window-section-title", "Columns and order (" + config.columns.length + " columns)"));
        const onlyLabel = el("label", "awp-enhance-main-window-field");
        const onlyCb = document.createElement("input");
        onlyCb.type = "checkbox";
        onlyCb.checked = !!panel.onlyVisible;
        onlyCb.setAttribute("data-awp-ui", "onlyVisible");
        onlyCb.setAttribute("data-awp-focus", "ui:onlyVisible");
        onlyLabel.appendChild(onlyCb);
        onlyLabel.appendChild(el("span", "awp-enhance-main-window-hint", "Show enabled columns only"));
        colsHead.appendChild(onlyLabel);
        colsSection.appendChild(colsHead);

        const colsList = el("ul", "awp-enhance-main-window-cols");
        for (let i = 0; i < config.columns.length; i++) {
            const entry = config.columns[i];
            const defs = CATALOG_BY_NAME[entry.name];
            if (!defs || !defs.length) continue;
            if (panel.onlyVisible && !entry.visible && panel.expandedId !== entry.id) continue;
            colsList.appendChild(buildColumnItem(entry, chooseDef(entry), i, config.columns.length));
        }
        colsSection.appendChild(colsList);
        if (!colsList.children.length) {
            colsSection.appendChild(el("div", "awp-enhance-main-window-hint", "No matching columns; turn off \"Show enabled columns only\" to see all columns."));
        }
        const notice = el("div", "awp-enhance-main-window-notice", "");
        notice.hidden = true;
        panel.noticeEl = notice;
        colsSection.appendChild(notice);

        const addRow = el("div", "awp-enhance-main-window-actions");
        addRow.appendChild(el("span", "awp-enhance-main-window-hint", "Add column"));
        const addSel = document.createElement("select");
        addSel.setAttribute("data-awp-add-select", "1");
        addSel.setAttribute("data-awp-focus", "ui:addType");
        for (let i = 0; i < COLUMN_CATALOG.length; i++) {
            const def = COLUMN_CATALOG[i];
            const o = document.createElement("option");
            o.value = def.key;
            o.textContent = def.label + " (" + def.name + ")";
            addSel.appendChild(o);
        }
        addRow.appendChild(addSel);
        const addBtn = el("button", "awp-enhance-main-window-btn", "Add column");
        addBtn.type = "button";
        addBtn.setAttribute("data-awp-act", "add-column");
        addBtn.setAttribute("data-awp-focus", "act:add");
        addRow.appendChild(addBtn);
        const origBtn = el("button", "awp-enhance-main-window-btn", "Apply desktop default columns");
        origBtn.type = "button";
        origBtn.setAttribute("data-awp-act", "apply-original");
        origBtn.setAttribute("data-awp-focus", "act:original");
        origBtn.title = "Reset the column list to the desktop config.json default columns and visibility switches";
        addRow.appendChild(origBtn);
        colsSection.appendChild(addRow);
        body.appendChild(colsSection);

        const valueSection = el("section", "awp-enhance-main-window-section");
        valueSection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Number display (cap value / dot in numbers / color zero)"));
        const capInput = makeOptNumber(
            "capValue",
            config.capValue === null || config.capValue === undefined ? "" : config.capValue,
            "No limit",
            undefined,
            1000000000,
            100
        );
        valueSection.appendChild(
            makeField("Cap value", capInput, "Leave empty or negative = no cap; 0 = show + for non-zero; positive = show N+ at the cap (default no cap, same as the desktop add-on)")
        );
        valueSection.appendChild(makeOptCheck("dotInNumbers", "Thousands separators (commas in numbers, e.g. 1,234; on by default in the desktop add-on)"));
        const zeroSel = makeOptSelect(
            "zeroMode",
            [
                ["hide", "Hide (desktop default)"],
                ["show", "Show 0 normally"],
                ["dim", "Dim"],
                ["color", "Custom color"],
            ],
            config.zeroMode
        );
        valueSection.appendChild(makeField("Zero display", zeroSel, "How to display 0 (or 0%) values (corresponds to desktop color zero)"));
        if (config.zeroMode === "color") {
            const zc = makeOptText("zeroColor", config.zeroColor, "e.g. red or #f59e0b");
            valueSection.appendChild(makeField("Zero color", zc, ""));
        }
        valueSection.appendChild(makeOptCheck("useColors", "Enable colors (red/green/blue adapt to light/dark themes; when off, theme text colors are not overridden)"));
        const dcc = makeOptText("defaultColumnColor", config.defaultColumnColor, "grey");
        valueSection.appendChild(makeField("Default column color", dcc, "Used when a column color is empty and the column name matches no rule (desktop default column color)"));
        body.appendChild(valueSection);

        const displaySection = el("section", "awp-enhance-main-window-section");
        displaySection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Parent deck, option group and refresh"));
        displaySection.appendChild(makeOptCheck("hideParent", "Hide parent deck values (when it has subdecks)"));
        displaySection.appendChild(makeOptCheck("hideParentWhenShown", "Only hide parent deck values when subdecks are expanded"));
        displaySection.appendChild(makeOptCheck("option", "Show deck option group name (desktop option setting)"));
        displaySection.appendChild(makeOptCheck("allowExtended", "Allow search/notes/stats columns (SearchCards / SearchNotes / Graphs)"));
        displaySection.appendChild(makeOptCheck("useSql", "Use exact SQL statistics (read-only RunDbCommand, ported desktop tree.py queries; falls back to the search approach when unavailable)"));
        const refreshInput = makeOptNumber("refreshSec", config.refreshSec, "30", 0, 3600, 5);
        displaySection.appendChild(makeField("Auto refresh interval (seconds)", refreshInput, "0 disables it; no refresh while the tab is hidden (desktop default 30 seconds)"));
        body.appendChild(displaySection);

        const decorSection = el("section", "awp-enhance-main-window-section");
        decorSection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Deck name colors and modifier symbols"));
        decorSection.appendChild(makeOptCheck("doColorEmpty", "Color empty deck names (no new cards; desktop do color empty)"));
        decorSection.appendChild(
            makeField(
                "Empty deck color",
                makeOptText("colorEmpty", config.colorEmpty, "red"),
                "Deck name color when there are no new cards (desktop color empty)"
            )
        );
        decorSection.appendChild(
            makeField(
                "Color with empty descendant",
                makeOptText("colorEmptyDescendant", config.colorEmptyDescendant, "green"),
                "Deck name color when a descendant is empty (desktop color empty descendant)"
            )
        );
        decorSection.appendChild(makeOptCheck("doColorMarked", "Color deck background when it has marked notes (desktop do color marked)"));
        decorSection.appendChild(
            makeField("Marked background", makeOptText("markedBg", config.markedBg, "powderblue"), "Marked but not ended (desktop marked background color)")
        );
        decorSection.appendChild(
            makeField(
                "Ended + marked background",
                makeOptText("endedMarkedBg", config.endedMarkedBg, "yellow"),
                "Ended (with end symbol) and marked (desktop ended marked background color)"
            )
        );
        decorSection.appendChild(
            makeField("End symbol", makeOptText("endSymbol", config.endSymbol, ";"), "Decks whose name contains this symbol count as finished and are excluded from empty coloring")
        );
        decorSection.appendChild(
            makeField("Given-up symbol", makeOptText("givenUpSymbol", config.givenUpSymbol, "/"), "Decks whose name contains this symbol are excluded from empty coloring")
        );
        decorSection.appendChild(
            makeField("Paused symbol", makeOptText("pauseSymbol", config.pauseSymbol, "="), "Decks whose name contains this symbol are excluded from empty coloring")
        );
        decorSection.appendChild(
            makeField("Book symbol", makeOptText("bookSymbol", config.bookSymbol, "{"), "Reserved desktop symbol (currently has no visible effect)")
        );
        body.appendChild(decorSection);

        const jsonSection = el("section", "awp-enhance-main-window-section");
        jsonSection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Configuration JSON (equivalent to desktop config.json)"));
        jsonSection.appendChild(
            el(
                "div",
                "awp-enhance-main-window-hint",
                "All settings above are shown live in this JSON; edit it and click \"Apply JSON\", or paste a legacy web config or a desktop config.json and import it. Changes apply immediately and are saved to local localStorage."
            )
        );
        const jsonArea = document.createElement("textarea");
        jsonArea.className = "awp-enhance-main-window-json-area";
        jsonArea.setAttribute("data-awp-json-input", "1");
        jsonArea.setAttribute("data-awp-focus", "json:input");
        jsonArea.setAttribute("spellcheck", "false");
        jsonArea.setAttribute("aria-label", "Configuration JSON editor");
        jsonArea.value = jsonDraft !== null ? jsonDraft : configToJsonText(config);
        jsonSection.appendChild(jsonArea);
        const jsonStatusEl = el("div", "awp-enhance-main-window-json-status" + (jsonStatusError ? " is-error" : ""), jsonStatus || "");
        jsonStatusEl.setAttribute("data-awp-json-status", "1");
        jsonStatusEl.setAttribute("role", "status");
        jsonSection.appendChild(jsonStatusEl);
        const jsonActions = el("div", "awp-enhance-main-window-actions");
        const jsonButtons = [
            ["json-apply", "json-apply", "Apply JSON", "Parse and apply the editor content (supports this plugin's v2, legacy web v1 and desktop config.json)"],
            ["json-format", "json-format", "Format", "Format the editor JSON with 2-space indentation"],
            ["json-copy", "json-copy", "Copy", "Copy the editor content to the clipboard"],
            ["json-download", "json-download", "Download config JSON", "Download this plugin's v2 config (enhance-main-window-config.json)"],
            ["download-desktop", "json-download-desktop", "Download desktop config.json", "Convert to the desktop add-on's config.json format and download"],
            ["json-import", "json-import", "Import file...", "Read and apply from a local .json file"],
            ["json-reload", "json-reload", "Reset editor", "Discard unapplied edits and reload the current config"],
        ];
        for (let i = 0; i < jsonButtons.length; i++) {
            const b = el("button", "awp-enhance-main-window-btn", jsonButtons[i][2]);
            b.type = "button";
            b.setAttribute("data-awp-act", jsonButtons[i][0]);
            b.setAttribute("data-awp-focus", "act:" + jsonButtons[i][1]);
            b.title = jsonButtons[i][3];
            jsonActions.appendChild(b);
        }
        const fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = ".json,application/json";
        fileInput.setAttribute("data-awp-json-file", "1");
        fileInput.style.display = "none";
        jsonActions.appendChild(fileInput);
        jsonSection.appendChild(jsonActions);
        body.appendChild(jsonSection);

        const limitsSection = el("section", "awp-enhance-main-window-section");
        limitsSection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Notes and limitations"));
        const limitLines = [
            "Deck row drag-to-reparent is supported by the web host (drag a deck row onto another deck row or the \"move to top level\" row at the top of the table); this plugin does not modify row draggable attributes or intercept row drag events. Column reordering is provided by this plugin (panel handles and header drag).",
            "Hover text on headers, cells and bar segments uses a custom HTML overlay: supports <br> line breaks and common inline tags (b/strong/i/em/u/code/span, etc.; other tags and all attributes are ignored) and positions itself inside the viewport; it hides on mouse leave, scroll, click, blur, Esc or unload. The native title is removed; aria-label is used as the accessibility fallback.",
            "By default, exact statistics use read-only SQL (AnkidroidService.RunDbCommand, SELECT only) with the desktop tree.py/node.py semantics; when the core is missing/demo mode or SQL is unavailable, it falls back to the RPC search/deck tree approach and the panel notice states the degradation and approximate items.",
            "The \"Custom CSS\" mentioned in the desktop README but absent from its config schema is not implemented; book symbol is kept but has no effect, same as the desktop add-on; deck option groups are shown as a separate column with a header (the desktop version uses a trailing header-less cell).",
        ];
        for (let i = 0; i < limitLines.length; i++) {
            limitsSection.appendChild(el("div", "awp-enhance-main-window-hint", limitLines[i]));
        }
        body.appendChild(limitsSection);

        const statusSection = el("section", "awp-enhance-main-window-section");
        statusSection.appendChild(el("h3", "awp-enhance-main-window-section-title", "Status and actions"));
        const statusEl = el("div", "awp-enhance-main-window-status", "");
        panel.statusEl = statusEl;
        statusSection.appendChild(statusEl);
        const actionsEl = el("div", "awp-enhance-main-window-actions");
        const refreshBtn = el("button", "awp-enhance-main-window-btn", "Refresh data");
        refreshBtn.type = "button";
        refreshBtn.setAttribute("data-awp-act", "refresh");
        refreshBtn.setAttribute("data-awp-focus", "act:refresh");
        refreshBtn.title = "Re-read the deck tree and clear search/statistics/option-group caches";
        const resetBtn = el("button", "awp-enhance-main-window-btn", "Restore web defaults");
        resetBtn.type = "button";
        resetBtn.setAttribute("data-awp-act", "reset");
        resetBtn.setAttribute("data-awp-focus", "act:reset");
        const closeBtn = el("button", "awp-enhance-main-window-btn is-primary", "Close");
        closeBtn.type = "button";
        closeBtn.setAttribute("data-awp-act", "close");
        closeBtn.setAttribute("data-awp-focus", "act:close-footer");
        actionsEl.appendChild(refreshBtn);
        actionsEl.appendChild(resetBtn);
        actionsEl.appendChild(closeBtn);
        statusSection.appendChild(actionsEl);
        statusSection.appendChild(
            el(
                "div",
                "awp-enhance-main-window-hint",
                "Shortcut: Ctrl+Shift+E opens or closes this panel (on the deck browser page); Esc closes it. Hover the bar segments to see what each one means."
            )
        );
        body.appendChild(statusSection);

        body.scrollTop = prevScroll;
        if (key) {
            let target = findFocusTarget(body, key);
            if ((!target || target.disabled) && key.indexOf(":up") > 0) {
                const parts = key.split(":");
                target = findFocusTarget(body, "col:" + parts[1] + ":check");
            }
            if ((!target || target.disabled) && key.indexOf(":down") > 0) {
                const parts = key.split(":");
                target = findFocusTarget(body, "col:" + parts[1] + ":check");
            }
            if (target && !target.disabled) {
                try {
                    target.focus({ preventScroll: true });
                } catch (err) {
                    try {
                        target.focus();
                    } catch (e2) {
                        // Ignore.
                    }
                }
            }
        }
        updatePanelStatus();
    }

    function openPanel() {
        if (disposed || panel) return;
        hideTooltipAndClear();
        const stale = document.querySelector('[data-awp-emw-panel="1"]');
        if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
        const shell = buildPanelShell();
        shell.root.addEventListener("click", onPanelClick);
        shell.root.addEventListener("change", onPanelChange);
        shell.root.addEventListener("input", onPanelInput);
        shell.root.addEventListener("dragstart", onPanelDragStart);
        shell.root.addEventListener("dragover", onPanelDragOver);
        shell.root.addEventListener("drop", onPanelDrop);
        shell.root.addEventListener("dragend", onPanelDragEnd);
        document.body.appendChild(shell.root);
        panelDrag = null;
        panel = {
            root: shell.root,
            body: shell.body,
            closeBtn: shell.closeBtn,
            statusEl: null,
            noticeEl: null,
            expandedId: null,
            onlyVisible: false,
        };
        document.addEventListener("keydown", onPanelKeydown, true);
        rebuildPanelBody("");
        try {
            shell.closeBtn.focus({ preventScroll: true });
        } catch (err) {
            // Ignore.
        }
    }

    function closePanel(skipFocus) {
        if (!panel) return;
        document.removeEventListener("keydown", onPanelKeydown, true);
        const root = panel.root;
        panelDrag = null;
        panel = null;
        try {
            if (root && root.parentNode) root.parentNode.removeChild(root);
        } catch (err) {
            // Ignore.
        }
        if (!skipFocus) {
            const entry = document.querySelector("[data-awp-emw-entry]");
            if (entry && typeof entry.focus === "function") {
                try {
                    entry.focus({ preventScroll: true });
                } catch (err) {
                    // Ignore.
                }
            }
        }
    }

    function setColumnVisible(id, visible) {
        const entry = findColumnById(id);
        if (!entry) return;
        entry.visible = !!visible;
        clearJsonDraft();
        if (entry.visible) softResetHealth();
        saveConfig();
        scheduleSync();
    }

    function columnNeighborIndex(index, dir) {
        if (index < 0 || index >= config.columns.length) return -1;
        const visible = !!config.columns[index].visible;
        for (let i = index + dir; i >= 0 && i < config.columns.length; i += dir) {
            if (!!config.columns[i].visible === visible) return i;
        }
        return -1;
    }

    function moveColumn(id, dir) {
        const idx = findColumnIndex(id);
        if (idx < 0) return;
        const target = columnNeighborIndex(idx, dir);
        if (target < 0) return;
        const entry = config.columns[idx];
        config.columns.splice(idx, 1);
        config.columns.splice(target, 0, entry);
        clearJsonDraft();
        saveConfig();
        scheduleSync();
        rebuildPanelBody(dir < 0 ? "col:" + id + ":up" : "col:" + id + ":down");
    }

    function clearJsonDraft() {
        jsonDraft = null;
        jsonStatus = "";
        jsonStatusError = false;
    }

    function setJsonStatus(text, isError) {
        jsonStatus = text || "";
        jsonStatusError = !!isError;
        if (!panel) return;
        const statusEl = panel.root.querySelector("[data-awp-json-status]");
        if (statusEl) {
            statusEl.textContent = jsonStatus;
            statusEl.className = "awp-enhance-main-window-json-status" + (jsonStatusError ? " is-error" : "");
        }
    }

    function moveColumnRelative(dragId, targetId, before) {
        if (!dragId || !targetId || dragId === targetId) return;
        const dragIdx = findColumnIndex(dragId);
        if (dragIdx < 0) return;
        const entry = config.columns[dragIdx];
        config.columns.splice(dragIdx, 1);
        const targetIdx = findColumnIndex(targetId);
        if (targetIdx < 0) {
            config.columns.splice(dragIdx, 0, entry);
            return;
        }
        const insertAt = before ? targetIdx : targetIdx + 1;
        config.columns.splice(insertAt, 0, entry);
        clearJsonDraft();
        saveConfig();
        scheduleSync();
    }

    function clearDragIndicators(root) {
        if (!root) return;
        const items = root.querySelectorAll("[data-col-item]");
        for (let i = 0; i < items.length; i++) {
            removeClass(items[i], "is-drop-before");
            removeClass(items[i], "is-drop-after");
        }
    }

    function onPanelDragStart(e) {
        if (!panel) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        const handle = target.closest("[data-awp-col-drag]");
        if (!handle) return;
        const id = handle.getAttribute("data-awp-col-drag");
        panelDrag = { id: id, targetId: null, before: false, itemEl: null };
        try {
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = "move";
                if (typeof e.dataTransfer.setData === "function") e.dataTransfer.setData("text/plain", id);
            }
        } catch (err) {
            // Ignore dataTransfer errors.
        }
        const item = panel.root.querySelector('[data-col-item="' + id + '"]');
        if (item) {
            panelDrag.itemEl = item;
            addClass(item, "is-dragging");
        }
    }

    function onPanelDragOver(e) {
        if (!panel || !panelDrag) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        const item = target.closest("[data-col-item]");
        if (!item) return;
        if (typeof e.preventDefault === "function") e.preventDefault();
        if (e.dataTransfer) {
            try {
                e.dataTransfer.dropEffect = "move";
            } catch (err) {
                // Ignore.
            }
        }
        const id = item.getAttribute("data-col-item");
        clearDragIndicators(panel.root);
        if (!id || id === panelDrag.id) {
            panelDrag.targetId = null;
            return;
        }
        let before = false;
        try {
            const rect = typeof item.getBoundingClientRect === "function" ? item.getBoundingClientRect() : null;
            if (rect && rect.height) before = e.clientY <= rect.top + rect.height / 2;
        } catch (err) {
            // Ignore.
        }
        panelDrag.targetId = id;
        panelDrag.before = before;
        addClass(item, before ? "is-drop-before" : "is-drop-after");
    }

    function onPanelDrop(e) {
        if (!panel || !panelDrag) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        const item = target && typeof target.closest === "function" ? target.closest("[data-col-item]") : null;
        if (!item) {
            if (panelDrag.itemEl) removeClass(panelDrag.itemEl, "is-dragging");
            clearDragIndicators(panel.root);
            panelDrag = null;
            return;
        }
        if (typeof e.preventDefault === "function") e.preventDefault();
        panelDrag.targetId = item.getAttribute("data-col-item");
        try {
            const rect = typeof item.getBoundingClientRect === "function" ? item.getBoundingClientRect() : null;
            if (rect && rect.height) panelDrag.before = e.clientY <= rect.top + rect.height / 2;
        } catch (err) {
            // Ignore.
        }
        const dragId = panelDrag.id;
        const targetId = panelDrag.targetId;
        const before = panelDrag.before;
        const root = panel.root;
        if (panelDrag.itemEl) removeClass(panelDrag.itemEl, "is-dragging");
        clearDragIndicators(root);
        panelDrag = null;
        if (!targetId || targetId === dragId) return;
        moveColumnRelative(dragId, targetId, before);
        rebuildPanelBody("col:" + dragId + ":drag");
    }

    function onPanelDragEnd() {
        if (!panel) return;
        if (panelDrag) {
            if (panelDrag.itemEl) removeClass(panelDrag.itemEl, "is-dragging");
            clearDragIndicators(panel.root);
        }
        panelDrag = null;
    }

    function onHeaderDragStart(e) {
        if (disposed) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        const th = target.closest("th[data-awp-emw-col]");
        if (!th) return;
        const table = th.closest(TABLE_SELECTOR);
        if (!table) return;
        const id = th.getAttribute("data-awp-emw-col");
        if (!id || id === "option-group") return;
        headerDrag = { id: id, table: table, targetId: null, before: false, overEl: null };
        addClass(th, "is-dragging");
        try {
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = "move";
                if (typeof e.dataTransfer.setData === "function") e.dataTransfer.setData("text/plain", id);
            }
        } catch (err) {
            // Ignore.
        }
    }

    function clearHeaderDragIndicators(table) {
        if (!table) return;
        const ths = table.querySelectorAll("thead th[data-awp-emw-col]");
        for (let i = 0; i < ths.length; i++) {
            removeClass(ths[i], "is-drop-before");
            removeClass(ths[i], "is-drop-after");
        }
    }

    function onHeaderDragOver(e) {
        if (!headerDrag) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        const th = target.closest("th[data-awp-emw-col]");
        if (!th || th.closest(TABLE_SELECTOR) !== headerDrag.table) return;
        const id = th.getAttribute("data-awp-emw-col");
        if (typeof e.preventDefault === "function") e.preventDefault();
        if (e.dataTransfer) {
            try {
                e.dataTransfer.dropEffect = "move";
            } catch (err) {
                // Ignore.
            }
        }
        if (!id || id === headerDrag.id || id === "option-group") return;
        let before = false;
        try {
            const rect = th.getBoundingClientRect();
            if (rect && rect.width) before = e.clientX <= rect.left + rect.width / 2;
        } catch (err) {
            // Ignore.
        }
        if (headerDrag.overEl && headerDrag.overEl !== th) {
            removeClass(headerDrag.overEl, "is-drop-before");
            removeClass(headerDrag.overEl, "is-drop-after");
        }
        headerDrag.overEl = th;
        headerDrag.targetId = id;
        headerDrag.before = before;
        removeClass(th, before ? "is-drop-after" : "is-drop-before");
        addClass(th, before ? "is-drop-before" : "is-drop-after");
    }

    function onHeaderDrop(e) {
        if (!headerDrag) return;
        const drag = headerDrag;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        const th = target && typeof target.closest === "function" ? target.closest("th[data-awp-emw-col]") : null;
        const table = drag.table;
        const ths = table ? table.querySelectorAll("thead th[data-awp-emw-col]") : [];
        for (let i = 0; i < ths.length; i++) {
            removeClass(ths[i], "is-dragging");
            removeClass(ths[i], "is-drop-before");
            removeClass(ths[i], "is-drop-after");
        }
        headerDrag = null;
        if (!th || th.closest(TABLE_SELECTOR) !== table) return;
        const id = th.getAttribute("data-awp-emw-col");
        if (!id || id === drag.id || id === "option-group") return;
        if (typeof e.preventDefault === "function") e.preventDefault();
        let before = false;
        try {
            const rect = th.getBoundingClientRect();
            if (rect && rect.width) before = e.clientX <= rect.left + rect.width / 2;
        } catch (err) {
            // Ignore.
        }
        suppressHeaderClickUntil = Date.now() + 350;
        moveColumnRelative(drag.id, id, before);
    }

    function onHeaderDragEnd() {
        if (!headerDrag) return;
        const table = headerDrag.table;
        clearHeaderDragIndicators(table);
        const ths = table ? table.querySelectorAll("thead th[data-awp-emw-col]") : [];
        for (let i = 0; i < ths.length; i++) removeClass(ths[i], "is-dragging");
        headerDrag = null;
    }

    function downloadTextFile(filename, text, mime) {
        try {
            if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
                throw new Error("Local download is not supported in this environment");
            }
            const blob = new Blob([text], { type: mime || "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = filename;
            a.style.display = "none";
            document.body.appendChild(a);
            if (typeof a.click === "function") a.click();
            if (a.parentNode) a.parentNode.removeChild(a);
            if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
            return true;
        } catch (err) {
            setJsonStatus("Download failed: " + errorMessage(err), true);
            return false;
        }
    }

    function fallbackCopyJson(text) {
        try {
            const area = panel && panel.root.querySelector("[data-awp-json-input]");
            if (area && typeof area.select === "function") area.select();
            if (typeof document.execCommand === "function" && document.execCommand("copy")) {
                setJsonStatus("Copied to the clipboard", false);
                return;
            }
        } catch (err) {
            // Ignore.
        }
        setJsonStatus("Copy failed; please select the editor text and copy it manually", true);
    }

    function copyJsonText(text) {
        try {
            if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                navigator.clipboard.writeText(text).then(
                    function () {
                        setJsonStatus("Copied to the clipboard", false);
                    },
                    function () {
                        fallbackCopyJson(text);
                    }
                );
                return;
            }
        } catch (err) {
            // Ignore.
        }
        fallbackCopyJson(text);
    }

    function attemptApplyJson(text, sourceLabel) {
        const res = parseConfigJsonText(text);
        if (!res.ok) {
            setJsonStatus("Apply failed: " + res.error, true);
            return false;
        }
        config = res.config;
        jsonDraft = null;
        if (panel && panel.expandedId && !findColumnById(panel.expandedId)) panel.expandedId = null;
        saveConfig();
        clearAllCaches();
        state.lastBaseSig = "";
        let msg;
        if (res.format === "desktop") msg = "Imported the desktop config.json and converted it to the web v2 config";
        else if (res.format === "v1") msg = "Migrated and applied the legacy web config";
        else msg = "Applied the v2 config";
        if (sourceLabel) msg += " (" + sourceLabel + ")";
        jsonStatus = msg;
        jsonStatusError = false;
        refreshTreeSoon(0);
        scheduleSync();
        if (panel) rebuildPanelBody("json:input");
        return true;
    }

    function handleJsonFile(file) {
        if (!file) return;
        const finish = function (text) {
            jsonDraft = String(text === null || text === undefined ? "" : text);
            const ok = attemptApplyJson(jsonDraft, "File " + (file.name || ""));
            if (!ok && panel) {
                const area = panel.root.querySelector("[data-awp-json-input]");
                if (area) area.value = jsonDraft;
                const statusEl = panel.root.querySelector("[data-awp-json-status]");
                if (statusEl) {
                    statusEl.textContent = jsonStatus;
                    statusEl.className = "awp-enhance-main-window-json-status" + (jsonStatusError ? " is-error" : "");
                }
            }
        };
        const fail = function (err) {
            setJsonStatus("Failed to read file: " + errorMessage(err), true);
        };
        try {
            if (file && typeof file.text === "function") {
                file.text().then(finish, fail);
                return;
            }
        } catch (err) {
            fail(err);
            return;
        }
        try {
            if (typeof FileReader !== "undefined") {
                const reader = new FileReader();
                reader.onload = function () {
                    finish(String(reader.result || ""));
                };
                reader.onerror = function () {
                    fail(reader.error || new Error("Read failed"));
                };
                reader.readAsText(file);
                return;
            }
        } catch (err) {
            fail(err);
            return;
        }
        fail(new Error("File reading is not supported in this environment"));
    }

    function onPanelInput(e) {
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.getAttribute !== "function") return;
        if (target.getAttribute("data-awp-json-input") !== "1") return;
        jsonDraft = target.value;
        if (jsonStatus) setJsonStatus("", false);
    }

    function currentJsonText() {
        if (panel) {
            const area = panel.root.querySelector("[data-awp-json-input]");
            if (area && typeof area.value === "string") return area.value;
        }
        return jsonDraft !== null ? jsonDraft : configToJsonText(config);
    }

    function duplicateColumn(id) {
        const idx = findColumnIndex(id);
        if (idx < 0) return;
        const source = config.columns[idx];
        let copy;
        try {
            copy = JSON.parse(JSON.stringify(source));
        } catch (err) {
            copy = null;
        }
        if (!copy || !copy.name) return;
        const used = usedIdsMap();
        copy.id = uniqueId(source.name === "bar" ? "bar" : slugOf(source.name), used);
        config.columns.splice(idx + 1, 0, copy);
        panel.expandedId = copy.id;
        panel.onlyVisible = false;
        clearJsonDraft();
        saveConfig();
        scheduleSync();
        rebuildPanelBody("col:" + copy.id + ":check");
    }

    function removeColumn(id) {
        const idx = findColumnIndex(id);
        if (idx < 0) return;
        config.columns.splice(idx, 1);
        if (panel.expandedId === id) panel.expandedId = null;
        clearJsonDraft();
        saveConfig();
        scheduleSync();
        rebuildPanelBody("ui:onlyVisible");
    }

    function addColumnFromSelect() {
        if (!panel) return;
        const sel = panel.body.querySelector("[data-awp-add-select]");
        const key = sel ? sel.value : "";
        const def = CATALOG_BY_KEY[key];
        if (!def) return;
        const used = usedIdsMap();
        const inst = makeInstance(def, { visible: true });
        inst.id = uniqueId(def.key, used);
        config.columns.push(inst);
        panel.expandedId = inst.id;
        panel.onlyVisible = false;
        clearJsonDraft();
        saveConfig();
        scheduleSync();
        rebuildPanelBody("col:" + inst.id + ":check");
    }

    function applyOriginalDefaultColumns() {
        const used = {};
        const list = [];
        for (let i = 0; i < ORIGINAL_CONFIG_ORDER.length; i++) {
            const key = ORIGINAL_CONFIG_ORDER[i][0];
            const present = ORIGINAL_CONFIG_ORDER[i][1];
            const def = CATALOG_BY_KEY[key];
            if (!def) continue;
            const inst = makeInstance(def, { visible: present });
            inst.id = uniqueId(def.key, used);
            list.push(inst);
        }
        if (!list.length) return;
        config.columns = list;
        if (panel) {
            panel.expandedId = null;
            panel.onlyVisible = false;
        }
        clearJsonDraft();
        saveConfig();
        scheduleSync();
        rebuildPanelBody("act:original");
    }

    function resetConfig() {
        config = makeDefaultConfig();
        clearJsonDraft();
        saveConfig();
        clearAllCaches();
        state.lastBaseSig = "";
        if (panel) {
            panel.expandedId = null;
            panel.onlyVisible = false;
        }
        refreshTreeSoon(0);
        scheduleSync();
        rebuildPanelBody("act:reset");
    }

    function manualRefresh() {
        clearAllCaches();
        state.lastBaseSig = "";
        refreshTree();
        if (config.useSql) refreshSql();
        scheduleSync();
        rebuildPanelBody("act:refresh");
    }

    function applyColumnOption(entry, field, target) {
        clearJsonDraft();
        if (field === "header") {
            const v = String(target.value === undefined || target.value === null ? "" : target.value).trim();
            entry.header = v === "" ? null : v;
        } else if (field === "color") {
            const v = String(target.value === undefined || target.value === null ? "" : target.value).trim();
            entry.color = v === "" ? null : v;
        } else if (field === "overlayDefault") {
            entry.overlay = target.checked ? null : "";
        } else if (field === "overlay") {
            entry.overlay = String(target.value === undefined || target.value === null ? "" : target.value);
        } else if (field === "absolute") {
            entry.absolute = !!target.checked;
        } else if (field === "percent") {
            entry.percent = !!target.checked;
        } else if (field === "subdeck") {
            entry.subdeck = !!target.checked;
        } else if (field === "names") {
            const names = sanitizeBarNames(String(target.value || "").split(","));
            if (names.length) entry.names = names;
            else {
                const def = chooseDef(entry);
                entry.names = (def.names || []).slice();
            }
        }
        saveConfig();
        scheduleSync();
    }

    function applyGlobalOption(key, target) {
        clearJsonDraft();
        if (key === "capValue") {
            const raw = String(target.value === undefined || target.value === null ? "" : target.value).trim();
            if (raw === "") config.capValue = null;
            else {
                const n = parseInt(raw, 10);
                if (!Number.isFinite(n) || n < 0) config.capValue = null;
                else config.capValue = clampInt(n, 0, 1000000000);
            }
        } else if (key === "dotInNumbers") config.dotInNumbers = !!target.checked;
        else if (key === "zeroMode") config.zeroMode = normalizeZeroMode(target.value);
        else if (key === "zeroColor") config.zeroColor = String(target.value || "").trim();
        else if (key === "useColors") config.useColors = !!target.checked;
        else if (key === "defaultColumnColor") config.defaultColumnColor = String(target.value || "").trim() || "grey";
        else if (key === "hideParent") config.hideParent = !!target.checked;
        else if (key === "hideParentWhenShown") config.hideParentWhenShown = !!target.checked;
        else if (key === "option") config.option = !!target.checked;
        else if (key === "allowExtended") {
            config.allowExtended = !!target.checked;
            if (config.allowExtended) softResetHealth();
        } else if (key === "useSql") {
            config.useSql = !!target.checked;
            if (config.useSql) {
                state.sql.status = "idle";
                state.sql.error = "";
                state.sql.data = null;
                state.sql.requestedSig = "";
                softResetHealth();
                refreshSqlSoon(0);
            } else {
                state.sql.status = "disabled";
                state.sql.error = "";
                state.sql.data = null;
                state.sql.requestedSig = "";
            }
        } else if (key === "refreshSec") {
            const n = parseInt(String(target.value || ""), 10);
            config.refreshSec = clampInt(Number.isFinite(n) ? n : 30, 0, 3600);
        } else if (key === "doColorEmpty") config.doColorEmpty = !!target.checked;
        else if (key === "colorEmpty") config.colorEmpty = String(target.value || "").trim() || "red";
        else if (key === "colorEmptyDescendant") config.colorEmptyDescendant = String(target.value || "").trim() || "green";
        else if (key === "doColorMarked") config.doColorMarked = !!target.checked;
        else if (key === "markedBg") config.markedBg = String(target.value || "").trim() || "powderblue";
        else if (key === "endedMarkedBg") config.endedMarkedBg = String(target.value || "").trim() || "yellow";
        else if (key === "endSymbol") config.endSymbol = String(target.value === undefined || target.value === null ? "" : target.value);
        else if (key === "givenUpSymbol") config.givenUpSymbol = String(target.value === undefined || target.value === null ? "" : target.value);
        else if (key === "pauseSymbol") config.pauseSymbol = String(target.value === undefined || target.value === null ? "" : target.value);
        else if (key === "bookSymbol") config.bookSymbol = String(target.value === undefined || target.value === null ? "" : target.value);
        saveConfig();
        scheduleSync();
    }

    function onPanelChange(e) {
        if (!panel) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.getAttribute !== "function") return;
        const focusKey = target.getAttribute("data-awp-focus") || "";
        if (target.getAttribute("data-awp-json-file") === "1") {
            const file = target.files && target.files.length ? target.files[0] : null;
            handleJsonFile(file);
            try {
                target.value = "";
            } catch (err) {
                // Ignore.
            }
            return;
        }
        const ui = target.getAttribute("data-awp-ui");
        if (ui === "onlyVisible") {
            panel.onlyVisible = !!target.checked;
            rebuildPanelBody(focusKey);
            return;
        }
        const colCheck = target.getAttribute("data-awp-col-check");
        if (colCheck) {
            setColumnVisible(colCheck, !!target.checked);
            rebuildPanelBody(focusKey);
            return;
        }
        const colOpt = target.getAttribute("data-awp-col-opt");
        if (colOpt) {
            const entry = findColumnById(target.getAttribute("data-awp-col-id"));
            if (entry) {
                applyColumnOption(entry, colOpt, target);
                rebuildPanelBody(focusKey);
            }
            return;
        }
        const opt = target.getAttribute("data-awp-opt");
        if (opt) {
            applyGlobalOption(opt, target);
            rebuildPanelBody(focusKey);
        }
    }

    function onPanelClick(e) {
        if (!panel) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        if (target === panel.root) {
            closePanel();
            return;
        }
        const up = target.closest("[data-awp-col-up]");
        if (up) {
            moveColumn(up.getAttribute("data-awp-col-up"), -1);
            return;
        }
        const down = target.closest("[data-awp-col-down]");
        if (down) {
            moveColumn(down.getAttribute("data-awp-col-down"), 1);
            return;
        }
        const toggle = target.closest("[data-awp-col-toggle]");
        if (toggle) {
            const id = toggle.getAttribute("data-awp-col-toggle");
            panel.expandedId = panel.expandedId === id ? null : id;
            rebuildPanelBody("col:" + id + ":toggle");
            return;
        }
        const dup = target.closest("[data-awp-col-dup]");
        if (dup) {
            duplicateColumn(dup.getAttribute("data-awp-col-dup"));
            return;
        }
        const resetCol = target.closest("[data-awp-col-reset]");
        if (resetCol) {
            const id = resetCol.getAttribute("data-awp-col-reset");
            const entry = findColumnById(id);
            if (entry) {
                resetInstanceToDefaults(entry);
                saveConfig();
                scheduleSync();
                rebuildPanelBody("col:" + id + ":reset");
            }
            return;
        }
        const removeCol = target.closest("[data-awp-col-remove]");
        if (removeCol) {
            removeColumn(removeCol.getAttribute("data-awp-col-remove"));
            return;
        }
        const preset = target.closest("[data-awp-bar-preset]");
        if (preset) {
            const key = preset.getAttribute("data-awp-bar-preset");
            const entry = findColumnById(preset.getAttribute("data-awp-col-id"));
            const def = CATALOG_BY_KEY[key];
            if (entry && def && def.names) {
                entry.names = def.names.slice();
                clearJsonDraft();
                saveConfig();
                scheduleSync();
                rebuildPanelBody("col:" + entry.id + ":names");
            }
            return;
        }
        const actEl = target.closest("[data-awp-act]");
        if (actEl) {
            const act = actEl.getAttribute("data-awp-act");
            if (act === "close") closePanel();
            else if (act === "reset") resetConfig();
            else if (act === "refresh") manualRefresh();
            else if (act === "add-column") addColumnFromSelect();
            else if (act === "apply-original") applyOriginalDefaultColumns();
            else if (act === "json-apply") {
                const text = currentJsonText();
                jsonDraft = text;
                attemptApplyJson(text, "");
            } else if (act === "json-format") {
                const area = panel.root.querySelector("[data-awp-json-input]");
                const text = area ? area.value : currentJsonText();
                try {
                    const parsed = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
                    const pretty = JSON.stringify(parsed, null, 2);
                    jsonDraft = pretty;
                    if (area) area.value = pretty;
                    setJsonStatus("Formatted", false);
                } catch (err) {
                    setJsonStatus("JSON syntax error: " + errorMessage(err), true);
                }
            } else if (act === "json-copy") {
                copyJsonText(currentJsonText());
            } else if (act === "json-download") {
                if (downloadTextFile("enhance-main-window-config.json", configToJsonText(config))) {
                    setJsonStatus("Downloaded enhance-main-window-config.json", false);
                }
            } else if (act === "download-desktop") {
                const desktopJson = JSON.stringify(buildDesktopExportConfig(config), null, 2);
                if (downloadTextFile("enhance-main-window-desktop-config.json", desktopJson)) {
                    setJsonStatus("Downloaded desktop config.json (enhance-main-window-desktop-config.json)", false);
                }
            } else if (act === "json-import") {
                const fi = panel.root.querySelector("[data-awp-json-file]");
                if (fi) {
                    if (typeof fi.click === "function") fi.click();
                    else setJsonStatus("File selection is not supported in this environment; paste JSON into the editor instead", true);
                }
            } else if (act === "json-reload") {
                clearJsonDraft();
                rebuildPanelBody("json:input");
            }
        }
    }

    function onPanelKeydown(e) {
        if (!panel) return;
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closePanel();
            return;
        }
        if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && String(e.key).toLowerCase() === "e") {
            e.preventDefault();
            e.stopPropagation();
            closePanel();
            return;
        }
        if (!isTypingTarget(e.target)) {
            e.stopPropagation();
        }
    }

    function onDocumentClick(e) {
        if (disposed) return;
        const target = e.target && e.target.nodeType === 1 ? e.target : null;
        if (!target || typeof target.closest !== "function") return;
        if (Date.now() < suppressHeaderClickUntil && target.closest("th[data-awp-emw-col]")) {
            e.preventDefault();
            return;
        }
        if (target.closest("[data-awp-emw-entry]")) {
            e.preventDefault();
            openPanel();
            return;
        }
        const th = target.closest("th[data-awp-emw-col]");
        if (th && th.closest(TABLE_SELECTOR)) {
            e.preventDefault();
            openPanel();
        }
    }

    function onGlobalKeydown(e) {
        if (disposed || panel) return;
        if (e.defaultPrevented || e.repeat) return;
        if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
        if (String(e.key).toLowerCase() !== "e") return;
        if (isTypingTarget(e.target)) return;
        if (document.querySelector(".screen-layer, .ui-dialog-layer, .ui-menu")) return;
        if (!hasTable()) return;
        e.preventDefault();
        openPanel();
    }

    function onVisibilityChange() {
        if (disposed) return;
        if (document.visibilityState === "hidden") {
            hideTooltipAndClear();
            return;
        }
        scheduleSync();
        if (state.tree.status === "idle" || state.tree.status === "error" || state.tree.status === "unavailable") {
            refreshTreeSoon(0);
        }
    }

    const offs = [];
    function subscribe(event, handler) {
        try {
            if (typeof api.on !== "function") return;
            const off = api.on(event, handler);
            if (typeof off === "function") offs.push(off);
        } catch (err) {
            // Ignore event subscription errors.
        }
    }

    subscribe("main:ready", function () {
        scheduleSync();
        refreshTreeSoon(250);
    });
    subscribe("screen:opened", function () {
        closePanel();
        scheduleSync();
        if (hasTable()) {
            softResetHealth();
            refreshTreeSoon(300);
        }
    });
    subscribe("profile:changed", function () {
        clearAllCaches();
        state.tree.map = new Map();
        state.tree.status = "idle";
        state.tree.count = 0;
        state.tree.error = "";
        state.lastBaseSig = "";
        scheduleSync();
        refreshTreeSoon(200);
    });
    subscribe("sync:finished", function (payload) {
        const ok = !!(payload && (payload.type === "synced" || payload.ok === true));
        if (!ok) return;
        clearAllCaches();
        scheduleSync();
        refreshTreeSoon(300);
    });

    try {
        if (typeof MutationObserver !== "undefined") {
            observer = new MutationObserver(function () {
                if (!disposed) scheduleSync();
            });
            const target = document.body || document.documentElement;
            if (target) observer.observe(target, { childList: true, subtree: true, characterData: true });
        }
    } catch (err) {
        observer = null;
    }

    document.addEventListener("click", onDocumentClick, false);
    window.addEventListener("keydown", onGlobalKeydown);
    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("dragstart", onHeaderDragStart, false);
    document.addEventListener("dragover", onHeaderDragOver, false);
    document.addEventListener("drop", onHeaderDrop, false);
    document.addEventListener("dragend", onHeaderDragEnd, false);
    document.addEventListener("mouseover", onTooltipMouseOver, false);
    document.addEventListener("mouseout", onTooltipMouseOut, false);
    document.addEventListener("focusin", onTooltipFocusIn, false);
    document.addEventListener("focusout", onTooltipFocusOut, false);
    document.addEventListener("scroll", onTooltipScroll, true);
    document.addEventListener("click", onTooltipClick, false);
    document.addEventListener("keydown", onTooltipKeydown, false);
    window.addEventListener("resize", onTooltipResize);

    try {
        state.timer = window.setInterval(tick, 1000);
    } catch (err) {
        state.timer = 0;
    }

    try {
        if (typeof api.registerSettingsOpener === "function") api.registerSettingsOpener(openPanel);
    } catch (err) {
        // Ignore.
    }

    scheduleSync();

    function dispose() {
        if (disposed) return;
        disposed = true;
        try {
            if (state.raf) window.cancelAnimationFrame(state.raf);
        } catch (err) {
            // Ignore.
        }
        state.raf = 0;
        try {
            if (state.timer) window.clearInterval(state.timer);
        } catch (err) {
            // Ignore.
        }
        state.timer = 0;
        try {
            if (state.treeDebounce) window.clearTimeout(state.treeDebounce);
        } catch (err) {
            // Ignore.
        }
        state.treeDebounce = 0;
        try {
            if (state.sqlDebounce) window.clearTimeout(state.sqlDebounce);
        } catch (err) {
            // Ignore.
        }
        state.sqlDebounce = 0;
        try {
            if (observer) observer.disconnect();
        } catch (err) {
            // Ignore.
        }
        observer = null;
        document.removeEventListener("click", onDocumentClick, false);
        window.removeEventListener("keydown", onGlobalKeydown);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        document.removeEventListener("dragstart", onHeaderDragStart, false);
        document.removeEventListener("dragover", onHeaderDragOver, false);
        document.removeEventListener("drop", onHeaderDrop, false);
        document.removeEventListener("dragend", onHeaderDragEnd, false);
        document.removeEventListener("mouseover", onTooltipMouseOver, false);
        document.removeEventListener("mouseout", onTooltipMouseOut, false);
        document.removeEventListener("focusin", onTooltipFocusIn, false);
        document.removeEventListener("focusout", onTooltipFocusOut, false);
        document.removeEventListener("scroll", onTooltipScroll, true);
        document.removeEventListener("click", onTooltipClick, false);
        document.removeEventListener("keydown", onTooltipKeydown, false);
        window.removeEventListener("resize", onTooltipResize);
        headerDrag = null;
        hoverTipTarget = null;
        focusTipTarget = null;
        activeTipTarget = null;
        if (tooltipEl && tooltipEl.parentNode) tooltipEl.parentNode.removeChild(tooltipEl);
        tooltipEl = null;
        tooltipBody = null;
        tooltipMeta = null;
        closePanel(true);
        try {
            for (let i = 0; i < offs.length; i++) {
                try {
                    offs[i]();
                } catch (e2) {
                    // Ignore.
                }
            }
            offs.length = 0;
        } catch (err) {
            // Ignore.
        }
        state.jobsPending.clear();
        state.jobsInflight.clear();
        state.searchCache.clear();
        state.statsCache.clear();
        state.optionCache.clear();
        state.optionConfigCache.clear();
        state.searchFail.clear();
        state.statsFail.clear();
        state.optionFail.clear();
        state.sql.data = null;
        state.sql.requestedSig = "";
        state.sql.status = "idle";
        state.sql.error = "";
        try {
            removeStaleArtifacts();
        } catch (err) {
            // Ignore.
        }
        try {
            if (typeof removeStyle === "function") removeStyle();
        } catch (err) {
            // Ignore.
        }
        removeStyle = null;
    }

    return dispose;
}
