import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { Button, Dialog, Select, useFieldId } from "@/ui";
import type { SelectOption } from "@/ui";
import { anki } from "@/core";
import {
    BACKUP_DIR,
    IMPORT_DIR,
    Spinner,
    StatusBanner,
    ensureReady,
    errorText,
    isCollectionNotOpenError,
    safeImportName,
    writeImportFile,
} from "./common";
import { HelpBadge, TransferSwitch } from "./controls";
import { ImportResultView, summarizeImport } from "./ImportResult";
import type { ImportResponseWire, ImportSummary } from "./ImportResult";
import { CsvImportSections } from "./CsvImportSections";
import { useCsvImport } from "./useCsvImport";
import "./transfer.css";

export interface ImportDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
    /** Called after a successful import so the App can refresh decks / collection state. */
    onImported?: () => void;
}

type ImportKind = "apkg" | "colpkg" | "csv";

type ImportResult = { kind: "colpkg" } | { kind: "apkg"; summary: ImportSummary };

interface PackagePresetsWire {
    mergeNotetypes?: boolean;
    updateNotes?: string | number;
    updateNotetypes?: string | number;
    withScheduling?: boolean;
    withDeckConfigs?: boolean;
}

const UPDATE_CONDITION_OPTIONS: SelectOption[] = [
    { value: "0", label: "仅在笔记较现有新时" },
    { value: "1", label: "始终" },
    { value: "2", label: "从不" },
];

function conditionValue(value: string | number | undefined): string {
    if (typeof value === "number") return String(value);
    if (typeof value === "string") {
        if (value.includes("ALWAYS")) return "1";
        if (value.includes("NEVER")) return "2";
        return "0";
    }
    return "0";
}

/**
 * Official 26.11 import dispatch (core/qt/aqt/import_export/importing.py):
 * .colpkg and backup-style .apkg files replace the collection, regular .apkg
 * files open the package import options page, and .csv/.tsv/.txt files open
 * the CSV import page.
 */
function fileKindOf(file: File): ImportKind | null {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".colpkg")) return "colpkg";
    if (lower === "collection.apkg" || (lower.startsWith("backup-") && lower.endsWith(".apkg"))) return "colpkg";
    if (lower.endsWith(".apkg") || lower.endsWith(".zip")) return "apkg";
    if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) return "csv";
    return null;
}

/**
 * Import dialog (File > Import / deck "Import File"). Renders the Anki client
 * area for the 26.11 800x800 import page: a sticky header with the file name
 * and Import button, then cards for CSV (file options, import options, field
 * mapping), package import options, or the collection-package confirmation.
 */
export function ImportDialog({ open, onClose, onImported }: ImportDialogProps) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [file, setFile] = useState<File | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [withScheduling, setWithScheduling] = useState(false);
    const [withDeckConfigs, setWithDeckConfigs] = useState(false);
    const [mergeNotetypes, setMergeNotetypes] = useState(false);
    const [updateNotes, setUpdateNotes] = useState("0");
    const [updateNotetypes, setUpdateNotetypes] = useState("0");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<ImportResult | null>(null);

    const updateNotesId = useFieldId("import-update-notes");
    const updateNotetypesId = useFieldId("import-update-notetypes");

    const selectedKind = file ? fileKindOf(file) : null;
    const isCsv = selectedKind === "csv";
    const isPage = file != null && (isCsv || selectedKind === "apkg");
    const csv = useCsvImport({ open, file: isCsv ? file : null, onImported });

    useEffect(() => {
        if (!open) return;
        setFile(null);
        setDragOver(false);
        setWithScheduling(false);
        setWithDeckConfigs(false);
        setMergeNotetypes(false);
        setUpdateNotes("0");
        setUpdateNotetypes("0");
        setBusy(false);
        setError(null);
        setResult(null);
        if (inputRef.current) inputRef.current.value = "";
        let cancelled = false;
        (async () => {
            try {
                await ensureReady();
                const presets = await anki.rpc<PackagePresetsWire>("ImportExportService", "GetImportAnkiPackagePresets", {});
                if (cancelled) return;
                setWithScheduling(!!presets.withScheduling);
                setWithDeckConfigs(!!presets.withDeckConfigs);
                setMergeNotetypes(!!presets.mergeNotetypes);
                setUpdateNotes(conditionValue(presets.updateNotes));
                setUpdateNotetypes(conditionValue(presets.updateNotetypes));
            } catch {
                // Presets default to all-off / "If newer" when the RPC is unavailable.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open]);

    const chooseFile = (candidate: File) => {
        const kind = fileKindOf(candidate);
        if (!kind) {
            setFile(null);
            setResult(null);
            setError("仅支持 .apkg、.zip、.colpkg、.csv、.tsv 和 .txt 文件。");
            return;
        }
        setFile(candidate);
        setResult(null);
        setError(null);
    };

    const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
        const candidate = e.target.files?.[0];
        e.target.value = "";
        if (candidate) chooseFile(candidate);
    };

    const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
        if (busy || csv.importing || result || csv.result) return;
        e.preventDefault();
        setDragOver(true);
    };

    const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragOver(false);
    };

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragOver(false);
        if (busy || csv.importing || result || csv.result) return;
        const candidate = e.dataTransfer?.files?.[0];
        if (candidate) chooseFile(candidate);
    };

    const handleClose = () => {
        if (busy || csv.importing) return;
        onClose();
    };

    const importCollectionPackage = async (packagePath: string): Promise<void> => {
        const profileId = anki.getState().profileId;
        if (!profileId) throw new Error("尚未打开集合，无法导入集合文件。");
        const profileDir = `/anki/profiles/${profileId}`;
        const colFileName = `imported-${Date.now()}.collection.anki2`;
        const rootColPath = `/${colFileName}`;
        // Official ColpkgImporter._import creates a backup before replacing the
        // collection (mw.create_backup_now()); mirror that here.
        try {
            await anki.makeDir(BACKUP_DIR);
            await anki.rpc("CollectionService", "CreateBackup", {
                backupFolder: BACKUP_DIR,
                force: true,
                waitForCompletion: true,
            });
        } catch {
            // The import must still be possible if creating a backup fails.
        }
        let importError: unknown = null;
        let reopenError: unknown = null;
        let copied = false;
        try {
            await anki.closeProfile();
            // The WASI runtime cannot fsync a parent directory, so replacing the
            // collection inside /anki/profiles/<id> would fail in atomic_rename.
            // Import to a bare filename at the VFS root instead, then copy the
            // new collection into the profile folder and persist everything
            // (restored media included) before reopening the profile.
            await anki.rpc("ImportExportService", "ImportCollectionPackage", {
                colPath: colFileName,
                backupPath: packagePath,
                mediaFolder: `${profileDir}/collection.media`,
                mediaDb: `${profileDir}/collection.media.db2`,
            });
            const bytes = await anki.readFile(rootColPath);
            await anki.writeFile(`${profileDir}/collection.anki2`, bytes);
            await anki.flush();
            copied = true;
        } catch (err) {
            importError = err;
        }
        // Always restore the profile/collection, even if the import failed.
        try {
            await anki.openProfile(profileId);
        } catch (err) {
            reopenError = err;
        }
        try {
            await anki.removeFile(rootColPath);
        } catch {
            // Best-effort cleanup of the temporary collection at the VFS root.
        }
        if (importError) {
            if (isCollectionNotOpenError(importError)) {
                throw new Error("尚未打开集合，无法导入集合文件。");
            }
            throw new Error(`导入集合文件 (.colpkg) 失败：${errorText(importError)}`);
        }
        if (reopenError) {
            throw new Error(`集合文件已导入，但重新打开集合失败：${errorText(reopenError)}`);
        }
        if (!copied) {
            throw new Error("导入集合文件失败：未生成新的集合文件。");
        }
    };

    const handleImport = async () => {
        if (!file || busy) return;
        const kind = fileKindOf(file);
        if (kind !== "apkg" && kind !== "colpkg") {
            if (!kind) setError("仅支持 .apkg、.zip、.colpkg、.csv、.tsv 和 .txt 文件。");
            return;
        }
        setBusy(true);
        setError(null);
        setResult(null);
        try {
            await ensureReady();
            const buffer = await file.arrayBuffer();
            if (buffer.byteLength === 0) {
                throw new Error("您选择的是空文件。");
            }
            const safeName = safeImportName(file.name);
            const packagePath = `${IMPORT_DIR}/${safeName}`;
            await writeImportFile(packagePath, new Uint8Array(buffer));

            if (kind === "apkg") {
                const res = await anki.rpc<ImportResponseWire>("ImportExportService", "ImportAnkiPackage", {
                    packagePath,
                    options: {
                        mergeNotetypes,
                        updateNotes: Number(updateNotes),
                        updateNotetypes: Number(updateNotetypes),
                        withScheduling,
                        withDeckConfigs,
                    },
                });
                setResult({ kind: "apkg", summary: summarizeImport(res) });
            } else {
                await importCollectionPackage(packagePath);
                setResult({ kind: "colpkg" });
            }
            try {
                onImported?.();
            } catch {
                // A refresh failure in the shell must not hide a successful import.
            }
        } catch (err) {
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    const showBusyLabel = selectedKind === "colpkg" ? "正在导入集合…" : "正在导入文件…";
    const showCsvResult = isCsv && !!csv.result;
    const showPackageResult = !isCsv && !!result;
    const showResult = showCsvResult || showPackageResult;
    const importing = busy || csv.importing;

    const header = (
        <header className="transfer-page__header">
            {file ? (
                <>
                    <div className="transfer-page__filename" data-testid="import-file-name" title={file.name}>
                        {file.name}
                    </div>
                    {isCsv && csv.encoding ? (
                        <span className="transfer-page__encoding" data-testid="csv-encoding">
                            编码：{csv.encoding}
                        </span>
                    ) : null}
                </>
            ) : (
                <div className="transfer-page__filename">选择文件</div>
            )}
            <div className="transfer-page__actions">
                {showResult ? (
                    <Button className="is-default" onClick={handleClose} data-testid="import-close">
                        关闭
                    </Button>
                ) : !file ? (
                    <Button onClick={handleClose} disabled={importing} data-testid="import-cancel">
                        取消
                    </Button>
                ) : (
                    <>
                        <Button onClick={handleClose} disabled={importing} data-testid="import-cancel">
                            取消
                        </Button>
                        {isCsv ? (
                            <Button
                                className="is-default"
                                onClick={() => void csv.importNow()}
                                disabled={!csv.canImport}
                                data-testid="import-ok"
                            >
                                {csv.importing ? "正在导入…" : "导入"}
                            </Button>
                        ) : (
                            <Button
                                className="is-default"
                                onClick={() => void handleImport()}
                                disabled={!file || busy || !selectedKind}
                                data-testid="import-ok"
                            >
                                {busy ? "正在导入…" : "导入"}
                            </Button>
                        )}
                    </>
                )}
            </div>
        </header>
    );

    return (
        <Dialog
            open={open}
            title="导入"
            onClose={handleClose}
            width={isPage ? "min(1200px, 94vw)" : "min(560px, 95vw)"}
            height={isPage ? "min(940px, 92vh)" : undefined}
            className={`transfer-page-dialog${isPage ? " is-page" : ""}`}
            bodyClassName="transfer-page-body"
            closeOnEsc={!importing}
            testId="dialog-import"
        >
            <div className="transfer-page">
                <input
                    ref={inputRef}
                    type="file"
                    accept=".apkg,.colpkg,.zip,.csv,.tsv,.txt"
                    className="transfer-file-input"
                    onChange={handleInputChange}
                    disabled={importing}
                    aria-label="选择要导入的文件"
                    data-testid="import-file-input"
                />
                {header}
                <div className="transfer-page__scroll">
                    {showResult ? (
                        showCsvResult ? (
                            <ImportResultView summary={csv.result ?? undefined} mode="csv" />
                        ) : result?.kind === "colpkg" ? (
                            <ImportResultView note="集合文件已导入，当前集合已被替换。" />
                        ) : (
                            <ImportResultView
                                summary={result?.kind === "apkg" ? result.summary : undefined}
                                mode="package"
                            />
                        )
                    ) : !file ? (
                        <>
                            <div
                                className={`transfer-file-picker${dragOver ? " is-dragover" : ""}`}
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                                data-testid="import-dropzone"
                            >
                                <Button
                                    icon={<ImportFileIcon />}
                                    onClick={() => inputRef.current?.click()}
                                    disabled={importing}
                                    data-testid="import-choose-file"
                                >
                                    选择文件…
                                </Button>
                                <div className="transfer-file-info" data-testid="import-file-name">
                                    <span className="transfer-file-placeholder">未选择文件</span>
                                </div>
                                <div className="transfer-hint">
                                    支持 Anki 牌组包 (.apkg/.zip)、集合文件 (.colpkg)，以及 CSV/TSV/文本文件
                                    (.csv/.tsv/.txt)，也可以将文件拖放到这里。
                                </div>
                            </div>
                            {error ? (
                                <StatusBanner tone="error" testId="import-error">
                                    {error}
                                </StatusBanner>
                            ) : null}
                        </>
                    ) : selectedKind === "colpkg" ? (
                        <>
                            <div className="transfer-card transfer-card--confirm">
                                <StatusBanner tone="warning">
                                    这将删除您的现有集合，并用您正在导入的文件中的数据替换它。您确定吗？
                                </StatusBanner>
                            </div>
                            {busy ? <Spinner label={showBusyLabel} /> : null}
                            {error ? (
                                <StatusBanner tone="error" testId="import-error">
                                    {error}
                                </StatusBanner>
                            ) : null}
                        </>
                    ) : isCsv ? (
                        <CsvImportSections csv={csv} />
                    ) : (
                        <>
                            <div className="transfer-card">
                                <div className="transfer-card__head">
                                    <div className="transfer-card__title">导入选项</div>
                                    <HelpBadge help="设置导入包中的学习进度、牌组预设以及笔记模板的更新方式。" />
                                </div>
                                <div className="transfer-switch-row">
                                    <span className="transfer-row__label">导入所有学习进度信息</span>
                                    <TransferSwitch
                                        label="导入所有学习进度信息"
                                        checked={withScheduling}
                                        disabled={busy}
                                        onChange={setWithScheduling}
                                        testId="import-scheduling"
                                    />
                                </div>
                                <div className="transfer-switch-row">
                                    <span className="transfer-row__label">导入所有牌组预设配置</span>
                                    <TransferSwitch
                                        label="导入所有牌组预设配置"
                                        checked={withDeckConfigs}
                                        disabled={busy}
                                        onChange={setWithDeckConfigs}
                                        testId="import-deck-configs"
                                    />
                                </div>
                                <details className="transfer-details">
                                    <summary>更新</summary>
                                    <div className="transfer-details__body">
                                        <div className="transfer-switch-row">
                                            <span className="transfer-row__label">合并笔记模板</span>
                                            <TransferSwitch
                                                label="合并笔记模板"
                                                checked={mergeNotetypes}
                                                disabled={busy}
                                                onChange={setMergeNotetypes}
                                                testId="import-merge-notetypes"
                                            />
                                        </div>
                                        <div className="transfer-row">
                                            <label className="transfer-row__label" htmlFor={updateNotesId}>
                                                更新笔记
                                            </label>
                                            <Select
                                                id={updateNotesId}
                                                value={updateNotes}
                                                options={UPDATE_CONDITION_OPTIONS}
                                                disabled={busy}
                                                onChange={(e) => setUpdateNotes(e.target.value)}
                                                data-testid="import-update-notes"
                                            />
                                        </div>
                                        <div className="transfer-row">
                                            <label className="transfer-row__label" htmlFor={updateNotetypesId}>
                                                更新笔记模板
                                            </label>
                                            <Select
                                                id={updateNotetypesId}
                                                value={updateNotetypes}
                                                options={UPDATE_CONDITION_OPTIONS}
                                                disabled={busy}
                                                onChange={(e) => setUpdateNotetypes(e.target.value)}
                                                data-testid="import-update-notetypes"
                                            />
                                        </div>
                                    </div>
                                </details>
                            </div>
                            {busy ? <Spinner label={showBusyLabel} /> : null}
                            {error ? (
                                <StatusBanner tone="error" testId="import-error">
                                    {error}
                                </StatusBanner>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </Dialog>
    );
}

/** Folder-with-arrow icon for the file picker. */
function ImportFileIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
                d="M1.8 3.5c0-.6.4-1 1-1h3.3l1.3 1.4h5.8c.6 0 1 .4 1 1v7.2c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1V3.5z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
            />
            <path d="M8 6.5v4M6.2 8.5L8 10.4l1.8-1.9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}
