// Generates UI dictionaries from the official Anki FTL sources:
//   - docs/reference/zh-CN-strings-26.11.json  (FTL id -> zh-CN text)
//   - core/ftl/core/*.ftl, core/ftl/qt/*.ftl   (English source)
//   - core/ftl/core-repo/core/<lang>/*.ftl, core/ftl/qt-repo/desktop/<lang>/*.ftl
// Outputs:
//   - public/i18n/<lang>.json   ({ "<zh-CN text>": "<translation>" })
//   - src/i18n/locales.generated.ts (language list: code / nativeName / coreCode / rtl)
// Usage: node scripts/i18n-ftl.mjs [--quiet] [--collisions]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(ROOT, "public", "i18n");
import { FTL, ROOT, buildZhIndex, compatible, flattenFor, loadEnglishSource, loadLang } from "./i18n-ftl-lib.mjs";

const quiet = process.argv.includes("--quiet");
const showCollisions = process.argv.includes("--collisions");

/* ---- Language metadata ---------------------------------------------------- */
// code -> [nativeName, englishName, rtl?]
const LANG_META = {
    af: ["Afrikaans", "Afrikaans"],
    ar: ["العربية", "Arabic", true],
    be: ["Беларуская", "Belarusian"],
    bg: ["Български", "Bulgarian"],
    br: ["Brezhoneg", "Breton"],
    ca: ["Català", "Catalan"],
    cs: ["Čeština", "Czech"],
    da: ["Dansk", "Danish"],
    de: ["Deutsch", "German"],
    el: ["Ελληνικά", "Greek"],
    "en-GB": ["English (UK)", "English (UK)"],
    eo: ["Esperanto", "Esperanto"],
    es: ["Español", "Spanish"],
    et: ["Eesti", "Estonian"],
    eu: ["Euskara", "Basque"],
    fa: ["فارسی", "Persian", true],
    fi: ["Suomi", "Finnish"],
    fr: ["Français", "French"],
    "ga-IE": ["Gaeilge", "Irish"],
    gl: ["Galego", "Galician"],
    he: ["עברית", "Hebrew", true],
    "hi-IN": ["हिन्दी", "Hindi"],
    hr: ["Hrvatski", "Croatian"],
    hu: ["Magyar", "Hungarian"],
    "hy-AM": ["Հայերեն", "Armenian"],
    id: ["Bahasa Indonesia", "Indonesian"],
    it: ["Italiano", "Italian"],
    ja: ["日本語", "Japanese"],
    jbo: ["la .lojban.", "Lojban"],
    ka: ["ქართული", "Georgian"],
    kab: ["Taqbaylit", "Kabyle"],
    kk: ["Қазақша", "Kazakh"],
    km: ["ខ្មែរ", "Khmer"],
    ko: ["한국어", "Korean"],
    ky: ["Кыргызча", "Kyrgyz"],
    la: ["Latina", "Latin"],
    lv: ["Latviešu", "Latvian"],
    ml: ["മലയാളം", "Malayalam"],
    mn: ["Монгол", "Mongolian"],
    mr: ["मराठी", "Marathi"],
    ms: ["Bahasa Melayu", "Malay"],
    "nb-NO": ["Norsk bokmål", "Norwegian Bokmål"],
    nl: ["Nederlands", "Dutch"],
    "nn-NO": ["Norsk nynorsk", "Norwegian Nynorsk"],
    oc: ["Occitan", "Occitan"],
    or: ["ଓଡ଼ିଆ", "Odia"],
    pl: ["Polski", "Polish"],
    "pt-BR": ["Português (Brasil)", "Portuguese (Brazil)"],
    "pt-PT": ["Português (Portugal)", "Portuguese (Portugal)"],
    ro: ["Română", "Romanian"],
    ru: ["Русский", "Russian"],
    sat: ["ᱥᱟᱱᱛᱟᱲᱤ", "Santali"],
    si: ["සිංහල", "Sinhala"],
    sk: ["Slovenčina", "Slovak"],
    sl: ["Slovenščina", "Slovenian"],
    sq: ["Shqip", "Albanian"],
    sr: ["Српски", "Serbian"],
    "sv-SE": ["Svenska", "Swedish"],
    th: ["ไทย", "Thai"],
    tl: ["Tagalog", "Tagalog"],
    tr: ["Türkçe", "Turkish"],
    "tzm-MA": ["Tamazight", "Tamazight"],
    ug: ["ئۇيغۇرچە", "Uyghur", true],
    uk: ["Українська", "Ukrainian"],
    ur: ["اردو", "Urdu", true],
    uz: ["Oʻzbekcha", "Uzbek"],
    vi: ["Tiếng Việt", "Vietnamese"],
    yi: ["ייִדיש", "Yiddish", true],
    "zh-CN": ["简体中文", "Chinese (Simplified)"],
    "zh-TW": ["繁體中文", "Chinese (Traditional)"],
};
/* ---- Main ----------------------------------------------------------------- */
const zhJson = JSON.parse(readFileSync(join(ROOT, "docs", "reference", "zh-CN-strings-26.11.json"), "utf8"));
const coreLangs = existsSync(join(FTL, "core-repo", "core"))
    ? readdirSync(join(FTL, "core-repo", "core")).filter((d) => d !== "templates" && existsSync(join(FTL, "core-repo", "core", d)))
    : [];
const qtLangs = existsSync(join(FTL, "qt-repo", "desktop"))
    ? readdirSync(join(FTL, "qt-repo", "desktop")).filter((d) => d !== "templates" && existsSync(join(FTL, "qt-repo", "desktop", d)))
    : [];
const officialCodes = Array.from(new Set([...coreLangs, ...qtLangs]))
    .filter((c) => LANG_META[c])
    .sort((a, b) => LANG_META[a][1].localeCompare(LANG_META[b][1], "en"));
const missingMeta = [...coreLangs, ...qtLangs].filter((c) => !LANG_META[c]);
if (missingMeta.length) console.warn("Languages without metadata:", missingMeta.join(", "));

const enMessages = loadEnglishSource();

// zh key index (id -> zh-CN flattened source text, grouped by source string)
const { idsByKey, zhFromFtl, zhFromJson } = buildZhIndex(zhJson);

const enByKey = new Map();
let enSkipped = 0;
for (const [key, ids] of idsByKey) {
    for (const id of ids) {
        const flat = flattenFor(enMessages, id);
        if (flat && compatible(key, flat)) {
            enByKey.set(key, { id, en: flat });
            break;
        }
    }
    if (!enByKey.has(key)) enSkipped++;
}

mkdirSync(OUT, { recursive: true });
const stats = [];

function buildDict(messages) {
    const dict = {};
    for (const [key, ids] of idsByKey) {
        for (const id of ids) {
            const flat = flattenFor(messages, id);
            if (flat && compatible(key, flat)) {
                dict[key] = flat;
                break;
            }
        }
    }
    return dict;
}

const enDict = {};
for (const [key, hit] of enByKey) enDict[key] = hit.en;
writeFileSync(join(OUT, "en-US.json"), JSON.stringify(enDict));
stats.push(["en-US", Object.keys(enDict).length]);

for (const code of officialCodes) {
    if (code === "zh-CN") continue;
    const dict = buildDict(loadLang(code));
    writeFileSync(join(OUT, code + ".json"), JSON.stringify(dict));
    stats.push([code, Object.keys(dict).length]);
}

/* ---- locales.generated.ts -------------------------------------------------- */
const entries = officialCodes.map((code) => {
    const [nativeName, englishName, rtl] = LANG_META[code];
    return { code, nativeName, englishName, coreCode: code, rtl: !!rtl };
});
const ts = `// AUTO-GENERATED by scripts/i18n-ftl.mjs — do not edit by hand.
// Official Anki interface languages (FTL translation folders). zh-CN / en-US
// are pinned first by src/i18n/index.ts; this list supplies the rest.
export interface GeneratedLocale {
    code: string;
    nativeName: string;
    englishName: string;
    /** Language code passed to the Anki core (BackendInit.preferredLangs). */
    coreCode: string;
    rtl: boolean;
}

export const GENERATED_LOCALES: GeneratedLocale[] = [${entries.map((e) => JSON.stringify(e)).join(", ")}];

export const GENERATED_DEFAULT_LANG = "zh-CN";
`;
writeFileSync(join(ROOT, "src", "i18n", "locales.generated.ts"), ts);

// Sanity: no entry may have a target placeholder the key cannot fill.
let badEntries = 0;
for (const [key, target] of Object.entries(enDict)) {
    if (!compatible(key, target)) {
        badEntries++;
        if (badEntries <= 5) console.warn("incompatible entry:", JSON.stringify(key), "=>", JSON.stringify(target));
    }
}

if (!quiet) {
    const total = stats.reduce((n, s) => n + s[1], 0);
    console.log("Generated dictionaries in public/i18n/:", stats.length, "files,", total, "entries total");
    console.log(
        "zh keys:",
        idsByKey.size,
        "| from zh-CN FTL:",
        zhFromFtl,
        "| JSON fallback:",
        zhFromJson,
        "| English rows:",
        enByKey.size,
        "| skipped (no compatible en):",
        enSkipped,
        "| incompatible:",
        badEntries,
    );
    const sampleKeys = [...enByKey.keys()].filter((k) => /\{/.test(k)).slice(0, 6);
    for (const k of sampleKeys) console.log("  pattern:", JSON.stringify(k), "=>", JSON.stringify(enByKey.get(k).en));
    for (const [code, count] of stats.slice(0, 8)) console.log(" ", code.padEnd(7), count);
}

if (showCollisions) {
    console.log("\nCollisions with differing English values (canonical first):");
    let n = 0;
    for (const [key, ids] of idsByKey) {
        if (ids.length < 2) continue;
        const vals = [];
        const seen = new Set();
        for (const id of ids) {
            const flat = flattenFor(enMessages, id);
            if (!flat || seen.has(flat) || !compatible(key, flat)) continue;
            seen.add(flat);
            vals.push(id + ": " + flat);
        }
        if (vals.length > 1) {
            console.log(" ", key, "=>", vals.join(" | "));
            n++;
        }
    }
    console.log("total", n);
}
