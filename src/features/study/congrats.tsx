/**
 * Shared congratulations page ("恭喜！今天的学习任务已完成。").
 *
 * Mirrors core/ts/routes/congrats/CongratsPage.svelte: desktop shows this page
 * from the overview whenever `col.sched._is_finished()` is true, i.e. when no
 * card is queued right now (`GetQueuedCards(fetchLimit=1).cards` is empty).
 * The 继续 / 返回牌组列表 buttons and the StudiedToday line are web-client
 * additions (desktop relies on the toolbar / D key and has no stats line).
 */
import { buildNextLearnParts } from "./data";
import type { CongratsInfo } from "./data";
import { STUDY_STRINGS as S } from "./strings";

export interface CongratsPageProps {
    /** SchedulerService.CongratsInfo (may still be loading). */
    info: CongratsInfo | null;
    /** SchedulerService.StudiedToday line, shown under the description. */
    studiedToday?: string;
    /** test id prefix: "review" or "overview". */
    prefix: "review" | "overview";
    onUnbury?: () => void;
    unburyDisabled?: boolean;
    onCustomStudy?: () => void;
    onContinue?: () => void;
    onExit?: () => void;
}

export function CongratsPage({
    info,
    studiedToday,
    prefix,
    onUnbury,
    unburyDisabled,
    onCustomStudy,
    onContinue,
    onExit,
}: CongratsPageProps) {
    const nextLearn = buildNextLearnParts(info);
    const testId = `${prefix}-congrats`;
    const buried = !!info && (info.haveSchedBuried || info.haveUserBuried);
    return (
        <div className="study-congrats" data-testid={testId}>
            <h1 className="study-congrats__title">{S.congratsHeading}</h1>
            {nextLearn && info ? (
                <p className="study-congrats__line" data-testid={`${testId}-next-learn`}>
                    {`${S.nextLearnDue(nextLearn.amount, nextLearn.unit)} ${S.learnRemaining(Number(info.learnRemaining ?? 0))}`}
                </p>
            ) : null}
            {info?.reviewRemaining ? <p className="study-congrats__line">{S.todayReviewLimitReached}</p> : null}
            {info?.newRemaining ? <p className="study-congrats__line">{S.todayNewLimitReached}</p> : null}
            {buried && onUnbury ? (
                <p className="study-congrats__line">
                    {S.buriedCardsFoundBefore}
                    <button
                        type="button"
                        className="study-link"
                        data-testid={`${testId}-unbury`}
                        disabled={unburyDisabled}
                        onClick={onUnbury}
                    >
                        {S.unbury}
                    </button>
                    {S.buriedCardsFoundAfter}
                </p>
            ) : null}
            {info && !info.isFilteredDeck && onCustomStudy ? (
                <p className="study-congrats__line">
                    {S.howToCustomStudyBefore}
                    <button type="button" className="study-link" data-testid={`${testId}-custom-study`} onClick={onCustomStudy}>
                        {S.customStudy}
                    </button>
                    {S.howToCustomStudyAfter}
                </p>
            ) : null}
            {info?.deckDescription ? (
                <div
                    className="study-congrats__desc"
                    data-testid={`${testId}-description`}
                    dangerouslySetInnerHTML={{ __html: info.deckDescription }}
                />
            ) : null}
            {studiedToday ? (
                <p className="study-congrats__stats" data-testid={`${testId}-stats`}>
                    {studiedToday}
                </p>
            ) : null}
            {onContinue || onExit ? (
                <div className="study-congrats__actions">
                    {onContinue ? (
                        <button
                            type="button"
                            className="study-primary-btn"
                            data-testid={`${testId}-continue`}
                            onClick={onContinue}
                        >
                            {S.continue}
                        </button>
                    ) : null}
                    {onExit ? (
                        <button type="button" className="study-pill-btn" data-testid={`${testId}-exit`} onClick={onExit}>
                            {S.backToDecks}
                        </button>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

export default CongratsPage;
