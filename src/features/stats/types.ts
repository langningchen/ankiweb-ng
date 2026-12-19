/**
 * Types for the statistics window, mirroring `core/proto/anki/stats.proto`
 * as produced by the protobufjs codec in `src/core` (camelCase fields, maps
 * as plain objects keyed by stringified integer keys, enums as names).
 */

/** Client-side graph range used by the individual cards. */
export type GraphRange = "month" | "threeMonths" | "year" | "all";

/** Page-level time range: number of days sent to `StatsService.Graphs`. */
export type StatsRangeKey = "month" | "threeMonths" | "year" | "all";

export interface TodayStats {
    answerCount: number;
    answerMillis: number;
    correctCount: number;
    matureCorrect: number;
    matureCount: number;
    learnCount: number;
    reviewCount: number;
    relearnCount: number;
    earlyReviewCount: number;
}

export interface EasesData {
    /** ease in percent (e.g. 250) -> card count, or difficulty percent bin -> count. */
    eases: Record<string, number>;
    average: number;
}

export interface IntervalsData {
    /** interval (days) or stability (days) -> card count. */
    intervals: Record<string, number>;
}

export interface FutureDueData {
    /** day relative to today (0 = today, >0 future, <0 backlog) -> card count. */
    futureDue: Record<string, number>;
    haveBacklog: boolean;
    dailyLoad: number;
}

export interface AddedData {
    /** day relative to today (0 = today, negative = past) -> cards added. */
    added: Record<string, number>;
}

export interface ReviewDayCounts {
    learn: number;
    relearn: number;
    young: number;
    mature: number;
    filtered: number;
}

export interface ReviewsData {
    /** day relative to today (0 = today, negative = past) -> review counts. */
    count: Record<string, ReviewDayCounts>;
    /** same keys as count, values in milliseconds. */
    time: Record<string, ReviewDayCounts>;
}

export interface CardCountValues {
    newCards: number;
    learn: number;
    relearn: number;
    young: number;
    mature: number;
    suspended: number;
    buried: number;
}

export interface CardCountsData {
    includingInactive: CardCountValues;
    excludingInactive: CardCountValues;
}

export interface HourBucket {
    total: number;
    correct: number;
}

export interface HoursData {
    oneMonth: HourBucket[];
    threeMonths: HourBucket[];
    oneYear: HourBucket[];
    allTime: HourBucket[];
}

export interface ButtonCounts {
    /** 4-element vectors for buttons 1-4 (重来 / 困难 / 良好 / 简单). */
    learning: number[];
    young: number[];
    mature: number[];
}

export interface ButtonsData {
    oneMonth: ButtonCounts;
    threeMonths: ButtonCounts;
    oneYear: ButtonCounts;
    allTime: ButtonCounts;
}

export interface TrueRetentionRow {
    youngPassed: number;
    youngFailed: number;
    maturePassed: number;
    matureFailed: number;
}

export interface TrueRetentionStats {
    today: TrueRetentionRow;
    yesterday: TrueRetentionRow;
    week: TrueRetentionRow;
    month: TrueRetentionRow;
    year: TrueRetentionRow;
    allTime: TrueRetentionRow;
}

export interface RetrievabilityData {
    /** retrievability percent bin (0-99) -> card count. */
    retrievability: Record<string, number>;
    average: number;
    sumByCard: number;
    sumByNote: number;
}

export interface GraphsResponse {
    buttons: ButtonsData;
    cardCounts: CardCountsData;
    hours: HoursData;
    today: TodayStats;
    eases: EasesData;
    difficulty: EasesData;
    intervals: IntervalsData;
    futureDue: FutureDueData;
    added: AddedData;
    reviews: ReviewsData;
    rolloverHour: number;
    retrievability: RetrievabilityData;
    fsrs: boolean;
    stability: IntervalsData;
    trueRetention: TrueRetentionStats;
}

export interface GraphPreferences {
    calendarFirstDayOfWeek: string;
    cardCountsSeparateInactive: boolean;
    browserLinksSupported: boolean;
    futureDueShowBacklog: boolean;
}

export interface DeckOption {
    id: number;
    /** Full `::`-joined deck name. */
    name: string;
    depth: number;
}

export interface DeckState {
    decks: DeckOption[];
    currentDeckId: number | null;
    currentDeckName: string;
}

/** A single histogram bar in x-domain coordinates. */
export interface HistogramBin {
    x0: number;
    x1: number;
    value: number;
    fill?: string;
    title?: string;
    /** Official tooltip HTML (may contain <br> and <table>). */
    tooltip?: string;
    /** Plain-text version of the tooltip for aria-label. */
    ariaLabel?: string;
}

/** Axis scale description shared by the SVG charts. */
export interface AxisScale {
    yMax: number;
    step: number;
    ticks: number[];
}

export interface TableRow {
    label: string;
    value: string;
}
