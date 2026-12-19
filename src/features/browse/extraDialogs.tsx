import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Dialog, Field, Input, Radio, Select } from "@/ui";
import { __t, __tEn } from "@/i18n";
import { stripHtmlLocally } from "./format";
import type {
    BrowseDataSource,
    BrowseNotetype,
    BrowseNotetypeName,
    ChangeNotetypeInfoData,
    ExportCsvOptions,
    GradeRating,
} from "./types";

function errText(err: unknown): string {
    if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
        return (err as { message: string }).message;
    }
    return String(err);
}

/* ==========================================================================
 * 导出笔记 / 导出卡片 (CSV → 下载)
 * ========================================================================== */

export interface ExportCsvDialogProps {
    open: boolean;
    kind: "notes" | "cards";
    selectedCount: number;
    searchCount: number;
    wholeCollectionAllowed: boolean;
    onClose: () => void;
    /** Runs the export and closes the dialog on success; errors are shown inline. */
    onExport: (opts: ExportCsvOptions) => Promise<void>;
}

export function ExportCsvDialog({
    open,
    kind,
    selectedCount,
    searchCount,
    wholeCollectionAllowed,
    onClose,
    onExport,
}: ExportCsvDialogProps) {
    const [scope, setScope] = useState<"selected" | "search" | "whole">("selected");
    const [withHtml, setWithHtml] = useState(false);
    const [withTags, setWithTags] = useState(true);
    const [withDeck, setWithDeck] = useState(true);
    const [withNotetype, setWithNotetype] = useState(true);
    const [withGuid, setWithGuid] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setWithHtml(false);
        setWithTags(true);
        setWithDeck(true);
        setWithNotetype(true);
        setWithGuid(false);
        setBusy(false);
        setError(null);
        if (selectedCount > 0) setScope("selected");
        else if (searchCount > 0) setScope("search");
        else if (wholeCollectionAllowed) setScope("whole");
        else setScope("search");
    }, [open, selectedCount, searchCount, wholeCollectionAllowed]);

    const unit = kind === "notes" ? "条笔记" : "张卡片";
    const canSelected = selectedCount > 0;
    const canSearch = searchCount > 0 || wholeCollectionAllowed;

    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            await onExport({
                scope: scope === "whole" ? "search" : scope,
                noteIds: [],
                cardIds: [],
                wholeCollection: scope === "whole",
                withHtml,
                withTags,
                withDeck,
                withNotetype,
                withGuid,
            });
        } catch (err) {
            setError(errText(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={kind === "notes" ? "导出笔记" : "导出卡片"}
            onClose={onClose}
            width={550}
            closeOnEsc
            testId="export-dialog"
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="export-cancel">
                        取消
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => void submit()}
                        disabled={busy || (scope === "selected" ? !canSelected : !canSearch)}
                        data-testid="export-submit"
                    >
                        {busy ? "正在导出…" : "导出"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">导出范围：</div>
                <div className="bp-radio-group">
                    <Radio
                        name="bp-export-scope"
                        label={`选中的${unit}（${selectedCount}）`}
                        checked={scope === "selected"}
                        disabled={!canSelected || busy}
                        onChange={() => setScope("selected")}
                        data-testid="export-scope-selected"
                    />
                    <Radio
                        name="bp-export-scope"
                        label={`当前搜索结果（${searchCount}）`}
                        checked={scope === "search"}
                        disabled={!canSearch || busy}
                        onChange={() => setScope("search")}
                        data-testid="export-scope-search"
                    />
                    {wholeCollectionAllowed ? (
                        <Radio
                            name="bp-export-scope"
                            label="整个集合"
                            checked={scope === "whole"}
                            disabled={busy}
                            onChange={() => setScope("whole")}
                            data-testid="export-scope-whole"
                        />
                    ) : null}
                </div>
                <div className="bp-dialog-label">选项：</div>
                <div className="bp-dialog-checks">
                    <Checkbox
                        label="包含 HTML"
                        checked={withHtml}
                        onChange={(e) => setWithHtml(e.target.checked)}
                        data-testid="export-with-html"
                    />
                    {kind === "notes" ? (
                        <>
                            <Checkbox
                                label="包含标签"
                                checked={withTags}
                                onChange={(e) => setWithTags(e.target.checked)}
                                data-testid="export-with-tags"
                            />
                            <Checkbox
                                label="包含牌组"
                                checked={withDeck}
                                onChange={(e) => setWithDeck(e.target.checked)}
                                data-testid="export-with-deck"
                            />
                            <Checkbox
                                label="包含笔记模板"
                                checked={withNotetype}
                                onChange={(e) => setWithNotetype(e.target.checked)}
                                data-testid="export-with-notetype"
                            />
                            <Checkbox
                                label="包含 GUID"
                                checked={withGuid}
                                onChange={(e) => setWithGuid(e.target.checked)}
                                data-testid="export-with-guid"
                            />
                        </>
                    ) : null}
                </div>
                <div className="bp-dialog-hint">
                    将以纯文本 CSV（.txt）导出；浏览器会下载生成的文件。
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="export-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 更改笔记模板
 * ========================================================================== */

export interface ChangeNotetypeDialogProps {
    open: boolean;
    source: BrowseDataSource;
    noteIds: number[];
    notetypes: BrowseNotetypeName[];
    onClose: () => void;
    onDone: (newNotetypeId: number, count: number) => void;
}

export function ChangeNotetypeDialog({
    open,
    source,
    noteIds,
    notetypes,
    onClose,
    onDone,
}: ChangeNotetypeDialogProps) {
    const [oldNotetypeId, setOldNotetypeId] = useState<number | null>(null);
    const [newNotetypeId, setNewNotetypeId] = useState<number | null>(null);
    const [info, setInfo] = useState<ChangeNotetypeInfoData | null>(null);
    const [newFields, setNewFields] = useState<number[]>([]);
    const [newTemplates, setNewTemplates] = useState<number[]>([]);
    const [loadingOld, setLoadingOld] = useState(false);
    const [loadingInfo, setLoadingInfo] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setOldNotetypeId(null);
        setNewNotetypeId(null);
        setInfo(null);
        setNewFields([]);
        setNewTemplates([]);
        setError(null);
        setBusy(false);
        if (noteIds.length === 0) {
            setError("未选中笔记。");
            return;
        }
        setLoadingOld(true);
        void (async () => {
            try {
                const oldId = await source.getSingleNotetypeOfNotes(noteIds);
                if (cancelled) return;
                setOldNotetypeId(oldId);
            } catch (err) {
                if (!cancelled) setError(errText(err));
            } finally {
                if (!cancelled) setLoadingOld(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, noteIds, source]);

    const handleSelectNotetype = async (value: string) => {
        const nextId = Number(value);
        setNewNotetypeId(nextId || null);
        setInfo(null);
        setNewFields([]);
        setNewTemplates([]);
        setError(null);
        if (!nextId || oldNotetypeId == null) return;
        setLoadingInfo(true);
        try {
            const loaded = await source.getChangeNotetypeInfo(oldNotetypeId, nextId);
            setInfo(loaded);
            const fields = loaded.input.newFields.length
                ? loaded.input.newFields
                : loaded.newFieldNames.map(() => -1);
            setNewFields(fields);
            setNewTemplates([...loaded.input.newTemplates]);
        } catch (err) {
            setError(errText(err));
        } finally {
            setLoadingInfo(false);
        }
    };

    const submit = async () => {
        if (busy || !info || newNotetypeId == null) return;
        setBusy(true);
        setError(null);
        try {
            await source.changeNotetype({
                ...info.input,
                noteIds,
                newFields,
                newTemplates: info.input.newTemplates.length > 0 ? newTemplates : [],
            });
            onDone(newNotetypeId, noteIds.length);
        } catch (err) {
            setError(errText(err));
            setBusy(false);
        }
    };

    const oldName = info?.oldNotetypeName || notetypes.find((nt) => nt.id === oldNotetypeId)?.name || "";
    const notetypeOptions = notetypes
        .filter((nt) => nt.id !== oldNotetypeId)
        .map((nt) => ({ value: String(nt.id), label: nt.name }));
    const fieldOptions = (current: number) => [
        { value: "-1", label: "（不映射）" },
        ...(info?.oldFieldNames ?? []).map((name, idx) => ({ value: String(idx), label: name || `字段 ${idx + 1}` })),
    ];
    const templateOptions = (current: number) => [
        { value: "-1", label: "（不映射）" },
        ...(info?.oldTemplateNames ?? []).map((name, idx) => ({ value: String(idx), label: name || `卡片 ${idx + 1}` })),
    ];

    return (
        <Dialog
            open={open}
            title="更改笔记模板"
            onClose={onClose}
            width={600}
            closeOnEsc
            testId="change-notetype-dialog"
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="change-notetype-cancel">
                        取消
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => void submit()}
                        disabled={busy || !info || newNotetypeId == null}
                        data-testid="change-notetype-save"
                    >
                        {busy ? "正在更改…" : "保存"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">将选中的 {noteIds.length} 条笔记更改为新的笔记模板。</div>
                <div className="bp-notetype-row">
                    <Field label="旧笔记模板：">
                        <div className="bp-readonly-value" data-testid="change-notetype-old">
                            {loadingOld ? "正在读取…" : oldName || "—"}
                        </div>
                    </Field>
                    <Field label="新笔记模板：">
                        <Select
                            value={newNotetypeId == null ? "" : String(newNotetypeId)}
                            onChange={(e) => void handleSelectNotetype(e.target.value)}
                            options={[{ value: "", label: "请选择…" }, ...notetypeOptions]}
                            wrapperClassName="bp-dialog-select"
                            disabled={loadingOld || busy}
                            data-testid="change-notetype-select"
                        />
                    </Field>
                </div>
                {loadingInfo ? <div className="bp-dialog-hint">正在读取字段映射…</div> : null}
                {info ? (
                    <>
                        <div className="bp-mapping-section">
                            <div className="bp-mapping-section__title">字段映射</div>
                            <div className="bp-mapping-list" data-testid="change-notetype-fields">
                                {info.newFieldNames.map((name, newIdx) => (
                                    <div className="bp-mapping-row" key={newIdx}>
                                        <span className="bp-mapping-row__new">{name || `字段 ${newIdx + 1}`}</span>
                                        <span className="bp-mapping-row__arrow">←</span>
                                        <Select
                                            value={String(newFields[newIdx] ?? -1)}
                                            onChange={(e) => {
                                                const value = Number(e.target.value);
                                                setNewFields((prev) => {
                                                    const next = [...prev];
                                                    next[newIdx] = Number.isFinite(value) ? value : -1;
                                                    return next;
                                                });
                                            }}
                                            options={fieldOptions(newFields[newIdx] ?? -1)}
                                            wrapperClassName="bp-dialog-select"
                                            disabled={busy}
                                            data-testid={`change-notetype-field-${newIdx}`}
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                        {info.input.newTemplates.length > 0 && !info.input.isCloze ? (
                            <div className="bp-mapping-section">
                                <div className="bp-mapping-section__title">卡片模板映射</div>
                                <div className="bp-mapping-list" data-testid="change-notetype-templates">
                                    {info.newTemplateNames.map((name, newIdx) => (
                                        <div className="bp-mapping-row" key={newIdx}>
                                            <span className="bp-mapping-row__new">{name || `卡片 ${newIdx + 1}`}</span>
                                            <span className="bp-mapping-row__arrow">←</span>
                                            <Select
                                                value={String(newTemplates[newIdx] ?? -1)}
                                                onChange={(e) => {
                                                    const value = Number(e.target.value);
                                                    setNewTemplates((prev) => {
                                                        const next = [...prev];
                                                        next[newIdx] = Number.isFinite(value) ? value : -1;
                                                        return next;
                                                    });
                                                }}
                                                options={templateOptions(newTemplates[newIdx] ?? -1)}
                                                wrapperClassName="bp-dialog-select"
                                                disabled={busy}
                                                data-testid={`change-notetype-template-${newIdx}`}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : info.input.newTemplates.length === 0 ? (
                            <div className="bp-dialog-hint">填空题或新模板不支持卡片映射，卡片将根据新模板重新生成。</div>
                        ) : null}
                    </>
                ) : null}
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="change-notetype-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 查找重复
 * ========================================================================== */

export interface FindDuplicatesDialogProps {
    open: boolean;
    source: BrowseDataSource;
    onClose: () => void;
    onSearchFor: (noteIds: number[]) => void;
    onTagDuplicates: (noteIds: number[]) => void;
}

const MAX_DUPLICATE_CANDIDATES = 2000;

export function FindDuplicatesDialog({
    open,
    source,
    onClose,
    onSearchFor,
    onTagDuplicates,
}: FindDuplicatesDialogProps) {
    const [fields, setFields] = useState<string[]>([]);
    const [fieldName, setFieldName] = useState("");
    const [searchText, setSearchText] = useState("");
    const [groups, setGroups] = useState<Array<{ text: string; noteIds: number[] }> | null>(null);
    const [checkedNotes, setCheckedNotes] = useState(0);
    const [truncated, setTruncated] = useState(false);
    const [candidateTotal, setCandidateTotal] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const fieldsLoadedRef = useRef(false);
    const [fieldsLoading, setFieldsLoading] = useState(false);

    useEffect(() => {
        if (!open) return;
        setError(null);
        setBusy(false);
        setGroups(null);
        setCheckedNotes(0);
        setTruncated(false);
        setCandidateTotal(0);
        setSearchText("");
        if (fieldsLoadedRef.current) return;
        let cancelled = false;
        setFieldsLoading(true);
        void (async () => {
            try {
                const names = await source.getNotetypeNames();
                const namesSet = new Set<string>();
                const lowerToName = new Map<string, string>();
                for (const entry of names) {
                    try {
                        const nt = await source.getNotetype(entry.id);
                        for (const f of nt.fields) {
                            const key = f.name.toLowerCase();
                            if (!lowerToName.has(key)) {
                                lowerToName.set(key, f.name);
                                namesSet.add(f.name);
                            }
                        }
                    } catch {
                        /* skip notetype */
                    }
                }
                const list = Array.from(namesSet).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
                if (cancelled) return;
                setFields(list);
                if (list.length > 0) setFieldName(list[0]);
                fieldsLoadedRef.current = true;
            } catch (err) {
                if (!cancelled) setError(errText(err));
            } finally {
                if (!cancelled) setFieldsLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, source]);

    const runSearch = useCallback(async () => {
        if (busy || !fieldName) return;
        setBusy(true);
        setError(null);
        setGroups(null);
        try {
            const allIds = await source.searchNotes(searchText.trim());
            const limited = allIds.length > MAX_DUPLICATE_CANDIDATES;
            setCandidateTotal(allIds.length);
            const ids = allIds.slice(0, MAX_DUPLICATE_CANDIDATES);
            const ntCache = new Map<number, BrowseNotetype | null>();
            const getNt = async (id: number): Promise<BrowseNotetype | null> => {
                if (ntCache.has(id)) return ntCache.get(id) ?? null;
                try {
                    const nt = await source.getNotetype(id);
                    ntCache.set(id, nt);
                    return nt;
                } catch {
                    ntCache.set(id, null);
                    return null;
                }
            };
            const map = new Map<string, number[]>();
            let checked = 0;
            const targetLower = fieldName.toLowerCase();
            for (let i = 0; i < ids.length; i += 12) {
                const chunk = ids.slice(i, i + 12);
                const results = await Promise.all(
                    chunk.map(async (nid) => {
                        try {
                            const note = await source.getNote(nid);
                            const nt = await getNt(note.notetypeId);
                            const ord = nt?.fields.findIndex((f) => f.name.toLowerCase() === targetLower) ?? -1;
                            if (ord < 0) return null;
                            const text = stripHtmlLocally(note.fields[ord] ?? "").trim();
                            if (!text) return null;
                            checked += 1;
                            return { noteId: note.id, text };
                        } catch {
                            return null;
                        }
                    }),
                );
                for (const item of results) {
                    if (!item) continue;
                    const list = map.get(item.text) ?? [];
                    list.push(item.noteId);
                    map.set(item.text, list);
                }
            }
            const found = Array.from(map.entries())
                .filter(([, nids]) => nids.length > 1)
                .map(([text, nids]) => ({ text, noteIds: nids }))
                .sort((a, b) => a.text.localeCompare(b.text));
            setGroups(found);
            setCheckedNotes(checked);
            setTruncated(limited);
        } catch (err) {
            setError(errText(err));
        } finally {
            setBusy(false);
        }
    }, [busy, fieldName, searchText, source]);

    const allDupNoteIds = useMemo(() => {
        const set = new Set<number>();
        for (const g of groups ?? []) for (const id of g.noteIds) set.add(id);
        return Array.from(set);
    }, [groups]);
    const totalDupNotes = allDupNoteIds.length;

    const fieldSelectOptions = fields.map((f) => ({ value: f, label: f }));

    return (
        <Dialog
            open={open}
            title="查找重复"
            onClose={onClose}
            width={531}
            height={345}
            closeOnEsc
            testId="finddupes-dialog"
            footer={
                <>
                    <Button onClick={onClose} data-testid="finddupes-close">
                        关闭
                    </Button>
                    <Button
                        onClick={() => onTagDuplicates(allDupNoteIds)}
                        disabled={busy || totalDupNotes === 0}
                        data-testid="finddupes-tag"
                    >
                        标记重复项
                    </Button>
                    <Button variant="primary" onClick={() => void runSearch()} disabled={busy || !fieldName} data-testid="finddupes-run">
                        {busy ? "正在查找…" : "搜索"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-finddupes-row">
                    <Field label="字段：">
                        <Select
                            value={fieldName}
                            onChange={(e) => setFieldName(e.target.value)}
                            options={fieldsLoading ? [{ value: "", label: "正在读取字段…" }] : fieldSelectOptions}
                            wrapperClassName="bp-dialog-select"
                            disabled={busy || fieldsLoading || fields.length === 0}
                            data-testid="finddupes-field"
                        />
                    </Field>
                    <Field label="可选筛选器：">
                        <Input
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            placeholder="例如：deck:日语"
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void runSearch();
                                }
                            }}
                            data-testid="finddupes-search"
                        />
                    </Field>
                </div>
                <div className="bp-finddupes-summary" role="status" data-testid="finddupes-summary">
                    {busy
                        ? "正在查找重复项…"
                        : groups
                          ? groups.length > 0
                              ? `在 ${checkedNotes} 条笔记中找到 ${groups.length} 种组合。`
                              : "未找到重复项。"
                          : "选择字段后点击「搜索」，查找该字段内容相同的笔记。"}
                    {truncated
                        ? `（搜索命中 ${candidateTotal} 条，仅检查前 ${MAX_DUPLICATE_CANDIDATES} 条笔记）`
                        : ""}
                </div>
                {groups && groups.length > 0 ? (
                    <ol className="bp-finddupes-list" data-testid="finddupes-results">
                        {groups.map((group, idx) => (
                            <li key={group.text} className="bp-finddupes-item">
                                <button
                                    type="button"
                                    className="bp-linkbtn"
                                    onClick={() => {
                                        onSearchFor(group.noteIds);
                                        onClose();
                                    }}
                                    title={`在浏览器中搜索这 ${group.noteIds.length} 条笔记`}
                                    data-testid={`finddupes-group-${idx}`}
                                >
                                    {group.noteIds.length} 条笔记
                                </button>
                                <span className="bp-finddupes-value" title={group.text}>
                                    {group.text}
                                </span>
                            </li>
                        ))}
                    </ol>
                ) : null}
                {groups && groups.length === 0 ? (
                    <div className="bp-dialog-hint" data-testid="finddupes-empty">
                        没有找到该字段内容重复的笔记。
                    </div>
                ) : null}
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="finddupes-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 创建筛选牌组（基于当前搜索条件）
 * ========================================================================== */

export interface CreateFilteredDeckDialogProps {
    open: boolean;
    source: BrowseDataSource;
    initialSearch: string;
    onClose: () => void;
    onCreated: (deckId: number, name: string) => void;
}

export function CreateFilteredDeckDialog({
    open,
    source,
    initialSearch,
    onClose,
    onCreated,
}: CreateFilteredDeckDialogProps) {
    const [name, setName] = useState("筛选牌组");
    const [search, setSearch] = useState(initialSearch);
    const [search2, setSearch2] = useState("");
    const [limit, setLimit] = useState("100");
    const [limit2, setLimit2] = useState("20");
    const [order, setOrder] = useState("1");
    const [order2, setOrder2] = useState("1");
    const [reschedule, setReschedule] = useState(false);
    const [enableSecond, setEnableSecond] = useState(false);
    const [allowEmpty, setAllowEmpty] = useState(false);
    const [labels, setLabels] = useState<string[]>([
        "最旧查看优先",
        "随机",
        "间隔递增",
        "间隔递减",
        "失误次数",
        "添加顺序",
        "到期日",
        "最新添加优先",
        "记忆可提取性递增",
        "记忆可提取性递减",
        "相对逾期程度",
    ]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setName("筛选牌组");
        setSearch(initialSearch);
        setSearch2("");
        setLimit("100");
        setLimit2("20");
        setOrder("1");
        setOrder2("1");
        setReschedule(false);
        setEnableSecond(false);
        setAllowEmpty(false);
        setError(null);
        setBusy(false);
        let cancelled = false;
        void (async () => {
            try {
                const list = await source.getFilteredDeckOrderLabels();
                if (!cancelled && list.length > 0) setLabels(list);
            } catch {
                /* keep fallback labels */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, initialSearch, source]);

    const submit = async () => {
        if (busy) return;
        const trimmed = name.trim();
        if (!trimmed) {
            setError("牌组名称不能为空。");
            return;
        }
        if (!search.trim()) {
            setError("搜索条件不能为空。");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const id = await source.createFilteredDeck({
                name: trimmed,
                search: search.trim(),
                limit: Math.max(0, Math.floor(Number(limit) || 0)),
                order: Number(order) || 0,
                reschedule,
                search2: enableSecond && search2.trim() ? search2.trim() : undefined,
                limit2: Math.max(0, Math.floor(Number(limit2) || 0)),
                order2: Number(order2) || 0,
                allowEmpty,
            });
            onCreated(id, trimmed);
        } catch (err) {
            setError(errText(err));
            setBusy(false);
        }
    };

    const orderOptions = labels.map((label, index) => ({ value: String(index), label }));

    return (
        <Dialog
            open={open}
            title="创建筛选牌组"
            onClose={onClose}
            width={526}
            height={587}
            bodyClassName="cfd-body"
            closeOnEsc
            testId="filtered-dialog"
            footer={
                <div className="cfd-footer">
                    <Button
                        onClick={() => window.open("https://docs.ankiweb.net/filtered-decks.html", "_blank", "noopener,noreferrer")}
                        data-testid="filtered-help"
                    >
                        帮助
                    </Button>
                    <span className="cfd-footer__spacer" />
                    <Button onClick={onClose} disabled={busy} data-testid="filtered-cancel">
                        取消
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={busy} data-testid="filtered-submit">
                        {busy ? "正在创建…" : "创建筛选牌组"}
                    </Button>
                </div>
            }
        >
            <div className="cfd-form">
                <fieldset className="cfd-group">
                    <legend>{__tEn(__t("牌组"), "Deck")}</legend>
                    <div className="cfd-row">
                        <label className="cfd-row__label cfd-row__label--name" htmlFor="filtered-name">
                            名称：
                        </label>
                        <Input
                            id="filtered-name"
                            className="cfd-input"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            data-testid="filtered-name"
                            autoFocus
                            data-autofocus
                        />
                    </div>
                </fieldset>
                <fieldset className="cfd-group">
                    <legend>筛选</legend>
                    <div className="cfd-row">
                        <label className="cfd-row__label cfd-row__label--search" htmlFor="filtered-search">
                            搜索
                        </label>
                        <Input
                            id="filtered-search"
                            className="cfd-input"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="例如：deck:日语 is:due"
                            data-testid="filtered-search"
                        />
                    </div>
                    <div className="cfd-row">
                        <label className="cfd-row__label cfd-row__label--search" htmlFor="filtered-limit">
                            上限
                        </label>
                        <Input
                            id="filtered-limit"
                            type="number"
                            min={1}
                            className="cfd-input cfd-spin"
                            value={limit}
                            onChange={(e) => setLimit(e.target.value)}
                            data-testid="filtered-limit"
                        />
                        <label className="cfd-row__label" htmlFor="filtered-order">
                            张卡片，选择方式
                        </label>
                        <Select
                            id="filtered-order"
                            className="cfd-select"
                            wrapperClassName="cfd-select-wrap"
                            value={order}
                            onChange={(e) => setOrder(e.target.value)}
                            options={orderOptions}
                            data-testid="filtered-order"
                        />
                    </div>
                </fieldset>
                {enableSecond ? (
                    <fieldset className="cfd-group">
                        <legend>第 2 筛选器</legend>
                        <div className="cfd-row">
                            <label className="cfd-row__label cfd-row__label--search" htmlFor="filtered-search2">
                                搜索
                            </label>
                            <Input
                                id="filtered-search2"
                                className="cfd-input"
                                value={search2}
                                onChange={(e) => setSearch2(e.target.value)}
                                placeholder="第二个筛选条件"
                                data-testid="filtered-search2"
                            />
                        </div>
                        <div className="cfd-row">
                            <label className="cfd-row__label cfd-row__label--search" htmlFor="filtered-limit2">
                                上限
                            </label>
                            <Input
                                id="filtered-limit2"
                                type="number"
                                min={1}
                                className="cfd-input cfd-spin"
                                value={limit2}
                                onChange={(e) => setLimit2(e.target.value)}
                                data-testid="filtered-limit2"
                            />
                            <label className="cfd-row__label" htmlFor="filtered-order2">
                                张卡片，选择方式
                            </label>
                            <Select
                                id="filtered-order2"
                                className="cfd-select"
                                wrapperClassName="cfd-select-wrap"
                                value={order2}
                                onChange={(e) => setOrder2(e.target.value)}
                                options={orderOptions}
                                data-testid="filtered-order2"
                            />
                        </div>
                    </fieldset>
                ) : null}
                <fieldset className="cfd-group cfd-group--options">
                    <legend>选项</legend>
                    <Checkbox
                        label="基于此牌组的回答情况，对卡片重新排程。"
                        checked={reschedule}
                        onChange={(e) => setReschedule(e.target.checked)}
                        data-testid="filtered-reschedule"
                    />
                    <Checkbox
                        label="启用第 2 筛选器"
                        checked={enableSecond}
                        onChange={(e) => setEnableSecond(e.target.checked)}
                        data-testid="filtered-enable-second"
                    />
                    <Checkbox
                        label="创建/更新此牌组，即使其为空。"
                        checked={allowEmpty}
                        onChange={(e) => setAllowEmpty(e.target.checked)}
                        data-testid="filtered-allow-empty"
                    />
                    {error ? (
                        <div className="bp-dialog-error" role="alert" data-testid="filtered-error">
                            {error}
                        </div>
                    ) : null}
                </fieldset>
                <div className="cfd-excluded-row">
                    <button type="button" className="cfd-excluded" disabled title="创建筛选牌组后可在此查看被排除的卡片">
                        显示所有已被排除的卡片
                    </button>
                </div>
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 立即评分
 * ========================================================================== */

export interface GradeNowDialogProps {
    open: boolean;
    count: number;
    onClose: () => void;
    onGrade: (rating: GradeRating) => Promise<void>;
}

const GRADE_BUTTONS: Array<{ rating: GradeRating; label: string; testId: string }> = [
    { rating: "AGAIN", label: "重来", testId: "grade-again" },
    { rating: "HARD", label: "困难", testId: "grade-hard" },
    { rating: "GOOD", label: "良好", testId: "grade-good" },
    { rating: "EASY", label: "简单", testId: "grade-easy" },
];

export function GradeNowDialog({ open, count, onClose, onGrade }: GradeNowDialogProps) {
    const [busyRating, setBusyRating] = useState<GradeRating | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (open) {
            setBusyRating(null);
            setError(null);
        }
    }, [open]);

    const grade = async (rating: GradeRating) => {
        if (busyRating) return;
        setBusyRating(rating);
        setError(null);
        try {
            await onGrade(rating);
        } catch (err) {
            setError(errText(err));
            setBusyRating(null);
        }
    };

    return (
        <Dialog
            open={open}
            title="立即评分"
            onClose={onClose}
            width={420}
            closeOnEsc
            testId="grade-dialog"
            footer={
                <Button onClick={onClose} disabled={!!busyRating} data-testid="grade-cancel">
                    取消
                </Button>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">为选中的 {count} 张卡片选择评分：</div>
                <div className="bp-grade-buttons">
                    {GRADE_BUTTONS.map((btn) => (
                        <Button
                            key={btn.rating}
                            onClick={() => void grade(btn.rating)}
                            disabled={!!busyRating}
                            data-testid={btn.testId}
                        >
                            {busyRating === btn.rating ? "评分中…" : btn.label}
                        </Button>
                    ))}
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="grade-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 重置卡片 (ScheduleCardsAsNew)
 * ========================================================================== */

export interface ResetCardsDialogProps {
    open: boolean;
    source: BrowseDataSource;
    count: number;
    onClose: () => void;
    onReset: (opts: { restorePosition: boolean; resetCounts: boolean }) => Promise<void>;
}

export function ResetCardsDialog({ open, source, count, onClose, onReset }: ResetCardsDialogProps) {
    const [restorePosition, setRestorePosition] = useState(false);
    const [resetCounts, setResetCounts] = useState(true);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setBusy(false);
        setError(null);
        setLoading(true);
        void (async () => {
            try {
                const defaults = await source.resetCardsDefaults();
                if (cancelled) return;
                setRestorePosition(defaults.restorePosition);
                setResetCounts(defaults.resetCounts);
            } catch {
                /* keep fallback defaults */
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, source]);

    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            await onReset({ restorePosition, resetCounts });
        } catch (err) {
            setError(errText(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="重置卡片"
            onClose={onClose}
            width={300}
            closeOnEsc
            testId="reset-dialog"
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="reset-cancel">
                        取消
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={busy || loading} data-testid="reset-ok">
                        {busy ? "正在重置…" : "重置"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">将选中的 {count} 张卡片重置为新卡片：</div>
                <div className="bp-dialog-checks">
                    <Checkbox
                        label="如可能，恢复初始位置。"
                        checked={restorePosition}
                        disabled={loading || busy}
                        onChange={(e) => setRestorePosition(e.target.checked)}
                        data-testid="reset-restore-position"
                    />
                    <Checkbox
                        label="复习和遗忘次数归零"
                        checked={resetCounts}
                        disabled={loading || busy}
                        onChange={(e) => setResetCounts(e.target.checked)}
                        data-testid="reset-reset-counts"
                    />
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="reset-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * 重排位置 (SortCards)
 * ========================================================================== */

export interface RepositionDialogProps {
    open: boolean;
    source: BrowseDataSource;
    count: number;
    onClose: () => void;
    onReposition: (opts: { startingFrom: number; stepSize: number; randomize: boolean; shiftExisting: boolean }) => Promise<void>;
}

export function RepositionDialog({ open, source, count, onClose, onReposition }: RepositionDialogProps) {
    const [startingFrom, setStartingFrom] = useState("0");
    const [stepSize, setStepSize] = useState("1");
    const [randomize, setRandomize] = useState(false);
    const [shiftExisting, setShiftExisting] = useState(false);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setStartingFrom("0");
        setStepSize("1");
        setBusy(false);
        setError(null);
        setLoading(true);
        void (async () => {
            try {
                const defaults = await source.repositionDefaults();
                if (cancelled) return;
                setRandomize(defaults.random);
                setShiftExisting(defaults.shift);
            } catch {
                /* keep fallback defaults */
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, source]);

    const submit = async () => {
        if (busy) return;
        const start = Math.floor(Number(startingFrom));
        const step = Math.floor(Number(stepSize));
        if (!Number.isFinite(start) || start < 0) {
            setError("开始位置必须是不小于 0 的整数。");
            return;
        }
        if (!Number.isFinite(step) || step < 1) {
            setError("步幅必须是不小于 1 的整数。");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await onReposition({ startingFrom: start, stepSize: step, randomize, shiftExisting });
        } catch (err) {
            setError(errText(err));
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="重排位置"
            onClose={onClose}
            width={320}
            closeOnEsc
            testId="reposition-dialog"
            footer={
                <>
                    <Button onClick={onClose} disabled={busy} data-testid="reposition-cancel">
                        取消
                    </Button>
                    <Button variant="primary" onClick={() => void submit()} disabled={busy || loading} data-testid="reposition-ok">
                        {busy ? "正在重排…" : "确定"}
                    </Button>
                </>
            }
        >
            <div className="bp-dialog-form">
                <div className="bp-dialog-label">重排选中的 {count} 张卡片的位置：</div>
                <div className="bp-filtered-row">
                    <Field label="开始位置：">
                        <Input
                            type="number"
                            min={0}
                            value={startingFrom}
                            onChange={(e) => setStartingFrom(e.target.value)}
                            data-testid="reposition-start"
                        />
                    </Field>
                    <Field label="步幅：">
                        <Input
                            type="number"
                            min={1}
                            value={stepSize}
                            onChange={(e) => setStepSize(e.target.value)}
                            data-testid="reposition-step"
                        />
                    </Field>
                </div>
                <div className="bp-dialog-checks">
                    <Checkbox
                        label="随机顺序"
                        checked={randomize}
                        disabled={loading || busy}
                        onChange={(e) => setRandomize(e.target.checked)}
                        data-testid="reposition-random"
                    />
                    <Checkbox
                        label="更改现有卡片的位置"
                        checked={shiftExisting}
                        disabled={loading || busy}
                        onChange={(e) => setShiftExisting(e.target.checked)}
                        data-testid="reposition-shift"
                    />
                </div>
                {error ? (
                    <div className="bp-dialog-error" role="alert" data-testid="reposition-error">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}
