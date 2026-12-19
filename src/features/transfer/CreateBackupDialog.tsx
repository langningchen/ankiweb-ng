import { useEffect, useState } from "react";
import { Button, Dialog, DownloadIcon } from "@/ui";
import { anki } from "@/core";
import type { DirEntryInfo } from "@/core";
import {
    BACKUP_DIR,
    CancelGlyph,
    DialogAppIcon,
    Spinner,
    StatusBanner,
    downloadBytes,
    ensureReady,
    errorText,
    formatBytes,
} from "./common";
import "./transfer.css";

export interface CreateBackupDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
    /** Called after a backup was successfully created. */
    onCreated?: (info: { filename: string; size: number }) => void;
}

interface BackupInfo {
    filename: string;
    size: number;
}

const BACKUP_NAME_RE = /^backup-.*\.colpkg$/i;

/**
 * Optional backup dialog (File > Create Backup). Uses CollectionService.CreateBackup
 * with force=true and waitForCompletion=true; the wasm core performs the backup
 * synchronously. The created .colpkg can be downloaded locally.
 */
export function CreateBackupDialog({ open, onClose, onCreated }: CreateBackupDialogProps) {
    const [busy, setBusy] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [backup, setBackup] = useState<BackupInfo | null>(null);

    useEffect(() => {
        if (!open) return;
        setBusy(false);
        setDownloading(false);
        setError(null);
        setNotice(null);
        setBackup(null);
    }, [open]);

    const handleClose = () => {
        if (busy) return;
        onClose();
    };

    const handleCreate = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        setNotice(null);
        setBackup(null);
        try {
            await ensureReady();
            if (!anki.getState().profileId) {
                throw new Error("尚未打开集合，无法创建备份。");
            }
            try {
                await anki.makeDir(BACKUP_DIR);
            } catch {
                // The backup folder may already exist; CreateBackup reports any real failure.
            }
            const res = await anki.rpc<{ val?: boolean }>("CollectionService", "CreateBackup", {
                backupFolder: BACKUP_DIR,
                force: true,
                waitForCompletion: true,
            });
            if (res?.val) {
                let latest: DirEntryInfo | null = null;
                try {
                    const entries = await anki.listDir(BACKUP_DIR);
                    const backups = entries.filter((entry) => entry.type === "file" && BACKUP_NAME_RE.test(entry.name));
                    backups.sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || b.name.localeCompare(a.name));
                    latest = backups[0] ?? null;
                } catch {
                    // Listing is best-effort; the backup itself succeeded.
                }
                if (latest) {
                    const info: BackupInfo = { filename: latest.name, size: latest.size };
                    setBackup(info);
                    setNotice("备份已创建。");
                    onCreated?.(info);
                } else {
                    setNotice("备份已创建。");
                    onCreated?.({ filename: "", size: 0 });
                }
            } else {
                setNotice("上次备份后无变更。");
            }
        } catch (err) {
            setError(`备份创建失败：${errorText(err)}`);
        } finally {
            setBusy(false);
        }
    };

    const handleDownload = async () => {
        if (!backup || downloading) return;
        setDownloading(true);
        setError(null);
        try {
            const bytes = await anki.readFile(`${BACKUP_DIR}/${backup.filename}`);
            downloadBytes(bytes, backup.filename, "application/octet-stream");
        } catch (err) {
            setError(`下载备份失败：${errorText(err)}`);
        } finally {
            setDownloading(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="创建备份"
            icon={<DialogAppIcon />}
            onClose={handleClose}
            width="min(460px, 95vw)"
            className="transfer-backup-dialog"
            closeOnEsc={!busy}
            testId="dialog-create-backup"
            footer={
                <>
                    <Button
                        icon={<CancelGlyph />}
                        onClick={handleClose}
                        disabled={busy}
                        data-testid="create-backup-cancel"
                    >
                        {notice && !error ? "关闭" : "取消"}
                    </Button>
                    <Button
                        className="is-default"
                        onClick={() => void handleCreate()}
                        disabled={busy}
                        data-testid="create-backup-ok"
                    >
                        {busy ? "正在创建备份…" : "创建备份"}
                    </Button>
                </>
            }
        >
            <div className="transfer-dialog">
                <p className="transfer-paragraph">
                    创建当前集合的备份文件（.colpkg）。备份将保存在 /anki/backups，创建后可下载到本地。
                </p>
                {busy ? <Spinner label="正在创建备份…" /> : null}
                {error ? (
                    <StatusBanner tone="error" testId="create-backup-error">
                        {error}
                    </StatusBanner>
                ) : null}
                {notice ? (
                    <StatusBanner tone="success" testId="create-backup-status">
                        {notice}
                    </StatusBanner>
                ) : null}
                {backup ? (
                    <div className="transfer-backup-card" data-testid="create-backup-file">
                        <div className="transfer-backup-card__info">
                            <div className="transfer-backup-card__name" title={backup.filename}>
                                {backup.filename}
                            </div>
                            <div className="transfer-backup-card__meta">{formatBytes(backup.size)}</div>
                        </div>
                        <Button
                            size="sm"
                            icon={<DownloadIcon size={13} />}
                            onClick={() => void handleDownload()}
                            disabled={busy || downloading}
                            data-testid="create-backup-download"
                        >
                            {downloading ? "正在准备下载…" : "下载备份"}
                        </Button>
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}
