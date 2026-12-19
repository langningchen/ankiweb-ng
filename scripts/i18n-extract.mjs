// Extracts translatable UI strings from src/ (same AST rules as the Vite i18n
// plugin) and reports per-area translation coverage.
//
//   node scripts/i18n-extract.mjs                    # summary + write candidates
//   node scripts/i18n-extract.mjs --area editor      # list missing keys of one area
//   node scripts/i18n-extract.mjs --area common --json
//   node scripts/i18n-extract.mjs --key "确定"       # where a string is used
//
// Coverage is pattern-aware: a source string counts as translated when it hits
// an exact en-US entry OR matches a pattern entry such as "{decks} 个牌组使用".
// Outputs: src/i18n/candidates/<area>.json  ({ "<zh-CN>": "" } for missing en-US entries)
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeI18n, areaForFile, containsHan } from "./i18n-ast.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const CAND_DIR = join(SRC, "i18n", "candidates");

const args = process.argv.slice(2);
function argValue(name) {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
}
const onlyArea = argValue("--area");
const asJson = args.includes("--json");
const keyLookup = argValue("--key");

const SKIP_DIRS = new Set(["i18n", "core", "runtime", "workers", "node_modules"]);
const SKIP_FILE = /(__harness|__preview__|\.test\.|\/mock\.ts$|\/mock\.tsx$)/;

function walk(dir, out = []) {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (SKIP_DIRS.has(name)) continue;
            walk(full, out);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) {
            out.push(full);
        }
    }
    return out;
}

const files = walk(SRC).filter((f) => {
    const rel = relative(ROOT, f).replace(/\\/g, "/");
    if (SKIP_FILE.test(rel)) return false;
    if (rel.startsWith("src/locales/") && !rel.endsWith("zh-CN.ts")) return false;
    return true;
});

/** @type {Map<string, { key: string, areas: Map<string, number>, files: Set<string>, kinds: Set<string>, count: number }>} */
const entries = new Map();

for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    let code;
    try {
        code = readFileSync(file, "utf8");
    } catch {
        continue;
    }
    if (!containsHan(code)) continue;
    let result;
    try {
        result = analyzeI18n(code, file, { fn: "__t" });
    } catch (err) {
        console.warn("[extract] failed:", rel, err && err.message);
        continue;
    }
    const area = areaForFile(rel);
    for (const s of result.strings) {
        const key = s.text;
        if (!key || !containsHan(key)) continue;
        let e = entries.get(key);
        if (!e) {
            e = { key, areas: new Map(), files: new Set(), kinds: new Set(), count: 0 };
            entries.set(key, e);
        }
        e.areas.set(area, (e.areas.get(area) || 0) + 1);
        e.files.add(rel);
        e.kinds.add(s.kind);
        e.count++;
    }
}

function loadJsonFile(path) {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    } catch {
        return {};
    }
}

// en-US = FTL auto dictionary + generated official-reuse overlay + manual shards (shards override).
const enAuto = loadJsonFile(join(ROOT, "public", "i18n", "en-US.json"));
const enReuse = loadJsonFile(join(SRC, "i18n", "generated", "en-US-reuse.json"));
const enShardDir = join(SRC, "i18n", "dict", "en-US");
const enShards = {};
if (existsSync(enShardDir)) {
    for (const name of readdirSync(enShardDir).filter((n) => n.endsWith(".json")).sort()) {
        Object.assign(enShards, loadJsonFile(join(enShardDir, name)));
    }
}
const enMerged = { ...enAuto, ...enReuse, ...enShards };

const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Pattern-aware coverage: at runtime a source string / evaluated template also
// matches dictionary keys with placeholders ({name} or {0}), e.g.
// "已有 3 个牌组使用" matches "已有 {decks} 个牌组使用".
let enPatterns = null;
function getEnPatterns() {
    if (enPatterns) return enPatterns;
    enPatterns = [];
    for (const [k, v] of Object.entries(enMerged)) {
        if (typeof v !== "string" || v.trim() === "") continue;
        PLACEHOLDER_RE.lastIndex = 0;
        if (!PLACEHOLDER_RE.test(k)) continue;
        let src = "";
        let last = 0;
        let m;
        PLACEHOLDER_RE.lastIndex = 0;
        while ((m = PLACEHOLDER_RE.exec(k))) {
            src += escapeRegExp(k.slice(last, m.index)) + "(.+?)";
            last = m.index + m[0].length;
        }
        src += escapeRegExp(k.slice(last));
        try {
            enPatterns.push(new RegExp("^" + src + "$", "s"));
        } catch {
            /* ignore malformed key */
        }
    }
    return enPatterns;
}

function hasEn(key) {
    if (typeof enMerged[key] === "string" && enMerged[key].trim() !== "") return true;
    const samples = [key];
    const sample = key.replace(/\{[A-Za-z0-9_]+\}/g, "3");
    if (sample !== key) samples.push(sample);
    const patterns = getEnPatterns();
    for (const s of samples) {
        for (const re of patterns) {
            if (re.test(s)) return true;
        }
    }
    return false;
}

if (keyLookup) {
    for (const [key, e] of entries) {
        if (key.includes(keyLookup)) {
            console.log(JSON.stringify(key), "| en:", JSON.stringify(enMerged[key] ?? null), "| covered:", hasEn(key), "| files:", [...e.files].join(", "));
        }
    }
    process.exit(0);
}

const AREAS = ["common", "shell", "editor", "browse", "study", "options", "stats", "transfer", "sync"];
const byArea = new Map(AREAS.map((a) => [a, { total: 0, missing: [], translated: 0 }]));
const primaryArea = (e) => {
    const areas = [...e.areas.keys()];
    for (const a of areas) if (a !== "common" && a !== "shell") return a;
    return areas.includes("shell") ? "shell" : (areas[0] ?? "common");
};

if (!onlyArea && !asJson) {
    mkdirSync(CAND_DIR, { recursive: true });
    const candidatesByArea = new Map(AREAS.map((a) => [a, {}]));
    for (const [key, e] of entries) {
        const area = primaryArea(e);
        const bucket = byArea.get(area);
        bucket.total++;
        if (hasEn(key)) bucket.translated++;
        else {
            bucket.missing.push(key);
            if (area !== "common" && area !== "shell") candidatesByArea.get(area)[key] = "";
        }
    }
    for (const area of AREAS) {
        if (area === "common" || area === "shell") continue;
        writeFileSync(join(CAND_DIR, area + ".json"), JSON.stringify(candidatesByArea.get(area), null, 2) + "\n");
    }
    writeFileSync(
        join(CAND_DIR, "index.json"),
        JSON.stringify(
            Object.fromEntries(
                AREAS.filter((a) => a !== "common" && a !== "shell").map((a) => {
                    const b = byArea.get(a);
                    return [a, { total: b.total, translated: b.translated, missing: b.missing.length, file: "src/i18n/candidates/" + a + ".json" }];
                }),
            ),
            null,
            2,
        ) + "\n",
    );
    const missingAll = [...entries.keys()].filter((k) => !hasEn(k)).length;
    console.log("Translatable strings:", entries.size, "| en-US translated:", entries.size - missingAll);
    for (const area of AREAS) {
        const b = byArea.get(area);
        if (b.total === 0) continue;
        console.log(" ", area.padEnd(9), "total", String(b.total).padStart(4), "| en-US", String(b.translated).padStart(4), "| missing", String(b.missing.length).padStart(4));
    }
    process.exit(0);
}

const areasToList = onlyArea ? [onlyArea] : AREAS;
const out = {};
for (const area of areasToList) {
    const list = [];
    for (const [key, e] of entries) {
        const areas = [...e.areas.keys()];
        const belongs = onlyArea ? areas.includes(area) : primaryArea(e) === area;
        if (!belongs) continue;
        if (!hasEn(key)) list.push({ key, files: [...e.files], kinds: [...e.kinds], count: e.count });
    }
    list.sort((a, b) => a.key.localeCompare(b.key, "zh-CN"));
    out[area] = list;
}
if (asJson) {
    console.log(JSON.stringify(out, null, 2));
} else if (onlyArea) {
    const list = out[onlyArea] ?? [];
    console.log("# " + onlyArea + " — missing en-US: " + list.length);
    for (const item of list) {
        console.log(JSON.stringify(item.key) + (item.kinds.includes("template") ? "   [template]" : ""));
    }
} else {
    for (const area of areasToList) {
        const list = out[area] ?? [];
        console.log("# " + area + " — " + list.length);
        for (const item of list) console.log(JSON.stringify(item.key));
    }
}
