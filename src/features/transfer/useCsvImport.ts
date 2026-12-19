import { useEffect, useRef, useState } from "react";
import { anki } from "@/core";
import { IMPORT_DIR, ensureReady, errorText, safeImportName, writeImportFile } from "./common";
import type { ImportResponseWire, ImportSummary } from "./ImportResult";
import { summarizeImport } from "./ImportResult";
import {
    CSV_DELIMITER_CHARS,
    buildImportCsvPayload,
    columnCountOf,
    decodeCsvBytes,
    mapHeaderColumns,
    metaColumnsOf,
    normalizeNameEntries,
    splitHeaderRecord,
    validateCsvMetadata,
} from "./csv";
import type { CsvMetadataWire, NameEntriesWire, NameEntry } from "./csv";

export interface CsvImportController {
    loading: boolean;
    refreshing: boolean;
    importing: boolean;
    metadata: CsvMetadataWire | null;
    fieldNames: string[];
    notetypes: NameEntry[];
    decks: NameEntry[];
    encoding: string | null;
    firstRowHeader: boolean;
    globalTagsText: string;
    updatedTagsText: string;
    error: string | null;
    result: ImportSummary | null;
    canImport: boolean;
    setDelimiter: (delimiter: string) => void;
    setHtml: (isHtml: boolean) => void;
    setFirstRowHeader: (header: boolean) => void;
    setNotetype: (id: number) => void;
    setDeck: (value: string) => void;
    setDupeResolution: (value: string) => void;
    setMatchScope: (value: string) => void;
    setGlobalTagsText: (value: string) => void;
    setUpdatedTagsText: (value: string) => void;
    setFieldColumn: (fieldIndex: number, column: number) => void;
    setTagsColumn: (column: number) => void;
    importNow: () => Promise<void>;
    reload: () => void;
}

export interface UseCsvImportParams {
    open: boolean;
    /** Selected file when it is a CSV/text file; null otherwise. */
    file: File | null;
    onImported?: () => void;
}

async function fetchFieldNames(ntid: number | undefined): Promise<string[]> {
    if (ntid == null || !Number.isFinite(ntid)) return [];
    const res = await anki.rpc<{ vals?: string[] }>("NotetypesService", "GetFieldNames", { ntid });
    return Array.isArray(res?.vals) ? res.vals : [];
}

interface RebuildOptions {
    header: boolean;
    delimiter?: string;
    isHtml?: boolean;
    notetypeId?: number;
    preserveMapping?: boolean;
}

/**
 * State + RPC orchestration for CSV/text import inside ImportDialog.
 * All parsing / mapping / importing is delegated to the official core RPCs
 * (GetCsvMetadata / ImportCsv). The only client-side pre-processing is:
 *  - decoding UTF-8/BOM/UTF-16/GB18030 input into a UTF-8 copy in /anki/imports
 *  - optionally stripping the first data row as a header (written into a
 *    derived VFS file; labels are then applied to the metadata)
 */
export function useCsvImport({ open, file, onImported }: UseCsvImportParams): CsvImportController {
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [importing, setImporting] = useState(false);
    const [metadata, setMetadata] = useState<CsvMetadataWire | null>(null);
    const [fieldNames, setFieldNames] = useState<string[]>([]);
    const [notetypes, setNotetypes] = useState<NameEntry[]>([]);
    const [decks, setDecks] = useState<NameEntry[]>([]);
    const [encoding, setEncoding] = useState<string | null>(null);
    const [firstRowHeader, setFirstRowHeaderState] = useState(false);
    const [globalTagsText, setGlobalTagsTextState] = useState("");
    const [updatedTagsText, setUpdatedTagsTextState] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<ImportSummary | null>(null);

    const opSeq = useRef(0);
    const textRef = useRef("");
    const basePathRef = useRef("");
    const activePathRef = useRef("");
    const safeNameRef = useRef("");
    const metadataRef = useRef<CsvMetadataWire | null>(null);
    const fieldNamesRef = useRef<string[]>([]);
    const firstRowHeaderRef = useRef(false);
    const globalTagsRef = useRef("");
    const updatedTagsRef = useRef("");
    const onImportedRef = useRef(onImported);
    onImportedRef.current = onImported;
    globalTagsRef.current = globalTagsText;
    updatedTagsRef.current = updatedTagsText;
    fieldNamesRef.current = fieldNames;

    const commitMetadata = (next: CsvMetadataWire | null) => {
        metadataRef.current = next;
        setMetadata(next);
    };

    const loadInitial = async (selected: File, seq: number) => {
        setLoading(true);
        setRefreshing(false);
        setImporting(false);
        setError(null);
        setResult(null);
        commitMetadata(null);
        setFieldNames([]);
        fieldNamesRef.current = [];
        setNotetypes([]);
        setDecks([]);
        setEncoding(null);
        setFirstRowHeaderState(false);
        firstRowHeaderRef.current = false;
        setGlobalTagsTextState("");
        setUpdatedTagsTextState("");
        textRef.current = "";
        basePathRef.current = "";
        activePathRef.current = "";
        safeNameRef.current = "";
        try {
            await ensureReady();
            const buffer = await selected.arrayBuffer();
            if (seq !== opSeq.current) return;
            const decoded = decodeCsvBytes(new Uint8Array(buffer));
            if (seq !== opSeq.current) return;
            if (!decoded.text.trim()) throw new Error("您选择的是空文件。");
            textRef.current = decoded.text;
            setEncoding(decoded.encoding);
            const safeName = safeImportName(selected.name);
            safeNameRef.current = safeName;
            const path = `${IMPORT_DIR}/${safeName}`;
            await writeImportFile(path, new TextEncoder().encode(decoded.text));
            if (seq !== opSeq.current) return;
            basePathRef.current = path;
            activePathRef.current = path;
            const [meta, ntRes, deckRes] = await Promise.all([
                anki.rpc<CsvMetadataWire>("ImportExportService", "GetCsvMetadata", { path }),
                anki.rpc<NameEntriesWire>("NotetypesService", "GetNotetypeNames", {}),
                anki.rpc<NameEntriesWire>("DecksService", "GetDeckNames", {
                    skipEmptyDefault: false,
                    includeFiltered: false,
                }),
            ]);
            if (seq !== opSeq.current) return;
            setNotetypes(normalizeNameEntries(ntRes));
            setDecks(normalizeNameEntries(deckRes));
            const names = await fetchFieldNames(meta.globalNotetype?.id);
            if (seq !== opSeq.current) return;
            setFieldNames(names);
            fieldNamesRef.current = names;
            commitMetadata(meta);
            setGlobalTagsTextState((meta.globalTags ?? []).join(" "));
            setUpdatedTagsTextState((meta.updatedTags ?? []).join(" "));
        } catch (err) {
            if (seq === opSeq.current) setError(errorText(err));
        } finally {
            if (seq === opSeq.current) setLoading(false);
        }
    };

    useEffect(() => {
        const seq = ++opSeq.current;
        if (!open || !file) {
            setLoading(false);
            setRefreshing(false);
            setImporting(false);
            setError(null);
            setResult(null);
            commitMetadata(null);
            setFieldNames([]);
            fieldNamesRef.current = [];
            setEncoding(null);
            setFirstRowHeaderState(false);
            firstRowHeaderRef.current = false;
            textRef.current = "";
            basePathRef.current = "";
            activePathRef.current = "";
            safeNameRef.current = "";
            return;
        }
        void loadInitial(file, seq);
        return () => {
            if (opSeq.current === seq) opSeq.current += 1;
        };
        // loadInitial only touches stable state setters and refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, file]);

    const rebuild = async (opts: RebuildOptions): Promise<"ok" | "error" | "stale"> => {
        const current = metadataRef.current;
        if (!current) return "error";
        const seq = ++opSeq.current;
        setRefreshing(true);
        setError(null);
        try {
            await ensureReady();
            const delimiter = opts.delimiter ?? current.delimiter ?? "TAB";
            const notetypeId = opts.notetypeId ?? current.globalNotetype?.id;
            const deckId = current.deckId;
            const isHtml = opts.isHtml !== undefined ? opts.isHtml : current.isHtml;
            let path = basePathRef.current;
            let labels: string[] | null = null;
            if (opts.header) {
                const split = splitHeaderRecord(textRef.current, delimiter);
                if (!split) throw new Error("未找到表头行。请检查分隔符设置。");
                labels = split.labels;
                const bodyPath = `${IMPORT_DIR}/csv-body-${safeNameRef.current}`;
                await writeImportFile(bodyPath, new TextEncoder().encode(split.prefix + split.rest));
                path = bodyPath;
            }
            if (seq !== opSeq.current) return "stale";
            const request: Record<string, unknown> = { path };
            if (delimiter) request.delimiter = delimiter;
            if (notetypeId != null) request.notetypeId = notetypeId;
            if (deckId != null && deckId !== 0) request.deckId = deckId;
            if (isHtml !== undefined) request.isHtml = !!isHtml;
            const meta = await anki.rpc<CsvMetadataWire>("ImportExportService", "GetCsvMetadata", request);
            if (seq !== opSeq.current) return "stale";
            const names = await fetchFieldNames(meta.globalNotetype?.id);
            if (seq !== opSeq.current) return "stale";
            const next: CsvMetadataWire = { ...meta };
            // Preserve deck choices (including a new-deck name parsed from the file).
            if (current.deckName && (current.deckId == null || current.deckId === 0)) {
                next.deckName = current.deckName;
                delete next.deckId;
                delete next.deckColumn;
            } else if (current.deckId != null && current.deckId !== 0) {
                next.deckId = current.deckId;
                delete next.deckName;
                delete next.deckColumn;
            }
            if (labels) {
                next.columnLabels = labels;
                if (next.globalNotetype) {
                    next.globalNotetype = {
                        ...next.globalNotetype,
                        fieldColumns: mapHeaderColumns(labels, names, metaColumnsOf(next)),
                    };
                }
            }
            if (opts.preserveMapping && current.globalNotetype && next.globalNotetype) {
                if (current.globalNotetype.id === next.globalNotetype.id) {
                    const colCount = columnCountOf(next);
                    const prevCols = current.globalNotetype.fieldColumns ?? [];
                    if (prevCols.length === names.length && prevCols.every((c) => c >= 0 && c <= colCount)) {
                        next.globalNotetype = { ...next.globalNotetype, fieldColumns: [...prevCols] };
                    }
                    if (columnCountOf(current) === colCount) {
                        next.tagsColumn = current.tagsColumn ?? 0;
                        next.guidColumn = current.guidColumn ?? 0;
                    }
                }
            }
            next.dupeResolution = current.dupeResolution ?? next.dupeResolution;
            next.matchScope = current.matchScope ?? next.matchScope;
            activePathRef.current = path;
            setFieldNames(names);
            fieldNamesRef.current = names;
            setFirstRowHeaderState(opts.header);
            firstRowHeaderRef.current = opts.header;
            commitMetadata(next);
            return "ok";
        } catch (err) {
            if (seq !== opSeq.current) return "stale";
            setError(errorText(err));
            return "error";
        } finally {
            if (seq === opSeq.current) setRefreshing(false);
        }
    };

    const setDelimiter = (delimiter: string) => {
        const current = metadataRef.current;
        if (!current || !CSV_DELIMITER_CHARS[delimiter]) return;
        const previous = current.delimiter;
        if (previous === delimiter) return;
        commitMetadata({ ...current, delimiter });
        void rebuild({ header: firstRowHeaderRef.current, delimiter }).then((outcome) => {
            if (outcome === "error" && metadataRef.current && metadataRef.current.delimiter === delimiter) {
                commitMetadata({ ...metadataRef.current, delimiter: previous });
            }
        });
    };

    const setHtml = (isHtml: boolean) => {
        const current = metadataRef.current;
        if (!current) return;
        const previous = !!current.isHtml;
        if (previous === isHtml) return;
        commitMetadata({ ...current, isHtml });
        void rebuild({ header: firstRowHeaderRef.current, isHtml, preserveMapping: true }).then((outcome) => {
            if (outcome === "error" && metadataRef.current) {
                commitMetadata({ ...metadataRef.current, isHtml: previous });
            }
        });
    };

    const setFirstRowHeader = (header: boolean) => {
        if (firstRowHeaderRef.current === header) return;
        firstRowHeaderRef.current = header;
        setFirstRowHeaderState(header);
        void rebuild({ header, delimiter: metadataRef.current?.delimiter }).then((outcome) => {
            if (outcome === "error") {
                firstRowHeaderRef.current = !header;
                setFirstRowHeaderState(!header);
            }
        });
    };

    const setNotetype = (id: number) => {
        if (!Number.isFinite(id)) return;
        const current = metadataRef.current;
        if (!current?.globalNotetype) return;
        const previousId = current.globalNotetype.id;
        if (previousId === id) return;
        commitMetadata({ ...current, globalNotetype: { ...current.globalNotetype, id } });
        void rebuild({ header: firstRowHeaderRef.current, notetypeId: id }).then((outcome) => {
            if (outcome === "error" && metadataRef.current?.globalNotetype && metadataRef.current.globalNotetype.id === id) {
                commitMetadata({
                    ...metadataRef.current,
                    globalNotetype: { ...metadataRef.current.globalNotetype, id: previousId },
                });
            }
        });
    };

    const setDeck = (value: string) => {
        const current = metadataRef.current;
        if (!current) return;
        const next: CsvMetadataWire = { ...current };
        delete next.deckId;
        delete next.deckColumn;
        delete next.deckName;
        if (value.startsWith("name:")) {
            next.deckName = value.slice("name:".length);
        } else {
            const id = Number(value);
            if (!Number.isFinite(id) || id === 0) return;
            next.deckId = id;
        }
        setError(null);
        commitMetadata(next);
    };

    const setDupeResolution = (value: string) => {
        const current = metadataRef.current;
        if (!current) return;
        setError(null);
        commitMetadata({ ...current, dupeResolution: value });
    };

    const setMatchScope = (value: string) => {
        const current = metadataRef.current;
        if (!current) return;
        setError(null);
        commitMetadata({ ...current, matchScope: value });
    };

    const setGlobalTagsText = (value: string) => {
        setGlobalTagsTextState(value);
        setError(null);
    };

    const setUpdatedTagsText = (value: string) => {
        setUpdatedTagsTextState(value);
        setError(null);
    };

    const setFieldColumn = (fieldIndex: number, column: number) => {
        const current = metadataRef.current;
        const notetype = current?.globalNotetype;
        if (!current || !notetype) return;
        if (fieldIndex === 0 && column === 0) return;
        const fieldColumns = [...(notetype.fieldColumns ?? [])];
        fieldColumns[fieldIndex] = column;
        setError(null);
        commitMetadata({ ...current, globalNotetype: { ...notetype, fieldColumns } });
    };

    const setTagsColumn = (column: number) => {
        const current = metadataRef.current;
        if (!current) return;
        setError(null);
        commitMetadata({ ...current, tagsColumn: column });
    };

    const importNow = async () => {
        if (importing || loading || refreshing) return;
        const current = metadataRef.current;
        if (!current) return;
        const validation = validateCsvMetadata(current, fieldNamesRef.current);
        if (validation) {
            setError(validation);
            return;
        }
        const seq = ++opSeq.current;
        setImporting(true);
        setError(null);
        setResult(null);
        try {
            await ensureReady();
            const path = activePathRef.current || basePathRef.current;
            if (!path) throw new Error("未找到要导入的文件。");
            const payload = buildImportCsvPayload(current, globalTagsRef.current, updatedTagsRef.current);
            const res = await anki.rpc<ImportResponseWire>("ImportExportService", "ImportCsv", {
                path,
                metadata: payload,
            });
            if (seq !== opSeq.current) return;
            setResult(summarizeImport(res));
            try {
                onImportedRef.current?.();
            } catch {
                // A refresh failure in the shell must not hide a successful import.
            }
        } catch (err) {
            if (seq === opSeq.current) setError(errorText(err));
        } finally {
            if (seq === opSeq.current) setImporting(false);
        }
    };

    const reload = () => {
        if (!file) return;
        const seq = ++opSeq.current;
        void loadInitial(file, seq);
    };

    const busy = loading || refreshing || importing;
    const canImport = !!metadata && !busy && !result;

    return {
        loading,
        refreshing,
        importing,
        metadata,
        fieldNames,
        notetypes,
        decks,
        encoding,
        firstRowHeader,
        globalTagsText,
        updatedTagsText,
        error,
        result,
        canImport,
        setDelimiter,
        setHtml,
        setFirstRowHeader,
        setNotetype,
        setDeck,
        setDupeResolution,
        setMatchScope,
        setGlobalTagsText,
        setUpdatedTagsText,
        setFieldColumn,
        setTagsColumn,
        importNow,
        reload,
    };
}
