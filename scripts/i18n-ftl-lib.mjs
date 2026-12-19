// Shared FTL parsing, Fluent flattening and canonical-key helpers used by
// scripts/i18n-ftl.mjs (dictionary generation) and scripts/i18n-reuse*.mjs
// (translation reuse analysis / generated official-English overlay).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FTL = join(ROOT, "core", "ftl");

/* ---- FTL parsing ---------------------------------------------------------- */
const MSG_RE = /^(-?[A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$/;

/** Parse one .ftl file into { id: rawPattern }. Handles multi-line patterns (including
 *  blank lines inside a pattern) and skips attributes/comments. */
export function parseFtl(text) {
    const messages = {};
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
            i++;
            continue;
        }
        const m = MSG_RE.exec(line);
        if (!m) {
            i++;
            continue;
        }
        const id = m[1];
        const buf = [m[2]];
        let inAttr = false;
        i++;
        while (i < lines.length) {
            const l = lines[i];
            if (/^[^\s]/.test(l)) break; // new entry / comment at column 0
            if (/^\s*$/.test(l)) {
                // A blank line ends the pattern unless more indented continuation follows.
                let j = i;
                while (j < lines.length && /^\s*$/.test(lines[j])) j++;
                if (j < lines.length && /^\s+\S/.test(lines[j]) && !/^\s*#/.test(lines[j]) && !/^\s+\.[A-Za-z][\w-]*\s*=/.test(lines[j])) {
                    if (!inAttr) for (let k = i; k < j; k++) buf.push("");
                    i = j;
                    continue;
                }
                break;
            }
            if (/^\s*#/.test(l)) {
                // indented comment: skip (does not end the entry if indented? treat as end for safety)
                if (/^#/.test(l)) break;
                i++;
                continue;
            }
            if (/^\s+\.[A-Za-z][A-Za-z0-9_-]*\s*=/.test(l)) {
                inAttr = true;
                i++;
                continue;
            }
            if (inAttr) {
                i++;
                continue;
            }
            buf.push(l);
            i++;
        }
        // Dedent continuation lines (strip the smallest common indentation).
        const first = buf[0];
        const cont = buf.slice(1);
        let minIndent = Infinity;
        for (const l of cont) {
            if (l.trim() === "") continue;
            const mm = /^( *)/.exec(l);
            minIndent = Math.min(minIndent, mm[1].length);
        }
        if (!Number.isFinite(minIndent)) minIndent = 0;
        const dedented = cont.map((l) => (l.trim() === "" ? "" : l.slice(minIndent)));
        const parts = [first, ...dedented];
        // Drop leading/trailing empty lines, keep interior blank lines.
        while (parts.length && parts[0].trim() === "") parts.shift();
        while (parts.length && parts[parts.length - 1].trim() === "") parts.pop();
        messages[id] = parts.join("\n").replace(/[ \t]+$/gm, "");
    }
    return messages;
}

export function loadDir(dir) {
    const out = {};
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
        if (!name.endsWith(".ftl")) continue;
        Object.assign(out, parseFtl(readFileSync(join(dir, name), "utf8")));
    }
    return out;
}

export function loadLang(code) {
    const messages = {};
    Object.assign(messages, loadDir(join(FTL, "core-repo", "core", code)));
    Object.assign(messages, loadDir(join(FTL, "qt-repo", "desktop", code)));
    return messages;
}

export function loadEnglishSource() {
    const messages = {};
    Object.assign(messages, loadDir(join(FTL, "core")));
    Object.assign(messages, loadDir(join(FTL, "qt")));
    return messages;
}

/* ---- Fluent placeable flattening ------------------------------------------ */
function matchBrace(text, start) {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (ch === '"') {
            i++;
            while (i < text.length && text[i] !== '"') {
                if (text[i] === "\\") i++;
                i++;
            }
            continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

function findTopLevelArrow(text) {
    let depth = 0;
    for (let i = 0; i < text.length - 1; i++) {
        const ch = text[i];
        if (ch === '"') {
            i++;
            while (i < text.length && text[i] !== '"') {
                if (text[i] === "\\") i++;
                i++;
            }
            continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (depth === 0 && ch === "-" && text[i + 1] === ">") return i;
    }
    return -1;
}

function findNextVariant(text) {
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '"') {
            i++;
            while (i < text.length && text[i] !== '"') {
                if (text[i] === "\\") i++;
                i++;
            }
            continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (depth === 0 && /\s/.test(ch)) {
            const m = /^\s*(\*?)\[[^\]]+\]/.exec(text.slice(i));
            if (m) return i;
        }
    }
    return text.length;
}

function parseVariants(body) {
    const variants = [];
    let i = 0;
    const n = body.length;
    let current = null;
    while (i < n) {
        while (i < n && /\s/.test(body[i])) i++;
        if (i >= n) break;
        const m = /^(\*?)\[([^\]]+)\]/.exec(body.slice(i));
        if (m) {
            if (current) variants.push(current);
            current = { key: m[2].trim(), def: m[1] === "*", pattern: "" };
            i += m[0].length;
            continue;
        }
        if (current) {
            const rest = body.slice(i);
            const next = findNextVariant(rest);
            current.pattern += rest.slice(0, next);
            i += next;
        } else {
            i++;
        }
    }
    if (current) variants.push(current);
    return variants;
}

function collapse(text) {
    return text.replace(/[ \t]*\n[ \t]*/g, " ").replace(/[ \t]+/g, " ");
}

export function flattenPattern(pattern, messages, seen = new Set()) {
    let out = "";
    let i = 0;
    while (i < pattern.length) {
        const ch = pattern[i];
        if (ch !== "{") {
            out += ch;
            i++;
            continue;
        }
        const end = matchBrace(pattern, i);
        if (end < 0) {
            out += pattern.slice(i);
            break;
        }
        const inner = pattern.slice(i + 1, end).trim();
        out += flattenPlaceable(inner, messages, seen);
        i = end + 1;
    }
    return out;
}

function flattenPlaceable(inner, messages, seen) {
    if (inner === "") return "";
    // Select expression
    const arrow = findTopLevelArrow(inner);
    if (arrow >= 0) {
        const variants = parseVariants(inner.slice(arrow + 2));
        const chosen = variants.find((v) => v.def) ?? variants.find((v) => v.key === "other") ?? variants[variants.length - 1];
        if (!chosen) return "";
        return collapse(flattenPattern(chosen.pattern, messages, seen)).trim();
    }
    // Variable reference
    const varM = /^\$([A-Za-z][\w-]*)$/.exec(inner);
    if (varM) return "{" + varM[1] + "}";
    // Function call: NUMBER($var) / DATETIME($var, ...)
    const fnM = /^[A-Z][A-Z0-9_]*\(\s*\$?([A-Za-z][\w-]*)/.exec(inner);
    if (fnM) return "{" + fnM[1] + "}";
    // String literal
    if (/^".*"$/s.test(inner)) {
        return inner.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    // Message / term reference
    const refM = /^(-?[A-Za-z][A-Za-z0-9_-]*)(\.[A-Za-z][\w-]*)?$/.exec(inner);
    if (refM) {
        const ref = refM[1];
        if (seen.has(ref)) return "";
        const raw = messages[ref];
        if (raw === undefined) return "";
        const next = new Set(seen);
        next.add(ref);
        return collapse(flattenPattern(raw, messages, next)).trim();
    }
    return inner;
}

export function cleanTarget(flat) {
    return flat
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/* ---- Canonical FTL id per zh value ----------------------------------------- */
// Several FTL ids share the same zh string ("牌组" = Decks / Deck / deck). Pick one
// canonical id per zh value so every language uses the same semantic entry.
export const PREFERRED_IDS = {
    "牌组": "actions-decks",
    "设置": "preferences-preferences",
    "同步": "qt-misc-sync",
    "统计": "qt-misc-stats",
    "浏览": "qt-misc-browse",
    "自定义学习": "actions-custom-study",
    "编辑": "studying-edit",
    "搁置": "studying-bury",
    "学习中": "decks-learn-header",
    "待复习": "decks-review-header",
    "导出": "actions-export",
    "导入": "actions-import",
    "删除": "actions-delete",
    "选项": "actions-options",
    "描述": "scheduling-description",
    "保存": "actions-save",
    "添加": "actions-add",
    "重命名": "actions-rename",
    "帮助": "actions-help",
    "关闭": "actions-close",
    "取消": "actions-cancel",
    "确定": "help-ok",
    "未学习": "actions-new",
    "学习": "decks-study",
    "更新": "actions-update-note",
};
const PREFIX_SCORE = [
    ["actions-", 100],
    ["qt-accel-", 98],
    ["qt-misc-", 95],
    ["decks-", 90],
    ["studying-", 86],
    ["scheduling-", 82],
    ["preferences-", 78],
    ["statistics-", 72],
    ["browsing-", 70],
    ["editing-", 66],
    ["adding-", 65],
    ["fields-", 64],
    ["notetypes-", 62],
    ["card-templates-", 60],
    ["sync-", 58],
    ["profiles-", 57],
    ["about-", 56],
    ["help-", 55],
    ["custom-study-", 52],
    ["deck-config-", 48],
    ["empty-cards-", 44],
    ["importing-", 43],
    ["exporting-", 43],
    ["media-check-", 42],
    ["database-check-", 42],
    ["addons-", 40],
];

function idScore(id) {
    const idx = PREFIX_SCORE.findIndex(([p]) => id.startsWith(p));
    return idx >= 0 ? PREFIX_SCORE[idx][1] : 30;
}

/* ---- Placeholders / compatibility ----------------------------------------- */
export const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

export function placeholderNames(text) {
    const out = [];
    PLACEHOLDER.lastIndex = 0;
    let m;
    while ((m = PLACEHOLDER.exec(text))) out.push(m[1]);
    return out;
}

/**
 * A target is usable for a key when every placeholder in the target can be
 * filled from the key: either by name ({decks} in both) or positionally (the
 * key has at least as many placeholders as the target). Entries whose target
 * needs a value the key cannot provide are dropped, so the runtime never
 * prints a literal "{name}".
 */
export function compatible(key, target) {
    const keyNames = placeholderNames(key);
    const targetNames = placeholderNames(target);
    if (targetNames.length === 0) return true;
    if (keyNames.length === 0) return false;
    return targetNames.every((n) => keyNames.includes(n)) || targetNames.length <= keyNames.length;
}

/** Flatten an FTL id to plain text (variables become {name}, default select branch). */
export function flattenFor(messages, id) {
    const raw = messages[id];
    if (raw === undefined) return null;
    try {
        const flat = cleanTarget(flattenPattern(raw, messages));
        return flat || null;
    } catch {
        return null;
    }
}

/**
 * Map every FTL id with a Chinese zh-CN value to its zh source key (the key
 * used by the runtime dictionaries) and group ids by that key. Ids are sorted
 * so the canonical entry comes first (PREFERRED_IDS, then prefix score, then id).
 */
export function buildZhIndex(zhJson) {
    const zhMessages = loadLang("zh-CN");
    const zhKeyById = new Map();
    let zhFromFtl = 0;
    let zhFromJson = 0;
    for (const [id, zhVal] of Object.entries(zhJson)) {
        if (typeof zhVal !== "string" || !HAN.test(zhVal)) continue;
        let key = zhVal;
        const flatZh = flattenFor(zhMessages, id);
        if (flatZh && HAN.test(flatZh)) {
            key = flatZh;
            zhFromFtl++;
        } else {
            zhFromJson++;
        }
        zhKeyById.set(id, key);
    }
    const idsByKey = new Map();
    for (const [id, key] of zhKeyById) {
        if (!idsByKey.has(key)) idsByKey.set(key, []);
        idsByKey.get(key).push(id);
    }
    for (const [key, ids] of idsByKey) {
        ids.sort((a, b) => {
            const pa = PREFERRED_IDS[key] === a ? 1 : 0;
            const pb = PREFERRED_IDS[key] === b ? 1 : 0;
            if (pa !== pb) return pb - pa;
            const sa = idScore(a);
            const sb = idScore(b);
            if (sa !== sb) return sb - sa;
            return a.localeCompare(b);
        });
    }
    return { zhKeyById, idsByKey, zhFromFtl, zhFromJson };
}
