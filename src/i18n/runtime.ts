/**
 * i18n runtime: dictionary lookup, pattern matching and the __t() helper.
 *
* Language switching reloads the page (the Anki core fixes its language at
* init), so dictionaries are loaded once in initI18n() before the app modules
 * are imported. English (en-US) is the default interface language; zh-CN
 * remains the source language: for zh-CN, __t() returns its input unchanged,
 * which keeps every zh-CN string and test byte-identical.
 */
export const LANGUAGE_STORAGE_KEY = "ankiweb-ng.lang";
export const DEFAULT_LANGUAGE = "en-US";
export const FALLBACK_LANGUAGE = "en-US";

export type MessageDict = Record<string, string>;

interface CompiledPattern {
    regex: RegExp;
    target: string;
    /** Placeholder names in source order, e.g. ["0"] for "已导入 {0} 条新笔记。" or ["val"]. */
    names: string[];
    /** Length of the literal text before the first placeholder. */
    prefixLength: number;
    /**
     * Total number of literal (non-placeholder) characters in the key. Higher
     * means a more specific pattern; used to pick the best match when several
     * patterns match the same text (e.g. "{0}年{1}月{2}日：{3} 次复习" must win
     * over "{0} 次复习").
     */
    literalLength: number;
}

interface CompiledDict {
    exact: MessageDict;
    /** Patterns bucketed by the first characters of their literal prefix. */
    buckets: Map<string, CompiledPattern[]>;
    /** Patterns that start with a placeholder. */
    wildcard: CompiledPattern[];
}

const EMPTY_COMPILED: CompiledDict = { exact: {}, buckets: new Map(), wildcard: [] };

let currentLanguage = DEFAULT_LANGUAGE;
let ready = false;
let currentDict: CompiledDict = EMPTY_COMPILED;
let fallbackDict: CompiledDict = EMPTY_COMPILED;
const resultCache = new Map<string, string>();
let currentIsZh = false; // English is the default; initI18n() sets the real value

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
// Placeholders in dictionary keys/targets: {name} for explicit __t(text, vars)
// calls and {0}, {1}, ... for auto-wrapped template literals (see
// scripts/i18n-ast.mjs). Numeric placeholders must match here, otherwise
// pattern keys such as "已导入 {0} 条新笔记。" never resolve in non-zh locales.
// A placeholder is a single-brace token; doubled braces are literal template
// syntax (e.g. "{{Front}}" field references translated in card templates) and
// must survive both interpolation and stripPlaceholders().
const PLACEHOLDER_RE = /(?<!\{)\{([A-Za-z0-9_]+)\}(?!\})/g;

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileDict(raw: MessageDict): CompiledDict {
    const exact: MessageDict = {};
    const buckets = new Map<string, CompiledPattern[]>();
    const wildcard: CompiledPattern[] = [];
    for (const [key, target] of Object.entries(raw)) {
        if (typeof target !== "string") continue;
        const hasKeyPlaceholder = /\{[A-Za-z0-9_]+\}/.test(key);
        if (!hasKeyPlaceholder) {
            // An exact entry whose target expects placeholders can never be
            // filled (there is nothing to capture); drop it instead of ever
            // printing a literal "{name}" in the UI.
            if (/\{[A-Za-z0-9_]+\}/.test(target)) continue;
            exact[key] = target;
            continue;
        }
        const names: string[] = [];
        let source = "";
        let last = 0;
        let prefix = "";
        let m: RegExpExecArray | null;
        PLACEHOLDER_RE.lastIndex = 0;
        while ((m = PLACEHOLDER_RE.exec(key))) {
            const literal = key.slice(last, m.index);
            if (names.length === 0) prefix += literal;
            source += escapeRegExp(literal) + "(.+?)";
            names.push(m[1]);
            last = m.index + m[0].length;
        }
        const tail = key.slice(last);
        if (names.length === 0) {
            // Braces that are not placeholders: treat as literal text.
            if (/\{[A-Za-z0-9_]+\}/.test(target)) continue;
            exact[key] = target;
            continue;
        }
        source += escapeRegExp(tail);
        let regex: RegExp;
        try {
            regex = new RegExp("^" + source + "$", "s");
        } catch {
            continue;
        }
        const literalLength = key.replace(/\{[A-Za-z0-9_]+\}/g, "").length;
        const compiled: CompiledPattern = { regex, target, names, prefixLength: prefix.length, literalLength };
        if (prefix.length === 0) {
            wildcard.push(compiled);
        } else {
            const bucket = prefix.length >= 2 ? prefix.slice(0, 2) : prefix.slice(0, 1);
            const list = buckets.get(bucket);
            if (list) list.push(compiled);
            else buckets.set(bucket, [compiled]);
        }
    }
    for (const list of buckets.values()) list.sort(comparePatternSpecificity);
    wildcard.sort(comparePatternSpecificity);
    return { exact, buckets, wildcard };
}

/** Most specific pattern first: more literal text, more placeholders, shorter target. */
function comparePatternSpecificity(a: CompiledPattern, b: CompiledPattern): number {
    return b.literalLength - a.literalLength || b.names.length - a.names.length || a.target.length - b.target.length;
}

/**
 * Substitute the capture groups of a matched pattern key into its target.
 * Placeholders are matched by name first ({0} -> {0}, {val} -> {val}) so a
 * translation may reorder them, with positional substitution as the fallback
 * for translators that rename placeholders (e.g. {0} -> {count}).
 */
function applyCaptures(target: string, captures: string[], names: string[]): string {
    if (!target.includes("{")) return target;
    let positional = 0;
    return target.replace(PLACEHOLDER_RE, (whole, name: string) => {
        const index = names.indexOf(name);
        if (index >= 0 && index < captures.length) return captures[index];
        if (positional < captures.length) return captures[positional++];
        // Never leave a literal "{name}" in the rendered UI.
        return "";
    });
}

function matchPatterns(text: string, compiled: CompiledDict): string | null {
    // Gather all candidate patterns (literal-prefix buckets + placeholder-first
    // wildcards), then try them most-specific-first so a generic pattern such
    // as "{0} 次复习" never shadows "{0}年{1}月{2}日：{3} 次复习".
    const candidates: CompiledPattern[] = [];
    const seen = new Set<CompiledPattern>();
    const addList = (list: CompiledPattern[] | undefined) => {
        if (!list) return;
        for (const pattern of list) {
            if (seen.has(pattern)) continue;
            seen.add(pattern);
            candidates.push(pattern);
        }
    };
    if (compiled.buckets.size > 0 && text.length >= 2) addList(compiled.buckets.get(text.slice(0, 2)));
    if (compiled.buckets.size > 0 && text.length >= 1) addList(compiled.buckets.get(text.slice(0, 1)));
    addList(compiled.wildcard);
    if (candidates.length === 0) return null;
    if (candidates.length > 1) candidates.sort(comparePatternSpecificity);
    for (const pattern of candidates) {
        const m = pattern.regex.exec(text);
        if (m) return applyCaptures(pattern.target, m.slice(1), pattern.names);
    }
    return null;
}

function lookup(text: string, compiled: CompiledDict): string | null {
    if (Object.prototype.hasOwnProperty.call(compiled.exact, text)) return compiled.exact[text];
    return matchPatterns(text, compiled);
}

/** Remove placeholder tokens that could not be filled (never show "{name}" in the UI). */
function stripPlaceholders(text: string): string {
    if (text.indexOf("{") === -1) return text;
    PLACEHOLDER_RE.lastIndex = 0;
    return text.replace(PLACEHOLDER_RE, "");
}

function interpolate(template: string, vars: Record<string, unknown>, stripMissing = false): string {
    if (!template.includes("{")) return template;
    PLACEHOLDER_RE.lastIndex = 0;
    return template.replace(PLACEHOLDER_RE, (whole, name: string) => {
        if (Object.prototype.hasOwnProperty.call(vars, name)) return String(vars[name]);
        return stripMissing ? "" : whole;
    });
}

/**
 * Translate a UI string. This is the function that the Vite i18n transform
 * injects around string literals, template literals and JSX text.
 * - zh-CN: returns the input unchanged (with {var} interpolation if vars given).
 * - other languages: exact match -> pattern match -> en-US fallback -> source.
 */
export function __t(text: string, vars?: Record<string, unknown>): string {
    if (typeof text !== "string" || text === "") return text;
    if (vars) {
        if (currentIsZh) return interpolate(text, vars);
        let target = lookup(text, currentDict);
        if (target === null && fallbackDict !== EMPTY_COMPILED) target = lookup(text, fallbackDict);
        if (target === null) return interpolate(text, vars, true);
        return interpolate(target, vars, true);
    }
    if (currentIsZh) return text;
    const cached = resultCache.get(text);
    if (cached !== undefined) return cached;
    let out = lookup(text, currentDict);
    if (out === null && fallbackDict !== EMPTY_COMPILED) out = lookup(text, fallbackDict);
    if (out === null) out = text;
    // Exact entries whose target still carries placeholders (e.g. an unfilled
    // "{decks}") fall back to the source text, and any leftover placeholder in
    // a resolved string is stripped so the UI never shows "{name}".
    if (out.indexOf("{") !== -1) out = stripPlaceholders(out);
    resultCache.set(text, out);
    return out;
}

/** Alias used by application code that calls the translator explicitly. */
export const translate = __t;
export const t = __t;

export function containsHan(text: string): boolean {
    return HAN_RE.test(text);
}

export function setRuntimeLanguage(lang: string, rtl: boolean, isZh: boolean): void {
    currentLanguage = lang;
    currentIsZh = isZh;
    rtl;
    resultCache.clear();
}

/** @internal used by initI18n */
export function __internalSetLanguageForTests(lang: string, _rtl: boolean, isZh: boolean): void {
    currentLanguage = lang;
    currentIsZh = isZh;
    resultCache.clear();
}

const localizedCache = new WeakMap<object, unknown>();

/**
 * Wraps a source (zh-CN) string table so that string properties are translated
 * on read. Used by src/locales/zh-CN.ts: the source object stays readable as
 * the zh-CN dictionary while components transparently receive translations.
 */
export function localize<T>(source: T): T {
    if (typeof source === "string") return __t(source) as unknown as T;
    if (source === null || typeof source !== "object") return source;
    const cached = localizedCache.get(source as object);
    if (cached) return cached as T;
    const proxy = new Proxy(source as object, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (typeof value === "string") return __t(value);
            if (value && typeof value === "object") return localize(value);
            return value;
        },
    });
    localizedCache.set(source as object, proxy);
    return proxy as T;
}

export function setRuntimeDictionaries(current: MessageDict | null, fallback: MessageDict | null): void {
    currentDict = current ? compileDict(current) : EMPTY_COMPILED;
    fallbackDict = fallback && !currentIsZh ? compileDict(fallback) : EMPTY_COMPILED;
    resultCache.clear();
    ready = true;
}

export function getRuntimeLanguage(): string {
    return currentLanguage;
}

/**
 * Context-specific English override for short zh keys whose official English
 * differs by screen (e.g. toolbar "Decks" vs stats range "deck"). The first
 * argument is the normally translated text (already localized for the current
 * language); for en-US only, `english` is returned instead. Other languages
 * keep the translated text.
 */
export function __tEn(translated: string, english: string): string {
    return getRuntimeLanguage() === FALLBACK_LANGUAGE ? english : translated;
}

export function isI18nReady(): boolean {
    return ready;
}

/** Test/debug hook: translate a string with an ad-hoc dictionary (no reload). */
export function translateWith(lang: string, dict: MessageDict, fallback: MessageDict | null, text: string, vars?: Record<string, unknown>): string {
    const prevLang = currentLanguage;
    const prevZh = currentIsZh;
    const prevDict = currentDict;
    const prevFallback = fallbackDict;
    currentLanguage = lang;
    currentIsZh = lang === "zh-CN";
    currentDict = compileDict(dict);
    fallbackDict = fallback ? compileDict(fallback) : EMPTY_COMPILED;
    resultCache.clear();
    try {
        return __t(text, vars);
    } finally {
        currentLanguage = prevLang;
        currentIsZh = prevZh;
        currentDict = prevDict;
        fallbackDict = prevFallback;
        resultCache.clear();
    }
}
