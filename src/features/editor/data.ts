/**
 * Editor data layer: all Anki RPC calls for the add/edit/note-type windows.
 *
 * Every function here talks to the official Rust core through `anki.rpc`
 * (see src/core/index.ts) and converts between the protobuf-shaped plain
 * objects (camelCase fields, enums as names, int64 as number) and the small
 * view models used by the editor components.
 */
import { anki } from "@/core";
import { containsMathJax, mathJaxDocumentAutoTypesetScript, mathJaxDocumentHead } from "../../runtime/mathjax";
import { imageOcclusionDocumentHead } from "../../runtime/imageOcclusion";
import { getPluginCardCss, getPluginCardScripts } from "../plugins/runtime";

/* ==========================================================================
 * Public view models
 * ========================================================================== */

export interface NoteData {
    id: number;
    guid: string;
    notetypeId: number;
    mtimeSecs: number;
    usn: number;
    tags: string[];
    fields: string[];
}

export interface CardData {
    id: number;
    noteId: number;
    deckId: number;
    templateIdx: number;
    ctype: number;
    queue: number;
    due: number;
}

export interface FieldConfigData {
    sticky: boolean;
    rtl: boolean;
    fontName: string;
    fontSize: number;
    description: string;
    plainText: boolean;
    collapsed: boolean;
    excludeFromSearch: boolean;
    preventDeletion: boolean;
    id?: number;
    tag?: number;
    other: unknown;
}

export interface FieldData {
    name: string;
    /** Ordinal in the already-saved notetype (identity for updates). Undefined for new fields. */
    origOrd?: number;
    config: FieldConfigData;
}

export interface TemplateConfigData {
    qFormat: string;
    aFormat: string;
    qFormatBrowser: string;
    aFormatBrowser: string;
    targetDeckId: number;
    browserFontName: string;
    browserFontSize: number;
    id?: number;
    other: unknown;
}

export interface TemplateData {
    name: string;
    /** Ordinal in the already-saved notetype (identity for updates). Undefined for new templates. */
    origOrd?: number;
    mtimeSecs: number;
    usn: number;
    config: TemplateConfigData;
}

export interface CardRequirementData {
    cardOrd: number;
    kind: string;
    fieldOrds: number[];
}

export interface NotetypeConfigData {
    kind: "KIND_NORMAL" | "KIND_CLOZE";
    sortFieldIdx: number;
    css: string;
    latexPre: string;
    latexPost: string;
    latexSvg: boolean;
    reqs: CardRequirementData[];
    originalStockKind?: string;
    originalId?: number;
    other: unknown;
}

export interface NotetypeData {
    id: number;
    name: string;
    mtimeSecs: number;
    usn: number;
    config: NotetypeConfigData;
    fields: FieldData[];
    templates: TemplateData[];
}

export interface NotetypeSummary {
    id: number;
    name: string;
    useCount: number;
}

export interface DeckChoice {
    id: number;
    /** Full deck path, e.g. "日语::JLPT N2". */
    fullName: string;
    /** Leaf name. */
    name: string;
    level: number;
}

export interface DefaultsForAdding {
    deckId: number;
    notetypeId: number;
}

export interface CardRenderResult {
    questionHtml: string;
    answerHtml: string;
    css: string;
    latexSvg: boolean;
    isEmpty: boolean;
}

export interface AddNoteResult {
    noteId: number;
}

export type StockNotetypeKind =
    | "KIND_BASIC"
    | "KIND_BASIC_AND_REVERSED"
    | "KIND_BASIC_OPTIONAL_REVERSED"
    | "KIND_IMAGE_OCCLUSION"
    | "KIND_BASIC_TYPING"
    | "KIND_CLOZE";

/* ==========================================================================
 * Small coercion helpers (protobufjs objects -> plain values)
 * ========================================================================== */

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
    return value && typeof value === "object" ? (value as Raw) : {};
}

function num(value: unknown, fallback = 0): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    if (typeof value === "bigint") return Number(value);
    if (value && typeof value === "object" && "val" in (value as Raw)) {
        return num((value as Raw).val, fallback);
    }
    return fallback;
}

function str(value: unknown, fallback = ""): string {
    return typeof value === "string" ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
    return typeof value === "boolean" ? value : fallback;
}

/** Converts the `bytes` fields returned by protobufjs into something we can keep and re-send. */
function keepBytes(value: unknown): unknown {
    if (value instanceof Uint8Array) return value;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return new Uint8Array(value);
    if (value && typeof value === "object") {
        const data = (value as Raw).data;
        if (data instanceof Uint8Array) return data;
        if (Array.isArray(data)) return new Uint8Array(data);
        if (typeof (value as Raw).type === "string" && data && typeof data === "object") {
            const entries = Object.values(data as Record<string, number>);
            if (entries.every((n) => typeof n === "number")) return new Uint8Array(entries);
        }
    }
    return new Uint8Array(0);
}

function bytesForRequest(value: unknown): Uint8Array | string {
    if (value instanceof Uint8Array) return value;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return new Uint8Array(value);
    if (value && typeof value === "object") {
        const data = (value as Raw).data;
        if (data instanceof Uint8Array) return data;
        if (Array.isArray(data)) return new Uint8Array(data);
    }
    return new Uint8Array(0);
}

function decodeJsonBytes(value: unknown): string {
    if (typeof value === "string") return value;
    if (value instanceof Uint8Array) return new TextDecoder("utf-8").decode(value);
    if (Array.isArray(value)) return new TextDecoder("utf-8").decode(new Uint8Array(value));
    if (value && typeof value === "object") {
        const data = (value as Raw).data;
        if (data instanceof Uint8Array) return new TextDecoder("utf-8").decode(data);
        if (Array.isArray(data)) return new TextDecoder("utf-8").decode(new Uint8Array(data));
        if (typeof data === "string") return data;
    }
    return "";
}

/** Human-readable message from any error thrown by the client / core. */
export function errorMessage(err: unknown): string {
    if (err && typeof err === "object") {
        const message = (err as { message?: unknown }).message;
        if (typeof message === "string" && message.trim()) return message;
    }
    return String(err ?? "未知错误");
}

/* ==========================================================================
 * Normalisation: raw protobuf objects -> view models
 * ========================================================================== */

export function noteFromProto(raw: unknown): NoteData {
    const r = asRecord(raw);
    const fields = Array.isArray(r.fields) ? r.fields.map((f) => str(f)) : [];
    const tags = Array.isArray(r.tags) ? r.tags.map((t) => str(t)) : [];
    return {
        id: num(r.id),
        guid: str(r.guid),
        notetypeId: num(r.notetypeId),
        mtimeSecs: num(r.mtimeSecs),
        usn: num(r.usn),
        tags,
        fields,
    };
}

export function noteToProto(note: NoteData): Record<string, unknown> {
    return {
        id: note.id,
        guid: note.guid,
        notetypeId: note.notetypeId,
        mtimeSecs: note.mtimeSecs,
        usn: note.usn,
        tags: note.tags,
        fields: note.fields,
    };
}

export function cardFromProto(raw: unknown): CardData {
    const r = asRecord(raw);
    return {
        id: num(r.id),
        noteId: num(r.noteId),
        deckId: num(r.deckId),
        templateIdx: num(r.templateIdx),
        ctype: num(r.ctype),
        queue: num(r.queue),
        due: num(r.due),
    };
}

export function defaultFieldConfig(): FieldConfigData {
    return {
        sticky: false,
        rtl: false,
        fontName: "Arial",
        fontSize: 20,
        description: "",
        plainText: false,
        collapsed: false,
        excludeFromSearch: false,
        preventDeletion: false,
        other: new Uint8Array(0),
    };
}

export function defaultTemplateConfig(): TemplateConfigData {
    return {
        qFormat: "",
        aFormat: "",
        qFormatBrowser: "",
        aFormatBrowser: "",
        targetDeckId: 0,
        browserFontName: "",
        browserFontSize: 0,
        other: new Uint8Array(0),
    };
}

function fieldFromProto(raw: unknown): FieldData {
    const r = asRecord(raw);
    const c = asRecord(r.config);
    const ordVal = r.ord === null || r.ord === undefined ? undefined : num(r.ord, -1);
    const config: FieldConfigData = {
        sticky: bool(c.sticky),
        rtl: bool(c.rtl),
        fontName: str(c.fontName, "Arial"),
        fontSize: num(c.fontSize, 20) || 20,
        description: str(c.description),
        plainText: bool(c.plainText),
        collapsed: bool(c.collapsed),
        excludeFromSearch: bool(c.excludeFromSearch),
        preventDeletion: bool(c.preventDeletion),
        other: keepBytes(c.other),
    };
    if (c.id !== null && c.id !== undefined) config.id = num(c.id);
    if (c.tag !== null && c.tag !== undefined) config.tag = num(c.tag);
    return {
        name: str(r.name),
        origOrd: ordVal !== undefined && ordVal >= 0 ? ordVal : undefined,
        config,
    };
}

function fieldToProto(field: FieldData): Record<string, unknown> {
    const c = field.config;
    const config: Record<string, unknown> = {
        sticky: c.sticky,
        rtl: c.rtl,
        fontName: c.fontName,
        fontSize: c.fontSize,
        description: c.description,
        plainText: c.plainText,
        collapsed: c.collapsed,
        excludeFromSearch: c.excludeFromSearch,
        preventDeletion: c.preventDeletion,
        other: bytesForRequest(c.other),
    };
    if (c.id !== undefined && c.id !== null) config.id = c.id;
    if (c.tag !== undefined && c.tag !== null) config.tag = c.tag;
    const out: Record<string, unknown> = { name: field.name, config };
    if (field.origOrd !== undefined) out.ord = { val: field.origOrd };
    return out;
}

function templateFromProto(raw: unknown): TemplateData {
    const r = asRecord(raw);
    const c = asRecord(r.config);
    const ordVal = r.ord === null || r.ord === undefined ? undefined : num(r.ord, -1);
    const config: TemplateConfigData = {
        qFormat: str(c.qFormat),
        aFormat: str(c.aFormat),
        qFormatBrowser: str(c.qFormatBrowser),
        aFormatBrowser: str(c.aFormatBrowser),
        targetDeckId: num(c.targetDeckId),
        browserFontName: str(c.browserFontName),
        browserFontSize: num(c.browserFontSize),
        other: keepBytes(c.other),
    };
    if (c.id !== null && c.id !== undefined) config.id = num(c.id);
    return {
        name: str(r.name),
        origOrd: ordVal !== undefined && ordVal >= 0 ? ordVal : undefined,
        mtimeSecs: num(r.mtimeSecs),
        usn: num(r.usn),
        config,
    };
}

function templateToProto(template: TemplateData): Record<string, unknown> {
    const c = template.config;
    const config: Record<string, unknown> = {
        qFormat: c.qFormat,
        aFormat: c.aFormat,
        qFormatBrowser: c.qFormatBrowser,
        aFormatBrowser: c.aFormatBrowser,
        targetDeckId: c.targetDeckId,
        browserFontName: c.browserFontName,
        browserFontSize: c.browserFontSize,
        other: bytesForRequest(c.other),
    };
    if (c.id !== undefined && c.id !== null) config.id = c.id;
    const out: Record<string, unknown> = {
        name: template.name,
        mtimeSecs: template.mtimeSecs,
        usn: template.usn,
        config,
    };
    if (template.origOrd !== undefined) out.ord = { val: template.origOrd };
    return out;
}

export function notetypeFromProto(raw: unknown): NotetypeData {
    const r = asRecord(raw);
    const c = asRecord(r.config);
    const kind = c.kind === "KIND_CLOZE" ? "KIND_CLOZE" : "KIND_NORMAL";
    const reqs: CardRequirementData[] = Array.isArray(c.reqs)
        ? c.reqs.map((entry) => {
              const e = asRecord(entry);
              return {
                  cardOrd: num(e.cardOrd),
                  kind: str(e.kind, "KIND_NONE"),
                  fieldOrds: Array.isArray(e.fieldOrds) ? e.fieldOrds.map((v) => num(v)) : [],
              };
          })
        : [];
    const config: NotetypeConfigData = {
        kind,
        sortFieldIdx: num(c.sortFieldIdx),
        css: str(c.css),
        latexPre: str(c.latexPre),
        latexPost: str(c.latexPost),
        latexSvg: bool(c.latexSvg),
        reqs,
        other: keepBytes(c.other),
    };
    if (typeof c.originalStockKind === "string" && c.originalStockKind) config.originalStockKind = c.originalStockKind;
    if (c.originalId !== null && c.originalId !== undefined) config.originalId = num(c.originalId);
    return {
        id: num(r.id),
        name: str(r.name),
        mtimeSecs: num(r.mtimeSecs),
        usn: num(r.usn),
        config,
        fields: Array.isArray(r.fields) ? r.fields.map(fieldFromProto) : [],
        templates: Array.isArray(r.templates) ? r.templates.map(templateFromProto) : [],
    };
}

export function notetypeToProto(nt: NotetypeData): Record<string, unknown> {
    const c = nt.config;
    const config: Record<string, unknown> = {
        kind: c.kind,
        sortFieldIdx: c.sortFieldIdx,
        css: c.css,
        latexPre: c.latexPre,
        latexPost: c.latexPost,
        latexSvg: c.latexSvg,
        reqs: c.reqs.map((r) => ({ cardOrd: r.cardOrd, kind: r.kind, fieldOrds: r.fieldOrds })),
        other: bytesForRequest(c.other),
    };
    if (c.originalStockKind) config.originalStockKind = c.originalStockKind;
    if (c.originalId !== undefined && c.originalId !== null) config.originalId = c.originalId;
    return {
        id: nt.id,
        name: nt.name,
        mtimeSecs: nt.mtimeSecs,
        usn: nt.usn,
        config,
        fields: nt.fields.map(fieldToProto),
        templates: nt.templates.map(templateToProto),
    };
}

export function cloneNotetype(nt: NotetypeData): NotetypeData {
    return {
        id: nt.id,
        name: nt.name,
        mtimeSecs: nt.mtimeSecs,
        usn: nt.usn,
        config: {
            ...nt.config,
            reqs: nt.config.reqs.map((r) => ({ ...r, fieldOrds: [...r.fieldOrds] })),
        },
        fields: nt.fields.map((f) => ({ name: f.name, origOrd: f.origOrd, config: { ...f.config } })),
        templates: nt.templates.map((t) => ({
            name: t.name,
            origOrd: t.origOrd,
            mtimeSecs: t.mtimeSecs,
            usn: t.usn,
            config: { ...t.config },
        })),
    };
}

/* ==========================================================================
 * RPC wrappers
 * ========================================================================== */

/** Decks, note types and the last-used deck/note type for adding notes. */
export async function defaultsForAdding(): Promise<DefaultsForAdding> {
    const res = await anki.rpc<Raw>("NotesService", "DefaultsForAdding", {});
    return { deckId: num(res.deckId), notetypeId: num(res.notetypeId) };
}

export async function listDecks(): Promise<DeckChoice[]> {
    const tree = await anki.rpc<Raw>("DecksService", "DeckTree", { now: 0 });
    const out: DeckChoice[] = [];
    const walk = (nodes: unknown, prefix: string) => {
        if (!Array.isArray(nodes)) return;
        for (const raw of nodes) {
            const node = asRecord(raw);
            const name = str(node.name);
            if (!name) continue;
            const fullName = prefix ? `${prefix}::${name}` : name;
            out.push({ id: num(node.deckId), name, fullName, level: num(node.level, 1) });
            walk(node.children, fullName);
        }
    };
    walk(tree.children, "");
    return out;
}

export async function listNotetypes(): Promise<NotetypeSummary[]> {
    const res = await anki.rpc<Raw>("NotetypesService", "GetNotetypeNamesAndCounts", {});
    const entries = Array.isArray(res.entries) ? res.entries : [];
    return entries.map((raw) => {
        const r = asRecord(raw);
        return { id: num(r.id), name: str(r.name), useCount: num(r.useCount) };
    });
}

export async function getNotetype(ntid: number): Promise<NotetypeData> {
    const res = await anki.rpc<Raw>("NotetypesService", "GetNotetype", { ntid });
    return notetypeFromProto(res);
}

export async function newNote(notetypeId: number): Promise<NoteData> {
    const res = await anki.rpc<Raw>("NotesService", "NewNote", { ntid: notetypeId });
    return noteFromProto(res);
}

export async function getNote(nid: number): Promise<NoteData> {
    const res = await anki.rpc<Raw>("NotesService", "GetNote", { nid });
    return noteFromProto(res);
}

export async function getCard(cid: number): Promise<CardData> {
    const res = await anki.rpc<Raw>("CardsService", "GetCard", { cid });
    return cardFromProto(res);
}

export async function addNote(note: NoteData, deckId: number): Promise<AddNoteResult> {
    const res = await anki.rpc<Raw>("NotesService", "AddNote", {
        note: noteToProto(note),
        deckId,
    });
    return { noteId: num(res.noteId) };
}

export async function updateNotes(note: NoteData): Promise<void> {
    await anki.rpc<Raw>("NotesService", "UpdateNotes", { notes: [noteToProto(note)] });
}

export async function removeNotes(noteIds: number[]): Promise<void> {
    await anki.rpc<Raw>("NotesService", "RemoveNotes", { noteIds });
}

/** Fetches a card and its note + notetype (used by EditCurrentDialog). */
export async function loadCardContext(cardId: number): Promise<{
    card: CardData;
    note: NoteData;
    notetype: NotetypeData;
}> {
    const card = await getCard(cardId);
    const note = await getNote(card.noteId);
    const notetype = await getNotetype(note.notetypeId);
    return { card, note, notetype };
}

export async function getNoteCards(noteId: number): Promise<number[]> {
    const res = await anki.rpc<Raw>("NotesService", "CardsOfNote", { nid: noteId });
    return Array.isArray(res.cids) ? res.cids.map((v) => num(v)) : [];
}

export async function completeTag(input: string, matchLimit = 10): Promise<string[]> {
    const res = await anki.rpc<Raw>("TagsService", "CompleteTag", { input, matchLimit });
    return Array.isArray(res.tags) ? res.tags.map((t) => str(t)) : [];
}

function nodesToHtml(nodes: unknown): string {
    if (!Array.isArray(nodes)) return "";
    let html = "";
    for (const raw of nodes) {
        const node = asRecord(raw);
        if (typeof node.text === "string") {
            html += node.text;
        } else if (node.replacement && typeof node.replacement === "object") {
            html += str(asRecord(node.replacement).currentText);
        }
    }
    return html;
}

export async function renderUncommittedCard(
    note: NoteData,
    cardOrd: number,
    template: TemplateData,
    fillEmpty = true,
): Promise<CardRenderResult> {
    const res = await anki.rpc<Raw>("CardRenderingService", "RenderUncommittedCard", {
        note: noteToProto(note),
        cardOrd,
        template: templateToProto(template),
        fillEmpty,
    });
    return {
        questionHtml: nodesToHtml(res.questionNodes),
        answerHtml: nodesToHtml(res.answerNodes),
        css: str(res.css),
        latexSvg: bool(res.latexSvg),
        isEmpty: bool(res.isEmpty),
    };
}

/* ---- Note types management ----------------------------------------------- */

export async function addNotetype(nt: NotetypeData): Promise<number> {
    const res = await anki.rpc<Raw>("NotetypesService", "AddNotetype", notetypeToProto(nt));
    return num(res.id);
}

export async function updateNotetype(nt: NotetypeData): Promise<void> {
    await anki.rpc<Raw>("NotetypesService", "UpdateNotetype", notetypeToProto(nt));
}

export async function removeNotetype(ntid: number): Promise<void> {
    await anki.rpc<Raw>("NotetypesService", "RemoveNotetype", { ntid });
}

/** Resets a stock (or stock-derived) note type back to its original fields/templates/CSS. */
export async function restoreNotetypeToStock(ntid: number, forceKind?: StockNotetypeKind): Promise<void> {
    const req: Record<string, unknown> = { notetypeId: { ntid } };
    if (forceKind) req.forceKind = forceKind;
    await anki.rpc<Raw>("NotetypesService", "RestoreNotetypeToStock", req);
}

/** Looks up a deck by full name, creating it when missing (like col.decks.id(name)). */
export async function getOrCreateDeckIdByName(name: string): Promise<number> {
    const trimmed = name.trim();
    if (!trimmed) return 0;
    const found = await anki.rpc<Raw>("DecksService", "GetDeckIdByName", { val: trimmed });
    const did = num(found.did);
    if (did > 0) return did;
    try {
        const created = await anki.rpc<Raw>("DecksService", "AddDeck", { name: trimmed });
        if (num(created.id) > 0) return num(created.id);
        const again = await anki.rpc<Raw>("DecksService", "GetDeckIdByName", { val: trimmed });
        return num(again.did);
    } catch {
        return 0;
    }
}

/** Counts cards matching an Anki search query (SearchService.SearchCards). */
export async function countCards(search: string): Promise<number> {
    const res = await anki.rpc<Raw>("SearchService", "SearchCards", { search });
    return Array.isArray(res.ids) ? res.ids.length : 0;
}

/**
 * Counts the cards generated from a given note type template ordinal
 * (Anki search: note:"<名称>" card:<ord+1>). Returns 0 for unsaved note types.
 */
export async function countCardsForTemplate(notetypeName: string, templateOrd: number): Promise<number> {
    const name = notetypeName.replace(/"/g, "").trim();
    if (!name) return 0;
    return countCards(`note:"${name}" card:${templateOrd + 1}`);
}

export async function getStockNotetypeLegacy(kind: StockNotetypeKind): Promise<Record<string, unknown>> {
    const res = await anki.rpc<Raw>("NotetypesService", "GetStockNotetypeLegacy", { kind });
    const text = decodeJsonBytes(res.json);
    const parsed = JSON.parse(text) as unknown;
    return asRecord(parsed);
}

export async function addNotetypeLegacy(ntJson: Record<string, unknown>): Promise<number> {
    const json = new TextEncoder().encode(JSON.stringify(ntJson));
    const res = await anki.rpc<Raw>("NotetypesService", "AddNotetypeLegacy", { json });
    return num(res.id);
}

export async function setCurrentDeck(deckId: number): Promise<void> {
    await anki.rpc<Raw>("DecksService", "SetCurrentDeck", { did: deckId });
}

/* ---- Media / attachments -------------------------------------------------- */

export async function addMediaFile(fileName: string, bytes: Uint8Array): Promise<string> {
    const res = await anki.rpc<Raw>("MediaService", "AddMediaFile", {
        desiredName: fileName,
        data: bytes,
    });
    return str(res.val);
}

/** Reads a browser File into a Uint8Array. */
export async function readFileBytes(file: File): Promise<Uint8Array> {
    const buffer = await file.arrayBuffer();
    return new Uint8Array(buffer);
}

/* ==========================================================================
 * Preview HTML helpers
 * ========================================================================== */

/** Escapes text for safe inclusion in an HTML document. */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

export interface CardDocumentOptions {
    css: string;
    /** Card ordinal used for the `cardN` body class. */
    ord?: number;
    /** Which side is rendered. */
    side: "question" | "answer";
    /** Adds Anki's night-mode classes (html + body) and a dark fallback background. */
    nightMode?: boolean;
    /** Adds Anki's `mobile` class to the body (preview option "添加移动设备的类"). */
    mobile?: boolean;
}

/** Builds a self-contained HTML document for an iframe preview of a card. */
export function buildCardDocument(html: string, options: CardDocumentOptions): string {
    const content = html || "";
    const ordClass = `card card${(options.ord ?? 0) + 1}`;
    const bodyClass = [ordClass, options.nightMode ? "nightMode night_mode" : "", options.mobile ? "mobile" : ""]
        .filter(Boolean)
        .join(" ");
    const htmlClass = options.nightMode ? ' class="night-mode nightMode"' : "";
    // Base rules use :where()/element selectors so the notetype's own `.card`
    // CSS (loaded after this block) can override backgrounds, fonts, etc.
    const baseCss = `
html, body { margin: 0; padding: 0; }
body:where(.card) { padding: 12px 14px; font-family: Arial, "Microsoft YaHei UI", "Noto Sans CJK SC", sans-serif; font-size: 16px; line-height: 1.4; color: #000; background: #fff; word-wrap: break-word; }
/* Matches core/ts/reviewer/reviewer.scss body.nightMode (0,1,1 beats the user's .card rule) */
body.nightMode, body.night_mode { color: #fcfcfc; background-color: #2c2c2c; }
img { max-width: 100%; }
:where(hr#answer) { border: none; border-top: 1px solid #a6a6a6; margin: 10px 0; }
/* Image Occlusion review layout (core/ts/routes/image-occlusion/review.scss) */
#image-occlusion-container { position: relative; margin: 0 auto; max-height: calc(95vh - 40px); }
#image-occlusion-container img { position: absolute; top: 0; left: 0; width: 100%; height: 100%; max-width: unset; max-height: unset; }
#image-occlusion-canvas { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
`;
    const mathJaxHead = mathJaxDocumentHead(content);
    const runtimeHead = imageOcclusionDocumentHead(content) + mathJaxHead;
    const autoTypeset = containsMathJax(content) ? mathJaxDocumentAutoTypesetScript() : "";
    const pluginCss = getPluginCardCss();
    const pluginScripts = getPluginCardScripts();
    const pluginScriptTag = pluginScripts.length
        ? `<script>${pluginScripts.join("\n").replace(/<\/script/gi, "<\\/script")}</script>`
        : "";
    return [
        "<!doctype html>",
        `<html${htmlClass}><head><meta charset="utf-8">${runtimeHead}`,
        "<style>",
        baseCss,
        "\n",
        options.css || "",
        "</style></head>",
        pluginCss ? `<style id="anki-plugin-card-css">${pluginCss}</style>` : "",
        `<body class="${bodyClass}">`,
        content,
        autoTypeset,
        pluginScriptTag,
        "</body></html>",
    ].join("");
}

/** Fixed-height iframe that renders a card preview document (isolated CSS). */
export function cardDocumentSrc(html: string, options: CardDocumentOptions): string {
    return buildCardDocument(html, options);
}
