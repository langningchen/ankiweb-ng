/** Future due card — mirrors FutureDue.svelte / future-due.ts. */
import { useMemo, useState } from "react";
import { GraphCard, InputLabel, RangeRadios } from "../GraphCard";
import { HistogramChart } from "../charts";
import { buildFutureDueView, futureDueQuery } from "../transforms";
import type { GraphPreferences, GraphRange, GraphsResponse } from "../types";

export interface FutureDueCardProps {
    data: GraphsResponse;
    preferences: GraphPreferences;
    onPreferenceChange: (patch: Partial<GraphPreferences>) => void;
    onSearch: (query: string) => void;
}

export function FutureDueCard({ data, preferences, onPreferenceChange, onSearch }: FutureDueCardProps) {
    const [range, setRange] = useState<GraphRange>("month");
    const view = useMemo(
        () => buildFutureDueView(data.futureDue, range, preferences.futureDueShowBacklog),
        [data.futureDue, range, preferences.futureDueShowBacklog],
    );
    const controls = (
        <>
            {data.futureDue?.haveBacklog ? (
                <InputLabel>
                    <input
                        type="checkbox"
                        checked={preferences.futureDueShowBacklog}
                        onChange={(event) => onPreferenceChange({ futureDueShowBacklog: event.target.checked })}
                        data-testid="stats-future-due-backlog"
                    />
                    积压
                </InputLabel>
            ) : null}
            {/* FutureDue.svelte passes RevlogRange.All, so "全部时间" is always offered. */}
            <RangeRadios value={range} onChange={setRange} includeAllTime testIdPrefix="stats-future-due" />
        </>
    );
    return (
        <GraphCard
            title="预测"
            subtitle="将来到期的复习的数目"
            testId="stats-future-due"
            controls={controls}
            rows={view.rows}
            tableTestId="stats-future-due-table"
        >
            <HistogramChart
                view={view}
                ariaLabel="预测"
                testId="stats-future-due-svg"
                onBarClick={(bin) => onSearch(futureDueQuery(bin.x0, bin.x1, view.xDomain[1]))}
            />
        </GraphCard>
    );
}

