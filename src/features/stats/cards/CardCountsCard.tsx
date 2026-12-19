/** Card counts card — mirrors CardCounts.svelte / card-counts.ts. */
import { useMemo } from "react";
import { GraphCard, InputLabel } from "../GraphCard";
import { localizedNumber } from "../format";
import { CARD_COUNT_COLOURS, cardCountsBounds } from "../official";
import { cardCountQuery } from "../transforms";
import type { CardCountValues, GraphPreferences, GraphsResponse } from "../types";

export interface CardCountsCardProps {
    data: GraphsResponse;
    preferences: GraphPreferences;
    onPreferenceChange: (patch: Partial<GraphPreferences>) => void;
    onSearch: (query: string) => void;
}

type CountKey = keyof CardCountValues;

interface CountRow {
    key: CountKey;
    label: string;
    count: number;
    show: boolean;
    colour: string;
    query: string;
}

/* State order and colours from card-counts.ts (barColours). */
const COUNT_DEFS: { key: CountKey; label: string; colour: string }[] = [
    { key: "newCards", label: "未学习", colour: CARD_COUNT_COLOURS[0] },
    { key: "learn", label: "学习中", colour: CARD_COUNT_COLOURS[1] },
    { key: "relearn", label: "重学中", colour: CARD_COUNT_COLOURS[2] },
    { key: "young", label: "欠熟练", colour: CARD_COUNT_COLOURS[3] },
    { key: "mature", label: "已熟练", colour: CARD_COUNT_COLOURS[4] },
    { key: "suspended", label: "已暂停", colour: CARD_COUNT_COLOURS[5] },
    { key: "buried", label: "已搁置", colour: CARD_COUNT_COLOURS[6] },
];

/** d3 arc() path with innerRadius 0 (clockwise from 12 o'clock). */
function slicePath(r: number, a0: number, a1: number): string {
    const point = (a: number) => [r * Math.sin(a), -r * Math.cos(a)] as const;
    const [x0, y0] = point(a0);
    const [x1, y1] = point(a1);
    const largeArc = a1 - a0 > Math.PI ? 1 : 0;
    if (a1 - a0 >= Math.PI * 2 - 1e-6) {
        // Full circle: two arcs around the center.
        const [xm, ym] = point(a0 + Math.PI);
        return `M${x0},${y0}A${r},${r},0,1,1,${xm},${ym}A${r},${r},0,1,1,${x0},${y0}L0,0Z`;
    }
    return `M0,0L${x0},${y0}A${r},${r},0,${largeArc},1,${x1},${y1}Z`;
}

export function CardCountsCard({ data, preferences, onPreferenceChange, onSearch }: CardCountsCardProps) {
    const separateInactive = preferences.cardCountsSeparateInactive;
    const countData = separateInactive ? data.cardCounts?.excludingInactive : data.cardCounts?.includingInactive;
    const bounds = cardCountsBounds();
    const radius = bounds.height / 2 - bounds.marginTop - bounds.marginBottom; // 105
    const cx = radius;
    const cy = radius + bounds.marginTop; // (105, 125)
    const rows: CountRow[] = COUNT_DEFS.map((def) => ({
        key: def.key,
        label: def.label,
        count: countData?.[def.key] ?? 0,
        show: def.key !== "suspended" && def.key !== "buried" ? true : separateInactive,
        colour: def.colour,
        query: cardCountQuery(def.key, separateInactive),
    }));
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    const xMax = Math.max(1, total);
    const slices = useMemo(() => {
        // d3.pie() defaults to descending value order; colours follow the state order.
        const sorted = rows
            .map((row, index) => ({ row, index }))
            .sort((a, b) => b.row.count - a.row.count || a.index - b.index);
        let angle = 0;
        return sorted
            .filter((item) => item.row.count > 0)
            .map((item) => {
                const sweep = (item.row.count / xMax) * Math.PI * 2;
                const start = angle;
                angle += sweep;
                return { ...item, start, end: angle };
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [separateInactive, data.cardCounts]);
    const tableRows = rows.filter((row) => row.show);
    return (
        <GraphCard
            title="卡片数量"
            testId="stats-card-counts"
            controls={
                <InputLabel>
                    <input
                        type="checkbox"
                        checked={separateInactive}
                        onChange={(event) => onPreferenceChange({ cardCountsSeparateInactive: event.target.checked })}
                        data-testid="stats-card-counts-separate"
                    />
                    分开统计暂停/搁置的卡片
                </InputLabel>
            }
        >
            <div className="stats-counts">
                <div className="stats-counts__svg" data-testid="stats-card-counts-chart">
                    <svg
                        viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                        style={{ opacity: total > 0 ? 1 : 0 }}
                        role="img"
                        aria-label="卡片数量"
                    >
                        <g transform={`translate(${cx},${cy})`}>
                            {total > 0
                                ? slices.map(({ row, start, end, index }) => (
                                      <path
                                          key={row.key}
                                          data-testid={`stats-counts-slice-${row.key}`}
                                          d={slicePath(radius, start, end)}
                                          fill={row.colour}
                                          data-count={row.count}
                                          data-index={index}
                                      />
                                  ))
                                : null}
                        </g>
                    </svg>
                </div>
                <div className="stats-counts__table" data-testid="stats-card-counts-table">
                    <table>
                        <tbody>
                            {tableRows.map((row) => (
                                <tr key={row.key} data-testid={`stats-counts-row-${row.key}`}>
                                    <td>
                                        <span className="stats-counts__swatch" style={{ color: row.colour }}>
                                            ■&nbsp;
                                        </span>
                                        {preferences.browserLinksSupported ? (
                                            <button
                                                type="button"
                                                className="stats-counts__link"
                                                onClick={() => onSearch(row.query)}
                                            >
                                                {row.label}
                                            </button>
                                        ) : (
                                            <span>{row.label}</span>
                                        )}
                                    </td>
                                    <td className="right">{localizedNumber(row.count)}</td>
                                    <td className="right">{`${localizedNumber((row.count / xMax) * 100, 2)}%`}</td>
                                </tr>
                            ))}
                            <tr data-testid="stats-counts-row-total">
                                <td>
                                    <span className="stats-counts__swatch" style={{ visibility: "hidden" }}>
                                        ■&nbsp;
                                    </span>
                                    总计
                                </td>
                                <td className="right">{localizedNumber(total)}</td>
                                <td className="right" />
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </GraphCard>
    );
}

