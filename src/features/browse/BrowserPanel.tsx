import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import "./browse.css";
import {
    Button,
    ChevronDownIcon,
    ClockIcon,
    CloseIcon,
    ContextMenu,
    Dialog,
    FlagIcon,
    MenuBar,
    RefreshIcon,
    SearchIcon,
    cn,
    menuSeparator,
} from "@/ui";
import type { MenuEntry, MenuBarMenu } from "@/ui";
import { useAppStore } from "@/app/store";
import { Sidebar } from "./Sidebar";
import type { SidebarContextTarget } from "./Sidebar";
import { ResultTable } from "./ResultTable";
import { EditorPane, PreviewOverlay } from "./EditorPane";
import type { EditorDraft, EditorPaneHandle, PreviewState } from "./EditorPane";
import {
    AddNoteDialog,
    ChooseDeckDialog,
    ConfirmDialog,
    FindReplaceDialog,
    PromptDialog,
    flattenDecks,
} from "./dialogs";
import { CardInfoDialog as StudyCardInfoDialog } from "@/features/study/dialogs";
import {
    ChangeNotetypeDialog,
    CreateFilteredDeckDialog,
    ExportCsvDialog,
    FindDuplicatesDialog,
    GradeNowDialog,
    RepositionDialog,
    ResetCardsDialog,
} from "./extraDialogs";
import { NoFlagIcon, SelectIcon } from "./icons";
import {
    BROWSER_COLUMNS,
    COLUMN_BY_KEY,
    columnLabel,
    columnsFromOfficial,
    defaultColumns,
    defaultSort,
    isColumnKey,
    isColumnSortable,
    sortFromOfficial,
    sortRows,
    toOfficialColumnKey,
} from "./columns";
import { resolveBrowseSource } from "./data";
import {
    buildCardRow,
    buildNoteRow,
    cardFlag,
    deckSearch,
    flagLabel,
    formatDateTime,
    isBuriedCard,
    isSuspendedCard,
    notetypeSearch,
    rowColorClass,
    stripHtmlLocally,
    tagSearch,
} from "./format";
import type {
    BrowseCard,
    BrowseDataSource,
    BrowseMode,
    BrowseNote,
    BrowseNotetype,
    BrowseNotetypeName,
    BrowsePanelProps,
    ColumnKey,
    DeckTreeNodeData,
    EditorTab,
    ExportCsvOptions,
    FindAndReplaceArgs,
    GradeRating,
    RowModel,
    SavedSearch,
    SortState,
    BrowserStateRaw,
    TagTreeNodeData,
    TimingInfo,
    UndoInfo,
} from "./types";

const LS = {
    history: "ankiweb-ng.browse.history",
    saved: "ankiweb-ng.browse.savedSearches",
    columns: "ankiweb-ng.browse.columns.v1",
    sort: "ankiweb-ng.browse.sort.v1",
    widths: "ankiweb-ng.browse.widths.v2",
    setDue: "ankiweb-ng.browse.setDue",
};

/** Local timestamp in the official export filename style: 2026-12-17@21-05-08. */
function fileStamp(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}@${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/** Trigger a browser download for the given bytes. */
function downloadBytes(bytes: Uint8Array, filename: string, mime = "text/plain;charset=utf-8"): void {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function lsRead<T>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function lsWrite(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        /* storage may be unavailable */
    }
}

function errorMessage(err: unknown): string {
    if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
        return (err as { message: string }).message;
    }
    return String(err);
}

function isDraftDirty(d: EditorDraft | null): boolean {
    if (!d) return false;
    if (d.fields.length !== d.originalFields.length || d.tags.length !== d.originalTags.length) return true;
    for (let i = 0; i < d.fields.length; i++) {
        if (d.fields[i] !== d.originalFields[i]) return true;
    }
    for (let i = 0; i < d.tags.length; i++) {
        if (d.tags[i] !== d.originalTags[i]) return true;
    }
    return false;
}

function buildDraft(row: RowModel): EditorDraft {
    const fields = [...row.note.fields];
    const tags = [...row.note.tags];
    return {
        noteId: row.note.id,
        base: row.note,
        notetype: row.notetype,
        fields,
        tags,
        originalFields: [...fields],
        originalTags: [...tags],
    };
}

function buildDeckMap(decks: DeckTreeNodeData[]): Map<number, string> {
    const map = new Map<number, string>();
    const walk = (nodes: DeckTreeNodeData[]) => {
        for (const node of nodes) {
            map.set(node.deckId, node.name);
            walk(node.children);
        }
    };
    walk(decks);
    return map;
}

function loadInitialColumns(): Record<BrowseMode, ColumnKey[]> {
    const defaults: Record<BrowseMode, ColumnKey[]> = {
        cards: defaultColumns("cards"),
        notes: defaultColumns("notes"),
    };
    const raw = lsRead<{ cards?: unknown; notes?: unknown } | null>(LS.columns, null);
    if (!raw || typeof raw !== "object") return defaults;
    const normalize = (value: unknown, fb: ColumnKey[]): ColumnKey[] => {
        if (!Array.isArray(value)) return fb;
        const list = value.filter(isColumnKey).filter((k, i, arr) => arr.indexOf(k) === i);
        return list.length > 0 ? list : fb;
    };
    return { cards: normalize(raw.cards, defaults.cards), notes: normalize(raw.notes, defaults.notes) };
}

function loadInitialSort(): Record<BrowseMode, SortState> {
    const defaults: Record<BrowseMode, SortState> = { cards: defaultSort("cards"), notes: defaultSort("notes") };
    const raw = lsRead<{ cards?: unknown; notes?: unknown } | null>(LS.sort, null);
    if (!raw || typeof raw !== "object") return defaults;
    const normalize = (value: unknown, fb: SortState): SortState => {
        if (!value || typeof value !== "object") return fb;
        const v = value as { key?: unknown; dir?: unknown };
        if (!isColumnKey(v.key)) return fb;
        return { key: v.key, dir: v.dir === "desc" ? "desc" : "asc" };
    };
    return { cards: normalize(raw.cards, defaults.cards), notes: normalize(raw.notes, defaults.notes) };
}

function loadInitialSaved(): SavedSearch[] {
    const raw = lsRead<unknown>(LS.saved, []);
    if (!Array.isArray(raw)) return [];
    return raw
        .map((item) => {
            if (!item || typeof item !== "object") return null;
            const v = item as { name?: unknown; search?: unknown };
            if (typeof v.name !== "string" || typeof v.search !== "string") return null;
            return { name: v.name, search: v.search };
        })
        .filter((x): x is SavedSearch => x !== null)
        .slice(0, 30);
}

function loadInitialHistory(): string[] {
    const raw = lsRead<unknown>(LS.history, []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === "string").slice(0, 12);
}

function loadInitialWidths(): { sidebar: number; editorShare: number } {
    const raw = lsRead<{ sidebar?: unknown; editorShare?: unknown } | null>(LS.widths, null);
    const clamp = (n: unknown, min: number, max: number, fb: number) =>
        typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
    return {
        sidebar: clamp(raw?.sidebar, 180, 460, 264),
        // Share of the remaining width (after sidebar + splitters) taken by the editor.
        // Matches the 26.11 reference proportions at 1200px (644 / 904 ~= 0.712).
        editorShare: clamp(raw?.editorShare, 0.4, 0.84, 0.712),
    };
}

/** Keep row sort in sync with selection changes after sorting / lazy text loads. */
function findRowIndex(rows: RowModel[], key: number | null): number {
    if (key == null) return -1;
    return rows.findIndex((r) => r.key === key);
}

/** The Anki search string represented by a sidebar context-menu target. */
function sidebarTargetSearch(target: SidebarContextTarget): string | null {
    switch (target.type) {
        case "tag":
            return tagSearch(target.fullName);
        case "deck":
            return target.current ? "deck:current" : deckSearch(target.fullName);
        case "saved":
            return target.search;
        case "notetype":
            return notetypeSearch(target.name);
        default:
            return null;
    }
}

export function BrowserPanel({
    onClose,
    initialSearch,
    onCardUpdated,
    dataSource,
    onAddNote,
    onSelectionChange,
}: BrowsePanelProps) {
    /* ---- persistent UI preferences -------------------------------------- */
    const initialColsRef = useRef<Record<BrowseMode, ColumnKey[]> | null>(null);
    if (!initialColsRef.current) initialColsRef.current = loadInitialColumns();
    const initialSortRef = useRef<Record<BrowseMode, SortState> | null>(null);
    if (!initialSortRef.current) initialSortRef.current = loadInitialSort();
    const initialWidthsRef = useRef<{ sidebar: number; editorShare: number } | null>(null);
    if (!initialWidthsRef.current) initialWidthsRef.current = loadInitialWidths();

    const [source, setSource] = useState<BrowseDataSource | null>(null);
    const [mode, setMode] = useState<BrowseMode>("cards");
    const [searchInput, setSearchInput] = useState(initialSearch ?? "");
    const [committedSearch, setCommittedSearch] = useState(initialSearch ?? "");
    const [rows, setRows] = useState<RowModel[]>([]);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [currentKey, setCurrentKey] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sidebarLoading, setSidebarLoading] = useState(false);
    const [columnsByMode, setColumnsByMode] = useState<Record<BrowseMode, ColumnKey[]>>(initialColsRef.current);
    const [sortByMode, setSortByMode] = useState<Record<BrowseMode, SortState>>(initialSortRef.current);
    const [decks, setDecks] = useState<DeckTreeNodeData[]>([]);
    const [tagTree, setTagTree] = useState<TagTreeNodeData[]>([]);
    const [notetypes, setNotetypes] = useState<BrowseNotetypeName[]>([]);
    const [savedSearches, setSavedSearches] = useState<SavedSearch[]>(loadInitialSaved);
    const [history, setHistory] = useState<string[]>(loadInitialHistory);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [timing, setTiming] = useState<TimingInfo>({ daysElapsed: 0, nextDayAt: 0 });
    const [undoInfo, setUndoInfo] = useState<UndoInfo>({ undo: "", redo: "" });
    const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
    const [busyLabel, setBusyLabel] = useState<string | null>(null);
    const [tab, setTab] = useState<EditorTab>("fields");
    const [previewZoom, setPreviewZoom] = useState(1);
    const [preview, setPreview] = useState<PreviewState>({ cardId: null, status: "idle" });
    const [previewBump, setPreviewBump] = useState(0);
    const [previewShowAnswer, setPreviewShowAnswer] = useState(false);
    const [previewOnlyBack, setPreviewOnlyBack] = useState(false);
    const [previewReplayTick, setPreviewReplayTick] = useState(0);
    const [sidebarTool, setSidebarTool] = useState<"search" | "select">("search");
    const standalone = useAppStore((s) => s.standalone);
    const [browserFullscreen, setBrowserFullscreen] = useState(false);
    const [sidebarSelection, setSidebarSelection] = useState<Set<string>>(new Set());
    const [draft, setDraft] = useState<EditorDraft | null>(null);
    const [savingDraft, setSavingDraft] = useState(false);
    const [maximized, setMaximized] = useState(false);
    const [sidebarVisible, setSidebarVisible] = useState(true);
    const [sidebarWidth, setSidebarWidth] = useState(initialWidthsRef.current.sidebar);
    const [editorShare, setEditorShare] = useState(initialWidthsRef.current.editorShare);
    const [rowMenu, setRowMenu] = useState<{ x: number; y: number } | null>(null);
    const [columnMenu, setColumnMenu] = useState<{ x: number; y: number } | null>(null);
    const [sidebarMenu, setSidebarMenu] = useState<{ x: number; y: number; target: SidebarContextTarget } | null>(null);
    const [focusSearchTick, setFocusSearchTick] = useState(0);
    const [focusFilterTick, setFocusFilterTick] = useState(0);
    const [sidebarFilter, setSidebarFilter] = useState("");
    const [qaTick, setQaTick] = useState(0);
    type DialogState =
        | { kind: "none" }
        | { kind: "addTag" }
        | { kind: "removeTag" }
        | { kind: "saveSearch" }
        | { kind: "chooseDeck" }
        | { kind: "cardInfo" }
        | { kind: "deleteNotes"; noteIds: number[] }
        | { kind: "removeCards"; cardIds: number[] }
        | { kind: "clearUnusedTags" }
        | { kind: "addNote" }
        | { kind: "findReplace" }
        | { kind: "exportCsv"; csvKind: "notes" | "cards" }
        | { kind: "changeNotetype" }
        | { kind: "findDuplicates" }
        | { kind: "setDueDate" }
        | { kind: "gradeNow" }
        | { kind: "resetCards" }
        | { kind: "reposition" }
        | { kind: "createFiltered" }
        | { kind: "renameTag"; tagName: string }
        | { kind: "deleteTag"; tagName: string }
        | { kind: "renameDeck"; deckId: number; deckName: string }
        | { kind: "deleteDeck"; deckId: number; deckName: string }
        | { kind: "about" };
    const [dialog, setDialog] = useState<DialogState>({ kind: "none" });

    /* ---- refs ------------------------------------------------------------ */
    const panelRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const sidebarFilterRef = useRef<HTMLInputElement>(null);
    const tableScrollRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<EditorPaneHandle>(null);
    const anchorRef = useRef<number | null>(null);
    const sourceRef = useRef<BrowseDataSource | null>(null);
    const modeRef = useRef<BrowseMode>("cards");
    const committedSearchRef = useRef(initialSearch ?? "");
    const rowsRef = useRef<RowModel[]>([]);
    const sortedRowsRef = useRef<RowModel[]>([]);
    const sortByModeRef = useRef(sortByMode);
    sortByModeRef.current = sortByMode;
    const selectedRef = useRef<Set<number>>(new Set());
    const currentKeyRef = useRef<number | null>(null);
    const draftRef = useRef<EditorDraft | null>(null);
    const savingRef = useRef(false);
    const busyRef = useRef(false);
    const searchSeqRef = useRef(0);
    const previewSeqRef = useRef(0);
    const previewCacheRef = useRef(new Map<number, { questionHtml: string; answerHtml: string; css: string; isEmpty: boolean }>());
    const deckTreeRef = useRef<DeckTreeNodeData[]>([]);
    const timingRef = useRef<TimingInfo>({ daysElapsed: 0, nextDayAt: 0 });
    const notetypeCacheRef = useRef(new Map<number, BrowseNotetype | null>());
    const notetypeInFlightRef = useRef(new Map<number, Promise<BrowseNotetype | null>>());
    const noteCacheRef = useRef(new Map<number, BrowseNote>());
    const cardCacheRef = useRef(new Map<number, BrowseCard>());
    const noteCardsCacheRef = useRef(new Map<number, number[]>());
    const qaInFlightRef = useRef(new Set<number>());
    const noticeTimerRef = useRef<number | null>(null);
    const onCardUpdatedRef = useRef(onCardUpdated);
    onCardUpdatedRef.current = onCardUpdated;
    const onAddNoteRef = useRef(onAddNote);
    onAddNoteRef.current = onAddNote;
    const onSelectionChangeRef = useRef(onSelectionChange);
    onSelectionChangeRef.current = onSelectionChange;

    rowsRef.current = rows;
    selectedRef.current = selected;
    currentKeyRef.current = currentKey;
    draftRef.current = draft;
    modeRef.current = mode;
    committedSearchRef.current = committedSearch;

    /* ---- derived --------------------------------------------------------- */
    const columns = columnsByMode[mode];
    const sort = sortByMode[mode];
    const sortedRows = useMemo(
        () => sortRows(rows, sort, mode, timing.daysElapsed),
        [rows, sort, mode, timing.daysElapsed],
    );
    sortedRowsRef.current = sortedRows;
    // Plugin-defined Browser columns can request client-side sorting through the
    // host event bus (e.g. FSRS Helper's Target R column).
    useEffect(() => {
        const onPluginSort = (event: Event) => {
            const detail = (event as CustomEvent<{ key?: unknown; dir?: unknown; mode?: unknown }>).detail;
            if (!detail || typeof detail.key !== "string" || !detail.key) return;
            const targetMode: BrowseMode = detail.mode === "notes" || detail.mode === "cards" ? detail.mode : modeRef.current;
            const dir: SortState["dir"] = detail.dir === "asc" || detail.dir === "desc" ? detail.dir : "desc";
            setSortByMode((prev) => {
                const next: Record<BrowseMode, SortState> = { ...prev, [targetMode]: { key: detail.key as ColumnKey, dir } };
                lsWrite(LS.sort, next);
                return next;
            });
        };
        window.addEventListener("ankiweb-ng:browse-sort", onPluginSort);
        return () => window.removeEventListener("ankiweb-ng:browse-sort", onPluginSort);
    }, []);
    useEffect(() => {
        try {
            window.dispatchEvent(
                new CustomEvent("ankiweb-ng:browse-sort-changed", { detail: { mode, sort: sortByMode[mode] } }),
            );
        } catch {
            /* ignore */
        }
    }, [mode, sortByMode]);
    const allRowNoteIds = useMemo(() => {
        const set = new Set<number>();
        for (const row of sortedRows) set.add(row.note.id);
        return Array.from(set);
    }, [sortedRows]);
    const allRowCardIds = useMemo(() => {
        const set = new Set<number>();
        for (const row of sortedRows) for (const card of row.cards) set.add(card.id);
        return Array.from(set);
    }, [sortedRows]);

    const selectedRows = useMemo(() => sortedRows.filter((r) => selected.has(r.key)), [sortedRows, selected]);
    const singleRow = selected.size === 1 ? selectedRows[0] ?? null : null;
    const currentRow = singleRow ?? (currentKey != null ? sortedRows.find((r) => r.key === currentKey) ?? null : null);
    const currentIndex = findRowIndex(sortedRows, currentKey);
    const selectedNoteIds = useMemo(() => {
        const set = new Set<number>();
        for (const row of selectedRows) set.add(row.note.id);
        return Array.from(set);
    }, [selectedRows]);
    const selectedCardIds = useMemo(() => {
        const set = new Set<number>();
        for (const row of selectedRows) for (const c of row.cards) set.add(c.id);
        return Array.from(set);
    }, [selectedRows]);
    const selectedCardIdsRef = useRef<number[]>([]);
    selectedCardIdsRef.current = selectedCardIds;
    const selectedNoteIdsRef = useRef<number[]>([]);
    selectedNoteIdsRef.current = selectedNoteIds;
    const selectedRowsRef = useRef<RowModel[]>([]);
    selectedRowsRef.current = selectedRows;

    const hasSelection = selected.size > 0;
    const allSuspended = selectedRows.length > 0 && selectedRows.every((r) => r.cards.length > 0 && r.cards.every(isSuspendedCard));
    const allBuried = selectedRows.length > 0 && selectedRows.every((r) => r.cards.length > 0 && r.cards.every(isBuriedCard));
    const allMarked = selectedRows.length > 0 && selectedRows.every((r) => r.marked);
    const commonFlag = useMemo(() => {
        const flags = selectedRows.flatMap((r) => r.cards).map(cardFlag);
        if (flags.length === 0) return -1;
        return flags.every((f) => f === flags[0]) ? flags[0] : -1;
    }, [selectedRows]);
    const previewCardId = singleRow?.card?.id ?? null;
    const dirty = isDraftDirty(draft);
    const flatDecks = useMemo(() => flattenDecks(decks), [decks]);

    const selectedCount = selected.size;
    const totalCount = sortedRows.length;
    useEffect(() => {
        onSelectionChangeRef.current?.({ selected: selectedCount, total: totalCount, mode });
    }, [selectedCount, totalCount, mode]);

    /* ---- callbacks ------------------------------------------------------- */
    const showNotice = useCallback((tone: "info" | "error", text: string) => {
        if (noticeTimerRef.current) {
            window.clearTimeout(noticeTimerRef.current);
            noticeTimerRef.current = null;
        }
        setNotice({ tone, text });
        if (tone === "info") {
            noticeTimerRef.current = window.setTimeout(() => {
                setNotice(null);
                noticeTimerRef.current = null;
            }, 3500);
        }
    }, []);

    useEffect(() => {
        return () => {
            if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
        };
    }, []);

    const refreshUndo = useCallback(async (s: BrowseDataSource) => {
        try {
            const info = await s.getUndoStatus();
            setUndoInfo(info);
        } catch {
            /* non-fatal */
        }
    }, []);

    const pushHistory = useCallback((text: string) => {
        const term = text.trim();
        if (!term) return;
        setHistory((prev) => {
            const next = [term, ...prev.filter((h) => h !== term)].slice(0, 12);
            lsWrite(LS.history, next);
            return next;
        });
    }, []);

    const loadSidebar = useCallback(async (s: BrowseDataSource) => {
        setSidebarLoading(true);
        try {
            const [d, t, n] = await Promise.all([s.getDeckTree(), s.getTagTree(), s.getNotetypeNames()]);
            deckTreeRef.current = d;
            setDecks(d);
            setTagTree(t);
            setNotetypes(n);
        } catch {
            /* keep the previous sidebar data; search errors surface separately */
        } finally {
            setSidebarLoading(false);
        }
    }, []);

    const executeSearch = useCallback(
        async (
            s: BrowseDataSource,
            searchText: string,
            targetMode: BrowseMode,
            opts: { keepSelection?: boolean; addHistory?: boolean; selectNoteId?: number | null } = {},
        ): Promise<RowModel[] | null> => {
            const seq = ++searchSeqRef.current;
            setLoading(true);
            setError(null);
            try {
                let t = timingRef.current;
                try {
                    t = await s.getTiming();
                    timingRef.current = t;
                    setTiming(t);
                } catch {
                    /* keep last timing if the RPC fails */
                }
                if (seq !== searchSeqRef.current) return null;
                const allIds = targetMode === "cards" ? await s.searchCards(searchText) : await s.searchNotes(searchText);
                if (seq !== searchSeqRef.current) return null;
                const ids = allIds;

                let deckMap = buildDeckMap(deckTreeRef.current);
                if (deckMap.size === 0) {
                    try {
                        const d = await s.getDeckTree();
                        deckTreeRef.current = d;
                        setDecks(d);
                        deckMap = buildDeckMap(d);
                    } catch {
                        /* deck names fall back to ids */
                    }
                }
                const ntCache = notetypeCacheRef.current;
                const ntInFlight = notetypeInFlightRef.current;
                const getNt = async (id: number): Promise<BrowseNotetype | null> => {
                    if (ntCache.has(id)) return ntCache.get(id) ?? null;
                    const inflight = ntInFlight.get(id);
                    if (inflight) return inflight;
                    const pending = (async () => {
                        try {
                            const nt = await s.getNotetype(id);
                            ntCache.set(id, nt);
                            return nt;
                        } catch {
                            ntCache.set(id, null);
                            return null;
                        }
                    })();
                    ntInFlight.set(id, pending);
                    try {
                        return await pending;
                    } finally {
                        ntInFlight.delete(id);
                    }
                };

                const results = new Map<number, RowModel>();
                let firstRowError: unknown = null;
                // Row data is fetched in batches through NotesService.GetNotesAndCards
                // (one RPC per chunk instead of 3-4 per row). The note/card caches
                // live on refs so repeated searches and mode switches only fetch
                // rows that are actually new.
                const CHUNK = ids.length > 1000 ? 500 : 100;
                const PARTIAL_FLUSH_MS = 120;
                const noteCache = noteCacheRef.current;
                const cardCache = cardCacheRef.current;
                const noteCardsCache = noteCardsCacheRef.current;
                const batchFetch = s.getNotesAndCards ? s.getNotesAndCards.bind(s) : null;
                let lastPartialFlush = 0;
                for (let i = 0; i < ids.length; i += CHUNK) {
                    if (seq !== searchSeqRef.current) return null;
                    const chunk = ids.slice(i, i + CHUNK);
                    if (batchFetch) {
                        const missingNids: number[] = [];
                        const missingCids: number[] = [];
                        if (targetMode === "cards") {
                            for (const id of chunk) {
                                const cachedCard = cardCache.get(id);
                                if (!cachedCard) missingCids.push(id);
                                else if (!noteCache.has(cachedCard.noteId)) missingNids.push(cachedCard.noteId);
                            }
                        } else {
                            for (const id of chunk) {
                                const note = noteCache.get(id);
                                const cids = noteCardsCache.get(id);
                                if (!note || !cids || cids.some((cid) => !cardCache.has(cid))) missingNids.push(id);
                            }
                        }
                        if (missingCids.length > 0 || missingNids.length > 0) {
                            const fetched = await batchFetch(missingNids, missingCids);
                            for (const note of fetched.notes) noteCache.set(note.id, note);
                            for (const card of fetched.cards) cardCache.set(card.id, card);
                            if (targetMode === "notes") {
                                for (const nid of missingNids) {
                                    const cids = fetched.cards.filter((c) => c.noteId === nid).map((c) => c.id);
                                    if (cids.length > 0 || noteCardsCache.has(nid)) noteCardsCache.set(nid, cids);
                                }
                            }
                        }
                    }
                    const built = await Promise.all(
                        chunk.map(async (id) => {
                            try {
                                if (targetMode === "cards") {
                                    const card = cardCache.get(id) ?? (await s.getCard(id));
                                    const note = noteCache.get(card.noteId) ?? (await s.getNote(card.noteId));
                                    const nt = await getNt(note.notetypeId);
                                    const rawField = note.fields[nt?.sortFieldIdx ?? 0] ?? note.fields[0] ?? "";
                                    const sortFieldText = stripHtmlLocally(rawField);
                                    return buildCardRow(card, note, {
                                        mode: "cards",
                                        timing: t,
                                        deckNameById: deckMap,
                                        notetype: nt,
                                        sortFieldText,
                                    });
                                }
                                const note = noteCache.get(id) ?? (await s.getNote(id));
                                let cardIds = noteCardsCache.get(id);
                                let noteCards: BrowseCard[];
                                if (cardIds && cardIds.every((cid) => cardCache.has(cid))) {
                                    noteCards = cardIds.map((cid) => cardCache.get(cid)).filter((c): c is BrowseCard => !!c);
                                } else {
                                    if (!cardIds) cardIds = await s.cardsOfNote(id);
                                    const fetchedCards = await Promise.all(
                                        cardIds.map((cid) => cardCache.get(cid) ?? s.getCard(cid).catch(() => null)),
                                    );
                                    noteCards = fetchedCards.filter((c): c is BrowseCard => c !== null);
                                    noteCardsCache.set(id, noteCards.map((c) => c.id));
                                }
                                const nt = await getNt(note.notetypeId);
                                const rawField = note.fields[nt?.sortFieldIdx ?? 0] ?? note.fields[0] ?? "";
                                const sortFieldText = stripHtmlLocally(rawField);
                                return buildNoteRow(note, noteCards, {
                                    mode: "notes",
                                    timing: t,
                                    deckNameById: deckMap,
                                    notetype: nt,
                                    sortFieldText,
                                });
                            } catch (err) {
                                if (firstRowError == null) firstRowError = err;
                                return null;
                            }
                        }),
                    );
                    if (seq !== searchSeqRef.current) return null;
                    for (const row of built) if (row) results.set(row.key, row);
                    const nowMs = performance.now();
                    if (i === 0 || i + CHUNK >= ids.length || nowMs - lastPartialFlush >= PARTIAL_FLUSH_MS) {
                        lastPartialFlush = nowMs;
                        const partial = ids.map((id) => results.get(id)).filter((r): r is RowModel => !!r);
                        setRows(partial);
                    }
                }
                if (seq !== searchSeqRef.current) return null;
                if (ids.length > 0 && results.size === 0 && firstRowError != null) {
                    throw firstRowError;
                }
                const finalRows = ids.map((id) => results.get(id)).filter((r): r is RowModel => !!r);
                setRows(finalRows);
                setLoading(false);
                if (opts.addHistory !== false) pushHistory(searchText);
                void refreshUndo(s);

                setSelected((prev) => {
                    const valid = new Set(finalRows.map((r) => r.key));
                    const arranged = sortRows(finalRows, sortByModeRef.current[targetMode], targetMode, t.daysElapsed);
                    const next = new Set<number>();
                    let focus: number | null = null;
                    if (opts.keepSelection) {
                        for (const k of prev) if (valid.has(k)) next.add(k);
                        if (currentKeyRef.current != null && next.has(currentKeyRef.current)) focus = currentKeyRef.current;
                    }
                    if (opts.selectNoteId != null) {
                        const row = arranged.find((r) => r.note.id === opts.selectNoteId);
                        if (row) {
                            next.clear();
                            next.add(row.key);
                            focus = row.key;
                        }
                    }
                    if (next.size === 0 && arranged.length > 0) {
                        const first = arranged[0];
                        next.add(first.key);
                        focus = first.key;
                    }
                    if (focus != null) anchorRef.current = focus;
                    else anchorRef.current = null;
                    setCurrentKey(focus);
                    return next;
                });
                return finalRows;
            } catch (err) {
                if (seq !== searchSeqRef.current) return null;
                setError(errorMessage(err));
                setLoading(false);
                return null;
            }
        },
        [pushHistory, refreshUndo],
    );

    const patchRowsAfterSave = useCallback(
        async (note: BrowseNote, fields: string[], tags: string[], notetype: BrowseNotetype | null) => {
            const s = sourceRef.current;
            if (!s) return;
            const rawField = fields[notetype?.sortFieldIdx ?? 0] ?? fields[0] ?? "";
            let sortFieldText = "";
            try {
                sortFieldText = await s.htmlToText(rawField);
            } catch {
                sortFieldText = rawField;
            }
            const now = Math.floor(Date.now() / 1000);
            const updatedNote: BrowseNote = { ...note, fields: [...fields], tags: [...tags], mtimeSecs: now };
            setRows((prev) =>
                prev.map((r) => {
                    if (r.note.id !== note.id) return r;
                    const next: RowModel = {
                        ...r,
                        note: { ...r.note, fields: [...fields], tags: [...tags], mtimeSecs: now },
                        sortField: sortFieldText,
                        tagsText: tags.join(" "),
                        modifiedText: formatDateTime(now),
                    };
                    next.marked = tags.some((t) => t.toLowerCase() === "marked");
                    next.colorClass = rowColorClass(modeRef.current, r.card, updatedNote);
                    return next;
                }),
            );
        },
        [],
    );

    const persistDraft = useCallback(
        async (current: EditorDraft, opts: { silent?: boolean; notice?: string } = {}): Promise<boolean> => {
            if (!isDraftDirty(current)) return true;
            const s = sourceRef.current;
            if (!s) return false;
            if (savingRef.current) return false;
            savingRef.current = true;
            setSavingDraft(true);
            try {
                const fields = [...current.fields];
                const tags = [...current.tags];
                const updatedNote: BrowseNote = { ...current.base, fields, tags };
                await s.updateNotes([updatedNote]);
                noteCacheRef.current.delete(updatedNote.id);
                cardCacheRef.current.clear();
                noteCardsCacheRef.current.clear();
                await patchRowsAfterSave(updatedNote, fields, tags, current.notetype);
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                const d = draftRef.current;
                if (d && d.noteId === current.noteId) {
                    const fresh: EditorDraft =
                        d.fields === current.fields && d.tags === current.tags
                            ? {
                                  ...d,
                                  base: { ...updatedNote, mtimeSecs: Math.floor(Date.now() / 1000) },
                                  fields: [...fields],
                                  tags: [...tags],
                                  originalFields: [...fields],
                                  originalTags: [...tags],
                              }
                            : { ...d, originalFields: [...fields], originalTags: [...tags] };
                    draftRef.current = fresh;
                    setDraft(fresh);
                }
                if (!opts.silent) {
                    showNotice("info", opts.notice ?? "已保存。");
                }
                const row = rowsRef.current.find((r) => r.note.id === current.noteId);
                onCardUpdatedRef.current?.(row?.card?.id ?? undefined);
                void refreshUndo(s);
                return true;
            } catch (err) {
                showNotice("error", `保存失败：${errorMessage(err)}`);
                return false;
            } finally {
                savingRef.current = false;
                setSavingDraft(false);
            }
        },
        [patchRowsAfterSave, refreshUndo, showNotice],
    );

    const saveDraftForAction = useCallback(async (): Promise<boolean> => {
        const d = draftRef.current;
        if (!d || !isDraftDirty(d)) return true;
        return persistDraft(d, { silent: true });
    }, [persistDraft]);

    const closeDialog = useCallback(() => setDialog({ kind: "none" }), []);

    const refreshAfterMutation = useCallback(
        async (s: BrowseDataSource, opts: { keepSelection?: boolean; selectNoteId?: number | null } = {}) => {
            noteCacheRef.current.clear();
            cardCacheRef.current.clear();
            noteCardsCacheRef.current.clear();
            const finalRows = await executeSearch(s, committedSearchRef.current, modeRef.current, {
                keepSelection: opts.keepSelection !== false,
                addHistory: false,
                selectNoteId: opts.selectNoteId ?? null,
            });
            void loadSidebar(s);
            void refreshUndo(s);
            onCardUpdatedRef.current?.();
            return finalRows;
        },
        [executeSearch, loadSidebar, refreshUndo],
    );

    const runSimpleMutation = useCallback(
        async (label: string, fn: (s: BrowseDataSource) => Promise<void>, successNotice: string) => {
            const s = sourceRef.current;
            if (!s || busyRef.current) return;
            if (!(await saveDraftForAction())) return;
            busyRef.current = true;
            setBusyLabel(label);
            try {
                await fn(s);
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", successNotice);
            } catch (err) {
                showNotice("error", `${label}失败：${errorMessage(err)}`);
            } finally {
                busyRef.current = false;
                setBusyLabel(null);
            }
        },
        [refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const afterNoteAdded = useCallback(
        async (s: BrowseDataSource, noteId: number) => {
            const finalRows = await refreshAfterMutation(s, { keepSelection: false, selectNoteId: noteId });
            if ((!finalRows || !finalRows.some((r) => r.note.id === noteId)) && committedSearchRef.current.trim() !== "") {
                committedSearchRef.current = "";
                setCommittedSearch("");
                setSearchInput("");
                await refreshAfterMutation(s, { keepSelection: false, selectNoteId: noteId });
            }
        },
        [refreshAfterMutation],
    );

    /* ---- draft lifecycle: follow selection / refresh ---------------------- */

    const singleNoteId = singleRow?.note.id ?? null;
    useEffect(() => {
        const current = draftRef.current;
        if (!singleRow) {
            if (current) {
                if (isDraftDirty(current)) void persistDraft(current, { silent: true });
                draftRef.current = null;
                setDraft(null);
            }
            return;
        }
        if (current && current.noteId === singleRow.note.id) {
            if (isDraftDirty(current)) {
                if (current.base !== singleRow.note || current.notetype !== singleRow.notetype) {
                    const next = { ...current, base: singleRow.note, notetype: singleRow.notetype };
                    draftRef.current = next;
                    setDraft(next);
                }
                return;
            }
            const sameFields =
                current.fields.length === singleRow.note.fields.length &&
                current.fields.every((v, i) => v === singleRow.note.fields[i]);
            const sameTags =
                current.tags.length === singleRow.note.tags.length &&
                current.tags.every((v, i) => v === singleRow.note.tags[i]);
            if (!sameFields || !sameTags || current.base !== singleRow.note || current.notetype !== singleRow.notetype) {
                const next = buildDraft(singleRow);
                draftRef.current = next;
                setDraft(next);
            }
            return;
        }
        if (current && isDraftDirty(current)) void persistDraft(current, { silent: true });
        const next = buildDraft(singleRow);
        draftRef.current = next;
        setDraft(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [singleNoteId, singleRow]);

    /* ---- initial load ---------------------------------------------------- */

    useEffect(() => {
        let cancelled = false;
        let s: BrowseDataSource;
        try {
            s = resolveBrowseSource(dataSource);
        } catch (err) {
            setError(errorMessage(err));
            return;
        }
        sourceRef.current = s;
        setSource(s);
        noteCacheRef.current.clear();
        cardCacheRef.current.clear();
        noteCardsCacheRef.current.clear();
        const initial = committedSearchRef.current;
        void loadSidebar(s);
        void refreshUndo(s);
        void (async () => {
            // Official Anki keeps browser columns/sort/mode in the collection
            // config (`activeCols`, `activeNoteCols`, `sortType`, ...). Load them
            // before the first search so the browser mirrors the desktop client;
            // fall back to localStorage/defaults when no keys are stored yet.
            let prefs: BrowserStateRaw | null = null;
            if (s.getBrowserState) {
                try {
                    prefs = await s.getBrowserState();
                } catch {
                    prefs = null;
                }
            }
            if (cancelled) return;
            let nextMode: BrowseMode = "cards";
            const fallbackCols: Record<BrowseMode, ColumnKey[]> = initialColsRef.current ?? {
                cards: defaultColumns("cards"),
                notes: defaultColumns("notes"),
            };
            const fallbackSort: Record<BrowseMode, SortState> = initialSortRef.current ?? {
                cards: defaultSort("cards"),
                notes: defaultSort("notes"),
            };
            let nextCols = fallbackCols;
            let nextSort = fallbackSort;
            if (prefs) {
                const cardsCols = columnsFromOfficial(prefs.activeCols, "cards");
                const notesCols = columnsFromOfficial(prefs.activeNoteCols, "notes");
                nextCols = {
                    cards: cardsCols ?? fallbackCols.cards,
                    notes: notesCols ?? fallbackCols.notes,
                };
                const cardsSort = sortFromOfficial(prefs.sortType, prefs.sortBackwards, "cards");
                const notesSort = sortFromOfficial(prefs.noteSortType, prefs.browserNoteSortBackwards, "notes");
                nextSort = {
                    cards: cardsSort ?? fallbackSort.cards,
                    notes: notesSort ?? fallbackSort.notes,
                };
                if (prefs.browserTableShowNotesMode === true) nextMode = "notes";
                lsWrite(LS.columns, nextCols);
                lsWrite(LS.sort, nextSort);
            }
            modeRef.current = nextMode;
            sortByModeRef.current = nextSort;
            setMode(nextMode);
            setColumnsByMode(nextCols);
            setSortByMode(nextSort);
            await executeSearch(s, initial, nextMode, { addHistory: false });
        })();
        return () => {
            cancelled = true;
            void cancelled;
            searchSeqRef.current += 1;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dataSource]);


    // When the browser window regains focus, cards/notes may have been changed
    // by the main window (study/sync); drop row caches so the next search
    // fetches fresh data. Current rows are kept until then.
    useEffect(() => {
        const clearCaches = () => {
            noteCacheRef.current.clear();
            cardCacheRef.current.clear();
            noteCardsCacheRef.current.clear();
        };
        const onVisible = () => {
            if (!document.hidden) clearCaches();
        };
        window.addEventListener("focus", clearCaches);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            window.removeEventListener("focus", clearCaches);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, []);

    /* ---- preview rendering ------------------------------------------------ */

    useEffect(() => {
        if (tab !== "preview") return;
        if (!previewCardId) {
            setPreview({ cardId: null, status: "idle" });
            return;
        }
        const s = sourceRef.current;
        if (!s) return;
        const cached = previewCacheRef.current.get(previewCardId);
        if (cached) {
            setPreview({ cardId: previewCardId, status: "ready", data: cached });
            return;
        }
        const seq = ++previewSeqRef.current;
        setPreview({ cardId: previewCardId, status: "loading" });
        void (async () => {
            try {
                const data = await s.renderCard(previewCardId);
                if (seq !== previewSeqRef.current) return;
                previewCacheRef.current.set(previewCardId, data);
                setPreview({ cardId: previewCardId, status: "ready", data });
            } catch (err) {
                if (seq !== previewSeqRef.current) return;
                setPreview({ cardId: previewCardId, status: "error", error: errorMessage(err) });
            }
        })();
    }, [tab, previewCardId, previewBump]);

    const retryPreview = useCallback(() => {
        if (previewCardId == null) return;
        previewCacheRef.current.delete(previewCardId);
        setPreviewBump((v) => v + 1);
    }, [previewCardId]);

    useEffect(() => {
        setPreviewShowAnswer(false);
    }, [previewCardId]);

    /* ---- lazy question / answer columns ----------------------------------- */

    useEffect(() => {
        if (!columns.includes("question") && !columns.includes("answer")) return;
        const s = sourceRef.current;
        if (!s) return;
        const missing = rows.filter(
            (r) =>
                r.card &&
                (r.questionText === undefined || r.answerText === undefined) &&
                !qaInFlightRef.current.has(r.card.id),
        );
        if (missing.length === 0) return;
        for (const r of missing) qaInFlightRef.current.add(r.card!.id);
        const token = searchSeqRef.current;
        void (async () => {
            for (let i = 0; i < missing.length; i += 4) {
                const chunk = missing.slice(i, i + 4);
                await Promise.all(
                    chunk.map(async (row) => {
                        const cardId = row.card!.id;
                        try {
                            const data = previewCacheRef.current.get(cardId) ?? (await s.renderCard(cardId));
                            previewCacheRef.current.set(cardId, data);
                            const [q, a] = await Promise.all([
                                s.htmlToText(data.questionHtml),
                                s.htmlToText(data.answerHtml),
                            ]);
                            if (token !== searchSeqRef.current) return;
                            setRows((prev) =>
                                prev.map((r) =>
                                    r.card?.id === cardId ? { ...r, questionText: q, answerText: a } : r,
                                ),
                            );
                        } catch {
                            if (token !== searchSeqRef.current) return;
                            setRows((prev) =>
                                prev.map((r) =>
                                    r.card?.id === cardId ? { ...r, questionText: "", answerText: "" } : r,
                                ),
                            );
                        } finally {
                            qaInFlightRef.current.delete(cardId);
                            if (token !== searchSeqRef.current) setQaTick((v) => v + 1);
                        }
                    }),
                );
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [columns, rows, qaTick]);

    /* ---- search helpers --------------------------------------------------- */

    const focusSearch = useCallback(() => {
        setSidebarVisible(true);
        setHistoryOpen(false);
        setFocusSearchTick((t) => t + 1);
    }, []);

    const focusSidebarFilter = useCallback(() => {
        setSidebarVisible(true);
        setFocusFilterTick((t) => t + 1);
    }, []);

    useEffect(() => {
        if (focusSearchTick === 0) return;
        const id = window.setTimeout(() => {
            const el = searchInputRef.current;
            if (el) {
                el.focus();
                el.select();
            }
        }, 0);
        return () => window.clearTimeout(id);
    }, [focusSearchTick]);

    useEffect(() => {
        if (focusFilterTick === 0) return;
        const id = window.setTimeout(() => {
            const el = sidebarFilterRef.current;
            if (el) {
                el.focus();
                el.select();
            }
        }, 0);
        return () => window.clearTimeout(id);
    }, [focusFilterTick]);

    const runSearch = useCallback(
        (text: string, opts: { addHistory?: boolean } = {}) => {
            const s = sourceRef.current;
            if (!s) return;
            committedSearchRef.current = text;
            setCommittedSearch(text);
            setHistoryOpen(false);
            setRowMenu(null);
            void executeSearch(s, text, modeRef.current, {
                keepSelection: false,
                addHistory: opts.addHistory !== false,
            });
        },
        [executeSearch],
    );

    // In-page screens reuse the same BrowsePanel when openWindow("browse", {search})
    // is called again (e.g. from the stats dialogs). Re-run the search whenever
    // the host passes a different initialSearch value.
    const appliedInitialSearchRef = useRef(initialSearch ?? "");
    useEffect(() => {
        const next = initialSearch ?? "";
        if (next === appliedInitialSearchRef.current) return;
        if (!sourceRef.current) return;
        appliedInitialSearchRef.current = next;
        setSearchInput(next);
        runSearch(next, { addHistory: false });
    }, [initialSearch, source, runSearch]);

    const submitSearch = useCallback(() => {
        runSearch(searchInput);
    }, [runSearch, searchInput]);

    const clearSearch = useCallback(() => {
        setSearchInput("");
        runSearch("", { addHistory: false });
    }, [runSearch]);

    const switchMode = useCallback(
        async (next: BrowseMode) => {
            if (next === modeRef.current) return;
            const s = sourceRef.current;
            if (!s) return;
            if (!(await saveDraftForAction())) return;
            modeRef.current = next;
            setMode(next);
            setSelected(new Set());
            setCurrentKey(null);
            anchorRef.current = null;
            setRowMenu(null);
            const s2 = sourceRef.current;
            if (s2?.setBrowserConfig) {
                void s2.setBrowserConfig({ browserTableShowNotesMode: next === "notes" }).catch(() => undefined);
            }
            await executeSearch(s, committedSearchRef.current, next, { addHistory: false });
        },
        [executeSearch, saveDraftForAction],
    );

    /* ---- selection / navigation ------------------------------------------ */

    // Rows are virtualised in ResultTable; scroll by index rather than by DOM
    // node (the target row may not be rendered yet).
    const scrollIndexIntoView = useCallback((index: number) => {
        const scroller = tableScrollRef.current;
        if (!scroller) return;
        window.requestAnimationFrame(() => {
            const headerH = 22;
            const rowH = 22;
            const top = headerH + index * rowH;
            const bottom = top + rowH;
            if (top - headerH < scroller.scrollTop) {
                scroller.scrollTop = Math.max(0, top - headerH);
            } else if (bottom > scroller.scrollTop + scroller.clientHeight) {
                scroller.scrollTop = bottom - scroller.clientHeight;
            }
        });
    }, []);

    const moveToIndex = useCallback(
        (nextIdx: number, extend: boolean) => {
            const list = sortedRowsRef.current;
            if (list.length === 0) return;
            const clamped = Math.max(0, Math.min(list.length - 1, nextIdx));
            const nextKey = list[clamped].key;
            if (extend) {
                const anchorKey = anchorRef.current ?? currentKeyRef.current ?? nextKey;
                const anchorIdx = findRowIndex(list, anchorKey);
                const base = anchorIdx < 0 ? clamped : anchorIdx;
                const from = Math.min(base, clamped);
                const to = Math.max(base, clamped);
                const next = new Set<number>();
                for (let i = from; i <= to; i++) next.add(list[i].key);
                setSelected(next);
            } else {
                setSelected(new Set([nextKey]));
                anchorRef.current = nextKey;
            }
            setCurrentKey(nextKey);
            scrollIndexIntoView(clamped);
        },
        [scrollIndexIntoView],
    );

    const moveCurrent = useCallback(
        (delta: number, extend: boolean) => {
            const list = sortedRowsRef.current;
            if (list.length === 0) return;
            let idx = findRowIndex(list, currentKeyRef.current);
            if (idx < 0) idx = delta > 0 ? -1 : list.length;
            moveToIndex(idx + delta, extend);
        },
        [moveToIndex],
    );

    const moveToEdge = useCallback(
        (edge: "first" | "last", extend: boolean) => {
            const list = sortedRowsRef.current;
            if (list.length === 0) return;
            moveToIndex(edge === "first" ? 0 : list.length - 1, extend);
        },
        [moveToIndex],
    );

    const selectAll = useCallback(() => {
        const list = sortedRowsRef.current;
        if (list.length === 0) return;
        setSelected(new Set(list.map((r) => r.key)));
        if (currentKeyRef.current == null) {
            setCurrentKey(list[0].key);
            anchorRef.current = list[0].key;
        }
    }, []);

    const invertSelection = useCallback(() => {
        const list = sortedRowsRef.current;
        if (list.length === 0) return;
        const prev = selectedRef.current;
        const next = new Set<number>();
        for (const row of list) if (!prev.has(row.key)) next.add(row.key);
        setSelected(next);
        if (next.size === 0) setCurrentKey(null);
    }, []);

    const previewPrev = useCallback(() => {
        if (previewShowAnswer && !previewOnlyBack) {
            setPreviewShowAnswer(false);
            return;
        }
        const list = sortedRowsRef.current;
        const idx = list.findIndex((r) => r.key === currentKeyRef.current);
        if (idx > 0) moveCurrent(-1, false);
    }, [moveCurrent, previewOnlyBack, previewShowAnswer]);

    const previewNext = useCallback(() => {
        if (!previewOnlyBack && !previewShowAnswer) {
            setPreviewShowAnswer(true);
            return;
        }
        const list = sortedRowsRef.current;
        const idx = list.findIndex((r) => r.key === currentKeyRef.current);
        if (idx >= 0 && idx < list.length - 1) moveCurrent(1, false);
    }, [moveCurrent, previewOnlyBack, previewShowAnswer]);

    const selectOnly = useCallback((key: number) => {
        setSelected(new Set([key]));
        setCurrentKey(key);
        anchorRef.current = key;
    }, []);

    const handleRowClick = useCallback(
        (key: number, e: React.MouseEvent<HTMLTableRowElement>) => {
            const list = sortedRowsRef.current;
            if (e.shiftKey) {
                const anchorKey = anchorRef.current ?? currentKeyRef.current ?? key;
                const anchorIdx = findRowIndex(list, anchorKey);
                const keyIdx = findRowIndex(list, key);
                if (anchorIdx >= 0 && keyIdx >= 0) {
                    const from = Math.min(anchorIdx, keyIdx);
                    const to = Math.max(anchorIdx, keyIdx);
                    const next = new Set<number>();
                    for (let i = from; i <= to; i++) next.add(list[i].key);
                    setSelected(next);
                } else {
                    setSelected(new Set([key]));
                    anchorRef.current = key;
                }
                setCurrentKey(key);
                return;
            }
            if (e.ctrlKey || e.metaKey) {
                const next = new Set(selectedRef.current);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                setSelected(next);
                setCurrentKey(key);
                anchorRef.current = key;
                return;
            }
            selectOnly(key);
        },
        [selectOnly],
    );

    const handleRowDoubleClick = useCallback((_row: RowModel) => {
        setTab("preview");
    }, []);

    /* ---- sorting / columns ------------------------------------------------ */

    const handleSort = useCallback((key: ColumnKey) => {
        if (!isColumnSortable(key, modeRef.current)) return;
        setSortByMode((prev) => {
            const current = prev[modeRef.current];
            const def = COLUMN_BY_KEY[key];
            const nextSort: SortState =
                current.key === key
                    ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
                    : { key, dir: def.defaultDir };
            const updated = { ...prev, [modeRef.current]: nextSort };
            lsWrite(LS.sort, updated);
            const s = sourceRef.current;
            if (s?.setBrowserConfig) {
                const notes = modeRef.current === "notes";
                void s
                    .setBrowserConfig(
                        notes
                            ? { noteSortType: toOfficialColumnKey(nextSort.key), browserNoteSortBackwards: nextSort.dir === "desc" }
                            : { sortType: toOfficialColumnKey(nextSort.key), sortBackwards: nextSort.dir === "desc" },
                    )
                    .catch(() => undefined);
            }
            return updated;
        });
    }, []);

    const toggleColumn = useCallback((key: ColumnKey) => {
        setColumnsByMode((prev) => {
            const current = prev[modeRef.current];
            let next: ColumnKey[];
            if (current.includes(key)) {
                if (current.length === 1) return prev;
                next = current.filter((k) => k !== key);
            } else {
                // Official toggle appends newly enabled columns at the end.
                next = [...current, key];
            }
            const updated = { ...prev, [modeRef.current]: next };
            lsWrite(LS.columns, updated);
            const s = sourceRef.current;
            if (s?.setBrowserConfig) {
                const official = next.map(toOfficialColumnKey);
                void s
                    .setBrowserConfig(modeRef.current === "notes" ? { activeNoteCols: official } : { activeCols: official })
                    .catch(() => undefined);
            }
            return updated;
        });
    }, []);

    /* ---- actions ---------------------------------------------------------- */

    const focusTable = useCallback(() => {
        tableScrollRef.current?.focus();
    }, []);

    const focusSearchFromMenu = useCallback(() => {
        focusSearch();
    }, [focusSearch]);

    const handleUndo = useCallback(() => {
        if (busyRef.current) return;
        void runSimpleMutation("撤销", async (s) => { await s.undo(); }, "已撤销。");
    }, [runSimpleMutation]);

    const handleRedo = useCallback(() => {
        if (busyRef.current) return;
        void runSimpleMutation("恢复", async (s) => { await s.redo(); }, "已恢复。");
    }, [runSimpleMutation]);

    const toggleSuspend = useCallback(() => {
        const cardIds = selectedCardIdsRef.current;
        if (cardIds.length === 0) return;
        const rowsNow = selectedRowsRef.current;
        const allSusp = rowsNow.length > 0 && rowsNow.every((r) => r.cards.length > 0 && r.cards.every(isSuspendedCard));
        if (allSusp) {
            void runSimpleMutation("取消暂停", async (s) => { await s.restoreCards(cardIds); }, "已取消暂停。");
        } else {
            void runSimpleMutation("暂停", async (s) => { await s.buryOrSuspend(cardIds, "suspend"); }, "已暂停。");
        }
    }, [runSimpleMutation]);

    const toggleBury = useCallback(() => {
        const cardIds = selectedCardIdsRef.current;
        if (cardIds.length === 0) return;
        const rowsNow = selectedRowsRef.current;
        const allB = rowsNow.length > 0 && rowsNow.every((r) => r.cards.length > 0 && r.cards.every(isBuriedCard));
        if (allB) {
            void runSimpleMutation("取消搁置", async (s) => { await s.restoreCards(cardIds); }, "已取消搁置。");
        } else {
            void runSimpleMutation("搁置", async (s) => { await s.buryOrSuspend(cardIds, "bury"); }, "已搁置。");
        }
    }, [runSimpleMutation]);

    const toggleMarked = useCallback(() => {
        const noteIds = selectedNoteIdsRef.current;
        if (noteIds.length === 0) return;
        const rowsNow = selectedRowsRef.current;
        const markedNow = rowsNow.length > 0 && rowsNow.every((r) => r.marked);
        if (markedNow) {
            void runSimpleMutation("移除标记", async (s) => { await s.removeNoteTags(noteIds, "marked"); }, "已移除标记。");
        } else {
            void runSimpleMutation("添加标记", async (s) => { await s.addNoteTags(noteIds, "marked"); }, "已添加标记。");
        }
    }, [runSimpleMutation]);

    const applyFlag = useCallback(
        (flag: number) => {
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) return;
            void runSimpleMutation(
                flag === 0 ? "清除旗标" : "设置旗标",
                async (s) => { await s.setFlag(cardIds, flag); },
                flag === 0 ? "已清除旗标。" : `已设置旗标：${flagLabel(flag)}。`,
            );
        },
        [runSimpleMutation],
    );

    const openAddTag = useCallback(() => {
        if (selectedNoteIdsRef.current.length === 0) return;
        setDialog({ kind: "addTag" });
    }, []);

    const openRemoveTag = useCallback(() => {
        if (selectedNoteIdsRef.current.length === 0) return;
        setDialog({ kind: "removeTag" });
    }, []);

    const openChooseDeck = useCallback(() => {
        if (selectedCardIdsRef.current.length === 0) return;
        setDialog({ kind: "chooseDeck" });
    }, []);

    const openCardInfo = useCallback(() => {
        if (currentKeyRef.current == null) return;
        setDialog({ kind: "cardInfo" });
    }, []);

    const openDeleteNotes = useCallback(() => {
        const noteIds = selectedNoteIdsRef.current;
        if (noteIds.length === 0) return;
        setDialog({ kind: "deleteNotes", noteIds });
    }, []);

    const openRemoveCards = useCallback(() => {
        const cardIds = selectedCardIdsRef.current;
        if (cardIds.length === 0) return;
        setDialog({ kind: "removeCards", cardIds });
    }, []);

    const openFindReplace = useCallback(() => {
        if (selectedNoteIdsRef.current.length === 0) return;
        setDialog({ kind: "findReplace" });
    }, []);

    const handleAddNote = useCallback(() => {
        if (busyRef.current) return;
        if (onAddNoteRef.current) {
            onAddNoteRef.current();
            return;
        }
        setDialog({ kind: "addNote" });
    }, []);

    const handleSave = useCallback(() => {
        const d = draftRef.current;
        if (!d || !isDraftDirty(d) || savingRef.current) return;
        void persistDraft(d, { silent: false });
    }, [persistDraft]);

    // The original browser editor saves automatically (no explicit save button).
    useEffect(() => {
        if (!draft || !isDraftDirty(draft) || savingDraft) return;
        const timer = window.setTimeout(() => {
            void persistDraft(draft, { silent: true });
        }, 700);
        return () => window.clearTimeout(timer);
    }, [draft, savingDraft, persistDraft]);

    const focusNoteEditor = useCallback(() => {
        setTab("fields");
        window.requestAnimationFrame(() => editorRef.current?.focusFirstField());
    }, []);

    const adjustZoom = useCallback((delta: number) => {
        setPreviewZoom((v) => Math.min(2, Math.max(0.5, Math.round((v + delta) * 10) / 10)));
    }, []);

    const openHelp = useCallback(() => {
        window.open("https://docs.ankiweb.net/browsing.html", "_blank", "noopener,noreferrer");
    }, []);

    useEffect(() => {
        if (typeof document === "undefined") return;
        const onChange = () => setBrowserFullscreen(!!document.fullscreenElement);
        document.addEventListener("fullscreenchange", onChange);
        onChange();
        return () => document.removeEventListener("fullscreenchange", onChange);
    }, []);

    const toggleFullscreen = useCallback(() => {
        if (standalone) {
            try {
                if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
                else void document.documentElement.requestFullscreen?.().catch(() => undefined);
            } catch {
                /* Fullscreen API unavailable */
            }
        } else {
            setMaximized((v) => !v);
        }
    }, [standalone]);

    const unavailable = useCallback(
        (label: string) => {
            showNotice("info", `「${label}」在当前版本中暂不可用。`);
        },
        [showNotice],
    );

    /* ---- dialog confirm handlers ----------------------------------------- */

    const doAddTags = useCallback(
        async (raw: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const noteIds = selectedNoteIdsRef.current;
            if (noteIds.length === 0) throw new Error("未选中笔记。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("添加标签");
            try {
                await s.addNoteTags(noteIds, raw.trim());
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", "已添加标签。");
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doRemoveTags = useCallback(
        async (raw: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const noteIds = selectedNoteIdsRef.current;
            if (noteIds.length === 0) throw new Error("未选中笔记。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("删除标签");
            try {
                await s.removeNoteTags(noteIds, raw.trim());
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", "已删除标签。");
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doSaveSearch = useCallback(
        async (name: string) => {
            const trimmed = name.trim();
            if (!trimmed) throw new Error("请输入名称。");
            setSavedSearches((prev) => {
                const next = [...prev.filter((item) => item.name !== trimmed), { name: trimmed, search: committedSearchRef.current }];
                lsWrite(LS.saved, next);
                return next;
            });
            closeDialog();
            showNotice("info", `已保存搜索条件「${trimmed}」。`);
        },
        [closeDialog, showNotice],
    );

    const doSetDeck = useCallback(
        async (deckId: number) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) throw new Error("未选中卡片。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("更改所属牌组");
            try {
                await s.setDeck(cardIds, deckId);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", "已更改所属牌组。");
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doDeleteNotes = useCallback(
        async (noteIds: number[]) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            setBusyLabel("删除笔记");
            try {
                await s.removeNotes(noteIds);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                setSelected(new Set());
                setCurrentKey(null);
                anchorRef.current = null;
                await refreshAfterMutation(s, { keepSelection: false });
                showNotice("info", `已删除 ${noteIds.length} 条笔记。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const doRemoveCards = useCallback(
        async (cardIds: number[]) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            setBusyLabel("移除卡片");
            try {
                await s.removeCards(cardIds);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: false });
                showNotice("info", `已移除 ${cardIds.length} 张卡片。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const doClearUnusedTags = useCallback(async () => {
        const s = sourceRef.current;
        if (!s) throw new Error("数据源未就绪。");
        setBusyLabel("删除未使用的标签");
        try {
            await s.clearUnusedTags();
            closeDialog();
            await refreshAfterMutation(s, { keepSelection: true });
            showNotice("info", "已删除未使用的标签。");
        } finally {
            setBusyLabel(null);
        }
    }, [closeDialog, refreshAfterMutation, showNotice]);

    const doFindReplace = useCallback(
        async (args: Omit<FindAndReplaceArgs, "noteIds">) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const noteIds = selectedNoteIdsRef.current;
            if (noteIds.length === 0) throw new Error("未选中笔记。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("查找并替换");
            try {
                const count = await s.findAndReplace({ ...args, noteIds });
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", count > 0 ? `已替换 ${count} 处。` : "未找到匹配内容。");
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const openExportCsv = useCallback((csvKind: "notes" | "cards") => {
        setDialog({ kind: "exportCsv", csvKind });
    }, []);

    const doExportCsv = useCallback(
        async (kind: "notes" | "cards", opts: ExportCsvOptions) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const rowsNow = rowsRef.current;
            const allNoteIds = Array.from(new Set(rowsNow.map((r) => r.note.id)));
            const allCardIds = Array.from(new Set(rowsNow.flatMap((r) => r.cards.map((c) => c.id))));
            const fullOpts: ExportCsvOptions = {
                ...opts,
                noteIds: opts.scope === "selected" ? selectedNoteIdsRef.current : allNoteIds,
                cardIds: opts.scope === "selected" ? selectedCardIdsRef.current : allCardIds,
            };
            if (!fullOpts.wholeCollection) {
                if (kind === "notes" && fullOpts.noteIds.length === 0) throw new Error("没有可导出的笔记。");
                if (kind === "cards" && fullOpts.cardIds.length === 0) throw new Error("没有可导出的卡片。");
            }
            setBusyLabel("导出");
            try {
                const result = await s.exportCsv(kind, fullOpts);
                const stamp = fileStamp();
                const fileName = `${kind === "notes" ? "笔记" : "卡片"}-${stamp}.txt`;
                downloadBytes(result.bytes, fileName, "text/plain;charset=utf-8");
                closeDialog();
                showNotice(
                    "info",
                    `已导出 ${result.count} ${kind === "notes" ? "条笔记" : "张卡片"}（${fileName}）。`,
                );
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, showNotice],
    );

    const openChangeNotetype = useCallback(() => {
        if (selectedNoteIdsRef.current.length === 0) return;
        setDialog({ kind: "changeNotetype" });
    }, []);

    const handleNotetypeChanged = useCallback(
        (newNotetypeId: number, count: number) => {
            void newNotetypeId;
            closeDialog();
            const s = sourceRef.current;
            if (!s) return;
            void (async () => {
                setBusyLabel("更改笔记模板");
                try {
                    notetypeCacheRef.current.clear();
                    previewCacheRef.current.clear();
                    setPreviewBump((v) => v + 1);
                    await refreshAfterMutation(s, { keepSelection: true });
                    showNotice("info", `已更新 ${count} 条笔记。`);
                } catch (err) {
                    showNotice("error", `更改笔记模板后刷新失败：${errorMessage(err)}`);
                } finally {
                    setBusyLabel(null);
                }
            })();
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const openFindDuplicates = useCallback(() => {
        setDialog({ kind: "findDuplicates" });
    }, []);

    const handleDuplicateSearch = useCallback(
        (noteIds: number[]) => {
            closeDialog();
            if (noteIds.length === 0) return;
            const text = `nid:${noteIds.join(",")}`;
            setSearchInput(text);
            runSearch(text);
        },
        [closeDialog, runSearch],
    );

    const handleTagDuplicates = useCallback(
        (noteIds: number[]) => {
            closeDialog();
            if (noteIds.length === 0) return;
            void runSimpleMutation(
                "标记重复项",
                async (s) => {
                    await s.addNoteTags(noteIds, "复制");
                },
                `已为 ${noteIds.length} 条笔记添加标签「复制」。`,
            );
        },
        [closeDialog, runSimpleMutation],
    );

    const doSetDueDate = useCallback(
        async (raw: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) throw new Error("未选中卡片。");
            const days = raw.trim();
            if (!days) throw new Error("请输入天数。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("设置到期日");
            try {
                await s.setDueDate(cardIds, days);
                lsWrite(LS.setDue, days);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已为 ${cardIds.length} 张卡片设置到期日。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doGradeNow = useCallback(
        async (rating: GradeRating) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) throw new Error("未选中卡片。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("立即评分");
            try {
                await s.gradeNow(cardIds, rating);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已评分 ${cardIds.length} 张卡片。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doResetCards = useCallback(
        async (opts: { restorePosition: boolean; resetCounts: boolean }) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) throw new Error("未选中卡片。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("重置卡片");
            try {
                await s.resetCards(cardIds, opts);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已重置 ${cardIds.length} 张卡片。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const doReposition = useCallback(
        async (opts: { startingFrom: number; stepSize: number; randomize: boolean; shiftExisting: boolean }) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const cardIds = selectedCardIdsRef.current;
            if (cardIds.length === 0) throw new Error("未选中卡片。");
            if (!(await saveDraftForAction())) throw new Error("保存当前编辑失败。");
            setBusyLabel("重排位置");
            try {
                const count = await s.sortCards(cardIds, opts);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已更改 ${count} 张新卡片的位置。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, saveDraftForAction, showNotice],
    );

    const handleFilteredDeckCreated = useCallback(
        (_deckId: number, name: string) => {
            closeDialog();
            const s = sourceRef.current;
            if (!s) return;
            void (async () => {
                setBusyLabel("刷新牌组");
                try {
                    await loadSidebar(s);
                    await executeSearch(s, committedSearchRef.current, modeRef.current, {
                        keepSelection: true,
                        addHistory: false,
                    });
                    try {
                        void useAppStore.getState().refreshAll();
                    } catch {
                        /* main window refresh is best effort */
                    }
                    showNotice("info", `已创建筛选牌组「${name}」。`);
                } catch (err) {
                    showNotice("error", `创建筛选牌组后刷新失败：${errorMessage(err)}`);
                } finally {
                    setBusyLabel(null);
                }
            })();
        },
        [closeDialog, executeSearch, loadSidebar, showNotice],
    );

    const doRenameTag = useCallback(
        async (tagName: string, raw: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const next = raw.trim();
            if (!next) throw new Error("标签名称不能为空。");
            if (next === tagName) throw new Error("新名称与当前名称相同。");
            if (next.startsWith("::") || next.endsWith("::") || next.split("::").some((part) => !part.trim())) {
                throw new Error("标签名称无效。");
            }
            setBusyLabel("重命名标签");
            try {
                const count = await s.renameTag(tagName, next);
                closeDialog();
                if (count === 0) {
                    showNotice("info", "无法重命名没有笔记的标签。");
                    return;
                }
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已更新 ${count} 条笔记。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const doDeleteTag = useCallback(
        async (tagName: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            setBusyLabel("删除标签");
            try {
                await s.removeTag(tagName);
                closeDialog();
                await refreshAfterMutation(s, { keepSelection: true });
                showNotice("info", `已删除标签「${tagName}」。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const doRenameDeck = useCallback(
        async (deckId: number, raw: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            const next = raw.trim();
            if (!next) throw new Error("牌组名称不能为空。");
            if (next.split("::").some((part) => !part.trim())) throw new Error("牌组名称无效。");
            setBusyLabel("重命名牌组");
            try {
                await s.renameDeck(deckId, next);
                closeDialog();
                await refreshAfterMutation(s, { keepSelection: true });
                try {
                    void useAppStore.getState().refreshAll();
                } catch {
                    /* best effort */
                }
                showNotice("info", `已重命名牌组为「${next}」。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const doDeleteDeck = useCallback(
        async (deckId: number, deckName: string) => {
            const s = sourceRef.current;
            if (!s) throw new Error("数据源未就绪。");
            setBusyLabel("删除牌组");
            try {
                await s.removeDeck(deckId);
                closeDialog();
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await refreshAfterMutation(s, { keepSelection: false });
                try {
                    void useAppStore.getState().refreshAll();
                } catch {
                    /* best effort */
                }
                showNotice("info", `已删除牌组「${deckName}」。`);
            } finally {
                setBusyLabel(null);
            }
        },
        [closeDialog, refreshAfterMutation, showNotice],
    );

    const updateSavedSearch = useCallback(
        (name: string) => {
            setSavedSearches((prev) => {
                const next = prev.map((item) =>
                    item.name === name ? { ...item, search: committedSearchRef.current } : item,
                );
                lsWrite(LS.saved, next);
                return next;
            });
            setSidebarMenu(null);
            showNotice("info", `已将「${name}」更新为当前搜索条件。`);
        },
        [showNotice],
    );

    const deleteSavedSearch = useCallback((name: string) => {
        setSavedSearches((prev) => {
            const next = prev.filter((item) => item.name !== name);
            lsWrite(LS.saved, next);
            return next;
        });
        setSidebarMenu(null);
    }, []);

    const manageNotetypes = useCallback(
        (notetypeId?: number) => {
            setSidebarMenu(null);
            try {
                const store = useAppStore.getState();
                store.openDialog("noteTypes", notetypeId != null ? { initialNotetypeId: notetypeId } : {});
            } catch {
                showNotice("error", "无法打开笔记模板管理器。");
                return;
            }
            // Wait for the app dialog to appear and then close, then refresh our data.
            let sawDialog = false;
            let elapsed = 0;
            const timer = window.setInterval(() => {
                elapsed += 150;
                const layer = document.querySelector(".ui-dialog-layer");
                if (layer) {
                    sawDialog = true;
                } else if (sawDialog || elapsed > 900) {
                    window.clearInterval(timer);
                    const s = sourceRef.current;
                    if (!s) return;
                    notetypeCacheRef.current.clear();
                    previewCacheRef.current.clear();
                    void loadSidebar(s);
                    void refreshAfterMutation(s, { keepSelection: true });
                }
                if (elapsed > 180000) window.clearInterval(timer);
            }, 150);
        },
        [loadSidebar, refreshAfterMutation, showNotice],
    );

    const openCreateFiltered = useCallback(() => {
        setDialog({ kind: "createFiltered" });
    }, []);

    const buildSidebarTargetEntries = (target: SidebarContextTarget): MenuEntry[] => {
        const noteCount = selectedNoteIdsRef.current.length;
        if (target.type === "savedRoot") {
            return [
                {
                    label: "保存当前搜索条件…",
                    onSelect: () => {
                        setSidebarMenu(null);
                        setDialog({ kind: "saveSearch" });
                    },
                    testId: "sidebar-save-search",
                },
            ];
        }
        if (target.type === "tag") {
            return [
                {
                    label: "搜索",
                    onSelect: () => {
                        setSidebarMenu(null);
                        setSearchInput(tagSearch(target.fullName));
                        runSearch(tagSearch(target.fullName));
                    },
                    testId: "sidebar-menu-search",
                },
                {
                    label: "添加到选中的笔记",
                    disabled: noteCount === 0,
                    onSelect: () => {
                        setSidebarMenu(null);
                        const ids = selectedNoteIdsRef.current;
                        void runSimpleMutation(
                            "添加标签",
                            async (s) => {
                                await s.addNoteTags(ids, target.fullName);
                            },
                            `已为 ${ids.length} 条笔记添加标签「${target.fullName}」。`,
                        );
                    },
                    testId: "sidebar-menu-add-to-notes",
                },
                {
                    label: "从选中的笔记中删除",
                    disabled: noteCount === 0,
                    onSelect: () => {
                        setSidebarMenu(null);
                        const ids = selectedNoteIdsRef.current;
                        void runSimpleMutation(
                            "删除标签",
                            async (s) => {
                                await s.removeNoteTags(ids, target.fullName);
                            },
                            `已从 ${ids.length} 条笔记中删除标签「${target.fullName}」。`,
                        );
                    },
                    testId: "sidebar-menu-remove-from-notes",
                },
                menuSeparator,
                {
                    label: "重命名标签…",
                    onSelect: () => {
                        setSidebarMenu(null);
                        setDialog({ kind: "renameTag", tagName: target.fullName });
                    },
                    testId: "sidebar-menu-rename",
                },
                {
                    label: "删除标签…",
                    danger: true,
                    onSelect: () => {
                        setSidebarMenu(null);
                        setDialog({ kind: "deleteTag", tagName: target.fullName });
                    },
                    testId: "sidebar-menu-delete",
                },
            ];
        }
        if (target.type === "deck") {
            if (target.current) {
                return [
                    {
                        label: "搜索",
                        onSelect: () => {
                            setSidebarMenu(null);
                            setSearchInput("deck:current");
                            runSearch("deck:current");
                        },
                        testId: "sidebar-menu-search",
                    },
                ];
            }
            const search = deckSearch(target.fullName);
            const entries: MenuEntry[] = [
                {
                    label: "搜索",
                    onSelect: () => {
                        setSidebarMenu(null);
                        setSearchInput(search);
                        runSearch(search);
                    },
                    testId: "sidebar-menu-search",
                },
            ];
            if (!target.filtered) {
                entries.push({
                    label: "添加笔记…",
                    onSelect: () => {
                        setSidebarMenu(null);
                        handleAddNote();
                    },
                    testId: "sidebar-menu-add-note",
                });
            }
            entries.push(menuSeparator);
            entries.push({
                label: "重命名牌组…",
                onSelect: () => {
                    setSidebarMenu(null);
                    setDialog({ kind: "renameDeck", deckId: target.deckId, deckName: target.fullName });
                },
                testId: "sidebar-menu-rename",
            });
            entries.push({
                label: "删除牌组…",
                danger: true,
                disabled: target.deckId === 1,
                onSelect: () => {
                    setSidebarMenu(null);
                    setDialog({ kind: "deleteDeck", deckId: target.deckId, deckName: target.fullName });
                },
                testId: "sidebar-menu-delete",
            });
            return entries;
        }
        if (target.type === "saved") {
            const search = target.search;
            return [
                {
                    label: "搜索",
                    onSelect: () => {
                        setSidebarMenu(null);
                        setSearchInput(search);
                        runSearch(search);
                    },
                    testId: "sidebar-menu-search",
                },
                {
                    label: "更新为当前搜索条件",
                    onSelect: () => updateSavedSearch(target.name),
                    testId: "sidebar-menu-update-saved",
                },
                {
                    label: "删除",
                    danger: true,
                    onSelect: () => {
                        setSidebarMenu(null);
                        deleteSavedSearch(target.name);
                    },
                    testId: "sidebar-menu-delete-saved",
                },
            ];
        }
        const search = notetypeSearch(target.name);
        return [
            {
                label: "搜索",
                onSelect: () => {
                    setSidebarMenu(null);
                    setSearchInput(search);
                    runSearch(search);
                },
                testId: "sidebar-menu-search",
            },
            menuSeparator,
            {
                label: "管理笔记模板…",
                onSelect: () => manageNotetypes(target.id),
                testId: "sidebar-menu-manage-notetypes",
            },
        ];
    };

    const applySidebarSelectionSearch = (searches: string[], joiner: "AND" | "OR") => {
        setSidebarMenu(null);
        const terms = searches.map((s) => s.trim()).filter(Boolean);
        if (terms.length === 0) return;
        const query =
            joiner === "OR"
                ? `(${terms.map((s) => `(${s})`).join(" or ")})`
                : terms.map((s) => `(${s})`).join(" ");
        setSidebarTool("search");
        setSidebarSelection(new Set());
        setSearchInput(query);
        runSearch(query);
    };

    const buildSidebarMenuEntries = (target: SidebarContextTarget): MenuEntry[] => {
        const base = buildSidebarTargetEntries(target);
        const selected = Array.from(sidebarSelection);
        // With a single selected node the type-specific menu already offers
        // 搜索; multiple selected nodes get the 所有选中的 / 任何选中的 submenu.
        if (selected.length <= 1) return base;
        const searchEntry: MenuEntry = {
            label: "搜索",
            submenu: [
                {
                    label: "所有选中的",
                    onSelect: () => applySidebarSelectionSearch(selected, "AND"),
                    testId: "sidebar-menu-search-all",
                },
                {
                    label: "任何选中的",
                    onSelect: () => applySidebarSelectionSearch(selected, "OR"),
                    testId: "sidebar-menu-search-any",
                },
            ],
        };
        // The type-specific menu for a deck/tag/notetype also has a single-node
        // 搜索 entry; drop it so the multi-selection submenu is the only one.
        const cleaned = base.filter((entry) => !("testId" in entry && entry.testId === "sidebar-menu-search"));
        return [searchEntry, menuSeparator, ...cleaned];
    };


    const handleNoteAdded = useCallback(
        (noteId: number, _deckId: number) => {
            closeDialog();
            const s = sourceRef.current;
            if (!s) return;
            void (async () => {
                setBusyLabel("刷新列表");
                try {
                    previewCacheRef.current.clear();
                    setPreviewBump((v) => v + 1);
                    await afterNoteAdded(s, noteId);
                    showNotice("info", "已添加 1 条笔记。");
                } catch (err) {
                    showNotice("error", `添加笔记后刷新失败：${errorMessage(err)}`);
                } finally {
                    setBusyLabel(null);
                }
            })();
        },
        [afterNoteAdded, closeDialog, showNotice],
    );

    const duplicateNote = useCallback(() => {
        const s = sourceRef.current;
        const row = singleRow;
        if (!s || !row || busyRef.current) return;
        void (async () => {
            const saved = await saveDraftForAction();
            if (!saved) return;
            busyRef.current = true;
            setBusyLabel("创建副本");
            try {
                const fresh = await s.newNote(row.note.notetypeId);
                const copy: BrowseNote = { ...fresh, fields: [...row.note.fields], tags: [...row.note.tags] };
                const deckId = row.card?.deckId ?? row.cards[0]?.deckId ?? deckTreeRef.current[0]?.deckId ?? 1;
                const newId = await s.addNote(copy, deckId);
                previewCacheRef.current.clear();
                setPreviewBump((v) => v + 1);
                await afterNoteAdded(s, newId);
                showNotice("info", "已创建笔记副本。");
            } catch (err) {
                showNotice("error", `创建副本失败：${errorMessage(err)}`);
            } finally {
                busyRef.current = false;
                setBusyLabel(null);
            }
        })();
    }, [afterNoteAdded, saveDraftForAction, showNotice, singleRow]);

    /* ---- resize ----------------------------------------------------------- */

    const startResize = useCallback(
        (which: "sidebar" | "editor", e: ReactPointerEvent<HTMLDivElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const startX = e.clientX;
            const startSidebar = sidebarWidth;
            const startShare = editorShare;
            const total = bodyRef.current?.clientWidth ?? 1200;
            const splitters = 32;
            const onMove = (ev: PointerEvent) => {
                const dx = ev.clientX - startX;
                if (which === "sidebar") {
                    const max = Math.min(460, Math.max(180, total - splitters - 520));
                    setSidebarWidth(Math.min(max, Math.max(180, startSidebar + dx)));
                } else {
                    const remaining = Math.max(320, total - startSidebar - splitters);
                    const startEditorPx = remaining * startShare;
                    const minEditor = Math.min(300, remaining - 200);
                    const nextEditorPx = Math.min(remaining - 200, Math.max(minEditor, startEditorPx - dx));
                    setEditorShare(Math.min(0.88, Math.max(0.3, nextEditorPx / remaining)));
                }
            };
            const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
        },
        [editorShare, sidebarWidth],
    );

    useEffect(() => {
        lsWrite(LS.widths, { sidebar: sidebarWidth, editorShare });
    }, [sidebarWidth, editorShare]);

    /* ---- history dropdown outside click ----------------------------------- */

    useEffect(() => {
        if (!historyOpen) return;
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element | null;
            if (target?.closest(".bp-search-wrap, .bp-history")) return;
            setHistoryOpen(false);
        };
        window.addEventListener("pointerdown", onPointerDown, true);
        return () => window.removeEventListener("pointerdown", onPointerDown, true);
    }, [historyOpen]);

    /* ---- menus ------------------------------------------------------------ */

    const buildFlagEntries = (): MenuEntry[] => {
        const entries: MenuEntry[] = [
            {
                label: "无旗标",
                icon: <NoFlagIcon size={13} className="bp-flag-icon--none" />,
                checked: commonFlag === 0,
                onSelect: () => applyFlag(0),
                testId: "menu-flag-0",
            },
            menuSeparator,
        ];
        for (let f = 1; f <= 7; f++) {
            entries.push({
                label: flagLabel(f),
                shortcut: `Ctrl+${f}`,
                icon: <FlagIcon size={13} className={`bp-flag-icon bp-flag-icon--${f}`} />,
                checked: commonFlag === f,
                onSelect: () => applyFlag(f),
                testId: `menu-flag-${f}`,
            });
        }
        return entries;
    };

    const buildColumnEntries = (): MenuEntry[] =>
        BROWSER_COLUMNS.map((def) => {
            const visible = columns.includes(def.key);
            return {
                label: columnLabel(def.key, mode),
                checked: visible,
                disabled: visible && columns.length === 1,
                onSelect: () => toggleColumn(def.key),
                testId: `column-toggle-${def.key}`,
            };
        });

    // Official browser/table.py _on_context_menu: right-clicking a row shows the
    // whole Cards menu (or Notes menu in notes mode), a separator, and a submenu
    // with the other menu (Cards <-> Notes). This mirrors the desktop context
    // menu exactly, including its checkable items (暂停/取消暂停, 搁置/取消搁置,
    // 添加/移除标记) which render as checkboxes.
    const buildRowContextEntries = (): MenuEntry[] => {
        const menus = buildMenus();
        const mainId = mode === "notes" ? "notes" : "cards";
        const otherId = mode === "notes" ? "cards" : "notes";
        const main = menus.find((m) => m.id === mainId);
        const other = menus.find((m) => m.id === otherId);
        if (!main || !other) return [];
        return [
            ...main.items,
            menuSeparator,
            { label: other.label, accel: other.accel, submenu: other.items },
        ];
    };

    const buildMenus = (): MenuBarMenu[] => {
        const hasRows = sortedRows.length > 0;
        const prevDisabled = !hasRows || currentIndex <= 0;
        const nextDisabled = !hasRows || currentIndex < 0 || currentIndex >= sortedRows.length - 1;
        const singleSelected = selected.size === 1;
        return [
            {
                id: "edit",
                label: "编辑",
                accel: "E",
                minWidth: 230,
                testId: "browse-menu-edit",
                items: [
                    {
                        label: undoInfo.undo ? `撤销${undoInfo.undo}` : "撤销",
                        shortcut: "Ctrl+Z",
                        disabled: !undoInfo.undo || !!busyLabel,
                        onSelect: handleUndo,
                        testId: "menu-undo",
                    },
                    {
                        label: undoInfo.redo ? `恢复${undoInfo.redo}` : "恢复",
                        shortcut: "Ctrl+Shift+Z",
                        disabled: !undoInfo.redo || !!busyLabel,
                        onSelect: handleRedo,
                        testId: "menu-redo",
                    },
                ],
            },
            {
                id: "view",
                label: "视图",
                accel: "V",
                minWidth: 230,
                testId: "browse-menu-view",
                items: [
                    {
                        label: "打开/关闭全屏显示",
                        accel: "F",
                        shortcut: "F11",
                        checked: standalone ? browserFullscreen : maximized,
                        onSelect: toggleFullscreen,
                    },
                    { label: "放大", accel: "I", shortcut: "Ctrl++", onSelect: () => adjustZoom(0.1) },
                    { label: "缩小", accel: "O", shortcut: "Ctrl+-", onSelect: () => adjustZoom(-0.1) },
                    { label: "重置缩放", accel: "R", shortcut: "Ctrl+0", onSelect: () => setPreviewZoom(1) },
                ],
            },
            {
                id: "notes",
                label: "笔记",
                accel: "N",
                minWidth: 260,
                testId: "browse-menu-notes",
                items: [
                    { label: "添加笔记…", shortcut: "Ctrl+E", onSelect: handleAddNote, testId: "menu-add-note" },
                    { label: "创建副本…", shortcut: "Ctrl+Alt+E", disabled: !singleSelected || !!busyLabel, onSelect: duplicateNote },
                    {
                        label: "导出笔记",
                        accel: "E",
                        shortcut: "Ctrl+Shift+E",
                        disabled: !hasSelection,
                        onSelect: () => openExportCsv("notes"),
                        testId: "menu-export-notes",
                    },
                    menuSeparator,
                    { label: "添加标签…", shortcut: "Ctrl+Shift+A", disabled: !hasSelection, onSelect: openAddTag },
                    { label: "删除标签…", shortcut: "Ctrl+Alt+Shift+A", disabled: !hasSelection, onSelect: openRemoveTag },
                    {
                        label: "删除未使用的标签",
                        disabled: !!busyLabel,
                        onSelect: () => setDialog({ kind: "clearUnusedTags" }),
                    },
                    {
                        label: "添加/移除标记",
                        shortcut: "Ctrl+K",
                        checked: allMarked,
                        disabled: !hasSelection,
                        onSelect: toggleMarked,
                    },
                    menuSeparator,
                    { label: "更改笔记模板…", shortcut: "Ctrl+Shift+M", disabled: !hasSelection, onSelect: openChangeNotetype, testId: "menu-change-notetype" },
                    menuSeparator,
                    { label: "查找重复", accel: "D", onSelect: openFindDuplicates, testId: "menu-find-duplicates" },
                    { label: "查找并替换", accel: "P", shortcut: "Ctrl+Alt+F", disabled: !hasSelection, onSelect: openFindReplace },
                    menuSeparator,
                    { label: "管理笔记模板…", onSelect: () => manageNotetypes(singleRow?.note.notetypeId), testId: "menu-manage-notetypes" },
                    menuSeparator,
                    { label: "删除", shortcut: "Ctrl+Del", danger: true, disabled: !hasSelection, onSelect: openDeleteNotes },
                ],
            },
            {
                id: "cards",
                label: "卡片",
                accel: "C",
                minWidth: 253,
                testId: "browse-menu-cards",
                items: [
                    { label: "更改所属牌组…", shortcut: "Ctrl+D", disabled: !hasSelection, onSelect: openChooseDeck },
                    menuSeparator,
                    { label: "设置到期日(D)…", shortcut: "Ctrl+Shift+D", disabled: !hasSelection, onSelect: () => setDialog({ kind: "setDueDate" }), testId: "menu-set-due-date" },
                    { label: "立即评分…", shortcut: "Ctrl+Shift+G", disabled: !hasSelection, onSelect: () => setDialog({ kind: "gradeNow" }), testId: "menu-grade-now" },
                    { label: "重置(E)…", shortcut: "Ctrl+Alt+N", disabled: !hasSelection, onSelect: () => setDialog({ kind: "resetCards" }), testId: "menu-reset-cards" },
                    { label: "重排位置…", shortcut: "Ctrl+Shift+S", disabled: !hasSelection, onSelect: () => setDialog({ kind: "reposition" }), testId: "menu-reposition" },
                    menuSeparator,
                    {
                        label: "暂停/取消暂停",
                        shortcut: "Ctrl+J",
                        checked: allSuspended,
                        disabled: !hasSelection,
                        onSelect: toggleSuspend,
                    },
                    {
                        label: "搁置/取消搁置",
                        shortcut: "Ctrl+Shift+J",
                        checked: allBuried,
                        disabled: !hasSelection,
                        onSelect: toggleBury,
                    },
                    menuSeparator,
                    { label: "旗标", disabled: !hasSelection, submenu: buildFlagEntries() },
                    menuSeparator,
                    { label: "卡片信息", accel: "I", shortcut: "Ctrl+Shift+I", disabled: !hasSelection, onSelect: openCardInfo, testId: "menu-card-info" },
                ],
            },
            {
                id: "goto",
                label: "跳转",
                accel: "G",
                minWidth: 250,
                testId: "browse-menu-goto",
                items: [
                    { label: "查找", accel: "F", shortcut: "Ctrl+F", onSelect: focusSearchFromMenu },
                    { label: "筛选", accel: "T", shortcut: "Ctrl+Shift+F", onSelect: focusSidebarFilter },
                    { label: "侧边栏", shortcut: "Ctrl+Shift+R", onSelect: () => setSidebarVisible((v) => !v) },
                    { label: "笔记", accel: "O", shortcut: "Ctrl+Shift+N", onSelect: focusNoteEditor },
                    { label: "卡片列表", shortcut: "Ctrl+Shift+L", onSelect: focusTable },
                    menuSeparator,
                    { label: "第一张卡片", shortcut: "Home", disabled: !hasRows, onSelect: () => moveToEdge("first", false) },
                    { label: "上一张卡片", accel: "P", shortcut: "Ctrl+P", disabled: prevDisabled, onSelect: () => moveCurrent(-1, false) },
                    { label: "下一张卡片", accel: "N", shortcut: "Ctrl+N", disabled: nextDisabled, onSelect: () => moveCurrent(1, false) },
                    { label: "最后一张卡片", shortcut: "End", disabled: !hasRows, onSelect: () => moveToEdge("last", false) },
                ],
            },
            {
                id: "help",
                label: "帮助",
                accel: "H",
                minWidth: 220,
                testId: "browse-menu-help",
                items: [
                    { label: "帮助文档", accel: "G", shortcut: "F1", onSelect: openHelp },
                    {
                        label: "支持 Anki",
                        accel: "S",
                        onSelect: () => window.open("https://apps.ankiweb.net/support/", "_blank", "noopener,noreferrer"),
                    },
                    { label: "关于 Anki", onSelect: () => setDialog({ kind: "about" }) },
                ],
            },
        ];
    };

    /* ---- keyboard shortcuts ----------------------------------------------- */

    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
    keyHandlerRef.current = (e: KeyboardEvent) => {
        const root = panelRef.current;
        if (!root) return;
        const active = document.activeElement as HTMLElement | null;
        if (active && active.closest(".ui-dialog-layer, .ui-menu")) return;
        const win = root.closest(".ui-window") as HTMLElement | null;
        if (win) {
            if (active && active !== win && !win.contains(active)) {
                if (active !== document.body) return;
                const otherActive = document.querySelector(".ui-window.is-active");
                if (otherActive && otherActive !== win) return;
            }
            if (!active) {
                const otherActive = document.querySelector(".ui-window.is-active");
                if (otherActive && otherActive !== win) return;
            }
        } else if (active && active !== document.body && !root.contains(active)) {
            return;
        }
        const target = e.target as HTMLElement | null;
        const inInput =
            !!target &&
            (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
        const ctrl = e.ctrlKey || e.metaKey;
        const key = e.key;
        const lower = key.length === 1 ? key.toLowerCase() : key;

        if (tab === "preview" && key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setTab("fields");
            return;
        }
        if (tab === "preview" && !inInput) {
            if (key === "ArrowLeft") {
                e.preventDefault();
                previewPrev();
                return;
            }
            if (key === "ArrowRight") {
                e.preventDefault();
                previewNext();
                return;
            }
            if (lower === "b" && !ctrl) {
                e.preventDefault();
                setPreviewOnlyBack((v) => {
                    const next = !v;
                    if (!next) setPreviewShowAnswer(false);
                    return next;
                });
                return;
            }
            if (lower === "r" && !ctrl) {
                e.preventDefault();
                setPreviewReplayTick((v) => v + 1);
                return;
            }
        }

        if (ctrl) {
            if (e.altKey) {
                if (e.shiftKey && lower === "a") {
                    e.preventDefault();
                    openRemoveTag();
                    return;
                }
                if (!e.shiftKey && lower === "e") {
                    e.preventDefault();
                    duplicateNote();
                    return;
                }
                if (!e.shiftKey && lower === "f") {
                    e.preventDefault();
                    openFindReplace();
                    return;
                }
                if (!e.shiftKey && lower === "n") {
                    e.preventDefault();
                    if (selectedCardIdsRef.current.length > 0) setDialog({ kind: "resetCards" });
                    else showNotice("info", "未选中卡片。");
                    return;
                }
                if (!e.shiftKey && lower === "a") {
                    e.preventDefault();
                    selectAll();
                    return;
                }
                if (!e.shiftKey && lower === "s") {
                    e.preventDefault();
                    invertSelection();
                    return;
                }
                if (!e.shiftKey && lower === "t") {
                    e.preventDefault();
                    void switchMode(modeRef.current === "cards" ? "notes" : "cards");
                    return;
                }
                return;
            }
            if (lower === "f") {
                e.preventDefault();
                if (e.shiftKey) focusSidebarFilter();
                else focusSearch();
                return;
            }
            if (e.shiftKey && lower === "r") {
                e.preventDefault();
                setSidebarVisible((v) => !v);
                return;
            }
            if (e.shiftKey && lower === "p") {
                e.preventDefault();
                setTab((t) => (t === "preview" ? "fields" : "preview"));
                return;
            }
            if (lower === "e") {
                e.preventDefault();
                if (e.shiftKey) openExportCsv("notes");
                else handleAddNote();
                return;
            }
            if (e.shiftKey && lower === "j") {
                e.preventDefault();
                toggleBury();
                return;
            }
            if (!e.shiftKey && lower === "j") {
                e.preventDefault();
                toggleSuspend();
                return;
            }
            if (!e.shiftKey && lower === "k") {
                e.preventDefault();
                toggleMarked();
                return;
            }
            if (!e.shiftKey && lower === "d") {
                e.preventDefault();
                openChooseDeck();
                return;
            }
            if (e.shiftKey && lower === "a") {
                e.preventDefault();
                openAddTag();
                return;
            }
            if (e.shiftKey && lower === "i") {
                e.preventDefault();
                openCardInfo();
                return;
            }
            if (e.shiftKey && lower === "l") {
                e.preventDefault();
                focusTable();
                return;
            }
            if (e.shiftKey && lower === "n") {
                e.preventDefault();
                focusNoteEditor();
                return;
            }
            if (e.shiftKey && lower === "m") {
                e.preventDefault();
                openChangeNotetype();
                return;
            }
            if (e.shiftKey && lower === "d") {
                e.preventDefault();
                if (selectedCardIdsRef.current.length > 0) setDialog({ kind: "setDueDate" });
                else showNotice("info", "未选中卡片。");
                return;
            }
            if (e.shiftKey && lower === "g") {
                e.preventDefault();
                if (selectedCardIdsRef.current.length > 0) setDialog({ kind: "gradeNow" });
                else showNotice("info", "未选中卡片。");
                return;
            }
            if (e.shiftKey && lower === "s") {
                e.preventDefault();
                if (selectedCardIdsRef.current.length > 0) setDialog({ kind: "reposition" });
                else showNotice("info", "未选中卡片。");
                return;
            }
            if (!e.shiftKey && key.length === 1 && key >= "1" && key <= "7") {
                e.preventDefault();
                applyFlag(Number(key));
                return;
            }
            if (lower === "enter") {
                e.preventDefault();
                handleSave();
                return;
            }
            if (!e.shiftKey && lower === "p" && !inInput) {
                e.preventDefault();
                moveCurrent(-1, false);
                return;
            }
            if (!e.shiftKey && lower === "n" && !inInput) {
                e.preventDefault();
                moveCurrent(1, false);
                return;
            }
            if (lower === "=" || lower === "+") {
                e.preventDefault();
                adjustZoom(0.1);
                return;
            }
            if (lower === "-") {
                e.preventDefault();
                adjustZoom(-0.1);
                return;
            }
            if (lower === "0") {
                e.preventDefault();
                setPreviewZoom(1);
                return;
            }
            if (lower === "g") {
                e.preventDefault();
                openCreateFiltered();
                return;
            }
            if (!inInput && !e.shiftKey && lower === "a") {
                e.preventDefault();
                selectAll();
                return;
            }
            if (!inInput && lower === "z") {
                e.preventDefault();
                if (e.shiftKey) handleRedo();
                else handleUndo();
                return;
            }
            if (inInput && (lower === "b" || lower === "i" || lower === "u") && tab === "fields") {
                e.preventDefault();
                editorRef.current?.applyFormat(lower);
                return;
            }
            return;
        }
        if (e.altKey) {
            if (!e.shiftKey && (key === "1" || key === "2")) {
                e.preventDefault();
                if (key === "1") {
                    setSidebarTool("search");
                    setSidebarSelection(new Set());
                } else {
                    setSidebarTool("select");
                }
            }
            return;
        }
        if (key === "F11") {
            e.preventDefault();
            toggleFullscreen();
            return;
        }
        if (key === "F1") {
            e.preventDefault();
            openHelp();
            return;
        }
        if (inInput) return;
        switch (key) {
            case "ArrowDown":
                e.preventDefault();
                moveCurrent(1, e.shiftKey);
                break;
            case "ArrowUp":
                e.preventDefault();
                moveCurrent(-1, e.shiftKey);
                break;
            case "Home":
                e.preventDefault();
                moveToEdge("first", e.shiftKey);
                break;
            case "End":
                e.preventDefault();
                moveToEdge("last", e.shiftKey);
                break;
            case "PageDown":
                e.preventDefault();
                moveCurrent(10, e.shiftKey);
                break;
            case "PageUp":
                e.preventDefault();
                moveCurrent(-10, e.shiftKey);
                break;
            case "Enter":
                e.preventDefault();
                setTab("preview");
                break;
            case "Delete":
                e.preventDefault();
                openDeleteNotes();
                break;
            case " ":
                e.preventDefault();
                break;
            default:
                break;
        }
    };

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, []);

    /* ---- render helpers --------------------------------------------------- */

    const handlePanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.key !== "Escape") return;
        // Dialogs are portaled but remain children in the React tree; handle
        // their Escape here so the hosting screen does not also close.
        if (dialog.kind !== "none") {
            e.preventDefault();
            e.stopPropagation();
            setDialog({ kind: "none" });
            return;
        }
        if (tab === "preview") {
            e.preventDefault();
            e.stopPropagation();
            setTab("fields");
            return;
        }
        if (historyOpen) {
            e.preventDefault();
            e.stopPropagation();
            setHistoryOpen(false);
        }
    };

    const searchBoxNode = (
        <div className="bp-search-wrap">
            <div className="bp-searchbox">
                <input
                    ref={searchInputRef}
                    className="bp-searchbox__input"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopPropagation();
                            submitSearch();
                        } else if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            if (historyOpen) setHistoryOpen(false);
                            else {
                                if (searchInput) {
                                    setSearchInput("");
                                }
                                e.currentTarget.blur();
                            }
                        }
                    }}
                    placeholder="搜索卡片/笔记（输入文本，然后按回车键）"
                    aria-label="搜索卡片或笔记"
                    spellCheck={false}
                    autoComplete="off"
                    data-testid="browse-search"
                />
                {searchInput ? (
                    <button
                        type="button"
                        className="bp-searchbox__clear"
                        title="清除搜索"
                        aria-label="清除搜索"
                        onClick={clearSearch}
                        data-testid="browse-search-clear"
                    >
                        <CloseIcon size={12} />
                    </button>
                ) : null}
                <button
                    type="button"
                    className="bp-searchbox__dropdown"
                    title="搜索历史与已保存的搜索"
                    aria-label="搜索历史"
                    aria-haspopup="menu"
                    aria-expanded={historyOpen}
                    onClick={() => setHistoryOpen((v) => !v)}
                    data-testid="browse-history-toggle"
                >
                    <ChevronDownIcon size={12} />
                </button>
            </div>
            {historyOpen ? (
                <div className="bp-history" role="menu" aria-label="搜索历史" data-testid="browse-history">
                    <div className="bp-history__section">最近搜索</div>
                    {history.length === 0 ? (
                        <div className="bp-side-hint">暂无搜索历史</div>
                    ) : (
                        history.map((item) => (
                            <button
                                key={item}
                                type="button"
                                role="menuitem"
                                className="bp-history__item"
                                title={item}
                                onClick={() => {
                                    setSearchInput(item);
                                    runSearch(item);
                                }}
                                data-testid={`browse-history-item-${item}`}
                            >
                                <ClockIcon size={12} />
                                <span>{item}</span>
                            </button>
                        ))
                    )}
                    {savedSearches.length > 0 ? (
                        <>
                            <div className="bp-history__section">已保存的搜索条件</div>
                            {savedSearches.map((item) => (
                                <button
                                    key={`saved-${item.name}`}
                                    type="button"
                                    role="menuitem"
                                    className="bp-history__item"
                                    title={`${item.name}：${item.search}`}
                                    onClick={() => {
                                        setSearchInput(item.search);
                                        runSearch(item.search);
                                    }}
                                >
                                    <span className="bp-history__name">{item.name}</span>
                                    <span className="bp-history__query">{item.search || "（全部）"}</span>
                                </button>
                            ))}
                        </>
                    ) : null}
                    <div className="bp-history__divider" />
                    <button
                        type="button"
                        role="menuitem"
                        className="bp-history__action"
                        onClick={() => {
                            setHistoryOpen(false);
                            setDialog({ kind: "saveSearch" });
                        }}
                        data-testid="browse-save-search"
                    >
                        保存当前搜索条件…
                    </button>
                    <div className="bp-history__hint">
                        语法示例：deck:牌组 · tag:标签 · is:new/learn/review/due/suspended/buried · flag:1-7 · added:1 · rated:1
                    </div>
                </div>
            ) : null}
        </div>
    );

    const statusUnit = mode === "notes" ? "条笔记" : "张卡片";
    const selectionText =
        selected.size === 0 ? "未选择" : selected.size === 1 ? `已选择 1 ${statusUnit}` : `已选择 ${selected.size} ${statusUnit}`;

    // Standalone browser windows (?popup=1) show the desktop title-bar text in
    // the real browser window/tab title. In-page screens keep the shell title.
    useEffect(() => {
        if (!standalone) return;
        document.title =
            mode === "notes"
                ? `浏览（已选取 ${selected.size} 条笔记，共 ${sortedRows.length} 条）`
                : `浏览（已选取 ${selected.size} 张卡片，共 ${sortedRows.length} 张）`;
    }, [standalone, mode, selected.size, sortedRows.length]);

    const panel = (
        <div
            ref={panelRef}
            className={cn("bp", maximized && "is-maximized")}
            data-testid="browse-panel"
            data-mode={mode}
            onKeyDown={handlePanelKeyDown}
        >
            <div className="bp__menubar">
                <MenuBar menus={buildMenus()} testId="browse-menubar" ariaLabel="浏览器菜单栏" />
            </div>
            <div className="bp__body" ref={bodyRef}>
                {sidebarVisible ? (
                    <>
                        <aside className="bp__sidebar" style={{ width: sidebarWidth, flex: `0 0 ${sidebarWidth}px` }}>
                            <div className="bp__sidebar-top">
                                <div className="bp-side-filter">
                                    <input
                                        ref={sidebarFilterRef}
                                        className="bp-side-filter__input"
                                        value={sidebarFilter}
                                        onChange={(e) => setSidebarFilter(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Escape") {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                if (sidebarFilter) setSidebarFilter("");
                                                else e.currentTarget.blur();
                                            }
                                        }}
                                        placeholder="侧边栏筛选条件"
                                        aria-label="侧边栏筛选条件"
                                        spellCheck={false}
                                        autoComplete="off"
                                        data-testid="browse-sidebar-filter"
                                    />
                                    {sidebarFilter ? (
                                        <button
                                            type="button"
                                            className="bp-side-filter__clear"
                                            title="清除侧边栏筛选"
                                            aria-label="清除侧边栏筛选"
                                            onClick={() => {
                                                setSidebarFilter("");
                                                sidebarFilterRef.current?.focus();
                                            }}
                                            data-testid="browse-sidebar-filter-clear"
                                        >
                                            <CloseIcon size={11} />
                                        </button>
                                    ) : null}
                                </div>
                                <div className="bp-side-tools" role="toolbar" aria-label="侧边栏工具">
                                    <button
                                        type="button"
                                        className={cn("bp-side-tool", sidebarTool === "search" && "is-active")}
                                        title="搜索 (Alt+1)"
                                        aria-label="搜索"
                                        aria-pressed={sidebarTool === "search"}
                                        onClick={() => {
                                            setSidebarTool("search");
                                            setSidebarSelection(new Set());
                                        }}
                                        data-testid="browse-sidebar-tool-search"
                                    >
                                        <SearchIcon size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        className={cn("bp-side-tool", sidebarTool === "select" && "is-active")}
                                        title="选择 (Alt+2)"
                                        aria-label="选择"
                                        aria-pressed={sidebarTool === "select"}
                                        onClick={() => setSidebarTool("select")}
                                        data-testid="browse-sidebar-tool-select"
                                    >
                                        <SelectIcon size={14} />
                                    </button>
                                </div>
                            </div>
                            <div className="bp__sidebar-scroll">
                                <Sidebar
                                    committedSearch={committedSearch}
                                    decks={decks}
                                    tagTree={tagTree}
                                    notetypes={notetypes}
                                    savedSearches={savedSearches}
                                    tool={sidebarTool}
                                    selectedSearches={sidebarSelection}
                                    onSearch={(text) => {
                                        if (sidebarTool === "select") {
                                            setSidebarSelection((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(text)) next.delete(text);
                                                else next.add(text);
                                                return next;
                                            });
                                            return;
                                        }
                                        setSearchInput(text);
                                        runSearch(text);
                                    }}
                                    loading={sidebarLoading}
                                    filter={sidebarFilter}
                                    onItemContextMenu={(target, event) => {
                                        if (sidebarTool === "select") {
                                            const search = sidebarTargetSearch(target);
                                            if (search) {
                                                setSidebarSelection((prev) => {
                                                    if (prev.has(search)) return prev;
                                                    return new Set([search]);
                                                });
                                            }
                                        }
                                        setSidebarMenu({ x: event.clientX, y: event.clientY, target });
                                    }}
                                    onSectionContextMenu={(section, event) => {
                                        if (section === "saved") {
                                            setSidebarMenu({ x: event.clientX, y: event.clientY, target: { type: "savedRoot" } });
                                        }
                                    }}
                                />
                            </div>
                        </aside>
                        <div
                            className="bp-splitter"
                            role="separator"
                            aria-orientation="vertical"
                            aria-label="调整侧边栏宽度"
                            title="拖动调整侧边栏宽度"
                            onPointerDown={(e) => startResize("sidebar", e)}
                            data-testid="browse-splitter-sidebar"
                        >
                            <span className="bp-splitter__grip" />
                        </div>
                    </>
                ) : null}

                <section
                    className="bp__center"
                    aria-label="搜索结果"
                    style={{ flex: `${Math.max(0.12, 1 - editorShare)} 1 0%` }}
                >
                    <div className="bp__center-top">
                        <button
                            type="button"
                            role="switch"
                            aria-checked={mode === "notes"}
                            aria-label="卡片/笔记切换"
                            className={cn("bp-switch", mode === "notes" ? "is-notes" : "is-cards")}
                            onClick={() => void switchMode(mode === "cards" ? "notes" : "cards")}
                            title={mode === "cards" ? "当前显示卡片，点击切换为笔记" : "当前显示笔记，点击切换为卡片"}
                            data-testid="browse-mode-switch"
                        >
                            <span className="bp-switch__knob" aria-hidden="true" />
                            <span className="bp-switch__label">{mode === "cards" ? "卡片" : "笔记"}</span>
                        </button>
                        <div className="bp__search">{searchBoxNode}</div>
                    </div>
                    <ResultTable
                        rows={sortedRows}
                        mode={mode}
                        columns={columns}
                        sort={sort}
                        onSort={handleSort}
                        selected={selected}
                        currentKey={currentKey}
                        loading={loading}
                        error={error}
                        search={committedSearch}
                        onClearSearch={clearSearch}
                        onAddNote={handleAddNote}
                        onRetry={submitSearch}
                        onRowClick={handleRowClick}
                        onRowDoubleClick={handleRowDoubleClick}
                        onRowContextMenu={(row, e) => {
                            if (!selectedRef.current.has(row.key)) selectOnly(row.key);
                            setRowMenu({ x: e.clientX, y: e.clientY });
                        }}
                        onHeaderContextMenu={(e) => {
                            setColumnMenu({ x: e.clientX, y: e.clientY });
                        }}
                        scrollRef={tableScrollRef}
                    />
                </section>

                <div
                    className="bp-splitter"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="调整编辑器宽度"
                    title="拖动调整编辑器宽度"
                    onPointerDown={(e) => startResize("editor", e)}
                    data-testid="browse-splitter-editor"
                >
                    <span className="bp-splitter__grip" />
                </div>

                <div
                    className="bp__editor-wrap"
                    style={{ flex: `${editorShare} 1 0%` }}
                    onBlur={(e) => {
                        const next = e.relatedTarget as Node | null;
                        if (next && e.currentTarget.contains(next)) return;
                        const d = draftRef.current;
                        if (d && isDraftDirty(d)) void persistDraft(d, { silent: true });
                    }}
                >
                    <EditorPane
                        ref={editorRef}
                        mode={mode}
                        selectedCount={selected.size}
                        row={singleRow}
                        timing={timing}
                        draft={draft}
                        dirty={dirty}
                        saving={savingDraft}
                        onFieldChange={(ord, value) => {
                            const cur = draftRef.current;
                            if (!cur) return;
                            const fields = [...cur.fields];
                            fields[ord] = value;
                            const next = { ...cur, fields };
                            draftRef.current = next;
                            setDraft(next);
                        }}
                        onTagsChange={(tags) => {
                            const cur = draftRef.current;
                            if (!cur) return;
                            const next = { ...cur, tags: [...tags] };
                            draftRef.current = next;
                            setDraft(next);
                        }}
                        previewZoom={previewZoom}
                        previewOpen={tab === "preview"}
                        onTogglePreview={() => setTab((t) => (t === "preview" ? "fields" : "preview"))}
                        onOpenFields={() => manageNotetypes(singleRow?.note.notetypeId)}
                        onOpenCards={() => manageNotetypes(singleRow?.note.notetypeId)}
                        onAddNote={handleAddNote}
                        onStatus={(tone, message) => showNotice(tone, message)}
                    />
                </div>
            </div>

            <span
                className="bp-visually-hidden"
                role="status"
                aria-live="polite"
                data-testid="browse-status"
            >
                {source?.kind === "mock" ? "演示数据 · " : ""}
                共 {sortedRows.length} {statusUnit}
                {selected.size > 0 ? ` · ${selectionText}` : ""}
            </span>
            {busyLabel || loading ? (
                <span className="bp-visually-hidden" role="status" data-testid="browse-busy">
                    {busyLabel ? `${busyLabel}…` : "正在搜索…"}
                </span>
            ) : null}

            {tab === "preview" ? (
                <PreviewOverlay
                    row={singleRow}
                    preview={preview}
                    previewCardId={previewCardId}
                    zoom={previewZoom}
                    showAnswer={previewShowAnswer}
                    onlyBack={previewOnlyBack}
                    prevEnabled={
                        (previewShowAnswer && !previewOnlyBack) ||
                        sortedRows.findIndex((r) => r.key === currentKey) > 0
                    }
                    nextEnabled={
                        (!previewOnlyBack && !previewShowAnswer) ||
                        (currentIndex >= 0 && currentIndex < sortedRows.length - 1)
                    }
                    selectedCount={selected.size}
                    replayTick={previewReplayTick}
                    onPrev={previewPrev}
                    onNext={previewNext}
                    onToggleOnlyBack={(value) => {
                        setPreviewOnlyBack(value);
                        if (!value) setPreviewShowAnswer(false);
                    }}
                    onRetry={retryPreview}
                    onClose={() => setTab("fields")}
                />
            ) : null}

            {notice ? (
                <div
                    className={cn("bp-toast", notice.tone === "error" && "is-error")}
                    role={notice.tone === "error" ? "alert" : "status"}
                    data-testid="browse-notice"
                >
                    <span>{notice.text}</span>
                    <button type="button" className="bp-toast__close" aria-label="关闭提示" onClick={() => setNotice(null)}>
                        <CloseIcon size={11} />
                    </button>
                </div>
            ) : null}

            <ContextMenu
                open={!!rowMenu}
                x={rowMenu?.x ?? 0}
                y={rowMenu?.y ?? 0}
                entries={rowMenu ? buildRowContextEntries() : []}
                onClose={() => setRowMenu(null)}
                testId="browse-row-menu"
                ariaLabel="卡片操作"
            />
            <ContextMenu
                open={!!columnMenu}
                x={columnMenu?.x ?? 0}
                y={columnMenu?.y ?? 0}
                entries={columnMenu ? buildColumnEntries() : []}
                onClose={() => setColumnMenu(null)}
                testId="browse-column-menu"
                ariaLabel="选择列"
            />
            <ContextMenu
                open={!!sidebarMenu}
                x={sidebarMenu?.x ?? 0}
                y={sidebarMenu?.y ?? 0}
                entries={sidebarMenu ? buildSidebarMenuEntries(sidebarMenu.target) : []}
                onClose={() => setSidebarMenu(null)}
                testId="browse-sidebar-menu"
                ariaLabel="侧边栏操作"
            />

            {/* ---- dialogs ---- */}
            <PromptDialog
                open={dialog.kind === "renameTag"}
                title="重命名标签"
                label="新标签名称："
                hint="可使用 :: 表示层级；会同时重命名其子标签。"
                initialValue={dialog.kind === "renameTag" ? dialog.tagName : ""}
                placeholder="例如：N2 动词"
                confirmLabel="重命名"
                onConfirm={async (value) => {
                    if (dialog.kind === "renameTag") await doRenameTag(dialog.tagName, value);
                }}
                onClose={closeDialog}
            />
            <PromptDialog
                open={dialog.kind === "renameDeck"}
                title="重命名牌组"
                label="新牌组名称："
                hint="可使用 :: 表示层级；牌组内的子牌组会一并更新。"
                initialValue={dialog.kind === "renameDeck" ? dialog.deckName : ""}
                placeholder="例如：日语::N2"
                confirmLabel="重命名"
                onConfirm={async (value) => {
                    if (dialog.kind === "renameDeck") await doRenameDeck(dialog.deckId, value);
                }}
                onClose={closeDialog}
            />
            <PromptDialog
                open={dialog.kind === "setDueDate"}
                title="设置到期日"
                label="要在多少天后显示卡片？"
                hint={"0 = 今天\n1! = 明天 + 将间隔更改为 1 天\n3-7 = 随机选择 3-7 天"}
                initialValue={lsRead<string>(LS.setDue, "")}
                placeholder="例如：3"
                confirmLabel="确定"
                onConfirm={doSetDueDate}
                onClose={closeDialog}
            />
            <ConfirmDialog
                open={dialog.kind === "deleteTag"}
                title="删除标签"
                message={
                    dialog.kind === "deleteTag"
                        ? `确定要从所有笔记中删除标签「${dialog.tagName}」及其子标签吗？`
                        : ""
                }
                confirmLabel="删除"
                danger
                onConfirm={async () => {
                    if (dialog.kind === "deleteTag") await doDeleteTag(dialog.tagName);
                }}
                onClose={closeDialog}
            />
            <ConfirmDialog
                open={dialog.kind === "deleteDeck"}
                title="删除牌组"
                message={
                    dialog.kind === "deleteDeck"
                        ? `确定要删除牌组「${dialog.deckName}」吗？其所有子牌组和其中的卡片都会被删除（筛选牌组中的卡片会返回原牌组）。`
                        : ""
                }
                confirmLabel="删除"
                danger
                onConfirm={async () => {
                    if (dialog.kind === "deleteDeck") await doDeleteDeck(dialog.deckId, dialog.deckName);
                }}
                onClose={closeDialog}
            />
            <ExportCsvDialog
                open={dialog.kind === "exportCsv"}
                kind={dialog.kind === "exportCsv" ? dialog.csvKind : "notes"}
                selectedCount={
                    (dialog.kind === "exportCsv" ? dialog.csvKind : "notes") === "notes"
                        ? selectedNoteIds.length
                        : selectedCardIds.length
                }
                searchCount={
                    (dialog.kind === "exportCsv" ? dialog.csvKind : "notes") === "notes"
                        ? allRowNoteIds.length
                        : allRowCardIds.length
                }
                wholeCollectionAllowed={committedSearch.trim() === ""}
                onClose={closeDialog}
                onExport={(opts) => doExportCsv(dialog.kind === "exportCsv" ? dialog.csvKind : "notes", opts)}
            />
            {source ? (
                <>
                    <ChangeNotetypeDialog
                        open={dialog.kind === "changeNotetype"}
                        source={source}
                        noteIds={selectedNoteIds}
                        notetypes={notetypes}
                        onClose={closeDialog}
                        onDone={handleNotetypeChanged}
                    />
                    <FindDuplicatesDialog
                        open={dialog.kind === "findDuplicates"}
                        source={source}
                        onClose={closeDialog}
                        onSearchFor={handleDuplicateSearch}
                        onTagDuplicates={handleTagDuplicates}
                    />
                    <CreateFilteredDeckDialog
                        open={dialog.kind === "createFiltered"}
                        source={source}
                        initialSearch={committedSearch}
                        onClose={closeDialog}
                        onCreated={handleFilteredDeckCreated}
                    />
                    <ResetCardsDialog
                        open={dialog.kind === "resetCards"}
                        source={source}
                        count={selectedCardIds.length}
                        onClose={closeDialog}
                        onReset={doResetCards}
                    />
                    <RepositionDialog
                        open={dialog.kind === "reposition"}
                        source={source}
                        count={selectedCardIds.length}
                        onClose={closeDialog}
                        onReposition={doReposition}
                    />
                </>
            ) : null}
            <GradeNowDialog
                open={dialog.kind === "gradeNow"}
                count={selectedCardIds.length}
                onClose={closeDialog}
                onGrade={doGradeNow}
            />
            <PromptDialog
                open={dialog.kind === "addTag"}
                title="添加标签"
                label="输入要添加的标签："
                hint="多个标签用空格分隔；已有的标签不会重复添加。"
                placeholder="例如：N2 动词"
                confirmLabel="添加"
                onConfirm={doAddTags}
                onClose={closeDialog}
            />
            <PromptDialog
                open={dialog.kind === "removeTag"}
                title="删除标签"
                label="输入要删除的标签："
                hint="多个标签用空格分隔。"
                placeholder="例如：N2 动词"
                confirmLabel="删除"
                danger
                onConfirm={doRemoveTags}
                onClose={closeDialog}
            />
            <PromptDialog
                open={dialog.kind === "saveSearch"}
                title="保存当前搜索条件"
                label="搜索条件名称："
                hint={`当前搜索：${committedSearch || "（空，显示全部）"}`}
                placeholder="例如：今天到期的 N2 动词"
                confirmLabel="保存"
                onConfirm={doSaveSearch}
                onClose={closeDialog}
            />
            <ChooseDeckDialog
                open={dialog.kind === "chooseDeck"}
                decks={flatDecks}
                currentDeckId={singleRow?.card?.deckId ?? currentRow?.card?.deckId ?? null}
                onConfirm={doSetDeck}
                onClose={closeDialog}
            />
            <StudyCardInfoDialog
                open={dialog.kind === "cardInfo"}
                cardId={currentRow?.card?.id ?? currentRow?.cards?.[0]?.id ?? null}
                onClose={closeDialog}
            />
            <ConfirmDialog
                open={dialog.kind === "deleteNotes"}
                title="删除笔记"
                message={
                    dialog.kind === "deleteNotes"
                        ? `确定要删除选中的 ${dialog.noteIds.length} 条笔记吗？其所有卡片也会被删除。`
                        : ""
                }
                confirmLabel="删除"
                danger
                onConfirm={async () => {
                    if (dialog.kind === "deleteNotes") await doDeleteNotes(dialog.noteIds);
                }}
                onClose={closeDialog}
            />
            <ConfirmDialog
                open={dialog.kind === "removeCards"}
                title="移除卡片"
                message={
                    dialog.kind === "removeCards"
                        ? `确定要移除选中的 ${dialog.cardIds.length} 张卡片吗？笔记本身会保留。`
                        : ""
                }
                confirmLabel="移除"
                danger
                onConfirm={async () => {
                    if (dialog.kind === "removeCards") await doRemoveCards(dialog.cardIds);
                }}
                onClose={closeDialog}
            />
            <ConfirmDialog
                open={dialog.kind === "clearUnusedTags"}
                title="删除未使用的标签"
                message="确定要删除集合中未使用的标签吗？"
                confirmLabel="删除"
                danger
                onConfirm={doClearUnusedTags}
                onClose={closeDialog}
            />
            <FindReplaceDialog
                open={dialog.kind === "findReplace"}
                fieldNames={singleRow?.notetype?.fields.map((f) => f.name) ?? []}
                noteCount={selectedNoteIds.length}
                onConfirm={doFindReplace}
                onClose={closeDialog}
            />
            {source ? (
                <AddNoteDialog
                    open={dialog.kind === "addNote"}
                    source={source}
                    notetypes={notetypes}
                    decks={flatDecks}
                    defaultNotetypeId={singleRow?.note.notetypeId ?? null}
                    defaultDeckId={singleRow?.card?.deckId ?? null}
                    onClose={closeDialog}
                    onAdded={handleNoteAdded}
                />
            ) : null}
            <Dialog
                open={dialog.kind === "about"}
                title="关于 Anki"
                onClose={closeDialog}
                width={420}
                closeOnEsc
                footer={
                    <Button variant="primary" onClick={closeDialog}>
                        确定
                    </Button>
                }
            >
                <div className="bp-about">
                    <div className="bp-about__title">Anki Web NG · 浏览器</div>
                    <div className="bp-about__text">基于官方 Anki Rust 核心（WebAssembly）的浏览器端复刻界面。</div>
                    <div className="bp-about__text">版本 0.1.0</div>
                </div>
            </Dialog>
        </div>
    );

    void onClose;
    return panel;
}
