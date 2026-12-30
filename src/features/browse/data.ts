/**
 * Data adapter for the Browse window.
 *
 * Real implementation: talks to the official Anki Rust core through
 * anki.rpc(service, method, request) (see src/core). All request/response
 * objects are plain JS objects with camelCase fields.
 *
 * Mock implementation lives in ./mock.ts and is selected automatically when
 * the shell itself is running on the mock CollectionBackend (core unavailable).
 */
import { anki } from "@/core";
import { getBackend } from "@/app/backend";
import { createMockBrowseSource } from "./mock";
import { stripHtmlLocally } from "./format";
import { applyPluginFieldFilters, preparePluginFieldFilters } from "@/features/plugins/runtime";
import type {
    BrowseCard,
    BrowseDataSource,
    BrowseNote,
    BrowseNotetype,
    BrowseNotetypeName,
    BrowserStateRaw,
    ChangeNotetypeInfoData,
    ChangeNotetypeRequestData,
    DeckTreeNodeData,
    ExportCsvOptions,
    ExportCsvResult,
    FilteredDeckOptions,
    FindAndReplaceArgs,
    GradeRating,
    RenderedCard,
    SuspendMode,
    TagTreeNodeData,
    TimingInfo,
    UndoInfo,
} from "./types";

function num(value: unknown, fallback = 0): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
}

function str(value: unknown, fallback = ""): string {
    return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function strArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map((v) => str(v)) : [];
}

function numArray(value: unknown): number[] {
    return Array.isArray(value) ? value.map((v) => num(v)).filter((n) => Number.isFinite(n)) : [];
}

/** generic.UInt32 / generic.Int32 messages decode to { val: number }. */
function ordOf(value: unknown): number {
    if (value && typeof value === "object" && "val" in (value as Record<string, unknown>)) {
        return num((value as Record<string, unknown>).val);
    }
    return num(value);
}

type Wire = Record<string, unknown>;

function asWire(value: unknown): Wire {
    return value && typeof value === "object" ? (value as Wire) : {};
}

function mapCard(raw: Wire): BrowseCard {
    const memory = raw.memoryState && typeof raw.memoryState === "object" ? asWire(raw.memoryState) : null;
    const card: BrowseCard = {
        id: num(raw.id),
        noteId: num(raw.noteId),
        deckId: num(raw.deckId),
        templateIdx: num(raw.templateIdx),
        mtimeSecs: num(raw.mtimeSecs),
        usn: num(raw.usn),
        ctype: num(raw.ctype),
        queue: num(raw.queue),
        due: num(raw.due),
        interval: num(raw.interval),
        easeFactor: num(raw.easeFactor),
        reps: num(raw.reps),
        lapses: num(raw.lapses),
        remainingSteps: num(raw.remainingSteps),
        originalDue: num(raw.originalDue),
        originalDeckId: num(raw.originalDeckId),
        flags: num(raw.flags),
        customData: str(raw.customData),
    };
    if (raw.originalPosition !== undefined && raw.originalPosition !== null) {
        card.originalPosition = num(raw.originalPosition);
    }
    if (memory) {
        card.memoryState = { stability: num(memory.stability), difficulty: num(memory.difficulty) };
    }
    if (raw.lastReviewTimeSecs !== undefined && raw.lastReviewTimeSecs !== null) {
        card.lastReviewTimeSecs = num(raw.lastReviewTimeSecs);
    }
    if (typeof raw.decay === "number" && Number.isFinite(raw.decay)) {
        card.decay = raw.decay;
    }
    return card;
}

function mapNote(raw: Wire): BrowseNote {
    return {
        id: num(raw.id),
        guid: str(raw.guid),
        notetypeId: num(raw.notetypeId),
        mtimeSecs: num(raw.mtimeSecs),
        tags: strArray(raw.tags),
        fields: strArray(raw.fields),
    };
}

function wireNote(note: BrowseNote): Wire {
    return {
        id: note.id,
        guid: note.guid,
        notetypeId: note.notetypeId,
        mtimeSecs: note.mtimeSecs,
        tags: [...note.tags],
        fields: [...note.fields],
    };
}

function mapNotetype(raw: Wire): BrowseNotetype {
    const config = asWire(raw.config);
    const fields = (Array.isArray(raw.fields) ? raw.fields : [])
        .map((f) => {
            const w = asWire(f);
            return { ord: ordOf(w.ord), name: str(w.name) };
        })
        .sort((a, b) => a.ord - b.ord);
    const templates = (Array.isArray(raw.templates) ? raw.templates : [])
        .map((t) => {
            const w = asWire(t);
            return { ord: ordOf(w.ord), name: str(w.name) };
        })
        .sort((a, b) => a.ord - b.ord);
    return {
        id: num(raw.id),
        name: str(raw.name),
        fields,
        templates,
        sortFieldIdx: num(config.sortFieldIdx),
        css: str(config.css),
        kind: str(config.kind, "KIND_NORMAL"),
    };
}

function mapDeckNode(raw: unknown, parentPath: string): DeckTreeNodeData {
    const w = asWire(raw);
    const localName = str(w.name);
    const name = parentPath ? `${parentPath}::${localName}` : localName;
    const children = (Array.isArray(w.children) ? w.children : []).map((child) => mapDeckNode(child, name));
    return {
        deckId: num(w.deckId),
        name,
        localName,
        level: num(w.level, parentPath ? parentPath.split("::").length : 1),
        collapsed: Boolean(w.collapsed),
        filtered: Boolean(w.filtered),
        newCount: num(w.newCount),
        learnCount: num(w.learnCount),
        reviewCount: num(w.reviewCount),
        totalInDeck: num(w.totalInDeck),
        children,
    };
}

function mapTagNode(raw: unknown, parentPath: string): TagTreeNodeData {
    const w = asWire(raw);
    const localName = str(w.name);
    const name = parentPath ? `${parentPath}::${localName}` : localName;
    const children = (Array.isArray(w.children) ? w.children : []).map((child) => mapTagNode(child, name));
    return {
        name,
        localName,
        level: num(w.level, parentPath ? parentPath.split("::").length : 1),
        collapsed: Boolean(w.collapsed),
        children,
    };
}

function nodesToHtml(nodes: unknown, context: { cardId?: number; side?: "question" | "answer" } = {}): string {
    if (!Array.isArray(nodes)) return "";
    const out: string[] = [];
    for (const raw of nodes) {
        const node = asWire(raw);
        if (typeof node.text === "string") {
            out.push(node.text);
            continue;
        }
        const replacement = node.replacement ? asWire(node.replacement) : null;
        if (replacement && typeof replacement.currentText === "string") {
            const filters = Array.isArray(replacement.filters)
                ? replacement.filters.filter((item): item is string => typeof item === "string")
                : [];
            if (filters.length > 0) {
                out.push(
                    applyPluginFieldFilters(
                        filters,
                        replacement.currentText,
                        typeof replacement.fieldName === "string" ? replacement.fieldName : "",
                        context,
                    ),
                );
            } else {
                out.push(replacement.currentText);
            }
        }
    }
    return out.join("");
}

/** True when the shell is running on the mock CollectionBackend (core unavailable). */
export function shellUsesMockBackend(): boolean {
    try {
        return getBackend().id === "mock";
    } catch {
        return false;
    }
}

function decodeConfigJson(raw: unknown): unknown {
    if (raw === undefined || raw === null) return undefined;
    let bytes: Uint8Array | null = null;
    if (raw instanceof Uint8Array) bytes = raw;
    else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
    else if (Array.isArray(raw)) bytes = Uint8Array.from(raw as number[]);
    else if (typeof raw === "string") {
        try {
            const bin = atob(raw);
            bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        } catch {
            bytes = null;
        }
    } else if (typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)) {
        bytes = Uint8Array.from((raw as { data: number[] }).data);
    }
    if (!bytes || bytes.length === 0) return undefined;
    try {
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return undefined;
    }
}

export function createCoreBrowseSource(): BrowseDataSource {
    const textCache = new Map<string, string>();
    const MAX_TEXT_CACHE = 1500;

    const htmlToText = async (html: string): Promise<string> => {
        if (!html) return "";
        const cached = textCache.get(html);
        if (cached !== undefined) return cached;
        let text: string;
        try {
            const res = await anki.rpc<{ val?: string }>("CardRenderingService", "HtmlToTextLine", { text: html });
            text = typeof res?.val === "string" ? res.val : stripHtmlLocally(html);
        } catch {
            text = stripHtmlLocally(html);
        }
        if (textCache.size >= MAX_TEXT_CACHE) {
            const first = textCache.keys().next().value;
            if (first !== undefined) textCache.delete(first);
        }
        textCache.set(html, text);
        return text;
    };

    const source: BrowseDataSource = {
        kind: "core",

        async searchCards(search: string): Promise<number[]> {
            const res = await anki.rpc<{ ids?: unknown }>("SearchService", "SearchCards", { search });
            return numArray(res?.ids);
        },

        async searchNotes(search: string): Promise<number[]> {
            const res = await anki.rpc<{ ids?: unknown }>("SearchService", "SearchNotes", { search });
            return numArray(res?.ids);
        },

        async getCard(cardId: number): Promise<BrowseCard> {
            const res = await anki.rpc<Wire>("CardsService", "GetCard", { cid: cardId });
            return mapCard(asWire(res));
        },

        async getNote(noteId: number): Promise<BrowseNote> {
            const res = await anki.rpc<Wire>("NotesService", "GetNote", { nid: noteId });
            return mapNote(asWire(res));
        },

        async getNotesAndCards(
            noteIds: number[],
            cardIds: number[],
        ): Promise<{ notes: BrowseNote[]; cards: BrowseCard[] }> {
            const res = await anki.rpc<{ notes?: unknown; cards?: unknown }>("NotesService", "GetNotesAndCards", {
                nids: noteIds,
                cids: cardIds,
            });
            const notes = Array.isArray(res?.notes) ? res.notes.map((n) => mapNote(asWire(n))) : [];
            const cards = Array.isArray(res?.cards) ? res.cards.map((c) => mapCard(asWire(c))) : [];
            return { notes, cards };
        },

        async getNotetype(notetypeId: number): Promise<BrowseNotetype> {
            const res = await anki.rpc<Wire>("NotetypesService", "GetNotetype", { ntid: notetypeId });
            return mapNotetype(asWire(res));
        },

        async getNotetypeNames(): Promise<BrowseNotetypeName[]> {
            const res = await anki.rpc<{ entries?: unknown }>("NotetypesService", "GetNotetypeNames", {});
            const entries = Array.isArray(res?.entries) ? res.entries : [];
            return entries
                .map((e) => {
                    const w = asWire(e);
                    return { id: num(w.id), name: str(w.name) };
                })
                .filter((e) => e.id !== 0 || e.name !== "");
        },

        async getDeckTree(): Promise<DeckTreeNodeData[]> {
            const res = await anki.rpc<Wire>("DecksService", "DeckTree", { now: Math.floor(Date.now() / 1000) });
            const root = asWire(res);
            const children = Array.isArray(root.children) ? root.children : [];
            return children.map((child) => mapDeckNode(child, ""));
        },

        async getTagTree(): Promise<TagTreeNodeData[]> {
            const res = await anki.rpc<Wire>("TagsService", "TagTree", {});
            const root = asWire(res);
            const children = Array.isArray(root.children) ? root.children : [];
            return children.map((child) => mapTagNode(child, ""));
        },

        async getTiming(): Promise<TimingInfo> {
            const res = await anki.rpc<Wire>("SchedulerService", "SchedTimingToday", {});
            return { daysElapsed: num(res?.daysElapsed), nextDayAt: num(res?.nextDayAt) };
        },

        htmlToText,

        async renderCard(cardId: number): Promise<RenderedCard> {
            const res = await anki.rpc<Wire>("CardRenderingService", "RenderExistingCard", {
                cardId,
                browser: true,
                partialRender: false,
            });
            await preparePluginFieldFilters({ cardId });
            return {
                questionHtml: nodesToHtml(res?.questionNodes, { cardId, side: "question" }),
                answerHtml: nodesToHtml(res?.answerNodes, { cardId, side: "answer" }),
                css: str(res?.css),
                isEmpty: Boolean(res?.isEmpty),
            };
        },

        async cardsOfNote(noteId: number): Promise<number[]> {
            const res = await anki.rpc<{ cids?: unknown }>("NotesService", "CardsOfNote", { nid: noteId });
            return numArray(res?.cids);
        },

        async newNote(notetypeId: number): Promise<BrowseNote> {
            const res = await anki.rpc<Wire>("NotesService", "NewNote", { ntid: notetypeId });
            return mapNote(asWire(res));
        },

        async addNote(note: BrowseNote, deckId: number): Promise<number> {
            const res = await anki.rpc<{ noteId?: unknown }>("NotesService", "AddNote", {
                note: wireNote(note),
                deckId,
            });
            return num(res?.noteId);
        },

        async updateNotes(notes: BrowseNote[]): Promise<void> {
            await anki.rpc("NotesService", "UpdateNotes", { notes: notes.map(wireNote) });
        },

        async removeNotes(noteIds: number[]): Promise<void> {
            if (noteIds.length === 0) return;
            await anki.rpc("NotesService", "RemoveNotes", { noteIds });
        },

        async removeCards(cardIds: number[]): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("CardsService", "RemoveCards", { cardIds });
        },

        async setDeck(cardIds: number[], deckId: number): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("CardsService", "SetDeck", { cardIds, deckId });
        },

        async setFlag(cardIds: number[], flag: number): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("CardsService", "SetFlag", { cardIds, flag });
        },

        async buryOrSuspend(cardIds: number[], mode: SuspendMode): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("SchedulerService", "BuryOrSuspendCards", {
                cardIds,
                mode: mode === "suspend" ? "SUSPEND" : "BURY_SCHED",
            });
        },

        async restoreCards(cardIds: number[]): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("SchedulerService", "RestoreBuriedAndSuspendedCards", { cids: cardIds });
        },

        async addNoteTags(noteIds: number[], tags: string): Promise<void> {
            if (noteIds.length === 0 || !tags.trim()) return;
            await anki.rpc("TagsService", "AddNoteTags", { noteIds, tags });
        },

        async removeNoteTags(noteIds: number[], tags: string): Promise<void> {
            if (noteIds.length === 0 || !tags.trim()) return;
            await anki.rpc("TagsService", "RemoveNoteTags", { noteIds, tags });
        },

        async clearUnusedTags(): Promise<void> {
            await anki.rpc("TagsService", "ClearUnusedTags", {});
        },

        async findAndReplace(args: FindAndReplaceArgs): Promise<number> {
            if (args.noteIds.length === 0) return 0;
            const res = await anki.rpc<{ count?: unknown }>("SearchService", "FindAndReplace", {
                nids: args.noteIds,
                search: args.search,
                replacement: args.replacement,
                regex: args.regex,
                matchCase: args.matchCase,
                fieldName: args.fieldName,
            });
            return num(res?.count);
        },

        async undo(): Promise<void> {
            await anki.rpc("CollectionService", "Undo", {});
        },

        async redo(): Promise<void> {
            await anki.rpc("CollectionService", "Redo", {});
        },

        async getUndoStatus(): Promise<UndoInfo> {
            try {
                const res = await anki.rpc<Wire>("CollectionService", "GetUndoStatus", {});
                return { undo: str(res?.undo), redo: str(res?.redo) };
            } catch {
                return { undo: "", redo: "" };
            }
        },

        /* ---- scheduling operations ---- */

        async setDueDate(cardIds: number[], days: string): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("SchedulerService", "SetDueDate", { cardIds, days });
        },

        async gradeNow(cardIds: number[], rating: GradeRating): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("SchedulerService", "GradeNow", { cardIds, rating });
        },

        async resetCards(
            cardIds: number[],
            opts: { restorePosition: boolean; resetCounts: boolean },
        ): Promise<void> {
            if (cardIds.length === 0) return;
            await anki.rpc("SchedulerService", "ScheduleCardsAsNew", {
                cardIds,
                log: false,
                restorePosition: opts.restorePosition,
                resetCounts: opts.resetCounts,
                context: "BROWSER",
            });
        },

        async resetCardsDefaults(): Promise<{ restorePosition: boolean; resetCounts: boolean }> {
            const res = await anki.rpc<Wire>("SchedulerService", "ScheduleCardsAsNewDefaults", {
                context: "BROWSER",
            });
            return {
                restorePosition: Boolean(res?.restorePosition),
                resetCounts: Boolean(res?.resetCounts),
            };
        },

        async repositionDefaults(): Promise<{ random: boolean; shift: boolean }> {
            const res = await anki.rpc<Wire>("SchedulerService", "RepositionDefaults", {});
            return { random: Boolean(res?.random), shift: Boolean(res?.shift) };
        },

        async sortCards(
            cardIds: number[],
            opts: { startingFrom: number; stepSize: number; randomize: boolean; shiftExisting: boolean },
        ): Promise<number> {
            if (cardIds.length === 0) return 0;
            const res = await anki.rpc<{ count?: unknown }>("SchedulerService", "SortCards", {
                cardIds,
                startingFrom: opts.startingFrom,
                stepSize: opts.stepSize,
                randomize: opts.randomize,
                shiftExisting: opts.shiftExisting,
            });
            return num(res?.count);
        },

        /* ---- note type change ---- */

        async getSingleNotetypeOfNotes(noteIds: number[]): Promise<number> {
            const res = await anki.rpc<{ ntid?: unknown }>("NotesService", "GetSingleNotetypeOfNotes", {
                noteIds,
            });
            return num(res?.ntid);
        },

        async getChangeNotetypeInfo(oldNotetypeId: number, newNotetypeId: number): Promise<ChangeNotetypeInfoData> {
            const res = await anki.rpc<Wire>("NotetypesService", "GetChangeNotetypeInfo", {
                oldNotetypeId,
                newNotetypeId,
            });
            const inputRaw = asWire(res?.input);
            return {
                oldFieldNames: strArray(res?.oldFieldNames),
                oldTemplateNames: strArray(res?.oldTemplateNames),
                newFieldNames: strArray(res?.newFieldNames),
                newTemplateNames: strArray(res?.newTemplateNames),
                oldNotetypeName: str(res?.oldNotetypeName),
                input: {
                    noteIds: numArray(inputRaw.noteIds),
                    newFields: numArray(inputRaw.newFields),
                    newTemplates: numArray(inputRaw.newTemplates),
                    oldNotetypeId: num(inputRaw.oldNotetypeId),
                    newNotetypeId: num(inputRaw.newNotetypeId),
                    currentSchema: num(inputRaw.currentSchema),
                    oldNotetypeName: str(inputRaw.oldNotetypeName),
                    isCloze: Boolean(inputRaw.isCloze),
                },
            };
        },

        async changeNotetype(request: ChangeNotetypeRequestData): Promise<void> {
            await anki.rpc("NotetypesService", "ChangeNotetype", {
                noteIds: request.noteIds,
                newFields: request.newFields,
                newTemplates: request.newTemplates,
                oldNotetypeId: request.oldNotetypeId,
                newNotetypeId: request.newNotetypeId,
                currentSchema: request.currentSchema,
                oldNotetypeName: request.oldNotetypeName,
                isCloze: request.isCloze,
            });
        },

        /* ---- export ---- */

        async exportCsv(kind: "notes" | "cards", opts: ExportCsvOptions): Promise<ExportCsvResult> {
            const virtualName = `export-${Date.now()}.txt`;
            const limit = opts.wholeCollection
                ? { wholeCollection: {} }
                : kind === "notes"
                  ? { noteIds: { noteIds: opts.noteIds } }
                  : { cardIds: { cids: opts.cardIds } };
            const call = (outPath: string) =>
                kind === "notes"
                    ? anki.rpc<{ val?: unknown }>("ImportExportService", "ExportNoteCsv", {
                          outPath,
                          withHtml: opts.withHtml,
                          withTags: opts.withTags,
                          withDeck: opts.withDeck,
                          withNotetype: opts.withNotetype,
                          withGuid: opts.withGuid,
                          limit,
                      })
                    : anki.rpc<{ val?: unknown }>("ImportExportService", "ExportCardCsv", {
                          outPath,
                          withHtml: opts.withHtml,
                          limit,
                      });
            const inExports = `/anki/exports/${virtualName}`;
            let res: { val?: unknown };
            try {
                res = await call(inExports);
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (!/Is a directory|os error 31|EISDIR/i.test(message)) throw err;
                res = await call(virtualName);
            }
            let bytes: Uint8Array;
            const existsInExports = await anki.fileExists(inExports).catch(() => false);
            if (existsInExports) bytes = await anki.readFile(inExports);
            else bytes = await anki.readFile(`/${virtualName}`);
            return { count: num(res?.val), bytes };
        },

        /* ---- sidebar operations ---- */

        async renameTag(currentPrefix: string, newPrefix: string): Promise<number> {
            const res = await anki.rpc<{ count?: unknown }>("TagsService", "RenameTags", {
                currentPrefix,
                newPrefix,
            });
            return num(res?.count);
        },

        async removeTag(tag: string): Promise<number> {
            const res = await anki.rpc<{ count?: unknown }>("TagsService", "RemoveTags", { val: tag });
            return num(res?.count);
        },

        async renameDeck(deckId: number, newName: string): Promise<void> {
            await anki.rpc("DecksService", "RenameDeck", { deckId, newName });
        },

        async removeDeck(deckId: number): Promise<number> {
            const res = await anki.rpc<{ count?: unknown }>("DecksService", "RemoveDecks", { dids: [deckId] });
            return num(res?.count);
        },

        async getFilteredDeckOrderLabels(): Promise<string[]> {
            const res = await anki.rpc<{ vals?: unknown }>("DecksService", "FilteredDeckOrderLabels", {});
            return strArray(res?.vals);
        },

        async createFilteredDeck(opts: FilteredDeckOptions): Promise<number> {
            const base = await anki.rpc<Wire>("DecksService", "GetOrCreateFilteredDeck", { did: 0 });
            const baseConfig = base.config && typeof base.config === "object" ? asWire(base.config) : {};
            const searchTerms = [
                {
                    search: opts.search,
                    limit: Math.max(0, Math.floor(opts.limit)),
                    order: opts.order,
                },
            ];
            if (opts.search2 && opts.search2.trim()) {
                searchTerms.push({
                    search: opts.search2.trim(),
                    limit: Math.max(0, Math.floor(opts.limit2 ?? 100)),
                    order: opts.order2 ?? 0,
                });
            }
            const payload = {
                ...base,
                id: num(base.id),
                name: opts.name,
                allowEmpty: opts.allowEmpty ?? false,
                config: {
                    ...baseConfig,
                    reschedule: opts.reschedule,
                    searchTerms,
                },
            };
            const res = await anki.rpc<{ id?: unknown }>("DecksService", "AddOrUpdateFilteredDeck", payload);
            return num(res?.id);
        },

        /** Official browser state from collection config (`activeCols`, sort keys, ...). */
        async getBrowserState(): Promise<BrowserStateRaw | null> {
            const keys = [
                "activeCols",
                "activeNoteCols",
                "sortType",
                "noteSortType",
                "sortBackwards",
                "browserNoteSortBackwards",
                "browserTableShowNotesMode",
            ] as const;
            const results = await Promise.all(
                keys.map(async (key) => {
                    try {
                        const res = await anki.rpc<{ json?: unknown }>("ConfigService", "GetConfigJson", { val: key });
                        return [key, decodeConfigJson(res?.json)] as const;
                    } catch {
                        return [key, undefined] as const;
                    }
                }),
            );
            const state: BrowserStateRaw = {};
            let found = false;
            for (const [key, value] of results) {
                if (value === undefined) continue;
                found = true;
                (state as Record<string, unknown>)[key] = value;
            }
            return found ? state : null;
        },

        /** Persist browser config with SetConfigJsonNoUndo (not part of undo history). */
        async setBrowserConfig(entries: Record<string, unknown>): Promise<void> {
            const encoder = new TextEncoder();
            for (const [key, value] of Object.entries(entries)) {
                await anki.rpc("ConfigService", "SetConfigJsonNoUndo", {
                    key,
                    valueJson: encoder.encode(JSON.stringify(value)),
                });
            }
        },
    };

    return source;
}

/** Resolve the default data source for a new Browser window. */
export function resolveBrowseSource(custom?: BrowseDataSource): BrowseDataSource {
    if (custom) return custom;
    if (shellUsesMockBackend()) {
        // Lazy import is unnecessary: mock.ts only depends on ./format.
        return createMockBrowseSource();
    }
    return createCoreBrowseSource();
}
