import { GraphCard } from "../GraphCard";
import { buildTodayLines } from "../format";
import type { GraphsResponse } from "../types";

/** "今天" summary card (TodayStats.svelte): studied count, time, accuracy and type counts. */
export function TodayCard({ data }: { data: GraphsResponse }) {
    const lines = buildTodayLines(data.today);
    return (
        <GraphCard title="今天" testId="stats-today">
            <div className="stats-today" data-testid="stats-today-lines">
                {lines.map((line, index) => (
                    <div className="stats-today__line" key={index}>
                        {line}
                    </div>
                ))}
            </div>
        </GraphCard>
    );
}

