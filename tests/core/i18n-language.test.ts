// Tests for automatic UI language selection from browser/system languages.
import test from "node:test";
import assert from "node:assert/strict";
import { GENERATED_LOCALES } from "../../src/i18n/locales.generated.ts";
import { resolveLocaleFromCandidates, detectSystemLanguage } from "../../src/i18n/language-detect.ts";

const SUPPORTED = ["en-US", "zh-CN", ...GENERATED_LOCALES.map((l) => l.code).filter((c) => c !== "zh-CN"), "en-GB"];
const FALLBACK = "en-US";
const pick = (...languages: string[]) => resolveLocaleFromCandidates(SUPPORTED, FALLBACK, languages);

test("exact locale matches win, in the browser preference order", () => {
    assert.equal(pick("zh-CN"), "zh-CN");
    assert.equal(pick("en-US"), "en-US");
    assert.equal(pick("en-GB"), "en-GB");
    assert.equal(pick("ja-JP", "en-US"), "ja");
    assert.equal(pick("fr-CA", "zh-CN"), "fr");
    assert.equal(pick("DE-at"), "de");
    assert.equal(pick("zh_CN"), "zh-CN");
});

test("Chinese script/region mapping: Hans -> zh-CN, Hant/TW/HK/MO -> zh-TW", () => {
    assert.equal(pick("zh-Hans-CN"), "zh-CN");
    assert.equal(pick("zh-SG"), "zh-CN");
    assert.equal(pick("zh"), "zh-CN");
    assert.equal(pick("zh-TW"), "zh-TW");
    assert.equal(pick("zh-Hant"), "zh-TW");
    assert.equal(pick("zh-Hant-HK"), "zh-TW");
    assert.equal(pick("zh-HK"), "zh-TW");
    assert.equal(pick("zh-MO"), "zh-TW");
});

test("base-language fallback for region variants without an exact locale", () => {
    assert.equal(pick("ja-JP"), "ja");
    assert.equal(pick("ko-KR"), "ko");
    assert.equal(pick("es-MX"), "es");
    assert.equal(pick("pt-AO"), "pt-BR");
    assert.equal(pick("pt-PT"), "pt-PT");
    assert.equal(pick("en-AU"), "en-US");
    assert.equal(pick("hy"), "hy-AM");
    assert.equal(pick("ga"), "ga-IE");
    assert.equal(pick("nb"), "nb-NO");
    assert.equal(pick("sr-Latn-RS"), "sr");
    assert.equal(pick("uz-Cyrl"), "uz");
});

test("legacy/alternative subtags map to supported locales", () => {
    assert.equal(pick("no-NO"), "nb-NO");
    assert.equal(pick("fil-PH"), "tl");
    assert.equal(pick("iw-IL"), "he");
    assert.equal(pick("in-ID"), "id");
    assert.equal(pick("ji"), "yi");
});

test("unsupported languages are skipped; unsupported-only falls back to en-US", () => {
    assert.equal(pick("cy-GB", "zh-CN"), "zh-CN");
    assert.equal(pick("xx-YY", "ja-JP"), "ja");
    assert.equal(pick("cy-GB"), "en-US");
    assert.equal(pick(""), "en-US");
    assert.equal(pick("   "), "en-US");
    assert.equal(resolveLocaleFromCandidates(SUPPORTED, FALLBACK, []), "en-US");
});

test("detectSystemLanguage uses explicit languages or navigator fallback", () => {
    assert.equal(detectSystemLanguage(SUPPORTED, FALLBACK, ["zh-CN", "en-US"]), "zh-CN");
    assert.equal(detectSystemLanguage(SUPPORTED, FALLBACK, ["cy-GB"]), "en-US");
    // Node has no navigator: falls back to en-US.
    assert.equal(detectSystemLanguage(SUPPORTED, FALLBACK), "en-US");
});