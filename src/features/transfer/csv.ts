/* ==========================================================================
 * CSV / text import helpers (metadata shapes, encoding, header handling,
 * column mapping and request building). React-free so it can be unit-tested.
 *
 * Core RPCs used (see core/rslib/src/import_export/text/csv/**):
 *   ImportExportService.GetCsvMetadata(CsvMetadataRequest) -> CsvMetadata
 *   ImportExportService.ImportCsv(ImportCsvRequest) -> ImportResponse
 * ========================================================================== */

import { __t, __tEn } from "@/i18n";

export interface NameEntry {
    id: number;
    name: string;
}

export interface NameEntriesWire {
    entries?: { id?: number | string; name?: string }[];
}

export interface CsvMappedNotetype {
    id?: number;
    fieldColumns?: number[];
}

/**
 * Wire shape of anki.import_export.CsvMetadata as produced by the core client
 * (camelCase fields, enums as names, int64 as numbers). Oneof fields are flat:
 * deck = deckId | deckColumn | deckName, notetype = globalNotetype | notetypeColumn.
 */
export interface CsvMetadataWire {
    delimiter?: string;
    isHtml?: boolean;
    globalTags?: string[];
    updatedTags?: string[];
    columnLabels?: string[];
    deckId?: number;
    deckColumn?: number;
    deckName?: string;
    globalNotetype?: CsvMappedNotetype;
    notetypeColumn?: number;
    tagsColumn?: number;
    forceDelimiter?: boolean;
    forceIsHtml?: boolean;
    preview?: { vals?: string[] }[];
    guidColumn?: number;
    dupeResolution?: string;
    matchScope?: string;
}

export type CsvDelimiter = "TAB" | "PIPE" | "SEMICOLON" | "COLON" | "COMMA" | "SPACE";
export type CsvDupeResolution = "UPDATE" | "PRESERVE" | "DUPLICATE";
export type CsvMatchScope = "NOTETYPE" | "NOTETYPE_AND_DECK";

/** Official delimiter order and labels (import-csv/choices.ts + zh-CN 26.11). */
export const CSV_DELIMITER_OPTIONS: { value: CsvDelimiter; label: string }[] = [
    { value: "TAB", label: "制表符" },
    { value: "PIPE", label: "字符（|）" },
    { value: "SEMICOLON", label: "分号" },
    { value: "COLON", label: "冒号" },
    { value: "COMMA", label: "逗号" },
    { value: "SPACE", label: "空格键" },
];

export const CSV_DUPE_OPTIONS: { value: CsvDupeResolution; label: string }[] = [
    { value: "UPDATE", label: "更新" },
    { value: "PRESERVE", label: "保留" },
    { value: "DUPLICATE", label: "复制" },
];

export const CSV_MATCH_SCOPE_OPTIONS: { value: CsvMatchScope; label: string }[] = [
    { value: "NOTETYPE", label: "笔记模板" },
    { value: "NOTETYPE_AND_DECK", label: "笔记模板和牌组" },
];

export const CSV_DELIMITER_CHARS: Record<string, string> = {
    TAB: "\t",
    PIPE: "|",
    SEMICOLON: ";",
    COLON: ":",
    COMMA: ",",
    SPACE: " ",
};

/* ==========================================================================
 * File decoding: UTF-8 (with/without BOM), UTF-16 LE/BE with BOM, GB18030
 * fallback. The decoded text is always written back as UTF-8 because the core
 * reads the file with Rust's read_to_string (UTF-8 only).
 * ========================================================================== */

export interface DecodedCsvFile {
    text: string;
    encoding: string;
}

function tryDecode(encoding: string, bytes: Uint8Array, fatal: boolean): string | null {
    try {
        return new TextDecoder(encoding, { fatal }).decode(bytes);
    } catch {
        return null;
    }
}

export function decodeCsvBytes(bytes: Uint8Array): DecodedCsvFile {
    if (bytes.length === 0) return { text: "", encoding: "UTF-8" };
    // UTF-8 BOM
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        const text = new TextDecoder("utf-8").decode(bytes.subarray(3));
        return { text: text.replace(/^\uFEFF/, ""), encoding: "UTF-8" };
    }
    // UTF-16 LE BOM
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        const text = new TextDecoder("utf-16le").decode(bytes.subarray(2));
        return { text: text.replace(/^\uFEFF/, ""), encoding: "UTF-16 LE" };
    }
    // UTF-16 BE BOM
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        const text = new TextDecoder("utf-16be").decode(bytes.subarray(2));
        return { text: text.replace(/^\uFEFF/, ""), encoding: "UTF-16 BE" };
    }
    // Strict UTF-8
    const utf8 = tryDecode("utf-8", bytes, true);
    if (utf8 != null) return { text: utf8.replace(/^\uFEFF/, ""), encoding: "UTF-8" };
    // Common Chinese encoding fallback (Excel CSV exports without BOM)
    const gb = tryDecode("gb18030", bytes, true);
    if (gb != null) return { text: gb.replace(/^\uFEFF/, ""), encoding: "GB18030" };
    throw new Error("选择的文件不是 UTF-8 格式的。请查看帮助文档的导入章节。");
}

/* ==========================================================================
 * Header-row extraction (client-side convenience; the core has no header flag)
 * ========================================================================== */

export interface HeaderSplit {
    /** First data row parsed as column labels. */
    labels: string[];
    /** Lines before the header (comments / "tags:" line), preserved verbatim. */
    prefix: string;
    /** Everything after the header row (the data rows). */
    rest: string;
}

function lineEndAt(text: string, from: number): { end: number; next: number } {
    const nl = text.indexOf("\n", from);
    if (nl < 0) return { end: text.length, next: text.length };
    const end = text[nl - 1] === "\r" ? nl - 1 : nl;
    return { end, next: nl + 1 };
}

/**
 * Remove the first non-comment, non-"tags:" data line (parsed as a CSV record
 * honoring quotes) and return its fields as column labels plus the remaining
 * text. Returns null when there is no data row.
 */
export function splitHeaderRecord(text: string, delimiter: string): HeaderSplit | null {
    const delim = CSV_DELIMITER_CHARS[delimiter] ?? "\t";
    let offset = 0;
    while (offset < text.length) {
        const { end, next } = lineEndAt(text, offset);
        const line = text.slice(offset, end);
        const isFirst = offset === 0;
        const isComment = line.startsWith("#");
        const isTags = isFirst && line.startsWith("tags:");
        if (isComment || isTags || line === "") {
            offset = next;
            continue;
        }
        break;
    }
    if (offset >= text.length) return null;
    const start = offset;
    const labels: string[] = [];
    let field = "";
    let inQuotes = false;
    let atFieldStart = true;
    let i = start;
    while (i < text.length) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i += 2;
                    continue;
                }
                inQuotes = false;
                i += 1;
                continue;
            }
            field += ch;
            i += 1;
            continue;
        }
        if (ch === '"' && atFieldStart) {
            inQuotes = true;
            atFieldStart = false;
            i += 1;
            continue;
        }
        if (ch === delim) {
            labels.push(field);
            field = "";
            atFieldStart = true;
            i += 1;
            continue;
        }
        if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i += 1;
            i += 1;
            labels.push(field);
            return { labels, prefix: text.slice(0, start), rest: text.slice(i) };
        }
        field += ch;
        atFieldStart = false;
        i += 1;
    }
    labels.push(field);
    return { labels, prefix: text.slice(0, start), rest: "" };
}

/* ==========================================================================
 * Metadata helpers
 * ========================================================================== */

export function normalizeNameEntries(res: NameEntriesWire | null | undefined): NameEntry[] {
    const entries = Array.isArray(res?.entries) ? res.entries : [];
    const out: NameEntry[] = [];
    for (const entry of entries) {
        const id = Number(entry?.id);
        const name = typeof entry?.name === "string" ? entry.name : "";
        if (Number.isFinite(id) && id !== 0 && name) out.push({ id, name });
    }
    return out;
}

export function splitTags(text: string): string[] {
    return text
        .split(/\s+/)
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);
}

export function columnCountOf(meta: CsvMetadataWire | null | undefined): number {
    if (!meta) return 0;
    let count = Array.isArray(meta.columnLabels) ? meta.columnLabels.length : 0;
    for (const row of meta.preview ?? []) {
        const len = row?.vals?.length ?? 0;
        if (len > count) count = len;
    }
    return count;
}

export function metaColumnsOf(meta: CsvMetadataWire): Set<number> {
    const columns = new Set<number>();
    if (meta.deckColumn && meta.deckColumn > 0) columns.add(meta.deckColumn);
    if (meta.notetypeColumn && meta.notetypeColumn > 0) columns.add(meta.notetypeColumn);
    if (meta.tagsColumn && meta.tagsColumn > 0) columns.add(meta.tagsColumn);
    if (meta.guidColumn && meta.guidColumn > 0) columns.add(meta.guidColumn);
    return columns;
}

/** Preview header text: "1: 正面" when a label exists, otherwise just "1". */
export function previewHeaders(meta: CsvMetadataWire): string[] {
    const labels = meta.columnLabels ?? [];
    const count = columnCountOf(meta);
    const headers: string[] = [];
    for (let index = 1; index <= count; index++) {
        const label = labels[index - 1] ?? "";
        headers.push(label ? `${index}: ${label}` : String(index));
    }
    return headers;
}

export interface CsvColumnOption {
    value: number;
    label: string;
    disabled?: boolean;
}

/**
 * Column select options, matching the official getColumnOptions():
 * 0 = （无）, then "N: label" (header or first preview row value) or just "N".
 * Columns used for deck/notetype/GUID are disabled.
 */
export function buildColumnOptions(meta: CsvMetadataWire): CsvColumnOption[] {
    const labels = meta.columnLabels ?? [];
    const count = columnCountOf(meta);
    const firstRow = meta.preview?.[0]?.vals ?? [];
    const options: CsvColumnOption[] = [{ value: 0, label: "（无）" }];
    for (let index = 1; index <= count; index++) {
        let label: string;
        let disabled = false;
        if (meta.notetypeColumn === index) {
            label = "笔记模板";
            disabled = true;
        } else if (meta.deckColumn === index) {
            label = __tEn(__t("牌组"), "Deck");
            disabled = true;
        } else if (meta.guidColumn === index) {
            label = "GUID";
            disabled = true;
        } else {
            const columnLabel = labels[index - 1] ?? "";
            if (columnLabel) {
                label = columnLabel;
            } else if (firstRow[index - 1] != null) {
                label = String(firstRow[index - 1]);
            } else {
                label = "";
            }
        }
        options.push({
            value: index,
            label: label ? `${index}: ${label}` : String(index),
            disabled,
        });
    }
    return options;
}

/**
 * Auto-map note fields from header labels: exact label matches first, then
 * positional fallback for remaining fields, then any unused non-meta column.
 * Mirrors (and slightly extends) the core's map_field_columns_by_name.
 */
export function mapHeaderColumns(labels: string[], fieldNames: string[], metaColumns: Set<number>): number[] {
    const columns: number[] = fieldNames.map(() => 0);
    const used = new Set<number>();
    // 1. Exact name matches
    labels.forEach((label, labelIndex) => {
        const col = labelIndex + 1;
        if (!label || metaColumns.has(col) || used.has(col)) return;
        const fieldIndex = fieldNames.indexOf(label);
        if (fieldIndex >= 0 && columns[fieldIndex] === 0) {
            columns[fieldIndex] = col;
            used.add(col);
        }
    });
    // 2. Positional fallback for unmatched fields
    fieldNames.forEach((_, fieldIndex) => {
        if (columns[fieldIndex] !== 0) return;
        const wanted = fieldIndex + 1;
        if (wanted <= labels.length && !metaColumns.has(wanted) && !used.has(wanted)) {
            columns[fieldIndex] = wanted;
            used.add(wanted);
        }
    });
    // 3. Any remaining unused column
    fieldNames.forEach((_, fieldIndex) => {
        if (columns[fieldIndex] !== 0) return;
        for (let col = 1; col <= labels.length; col++) {
            if (!metaColumns.has(col) && !used.has(col)) {
                columns[fieldIndex] = col;
                used.add(col);
                break;
            }
        }
    });
    return columns;
}

export function validateCsvMetadata(meta: CsvMetadataWire, fieldNames: string[]): string | null {
    const count = columnCountOf(meta);
    if (count === 0) return "文件应至少包含一个可以对应到笔记字段的列。";
    if (meta.globalNotetype) {
        const cols = meta.globalNotetype.fieldColumns ?? [];
        if (cols.length === 0) return "文件应至少包含一个可以对应到笔记字段的列。";
        if ((cols[0] ?? 0) <= 0) return "请为第一个笔记字段选择对应的列。";
        if (fieldNames.length > 0 && cols.length < fieldNames.length) return "字段映射不完整，请重新选择对应的列。";
        for (const col of cols) {
            if ((col ?? 0) < 0 || (col ?? 0) > count) return "字段映射无效，请重新选择对应的列。";
        }
    } else if (!meta.notetypeColumn) {
        return "未指定笔记模板。";
    }
    if (
        (meta.deckId == null || meta.deckId === 0) &&
        (meta.deckColumn == null || meta.deckColumn === 0) &&
        !(meta.deckName && meta.deckName.length > 0)
    ) {
        return "未指定要导入到的牌组。";
    }
    return null;
}

/** Build the CsvMetadata object sent to ImportCsv (preview omitted). */
export function buildImportCsvPayload(
    meta: CsvMetadataWire,
    globalTagsText: string,
    updatedTagsText: string,
): Record<string, unknown> {
    const payload: Record<string, unknown> = {
        delimiter: meta.delimiter ?? "TAB",
        isHtml: !!meta.isHtml,
        globalTags: splitTags(globalTagsText),
        updatedTags: splitTags(updatedTagsText),
        columnLabels: meta.columnLabels ?? [],
        tagsColumn: meta.tagsColumn ?? 0,
        forceDelimiter: !!meta.forceDelimiter,
        forceIsHtml: !!meta.forceIsHtml,
        preview: [],
        guidColumn: meta.guidColumn ?? 0,
        dupeResolution: meta.dupeResolution ?? "UPDATE",
        matchScope: meta.matchScope ?? "NOTETYPE",
    };
    if (meta.deckColumn != null && meta.deckColumn > 0) {
        payload.deckColumn = meta.deckColumn;
    } else if (meta.deckId != null && meta.deckId !== 0) {
        payload.deckId = meta.deckId;
    } else if (meta.deckName) {
        payload.deckName = meta.deckName;
    }
    if (meta.notetypeColumn != null && meta.notetypeColumn > 0) {
        payload.notetypeColumn = meta.notetypeColumn;
    } else if (meta.globalNotetype) {
        payload.globalNotetype = {
            id: meta.globalNotetype.id,
            fieldColumns: [...(meta.globalNotetype.fieldColumns ?? [])],
        };
    }
    return payload;
}
