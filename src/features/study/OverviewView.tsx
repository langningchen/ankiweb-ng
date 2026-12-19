import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../../ui";
import { STUDY_STRINGS as S } from "./strings";
import {
    emptyFilteredDeck,
    errorMessage,
    loadOverviewData,
    rebuildFilteredDeck,
    unburyDeck,
} from "./data";
import type { OverviewData } from "./data";
import { DeckDescriptionDialog } from "./dialogs";
import { ErrorBox, Spinner, hasBlockingOverlay, useStudyTooltip } from "./common";
import { CongratsPage } from "./congrats";

export interface OverviewViewProps {
    deckId: number;
    /** Start (or resume) studying this deck. */
    onStartStudy: () => void;
    /** Leave the study flow (返回牌组列表 on the congrats page / via onExit). */
    onExit?: () => void;
    /** Open the deck options window; when omitted a tooltip explains it is unavailable. */
    onOpenOptions?: (deckId: number) => void;
    /** Open the custom study dialog; when omitted a tooltip explains it is unavailable. */
    onCustomStudy?: (deckId: number) => void;
    /** Increment to force a reload (e.g. after the shell changes deck settings). */
    refreshKey?: number;
    /** Called after the overview data was (re)loaded, e.g. to sync shell counts. */
    onLoaded?: (data: OverviewData) => void;
    /** Called after a mutation (unbury/rebuild/empty/description) so the shell can refresh decks. */
    onDecksChanged?: () => void;
}

export function OverviewView({
    deckId,
    onStartStudy,
    onOpenOptions,
    onCustomStudy,
    refreshKey = 0,
    onLoaded,
    onDecksChanged,
    onExit,
}: OverviewViewProps) {
    const [data, setData] = useState<OverviewData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [reloadToken, setReloadToken] = useState(0);
    const [descOpen, setDescOpen] = useState(false);
    const [busyAction, setBusyAction] = useState<"unbury" | "rebuild" | "empty" | null>(null);
    const [checking, setChecking] = useState(false);
    const requestRef = useRef(0);
    const studyBtnRef = useRef<HTMLButtonElement>(null);
    const { notify, tooltip } = useStudyTooltip();
    const onLoadedRef = useRef(onLoaded);
    onLoadedRef.current = onLoaded;
    const onStartRef = useRef(onStartStudy);
    onStartRef.current = onStartStudy;
    const onOpenOptionsRef = useRef(onOpenOptions);
    onOpenOptionsRef.current = onOpenOptions;
    const onCustomStudyRef = useRef(onCustomStudy);
    onCustomStudyRef.current = onCustomStudy;
    const onDecksChangedRef = useRef(onDecksChanged);
    onDecksChangedRef.current = onDecksChanged;

    const reload = useCallback(() => setReloadToken((n) => n + 1), []);

    useEffect(() => {
        const token = ++requestRef.current;
        setLoading(true);
        setError(null);
        setData(null);
        loadOverviewData(deckId)
            .then((res) => {
                if (token !== requestRef.current) return;
                setData(res);
                setLoading(false);
                onLoadedRef.current?.(res);
            })
            .catch((err) => {
                if (token !== requestRef.current) return;
                setError(errorMessage(err));
                setLoading(false);
            });
        return () => {
            // Invalidate any in-flight response when the deck changes/unmounts.
            requestRef.current++;
        };
    }, [deckId, refreshKey, reloadToken]);

    // Focus the primary button once the overview is ready (Anki autofocuses 开始学习).
    useEffect(() => {
        if (loading || error || !data) return;
        const id = window.setTimeout(() => {
            if (!document.querySelector(".ui-menu, .ui-dialog-layer, .ui-window")) {
                if (data.hasQueuedCard) studyBtnRef.current?.focus({ preventScroll: true });
            }
        }, 0);
        return () => window.clearTimeout(id);
    }, [loading, error, data]);

    const startStudy = useCallback(() => {
        onStartRef.current();
    }, []);

    /**
     * Desktop congrats page has no start button: pressing S / Enter on it moves to
     * the reviewer, which bounces back to the overview with a "no cards due"
     * tooltip when nothing is queued. We re-check the queue first so the 继续
     * button starts studying as soon as a card became available.
     */
    const retryStudy = useCallback(async () => {
        if (checking) return;
        setChecking(true);
        try {
            const res = await loadOverviewData(deckId);
            setData(res);
            onLoadedRef.current?.(res);
            if (res.hasQueuedCard) onStartRef.current();
            else notify(S.noCardsDue, "info");
        } catch (err) {
            notify(`${S.operationFailed}：${errorMessage(err)}`, "error");
        } finally {
            setChecking(false);
        }
    }, [checking, deckId, notify]);

    // While the congrats page is shown, re-check periodically so cards that become
    // due again (e.g. learning cards) bring the counts table back (desktop refreshes
    // the overview on its periodic timer as well).
    useEffect(() => {
        if (!data || data.hasQueuedCard || loading || error) return;
        const token = requestRef.current;
        const id = window.setInterval(() => {
            if (hasBlockingOverlay() || document.hidden) return;
            loadOverviewData(deckId)
                .then((res) => {
                    if (token !== requestRef.current) return;
                    setData(res);
                    onLoadedRef.current?.(res);
                })
                .catch(() => undefined);
        }, 30_000);
        return () => window.clearInterval(id);
    }, [data, deckId, error, loading]);

    const openOptions = useCallback(() => {
        if (onOpenOptionsRef.current) onOpenOptionsRef.current(deckId);
        else notify(S.optionsUnavailable, "info");
    }, [deckId, notify]);

    const openCustomStudy = useCallback(() => {
        if (onCustomStudyRef.current) onCustomStudyRef.current(deckId);
        else notify(S.customStudyUnavailable, "info");
    }, [deckId, notify]);

    const doUnbury = useCallback(async () => {
        if (busyAction) return;
        setBusyAction("unbury");
        try {
            await unburyDeck(deckId, "ALL");
            notify(S.unbury, "success");
            onDecksChangedRef.current?.();
            reload();
        } catch (err) {
            notify(`${S.operationFailed}：${errorMessage(err)}`, "error");
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, deckId, notify, reload]);

    const doRebuild = useCallback(async () => {
        if (busyAction) return;
        setBusyAction("rebuild");
        try {
            await rebuildFilteredDeck(deckId);
            notify(S.rebuild, "success");
            onDecksChangedRef.current?.();
            reload();
        } catch (err) {
            notify(`${S.operationFailed}：${errorMessage(err)}`, "error");
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, deckId, notify, reload]);

    const doEmpty = useCallback(async () => {
        if (busyAction) return;
        setBusyAction("empty");
        try {
            await emptyFilteredDeck(deckId);
            notify(S.empty, "success");
            onDecksChangedRef.current?.();
            reload();
        } catch (err) {
            notify(`${S.operationFailed}：${errorMessage(err)}`, "error");
        } finally {
            setBusyAction(null);
        }
    }, [busyAction, deckId, notify, reload]);

    const onKeyDown = useCallback(
        (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target;
            if (target instanceof HTMLElement) {
                const tag = target.tagName;
                if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
            }
            if (hasBlockingOverlay()) return;
            const key = e.key;
            const lower = key.toLowerCase();
            const current = data;
            // Let a focused button handle Enter/Space itself; otherwise start studying.
            const onControl = target instanceof Element && target.closest("button, a, input, select, textarea") !== null;
            if (!onControl && (key === "Enter" || key === " " || lower === "s" || lower === "enter")) {
                e.preventDefault();
                e.stopPropagation();
                if (current && !loading) {
                    if (current.hasQueuedCard) startStudy();
                    else void retryStudy();
                }
                return;
            }
            if (lower === "o") {
                e.preventDefault();
                e.stopPropagation();
                openOptions();
            } else if (lower === "c" && current && !current.filtered) {
                e.preventDefault();
                e.stopPropagation();
                openCustomStudy();
            } else if (lower === "u" && current && !current.filtered && current.hasBuried) {
                e.preventDefault();
                e.stopPropagation();
                void doUnbury();
            } else if (lower === "r" && current?.filtered) {
                e.preventDefault();
                e.stopPropagation();
                void doRebuild();
            } else if (lower === "e" && current?.filtered) {
                e.preventDefault();
                e.stopPropagation();
                void doEmpty();
            }
        },
        [data, loading, startStudy, retryStudy, openOptions, openCustomStudy, doUnbury, doRebuild, doEmpty],
    );

    useEffect(() => {
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [onKeyDown]);

    const counts = data?.counts ?? { new: 0, learning: 0, review: 0 };
    const buried = data?.buried ?? { new: 0, learning: 0, review: 0 };
    const filtered = !!data?.filtered;
    const canStart = !loading && !error && !!data;
    const finished = !!data && !data.hasQueuedCard;

    return (
        <div className="study-view study-view--overview" data-testid="study-view" data-study-view="overview">
            <div className="study-overview" data-testid="overview-view" data-finished={finished ? "true" : "false"}>
                <div className="study-overview__scroll">
                    <div className={cn("study-overview__inner", finished && "is-finished")}>
                        {loading ? (
                            <Spinner label={S.loading} />
                        ) : error ? (
                            <ErrorBox
                                message={S.overviewLoadFailed}
                                detail={error}
                                onRetry={reload}
                                testId="overview-error"
                            />
                        ) : data ? (
                            finished ? (
                                <CongratsPage
                                    prefix="overview"
                                    info={data.congrats}
                                    studiedToday={data.studiedToday}
                                    onUnbury={() => void doUnbury()}
                                    unburyDisabled={busyAction !== null}
                                    onCustomStudy={openCustomStudy}
                                    onContinue={() => void retryStudy()}
                                    onExit={onExit}
                                />
                            ) : (
                            <>
                                <h3 className="study-overview__title" data-testid="overview-title">
                                    {data.deckName}
                                </h3>
                                {data.descriptionHtml ? (
                                    <div
                                        className="study-overview__desc description"
                                        data-testid="overview-description"
                                        dangerouslySetInnerHTML={{ __html: data.descriptionHtml }}
                                    />
                                ) : null}
                                <table className="study-overview__table">
                                    <tbody>
                                        <tr>
                                            <td className="study-overview__counts-cell">
                                                <table className="study-overview__counts" data-testid="overview-counts">
                                                    <tbody>
                                                        <tr>
                                                            <td className="study-overview__label">{S.newCards}:</td>
                                                            <td className="study-overview__value">
                                                                <b>
                                                                    <span className="study-count study-count--new" data-testid="overview-count-new">
                                                                        {counts.new}
                                                                    </span>
                                                                    {buried.new > 0 ? (
                                                                        <span className="study-bury-count" title="因启用搁置后部分卡片被排除，此处的计数可能与牌组列表不符。">
                                                                            {`+${buried.new}`}
                                                                        </span>
                                                                    ) : null}
                                                                </b>
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="study-overview__label">{S.learning}:</td>
                                                            <td className="study-overview__value">
                                                                <b>
                                                                    <span className="study-count study-count--learn" data-testid="overview-count-learn">
                                                                        {counts.learning}
                                                                    </span>
                                                                    {buried.learning > 0 ? (
                                                                        <span className="study-bury-count">{`+${buried.learning}`}</span>
                                                                    ) : null}
                                                                </b>
                                                            </td>
                                                        </tr>
                                                        <tr>
                                                            <td className="study-overview__label">{S.toReview}:</td>
                                                            <td className="study-overview__value">
                                                                <b>
                                                                    <span className="study-count study-count--review" data-testid="overview-count-review">
                                                                        {counts.review}
                                                                    </span>
                                                                    {buried.review > 0 ? (
                                                                        <span className="study-bury-count">{`+${buried.review}`}</span>
                                                                    ) : null}
                                                                </b>
                                                            </td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </td>
                                            <td className="study-overview__study-cell">
                                                <button
                                                    ref={studyBtnRef}
                                                    type="button"
                                                    className="study-primary-btn"
                                                    data-testid="overview-study"
                                                    disabled={!canStart}
                                                    onClick={startStudy}
                                                >
                                                    {S.studyNow}
                                                </button>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </>
                            )
                        ) : null}
                    </div>
                </div>
                {data && !loading && !error ? (
                    <div className="study-overview__bottom" data-testid="overview-bottom">
                        <button
                            type="button"
                            className="study-pill-btn"
                            data-testid="overview-options"
                            title={S.shortcutHint("O")}
                            onClick={openOptions}
                        >
                            {S.options}
                        </button>
                        {filtered ? (
                            <>
                                <button
                                    type="button"
                                    className="study-pill-btn"
                                    data-testid="overview-rebuild"
                                    title={S.shortcutHint("R")}
                                    disabled={busyAction !== null}
                                    onClick={() => void doRebuild()}
                                >
                                    {S.rebuild}
                                </button>
                                <button
                                    type="button"
                                    className="study-pill-btn"
                                    data-testid="overview-empty"
                                    title={S.shortcutHint("E")}
                                    disabled={busyAction !== null}
                                    onClick={() => void doEmpty()}
                                >
                                    {S.empty}
                                </button>
                            </>
                        ) : (
                            <button
                                type="button"
                                className="study-pill-btn"
                                data-testid="overview-custom-study"
                                title={S.shortcutHint("C")}
                                onClick={openCustomStudy}
                            >
                                {S.customStudy}
                            </button>
                        )}
                        {!filtered && data.hasBuried ? (
                            <button
                                type="button"
                                className="study-pill-btn"
                                data-testid="overview-unbury"
                                title={S.shortcutHint("U")}
                                disabled={busyAction !== null}
                                onClick={() => void doUnbury()}
                            >
                                {S.unbury}
                            </button>
                        ) : null}
                        {!filtered ? (
                            <button
                                type="button"
                                className="study-pill-btn"
                                data-testid="overview-description-button"
                                onClick={() => setDescOpen(true)}
                            >
                                {S.description}
                            </button>
                        ) : null}
                    </div>
                ) : null}
                {tooltip}
                {data ? (
                    <DeckDescriptionDialog
                        open={descOpen}
                        deckId={deckId}
                        initialDeck={data.deck}
                        onClose={() => setDescOpen(false)}
                        onSaved={(deck) => {
                            notify(S.deckSaved, "success");
                            setData((prev) =>
                                prev
                                    ? {
                                          ...prev,
                                          deck: { ...prev.deck, ...deck },
                                          description: String(deck.normal?.description ?? ""),
                                          markdownDescription: !!deck.normal?.markdownDescription,
                                      }
                                    : prev,
                            );
                            reload();
                            onDecksChangedRef.current?.();
                        }}
                    />
                ) : null}
            </div>
        </div>
    );
}
