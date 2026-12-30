import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Select } from "@/ui";
import { __t } from "@/i18n";
import { anki } from "@/core";

export interface FilteredDeckOptionsPanelProps {
    deckId: number;
    onClose: () => void;
    onSaved?: () => void;
}

interface SearchTermWire {
    search?: string;
    limit?: number | string;
    order?: number | string;
}

interface FilteredDeckWire {
    id?: number | string;
    name?: string;
    allowEmpty?: boolean;
    config?: {
        reschedule?: boolean;
        searchTerms?: SearchTermWire[];
        previewAgainSecs?: number | string;
        previewHardSecs?: number | string;
        previewGoodSecs?: number | string;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}

const ORDER_NAMES: Record<string, number> = {
    OLDEST_REVIEWED_FIRST: 0,
    RANDOM: 1,
    INTERVALS_ASCENDING: 2,
    INTERVALS_DESCENDING: 3,
    LAPSES: 4,
    ADDED: 5,
    DUE: 6,
    REVERSE_ADDED: 7,
    RETRIEVABILITY_ASCENDING: 8,
    RETRIEVABILITY_DESCENDING: 9,
    RELATIVE_OVERDUENESS: 10,
};

const FALLBACK_LABELS = [
    "Oldest seen first",
    "Random",
    "Increasing intervals",
    "Decreasing intervals",
    "Most lapses",
    "Order added",
    "Order due",
    "Latest added first",
    "Relative overdueness",
    "Retrievability ascending",
    "Retrievability descending",
];

function toNum(value: unknown, fallback = 0): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    return fallback;
}

function orderIndex(value: unknown): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
        if (value in ORDER_NAMES) return ORDER_NAMES[value];
        const n = Number(value);
        if (Number.isFinite(n)) return n;
    }
    return 0;
}

function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string" && err.trim()) return err;
    return __t("操作失败，请重试。");
}

interface TermState {
    search: string;
    limit: string;
    order: string;
}

/**
 * Filtered-deck options (desktop FilteredDeckConfigDialog parity). Shown
 * instead of normal deck options when the deck is a filtered deck.
 */
export function FilteredDeckOptionsPanel({ deckId, onClose, onSaved }: FilteredDeckOptionsPanelProps) {
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [raw, setRaw] = useState<FilteredDeckWire | null>(null);
    const [labels, setLabels] = useState<string[]>(FALLBACK_LABELS);
    const [name, setName] = useState("");
    const [allowEmpty, setAllowEmpty] = useState(false);
    const [reschedule, setReschedule] = useState(false);
    const [terms, setTerms] = useState<TermState[]>([{ search: "", limit: "100", order: "1" }]);
    const [enableSecond, setEnableSecond] = useState(false);
    const [againSecs, setAgainSecs] = useState("0");
    const [hardSecs, setHardSecs] = useState("0");
    const [goodSecs, setGoodSecs] = useState("0");

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setLoadError(null);
        setError(null);
        void (async () => {
            try {
                const [deck, orderLabels] = await Promise.all([
                    anki.rpc<FilteredDeckWire>("DecksService", "GetOrCreateFilteredDeck", { did: deckId }),
                    anki.rpc<{ vals?: unknown }>("DecksService", "FilteredDeckOrderLabels", {}).catch(() => ({ vals: [] })),
                ]);
                if (cancelled) return;
                const vals = Array.isArray(orderLabels?.vals) ? orderLabels.vals.map((v) => String(v)) : [];
                const nextLabels = vals.length > 0 ? vals : FALLBACK_LABELS;
                setLabels(nextLabels);
                setRaw(deck ?? null);
                setName(String(deck?.name ?? ""));
                setAllowEmpty(!!deck?.allowEmpty);
                const config = deck?.config && typeof deck.config === "object" ? deck.config : {};
                setReschedule(!!config.reschedule);
                const rawTerms = Array.isArray(config.searchTerms) ? config.searchTerms : [];
                const nextTerms: TermState[] = rawTerms.map((term) => ({
                    search: String(term?.search ?? ""),
                    limit: String(toNum(term?.limit, 100)),
                    order: String(orderIndex(term?.order)),
                }));
                if (nextTerms.length === 0) nextTerms.push({ search: "", limit: "100", order: "1" });
                setTerms(nextTerms);
                setEnableSecond(nextTerms.length > 1);
                setAgainSecs(String(toNum(config.previewAgainSecs, 0)));
                setHardSecs(String(toNum(config.previewHardSecs, 0)));
                setGoodSecs(String(toNum(config.previewGoodSecs, 0)));
            } catch (err) {
                if (!cancelled) setLoadError(errorText(err));
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [deckId]);

    const patchTerm = (index: number, patch: Partial<TermState>) => {
        setTerms((prev) => prev.map((term, i) => (i === index ? { ...term, ...patch } : term)));
    };

    const save = async () => {
        if (busy || !raw) return;
        const trimmedName = name.trim();
        if (!trimmedName) {
            setError(__t("牌组名称不能为空。"));
            return;
        }
        const active = enableSecond ? terms : terms.slice(0, 1);
        if (active.some((term) => !term.search.trim())) {
            setError(__t("搜索条件不能为空。"));
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const baseConfig = raw.config && typeof raw.config === "object" ? raw.config : {};
            const searchTerms = active.map((term) => ({
                search: term.search.trim(),
                limit: Math.max(0, Math.floor(toNum(term.limit, 100))),
                order: Math.max(0, Math.floor(toNum(term.order, 1))),
            }));
            const payload = {
                ...raw,
                id: toNum(raw.id, deckId),
                name: trimmedName,
                allowEmpty,
                config: {
                    ...baseConfig,
                    reschedule,
                    searchTerms,
                    previewAgainSecs: Math.max(0, Math.floor(toNum(againSecs, 0))),
                    previewHardSecs: Math.max(0, Math.floor(toNum(hardSecs, 0))),
                    previewGoodSecs: Math.max(0, Math.floor(toNum(goodSecs, 0))),
                },
            };
            await anki.rpc("DecksService", "AddOrUpdateFilteredDeck", payload);
            onSaved?.();
            onClose();
        } catch (err) {
            setError(errorText(err));
        } finally {
            setBusy(false);
        }
    };

    const orderOptions = labels.map((label, index) => ({ value: String(index), label }));
    const renderTerm = (term: TermState, index: number, idPrefix: string) => (
        <fieldset className="cfd-group" key={idPrefix}>
            <legend>{index === 0 ? __t("筛选") : __t("第 2 筛选器")}</legend>
            <div className="cfd-row">
                <label className="cfd-row__label cfd-row__label--search" htmlFor={`${idPrefix}-search`}>
                    {__t("搜索")}
                </label>
                <Input
                    id={`${idPrefix}-search`}
                    className="cfd-input"
                    value={term.search}
                    onChange={(e) => patchTerm(index, { search: e.target.value })}
                    data-testid={`${idPrefix}-search`}
                />
            </div>
            <div className="cfd-row">
                <label className="cfd-row__label cfd-row__label--search" htmlFor={`${idPrefix}-limit`}>
                    {__t("上限")}
                </label>
                <Input
                    id={`${idPrefix}-limit`}
                    className="cfd-input"
                    type="number"
                    min={0}
                    value={term.limit}
                    onChange={(e) => patchTerm(index, { limit: e.target.value })}
                    data-testid={`${idPrefix}-limit`}
                />
                <label className="cfd-row__label" htmlFor={`${idPrefix}-order`}>
                    {__t("张卡片，选择方式")}
                </label>
                <Select
                    id={`${idPrefix}-order`}
                    className="cfd-select"
                    wrapperClassName="cfd-select-wrap"
                    value={term.order}
                    onChange={(e) => patchTerm(index, { order: e.target.value })}
                    options={orderOptions}
                    data-testid={`${idPrefix}-order`}
                />
            </div>
        </fieldset>
    );

    return (
        <div className="opts-deck-panel fdopts-panel" data-testid="filtered-deck-options-panel">
            <div className="fdopts-header">
                <h2 className="fdopts-title">{__t("筛选牌组选项")}</h2>
            </div>
            {loading ? (
                <div className="opts-panel__state">
                    <div className="opts-loading">
                        <span className="opts-spinner" aria-hidden="true" />
                        {__t("正在加载牌组选项…")}
                    </div>
                </div>
            ) : loadError ? (
                <div className="opts-panel__state">
                    <div className="opts-error" role="alert">
                        <span>{loadError}</span>
                        <Button size="sm" onClick={onClose}>
                            {__t("关闭")}
                        </Button>
                    </div>
                </div>
            ) : (
                <>
                    <div className="fdopts-scroll">
                        <div className="cfd-form">
                            <fieldset className="cfd-group">
                                <legend>{__t("牌组")}</legend>
                                <div className="cfd-row">
                                    <label className="cfd-row__label cfd-row__label--name" htmlFor="fdopts-name">
                                        {__t("名称")}
                                    </label>
                                    <Input
                                        id="fdopts-name"
                                        className="cfd-input"
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                        data-testid="fdopts-name"
                                    />
                                </div>
                            </fieldset>
                            {renderTerm(terms[0], 0, "fdopts-1")}
                            {enableSecond ? renderTerm(terms[1] ?? { search: "", limit: "100", order: "1" }, 1, "fdopts-2") : null}
                            <fieldset className="cfd-group cfd-group--options">
                                <legend>{__t("选项")}</legend>
                                <Checkbox
                                    label={__t("基于此牌组的回答情况，对卡片重新排程。")}
                                    checked={reschedule}
                                    onChange={(e) => setReschedule(e.target.checked)}
                                    data-testid="fdopts-reschedule"
                                />
                                {!reschedule ? (
                                    <div className="cfd-row fdopts-delays">
                                        <label className="cfd-row__label" htmlFor="fdopts-again">
                                            {__t("再次")}
                                        </label>
                                        <Input
                                            id="fdopts-again"
                                            className="cfd-input"
                                            type="number"
                                            min={0}
                                            value={againSecs}
                                            onChange={(e) => setAgainSecs(e.target.value)}
                                            data-testid="fdopts-again"
                                        />
                                        <label className="cfd-row__label" htmlFor="fdopts-hard">
                                            {__t("困难")}
                                        </label>
                                        <Input
                                            id="fdopts-hard"
                                            className="cfd-input"
                                            type="number"
                                            min={0}
                                            value={hardSecs}
                                            onChange={(e) => setHardSecs(e.target.value)}
                                            data-testid="fdopts-hard"
                                        />
                                        <label className="cfd-row__label" htmlFor="fdopts-good">
                                            {__t("良好")}
                                        </label>
                                        <Input
                                            id="fdopts-good"
                                            className="cfd-input"
                                            type="number"
                                            min={0}
                                            value={goodSecs}
                                            onChange={(e) => setGoodSecs(e.target.value)}
                                            data-testid="fdopts-good"
                                        />
                                        <span className="cfd-row__label">{__t("秒")}</span>
                                    </div>
                                ) : null}
                                <Checkbox
                                    label={__t("启用第 2 筛选器")}
                                    checked={enableSecond}
                                    onChange={(e) => {
                                        const next = e.target.checked;
                                        setEnableSecond(next);
                                        if (next && terms.length < 2) {
                                            setTerms((prev) => [...prev, { search: "", limit: "100", order: "1" }]);
                                        }
                                    }}
                                    data-testid="fdopts-enable-second"
                                />
                                <Checkbox
                                    label={__t("创建/更新此牌组，即使其为空。")}
                                    checked={allowEmpty}
                                    onChange={(e) => setAllowEmpty(e.target.checked)}
                                    data-testid="fdopts-allow-empty"
                                />
                            </fieldset>
                            {error ? (
                                <div className="bp-dialog-error" role="alert" data-testid="fdopts-error">
                                    {error}
                                </div>
                            ) : null}
                        </div>
                    </div>
                    <div className="fdopts-footer">
                        <Button onClick={onClose} disabled={busy} data-testid="fdopts-cancel">
                            {__t("取消")}
                        </Button>
                        <Button variant="primary" onClick={() => void save()} disabled={busy} data-testid="fdopts-save">
                            {busy ? __t("正在保存…") : __t("保存")}
                        </Button>
                    </div>
                </>
            )}
        </div>
    );
}

export default FilteredDeckOptionsPanel;
