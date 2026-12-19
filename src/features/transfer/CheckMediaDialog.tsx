import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog, RefreshIcon } from "@/ui";
import { anki } from "@/core";
import { __t } from "@/i18n";
import {
    DialogAppIcon,
    LoadingPane,
    Spinner,
    StatusBanner,
    ensureReady,
    errorText,
    isCollectionNotOpenError,
} from "./common";
import "./transfer.css";

export interface CheckMediaDialogProps {
    /** Whether the dialog is open. */
    open: boolean;
    /** Close the dialog (wired by the App DialogLayer). */
    onClose: () => void;
}

interface CheckMediaResponseWire {
    unused?: string[];
    missing?: string[];
    missingMediaNotes?: number[];
    report?: string;
    haveTrash?: boolean;
}

interface CheckMediaView {
    unused: string[];
    missing: string[];
    missingMediaNotes: number[];
    report: string;
    haveTrash: boolean;
}

type MediaAction = "trash" | "empty" | "restore" | "tag";

function normalizeResponse(res: CheckMediaResponseWire | null | undefined): CheckMediaView {
    return {
        unused: Array.isArray(res?.unused) ? res.unused : [],
        missing: Array.isArray(res?.missing) ? res.missing : [],
        missingMediaNotes: Array.isArray(res?.missingMediaNotes) ? res.missingMediaNotes : [],
        report: typeof res?.report === "string" ? res.report : "",
        haveTrash: !!res?.haveTrash,
    };
}

function mediaErrorText(err: unknown): string {
    const kind = err && typeof err === "object" && "kind" in err ? String((err as { kind?: unknown }).kind ?? "") : "";
    if (/COLLECTION.*OPEN/i.test(kind) || isCollectionNotOpenError(err)) {
        return "尚未打开集合，无法检查媒体。";
    }
    return errorText(err);
}

/**
 * Media check dialog (Tools > Check Media). Runs MediaService.CheckMedia and
 * shows the report with missing/unused files, offering to move unused files
 * to the trash, empty or restore the trash, and re-run the check.
 */
export function CheckMediaDialog({ open, onClose }: CheckMediaDialogProps) {
    const seqRef = useRef(0);
    const [loading, setLoading] = useState(false);
    const [report, setReport] = useState<CheckMediaView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [action, setAction] = useState<MediaAction | null>(null);
    const [confirmTrash, setConfirmTrash] = useState(false);
    // Official add_missing_media_tag() uses the localized FTL value of
    // media-check-missing-media-tag (zh-CN 缺失媒体文件, en-US missing-media).
    const missingTag = __t("缺失媒体文件");

    const runCheck = useCallback(async () => {
        const seq = ++seqRef.current;
        setLoading(true);
        setError(null);
        try {
            await ensureReady();
            const res = await anki.rpc<CheckMediaResponseWire>("MediaService", "CheckMedia", {});
            if (seq !== seqRef.current) return;
            setReport(normalizeResponse(res));
        } catch (err) {
            if (seq !== seqRef.current) return;
            setError(mediaErrorText(err));
        } finally {
            if (seq === seqRef.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        setReport(null);
        setError(null);
        setNotice(null);
        setConfirmTrash(false);
        setAction(null);
        void runCheck();
        return () => {
            seqRef.current += 1;
        };
    }, [open, runCheck]);

    const actionBusy = action != null || loading;

    const handleClose = () => {
        if (action != null) return;
        onClose();
    };

    const handleAction = async (kind: MediaAction) => {
        if (!report || action != null) return;
        if (kind === "trash" && report.unused.length === 0) return;
        setAction(kind);
        setError(null);
        setConfirmTrash(false);
        try {
            await ensureReady();
            if (kind === "trash") {
                const fnames = report.unused;
                await anki.rpc("MediaService", "TrashMediaFiles", { fnames });
                setNotice(`已移动 ${fnames.length} 个文件至回收站。`);
            } else if (kind === "empty") {
                await anki.rpc("MediaService", "EmptyTrash", {});
                setNotice("已清空回收站。");
            } else if (kind === "restore") {
                await anki.rpc("MediaService", "RestoreTrash", {});
                setNotice("已恢复删除的文件到媒体文件夹。");
            } else {
                await anki.rpc("TagsService", "AddNoteTags", {
                    noteIds: report.missingMediaNotes,
                    tags: missingTag,
                });
                setNotice(__t("已为 {0} 条笔记添加「缺失媒体文件」标签。", { 0: report.missingMediaNotes.length }));
            }
            await runCheck();
        } catch (err) {
            setError(mediaErrorText(err));
        } finally {
            setAction(null);
        }
    };

    const actionLabel =
        action === "trash"
            ? "正在删除未使用的文件…"
            : action === "empty"
              ? "正在清空回收站…"
              : action === "restore"
                ? "正在恢复已删除的文件…"
                : action === "tag"
                  ? "正在标记缺失媒体文件的笔记…"
                  : null;

    const footer = (
        <div className="transfer-footer">
            <div className="transfer-footer__left">
                {report && report.unused.length > 0 ? (
                    <Button
                        onClick={() => setConfirmTrash(true)}
                        disabled={actionBusy || confirmTrash}
                        data-testid="media-check-delete-unused"
                    >
                        删除未使用的文件
                    </Button>
                ) : null}
                {report && report.missingMediaNotes.length > 0 ? (
                    <Button
                        onClick={() => void handleAction("tag")}
                        disabled={actionBusy}
                        data-testid="media-check-tag-missing"
                    >
                        标记缺失
                    </Button>
                ) : null}
                {report?.haveTrash ? (
                    <>
                        <Button
                            onClick={() => void handleAction("empty")}
                            disabled={actionBusy}
                            data-testid="media-check-empty-trash"
                        >
                            清空回收站
                        </Button>
                        <Button
                            onClick={() => void handleAction("restore")}
                            disabled={actionBusy}
                            data-testid="media-check-restore-trash"
                        >
                            恢复已删除
                        </Button>
                    </>
                ) : null}
            </div>
            <div className="transfer-footer__right">
                <Button className="is-default" onClick={handleClose} data-testid="media-check-close">
                    关闭
                </Button>
            </div>
        </div>
    );

    return (
        <Dialog
            open={open}
            title="检查媒体文件"
            icon={<DialogAppIcon />}
            onClose={handleClose}
            width="min(900px, 94vw)"
            height="min(840px, 90vh)"
            className="transfer-media-dialog"
            bodyClassName="transfer-body transfer-body--media"
            closeOnEsc={action == null}
            testId="dialog-check-media"
            footer={footer}
        >
            {loading && !report ? (
                <LoadingPane label="正在检查媒体文件…" />
            ) : !report ? (
                <div className="transfer-media" data-testid="media-check-empty">
                    <StatusBanner tone="error" testId="media-check-error">
                        {error ?? "无法获取媒体检查结果。"}
                    </StatusBanner>
                    <div className="transfer-media__retry">
                        <Button onClick={() => void runCheck()} disabled={loading} data-testid="media-check-retry">
                            重新检查
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="transfer-media">
                    <div className="transfer-media__toolbar">
                        <div className="transfer-media__summary">
                            <span
                                className={`transfer-stat${report.missing.length > 0 ? " transfer-stat--danger" : ""}`}
                                data-testid="media-check-missing"
                            >
                                缺失的文件数：{report.missing.length}
                            </span>
                            <span
                                className={`transfer-stat${report.unused.length > 0 ? " transfer-stat--warn" : ""}`}
                                data-testid="media-check-unused"
                            >
                                未被使用的文件数：{report.unused.length}
                            </span>
                            {report.haveTrash ? (
                                <span className="transfer-stat transfer-stat--warn" data-testid="media-check-trash">
                                    回收站中有文件
                                </span>
                            ) : null}
                        </div>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<RefreshIcon size={13} spin={loading} />}
                            onClick={() => void runCheck()}
                            disabled={actionBusy}
                            data-testid="media-check-refresh"
                        >
                            重新检查
                        </Button>
                    </div>

                    {error ? (
                        <StatusBanner tone="error" testId="media-check-error">
                            {error}
                        </StatusBanner>
                    ) : null}
                    {notice ? (
                        <StatusBanner tone="success" testId="media-check-notice">
                            {notice}
                        </StatusBanner>
                    ) : null}

                    <pre className="transfer-report" data-testid="media-check-report">
                        {report.report || "未发现问题。"}
                    </pre>

                    {confirmTrash && report.unused.length > 0 ? (
                        <div
                            className="transfer-confirm"
                            role="alertdialog"
                            aria-label="确定删除未使用的媒体文件吗？"
                            data-testid="media-check-confirm"
                        >
                            <div className="transfer-confirm__text">确定删除未使用的媒体文件吗？</div>
                            <div className="transfer-confirm__actions">
                                <Button
                                    size="sm"
                                    onClick={() => setConfirmTrash(false)}
                                    disabled={actionBusy}
                                    data-testid="media-check-cancel-delete"
                                >
                                    取消
                                </Button>
                                <Button
                                    size="sm"
                                    className="is-default"
                                    onClick={() => void handleAction("trash")}
                                    disabled={actionBusy}
                                    data-testid="media-check-confirm-delete"
                                >
                                    删除
                                </Button>
                            </div>
                        </div>
                    ) : null}

                    {actionLabel ? <Spinner label={actionLabel} /> : null}
                </div>
            )}
        </Dialog>
    );
}
