/** Histogram cards: intervals, stability, ease, difficulty, retrievability, added. */
import { useMemo, useState } from "react";
import { GraphCard, InputLabel, RangeRadios } from "../GraphCard";
import { HistogramChart } from "../charts";
import {
    addedQuery,
    buildAddedView,
    buildDifficultyView,
    buildEaseView,
    buildIntervalView,
    buildRetrievabilityView,
    difficultyQuery,
    easeQuery,
    intervalQuery,
    retrievabilityQuery,
    type IntervalRangeKey,
    type PercentageRangeKey,
} from "../transforms";
import type { GraphRange, GraphsResponse } from "../types";

export interface CardProps {
    data: GraphsResponse;
    /** Page-level revlog range: All offers the "全部时间" graph option/follows it. */
    revlogRange: "year" | "all";
    onSearch: (query: string) => void;
}

function IntervalRangeRadios({
    value,
    onChange,
    testIdPrefix,
}: {
    value: IntervalRangeKey;
    onChange: (next: IntervalRangeKey) => void;
    testIdPrefix: string;
}) {
    const options: { key: IntervalRangeKey; label: string }[] = [
        { key: "month", label: "1 个月" },
        { key: "p50", label: "50%" },
        { key: "p95", label: "95%" },
        { key: "all", label: "全部时间" },
    ];
    return (
        <>
            {options.map((option) => (
                <InputLabel key={option.key}>
                    <input
                        type="radio"
                        name={`${testIdPrefix}-range`}
                        checked={value === option.key}
                        onChange={() => onChange(option.key)}
                        data-testid={`${testIdPrefix}-range-${option.key}`}
                    />
                    {option.label}
                </InputLabel>
            ))}
        </>
    );
}

function PercentageRangeRadios({
    value,
    onChange,
    testIdPrefix,
}: {
    value: PercentageRangeKey;
    onChange: (next: PercentageRangeKey) => void;
    testIdPrefix: string;
}) {
    const options: { key: PercentageRangeKey; label: string }[] = [
        { key: "p50", label: "50%" },
        { key: "p95", label: "95%" },
        { key: "p100", label: "100%" },
        { key: "all", label: "全部时间" },
    ];
    return (
        <>
            {options.map((option) => (
                <InputLabel key={option.key}>
                    <input
                        type="radio"
                        name={`${testIdPrefix}-range`}
                        checked={value === option.key}
                        onChange={() => onChange(option.key)}
                        data-testid={`${testIdPrefix}-range-${option.key}`}
                    />
                    {option.label}
                </InputLabel>
            ))}
        </>
    );
}

export function IntervalsCard({ data, onSearch }: CardProps) {
    const [range, setRange] = useState<IntervalRangeKey>("p95");
    const view = useMemo(() => buildIntervalView(data.intervals, range, "intervals"), [data.intervals, range]);
    return (
        <GraphCard
            title="复习间隔"
            subtitle="复习卡片再次出现前的间隔。"
            testId="stats-intervals"
            rows={view.rows}
            controls={<IntervalRangeRadios value={range} onChange={setRange} testIdPrefix="stats-intervals" />}
        >
            <HistogramChart
                view={view}
                ariaLabel="复习间隔"
                testId="stats-intervals-svg"
                onBarClick={(bin) => onSearch(intervalQuery("intervals", bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

export function StabilityCard({ data, onSearch }: CardProps) {
    const [range, setRange] = useState<IntervalRangeKey>("p95");
    const view = useMemo(() => buildIntervalView(data.stability, range, "stability"), [data.stability, range]);
    return (
        <GraphCard
            title="卡片记忆稳定期"
            subtitle="记忆可提取性下降至 90% 的时间间隔。"
            testId="stats-stability"
            rows={view.rows}
            controls={<IntervalRangeRadios value={range} onChange={setRange} testIdPrefix="stats-stability" />}
        >
            <HistogramChart
                view={view}
                ariaLabel="卡片记忆稳定期"
                testId="stats-stability-svg"
                onBarClick={(bin) => onSearch(intervalQuery("stability", bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

export function EaseCard({ data, onSearch }: CardProps) {
    const view = useMemo(() => buildEaseView(data.eases), [data.eases]);
    return (
        <GraphCard
            title="卡片简易度"
            subtitle="卡片简易度越低，其出现频率越高。"
            testId="stats-ease"
            rows={view.rows}
        >
            <HistogramChart
                view={view}
                ariaLabel="卡片简易度"
                testId="stats-ease-svg"
                onBarClick={(bin) => onSearch(easeQuery(bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

export function DifficultyCard({ data, onSearch }: CardProps) {
    const [range, setRange] = useState<PercentageRangeKey>("all");
    const view = useMemo(() => buildDifficultyView(data.difficulty, range), [data.difficulty, range]);
    return (
        <GraphCard
            title="卡片难度"
            subtitle="卡片难度越高，记忆稳定期提升越慢。"
            testId="stats-difficulty"
            rows={view.rows}
            controls={<PercentageRangeRadios value={range} onChange={setRange} testIdPrefix="stats-difficulty" />}
        >
            <HistogramChart
                view={view}
                ariaLabel="卡片难度"
                testId="stats-difficulty-svg"
                onBarClick={(bin) => onSearch(difficultyQuery(bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

export function RetrievabilityCard({ data, onSearch }: CardProps) {
    const [range, setRange] = useState<PercentageRangeKey>("all");
    const view = useMemo(() => buildRetrievabilityView(data.retrievability, range), [data.retrievability, range]);
    return (
        <GraphCard
            title="卡片记忆可提取性"
            subtitle="您能够成功回忆卡片内容的概率。"
            testId="stats-retrievability"
            rows={view.rows}
            controls={<PercentageRangeRadios value={range} onChange={setRange} testIdPrefix="stats-retrievability" />}
        >
            <HistogramChart
                view={view}
                ariaLabel="卡片记忆可提取性"
                testId="stats-retrievability-svg"
                onBarClick={(bin) => onSearch(retrievabilityQuery(bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

export function AddedCard({ data, onSearch }: CardProps) {
    const [range, setRange] = useState<GraphRange>("month");
    const view = useMemo(() => buildAddedView(data.added, range), [data.added, range]);
    return (
        <GraphCard
            title="新增"
            subtitle="新增的卡片数量。"
            testId="stats-added"
            rows={view.rows}
            controls={
                <RangeRadios value={range} onChange={setRange} includeAllTime testIdPrefix="stats-added" />
            }
        >
            <HistogramChart
                view={view}
                ariaLabel="新增"
                testId="stats-added-svg"
                onBarClick={(bin) => onSearch(addedQuery(bin.x0, bin.x1))}
            />
        </GraphCard>
    );
}

