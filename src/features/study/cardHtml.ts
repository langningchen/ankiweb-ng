/**
 * Card rendering helpers shared by the reviewer:
 *  - flatten RenderedTemplateNode[] into HTML (text nodes + replacement.currentText)
 *  - normalize media references to /collection.media/... and turn Anki's
 *    [sound:file] markers into replay buttons (like aqt.sound.av_refs_to_play_icons)
 *  - scope the note type's CSS under the card host so `.card { ... }` styles do not
 *    leak into the Anki shell, while keeping Anki's base card/reviewer styles
 *  - extract [sound:] names for autoplay / the Replay Audio action
 */
import type { RenderCardResponse, RenderedNode } from "./data";
import { applyPluginFieldFilters, getPluginCardCss, preparePluginFieldFilters } from "../plugins/runtime";

export const MEDIA_PREFIX = "/collection.media/";

/** The default note type CSS from core/rslib/src/notetype/styling.css. */
const BASE_CARD_CSS = `
.card {
    font-family: arial;
    font-size: 20px;
    line-height: 1.5;
    text-align: center;
    color: black;
    background-color: white;
}
`;

/** Extra rules the desktop reviewer injects (core/ts/reviewer/reviewer.scss). */
const REVIEWER_BASE_CSS = `
hr {
    background-color: darkgray;
    margin: 1em 0;
    border: none;
    height: 1px;
}
img {
    max-width: 100%;
    max-height: 95vh;
}
li {
    text-align: start;
}
pre {
    text-align: left;
}
.replay-button {
    text-decoration: none;
    display: inline-flex;
    vertical-align: middle;
    margin: 3px;
}
.replay-button svg {
    width: 40px;
    height: 40px;
}
.replay-button svg circle {
    fill: #fff;
    stroke: #414141;
}
.replay-button svg path {
    fill: #414141;
}
.soundLink {
    cursor: pointer;
}
/* core/ts/reviewer/reviewer.scss: type-in-answer + drawing/latex rules */
#typeans {
    width: 100%;
    box-sizing: border-box;
    line-height: 1.75;
}
code#typeans {
    white-space: pre-wrap;
    font-variant-ligatures: none;
}
.typeGood {
    background: #afa;
    color: black;
}
.typeBad {
    color: black;
    background: #faa;
}
.typeMissed {
    color: black;
    background: #ccc;
}
.drawing {
    zoom: 50%;
}
.nightMode .latex {
    filter: invert(100%);
}
.nightMode img.drawing {
    filter: invert(1) hue-rotate(180deg);
}
/* Image Occlusion review layout (core/ts/routes/image-occlusion/review.scss) */
#image-occlusion-container {
    position: relative;
    margin: 0 auto;
    max-height: calc(95vh - 40px);
}
#image-occlusion-container img {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    max-width: unset;
    max-height: unset;
}
#image-occlusion-canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
}
`;

/** Flatten RenderedTemplateNode[] into the HTML string the reviewer displays. */
export function flattenNodes(
    nodes: RenderedNode[] | null | undefined,
    context: { cardId?: number; side?: "question" | "answer" } = {},
): string {
    if (!Array.isArray(nodes)) return "";
    let out = "";
    for (const node of nodes) {
        if (!node) continue;
        if (typeof node.text === "string") {
            out += node.text;
        } else if (node.replacement && typeof node.replacement.currentText === "string") {
            const filters = Array.isArray(node.replacement.filters) ? node.replacement.filters : [];
            const text =
                filters.length > 0
                    ? applyPluginFieldFilters(filters, node.replacement.currentText, node.replacement.fieldName ?? "", context)
                    : node.replacement.currentText;
            out += text;
        }
    }
    return out;
}

export interface RenderedCard {
    questionHtml: string;
    answerHtml: string;
    /** Raw note type CSS as returned by the core. */
    css: string;
    /** Scoped CSS combining the base card/reviewer rules and the note type CSS. */
    scopedCss: string;
    questionSounds: string[];
    answerSounds: string[];
    isEmpty: boolean;
}

/** Escape a CSS font-family / inline-style fragment for safe embedding in an attribute. */
export function escapeStyleValue(value: string): string {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/'/g, "&#39;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

export function resolveMediaUrl(name: string): string {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(trimmed)) return trimmed;
    return MEDIA_PREFIX + encodeURI(trimmed);
}

function escapeAttr(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const SOUND_TAG_RE = /\[sound:([^\]]+)\]/g;

export function extractSounds(html: string): string[] {
    const out: string[] = [];
    if (!html) return out;
    for (const match of html.matchAll(SOUND_TAG_RE)) {
        const name = match[1]?.trim();
        if (name) out.push(name);
    }
    return out;
}

function playButtonHtml(name: string): string {
    return (
        `<a class="replay-button soundLink" href="#" data-sound="${escapeAttr(name)}" draggable="false" role="button" aria-label="重播音频">` +
        `<svg class="playImage" viewBox="0 0 64 64" version="1.1"><circle cx="32" cy="32" r="29"></circle>` +
        `<path d="M56.502,32.301l-37.502,20.101l0.329,-40.804l37.173,20.703Z"></path></svg></a>`
    );
}

/**
 * Convert [sound:file] markers into play icons and point relative media `src`
 * attributes at /collection.media/ (the runtime maps that path to the VFS).
 */
export function normalizeCardHtml(html: string): string {
    if (!html) return "";
    let out = html.replace(SOUND_TAG_RE, (_match, rawName: string) => {
        const name = String(rawName ?? "").trim();
        return name ? playButtonHtml(name) : "";
    });
    out = out.replace(
        /(<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi,
        (match, prefix: string, quote: string, src: string) => {
            const resolved = resolveMediaUrl(src);
            return resolved === src ? match : `${prefix}${quote}${resolved}${quote}`;
        },
    );
    return out;
}

/* ==========================================================================
 * CSS scoping
 * ========================================================================== */

function scopeSelector(selector: string, scope: string): string {
    const sel = selector.trim();
    if (!sel) return "";
    // :root / html / body rules describe the card page; apply them to the host.
    const rootMatch = /^(?::root|html|body)(?![\w-])/i.exec(sel);
    if (rootMatch) {
        const rest = sel.slice(rootMatch[0].length);
        if (!rest.trim() || /^\s*$/.test(rest)) return scope;
        if (rest.startsWith(" ") || rest.startsWith(">") || rest.startsWith("+") || rest.startsWith("~")) {
            return scope + rest;
        }
        // body.nightMode / html.foo etc.
        return scope + rest;
    }
    if (/\.card(?:\d+)?(?![\w-])/.test(sel) && /^\.card(?:\d+)?(?![\w-])/.test(sel)) {
        return scope + sel;
    }
    // .nightMode / .night_mode rules target the card container (desktop puts both
    // classes on <body class="card cardN nightMode night_mode">); the host carries
    // nightMode/night_mode in dark theme, so attach the selector to the host.
    if (/^\.night_?mode(?![\w-])/i.test(sel)) {
        return scope + sel;
    }
    return `${scope} ${sel}`;
}

/**
 * Scope a stylesheet to a host selector. Handles nested @media / @supports
 * blocks, comments, strings and passes @keyframes / @font-face through.
 */
export function scopeCardCss(css: string, scope: string = ".study-card-scope"): string {
    if (!css) return "";
    const out: string[] = [];
    let buf = "";
    let i = 0;
    const n = css.length;
    while (i < n) {
        const ch = css[i];
        if (ch === "/" && css[i + 1] === "*") {
            const end = css.indexOf("*/", i + 2);
            i = end < 0 ? n : end + 2;
            continue;
        }
        if (ch === "{") {
            // Find the matching closing brace, skipping strings and comments.
            let depth = 1;
            let j = i + 1;
            let quote: string | null = null;
            while (j < n && depth > 0) {
                const c = css[j];
                if (quote) {
                    if (c === "\\") j++;
                    else if (c === quote) quote = null;
                } else if (c === '"' || c === "'") {
                    quote = c;
                } else if (c === "/" && css[j + 1] === "*") {
                    const end = css.indexOf("*/", j + 2);
                    j = end < 0 ? n : end + 1;
                } else if (c === "{") {
                    depth++;
                } else if (c === "}") {
                    depth--;
                }
                j++;
            }
            const prelude = buf.trim();
            buf = "";
            const body = css.slice(i + 1, Math.max(i + 1, j - 1));
            if (prelude.startsWith("@")) {
                const lower = prelude.toLowerCase();
                if (
                    lower.startsWith("@media") ||
                    lower.startsWith("@supports") ||
                    lower.startsWith("@layer") ||
                    lower.startsWith("@container")
                ) {
                    out.push(`${prelude} {${scopeCardCss(body, scope)}}`);
                } else {
                    // @keyframes, @font-face, @page, ... pass through untouched.
                    out.push(`${prelude} {${body}}`);
                }
            } else {
                const selectors = prelude
                    .split(",")
                    .map((s) => scopeSelector(s, scope))
                    .filter(Boolean)
                    .join(", ");
                if (selectors) out.push(`${selectors} {${body}}`);
            }
            i = j;
        } else if (ch === ";") {
            const prelude = buf.trim();
            buf = "";
            if (prelude.startsWith("@")) out.push(`${prelude};`);
            i++;
        } else {
            buf += ch;
            i++;
        }
    }
    return out.join("\n");
}

export const CARD_HOST_SCOPE = ".study-card-scope";

/** Build the scoped stylesheet for a rendered card (base rules first, then note CSS). */
export function buildCardCss(noteCss: string, scope: string = CARD_HOST_SCOPE): string {
    const base = scopeCardCss(`${BASE_CARD_CSS}\n${REVIEWER_BASE_CSS}`, scope);
    // Mirrors reviewer.scss `body.nightMode { background-color: var(--canvas);
    // color: var(--fg); }`: in dark theme the base card colours are replaced unless
    // the note type provides its own .nightMode rules (which come after and win).
    const night = `${scope}.card.nightMode, ${scope}.card.night_mode { background-color: var(--canvas); color: var(--fg); }`;
    const scopedNote = scopeCardCss(noteCss ?? "", scope);
    const scopedPlugins = scopeCardCss(getPluginCardCss(), scope);
    return `${base}\n${night}\n${scopedNote}\n${scopedPlugins}`;
}

/** Convert a RenderExistingCard response into ready-to-inject HTML/CSS. */
export async function buildRenderedCardAsync(
    res: RenderCardResponse | null | undefined,
    context: { cardId?: number } = {},
): Promise<RenderedCard> {
    await preparePluginFieldFilters(context);
    return buildRenderedCard(res, context);
}

export function buildRenderedCard(
    res: RenderCardResponse | null | undefined,
    context: { cardId?: number } = {},
): RenderedCard {
    const rawQuestion = flattenNodes(res?.questionNodes, { ...context, side: "question" });
    const rawAnswer = flattenNodes(res?.answerNodes, { ...context, side: "answer" });
    const questionSounds = extractSounds(rawQuestion);
    // Desktop template rendering extracts AV tags per side: {{FrontSide}} is
    // inserted into the answer already stripped of its sounds (they become
    // [anki:play:q:N] markers), so answer_av_tags only contains sounds from the
    // answer template itself. Our backend returns raw [sound:] markers on both
    // sides, so drop the embedded front side before collecting answer sounds
    // (otherwise showing the answer would auto-play front-side audio, and
    // replayq would duplicate it). Fall back to the full list when the front
    // side is not embedded verbatim.
    let answerSounds: string[];
    if (rawQuestion && rawAnswer.includes(rawQuestion)) {
        answerSounds = extractSounds(rawAnswer.replace(rawQuestion, ""));
    } else {
        answerSounds = extractSounds(rawAnswer);
    }
    return {
        questionHtml: normalizeCardHtml(rawQuestion),
        answerHtml: normalizeCardHtml(rawAnswer),
        css: String(res?.css ?? ""),
        scopedCss: buildCardCss(String(res?.css ?? "")),
        questionSounds,
        answerSounds,
        isEmpty: !!res?.isEmpty,
    };
}

export function cardHostClassName(templateIdx: number | undefined, extra?: string): string {
    const ordinal = Number.isFinite(templateIdx) ? Math.max(0, Math.trunc(Number(templateIdx))) : 0;
    const base = `card card${ordinal + 1} study-card-scope`;
    return extra ? `${base} ${extra}` : base;
}
