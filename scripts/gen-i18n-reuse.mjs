#!/usr/bin/env node
// Reuse official Anki English translations for our hand-written en-US dictionary.
//
// The app uses zh-CN source strings as i18n keys. Many custom UI keys already
// exist in the official FTL sources (same zh-CN text, or different wording /
// punctuation, or placeholders named differently). This script:
//   1. learns / keeps a mapping  scripts/i18n-reuse-map.json  (key -> FTL id + mode)
//   2. generates the overlay     src/i18n/generated/en-US-reuse.json
//   3. (--prune) removes mapped keys (and earlier duplicate copies) from the
//      hand-written shards after backing them up to docs/audit/i18n-shards-backup/
//   4. writes the analysis report docs/audit/reuse-i18n-report.json
//   5. (--check) verifies everything is in sync without writing
//   6. (--ensure) build-time fast path: only regenerate the overlay from map
//
// Usage: node scripts/gen-i18n-reuse.mjs [--prune] [--check] [--ensure] [--quiet]
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT, buildZhIndex, compatible, flattenFor, loadEnglishSource, loadLang, placeholderNames } from "./i18n-ftl-lib.mjs";

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const PRUNE = args.includes("--prune");
const ENSURE = args.includes("--ensure");
const QUIET = args.includes("--quiet");
const ZH_JSON = join(ROOT, "docs/reference/zh-CN-strings-26.11.json");
const SHARD_DIR = join(ROOT, "src/i18n/dict/en-US");
const MAP_FILE = join(ROOT, "scripts/i18n-reuse-map.json");
const OVERLAY_FILE = join(ROOT, "src/i18n/generated/en-US-reuse.json");
const REPORT_FILE = join(ROOT, "docs/audit/reuse-i18n-report.json");
const BACKUP_DIR = join(ROOT, "docs/audit/i18n-shards-backup");

// Short zh keys whose official FTL English differs by screen context. They are
// deliberately kept in the hand-written shards (or translated with __tEn at the
// call site) so a stats-specific string (e.g. statistics-range-deck = "deck")
// cannot override the toolbar label "Decks".
const BLOCKED_KEYS = new Set(["牌组", "全部", "集合", "笔记"]);

/* ---- pure helpers --------------------------------------------------------- */
const HAN_CLASS = "\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
const HAN_RE = new RegExp("[" + HAN_CLASS + "]");
const HAN_RUN_RE = new RegExp("[" + HAN_CLASS + "]{2,}", "g");
const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function splitPunct(s) {
    const m = /^(.*?)([.\u2026:!]*)$/s.exec(s);
    let p = m[2] || "";
    if (p === "..") p = ".";
    return { base: m[1], suffix: p };
}

function curlyQuotes(s) {
    let open = true;
    return s.replace(/"/g, () => { const c = open ? "\u201c" : "\u201d"; open = !open; return c; });
}

function normZh(s) {
    return s
        .replace(/[\uff08(]&[A-Za-z][\uff09)]/g, "")
        .replace(/\{[A-Za-z0-9_]+\}/g, "{}")
        .replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u2026]/g, "...")
        .replace(/\s+/g, "")
        .replace(/\uff1a/g, ":").replace(/\uff0c/g, ",")
        .replace(/[.\uff01!\u3002\uff1b;]+$/g, "").replace(/:/g, "").replace(/\.\.\.$/g, "")
        .trim();
}

function zhInfo(raw) {
    const norm = normZh(raw);
    const han = norm.replace(new RegExp("[^" + HAN_CLASS + "]", "g"), "");
    const runs = new Set();
    if (han.length >= 2) for (const r of han.match(HAN_RUN_RE) || []) for (let i = 0; i < r.length - 1; i++) runs.add(r.slice(i, i + 2));
    return { raw, norm, han, runs };
}

/** 0 exact zh, 1 normalized zh equal, 2 containment, 3 shared Han bigram, -1 unrelated. */
function relOf(a, b) {
    if (a.raw === b.raw) return 0;
    if (a.norm === b.norm) return 1;
    if (a.han.length >= 2 && b.han.length >= 2 && (a.han.includes(b.han) || b.han.includes(a.han))) return 2;
    if (a.runs.size && b.runs.size) { for (const r of a.runs) if (b.runs.has(r)) return 3; }
    return -1;
}

/** Rename official English placeholders to our zh key placeholders (positional when counts match). */
function renameEn(en, keyPlaceholders) {
    const names = placeholderNames(en);
    if (names.length === 0) return en;
    if (names.every((n) => keyPlaceholders.includes(n))) return en;
    const uniqE = [...new Set(names)];
    const uniqK = [...new Set(keyPlaceholders)];
    if (uniqE.length !== uniqK.length || names.length !== keyPlaceholders.length) return null;
    const map = new Map();
    uniqE.forEach((n, i) => map.set(n, uniqK[i]));
    return en.replace(PLACEHOLDER_RE, (m, n) => (map.has(n) ? "{" + map.get(n) + "}" : m));
}

/** Derive our shard English from an official (zh, en) pair; returns mode + metadata or null. */
function deriveFromOfficial(cand, key, shardEn) {
    const kp = placeholderNames(key);
    const renamed = renameEn(cand.en, kp);
    if (renamed === null) return null;
    if (renamed === shardEn) return { mode: "exact", derived: renamed };
    const a = splitPunct(renamed);
    const b = splitPunct(shardEn);
    for (const v of [{ base: a.base }, { base: curlyQuotes(a.base), quotes: "curly" }]) {
        if (v.base !== b.base) continue;
        const out = { mode: "adapt", derived: v.base + b.suffix, suffix: b.suffix };
        if (v.quotes) out.quotes = v.quotes;
        return out;
    }
    return null;
}

/** Recompute the English output for a persisted map entry. */
function applyEntry(key, entry, byId) {
    const cand = byId.get(entry.id);
    if (!cand) return { error: "unknown FTL id " + entry.id };
    const renamed = renameEn(cand.en, placeholderNames(key));
    if (renamed === null) return { error: "placeholder mismatch with " + entry.id };
    let derived = renamed;
    if (entry.mode === "adapt") {
        const p = splitPunct(renamed);
        const base = entry.quotes === "curly" ? curlyQuotes(p.base) : p.base;
        derived = base + (entry.suffix ?? "");
    } else if (entry.mode !== "exact") {
        return { error: "unknown mode " + entry.mode };
    }
    if (!derived.trim()) return { error: "empty derivation" };
    if (!compatible(key, derived)) return { error: "incompatible placeholders" };
    return { derived, zh: cand.zh, officialEn: cand.en, mode: entry.mode };
}

function loadMapping() {
    if (!existsSync(MAP_FILE)) return { version: 1, comment: "key (zh-CN source string) -> official FTL id + derivation mode; maintained by scripts/gen-i18n-reuse.mjs", entries: {} };
    try {
        const m = JSON.parse(readFileSync(MAP_FILE, "utf8"));
        if (!m.entries) m.entries = {};
        return m;
    } catch {
        console.warn("could not parse", MAP_FILE, "- starting fresh");
        return { version: 1, entries: {} };
    }
}

function buildOverlay(map, byId) {
    const overlay = {};
    const details = [];
    const stale = [];
    for (const key of Object.keys(map.entries).sort()) {
        const entry = map.entries[key];
        const r = applyEntry(key, entry, byId);
        if (r.error) { stale.push({ key, id: entry.id, error: r.error }); continue; }
        overlay[key] = r.derived;
        details.push({ key, id: entry.id, mode: r.mode, zh: r.zh, officialEn: r.officialEn, derived: r.derived });
    }
    return { overlay, details, stale, text: JSON.stringify(overlay, null, 2) + "\n" };
}

/* ---- official FTL index --------------------------------------------------- */
const zhJson = JSON.parse(readFileSync(ZH_JSON, "utf8"));
const enMessages = loadEnglishSource();
const zhMessages = loadLang("zh-CN");
const { idsByKey } = buildZhIndex(zhJson);
const byId = new Map();
const groups = [];
let order = 0;
for (const [keyZh, ids] of idsByKey) {
    const list = [];
    for (const id of ids) {
        const zh = flattenFor(zhMessages, id) || keyZh;
        const en = flattenFor(enMessages, id);
        if (!en) continue;
        const rec = { id, zh, en, order: order++ };
        byId.set(id, rec);
        list.push(rec);
    }
    if (list.length) groups.push({ ...zhInfo(keyZh), ids: list });
}
const normGroups = new Map();
for (const g of groups) if (!normGroups.has(g.norm)) normGroups.set(g.norm, []);
for (const g of groups) normGroups.get(g.norm).push(g);

function scanKey(key, shardEn) {
    const ki = zhInfo(key);
    const cands = [];
    const normHits = [];
    const containHits = [];
    for (const g of groups) {
        const rel = relOf(ki, g);
        if (rel < 0) continue;
        if (rel === 1) normHits.push(g);
        else if (rel >= 2) containHits.push({ g, rel });
        for (const cand of g.ids) {
            const d = deriveFromOfficial(cand, key, shardEn);
            if (d) cands.push({ id: cand.id, zh: g.raw, en: cand.en, rel, order: cand.order, ...d });
        }
    }
    cands.sort((a, b) => (a.rel - b.rel) || (a.order - b.order));
    return { cands, normHits, containHits };
}

/* ---- fast --ensure path (build-time overlay refresh) ---------------------- */
if (ENSURE) {
    const map = loadMapping();
    const { overlay, text } = buildOverlay(map, byId);
    const oldText = existsSync(OVERLAY_FILE) ? readFileSync(OVERLAY_FILE, "utf8") : null;
    if (oldText !== text) {
        mkdirSync(dirname(OVERLAY_FILE), { recursive: true });
        writeFileSync(OVERLAY_FILE, text);
        if (!QUIET) console.log("i18n reuse: regenerated " + Object.keys(overlay).length + " overlay entries from scripts/i18n-reuse-map.json");
    }
    process.exit(0);
}

/* ---- shards --------------------------------------------------------------- */
function readShards() {
    const files = readdirSync(SHARD_DIR).filter((f) => f.endsWith(".json")).sort();
    const shardFiles = new Map();
    const entries = new Map();
    const keyOrder = [];
    const duplicates = [];
    const conflicts = [];
    for (const f of files) {
        const data = JSON.parse(readFileSync(join(SHARD_DIR, f), "utf8"));
        shardFiles.set(f, data);
        for (const [k, v] of Object.entries(data)) {
            if (entries.has(k)) {
                const prev = entries.get(k);
                if (prev.en === v) duplicates.push({ key: k, files: [prev.file, f] });
                else conflicts.push({ key: k, first: { file: prev.file, en: prev.en }, second: { file: f, en: v } });
                continue;
            }
            entries.set(k, { en: v, file: f });
            keyOrder.push(k);
        }
    }
    return { files, shardFiles, entries, order: keyOrder, duplicates, conflicts };
}
const shards = readShards();
const map = loadMapping();
const mapBefore = JSON.stringify(map.entries);

/* ---- learn new reusable keys (default and --prune; fast) ----------------- */
const learned = [];
const scans = new Map(); // key -> scan result (only for keys not in map)
if (!CHECK) {
    for (const key of shards.order) {
        if (map.entries[key] || BLOCKED_KEYS.has(key) || !shards.entries.has(key)) continue;
        const scan = scanKey(key, shards.entries.get(key).en);
        scans.set(key, scan);
        const best = scan.cands[0];
        if (!best) continue;
        const entry = { id: best.id, mode: best.mode };
        if (best.mode === "adapt") { entry.suffix = best.suffix ?? ""; if (best.quotes) entry.quotes = best.quotes; }
        map.entries[key] = entry;
        learned.push({ key, id: best.id, mode: best.mode, rel: best.rel, derived: best.derived });
    }
} else {
    // --check: only look for missed reusable keys (no writes).
    for (const key of shards.order) {
        if (map.entries[key] || BLOCKED_KEYS.has(key)) continue;
        const scan = scanKey(key, shards.entries.get(key).en);
        if (scan.cands.length) scans.set(key, scan);
    }
}
const { overlay, details, stale, text: overlayText } = buildOverlay(map, byId);
const publicEn = existsSync(join(ROOT, "public/i18n/en-US.json")) ? JSON.parse(readFileSync(join(ROOT, "public/i18n/en-US.json"), "utf8")) : {};

/* ---- check ---------------------------------------------------------------- */
if (CHECK) {
    const oldOverlay = existsSync(OVERLAY_FILE) ? readFileSync(OVERLAY_FILE, "utf8") : null;
    const problems = [];
    if (oldOverlay !== overlayText) problems.push("src/i18n/generated/en-US-reuse.json is out of date (run: node scripts/gen-i18n-reuse.mjs)");
    if (stale.length) problems.push(stale.length + " stale mapping entries: " + stale.slice(0, 3).map((s) => s.key + " (" + s.error + ")").join("; "));
    if (scans.size) problems.push(scans.size + " reusable shard keys are not in scripts/i18n-reuse-map.json (run: node scripts/gen-i18n-reuse.mjs)");
    if (shards.duplicates.length || shards.conflicts.length) problems.push("duplicate/conflicting shard keys: " + [...shards.duplicates.map((d) => d.key), ...shards.conflicts.map((c) => c.key)].join(", "));
    if (!QUIET) {
        console.log("i18n reuse check: map=" + Object.keys(map.entries).length + " overlay=" + Object.keys(overlay).length + " shardKeys=" + shards.order.length + " prunable=" + shards.order.filter((k) => Object.prototype.hasOwnProperty.call(overlay, k)).length + " missedReusable=" + scans.size);
        if (problems.length) for (const p of problems) console.error("  PROBLEM: " + p);
        else console.log("  OK: overlay in sync, mapping complete, no duplicate/conflicting shard keys");
    }
    process.exit(problems.length ? 1 : 0);
}

/* ---- analysis for the report --------------------------------------------- */
const remaining = shards.order.filter((k) => !map.entries[k]);
const exactDiffering = [];
const normZhSuggestions = [];
const containSuggestions = [];
let scanCount = 0;
for (const key of remaining) {
    const shardEn = shards.entries.get(key).en;
    const scan = scans.get(key) || scanKey(key, shardEn);
    scanCount++;
    if (scan.cands.length) continue;
    if (idsByKey.has(key)) {
        const caps = idsByKey.get(key).map((id) => byId.get(id)).filter(Boolean).map((c) => ({ id: c.id, zh: c.zh, en: c.en }));
        exactDiffering.push({ key, shardEn, canonicalEn: publicEn[key] ?? null, candidates: caps });
        continue;
    }
    if (scan.normHits.length) {
        const g = scan.normHits[0];
        const c = g.ids[0];
        normZhSuggestions.push({ key, shardEn, suggestion: { id: c.id, zh: g.raw, en: c.en }, reason: "zh differs only in punctuation/wording; English differs from shard" });
    } else if (scan.containHits.length) {
        scan.containHits.sort((a, b) => a.rel - b.rel);
        const g = scan.containHits[0].g;
        const c = g.ids[0];
        containSuggestions.push({ key, shardEn, suggestion: { id: c.id, zh: g.raw, en: c.en, rel: scan.containHits[0].rel } });
    }
}

/* ---- quality audit of shards --------------------------------------------- */
function maskTemplateBraces(s) { return s.replace(/\{\{[^{}]*\}\}/g, "\u0001"); }
const quality = { emptyValues: [], hanValues: [], placeholders: [], pluralSuspects: [] };
for (const f of shards.files) {
    const data = shards.shardFiles.get(f);
    for (const [k, v] of Object.entries(data)) {
        if (typeof v !== "string" || !v.trim()) { quality.emptyValues.push({ file: f, key: k, value: v }); continue; }
        if (HAN_RE.test(v)) quality.hanValues.push({ file: f, key: k, value: v });
        const kp = placeholderNames(maskTemplateBraces(k));
        const vp = placeholderNames(maskTemplateBraces(v));
        const missing = vp.filter((p) => !kp.includes(p));
        if (missing.length) quality.placeholders.push({ file: f, key: k, value: v, missing });
        if (/\(s\)/.test(v) || /\b1\s+(cards|notes|decks|reviews|days|months|years|seconds|minutes)\b/i.test(v) || /\b1 (card|note|deck|review|day|month|year|second|minute)\b/i.test(v)) quality.pluralSuspects.push({ file: f, key: k, value: v });
    }
}

/* ---- report --------------------------------------------------------------- */
const report = {
    generatedAt: new Date().toISOString(),
    inputs: { zhJson: "docs/reference/zh-CN-strings-26.11.json", ftl: "core/ftl", shardDir: "src/i18n/dict/en-US", map: "scripts/i18n-reuse-map.json", overlay: "src/i18n/generated/en-US-reuse.json" },
    stats: {
        shardFiles: shards.files.length,
        shardKeysBefore: shards.order.length,
        manualRemaining: remaining.length,
        mapEntries: Object.keys(map.entries).length,
        overlayEntries: Object.keys(overlay).length,
        staleMapEntries: stale.length,
        learnedThisRun: learned.length,
        prunedThisRun: 0,
        modes: details.reduce((acc, d) => { acc[d.mode] = (acc[d.mode] || 0) + 1; return acc; }, {}),
        exactZhKeys: details.filter((d) => idsByKey.has(d.key)).length,
        differentZhKeys: details.filter((d) => !idsByKey.has(d.key)).length,
        officialEnglishDiffersFromPublicFtl: details.filter((d) => publicEn[d.key] !== undefined && publicEn[d.key] !== d.derived).length,
        remainingExactZh: exactDiffering.length,
        remainingNormZh: normZhSuggestions.length,
        remainingContain: containSuggestions.length,
    },
    staleMapEntries: stale,
    duplicates: shards.duplicates,
    conflicts: shards.conflicts,
    quality,
    learned,
    mapDetails: details.map((d) => ({ ...d, publicFtlEn: publicEn[d.key] ?? null })),
    suggestions: { exactZhDiffering: exactDiffering, normZh: normZhSuggestions.slice(0, 120), contain: containSuggestions.slice(0, 200) },
};

/* ---- prune shards (dedupe + remove mapped keys) --------------------------- */
let pruned = 0;
if (PRUNE) {
    const lastFileForKey = new Map();
    for (const f of shards.files) for (const k of Object.keys(shards.shardFiles.get(f))) lastFileForKey.set(k, f);
    const changes = [];
    for (const f of shards.files) {
        const data = shards.shardFiles.get(f);
        const kept = {};
        let deduped = 0, prunedHere = 0;
        for (const [k, v] of Object.entries(data)) {
            if (lastFileForKey.get(k) !== f) { deduped++; continue; }
            if (Object.prototype.hasOwnProperty.call(overlay, k) && overlay[k] === v) { prunedHere++; continue; }
            kept[k] = v;
        }
        if (deduped + prunedHere > 0) changes.push({ file: f, original: data, kept, deduped, prunedHere });
    }
    if (changes.length) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const backupTarget = join(BACKUP_DIR, stamp);
        mkdirSync(backupTarget, { recursive: true });
        report.dedupe = [];
        for (const c of changes) {
            copyFileSync(join(SHARD_DIR, c.file), join(backupTarget, c.file));
            writeFileSync(join(SHARD_DIR, c.file), JSON.stringify(c.kept, null, 2) + "\n");
            pruned += c.prunedHere;
            if (c.deduped) report.dedupe.push({ file: c.file, removedDuplicates: c.deduped });
        }
        report.pruneBackup = "docs/audit/i18n-shards-backup/" + stamp;
        report.pruneSummary = changes.map((c) => ({ file: c.file, pruned: c.prunedHere, deduped: c.deduped }));
    }
}
report.stats.prunedThisRun = pruned;

/* ---- write ---------------------------------------------------------------- */
mkdirSync(dirname(OVERLAY_FILE), { recursive: true });
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(OVERLAY_FILE, overlayText);
const sortedEntries = Object.fromEntries(Object.entries(map.entries).sort(([a], [b]) => a.localeCompare(b)));
const mapText = JSON.stringify({ ...map, entries: sortedEntries }, null, 2) + "\n";
if (mapBefore !== JSON.stringify(map.entries) || !existsSync(MAP_FILE)) writeFileSync(MAP_FILE, mapText);
writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2) + "\n");
if (!QUIET) {
    const st = report.stats;
    const shardAfter = readShards();
    const manualAfter = shardAfter.order.filter((k) => !map.entries[k]).length;
    console.log("i18n reuse: reusable=" + st.overlayEntries + " | shard keys " + st.shardKeysBefore + " -> " + shardAfter.order.length + " (manual " + manualAfter + ", generated " + st.overlayEntries + ")" + (pruned ? " [pruned " + pruned + " occurrences]" : ""));
    console.log("  modes: exact " + (st.modes.exact || 0) + ", adapt " + (st.modes.adapt || 0) + " | same zh " + st.exactZhKeys + ", different zh " + st.differentZhKeys + " | differs from canonical FTL en " + st.officialEnglishDiffersFromPublicFtl);
    console.log("  remaining manual: exact-zh-diff " + st.remainingExactZh + ", norm-zh suggestions " + st.remainingNormZh + ", containment suggestions " + st.remainingContain + " | stale " + st.staleMapEntries + " | learned " + st.learnedThisRun);
    console.log("  shard audit: duplicates " + shards.duplicates.length + ", conflicts " + shards.conflicts.length + ", empty " + quality.emptyValues.length + ", Han " + quality.hanValues.length + ", placeholder issues " + quality.placeholders.length + ", plural suspects " + quality.pluralSuspects.length);
}
