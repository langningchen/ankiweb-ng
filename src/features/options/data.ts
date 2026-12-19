/**
 * Data adapter for the options dialogs (deck options, preferences, profiles,
 * about).  All calls go through the shared Anki core client from
 * `src/core/index.ts`, which exposes `anki.rpc(service, method, request)`
 * with plain camelCase JS objects.
 *
 * The shapes below mirror the protobuf messages in
 * `core/proto/anki/deck_config.proto` and `core/proto/anki/config.proto`
 * as produced by protobufjs (`toObject` with enums as names, longs as
 * numbers).  Keep this file free of React so it can be unit-tested.
 */
import { anki } from "../../core/index";
import type { ProfileRecord } from "../../core/index";

export type ProfileInfo = ProfileRecord;
export type { ProfileRecord };

/* ==========================================================================
 * Deck options (DeckConfigService)
 * ========================================================================== */

export const DEFAULT_PRESET_ID = 1;

export type NewCardInsertOrder = "NEW_CARD_INSERT_ORDER_DUE" | "NEW_CARD_INSERT_ORDER_RANDOM" | string;
export type NewCardGatherPriority =
    | "NEW_CARD_GATHER_PRIORITY_DECK"
    | "NEW_CARD_GATHER_PRIORITY_DECK_THEN_RANDOM_NOTES"
    | "NEW_CARD_GATHER_PRIORITY_LOWEST_POSITION"
    | "NEW_CARD_GATHER_PRIORITY_HIGHEST_POSITION"
    | "NEW_CARD_GATHER_PRIORITY_RANDOM_NOTES"
    | "NEW_CARD_GATHER_PRIORITY_RANDOM_CARDS"
    | string;
export type NewCardSortOrder =
    | "NEW_CARD_SORT_ORDER_TEMPLATE"
    | "NEW_CARD_SORT_ORDER_NO_SORT"
    | "NEW_CARD_SORT_ORDER_TEMPLATE_THEN_RANDOM"
    | "NEW_CARD_SORT_ORDER_RANDOM_NOTE_THEN_TEMPLATE"
    | "NEW_CARD_SORT_ORDER_RANDOM_CARD"
    | string;
export type ReviewMix = "REVIEW_MIX_MIX_WITH_REVIEWS" | "REVIEW_MIX_AFTER_REVIEWS" | "REVIEW_MIX_BEFORE_REVIEWS" | string;
export type ReviewCardOrder =
    | "REVIEW_CARD_ORDER_DAY"
    | "REVIEW_CARD_ORDER_DAY_THEN_DECK"
    | "REVIEW_CARD_ORDER_DECK_THEN_DAY"
    | "REVIEW_CARD_ORDER_INTERVALS_ASCENDING"
    | "REVIEW_CARD_ORDER_INTERVALS_DESCENDING"
    | "REVIEW_CARD_ORDER_EASE_ASCENDING"
    | "REVIEW_CARD_ORDER_EASE_DESCENDING"
    | "REVIEW_CARD_ORDER_RETRIEVABILITY_ASCENDING"
    | "REVIEW_CARD_ORDER_RETRIEVABILITY_DESCENDING"
    | "REVIEW_CARD_ORDER_RELATIVE_OVERDUENESS"
    | "REVIEW_CARD_ORDER_RANDOM"
    | "REVIEW_CARD_ORDER_ADDED"
    | "REVIEW_CARD_ORDER_REVERSE_ADDED"
    | string;
export type LeechAction = "LEECH_ACTION_SUSPEND" | "LEECH_ACTION_TAG_ONLY" | string;

/** `DeckConfig.Config` — the editable preset body (camelCase proto fields). */
export interface DeckConfigInner {
    learnSteps: number[];
    relearnSteps: number[];
    fsrsParams_4: number[];
    fsrsParams_5: number[];
    fsrsParams_6: number[];
    newPerDay: number;
    reviewsPerDay: number;
    newPerDayMinimum: number;
    initialEase: number;
    easyMultiplier: number;
    hardMultiplier: number;
    lapseMultiplier: number;
    intervalMultiplier: number;
    maximumReviewInterval: number;
    minimumLapseInterval: number;
    graduatingIntervalGood: number;
    graduatingIntervalEasy: number;
    newCardInsertOrder: NewCardInsertOrder;
    newCardGatherPriority: NewCardGatherPriority;
    newCardSortOrder: NewCardSortOrder;
    newMix: ReviewMix;
    reviewOrder: ReviewCardOrder;
    interdayLearningMix: ReviewMix;
    leechAction: LeechAction;
    leechThreshold: number;
    disableAutoplay: boolean;
    capAnswerTimeToSecs: number;
    showTimer: boolean;
    stopTimerOnAnswer: boolean;
    secondsToShowQuestion: number;
    secondsToShowAnswer: number;
    questionAction: string;
    answerAction: string;
    waitForAudio: boolean;
    skipQuestionWhenReplayingAnswer: boolean;
    buryNew: boolean;
    buryReviews: boolean;
    buryInterdayLearning: boolean;
    desiredRetention: number;
    ignoreRevlogsBeforeDate: string;
    easyDaysPercentages: number[];
    historicalRetention: number;
    paramSearch: string;
    /** Opaque JSON subtree used by add-ons; preserve on save. */
    other?: Uint8Array | string;
    [extra: string]: unknown;
}

export interface DeckConfig {
    id: number;
    name: string;
    mtimeSecs?: number;
    usn?: number;
    config: DeckConfigInner;
}

export interface DeckConfigEntry {
    config: DeckConfig;
    useCount: number;
}

export interface CurrentDeckLimits {
    review?: number;
    new?: number;
    reviewToday?: number;
    newToday?: number;
    reviewTodayActive?: boolean;
    newTodayActive?: boolean;
    desiredRetention?: number;
}

export interface CurrentDeckInfo {
    name: string;
    configId: number;
    parentConfigIds: number[];
    limits?: CurrentDeckLimits | null;
}

export interface DeckConfigsForUpdate {
    allConfig?: DeckConfigEntry[];
    currentDeck?: CurrentDeckInfo | null;
    defaults?: DeckConfig | null;
    schemaModified?: boolean;
    cardStateCustomizer?: string;
    newCardsIgnoreReviewLimit?: boolean;
    fsrs?: boolean;
    fsrsHealthCheck?: boolean;
    fsrsLegacyEvaluate?: boolean;
    applyAllParentLimits?: boolean;
    daysSinceLastFsrsOptimize?: number;
}

/** Normalized data consumed by `DeckOptionsDialog`. */
export interface DeckOptionsData {
    deckId: number;
    deckName: string;
    presets: DeckConfigEntry[];
    currentConfigId: number;
    parentConfigIds: number[];
    limits: CurrentDeckLimits;
    defaults: DeckConfigInner;
    schemaModified: boolean;
    cardStateCustomizer: string;
    newCardsIgnoreReviewLimit: boolean;
    fsrs: boolean;
    fsrsHealthCheck: boolean;
    applyAllParentLimits: boolean;
    daysSinceLastFsrsOptimize: number;
    /** True when the backend supports the legacy "Evaluate" button. */
    fsrsLegacyEvaluate: boolean;
}

export interface UpdateDeckConfigsRequest {
    targetDeckId: number;
    configs: DeckConfig[];
    removedConfigIds: number[];
    mode: "UPDATE_DECK_CONFIGS_MODE_NORMAL" | "UPDATE_DECK_CONFIGS_MODE_APPLY_TO_CHILDREN" | "UPDATE_DECK_CONFIGS_MODE_COMPUTE_ALL_PARAMS";
    cardStateCustomizer: string;
    limits?: CurrentDeckLimits;
    newCardsIgnoreReviewLimit: boolean;
    applyAllParentLimits: boolean;
    fsrs: boolean;
    fsrsReschedule: boolean;
    fsrsHealthCheck: boolean;
}

/** Official defaults for a brand-new preset (rslib DeckConfig::default). */
export const DEFAULT_DECK_CONFIG: DeckConfigInner = {
    learnSteps: [1, 10],
    relearnSteps: [10],
    fsrsParams_4: [],
    fsrsParams_5: [],
    fsrsParams_6: [],
    newPerDay: 20,
    reviewsPerDay: 200,
    newPerDayMinimum: 0,
    initialEase: 2.5,
    easyMultiplier: 1.3,
    hardMultiplier: 1.2,
    lapseMultiplier: 0,
    intervalMultiplier: 1,
    maximumReviewInterval: 36500,
    minimumLapseInterval: 1,
    graduatingIntervalGood: 1,
    graduatingIntervalEasy: 4,
    newCardInsertOrder: "NEW_CARD_INSERT_ORDER_DUE",
    newCardGatherPriority: "NEW_CARD_GATHER_PRIORITY_DECK",
    newCardSortOrder: "NEW_CARD_SORT_ORDER_TEMPLATE",
    newMix: "REVIEW_MIX_MIX_WITH_REVIEWS",
    reviewOrder: "REVIEW_CARD_ORDER_DAY",
    interdayLearningMix: "REVIEW_MIX_MIX_WITH_REVIEWS",
    leechAction: "LEECH_ACTION_TAG_ONLY",
    leechThreshold: 8,
    disableAutoplay: false,
    capAnswerTimeToSecs: 60,
    showTimer: false,
    stopTimerOnAnswer: false,
    secondsToShowQuestion: 0,
    secondsToShowAnswer: 0,
    questionAction: "QUESTION_ACTION_SHOW_ANSWER",
    answerAction: "ANSWER_ACTION_BURY_CARD",
    waitForAudio: true,
    skipQuestionWhenReplayingAnswer: false,
    buryNew: false,
    buryReviews: false,
    buryInterdayLearning: false,
    desiredRetention: 0.9,
    ignoreRevlogsBeforeDate: "",
    easyDaysPercentages: [1, 1, 1, 1, 1, 1, 1],
    historicalRetention: 0.9,
    paramSearch: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickDefined<T extends Record<string, unknown>>(source: T | null | undefined): Partial<T> {
    const out: Record<string, unknown> = {};
    if (!source) return out as Partial<T>;
    for (const [key, value] of Object.entries(source)) {
        if (value !== undefined && value !== null) out[key] = value;
    }
    return out as Partial<T>;
}

/** Merge a (possibly partial/decoded) config body with official defaults. */
export function normalizeConfigInner(input: unknown, base: DeckConfigInner = DEFAULT_DECK_CONFIG): DeckConfigInner {
    const source = isRecord(input) ? input : {};
    const merged: DeckConfigInner = {
        ...base,
        ...(pickDefined(source) as Partial<DeckConfigInner>),
    } as DeckConfigInner;
    // Defensive: ensure arrays/bools/strings exist as the right runtime type.
    const arrays: (keyof DeckConfigInner)[] = ["learnSteps", "relearnSteps", "fsrsParams_4", "fsrsParams_5", "fsrsParams_6", "easyDaysPercentages"];
    for (const key of arrays) {
        if (!Array.isArray(merged[key])) (merged as Record<string, unknown>)[key] = [...(base[key] as number[])];
        else (merged as Record<string, unknown>)[key] = [...(merged[key] as number[])];
    }
    if (merged.ignoreRevlogsBeforeDate == null) merged.ignoreRevlogsBeforeDate = "";
    if (merged.paramSearch == null) merged.paramSearch = "";
    if (merged.newCardInsertOrder == null) merged.newCardInsertOrder = base.newCardInsertOrder;
    if (merged.newCardGatherPriority == null) merged.newCardGatherPriority = base.newCardGatherPriority;
    if (merged.newCardSortOrder == null) merged.newCardSortOrder = base.newCardSortOrder;
    if (merged.newMix == null) merged.newMix = base.newMix;
    if (merged.reviewOrder == null) merged.reviewOrder = base.reviewOrder;
    if (merged.interdayLearningMix == null) merged.interdayLearningMix = base.interdayLearningMix;
    if (merged.leechAction == null) merged.leechAction = base.leechAction;
    return merged;
}

function normalizeDeckConfig(raw: unknown, fallbackName: string, base: DeckConfigInner): DeckConfig {
    const record = isRecord(raw) ? raw : {};
    const id = typeof record.id === "number" ? record.id : Number(record.id ?? 0) || 0;
    return {
        id,
        name: typeof record.name === "string" ? record.name : fallbackName,
        mtimeSecs: typeof record.mtimeSecs === "number" ? record.mtimeSecs : 0,
        usn: typeof record.usn === "number" ? record.usn : 0,
        config: normalizeConfigInner(record.config, base),
    };
}

function normalizeLimits(raw: unknown): CurrentDeckLimits {
    if (!isRecord(raw)) return {};
    const out: CurrentDeckLimits = {};
    if (typeof raw.review === "number") out.review = raw.review;
    if (typeof raw.new === "number") out.new = raw.new;
    if (typeof raw.reviewToday === "number") out.reviewToday = raw.reviewToday;
    if (typeof raw.newToday === "number") out.newToday = raw.newToday;
    if (typeof raw.reviewTodayActive === "boolean") out.reviewTodayActive = raw.reviewTodayActive;
    if (typeof raw.newTodayActive === "boolean") out.newTodayActive = raw.newTodayActive;
    if (typeof raw.desiredRetention === "number") out.desiredRetention = raw.desiredRetention;
    return out;
}

/** Strip an `other` bytes field down to something protobufjs accepts. */
function normalizeOtherBytes(value: unknown): Uint8Array | string | undefined {
    if (value instanceof Uint8Array) return value.length ? value : undefined;
    if (value instanceof ArrayBuffer) {
        const bytes = new Uint8Array(value);
        return bytes.length ? bytes : undefined;
    }
    if (Array.isArray(value)) {
        const bytes = Uint8Array.from(value as number[]);
        return bytes.length ? bytes : undefined;
    }
    if (isRecord(value) && Array.isArray((value as { data?: unknown }).data)) {
        const bytes = Uint8Array.from((value as { data: number[] }).data);
        return bytes.length ? bytes : undefined;
    }
    if (typeof value === "string") return value.length ? value : undefined;
    return undefined;
}

/** Ensure the core engine has been initialised (idempotent). */
export async function ensureCore(): Promise<void> {
    if (!anki.getState().initialized) {
        await anki.init();
    }
}

/** Load everything needed for the deck options dialog. */
export async function getDeckOptions(deckId: number): Promise<DeckOptionsData> {
    await ensureCore();
    // GetDeckConfigsForUpdate takes decks.DeckId { did }, not { deckId }.
    const raw = await anki.rpc<DeckConfigsForUpdate>("DeckConfigService", "GetDeckConfigsForUpdate", { did: deckId });
    return normalizeDeckOptions(deckId, raw);
}

/** Pure normalizer (exported for tests / fallbacks). */
export function normalizeDeckOptions(deckId: number, raw: DeckConfigsForUpdate): DeckOptionsData {
    const defaults = normalizeConfigInner(raw?.defaults?.config, DEFAULT_DECK_CONFIG);
    const list = Array.isArray(raw?.allConfig) ? raw.allConfig : [];
    const presets: DeckConfigEntry[] = list
        .filter((entry): entry is DeckConfigEntry => isRecord(entry) && isRecord(entry.config))
        .map((entry) => ({
            config: normalizeDeckConfig(entry.config, "系统默认", defaults),
            useCount: typeof entry.useCount === "number" ? entry.useCount : 0,
        }));
    if (presets.length === 0) {
        throw new Error("没有读取到牌组预设配置。");
    }
    const currentDeck = isRecord(raw?.currentDeck) ? raw.currentDeck : null;
    const fallbackId = presets.find((p) => p.config.id === DEFAULT_PRESET_ID)?.config.id ?? presets[0]!.config.id;
    return {
        deckId,
        deckName: currentDeck && typeof currentDeck.name === "string" && currentDeck.name ? currentDeck.name : `牌组 ${deckId}`,
        presets,
        currentConfigId: currentDeck && typeof currentDeck.configId === "number" ? currentDeck.configId : fallbackId,
        parentConfigIds: currentDeck && Array.isArray(currentDeck.parentConfigIds)
            ? currentDeck.parentConfigIds.filter((v): v is number => typeof v === "number")
            : [],
        limits: normalizeLimits(currentDeck?.limits),
        defaults,
        schemaModified: Boolean(raw?.schemaModified),
        cardStateCustomizer: typeof raw?.cardStateCustomizer === "string" ? raw.cardStateCustomizer : "",
        newCardsIgnoreReviewLimit: Boolean(raw?.newCardsIgnoreReviewLimit),
        fsrs: Boolean(raw?.fsrs),
        fsrsHealthCheck: raw?.fsrsHealthCheck === undefined ? true : Boolean(raw.fsrsHealthCheck),
        applyAllParentLimits: Boolean(raw?.applyAllParentLimits),
        daysSinceLastFsrsOptimize: typeof raw?.daysSinceLastFsrsOptimize === "number" ? raw.daysSinceLastFsrsOptimize : 0,
        fsrsLegacyEvaluate: Boolean(raw?.fsrsLegacyEvaluate),
    };
}

const INNER_KEYS: (keyof DeckConfigInner)[] = [
    "learnSteps",
    "relearnSteps",
    "fsrsParams_4",
    "fsrsParams_5",
    "fsrsParams_6",
    "newPerDay",
    "reviewsPerDay",
    "newPerDayMinimum",
    "initialEase",
    "easyMultiplier",
    "hardMultiplier",
    "lapseMultiplier",
    "intervalMultiplier",
    "maximumReviewInterval",
    "minimumLapseInterval",
    "graduatingIntervalGood",
    "graduatingIntervalEasy",
    "newCardInsertOrder",
    "newCardGatherPriority",
    "newCardSortOrder",
    "newMix",
    "reviewOrder",
    "interdayLearningMix",
    "leechAction",
    "leechThreshold",
    "disableAutoplay",
    "capAnswerTimeToSecs",
    "showTimer",
    "stopTimerOnAnswer",
    "secondsToShowQuestion",
    "secondsToShowAnswer",
    "questionAction",
    "answerAction",
    "waitForAudio",
    "skipQuestionWhenReplayingAnswer",
    "buryNew",
    "buryReviews",
    "buryInterdayLearning",
    "desiredRetention",
    "ignoreRevlogsBeforeDate",
    "easyDaysPercentages",
    "historicalRetention",
    "paramSearch",
];

/** Build a clean protobuf-ready config body. */
export function serializeConfigInner(inner: DeckConfigInner): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of INNER_KEYS) {
        const value = inner[key];
        if (value !== undefined && value !== null) out[key] = value;
    }
    const other = normalizeOtherBytes(inner.other);
    if (other !== undefined) out.other = other;
    return out;
}

/** Build a clean protobuf-ready `DeckConfig` (preserves id/mtime/usn). */
export function serializeDeckConfig(config: DeckConfig): Record<string, unknown> {
    const out: Record<string, unknown> = {
        id: config.id,
        name: config.name,
        config: serializeConfigInner(config.config),
    };
    if (typeof config.mtimeSecs === "number") out.mtimeSecs = config.mtimeSecs;
    if (typeof config.usn === "number") out.usn = config.usn;
    return out;
}

/**
 * Build the `limits` payload for UpdateDeckConfigs. The dialog edits preset
 * limits, so deck-specific overrides are round-tripped unchanged; however a
 * "today" override is only sent when it is active today (otherwise a stale
 * value from a previous day would be re-activated by the backend).
 */
export function limitsToPayload(limits: CurrentDeckLimits | null | undefined): Record<string, unknown> {
    const source = normalizeLimits(limits);
    const out: Record<string, unknown> = {};
    if (typeof source.review === "number") out.review = source.review;
    if (typeof source.new === "number") out.new = source.new;
    if (source.reviewTodayActive && typeof source.reviewToday === "number") {
        out.reviewToday = source.reviewToday;
        out.reviewTodayActive = true;
    }
    if (source.newTodayActive && typeof source.newToday === "number") {
        out.newToday = source.newToday;
        out.newTodayActive = true;
    }
    if (typeof source.desiredRetention === "number") out.desiredRetention = source.desiredRetention;
    return out;
}

/** Persist deck options; `configs` must have the selected preset last. */
export async function saveDeckOptions(request: UpdateDeckConfigsRequest): Promise<void> {
    await ensureCore();
    const payload: Record<string, unknown> = {
        targetDeckId: request.targetDeckId,
        configs: request.configs.map(serializeDeckConfig),
        removedConfigIds: request.removedConfigIds,
        mode: request.mode,
        cardStateCustomizer: request.cardStateCustomizer,
        newCardsIgnoreReviewLimit: request.newCardsIgnoreReviewLimit,
        applyAllParentLimits: request.applyAllParentLimits,
        fsrs: request.fsrs,
        fsrsReschedule: request.fsrsReschedule,
        fsrsHealthCheck: request.fsrsHealthCheck,
    };
    const limits = limitsToPayload(request.limits);
    if (Object.keys(limits).length > 0) payload.limits = limits;
    await anki.rpc("DeckConfigService", "UpdateDeckConfigs", payload);
}


/* ==========================================================================
 * FSRS optimization, simulation and helpers (SchedulerService)
 * ========================================================================== */

export interface ComputeFsrsParamsRequest {
    search: string;
    currentParams: number[];
    ignoreRevlogsBeforeMs: number;
    numOfRelearningSteps: number;
    healthCheck: boolean;
}

export interface ComputeFsrsParamsResponse {
    params: number[];
    fsrsItems: number;
    /** Present only when a health check was requested and could be evaluated. */
    healthCheckPassed?: boolean;
}

/**
 * Optimize FSRS weights from review history (SchedulerService.ComputeFsrsParams).
 * Runs synchronously in the core worker; the UI shows a busy state while it runs.
 */
export async function computeFsrsParams(request: ComputeFsrsParamsRequest): Promise<ComputeFsrsParamsResponse> {
    await ensureCore();
    const raw = await anki.rpc<Record<string, unknown>>("SchedulerService", "ComputeFsrsParams", {
        search: request.search,
        currentParams: request.currentParams,
        ignoreRevlogsBeforeMs: request.ignoreRevlogsBeforeMs,
        numOfRelearningSteps: request.numOfRelearningSteps,
        healthCheck: request.healthCheck,
    });
    const params = numberArray(raw.params);
    const fsrsItems = typeof raw.fsrsItems === "number" ? raw.fsrsItems : 0;
    const healthCheckPassed = typeof raw.healthCheckPassed === "boolean" ? raw.healthCheckPassed : undefined;
    return { params, fsrsItems, healthCheckPassed };
}

export interface SimulateFsrsRequest {
    params: number[];
    desiredRetention: number;
    deckSize: number;
    daysToSimulate: number;
    newLimit: number;
    reviewLimit: number;
    maxInterval: number;
    search: string;
    newCardsIgnoreReviewLimit: boolean;
    easyDaysPercentages: number[];
    reviewOrder: string;
    suspendAfterLapseCount?: number;
    historicalRetention: number;
    learningStepCount: number;
    relearningStepCount: number;
}

export interface SimulateFsrsReviewResponse {
    accumulatedKnowledgeAcquisition: number[];
    dailyReviewCount: number[];
    dailyNewCount: number[];
    dailyTimeCost: number[];
}

export interface SimulateFsrsWorkloadResponse {
    cost: Record<string, number>;
    memorized: Record<string, number>;
    reviewCount: Record<string, number>;
    reviewlessEndMemorized: number;
}

function simulatePayload(request: SimulateFsrsRequest): Record<string, unknown> {
    const payload: Record<string, unknown> = {
        params: request.params,
        desiredRetention: request.desiredRetention,
        deckSize: Math.max(0, Math.round(request.deckSize)),
        daysToSimulate: Math.max(1, Math.round(request.daysToSimulate)),
        newLimit: Math.max(0, Math.round(request.newLimit)),
        reviewLimit: Math.max(0, Math.round(request.reviewLimit)),
        maxInterval: Math.max(1, Math.round(request.maxInterval)),
        search: request.search,
        newCardsIgnoreReviewLimit: request.newCardsIgnoreReviewLimit,
        easyDaysPercentages: request.easyDaysPercentages,
        reviewOrder: request.reviewOrder,
        historicalRetention: request.historicalRetention,
        learningStepCount: Math.max(0, Math.round(request.learningStepCount)),
        relearningStepCount: Math.max(0, Math.round(request.relearningStepCount)),
    };
    if (typeof request.suspendAfterLapseCount === "number") {
        payload.suspendAfterLapseCount = Math.max(0, Math.round(request.suspendAfterLapseCount));
    }
    return payload;
}

function numberArray(value: unknown): number[] {
    return Array.isArray(value) ? value.map((v) => Number(v)).filter((v) => Number.isFinite(v)) : [];
}

function numberMap(value: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (isRecord(value)) {
        for (const [key, v] of Object.entries(value)) {
            const n = Number(v);
            if (Number.isFinite(n)) out[key] = n;
        }
    }
    return out;
}

/** Simulate daily reviews/new cards/time/memory over the given horizon. */
export async function simulateFsrsReview(request: SimulateFsrsRequest): Promise<SimulateFsrsReviewResponse> {
    await ensureCore();
    const raw = await anki.rpc<Record<string, unknown>>("SchedulerService", "SimulateFsrsReview", simulatePayload(request));
    return {
        accumulatedKnowledgeAcquisition: numberArray(raw.accumulatedKnowledgeAcquisition),
        dailyReviewCount: numberArray(raw.dailyReviewCount),
        dailyNewCount: numberArray(raw.dailyNewCount),
        dailyTimeCost: numberArray(raw.dailyTimeCost),
    };
}

/** Compare workload across desired-retention values 70..99%. */
export async function simulateFsrsWorkload(request: SimulateFsrsRequest): Promise<SimulateFsrsWorkloadResponse> {
    await ensureCore();
    const raw = await anki.rpc<Record<string, unknown>>("SchedulerService", "SimulateFsrsWorkload", simulatePayload(request));
    return {
        cost: numberMap(raw.cost),
        memorized: numberMap(raw.memorized),
        reviewCount: numberMap(raw.reviewCount),
        reviewlessEndMemorized: typeof raw.reviewlessEndMemorized === "number" ? raw.reviewlessEndMemorized : 0,
    };
}

/** Compute the retention that maximizes knowledge per unit time (70-95%). */
export async function computeOptimalRetention(request: SimulateFsrsRequest): Promise<number> {
    await ensureCore();
    const raw = await anki.rpc<Record<string, unknown>>("SchedulerService", "ComputeOptimalRetention", simulatePayload(request));
    return typeof raw.optimalRetention === "number" ? raw.optimalRetention : 0;
}

export interface IgnoredBeforeCount {
    included: number;
    total: number;
}

/** Number of cards/reviews included when ignoring revlogs before a date. */
export async function getIgnoredBeforeCount(ignoreRevlogsBeforeDate: string, search: string): Promise<IgnoredBeforeCount> {
    await ensureCore();
    const raw = await anki.rpc<Record<string, unknown>>("DeckConfigService", "GetIgnoredBeforeCount", {
        ignoreRevlogsBeforeDate,
        search,
    });
    return {
        included: typeof raw.included === "number" ? raw.included : 0,
        total: typeof raw.total === "number" ? raw.total : 0,
    };
}

const BACKSLASH = String.fromCharCode(92);

/** Escape a preset name for use inside an Anki search string. */
export interface EvaluateFsrsParamsResponse {
    logLoss: number;
    rmseBins: number;
}

/** SchedulerService.EvaluateParamsLegacy — legacy "Evaluate" button (log loss / RMSE). */
export async function evaluateFsrsParams(request: {
    params: number[];
    search: string;
    ignoreRevlogsBeforeMs: number;
}): Promise<EvaluateFsrsParamsResponse> {
    await ensureCore();
    const raw = (await anki.rpc("SchedulerService", "EvaluateParamsLegacy", {
        params: request.params,
        search: request.search,
        ignoreRevlogsBeforeMs: request.ignoreRevlogsBeforeMs,
    })) as { logLoss?: number; rmseBins?: number };
    return { logLoss: numOr(raw?.logLoss, 0), rmseBins: numOr(raw?.rmseBins, 0) };
}

export function escapeSearchText(text: string): string {
    return text.split(BACKSLASH).join(BACKSLASH + BACKSLASH).split('"').join(BACKSLASH + '"');
}

/** Default search used by FSRS optimization/simulation for the given preset. */
export function presetSearch(presetName: string): string {
    return "preset:\"" + escapeSearchText(presetName) + "\" -is:suspended";
}

/** Convert a YYYY-MM-DD date input to a local-midnight millisecond timestamp (0 if unset/invalid). */
export function ignoreDateToMs(date: string): number {
    const parts = date.trim().split("-");
    if (parts.length !== 3) return 0;
    const year = parts[0]!;
    const month = parts[1]!;
    const day = parts[2]!;
    if (year.length !== 4 || month.length !== 2 || day.length !== 2) return 0;
    if (![year, month, day].every((part) => /^[0-9]+$/.test(part))) return 0;
    const ms = new Date(Number(year), Number(month) - 1, Number(day)).getTime();
    return Number.isFinite(ms) ? ms : 0;
}

/** Effective FSRS parameter list: preset overrides, falling back to the collection defaults. */
export function effectiveFsrsParams(config: DeckConfigInner, defaults: number[]): number[] {
    if (config.fsrsParams_6 && config.fsrsParams_6.length > 0) return config.fsrsParams_6;
    if (config.fsrsParams_5 && config.fsrsParams_5.length > 0) return config.fsrsParams_5;
    if (config.fsrsParams_4 && config.fsrsParams_4.length > 0) return config.fsrsParams_4;
    return defaults;
}

/** Number of relearning steps that fit within one day (minutes), as used by FSRS training. */
export function relearningStepsInDay(steps: number[]): number {
    let count = 0;
    let accumulated = 0;
    for (const step of steps) {
        accumulated += step;
        if (accumulated >= 1440) break;
        count += 1;
    }
    return count;
}

/* ==========================================================================
 * Steps ("1m 10m") helpers (mirrors core/ts/routes/deck-options/steps.ts)
 * ========================================================================== */

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

export function stepToMinutes(step: number): number {
    return step;
}

/** Parse Anki's step list syntax into minutes; unknown suffixes default to minutes. */
export function stringToSteps(text: string): number[] {
    const result: number[] = [];
    for (const token of text.trim().split(/\s+/)) {
        if (!token) continue;
        const match = token.match(/^(\d+(?:\.\d+)?)([a-zA-Z]*)$/);
        if (!match) continue;
        const amount = Number(match[1]);
        if (!Number.isFinite(amount)) continue;
        const suffix = (match[2] ?? "").toLowerCase();
        const unit = suffix === "s" || suffix === "h" || suffix === "d" ? suffix : "m";
        const minutes = (amount * UNIT_SECONDS[unit]!) / 60;
        const capped = Math.min(minutes, (2 ** 31) / 60);
        if (capped > 0) result.push(Math.round(capped * 1000) / 1000);
    }
    return result;
}

/** Format minutes using the natural unit (s/m/h/d), like the official editor. */
export function stepsToString(steps: number[] | null | undefined): string {
    if (!steps || steps.length === 0) return "";
    return steps
        .map((minutes) => {
            const secs = minutes * 60;
            if (!Number.isFinite(secs) || secs <= 0) return "";
            if (secs < 60) return `${Math.round(secs)}s`;
            if (secs < 3600) return `${Math.round(secs / 60)}m`;
            if (secs < 86400) return `${Math.round(secs / 3600)}h`;
            return `${Math.round(secs / 86400)}d`;
        })
        .filter(Boolean)
        .join(" ");
}

/* ==========================================================================
 * Preferences (ConfigService)
 * ========================================================================== */

export interface SchedulingPreferences {
    rollover: number;
    learnAheadSecs: number;
    newReviewMix: "DISTRIBUTE" | "REVIEWS_FIRST" | "NEW_FIRST" | string;
    newTimezone: boolean;
    dayLearnFirst: boolean;
}

export interface ReviewingPreferences {
    hideAudioPlayButtons: boolean;
    interruptAudioWhenAnswering: boolean;
    showRemainingDueCounts: boolean;
    showIntervalsOnButtons: boolean;
    timeLimitSecs: number;
    loadBalancerEnabled: boolean;
    fsrsShortTermWithStepsEnabled: boolean;
}

export interface EditingPreferences {
    addingDefaultsToCurrentDeck: boolean;
    pasteImagesAsPng: boolean;
    pasteStripsFormatting: boolean;
    defaultSearchText: string;
    ignoreAccentsInSearch: boolean;
    renderLatex: boolean;
}

export interface BackupPreferences {
    daily: number;
    weekly: number;
    monthly: number;
    minimumIntervalMins: number;
}

export interface Preferences {
    scheduling: SchedulingPreferences;
    reviewing: ReviewingPreferences;
    editing: EditingPreferences;
    backups: BackupPreferences;
}

export const DEFAULT_PREFERENCES: Preferences = {
    scheduling: {
        rollover: 4,
        learnAheadSecs: 1200,
        newReviewMix: "DISTRIBUTE",
        newTimezone: false,
        dayLearnFirst: false,
    },
    reviewing: {
        hideAudioPlayButtons: false,
        interruptAudioWhenAnswering: true,
        showRemainingDueCounts: true,
        showIntervalsOnButtons: true,
        timeLimitSecs: 0,
        loadBalancerEnabled: true,
        fsrsShortTermWithStepsEnabled: false,
    },
    editing: {
        addingDefaultsToCurrentDeck: true,
        pasteImagesAsPng: false,
        pasteStripsFormatting: false,
        defaultSearchText: "",
        ignoreAccentsInSearch: false,
        renderLatex: false,
    },
    backups: {
        daily: 12,
        weekly: 10,
        monthly: 9,
        minimumIntervalMins: 30,
    },
};

function numOr(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function boolOr(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

function strOr(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

/** Merge a decoded Preferences message with official defaults. */
export function normalizePreferences(raw: unknown): Preferences {
    const record = isRecord(raw) ? raw : {};
    const sched = isRecord(record.scheduling) ? record.scheduling : {};
    const rev = isRecord(record.reviewing) ? record.reviewing : {};
    const edit = isRecord(record.editing) ? record.editing : {};
    const back = isRecord(record.backups) ? record.backups : {};
    const d = DEFAULT_PREFERENCES;
    return {
        scheduling: {
            rollover: Math.min(23, Math.max(0, Math.round(numOr(sched.rollover, d.scheduling.rollover)))),
            learnAheadSecs: Math.max(0, Math.round(numOr(sched.learnAheadSecs, d.scheduling.learnAheadSecs))),
            newReviewMix: strOr(sched.newReviewMix, d.scheduling.newReviewMix),
            newTimezone: boolOr(sched.newTimezone, d.scheduling.newTimezone),
            dayLearnFirst: boolOr(sched.dayLearnFirst, d.scheduling.dayLearnFirst),
        },
        reviewing: {
            hideAudioPlayButtons: boolOr(rev.hideAudioPlayButtons, d.reviewing.hideAudioPlayButtons),
            interruptAudioWhenAnswering: boolOr(rev.interruptAudioWhenAnswering, d.reviewing.interruptAudioWhenAnswering),
            showRemainingDueCounts: boolOr(rev.showRemainingDueCounts, d.reviewing.showRemainingDueCounts),
            showIntervalsOnButtons: boolOr(rev.showIntervalsOnButtons, d.reviewing.showIntervalsOnButtons),
            timeLimitSecs: Math.max(0, Math.round(numOr(rev.timeLimitSecs, d.reviewing.timeLimitSecs))),
            loadBalancerEnabled: boolOr(rev.loadBalancerEnabled, d.reviewing.loadBalancerEnabled),
            fsrsShortTermWithStepsEnabled: boolOr(rev.fsrsShortTermWithStepsEnabled, d.reviewing.fsrsShortTermWithStepsEnabled),
        },
        editing: {
            addingDefaultsToCurrentDeck: boolOr(edit.addingDefaultsToCurrentDeck, d.editing.addingDefaultsToCurrentDeck),
            pasteImagesAsPng: boolOr(edit.pasteImagesAsPng, d.editing.pasteImagesAsPng),
            pasteStripsFormatting: boolOr(edit.pasteStripsFormatting, d.editing.pasteStripsFormatting),
            defaultSearchText: strOr(edit.defaultSearchText, d.editing.defaultSearchText),
            ignoreAccentsInSearch: boolOr(edit.ignoreAccentsInSearch, d.editing.ignoreAccentsInSearch),
            renderLatex: boolOr(edit.renderLatex, d.editing.renderLatex),
        },
        backups: {
            daily: Math.max(0, Math.round(numOr(back.daily, d.backups.daily))),
            weekly: Math.max(0, Math.round(numOr(back.weekly, d.backups.weekly))),
            monthly: Math.max(0, Math.round(numOr(back.monthly, d.backups.monthly))),
            minimumIntervalMins: Math.max(0, Math.round(numOr(back.minimumIntervalMins, d.backups.minimumIntervalMins))),
        },
    };
}

export async function getPreferences(): Promise<Preferences> {
    await ensureCore();
    const raw = await anki.rpc<Preferences>("ConfigService", "GetPreferences", {});
    return normalizePreferences(raw);
}

export async function savePreferences(preferences: Preferences): Promise<void> {
    await ensureCore();
    const payload = normalizePreferences(preferences);
    await anki.rpc("ConfigService", "SetPreferences", payload);
}

/* ==========================================================================
 * Profiles (client profile lifecycle)
 * ========================================================================== */

export function getCurrentProfileId(): string | null {
    try {
        return anki.getState().profileId ?? null;
    } catch {
        return null;
    }
}

export async function listProfiles(): Promise<ProfileInfo[]> {
    await ensureCore();
    const profiles = await anki.listProfiles();
    return [...profiles].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name, "zh-CN"));
}

export async function createProfile(name: string): Promise<ProfileInfo> {
    await ensureCore();
    return await anki.createProfile(name.trim());
}

export async function deleteProfile(id: string): Promise<void> {
    await ensureCore();
    await anki.deleteProfile(id);
}

export async function openProfile(id: string): Promise<ProfileInfo> {
    await ensureCore();
    return await anki.openProfile(id);
}

/* ==========================================================================
 * About / version
 * ========================================================================== */

/** Returns the running Anki core version string (e.g. "25.06 (dev)"), or null. */
export async function getCoreVersion(): Promise<string | null> {
    try {
        const info = await anki.init();
        return typeof info?.version === "string" && info.version ? info.version : null;
    } catch {
        return null;
    }
}

/** Convert any thrown error into a user-facing message. */
export function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string" && err) return err;
    if (isRecord(err)) {
        if (typeof err.message === "string" && err.message) return err.message;
        if (typeof err.kind === "string" && err.kind) return err.kind;
    }
    return String(err ?? "未知错误");
}
