/**
 * Data adapter for the study screens (deck overview + reviewer).
 *
 * Every call goes through the shared Anki core client (src/core/index.ts),
 * which exposes anki.rpc(service, method, request) exchanging plain camelCase
 * JS objects. Field names follow the protobuf definitions under
 * core/proto/anki/*.proto as decoded by protobufjs (enums as names, longs as
 * numbers, oneofs as their active field).
 *
 * This module is React-free so it can be unit-tested / reused by the shell
 * (e.g. wiring the Edit > Undo / Redo menu items to undo() / redo()).
 */
import { anki } from "../../core/index";

/* ==========================================================================
 * Proto-shaped types
 * ========================================================================== */

export type Rating = "AGAIN" | "HARD" | "GOOD" | "EASY";
export const RATINGS: readonly Rating[] = ["AGAIN", "HARD", "GOOD", "EASY"];
export type QueueKind = "NEW" | "LEARNING" | "REVIEW";
export type BuryMode = "SUSPEND" | "BURY_SCHED" | "BURY_USER";
export type UnburyMode = "ALL" | "SCHED_ONLY" | "USER_ONLY";

export interface FsrsMemoryState {
    stability: number;
    difficulty: number;
}

export interface LearningState {
    remainingSteps?: number;
    scheduledSecs?: number;
    elapsedSecs?: number;
    memoryState?: FsrsMemoryState;
}

export interface ReviewState {
    scheduledDays?: number;
    elapsedDays?: number;
    easeFactor?: number;
    lapses?: number;
    leeched?: boolean;
    memoryState?: FsrsMemoryState;
}

export interface NormalState {
    new?: { position?: number };
    learning?: LearningState;
    review?: ReviewState;
    relearning?: { review?: ReviewState; learning?: LearningState };
}

export interface FilteredState {
    preview?: { scheduledSecs?: number; finished?: boolean };
    rescheduling?: { originalState?: SchedulingState };
}

export interface SchedulingState {
    normal?: NormalState;
    filtered?: FilteredState;
    customData?: string;
    [key: string]: unknown;
}

export interface SchedulingStates {
    current: SchedulingState;
    again: SchedulingState;
    hard: SchedulingState;
    good: SchedulingState;
    easy: SchedulingState;
}

export interface SchedulingContext {
    deckName?: string;
    seed?: number;
    decay?: number;
    desiredRetention?: number;
}

export interface Card {
    id: number;
    noteId: number;
    deckId: number;
    templateIdx: number;
    mtimeSecs?: number;
    usn?: number;
    ctype?: number;
    /** Internal Anki queue: -3 user buried, -2 sched buried, -1 suspended, 0 new, 1 learn, 2 review, 3 day-learn, 4 preview. */
    queue: number;
    due: number;
    interval: number;
    easeFactor: number;
    reps: number;
    lapses: number;
    remainingSteps: number;
    originalDue?: number;
    originalDeckId?: number;
    /** Bit field; the user flag is flags & 7 (0 = none, 1-7 = flag colours). */
    flags: number;
    originalPosition?: number;
    memoryState?: FsrsMemoryState;
    desiredRetention?: number;
    decay?: number;
    lastReviewTimeSecs?: number;
    customData: string;
    [key: string]: unknown;
}

export interface QueuedCard {
    card: Card;
    queue: QueueKind | string;
    states: SchedulingStates;
    context?: SchedulingContext;
}

export interface QueuedCards {
    cards: QueuedCard[];
    newCount: number;
    learningCount: number;
    reviewCount: number;
}

export interface RenderedReplacement {
    fieldName?: string;
    currentText?: string;
    filters?: string[];
}

export interface RenderedNode {
    text?: string;
    replacement?: RenderedReplacement;
}

export interface RenderCardResponse {
    questionNodes: RenderedNode[];
    answerNodes: RenderedNode[];
    css: string;
    latexSvg?: boolean;
    isEmpty?: boolean;
}

export interface DeckCommon {
    studyCollapsed?: boolean;
    browserCollapsed?: boolean;
    lastDayStudied?: number;
    newStudied?: number;
    reviewStudied?: number;
    millisecondsStudied?: number;
    learningStudied?: number;
}

export interface DeckNormal {
    configId?: number;
    extendNew?: number;
    extendReview?: number;
    description?: string;
    markdownDescription?: boolean;
    reviewLimit?: number;
    newLimit?: number;
    reviewLimitToday?: { limit?: number; today?: number };
    newLimitToday?: { limit?: number; today?: number };
    desiredRetention?: number;
}

export interface Deck {
    id: number;
    name: string;
    mtimeSecs?: number;
    usn?: number;
    common?: DeckCommon;
    normal?: DeckNormal;
    filtered?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface DeckTreeNode {
    deckId: number;
    name: string;
    level?: number;
    collapsed?: boolean;
    reviewCount: number;
    learnCount: number;
    newCount: number;
    intradayLearning?: number;
    interdayLearningUncapped?: number;
    newUncapped?: number;
    reviewUncapped?: number;
    totalInDeck?: number;
    totalIncludingChildren?: number;
    filtered?: boolean;
    children?: DeckTreeNode[];
}

export interface UndoStatus {
    undo: string;
    redo: string;
    lastStep?: number;
}

export interface OpChanges {
    card?: boolean;
    note?: boolean;
    deck?: boolean;
    tag?: boolean;
    notetype?: boolean;
    config?: boolean;
    deckConfig?: boolean;
    mtime?: boolean;
    browserTable?: boolean;
    browserSidebar?: boolean;
    noteText?: boolean;
    studyQueues?: boolean;
}

export interface OpChangesAfterUndo {
    changes?: OpChanges;
    operation?: string;
    revertedToTimestamp?: number;
    newStatus?: UndoStatus;
    counter?: number;
}

export interface CongratsInfo {
    learnRemaining: number;
    secsUntilNextLearn: number;
    reviewRemaining: boolean;
    newRemaining: boolean;
    haveSchedBuried: boolean;
    haveUserBuried: boolean;
    isFilteredDeck: boolean;
    bridgeCommandsSupported: boolean;
    deckDescription: string;
}

export interface Counts {
    new: number;
    learning: number;
    review: number;
}

export interface Note {
    id: number;
    guid?: string;
    notetypeId: number;
    mtimeSecs?: number;
    usn?: number;
    tags: string[];
    fields: string[];
    [key: string]: unknown;
}

export interface CardStatsResponse {
    revlog?: StatsRevlogEntry[];
    cardId: number;
    noteId: number;
    deck: string;
    added: number;
    firstReview?: number;
    latestReview?: number;
    dueDate?: number;
    duePosition?: number;
    interval: number;
    ease: number;
    reviews: number;
    lapses: number;
    averageSecs: number;
    totalSecs: number;
    cardType: string;
    notetype: string;
    memoryState?: FsrsMemoryState;
    fsrsRetrievability?: number;
    customData: string;
    preset: string;
    originalDeck?: string;
    desiredRetention?: number;
    fsrsParams?: number[];
    fsrsEnabled?: boolean;
}

export interface StatsRevlogEntry {
    time: number;
    reviewKind?: string;
    buttonChosen?: number;
    interval?: number;
    ease?: number;
    takenSecs?: number;
    lastInterval?: number;
}

/* ==========================================================================
 * Small helpers
 * ========================================================================== */

export function nowSecs(): number {
    return Math.floor(Date.now() / 1000);
}

export function errorMessage(err: unknown): string {
    if (err instanceof Error) return err.message;
    if (typeof err === "string") return err;
    try {
        return JSON.stringify(err);
    } catch {
        return String(err);
    }
}

export function userFlag(card: Pick<Card, "flags"> | null | undefined): number {
    const flags = Number(card?.flags ?? 0) & 7;
    return flags >= 0 && flags <= 7 ? flags : 0;
}

export function isFilteredDeck(deck: Deck | null | undefined): boolean {
    return !!deck && (deck.filtered != null || deck.normal == null);
}

export function countsFromQueued(queued: QueuedCards): Counts {
    return {
        new: Number(queued.newCount ?? 0),
        learning: Number(queued.learningCount ?? 0),
        review: Number(queued.reviewCount ?? 0),
    };
}

export function countTotal(counts: Counts): number {
    return counts.new + counts.learning + counts.review;
}

export function findDeckNode(root: DeckTreeNode | null | undefined, deckId: number): DeckTreeNode | null {
    if (!root) return null;
    if (Number(root.deckId) === deckId) return root;
    for (const child of root.children ?? []) {
        const hit = findDeckNode(child, deckId);
        if (hit) return hit;
    }
    return null;
}

/* ==========================================================================
 * Decks
 * ========================================================================== */

export async function getDeck(deckId: number): Promise<Deck> {
    return await anki.rpc<Deck>("DecksService", "GetDeck", { did: deckId });
}

export async function getDeckTree(now: number = nowSecs()): Promise<DeckTreeNode> {
    return await anki.rpc<DeckTreeNode>("DecksService", "DeckTree", { now });
}

export async function getCurrentDeck(): Promise<Deck> {
    return await anki.rpc<Deck>("DecksService", "GetCurrentDeck", {});
}

export async function setCurrentDeck(deckId: number): Promise<void> {
    await anki.rpc("DecksService", "SetCurrentDeck", { did: deckId });
}

/** Select the deck if it is not already the collection's current deck. */
export async function ensureCurrentDeck(deckId: number): Promise<void> {
    try {
        const current = await getCurrentDeck();
        if (Number(current?.id) === deckId) return;
    } catch {
        // Ignore: fall through and select the deck explicitly.
    }
    await setCurrentDeck(deckId);
}

export async function updateDeck(deck: Deck): Promise<void> {
    // UpdateDeck(Deck) takes the deck message itself as the request body.
    await anki.rpc("DecksService", "UpdateDeck", deck);
}

export async function rebuildFilteredDeck(deckId: number): Promise<number> {
    const res = await anki.rpc<{ count?: number }>("SchedulerService", "RebuildFilteredDeck", { did: deckId });
    return Number(res?.count ?? 0);
}

export async function emptyFilteredDeck(deckId: number): Promise<void> {
    await anki.rpc("SchedulerService", "EmptyFilteredDeck", { did: deckId });
}

export async function renderMarkdown(markdown: string): Promise<string> {
    const res = await anki.rpc<{ val?: string }>("CardRenderingService", "RenderMarkdown", { markdown, sanitize: true });
    return String(res?.val ?? "");
}

/* ==========================================================================
 * Scheduler / reviewer
 * ========================================================================== */

export async function getQueuedCards(fetchLimit: number = 1): Promise<QueuedCards> {
    return await anki.rpc<QueuedCards>("SchedulerService", "GetQueuedCards", { fetchLimit });
}

export async function describeNextStates(states: SchedulingStates): Promise<string[]> {
    const res = await anki.rpc<{ vals?: string[] }>("SchedulerService", "DescribeNextStates", states);
    return Array.isArray(res?.vals) ? res.vals.map(String) : [];
}

/** Inject the card's custom data into a scheduling state as the frontend is expected to do. */
export function stateWithCustomData(state: SchedulingState, customData: string): SchedulingState {
    if (!customData) return state;
    return { ...state, customData };
}

export interface AnswerCardParams {
    card: Card;
    states: SchedulingStates;
    rating: Rating;
    answeredAtMillis: number;
    millisecondsTaken: number;
}

export async function answerCard({ card, states, rating, answeredAtMillis, millisecondsTaken }: AnswerCardParams): Promise<void> {
    const customData = typeof card.customData === "string" ? card.customData : "";
    const newStateKey = rating.toLowerCase() as Lowercase<Rating>;
    await anki.rpc("SchedulerService", "AnswerCard", {
        cardId: card.id,
        currentState: stateWithCustomData(states.current, customData),
        newState: stateWithCustomData(states[newStateKey], customData),
        rating,
        answeredAtMillis,
        millisecondsTaken: Math.max(0, Math.round(millisecondsTaken)),
    });
}

export interface NotetypeField {
    ord?: number;
    name?: string;
    config?: { fontName?: string; fontSize?: number; [key: string]: unknown };
}

export interface Notetype {
    id: number;
    name: string;
    fields?: NotetypeField[];
    [key: string]: unknown;
}

export async function getNotetype(ntid: number): Promise<Notetype> {
    return await anki.rpc<Notetype>("NotetypesService", "GetNotetype", { ntid: Number(ntid) });
}

/** CardRenderingService.CompareAnswer — returns "<code id=typeans>…</code>". */
export async function compareAnswer(
    expected: string,
    provided: string,
    combining: boolean,
    ignoreCase: boolean,
): Promise<string> {
    const res = await anki.rpc<{ val?: string }>("CardRenderingService", "CompareAnswer", {
        expected,
        provided,
        combining,
        ignoreCase,
    });
    return String(res?.val ?? "");
}

/** CardRenderingService.ExtractClozeForTyping — expected text for {{type:cloze:Field}}. */
export async function extractClozeForTyping(text: string, ordinal: number): Promise<string> {
    const res = await anki.rpc<{ val?: string }>("CardRenderingService", "ExtractClozeForTyping", { text, ordinal });
    return String(res?.val ?? "");
}

export async function renderExistingCard(cardId: number): Promise<RenderCardResponse> {
    return await anki.rpc<RenderCardResponse>("CardRenderingService", "RenderExistingCard", { cardId });
}

export async function getCongratsInfo(): Promise<CongratsInfo> {
    return await anki.rpc<CongratsInfo>("SchedulerService", "CongratsInfo", {});
}

export async function getStudiedToday(): Promise<string> {
    const res = await anki.rpc<{ val?: string }>("SchedulerService", "StudiedToday", {});
    return String(res?.val ?? "");
}

export async function countsForDeckToday(deckId: number): Promise<{ new: number; review: number }> {
    const res = await anki.rpc<{ new?: number; review?: number }>("SchedulerService", "CountsForDeckToday", { did: deckId });
    return { new: Number(res?.new ?? 0), review: Number(res?.review ?? 0) };
}

export async function buryOrSuspend(params: { cardIds?: number[]; noteIds?: number[]; mode: BuryMode }): Promise<number> {
    const res = await anki.rpc<{ count?: number }>("SchedulerService", "BuryOrSuspendCards", {
        cardIds: params.cardIds ?? [],
        noteIds: params.noteIds ?? [],
        mode: params.mode,
    });
    return Number(res?.count ?? 0);
}

export async function unburyDeck(deckId: number, mode: UnburyMode = "ALL"): Promise<void> {
    await anki.rpc("SchedulerService", "UnburyDeck", { deckId, mode });
}

export async function setDueDate(cardIds: number[], days: string, configKey?: string): Promise<void> {
    const req: Record<string, unknown> = { cardIds, days };
    if (configKey) req.configKey = configKey;
    await anki.rpc("SchedulerService", "SetDueDate", req);
}

/** Desktop: default_text = col.get_config_string(Config.String.SET_DUE_REVIEWER). */
export async function getConfigString(key: string): Promise<string> {
    try {
        const res = await anki.rpc<{ val?: string }>("ConfigService", "GetConfigString", { key });
        return String(res?.val ?? "");
    } catch {
        return "";
    }
}

export async function scheduleCardsAsNewDefaults(context: "REVIEWER" | "BROWSER" = "REVIEWER"): Promise<{ restorePosition: boolean; resetCounts: boolean }> {
    const res = await anki.rpc<{ restorePosition?: boolean; resetCounts?: boolean }>("SchedulerService", "ScheduleCardsAsNewDefaults", { context });
    return { restorePosition: !!res?.restorePosition, resetCounts: !!res?.resetCounts };
}

export async function scheduleCardsAsNew(cardIds: number[], opts: { restorePosition?: boolean; resetCounts?: boolean } = {}): Promise<void> {
    await anki.rpc("SchedulerService", "ScheduleCardsAsNew", {
        cardIds,
        restorePosition: !!opts.restorePosition,
        resetCounts: !!opts.resetCounts,
        context: "REVIEWER",
    });
}

/* ==========================================================================
 * Cards / notes / undo / stats
 * ========================================================================== */

export async function getCard(cardId: number): Promise<Card> {
    return await anki.rpc<Card>("CardsService", "GetCard", { cid: cardId });
}

export async function setCardFlag(cardIds: number[], flag: number): Promise<void> {
    await anki.rpc("CardsService", "SetFlag", { cardIds, flag: Math.max(0, Math.min(7, Math.trunc(flag))) });
}

export async function removeCards(cardIds: number[]): Promise<number> {
    const res = await anki.rpc<{ count?: number }>("CardsService", "RemoveCards", { cardIds });
    return Number(res?.count ?? 0);
}

export async function getNote(noteId: number): Promise<Note> {
    return await anki.rpc<Note>("NotesService", "GetNote", { nid: noteId });
}

export async function newNote(notetypeId: number): Promise<Note> {
    return await anki.rpc<Note>("NotesService", "NewNote", { ntid: notetypeId });
}

export async function addNote(note: Note, deckId: number): Promise<number> {
    const res = await anki.rpc<{ noteId?: number }>("NotesService", "AddNote", { note, deckId });
    return Number(res?.noteId ?? 0);
}

export async function removeNote(noteId: number): Promise<number> {
    const res = await anki.rpc<{ count?: number }>("NotesService", "RemoveNotes", { noteIds: [noteId], cardIds: [] });
    return Number(res?.count ?? 0);
}

export async function addNoteTags(noteId: number, tags: string): Promise<void> {
    await anki.rpc("TagsService", "AddNoteTags", { noteIds: [noteId], tags });
}

export async function removeNoteTags(noteId: number, tags: string): Promise<void> {
    await anki.rpc("TagsService", "RemoveNoteTags", { noteIds: [noteId], tags });
}

export async function getUndoStatus(): Promise<UndoStatus> {
    const res = await anki.rpc<Partial<UndoStatus>>("CollectionService", "GetUndoStatus", {});
    return { undo: String(res?.undo ?? ""), redo: String(res?.redo ?? ""), lastStep: Number(res?.lastStep ?? 0) };
}

export async function undo(): Promise<OpChangesAfterUndo> {
    return await anki.rpc<OpChangesAfterUndo>("CollectionService", "Undo", {});
}

export async function redo(): Promise<OpChangesAfterUndo> {
    return await anki.rpc<OpChangesAfterUndo>("CollectionService", "Redo", {});
}

export async function getCardStats(cardId: number): Promise<CardStatsResponse> {
    return await anki.rpc<CardStatsResponse>("StatsService", "CardStats", { cid: cardId });
}

/* ==========================================================================
 * Overview snapshot
 * ========================================================================== */

/* ==========================================================================
 * Deck configuration (auto advance / screen timer / audio playback)
 * ========================================================================== */

export type QuestionAction = "SHOW_ANSWER" | "SHOW_REMINDER";
export type AnswerAction = "BURY_CARD" | "ANSWER_AGAIN" | "ANSWER_GOOD" | "ANSWER_HARD" | "SHOW_REMINDER";

/** Normalised subset of DeckConfig.Config used by the reviewer. */
export interface AutoAdvanceSettings {
    /** 自动显示答案前等待秒数 (seconds_to_show_question). */
    secondsToShowQuestion: number;
    /** 显示答案后自动操作前等待秒数 (seconds_to_show_answer). */
    secondsToShowAnswer: number;
    /** 问题面操作 (question_action). */
    questionAction: QuestionAction;
    /** 答案面操作 (answer_action). */
    answerAction: AnswerAction;
    /** 等待音频播放完毕 (wait_for_audio). */
    waitForAudio: boolean;
    /** 显示屏幕计时器 (show_timer). */
    showTimer: boolean;
    /** 显示答案后停止屏幕计时器 (stop_timer_on_answer). */
    stopTimerOnAnswer: boolean;
    /** 回答时间记录上限（秒） (cap_answer_time_to_secs). */
    capAnswerTimeToSecs: number;
    /** 不自动播放音频 (disable_autoplay). */
    disableAutoplay: boolean;
    /** 重播答案时不重复问题音频（skip_question_when_replaying_answer；桌面 replayq 的反面）. */
    skipQuestionWhenReplayingAnswer: boolean;
}

export interface DeckConfigConfig {
    secondsToShowQuestion?: number;
    secondsToShowAnswer?: number;
    questionAction?: string;
    answerAction?: string;
    waitForAudio?: boolean;
    showTimer?: boolean;
    stopTimerOnAnswer?: boolean;
    capAnswerTimeToSecs?: number;
    disableAutoplay?: boolean;
    skipQuestionWhenReplayingAnswer?: boolean;
    [key: string]: unknown;
}

export interface DeckConfig {
    id: number;
    name?: string;
    mtimeSecs?: number;
    usn?: number;
    config?: DeckConfigConfig;
}

/** Mirrors rslib's DEFAULT_DECK_CONFIG_INNER for the fields used here. */
export const DEFAULT_AUTO_ADVANCE: AutoAdvanceSettings = {
    secondsToShowQuestion: 0,
    secondsToShowAnswer: 0,
    questionAction: "SHOW_ANSWER",
    answerAction: "BURY_CARD",
    waitForAudio: true,
    showTimer: false,
    stopTimerOnAnswer: false,
    capAnswerTimeToSecs: 60,
    disableAutoplay: false,
    skipQuestionWhenReplayingAnswer: false,
};

function normalizeQuestionAction(raw: unknown): QuestionAction {
    return String(raw ?? "").endsWith("SHOW_REMINDER") ? "SHOW_REMINDER" : "SHOW_ANSWER";
}

function normalizeAnswerAction(raw: unknown): AnswerAction {
    const name = String(raw ?? "");
    if (name.endsWith("ANSWER_AGAIN")) return "ANSWER_AGAIN";
    if (name.endsWith("ANSWER_GOOD")) return "ANSWER_GOOD";
    if (name.endsWith("ANSWER_HARD")) return "ANSWER_HARD";
    if (name.endsWith("SHOW_REMINDER")) return "SHOW_REMINDER";
    return "BURY_CARD";
}

export function normalizeAutoAdvanceSettings(raw: DeckConfigConfig | null | undefined): AutoAdvanceSettings {
    const cfg = raw ?? {};
    const num = (value: unknown, fallback: number): number => {
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    };
    return {
        secondsToShowQuestion: Math.max(0, num(cfg.secondsToShowQuestion, 0)),
        secondsToShowAnswer: Math.max(0, num(cfg.secondsToShowAnswer, 0)),
        questionAction: normalizeQuestionAction(cfg.questionAction),
        answerAction: normalizeAnswerAction(cfg.answerAction),
        waitForAudio: cfg.waitForAudio === undefined ? DEFAULT_AUTO_ADVANCE.waitForAudio : !!cfg.waitForAudio,
        showTimer: !!cfg.showTimer,
        stopTimerOnAnswer: !!cfg.stopTimerOnAnswer,
        capAnswerTimeToSecs: Math.max(0, num(cfg.capAnswerTimeToSecs, DEFAULT_AUTO_ADVANCE.capAnswerTimeToSecs)),
        disableAutoplay: !!cfg.disableAutoplay,
        skipQuestionWhenReplayingAnswer: !!cfg.skipQuestionWhenReplayingAnswer,
    };
}

/** ConfigService.GetPreferences().scheduling.rollover (hour of day; null when unavailable). */
export async function getRolloverHour(): Promise<number | null> {
    try {
        const res = await anki.rpc<{ scheduling?: { rollover?: number } }>("ConfigService", "GetPreferences", {});
        const value = res?.scheduling?.rollover;
        return typeof value === "number" && Number.isFinite(value) ? value : null;
    } catch {
        return null;
    }
}

/** DeckConfigService.GetDeckConfig(DeckConfigId{dcid}) — raw preset. */
export async function getDeckConfig(dcid: number): Promise<DeckConfig> {
    return anki.rpc<DeckConfig>("DeckConfigService", "GetDeckConfig", { dcid });
}

/**
 * Mirrors `col.decks.config_dict_for_deck_id(deck_id)`: resolve the deck's
 * `normal.configId` (default 1 for filtered/unknown decks) and load that preset.
 * Never throws — falls back to rslib's defaults (auto advance off).
 */
export async function getAutoAdvanceSettings(deckId: number): Promise<AutoAdvanceSettings> {
    let configId = 1;
    try {
        const deck = await getDeck(deckId);
        const id = Number(deck.normal?.configId ?? 0);
        if (Number.isFinite(id) && id > 0) configId = id;
    } catch (err) {
        console.warn("[study] GetDeck (preset lookup) failed", err);
    }
    try {
        const cfg = await getDeckConfig(configId);
        return normalizeAutoAdvanceSettings(cfg?.config);
    } catch (err) {
        if (configId !== 1) {
            try {
                const cfg = await getDeckConfig(1);
                return normalizeAutoAdvanceSettings(cfg?.config);
            } catch (fallbackErr) {
                console.warn("[study] GetDeckConfig failed", fallbackErr);
            }
        } else {
            console.warn("[study] GetDeckConfig failed", err);
        }
    }
    return DEFAULT_AUTO_ADVANCE;
}

export interface OverviewData {
    deckId: number;
    deck: Deck;
    deckName: string;
    filtered: boolean;
    /** Raw description (markdown source when markdownDescription is set). */
    description: string;
    markdownDescription: boolean;
    /** Description rendered to HTML (markdown rendered via the core, or raw HTML). */
    descriptionHtml: string;
    counts: Counts;
    /** Cards hidden from the due counts because they are buried. */
    buried: Counts;
    hasBuried: boolean;
    /** True when at least one card can be studied right now (desktop `_is_finished()` is `!hasQueuedCard`). */
    hasQueuedCard: boolean;
    /** SchedulerService.StudiedToday ("今天在 … 内学习了 … 张卡片") for the congrats page. */
    studiedToday: string;
    queued: QueuedCards | null;
    congrats: CongratsInfo | null;
}

function emptyCounts(): Counts {
    return { new: 0, learning: 0, review: 0 };
}

function normalizeDescriptionHtml(raw: string, markdown: boolean, renderedMarkdown: string | null): string {
    if (!raw) return "";
    if (markdown) {
        if (renderedMarkdown != null) return renderedMarkdown;
        return escapeHtml(raw).replace(/\n/g, "<br>");
    }
    return raw;
}

export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * Loads everything the overview screen displays: deck name/description, the
 * due counts (from the live queue, with buried-card deltas from the deck tree)
 * and the buried flags used by the 取消搁置 button.
 */
export async function loadOverviewData(deckId: number): Promise<OverviewData> {
    // The queue RPCs operate on the collection's current deck.
    try {
        await ensureCurrentDeck(deckId);
    } catch (err) {
        // Non-fatal: GetDeck/DeckTree still work; the counts fall back to the tree.
        console.warn("[study] SetCurrentDeck failed", err);
    }

    const [deckRes, treeRes, queuedRes, congratsRes, studiedRes] = await Promise.allSettled([
        getDeck(deckId),
        getDeckTree(nowSecs()),
        // fetchLimit 1: the counts are the same as with 0, and cards tells us
        // whether a card is available right now (desktop `_is_finished`).
        getQueuedCards(1),
        getCongratsInfo(),
        getStudiedToday(),
    ]);

    if (deckRes.status === "rejected") throw deckRes.reason;
    // A failing queue must not be mistaken for an empty queue: otherwise the
    // overview shows the congratulations page ("already finished") whenever
    // e.g. FSRS parameters are rejected by the scheduler.
    if (queuedRes.status === "rejected") throw queuedRes.reason;
    const deck = deckRes.value;
    const tree = treeRes.status === "fulfilled" ? treeRes.value : null;
    const queued = queuedRes.status === "fulfilled" ? queuedRes.value : null;
    const congrats = congratsRes.status === "fulfilled" ? congratsRes.value : null;
    const studiedToday = studiedRes.status === "fulfilled" ? studiedRes.value : "";
    const node = findDeckNode(tree, deckId);

    const nodeCounts: Counts = node
        ? { new: Number(node.newCount ?? 0), learning: Number(node.learnCount ?? 0), review: Number(node.reviewCount ?? 0) }
        : emptyCounts();
    const counts: Counts = queued ? countsFromQueued(queued) : nodeCounts;
    const hasQueuedCard = !!queued && queued.cards.length > 0;
    const buried: Counts = {
        new: Math.max(0, nodeCounts.new - counts.new),
        learning: Math.max(0, nodeCounts.learning - counts.learning),
        review: Math.max(0, nodeCounts.review - counts.review),
    };

    const filtered = isFilteredDeck(deck);
    const description = filtered ? "" : String(deck.normal?.description ?? "");
    const markdownDescription = !filtered && !!deck.normal?.markdownDescription;
    let renderedMarkdown: string | null = null;
    if (markdownDescription && description) {
        try {
            renderedMarkdown = await renderMarkdown(description);
        } catch (err) {
            console.warn("[study] RenderMarkdown failed", err);
        }
    }
    const descriptionHtml = normalizeDescriptionHtml(description, markdownDescription, renderedMarkdown);

    return {
        deckId,
        deck,
        deckName: String(deck.name ?? ""),
        filtered,
        description,
        markdownDescription,
        descriptionHtml,
        counts,
        buried,
        hasBuried: !!(congrats?.haveSchedBuried || congrats?.haveUserBuried),
        hasQueuedCard,
        studiedToday,
        queued,
        congrats,
    };
}

/* ==========================================================================
 * Answer button labels
 * ========================================================================== */

const SECS_MINUTE = 60;
const SECS_HOUR = 3600;
const SECS_DAY = 86400;

function stateIntervalSeconds(state: SchedulingState | undefined): number {
    if (!state) return 0;
    if (state.filtered) {
        const preview = state.filtered.preview;
        if (preview) return preview.finished ? 0 : Number(preview.scheduledSecs ?? 0);
        const original = state.filtered.rescheduling?.originalState;
        return original ? stateIntervalSeconds(original) : 0;
    }
    const normal = state.normal;
    if (!normal) return 0;
    if (normal.learning) return Number(normal.learning.scheduledSecs ?? 0);
    if (normal.relearning) {
        const learning = normal.relearning.learning?.scheduledSecs;
        if (learning != null) return Number(learning);
        return Number(normal.relearning.review?.scheduledDays ?? 0) * SECS_DAY;
    }
    if (normal.review) return Number(normal.review.scheduledDays ?? 0) * SECS_DAY;
    // A brand-new card with an unknown preview: treat as due immediately.
    return 0;
}

/** Mirrors answer_button_time_collapsible() from rslib/src/scheduler/timespan.rs. */
export function formatNextInterval(secs: number, collapseSecs: number = 1200): string {
    if (!Number.isFinite(secs) || secs <= 0) return "（结束）";
    let amount: number;
    let unit: string;
    if (secs < SECS_MINUTE) {
        amount = Math.round(secs);
        unit = "秒";
    } else if (secs < SECS_HOUR) {
        amount = Math.round(secs / SECS_MINUTE);
        unit = "分";
    } else if (secs < SECS_DAY) {
        amount = Math.round(secs / SECS_HOUR);
        unit = "小时";
    } else if (secs < 30 * SECS_DAY) {
        amount = Math.round(secs / SECS_DAY);
        unit = "天";
    } else if (secs < 365 * SECS_DAY) {
        amount = Math.round(secs / (30 * SECS_DAY));
        unit = "个月";
    } else {
        amount = Math.round(secs / (365 * SECS_DAY));
        unit = "年";
    }
    if (amount < 1) amount = 1;
    const label = `${amount} ${unit}`;
    return secs < collapseSecs ? `<${label}` : label;
}

/** Local fallback used only when SchedulerService.DescribeNextStates fails. */
export function fallbackNextLabels(states: SchedulingStates): string[] {
    return RATINGS.map((rating) => formatNextInterval(stateIntervalSeconds(states[rating.toLowerCase() as Lowercase<Rating>])));
}

export async function getNextStateLabels(states: SchedulingStates): Promise<string[]> {
    try {
        const labels = await describeNextStates(states);
        if (labels.length >= 4 && labels.slice(0, 4).every((s) => typeof s === "string" && s.length > 0)) {
            return labels.slice(0, 4);
        }
    } catch (err) {
        console.warn("[study] DescribeNextStates failed; using local fallback", err);
    }
    return fallbackNextLabels(states);
}

/* ==========================================================================
 * Congrats helpers
 * ========================================================================== */

export interface NextLearnMessage {
    amount: number;
    unit: string;
}

/** Mirrors buildNextLearnMsg() from core/ts/routes/congrats/lib.ts. */
export function buildNextLearnParts(info: CongratsInfo | null | undefined): NextLearnMessage | null {
    if (!info) return null;
    const secs = Number(info.secsUntilNextLearn ?? 0);
    if (!Number.isFinite(secs) || secs <= 0 || secs >= 86400) return null;
    if (secs < SECS_MINUTE) return { amount: Math.round(secs), unit: "秒" };
    if (secs < SECS_HOUR) return { amount: Math.round(secs / SECS_MINUTE), unit: "分" };
    return { amount: Math.round(secs / SECS_HOUR), unit: "小时" };
}
