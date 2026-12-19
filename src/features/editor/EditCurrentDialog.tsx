import { useCallback, useEffect, useRef, useState } from "react";
import "./editor.css";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Button, CloseIcon, Dialog } from "@/ui";
import type { NotetypeData, NoteData } from "./data";
import { errorMessage, getNote, loadCardContext, updateNotes } from "./data";
import type { FocusRequest } from "./NoteEditor";
import { NoteEditor } from "./NoteEditor";
import { CardTypesDialog } from "./CardTypesDialog";
import { FieldsManagerDialog } from "./FieldsEditor";
import { STR } from "./helpers";

export interface EditCurrentDialogProps {
    open: boolean;
    cardId: number | null;
    /** Closes the dialog; by default the current note has already been saved. */
    onClose: () => void;
    onSaved?: (note: NoteData) => void;
    /** Retained for API compatibility. */
    onManageNotetypes?: (notetypeId?: number) => void;
    onHelp?: () => void;
    onStatus?: (message: string, tone: "info" | "error" | "success") => void;
}

interface StatusMessage {
    text: string;
    tone: "info" | "error" | "success";
}

/**
 * 编辑当前笔记 — 26.11 editor "current" mode (400x400, no window chrome):
 * compact toolbar, fields without sticky pins, tags, single 关闭 button.
 * Closing (关闭 / Esc / Ctrl+Enter) saves the note via NotesService.UpdateNotes
 * first, mirroring NoteEditor.svelte closeEditCurrent().
 */
export function EditCurrentDialog(props: EditCurrentDialogProps) {
    if (!props.open) return null;
    return <EditCurrentDialogInner {...props} />;
}

function EditCurrentDialogInner({ cardId, onClose, onSaved, onHelp, onStatus }: EditCurrentDialogProps) {
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [noteMeta, setNoteMeta] = useState<Pick<NoteData, "id" | "guid" | "notetypeId" | "mtimeSecs" | "usn"> | null>(null);
    const [notetype, setNotetype] = useState<NotetypeData | null>(null);
    const [fields, setFields] = useState<string[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<StatusMessage | null>(null);
    const [fieldsDialogOpen, setFieldsDialogOpen] = useState(false);
    const [cardTypesOpen, setCardTypesOpen] = useState(false);
    const seqRef = useRef(0);
    const mountedRef = useRef(true);
    const savingRef = useRef(false);
    savingRef.current = saving;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const pushStatus = useCallback(
        (text: string, tone: StatusMessage["tone"] = "info") => {
            setStatus({ text, tone });
            onStatus?.(text, tone);
        },
        [onStatus],
    );

    const focusField = useCallback((index: number) => {
        setFocusRequest((prev) => ({ index, token: (prev?.token ?? 0) + 1 }));
    }, []);

    const load = useCallback(async () => {
        const seq = ++seqRef.current;
        setLoading(true);
        setLoadError(null);
        setStatus(null);
        try {
            if (cardId == null) throw new Error("没有指定要编辑的卡片。");
            const ctx = await loadCardContext(cardId);
            if (seq !== seqRef.current) return;
            setNoteMeta({
                id: ctx.note.id,
                guid: ctx.note.guid,
                notetypeId: ctx.note.notetypeId,
                mtimeSecs: ctx.note.mtimeSecs,
                usn: ctx.note.usn,
            });
            setNotetype(ctx.notetype);
            const count = Math.max(ctx.notetype.fields.length, ctx.note.fields.length);
            setFields(Array.from({ length: count }, (_, i) => ctx.note.fields[i] ?? ""));
            setTags(ctx.note.tags ?? []);
            focusField(0);
        } catch (err) {
            if (seq !== seqRef.current) return;
            setLoadError(errorMessage(err));
        } finally {
            if (seq === seqRef.current) setLoading(false);
        }
    }, [cardId, focusField]);

    useEffect(() => {
        void load();
        return () => {
            seqRef.current++;
        };
    }, [load]);

    const buildNote = useCallback((): NoteData | null => {
        if (!noteMeta) return null;
        return {
            id: noteMeta.id,
            guid: noteMeta.guid,
            notetypeId: noteMeta.notetypeId,
            mtimeSecs: noteMeta.mtimeSecs,
            usn: noteMeta.usn,
            tags,
            fields: (notetype ? notetype.fields : fields).map((_, i) => fields[i] ?? ""),
        };
    }, [noteMeta, tags, fields, notetype]);

    /** Saves the note, then closes (closing an existing note always saves). */
    const saveAndClose = useCallback(async () => {
        if (savingRef.current || loading || loadError) {
            if (!loading && !savingRef.current) onClose();
            return;
        }
        const note = buildNote();
        if (!note) {
            onClose();
            return;
        }
        setSaving(true);
        setStatus(null);
        try {
            await updateNotes(note);
            let saved = note;
            try {
                saved = await getNote(note.id);
            } catch {
                /* keep local note when reloading fails */
            }
            if (!mountedRef.current) return;
            setNoteMeta({
                id: saved.id || note.id,
                guid: saved.guid || note.guid,
                notetypeId: saved.notetypeId || note.notetypeId,
                mtimeSecs: saved.mtimeSecs,
                usn: saved.usn,
            });
            onSaved?.(saved);
            onClose();
        } catch (err) {
            if (!mountedRef.current) return;
            pushStatus(errorMessage(err), "error");
            setSaving(false);
        }
    }, [buildNote, loadError, loading, onClose, onSaved, pushStatus]);

    const handleRootKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key === "Return")) {
            e.preventDefault();
            e.stopPropagation();
            void saveAndClose();
        }
    };

    const handleFieldsSaved = (updated: NotetypeData) => {
        setNotetype(updated);
        setFields((prev) => updated.fields.map((_, i) => prev[i] ?? ""));
        if (noteMeta && updated.id === noteMeta.notetypeId) {
            setNoteMeta({ ...noteMeta, notetypeId: updated.id });
        }
    };

    const handleCardTypesSaved = (updated: NotetypeData) => {
        setNotetype(updated);
    };

    const handleHelp = () => {
        if (onHelp) {
            onHelp();
            return;
        }
        try {
            window.open("https://docs.ankiweb.net/editing.html", "_blank", "noopener,noreferrer");
        } catch {
            /* ignore */
        }
    };

    return (
        <Dialog
            open
            title="编辑当前笔记"
            onClose={() => void saveAndClose()}
            width={400}
            height={400}
            className="ed-dialog ed-edit-dialog"
            bodyClassName="ed-edit-dialog__body"
            testId="edit-current-dialog"
        >
            <div className="ed-edit-root" data-testid="edit-current-window" onKeyDown={handleRootKeyDown}>
                {loadError ? (
                    <div className="ed-banner ed-banner--error ed-edit-banner" role="alert" data-testid="edit-error">
                        <span>无法加载笔记：{loadError}</span>
                        <Button size="sm" onClick={() => void load()} data-testid="edit-retry">
                            重试
                        </Button>
                    </div>
                ) : null}

                <NoteEditor
                    key={noteMeta?.id ?? "loading"}
                    notetype={notetype}
                    fields={fields}
                    onFieldsChange={setFields}
                    tags={tags}
                    onTagsChange={setTags}
                    focusRequest={focusRequest}
                    onOpenFields={() => setFieldsDialogOpen(true)}
                    onOpenCardTypes={() => setCardTypesOpen(true)}
                    showSticky={false}
                    onStickyChanged={(idx, sticky) =>
                        setNotetype((prev) =>
                            prev
                                ? {
                                      ...prev,
                                      fields: prev.fields.map((f, i) =>
                                          i === idx ? { ...f, config: { ...f.config, sticky } } : f,
                                      ),
                                  }
                                : prev,
                        )
                    }
                    compact
                    disabled={loading || saving || (!!loadError && !notetype)}
                    onStatus={(message, tone) => pushStatus(message, tone ?? "info")}
                    fieldTestIdPrefix="edit-field"
                    tagInputTestId="edit-tags"
                />

                {loading ? <div className="ed-loading-overlay">正在加载…</div> : null}

                <div className="ed-edit-footer">
                    <div className="ed-edit-footer__status" aria-live="polite">
                        {status && status.tone === "error" ? (
                            <span className={`ed-status ed-status--${status.tone}`} data-testid="edit-status">
                                {status.text}
                            </span>
                        ) : null}
                    </div>
                    <Button
                        className="ed-footer-btn"
                        icon={<CloseIcon size={12} />}
                        onClick={() => void saveAndClose()}
                        disabled={loading || saving}
                        data-testid="edit-close"
                    >
                        {saving ? "保存中…" : STR.close}
                    </Button>
                </div>

                <CardTypesDialog
                    open={cardTypesOpen}
                    notetypeId={noteMeta?.notetypeId ?? null}
                    onClose={() => setCardTypesOpen(false)}
                    onSaved={handleCardTypesSaved}
                    onHelp={handleHelp}
                />

                <FieldsManagerDialog
                    open={fieldsDialogOpen}
                    notetypeId={noteMeta?.notetypeId ?? null}
                    onClose={() => setFieldsDialogOpen(false)}
                    onSaved={handleFieldsSaved}
                    onHelp={handleHelp}
                />
            </div>
        </Dialog>
    );
}
