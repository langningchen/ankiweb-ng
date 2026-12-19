/** True retention, calendar, hours and answer-buttons cards. */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GraphCard, InputLabel, RangeRadios } from "../GraphCard";
import { GroupedBarChart, HoursChart, TooltipPortal, useChartHover } from "../charts";
import {
    calendarColor,
    calendarDateLabel,
    calendarEmptyColor,
    calendarWeekdayColor,
    localizedNumber,
} from "../format";
import { calendarBounds, linearScale } from "../official";
import { __t } from "../../../i18n";
import {
    buildCalendarYearView,
    buildButtonsView,
    buildHoursView,
    buildRetentionRows,
    calendarDayQuery,
    calendarWeekdayName,
    retentionPercent,
    type CalendarYearView,
} from "../transforms";
import type { GraphPreferences, GraphRange, GraphsResponse } from "../types";

export interface ActivityCardProps {
    data: GraphsResponse;
    revlogRange: "year" | "all";
    onSearch: (query: string) => void;
}

/* ==========================================================================
 * True retention — mirrors TrueRetention.svelte / TrueRetentionCombined.svelte /
 * TrueRetentionSingle.svelte / _true-retention-base.scss.
 * ========================================================================== */

export type RetentionMode = "young" | "mature" | "all";

export interface TrueRetentionCardProps extends ActivityCardProps {}

const RETENTION_HELP_URL = "https://docs.ankiweb.net/manual/deck-options#desired-retention";

export function TrueRetentionCard({ data, revlogRange }: TrueRetentionCardProps) {
    const [mode, setMode] = useState<RetentionMode>("all");
    const [helpOpen, setHelpOpen] = useState(false);
    const okRef = useRef<HTMLButtonElement>(null);
    const includeAllTime = revlogRange === "all";
    const rows = useMemo(
        () => buildRetentionRows(data.trueRetention, includeAllTime),
        [data.trueRetention, includeAllTime],
    );
    const help = "若使用 FSRS，您的实际记忆保留率预计会接近目标保留率。请注意单日数据存在波动，建议查看月度数据。";
    const helpTitle = "记忆保留率";
    // Official HelpModal: help text + "For more information, see <manual chapter> in the manual." + OK.
    const manualLinkLabel = __t("期望的记忆保留率");
    const manualTemplate = `更多信息，请参阅帮助手册中的 ${manualLinkLabel}。`;
    const manualLinkIndex = manualTemplate.indexOf(manualLinkLabel);
    const manualBefore = manualLinkIndex >= 0 ? manualTemplate.slice(0, manualLinkIndex) : manualTemplate;
    const manualAfter = manualLinkIndex >= 0 ? manualTemplate.slice(manualLinkIndex + manualLinkLabel.length) : "";
    const closeHelp = () => {
        setHelpOpen(false);
        // Return focus to the ? badge after closing.
        requestAnimationFrame(() => {
            const trigger = document.querySelector<HTMLElement>('[data-testid="stats-true-retention-help"]');
            trigger?.focus();
        });
    };
    useEffect(() => {
        if (!helpOpen) return;
        okRef.current?.focus();
    }, [helpOpen]);
    const controls = (
        <>
            <InputLabel>
                <input
                    type="radio"
                    name="stats-true-retention-mode"
                    checked={mode === "young"}
                    onChange={() => setMode("young")}
                    data-testid="stats-true-retention-mode-young"
                />
                欠熟练
            </InputLabel>
            <InputLabel>
                <input
                    type="radio"
                    name="stats-true-retention-mode"
                    checked={mode === "mature"}
                    onChange={() => setMode("mature")}
                    data-testid="stats-true-retention-mode-mature"
                />
                已熟练
            </InputLabel>
            <InputLabel>
                <input
                    type="radio"
                    name="stats-true-retention-mode"
                    checked={mode === "all"}
                    onChange={() => setMode("all")}
                    data-testid="stats-true-retention-mode-all"
                />
                所有
            </InputLabel>
        </>
    );
    return (
        <GraphCard
            title="记忆保留率"
            subtitle="间隔大于等于 1 天的卡片的通过率"
            help={help}
            helpTestId="stats-true-retention-help"
            onHelpClick={() => setHelpOpen(true)}
            testId="stats-true-retention"
            controls={controls}
        >
            <div className="stats-retention" data-testid="stats-true-retention-table">
                {mode === "all" ? (
                    <table>
                        <thead>
                            <tr>
                                <td />
                                <th scope="col" className="col-header young">欠熟练</th>
                                <th scope="col" className="col-header mature">已熟练</th>
                                <th scope="col">总计</th>
                                <th scope="col" className="col-header count">总数</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const totalPassed = row.data.youngPassed + row.data.maturePassed;
                                const totalFailed = row.data.youngFailed + row.data.matureFailed;
                                return (
                                    <tr key={row.key}>
                                        <th scope="row" className="row-header">{row.title}</th>
                                        <td className="young">{retentionPercent(row.data.youngPassed, row.data.youngFailed)}</td>
                                        <td className="mature">{retentionPercent(row.data.maturePassed, row.data.matureFailed)}</td>
                                        <td className="total">{retentionPercent(totalPassed, totalFailed)}</td>
                                        <td className="count">{localizedNumber(totalPassed + totalFailed)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                ) : (
                    <table>
                        <thead>
                            <tr>
                                <th scope="col" className="row-header">范围</th>
                                <th scope="col">通过</th>
                                <th scope="col">失败</th>
                                <th scope="col">记忆保留率</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const passed = mode === "young" ? row.data.youngPassed : row.data.maturePassed;
                                const failed = mode === "young" ? row.data.youngFailed : row.data.matureFailed;
                                return (
                                    <tr key={row.key}>
                                        <th scope="row" className="row-header">{row.title}</th>
                                        <td className="pass">{localizedNumber(passed)}</td>
                                        <td className="fail">{localizedNumber(failed)}</td>
                                        <td className="retention">{retentionPercent(passed, failed)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
            {helpOpen && typeof document !== "undefined"
                ? createPortal(
                      <div
                          className="stats-help-backdrop"
                          data-testid="stats-help-backdrop"
                          onMouseDown={(event) => {
                              if (event.target === event.currentTarget) closeHelp();
                          }}
                          onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                  // Close only the dialog; keep the screen open (in-page Escape handler).
                                  event.preventDefault();
                                  event.stopPropagation();
                                  closeHelp();
                              }
                          }}
                      >
                          <div
                              className="stats-help-dialog"
                              role="dialog"
                              aria-modal="true"
                              aria-labelledby="stats-help-title"
                              tabIndex={-1}
                              data-testid="stats-help-dialog"
                          >
                              <header className="stats-help-dialog__header">
                                  <h2 className="stats-help-dialog__title" id="stats-help-title">
                                      {helpTitle}
                                  </h2>
                                  <button
                                      type="button"
                                      className="stats-help-dialog__close"
                                      aria-label="关闭"
                                      data-testid="stats-help-close"
                                      onClick={closeHelp}
                                  >
                                      ×
                                  </button>
                              </header>
                              <div className="stats-help-dialog__body">
                                  <p className="stats-help-dialog__text">{help}</p>
                                  <p className="stats-help-dialog__manual">
                                      {manualBefore}
                                      <a
                                          href={RETENTION_HELP_URL}
                                          target="_blank"
                                          rel="noreferrer noopener"
                                          data-testid="stats-help-link"
                                      >
                                          {manualLinkLabel}
                                      </a>
                                      {manualAfter}
                                  </p>
                              </div>
                              <footer className="stats-help-dialog__footer">
                                  <button
                                      type="button"
                                      ref={okRef}
                                      className="stats-help-dialog__ok"
                                      data-testid="stats-help-ok"
                                      onClick={closeHelp}
                                  >
                                      确定
                                  </button>
                              </footer>
                          </div>
                      </div>,
                      document.body,
                  )
                : null}
        </GraphCard>
    );
}

/* ==========================================================================
 * Calendar — mirrors CalendarGraph.svelte / calendar.ts / CardCounts.svelte.
 * ========================================================================== */

export interface CalendarCardProps {
    data: GraphsResponse;
    revlogRange: "year" | "all";
    preferences: GraphPreferences;
    onPreferenceChange: (patch: Partial<GraphPreferences>) => void;
    onSearch: (query: string) => void;
}

function normalizeFirstDay(value: string | number | undefined): number {
    if (typeof value === "number" && Number.isFinite(value)) return ((Math.trunc(value) % 7) + 7) % 7;
    const raw = String(value ?? "").trim();
    if (raw !== "" && /^-?\d+$/.test(raw)) return ((Number(raw) % 7) + 7) % 7;
    const names: Record<string, number> = {
        SUNDAY: 0,
        MONDAY: 1,
        TUESDAY: 2,
        WEDNESDAY: 3,
        THURSDAY: 4,
        FRIDAY: 5,
        SATURDAY: 6,
    };
    const upper = raw.toUpperCase();
    return names[upper] ?? 0;
}

const WEEKDAY_NAMES: Record<number, string> = {
    0: "SUNDAY",
    1: "MONDAY",
    2: "TUESDAY",
    3: "WEDNESDAY",
    4: "THURSDAY",
    5: "FRIDAY",
    6: "SATURDAY",
};

function weekdayName(day: number): string {
    return WEEKDAY_NAMES[((day % 7) + 7) % 7] ?? "SUNDAY";
}

function isZhLang(): boolean {
    return typeof document !== "undefined" && (document.documentElement.lang || "zh").toLowerCase().startsWith("zh");
}

function CalendarSvg({ view, onSearch, onFirstDayChange }: {
    view: CalendarYearView;
    onSearch: (query: string) => void;
    onFirstDayChange: (day: number) => void;
}) {
    const bounds = calendarBounds();
    const { tip, showAt, showAtElement, hide } = useChartHover();
    const x = linearScale([-1, 53], [bounds.marginLeft, bounds.width - bounds.marginRight]);
    const rowHeight = bounds.height / 10; // 12
    const cellWidth = x(1) - x(0) - 2;
    const cellHeight = rowHeight - 2; // 10
    const maxCount = view.maxCount;
    const emptyColour = calendarEmptyColor();
    const weekdayColour = calendarWeekdayColor();
    const weekdayLabels = view.weekdayOrder;
    const clickableWeekdays = [0, 1, 5, 6];
    return (
        <div className="stats-chart stats-calendar">
            <svg
                className="stats-chart__svg stats-calendar__svg"
                viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                role="img"
                aria-label="日程表"
                data-testid="stats-calendar-grid"
                onMouseLeave={hide}
            >
                {maxCount > 0 ? (
                    <>
                        <g className="stats-calendar__weekdays">
                            {weekdayLabels.map((weekday, index) => {
                                const label = calendarWeekdayName(weekday);
                                const clickable = clickableWeekdays.includes(weekday);
                                return (
                                    <text
                                        key={weekday}
                                        x={x(1) - 3}
                                        y={bounds.marginTop + index * rowHeight}
                                        fill={weekdayColour}
                                        dominantBaseline="hanging"
                                        textAnchor="end"
                                        fontSize={isZhLang() ? "xx-small" : "small"}
                                        fontFamily="monospace"
                                        direction="ltr"
                                        style={{ userSelect: "none", cursor: clickable ? "pointer" : undefined }}
                                        data-testid={`stats-calendar-weekday-${weekday}`}
                                        onClick={clickable ? () => onFirstDayChange(weekday) : undefined}
                                        onKeyDown={
                                            clickable
                                                ? (event) => {
                                                      if (event.key === "Enter" || event.key === " ") {
                                                          event.preventDefault();
                                                          onFirstDayChange(weekday);
                                                      }
                                                  }
                                                : undefined
                                        }
                                        role={clickable ? "button" : undefined}
                                        tabIndex={clickable ? 0 : undefined}
                                    >
                                        {label}
                                    </text>
                                );
                            })}
                        </g>
                        <g className="stats-calendar__days">
                            {view.days.map((cell) => {
                                const html = `${calendarDateLabel(cell.date)}<br>${localizedNumber(cell.count, 0)} 次复习`;
                                const aria = `${calendarDateLabel(cell.date)} ${localizedNumber(cell.count, 0)} 次复习`;
                                const fill =
                                    cell.count === 0
                                        ? emptyColour
                                        : calendarColor(Math.sqrt(Math.min(1, cell.count / Math.max(1, maxCount))));
                                const clickable = cell.count > 0;
                                const xPos = x(cell.week + 1);
                                const yPos = bounds.marginTop + cell.weekday * rowHeight;
                                return (
                                    <rect
                                        key={`${cell.week}-${cell.weekday}`}
                                        x={xPos}
                                        y={yPos}
                                        width={`${cellWidth}`}
                                        height={cellHeight}
                                        fill={fill}
                                        className={clickable ? "is-clickable" : undefined}
                                        data-testid={`stats-calendar-cell-${cell.offset}`}
                                        data-offset={cell.offset}
                                        data-count={cell.count}
                                        data-week={cell.week}
                                        data-weekday={cell.weekday}
                                        aria-label={aria}
                                        tabIndex={clickable ? 0 : undefined}
                                        role={clickable ? "button" : "img"}
                                        onMouseMove={(event) => showAt(html, event.clientX, event.clientY)}
                                        onMouseEnter={(event) => showAt(html, event.clientX, event.clientY)}
                                        onFocus={(event) => showAtElement(html, event.currentTarget)}
                                        onBlur={hide}
                                        onMouseLeave={hide}
                                        onClick={clickable ? () => onSearch(calendarDayQuery(cell.offset)) : undefined}
                                        onKeyDown={
                                            clickable
                                                ? (event) => {
                                                      if (event.key === "Enter" || event.key === " ") {
                                                          event.preventDefault();
                                                          onSearch(calendarDayQuery(cell.offset));
                                                      }
                                                  }
                                                : undefined
                                        }
                                    />
                                );
                            })}
                        </g>
                    </>
                ) : (
                    <g className="stats-chart__no-data" data-testid="stats-calendar-empty">
                        <rect x={0} y={0} width={bounds.width} height={bounds.height} fill="var(--canvas-elevated)" />
                        <text x={bounds.width / 2} y={bounds.height / 2} textAnchor="middle" fill="grey">
                            {__t("无数据")}
                        </text>
                    </g>
                )}
            </svg>
            <TooltipPortal tip={tip} />
        </div>
    );
}

export function CalendarCard({ data, revlogRange, preferences, onPreferenceChange, onSearch }: CalendarCardProps) {
    const maxYear = new Date().getFullYear();
    const minYear = revlogRange === "year" ? maxYear - 1 : 2000;
    const [targetYear, setTargetYear] = useState(maxYear);
    useEffect(() => {
        setTargetYear((current) => (current < minYear ? minYear : current > maxYear ? maxYear : current));
    }, [minYear, maxYear]);
    const firstDay = normalizeFirstDay(preferences.calendarFirstDayOfWeek);
    const rolloverHour = data.rolloverHour ?? 4;
    const reviewCount = useMemo(() => {
        const out: Record<string, number> = {};
        for (const [key, counts] of Object.entries(data.reviews?.count ?? {})) {
            out[key] =
                (counts.learn ?? 0) +
                (counts.relearn ?? 0) +
                (counts.young ?? 0) +
                (counts.mature ?? 0) +
                (counts.filtered ?? 0);
        }
        return out;
    }, [data.reviews]);
    const view = useMemo(
        () => buildCalendarYearView(reviewCount, targetYear, firstDay, rolloverHour, revlogRange, new Date()),
        [reviewCount, targetYear, firstDay, rolloverHour, revlogRange],
    );
    const controls = (
        <div className="stats-calendar__nav" dir="ltr">
            <span>
                <button
                    type="button"
                    className="stats-calendar__button"
                    onClick={() => setTargetYear((y) => y - 1)}
                    disabled={minYear >= targetYear}
                    data-testid="stats-calendar-prev"
                >
                    ◄
                </button>
            </span>
            <span data-testid="stats-calendar-year">{targetYear}</span>
            <span>
                <button
                    type="button"
                    className="stats-calendar__button"
                    onClick={() => setTargetYear((y) => y + 1)}
                    disabled={targetYear >= maxYear}
                    data-testid="stats-calendar-next"
                >
                    ►
                </button>
            </span>
        </div>
    );
    return (
        <GraphCard title="日程表" testId="stats-calendar" controls={controls}>
            <CalendarSvg
                view={view}
                onSearch={onSearch}
                onFirstDayChange={(day) => onPreferenceChange({ calendarFirstDayOfWeek: weekdayName(day) })}
            />
        </GraphCard>
    );
}

/* ==========================================================================
 * Hours & answer buttons — follow page revlog range (default graph range = Year).
 * ========================================================================== */

function useFollowRevlogRange(revlogRange: "year" | "all"): [GraphRange, (next: GraphRange) => void] {
    const [range, setRange] = useState<GraphRange>("year");
    useEffect(() => {
        if (revlogRange === "all") setRange("all");
        else setRange((current) => (current === "all" ? "year" : current));
    }, [revlogRange]);
    return [range, setRange];
}

export function HoursCard({ data, revlogRange }: ActivityCardProps) {
    const [range, setRange] = useFollowRevlogRange(revlogRange);
    const view = useMemo(() => buildHoursView(data.hours, range), [data.hours, range]);
    return (
        <GraphCard
            title="逐小时分析"
            subtitle="当天逐小时的复习成功率。"
            testId="stats-hours"
            controls={
                <RangeRadios
                    value={range}
                    onChange={setRange}
                    includeAllTime={revlogRange === "all"}
                    testIdPrefix="stats-hours"
                />
            }
        >
            <HoursChart view={view} ariaLabel="逐小时分析" testId="stats-hours-svg" />
        </GraphCard>
    );
}

export function ButtonsCard({ data, revlogRange }: ActivityCardProps) {
    const [range, setRange] = useFollowRevlogRange(revlogRange);
    const view = useMemo(() => buildButtonsView(data.buttons, range), [data.buttons, range]);
    return (
        <GraphCard
            title="回答按钮"
            subtitle="按下每个按钮的次数。"
            testId="stats-buttons"
            controls={
                <RangeRadios
                    value={range}
                    onChange={setRange}
                    includeAllTime={revlogRange === "all"}
                    testIdPrefix="stats-buttons"
                />
            }
        >
            <GroupedBarChart view={view} ariaLabel="回答按钮" testId="stats-buttons-svg" />
        </GraphCard>
    );
}

