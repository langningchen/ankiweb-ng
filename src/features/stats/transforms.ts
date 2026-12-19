/**
 * Pure data transforms: turn `GraphsResponse` maps into chart bins and table rows.
 *
 * Each builder mirrors the corresponding 26.11 implementation under
 * core/ts/routes/graphs/*.ts (binning, color scales, tooltip HTML, table rows).
 * Source references are noted per section.
 */
import type {
    AddedData,
    ButtonsData,
    CardCountValues,
    EasesData,
    FutureDueData,
    GraphRange,
    HistogramBin,
    HoursData,
    IntervalsData,
    ReviewDayCounts,
    ReviewsData,
    RetrievabilityData,
    TableRow,
    TrueRetentionStats,
} from "./types";
import {
    calendarDateLabel,
    dayRangeLabel,
    easeColor,
    difficultyColor,
    futureDueColor,
    blueColor,
    hoursColor,
    localizedNumber,
    retrievabilityColor,
    reviewStateColor,
    shortTimeSpan,
    timeSpan,
    clamp,
} from "./format";
import {
    adjustedPercentScale,
    d3Bin,
    d3Ticks,
    interpolateRdYlGn,
    percentageRangeMinMax,
    percentageRangeToQuantile,
    type PercentageRangeKey,
} from "./official";
import type { NumericEntry } from "./format";

export type { PercentageRangeKey };

/* ==========================================================================
 * Shared helpers
 * ========================================================================== */

export function dayAxisTicks(min: number, max: number, target = 7): number[] {
    return d3Ticks(min, max, target);
}

/** Convert the protobuf map-like objects into sorted entries (including zero values). */
function allEntries(record: Record<string, number> | null | undefined): NumericEntry[] {
    if (!record) return [];
    const out: NumericEntry[] = [];
    for (const [rawKey, rawValue] of Object.entries(record)) {
        const key = Number(rawKey);
        const value = Number(rawValue);
        if (!Number.isFinite(key) || !Number.isFinite(value)) continue;
        out.push({ key, value });
    }
    out.sort((a, b) => a.key - b.key);
    return out;
}

function toMap(entries: NumericEntry[]): Map<number, number> {
    return new Map(entries.map((e) => [e.key, e.value]));
}

function stripHtml(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function withTooltip(bin: HistogramBin, html: string): HistogramBin {
    bin.tooltip = html;
    bin.ariaLabel = stripHtml(html);
    return bin;
}

function pickByRange<T>(range: GraphRange, month: T, threeMonths: T, year: T, all: T): T {
    switch (range) {
        case "month":
            return month;
        case "threeMonths":
            return threeMonths;
        case "year":
            return year;
        case "all":
            return all;
    }
}

/** Base shape consumed by HistogramChart / StackedBarChart. */
export interface HistogramView {
    bins: HistogramBin[];
    xDomain: [number, number];
    xTicks: number[];
    xTickFormat?: (value: number) => string;
    /** Data maximum; the chart applies d3 `.nice()` (see official histogram-graph.ts). */
    yMax: number;
    total: number;
    hasData: boolean;
    rows: TableRow[];
    /** Cumulative overlay (showArea) — value per bin, cumulative up to and including that bin. */
    areaValues?: number[];
    areaMax?: number;
    areaTickFormat?: (value: number) => string;
}

/* ==========================================================================
 * Future due — core/ts/routes/graphs/future-due.ts
 * ========================================================================== */

export interface FutureDueView extends HistogramView {
    periodDays: number;
    dueTomorrow: number;
}

export function buildFutureDueView(futureDue: FutureDueData | undefined, range: GraphRange, includeBacklog: boolean): FutureDueView {
    const entries = allEntries(futureDue?.futureDue);
    const useBacklog = includeBacklog && !!futureDue?.haveBacklog;
    const data = new Map(entries.filter((e) => useBacklog || e.key >= 0).map((e) => [e.key, e.value]));
    const keys = [...data.keys()];
    const origXMax = keys.length ? Math.max(...keys) : 0;
    const origXMin = keys.length ? Math.min(...keys) : 0;
    const xMin = useBacklog ? origXMin : 0;
    let xMax = origXMax;
    switch (range) {
        case "month":
            xMax = 31;
            break;
        case "threeMonths":
            xMax = 90;
            break;
        case "year":
            xMax = 365;
            break;
        case "all":
            break;
    }
    if (xMax <= xMin) xMax = xMin + 1;
    const desiredBars = Math.min(70, xMax - xMin);
    const thresholds = d3Ticks(xMin, xMax, desiredBars);
    const rawBins = d3Bin(data, [xMin, xMax], thresholds);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    const areaValues: number[] = [];
    let running = 0;
    for (const bin of bins) {
        running += bin.value;
        areaValues.push(running);
        bin.fill = futureDueColor(clamp((bin.x1 - xMin) / (xMax - xMin), 0, 1));
        const days = dayRangeLabel(bin.x0, bin.x1 === xMax ? bin.x1 + 1 : bin.x1);
        const cards = `${localizedNumber(bin.value, 0)} 张卡片到期`;
        const totalLabel = `${localizedNumber(running, 0)}`;
        withTooltip(bin, `${days}:<br>${cards}<br>累计: ${totalLabel}`);
    }
    const periodDays = Math.max(1, xMax - xMin);
    const dueTomorrow = data.get(1) ?? 0;
    const rows: TableRow[] = [];
    if (total > 0) {
        rows.push({ label: "总计", value: `${localizedNumber(total, 0)} 次复习` });
        rows.push({ label: "平均", value: `${localizedNumber(Math.round(total / periodDays), 0)} 次复习/天` });
        rows.push({ label: "明天到期", value: `${localizedNumber(dueTomorrow, 0)} 次复习` });
        rows.push({ label: "每日工作量", value: `${localizedNumber(futureDue?.dailyLoad ?? 0, 0)} 次复习/天` });
    }
    return {
        bins,
        xDomain: [xMin, xMax],
        xTicks: d3Ticks(xMin, xMax, 7),
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows,
        periodDays,
        dueTomorrow,
        areaValues,
        areaMax: total,
    };
}

/* ==========================================================================
 * Added — core/ts/routes/graphs/added.ts
 * ========================================================================== */

export function buildAddedView(added: AddedData | undefined, range: GraphRange): HistogramView {
    const data = toMap(allEntries(added?.added));
    const keys = [...data.keys()];
    const origMin = keys.length ? Math.min(...keys) : 0;
    let xMin: number;
    switch (range) {
        case "month":
            xMin = -31;
            break;
        case "threeMonths":
            xMin = -90;
            break;
        case "year":
            xMin = -365;
            break;
        case "all":
            xMin = Math.min(origMin, -1);
            break;
    }
    const xMax = 1;
    if (xMin >= xMax) xMin = xMax - 31;
    const desiredBars = Math.min(70, Math.abs(xMin));
    const thresholds = d3Ticks(xMin, xMax, desiredBars);
    const rawBins = d3Bin(data, [xMin, xMax], thresholds);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    const areaValues: number[] = [];
    let running = 0;
    for (const bin of bins) {
        running += bin.value;
        areaValues.push(running);
        bin.fill = blueColor(clamp((xMax - bin.x1) / (xMax - xMin), 0, 1));
        const day = dayRangeLabel(bin.x0, bin.x1);
        const cards = `${localizedNumber(bin.value, 0)} 张卡片`;
        const totalCards = `${localizedNumber(running, 0)} 张卡片`;
        withTooltip(bin, `${day}:<br>${cards}<br>累计: ${totalCards}`);
    }
    const periodDays = Math.max(1, Math.abs(xMin));
    const rows: TableRow[] = [];
    if (total > 0) {
        rows.push({ label: "总计", value: `${localizedNumber(total, 0)} 张卡片` });
        rows.push({ label: "平均", value: `${localizedNumber(Math.round(total / periodDays), 0)} 张/天` });
    }
    return {
        bins,
        xDomain: [xMin, xMax],
        xTicks: d3Ticks(xMin, xMax, 7),
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows,
        areaValues,
        areaMax: total,
    };
}

/* ==========================================================================
 * Intervals / stability — core/ts/routes/graphs/intervals.ts
 * ========================================================================== */

export type IntervalRangeKey = "month" | "p50" | "p95" | "all";

export function buildIntervalView(
    data: IntervalsData | undefined,
    range: IntervalRangeKey,
    kind: "intervals" | "stability",
): HistogramView {
    const entries = allEntries(data?.intervals).filter((e) => e.value > 0);
    const fsrs = kind === "stability";
    if (entries.length === 0) {
        const emptyDomain: [number, number] = [0, 31];
        return {
            bins: [],
            xDomain: emptyDomain,
            xTicks: d3Ticks(0, 31, 7),
            xTickFormat: (v) => localizedNumber(v, 0),
            yMax: 1,
            total: 0,
            hasData: false,
            rows: [],
            areaValues: [],
            areaMax: 0,
        };
    }
    // Expand into individual values so quantiles match d3.quantile(allIntervals, q).
    const allValues: number[] = [];
    for (const e of entries) {
        const n = Math.max(0, Math.round(e.value));
        for (let i = 0; i < n; i++) allValues.push(e.key);
    }
    allValues.sort((a, b) => a - b);
    const maxKey = entries[entries.length - 1]!.key;
    let xMax = maxKey;
    switch (range) {
        case "month":
            xMax = Math.min(xMax, 30);
            break;
        case "p50":
            xMax = Math.round(quantile(allValues, 0.5));
            break;
        case "p95":
            xMax = Math.round(quantile(allValues, 0.95));
            break;
        case "all":
            break;
    }
    if (!Number.isFinite(xMax) || xMax < 0) xMax = maxKey;
    xMax = Math.max(1, xMax + 1);
    const xMin = 0;
    const desiredBars = Math.min(70, xMax - xMin);
    const thresholds = d3Ticks(xMin, xMax, desiredBars);
    const rawBins = d3Bin(toMap(entries), [xMin, xMax], thresholds);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    const areaValues: number[] = [];
    let running = 0;
    for (const bin of bins) {
        const before = running;
        running += bin.value;
        areaValues.push(running);
        bin.fill = blueColor(clamp((xMax - bin.x1) / (xMax - xMin), 0, 1));
        const single = bin.x1 - bin.x0 <= 1;
        const cards = localizedNumber(bin.value, 0);
        let label: string;
        if (fsrs) {
            label = single
                ? `${cards} 张记忆稳定期为 ${localizedNumber(bin.x0, 0)} 天的卡片`
                : `${cards} 张记忆稳定期为 ${localizedNumber(bin.x0, 0)}~${localizedNumber(bin.x1 - 1, 0)} 天的卡片`;
        } else {
            label = single
                ? `${cards} 张间隔为 ${localizedNumber(bin.x0, 0)} 天的卡片`
                : `${cards} 张间隔为 ${localizedNumber(bin.x0, 0)}~${localizedNumber(bin.x1 - 1, 0)} 天的卡片`;
        }
        const pct = total > 0 ? localizedNumber(((before + bin.value) / total) * 100, 1) : "0";
        withTooltip(bin, `${label}<br>累计: \u200e${pct}%`);
    }
    const median = Math.round(quantile(allValues, 0.5) ?? 0);
    const rows: TableRow[] = [
        {
            label: fsrs ? "记忆稳定期中位数" : "间隔中位数",
            value: timeSpan(median * 86_400, { precise: false }),
        },
    ];
    return {
        bins,
        xDomain: [xMin, xMax],
        xTicks: d3Ticks(xMin, xMax, 7),
        xTickFormat: (v) => localizedNumber(v, 0),
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows,
        areaValues,
        areaMax: total,
    };
}

/** d3.quantile over a sorted array (linear interpolation). */
function quantile(sorted: number[], p: number): number {
    if (sorted.length === 0 || !Number.isFinite(p)) return 0;
    if (p <= 0 || sorted.length === 1) return sorted[0]!;
    if (p >= 1) return sorted[sorted.length - 1]!;
    const index = (sorted.length - 1) * p;
    const i0 = Math.floor(index);
    const i1 = i0 + 1;
    const v0 = sorted[i0]!;
    const v1 = sorted[Math.min(i1, sorted.length - 1)]!;
    // d3.quantile uses interpolateNumber for sorted numeric values.
    return v0 + (v1 - v0) * (index - i0);
}

/* ==========================================================================
 * Ease / difficulty / retrievability — ease.ts, difficulty.ts, retrievability.ts
 * ========================================================================== */

export interface EaseView extends HistogramView {
    xTickFormat: (value: number) => string;
}

function emptyPercentView(xMin: number, xMax: number, ticks: number[]): EaseView {
    return {
        bins: [],
        xDomain: [xMin, xMax],
        xTicks: ticks,
        xTickFormat: (v) => `${localizedNumber(v, 0)}%`,
        yMax: 1,
        total: 0,
        hasData: false,
        rows: [],
    };
}

/** ease.ts prepareData. */
export function buildEaseView(eases: EasesData | undefined): EaseView {
    const entries = allEntries(eases?.eases).filter((e) => e.value > 0);
    if (entries.length === 0) return emptyPercentView(130, 350, [150, 200, 250, 300, 350]);
    const maxKey = entries[entries.length - 1]!.key;
    const xMin = 130;
    const xMax = Math.max(maxKey + 1, 140);
    const { domain, ticks } = adjustedPercentScale(xMin, xMax, 20);
    const rawBins = d3Bin(toMap(entries), domain, ticks);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    for (const bin of bins) {
        bin.fill = easeColor((bin.x0 + bin.x1) / 2);
        const minPct = Math.floor(bin.x0);
        const maxPct = Math.floor(bin.x1);
        const percent = maxPct - minPct <= 10 ? `${bin.x0}%` : `${bin.x0}%-${bin.x1}%`;
        withTooltip(bin, `${localizedNumber(bin.value, 0)} 张简易度为 ${percent} 的卡片`);
    }
    const xTickFormat = (v: number) => `${localizedNumber(v, 0)}%`;
    return {
        bins,
        xDomain: domain,
        xTicks: ticks,
        xTickFormat,
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows: [{ label: "简易度中位数", value: xTickFormat(eases?.average ?? 0) }],
    };
}

function percentileEntries(entries: NumericEntry[]): Map<number, number> {
    return toMap(entries);
}

/** difficulty.ts prepareData. */
export function buildDifficultyView(difficulty: EasesData | undefined, range: PercentageRangeKey = "all"): EaseView {
    const entries = allEntries(difficulty?.eases).filter((e) => e.value > 0);
    if (entries.length === 0) return emptyPercentView(0, 100, [0, 20, 40, 60, 80, 100]);
    const map = percentileEntries(entries);
    const q = percentageRangeToQuantile(range);
    const [xMinRaw, xMaxRaw] = percentageRangeMinMax(map, q);
    const xMin = Math.max(0, Math.min(xMinRaw, xMaxRaw));
    const xMax = Math.min(100, Math.max(xMin + 1, xMaxRaw || 100));
    const { domain, ticks } = adjustedPercentScale(xMin, xMax, 20);
    const rawBins = d3Bin(map, domain, ticks);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    for (const bin of bins) {
        bin.fill = difficultyColor((bin.x0 + bin.x1) / 2);
        withTooltip(bin, `${localizedNumber(bin.value, 0)} 张难度为 ${bin.x0}%-${bin.x1}% 的卡片`);
    }
    const xTickFormat = (v: number) => `${localizedNumber(v, 0)}%`;
    return {
        bins,
        xDomain: domain,
        xTicks: ticks,
        xTickFormat,
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows: [{ label: "难度中位数", value: xTickFormat(difficulty?.average ?? 0) }],
    };
}

/** retrievability.ts prepareData. */
export function buildRetrievabilityView(data: RetrievabilityData | undefined, range: PercentageRangeKey = "all"): EaseView {
    const entries = allEntries(data?.retrievability).filter((e) => e.value > 0);
    if (entries.length === 0) return emptyPercentView(0, 100, [0, 20, 40, 60, 80, 100]);
    const map = percentileEntries(entries);
    const q = percentageRangeToQuantile(range);
    const [xMinRaw, xMaxRaw] = percentageRangeMinMax(map, q);
    const xMin = Math.max(0, Math.min(xMinRaw, xMaxRaw));
    const xMax = Math.min(100, Math.max(xMin + 1, xMaxRaw || 100));
    const { domain, ticks } = adjustedPercentScale(xMin, xMax, 20);
    const rawBins = d3Bin(map, domain, ticks);
    const bins: HistogramBin[] = rawBins.map((b) => ({ x0: b.x0, x1: b.x1, value: b.value }));
    const total = bins.reduce((sum, b) => sum + b.value, 0);
    for (const bin of bins) {
        bin.fill = retrievabilityColor((bin.x0 + bin.x1) / 2);
        withTooltip(bin, `${localizedNumber(bin.value, 0)} 张记忆可提取性为 ${bin.x0}%-${bin.x1}% 的卡片`);
    }
    const xTickFormat = (v: number) => `${localizedNumber(v, 0)}%`;
    const rows: TableRow[] = [
        { label: "平均记忆可提取性", value: xTickFormat(data?.average ?? 0) },
        {
            label: "预估习得总数",
            value: `${localizedNumber(Math.round(data?.sumByCard ?? 0), 0)} 张卡片 / ${localizedNumber(Math.round(data?.sumByNote ?? 0), 0)} 条笔记`,
        },
    ];
    return {
        bins,
        xDomain: domain,
        xTicks: ticks,
        xTickFormat,
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        total,
        hasData: total > 0,
        rows,
    };
}

/* ==========================================================================
 * Reviews — core/ts/routes/graphs/reviews.ts
 * ========================================================================== */

/** State order used by the official stacked bars (mature at the bottom). */
export const REVIEW_CATEGORIES = [
    { key: "mature", label: "已熟练", color: "rgb(64, 178, 89)" },
    { key: "young", label: "欠熟练", color: "rgb(138, 212, 143)" },
    { key: "relearn", label: "重学中", color: "rgb(239, 107, 107)" },
    { key: "learn", label: "学习中", color: "rgb(242, 168, 90)" },
    { key: "filtered", label: "已筛选", color: "rgb(181, 139, 224)" },
] as const;

export type ReviewStateKey = (typeof REVIEW_CATEGORIES)[number]["key"];

export interface StackSegment {
    value: number;
    fill: string;
}

export interface StackBin {
    x0: number;
    x1: number;
    /** One segment per state in REVIEW_CATEGORIES order (bottom -> top). */
    segments: StackSegment[];
    value: number;
    tooltip?: string;
    ariaLabel?: string;
}

export interface ReviewsView {
    bins: StackBin[];
    xDomain: [number, number];
    xTicks: number[];
    xTickFormat?: (value: number) => string;
    yMax: number;
    yTickFormat?: (value: number) => string;
    total: number;
    hasData: boolean;
    rows: TableRow[];
    areaValues?: number[];
    areaMax?: number;
    areaTickFormat?: (value: number) => string;
}

function reviewStateCounts(day: ReviewDayCounts | undefined): Record<ReviewStateKey, number> {
    return {
        mature: day?.mature ?? 0,
        young: day?.young ?? 0,
        relearn: day?.relearn ?? 0,
        learn: day?.learn ?? 0,
        filtered: day?.filtered ?? 0,
    };
}

const REVIEW_STATE_KEYS: ReviewStateKey[] = ["mature", "young", "relearn", "learn", "filtered"];

export function buildReviewsView(reviews: ReviewsData | undefined, range: GraphRange, showTime: boolean): ReviewsView {
    const sourceMap: Record<string, ReviewDayCounts> = (showTime ? reviews?.time : reviews?.count) ?? {};
    const dayMap = new Map<number, ReviewDayCounts>();
    for (const [k, v] of Object.entries(sourceMap)) dayMap.set(Number(k), v);
    const keys = [...dayMap.keys()].filter((k) => Number.isFinite(k));
    const xMax = 1;
    let xMin: number;
    switch (range) {
        case "month":
            xMin = -30;
            break;
        case "threeMonths":
            xMin = -89;
            break;
        case "year":
            xMin = -364;
            break;
        case "all":
            xMin = keys.length ? Math.min(...keys) : 0;
            break;
    }
    const unboundRange = range === "all";
    const originalXMin = xMin;
    const desiredBars = Math.min(70, Math.abs(xMin));
    let thresholds = d3Ticks(xMin, xMax, desiredBars);
    if (unboundRange && thresholds.length >= 2) {
        const spacing = thresholds[1]! - thresholds[0]!;
        const partial = thresholds[0]! - xMin;
        if (spacing > 0 && partial > 0 && partial < spacing) {
            xMin = thresholds[0]! - spacing;
            thresholds = d3Ticks(xMin, xMax, desiredBars);
        }
    }
    if (range === "year" || range === "all") {
        thresholds = Array.from(new Set(thresholds.map((t) => Math.min(t + 1, 1)))).sort((a, b) => a - b);
    }
    // Build bins by day keys: each bin aggregates all days in [x0, x1).
    const inner = Array.from(new Set(thresholds.filter((t) => t > xMin && t < xMax))).sort((a, b) => a - b);
    const edges = [xMin, ...inner, xMax];
    const rawBins = edges.slice(0, -1).map((x0, i) => ({ x0, x1: edges[i + 1]!, days: [] as number[] }));
    for (const day of keys) {
        if (day < xMin || day > xMax) continue;
        let idx = 0;
        for (let i = 0; i < inner.length; i++) {
            if (day >= inner[i]!) idx = i + 1;
            else break;
        }
        rawBins[Math.min(idx, rawBins.length - 1)]!.days.push(day);
    }
    const bins: StackBin[] = [];
    const areaValues: number[] = [];
    let runningArea = 0;
    let total = 0;
    const dayCount = rawBins.filter((b) => b.days.length > 0).length;
    for (let bi = 0; bi < rawBins.length; bi++) {
        const raw = rawBins[bi]!;
        const totals: Record<ReviewStateKey, number> = { mature: 0, young: 0, relearn: 0, learn: 0, filtered: 0 };
        for (const day of raw.days) {
            const counts = reviewStateCounts(dayMap.get(day));
            for (const k of REVIEW_STATE_KEYS) totals[k] += counts[k];
        }
        const binTotal = REVIEW_STATE_KEYS.reduce((sum, k) => sum + totals[k], 0);
        total += binTotal;
        runningArea += binTotal;
        areaValues.push(runningArea);
        const t = clamp((raw.x0 - xMin) / (xMax - xMin || 1), 0, 1);
        const segments: StackSegment[] = REVIEW_STATE_KEYS.map((key) => ({
            value: totals[key],
            fill: reviewStateColor(key, t),
        }));
        const bin: StackBin = { x0: raw.x0, x1: raw.x1, segments, value: binTotal };
        {
            // Official tooltipText(): day range + per-state counts + running total table.
            const isFirst = bi === 0;
            const startDay = isFirst ? originalXMin : Math.floor(raw.x0);
            const endDay = raw.x1 === 0 ? 1 : raw.x1;
            const dayText = dayRangeLabel(startDay, endDay);
            const valueLabel = (n: number): string =>
                showTime ? shortTimeSpan(n / 1000, "hours") : `${localizedNumber(n, 0)} 次复习`;
            let html = `<table><tr><td>${dayText}</td><td align="end">${valueLabel(binTotal)}</td></tr>`;
            const lines: [ReviewStateKey | null, string][] = [
                ["filtered", "已筛选"],
                ["learn", "学习中"],
                ["relearn", "重学中"],
                ["young", "欠熟练"],
                ["mature", "已熟练"],
                [null, "累计"],
            ];
            for (const [key, label] of lines) {
                const color = key == null ? "transparent" : reviewStateColor(key, 1);
                const detail = key == null ? valueLabel(runningArea) : valueLabel(totals[key]);
                html += `<tr><td><span style="color: ${color};">■</span> ${label}</td><td align="end">${detail}</td></tr>`;
            }
            html += "</table>";
            bin.tooltip = html;
            bin.ariaLabel = stripHtml(html);
        }
        bins.push(bin);
    }
    // Official table rows.
    const periodDays = -originalXMin + 1;
    const studiedDays = dayCount;
    const studiedPercent = periodDays > 0 ? (studiedDays / periodDays) * 100 : 0;
    const totalValue = runningArea;
    const periodAvg = periodDays > 0 ? totalValue / periodDays : 0;
    const studiedAvg = studiedDays > 0 ? totalValue / studiedDays : 0;
    const percentText = (() => {
        if (studiedPercent < 99.5) return localizedNumber(studiedPercent);
        if (studiedPercent < 99.95) return localizedNumber(studiedPercent, 1);
        if (studiedPercent < 100) return localizedNumber(studiedPercent, 2);
        return "100";
    })();
    const rows: TableRow[] = [
        { label: "学习天数", value: `${studiedDays}/${periodDays} (${percentText}%)` },
    ];
    if (showTime) {
        rows.push({ label: "总计", value: timeSpan(totalValue / 1000, { precise: true, maxUnit: "hours" }) });
        rows.push({ label: "平均值（包含未学习天数）", value: `${localizedNumber(Math.round(periodAvg / 1000 / 60), 0)} 分钟/天` });
        if (studiedPercent < 100) {
            rows.push({ label: "平均值（只计实际学习天数）", value: `${localizedNumber(Math.round(studiedAvg / 1000 / 60), 0)} 分钟/天` });
        }
        // Average answer time: total reviews in range / total time.
        let totalReviews = 0;
        const countMap = reviews?.count ?? {};
        for (const [k, v] of Object.entries(countMap)) {
            const day = Number(k);
            if (!Number.isFinite(day) || day < xMin || day > xMax) continue;
            totalReviews += v.learn + v.relearn + v.young + v.mature + v.filtered;
        }
        if (totalReviews > 0 && totalValue > 0) {
            const totalSecs = totalValue / 1000;
            const avgSecs = totalSecs / totalReviews;
            const cardsPerMin = (totalReviews * 60) / totalSecs;
            rows.push({
                label: "平均回答用时",
                value: `${localizedNumber(avgSecs)} 秒（${localizedNumber(cardsPerMin)} 张卡片/分钟）`,
            });
        }
    } else {
        rows.push({ label: "总计", value: `${localizedNumber(totalValue, 0)} 次复习` });
        rows.push({ label: "平均值（包含未学习天数）", value: `${localizedNumber(Math.round(periodAvg), 0)} 次复习/天` });
        if (studiedPercent < 100) {
            rows.push({ label: "平均值（只计实际学习天数）", value: `${localizedNumber(Math.round(studiedAvg), 0)} 次复习/天` });
        }
    }
    return {
        bins,
        xDomain: [xMin, xMax],
        xTicks: d3Ticks(xMin, xMax, 7),
        yMax: Math.max(0, ...bins.map((b) => b.value)),
        yTickFormat: showTime ? (v) => shortTimeSpan(v / 1000, "hours") : (v) => (Math.round(v) === v ? localizedNumber(v, 0) : ""),
        total,
        hasData: total > 0,
        rows,
        areaValues,
        areaMax: runningArea,
        areaTickFormat: showTime
            ? (v) => shortTimeSpan(v / 1000, "hours")
            : (v) => (Math.round(v) === v ? localizedNumber(v, 0) : ""),
    };
}

/* ==========================================================================
 * Hours — core/ts/routes/graphs/hours.ts
 * ========================================================================== */

export interface HoursView {
    bins: HistogramBin[];
    hours: number[];
    yMax: number;
    total: number;
    hasData: boolean;
    rows: TableRow[];
    /** Accuracy ratio (0..1) per hour (NaN for empty hours; area is defined only where total > 0). */
    ratioValues: number[];
}

export function buildHoursView(hours: HoursData | undefined, range: GraphRange): HoursView {
    const source = pickByRange(range, hours?.oneMonth, hours?.threeMonths, hours?.oneYear, hours?.allTime) ?? [];
    const buckets = Array.from({ length: 24 }, (_, i) => ({ total: source[i]?.total ?? 0, correct: source[i]?.correct ?? 0 }));
    const yMax = Math.max(0, ...buckets.map((b) => b.total));
    const totalReviews = buckets.reduce((sum, b) => sum + b.total, 0);
    const bins: HistogramBin[] = buckets.map((bucket, hour) => {
        const bin: HistogramBin = { x0: hour, x1: hour + 1, value: bucket.total };
        bin.fill = hoursColor(bucket.total / Math.max(1, yMax));
        const hourRange = `${localizedNumber(hour, 0)} 时~${localizedNumber(hour + 1, 0)} 时`;
        const reviewsLine = `📊复习了 ${localizedNumber(bucket.total, 0)} 次`;
        const pct = bucket.total > 0 ? (bucket.correct / bucket.total) * 100 : 0;
        const correctLine = `📈正确率 ${localizedNumber(pct, 2)}%（${localizedNumber(bucket.correct, 0)} 次）`;
        withTooltip(bin, `${hourRange}<br>${reviewsLine}<br>${correctLine}`);
        return bin;
    });
    return {
        bins,
        hours: Array.from({ length: 24 }, (_, i) => i),
        yMax,
        total: totalReviews,
        hasData: totalReviews > 0,
        rows: [],
        ratioValues: buckets.map((b) => (b.total > 0 ? b.correct / b.total : Number.NaN)),
    };
}

/* ==========================================================================
 * Answer buttons — core/ts/routes/graphs/buttons.ts
 * ========================================================================== */

export const BUTTON_LABELS = ["重来", "困难", "良好", "简单"] as const;

export const BUTTON_CATEGORIES = [
    { key: "learning", label: "学习中" },
    { key: "young", label: "欠熟练" },
    { key: "mature", label: "已熟练" },
] as const;

export interface ButtonBarDatum {
    value: number;
    fill: string;
    tooltip?: string;
    ariaLabel?: string;
    dataKey?: string;
}

export interface ButtonGroupDatum {
    key: "learning" | "young" | "mature";
    label: string;
    bars: ButtonBarDatum[];
}

export interface ButtonsView {
    groups: ButtonGroupDatum[];
    yMax: number;
    hasData: boolean;
    total: number;
}

/** Official colour: `scaleSequential(interpolateRdYlGn).domain([1, 4])`. */
export function buttonColor(buttonNum: number): string {
    return interpolateRdYlGn(((clamp(buttonNum, 1, 4) - 1) / 3));
}

export function buildButtonsView(buttons: ButtonsData | undefined, range: GraphRange): ButtonsView {
    const data = pickByRange(range, buttons?.oneMonth, buttons?.threeMonths, buttons?.oneYear, buttons?.allTime);
    const groups: ButtonGroupDatum[] = BUTTON_CATEGORIES.map((cat) => {
        const counts = [0, 1, 2, 3].map((i) => data?.[cat.key]?.[i] ?? 0);
        const groupTotal = counts.reduce((a, b) => a + b, 0);
        const correct = counts.slice(1).reduce((a, b) => a + b, 0);
        const correctPct = localizedNumber(groupTotal ? (correct / groupTotal) * 100 : 0);
        const bars: ButtonBarDatum[] = counts.map((count, index) => {
            const buttonNum = index + 1;
            const label = BUTTON_LABELS[index] ?? "";
            const pressedPct = localizedNumber(groupTotal ? (count / groupTotal) * 100 : 0);
            const buttonLine = `按钮: ${buttonNum} (${label})`;
            const pressedLine = `按键次数: ${localizedNumber(count, 0)} (${pressedPct}%)`;
            const correctLine = `${localizedNumber(correct, 0)}/${localizedNumber(groupTotal, 0)} 正确（${correctPct}%）`;
            const infoLine = "→（非「重来」）";
            const html = `${buttonLine}<br>${pressedLine}<br>${correctLine} ${infoLine}`;
            return { value: count, fill: buttonColor(buttonNum), tooltip: html, ariaLabel: stripHtml(html), dataKey: String(buttonNum) };
        });
        return { key: cat.key, label: cat.label, bars };
    });
    const total = groups.reduce((sum, g) => sum + g.bars.reduce((a, b) => a + b.value, 0), 0);
    const yMax = Math.max(0, ...groups.flatMap((g) => g.bars.map((b) => b.value)));
    return { groups, yMax, hasData: yMax > 0, total };
}

/* ==========================================================================
 * True retention — core/ts/routes/graphs/true-retention.ts + *.svelte
 * ========================================================================== */

export interface RetentionRowView {
    key: "today" | "yesterday" | "week" | "month" | "year" | "allTime";
    title: string;
    data: TrueRetentionStats["today"];
}

/** Official `calculateRetentionPercentageString`: 1-decimal percent, "-" when no data. */
export function retentionPercent(passed: number, failed: number): string {
    const total = passed + failed;
    const locale = typeof document !== "undefined" && document.documentElement.lang ? document.documentElement.lang : "zh-CN";
    if (total === 0) return locale.toLowerCase().startsWith("zh") ? "-" : "N/A";
    try {
        return new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(passed / total);
    } catch {
        return `${((passed / total) * 100).toFixed(1)}%`;
    }
}

export function buildRetentionRows(stats: TrueRetentionStats | undefined, includeAllTime: boolean): RetentionRowView[] {
    const empty = { youngPassed: 0, youngFailed: 0, maturePassed: 0, matureFailed: 0 };
    const rows: RetentionRowView[] = [
        { key: "today", title: "今天", data: stats?.today ?? empty },
        { key: "yesterday", title: "昨天", data: stats?.yesterday ?? empty },
        { key: "week", title: "上周", data: stats?.week ?? empty },
        { key: "month", title: "上个月", data: stats?.month ?? empty },
        { key: "year", title: "近一年", data: stats?.year ?? empty },
    ];
    if (includeAllTime) rows.push({ key: "allTime", title: "全部时间", data: stats?.allTime ?? empty });
    return rows;
}

/* ==========================================================================
 * Browser search queries (mirrors the official onClick handlers)
 * ========================================================================== */

export function futureDueQuery(x0: number, x1: number, xMax: number): string {
    const start = x0;
    const end = x1 === xMax ? x1 : x1 - 1;
    if (start === end) return `"prop:due=${start}"`;
    return `"prop:due>=${start}" AND "prop:due<=${end}"`;
}

export function intervalQuery(kind: "intervals" | "stability", x0: number, x1: number): string {
    const start = x0;
    const end = x1 - 1;
    if (kind === "stability") {
        const from = start === 0 ? 0.5 : start;
        return `"prop:s>=${from - 0.5}" "prop:s<${end + 0.5}"`;
    }
    if (start === end) return `"prop:ivl=${start}"`;
    return `"prop:ivl>=${start}" "prop:ivl<=${end}"`;
}

export function easeQuery(x0: number, x1: number): string {
    const end = x1 - 1;
    if (x0 === end) return `"prop:ease=${x0 / 100}"`;
    return `"prop:ease>=${x0 / 100}" AND "prop:ease<${(end + 1) / 100}"`;
}

export function difficultyQuery(x0: number, x1: number): string {
    const end = x1 - 1;
    const till = end === 99 ? '"prop:d<=1"' : `"prop:d<${(end + 1) / 100}"`;
    return `"prop:d>=${x0 / 100}" AND ${till}`;
}

export function retrievabilityQuery(x0: number, x1: number): string {
    const end = x1 - 1;
    const till = end === 99 ? '"prop:r<=1"' : `"prop:r<${(end + 1) / 100}"`;
    return `"prop:r>=${x0 / 100}" AND ${till}`;
}

export function addedQuery(x0: number, x1: number): string {
    const start = Math.abs(x0) + 1;
    const end = Math.abs(x1) + 1;
    if (start === 1) return `"added:${start}"`;
    return `"added:${start}" AND -"added:${end}"`;
}

export function calendarDayQuery(dayOffset: number): string {
    return `"prop:rated=${dayOffset}"`;
}

/** card-counts.ts: `extraQuery` is appended to the per-state queries when separateInactive is on. */
export function cardCountQuery(key: keyof CardCountValues, separateInactive: boolean): string {
    const extra = separateInactive ? ' AND -("is:buried" OR "is:suspended")' : "";
    switch (key) {
        case "newCards":
            return `"is:new"${extra}`;
        case "learn":
            return `(-"is:review" AND "is:learn")${extra}`;
        case "relearn":
            return `("is:review" AND "is:learn")${extra}`;
        case "young":
            return `("is:review" AND -"is:learn") AND "prop:ivl<21"${extra}`;
        case "mature":
            return `("is:review" -"is:learn") AND "prop:ivl>=21"${extra}`;
        case "suspended":
            return '"is:suspended"';
        case "buried":
            return '"is:buried"';
    }
}

/* ==========================================================================
 * Calendar — core/ts/routes/graphs/calendar.ts
 * ========================================================================== */

const MS_DAY = 86_400_000;

function startOfLocalDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Whole calendar days from a to b (DST-safe via UTC date components). */
function calendarDayDiff(from: Date, to: Date): number {
    const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((b - a) / MS_DAY);
}

function addDays(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function startOfYear(date: Date): Date {
    return new Date(date.getFullYear(), 0, 1);
}

function startOfWeek(date: Date, firstDay: number): Date {
    const day = startOfLocalDay(date);
    const delta = (day.getDay() - firstDay + 7) % 7;
    return addDays(day, -delta);
}

function weekNumberFor(date: Date, firstDay: number): number {
    const yearStart = startOfYear(date);
    const weekOfYearStart = startOfWeek(yearStart, firstDay);
    const weekOfDate = startOfWeek(date, firstDay);
    return Math.round(calendarDayDiff(weekOfYearStart, weekOfDate) / 7);
}

function weekDayFor(date: Date, firstDay: number): number {
    return (date.getDay() - firstDay + 7) % 7;
}

export function calendarWeekdayName(weekday: number): string {
    const lang = typeof document !== "undefined" && document.documentElement.lang ? document.documentElement.lang : "zh-CN";
    // 2023-01-01 was a Sunday, so this date has weekday `weekday`.
    const date = new Date(2023, 0, 1 + ((weekday % 7) + 7) % 7);
    try {
        return date.toLocaleDateString(lang, { weekday: "narrow" });
    } catch {
        return ["日", "一", "二", "三", "四", "五", "六"][((weekday % 7) + 7) % 7] ?? "";
    }
}

export interface CalendarDayCell {
    /** Day offset relative to today's Anki day (0 = today). */
    offset: number;
    date: Date;
    count: number;
    /** Week column (0-based; official calendar.ts uses `weekNumber`). */
    week: number;
    /** Row within the week (0 = first day of week). */
    weekday: number;
}

export interface CalendarYearView {
    year: number;
    days: CalendarDayCell[];
    maxCount: number;
    /** Weekday numbers (0 = Sunday .. 6 = Saturday) in display order. */
    weekdayOrder: number[];
}

/**
 * Build the calendar heatmap for one calendar year, mirroring calendar.ts
 * (renderCalendar + gatherData).
 */
export function buildCalendarYearView(
    reviewCount: Record<string, number> | null | undefined,
    year: number,
    firstDay: number,
    rolloverHour: number,
    revlogRange: "year" | "all",
    now: Date = new Date(),
): CalendarYearView {
    const nowForYear = new Date(now.getTime());
    nowForYear.setFullYear(year);
    const dayMap = new Map<number, CalendarDayCell>();
    let maxCount = 0;
    const yearStart = startOfYear(nowForYear);
    for (const [rawKey, rawValue] of Object.entries(reviewCount ?? {})) {
        const day = Number(rawKey);
        const count = Number(rawValue);
        if (!Number.isFinite(day) || !Number.isFinite(count)) continue;
        let date = addDays(startOfLocalDay(now), day);
        date = new Date(date.getFullYear(), date.getMonth(), date.getDate(), -rolloverHour);
        if (count > maxCount) maxCount = count;
        if (date.getFullYear() !== year) continue;
        const yearDay = calendarDayDiff(yearStart, date);
        dayMap.set(yearDay, {
            offset: day,
            date: startOfLocalDay(date),
            count,
            week: weekNumberFor(date, firstDay),
            weekday: weekDayFor(date, firstDay),
        });
    }
    // Fill in blanks (including today), respecting the one-year window for RevlogRange.Year.
    const oneYearAgo = new Date(now.getTime());
    oneYearAgo.setFullYear(now.getFullYear() - 1);
    for (let i = 0; i < 365; i++) {
        const date = addDays(yearStart, i);
        if (date > now) continue;
        if (revlogRange === "year" && date < startOfLocalDay(oneYearAgo)) continue;
        const yearDay = calendarDayDiff(yearStart, date);
        if (dayMap.has(yearDay)) continue;
        dayMap.set(yearDay, {
            offset: yearDay,
            date,
            count: 0,
            week: weekNumberFor(date, firstDay),
            weekday: weekDayFor(date, firstDay),
        });
    }
    const weekdayOrder = Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7);
    return {
        year,
        days: Array.from(dayMap.values()),
        maxCount,
        weekdayOrder,
    };
}

export { calendarDateLabel };

