import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, Select, useFieldId } from "@/ui";
import type { SelectOption } from "@/ui";
import { anki } from "@/core";
import {
    CancelGlyph,
    StatusBanner,
    Spinner,
    downloadBytes,
    ensureReady,
    errorText,
    reopenCurrentCollection,
    fileStamp,
    isCollectionNotOpenError,
    readExportedFile,
    runExportWithFallback,
    sanitizeFileComponent,
} from "./common";
import "./transfer.css";

export interface ExportDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
    /** When provided, the dialog defaults to exporting this deck (.apkg) and preselects it. */
    deckId?: number;
}

type ExportFormat = "apkg" | "colpkg" | "notes" | "cards";

interface DeckEntry {
    id: number;
    name: string;
}

const FORMAT_OPTIONS: SelectOption[] = [
    { value: "apkg", label: "Anki 牌组包 (.apkg)" },
    { value: "colpkg", label: "Anki 集合文件 (.colpkg)" },
    { value: "notes", label: "纯文本格式的笔记 (.txt)" },
    { value: "cards", label: "纯文本格式的卡片 (.txt)" },
];

const FORMAT_EXT: Record<ExportFormat, string> = {
    apkg: "apkg",
    colpkg: "colpkg",
    notes: "txt",
    cards: "txt",
};

const FORMAT_MIME: Record<ExportFormat, string> = {
    apkg: "application/octet-stream",
    colpkg: "application/octet-stream",
    notes: "text/plain;charset=utf-8",
    cards: "text/plain;charset=utf-8",
};

const FORMAT_DEFAULT_STEM: Record<ExportFormat, string> = {
    apkg: "所有牌组",
    colpkg: "集合",
    notes: "所有牌组",
    cards: "所有牌组",
};

function exportErrorText(err: unknown): string {
    if (isCollectionNotOpenError(err)) return "尚未打开集合，无法导出。";
    return errorText(err);
}

/**
 * Export dialog (File > Export / deck export), mirroring the 26.11 Qt dialog
 * (forms/exporting.ui + import_export/exporting.py, 550x200 client area):
 *  - format defaults to .colpkg from File > Export and .apkg from a deck menu;
 *  - "Include:" row holds the "All Decks" + deck list selector when the format
 *    supports a deck limit (hidden for .colpkg);
 *  - option checkboxes follow the exporter visibility flags and UI defaults
 *    (include HTML is on by default for text formats);
 *  - bytes are verified and downloaded through the browser.
 */
export function ExportDialog({ open, onClose, deckId }: ExportDialogProps) {
    const [format, setFormat] = useState<ExportFormat>("apkg");
    const [deckSelection, setDeckSelection] = useState<string>("all");
    const [decks, setDecks] = useState<DeckEntry[]>([]);
    const [withScheduling, setWithScheduling] = useState(true);
    const [withDeckConfigs, setWithDeckConfigs] = useState(false);
    const [withMedia, setWithMedia] = useState(true);
    const [legacy, setLegacy] = useState(false);
    const [withHtml, setWithHtml] = useState(true);
    const [withTags, setWithTags] = useState(true);
    const [withDeck, setWithDeck] = useState(false);
    const [withNotetype, setWithNotetype] = useState(false);
    const [withGuid, setWithGuid] = useState(false);
    const [deckName, setDeckName] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    const formatId = useFieldId("export-format");
    const scopeId = useFieldId("export-scope");

    // Reset the form whenever the dialog opens, matching exporting.py defaults:
    // File > Export defaults to colpkg; deck export defaults to apkg + that deck,
    // with scheduling information off (includeSched.setChecked(False)).
    useEffect(() => {
        if (!open) return;
        const hasDeck = deckId != null;
        setFormat(hasDeck ? "apkg" : "colpkg");
        setDeckSelection(hasDeck ? String(deckId) : "all");
        setWithScheduling(!hasDeck);
        setWithDeckConfigs(false);
        setWithMedia(true);
        setLegacy(false);
        setWithHtml(true);
        setWithTags(true);
        setWithDeck(false);
        setWithNotetype(false);
        setWithGuid(false);
        setError(null);
        setSuccess(null);
        setBusy(false);
    }, [open, deckId]);

    // All decks for the "Include:" deck list (exporting.py all_names_and_ids()).
    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        (async () => {
            try {
                await ensureReady();
                const res = await anki.rpc<{ entries?: DeckEntry[] }>("DecksService", "GetDeckNames", {
                    skipEmptyDefault: false,
                    includeFiltered: true,
                });
                if (!cancelled && Array.isArray(res?.entries)) setDecks(res.entries);
            } catch {
                // The deck list is only needed for the scope selector.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open]);

    // Resolve the deck name for the selected deck / download filename.
    useEffect(() => {
        if (!open || deckId == null) {
            setDeckName(null);
            return;
        }
        let cancelled = false;
        setDeckName(null);
        (async () => {
            try {
                const deck = await anki.rpc<{ name?: string }>("DecksService", "GetDeck", { did: deckId });
                if (!cancelled && typeof deck?.name === "string" && deck.name) setDeckName(deck.name);
            } catch {
                // The deck name is cosmetic; the deck list provides a fallback.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, deckId]);

    const clearStatus = () => {
        setError(null);
        setSuccess(null);
    };

    const handleClose = () => {
        if (busy) return;
        onClose();
    };

    const selectedDeckId = deckSelection !== "all" ? Number(deckSelection) : undefined;
    const selectedDeckName =
        selectedDeckId != null && Number.isFinite(selectedDeckId)
            ? (decks.find((deck) => deck.id === selectedDeckId)?.name ?? (deckId === selectedDeckId ? deckName ?? undefined : undefined))
            : undefined;

    const deckOptions: SelectOption[] = [{ value: "all", label: "所有牌组" }];
    for (const deck of decks) {
        deckOptions.push({ value: String(deck.id), label: deck.name });
    }
    if (
        selectedDeckId != null &&
        Number.isFinite(selectedDeckId) &&
        !decks.some((deck) => deck.id === selectedDeckId)
    ) {
        deckOptions.push({ value: String(selectedDeckId), label: selectedDeckName ?? "当前牌组" });
    }

    const handleExport = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        setSuccess(null);
        try {
            await ensureReady();
            const ext = FORMAT_EXT[format];
            const virtualName = `export-${Date.now()}.${ext}`;
            const limit =
                selectedDeckId != null && Number.isFinite(selectedDeckId)
                    ? { deckId: selectedDeckId }
                    : { wholeCollection: {} };
            // Official exporting.py filename(): deck-list formats use the deck
            // name (or "All Decks") without a timestamp; colpkg uses
            // "collection-YYYY-MM-DD@HH-MM-SS.colpkg".
            const stamp = fileStamp();
            const stemSource =
                format !== "colpkg" && selectedDeckName ? selectedDeckName : FORMAT_DEFAULT_STEM[format];
            const base = sanitizeFileComponent(stemSource) || "export";
            const downloadName = format === "colpkg" ? `${base}-${stamp}.${ext}` : `${base}.${ext}`;
            let bytes: Uint8Array;
            let message: string;

            if (format === "apkg") {
                const res = await runExportWithFallback(virtualName, (outPath) =>
                    anki.rpc<{ val?: number }>("ImportExportService", "ExportAnkiPackage", {
                        outPath,
                        options: { withScheduling, withDeckConfigs, withMedia, legacy },
                        limit,
                    }),
                );
                bytes = await readExportedFile(virtualName);
                const count = Number(res?.val ?? 0);
                downloadBytes(bytes, downloadName, FORMAT_MIME.apkg);
                message = `已导出 ${count} 条笔记（${downloadName}）。`;
            } else if (format === "colpkg") {
                // ExportCollectionPackage temporarily closes the collection in the
                // core; re-open the current profile afterwards so the app stays usable.
                await runExportWithFallback(
                    virtualName,
                    (outPath) =>
                        anki.rpc("ImportExportService", "ExportCollectionPackage", {
                            outPath,
                            includeMedia: withMedia,
                            legacy,
                        }),
                    { reopenBeforeRetry: true },
                );
                bytes = await readExportedFile(virtualName);
                let reopenError: unknown = null;
                try {
                    await reopenCurrentCollection();
                } catch (err) {
                    reopenError = err;
                }
                downloadBytes(bytes, downloadName, FORMAT_MIME.colpkg);
                if (reopenError) {
                    throw new Error(`集合已导出并下载，但重新打开集合失败：${errorText(reopenError)}`);
                }
                message = `已导出集合（${downloadName}）。`;
            } else if (format === "notes") {
                const res = await runExportWithFallback(virtualName, (outPath) =>
                    anki.rpc<{ val?: number }>("ImportExportService", "ExportNoteCsv", {
                        outPath,
                        withHtml,
                        withTags,
                        withDeck,
                        withNotetype,
                        withGuid,
                        limit,
                    }),
                );
                bytes = await readExportedFile(virtualName);
                const count = Number(res?.val ?? 0);
                downloadBytes(bytes, downloadName, FORMAT_MIME.notes);
                message = `已导出 ${count} 条笔记（${downloadName}）。`;
            } else {
                const res = await runExportWithFallback(virtualName, (outPath) =>
                    anki.rpc<{ val?: number }>("ImportExportService", "ExportCardCsv", {
                        outPath,
                        withHtml,
                        limit,
                    }),
                );
                bytes = await readExportedFile(virtualName);
                const count = Number(res?.val ?? 0);
                downloadBytes(bytes, downloadName, FORMAT_MIME.cards);
                message = `已导出 ${count} 张卡片（${downloadName}）。`;
            }
            setSuccess(message);
        } catch (err) {
            setError(exportErrorText(err));
        } finally {
            setBusy(false);
        }
    };

    const showDeckList = format !== "colpkg";

    return (
        <Dialog
            open={open}
            title="导出"
            onClose={handleClose}
            width="min(550px, 95vw)"
            className="transfer-export-dialog"
            closeOnEsc={!busy}
            testId="dialog-export"
            footer={
                <>
                    <Button
                        icon={<CancelGlyph />}
                        onClick={handleClose}
                        disabled={busy}
                        data-testid="export-cancel"
                    >
                        {success ? "关闭" : "取消"}
                    </Button>
                    <Button
                        className="is-default"
                        onClick={() => void handleExport()}
                        disabled={busy}
                        data-testid="export-ok"
                    >
                        {busy ? "正在导出…" : "导出…"}
                    </Button>
                </>
            }
        >
            <div className="transfer-export">
                <div className="transfer-export__row">
                    <label className="transfer-export__label" htmlFor={formatId}>
                        <b>导出格式</b>
                    </label>
                    <Select
                        id={formatId}
                        value={format}
                        options={FORMAT_OPTIONS}
                        disabled={busy}
                        onChange={(e) => {
                            setFormat(e.target.value as ExportFormat);
                            clearStatus();
                        }}
                        data-testid="export-format"
                    />
                </div>

                <div className="transfer-export__row">
                    <span className="transfer-export__label">
                        <b>包含</b>:
                    </span>
                    {showDeckList ? (
                        <Select
                            id={scopeId}
                            value={deckSelection}
                            options={deckOptions}
                            disabled={busy}
                            onChange={(e) => {
                                setDeckSelection(e.target.value);
                                clearStatus();
                            }}
                            data-testid="export-range"
                        />
                    ) : null}
                </div>

                <div className="transfer-export__options">
                    {format === "apkg" ? (
                        <>
                            <Checkbox
                                label="包含学习进度信息"
                                checked={withScheduling}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithScheduling(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-scheduling"
                            />
                            <Checkbox
                                label="包含牌组预设配置"
                                checked={withDeckConfigs}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithDeckConfigs(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-deck-configs"
                            />
                        </>
                    ) : null}
                    {format === "apkg" || format === "colpkg" ? (
                        <Checkbox
                            label="包含媒体文件"
                            checked={withMedia}
                            disabled={busy}
                            onChange={(e) => {
                                setWithMedia(e.target.checked);
                                clearStatus();
                            }}
                            data-testid="export-media"
                        />
                    ) : null}
                    {format === "notes" || format === "cards" ? (
                        <Checkbox
                            label="包括 HTML 和引用的媒体"
                            checked={withHtml}
                            disabled={busy}
                            onChange={(e) => {
                                setWithHtml(e.target.checked);
                                clearStatus();
                            }}
                            data-testid="export-html"
                        />
                    ) : null}
                    {format === "notes" ? (
                        <>
                            <Checkbox
                                label="包含标签"
                                checked={withTags}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithTags(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-tags"
                            />
                            <Checkbox
                                label="包含牌组名称"
                                checked={withDeck}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithDeck(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-deck-name"
                            />
                            <Checkbox
                                label="包含模板名称"
                                checked={withNotetype}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithNotetype(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-notetype"
                            />
                            <Checkbox
                                label="包含唯一标识符"
                                checked={withGuid}
                                disabled={busy}
                                onChange={(e) => {
                                    setWithGuid(e.target.checked);
                                    clearStatus();
                                }}
                                data-testid="export-guid"
                            />
                        </>
                    ) : null}
                    {format === "apkg" || format === "colpkg" ? (
                        <Checkbox
                            label="支持较旧的 Anki 版本（较慢/导出文件较大）"
                            checked={legacy}
                            disabled={busy}
                            onChange={(e) => {
                                setLegacy(e.target.checked);
                                clearStatus();
                            }}
                            data-testid="export-legacy"
                        />
                    ) : null}
                </div>

                {busy ? <Spinner label="正在导出文件…" /> : null}
                {error ? (
                    <StatusBanner tone="error" testId="export-error">
                        {error}
                    </StatusBanner>
                ) : null}
                {success ? (
                    <StatusBanner tone="success" testId="export-status">
                        {success}
                    </StatusBanner>
                ) : null}
            </div>
        </Dialog>
    );
}
