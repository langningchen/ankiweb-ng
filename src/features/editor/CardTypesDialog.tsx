import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@/ui";
import type { NotetypeData, StockNotetypeKind } from "./data";
import {
    cloneNotetype,
    errorMessage,
    getNotetype,
    listNotetypes,
    restoreNotetypeToStock,
    updateNotetype,
} from "./data";
import { TemplatesEditor } from "./TemplatesEditor";
import { ChoiceDialog } from "./EditorPopover";
import { STR } from "./helpers";

export interface CardTypesDialogProps {
    open: boolean;
    notetypeId: number | null;
    /** Template ordinal selected when the dialog opens. */
    initialTemplateOrd?: number;
    onClose: () => void;
    /** Called after saving or restoring the note type (dialog then closes). */
    onSaved?: (notetype: NotetypeData) => void;
    /** Called after 恢复为默认 succeeded. */
    onRestored?: () => void;
    onHelp?: () => void;
}

interface Banner {
    tone: "error" | "success" | "info";
    text: string;
}

/**
 * 卡片模板 — standalone modal replicating Anki's Card Types window
 * (clayout.py, 960x600, internal content only — no window chrome).
 * 保存 calls NotetypesService.UpdateNotetype and closes; 取消 prompts
 * 保存 / 放弃 / 取消 when there are unsaved changes (clayout.reject).
 */
export function CardTypesDialog(props: CardTypesDialogProps) {
    if (!props.open) return null;
    return <CardTypesDialogInner {...props} />;
}

function CardTypesDialogInner({
    notetypeId,
    initialTemplateOrd = 0,
    onClose,
    onSaved,
    onRestored,
    onHelp,
}: CardTypesDialogProps) {
    const [draft, setDraft] = useState<NotetypeData | null>(null);
    const [useCount, setUseCount] = useState<number | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [discardOpen, setDiscardOpen] = useState(false);
    const [banner, setBanner] = useState<Banner | null>(null);
    const seqRef = useRef(0);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            seqRef.current++;
        };
    }, []);

    const load = useCallback(async () => {
        const seq = ++seqRef.current;
        setLoading(true);
        setBanner(null);
        setDirty(false);
        try {
            if (notetypeId == null) throw new Error("未指定笔记模板。");
            const [nt, summaries] = await Promise.all([getNotetype(notetypeId), listNotetypes().catch(() => [])]);
            if (seq !== seqRef.current || !mountedRef.current) return;
            setDraft(nt);
            setUseCount(summaries.find((s) => s.id === notetypeId)?.useCount);
        } catch (err) {
            if (seq !== seqRef.current || !mountedRef.current) return;
            setDraft(null);
            setBanner({ tone: "error", text: errorMessage(err) });
        } finally {
            if (seq === seqRef.current && mountedRef.current) setLoading(false);
        }
    }, [notetypeId]);

    useEffect(() => {
        void load();
    }, [load]);

    const handleChange = useCallback((next: NotetypeData) => {
        setDraft(next);
        setDirty(true);
        setBanner((prev) => (prev && prev.tone === "error" ? null : prev));
    }, []);

    const handleSave = useCallback(async () => {
        if (!draft || saving || loading) return;
        setSaving(true);
        setBanner(null);
        try {
            const next = cloneNotetype(draft);
            next.templates = next.templates.map((template) => ({ ...template, name: template.name.trim() }));
            if (next.id > 0) await updateNotetype(next);
            if (!mountedRef.current) return;
            const reloaded = await getNotetype(next.id);
            if (!mountedRef.current) return;
            setDraft(reloaded);
            setDirty(false);
            onSaved?.(reloaded);
            onClose();
        } catch (err) {
            if (mountedRef.current) setBanner({ tone: "error", text: errorMessage(err) });
        } finally {
            if (mountedRef.current) setSaving(false);
        }
    }, [draft, loading, onClose, onSaved, saving]);

    const handleCancel = useCallback(() => {
        if (saving) return;
        if (dirty) setDiscardOpen(true);
        else onClose();
    }, [dirty, onClose, saving]);

    const handleRestore = useCallback(
        async (forceKind?: StockNotetypeKind) => {
            if (notetypeId == null || saving) return;
            setSaving(true);
            setBanner(null);
            try {
                await restoreNotetypeToStock(notetypeId, forceKind);
                if (!mountedRef.current) return;
                const reloaded = await getNotetype(notetypeId);
                if (!mountedRef.current) return;
                setDraft(reloaded);
                setDirty(false);
                onRestored?.();
                onSaved?.(reloaded);
                onClose();
            } catch (err) {
                if (mountedRef.current) setBanner({ tone: "error", text: errorMessage(err) });
            } finally {
                if (mountedRef.current) setSaving(false);
            }
        },
        [notetypeId, onClose, onRestored, onSaved, saving],
    );

    const handleHelp = () => {
        if (onHelp) {
            onHelp();
            return;
        }
        try {
            window.open("https://docs.ankiweb.net/templates/overview.html", "_blank", "noopener,noreferrer");
        } catch {
            /* ignore */
        }
    };

    const title = STR.cardTypesFor(draft?.name || "笔记模板");

    return (
        <Dialog
            open
            title={title}
            onClose={handleCancel}
            width="min(1240px, 95vw)"
            height="min(860px, 92vh)"
            className="ed-dialog ed-ct-dialog"
            bodyClassName="ed-ct-dialog__body"
            testId="card-types-dialog"
        >
            <div
                className="ed-ct-root"
                data-testid="card-types-window"
                onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key === "Return")) {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleSave();
                    }
                }}
            >
                {banner ? (
                    <div
                        className={`ed-banner ed-banner--${banner.tone} ed-ct-banner`}
                        role={banner.tone === "error" ? "alert" : "status"}
                        data-testid="ct-banner"
                        data-tone={banner.tone}
                    >
                        <span>{banner.text}</span>
                        <button type="button" className="ed-banner__close" aria-label="关闭提示" onClick={() => setBanner(null)}>
                            ×
                        </button>
                    </div>
                ) : null}
                {loading ? (
                    <div className="ed-loading">正在加载…</div>
                ) : !draft ? (
                    <div className="ed-ct-error">
                        <p>无法加载卡片模板。</p>
                        <Button onClick={() => void load()} data-testid="ct-retry">
                            重试
                        </Button>
                    </div>
                ) : (
                    <TemplatesEditor
                        notetype={draft}
                        onChange={handleChange}
                        useCount={useCount}
                        saving={saving}
                        testIdPrefix="ct"
                        initialTemplateOrd={initialTemplateOrd}
                        onSave={() => void handleSave()}
                        onCancel={handleCancel}
                        onRestoreDefault={(kind) => void handleRestore(kind)}
                        onHelp={handleHelp}
                        onNotice={(tone, message) => setBanner({ tone, text: message })}
                    />
                )}

                <ChoiceDialog
                    open={discardOpen}
                    title={STR.discardChangesTitle}
                    buttons={[
                        { label: STR.save, value: "save", variant: "primary", testId: "ct-discard-save" },
                        { label: STR.discard, value: "discard", testId: "ct-discard-discard" },
                        { label: STR.cancel, value: "cancel", testId: "ct-discard-cancel" },
                    ]}
                    onSelect={(value) => {
                        setDiscardOpen(false);
                        if (value === "save") void handleSave();
                        else if (value === "discard") onClose();
                    }}
                    onCancel={() => setDiscardOpen(false)}
                    testId="ct-discard-dialog"
                />
            </div>
        </Dialog>
    );
}
