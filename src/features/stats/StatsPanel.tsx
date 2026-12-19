import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { __t, __tEn } from "@/i18n";
import { AddedCard, DifficultyCard, EaseCard, IntervalsCard, RetrievabilityCard, StabilityCard } from "./cards/HistogramCards";
import { ButtonsCard, CalendarCard, HoursCard, TrueRetentionCard } from "./cards/ActivityCards";
import { CardCountsCard } from "./cards/CardCountsCard";
import { FutureDueCard } from "./cards/FutureDueCard";
import { ReviewsCard } from "./cards/ReviewsCard";
import { TodayCard } from "./cards/TodayCard";
import {
    DEFAULT_GRAPH_PREFERENCES,
    errorText,
    fetchDecks,
    fetchGraphPreferences,
    fetchGraphs,
    saveGraphPreferences,
    setCurrentDeck,
} from "./data";
import type { DeckOption, GraphPreferences, GraphsResponse, StatsRangeKey } from "./types";
import "./stats.css";

type ScopeMode = "deck" | "collection" | "custom";

interface TopRangeOption {
    key: StatsRangeKey;
    label: string;
    days: number;
}

/**
 * Top-level range choices — RangeBox.svelte only offers 近一年 / 全部.
 * `days` is sent to StatsService.Graphs (0 = whole history).
 */
export const TOP_RANGE_OPTIONS: TopRangeOption[] = [
    { key: "year", label: __tEn(__t("近一年"), "last 12 months"), days: 365 },
    { key: "all", label: __tEn(__t("全部"), "all history"), days: 0 },
];

/** daysToRevlogRange() in graph-helpers.ts: everything up to a year is RevlogRange.Year. */
function rangeKeyFromDays(days: number): StatsRangeKey {
    return days > 365 || days === 0 ? "all" : "year";
}

function scopeFromSearch(search: string): ScopeMode {
    if (search === "deck:current") return "deck";
    if (search === "") return "collection";
    return "custom";
}

const CloseIcon = (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
);

export interface StatsPanelProps {
    /** Close handler for the footer "关闭" button (provided by the screen shell). */
    onClose?: () => void;
    /** Initial search query; defaults to "deck:current" (the collection's current deck). */
    initialSearch?: string;
    /** Initial time range in days: 365 / 0 (all). Defaults to 365 (近一年). */
    initialDays?: number;
    /** Called after the footer deck chooser successfully changes the current deck. */
    onDeckChange?: (deckId: number) => void;
    /**
     * Open the Browser with a search query when a graph bar/row is activated.
     * Defaults to opening the shell's Browse window through app store.
     */
    onSearch?: (query: string) => void;
    className?: string;
}

/**
 * Statistics content (统计), rendered inside a full-page screen layer by the
 * shell. Mirrors the official stats window: a sticky RangeBox (Deck / collection
 * scope + search field, 近一年 / 全部 range), a scrollable grid of graph cards
 * backed by StatsService.Graphs, and the footer (deck chooser, 保存为 PDF, 关闭).
 * It does not render any window title bar or other desktop chrome.
 */
export function StatsPanel({
    onClose,
    initialSearch = "deck:current",
    initialDays = 365,
    onDeckChange,
    onSearch,
    className,
}: StatsPanelProps) {
    const [rangeKey, setRangeKey] = useState<StatsRangeKey>(() => rangeKeyFromDays(initialDays));
    const days = rangeKey === "all" ? 0 : 365;
    const revlogRange: "year" | "all" = days === 0 ? "all" : "year";

    const [scope, setScope] = useState<ScopeMode>(() => scopeFromSearch(initialSearch));
    const [search, setSearch] = useState(initialSearch);
    const [searchInput, setSearchInput] = useState(initialSearch);

    const [data, setData] = useState<GraphsResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const [prefs, setPrefs] = useState<GraphPreferences>(DEFAULT_GRAPH_PREFERENCES);
    const prefsRef = useRef(prefs);
    useEffect(() => {
        prefsRef.current = prefs;
    }, [prefs]);

    const [decks, setDecks] = useState<DeckOption[]>([]);
    const [currentDeckId, setCurrentDeckId] = useState<number | null>(null);
    const [currentDeckName, setCurrentDeckName] = useState("");
    const [deckBusy, setDeckBusy] = useState(false);
    const [deckMenuOpen, setDeckMenuOpen] = useState(false);
    const deckMenuRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const requestIdRef = useRef(0);

    const loadGraphs = useCallback(async (query: string, rangeDays: number) => {
        const requestId = ++requestIdRef.current;
        setLoading(true);
        try {
            const result = await fetchGraphs(query, rangeDays);
            if (requestId !== requestIdRef.current) return;
            setData(result);
            setError(null);
        } catch (err) {
            if (requestId !== requestIdRef.current) return;
            setError(errorText(err));
        } finally {
            if (requestId === requestIdRef.current) setLoading(false);
        }
    }, []);

    // Fetch whenever the committed search or time range changes (including mount).
    useEffect(() => {
        void loadGraphs(search, days);
    }, [search, days, loadGraphs]);

    // Preferences + deck list only need to be loaded once.
    useEffect(() => {
        let cancelled = false;
        void fetchGraphPreferences()
            .then((result) => {
                if (cancelled) return;
                prefsRef.current = result;
                setPrefs(result);
            })
            .catch(() => {});
        void fetchDecks()
            .then((state) => {
                if (cancelled) return;
                setDecks(state.decks);
                setCurrentDeckId(state.currentDeckId);
                setCurrentDeckName(state.currentDeckName);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    // Close the deck menu on outside click / Escape.
    useEffect(() => {
        if (!deckMenuOpen) return;
        const onPointerDown = (event: MouseEvent) => {
            if (!deckMenuRef.current?.contains(event.target as Node)) setDeckMenuOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                // Close only the menu; don't let the screen layer's Escape handler close the screen.
                event.stopPropagation();
                setDeckMenuOpen(false);
            }
        };
        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [deckMenuOpen]);

    const applyPrefs = useCallback((patch: Partial<GraphPreferences>) => {
        const next = { ...prefsRef.current, ...patch };
        prefsRef.current = next;
        setPrefs(next);
        void saveGraphPreferences(next).catch(() => {});
    }, []);

    const handleSearch = useCallback(
        (query: string) => {
            if (!prefsRef.current.browserLinksSupported) return;
            if (onSearch) {
                onSearch(query);
                return;
            }
            // Decoupled default: lazily open the Browse window with the query.
            void import("../../app/store")
                .then(({ useAppStore }) => {
                    useAppStore.getState().openWindow("browse", { search: query });
                })
                .catch(() => {});
        },
        [onSearch],
    );

    const handleScopeChange = (next: "deck" | "collection") => {
        if (next === "deck") {
            setScope("deck");
            setSearchInput("deck:current");
            setSearch("deck:current");
        } else {
            setScope("collection");
            setSearchInput("");
            setSearch("");
        }
    };

    const commitSearch = () => {
        const query = searchInput.trim();
        setSearchInput(query);
        setSearch(query);
        setScope(scopeFromSearch(query));
    };

    const handleDeckChange = async (value: string) => {
        const id = Number(value);
        setDeckMenuOpen(false);
        if (!Number.isFinite(id) || id === currentDeckId) return;
        setCurrentDeckId(id);
        setDeckBusy(true);
        setNotice(null);
        try {
            await setCurrentDeck(id);
            const state = await fetchDecks().catch(() => null);
            if (state) {
                setDecks(state.decks);
                setCurrentDeckId(state.currentDeckId ?? id);
                setCurrentDeckName(state.currentDeckName);
            } else {
                const match = decks.find((deck) => deck.id === id);
                if (match) setCurrentDeckName(match.name);
            }
            await loadGraphs(search, days);
            onDeckChange?.(id);
        } catch (err) {
            setNotice(`切换牌组失败：${errorText(err)}`);
            const state = await fetchDecks().catch(() => null);
            if (state) {
                setCurrentDeckId(state.currentDeckId);
                setCurrentDeckName(state.currentDeckName);
            }
        } finally {
            setDeckBusy(false);
        }
    };

    /** Official saveImage(): print the page to PDF (browser print dialog). */
    const handleSavePdf = () => {
        try {
            scrollRef.current?.scrollTo({ top: 0 });
            if (typeof window !== "undefined" && typeof window.print === "function") {
                window.print();
            }
        } catch (err) {
            setNotice(`无法打开打印对话框：${errorText(err)}`);
        }
    };

    const deckList = useMemo(() => {
        if (decks.length > 0) return decks;
        if (currentDeckId != null || currentDeckName) {
            return [{ id: currentDeckId ?? 0, name: currentDeckName || "默认", depth: 0 }];
        }
        return [];
    }, [decks, currentDeckId, currentDeckName]);

    return (
        <div className={["stats-panel", className].filter(Boolean).join(" ")} data-testid="stats-panel">
            <div className="stats-topbar" data-testid="stats-filter-bar">
                <div className={`stats-topbar__spinner${loading ? " is-loading" : ""}`} data-testid="stats-spinner" aria-hidden="true">
                    ◐
                </div>
                <div className="stats-inputbox stats-topbar__row" role="radiogroup" aria-label="范围">
                    <label className="stats-inputlabel">
                        <input
                            type="radio"
                            name="stats-scope"
                            checked={scope === "deck"}
                            onChange={() => handleScopeChange("deck")}
                            data-testid="stats-scope-deck"
                        />
                        {__tEn(__t("牌组"), "deck")}
                    </label>
                    <label className="stats-inputlabel">
                        <input
                            type="radio"
                            name="stats-scope"
                            checked={scope === "collection"}
                            onChange={() => handleScopeChange("collection")}
                            data-testid="stats-scope-collection"
                        />
                        {__tEn(__t("集合"), "collection")}
                    </label>
                    <input
                        className="stats-search"
                        id="statisticsSearchText"
                        type="text"
                        value={searchInput}
                        placeholder="搜索"
                        aria-label="搜索"
                        spellCheck={false}
                        autoComplete="off"
                        data-testid="stats-search-input"
                        onChange={(event) => {
                            setSearchInput(event.target.value);
                            if (scope !== "custom") setScope("custom");
                        }}
                        onFocus={() => {
                            if (scope !== "custom") setScope("custom");
                        }}
                        onBlur={commitSearch}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                commitSearch();
                                event.currentTarget.blur();
                            }
                        }}
                    />
                </div>
                <div className="stats-inputbox stats-topbar__row" role="radiogroup" aria-label="时间范围">
                    {TOP_RANGE_OPTIONS.map((option) => (
                        <label className="stats-inputlabel" key={option.key}>
                            <input
                                type="radio"
                                name="stats-range"
                                checked={rangeKey === option.key}
                                onChange={() => setRangeKey(option.key)}
                                data-testid={`stats-range-${option.key}`}
                            />
                            {option.label}
                        </label>
                    ))}
                </div>
            </div>

            <div className="stats-scroll" data-testid="stats-scroll" ref={scrollRef}>
                {error ? (
                    <div className="stats-error" data-testid="stats-error" role="alert">
                        <div className="stats-error__message" data-testid="stats-error-message">
                            {error}
                        </div>
                        <button
                            type="button"
                            className="stats-error__retry"
                            data-testid="stats-retry"
                            onClick={() => void loadGraphs(search, days)}
                        >
                            重试
                        </button>
                    </div>
                ) : data ? (
                    <>
                        <div className="stats-grid" data-testid="stats-grid">
                            <TodayCard data={data} />
                            <FutureDueCard
                                data={data}
                                preferences={prefs}
                                onPreferenceChange={applyPrefs}
                                onSearch={handleSearch}
                            />
                            <CalendarCard
                                data={data}
                                revlogRange={revlogRange}
                                preferences={prefs}
                                onPreferenceChange={applyPrefs}
                                onSearch={handleSearch}
                            />
                            <ReviewsCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            <CardCountsCard
                                data={data}
                                preferences={prefs}
                                onPreferenceChange={applyPrefs}
                                onSearch={handleSearch}
                            />
                            <IntervalsCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            {data.fsrs ? (
                                <StabilityCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            ) : (
                                <EaseCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            )}
                            {data.fsrs ? (
                                <DifficultyCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            ) : null}
                            {data.fsrs ? (
                                <RetrievabilityCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            ) : null}
                            <TrueRetentionCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            <HoursCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            <ButtonsCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                            <AddedCard data={data} revlogRange={revlogRange} onSearch={handleSearch} />
                        </div>
                        <p className="stats-footnote" data-testid="stats-footnote">
                            注：Anki 26.11 的统计图表不包含「遗忘次数」与「记忆难点」，核心统计接口也未提供这两项数据，因此此处不显示。单张卡片的遗忘次数可在浏览器或卡片信息中查看。
                        </p>
                    </>
                ) : (
                    <div className="stats-loading" data-testid="stats-loading">
                        正在加载…
                    </div>
                )}
                <div className="stats-spacer" />
            </div>

            {notice ? (
                <div className="stats-notice" data-testid="stats-notice" role="status">
                    {notice}
                </div>
            ) : null}

            <div className="stats-footer" data-testid="stats-footer">
                <div className="stats-footer__deck-area">
                    <span className="stats-footer__deck-label">{__tEn(__t("牌组"), "deck")}</span>
                    <div className="stats-footer__deck-wrap" ref={deckMenuRef}>
                        <button
                            type="button"
                            className="stats-footer__deck-button"
                            data-testid="stats-deck-select"
                            aria-haspopup="listbox"
                            aria-expanded={deckMenuOpen}
                            disabled={deckList.length === 0 || deckBusy}
                            onClick={() => setDeckMenuOpen((open) => !open)}
                        >
                            {currentDeckName || "默认"}
                        </button>
                        {deckMenuOpen ? (
                            <ul className="stats-deck-menu" data-testid="stats-deck-menu" role="listbox" aria-label="牌组">
                                {deckList.map((deck) => (
                                    <li key={`${deck.id}-${deck.name}`} role="option" aria-selected={deck.id === currentDeckId}>
                                        <button
                                            type="button"
                                            className={`stats-deck-menu__item${deck.id === currentDeckId ? " is-selected" : ""}`}
                                            style={{ paddingLeft: `${10 + deck.depth * 14}px` }}
                                            data-testid={`stats-deck-option-${deck.id}`}
                                            onClick={() => void handleDeckChange(String(deck.id))}
                                        >
                                            {deck.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </div>
                </div>
                <div className="stats-footer__spacer" />
                <button
                    type="button"
                    className="stats-footer__btn stats-footer__save"
                    onClick={handleSavePdf}
                    data-testid="stats-save-pdf"
                >
                    保存为 PDF
                </button>
                <button
                    type="button"
                    className="stats-footer__btn stats-footer__close"
                    onClick={() => onClose?.()}
                    data-testid="stats-close"
                >
                    {CloseIcon}
                    关闭
                </button>
            </div>
        </div>
    );
}
