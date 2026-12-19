import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Dialog, Input, Select, Textarea, cn } from "../../ui";
import type { SelectOption } from "../../ui";
import { StepsInput } from "./common";
import {
    DEFAULT_PRESET_ID,
    computeFsrsParams,
    computeOptimalRetention,
    effectiveFsrsParams,
    errorText,
    evaluateFsrsParams,
    getDeckOptions,
    getIgnoredBeforeCount,
    ignoreDateToMs,
    normalizeConfigInner,
    presetSearch,
    relearningStepsInDay,
    saveDeckOptions,
    simulateFsrsReview,
    simulateFsrsWorkload,
    type CurrentDeckLimits,
    type DeckConfig,
    type DeckConfigEntry,
    type DeckConfigInner,
    type DeckOptionsData,
    type SimulateFsrsRequest,
    type SimulateFsrsReviewResponse,
    type SimulateFsrsWorkloadResponse,
    type UpdateDeckConfigsRequest,
} from "./data";
import "./options.css";

/* ==========================================================================
 * Public props
 * ========================================================================== */

export interface DeckOptionsDialogProps {
    open: boolean;
    deckId: number;
    onClose: () => void;
    onSaved?: (deckId: number) => void;
}

export interface DeckOptionsPanelProps {
    deckId: number;
    onClose: () => void;
    onSaved?: (deckId: number) => void;
}

/* ==========================================================================
 * Choice tables (labels from core FTL core zh-CN, 26.11 wording)
 * ========================================================================== */

const GATHER_OPTIONS: SelectOption[] = [
    { value: "NEW_CARD_GATHER_PRIORITY_DECK", label: "按牌组顺序" },
    { value: "NEW_CARD_GATHER_PRIORITY_DECK_THEN_RANDOM_NOTES", label: "按牌组顺序，再随机排列笔记" },
    { value: "NEW_CARD_GATHER_PRIORITY_LOWEST_POSITION", label: "按位置升序" },
    { value: "NEW_CARD_GATHER_PRIORITY_HIGHEST_POSITION", label: "按位置降序" },
    { value: "NEW_CARD_GATHER_PRIORITY_RANDOM_NOTES", label: "随机排列笔记" },
    { value: "NEW_CARD_GATHER_PRIORITY_RANDOM_CARDS", label: "随机排列卡片" },
];

const SORT_OPTIONS: SelectOption[] = [
    { value: "NEW_CARD_SORT_ORDER_TEMPLATE", label: "先按卡片模板，再按抽取顺序" },
    { value: "NEW_CARD_SORT_ORDER_NO_SORT", label: "按抽取顺序" },
    { value: "NEW_CARD_SORT_ORDER_TEMPLATE_THEN_RANDOM", label: "先按卡片模板顺序，再随机" },
    { value: "NEW_CARD_SORT_ORDER_RANDOM_NOTE_THEN_TEMPLATE", label: "先随机排列笔记，再按卡片模板顺序" },
    { value: "NEW_CARD_SORT_ORDER_RANDOM_CARD", label: "随机排列" },
];

const MIX_OPTIONS: SelectOption[] = [
    { value: "REVIEW_MIX_MIX_WITH_REVIEWS", label: "学新与复习混合" },
    { value: "REVIEW_MIX_AFTER_REVIEWS", label: "先复习，后学新" },
    { value: "REVIEW_MIX_BEFORE_REVIEWS", label: "先学新，后复习" },
];

function reviewOrderOptions(fsrs: boolean): SelectOption[] {
    const base: SelectOption[] = [
        { value: "REVIEW_CARD_ORDER_DAY", label: "先按到期日期排序，再随机排序" },
        { value: "REVIEW_CARD_ORDER_DAY_THEN_DECK", label: "先按到期日期排序，再按牌组排序" },
        { value: "REVIEW_CARD_ORDER_DECK_THEN_DAY", label: "先按牌组排序，再按到期日期排序" },
        { value: "REVIEW_CARD_ORDER_INTERVALS_ASCENDING", label: "按间隔升序" },
        { value: "REVIEW_CARD_ORDER_INTERVALS_DESCENDING", label: "按间隔降序" },
    ];
    if (fsrs) {
        base.push(
            { value: "REVIEW_CARD_ORDER_EASE_DESCENDING", label: "简单卡片优先" },
            { value: "REVIEW_CARD_ORDER_EASE_ASCENDING", label: "困难卡片优先" },
            { value: "REVIEW_CARD_ORDER_RETRIEVABILITY_ASCENDING", label: "按记忆可保留性升序" },
            { value: "REVIEW_CARD_ORDER_RETRIEVABILITY_DESCENDING", label: "按记忆可保留降序" },
        );
    } else {
        base.push(
            { value: "REVIEW_CARD_ORDER_EASE_ASCENDING", label: "按简易度升序" },
            { value: "REVIEW_CARD_ORDER_EASE_DESCENDING", label: "按简易度降序" },
        );
    }
    base.push(
        { value: "REVIEW_CARD_ORDER_RELATIVE_OVERDUENESS", label: "按相对超期程度" },
        { value: "REVIEW_CARD_ORDER_RANDOM", label: "随机排列" },
        { value: "REVIEW_CARD_ORDER_ADDED", label: "按添加顺序" },
        { value: "REVIEW_CARD_ORDER_REVERSE_ADDED", label: "最后添加的优先" },
    );
    return base;
}

const INSERT_ORDER_OPTIONS: SelectOption[] = [
    { value: "NEW_CARD_INSERT_ORDER_DUE", label: "顺序插入（旧卡片在前）" },
    { value: "NEW_CARD_INSERT_ORDER_RANDOM", label: "随机插入" },
];

const LEECH_ACTION_OPTIONS: SelectOption[] = [
    { value: "LEECH_ACTION_SUSPEND", label: "暂停卡片" },
    { value: "LEECH_ACTION_TAG_ONLY", label: "仅加标签" },
];

const QUESTION_ACTION_OPTIONS: SelectOption[] = [
    { value: "QUESTION_ACTION_SHOW_ANSWER", label: "显示答案" },
    { value: "QUESTION_ACTION_SHOW_REMINDER", label: "显示提醒" },
];

const ANSWER_ACTION_OPTIONS: SelectOption[] = [
    { value: "ANSWER_ACTION_BURY_CARD", label: "搁置卡片" },
    { value: "ANSWER_ACTION_ANSWER_AGAIN", label: "回答「忘记」" },
    { value: "ANSWER_ACTION_ANSWER_HARD", label: "回答「困难」" },
    { value: "ANSWER_ACTION_ANSWER_GOOD", label: "回答「良好」" },
    { value: "ANSWER_ACTION_SHOW_REMINDER", label: "显示提醒" },
];

const EASY_DAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

const FSRS_BAD_FIT_WARNING =
    "健康检查：\nFSRS 难以预测您的记忆规律。建议：\n\n- 暂停或重制您反复遗忘的卡片\n- 保持评分按钮使用一致性（「困难」表示通过而非失败）\n- 先理解后记忆\n\n遵循建议后，通常数月内会有改善。";

const DEFAULT_EASY_DAYS = [1, 1, 1, 1, 1, 1, 1];

function snapEasyDay(value: number): number {
    if (!Number.isFinite(value)) return 1;
    if (value < 0.25) return 0;
    if (value < 0.75) return 0.5;
    return 1;
}

function easyDayLabel(value: number): string {
    if (value >= 0.999) return "正常";
    if (value >= 0.499) return "减少";
    return "最少";
}

/* ==========================================================================
 * Draft model & helpers
 * ========================================================================== */

interface PresetDraft {
    key: string;
    id: number;
    name: string;
    mtimeSecs?: number;
    usn?: number;
    useCount: number;
    isNew: boolean;
    config: DeckConfigInner;
    fsrsParamsText: string;
    fsrsParamsInvalid: boolean;
}

type SaveMode = "normal" | "children" | "computeAll";
type PromptMode = "add" | "clone" | "rename" | "delete";
interface PromptState {
    mode: PromptMode;
    text: string;
    error: string | null;
}

function cloneInner(inner: DeckConfigInner): DeckConfigInner {
    const copy: DeckConfigInner = { ...inner };
    copy.learnSteps = [...inner.learnSteps];
    copy.relearnSteps = [...inner.relearnSteps];
    copy.fsrsParams_4 = [...inner.fsrsParams_4];
    copy.fsrsParams_5 = [...inner.fsrsParams_5];
    copy.fsrsParams_6 = [...inner.fsrsParams_6];
    copy.easyDaysPercentages = [...inner.easyDaysPercentages];
    if (inner.other instanceof Uint8Array) copy.other = new Uint8Array(inner.other);
    return copy;
}

function formatParamsText(params: number[] | null | undefined): string {
    if (!params || params.length === 0) return "";
    return params.map((n) => n.toFixed(4)).join(", ");
}

function parseParamsText(text: string): { params: number[]; valid: boolean } {
    const trimmed = text.trim();
    if (!trimmed) return { params: [], valid: true };
    const tokens = trimmed.split(/[,\s]+/).filter(Boolean);
    const nums: number[] = [];
    for (const token of tokens) {
        const n = Number(token);
        if (!Number.isFinite(n)) return { params: [], valid: false };
        nums.push(n);
    }
    return { params: nums, valid: true };
}

function draftFromEntry(entry: DeckConfigEntry): PresetDraft {
    const config = cloneInner(normalizeConfigInner(entry.config.config));
    return {
        key: `id:${entry.config.id}`,
        id: entry.config.id,
        name: entry.config.name,
        mtimeSecs: entry.config.mtimeSecs,
        usn: entry.config.usn,
        useCount: entry.useCount,
        isNew: false,
        config,
        fsrsParamsText: formatParamsText(config.fsrsParams_6),
        fsrsParamsInvalid: false,
    };
}

function sortDrafts(drafts: PresetDraft[]): PresetDraft[] {
    return [...drafts].sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.key.localeCompare(b.key));
}

/* ==========================================================================
 * Shared UI primitives (26.11 card / row / switch / tabbed value look)
 * ========================================================================== */

function HelpGlyph() {
    return (
        <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="8" fill="var(--fg-subtle)" />
            <text
                x="9"
                y="12.8"
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="700"
                fontFamily="var(--font-ui)"
                fill="var(--canvas-elevated)"
            >
                ?
            </text>
        </svg>
    );
}

function GlobeGlyph() {
    return (
        <svg className="cfg-global-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <ellipse cx="8" cy="8" rx="2.8" ry="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M1.8 8h12.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
    );
}

function GlobalLabel({ title }: { title: ReactNode }) {
    return (
        <span className="cfg-global-label" title="该设置影响整个集合">
            {title}
            <GlobeGlyph />
        </span>
    );
}

/** 26.11 card: large title + circular "?" help button on the right. */
function ConfigCard({
    id,
    title,
    help,
    children,
}: {
    id: string;
    title: string;
    help?: string[];
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const helpText = help && help.length ? help.join("\n\n") : undefined;
    return (
        <section className="opts-card" data-testid={"deck-options-card-" + id} aria-label={title}>
            <header className="opts-card__header">
                <h2 className="opts-card__title">{title}</h2>
                <button
                    type="button"
                    className="opts-card__help"
                    aria-label={`${title} 帮助`}
                    aria-expanded={open}
                    title={helpText}
                    data-testid={"deck-options-help-" + id}
                    onClick={() => setOpen((v) => !v)}
                >
                    <HelpGlyph />
                </button>
            </header>
            {open && helpText ? (
                <div className="opts-card__help-pop" role="note" data-testid={"deck-options-help-pop-" + id}>
                    <div className="opts-card__help-text">{helpText}</div>
                    <div className="opts-card__help-links">
                        <a
                            href="https://docs.ankiweb.net/deck-options.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="opts-card__help-link"
                        >
                            打开使用手册
                        </a>
                        <button type="button" className="opts-card__help-close" onClick={() => setOpen(false)}>
                            关闭
                        </button>
                    </div>
                </div>
            ) : null}
            <div className="opts-card__body">{children}</div>
        </section>
    );
}

function FieldRow({
    label,
    title,
    children,
    stacked,
    className,
}: {
    label: ReactNode;
    title?: string;
    children: ReactNode;
    stacked?: boolean;
    className?: string;
}) {
    return (
        <div className={cn("cfg-row", stacked && "cfg-row--stacked", className)}>
            <div className="cfg-row__label" title={title}>
                {label}
            </div>
            <div className="cfg-row__control">{children}</div>
        </div>
    );
}

function Switch({
    checked,
    onChange,
    testId,
    ariaLabel,
    disabled,
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    testId?: string;
    ariaLabel?: string;
    disabled?: boolean;
}) {
    return (
        <label className={cn("cfg-switch", disabled && "is-disabled")}>
            <input
                type="checkbox"
                className="cfg-switch__input"
                checked={checked}
                disabled={disabled}
                aria-label={ariaLabel}
                data-testid={testId}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span className="cfg-switch__track" aria-hidden="true" />
        </label>
    );
}

function SwitchRow({
    label,
    title,
    global,
    checked,
    onChange,
    testId,
    disabled,
}: {
    label: string;
    title?: string;
    global?: boolean;
    checked: boolean;
    onChange: (checked: boolean) => void;
    testId?: string;
    disabled?: boolean;
}) {
    return (
        <div className="cfg-row cfg-row--switch">
            <div className="cfg-row__label" title={title}>
                {global ? <GlobalLabel title={label} /> : label}
            </div>
            <div className="cfg-row__control">
                <Switch checked={checked} onChange={onChange} testId={testId} ariaLabel={label} disabled={disabled} />
            </div>
        </div>
    );
}

function Warning({ text, tone = "warning" }: { text: string; tone?: "warning" | "info" }) {
    if (!text) return null;
    return (
        <div className={cn("cfg-warning", tone === "info" && "cfg-warning--info")} role="status">
            {text}
        </div>
    );
}

/** Numeric input with local text state (allows intermediate typing; clamps on blur). */
function NumInput({
    value,
    onChange,
    min,
    max,
    step = 1,
    disabled,
    testId,
    ariaLabel,
    suffix,
    decimals,
}: {
    value: number;
    onChange: (value: number) => void;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    testId?: string;
    ariaLabel?: string;
    suffix?: string;
    decimals?: number;
}) {
    const format = (v: number) => (Number.isFinite(v) ? (decimals != null ? v.toFixed(decimals) : String(v)) : "");
    const [text, setText] = useState(() => format(value));
    const lastProp = useRef(value);
    useEffect(() => {
        if (value !== lastProp.current) {
            lastProp.current = value;
            setText(format(value));
        }
    }, [value]);
    const commit = (raw: string, normalize: boolean) => {
        const n = Number(raw);
        if (raw.trim() === "" || !Number.isFinite(n)) {
            if (normalize) setText(format(value));
            return;
        }
        let next = n;
        if (normalize) {
            if (min != null && next < min) next = min;
            if (max != null && next > max) next = max;
            setText(format(next));
        }
        if (next !== value) {
            lastProp.current = next;
            onChange(next);
        }
    };
    return (
        <span className="cfg-input-wrap">
            <input
                type="number"
                className="cfg-input cfg-input--num"
                value={text}
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                data-testid={testId}
                aria-label={ariaLabel}
                onChange={(e) => {
                    setText(e.target.value);
                    commit(e.target.value, false);
                }}
                onBlur={(e) => commit(e.target.value, true)}
            />
            {suffix ? <span className="cfg-input-suffix">{suffix}</span> : null}
        </span>
    );
}

type Scope = "preset" | "deck" | "today";

function ScopeTabs({
    options,
    active,
    onSelect,
    ariaLabel,
}: {
    options: { key: Scope; label: string; testId?: string }[];
    active: Scope;
    onSelect: (scope: Scope) => void;
    ariaLabel?: string;
}) {
    return (
        <div className={cn("cfg-tabs", options.length === 2 && "cfg-tabs--two")} role="tablist" aria-label={ariaLabel}>
            {options.map((option) => (
                <button
                    key={option.key}
                    type="button"
                    role="tab"
                    aria-selected={active === option.key}
                    className={cn("cfg-tab", active === option.key && "is-active")}
                    data-testid={option.testId}
                    onClick={() => onSelect(option.key)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

const LIMITED_HELP: Record<string, string[]> = {};

/* ==========================================================================
 * Main panel
 * ========================================================================== */

export function DeckOptionsPanel({ deckId, onClose, onSaved }: DeckOptionsPanelProps) {
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const [data, setData] = useState<DeckOptionsData | null>(null);

    const [drafts, setDrafts] = useState<PresetDraft[]>([]);
    const [selectedKey, setSelectedKey] = useState<string>("");
    const [removedIds, setRemovedIds] = useState<number[]>([]);
    const [limits, setLimits] = useState<CurrentDeckLimits>({});

    const [fsrs, setFsrs] = useState(false);
    const [fsrsReschedule, setFsrsReschedule] = useState(false);
    const [fsrsHealthCheck, setFsrsHealthCheck] = useState(true);
    const [newCardsIgnoreReviewLimit, setNewCardsIgnoreReviewLimit] = useState(false);
    const [applyAllParentLimits, setApplyAllParentLimits] = useState(false);
    const [cardStateCustomizer, setCardStateCustomizer] = useState("");

    const [prompt, setPrompt] = useState<PromptState | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [savingMode, setSavingMode] = useState<SaveMode | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const newKeySeq = useRef(0);
    const nameInputRef = useRef<HTMLInputElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);

    const saving = savingMode !== null;

    // ---- load -------------------------------------------------------------
    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setLoadError(null);
        setData(null);
        setDrafts([]);
        setSelectedKey("");
        setRemovedIds([]);
        setLimits({});
        setPrompt(null);
        setMenuOpen(false);
        setSaveError(null);
        setFsrsReschedule(false);

        getDeckOptions(deckId)
            .then((loaded) => {
                if (cancelled) return;
                const initialDrafts = sortDrafts(loaded.presets.map(draftFromEntry));
                setData(loaded);
                setDrafts(initialDrafts);
                const current = initialDrafts.find((d) => d.id === loaded.currentConfigId) ?? initialDrafts[0];
                setSelectedKey(current ? current.key : "");
                setLimits({ ...loaded.limits });
                setFsrs(loaded.fsrs);
                setFsrsHealthCheck(loaded.fsrsHealthCheck);
                setNewCardsIgnoreReviewLimit(loaded.newCardsIgnoreReviewLimit);
                setApplyAllParentLimits(loaded.applyAllParentLimits);
                setCardStateCustomizer(loaded.cardStateCustomizer);
            })
            .catch((err) => {
                if (!cancelled) setLoadError(errorText(err));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [deckId, reloadTick]);

    useEffect(() => {
        if (prompt) {
            const timer = window.setTimeout(() => nameInputRef.current?.focus(), 0);
            return () => window.clearTimeout(timer);
        }
        return undefined;
    }, [prompt?.mode]);

    useEffect(() => {
        if (!menuOpen) return undefined;
        const onDocDown = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                setMenuOpen(false);
            }
        };
        document.addEventListener("mousedown", onDocDown, true);
        document.addEventListener("keydown", onKey, true);
        return () => {
            document.removeEventListener("mousedown", onDocDown, true);
            document.removeEventListener("keydown", onKey, true);
        };
    }, [menuOpen]);

    // ---- derived ----------------------------------------------------------
    const sortedDrafts = useMemo(() => sortDrafts(drafts), [drafts]);
    const selected = useMemo(
        () => drafts.find((d) => d.key === selectedKey) ?? sortedDrafts[0] ?? null,
        [drafts, selectedKey, sortedDrafts],
    );
    const selectedIsDefault = selected?.id === DEFAULT_PRESET_ID;

    // ---- mutations --------------------------------------------------------
    const updateSelectedConfig = useCallback(
        (patch: Partial<DeckConfigInner>) => {
            setDrafts((prev) => prev.map((d) => (d.key === selectedKey ? { ...d, config: { ...d.config, ...patch } } : d)));
        },
        [selectedKey],
    );

    const updateDraft = useCallback((key: string, patch: Partial<PresetDraft>) => {
        setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
    }, []);

    const selectPreset = (key: string) => {
        setSelectedKey(key);
        setSaveError(null);
        setPrompt(null);
    };

    const handleFsrsToggle = (checked: boolean) => {
        setFsrs(checked);
        if (!checked) setFsrsReschedule(false);
        setSaveError(null);
    };

    const nameTaken = (name: string, exceptKey?: string): boolean =>
        drafts.some((d) => d.key !== exceptKey && d.name.trim() === name);

    const openPrompt = (mode: PromptMode) => {
        setMenuOpen(false);
        if (!selected) return;
        if (mode === "delete") {
            if (selected.id === DEFAULT_PRESET_ID || drafts.length <= 1) return;
            setPrompt({ mode: "delete", text: selected.name, error: null });
            return;
        }
        if (mode === "add") {
            setPrompt({ mode: "add", text: "", error: null });
            return;
        }
        if (mode === "clone") {
            setPrompt({ mode: "clone", text: `${selected.name} 副本`, error: null });
            return;
        }
        setPrompt({ mode: "rename", text: selected.name, error: null });
    };

    const confirmPrompt = () => {
        if (!prompt || !selected) return;
        const name = prompt.text.trim();
        if (prompt.mode === "delete") {
            const key = selected.key;
            const ordered = sortDrafts(drafts);
            const idx = ordered.findIndex((d) => d.key === key);
            const remaining = ordered.filter((d) => d.key !== key);
            if (selected.id !== 0) {
                setRemovedIds((prev) => (prev.includes(selected.id) ? prev : [...prev, selected.id]));
            }
            setDrafts(remaining);
            const next = remaining[Math.min(Math.max(idx, 0), remaining.length - 1)] ?? remaining[0];
            setSelectedKey(next ? next.key : "");
            setPrompt(null);
            setSaveError(null);
            return;
        }
        if (!name) {
            setPrompt({ ...prompt, error: "名称不能为空。" });
            return;
        }
        if (prompt.mode === "rename") {
            if (selected.name.trim() !== name && nameTaken(name, selected.key)) {
                setPrompt({ ...prompt, error: "名称已存在。" });
                return;
            }
            updateDraft(selected.key, { name });
            setPrompt(null);
            setSaveError(null);
            return;
        }
        if (nameTaken(name)) {
            setPrompt({ ...prompt, error: "名称已存在。" });
            return;
        }
        const defaults = data?.defaults ?? normalizeConfigInner(undefined);
        const config = prompt.mode === "clone" ? cloneInner(selected.config) : cloneInner(defaults);
        const key = `new:${++newKeySeq.current}`;
        const draft: PresetDraft = {
            key,
            id: 0,
            name,
            useCount: 0,
            isNew: true,
            config,
            fsrsParamsText: formatParamsText(config.fsrsParams_6),
            fsrsParamsInvalid: false,
        };
        setDrafts((prev) => [...prev, draft]);
        setSelectedKey(key);
        setPrompt(null);
        setSaveError(null);
    };

    // ---- save -------------------------------------------------------------
    const handleSave = async (mode: SaveMode = "normal") => {
        if (!data || saving) return;
        setMenuOpen(false);
        setSaveError(null);

        if (drafts.some((d) => !d.name.trim())) {
            setSaveError("预设配置名称不能为空。");
            return;
        }
        const duplicate = drafts.find((d, i) => drafts.findIndex((o) => o.name.trim() === d.name.trim()) !== i);
        if (duplicate) {
            setSaveError(`预设配置名称「${duplicate.name}」重复，请先重命名。`);
            return;
        }
        const invalidParams = drafts.find((d) => d.fsrsParamsInvalid);
        if (invalidParams) {
            setSelectedKey(invalidParams.key);
            setSaveError("FSRS 参数必须为用半角逗号「,」分隔的数字，或留空以使用默认值。");
            return;
        }
        if (!selected) return;
        if (mode === "computeAll" && !fsrs) {
            setSaveError("请您先启用 FSRS。");
            return;
        }

        const ordered = sortDrafts(drafts);
        const selectedDraft = ordered.find((d) => d.key === selected.key) ?? selected;
        const configs: DeckConfig[] = ordered
            .filter((d) => d.key !== selectedDraft.key)
            .map((d) => ({
                id: d.id,
                name: d.name.trim(),
                mtimeSecs: d.mtimeSecs,
                usn: d.usn,
                config: cloneInner(d.config),
            }));
        configs.push({
            id: selectedDraft.id,
            name: selectedDraft.name.trim(),
            mtimeSecs: selectedDraft.mtimeSecs,
            usn: selectedDraft.usn,
            config: cloneInner(selectedDraft.config),
        });

        const request: UpdateDeckConfigsRequest = {
            targetDeckId: data.deckId,
            configs,
            removedConfigIds: removedIds,
            mode:
                mode === "children"
                    ? "UPDATE_DECK_CONFIGS_MODE_APPLY_TO_CHILDREN"
                    : mode === "computeAll"
                      ? "UPDATE_DECK_CONFIGS_MODE_COMPUTE_ALL_PARAMS"
                      : "UPDATE_DECK_CONFIGS_MODE_NORMAL",
            cardStateCustomizer,
            limits: { ...limits },
            newCardsIgnoreReviewLimit,
            applyAllParentLimits,
            fsrs,
            fsrsReschedule: fsrs ? fsrsReschedule : false,
            fsrsHealthCheck,
        };

        setSavingMode(mode);
        try {
            await saveDeckOptions(request);
        } catch (err) {
            setSaveError(`保存失败：${errorText(err)}`);
            setSavingMode(null);
            return;
        }
        setSavingMode(null);
        try {
            onSaved?.(data.deckId);
        } finally {
            onClose();
        }
    };

    const requestClose = () => {
        if (saving) return;
        onClose();
    };

    // ---- render -----------------------------------------------------------
    const topbar = (
        <div className="opts-config-topbar" data-testid="deck-options-topbar">
            <div className="opts-config-topbar-inner">
            <select
                className="opts-config-select"
                aria-label="预设配置"
                data-testid="deck-options-preset-select"
                value={selected?.key ?? ""}
                disabled={saving || loading || !selected}
                onChange={(e) => selectPreset(e.target.value)}
            >
                {sortedDrafts.map((draft) => (
                    <option key={draft.key} value={draft.key}>
                        {draft.name} ({`已有 ${Math.max(0, draft.isNew ? 0 : draft.useCount)} 个牌组使用`})
                    </option>
                ))}
            </select>
            <div className="opts-save-group" ref={menuRef}>
                <button
                    type="button"
                    className="opts-save-btn"
                    onClick={() => void handleSave("normal")}
                    disabled={saving || loading || !data}
                    data-testid="deck-options-save"
                >
                    {saving ? "正在保存…" : "保存"}
                </button>
                <button
                    type="button"
                    className="opts-save-caret"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label="更多保存选项"
                    disabled={saving || loading || !data}
                    data-testid="deck-options-save-menu"
                    onClick={() => setMenuOpen((v) => !v)}
                >
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <path d="M1.5 3.5L5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                </button>
                {menuOpen ? (
                    <div className="opts-save-menu" role="menu" data-testid="deck-options-save-menu-popover">
                        <button type="button" role="menuitem" className="opts-save-menu__item" data-testid="deck-options-preset-add" onClick={() => openPrompt("add")}>
                            新增预设配置
                        </button>
                        <button type="button" role="menuitem" className="opts-save-menu__item" data-testid="deck-options-preset-clone" onClick={() => openPrompt("clone")}>
                            复制预设配置
                        </button>
                        <button type="button" role="menuitem" className="opts-save-menu__item" data-testid="deck-options-preset-rename" onClick={() => openPrompt("rename")}>
                            重命名预设配置
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="opts-save-menu__item"
                            disabled={!selected || selectedIsDefault || sortedDrafts.length <= 1}
                            data-testid="deck-options-preset-delete"
                            onClick={() => openPrompt("delete")}
                        >
                            删除预设配置
                        </button>
                        <div className="opts-save-menu__divider" role="separator" />
                        <button
                            type="button"
                            role="menuitem"
                            className="opts-save-menu__item"
                            data-testid="deck-options-save-to-children"
                            onClick={() => void handleSave("children")}
                        >
                            保存至所有子牌组
                        </button>
                    </div>
                ) : null}
            </div>
            </div>
        </div>
    );

    const promptModal = prompt ? (
        <div
            className="opts-modal-backdrop"
            data-testid="deck-options-prompter"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) setPrompt(null);
            }}
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setPrompt(null);
                }
            }}
        >
            <div className="opts-modal" role="dialog" aria-modal="true" aria-label={prompt.mode === "delete" ? "删除预设配置" : "预设配置"}>
                {prompt.mode === "delete" ? (
                    <>
                        <div className="opts-modal__title">删除预设配置</div>
                        <div className="opts-modal__text" data-testid="deck-options-preset-delete-text">
                            确定删除「{selected?.name}」吗？
                        </div>
                        {!data?.schemaModified && selected && selected.id !== 0 ? (
                            <div className="opts-modal__note">
                                此变更需强制单向同步。如有在其他设备上的变更尚未同步至此设备，请同步后再进行变更。
                            </div>
                        ) : null}
                        <div className="opts-modal__actions">
                            <Button variant="danger" onClick={confirmPrompt} data-testid="deck-options-preset-delete-confirm">
                                删除
                            </Button>
                            <Button onClick={() => setPrompt(null)} data-testid="deck-options-preset-delete-cancel">
                                取消
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="opts-modal__title">
                            {prompt.mode === "add" ? "新增预设配置" : prompt.mode === "clone" ? "复制预设配置" : "重命名预设配置"}
                        </div>
                        <label className="opts-modal__label" htmlFor="opts-config-name-input">
                            名称
                        </label>
                        <Input
                            id="opts-config-name-input"
                            ref={nameInputRef}
                            value={prompt.text}
                            invalid={Boolean(prompt.error)}
                            data-testid="deck-options-preset-name"
                            onChange={(e) => setPrompt({ ...prompt, text: e.target.value, error: null })}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    confirmPrompt();
                                } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setPrompt(null);
                                }
                            }}
                        />
                        {prompt.error ? (
                            <div className="opts-modal__error" role="alert">
                                {prompt.error}
                            </div>
                        ) : null}
                        <div className="opts-modal__actions">
                            <Button variant="primary" onClick={confirmPrompt} data-testid="deck-options-preset-confirm">
                                确定
                            </Button>
                            <Button onClick={() => setPrompt(null)} data-testid="deck-options-preset-cancel">
                                取消
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    ) : null;

    return (
        <div className="opts-deck-panel opts-deck-panel--config" data-testid="deck-options-panel">
            {topbar}
            {saveError ? (
                <div className="opts-config-error" data-testid="deck-options-error">
                    <div role="alert">{saveError}</div>
                    <button type="button" onClick={() => setSaveError(null)} aria-label="关闭">
                        ×
                    </button>
                </div>
            ) : null}
            {loading ? (
                <div className="opts-panel__state">
                    <div className="opts-loading">
                        <span className="opts-spinner" aria-hidden="true" />
                        正在加载牌组选项…
                    </div>
                </div>
            ) : loadError ? (
                <div className="opts-panel__state">
                    <div className="opts-error" role="alert">
                        <span>{`无法加载牌组选项：${loadError}`}</span>
                        <Button size="sm" onClick={() => setReloadTick((n) => n + 1)}>
                            重试
                        </Button>
                    </div>
                </div>
            ) : !data || !selected ? (
                <div className="opts-panel__state">
                    <div className="opts-notice opts-notice--info">没有可编辑的预设配置。</div>
                </div>
            ) : (
                <div className="opts-config-scroll" data-testid="deck-options-scroll">
                    <div className="opts-config-cards">
                        <div className="opts-config-col">
                        <DailyLimitsCard
                            config={selected.config}
                            onPatch={updateSelectedConfig}
                            limits={limits}
                            onLimitsChange={setLimits}
                            newCardsIgnoreReviewLimit={newCardsIgnoreReviewLimit}
                            onNewCardsIgnoreReviewLimit={setNewCardsIgnoreReviewLimit}
                            applyAllParentLimits={applyAllParentLimits}
                            onApplyAllParentLimits={setApplyAllParentLimits}
                        />
                        <NewOptionsCard config={selected.config} fsrs={fsrs} onPatch={updateSelectedConfig} />
                        <LapseOptionsCard config={selected.config} fsrs={fsrs} onPatch={updateSelectedConfig} />
                        <DisplayOrderCard config={selected.config} fsrs={fsrs} onPatch={updateSelectedConfig} />
                        <FsrsCard
                            key={selected.key}
                            fsrs={fsrs}
                            onFsrsToggle={handleFsrsToggle}
                            draft={selected}
                            onPatch={updateSelectedConfig}
                            defaultsParams={data.defaults.fsrsParams_6}
                            presetName={selected.name}
                            presetId={selected.id}
                            isNewPreset={selected.isNew || selected.id === 0}
                            fsrsReschedule={fsrsReschedule}
                            onFsrsReschedule={setFsrsReschedule}
                            fsrsHealthCheck={fsrsHealthCheck}
                            onFsrsHealthCheck={setFsrsHealthCheck}
                            fsrsParamsText={selected.fsrsParamsText}
                            fsrsParamsInvalid={selected.fsrsParamsInvalid}
                            onFsrsParamsText={(text) => {
                                const parsed = parseParamsText(text);
                                setDrafts((prev) =>
                                    prev.map((d) =>
                                        d.key === selected.key
                                            ? {
                                                  ...d,
                                                  fsrsParamsText: text,
                                                  fsrsParamsInvalid: !parsed.valid,
                                                  config: parsed.valid ? { ...d.config, fsrsParams_6: parsed.params } : d.config,
                                              }
                                            : d,
                                    ),
                                );
                            }}
                            onSetParams={(params) => {
                                setDrafts((prev) =>
                                    prev.map((d) =>
                                        d.key === selected.key
                                            ? {
                                                  ...d,
                                                  fsrsParamsText: formatParamsText(params),
                                                  fsrsParamsInvalid: false,
                                                  config: { ...d.config, fsrsParams_6: [...params] },
                                              }
                                            : d,
                                    ),
                                );
                            }}
                            limits={limits}
                            onLimitsChange={setLimits}
                            newCardsIgnoreReviewLimit={newCardsIgnoreReviewLimit}
                            daysSinceLastOptimize={data.daysSinceLastFsrsOptimize}
                            legacyEvaluate={data.fsrsLegacyEvaluate}
                            onOptimizeAll={() => void handleSave("computeAll")}
                            saving={saving}
                        />
                        </div>
                        <div className="opts-config-col">
                        <BuryCard config={selected.config} onPatch={updateSelectedConfig} />
                        <AudioCard config={selected.config} onPatch={updateSelectedConfig} />
                        <TimerCard config={selected.config} onPatch={updateSelectedConfig} />
                        <AutoAdvanceCard config={selected.config} onPatch={updateSelectedConfig} />
                        <EasyDaysCard
                            config={selected.config}
                            onPatch={updateSelectedConfig}
                            defaults={data.defaults.easyDaysPercentages.length === 7 ? data.defaults.easyDaysPercentages : DEFAULT_EASY_DAYS}
                            fsrs={fsrs}
                            fsrsReschedule={fsrsReschedule}
                        />
                        <AdvancedCard
                            config={selected.config}
                            fsrs={fsrs}
                            onPatch={updateSelectedConfig}
                            presetName={selected.name}
                            presetIsNew={selected.isNew || selected.id === 0}
                            cardStateCustomizer={cardStateCustomizer}
                            onCardStateCustomizer={setCardStateCustomizer}
                        />
                        </div>
                    </div>
                </div>
            )}
            {promptModal}
        </div>
    );
}

/**
 * Modal wrapper kept for external integrations. The app now hosts
 * `DeckOptionsPanel` in the full-screen `ScreenLayer` (800x800 client area).
 */
export function DeckOptionsDialog({ open, deckId, onClose, onSaved }: DeckOptionsDialogProps) {
    return (
        <Dialog
            open={open}
            title="牌组选项"
            onClose={onClose}
            width="min(960px, 94vw)"
            height="min(900px, 90vh)"
            className="opts-dialog opts-dialog--deck-options"
            bodyClassName="opts-dialog__body opts-dialog__body--config"
            testId="deck-options-dialog"
        >
            <DeckOptionsPanel deckId={deckId} onClose={onClose} onSaved={onSaved} />
        </Dialog>
    );
}

/* ==========================================================================
 * Card: 每日上限
 * ========================================================================== */

function DailyLimitsCard({
    config,
    onPatch,
    limits,
    onLimitsChange,
    newCardsIgnoreReviewLimit,
    onNewCardsIgnoreReviewLimit,
    applyAllParentLimits,
    onApplyAllParentLimits,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
    limits: CurrentDeckLimits;
    onLimitsChange: (next: CurrentDeckLimits) => void;
    newCardsIgnoreReviewLimit: boolean;
    onNewCardsIgnoreReviewLimit: (value: boolean) => void;
    applyAllParentLimits: boolean;
    onApplyAllParentLimits: (value: boolean) => void;
}) {
    // 26.11 scope tabs: 预设配置 / 当前牌组 / 仅限今日. Scopes are independent:
    // switching tabs never mutates limits, and editing one scope only writes that
    // scope's own override (e.g. a deck override and a today override coexist and
    // are both saved). The ↺ button clears only the active scope's override.
    const [newScope, setNewScope] = useState<Scope>(() =>
        limits.newTodayActive && limits.newToday != null ? "today" : limits.new != null ? "deck" : "preset",
    );
    const [reviewScope, setReviewScope] = useState<Scope>(() =>
        limits.reviewTodayActive && limits.reviewToday != null ? "today" : limits.review != null ? "deck" : "preset",
    );

    const presetNew = config.newPerDay;
    const presetReview = config.reviewsPerDay;
    const newDeckOverride = limits.new != null;
    const newTodayOverride = Boolean(limits.newTodayActive) && limits.newToday != null;
    const reviewDeckOverride = limits.review != null;
    const reviewTodayOverride = Boolean(limits.reviewTodayActive) && limits.reviewToday != null;
    const newToday = limits.newToday;
    const reviewToday = limits.reviewToday;

    // Effective values (innermost scope wins): today override, else deck override, else preset.
    const effectiveNew = newTodayOverride && newToday != null ? newToday : limits.new ?? presetNew;
    const effectiveReview = reviewTodayOverride && reviewToday != null ? reviewToday : limits.review ?? presetReview;

    // Shown value for the active scope: that scope's own override, else fallback
    // (preset for 预设配置/当前牌组; current effective value for 仅限今日).
    const newValue =
        newScope === "preset"
            ? presetNew
            : newScope === "deck"
              ? limits.new ?? presetNew
              : newTodayOverride && newToday != null
                ? newToday
                : limits.new ?? presetNew;
    const reviewValue =
        reviewScope === "preset"
            ? presetReview
            : reviewScope === "deck"
              ? limits.review ?? presetReview
              : reviewTodayOverride && reviewToday != null
                ? reviewToday
                : limits.review ?? presetReview;

    const selectNewScope = (tab: Scope) => {
        if (tab !== newScope) setNewScope(tab);
    };
    const selectReviewScope = (tab: Scope) => {
        if (tab !== reviewScope) setReviewScope(tab);
    };

    const setNewValue = (v: number) => {
        if (newScope === "preset") onPatch({ newPerDay: v });
        else if (newScope === "deck") onLimitsChange({ ...limits, new: v });
        else onLimitsChange({ ...limits, newToday: v, newTodayActive: true });
    };
    const setReviewValue = (v: number) => {
        if (reviewScope === "preset") onPatch({ reviewsPerDay: v });
        else if (reviewScope === "deck") onLimitsChange({ ...limits, review: v });
        else onLimitsChange({ ...limits, reviewToday: v, reviewTodayActive: true });
    };

    const resetNewOverride = () => {
        const next: CurrentDeckLimits = { ...limits };
        if (newScope === "deck") {
            delete next.new;
        } else if (newScope === "today") {
            delete next.newToday;
            next.newTodayActive = false;
        }
        onLimitsChange(next);
    };
    const resetReviewOverride = () => {
        const next: CurrentDeckLimits = { ...limits };
        if (reviewScope === "deck") {
            delete next.review;
        } else if (reviewScope === "today") {
            delete next.reviewToday;
            next.reviewTodayActive = false;
        }
        onLimitsChange(next);
    };
    const newCanReset = newScope === "deck" ? newDeckOverride : newScope === "today" ? newTodayOverride : false;
    const reviewCanReset = reviewScope === "deck" ? reviewDeckOverride : reviewScope === "today" ? reviewTodayOverride : false;

    const expectedReviews = Math.min(9999, Math.round(effectiveNew) * 10);
    const reviewsTooLow = expectedReviews > effectiveReview;

    const scopeTabs = (kind: "new" | "review", active: Scope, onSelect: (s: Scope) => void, label: string) => (
        <ScopeTabs
            options={[
                { key: "preset", label: "预设配置", testId: `deck-options-${kind}-limit-scope-preset` },
                { key: "deck", label: "当前牌组", testId: `deck-options-${kind}-limit-scope-deck` },
                { key: "today", label: "仅限今日", testId: `deck-options-${kind}-limit-scope-today` },
            ]}
            active={active}
            onSelect={onSelect}
            ariaLabel={label}
        />
    );

    return (
        <ConfigCard
            id="daily"
            title="每日上限"
            help={[
                "当有新卡片可供学习时，单日可学习新卡片的最大数量。因学习新卡片会增加短期复习量，单日新卡学习上限应设为单日复习上限的 10 倍以下。",
                "「预设配置」对所有使用此预设的牌组生效；「当前牌组」仅覆盖此牌组；「仅限今日」只在今天生效，次日自动失效。",
                "默认情况下，复习上限适用于新卡片，当复习已经达到上限时将不会出现新卡片。如果启用该选项，则新卡片的出现不受复习上限的限制。",
                "默认情况下，高层牌组的每日上限并不会影响您在低层子牌组上的学习。如果启用该选项，上限将使用顶层牌组的设置。",
            ]}
        >
            <div className="cfg-limit-row">
                <div className="cfg-limit-row__label" title="当有新卡片可供学习时，单日可学习新卡片的最大数量。因学习新卡片会增加短期复习量，单日新卡学习上限应设为单日复习上限的 10 倍以下。">
                    每日新卡片的上限（张/天）
                </div>
                <div className="cfg-limit-row__control">
                    {scopeTabs("new", newScope, selectNewScope, "新卡片上限作用范围")}
                    <div className="cfg-limit-input-row">
                        <NumInput
                            value={newValue}
                            onChange={setNewValue}
                            min={0}
                            max={9999}
                            testId={
                                newScope === "preset"
                                    ? "deck-options-new-per-day"
                                    : newScope === "deck"
                                      ? "deck-options-new-limit-deck"
                                      : "deck-options-new-limit-today"
                            }
                            ariaLabel="每日新卡片的上限"
                        />
                        {newCanReset ? (
                            <button
                                type="button"
                                className="cfg-reset-btn"
                                title="清除此范围的覆盖值，恢复使用上一级设置"
                                aria-label="清除覆盖"
                                data-testid="deck-options-new-limit-reset"
                                onClick={resetNewOverride}
                            >
                                ↺
                            </button>
                        ) : null}
                    </div>
                </div>
            </div>
            <div className="cfg-limit-row">
                <div className="cfg-limit-row__label" title="复习上限同样会影响新卡片：若已达复习上限，则不再展示新卡片。">
                    每日复习的上限（次/天）
                </div>
                <div className="cfg-limit-row__control">
                    {scopeTabs("review", reviewScope, selectReviewScope, "复习上限作用范围")}
                    <div className="cfg-limit-input-row">
                        <NumInput
                            value={reviewValue}
                            onChange={setReviewValue}
                            min={0}
                            max={9999}
                            testId={
                                reviewScope === "preset"
                                    ? "deck-options-reviews-per-day"
                                    : reviewScope === "deck"
                                      ? "deck-options-review-limit-deck"
                                      : "deck-options-review-limit-today"
                            }
                            ariaLabel="每日复习的上限"
                        />
                        {reviewCanReset ? (
                            <button
                                type="button"
                                className="cfg-reset-btn"
                                title="清除此范围的覆盖值，恢复使用上一级设置"
                                aria-label="清除覆盖"
                                data-testid="deck-options-review-limit-reset"
                                onClick={resetReviewOverride}
                            >
                                ↺
                            </button>
                        ) : null}
                    </div>
                </div>
            </div>
            {reviewsTooLow ? (
                <Warning text={`若每天新增 ${Math.round(effectiveNew)} 张新卡片，复习上限至少应设为 ${expectedReviews}。`} />
            ) : null}
            <SwitchRow
                label="新卡片不受复习上限影响"
                global
                title="默认情况下，复习上限适用于新卡片，当复习已经达到上限时将不会出现新卡片。如果启用该选项，则新卡片的出现不受复习上限的限制。该设置将影响整个集合。"
                checked={newCardsIgnoreReviewLimit}
                onChange={onNewCardsIgnoreReviewLimit}
                testId="deck-options-new-ignore-review-limit"
            />
            <SwitchRow
                label="使用顶层牌组的上限"
                global
                title="默认情况下，高层牌组的每日上限并不会影响您在低层子牌组上的学习。如果启用该选项，上限将使用顶层牌组的设置。该设置将影响整个集合。"
                checked={applyAllParentLimits}
                onChange={onApplyAllParentLimits}
                testId="deck-options-apply-all-parent-limits"
            />
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 新卡片
 * ========================================================================== */

function NewOptionsCard({
    config,
    fsrs,
    onPatch,
}: {
    config: DeckConfigInner;
    fsrs: boolean;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    const lastStepMinutes = config.learnSteps.length ? config.learnSteps[config.learnSteps.length - 1]! : 0;
    const lastStepDays = lastStepMinutes / 60 / 24;
    const stepsTooLargeForFsrs = fsrs && lastStepDays >= 1;
    const lastStepAboveGraduating = lastStepDays > config.graduatingIntervalGood;
    const easyAboveGood = config.graduatingIntervalEasy < config.graduatingIntervalGood;
    return (
        <ConfigCard
            id="new"
            title="新卡片"
            help={[
                "间隔之间请用空格分隔。第一个间隔为选择「重来」后再次展示的间隔，第二个间隔为选择「良好」后进入下一阶段的间隔；通过所有阶段后卡片转为复习卡片。间隔可设为分钟（5m）、小时（1h）、天（1d）或秒（30s）。",
                "在最后一个学习阶段选择「良好」后，再次展示卡片的间隔天数。当选择「简单」直接跳过学习后，再次展示卡片的间隔天数。",
                "控制添加新卡片的位置（到期序号）。学习时将先展示到期序号较小的卡片。更改此选项将自动更新现存新卡片的位置。",
            ]}
        >
            <FieldRow
                label="初学间隔"
                title="间隔之间请用空格分隔。第一个间隔为选择「重来」后再次展示的间隔，第二个间隔为选择「良好」后进入下一阶段的间隔；通过所有阶段后卡片转为复习卡片。间隔可设为分钟（5m）、小时（1h）、天（1d）或秒（30s）。"
            >
                <StepsInput
                    value={config.learnSteps}
                    onChange={(steps) => onPatch({ learnSteps: steps })}
                    ariaLabel="初学间隔"
                    testId="deck-options-learn-steps"
                />
            </FieldRow>
            {stepsTooLargeForFsrs ? <Warning text="FSRS 启用时，不推荐设置超过一天的学习阶段间隔。" /> : null}
            {!fsrs ? (
                <>
                    <FieldRow label="「毕业」卡片再现间隔" title="在最后一个学习阶段选择「良好」后，再次展示卡片的间隔天数。">
                        <NumInput
                            value={config.graduatingIntervalGood}
                            onChange={(v) => onPatch({ graduatingIntervalGood: v })}
                            min={1}
                            max={36500}
                            testId="deck-options-graduating-good"
                            ariaLabel="毕业间隔"
                        />
                    </FieldRow>
                    {lastStepAboveGraduating ? <Warning text="毕业卡片再现间隔不应少于最后一个学习阶段的时长。" /> : null}
                    <FieldRow label="「简单」卡片再现间隔" title="当选择「简单」直接跳过学习后，再次展示卡片的间隔天数。">
                        <NumInput
                            value={config.graduatingIntervalEasy}
                            onChange={(v) => onPatch({ graduatingIntervalEasy: v })}
                            min={1}
                            max={36500}
                            testId="deck-options-graduating-easy"
                            ariaLabel="简单间隔"
                        />
                    </FieldRow>
                    {easyAboveGood ? <Warning text="「简单」卡片再现间隔不应少于毕业卡片再现间隔。" /> : null}
                </>
            ) : null}
            <FieldRow
                label="插入位置"
                title="控制添加新卡片的位置（到期序号）。学习时将先展示到期序号较小的卡片。更改此选项将自动更新现存新卡片的位置。"
                className="cfg-row--md"
            >
                <Select
                    options={INSERT_ORDER_OPTIONS}
                    value={String(config.newCardInsertOrder)}
                    onChange={(e) => onPatch({ newCardInsertOrder: e.target.value })}
                    aria-label="插入位置"
                    data-testid="deck-options-insert-order"
                />
            </FieldRow>
            {config.newCardInsertOrder === "NEW_CARD_INSERT_ORDER_RANDOM" ? (
                <Warning text="新卡片将按随机顺序插入。若启用 V3 排程算法，这可能会影响新卡片的展示顺序。" />
            ) : null}
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 遗忘
 * ========================================================================== */

function LapseOptionsCard({
    config,
    fsrs,
    onPatch,
}: {
    config: DeckConfigInner;
    fsrs: boolean;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    const lastStepMinutes = config.relearnSteps.length ? config.relearnSteps[config.relearnSteps.length - 1]! : 0;
    const lastStepDays = lastStepMinutes / 60 / 24;
    const stepsTooLargeForFsrs = fsrs && lastStepDays >= 1;
    const stepsExceedMinimum = !fsrs && lastStepDays > config.minimumLapseInterval;
    return (
        <ConfigCard
            id="lapses"
            title="遗忘"
            help={[
                "间隔之间请用空格分隔。复习卡片选择「重来」后，将按这些间隔重新学习；留空则按最小间隔直接回到复习队列。间隔可设为分钟（10m）、小时（1h）、天（1d）或秒（30s）。",
                "复习卡片选择「重来」后的最小间隔天数。",
                "卡片连续遗忘达到此次数后，将被标记为记忆难点（leech）。",
                "卡片被判定为记忆难点时执行的操作：暂停卡片或仅添加 leech 标签。",
            ]}
        >
            <FieldRow
                label="重学间隔"
                title="间隔之间请用空格分隔。复习卡片选择「重来」后，将按这些间隔重新学习；留空则按最小间隔直接回到复习队列。间隔可设为分钟（10m）、小时（1h）、天（1d）或秒（30s）。"
            >
                <StepsInput
                    value={config.relearnSteps}
                    onChange={(steps) => onPatch({ relearnSteps: steps })}
                    ariaLabel="重学间隔"
                    testId="deck-options-relearn-steps"
                />
            </FieldRow>
            {stepsTooLargeForFsrs ? <Warning text="FSRS 启用时，不推荐设置超过一天的学习阶段间隔。" /> : null}
            {!fsrs ? (
                <>
                    <FieldRow label="最小间隔" title="复习卡片选择「重来」后的最小间隔天数。">
                        <NumInput
                            value={config.minimumLapseInterval}
                            onChange={(v) => onPatch({ minimumLapseInterval: v })}
                            min={1}
                            max={36500}
                            testId="deck-options-minimum-lapse"
                            ariaLabel="最小间隔"
                        />
                    </FieldRow>
                    {stepsExceedMinimum ? <Warning text="最小遗忘间隔不应少于最后一个重学阶段的时长。" /> : null}
                </>
            ) : null}
            <FieldRow label="记忆难点（leech）阈值" title="卡片连续遗忘达到此次数后，将被标记为记忆难点（leech）。">
                <NumInput
                    value={config.leechThreshold}
                    onChange={(v) => onPatch({ leechThreshold: v })}
                    min={1}
                    max={9999}
                    testId="deck-options-leech-threshold"
                    ariaLabel="记忆难点阈值"
                />
            </FieldRow>
            <FieldRow label="记忆难点（leech）处理" title="卡片被判定为记忆难点时执行的操作：暂停卡片或仅添加 leech 标签。">
                <Select
                    options={LEECH_ACTION_OPTIONS}
                    value={String(config.leechAction)}
                    onChange={(e) => onPatch({ leechAction: e.target.value })}
                    aria-label="记忆难点处理"
                    data-testid="deck-options-leech-action"
                />
            </FieldRow>
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 展示顺序
 * ========================================================================== */

function DisplayOrderCard({
    config,
    fsrs,
    onPatch,
}: {
    config: DeckConfigInner;
    fsrs: boolean;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    const orderOptions = useMemo(() => reviewOrderOptions(fsrs), [fsrs]);
    return (
        <ConfigCard
            id="order"
            title="展示顺序"
            help={[
                "「按牌组顺序」：按顺序从每个子牌组中抽取卡片；「按位置升序」：旧卡片优先；「按位置降序」：新卡片优先；「随机排列笔记」：先随机排列笔记再抽取其所有卡片；「随机排列卡片」：以随机顺序抽取卡片。",
                "控制抽取到的新卡片以何种顺序展示。",
                "何时显示与复习卡片关联的新卡。何时展示跨日的正在（重新）学习的卡片。复习上限先应用于跨日学习的卡片，再应用于复习卡片。",
                "默认情况下将按卡片等待时间长短顺序展示卡片；当有积压卡片时，等待最久的卡片将第一个出现。",
            ]}
        >
            <FieldRow
                label="新卡片抽取顺序"
                title="「按牌组顺序」：按顺序从每个子牌组中抽取卡片；「按位置升序」：旧卡片优先；「按位置降序」：新卡片优先；「随机排列笔记」：先随机排列笔记再抽取其所有卡片；「随机排列卡片」：以随机顺序抽取卡片。"
            >
                <Select
                    options={GATHER_OPTIONS}
                    value={String(config.newCardGatherPriority)}
                    onChange={(e) => onPatch({ newCardGatherPriority: e.target.value })}
                    aria-label="新卡片抽取顺序"
                    data-testid="deck-options-gather-priority"
                />
            </FieldRow>
            <FieldRow label="新卡片排列顺序" title="控制抽取到的新卡片以何种顺序展示。">
                <Select
                    options={SORT_OPTIONS}
                    value={String(config.newCardSortOrder)}
                    onChange={(e) => onPatch({ newCardSortOrder: e.target.value })}
                    aria-label="新卡片排列顺序"
                    data-testid="deck-options-sort-order"
                />
            </FieldRow>
            <FieldRow label="新学/复习的先后顺序" title="何时显示与复习卡片关联的新卡。">
                <Select
                    options={MIX_OPTIONS}
                    value={String(config.newMix)}
                    onChange={(e) => onPatch({ newMix: e.target.value })}
                    aria-label="新学与复习的先后顺序"
                    data-testid="deck-options-new-mix"
                />
            </FieldRow>
            <FieldRow
                label="跨日卡片展示顺序"
                title="何时展示跨日的正在（重新）学习的卡片。复习上限先应用于跨日学习的卡片，再应用于复习卡片。"
            >
                <Select
                    options={MIX_OPTIONS}
                    value={String(config.interdayLearningMix)}
                    onChange={(e) => onPatch({ interdayLearningMix: e.target.value })}
                    aria-label="跨日卡片展示顺序"
                    data-testid="deck-options-interday-mix"
                />
            </FieldRow>
            <FieldRow
                label="复习卡片排列顺序"
                title="默认情况下将按卡片等待时间长短顺序展示卡片；当有积压卡片时，等待最久的卡片将第一个出现。"
            >
                <Select
                    options={orderOptions}
                    value={String(config.reviewOrder)}
                    onChange={(e) => onPatch({ reviewOrder: e.target.value })}
                    aria-label="复习卡片排列顺序"
                    data-testid="deck-options-review-order"
                />
            </FieldRow>
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 搁置 / 音频 / 计时器 / 自动前进
 * ========================================================================== */

function BuryCard({
    config,
    onPatch,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    return (
        <ConfigCard
            id="bury"
            title="搁置"
            help={[
                "同一笔记中的其他「新卡片」是否推迟到第二天。同一笔记中其他「待复习」卡片是否推迟到第二天。同一笔记中其他学习间隔大于 1 天的「学习中」卡片是否推迟到第二天。",
            ]}
        >
            <SwitchRow
                label="搁置新的关联卡片到次日"
                title="同一笔记中的其他「新卡片」是否推迟到第二天。"
                checked={config.buryNew}
                onChange={(v) => onPatch({ buryNew: v })}
                testId="deck-options-bury-new"
            />
            <SwitchRow
                label="搁置待复习的关联卡片到次日"
                title="同一笔记中其他「待复习」卡片是否推迟到第二天。"
                checked={config.buryReviews}
                onChange={(v) => onPatch({ buryReviews: v })}
                testId="deck-options-bury-reviews"
            />
            <SwitchRow
                label="搁置跨日学习中的关联卡片到次日"
                title="同一笔记中其他学习间隔大于 1 天的「学习中」卡片是否推迟到第二天。"
                checked={config.buryInterdayLearning}
                onChange={(v) => onPatch({ buryInterdayLearning: v })}
                testId="deck-options-bury-interday"
            />
        </ConfigCard>
    );
}

function AudioCard({
    config,
    onPatch,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    return (
        <ConfigCard
            id="audio"
            title="音频"
            help={[
                "启用后，音频将不会自动播放。可通过点击音频播放按钮或使用重播动作来手动播放音频。",
                "如查看答案时进行了重播操作，是否需包含问题的音频。",
            ]}
        >
            <SwitchRow
                label="不自动播放音频"
                title="启用后，音频将不会自动播放。可通过点击音频播放按钮或使用重播动作来手动播放音频。"
                checked={config.disableAutoplay}
                onChange={(v) => onPatch({ disableAutoplay: v })}
                testId="deck-options-disable-autoplay"
            />
            <SwitchRow
                label="重播答案时跳过问题"
                title="如查看答案时进行了重播操作，是否需包含问题的音频。"
                checked={config.skipQuestionWhenReplayingAnswer}
                onChange={(v) => onPatch({ skipQuestionWhenReplayingAnswer: v })}
                testId="deck-options-skip-question-replay"
            />
        </ConfigCard>
    );
}

function TimerCard({
    config,
    onPatch,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    const warning = config.capAnswerTimeToSecs > 60 ? "当保持问题均简短时，排程可更有效率。" : "";
    return (
        <ConfigCard
            id="timer"
            title="计时器"
            help={[
                "单次复习可记录的最大秒数。若回答时间超此限制（如离开屏幕前），卡片的回答时长将记录为此项设置的时长。",
                "在学习界面上显示一个计时器，记录学习每张卡片所用的时间。显示答案后是否停止屏幕计时器。不会影响统计数据。",
            ]}
        >
            <FieldRow
                label="回答时间记录上限（秒）"
                title="单次复习可记录的最大秒数。若回答时间超此限制（如离开屏幕前），卡片的回答时长将记录为此项设置的时长。"
            >
                <NumInput
                    value={config.capAnswerTimeToSecs}
                    onChange={(v) => onPatch({ capAnswerTimeToSecs: v })}
                    min={0}
                    max={3600}
                    testId="deck-options-cap-answer-time"
                    ariaLabel="回答时间记录上限"
                />
            </FieldRow>
            {warning ? <Warning text={warning} /> : null}
            <SwitchRow
                label="显示屏幕计时器"
                title="在学习界面上显示一个计时器，记录学习每张卡片所用的时间。"
                checked={config.showTimer}
                onChange={(v) => onPatch({ showTimer: v })}
                testId="deck-options-show-timer"
            />
            <SwitchRow
                label="显示答案后停止屏幕计时器"
                title="显示答案后是否停止屏幕计时器。不会影响统计数据。"
                checked={config.stopTimerOnAnswer}
                onChange={(v) => onPatch({ stopTimerOnAnswer: v })}
                testId="deck-options-stop-timer-on-answer"
            />
        </ConfigCard>
    );
}

function AutoAdvanceCard({
    config,
    onPatch,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
}) {
    return (
        <ConfigCard
            id="auto-advance"
            title="自动前进"
            help={[
                "启用自动前进时，自动显示答案前等待的秒数。设置为 0 以禁用。",
                "启用自动前进时，应用答案面操作前等待的秒数。设置为 0 以禁用。",
                "等待音频播放完毕再自动应用问题面或答案面操作。",
                "问题显示已超时后执行的自动操作。在自动展示下一张卡片前对当前卡片执行的操作。",
            ]}
        >
            <FieldRow
                label="自动显示答案前等待秒数"
                title="启用自动前进时，自动显示答案前等待的秒数。设置为 0 以禁用。"
            >
                <NumInput
                    value={config.secondsToShowQuestion}
                    onChange={(v) => onPatch({ secondsToShowQuestion: v })}
                    min={0}
                    max={600}
                    step={0.1}
                    decimals={1}
                    testId="deck-options-seconds-to-show-question"
                    ariaLabel="自动显示答案前等待秒数"
                />
            </FieldRow>
            <FieldRow
                label="显示答案后自动操作前等待秒数"
                title="启用自动前进时，应用答案面操作前等待的秒数。设置为 0 以禁用。"
            >
                <NumInput
                    value={config.secondsToShowAnswer}
                    onChange={(v) => onPatch({ secondsToShowAnswer: v })}
                    min={0}
                    max={600}
                    step={0.1}
                    decimals={1}
                    testId="deck-options-seconds-to-show-answer"
                    ariaLabel="显示答案后自动操作前等待秒数"
                />
            </FieldRow>
            <SwitchRow
                label="等待音频播放完毕"
                title="等待音频播放完毕再自动应用问题面或答案面操作。"
                checked={config.waitForAudio}
                onChange={(v) => onPatch({ waitForAudio: v })}
                testId="deck-options-wait-for-audio"
            />
            <FieldRow label="问题面操作" title="问题显示已超时后执行的自动操作。">
                <Select
                    options={QUESTION_ACTION_OPTIONS}
                    value={String(config.questionAction)}
                    onChange={(e) => onPatch({ questionAction: e.target.value })}
                    aria-label="问题面操作"
                    data-testid="deck-options-question-action"
                />
            </FieldRow>
            <FieldRow label="答案面操作" title="在显示答案并过去一段时间后执行的操作。">
                <Select
                    options={ANSWER_ACTION_OPTIONS}
                    value={String(config.answerAction)}
                    onChange={(e) => onPatch({ answerAction: e.target.value })}
                    aria-label="答案面操作"
                    data-testid="deck-options-answer-action"
                />
            </FieldRow>
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 轻松日 (always visible, like 26.11; positioned after Auto Advance)
 * ========================================================================== */

function EasyDaysCard({
    config,
    onPatch,
    defaults,
    fsrs,
    fsrsReschedule,
}: {
    config: DeckConfigInner;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
    defaults: number[];
    fsrs: boolean;
    fsrsReschedule: boolean;
}) {
    const base = defaults.length === 7 ? defaults : DEFAULT_EASY_DAYS;
    const values = config.easyDaysPercentages.length === 7 ? config.easyDaysPercentages : base;
    const setDay = (index: number, raw: number) => {
        const next = [...values];
        next[index] = snapEasyDay(raw);
        onPatch({ easyDaysPercentages: next });
    };
    const hasNormal = values.some((v) => v >= 0.999);
    const changed = values.some((v, i) => Math.abs(v - (base[i] ?? 1)) > 1e-6);
    return (
        <ConfigCard
            id="easy-days"
            title="轻松日"
            help={[
                "指定每周中希望减少复习量的日子。设置为「最少」或「减少」的日子会降低新卡与复习卡的安排量。",
                "需在 FSRS 设置中启用「更改时将卡片重新排程」才会将已经复习过的卡片重新排程。",
            ]}
        >
            <div className="opts-easy-days" data-testid="deck-options-easy-days">
                <div className="opts-easy-days__head" aria-hidden="true">
                    <span />
                    <span className="opts-easy-days__scale">
                        <span>最少</span>
                        <span>减少</span>
                        <span>正常</span>
                    </span>
                </div>
                {EASY_DAYS.map((day, index) => {
                    const value = values[index] ?? 1;
                    return (
                        <div className="opts-easy-days__row" key={day}>
                            <span className="opts-easy-days__day">{day}</span>
                            <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.5}
                                value={value}
                                className="opts-easy-days__range"
                                aria-label={day + " 轻松日"}
                                title={day + "：" + easyDayLabel(value)}
                                data-testid={"deck-options-easy-day-" + String(index)}
                                onChange={(e) => setDay(index, Number(e.target.value))}
                            />
                            <span className="opts-easy-days__value cfg-sr-only" data-testid={"deck-options-easy-day-value-" + String(index)}>
                                {easyDayLabel(value)}
                            </span>
                        </div>
                    );
                })}
            </div>
            {!hasNormal ? <Warning text="至少一天应设置为「正常」。" /> : null}
            {changed && !(fsrs && fsrsReschedule) ? (
                <Warning text="需在 FSRS 设置中启用「更改时将卡片重新排程」才会将已经复习过的卡片重新排程。" />
            ) : null}
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: FSRS (switch + desired retention + params/optimize + simulator)
 * ========================================================================== */

type OptimizeTone = "info" | "warning" | "success" | "error";

function FsrsCard({
    fsrs,
    onFsrsToggle,
    draft,
    onPatch,
    defaultsParams,
    presetName,
    isNewPreset,
    fsrsReschedule,
    onFsrsReschedule,
    fsrsHealthCheck,
    onFsrsHealthCheck,
    fsrsParamsText,
    fsrsParamsInvalid,
    onFsrsParamsText,
    onSetParams,
    limits,
    onLimitsChange,
    newCardsIgnoreReviewLimit,
    daysSinceLastOptimize,
    legacyEvaluate,
    onOptimizeAll,
    saving,
}: {
    fsrs: boolean;
    onFsrsToggle: (checked: boolean) => void;
    draft: PresetDraft;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
    defaultsParams: number[];
    presetName: string;
    presetId: number;
    isNewPreset: boolean;
    fsrsReschedule: boolean;
    onFsrsReschedule: (checked: boolean) => void;
    fsrsHealthCheck: boolean;
    onFsrsHealthCheck: (checked: boolean) => void;
    fsrsParamsText: string;
    fsrsParamsInvalid: boolean;
    onFsrsParamsText: (text: string) => void;
    onSetParams: (params: number[]) => void;
    limits: CurrentDeckLimits;
    onLimitsChange: (next: CurrentDeckLimits) => void;
    newCardsIgnoreReviewLimit: boolean;
    daysSinceLastOptimize: number;
    legacyEvaluate: boolean;
    onOptimizeAll: () => void;
    saving: boolean;
}) {
    const config = draft.config;
    const [drScope, setDrScope] = useState<Scope>(() => (limits.desiredRetention != null ? "deck" : "preset"));
    const [optimizing, setOptimizing] = useState(false);
    const [evaluating, setEvaluating] = useState(false);
    const [optimizeMsg, setOptimizeMsg] = useState<{ tone: OptimizeTone; text: string } | null>(null);

    const hasDrOverride = limits.desiredRetention != null;
    const effectiveDesiredRetention = limits.desiredRetention ?? config.desiredRetention;
    // 预设配置 shows the preset value; 当前牌组 shows its own override, else the preset value.
    const drPercent = Math.round((drScope === "preset" ? config.desiredRetention : effectiveDesiredRetention) * 100);
    const effectiveDrPercent = Math.round(effectiveDesiredRetention * 100);
    const drWarning =
        effectiveDrPercent < 80
            ? "您的期望记忆保留率过低，可能导致复习间隔过长。"
            : effectiveDrPercent > 95
              ? "您的期望记忆保留率过高，可能导致复习间隔过短。"
              : "";

    const effectiveParams = useMemo(() => effectiveFsrsParams(config, defaultsParams), [config, defaultsParams]);
    const presetDefaultSearch = useMemo(() => presetSearch(presetName), [presetName]);
    const explicitSearch = config.paramSearch.trim();
    const search = explicitSearch || presetDefaultSearch;
    const paramsEmpty = fsrsParamsText.trim() === "";

    // Independent scopes: switching tabs only changes what is displayed; editing
    // 预设配置 never removes a deck override and vice versa. The ↺ button clears
    // the deck override explicitly.
    const selectDrScope = (tab: Scope) => {
        if (tab !== drScope) setDrScope(tab);
    };
    const setDrPercent = (v: number) => {
        const fraction = Math.min(0.99, Math.max(0.7, v / 100));
        if (drScope === "preset") onPatch({ desiredRetention: fraction });
        else onLimitsChange({ ...limits, desiredRetention: fraction });
    };
    const resetDrOverride = () => {
        const next: CurrentDeckLimits = { ...limits };
        delete next.desiredRetention;
        onLimitsChange(next);
    };

    // ---- optimization / evaluate -----------------------------------------
    const handleOptimize = async () => {
        if (optimizing || evaluating) return;
        if (!fsrs) {
            setOptimizeMsg({ tone: "warning", text: "请您先启用 FSRS。" });
            return;
        }
        if (isNewPreset && !explicitSearch) {
            setOptimizeMsg({ tone: "warning", text: "请先保存预设配置的更改，再优化 FSRS 参数。" });
            return;
        }
        setOptimizing(true);
        setOptimizeMsg(null);
        try {
            const current = effectiveParams;
            const resp = await computeFsrsParams({
                search,
                currentParams: current,
                ignoreRevlogsBeforeMs: ignoreDateToMs(config.ignoreRevlogsBeforeDate),
                numOfRelearningSteps: relearningStepsInDay(config.relearnSteps),
                healthCheck: fsrsHealthCheck,
            });
            const same =
                resp.params.length > 0 &&
                current.length === resp.params.length &&
                current.every((n, i) => n.toFixed(4) === resp.params[i]!.toFixed(4));
            const alreadyOptimal = same || resp.params.length === 0;
            const parts: string[] = [];
            if (resp.fsrsItems === 0) {
                parts.push("未找到复习记录。确保此预设已分配给您想要优化的所有牌组（包括子牌组），然后重试。");
            } else if (alreadyOptimal) {
                parts.push("当前 FSRS 参数已为最佳。");
            } else {
                onSetParams(resp.params);
                parts.push(
                    `已根据 ${resp.fsrsItems} 个复习条目计算出新的 FSRS 参数（${resp.params.length} 个），请点击「保存」以应用。`,
                );
            }
            if (resp.healthCheckPassed === true) parts.push("健康检查：FSRS 已良好适配您的记忆。");
            else if (resp.healthCheckPassed === false) parts.push(FSRS_BAD_FIT_WARNING);
            setOptimizeMsg({
                tone: resp.fsrsItems === 0 ? "warning" : alreadyOptimal ? "info" : "success",
                text: parts.join("\n\n"),
            });
        } catch (err) {
            setOptimizeMsg({ tone: "error", text: `优化失败：${errorText(err)}` });
        } finally {
            setOptimizing(false);
        }
    };

    const handleEvaluate = async () => {
        if (optimizing || evaluating) return;
        if (!fsrs) return;
        if (isNewPreset && !explicitSearch) {
            setOptimizeMsg({ tone: "warning", text: "请先保存预设配置的更改，再优化 FSRS 参数。" });
            return;
        }
        setEvaluating(true);
        setOptimizeMsg(null);
        try {
            const resp = await evaluateFsrsParams({
                params: effectiveParams,
                search,
                ignoreRevlogsBeforeMs: ignoreDateToMs(config.ignoreRevlogsBeforeDate),
            });
            setOptimizeMsg({
                tone: "info",
                text: `评估结果：对数损失（log loss）${resp.logLoss.toFixed(4)}，RMSE ${resp.rmseBins.toFixed(4)}。`,
            });
        } catch (err) {
            setOptimizeMsg({ tone: "error", text: `评估失败：${errorText(err)}` });
        } finally {
            setEvaluating(false);
        }
    };

    // ---- simulator --------------------------------------------------------
    const [simOpen, setSimOpen] = useState(false);
    const [simDays, setSimDays] = useState(365);
    const [simDeckSize, setSimDeckSize] = useState(0);
    const [simDr, setSimDr] = useState(() => Math.round(effectiveDesiredRetention * 100));
    const [simNewLimit, setSimNewLimit] = useState(() => config.newPerDay);
    const [simReviewLimit, setSimReviewLimit] = useState(() => config.reviewsPerDay);
    const [simRunning, setSimRunning] = useState<"review" | "workload" | "optimal" | null>(null);
    const [simError, setSimError] = useState<string | null>(null);
    const [reviewSim, setReviewSim] = useState<SimulateFsrsReviewResponse | null>(null);
    const [workloadSim, setWorkloadSim] = useState<{ data: SimulateFsrsWorkloadResponse; days: number } | null>(null);
    const [optimalRetention, setOptimalRetention] = useState<number | null>(null);

    const buildSimRequest = (): SimulateFsrsRequest => ({
        params: effectiveParams,
        desiredRetention: Math.min(0.99, Math.max(0.7, simDr / 100)),
        deckSize: simDeckSize,
        daysToSimulate: simDays,
        newLimit: simNewLimit,
        reviewLimit: simReviewLimit,
        maxInterval: config.maximumReviewInterval,
        search,
        newCardsIgnoreReviewLimit,
        easyDaysPercentages:
            config.easyDaysPercentages.length === 7 ? [...config.easyDaysPercentages] : [...DEFAULT_EASY_DAYS],
        reviewOrder: config.reviewOrder,
        suspendAfterLapseCount: config.leechAction === "LEECH_ACTION_SUSPEND" ? config.leechThreshold : undefined,
        historicalRetention: config.historicalRetention,
        learningStepCount: config.learnSteps.length,
        relearningStepCount: config.relearnSteps.length,
    });

    const runSimulation = async (kind: "review" | "workload" | "optimal") => {
        if (simRunning) return;
        if (!fsrs) {
            setSimError("请您先启用 FSRS。");
            return;
        }
        setSimError(null);
        setSimRunning(kind);
        try {
            const request = buildSimRequest();
            if (kind === "review") {
                const resp = await simulateFsrsReview(request);
                setReviewSim(resp);
            } else if (kind === "workload") {
                const resp = await simulateFsrsWorkload(request);
                setWorkloadSim({ data: resp, days: simDays });
            } else {
                const value = await computeOptimalRetention(request);
                setOptimalRetention(value);
            }
        } catch (err) {
            const message = errorText(err);
            setSimError(
                /no cards to simulate/i.test(message)
                    ? "当前搜索条件下没有可模拟的卡片。请先添加卡片，或在「模拟中添加的新卡片数」中填入大于 0 的数量。"
                    : message,
            );
        } finally {
            setSimRunning(null);
        }
    };

    const clearSimulation = () => {
        setReviewSim(null);
        setWorkloadSim(null);
        setOptimalRetention(null);
        setSimError(null);
    };

    const hasSimResult = reviewSim != null || workloadSim != null || optimalRetention != null;

    return (
        <ConfigCard
            id="fsrs"
            title="FSRS"
            help={[
                "自由间隔重复调度算法（FSRS）是 Anki 传统 SuperMemo 2 (SM-2) 算法的替代。通过更准确地确定您忘记卡片的可能性，它可以帮助您在相同时间内记住更多的内容。",
                "启用 FSRS 排程：此设置影响整个集合并作用于所有牌组的预设配置。启用后，SuperMemo 2 相关的间隔选项将被隐藏。",
                "默认值 0.9 会以您在下一次复习时有 90% 的回忆成功概率为目标将卡片进行排程。如果您增加数值，Anki 会增加展示卡片的频率；如果您降低数值，Anki 会降低展示卡片的频率，您也可能会遗忘更多的卡片。",
                "FSRS 参数影响如何将卡片进行排程。建议使用「优化当前预设」按钮来更新这些参数；也可以留空以使用默认参数。",
            ]}
        >
            <SwitchRow
                label="FSRS"
                global
                title="启用 FSRS 排程：此设置影响整个集合并作用于所有牌组的预设配置。启用后，SuperMemo 2 相关的间隔选项将被隐藏。"
                checked={fsrs}
                onChange={onFsrsToggle}
                testId="deck-options-fsrs"
            />
            {fsrs ? (
                <>
                    <FieldRow
                        label="期望的记忆保留率"
                        title="默认值 0.9 会以您在下一次复习时有 90% 的回忆成功概率为目标将卡片进行排程。如果您增加数值，Anki 会增加展示卡片的频率；如果您降低数值，Anki 会降低展示卡片的频率，您也可能会遗忘更多的卡片。"
                    >
                        <div className="cfg-limit-control">
                            <ScopeTabs
                                options={[
                                    { key: "preset", label: "预设配置", testId: "deck-options-desired-retention-scope-preset" },
                                    { key: "deck", label: "当前牌组", testId: "deck-options-desired-retention-scope-deck" },
                                ]}
                                active={drScope}
                                onSelect={selectDrScope}
                                ariaLabel="期望记忆保留率作用范围"
                            />
                            <div className="cfg-limit-input-row">
                                <NumInput
                                    value={drPercent}
                                    onChange={setDrPercent}
                                    min={70}
                                    max={99}
                                    suffix="%"
                                    testId={drScope === "preset" ? "deck-options-desired-retention" : "deck-options-desired-retention-deck"}
                                    ariaLabel="期望的记忆保留率"
                                />
                                {drScope === "deck" && hasDrOverride ? (
                                    <button
                                        type="button"
                                        className="cfg-reset-btn"
                                        title="清除此范围的覆盖值，恢复使用上一级设置"
                                        aria-label="清除覆盖"
                                        data-testid="deck-options-desired-retention-reset"
                                        onClick={resetDrOverride}
                                    >
                                        ↺
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    </FieldRow>
                    <div className="cfg-inline-actions">
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => setSimOpen(true)}
                            disabled={simRunning !== null}
                            data-testid="deck-options-fsrs-help-decide"
                        >
                            帮我决定（实验性）
                        </Button>
                    </div>
                    {drWarning ? <Warning text={drWarning} /> : null}

                    <FieldRow
                        label="FSRS 参数"
                        title="FSRS 参数影响如何将卡片进行排程。建议使用「优化当前预设」按钮来更新这些参数；也可以留空以使用默认参数。"
                        stacked
                    >
                        <Textarea
                            rows={3}
                            value={fsrsParamsText}
                            invalid={fsrsParamsInvalid}
                            className="cfg-params"
                            spellCheck={false}
                            placeholder="默认参数（请定期使用「优化当前预设」以便 FSRS 更好地适应您的记忆）"
                            aria-label="FSRS 参数"
                            data-testid="deck-options-fsrs-params"
                            onChange={(e) => onFsrsParamsText(e.target.value)}
                        />
                        {fsrsParamsInvalid ? (
                            <div className="cfg-field-error" role="alert">
                                参数必须设定为用半角逗号「,」分隔的数字，或留空以使用默认值。
                            </div>
                        ) : null}
                        <div className="cfg-params-actions">
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onSetParams([])}
                                disabled={paramsEmpty}
                                data-testid="deck-options-fsrs-reset-params"
                            >
                                恢复默认参数
                            </Button>
                        </div>
                    </FieldRow>
                    <div className="cfg-params-search">
                        <Input
                            type="text"
                            value={config.paramSearch}
                            placeholder={presetDefaultSearch}
                            aria-label="用于优化与模拟的卡片搜索"
                            data-testid="deck-options-fsrs-param-search"
                            onChange={(e) => onPatch({ paramSearch: e.target.value })}
                        />
                    </div>

                    <SwitchRow
                        label="更改时将卡片重新排程"
                        global
                        title="此选项影响整个集合，并且不会被保存。启用后，当您启用 FSRS 或优化参数时，卡片的到期时间将被更改；根据您设置的期望记忆保留率，这可能会导致大量卡片到期，因此首次从 SM-2 切换时不推荐开启。"
                        checked={fsrsReschedule}
                        onChange={onFsrsReschedule}
                        testId="deck-options-fsrs-reschedule"
                    />
                    {fsrsReschedule ? (
                        <Warning text="此选项影响整个集合，并且不会被保存。启用后，当您启用 FSRS 或优化参数时，卡片的到期时间将被更改；根据您设置的期望记忆保留率，这可能会导致大量卡片到期，因此首次从 SM-2 切换时不推荐开启。" />
                    ) : null}
                    <SwitchRow
                        label="优化时检查健康状况（较慢）"
                        global
                        title="健康状况检查仅在「优化当前预设」时执行；启用后会额外检查 FSRS 对您记忆规律的拟合程度。"
                        checked={fsrsHealthCheck}
                        onChange={onFsrsHealthCheck}
                        testId="deck-options-fsrs-health-check"
                    />

                    <div className="cfg-inline-actions">
                        <Button
                            variant="primary"
                            onClick={() => void handleOptimize()}
                            disabled={optimizing || evaluating || saving}
                            data-testid="deck-options-fsrs-optimize"
                        >
                            {optimizing ? "正在优化…" : "优化当前预设"}
                        </Button>
                        {legacyEvaluate ? (
                            <Button
                                variant="primary"
                                onClick={() => void handleEvaluate()}
                                disabled={evaluating || optimizing || saving}
                                data-testid="deck-options-fsrs-evaluate"
                            >
                                {evaluating ? "正在评估…" : "评估"}
                            </Button>
                        ) : null}
                    </div>
                    {optimizing ? (
                        <div className="cfg-status" role="status">
                            正在分析复习历史并计算参数，请稍候…
                        </div>
                    ) : null}
                    {optimizeMsg ? (
                        <div
                            className={cn("cfg-notice", `cfg-notice--${optimizeMsg.tone}`)}
                            role="status"
                            data-testid="deck-options-fsrs-optimize-result"
                        >
                            {optimizeMsg.text}
                        </div>
                    ) : null}

                    {daysSinceLastOptimize > 30 ? (
                        <Warning text="已有一段时间未优化参数，建议使用「优化所有预设」按钮。" />
                    ) : null}
                    <div className="cfg-inline-actions">
                        <Button
                            variant="primary"
                            onClick={onOptimizeAll}
                            disabled={optimizing || evaluating || saving}
                            data-testid="deck-options-fsrs-optimize-all"
                        >
                            {saving ? "正在保存…" : "优化所有预设"}
                        </Button>
                    </div>
                    <hr className="cfg-divider" />
                    <div className="cfg-inline-actions">
                        <Button
                            variant="primary"
                            aria-expanded={simOpen}
                            onClick={() => setSimOpen((v) => !v)}
                            data-testid="deck-options-sim-toggle"
                        >
                            FSRS 模拟器（实验性）
                        </Button>
                    </div>
                    {simOpen ? (
                        <div className="opts-sim-panel" data-testid="deck-options-fsrs-simulator">
                            <div className="cfg-subtitle">FSRS 期望记忆保留率模拟器（实验性）</div>
                            <div className="opts-sim-inputs">
                                <FieldRow label="模拟天数" title="模拟未来多少天的学习情况。">
                                    <NumInput value={simDays} onChange={setSimDays} min={1} max={3650} testId="deck-options-sim-days" ariaLabel="模拟天数" />
                                </FieldRow>
                                <FieldRow label="模拟中添加的新卡片数" title="除当前集合中已存在的新卡片外，额外加入模拟的新卡片数量。">
                                    <NumInput value={simDeckSize} onChange={setSimDeckSize} min={0} max={100000} testId="deck-options-sim-deck-size" ariaLabel="模拟中添加的新卡片数" />
                                </FieldRow>
                                <FieldRow label="期望的记忆保留率" title="模拟时使用的期望记忆保留率。">
                                    <NumInput value={simDr} onChange={setSimDr} min={70} max={99} suffix="%" testId="deck-options-sim-desired-retention" ariaLabel="模拟的期望记忆保留率" />
                                </FieldRow>
                                <FieldRow label="每日新卡片的上限（张/天）" title="模拟中每天引入的新卡片上限。">
                                    <NumInput value={simNewLimit} onChange={setSimNewLimit} min={0} max={9999} testId="deck-options-sim-new-limit" ariaLabel="模拟的每日新卡片上限" />
                                </FieldRow>
                                <FieldRow label="每日复习的上限（次/天）" title="模拟中每天复习的卡片上限。">
                                    <NumInput value={simReviewLimit} onChange={setSimReviewLimit} min={0} max={9999} testId="deck-options-sim-review-limit" ariaLabel="模拟的每日复习上限" />
                                </FieldRow>
                            </div>
                            {isNewPreset ? (
                                <div className="cfg-hint">新预设尚未分配给任何牌组，模拟只会包含「模拟中添加的新卡片数」对应的新卡片。</div>
                            ) : null}
                            <div className="cfg-inline-actions">
                                <Button variant="primary" onClick={() => void runSimulation("review")} disabled={simRunning !== null} data-testid="deck-options-sim-run">
                                    {simRunning === "review" ? "正在模拟…" : "模拟复习"}
                                </Button>
                                <Button onClick={() => void runSimulation("workload")} disabled={simRunning !== null} data-testid="deck-options-sim-workload">
                                    {simRunning === "workload" ? "正在计算…" : "模拟工作量（帮我决定）"}
                                </Button>
                                <Button onClick={() => void runSimulation("optimal")} disabled={simRunning !== null} data-testid="deck-options-sim-optimal-retention">
                                    {simRunning === "optimal" ? "正在计算…" : "计算推荐保留率"}
                                </Button>
                                <Button size="sm" onClick={clearSimulation} disabled={simRunning !== null || (!hasSimResult && !simError)} data-testid="deck-options-sim-clear">
                                    清除结果
                                </Button>
                            </div>
                            {simRunning ? (
                                <div className="cfg-status" role="status">
                                    {simRunning === "review"
                                        ? "正在模拟复习，请稍候…"
                                        : simRunning === "workload"
                                          ? "正在比较不同期望记忆保留率下的工作量，请稍候…"
                                          : "正在寻找最省时的期望记忆保留率，请稍候…"}
                                </div>
                            ) : null}
                            {simError ? (
                                <div className="cfg-notice cfg-notice--error" role="alert" data-testid="deck-options-sim-error">
                                    {simError}
                                </div>
                            ) : null}
                            {optimalRetention != null ? (
                                <div data-testid="deck-options-sim-optimal-result">
                                    <div className="cfg-notice cfg-notice--info">
                                        <span data-testid="deck-options-sim-optimal-value">
                                            {`预估最佳记忆保留率：${(optimalRetention * 100).toFixed(2)}%`}
                                        </span>
                                    </div>
                                    {effectiveDrPercent < optimalRetention * 100 - 0.5 ? (
                                        <Warning text="您期望的记忆保留率低于最佳记忆保留率，建议增加。" />
                                    ) : null}
                                </div>
                            ) : null}
                            {reviewSim ? <ReviewSimResult sim={reviewSim} /> : null}
                            {workloadSim ? <WorkloadSimResult data={workloadSim.data} days={workloadSim.days} /> : null}
                        </div>
                    ) : null}
                </>
            ) : null}
        </ConfigCard>
    );
}

/* ==========================================================================
 * Card: 高级 (max interval, SM2 multipliers or FSRS historical/ignore date,
 * collapsible custom scheduling)
 * ========================================================================== */

function AdvancedCard({
    config,
    fsrs,
    onPatch,
    presetName,
    presetIsNew,
    cardStateCustomizer,
    onCardStateCustomizer,
}: {
    config: DeckConfigInner;
    fsrs: boolean;
    onPatch: (patch: Partial<DeckConfigInner>) => void;
    presetName: string;
    presetIsNew: boolean;
    cardStateCustomizer: string;
    onCardStateCustomizer: (value: string) => void;
}) {
    const [customOpen, setCustomOpen] = useState(false);
    const [ignoredInfo, setIgnoredInfo] = useState<{ included: number; total: number } | null>(null);
    const explicitSearch = config.paramSearch.trim();
    const search = explicitSearch || presetSearch(presetName);
    const maxIntervalWarning = config.maximumReviewInterval < 180 ? "不建议设置短于 6 个月的最大间隔。" : "";

    useEffect(() => {
        if (!fsrs || !config.ignoreRevlogsBeforeDate || (presetIsNew && !explicitSearch)) {
            setIgnoredInfo(null);
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(() => {
            getIgnoredBeforeCount(config.ignoreRevlogsBeforeDate, search)
                .then((info) => {
                    if (!cancelled) setIgnoredInfo(info);
                })
                .catch(() => {
                    if (!cancelled) setIgnoredInfo(null);
                });
        }, 500);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [fsrs, config.ignoreRevlogsBeforeDate, search, explicitSearch, presetIsNew]);

    const numField = (
        label: string,
        title: string,
        field: keyof DeckConfigInner,
        testId: string,
        min: number,
        max: number,
        decimals = 2,
        step = 0.01,
    ) => (
        <FieldRow label={label} title={title}>
            <NumInput
                value={Number(config[field as keyof DeckConfigInner] ?? 0)}
                onChange={(v) => onPatch({ [field]: v } as Partial<DeckConfigInner>)}
                min={min}
                max={max}
                step={step}
                decimals={decimals}
                testId={testId}
                ariaLabel={label}
            />
        </FieldRow>
    );

    return (
        <ConfigCard
            id="advanced"
            title="高级"
            help={[
                "复习卡片间隔的最大天数。当复习卡片的间隔达到此天数时，「困难」「良好」和「简单」的间隔将会一致。此间隔越短，工作量越多。",
                "新卡片的初始简易度乘数。默认设置下，在刚学完的卡片上选择「良好」后，下次复习的间隔将为上次的 2.5 倍。",
                "此乘数应用于所有复习卡片，微调即可使 Anki 排程更加保守或激进。更改此选项前请务必参考帮助文档。",
                "当您的一些复习记录缺失时，FSRS 需要填补空白。默认情况下它会假设您在进行那些旧的复习时，记住了 90% 的材料。",
                "设置后，优化 FSRS 参数将会忽略所给日期前复习过的卡片。",
                "输入将应用于所有牌组；留空以禁用自定义排程。",
            ]}
        >
            <FieldRow
                label="复习卡片的最大间隔（天）"
                title="复习卡片间隔的最大天数。当复习卡片的间隔达到此天数时，「困难」「良好」和「简单」的间隔将会一致。此间隔越短，工作量越多。"
            >
                <NumInput
                    value={config.maximumReviewInterval}
                    onChange={(v) => onPatch({ maximumReviewInterval: v })}
                    min={1}
                    max={36500}
                    testId="deck-options-max-interval"
                    ariaLabel="最大间隔"
                />
            </FieldRow>
            {maxIntervalWarning ? <Warning text={maxIntervalWarning} /> : null}
            {!fsrs ? (
                <>
                    {numField(
                        "初始简易度",
                        "新卡片的初始简易度乘数。默认设置下，在刚学完的卡片上选择「良好」后，下次复习的间隔将为上次的 2.5 倍。",
                        "initialEase",
                        "deck-options-initial-ease",
                        1.31,
                        5,
                    )}
                    {numField(
                        "「简单」复习间隔乘数",
                        "额外的乘数，用于设定复习卡片时选择「简单」后的间隔。",
                        "easyMultiplier",
                        "deck-options-easy-multiplier",
                        1,
                        5,
                        2,
                        0.05,
                    )}
                    {numField(
                        "全局间隔乘数",
                        "此乘数应用于所有复习卡片，微调即可使 Anki 排程更加保守或激进。更改此选项前请务必参考帮助文档。",
                        "intervalMultiplier",
                        "deck-options-interval-multiplier",
                        0.5,
                        2,
                        2,
                        0.05,
                    )}
                    {numField(
                        "「困难」复习间隔乘数",
                        "选择「困难」后的复习间隔乘数。",
                        "hardMultiplier",
                        "deck-options-hard-multiplier",
                        0.5,
                        1.3,
                        2,
                        0.05,
                    )}
                    {numField(
                        "「重来」复习间隔乘数",
                        "选择「重来」后的复习间隔乘数。",
                        "lapseMultiplier",
                        "deck-options-lapse-multiplier",
                        0,
                        1,
                        2,
                        0.05,
                    )}
                </>
            ) : (
                <>
                    <FieldRow
                        label="历史记忆保留率"
                        title="当您的一些复习记录缺失时，FSRS 需要填补空白。默认情况下它会假设您在进行那些旧的复习时，记住了 90% 的材料。"
                    >
                        <NumInput
                            value={Math.round(config.historicalRetention * 100)}
                            onChange={(v) => onPatch({ historicalRetention: Math.min(1, Math.max(0.5, v / 100)) })}
                            min={50}
                            max={100}
                            suffix="%"
                            testId="deck-options-historical-retention"
                            ariaLabel="历史记忆保留率"
                        />
                    </FieldRow>
                    <FieldRow
                        label="忽略该日期前的复习记录"
                        title="设置后，优化 FSRS 参数将会忽略所给日期前复习过的卡片。"
                    >
                        <Input
                            type="date"
                            value={config.ignoreRevlogsBeforeDate || ""}
                            aria-label="忽略该日期前的复习记录"
                            data-testid="deck-options-ignore-before"
                            onChange={(e) => onPatch({ ignoreRevlogsBeforeDate: e.target.value })}
                        />
                    </FieldRow>
                    {ignoredInfo ? (
                        <Warning
                            tone="info"
                            text={`（约）${ignoredInfo.included}/${ignoredInfo.total} 张卡片将用于优化 FSRS 参数`}
                        />
                    ) : null}
                </>
            )}

            <div className="cfg-collapse">
                <button
                    type="button"
                    className="cfg-collapse__toggle"
                    aria-expanded={customOpen}
                    data-testid="deck-options-custom-scheduling-toggle"
                    onClick={() => setCustomOpen((v) => !v)}
                >
                    <span className="cfg-collapse__arrow" aria-hidden="true">
                        {customOpen ? "▼" : "▶"}
                    </span>
                    <span className="cfg-collapse__label">自定义排程</span>
                    <GlobeGlyph />
                </button>
                {customOpen ? (
                    <div className="cfg-collapse__body">
                        <Textarea
                            rows={4}
                            value={cardStateCustomizer}
                            className="cfg-params"
                            spellCheck={false}
                            placeholder="// 自定义排程 JavaScript 代码"
                            aria-label="自定义排程"
                            data-testid="deck-options-card-state-customizer"
                            onChange={(e) => onCardStateCustomizer(e.target.value)}
                        />
                        <div className="cfg-hint">输入将应用于所有牌组；留空以禁用自定义排程。</div>
                        <Warning text="该设置将影响所有集合。请务必谨慎使用！" />
                    </div>
                ) : null}
            </div>
        </ConfigCard>
    );
}

/* ==========================================================================
 * Simulator results
 * ========================================================================== */

function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return "0 分钟";
    const mins = seconds / 60;
    if (mins < 60) return `${Math.round(mins)} 分钟`;
    const hours = Math.floor(mins / 60);
    const rem = Math.round(mins - hours * 60);
    return `${hours} 小时 ${rem} 分钟`;
}

function SimulationChart({ sim }: { sim: SimulateFsrsReviewResponse }) {
    const days = sim.dailyReviewCount.length;
    if (days === 0) return null;
    const width = 600;
    const height = 130;
    const pad = 4;
    const totals = sim.dailyReviewCount.map((v, i) => v + (sim.dailyNewCount[i] ?? 0));
    const maxTotal = Math.max(1, ...totals);
    const mem = sim.accumulatedKnowledgeAcquisition;
    const maxMem = Math.max(1, ...mem);
    const barW = Math.max(1, (width - pad * 2) / days);
    const memPoints = mem
        .map((v, i) => {
            const x = pad + ((i + 0.5) / Math.max(1, days)) * (width - pad * 2);
            const y = height - pad - (v / maxMem) * (height - pad * 2);
            return x.toFixed(1) + "," + y.toFixed(1);
        })
        .join(" ");
    return (
        <div className="opts-sim-chart">
            <svg
                viewBox={"0 0 " + width + " " + height}
                preserveAspectRatio="none"
                role="img"
                aria-label="模拟结果图表：每日复习量柱状图与累计已记忆卡片折线"
            >
                {totals.map((v, i) => {
                    const h = (v / maxTotal) * (height - pad * 2);
                    return (
                        <rect
                            key={i}
                            className="opts-sim-chart__bar"
                            x={pad + i * barW}
                            y={height - pad - h}
                            width={Math.max(0.5, barW - (barW > 3 ? 1 : 0))}
                            height={h}
                        />
                    );
                })}
                {days > 1 ? <polyline className="opts-sim-chart__line" points={memPoints} fill="none" /> : null}
            </svg>
            <div className="opts-sim-chart__legend" aria-hidden="true">
                <span>
                    <i className="opts-sim-chart__swatch opts-sim-chart__swatch--bar" />
                    每日复习 + 新学
                </span>
                <span>
                    <i className="opts-sim-chart__swatch opts-sim-chart__swatch--line" />
                    累计已记忆
                </span>
            </div>
        </div>
    );
}

function ReviewSimResult({ sim }: { sim: SimulateFsrsReviewResponse }) {
    const days = sim.dailyReviewCount.length;
    if (days === 0) return <div className="cfg-notice cfg-notice--info">模拟没有返回数据。</div>;
    const totalReviews = sim.dailyReviewCount.reduce((a, b) => a + b, 0);
    const totalNew = sim.dailyNewCount.reduce((a, b) => a + b, 0);
    const totalTime = sim.dailyTimeCost.reduce((a, b) => a + b, 0);
    const endMemorized = sim.accumulatedKnowledgeAcquisition[days - 1] ?? 0;
    const avgDaily = totalReviews / days;
    const indices = new Set<number>();
    const step = Math.max(1, Math.floor(days / 8));
    for (let i = 0; i < days; i += step) indices.add(i);
    indices.add(days - 1);
    const rows = [...indices].sort((a, b) => a - b).slice(0, 12);
    return (
        <div className="opts-sim-result" data-testid="deck-options-sim-review-result">
            <div className="opts-sim-summary">
                <span data-testid="deck-options-sim-total-reviews">{`总复习 ${totalReviews} 次`}</span>
                <span>{`总新学 ${totalNew} 张`}</span>
                <span>{`总用时 ${formatDuration(totalTime)}`}</span>
                <span>{`日均复习 ${Math.round(avgDaily)} 次`}</span>
                <span>{`期末已记忆 ${endMemorized.toFixed(1)} 张`}</span>
            </div>
            <SimulationChart sim={sim} />
            <div className="opts-sim-table-wrap">
                <table className="opts-sim-table">
                    <thead>
                        <tr>
                            <th>第几天</th>
                            <th>当日复习</th>
                            <th>当日新学</th>
                            <th>当日用时（分钟）</th>
                            <th>累计已记忆</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((i) => (
                            <tr key={i}>
                                <td>{i + 1}</td>
                                <td>{Math.round(sim.dailyReviewCount[i] ?? 0)}</td>
                                <td>{Math.round(sim.dailyNewCount[i] ?? 0)}</td>
                                <td>{((sim.dailyTimeCost[i] ?? 0) / 60).toFixed(1)}</td>
                                <td>{(sim.accumulatedKnowledgeAcquisition[i] ?? 0).toFixed(1)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function WorkloadSimResult({ data, days }: { data: SimulateFsrsWorkloadResponse; days: number }) {
    const keys = Object.keys(data.cost)
        .map((k) => Number(k))
        .filter((n) => Number.isFinite(n))
        .sort((a, b) => a - b);
    if (keys.length === 0) return <div className="cfg-notice cfg-notice--info">模拟没有返回数据。</div>;
    return (
        <div className="opts-sim-result" data-testid="deck-options-sim-workload-result">
            <div className="opts-sim-summary">
                <span>{`不复习时的期末记忆：${data.reviewlessEndMemorized.toFixed(1)} 张`}</span>
            </div>
            <div className="opts-sim-table-wrap opts-sim-table-wrap--tall">
                <table className="opts-sim-table">
                    <thead>
                        <tr>
                            <th>期望保留率</th>
                            <th>期末已记忆（张）</th>
                            <th>复习次数</th>
                            <th>日均用时（分钟）</th>
                        </tr>
                    </thead>
                    <tbody>
                        {keys.map((k) => (
                            <tr key={k}>
                                <td>{k}%</td>
                                <td>{(data.memorized[String(k)] ?? 0).toFixed(1)}</td>
                                <td>{Math.round(data.reviewCount[String(k)] ?? 0)}</td>
                                <td>{((data.cost[String(k)] ?? 0) / Math.max(1, days) / 60).toFixed(1)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export default DeckOptionsDialog;
