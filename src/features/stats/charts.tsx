/**
 * SVG charts for the statistics screen.
 *
 * Geometry, axis styling, color overlays and tooltip placement mirror the
 * official 26.11 graphs under core/ts/routes/graphs/ (viewBox 600x250 with
 * margins 70/70/20/25 for histograms, see graph-helpers.ts; DOM port of the
 * d3-rendered SVG described in histogram-graph.ts, buttons.ts, hours.ts,
 * reviews.ts).
 */
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { d3Ticks, defaultGraphBounds, niceDomain, type GraphBounds } from "./official";
import { localizedNumber } from "./format";
import { __t } from "../../i18n";
import type { HistogramBin } from "./types";
import type { ButtonsView, HistogramView, HoursView, ReviewsView, StackBin } from "./transforms";

const TICK_OPACITY = 0.5;

/* ==========================================================================
 * Tooltip (official Tooltip.svelte: padding 15px, radius 5px, 15px font,
 * background var(--canvas-overlay), shadow 0 2px 8px rgba(0,0,0,.15); placed
 * at cursor + 40px, shifted left as the pointer approaches the right edge).
 * ========================================================================== */

export interface TipState {
    html: string;
    x: number;
    y: number;
}

export function TooltipPortal({ tip }: { tip: TipState | null }) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
    useLayoutEffect(() => {
        if (!tip || !ref.current) return;
        const width = ref.current.offsetWidth;
        const shift = Math.round(width * 1.2 * (tip.x / Math.max(1, window.innerWidth)));
        setPos({ left: tip.x + 40 - shift, top: tip.y + 40 });
    }, [tip]);
    if (!tip || typeof document === "undefined") return null;
    return createPortal(
        <div
            ref={ref}
            className="stats-tooltip"
            data-testid="stats-tooltip"
            style={{ left: pos.left, top: pos.top }}
            dangerouslySetInnerHTML={{ __html: tip.html }}
        />,
        document.body,
    );
}

export function useChartHover() {
    const [tip, setTip] = useState<TipState | null>(null);
    const showAt = (html: string, clientX: number, clientY: number) => setTip({ html, x: clientX, y: clientY });
    const showAtElement = (html: string, el: Element) => {
        const rect = el.getBoundingClientRect();
        showAt(html, rect.left + rect.width / 2, Math.min(rect.top + rect.height / 2, rect.bottom));
    };
    const hide = () => setTip(null);
    return { tip, showAt, showAtElement, hide };
}

/* ==========================================================================
 * Shared geometry / axes
 * ========================================================================== */

function plotHeight(bounds: GraphBounds): number {
    return bounds.height - bounds.marginTop - bounds.marginBottom;
}

function makeSy(bounds: GraphBounds, yTop: number): (value: number) => number {
    const bottom = bounds.height - bounds.marginBottom;
    const h = plotHeight(bounds);
    return (value: number) => bottom - (yTop > 0 ? value / yTop : 0) * h;
}

function makeSx(bounds: GraphBounds, xMin: number, xMax: number): (value: number) => number {
    const left = bounds.marginLeft;
    const right = bounds.width - bounds.marginRight;
    const span = xMax - xMin;
    return (value: number) => (span === 0 ? left : left + ((value - xMin) / span) * (right - left));
}

interface AxisProps {
    bounds: GraphBounds;
    xTicks: number[];
    sx: (value: number) => number;
    xTickLabels?: string[];
    xTickFormat?: (value: number) => string;
    yTicks: number[];
    sy: (value: number) => number;
    yTickFormat?: (value: number) => string;
    y2Ticks?: number[];
    y2TickFormat?: (value: number) => string;
}

function GraphAxes({ bounds, xTicks, sx, xTickLabels, xTickFormat, yTicks, sy, yTickFormat, y2Ticks, y2TickFormat }: AxisProps) {
    const left = bounds.marginLeft;
    const right = bounds.width - bounds.marginRight;
    const top = bounds.marginTop;
    const bottom = bounds.height - bounds.marginBottom;
    const formatY = yTickFormat ?? ((v: number) => localizedNumber(v));
    const formatX = xTickFormat ?? ((v: number) => localizedNumber(v));
    return (
        <g className="stats-chart__axes" fill="currentColor">
            {/* y axis (left) */}
            <line x1={left} x2={left} y1={top} y2={bottom} stroke="currentColor" strokeOpacity={0.05} />
            {yTicks.map((tick) => {
                const y = sy(tick);
                return (
                    <g key={`y-${tick}`}>
                        <line x1={left - 6} x2={left} y1={y} y2={y} stroke="currentColor" strokeOpacity={0.1} />
                        <text x={left - 9} y={y} dy="0.32em" textAnchor="end" fillOpacity={TICK_OPACITY}>
                            {formatY(tick)}
                        </text>
                    </g>
                );
            })}
            {/* x axis */}
            <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="currentColor" strokeOpacity={0.05} />
            {xTicks.map((tick, index) => {
                const x = sx(tick);
                const label = xTickLabels ? xTickLabels[index] ?? "" : formatX(tick);
                return (
                    <g key={`x-${tick}-${index}`}>
                        <line x1={x} x2={x} y1={bottom} y2={bottom + 6} stroke="currentColor" strokeOpacity={0.1} />
                        <text x={x} y={bottom + 9} dy="0.71em" textAnchor="middle" fillOpacity={TICK_OPACITY}>
                            {label}
                        </text>
                    </g>
                );
            })}
            {/* right (secondary) axis */}
            {y2Ticks ? (
                <g>
                    <line x1={right} x2={right} y1={top} y2={bottom} stroke="currentColor" strokeOpacity={0.05} />
                    {y2Ticks.map((tick) => {
                        const y = sy(tick);
                        const label = y2TickFormat ? y2TickFormat(tick) : localizedNumber(tick);
                        return (
                            <g key={`y2-${tick}`}>
                                <line x1={right} x2={right + 6} y1={y} y2={y} stroke="currentColor" strokeOpacity={0.1} />
                                <text x={right + 9} y={y} dy="0.32em" textAnchor="start" fillOpacity={TICK_OPACITY}>
                                    {label}
                                </text>
                            </g>
                        );
                    })}
                </g>
            ) : null}
        </g>
    );
}

function NoDataOverlay({ bounds, text }: { bounds: GraphBounds; text: string }) {
    return (
        <g className="stats-chart__no-data">
            <rect x={0} y={0} width={bounds.width} height={bounds.height} fill="var(--canvas-elevated)" />
            <text x={bounds.width / 2} y={bounds.height / 2} textAnchor="middle" fill="grey">
                {text}
            </text>
        </g>
    );
}

/**
 * Smooth area path for the cumulative / accuracy overlay. Uses a uniform
 * quadratic B-spline through segment midpoints (stays inside the control
 * polygon, like d3's curveBasis, without Catmull-Rom overshoot).
 */
function smoothAreaPath(points: { x: number; y: number }[], baseY: number): string {
    if (points.length === 0) return "";
    const first = points[0]!;
    let d = `M${first.x},${baseY}L${first.x},${first.y}`;
    if (points.length === 1) {
        return `${d}L${first.x},${baseY}Z`;
    }
    const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    if (points.length === 2) {
        d += `L${points[1]!.x},${points[1]!.y}`;
    } else {
        let cursor = first;
        for (let i = 1; i < points.length - 1; i++) {
            const control = points[i]!;
            const next = points[i + 1]!;
            const m = mid(control, next);
            d += `Q${control.x},${control.y} ${m.x},${m.y}`;
            cursor = m;
        }
        const last = points[points.length - 1]!;
        d += `L${cursor.x},${cursor.y}L${last.x},${last.y}`;
    }
    d += `L${points[points.length - 1]!.x},${baseY}Z`;
    return d;
}

function AreaOverlay({ points, baseY }: { points: { x: number; y: number }[]; baseY: number }) {
    if (points.length === 0) return null;
    return <path className="stats-chart__area" d={smoothAreaPath(points, baseY)} />;
}

function niceYTicks(yMax: number, nice: boolean): { top: number; ticks: number[] } {
    if (!(yMax > 0)) return { top: 1, ticks: d3Ticks(0, 1, 5) };
    const top = nice ? niceDomain(0, yMax, 10)[1] : yMax;
    return { top, ticks: d3Ticks(0, top, 5) };
}

interface HoverGroupProps {
    x: number;
    y: number;
    width: number;
    height: number;
    tooltip?: string;
    ariaLabel?: string;
    clickable: boolean;
    dataAttrs?: Record<string, string | number>;
    children?: ReactNode;
    show: (html: string, clientX: number, clientY: number) => void;
    showAtElement: (html: string, el: Element) => void;
    hide: () => void;
    onClick?: () => void;
}

function HoverGroup({ x, y, width, height, tooltip, ariaLabel, clickable, dataAttrs, children, show, showAtElement, hide, onClick }: HoverGroupProps) {
    const html = tooltip ?? "";
    const canFocus = !!html;
    return (
        <g
            className={`stats-chart__bar-group${clickable ? " is-clickable" : ""}`}
            {...dataAttrs}
            tabIndex={canFocus ? 0 : undefined}
            role={clickable ? "button" : canFocus ? "img" : undefined}
            aria-label={ariaLabel ?? html.replace(/<[^>]*>/g, " ").trim()}
            onMouseMove={(event) => html && show(html, event.clientX, event.clientY)}
            onMouseEnter={(event) => html && show(html, event.clientX, event.clientY)}
            onMouseLeave={hide}
            onFocus={(event) => html && showAtElement(html, event.currentTarget)}
            onBlur={hide}
            onClick={clickable && onClick ? () => onClick() : undefined}
            onKeyDown={
                clickable && onClick
                    ? (event) => {
                          if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onClick();
                          }
                      }
                    : undefined
            }
        >
            {children}
            <rect className="stats-chart__hover" x={x} y={y} width={Math.max(0, width)} height={Math.max(0, height)} />
        </g>
    );
}

/* ==========================================================================
 * Histogram chart (future-due, added, intervals, stability, ease, difficulty,
 * retrievability) — mirrors histogram-graph.ts / HistogramGraph.svelte.
 * ========================================================================== */

export interface HistogramChartProps {
    view: HistogramView;
    ariaLabel: string;
    testId?: string;
    onBarClick?: (bin: HistogramBin, index: number) => void;
    emptyText?: string;
}

export function HistogramChart({ view, ariaLabel, testId, onBarClick, emptyText }: HistogramChartProps) {
    const emptyLabel = emptyText ?? __t("无数据");
    const bounds = defaultGraphBounds();
    const { tip, showAt, showAtElement, hide } = useChartHover();
    const [xMin, xMax] = view.xDomain;
    const sx = makeSx(bounds, xMin, xMax);
    const { top: yTop, ticks: yTicks } = niceYTicks(view.yMax, true);
    const sy = makeSy(bounds, yTop);
    const baseY = bounds.height - bounds.marginBottom;
    const barGap = 1;
    const thresholdX = (bin: HistogramBin) => {
        const rawX = sx(bin.x0);
        const rawWidth = sx(bin.x1) - rawX;
        const width = Math.max(0, rawWidth - barGap);
        return { x: rawX, width };
    };
    const area = (() => {
        if (!view.areaValues || view.areaValues.length === 0 || !view.hasData) return null;
        const areaMax = view.areaMax ?? Math.max(...view.areaValues);
        if (!(areaMax > 0)) return null;
        const areaTop = niceDomain(0, areaMax, 10)[1];
        const syArea = makeSy(bounds, areaTop);
        const points: { x: number; y: number }[] = [];
        for (let i = 0; i < view.bins.length; i++) {
            const bin = view.bins[i]!;
            const value = view.areaValues[i] ?? 0;
            const x = i === 0 ? sx(bin.x0) : sx(view.bins[i - 1]!.x1);
            points.push({ x, y: syArea(value) });
        }
        return { points, ticks: d3Ticks(0, areaTop, 5), tickFormat: view.areaTickFormat };
    })();
    return (
        <div className="stats-chart" data-testid={testId ? `${testId}-wrap` : undefined}>
            <svg
                className="stats-chart__svg"
                viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                role="img"
                aria-label={ariaLabel}
                data-testid={testId}
                onMouseLeave={hide}
            >
                {area ? <AreaOverlay points={area.points} baseY={baseY} /> : null}
                {view.hasData
                    ? view.bins.map((bin, index) => {
                          const { x, width } = thresholdX(bin);
                          const y = sy(bin.value);
                          const height = Math.max(0, baseY - y);
                          const clickable = !!onBarClick && bin.value > 0;
                          return (
                              <HoverGroup
                                  key={`${bin.x0}-${index}`}
                                  x={sx(bin.x0)}
                                  y={bounds.marginTop}
                                  width={Math.max(1, sx(bin.x1) - sx(bin.x0) - barGap)}
                                  height={plotHeight(bounds)}
                                  tooltip={bin.tooltip ?? bin.title}
                                  ariaLabel={bin.ariaLabel}
                                  clickable={clickable}
                                  dataAttrs={{ "data-x0": bin.x0, "data-x1": bin.x1, "data-value": bin.value }}
                                  show={showAt}
                                  showAtElement={showAtElement}
                                  hide={hide}
                                  onClick={clickable ? () => onBarClick?.(bin, index) : undefined}
                              >
                                  <rect
                                      className="stats-chart__bar"
                                      x={x}
                                      y={y}
                                      width={width}
                                      height={height}
                                      rx={1}
                                      fill={bin.fill ?? "grey"}
                                  />
                              </HoverGroup>
                          );
                      })
                    : null}
                <GraphAxes
                    bounds={bounds}
                    xTicks={view.xTicks}
                    sx={sx}
                    xTickFormat={view.xTickFormat}
                    yTicks={yTicks}
                    sy={sy}
                    y2Ticks={area?.ticks}
                    y2TickFormat={area?.tickFormat}
                />
                {!view.hasData ? <NoDataOverlay bounds={bounds} text={emptyLabel} /> : null}
            </svg>
            <TooltipPortal tip={tip} />
        </div>
    );
}

/* ==========================================================================
 * Stacked reviews chart — mirrors reviews.ts / ReviewsGraph.svelte.
 * ========================================================================== */

export interface StackedBarChartProps {
    view: ReviewsView;
    ariaLabel: string;
    testId?: string;
    emptyText?: string;
}

export function StackedBarChart({ view, ariaLabel, testId, emptyText }: StackedBarChartProps) {
    const emptyLabel = emptyText ?? __t("无数据");
    const bounds = defaultGraphBounds();
    const { tip, showAt, showAtElement, hide } = useChartHover();
    const [xMin, xMax] = view.xDomain;
    const sx = makeSx(bounds, xMin, xMax);
    const { top: yTop, ticks: yTicks } = niceYTicks(view.yMax, true);
    const sy = makeSy(bounds, yTop);
    const baseY = bounds.height - bounds.marginBottom;
    const barGap = 1;
    const area = (() => {
        if (!view.areaValues || view.areaValues.length === 0 || !view.hasData) return null;
        const areaMax = view.areaMax ?? Math.max(...view.areaValues);
        if (!(areaMax > 0)) return null;
        const areaTop = niceDomain(0, areaMax, 10)[1];
        const syArea = makeSy(bounds, areaTop);
        const points: { x: number; y: number }[] = [];
        for (let i = 0; i < view.bins.length; i++) {
            const bin = view.bins[i]!;
            const value = view.areaValues[i] ?? 0;
            const x = i === 0 ? sx(bin.x0) : sx(view.bins[i - 1]!.x1);
            points.push({ x, y: syArea(value) });
        }
        return { points, ticks: d3Ticks(0, areaTop, 5), tickFormat: view.areaTickFormat };
    })();
    const barWidth = (bin: StackBin) => Math.max(0, sx(bin.x1) - sx(bin.x0) - barGap);
    return (
        <div className="stats-chart">
            <svg
                className="stats-chart__svg"
                viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                role="img"
                aria-label={ariaLabel}
                data-testid={testId}
                onMouseLeave={hide}
            >
                {area ? <AreaOverlay points={area.points} baseY={baseY} /> : null}
                {view.hasData
                    ? view.bins.map((bin, index) => {
                          const x = sx(bin.x0);
                          const width = barWidth(bin);
                          let cumulative = 0;
                          const rects: ReactNode[] = [];
                          for (let state = 0; state < bin.segments.length; state++) {
                              const seg = bin.segments[state]!;
                              if (!(seg.value > 0)) continue;
                              cumulative += seg.value;
                              const y = sy(cumulative);
                              const height = Math.max(0, sy(cumulative - seg.value) - y);
                              rects.push(
                                  <rect
                                      key={state}
                                      className="stats-chart__bar"
                                      x={x}
                                      y={y}
                                      width={width}
                                      height={height}
                                      rx={1}
                                      fill={seg.fill}
                                  />,
                              );
                          }
                          return (
                              <HoverGroup
                                  key={`${bin.x0}-${index}`}
                                  x={x}
                                  y={bounds.marginTop}
                                  width={width}
                                  height={plotHeight(bounds)}
                                  tooltip={bin.tooltip}
                                  ariaLabel={bin.ariaLabel}
                                  clickable={false}
                                  dataAttrs={{ "data-x0": bin.x0, "data-x1": bin.x1, "data-value": bin.value }}
                                  show={showAt}
                                  showAtElement={showAtElement}
                                  hide={hide}
                              >
                                  {rects}
                              </HoverGroup>
                          );
                      })
                    : null}
                <GraphAxes
                    bounds={bounds}
                    xTicks={view.xTicks}
                    sx={sx}
                    xTickFormat={view.xTickFormat}
                    yTicks={yTicks}
                    sy={sy}
                    yTickFormat={view.yTickFormat}
                    y2Ticks={area?.ticks}
                    y2TickFormat={area?.tickFormat}
                />
                {!view.hasData ? <NoDataOverlay bounds={bounds} text={emptyLabel} /> : null}
            </svg>
            <TooltipPortal tip={tip} />
        </div>
    );
}

/* ==========================================================================
 * Hours chart — mirrors hours.ts / HourGraph.svelte (band scale, accuracy
 * area overlay + percentage right axis).
 * ========================================================================== */

export interface HoursChartProps {
    view: HoursView;
    ariaLabel: string;
    testId?: string;
    emptyText?: string;
}

const HOURS_PADDING_INNER = 0.1;

export function HoursChart({ view, ariaLabel, testId, emptyText }: HoursChartProps) {
    const emptyLabel = emptyText ?? __t("无数据");
    const bounds = defaultGraphBounds();
    const { tip, showAt, showAtElement, hide } = useChartHover();
    const all = view.bins;
    const n = all.length;
    const left = bounds.marginLeft;
    const right = bounds.width - bounds.marginRight;
    const width = right - left;
    const step = width / Math.max(1, n - HOURS_PADDING_INNER);
    const band = step * (1 - HOURS_PADDING_INNER);
    const bandX = (i: number) => left + i * step;
    const { top: yTop, ticks: yTicks } = niceYTicks(view.yMax, true);
    const sy = makeSy(bounds, yTop);
    const baseY = bounds.height - bounds.marginBottom;
    const syArea = makeSy(bounds, 1);
    const areaPoints: { x: number; y: number }[] = [];
    for (let i = 0; i < n; i++) {
        const ratio = view.ratioValues[i];
        if (!Number.isFinite(ratio)) continue;
        areaPoints.push({ x: bandX(i) + band / 2, y: syArea(ratio!) });
    }
    const xTickPositions = all.map((_, i) => bandX(i) + band / 2);
    return (
        <div className="stats-chart">
            <svg
                className="stats-chart__svg"
                viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                role="img"
                aria-label={ariaLabel}
                data-testid={testId}
                onMouseLeave={hide}
            >
                {view.hasData && areaPoints.length > 0 ? <AreaOverlay points={areaPoints} baseY={baseY} /> : null}
                {view.hasData
                    ? all.map((bin, hour) => {
                          const x = bandX(hour);
                          const y = sy(bin.value);
                          const height = Math.max(0, baseY - y);
                          return (
                              <HoverGroup
                                  key={hour}
                                  x={x}
                                  y={bounds.marginTop}
                                  width={band}
                                  height={plotHeight(bounds)}
                                  tooltip={bin.tooltip}
                                  ariaLabel={bin.ariaLabel}
                                  clickable={false}
                                  dataAttrs={{ "data-x0": hour, "data-x1": hour + 1, "data-value": bin.value }}
                                  show={showAt}
                                  showAtElement={showAtElement}
                                  hide={hide}
                              >
                                  <rect
                                      className="stats-chart__bar"
                                      x={x}
                                      y={y}
                                      width={band}
                                      height={height}
                                      rx={1}
                                      fill={bin.fill ?? "grey"}
                                  />
                              </HoverGroup>
                          );
                      })
                    : null}
                <GraphAxes
                    bounds={bounds}
                    xTicks={view.hours}
                    sx={(value) => {
                        const i = view.hours.indexOf(value);
                        return i < 0 ? left : xTickPositions[i]!;
                    }}
                    xTickFormat={(v) => localizedNumber(v, 0)}
                    yTicks={yTicks}
                    sy={sy}
                    y2Ticks={d3Ticks(0, 1, 5)}
                    y2TickFormat={(v) => `${Math.round(v * 100)}%`}
                />
                {!view.hasData ? <NoDataOverlay bounds={bounds} text={emptyLabel} /> : null}
            </svg>
            <TooltipPortal tip={tip} />
        </div>
    );
}

/* ==========================================================================
 * Answer-buttons grouped bars — mirrors buttons.ts / ButtonsGraph.svelte.
 * ========================================================================== */

export interface GroupedBarChartProps {
    view: ButtonsView;
    ariaLabel: string;
    testId?: string;
    emptyText?: string;
}

const BUTTON_PADDING_INNER = 0.1;

export function GroupedBarChart({ view, ariaLabel, testId, emptyText }: GroupedBarChartProps) {
    const emptyLabel = emptyText ?? __t("无数据");
    const bounds = defaultGraphBounds();
    const { tip, showAt, showAtElement, hide } = useChartHover();
    const left = bounds.marginLeft;
    const right = bounds.width - bounds.marginRight;
    const groupCount = Math.max(1, view.groups.length);
    const groupStep = (right - left) / groupCount;
    const buttonOuter = 1;
    const buttonInner = BUTTON_PADDING_INNER;
    const buttonStep = groupStep / Math.max(0.001, 4 - buttonInner + buttonOuter * 2);
    const buttonWidth = buttonStep * (1 - buttonInner);
    const buttonStart = (groupStep - buttonStep * (4 - buttonInner)) * 0.5;
    const groupX = (g: number) => left + g * groupStep;
    const groupTicks = view.groups.map((_, g) => groupX(g) + groupStep / 2);
    const groupLabels = view.groups.map((group) => group.label);
    const { top: yTop, ticks: yTicks } = niceYTicks(view.yMax, false);
    const sy = makeSy(bounds, yTop);
    const baseY = bounds.height - bounds.marginBottom;
    return (
        <div className="stats-chart">
            <svg
                className="stats-chart__svg"
                viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                role="img"
                aria-label={ariaLabel}
                data-testid={testId}
                onMouseLeave={hide}
            >
                {view.hasData
                    ? view.groups.map((group, g) =>
                          group.bars.map((bar, b) => {
                              const x = groupX(g) + buttonStart + b * buttonStep;
                              const y = sy(bar.value);
                              const height = Math.max(0, baseY - y);
                              return (
                                  <HoverGroup
                                      key={`${group.key}-${b}`}
                                      x={x}
                                      y={bounds.marginTop}
                                      width={buttonWidth}
                                      height={plotHeight(bounds)}
                                      tooltip={bar.tooltip}
                                      ariaLabel={bar.ariaLabel}
                                      clickable={false}
                                      dataAttrs={{ "data-group": group.key, "data-key": bar.dataKey ?? "", "data-value": bar.value }}
                                      show={showAt}
                                      showAtElement={showAtElement}
                                      hide={hide}
                                  >
                                      <rect
                                          className="stats-chart__bar"
                                          x={x}
                                          y={y}
                                          width={buttonWidth}
                                          height={height}
                                          rx={1}
                                          fill={bar.fill}
                                          opacity={0.8}
                                      />
                                  </HoverGroup>
                              );
                          }),
                      )
                    : null}
                <GraphAxes
                    bounds={bounds}
                    xTicks={groupTicks}
                    sx={(v) => v}
                    xTickLabels={groupLabels}
                    yTicks={yTicks}
                    sy={sy}
                />
                {!view.hasData ? <NoDataOverlay bounds={bounds} text={emptyLabel} /> : null}
            </svg>
            <TooltipPortal tip={tip} />
        </div>
    );
}

