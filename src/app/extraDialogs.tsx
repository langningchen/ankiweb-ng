import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { anki } from "@/core";
import { cn } from "@/ui";
import * as actions from "./actions";
import { useAppStore } from "./store";
import type { DeckTreeNode } from "./backend";
import { Button, Checkbox, Dialog, Field, Input, Radio, Select } from "@/ui";
import { __t, __tEn } from "@/i18n";

function AppIcon({ size = 16 }: { size?: number }) {
    return <img src="/anki.png" width={size} height={size} alt="" draggable={false} data-no-drag />;
}

function errorText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/* ==========================================================================
 * Tools → 检查数据库
 * ========================================================================== */

export function CheckDatabaseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [loading, setLoading] = useState(true);
    const [problems, setProblems] = useState<string[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tick, setTick] = useState(0);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        setError(null);
        setProblems(null);
        (async () => {
            try {
                // dbcheck.py creates a backup before checking/fixing the collection.
                // A backup failure is non-fatal: still run the check.
                try {
                    try {
                        await anki.makeDir("/anki/backups");
                    } catch {
                        /* already exists */
                    }
                    await anki.rpc("CollectionService", "CreateBackup", {
                        backupFolder: "/anki/backups",
                        force: true,
                        waitForCompletion: true,
                    });
                } catch {
                    /* ignore backup errors */
                }
                if (cancelled) return;
                const res = await anki.rpc<{ problems?: string[] }>("CollectionService", "CheckDatabase", {});
                if (cancelled) return;
                const list = Array.isArray(res?.problems) ? res.problems.map(String) : [];
                setProblems(list);
                void useAppStore.getState().refreshAll();
            } catch (err) {
                if (!cancelled) setError(errorText(err));
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, tick]);

    return (
        <Dialog
            open={open}
            title="检查数据库"
            icon={<AppIcon />}
            onClose={onClose}
            width={460}
            testId="dialog-check-database"
            footer={
                // Reference dbcheck.py shows the result as a message box with a
                // single dismiss button (no retry button; checking again means
                // re-running Tools → 检查数据库).
                <Button className="is-default" onClick={onClose} disabled={loading} data-testid="check-db-close">
                    关闭
                </Button>
            }
        >
            <div className="dialog-stack" data-testid="check-db-body">
                {loading ? <div className="dialog-hint">正在检查数据库…</div> : null}
                {error ? (
                    <div className="dialog-error" role="alert">
                        检查数据库失败：{error}
                    </div>
                ) : null}
                {!loading && !error && problems ? (
                    problems.length === 0 ? (
                        <div data-testid="check-db-ok">数据库已检查，未发现问题。</div>
                    ) : (
                        <div>
                            <div>发现以下问题：</div>
                            <ul style={{ marginTop: 8, paddingLeft: 18, listStyle: "disc" }}>
                                {problems.map((p, i) => (
                                    <li key={i}>{p}</li>
                                ))}
                            </ul>
                        </div>
                    )
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Tools → 清理空卡片
 * ========================================================================== */

interface EmptyNotesReport {
    report?: string;
    notes?: Array<{ noteId?: number; cardIds?: number[]; willDeleteNote?: boolean }>;
}

export function EmptyCardsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [loading, setLoading] = useState(true);
    const [report, setReport] = useState<EmptyNotesReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);
    // forms/emptycards.ui: keep_notes is checked by default.
    const [keepNotes, setKeepNotes] = useState(true);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        setError(null);
        setReport(null);
        setKeepNotes(true);
        anki
            .rpc<EmptyNotesReport>("CardRenderingService", "GetEmptyCards", {})
            .then((res) => {
                if (!cancelled) setReport(res ?? {});
            })
            .catch((err) => {
                if (!cancelled) setError(errorText(err));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open]);

    const allCardIds = useMemo(
        () => (report?.notes ?? []).flatMap((n) => (Array.isArray(n.cardIds) ? n.cardIds : [])),
        [report],
    );
    // emptycards.py _delete_cards: when "保留无有效卡片的笔记" is checked, notes
    // where every card is empty keep their first card and only lose the rest.
    const cardIds = useMemo(
        () =>
            (report?.notes ?? []).flatMap((n) => {
                const ids = Array.isArray(n.cardIds) ? n.cardIds : [];
                return keepNotes && n.willDeleteNote ? ids.slice(1) : ids;
            }),
        [report, keepNotes],
    );

    const deleteEmpty = async () => {
        if (deleting || cardIds.length === 0) return;
        setDeleting(true);
        try {
            await anki.rpc("CardsService", "RemoveCards", { cardIds });
            useAppStore.getState().notify(`已删除 ${cardIds.length} 张卡片。`, "success");
            await useAppStore.getState().refreshAll();
            onClose();
        } catch (err) {
            setError(errorText(err));
        } finally {
            setDeleting(false);
        }
    };

    return (
        <Dialog
            open={open}
            title="空卡片"
            icon={<AppIcon />}
            onClose={onClose}
            width={520}
            testId="dialog-empty-cards"
            footer={
                <>
                    <Button onClick={onClose}>关闭</Button>
                    <Button
                        disabled={loading || deleting || cardIds.length === 0}
                        onClick={() => void deleteEmpty()}
                        data-testid="empty-cards-delete"
                    >
                        {deleting ? "正在删除…" : "删除空卡片"}
                    </Button>
                </>
            }
        >
            <div className="dialog-stack" data-testid="empty-cards-body">
                {loading ? <div className="dialog-hint">正在查找空卡片…</div> : null}
                {error ? (
                    <div className="dialog-error" role="alert">
                        查找空卡片失败：{error}
                    </div>
                ) : null}
                {!loading && !error && report ? (
                    allCardIds.length === 0 ? (
                        <div data-testid="empty-cards-none">{report.report || "没有发现空卡片。"}</div>
                    ) : (
                        <>
                            <div className="empty-cards__report">{report.report || `发现 ${report.notes?.length ?? 0} 条笔记含有空卡片。`}</div>
                            <Checkbox
                                label="保留无有效卡片的笔记"
                                checked={keepNotes}
                                onChange={(e) => setKeepNotes(e.target.checked)}
                                data-testid="empty-cards-keep-notes"
                            />
                        </>
                    )
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Tools → 选择牌组学习 (Study Deck chooser)
 * Reference: core/qt/aqt/studydeck.py + forms/studydeck.ui (400×300):
 * 筛选： input + deck list + 帮助 / 添加 / 取消 / 学习.
 * ========================================================================== */

/** Qt standard "Ok" glyph: green check mark. */
function OkGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.2 8.6l3.6 3.6L13.8 3.6" fill="none" stroke="#1f9d3f" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** Qt standard "Cancel" glyph: red cross. */
function CancelGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="#d0342c" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
    );
}

/** Qt "Help" glyph: lifebuoy (red ring with white spokes), like the reference chooser. */
function HelpGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" fill="#ffffff" stroke="#d0342c" strokeWidth="2" />
            <circle cx="8" cy="8" r="2.3" fill="#ffffff" stroke="#d0342c" strokeWidth="1.5" />
            <path d="M8 2v3.7M8 10.3V14M2 8h3.7M10.3 8H14" stroke="#d0342c" strokeWidth="1.6" />
        </svg>
    );
}

function deckCardCount(node: DeckTreeNode): number {
    return node.counts.new + node.counts.learn + node.counts.review + node.children.reduce((sum, child) => sum + deckCardCount(child), 0);
}

/**
 * Deck names as "父牌组::子牌组" (DeckTreeNode.name already holds the full
 * path). Mirrors the reference all_names_and_ids(..., skip_empty_default=True):
 * the default deck is skipped while it has no cards.
 */
function flattenDeckChoices(nodes: DeckTreeNode[], out: Array<{ id: number; name: string }> = []): Array<{ id: number; name: string }> {
    for (const node of nodes) {
        if (node.id === 1 && deckCardCount(node) === 0) continue;
        out.push({ id: node.id, name: node.name });
        flattenDeckChoices(node.children, out);
    }
    return out;
}

/** Reference _matches: every space-separated filter word must appear in the name. */
function deckMatchesFilter(name: string, filter: string): boolean {
    const haystack = name.toLowerCase();
    return filter
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((word) => haystack.includes(word));
}

export function StudyDeckDialog({ open, onClose, initialDeckId }: { open: boolean; onClose: () => void; initialDeckId?: number }) {
    const decks = useAppStore((s) => s.decks);
    const activeDeckId = useAppStore((s) => s.activeDeckId);
    const openDialog = useAppStore((s) => s.openDialog);
    const [filter, setFilter] = useState("");
    const [selectedId, setSelectedId] = useState<number | null>(initialDeckId ?? activeDeckId ?? null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const choices = useMemo(() => flattenDeckChoices(decks), [decks]);
    const visible = useMemo(() => choices.filter((c) => deckMatchesFilter(c.name, filter)), [choices, filter]);
    const selected = visible.find((c) => c.id === selectedId) ?? null;

    useEffect(() => {
        if (!open) return;
        setFilter("");
        setError(null);
        setSelectedId(initialDeckId ?? activeDeckId ?? choices[0]?.id ?? null);
    }, [open, initialDeckId, activeDeckId, choices]);

    // Keep a row selected while filtering (reference redraw selects the first match).
    useEffect(() => {
        if (!open) return;
        if (selectedId == null || !visible.some((c) => c.id === selectedId)) {
            setSelectedId(visible[0]?.id ?? null);
        }
    }, [visible, selectedId, open]);

    const moveSelection = (delta: number) => {
        if (visible.length === 0) return;
        const index = Math.max(0, visible.findIndex((c) => c.id === selectedId));
        const next = visible[(index + delta + visible.length) % visible.length];
        setSelectedId(next.id);
    };

    const study = async () => {
        if (busy) return;
        if (!selected) {
            setError("请选择一个牌组。");
            return;
        }
        setBusy(true);
        setError(null);
        try {
            onClose();
            await useAppStore.getState().openDeck(selected.id);
        } catch (err) {
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    const onListKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            moveSelection(1);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            moveSelection(-1);
        } else if (e.key === "Enter") {
            e.preventDefault();
            void study();
        }
    };

    return (
        <Dialog
            open={open}
            title="学习牌组"
            onClose={onClose}
            width={400}
            height={300}
            testId="dialog-study-deck"
            className="study-deck-dialog"
            bodyClassName="dialog-body--flush"
            footer={
                <div className="dialog-footer-split">
                    <Button icon={<HelpGlyph />} onClick={() => actions.openHelp()} data-testid="study-deck-help">
                        帮助
                    </Button>
                    <div className="dialog-footer-buttons">
                        <Button
                            data-testid="study-deck-add"
                            onClick={() => openDialog("createDeck", { initialName: filter.trim(), thenStudyDeck: true })}
                        >
                            添加
                        </Button>
                        <Button icon={<CancelGlyph />} onClick={onClose} data-testid="study-deck-cancel">
                            取消
                        </Button>
                        <Button className="is-default" onClick={() => void study()} disabled={busy} data-testid="study-deck-ok">
                            学习
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="study-deck">
                <div className="study-deck__filter">
                    <label htmlFor="study-deck-filter" className="study-deck__filter-label">
                        筛选：
                    </label>
                    <Input
                        id="study-deck-filter"
                        data-testid="study-deck-filter"
                        autoFocus
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter") {
                                e.preventDefault();
                                if (e.key === "Enter") void study();
                                else moveSelection(e.key === "ArrowDown" ? 1 : -1);
                            }
                        }}
                    />
                </div>
                <ul
                    className="study-deck__list"
                    role="listbox"
                    aria-label="牌组"
                    data-testid="study-deck-list"
                    tabIndex={-1}
                    onKeyDown={onListKeyDown}
                >
                    {visible.length === 0 ? (
                        <li className="study-deck__empty">没有符合筛选条件的牌组。</li>
                    ) : (
                        visible.map((choice) => (
                            <li
                                key={choice.id}
                                role="option"
                                aria-selected={choice.id === selectedId}
                                data-testid={`study-deck-item-${choice.id}`}
                                className={cn("study-deck__item", choice.id === selectedId && "is-selected")}
                                onClick={() => {
                                    setSelectedId(choice.id);
                                    setError(null);
                                }}
                                onDoubleClick={() => {
                                    setSelectedId(choice.id);
                                    void study();
                                }}
                            >
                                {choice.name}
                            </li>
                        ))
                    )}
                </ul>
                {error ? (
                    <div className="dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Tools → 自定义学习 (Custom Study)
 * Reference: core/qt/aqt/customstudy.py + forms/customstudy.ui (332×380):
 * six radio options; the panel below shows available counts and one spin box
 * (plus the card-type list and tag filters for "按卡片状态或标签学习").
 * ========================================================================== */

type CustomMode = "new" | "review" | "forgot" | "ahead" | "preview" | "cram";

/** Proto CramKind: DUE=0, NEW=1, REVIEW=2, ALL=3; list order follows customstudy.ui. */
const CRAM_KIND_OPTIONS: Array<{ kind: number; label: string }> = [
    { kind: 1, label: "仅新卡片" },
    { kind: 0, label: "仅到期卡片" },
    { kind: 2, label: "随机排列所有复习卡片" },
    { kind: 3, label: "随机排列所有卡片（不重新排程）" },
];

const DYN_MAX_SIZE = 1000;

interface CustomStudyDefaults {
    extendNew: number;
    extendReview: number;
    availableNew: number;
    availableReview: number;
    availableNewInChildren: number;
    availableReviewInChildren: number;
    tags: Array<{ name: string; include?: boolean; exclude?: boolean }>;
}

function splitTagList(text: string): string[] {
    return text
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
}

export function CustomStudyDialog({ open, onClose, deckId }: { open: boolean; onClose: () => void; deckId: number }) {
    const [mode, setMode] = useState<CustomMode>("new");
    const [spin, setSpin] = useState("0");
    const [cramKind, setCramKind] = useState(1);
    const [tagsInclude, setTagsInclude] = useState("");
    const [tagsExclude, setTagsExclude] = useState("");
    const [defaults, setDefaults] = useState<CustomStudyDefaults | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const spinTouchedRef = useRef(false);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setMode("new");
        setError(null);
        setDefaults(null);
        setSpin("0");
        setCramKind(1);
        spinTouchedRef.current = false;
        anki
            .rpc<Partial<CustomStudyDefaults>>("SchedulerService", "CustomStudyDefaults", { deckId })
            .then((res) => {
                if (cancelled) return;
                const d: CustomStudyDefaults = {
                    extendNew: Number(res?.extendNew ?? 0),
                    extendReview: Number(res?.extendReview ?? 0),
                    availableNew: Number(res?.availableNew ?? 0),
                    availableReview: Number(res?.availableReview ?? 0),
                    availableNewInChildren: Number(res?.availableNewInChildren ?? 0),
                    availableReviewInChildren: Number(res?.availableReviewInChildren ?? 0),
                    tags: Array.isArray(res?.tags) ? res.tags : [],
                };
                setDefaults(d);
                if (!spinTouchedRef.current) setSpin(String(d.extendNew));
                setTagsInclude(d.tags.filter((t) => t.include).map((t) => t.name).join(", "));
                setTagsExclude(d.tags.filter((t) => t.exclude).map((t) => t.name).join(", "));
            })
            .catch(() => {
                if (!cancelled) setDefaults(null);
            });
        return () => {
            cancelled = true;
        };
    }, [open, deckId]);

    const selectMode = (next: CustomMode) => {
        setMode(next);
        setError(null);
        spinTouchedRef.current = false;
        if (next === "new") setSpin(String(defaults?.extendNew ?? 0));
        else if (next === "review") setSpin(String(defaults?.extendReview ?? 0));
        else if (next === "cram") setSpin("100");
        else setSpin("1");
    };

    const spinRange = (): { min: number; max: number } => {
        if (mode === "new" || mode === "review") return { min: -DYN_MAX_SIZE, max: DYN_MAX_SIZE };
        if (mode === "forgot") return { min: 1, max: 30 };
        return { min: 1, max: DYN_MAX_SIZE };
    };

    const submit = async () => {
        if (busy) return;
        setError(null);
        const { min, max } = spinRange();
        const raw = Math.round(Number(spin));
        const value = Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : min;
        setSpin(String(value));
        const payload: Record<string, unknown> = { deckId };
        switch (mode) {
            case "new":
                payload.newLimitDelta = value;
                break;
            case "review":
                payload.reviewLimitDelta = value;
                break;
            case "forgot":
                payload.forgotDays = value;
                break;
            case "ahead":
                payload.reviewAheadDays = value;
                break;
            case "preview":
                payload.previewDays = value;
                break;
            case "cram":
                payload.cram = {
                    kind: cramKind,
                    cardLimit: value,
                    tagsToInclude: splitTagList(tagsInclude),
                    tagsToExclude: splitTagList(tagsExclude),
                };
                break;
        }
        setBusy(true);
        try {
            await anki.rpc("SchedulerService", "CustomStudy", payload);
            onClose();
            useAppStore.setState({ view: "decks" });
            await useAppStore.getState().openDeck(deckId);
            useAppStore.getState().notify("已创建自定义学习。", "success");
        } catch (err) {
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    const newInChildren = defaults?.availableNewInChildren ?? 0;
    const reviewInChildren = defaults?.availableReviewInChildren ?? 0;
    // `可用的新卡片：{countString}` comes from FTL custom-study-available-new-cards-2;
    // the child note is custom-study-available-child-count.
    const newAvailable =
        newInChildren > 0 ? `${defaults?.availableNew ?? 0} （子牌组中 ${newInChildren} 张）` : `${defaults?.availableNew ?? 0}`;
    const reviewAvailable =
        reviewInChildren > 0
            ? `${defaults?.availableReview ?? 0} （子牌组中 ${reviewInChildren} 张）`
            : `${defaults?.availableReview ?? 0}`;

    let title = "";
    let preSpin = "";
    let postSpin = "";
    switch (mode) {
        case "new":
            title = `可用的新卡片：${newAvailable}`;
            preSpin = "提升今日新卡片上限：";
            postSpin = "张卡片";
            break;
        case "review":
            title = `可用的复习卡片：${reviewAvailable}`;
            preSpin = "提升今日复习卡片上限：";
            postSpin = "张卡片";
            break;
        case "forgot":
            preSpin = "复习近期忘记的卡片";
            postSpin = "天";
            break;
        case "ahead":
            preSpin = "提前复习。日数：";
            postSpin = "天";
            break;
        case "preview":
            preSpin = "预览新添加的卡片。时间：近";
            postSpin = "天";
            break;
        case "cram":
            preSpin = "选择";
            postSpin = "张牌组中的卡片";
            break;
    }

    const range = spinRange();
    const spinId = mode === "new" ? "custom-study-amount-new" : `custom-study-spin-${mode}`;

    return (
        <Dialog
            open={open}
            title="自定义学习"
            onClose={onClose}
            width={332}
            height={380}
            testId="dialog-custom-study"
            className="custom-study-dialog"
            bodyClassName="custom-study-dialog__body"
            footer={
                <>
                    <Button icon={<CancelGlyph />} onClick={onClose} data-testid="custom-study-cancel">
                        取消
                    </Button>
                    <Button icon={<OkGlyph />} className="is-default" onClick={() => void submit()} disabled={busy} data-testid="custom-study-ok">
                        确定
                    </Button>
                </>
            }
        >
            <div className="custom-study">
                <div className="custom-study__modes" role="radiogroup" aria-label="自定义学习选项">
                    <Radio name="custom-study-mode" label="提升今日新卡片上限" checked={mode === "new"} onChange={() => selectMode("new")} />
                    <Radio name="custom-study-mode" label="提升今日复习卡片上限" checked={mode === "review"} onChange={() => selectMode("review")} />
                    <Radio name="custom-study-mode" label="复习忘记的卡片" checked={mode === "forgot"} onChange={() => selectMode("forgot")} />
                    <Radio name="custom-study-mode" label="提前复习" checked={mode === "ahead"} onChange={() => selectMode("ahead")} />
                    <Radio name="custom-study-mode" label="预览新卡片" checked={mode === "preview"} onChange={() => selectMode("preview")} />
                    <Radio name="custom-study-mode" label="按卡片状态或标签学习" checked={mode === "cram"} onChange={() => selectMode("cram")} />
                </div>
                <div className="custom-study__panel">
                    {title ? (
                        <div className="custom-study__title" data-testid="custom-study-title">
                            {title}
                        </div>
                    ) : null}
                    <div className="custom-study__row">
                        <label className="custom-study__pre" htmlFor={spinId}>
                            {preSpin}
                        </label>
                        <input
                            id={spinId}
                            data-testid="custom-study-spin"
                            className="ui-input custom-study__spin"
                            type="number"
                            min={range.min}
                            max={range.max}
                            step={1}
                            value={spin}
                            onChange={(e) => {
                                spinTouchedRef.current = true;
                                setSpin(e.target.value);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    void submit();
                                }
                            }}
                        />
                        <span className="custom-study__post">{postSpin}</span>
                    </div>
                    {mode === "cram" ? (
                        <>
                            <ul className="custom-study__cram-kinds" role="listbox" aria-label="卡片类型" data-testid="custom-study-cram-kinds">
                                {CRAM_KIND_OPTIONS.map((option) => (
                                    <li
                                        key={option.kind}
                                        role="option"
                                        aria-selected={cramKind === option.kind}
                                        data-testid={`custom-study-cram-kind-${option.kind}`}
                                        className={cn("custom-study__cram-kind", cramKind === option.kind && "is-selected")}
                                        onClick={() => setCramKind(option.kind)}
                                    >
                                        {option.label}
                                    </li>
                                ))}
                            </ul>
                            <div className="custom-study__row custom-study__row--tags">
                                <label className="custom-study__pre" htmlFor="custom-study-tags-include">
                                    需要学习的标签：
                                </label>
                                <Input
                                    id="custom-study-tags-include"
                                    data-testid="custom-study-tags-include"
                                    className="custom-study__tag-input"
                                    value={tagsInclude}
                                    onChange={(e) => setTagsInclude(e.target.value)}
                                />
                            </div>
                            <div className="custom-study__row custom-study__row--tags">
                                <label className="custom-study__pre" htmlFor="custom-study-tags-exclude">
                                    需要排除的标签：
                                </label>
                                <Input
                                    id="custom-study-tags-exclude"
                                    data-testid="custom-study-tags-exclude"
                                    className="custom-study__tag-input"
                                    value={tagsExclude}
                                    onChange={(e) => setTagsExclude(e.target.value)}
                                />
                            </div>
                        </>
                    ) : null}
                    {error ? (
                        <div className="dialog-error" role="alert" data-testid="custom-study-error">
                            {error}
                        </div>
                    ) : null}
                </div>
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Tools → 创建筛选牌组
 * ========================================================================== */

const FILTERED_FALLBACK_ORDER = [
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
];

function defaultFilteredName(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `Filtered Deck ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Create filtered deck dialog, modeled after forms/filtered_deck.ui (526x587). */
export function CreateFilteredDeckDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [name, setName] = useState("");
    const [search, setSearch] = useState("");
    const [search2, setSearch2] = useState("");
    const [limit, setLimit] = useState("100");
    const [limit2, setLimit2] = useState("20");
    const [order, setOrder] = useState("1");
    const [order2, setOrder2] = useState("1");
    const [reschedule, setReschedule] = useState(false);
    const [enableSecond, setEnableSecond] = useState(false);
    const [allowEmpty, setAllowEmpty] = useState(false);
    const [labels, setLabels] = useState<string[]>(FILTERED_FALLBACK_ORDER);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const baseRef = useRef<Record<string, unknown> | null>(null);

    useEffect(() => {
        if (!open) return;
        setError(null);
        setBusy(false);
        setSearch("");
        setSearch2("");
        setLimit("100");
        setLimit2("20");
        setOrder("1");
        setOrder2("1");
        setReschedule(false);
        setEnableSecond(false);
        setAllowEmpty(false);
        baseRef.current = null;
        let cancelled = false;
        void (async () => {
            try {
                const base = await anki.rpc<Record<string, unknown>>("DecksService", "GetOrCreateFilteredDeck", { did: 0 });
                if (cancelled) return;
                baseRef.current = base;
                const preset = typeof base.name === "string" && base.name.trim() ? base.name : defaultFilteredName();
                setName(preset);
            } catch {
                if (!cancelled) setName(defaultFilteredName());
            }
            try {
                const res = await anki.rpc<{ vals?: unknown }>("DecksService", "FilteredDeckOrderLabels", {});
                if (!cancelled && Array.isArray(res?.vals)) setLabels(res.vals.map(String));
            } catch {
                /* keep fallback labels */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open]);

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
            let base = baseRef.current;
            if (!base) {
                base = await anki.rpc<Record<string, unknown>>("DecksService", "GetOrCreateFilteredDeck", { did: 0 });
            }
            const terms = [
                {
                    search: search.trim(),
                    limit: Math.max(0, Math.floor(Number(limit) || 0)),
                    order: Number(order) || 0,
                },
            ];
            if (enableSecond && search2.trim()) {
                terms.push({
                    search: search2.trim(),
                    limit: Math.max(0, Math.floor(Number(limit2) || 0)),
                    order: Number(order2) || 0,
                });
            }
            const payload = {
                ...base,
                id: Number(base.id ?? 0),
                name: trimmed,
                allowEmpty,
                config: {
                    reschedule,
                    searchTerms: terms,
                },
            };
            await anki.rpc("DecksService", "AddOrUpdateFilteredDeck", payload);
            onClose();
            useAppStore.setState({ deckDataLoaded: false, view: "decks" });
            await useAppStore.getState().refreshAll();
            useAppStore.getState().notify("已创建筛选牌组。", "success");
        } catch (err) {
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    const orderOptions = labels.map((label, index) => ({ value: String(index), label }));

    return (
        <Dialog
            open={open}
            title="创建筛选牌组"
            icon={<AppIcon />}
            onClose={onClose}
            width={526}
            height={587}
            bodyClassName="cfd-body"
            testId="dialog-create-filtered"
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
                    <Button
                        className="is-default"
                        onClick={() => void submit()}
                        disabled={busy}
                        data-testid="create-filtered-ok"
                    >
                        创建筛选牌组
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
                            data-testid="filtered-name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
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
                            data-testid="filtered-search"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="例如：deck:日语 is:due"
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
                            data-testid="filtered-limit"
                            value={limit}
                            onChange={(e) => setLimit(e.target.value)}
                        />
                        <label className="cfd-row__label" htmlFor="filtered-order">
                            张卡片，选择方式
                        </label>
                        <Select
                            id="filtered-order"
                            className="cfd-select"
                            wrapperClassName="cfd-select-wrap"
                            data-testid="filtered-order"
                            value={order}
                            onChange={(e) => setOrder(e.target.value)}
                            options={orderOptions}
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
                                data-testid="filtered-search2"
                                value={search2}
                                onChange={(e) => setSearch2(e.target.value)}
                                placeholder="第二个筛选条件"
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
                                data-testid="filtered-limit2"
                                value={limit2}
                                onChange={(e) => setLimit2(e.target.value)}
                            />
                            <label className="cfd-row__label" htmlFor="filtered-order2">
                                张卡片，选择方式
                            </label>
                            <Select
                                id="filtered-order2"
                                className="cfd-select"
                                wrapperClassName="cfd-select-wrap"
                                data-testid="filtered-order2"
                                value={order2}
                                onChange={(e) => setOrder2(e.target.value)}
                                options={orderOptions}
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
                        <div className="dialog-error" role="alert" data-testid="filtered-error">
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
 * File → 恢复备份
 * ========================================================================== */

interface BackupEntry {
    name: string;
    size: number;
    mtimeMs: number;
}

function formatBytes(n: number): string {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function RestoreBackupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [loading, setLoading] = useState(true);
    const [backups, setBackups] = useState<BackupEntry[]>([]);
    const [selected, setSelected] = useState<string | null>(null);
    // Primary entry (restore_checks.py / File > 恢复备份): pick a backup FILE via the
    // browser's native file picker; the saved-backup list below is the web
    // substitute for browsing the Anki folder.
    const [uploadFile, setUploadFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tick, setTick] = useState(0);
    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        setError(null);
        setUploadFile(null);
        (async () => {
            try {
                try {
                    await anki.makeDir("/anki/backups");
                } catch {
                    /* already exists */
                }
                const entries = await anki.listDir("/anki/backups");
                const files = entries
                    .filter((e) => e.type === "file" && /\.(colpkg|apkg)$/i.test(e.name))
                    .map((e) => ({ name: e.name, size: e.size, mtimeMs: e.mtimeMs }))
                    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
                if (!cancelled) {
                    setBackups(files);
                    setSelected(files[0]?.name ?? null);
                }
            } catch (err) {
                if (!cancelled) setError(errorText(err));
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, tick]);

    const onPickFile = async (file: File | null | undefined) => {
        if (!file) return;
        setError(null);
        try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            setUploadFile({ name: file.name, bytes });
            setSelected(null);
        } catch (err) {
            setError(errorText(err));
        }
    };

    const runRestore = async (backupPath: string, cleanupPath?: string) => {
        const profileId = anki.getState().profileId;
        if (!profileId) {
            setError("尚未打开集合，无法恢复备份。");
            return;
        }
        setBusy(true);
        setError(null);
        const profileDir = `/anki/profiles/${profileId}`;
        const colFileName = `restore-${Date.now()}.collection.anki2`;
        const rootColPath = `/${colFileName}`;
        let importError: unknown = null;
        let reopenError: unknown = null;
        let copied = false;
        try {
            await anki.closeProfile();
            await anki.rpc("ImportExportService", "ImportCollectionPackage", {
                colPath: colFileName,
                backupPath,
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
        try {
            await anki.openProfile(profileId);
        } catch (err) {
            reopenError = err;
        }
        try {
            await anki.removeFile(rootColPath);
        } catch {
            /* best-effort cleanup */
        }
        if (cleanupPath) {
            try {
                await anki.removeFile(cleanupPath);
            } catch {
                /* best-effort cleanup of the uploaded copy */
            }
        }
        if (importError) {
            setBusy(false);
            setError(`恢复备份失败：${errorText(importError)}`);
            return;
        }
        if (reopenError) {
            setBusy(false);
            setError(`备份已导入，但重新打开集合失败：${errorText(reopenError)}`);
            return;
        }
        if (!copied) {
            setBusy(false);
            setError("恢复备份失败：未生成新的集合文件。");
            return;
        }
        setBusy(false);
        onClose();
        useAppStore.setState({
            activeDeckId: null,
            currentDeckId: null,
            overview: null,
            view: "decks",
            windows: [],
            activeWindowId: null,
            collapsedOverrides: {},
            deckDataLoaded: false,
        });
        await useAppStore.getState().refreshAll();
        useAppStore.getState().notify("已从备份恢复集合。", "success");
    };

    const restore = async () => {
        if (busy) return;
        if (uploadFile) {
            // Uploaded file: store it under /anki/backups first, then run the same
            // ImportCollectionPackage restore path as a saved backup.
            const stamp = Date.now();
            const safeName = `restore-upload-${stamp}-${uploadFile.name.replace(/[^\w.\-]/g, "_")}`;
            const target = `/anki/backups/${safeName}`;
            setBusy(true);
            setError(null);
            try {
                try {
                    await anki.makeDir("/anki/backups");
                } catch {
                    /* already exists */
                }
                await anki.writeFile(target, uploadFile.bytes);
                await anki.flush();
            } catch (err) {
                setBusy(false);
                setError(`读取备份文件失败：${errorText(err)}`);
                return;
            }
            setBusy(false);
            await runRestore(target, target);
            return;
        }
        if (selected) await runRestore(`/anki/backups/${selected}`);
    };

    const canRestore = !loading && !busy && (!!uploadFile || !!selected);

    return (
        <Dialog
            open={open}
            title="恢复备份"
            icon={<AppIcon />}
            onClose={onClose}
            width={520}
            testId="dialog-restore-backup"
            footer={
                <>
                    <Button onClick={() => setTick((v) => v + 1)} disabled={loading || busy}>
                        刷新
                    </Button>
                    <Button onClick={onClose} disabled={busy}>
                        取消
                    </Button>
                    <Button
                        className="is-default"
                        onClick={() => void restore()}
                        disabled={!canRestore}
                        data-testid="restore-backup-ok"
                    >
                        {busy ? "正在恢复…" : "恢复"}
                    </Button>
                </>
            }
        >
            <div className="dialog-stack" data-testid="restore-backup-body">
                {error ? (
                    <div className="dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
                <div className="restore-pick">
                    <div className="restore-pick__text">
                        选择之前创建的备份文件（.colpkg）。恢复备份将替换当前集合，且无法撤销。
                    </div>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".colpkg,.apkg"
                        className="restore-pick__file"
                        data-testid="restore-backup-file"
                        onChange={(e) => {
                            void onPickFile(e.target.files?.[0]);
                            e.target.value = "";
                        }}
                    />
                    <Button onClick={() => fileInputRef.current?.click()} disabled={busy} data-testid="restore-backup-choose-file">
                        选择备份文件…
                    </Button>
                </div>
                {uploadFile ? (
                    <div className="restore-confirm" role="alert" data-testid="restore-backup-confirm">
                        已选择备份文件「{uploadFile.name}」（{formatBytes(uploadFile.bytes.length)}）。点击「恢复」将用此备份替换当前集合，且无法撤销。
                    </div>
                ) : null}
                <div className="restore-saved">
                    <div className="restore-saved__head">
                        <span>或从已保存的备份恢复：</span>
                        <Button size="sm" onClick={() => setTick((v) => v + 1)} disabled={loading || busy} data-testid="restore-backup-refresh">
                            刷新列表
                        </Button>
                    </div>
                    {loading ? (
                        <div className="dialog-hint">正在读取备份列表…</div>
                    ) : backups.length === 0 ? (
                        <div className="dialog-hint">没有可用的已保存备份。可通过「文件 → 创建备份」生成一个 .colpkg 备份。</div>
                    ) : (
                        <ul className="restore-saved__list">
                            {backups.map((b) => (
                                <li key={b.name} className="restore-saved__item">
                                    <label className="restore-saved__label">
                                        <input
                                            type="radio"
                                            name="restore-backup-choice"
                                            value={b.name}
                                            checked={selected === b.name}
                                            onChange={() => {
                                                setSelected(b.name);
                                                setUploadFile(null);
                                            }}
                                        />
                                        <span className="restore-saved__name">{b.name}</span>
                                        <span className="restore-saved__meta">
                                            {formatBytes(b.size)} · {new Date(b.mtimeMs).toLocaleString("zh-CN")}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </Dialog>
    );
}
