import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from "@/ui";
import { __t, __tEn } from "@/i18n";
import type {
    BrowseDataSource,
    BrowseNotetype,
    BrowseNotetypeName,
    DeckTreeNodeData,
    FindAndReplaceArgs,
    RowModel,
    TimingInfo,
} from "./types";

/* --------------------------------------------------------------------------
 * Generic value prompt (tags, saved search name, ...)
 * -------------------------------------------------------------------------- */

export interface PromptDialogProps {
    open: boolean;
    title: string;
    label: string;
    hint?: string;
    placeholder?: string;
    initialValue?: string;
    confirmLabel?: string;
    danger?: boolean;
    allowEmpty?: boolean;
    onConfirm: (value: string) => void | Promise<void>;
    onClose: () => void;
}

export function PromptDialog({
    open,
    title,
    label,
    hint,
    placeholder,
    initialValue = "",
    confirmLabel = "确定",
    danger,
    allowEmpty,
    onConfirm,
    onClose,
}: PromptDialogProps) {
    const [value, setValue] = useState(initialValue);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setValue(initialValue);
            setError(null);
            setBusy(false);
        }
    }, [open, initialValue]);

    const submit = async () => {
        if (busy) return;
        if (!allowEmpty && !value.trim()) {
            setError("请输入内容。");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await onConfirm(value);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={title}
            onClose={onClose}
            width={420}
            closeOnEsc
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="prompt-cancel">
                        取消
                    </Button>
                    <Button
                        variant={danger ? "danger" : "primary"}
                        onClick={() => void submit()}
                        disabled={busy || (!allowEmpty && !value.trim())}
                        data-testid="prompt-confirm"
                    >
                        {busy ? "处理中…" : confirmLabel}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <Field label={label} hint={hint} error={error}>
                    <Input
                        value={value}
                        onChange={(e) => {
                            setValue(e.target.value);
                            setError(null);
                        }}
                        placeholder={placeholder}
                        autoFocus
                        data-autofocus
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                e.stopPropagation();
                                void submit();
                            }
                        }}
                        data-testid="prompt-input"
                    />
                </Field>
            </div>
        </Dialog>
    );
}

/* --------------------------------------------------------------------------
 * Confirm dialog
 * -------------------------------------------------------------------------- */

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void | Promise<void>;
    onClose: () => void;
}

export function ConfirmDialog({
    open,
    title,
    message,
    confirmLabel = "确定",
    danger,
    onConfirm,
    onClose,
}: ConfirmDialogProps) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (open) {
            setBusy(false);
            setError(null);
        }
    }, [open]);
    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            await onConfirm();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };
    return (
        <Dialog
            open={open}
            title={title}
            onClose={onClose}
            width={420}
            closeOnEsc
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="confirm-cancel">
                        取消
                    </Button>
                    <Button
                        variant={danger ? "danger" : "primary"}
                        onClick={() => void submit()}
                        disabled={busy}
                        data-testid="confirm-ok"
                    >
                        {busy ? "处理中…" : confirmLabel}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-message">{message}</div>
            {error ? (
                <div className="bp-dialog-error" role="alert">
                    {error}
                </div>
            ) : null}
        </Dialog>
    );
}

/* --------------------------------------------------------------------------
 * Deck picker
 * -------------------------------------------------------------------------- */

export interface FlatDeck {
    deckId: number;
    name: string;
    localName: string;
    level: number;
    filtered: boolean;
}

export function flattenDecks(decks: DeckTreeNodeData[]): FlatDeck[] {
    const out: FlatDeck[] = [];
    const walk = (nodes: DeckTreeNodeData[]) => {
        for (const node of nodes) {
            out.push({
                deckId: node.deckId,
                name: node.name,
                localName: node.localName,
                level: node.level,
                filtered: node.filtered,
            });
            walk(node.children);
        }
    };
    walk(decks);
    return out;
}

export interface ChooseDeckDialogProps {
    open: boolean;
    decks: FlatDeck[];
    currentDeckId?: number | null;
    onConfirm: (deckId: number) => void | Promise<void>;
    onClose: () => void;
}

export function ChooseDeckDialog({ open, decks, currentDeckId, onConfirm, onClose }: ChooseDeckDialogProps) {
    const [selected, setSelected] = useState<number | null>(currentDeckId ?? null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setSelected(currentDeckId ?? null);
            setBusy(false);
            setError(null);
        }
    }, [open, currentDeckId]);

    const submit = async () => {
        if (selected == null || busy) return;
        setBusy(true);
        setError(null);
        try {
            await onConfirm(selected);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="选择牌组"
            onClose={onClose}
            width={400}
            closeOnEsc
            footer={
                <>
                    <Button onClick={onClose} disabled={busy}>
                        取消
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={busy || selected == null} data-testid="choose-deck-ok">
                        {busy ? "移动中…" : "确定"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">移动卡片到牌组：</div>
                <div className="bp-decklist" role="listbox" aria-label="选择牌组" data-testid="choose-deck-list">
                    {decks.map((deck) => {
                        const isSelected = selected === deck.deckId;
                        return (
                            <button
                                key={deck.deckId}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                disabled={deck.filtered || busy}
                                className={`bp-decklist__item${isSelected ? " is-selected" : ""}${deck.filtered ? " is-disabled" : ""}`}
                                style={{ paddingLeft: 10 + (deck.level - 1) * 16 }}
                                onClick={() => setSelected(deck.deckId)}
                                onDoubleClick={() => {
                                    if (!deck.filtered) {
                                        setSelected(deck.deckId);
                                        void (async () => {
                                            try {
                                                await onConfirm(deck.deckId);
                                            } catch (err) {
                                                setError(err instanceof Error ? err.message : String(err));
                                            }
                                        })();
                                    }
                                }}
                                data-testid={`choose-deck-${deck.deckId}`}
                            >
                                <span>{deck.localName}</span>
                                {deck.filtered ? <span className="bp-decklist__tag">已筛选</span> : null}
                                {deck.deckId === currentDeckId ? <span className="bp-decklist__tag">当前</span> : null}
                            </button>
                        );
                    })}
                    {decks.length === 0 ? <div className="bp-side-hint">暂无可选牌组</div> : null}
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* --------------------------------------------------------------------------
 * Find and replace
 * -------------------------------------------------------------------------- */

export interface FindReplaceDialogProps {
    open: boolean;
    fieldNames: string[];
    noteCount: number;
    onConfirm: (args: Omit<FindAndReplaceArgs, "noteIds">) => void | Promise<void>;
    onClose: () => void;
}

export function FindReplaceDialog({ open, fieldNames, noteCount, onConfirm, onClose }: FindReplaceDialogProps) {
    const [search, setSearch] = useState("");
    const [replacement, setReplacement] = useState("");
    const [fieldName, setFieldName] = useState("");
    const [regex, setRegex] = useState(false);
    const [matchCase, setMatchCase] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setSearch("");
            setReplacement("");
            setFieldName("");
            setRegex(false);
            setMatchCase(false);
            setBusy(false);
            setError(null);
        }
    }, [open]);

    const fieldOptions = useMemo(
        () => [{ value: "", label: "所有字段" }, ...fieldNames.map((name) => ({ value: name, label: name }))],
        [fieldNames],
    );

    const submit = async () => {
        if (busy) return;
        if (!search) {
            setError("请输入要查找的内容。");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await onConfirm({ search, replacement, regex, matchCase, fieldName });
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="查找并替换"
            onClose={onClose}
            width={479}
            closeOnEsc
            footer={
                <>
                    <Button onClick={onClose} disabled={busy}>
                        取消
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={busy || !search} data-testid="findreplace-ok">
                        {busy ? "处理中…" : "查找并替换"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">对 {noteCount} 条选中的笔记执行：</div>
                <Field label="查找：">
                    <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        autoFocus
                        data-autofocus
                        data-testid="findreplace-search"
                    />
                </Field>
                <Field label="替换为：">
                    <Input
                        value={replacement}
                        onChange={(e) => setReplacement(e.target.value)}
                        data-testid="findreplace-replacement"
                    />
                </Field>
                <Field label="选择字段：">
                    <Select
                        value={fieldName}
                        onChange={(e) => setFieldName(e.target.value)}
                        options={fieldOptions}
                        wrapperClassName="bp-dialog-select"
                    />
                </Field>
                <div className="bp-dialog-checks">
                    <Checkbox label="以正则表达式输入" checked={regex} onChange={(e) => setRegex(e.target.checked)} />
                    <Checkbox label="区分大小写" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* --------------------------------------------------------------------------
 * Add note
 * -------------------------------------------------------------------------- */

export interface AddNoteDialogProps {
    open: boolean;
    source: BrowseDataSource;
    notetypes: BrowseNotetypeName[];
    decks: FlatDeck[];
    defaultNotetypeId?: number | null;
    defaultDeckId?: number | null;
    onClose: () => void;
    onAdded: (noteId: number, deckId: number) => void;
}

export function AddNoteDialog({
    open,
    source,
    notetypes,
    decks,
    defaultNotetypeId,
    defaultDeckId,
    onClose,
    onAdded,
}: AddNoteDialogProps) {
    const [notetypeId, setNotetypeId] = useState<number | null>(null);
    const [deckId, setDeckId] = useState<number | null>(null);
    const [notetype, setNotetype] = useState<BrowseNotetype | null>(null);
    const [fields, setFields] = useState<string[]>([]);
    const [tags, setTags] = useState("");
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const selectableDecks = useMemo(() => decks.filter((d) => !d.filtered), [decks]);

    useEffect(() => {
        if (!open) return;
        const firstNt = defaultNotetypeId ?? notetypes[0]?.id ?? null;
        const firstDeck = defaultDeckId ?? selectableDecks[0]?.deckId ?? null;
        setNotetypeId(firstNt);
        setDeckId(firstDeck);
        setFields([]);
        setTags("");
        setError(null);
        setBusy(false);
    }, [open, defaultNotetypeId, defaultDeckId, notetypes, selectableDecks]);

    useEffect(() => {
        if (!open || notetypeId == null) {
            setNotetype(null);
            return;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        (async () => {
            try {
                const [nt, fresh] = await Promise.all([source.getNotetype(notetypeId), source.newNote(notetypeId)]);
                if (cancelled) return;
                setNotetype(nt);
                setFields(nt.fields.map((f) => fresh.fields[f.ord] ?? fresh.fields[0] ?? ""));
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : String(err));
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, notetypeId, source]);

    const submit = async () => {
        if (busy || notetypeId == null || deckId == null) return;
        setBusy(true);
        setError(null);
        try {
            const template = await source.newNote(notetypeId);
            const note = {
                ...template,
                fields: notetype ? notetype.fields.map((f) => fields[f.ord] ?? template.fields[f.ord] ?? "") : fields,
                tags: tags.split(/\s+/).map((t) => t.trim()).filter(Boolean),
            };
            const newId = await source.addNote(note, deckId);
            onAdded(newId, deckId);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
        }
    };

    const ntOptions = notetypes.map((nt) => ({ value: String(nt.id), label: nt.name }));
    const deckOptions = selectableDecks.map((d) => ({
        value: String(d.deckId),
        label: `${"　".repeat(Math.max(0, d.level - 1))}${d.localName}`,
    }));

    return (
        <Dialog
            open={open}
            title="添加笔记"
            onClose={onClose}
            width={560}
            closeOnEsc
            footer={
                <>
                    <Button onClick={onClose} disabled={busy}>
                        取消
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => void submit()}
                        disabled={busy || loading || notetypeId == null || deckId == null}
                        data-testid="addnote-submit"
                    >
                        {busy ? "添加中…" : "添加"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form bp-addnote">
                <div className="bp-addnote__row">
                    <Field label="笔记模板：">
                        <Select
                            value={notetypeId == null ? "" : String(notetypeId)}
                            onChange={(e) => setNotetypeId(Number(e.target.value))}
                            options={ntOptions}
                            wrapperClassName="bp-dialog-select"
                            data-testid="addnote-notetype"
                        />
                    </Field>
                    <Field label="牌组：">
                        <Select
                            value={deckId == null ? "" : String(deckId)}
                            onChange={(e) => setDeckId(Number(e.target.value))}
                            options={deckOptions}
                            wrapperClassName="bp-dialog-select"
                            data-testid="addnote-deck"
                        />
                    </Field>
                </div>
                {loading ? (
                    <div className="bp-dialog-message">正在加载笔记模板…</div>
                ) : (
                    (notetype?.fields ?? []).map((field) => (
                        <Field key={field.ord} label={`${field.name}：`}>
                            <Textarea
                                rows={field.ord === 0 ? 3 : 2}
                                value={fields[field.ord] ?? ""}
                                onChange={(e) => {
                                    const value = e.target.value;
                                    setFields((prev) => {
                                        const next = [...prev];
                                        next[field.ord] = value;
                                        return next;
                                    });
                                }}
                                data-testid={`addnote-field-${field.ord}`}
                            />
                        </Field>
                    ))
                )}
                <Field label="标签：" hint="多个标签用空格分隔。">
                    <Input value={tags} onChange={(e) => setTags(e.target.value)} data-testid="addnote-tags" />
                </Field>
                {error ? (
                    <div className="bp-dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}
