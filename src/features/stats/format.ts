/** Formatting + scale helpers shared by the stats cards (no React). */
import type { HistogramBin, TodayStats } from "./types";
import {
    interpolateBlues,
    interpolateRdYlGn,
    interpolateGreens,
    interpolateOranges,
    interpolatePurples,
    interpolateReds,
} from "./official";

/* ==========================================================================
 * Numbers
 * ========================================================================== */

/** Mirrors the official `localizedNumber`: round to `precision` decimals, then locale-format. */
export function localizedNumber(value: number, precision = 2): string {
    if (!Number.isFinite(value)) return "0";
    const normalized = Object.is(value, -0) ? 0 : value;
    const round = Math.pow(10, precision);
    let rounded = Math.round(normalized * round) / round;
    if (Object.is(rounded, -0)) rounded = 0;
    return rounded.toLocaleString("zh-CN");
}

export function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function cleanFloat(value: number): number {
    return Math.round(value * 1e6) / 1e6;
}

/** True when the shell has applied the dark theme to `<html data-theme="dark">`. */
export function isDarkTheme(): boolean {
    if (typeof document === "undefined") return false;
    return document.documentElement.dataset.theme === "dark";
}

/* ==========================================================================
 * Dates / time spans (labels from core/ftl zh-CN statistics.ftl)
 * ========================================================================== */

const SECOND = 1;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;
const MONTH = YEAR / 12;

export type TimeUnit = "seconds" | "minutes" | "hours" | "days" | "months" | "years";

const UNIT_SECONDS: Record<TimeUnit, number> = {
    seconds: SECOND,
    minutes: MINUTE,
    hours: HOUR,
    days: DAY,
    months: MONTH,
    years: YEAR,
};

const UNIT_LABELS: Record<TimeUnit, string> = {
    seconds: "秒",
    minutes: "分钟",
    hours: "小时",
    days: "天",
    months: "个月",
    years: "年",
};

const UNIT_ORDER: TimeUnit[] = ["seconds", "minutes", "hours", "days", "months", "years"];

function naturalUnit(seconds: number): TimeUnit {
    const secs = Math.abs(seconds);
    if (secs < MINUTE) return "seconds";
    if (secs < HOUR) return "minutes";
    if (secs < DAY) return "hours";
    if (secs < MONTH) return "days";
    if (secs < YEAR) return "months";
    return "years";
}

export interface TimeSpanOptions {
    /** Show two decimal places (seconds/days shown without decimals when false). */
    precise?: boolean;
    maxUnit?: TimeUnit;
}

/** Port of the official `timeSpan` helper from core/ts/lib/tslib/time.ts. */
export function timeSpan(seconds: number, options: TimeSpanOptions = {}): string {
    const { precise = true, maxUnit = "years" } = options;
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    let unit = naturalUnit(safe);
    if (UNIT_ORDER.indexOf(unit) > UNIT_ORDER.indexOf(maxUnit)) unit = maxUnit;
    let amount = safe / UNIT_SECONDS[unit];
    const unitIndex = UNIT_ORDER.indexOf(unit);
    if (!precise && unitIndex < UNIT_ORDER.indexOf("months")) {
        amount = Math.round(amount);
    }
    return `${localizedNumber(amount)} ${UNIT_LABELS[unit]}`;
}

/** A short elapsed-time label for the hours / interval graphs, e.g. `4.3 秒`, `2 分钟`. */
export function shortTimeSpan(seconds: number, maxUnit: TimeUnit = "hours"): string {
    return timeSpan(seconds, { precise: true, maxUnit });
}

/**
 * "今天在 43.28 秒内学习了 1 张卡片（平均每张卡片 43.28 秒）"
 * Mirrors `statistics-studied-today` from zh-CN statistics.ftl.
 */
export function studiedTodayLine(cards: number, seconds: number): string {
    const unit: TimeUnit = seconds < MINUTE ? "seconds" : "minutes";
    const amount = seconds / UNIT_SECONDS[unit];
    const span = unit === "seconds" ? `${localizedNumber(amount)} 秒内` : `${localizedNumber(amount)} 分内`;
    const perCard = cards > 0 ? localizedNumber(seconds / cards) : localizedNumber(0);
    return `今天在 ${span}学习了 ${localizedNumber(cards, 0)} 张卡片（平均每张卡片 ${perCard} 秒）`;
}

/** Lines shown in the "今天" card; mirrors `gatherData` in core/ts/routes/graphs/today.ts. */
export function buildTodayLines(today: TodayStats): string[] {
    if (!today || !today.answerCount) return ["今天尚未学习任何卡片。"];
    const lines: string[] = [];
    lines.push(studiedTodayLine(today.answerCount, today.answerMillis / 1000));
    const againCount = today.answerCount - today.correctCount;
    lines.push(`「重来」计数：${localizedNumber(againCount, 0)} (${localizedNumber((againCount / today.answerCount) * 100)}%)`);
    lines.push(`学习：${localizedNumber(today.learnCount, 0)}；复习：${localizedNumber(today.reviewCount, 0)}；重新学习：${localizedNumber(today.relearnCount, 0)}；已筛选：${localizedNumber(today.earlyReviewCount, 0)}`);
    if (today.matureCount > 0) {
        lines.push(`熟练卡片正确率：${localizedNumber(today.matureCorrect, 0)}/${localizedNumber(today.matureCount, 0)}（${localizedNumber((today.matureCorrect / today.matureCount) * 100)}%）`);
    } else {
        lines.push("今天没有学习熟练卡片。");
    }
    return lines;
}

/** Label for a day offset relative to today: 0 = 今天, 1 = 明天, -1 = 昨天 … */
export function dayLabel(day: number): string {
    if (day === 0) return "今天";
    if (day === 1) return "明天";
    if (day > 1) return `${day} 天内`;
    const ago = -day;
    if (ago === 1) return "昨天";
    if (ago === 2) return "前天";
    return `${ago} 天前`;
}

/** Label for a half-open day-offset range [start, endExclusive). */
export function dayRangeLabel(start: number, endExclusive: number): string {
    if (endExclusive - start <= 1) return dayLabel(start);
    if (start >= 0) return `${start}－${endExclusive - 1} 天内`;
    const agoStart = -endExclusive + 1;
    const agoEnd = -start;
    return `${agoStart}－${agoEnd} 天前`;
}

/** `YYYY-MM-DD` for a date shifted by `dayOffset` days from today (local time). */
export function dateLabel(dayOffset: number): string {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + dayOffset);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

/* ==========================================================================
 * Maps / arrays
 * ========================================================================== */

export interface NumericEntry {
    key: number;
    value: number;
}

/** Convert a protobuf map object into sorted [key, value] entries, dropping non-positive values. */
export function numericEntries(record: Record<string, number> | null | undefined): NumericEntry[] {
    if (!record) return [];
    const out: NumericEntry[] = [];
    for (const [rawKey, rawValue] of Object.entries(record)) {
        const key = Number(rawKey);
        const value = Number(rawValue);
        if (!Number.isFinite(key) || !Number.isFinite(value) || value <= 0) continue;
        out.push({ key, value });
    }
    out.sort((a, b) => a.key - b.key);
    return out;
}

export function sumValues(record: Record<string, number> | null | undefined): number {
    let total = 0;
    for (const entry of numericEntries(record)) total += entry.value;
    return total;
}

/* ==========================================================================
 * Official color scales (ported 1:1 from core/ts/routes/graphs/*.ts)
 * ========================================================================== */

/** Future due: `interpolateGreens(scaleLinear([xMin,xMax],[0.7,0.3])(x))`. t: 0 (near) -> 1 (far). */
export function futureDueColor(t: number): string {
    return interpolateGreens(0.7 - 0.4 * clamp(t, 0, 1));
}

/** Added / intervals / stability: `interpolateBlues(scaleLinear(range [0.7,0.3])(t))`. */
export function blueColor(t: number): string {
    return interpolateBlues(0.7 - 0.4 * clamp(t, 0, 1));
}

/** Hours: `interpolateBlues(scaleLinear([0,yMax],[0.1,0.8])(count))`. t = count / yMax. */
export function hoursColor(t: number): string {
    return interpolateBlues(0.1 + 0.7 * clamp(t, 0, 1));
}

/** Ease: `interpolateRdYlGn` domain [130, 300]. */
export function easeColor(percent: number): string {
    return interpolateRdYlGn(clamp((percent - 130) / 170, 0, 1));
}

/** Difficulty: `interpolateRdYlGn` domain [100, 0]. */
export function difficultyColor(percent: number): string {
    return interpolateRdYlGn(clamp((100 - percent) / 100, 0, 1));
}

/** Retrievability: `interpolateRdYlGn` domain [0, 100]. */
export function retrievabilityColor(percent: number): string {
    return interpolateRdYlGn(clamp(percent / 100, 0, 1));
}

/** Review-state scales used by the reviews graph (ranges in parentheses). */
export function reviewStateColor(state: "mature" | "young" | "relearn" | "learn" | "filtered", t: number): string {
    const k = clamp(t, 0, 1);
    switch (state) {
        case "mature":
            return interpolateGreens(0.4 + 0.3 * k);
        case "young":
            return interpolateGreens(0.3 + 0.2 * k);
        case "relearn":
            return interpolateReds(0.3 + 0.2 * k);
        case "learn":
            return interpolateOranges(0.3 + 0.2 * k);
        case "filtered":
            return interpolatePurples(0.3 + 0.2 * k);
    }
}

/** Calendar heatmap: `interpolateBlues(scaleLinear([0,maxCount],[0.2, night?0.8:1])(value))` (sqrt scale). */
export function calendarColor(t: number): string {
    return interpolateBlues(0.2 + (isDarkTheme() ? 0.6 : 0.8) * clamp(t, 0, 1));
}

/** Empty (zero-review) calendar cell colour (calendar.ts: nightMode ? "#333" : "#ddd"). */
export function calendarEmptyColor(): string {
    return isDarkTheme() ? "#333333" : "#dddddd";
}

/** Weekday label fill (calendar.ts: nightMode ? "#ddd" : "black"). */
export function calendarWeekdayColor(): string {
    return isDarkTheme() ? "#dddddd" : "#000000";
}

/** Long localized date with weekday, matching `localizedDate(..., {weekday:"long", year:"numeric", month:"long", day:"numeric"})`. */
export function calendarDateLabel(date: Date): string {
    if (isChineseLocale()) {
        const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
        return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日${weekdays[date.getDay()]}`;
    }
    try {
        return new Intl.DateTimeFormat("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(date);
    } catch {
        return date.toDateString();
    }
}

function isChineseLocale(): boolean {
    if (typeof document !== "undefined" && document.documentElement.lang) {
        return document.documentElement.lang.toLowerCase().startsWith("zh");
    }
    return true;
}

/* ==========================================================================
 * Bin helpers
 * ========================================================================== */

export function makeBins(xMin: number, xMax: number, binSize: number): HistogramBin[] {
    const bins: HistogramBin[] = [];
    const count = Math.ceil((xMax - xMin) / binSize);
    for (let i = 0; i < count; i++) {
        const start = cleanFloat(xMin + i * binSize);
        const end = cleanFloat(Math.min(xMax, start + binSize));
        if (end <= start) break;
        bins.push({ x0: start, x1: end, value: 0 });
    }
    return bins;
}

