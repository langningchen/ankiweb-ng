import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Dialog, Input, Select, Textarea } from "@/ui";
import type { DeckChoice, NotetypeSummary, StockNotetypeKind } from "./data";
import {
    errorMessage,
    getNotetype,
    listDecks,
    listNotetypes,
    getOrCreateDeckIdByName,
    updateNotetype,
} from "./data";
import { cloneNotetype } from "./data";
import { PromptDialog } from "./EditorPopover";
import { STR, validateNotetype } from "./helpers";

/* ==========================================================================
 * Generic 400x300 chooser (Qt StudyDeck / NotetypeChooser lookalike):
 * 筛选： input + list + 帮助 | extra | 取消 | 选择
 * ========================================================================== */

export interface ChooserItem {
    id: number;
    label: string;
}

interface ChooserDialogProps {
    open: boolean;
    title: string;
    items: ChooserItem[];
    currentId?: number | null;
    onChoose: (id: number) => void;
    onClose: () => void;
    onHelp?: () => void;
    /** Extra action button before 取消 (e.g. 管理… / 添加). */
    extraLabel?: string;
    onExtra?: () => void;
    extraTestId?: string;
    testIdPrefix: string;
    className?: string;
}

function ChooserDialog({
    open,
    title,
    items,
    currentId,
    onChoose,
    onClose,
    onHelp,
    extraLabel,
    onExtra,
    extraTestId,
    testIdPrefix,
    className,
}: ChooserDialogProps) {
    const [filter, setFilter] = useState("");
    const [highlight, setHighlight] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const filtered = useMemo(() => {
        const q = filter.trim().toLowerCase();
        if (!q) return items;
        return items.filter((item) => item.label.toLowerCase().includes(q));
    }, [items, filter]);

    useEffect(() => {
        if (!open) return;
        setFilter("");
        const idx = Math.max(0, items.findIndex((item) => item.id === currentId));
        setHighlight(idx);
        const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useEffect(() => {
        setHighlight((prev) => Math.min(Math.max(0, prev), Math.max(0, filtered.length - 1)));
    }, [filtered.length]);

    useEffect(() => {
        if (!open) return;
        const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`);
        row?.scrollIntoView({ block: "nearest" });
    }, [highlight, open]);

    if (!open) return null;

    const chooseHighlighted = () => {
        const item = filtered[highlight];
        if (item) onChoose(item.id);
    };

    return (
        <Dialog
            open
            title={title}
            onClose={onClose}
            width={400}
            height={300}
            className={`ed-dialog ed-chooser-dialog${className ? " " + className : ""}`}
            bodyClassName="ed-chooser-dialog__body"
            testId={`${testIdPrefix}-dialog`}
        >
            <div className="ed-chooser" data-testid={`${testIdPrefix}`}>
                <div className="ed-chooser__filter">
                    <label htmlFor={`${testIdPrefix}-filter`}>{STR.filterLabel}</label>
                    <Input
                        id={`${testIdPrefix}-filter`}
                        ref={inputRef}
                        inputSize="sm"
                        value={filter}
                        onChange={(e) => {
                            setFilter(e.target.value);
                            setHighlight(0);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                chooseHighlighted();
                            } else if (e.key === "ArrowDown") {
                                e.preventDefault();
                                setHighlight((v) => Math.min(filtered.length - 1, v + 1));
                            } else if (e.key === "ArrowUp") {
                                e.preventDefault();
                                setHighlight((v) => Math.max(0, v - 1));
                            }
                        }}
                        data-testid={`${testIdPrefix}-filter`}
                    />
                </div>
                <div className="ed-chooser__list" role="listbox" aria-label={title} ref={listRef} data-testid={`${testIdPrefix}-list`}>
                    {filtered.length === 0 ? (
                        <div className="ed-chooser__empty">{STR.noNotetypesAvailable}</div>
                    ) : (
                        filtered.map((item, index) => (
                            <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={index === highlight}
                                data-index={index}
                                className={`ed-chooser__item${index === highlight ? " is-selected" : ""}`}
                                onMouseEnter={() => setHighlight(index)}
                                onClick={() => onChoose(item.id)}
                                data-testid={`${testIdPrefix}-item-${item.id}`}
                            >
                                {item.label}
                            </button>
                        ))
                    )}
                </div>
                <div className="ed-chooser__footer">
                    <Button
                        size="sm"
                        onClick={onHelp}
                        style={{ marginRight: "auto" }}
                        data-testid={`${testIdPrefix}-help`}
                    >
                        {STR.help}
                    </Button>
                    {extraLabel && onExtra ? (
                        <Button size="sm" onClick={onExtra} data-testid={extraTestId ?? `${testIdPrefix}-extra`}>
                            {extraLabel}
                        </Button>
                    ) : null}
                    <Button size="sm" onClick={onClose} data-testid={`${testIdPrefix}-cancel`}>
                        {STR.cancel}
                    </Button>
                    <Button size="sm" onClick={chooseHighlighted} data-testid={`${testIdPrefix}-ok`}>
                        {STR.choose}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}

/* ---- Note type chooser (Add window 模板 selector) ------------------------ */

export interface NoteTypeChooserDialogProps {
    open: boolean;
    currentId: number | null;
    onChoose: (id: number) => void;
    onClose: () => void;
    /** 管理… opens the note types manager. */
    onManage?: (notetypeId?: number) => void;
    onHelp?: () => void;
}

export function NoteTypeChooserDialog({ open, currentId, onChoose, onClose, onManage, onHelp }: NoteTypeChooserDialogProps) {
    const [items, setItems] = useState<ChooserItem[]>([]);
    useEffect(() => {
        if (!open) return;
        let alive = true;
        void listNotetypes()
            .then((list: NotetypeSummary[]) => {
                if (alive) setItems(list.map((nt) => ({ id: nt.id, label: nt.name })));
            })
            .catch(() => {
                if (alive) setItems([]);
            });
        return () => {
            alive = false;
        };
    }, [open]);
    return (
        <ChooserDialog
            open={open}
            title={STR.chooseNotetype}
            items={items}
            currentId={currentId}
            onChoose={onChoose}
            onClose={onClose}
            onHelp={onHelp}
            extraLabel={onManage ? STR.manageDots : undefined}
            onExtra={onManage ? () => onManage(currentId ?? undefined) : undefined}
            extraTestId="notetype-chooser-manage"
            testIdPrefix="notetype-chooser"
        />
    );
}

/* ---- Deck chooser (Add window 牌组 selector) ----------------------------- */

export interface DeckChooserDialogProps {
    open: boolean;
    currentId: number | null;
    onChoose: (id: number) => void;
    onClose: () => void;
    onHelp?: () => void;
}

export function DeckChooserDialog({ open, currentId, onChoose, onClose, onHelp }: DeckChooserDialogProps) {
    const [decks, setDecks] = useState<DeckChoice[]>([]);
    const [addOpen, setAddOpen] = useState(false);
    const [addBusy, setAddBusy] = useState(false);
    const [addError, setAddError] = useState<string | null>(null);
    const reload = useCallback(async () => {
        try {
            setDecks(await listDecks());
        } catch {
            setDecks([]);
        }
    }, []);
    useEffect(() => {
        if (!open) return;
        setAddOpen(false);
        setAddError(null);
        void reload();
    }, [open, reload]);
    const items: ChooserItem[] = decks.map((deck) => ({ id: deck.id, label: deck.fullName }));
    const confirmAdd = async (value: string) => {
        const name = value.trim();
        if (!name) {
            setAddOpen(false);
            return;
        }
        setAddBusy(true);
        setAddError(null);
        try {
            const id = await getOrCreateDeckIdByName(name);
            if (id > 0) {
                await reload();
                setAddOpen(false);
                onChoose(id);
            } else {
                setAddError("无法创建牌组。");
            }
        } catch (err) {
            setAddError(errorMessage(err));
        } finally {
            setAddBusy(false);
        }
    };
    return (
        <>
            <ChooserDialog
                open={open}
                title={STR.chooseDeck}
                items={items}
                currentId={currentId}
                onChoose={onChoose}
                onClose={onClose}
                onHelp={onHelp}
                extraLabel={STR.add}
                onExtra={() => setAddOpen(true)}
                extraTestId="deck-chooser-add"
                testIdPrefix="deck-chooser"
            />
            <PromptDialog
                open={open && addOpen}
                title={STR.add}
                label={STR.nameLabel}
                defaultValue=""
                error={addError}
                busy={addBusy}
                inputTestId="deck-chooser-add-input"
                onValueChange={() => setAddError(null)}
                onCancel={() => {
                    if (!addBusy) setAddOpen(false);
                }}
                onConfirm={(value) => void confirmAdd(value)}
                testId="deck-chooser-add-prompt"
            />
        </>
    );
}

/* ==========================================================================
 * 添加笔记模板 (AddModel): 285x269, list of stock "添加：X" + clones "复制：X"
 * ========================================================================== */

export interface AddModelChoice {
    kind?: StockNotetypeKind;
    cloneId?: number;
    defaultName: string;
}

export interface AddModelDialogProps {
    open: boolean;
    stockChoices: Array<{ kind: StockNotetypeKind; name: string }>;
    existing: NotetypeSummary[];
    onConfirm: (choice: AddModelChoice) => void;
    onClose: () => void;
    onHelp?: () => void;
}

export function AddModelDialog({ open, stockChoices, existing, onConfirm, onClose, onHelp }: AddModelDialogProps) {
    const items = useMemo(() => {
        const out: Array<{ key: string; label: string; choice: AddModelChoice }> = [];
        for (const choice of stockChoices) {
            out.push({
                key: `stock-${choice.kind}`,
                label: STR.addModelStock(choice.name),
                choice: { kind: choice.kind, defaultName: choice.name },
            });
        }
        const clones = [...existing].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
        for (const nt of clones) {
            out.push({
                key: `clone-${nt.id}`,
                label: STR.addModelClone(nt.name),
                choice: { cloneId: nt.id, defaultName: nt.name },
            });
        }
        return out;
    }, [stockChoices, existing]);
    const [selected, setSelected] = useState(0);
    useEffect(() => {
        if (open) setSelected(0);
    }, [open]);
    const listRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
        row?.scrollIntoView({ block: "nearest" });
    }, [selected, open]);
    if (!open) return null;
    const confirm = () => {
        const item = items[selected];
        if (item) onConfirm(item.choice);
    };
    return (
        <Dialog
            open
            title={STR.addNoteType}
            onClose={onClose}
            width={285}
            height={269}
            className="ed-dialog ed-addmodel-dialog"
            bodyClassName="ed-addmodel-dialog__body"
            testId="add-model-dialog"
        >
            <div className="ed-addmodel" data-testid="add-model">
                <div
                    className="ed-addmodel__list"
                    role="listbox"
                    aria-label={STR.addNoteType}
                    tabIndex={0}
                    ref={listRef}
                    data-testid="add-model-list"
                    onKeyDown={(e) => {
                        if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setSelected((v) => Math.min(items.length - 1, v + 1));
                        } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setSelected((v) => Math.max(0, v - 1));
                        } else if (e.key === "Enter") {
                            e.preventDefault();
                            confirm();
                        }
                    }}
                >
                    {items.map((item, index) => (
                        <button
                            key={item.key}
                            type="button"
                            role="option"
                            aria-selected={index === selected}
                            data-index={index}
                            className={`ed-flist__item${index === selected ? " is-selected" : ""}`}
                            onClick={() => setSelected(index)}
                            onDoubleClick={confirm}
                            data-testid={`add-model-item-${index}`}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
                <div className="ed-addmodel__footer">
                    <Button size="sm" onClick={onHelp} style={{ marginRight: "auto" }} data-testid="add-model-help">
                        {STR.help}
                    </Button>
                    <Button size="sm" onClick={onClose} data-testid="add-model-cancel">
                        {STR.cancel}
                    </Button>
                    <Button size="sm" variant="primary" onClick={confirm} data-testid="add-model-ok">
                        {STR.confirm}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}

/* ---- Stock kind picker (restore to default when original kind is unknown) -- */

export interface SelectStockKindDialogProps {
    open: boolean;
    stockChoices: Array<{ kind: StockNotetypeKind; name: string }>;
    onConfirm: (kind: StockNotetypeKind) => void;
    onClose: () => void;
}

export function SelectStockKindDialog({ open, stockChoices, onConfirm, onClose }: SelectStockKindDialogProps) {
    const [selected, setSelected] = useState(0);
    useEffect(() => {
        if (open) setSelected(0);
    }, [open]);
    if (!open) return null;
    return (
        <Dialog
            open
            title="Anki"
            onClose={onClose}
            width={285}
            height={269}
            className="ed-dialog ed-addmodel-dialog"
            bodyClassName="ed-addmodel-dialog__body"
            testId="select-stock-kind-dialog"
        >
            <div className="ed-addmodel">
                <div className="ed-addmodel__list" role="listbox" aria-label={STR.restoreDefault} data-testid="select-stock-kind-list">
                    {stockChoices.map((choice, index) => (
                        <button
                            key={choice.kind}
                            type="button"
                            role="option"
                            aria-selected={index === selected}
                            className={`ed-flist__item${index === selected ? " is-selected" : ""}`}
                            onClick={() => setSelected(index)}
                            onDoubleClick={() => onConfirm(choice.kind)}
                            data-testid={`select-stock-kind-${choice.kind}`}
                        >
                            {choice.name}
                        </button>
                    ))}
                </div>
                <div className="ed-addmodel__footer">
                    <Button size="sm" onClick={onClose} style={{ marginRight: "auto" }} data-testid="select-stock-kind-cancel">
                        {STR.cancel}
                    </Button>
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                            const choice = stockChoices[selected];
                            if (choice) onConfirm(choice.kind);
                        }}
                        data-testid="select-stock-kind-ok"
                    >
                        {STR.confirm}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 选项 (Note Type Options): modelopts.ui — 374x344, LaTeX tab, 帮助 | 关闭.
 * Changes are saved when the dialog closes (models.py onAdvanced).
 * ========================================================================== */

export interface NoteTypeOptionsDialogProps {
    open: boolean;
    notetypeId: number | null;
    onClose: () => void;
    onSaved?: (notetypeId: number) => void;
    onHelp?: () => void;
}

export function NoteTypeOptionsDialog(props: NoteTypeOptionsDialogProps) {
    if (!props.open || props.notetypeId == null) return null;
    return <NoteTypeOptionsDialogInner {...props} notetypeId={props.notetypeId} />;
}

function NoteTypeOptionsDialogInner({
    notetypeId,
    onClose,
    onSaved,
    onHelp,
}: NoteTypeOptionsDialogProps & { notetypeId: number }) {
    const [name, setName] = useState("");
    const [latexSvg, setLatexSvg] = useState(false);
    const [latexPre, setLatexPre] = useState("");
    const [latexPost, setLatexPost] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    useEffect(() => {
        let alive = true;
        setLoading(true);
        setError(null);
        void getNotetype(notetypeId)
            .then((nt) => {
                if (!alive) return;
                setName(nt.name);
                setLatexSvg(nt.config.latexSvg);
                setLatexPre(nt.config.latexPre);
                setLatexPost(nt.config.latexPost);
                setDirty(false);
            })
            .catch((err) => {
                if (alive) setError(errorMessage(err));
            })
            .finally(() => {
                if (alive) setLoading(false);
            });
        return () => {
            alive = false;
        };
    }, [notetypeId]);

    const saveAndClose = async () => {
        if (saving) return;
        if (!dirty && !error) {
            onClose();
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const fresh = await getNotetype(notetypeId);
            fresh.config.latexSvg = latexSvg;
            fresh.config.latexPre = latexPre;
            fresh.config.latexPost = latexPost;
            await updateNotetype(fresh);
            if (!mountedRef.current) return;
            onSaved?.(notetypeId);
            onClose();
        } catch (err) {
            if (mountedRef.current) {
                setError(errorMessage(err));
                setSaving(false);
            }
        }
    };

    return (
        <Dialog
            open
            title={STR.optionsFor(name || "笔记模板")}
            onClose={() => void saveAndClose()}
            width={374}
            height={344}
            className="ed-dialog ed-modelopts-dialog"
            bodyClassName="ed-modelopts-dialog__body"
            testId="notetype-options-dialog"
            footer={
                <>
                    <Button onClick={onHelp} style={{ marginRight: "auto" }} data-testid="nt-options-help">
                        {STR.help}
                    </Button>
                    <Button onClick={() => void saveAndClose()} disabled={saving || loading} data-testid="nt-options-close">
                        {saving ? "保存中…" : STR.close}
                    </Button>
                </>
            }
        >
            <div className="ed-modelopts" data-testid="notetype-options">
                {error ? (
                    <div className="ed-banner ed-banner--error" role="alert" data-testid="nt-options-error">
                        {error}
                    </div>
                ) : null}
                {loading ? (
                    <div className="ed-loading">正在加载…</div>
                ) : (
                    <>
                        <div className="ed-modelopts__tabs" role="tablist">
                            <span className="ed-modelopts__tab is-selected" role="tab" aria-selected="true">
                                {STR.latexTab}
                            </span>
                        </div>
                        <div className="ed-modelopts__panel" role="tabpanel">
                            <Checkbox
                                label="使用 dvisvgm 创建可缩放的图片"
                                checked={latexSvg}
                                onChange={(e) => {
                                    setLatexSvg(e.target.checked);
                                    setDirty(true);
                                }}
                                data-testid="nt-options-latexsvg"
                            />
                            <label className="ed-modelopts__block">
                                <span>{STR.latexHeader}</span>
                                <Textarea
                                    rows={5}
                                    value={latexPre}
                                    spellCheck={false}
                                    onChange={(e) => {
                                        setLatexPre(e.target.value);
                                        setDirty(true);
                                    }}
                                    data-testid="nt-options-latexpre"
                                />
                            </label>
                            <label className="ed-modelopts__block">
                                <span>{STR.latexFooter}</span>
                                <Textarea
                                    rows={5}
                                    value={latexPost}
                                    spellCheck={false}
                                    onChange={(e) => {
                                        setLatexPost(e.target.value);
                                        setDirty(true);
                                    }}
                                    data-testid="nt-options-latexpost"
                                />
                            </label>
                        </div>
                    </>
                )}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 添加字段 (clayout.onAddField / addfield.ui): 434x186
 * ========================================================================== */

export interface AddFieldDialogProps {
    open: boolean;
    fieldNames: string[];
    onConfirm: (field: string, font: string, size: number) => void;
    onClose: () => void;
}

export function AddFieldDialog({ open, fieldNames, onConfirm, onClose }: AddFieldDialogProps) {
    const [selected, setSelected] = useState(0);
    const [font, setFont] = useState("Arial");
    const [size, setSize] = useState(20);
    useEffect(() => {
        if (!open) return;
        setSelected(0);
        setFont("Arial");
        setSize(20);
    }, [open]);
    if (!open) return null;
    const confirm = () => {
        const name = fieldNames[selected] ?? fieldNames[0];
        if (name) onConfirm(name, font || "Arial", Number.isFinite(size) && size > 0 ? Math.round(size) : 20);
    };
    return (
        <Dialog
            open
            title={STR.addFieldDialog}
            onClose={onClose}
            width={434}
            height={186}
            className="ed-dialog ed-addfield-dialog"
            bodyClassName="ed-addfield-dialog__body"
            testId="add-field-dialog"
        >
            <div className="ed-addfield" data-testid="add-field">
                <div className="ed-addfield__grid">
                    <label className="ed-addfield__label" htmlFor="ed-addfield-field">
                        {STR.fieldLabel}
                    </label>
                    <div className="ed-addfield__list" role="listbox" aria-label={STR.fieldLabel}>
                        {fieldNames.map((name, index) => (
                            <button
                                key={name}
                                type="button"
                                role="option"
                                aria-selected={index === selected}
                                className={`ed-flist__item${index === selected ? " is-selected" : ""}`}
                                onClick={() => setSelected(index)}
                                onDoubleClick={confirm}
                                data-testid={`add-field-item-${index}`}
                            >
                                {name}
                            </button>
                        ))}
                    </div>
                    <label className="ed-addfield__label" htmlFor="ed-addfield-font">
                        {STR.fontLabel}
                    </label>
                    <Select
                        id="ed-addfield-font"
                        selectSize="sm"
                        value={font}
                        options={Array.from(new Set(["Arial", "Microsoft YaHei", "Segoe UI", "SimSun", "Helvetica", "Times New Roman", font])).map((f) => ({ value: f, label: f }))}
                        onChange={(e) => setFont(e.target.value)}
                        data-testid="add-field-font"
                    />
                    <label className="ed-addfield__label" htmlFor="ed-addfield-size">
                        {STR.sizeLabel}
                    </label>
                    <Input
                        id="ed-addfield-size"
                        inputSize="sm"
                        type="number"
                        min={5}
                        max={300}
                        value={size}
                        onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) setSize(n);
                        }}
                        data-testid="add-field-size"
                    />
                </div>
                <div className="ed-addfield__buttons">
                    <Button size="sm" variant="primary" onClick={confirm} data-testid="add-field-ok">
                        {STR.confirm}
                    </Button>
                    <Button size="sm" onClick={onClose} data-testid="add-field-cancel">
                        {STR.cancel}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}
