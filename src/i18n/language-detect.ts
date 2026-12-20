/**
 * Browser/system language detection for the UI locale.
 *
 * Pure helper (no Vite/DOM imports) so it can be unit-tested with
 * `node --test`; navigator access is isolated in readSystemLanguageCandidates().
 */

/** Legacy or alternative language subtags mapped to a supported UI locale. */
const LANGUAGE_ALIASES: Record<string, string> = {
    no: "nb-NO",
    fil: "tl",
    iw: "he",
    in: "id",
    ji: "yi",
};

/** Read the browser ordered language preferences (`navigator.languages`). */
export function readSystemLanguageCandidates(): string[] {
    if (typeof navigator === "undefined") return [];
    const nav = navigator as Navigator & { languages?: readonly string[] };
    const list =
        Array.isArray(nav.languages) && nav.languages.length > 0
            ? nav.languages
            : typeof nav.language === "string" && nav.language
              ? [nav.language]
              : [];
    return list.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/**
 * Pick the first system language that maps to a supported UI locale.
 * Falls back to `fallback` (en-US) when nothing matches.
 */
export function resolveLocaleFromCandidates(
    supported: readonly string[],
    fallback: string,
    candidates: readonly string[],
): string {
    const byExact = new Map<string, string>();
    const byLanguage = new Map<string, string>();
    for (const code of supported) {
        if (typeof code !== "string" || code.trim() === "") continue;
        const lower = code.toLowerCase();
        if (!byExact.has(lower)) byExact.set(lower, code);
        const language = lower.split("-")[0];
        if (!byLanguage.has(language)) byLanguage.set(language, code);
    }
    for (const raw of candidates) {
        if (typeof raw !== "string") continue;
        const normalized = raw.trim().replace(/_/g, "-");
        if (normalized === "") continue;
        const lower = normalized.toLowerCase();
        const exact = byExact.get(lower);
        if (exact) return exact;
        const [language, ...subtags] = lower.split("-");
        const alias = LANGUAGE_ALIASES[language];
        if (alias) {
            const aliasHit = byExact.get(alias.toLowerCase());
            if (aliasHit) return aliasHit;
        }
        // Chinese needs script/region aware matching: zh-Hans/CN/SG -> zh-CN,
        // zh-Hant/TW/HK/MO -> zh-TW, plain zh -> zh-CN.
        if (language === "zh") {
            const traditional = subtags.some((part) => part === "hant" || part === "tw" || part === "hk" || part === "mo");
            const preferred = byExact.get(traditional ? "zh-tw" : "zh-cn") ?? byLanguage.get("zh");
            if (preferred) return preferred;
            continue;
        }
        const hit = byLanguage.get(language);
        if (hit) return hit;
    }
    return fallback;
}

/** Resolve supported UI locale from the current system/browser languages. */
export function detectSystemLanguage(
    supported: readonly string[],
    fallback: string,
    languages?: readonly string[],
): string {
    return resolveLocaleFromCandidates(supported, fallback, languages ?? readSystemLanguageCandidates());
}