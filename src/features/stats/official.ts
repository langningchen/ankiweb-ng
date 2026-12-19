/**
 * Constants and small math/color helpers ported 1:1 from the official Anki
 * 26.11 statistics implementation in the core tree:
 *
 *   core/ts/routes/graphs/graph-helpers.ts      (graph bounds, ranges)
 *   core/ts/routes/graphs/percentageRange.ts    (quantiles, nice ticks)
 *   core/ts/routes/graphs/buttons.ts, ease.ts,   (color scales)
 *   difficulty.ts, intervals.ts, hours.ts,        
 *   future-due.ts, added.ts, reviews.ts,
 *   card-counts.ts, calendar.ts
 *   core/ts/routes/graphs/Graph.svelte          (tick styling)
 *   core/ts/lib/components/TitledContainer.svelte (card styling)
 *   core/ts/lib/sass/elevation.scss             (box shadows)
 *   core/ts/routes/graphs/calendar.ts
 *
 * The d3 color interpolators (interpolateRgbBasis over the ColorBrewer
 * schemes) and d3-array tick/nice helpers are reimplemented here because
 * the app does not otherwise depend on d3; the math mirrors the exact
 * d3-interpolate / d3-scale-chromatic / d3-array code shipped in the
 * 26.11 graphs bundle.
 */

export interface GraphBounds {
    width: number;
    height: number;
    marginLeft: number;
    marginRight: number;
    marginTop: number;
    marginBottom: number;
}

/** Mirrors `defaultGraphBounds()` in core/ts/routes/graphs/graph-helpers.ts. */
export function defaultGraphBounds(): GraphBounds {
    return { width: 600, height: 250, marginLeft: 70, marginRight: 70, marginTop: 20, marginBottom: 25 };
}

/** Card-counts pie bounds (CardCounts.svelte mutates width=225, marginBottom=0). */
export function cardCountsBounds(): GraphBounds {
    return { width: 225, height: 250, marginLeft: 70, marginRight: 70, marginTop: 20, marginBottom: 0 };
}

/** Calendar bounds (CalendarGraph.svelte mutates height=120, margins 20). */
export function calendarBounds(): GraphBounds {
    return { width: 600, height: 120, marginLeft: 20, marginRight: 20, marginTop: 20, marginBottom: 25 };
}

/* ==========================================================================
 * d3-array tick / nice helpers (ported from d3-array 3.x)
 * ========================================================================== */

const E10 = Math.sqrt(50);
const E5 = Math.sqrt(10);
const E2 = Math.sqrt(2);

export function tickIncrement(start: number, stop: number, count: number): number {
    const step = (stop - start) / Math.max(0, count);
    const power = Math.floor(Math.log10(step));
    const error = step / Math.pow(10, power);
    const factor = error >= E10 ? 10 : error >= E5 ? 5 : error >= E2 ? 2 : 1;
    return power >= 0 ? factor * Math.pow(10, power) : -Math.pow(10, -power) / factor;
}

export function d3Ticks(start: number, stop: number, count: number): number[] {
    let reverse: boolean;
    let i = -1;
    let n: number;
    let ticks: number[];
    let step: number;
    stop = +stop;
    start = +start;
    count = +count;
    if (start === stop && count > 0) return [start];
    if ((reverse = stop < start)) {
        n = start;
        start = stop;
        stop = n;
    }
    if ((step = tickIncrement(start, stop, count)) === 0 || !isFinite(step)) return [];
    if (step > 0) {
        let r0 = Math.round(start / step);
        let r1 = Math.round(stop / step);
        if (r0 * step < start) ++r0;
        if (r1 * step > stop) --r1;
        n = r1 - r0 + 1;
        ticks = new Array(n);
        for (; i < n; ++i) ticks[i] = (r0 + i) * step;
    } else {
        step = -step;
        let r0 = Math.round(start * step);
        let r1 = Math.round(stop * step);
        if (r0 / step < start) ++r0;
        if (r1 / step > stop) --r1;
        n = r1 - r0 + 1;
        ticks = new Array(n);
        for (; i < n; ++i) ticks[i] = (r0 + i) / step;
    }
    if (reverse) ticks.reverse();
    return ticks;
}

/** d3 `scaleLinear().domain([start, stop]).nice(count)` for a 2-point domain. */
export function niceDomain(start: number, stop: number, count = 10): [number, number] {
    let a = start;
    let b = stop;
    if (b < a) {
        const t = a;
        a = b;
        b = t;
    }
    let prestep: number | undefined;
    for (let guard = 0; guard < 20; guard++) {
        const step = tickIncrement(a, b, count);
        if (step === prestep) break;
        if (step > 0) {
            a = Math.floor(a / step) * step;
            b = Math.ceil(b / step) * step;
        } else if (step < 0) {
            a = Math.ceil(a * step) / step;
            b = Math.floor(b * step) / step;
        } else {
            break;
        }
        prestep = step;
    }
    return [a, b];
}

/** Linear scale like d3's `scaleLinear().domain(d).range(r)`. */
export function linearScale(domain: [number, number], range: [number, number]): (value: number) => number {
    const [d0, d1] = domain;
    const [r0, r1] = range;
    const span = d1 - d0;
    return (value: number) => (span === 0 ? r0 : r0 + ((value - d0) / span) * (r1 - r0));
}

/* ==========================================================================
 * d3-interpolate rgbBasis + d3-scale-chromatic ColorBrewer ramps
 * ========================================================================== */

function basis(t1: number, v0: number, v1: number, v2: number, v3: number): number {
    const t2 = t1 * t1;
    const t3 = t2 * t1;
    return ((1 - 3 * t1 + 3 * t2 - t3) * v0 + (4 - 6 * t2 + 3 * t3) * v1 + (1 + 3 * t1 + 3 * t2 - 3 * t3) * v2 + t3 * v3) / 6;
}

function basisInterpolator(values: number[]): (t: number) => number {
    const n = values.length - 1;
    return (t: number) => {
        let i: number;
        if (t <= 0) {
            t = 0;
            i = 0;
        } else if (t >= 1) {
            t = 1;
            i = n - 1;
        } else {
            i = Math.floor(t * n);
        }
        const v1 = values[i]!;
        const v2 = values[i + 1]!;
        const v0 = i > 0 ? values[i - 1]! : 2 * v1 - v2;
        const v3 = i < n - 1 ? values[i + 2]! : 2 * v2 - v1;
        return basis((t - i / n) * n, v0, v1, v2, v3);
    };
}

function hexToRgb(hex: string): [number, number, number] {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function rgbBasis(colors: string[]): (t: number) => string {
    const rgb = colors.map(hexToRgb);
    const r = basisInterpolator(rgb.map((c) => c[0]));
    const g = basisInterpolator(rgb.map((c) => c[1]));
    const b = basisInterpolator(rgb.map((c) => c[2]));
    const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v) || 0));
    return (t: number) => `rgb(${clampByte(r(t))}, ${clampByte(g(t))}, ${clampByte(b(t))})`;
}

/* ColorBrewer 9-class schemes used by d3-scale-chromatic (last scheme entry). */
export const interpolateBlues = rgbBasis(['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b']);
export const interpolateGreens = rgbBasis(['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b']);
export const interpolateReds = rgbBasis(['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#a50f15', '#67000d']);
export const interpolateOranges = rgbBasis(['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#a63603', '#7f2704']);
export const interpolatePurples = rgbBasis(['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d']);
export const interpolateRdYlGn = rgbBasis(['#a50026', '#d73027', '#f46d43', '#fdae61', '#fee08b', '#ffffbf', '#d9ef8b', '#a6d96a', '#66bd63', '#1a9850', '#006837']);

/* Card-counts slice colors (barColours in card-counts.ts: scheme*[5][2/3]). */
export const CARD_COUNT_COLOURS = [
    '#6baed6', /* new (schemeBlues[5][2]) */
    '#fd8d3c', /* learn (schemeOranges[5][2]) */
    '#fb6a4a', /* relearn (schemeReds[5][2]) */
    '#74c476', /* young (schemeGreens[5][2]) */
    '#31a354', /* mature (schemeGreens[5][3]) */
    '#FFDC41', /* suspended */
    'grey', /* buried */
] as const;

/* ==========================================================================
 * Percentage ranges (percentageRange.ts)
 * ========================================================================== */

export type PercentageRangeKey = 'p50' | 'p95' | 'p100' | 'all';

export function percentageRangeToQuantile(range: PercentageRangeKey): number | undefined {
    switch (range) {
        case 'p50':
            return 0.75;
        case 'p95':
            return 0.975;
        case 'p100':
            return 1;
        case 'all':
        default:
            return undefined;
    }
}

type WeightedMap = Map<number, number>;

export function easeQuantile(data: WeightedMap, quantile: number): number | undefined {
    let count = 0;
    for (const value of data.values()) count += value;
    count *= quantile;
    for (const [key, value] of data.entries()) {
        count -= value;
        if (count <= 0) return key;
    }
    return undefined;
}

export function percentageRangeMinMax(data: WeightedMap, range: number | undefined): [number, number] {
    const xMin = range ? easeQuantile(data, 1 - range) ?? 0 : 0;
    const xMax = range ? easeQuantile(data, range) ?? 0 : 100;
    return [xMin, xMax];
}

/** `getAdjustedScaleAndTicks` (percentageRange.ts / ease.ts). */
export function adjustedPercentScale(min: number, max: number, desiredBars: number): { domain: [number, number]; ticks: number[] } {
    const [pMin, pMax] = niceDomain(min, max, 10);
    let ticks = d3Ticks(pMin, pMax, desiredBars);
    const minOffset = min - pMin;
    let tickSize = (ticks[1] ?? ticks[0] ?? 1) - (ticks[0] ?? 0);
    if (tickSize < 1) {
        ticks = [];
        for (let v = min; v < max; v += 1) ticks.push(v);
        tickSize = 1;
    }
    if (minOffset === 0 || (minOffset % tickSize !== 0 && tickSize % minOffset !== 0)) {
        return { domain: [pMin, pMax], ticks };
    }
    const add = (n: number) => n + minOffset;
    return { domain: [pMin + minOffset, pMax + minOffset], ticks: ticks.map(add) };
}

/** d3 `bin()` helper: bins entries into [x0, boundaries..., x1]. */
export function d3Bin(entries: Map<number, number>, domain: [number, number], thresholds: number[]): { x0: number; x1: number; value: number }[] {
    const [d0, d1] = domain;
    const inner = Array.from(new Set(thresholds.filter((t) => t > d0 && t < d1))).sort((a, b) => a - b);
    const edges = [d0, ...inner, d1];
    const bins = edges.slice(0, -1).map((x0, i) => ({ x0, x1: edges[i + 1]!, value: 0 }));
    for (const [key, count] of entries) {
        if (key < d0 || key > d1) continue;
        // d3 bisectRight: key === edge goes into the bin starting at that edge (last bin inclusive).
        let idx = 0;
        for (let i = 0; i < inner.length; i++) {
            if (key >= inner[i]!) idx = i + 1;
            else break;
        }
        bins[Math.min(idx, bins.length - 1)]!.value += count;
    }
    return bins;
}

