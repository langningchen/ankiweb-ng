import type {
    BrowseCard,
    BrowseMode,
    BrowseNote,
    BrowseNotetype,
    RowModel,
    TimingInfo,
} from "./types";
import { containsMathJax, mathJaxDocumentAutoTypesetScript, mathJaxDocumentHead } from "../../runtime/mathjax";
import { imageOcclusionDocumentHead } from "../../runtime/imageOcclusion";
import { getPluginCardCss, getPluginCardScripts } from "../plugins/runtime";

/* CardType / CardQueue numeric values (core/rslib/src/card/mod.rs). */
export const CARD_TYPE_NEW = 0;
export const CARD_TYPE_LEARN = 1;
export const CARD_TYPE_REVIEW = 2;
export const CARD_TYPE_RELEARN = 3;

export const CARD_QUEUE_NEW = 0;
export const CARD_QUEUE_LEARN = 1;
export const CARD_QUEUE_REVIEW = 2;
export const CARD_QUEUE_DAY_LEARN = 3;
export const CARD_QUEUE_PREVIEW = 4;
export const CARD_QUEUE_SUSPENDED = -1;
export const CARD_QUEUE_SCHED_BURIED = -2;
export const CARD_QUEUE_USER_BURIED = -3;

export const MARKED_TAG = "marked";

export function isNewCard(card: BrowseCard): boolean {
    return card.queue === CARD_QUEUE_NEW || card.ctype === CARD_TYPE_NEW;
}

export function isSuspendedCard(card: BrowseCard): boolean {
    return card.queue === CARD_QUEUE_SUSPENDED;
}

export function isBuriedCard(card: BrowseCard): boolean {
    return card.queue === CARD_QUEUE_SCHED_BURIED || card.queue === CARD_QUEUE_USER_BURIED;
}

export function isFilteredCard(card: BrowseCard): boolean {
    return card.originalDeckId !== 0;
}

export function cardFlag(card: BrowseCard): number {
    return card.flags & 0b111;
}

export function noteHasMarked(note: BrowseNote): boolean {
    return note.tags.some((t) => t.toLowerCase() === MARKED_TAG);
}

export function quoteSearchValue(value: string): string {
    return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

export function deckSearch(deckName: string): string {
    return `deck:${quoteSearchValue(deckName)}`;
}

export function tagSearch(tagName: string): string {
    return `tag:${quoteSearchValue(tagName)}`;
}

export function notetypeSearch(name: string): string {
    return `note:${quoteSearchValue(name)}`;
}

export function flagLabel(flag: number): string {
    switch (flag) {
        case 0:
            return "无旗标";
        case 1:
            return "红色";
        case 2:
            return "橙色";
        case 3:
            return "绿色";
        case 4:
            return "蓝色";
        case 5:
            return "粉色";
        case 6:
            return "青色";
        case 7:
            return "紫色";
        default:
            return `旗标 ${flag}`;
    }
}

export function cardStateKey(card: BrowseCard | null): "new" | "learn" | "review" | "suspended" | "buried" {
    if (!card) return "new";
    if (isSuspendedCard(card)) return "suspended";
    if (isBuriedCard(card)) return "buried";
    if (card.ctype === CARD_TYPE_REVIEW || card.ctype === CARD_TYPE_RELEARN) return "review";
    if (card.ctype === CARD_TYPE_LEARN) return "learn";
    return "new";
}

export function cardStateLabel(card: BrowseCard | null): string {
    if (!card) return "";
    if (isSuspendedCard(card)) return "已暂停";
    if (isBuriedCard(card)) return "已搁置";
    switch (card.ctype) {
        case CARD_TYPE_NEW:
            return "未学习";
        case CARD_TYPE_LEARN:
            return "学习中";
        case CARD_TYPE_REVIEW:
            return "复习中";
        case CARD_TYPE_RELEARN:
            return "重学中";
        default:
            return "未知";
    }
}

function pad2(n: number): string {
    return n < 10 ? `0${n}` : String(n);
}

export function formatDate(tsSecs: number): string {
    if (!Number.isFinite(tsSecs)) return "";
    const d = new Date(tsSecs * 1000);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatTime(tsSecs: number): string {
    const d = new Date(tsSecs * 1000);
    if (Number.isNaN(d.getTime())) return "";
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateTime(tsSecs: number): string {
    if (!tsSecs) return "";
    return `${formatDate(tsSecs)} @ ${formatTime(tsSecs)}`;
}

export function formatTimeSpan(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const s = Math.round(seconds);
    if (s < 60) return `${s} 秒`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} 分`;
    const h = Math.round(s / 3600);
    if (h < 24) return `${h} 小时`;
    const d = s / 86400;
    if (d < 30) return `${Math.round(d)} 天`;
    if (d < 365) {
        const months = Math.round(d / 30);
        return `${months} 个月`;
    }
    const years = Math.round((d / 365) * 10) / 10;
    return `${Number.isInteger(years) ? years : years.toFixed(1)} 年`;
}

function dayDueDate(card: BrowseCard, timing: TimingInfo): number {
    const due = isFilteredCard(card) ? card.originalDue || card.due : card.due;
    if (due > 1_000_000_000) return due;
    return Math.floor(Date.now() / 1000) + (due - timing.daysElapsed) * 86400;
}

/** Port of browser_table.rs::card_due_str for formatted due text. */
export function formatDue(card: BrowseCard, timing: TimingInfo): string {
    let due: string;
    // Filtered-deck cards that are currently in the filtered deck.
    if (isFilteredCard(card) && card.queue >= 0) return "已筛选";
    if (isNewCard(card)) {
        due = `新卡片 #${card.due}`;
    } else if (card.queue === CARD_QUEUE_LEARN || card.queue === CARD_QUEUE_PREVIEW) {
        due = formatDate(card.due);
    } else if (card.queue === CARD_QUEUE_DAY_LEARN || card.queue === CARD_QUEUE_REVIEW || (card.ctype === CARD_TYPE_REVIEW && card.queue < 0)) {
        due = formatDate(dayDueDate(card, timing));
    } else {
        return "";
    }
    return card.queue < 0 ? `(${due})` : due;
}

function noteDueText(cards: BrowseCard[], timing: TimingInfo): string {
    const candidates = cards.filter((c) => {
        if (isFilteredCard(c) || isNewCard(c) || c.queue < 0) return false;
        return c.queue === CARD_QUEUE_DAY_LEARN || c.queue === CARD_QUEUE_REVIEW || c.ctype === CARD_TYPE_REVIEW || c.ctype === CARD_TYPE_RELEARN;
    });
    if (candidates.length === 0) return "";
    let min = Number.MAX_SAFE_INTEGER;
    for (const c of candidates) {
        const t = c.queue === CARD_QUEUE_LEARN || c.queue === CARD_QUEUE_PREVIEW ? c.due : dayDueDate(c, timing);
        if (t < min) min = t;
    }
    return formatDate(min);
}

export function formatEase(cards: BrowseCard[]): string {
    const eases = cards.filter((c) => c.ctype !== CARD_TYPE_NEW).map((c) => c.easeFactor);
    if (eases.length === 0) return "（新卡片）";
    const sum = eases.reduce((a, b) => a + b, 0);
    return `${Math.floor(sum / eases.length / 10)}%`;
}

function averageReviewIntervalSecs(cards: BrowseCard[]): number | null {
    const relevant = cards.filter((c) => c.ctype === CARD_TYPE_REVIEW || c.ctype === CARD_TYPE_RELEARN);
    if (relevant.length === 0) return null;
    const totalDays = relevant.reduce((a, c) => a + c.interval, 0) / relevant.length;
    return totalDays * 86400;
}

export function formatInterval(cards: BrowseCard[], mode: BrowseMode): string {
    if (mode === "cards") {
        const card = cards[0];
        if (!card) return "";
        if (card.ctype === CARD_TYPE_NEW) return "（新卡片）";
        if (card.ctype === CARD_TYPE_LEARN) return "（学习中）";
    }
    const secs = averageReviewIntervalSecs(cards);
    return secs == null ? "" : formatTimeSpan(secs);
}

export function formatStability(card: BrowseCard | null): string {
    if (!card?.memoryState) return "";
    return formatTimeSpan(card.memoryState.stability * 86400);
}

export function formatDifficulty(card: BrowseCard | null): string {
    if (!card?.memoryState) return "";
    const normalized = (card.memoryState.difficulty - 1) / 9;
    return `${Math.round(normalized * 100)}%`;
}

const FSRS5_DEFAULT_DECAY = 0.5;

export function originalPositionValue(card: BrowseCard | null): number | null {
    if (!card) return null;
    if (card.originalPosition !== undefined) return card.originalPosition;
    return card.ctype === CARD_TYPE_NEW ? card.due : null;
}

export function formatOriginalPosition(card: BrowseCard | null): string {
    const value = originalPositionValue(card);
    return value == null ? "" : String(value);
}

/** Mirrors core/rslib/src/browser_table.rs::seconds_since_last_review. */
function secondsSinceLastReview(card: BrowseCard, daysElapsed: number, nowSecs: number): number {
    if (card.lastReviewTimeSecs && card.lastReviewTimeSecs > 0) {
        return nowSecs - card.lastReviewTimeSecs;
    }
    const due = card.originalDeckId !== 0 ? card.originalDue || card.due : card.due;
    const isDueInDays =
        (card.ctype !== CARD_TYPE_NEW && due <= 365000) ||
        card.queue === CARD_QUEUE_DAY_LEARN ||
        card.queue === CARD_QUEUE_REVIEW ||
        (card.ctype === CARD_TYPE_REVIEW && card.queue < 0);
    if (isDueInDays) {
        const dueTime = nowSecs + (due - daysElapsed) * 86400;
        return nowSecs - (dueTime - card.interval * 86400);
    }
    return nowSecs - due;
}

/** FSRS retrievability (0..1), mirroring fsrs::current_retrievability. */
export function retrievabilityRatio(card: BrowseCard | null, daysElapsed: number): number | null {
    if (!card?.memoryState) return null;
    const stability = card.memoryState.stability;
    if (!(stability > 0)) return null;
    const decay = card.decay ?? FSRS5_DEFAULT_DECAY;
    const nowSecs = Math.floor(Date.now() / 1000);
    const elapsedDays = secondsSinceLastReview(card, daysElapsed, nowSecs) / 86400;
    const factor = Math.pow(0.9, 1 / -decay) - 1;
    const r = Math.pow((elapsedDays / stability) * factor + 1, -decay);
    return Number.isFinite(r) ? r : null;
}

export function formatRetrievability(card: BrowseCard | null, timing: TimingInfo): string {
    const r = retrievabilityRatio(card, timing.daysElapsed);
    return r == null ? "" : `${Math.round(r * 100)}%`;
}

export function formatTemplateName(notetype: BrowseNotetype | null, card: BrowseCard | null): string {
    if (!card) return "";
    if (!notetype) return `卡片 ${card.templateIdx + 1}`;
    const template = notetype.templates.find((t) => t.ord === card.templateIdx) ?? notetype.templates[card.templateIdx];
    const name = template?.name ?? `卡片 ${card.templateIdx + 1}`;
    if (notetype.kind === "KIND_CLOZE") return `${name} ${card.templateIdx + 1}`;
    return name;
}

export function rowColorClass(mode: BrowseMode, card: BrowseCard | null, note: BrowseNote): string {
    const marked = noteHasMarked(note);
    if (mode === "notes") return marked ? "is-marked" : "";
    if (!card) return marked ? "is-marked" : "";
    const flag = cardFlag(card);
    if (flag >= 1 && flag <= 7) return `is-flag${flag}`;
    if (marked) return "is-marked";
    if (isSuspendedCard(card)) return "is-suspended";
    if (isBuriedCard(card)) return "is-buried";
    return "";
}

export interface RowBuildContext {
    mode: BrowseMode;
    timing: TimingInfo;
    deckNameById: Map<number, string>;
    notetype: BrowseNotetype | null;
    /** Result of CardRenderingService.HtmlToTextLine on the note's sort field. */
    sortFieldText: string;
}

function rowBase(note: BrowseNote, cards: BrowseCard[], ctx: RowBuildContext): Omit<RowModel, "key" | "card" | "dueText" | "intervalText" | "repsText" | "lapsesText" | "stabilityText" | "difficultyText" | "templateName"> {
    const primary = cards[0] ?? null;
    return {
        cards,
        note,
        notetype: ctx.notetype,
        deckName: "",
        sortField: ctx.sortFieldText,
        tagsText: note.tags.join(" "),
        modifiedText: formatDateTime(note.mtimeSecs),
        cardModifiedText: cards.length ? formatDateTime(Math.max(...cards.map((c) => c.mtimeSecs))) : "",
        createdText: formatDateTime(Math.floor(note.id / 1000)),
        easeText: formatEase(cards),
        marked: noteHasMarked(note),
        flag: primary ? cardFlag(primary) : 0,
        suspended: cards.length > 0 && cards.every(isSuspendedCard),
        buried: cards.length > 0 && cards.every(isBuriedCard),
        colorClass: rowColorClass(ctx.mode, primary, note),
        originalPositionText: formatOriginalPosition(primary),
        retrievabilityText: formatRetrievability(primary, ctx.timing),
    };
}

export function buildCardRow(card: BrowseCard, note: BrowseNote, ctx: RowBuildContext): RowModel {
    const base = rowBase(note, [card], ctx);
    let deckName = ctx.deckNameById.get(card.deckId) ?? `牌组 #${card.deckId}`;
    if (isFilteredCard(card)) {
        const original = ctx.deckNameById.get(card.originalDeckId);
        if (original) deckName = `${deckName} (${original})`;
    }
    return {
        ...base,
        key: card.id,
        card,
        deckName,
        templateName: formatTemplateName(ctx.notetype, card),
        dueText: formatDue(card, ctx.timing),
        intervalText: formatInterval([card], "cards"),
        repsText: String(card.reps),
        lapsesText: String(card.lapses),
        stabilityText: formatStability(card),
        difficultyText: formatDifficulty(card),
    };
}

export function buildNoteRow(note: BrowseNote, cards: BrowseCard[], ctx: RowBuildContext): RowModel {
    const sorted = [...cards].sort((a, b) => a.templateIdx - b.templateIdx || a.id - b.id);
    const primary = sorted[0] ?? null;
    const base = rowBase(note, sorted, { ...ctx, mode: "notes" });
    let deckName = "";
    if (primary) {
        deckName = ctx.deckNameById.get(primary.deckId) ?? `牌组 #${primary.deckId}`;
        if (isFilteredCard(primary)) {
            const original = ctx.deckNameById.get(primary.originalDeckId);
            if (original) deckName = `${deckName} (${original})`;
        }
    }
    const distinctDecks = new Set(sorted.map((c) => c.deckId));
    const displayDeck = distinctDecks.size > 1 ? `(${distinctDecks.size})` : deckName;
    return {
        ...base,
        key: note.id,
        card: primary,
        deckName: displayDeck,
        templateName: String(sorted.length),
        dueText: noteDueText(sorted, ctx.timing),
        intervalText: formatInterval(sorted, "notes"),
        repsText: String(sorted.reduce((a, c) => a + c.reps, 0)),
        lapsesText: String(sorted.reduce((a, c) => a + c.lapses, 0)),
        stabilityText: formatStability(primary),
        difficultyText: formatDifficulty(primary),
    };
}

/** Plain-text fallback for HtmlToTextLine (used when the RPC fails). */
export function stripHtmlLocally(html: string): string {
    if (!html) return "";
    let text = html;
    text = text.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    text = text.replace(/<br\s*\/?>/gi, " ");
    text = text.replace(/<\/(div|p|li|tr|h[1-6]|table|section|blockquote)>/gi, " ");
    text = text.replace(/<[^>]+>/g, "");
    text = text
        .replace(/&nbsp;/gi, " ")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&amp;/gi, "&")
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
    return text.replace(/\s+/g, " ").trim();
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/** Built-in card HTML document for the preview iframe. */
export function buildCardDocument(content: string, css: string, zoom: number): string {
    const html = content || "";
    const zoomCss = zoom && zoom !== 1 ? `html { zoom: ${zoom}; }` : "";
    const mathJaxHead = mathJaxDocumentHead(html);
    const runtimeHead = imageOcclusionDocumentHead(html) + mathJaxHead;
    const autoTypeset = containsMathJax(html) ? mathJaxDocumentAutoTypesetScript() : "";
    const pluginCss = getPluginCardCss();
    const pluginScripts = getPluginCardScripts();
    const pluginScriptTag = pluginScripts.length
        ? `<script>${pluginScripts.join("\n").replace(/<\/script/gi, "<\\/script")}</script>`
        : "";
    return [
        "<!DOCTYPE html>",
        `<html><head><meta charset="utf-8">${runtimeHead}`,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        "<style>",
        "html, body { margin: 0; padding: 0; }",
        "body { padding: 14px 16px; background: #ffffff; color: #000000; overflow-wrap: anywhere; }",
        "body.card { font-family: Arial, 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', sans-serif; font-size: 18px; text-align: center; }",
        "#qa { max-width: 100%; }",
        "img, video { max-width: 100%; height: auto; }",
        "/* Image Occlusion review layout (core/ts/routes/image-occlusion/review.scss) */",
        "#image-occlusion-container { position: relative; margin: 0 auto; max-height: calc(95vh - 40px); }",
        "#image-occlusion-container img { position: absolute; top: 0; left: 0; width: 100%; height: 100%; max-width: unset; max-height: unset; }",
        "#image-occlusion-canvas { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }",
        zoomCss,
        "</style>",
        "<style>",
        css || "",
        "</style>",
        pluginCss ? `<style id="anki-plugin-card-css">${pluginCss}</style>` : "",
        "</head><body class=\"card\"><div id=\"qa\" dir=\"auto\">",
        html,
        "</div>",
        autoTypeset,
        pluginScriptTag,
        "</body></html>",
    ].join("\n");
}

/** Wrap RPC angle-bracket strings like "新卡片 #1" safely (they are plain text). */
export function normalizeSpaces(text: string): string {
    return text.replace(/[ \t]+/g, " ").trim();
}
