/** Reviews card — mirrors ReviewsGraph.svelte / reviews.ts. */
import { useEffect, useMemo, useState } from "react";
import { GraphCard, InputLabel, RangeRadios } from "../GraphCard";
import { StackedBarChart } from "../charts";
import { buildReviewsView } from "../transforms";
import type { GraphRange, GraphsResponse } from "../types";

export interface ReviewsCardProps {
    data: GraphsResponse;
    revlogRange: "year" | "all";
    onSearch: (query: string) => void;
}

export function ReviewsCard({ data, revlogRange }: ReviewsCardProps) {
    const [range, setRange] = useState<GraphRange>("month");
    const [showTime, setShowTime] = useState(false);
    // ReviewsGraph passes followRevlog: the graph range follows the page revlog range.
    useEffect(() => {
        if (revlogRange === "all") setRange("all");
        else setRange((current) => (current === "all" ? "year" : current));
    }, [revlogRange]);
    const view = useMemo(() => buildReviewsView(data.reviews, range, showTime), [data.reviews, range, showTime]);
    const controls = (
        <>
            <InputLabel>
                <input
                    type="checkbox"
                    checked={showTime}
                    onChange={(event) => setShowTime(event.target.checked)}
                    data-testid="stats-reviews-time-toggle"
                />
                用时
            </InputLabel>
            <RangeRadios
                value={range}
                onChange={setRange}
                includeAllTime={revlogRange === "all"}
                testIdPrefix="stats-reviews"
            />
        </>
    );
    return (
        <GraphCard
            title="复习"
            subtitle={showTime ? "答题用时" : "已经回答的问题的数量。"}
            testId="stats-reviews"
            controls={controls}
            rows={view.rows}
            tableTestId="stats-reviews-table"
        >
            <StackedBarChart view={view} ariaLabel="复习" testId="stats-reviews-svg" />
        </GraphCard>
    );
}

