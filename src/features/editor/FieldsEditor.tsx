import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, Checkbox, Dialog, Input, Radio, Select } from "@/ui";
import type { FieldConfigData, FieldData, NotetypeData } from "./data";
import { cloneNotetype, defaultFieldConfig, errorMessage, getNotetype, listNotetypes, updateNotetype } from "./data";
import {
    fieldReferenceInfo,
    fontOptions,
    makeNewField,
    moveFieldList,
    moveSortIndex,
    STR,
    uniqueFieldName,
    validateFields,
} from "./helpers";
import { ConfirmDialog, PromptDialog } from "./EditorPopover";
import { CancelXIcon, HelpLifebuoyIcon, SaveFloppyIcon } from "./icons";

export interface FieldsEditorProps {
    notetype: NotetypeData;
    onChange: (next: NotetypeData) => void;
    disabled?: boolean;
    testIdPrefix?: string;
    /** Number of notes using this note type (shown in the delete confirmation). */
    useCount?: number;
}

type Notice = { tone: "error" | "success" | "info"; text: string };

type PromptState = {
    kind: "add" | "rename" | "reposition";
    title: string;
    label: string;
    value: string;
    error?: string | null;
};

function clampSortIndex(idx: number, count: number): number {
    if (count <= 0) return 0;
    return Math.min(Math.max(0, idx), count - 1);
}

/**
 * Desktop-style fields editor (mirrors aqt/fields.py + forms/fields.ui):
 * field list + 添加/删除/重命名/重排位置 buttons, and the per-field options
 * grid (描述, 编辑界面字体 + 大小, 选项). Extra operations required by the
 * product (复制字段 / 还原字段默认设置) live in the field list's context menu so
 * the visible layout stays identical to the original dialog.
 */
export function FieldsEditor({ notetype, onChange, disabled = false, testIdPrefix = "nt-field", useCount }: FieldsEditorProps) {
    const fields = notetype.fields;
    const [selected, setSelected] = useState(0);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [prompt, setPrompt] = useState<PromptState | null>(null);
    const [deleteIndex, setDeleteIndex] = useState<number | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    const descId = useId();
    const prevNotetypeIdRef = useRef(notetype.id);
    const menuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (prevNotetypeIdRef.current !== notetype.id) {
            prevNotetypeIdRef.current = notetype.id;
            setSelected(0);
            setNotice(null);
            setPrompt(null);
            setDeleteIndex(null);
            setContextMenu(null);
        }
    }, [notetype.id]);

    useEffect(() => {
        setSelected((prev) => (prev > fields.length - 1 ? Math.max(0, fields.length - 1) : prev));
    }, [fields.length]);

    useEffect(() => {
        if (!contextMenu) return;
        const close = (e: MouseEvent) => {
            if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
            setContextMenu(null);
        };
        window.addEventListener("mousedown", close, true);
        window.addEventListener("keydown", (e) => {
            if (e.key === "Escape") setContextMenu(null);
        });
        return () => {
            window.removeEventListener("mousedown", close, true);
        };
    }, [contextMenu]);

    const selectedIndex = clampSortIndex(selected, fields.length);
    const field: FieldData | undefined = fields[selectedIndex];
    const config: FieldConfigData | undefined = field?.config;
    const sortIdx = clampSortIndex(notetype.config.sortFieldIdx, fields.length);

    const setFields = (nextFields: FieldData[], nextSortIdx: number = notetype.config.sortFieldIdx) => {
        onChange({
            ...notetype,
            fields: nextFields,
            config: { ...notetype.config, sortFieldIdx: clampSortIndex(nextSortIdx, nextFields.length) },
        });
    };

    const updateField = (idx: number, patch: Partial<Omit<FieldData, "config">> & { config?: Partial<FieldConfigData> }) => {
        const next = fields.map((item, i) => {
            if (i !== idx) return item;
            return {
                ...item,
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                config: patch.config ? { ...item.config, ...patch.config } : item.config,
            };
        });
        setFields(next);
    };

    const setConfig = (patch: Partial<FieldConfigData>) => {
        if (!field) return;
        updateField(selectedIndex, { config: patch });
        setNotice(null);
    };

    /** Mirrors fields.py _uniqueName: quotes are stripped, empty/no-op returns null. */
    const validateName = (raw: string, ignoreIndex?: number): { name?: string; error?: string } => {
        const name = raw.replace(/"/g, "").trim();
        if (!name) return {};
        if (/^[#^/]/.test(name)) return { error: STR.fieldNameFirstLetter };
        if (/[:{}]/.test(name)) return { error: STR.fieldNameInvalid };
        if (fields.some((item, i) => i !== ignoreIndex && item.name.trim().toLowerCase() === name.toLowerCase())) {
            return { error: STR.fieldNameUsed };
        }
        return { name };
    };

    /* ---- Prompt-driven operations --------------------------------------- */

    const openAdd = () => {
        setNotice(null);
        setContextMenu(null);
        setPrompt({
            kind: "add",
            title: STR.fieldNameLabel.replace(/：$/, ""),
            label: STR.fieldNameLabel,
            value: "",
            error: null,
        });
    };

    const openRename = () => {
        if (!field) return;
        setNotice(null);
        setContextMenu(null);
        setPrompt({ kind: "rename", title: STR.fieldNewNameLabel.replace(/：$/, ""), label: STR.fieldNewNameLabel, value: field.name, error: null });
    };

    const openReposition = () => {
        if (!field) return;
        setNotice(null);
        setContextMenu(null);
        setPrompt({
            kind: "reposition",
            title: STR.fieldReposition,
            label: STR.fieldNewPosition(fields.length),
            value: String(selectedIndex + 1),
            error: null,
        });
    };

    const handlePromptConfirm = (value: string) => {
        if (!prompt) return;
        if (prompt.kind === "add") {
            const check = validateName(value);
            if (check.error) {
                setPrompt({ ...prompt, error: check.error });
                return;
            }
            if (!check.name) {
                setPrompt(null);
                return;
            }
            const next = [...fields, makeNewField(check.name)];
            setFields(next);
            setSelected(next.length - 1);
            setPrompt(null);
            setNotice(null);
            return;
        }
        if (prompt.kind === "rename") {
            if (!field) {
                setPrompt(null);
                return;
            }
            const oldName = field.name;
            const check = validateName(value, selectedIndex);
            if (check.error) {
                setPrompt({ ...prompt, error: check.error });
                return;
            }
            if (!check.name || check.name.toLowerCase() === oldName.toLowerCase()) {
                setPrompt(null);
                return;
            }
            const oldRefs = fieldReferenceInfo(notetype, oldName);
            setFields(fields.map((item, i) => (i === selectedIndex ? { ...item, name: check.name! } : item)));
            setPrompt(null);
            setNotice(
                oldRefs.length > 0
                    ? { tone: "info", text: `已重命名字段「${oldName}」为「${check.name}」；保存后内容模板中的引用将自动更新。` }
                    : null,
            );
            return;
        }
        // reposition: invalid input silently closes, like fields.py onPosition
        const target = Number(value.trim());
        setPrompt(null);
        if (!Number.isInteger(target) || target < 1 || target > fields.length) return;
        const to = target - 1;
        if (to !== selectedIndex) {
            const next = moveFieldList(fields, selectedIndex, to);
            const nextSort = moveSortIndex(notetype.config.sortFieldIdx, selectedIndex, to);
            setFields(next, nextSort);
            setSelected(to);
        }
        setNotice(null);
    };

    /* ---- Direct operations ---------------------------------------------- */

    const duplicateField = () => {
        setContextMenu(null);
        if (!field) return;
        const names = fields.map((f) => f.name);
        const name = uniqueFieldName(`${field.name} 副本`, names);
        const cfg: FieldConfigData = { ...field.config };
        delete cfg.id;
        delete cfg.tag;
        const copy: FieldData = { name, config: cfg };
        const insertAt = selectedIndex + 1;
        const next = [...fields.slice(0, insertAt), copy, ...fields.slice(insertAt)];
        let nextSort = notetype.config.sortFieldIdx;
        if (nextSort >= insertAt) nextSort += 1;
        setFields(next, nextSort);
        setSelected(insertAt);
        setNotice({ tone: "info", text: STR.fieldDuplicated(name) });
    };

    const restoreField = () => {
        setContextMenu(null);
        if (!field) return;
        const next = fields.map((item, i) => (i === selectedIndex ? { ...item, config: defaultFieldConfig() } : item));
        setFields(next);
        setNotice({ tone: "info", text: STR.fieldRestored });
    };

    const requestDelete = () => {
        if (!field) return;
        setContextMenu(null);
        if (fields.length < 2) {
            setNotice({ tone: "error", text: STR.atLeastOneField });
            return;
        }
        if (field.config.preventDeletion) {
            setNotice({ tone: "error", text: STR.fieldRequired });
            return;
        }
        setNotice(null);
        setDeleteIndex(selectedIndex);
    };

    const confirmDelete = () => {
        if (deleteIndex == null) return;
        const idx = deleteIndex;
        setDeleteIndex(null);
        if (fields.length < 2) {
            setNotice({ tone: "error", text: STR.atLeastOneField });
            return;
        }
        const next = fields.filter((_, i) => i !== idx);
        let nextSort = notetype.config.sortFieldIdx;
        if (nextSort === idx) nextSort = 0;
        else if (nextSort > idx) nextSort -= 1;
        nextSort = clampSortIndex(nextSort, next.length);
        setFields(next, nextSort);
        setSelected(0);
        setNotice(null);
    };

    /* ---- Delete confirmation text (original: 删除 N 条笔记的字段？) ------- */

    let deleteMessage = "";
    if (deleteIndex != null && fields[deleteIndex]) {
        const target = fields[deleteIndex];
        const lines = [] as string[];
        if (useCount != null) lines.push(STR.noteCountForDelete(useCount));
        else lines.push(STR.fieldDeleteConfirm(target.name));
        const refs = fieldReferenceInfo(notetype, target.name);
        if (refs.length > 0) lines.push(STR.fieldDeleteRefs(refs));
        deleteMessage = lines.join("\n");
    }

    const currentFont = config ? config.fontName || "Arial" : "Arial";
    const currentSize = config ? config.fontSize || 20 : 20;
    const promptInputTestId =
        prompt?.kind === "add"
            ? `${testIdPrefix}-add-input`
            : prompt?.kind === "rename"
              ? `${testIdPrefix}-rename-input`
              : `${testIdPrefix}-reposition-input`;

    return (
        <div className="ed-fields-editor" data-testid={`${testIdPrefix}-editor`}>
            {notice ? (
                <div
                    className={`ed-banner ed-banner--${notice.tone}`}
                    role={notice.tone === "error" ? "alert" : "status"}
                    data-testid={`${testIdPrefix}-notice`}
                    data-tone={notice.tone}
                >
                    <span>{notice.text}</span>
                </div>
            ) : null}

            <div className="ed-fields-editor__top">
                <div
                    className="ed-fields-editor__list"
                    role="listbox"
                    aria-label={STR.fields}
                    tabIndex={0}
                    data-testid={`${testIdPrefix}-list`}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY });
                    }}
                >
                    {fields.map((item, idx) => {
                        const active = idx === selectedIndex;
                        return (
                            <button
                                key={idx}
                                type="button"
                                role="option"
                                aria-selected={active}
                                className={`ed-flist__item${active ? " is-selected" : ""}`}
                                onClick={() => {
                                    setSelected(idx);
                                    setNotice(null);
                                    setContextMenu(null);
                                }}
                                onDoubleClick={openRename}
                                data-testid={`${testIdPrefix}-${idx}`}
                            >
                                {idx + 1}: {item.name}
                            </button>
                        );
                    })}
                </div>
                <div className="ed-fields-editor__actions">
                    <Button size="sm" onClick={openAdd} disabled={disabled} data-testid={`${testIdPrefix}-add`}>
                        {STR.add}
                    </Button>
                    <Button size="sm" onClick={requestDelete} disabled={disabled || !field} data-testid={`${testIdPrefix}-remove`}>
                        {STR.delete}
                    </Button>
                    <Button size="sm" onClick={openRename} disabled={disabled || !field} data-testid={`${testIdPrefix}-rename`}>
                        {STR.rename}
                    </Button>
                    <Button
                        size="sm"
                        onClick={openReposition}
                        disabled={disabled || !field}
                        data-testid={`${testIdPrefix}-reposition`}
                    >
                        {STR.fieldReposition}
                    </Button>
                </div>
            </div>

            {field && config ? (
                <div className="ed-field-form" data-testid={`${testIdPrefix}-form`}>
                    <div className="ed-field-form__row">
                        <label className="ed-field-form__label" htmlFor={descId}>
                            {STR.fieldDescription}
                        </label>
                        <Input
                            id={descId}
                            value={config.description}
                            placeholder={STR.fieldDescriptionPlaceholder}
                            disabled={disabled}
                            onChange={(e) => setConfig({ description: e.target.value })}
                            data-testid={`${testIdPrefix}-description`}
                        />
                    </div>
                    <div className="ed-field-form__row">
                        <span className="ed-field-form__label">{STR.fieldEditingFont}</span>
                        <div className="ed-field-form__inline">
                            <Select
                                selectSize="sm"
                                value={currentFont}
                                options={fontOptions(currentFont)}
                                disabled={disabled}
                                aria-label={STR.fieldEditingFont}
                                data-testid={`${testIdPrefix}-font`}
                                onChange={(e) => setConfig({ fontName: e.target.value })}
                            />
                            <Input
                                type="number"
                                inputSize="sm"
                                min={5}
                                max={300}
                                value={currentSize}
                                disabled={disabled}
                                aria-label={STR.fieldSize.replace(/：$/, "")}
                                data-testid={`${testIdPrefix}-fontsize`}
                                onChange={(e) => {
                                    if (e.target.value === "") return;
                                    const n = Number(e.target.value);
                                    if (Number.isFinite(n)) setConfig({ fontSize: Math.max(1, Math.round(n)) });
                                }}
                                onBlur={(e) => {
                                    const n = Number(e.target.value);
                                    const clamped = Number.isFinite(n) && e.target.value !== "" ? Math.min(300, Math.max(5, Math.round(n))) : 20;
                                    if (clamped !== config.fontSize) setConfig({ fontSize: clamped });
                                }}
                            />
                        </div>
                    </div>
                    <div className="ed-field-form__row ed-field-form__row--top">
                        <span className="ed-field-form__label">{STR.fieldOptions}</span>
                        <div className="ed-field-form__options">
                            <Radio
                                name={`${testIdPrefix}-sort-field`}
                                label={STR.fieldSortBy}
                                checked={sortIdx === selectedIndex}
                                disabled={disabled}
                                onChange={() => {
                                    setFields(fields, selectedIndex);
                                    setNotice(null);
                                }}
                                data-testid={`${testIdPrefix}-sort`}
                            />
                            <Checkbox
                                label={STR.fieldRtl}
                                checked={config.rtl}
                                disabled={disabled}
                                onChange={(e) => setConfig({ rtl: e.target.checked })}
                                data-testid={`${testIdPrefix}-rtl`}
                            />
                            <Checkbox
                                label={STR.fieldHtmlByDefault}
                                checked={config.plainText}
                                disabled={disabled}
                                onChange={(e) => setConfig({ plainText: e.target.checked })}
                                data-testid={`${testIdPrefix}-html`}
                            />
                            <Checkbox
                                label={STR.fieldCollapseByDefault}
                                checked={config.collapsed}
                                disabled={disabled}
                                onChange={(e) => setConfig({ collapsed: e.target.checked })}
                                data-testid={`${testIdPrefix}-collapsed`}
                            />
                            <Checkbox
                                label={STR.fieldExcludeFromSearch}
                                checked={config.excludeFromSearch}
                                disabled={disabled}
                                onChange={(e) => setConfig({ excludeFromSearch: e.target.checked })}
                                data-testid={`${testIdPrefix}-exclude`}
                            />
                            {config.preventDeletion ? (
                                <div className="ed-field-form__hint" data-testid={`${testIdPrefix}-required`}>
                                    {STR.fieldRequired}
                                </div>
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}

            {contextMenu ? (
                <div
                    ref={menuRef}
                    className="ed-popover ed-context-menu"
                    style={{ left: contextMenu.x, top: contextMenu.y }}
                    role="menu"
                    data-testid={`${testIdPrefix}-context-menu`}
                >
                    <div className="ed-menu" role="menu">
                        <button
                            type="button"
                            role="menuitem"
                            className="ed-menu__item"
                            onClick={duplicateField}
                            data-testid={`${testIdPrefix}-duplicate`}
                        >
                            <span className="ed-menu__check" />
                            <span>{STR.fieldCopyMenu}</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="ed-menu__item"
                            onClick={restoreField}
                            data-testid={`${testIdPrefix}-restore`}
                        >
                            <span className="ed-menu__check" />
                            <span>{STR.fieldRestoreMenu}</span>
                        </button>
                    </div>
                </div>
            ) : null}

            <PromptDialog
                open={!!prompt}
                title={prompt?.title ?? ""}
                label={prompt?.label}
                defaultValue={prompt?.value ?? ""}
                error={prompt?.error ?? null}
                confirmLabel={STR.confirm}
                cancelLabel={STR.cancel}
                inputTestId={promptInputTestId}
                onValueChange={() => {
                    if (prompt?.error) setPrompt((prev) => (prev ? { ...prev, error: null } : prev));
                }}
                onCancel={() => setPrompt(null)}
                onConfirm={handlePromptConfirm}
                testId={`${testIdPrefix}-prompt`}
            />

            <ConfirmDialog
                open={deleteIndex !== null}
                title={STR.delete}
                message={<span style={{ whiteSpace: "pre-line" }}>{deleteMessage}</span>}
                confirmLabel={STR.delete}
                cancelLabel={STR.cancel}
                danger
                onCancel={() => setDeleteIndex(null)}
                onConfirm={confirmDelete}
                testId={`${testIdPrefix}-confirm-delete`}
            />
        </div>
    );
}

/* ==========================================================================
 * 字段 dialog (opened from the editor's 字段… button / note types manager)
 * Original: forms/fields.ui — 567x438, footer 帮助 | 取消 | 保存, save closes.
 * ========================================================================== */

export interface FieldsManagerDialogProps {
    open: boolean;
    notetypeId: number | null;
    onClose: () => void;
    /** Called after successfully saving the note type (dialog then closes). */
    onSaved?: (notetype: NotetypeData) => void;
    onHelp?: () => void;
    /** Retained for API compatibility (the original fields dialog has no manage button). */
    onManage?: () => void;
    /** test id prefix for the inner FieldsEditor (defaults to "fields-dialog-field"). */
    editorTestIdPrefix?: string;
}

export function FieldsManagerDialog(props: FieldsManagerDialogProps) {
    if (!props.open || props.notetypeId == null) return null;
    return <FieldsManagerDialogInner {...props} notetypeId={props.notetypeId} />;
}

function FieldsManagerDialogInner({
    notetypeId,
    onClose,
    onSaved,
    onHelp,
    editorTestIdPrefix = "fields-dialog-field",
}: FieldsManagerDialogProps & { notetypeId: number }) {
    const [draft, setDraft] = useState<NotetypeData | null>(null);
    const [originalName, setOriginalName] = useState("");
    const [useCount, setUseCount] = useState<number | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [discardOpen, setDiscardOpen] = useState(false);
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
        setError(null);
        try {
            const [nt, summaries] = await Promise.all([getNotetype(notetypeId), listNotetypes().catch(() => [])]);
            if (seq !== seqRef.current || !mountedRef.current) return;
            setDraft(nt);
            setOriginalName(nt.name);
            setUseCount(summaries.find((s) => s.id === notetypeId)?.useCount);
            setDirty(false);
        } catch (err) {
            if (seq !== seqRef.current || !mountedRef.current) return;
            setError(errorMessage(err));
        } finally {
            if (seq === seqRef.current && mountedRef.current) setLoading(false);
        }
    }, [notetypeId]);

    useEffect(() => {
        void load();
    }, [load]);

    const handleSave = async () => {
        if (!draft || saving) return;
        const check = validateFields(draft.fields);
        if (!check.ok) {
            setError(check.error ?? STR.fieldSettingsInvalid);
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const next = cloneNotetype(draft);
            next.fields = next.fields.map((field) => ({ ...field, name: field.name.trim() }));
            next.config.sortFieldIdx = clampSortIndex(next.config.sortFieldIdx, next.fields.length);
            await updateNotetype(next);
            if (!mountedRef.current) return;
            const reloaded = await getNotetype(notetypeId);
            if (!mountedRef.current) return;
            onSaved?.(reloaded);
            onClose();
        } catch (err) {
            if (mountedRef.current) setError(errorMessage(err));
        } finally {
            if (mountedRef.current) setSaving(false);
        }
    };

    const requestClose = () => {
        if (saving) return;
        if (dirty) setDiscardOpen(true);
        else onClose();
    };

    return (
        <Dialog
            open
            title={STR.fieldsFor(originalName || draft?.name || "笔记模板")}
            onClose={requestClose}
            width={567}
            height={438}
            className="ed-dialog ed-fields-dialog"
            bodyClassName="ed-fields-dialog__body"
            testId="fields-dialog"
            footer={
                <>
                    <Button
                        onClick={onHelp}
                        style={{ marginRight: "auto" }}
                        icon={<HelpLifebuoyIcon size={14} />}
                        data-testid="fields-help"
                    >
                        {STR.help}
                    </Button>
                    <Button
                        onClick={requestClose}
                        disabled={saving}
                        icon={<CancelXIcon size={12} />}
                        data-testid="fields-cancel"
                    >
                        {STR.cancel}
                    </Button>
                    <Button
                        onClick={() => void handleSave()}
                        disabled={saving || loading || !draft}
                        variant="primary"
                        icon={<SaveFloppyIcon size={14} />}
                        data-testid="fields-save"
                    >
                        {saving ? "保存中…" : STR.save}
                    </Button>
                </>
            }
        >
            <div className="ed-fields-root" data-testid="fields-root">
                {error ? (
                    <div className="ed-banner ed-banner--error" role="alert" data-testid="fields-error">
                        {error}
                    </div>
                ) : null}
                {loading || !draft ? (
                    <div className="ed-loading">正在加载…</div>
                ) : (
                    <FieldsEditor
                        notetype={draft}
                        useCount={useCount}
                        onChange={(next) => {
                            setDraft(next);
                            setDirty(true);
                            setError(null);
                        }}
                        disabled={saving}
                        testIdPrefix={editorTestIdPrefix}
                    />
                )}
                <ConfirmDialog
                    open={discardOpen}
                    title={STR.discardChangesTitle}
                    message=""
                    confirmLabel={STR.discard}
                    cancelLabel={STR.cancel}
                    danger
                    onCancel={() => setDiscardOpen(false)}
                    onConfirm={() => {
                        setDiscardOpen(false);
                        onClose();
                    }}
                    testId="fields-discard-confirm"
                />
            </div>
        </Dialog>
    );
}
