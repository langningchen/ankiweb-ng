/**
 * Shared types for the Browse window (browser) feature.
 *
 * Raw record types mirror the protobuf messages decoded by src/core (camelCase
 * fields, enums as names, 64-bit ints as numbers). All formatting and sorting
 * happens in the front-end so the window stays responsive; mutations go back
 * through the RPC methods listed in data.ts.
 */

export type BrowseMode = "cards" | "notes";

export type EditorTab = "fields" | "card" | "preview";

export type SortDir = "asc" | "desc";

export type ColumnKey =
    | "sortField"
    | "question"
    | "answer"
    | "template"
    | "deck"
    | "due"
    | "interval"
    | "ease"
    | "reps"
    | "lapses"
    | "notetype"
    | "tags"
    | "modified"
    | "cardModified"
    | "created"
    | "stability"
    | "difficulty"
    | "originalPosition"
    | "retrievability"
    | (string & {});

export interface SortState {
    key: ColumnKey;
    dir: SortDir;
}

export interface BrowseCard {
    id: number;
    noteId: number;
    deckId: number;
    templateIdx: number;
    mtimeSecs: number;
    usn: number;
    ctype: number;
    queue: number;
    due: number;
    interval: number;
    easeFactor: number;
    reps: number;
    lapses: number;
    remainingSteps: number;
    originalDue: number;
    originalDeckId: number;
    flags: number;
    originalPosition?: number;
    memoryState?: { stability: number; difficulty: number };
    lastReviewTimeSecs?: number;
    decay?: number;
    customData: string;
}

export interface BrowseNote {
    id: number;
    guid: string;
    notetypeId: number;
    mtimeSecs: number;
    tags: string[];
    fields: string[];
}

export interface BrowseNotetypeField {
    ord: number;
    name: string;
}

export interface BrowseNotetypeTemplate {
    ord: number;
    name: string;
}

export interface BrowseNotetype {
    id: number;
    name: string;
    fields: BrowseNotetypeField[];
    templates: BrowseNotetypeTemplate[];
    sortFieldIdx: number;
    css: string;
    kind: string;
}

export interface BrowseNotetypeName {
    id: number;
    name: string;
}

export interface DeckTreeNodeData {
    deckId: number;
    /** Full deck path, e.g. "日语::JLPT N2::词汇". */
    name: string;
    /** Last path segment as returned by DeckTree. */
    localName: string;
    level: number;
    collapsed: boolean;
    filtered: boolean;
    newCount: number;
    learnCount: number;
    reviewCount: number;
    totalInDeck: number;
    children: DeckTreeNodeData[];
}

export interface TagTreeNodeData {
    /** Full tag path, e.g. "JLPT::N2". */
    name: string;
    localName: string;
    level: number;
    collapsed: boolean;
    children: TagTreeNodeData[];
}

export interface RenderedCard {
    questionHtml: string;
    answerHtml: string;
    css: string;
    isEmpty: boolean;
}

export interface TimingInfo {
    daysElapsed: number;
    nextDayAt: number;
}

export interface UndoInfo {
    undo: string;
    redo: string;
}

export type SuspendMode = "suspend" | "bury";

export interface FindAndReplaceArgs {
    noteIds: number[];
    search: string;
    replacement: string;
    regex: boolean;
    matchCase: boolean;
    fieldName: string;
}

export type GradeRating = "AGAIN" | "HARD" | "GOOD" | "EASY";

export interface ChangeNotetypeRequestData {
    noteIds: number[];
    newFields: number[];
    newTemplates: number[];
    oldNotetypeId: number;
    newNotetypeId: number;
    currentSchema: number;
    oldNotetypeName: string;
    isCloze: boolean;
}

export interface ChangeNotetypeInfoData {
    oldFieldNames: string[];
    oldTemplateNames: string[];
    newFieldNames: string[];
    newTemplateNames: string[];
    input: ChangeNotetypeRequestData;
    oldNotetypeName: string;
}

export interface ExportCsvOptions {
    scope: "selected" | "search";
    noteIds: number[];
    cardIds: number[];
    wholeCollection: boolean;
    withHtml: boolean;
    withTags: boolean;
    withDeck: boolean;
    withNotetype: boolean;
    withGuid: boolean;
}

export interface ExportCsvResult {
    count: number;
    bytes: Uint8Array;
}

export interface FilteredDeckOptions {
    name: string;
    search: string;
    limit: number;
    order: number;
    reschedule: boolean;
    search2?: string;
    limit2?: number;
    order2?: number;
    allowEmpty?: boolean;
}

export interface DuplicateNoteInfo {
    note: BrowseNote;
    notetype: BrowseNotetype | null;
}

export interface SavedSearch {
    name: string;
    search: string;
}

/**
 * Data adapter used by the browser UI. The real implementation talks to the
 * Anki core through anki.rpc(); a small in-memory implementation is used when
 * the shell falls back to the mock backend.
 */
export interface BrowseDataSource {
    readonly kind: "core" | "mock";
    /** Collection browser state (official config keys); absent on mock. */
    getBrowserState?(): Promise<BrowserStateRaw | null>;
    /** Persist official browser config keys (activeCols/sortType/...). */
    setBrowserConfig?(entries: Record<string, unknown>): Promise<void>;
    /** Batch-fetch notes and cards for browser rows (core only). */
    getNotesAndCards?(noteIds: number[], cardIds: number[]): Promise<{ notes: BrowseNote[]; cards: BrowseCard[] }>;
    searchCards(search: string): Promise<number[]>;
    searchNotes(search: string): Promise<number[]>;
    getCard(cardId: number): Promise<BrowseCard>;
    getNote(noteId: number): Promise<BrowseNote>;
    getNotetype(notetypeId: number): Promise<BrowseNotetype>;
    getNotetypeNames(): Promise<BrowseNotetypeName[]>;
    getDeckTree(): Promise<DeckTreeNodeData[]>;
    getTagTree(): Promise<TagTreeNodeData[]>;
    getTiming(): Promise<TimingInfo>;
    htmlToText(html: string): Promise<string>;
    renderCard(cardId: number): Promise<RenderedCard>;
    cardsOfNote(noteId: number): Promise<number[]>;
    newNote(notetypeId: number): Promise<BrowseNote>;
    addNote(note: BrowseNote, deckId: number): Promise<number>;
    updateNotes(notes: BrowseNote[]): Promise<void>;
    removeNotes(noteIds: number[]): Promise<void>;
    removeCards(cardIds: number[]): Promise<void>;
    setDeck(cardIds: number[], deckId: number): Promise<void>;
    setFlag(cardIds: number[], flag: number): Promise<void>;
    buryOrSuspend(cardIds: number[], mode: SuspendMode): Promise<void>;
    restoreCards(cardIds: number[]): Promise<void>;
    addNoteTags(noteIds: number[], tags: string): Promise<void>;
    removeNoteTags(noteIds: number[], tags: string): Promise<void>;
    clearUnusedTags(): Promise<void>;
    findAndReplace(args: FindAndReplaceArgs): Promise<number>;
    undo(): Promise<void>;
    redo(): Promise<void>;
    getUndoStatus(): Promise<UndoInfo>;

    /* ---- scheduling operations (卡片 menu) ---- */
    setDueDate(cardIds: number[], days: string): Promise<void>;
    gradeNow(cardIds: number[], rating: GradeRating): Promise<void>;
    resetCards(cardIds: number[], opts: { restorePosition: boolean; resetCounts: boolean }): Promise<void>;
    resetCardsDefaults(): Promise<{ restorePosition: boolean; resetCounts: boolean }>;
    repositionDefaults(): Promise<{ random: boolean; shift: boolean }>;
    sortCards(
        cardIds: number[],
        opts: { startingFrom: number; stepSize: number; randomize: boolean; shiftExisting: boolean },
    ): Promise<number>;

    /* ---- note type change ---- */
    getSingleNotetypeOfNotes(noteIds: number[]): Promise<number>;
    getChangeNotetypeInfo(oldNotetypeId: number, newNotetypeId: number): Promise<ChangeNotetypeInfoData>;
    changeNotetype(request: ChangeNotetypeRequestData): Promise<void>;

    /* ---- export ---- */
    exportCsv(kind: "notes" | "cards", opts: ExportCsvOptions): Promise<ExportCsvResult>;

    /* ---- sidebar operations ---- */
    renameTag(currentPrefix: string, newPrefix: string): Promise<number>;
    removeTag(tag: string): Promise<number>;
    renameDeck(deckId: number, newName: string): Promise<void>;
    removeDeck(deckId: number): Promise<number>;
    getFilteredDeckOrderLabels(): Promise<string[]>;
    createFilteredDeck(opts: FilteredDeckOptions): Promise<number>;
}

/** Official Anki browser config values stored in the collection `config` table. */
export interface BrowserStateRaw {
    activeCols?: string[];
    activeNoteCols?: string[];
    sortType?: string;
    noteSortType?: string;
    sortBackwards?: boolean;
    browserNoteSortBackwards?: boolean;
    browserTableShowNotesMode?: boolean;
}

/** A fully formatted table row (one card in cards mode, one note in notes mode). */
export interface RowModel {
    key: number;
    card: BrowseCard | null;
    cards: BrowseCard[];
    note: BrowseNote;
    notetype: BrowseNotetype | null;
    deckName: string;
    sortField: string;
    templateName: string;
    tagsText: string;
    modifiedText: string;
    cardModifiedText: string;
    createdText: string;
    dueText: string;
    intervalText: string;
    easeText: string;
    repsText: string;
    lapsesText: string;
    stabilityText: string;
    difficultyText: string;
    originalPositionText: string;
    retrievabilityText: string;
    /** Lazily loaded rendered card text for the 问题/答案 columns. */
    questionText?: string;
    answerText?: string;
    marked: boolean;
    flag: number;
    suspended: boolean;
    buried: boolean;
    /** CSS class suffix used for row colouring (flag1..7, marked, suspended, buried). */
    colorClass: string;
}

export interface BrowsePanelProps {
    /** Close request (the hosting ChildWindow is closed by the caller). */
    onClose?: () => void;
    /** Initial search query; defaults to "" (whole collection, like Anki). */
    initialSearch?: string;
    /** Called after a card/note was changed so the main window can refresh. */
    onCardUpdated?: (cardId?: number) => void;
    /**
     * Optional custom data source (tests / demos). Defaults to the real Anki
     * core when the shell's backend is "anki-core", or the built-in demo source
     * when the shell is running on the mock backend.
     */
    dataSource?: BrowseDataSource;
    /** When set, 笔记 > 添加笔记 opens this instead of the built-in dialog. */
    onAddNote?: () => void;
    /** Host reported whether this panel is active (used for shortcuts). */
    active?: boolean;
    /** Selection / total changed; lets the host update the window title. */
    onSelectionChange?: (info: { selected: number; total: number; mode: BrowseMode }) => void;
}

export interface BrowserWindowProps extends Omit<BrowsePanelProps, "active"> {
    open: boolean;
    active?: boolean;
}
