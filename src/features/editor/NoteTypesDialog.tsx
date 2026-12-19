import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./editor.css";
import { Button, CloseIcon, Dialog } from "@/ui";
import type { NotetypeData, NotetypeSummary, StockNotetypeKind } from "./data";
import {
    addNotetype,
    addNotetypeLegacy,
    cloneNotetype,
    errorMessage,
    getNotetype,
    getStockNotetypeLegacy,
    listNotetypes,
    removeNotetype,
    updateNotetype,
} from "./data";
import { FieldsManagerDialog } from "./FieldsEditor";
import { CardTypesDialog } from "./CardTypesDialog";
import {
    AddModelDialog,
    NoteTypeOptionsDialog,
    type AddModelChoice,
} from "./choosers";
import { ChoiceDialog, ConfirmDialog, PromptDialog } from "./EditorPopover";
import { STOCK_NOTE_TYPES as STOCK_CHOICES_FROM_HELPERS, STR } from "./helpers";

export interface NoteTypesDialogProps {
    open: boolean;
    onClose: () => void;
    initialNotetypeId?: number;
    onChanged?: (info: { notetypeId?: number; kind: "added" | "updated" | "removed" | "renamed" }) => void;
    onHelp?: () => void;
}

/** Stock note types in stdmodels order (labels are the localized stock names). */
export const STOCK_NOTE_TYPES = STOCK_CHOICES_FROM_HELPERS;

function uniqueNotetypeName(base: string, existing: string[]): string {
    const used = new Set(existing.map((n) => n.toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    let i = 2;
    while (used.has(`${base} ${i}`.toLowerCase())) i += 1;
    return `${base} ${i}`;
}

type PromptState =
    | { kind: "add"; title: string; value: string; choice: AddModelChoice }
    | { kind: "rename"; title: string; value: string; notetypeId: number }
    | null;

interface ConfirmState {
    title: string;
    message: string;
    notetypeId: number;
}

interface Banner {
    tone: "error" | "success" | "info";
    text: string;
}

/**
 * 笔记模板 — the desktop note types manager (models.py / models.ui):
 * 396x262 list of "name [N 条笔记]" plus a vertical button column
 * 关闭 / 添加 / 重命名 / 删除 / 字段 / 卡片 / 选项 / 帮助.
 * 字段 opens FieldsManagerDialog (567x438), 卡片 opens CardTypesDialog
 * (960x600), 选项 opens the LaTeX options dialog (374x344).
 */
export function NoteTypesDialog(props: NoteTypesDialogProps) {
    if (!props.open) return null;
    return <NoteTypesDialogInner {...props} />;
}

function NoteTypesDialogInner({ onClose, initialNotetypeId, onChanged, onHelp }: NoteTypesDialogProps) {
    const [summaries, setSummaries] = useState<NotetypeSummary[]>([]);
    const [selectedId, setSelectedId] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [banner, setBanner] = useState<Banner | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [prompt, setPrompt] = useState<PromptState>(null);
    const [promptBusy, setPromptBusy] = useState(false);
    const [confirm, setConfirm] = useState<ConfirmState | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [addOpen, setAddOpen] = useState(false);
    const [fieldsTarget, setFieldsTarget] = useState<number | null>(null);
    const [cardsTarget, setCardsTarget] = useState<number | null>(null);
    const [optionsTarget, setOptionsTarget] = useState<number | null>(null);

    const mountedRef = useRef(true);
    const selectedIdRef = useRef<number | null>(null);
    const initialRef = useRef(initialNotetypeId);
    const onChangedRef = useRef(onChanged);
    onChangedRef.current = onChanged;
    selectedIdRef.current = selectedId;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const loadList = useCallback(async (selectId?: number) => {
        setLoading(true);
        try {
            const items = await listNotetypes();
            if (!mountedRef.current) return;
            setSummaries(items);
            let target = selectId ?? selectedIdRef.current ?? initialRef.current ?? null;
            if (target == null || !items.some((item) => item.id === target)) target = items[0]?.id ?? null;
            setSelectedId(target);
            selectedIdRef.current = target;
        } catch (err) {
            if (mountedRef.current) setBanner({ tone: "error", text: errorMessage(err) });
        } finally {
            if (mountedRef.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadList(initialRef.current ?? undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const selectedSummary = summaries.find((s) => s.id === selectedId) ?? null;

    /* ---- Add flow (AddModel 285x269 → name prompt) ----------------------- */

    const openAdd = () => {
        setBanner(null);
        setAddOpen(true);
    };

    const handleAddChoice = (choice: AddModelChoice) => {
        setAddOpen(false);
        const suggested = uniqueNotetypeName(
            choice.defaultName,
            summaries.map((s) => s.name),
        );
        setPrompt({ kind: "add", title: STR.nameLabel, value: suggested, choice });
    };

    const handleRenamePrompt = () => {
        if (!selectedSummary) return;
        setBanner(null);
        setPrompt({ kind: "rename", title: STR.nameLabel, value: selectedSummary.name, notetypeId: selectedSummary.id });
    };

    const handlePromptConfirm = async (value: string) => {
        if (!prompt || promptBusy) return;
        const name = value.trim();
        if (!name) {
            setPrompt(null);
            return;
        }
        if (prompt.kind === "rename" && name === selectedSummary?.name) {
            setPrompt(null);
            return;
        }
        setPromptBusy(true);
        setBanner(null);
        try {
            if (prompt.kind === "add") {
                let newId = 0;
                let created = false;
                if (prompt.choice.kind) {
                    try {
                        const json = await getStockNotetypeLegacy(prompt.choice.kind);
                        json.name = name;
                        newId = await addNotetypeLegacy(json);
                        created = newId > 0;
                    } catch {
                        created = false;
                    }
                }
                if (!created && prompt.choice.cloneId != null) {
                    const source = await getNotetype(prompt.choice.cloneId);
                    const copy = cloneNotetype(source);
                    copy.id = 0;
                    copy.name = name;
                    copy.mtimeSecs = 0;
                    copy.usn = 0;
                    copy.config.latexSvg = source.config.latexSvg;
                    copy.config.originalId = undefined;
                    copy.fields = copy.fields.map((field) => {
                        const cfg = { ...field.config };
                        delete cfg.id;
                        delete cfg.tag;
                        return { ...field, origOrd: undefined, config: cfg };
                    });
                    copy.templates = copy.templates.map((template) => {
                        const cfg = { ...template.config };
                        delete cfg.id;
                        return { ...template, origOrd: undefined, mtimeSecs: 0, usn: 0, config: cfg };
                    });
                    newId = await addNotetype(copy);
                }
                if (!mountedRef.current) return;
                setPrompt(null);
                await loadList(newId);
                if (!mountedRef.current) return;
                onChangedRef.current?.({ notetypeId: newId, kind: "added" });
            } else {
                const fresh = await getNotetype(prompt.notetypeId);
                fresh.name = name;
                await updateNotetype(fresh);
                if (!mountedRef.current) return;
                setPrompt(null);
                await loadList(prompt.notetypeId);
                if (!mountedRef.current) return;
                onChangedRef.current?.({ notetypeId: prompt.notetypeId, kind: "renamed" });
            }
        } catch (err) {
            if (!mountedRef.current) return;
            setPrompt(null);
            setBanner({ tone: "error", text: errorMessage(err) });
        } finally {
            if (mountedRef.current) setPromptBusy(false);
        }
    };

    /* ---- Delete ---------------------------------------------------------- */

    const openDeleteConfirm = () => {
        if (!selectedSummary) return;
        if (summaries.length < 2) {
            setInfo(STR.noNoteTypes);
            return;
        }
        const message =
            selectedSummary.useCount > 0 ? STR.deleteNoteTypeConfirm : STR.deleteUnusedNoteTypeConfirm;
        setBanner(null);
        setConfirm({ title: "Anki", message, notetypeId: selectedSummary.id });
    };

    const handleDeleteConfirm = async () => {
        if (!confirm || confirmBusy) return;
        setConfirmBusy(true);
        setBanner(null);
        try {
            await removeNotetype(confirm.notetypeId);
            if (!mountedRef.current) return;
            setConfirm(null);
            onChangedRef.current?.({ kind: "removed" });
            const current = selectedIdRef.current;
            await loadList(current === confirm.notetypeId ? undefined : current ?? undefined);
        } catch (err) {
            if (!mountedRef.current) return;
            setBanner({ tone: "error", text: errorMessage(err) });
            setConfirm(null);
        } finally {
            if (mountedRef.current) setConfirmBusy(false);
        }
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

    const openChild = (kind: "fields" | "cards" | "options") => {
        if (!selectedSummary) return;
        setBanner(null);
        if (kind === "fields") setFieldsTarget(selectedSummary.id);
        else if (kind === "cards") setCardsTarget(selectedSummary.id);
        else setOptionsTarget(selectedSummary.id);
    };

    const buttons: Array<{ key: string; label: string; testId: string; onClick: () => void; icon?: boolean }> = [
        { key: "close", label: STR.close, testId: "nt-close", onClick: onClose, icon: true },
        { key: "add", label: STR.add, testId: "nt-add", onClick: openAdd },
        { key: "rename", label: STR.rename, testId: "nt-rename", onClick: handleRenamePrompt },
        { key: "delete", label: STR.delete, testId: "nt-delete", onClick: openDeleteConfirm },
        { key: "fields", label: STR.fields, testId: "nt-open-fields", onClick: () => openChild("fields") },
        { key: "cards", label: STR.cards, testId: "nt-open-cards", onClick: () => openChild("cards") },
        { key: "options", label: STR.options, testId: "nt-open-options", onClick: () => openChild("options") },
        { key: "help", label: STR.help, testId: "nt-help", onClick: handleHelp },
    ];

    const dialogTitle = selectedSummary ? STR.noteTypesTitle + " — " + selectedSummary.name : STR.noteTypesTitle;

    return (
        <>
            <Dialog
                open
                title={dialogTitle}
                onClose={onClose}
                width={396}
                height={262}
                className="ed-dialog ed-nt-dialog"
                bodyClassName="ed-nt-dialog__body"
                testId="note-types-dialog"
            >
                <div className="ed-nt-root" data-testid="note-types-window">
                    {banner ? (
                        <div
                            className={`ed-banner ed-banner--${banner.tone} ed-nt-banner`}
                            role={banner.tone === "error" ? "alert" : "status"}
                            data-testid="nt-banner"
                            data-tone={banner.tone}
                        >
                            <span>{banner.text}</span>
                            <button type="button" className="ed-banner__close" aria-label="关闭提示" onClick={() => setBanner(null)}>
                                ×
                            </button>
                        </div>
                    ) : null}
                    <div className="ed-nt-layout">
                        <div className="ed-nt-list" role="listbox" aria-label={STR.noteTypesTitle} data-testid="nt-list">
                            {loading && summaries.length === 0 ? (
                                <div className="ed-nt-list__empty">正在加载…</div>
                            ) : summaries.length === 0 ? (
                                <div className="ed-nt-list__empty">{STR.noNoteTypesList}</div>
                            ) : (
                                summaries.map((summary) => {
                                    const selected = summary.id === selectedId;
                                    return (
                                        <button
                                            key={summary.id}
                                            type="button"
                                            role="option"
                                            aria-selected={selected}
                                            className={`ed-nt-list__item${selected ? " is-selected" : ""}`}
                                            onClick={() => setSelectedId(summary.id)}
                                            onDoubleClick={() => {
                                                if (summary.id === selectedId) handleRenamePrompt();
                                            }}
                                            data-testid={`nt-item-${summary.id}`}
                                            data-notetype-name={summary.name}
                                        >
                                            {summary.name} [{STR.noteCount(summary.useCount)}]
                                        </button>
                                    );
                                })
                            )}
                        </div>
                        <div className="ed-nt-sidebar__actions">
                            {buttons.map((button) => (
                                <Button
                                    key={button.key}
                                    size="sm"
                                    icon={button.icon ? <CloseIcon size={10} className="ed-nt-close-icon" /> : undefined}
                                    onClick={button.onClick}
                                    disabled={loading || (!selectedSummary && button.key !== "close" && button.key !== "add" && button.key !== "help")}
                                    data-testid={button.testId}
                                >
                                    {button.label}
                                </Button>
                            ))}
                        </div>
                    </div>
                </div>
            </Dialog>

            {addOpen ? (
                <AddModelDialog
                    open
                    stockChoices={STOCK_NOTE_TYPES}
                    existing={summaries}
                    onConfirm={handleAddChoice}
                    onClose={() => setAddOpen(false)}
                    onHelp={handleHelp}
                />
            ) : null}

            {fieldsTarget != null ? (
                <FieldsManagerDialog
                    open
                    notetypeId={fieldsTarget}
                    editorTestIdPrefix="nt-field"
                    onClose={() => setFieldsTarget(null)}
                    onSaved={(nt) => {
                        onChangedRef.current?.({ notetypeId: nt.id, kind: "updated" });
                        void loadList(nt.id);
                    }}
                    onHelp={handleHelp}
                />
            ) : null}

            {cardsTarget != null ? (
                <CardTypesDialog
                    open
                    notetypeId={cardsTarget}
                    onClose={() => setCardsTarget(null)}
                    onSaved={(nt) => {
                        onChangedRef.current?.({ notetypeId: nt.id, kind: "updated" });
                        void loadList(nt.id);
                    }}
                    onRestored={() => {
                        setBanner({ tone: "success", text: STR.restoredToDefault });
                    }}
                    onHelp={handleHelp}
                />
            ) : null}

            {optionsTarget != null ? (
                <NoteTypeOptionsDialog
                    open
                    notetypeId={optionsTarget}
                    onClose={() => setOptionsTarget(null)}
                    onSaved={(id) => {
                        onChangedRef.current?.({ notetypeId: id, kind: "updated" });
                        void loadList(id);
                    }}
                    onHelp={handleHelp}
                />
            ) : null}

            <PromptDialog
                open={!!prompt}
                title={prompt?.title ?? ""}
                defaultValue={prompt?.value ?? ""}
                confirmLabel={STR.confirm}
                cancelLabel={STR.cancel}
                busy={promptBusy}
                inputTestId={prompt?.kind === "add" ? "nt-add-input" : "nt-rename-input"}
                onCancel={() => {
                    if (!promptBusy) setPrompt(null);
                }}
                onConfirm={(value) => void handlePromptConfirm(value)}
                testId="nt-prompt"
            />

            <ConfirmDialog
                open={!!confirm}
                title={confirm?.title ?? "Anki"}
                message={confirm?.message}
                confirmLabel={STR.delete}
                cancelLabel={STR.cancel}
                danger
                busy={confirmBusy}
                onCancel={() => {
                    if (!confirmBusy) setConfirm(null);
                }}
                onConfirm={() => void handleDeleteConfirm()}
                testId="nt-confirm-delete"
            />

            <ChoiceDialog
                open={!!info}
                title="Anki"
                message={info}
                buttons={[{ label: STR.confirm, value: "ok", variant: "primary", testId: "nt-info-ok" }]}
                onSelect={() => setInfo(null)}
                onCancel={() => setInfo(null)}
                testId="nt-info-dialog"
            />
        </>
    );
}
