/**
 * Graph card shell + shared controls for the statistics screen.
 *
 * Mirrors TitledContainer.svelte (card chrome: elevated background, border,
 * 12px radius, elevation shadow, h1 with bottom border, help badge),
 * Graph.svelte (subtitle), InputBox.svelte (centered controls) and
 * TableData.svelte (centered two-column label:value table).
 */
import type { ReactNode } from "react";
import type { GraphRange, TableRow } from "./types";

export interface GraphCardProps {
    title: string;
    subtitle?: string;
    testId: string;
    /** Help text; when set a help badge is rendered in the top-right corner. */
    help?: string;
    helpTestId?: string;
    /** When set, the help badge is a button that opens a help dialog. */
    onHelpClick?: () => void;
    controls?: ReactNode;
    children: ReactNode;
    /** Centered table rows below the graph (TableData.svelte). */
    rows?: TableRow[];
    tableTestId?: string;
}

export function GraphCard({ title, subtitle, testId, help, helpTestId, onHelpClick, controls, children, rows, tableTestId }: GraphCardProps) {
    return (
        <section className="stats-card" data-testid={testId}>
            <div className="stats-card__header">
                <h1 className="stats-card__title">{title}</h1>
                {help ? (
                    onHelpClick ? (
                        <button
                            type="button"
                            className="stats-card__help stats-card__help--button"
                            title={help}
                            aria-label={help}
                            aria-haspopup="dialog"
                            onClick={onHelpClick}
                            data-testid={helpTestId ?? `${testId}-help`}
                        >
                            ?
                        </button>
                    ) : (
                        <span
                            className="stats-card__help"
                            role="img"
                            tabIndex={0}
                            title={help}
                            aria-label={help}
                            data-testid={helpTestId ?? `${testId}-help`}
                        >
                            ?
                        </span>
                    )
                ) : null}
            </div>
            {subtitle ? <div className="stats-card__subtitle">{subtitle}</div> : null}
            {controls ? (
                <div className="stats-inputbox" data-testid={`${testId}-controls`}>
                    {controls}
                </div>
            ) : null}
            <div className="stats-card__graph" data-testid={`${testId}-chart`}>
                {children}
            </div>
            {rows && rows.length > 0 ? (
                <div className="stats-card__table" data-testid={tableTestId ?? `${testId}-table`}>
                    <table dir="ltr">
                        <tbody>
                            {rows.map((row, index) => (
                                <tr key={`${row.label}-${index}`}>
                                    <td className="align-end">{row.label}:</td>
                                    <td className="align-start">{row.value}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}

/** Label + native radio/checkbox, matching the official unstyled controls. */
export function InputLabel({ children }: { children: ReactNode }) {
    return <label className="stats-inputlabel">{children}</label>;
}

export interface RangeRadiosProps {
    value: GraphRange;
    onChange: (next: GraphRange) => void;
    /** AllTime option is only offered when the page range is RevlogRange.All. */
    includeAllTime: boolean;
    testIdPrefix: string;
}

/** GraphRangeRadios.svelte: 1 month / 3 months / 1 year (+ all time when revlog = All). */
export function RangeRadios({ value, onChange, includeAllTime, testIdPrefix }: RangeRadiosProps) {
    return (
        <>
            <InputLabel>
                <input
                    type="radio"
                    name={`${testIdPrefix}-range`}
                    checked={value === "month"}
                    onChange={() => onChange("month")}
                    data-testid={`${testIdPrefix}-range-month`}
                />
                1 个月
            </InputLabel>
            <InputLabel>
                <input
                    type="radio"
                    name={`${testIdPrefix}-range`}
                    checked={value === "threeMonths"}
                    onChange={() => onChange("threeMonths")}
                    data-testid={`${testIdPrefix}-range-threeMonths`}
                />
                3 个月
            </InputLabel>
            <InputLabel>
                <input
                    type="radio"
                    name={`${testIdPrefix}-range`}
                    checked={value === "year"}
                    onChange={() => onChange("year")}
                    data-testid={`${testIdPrefix}-range-year`}
                />
                1 年
            </InputLabel>
            {includeAllTime ? (
                <InputLabel>
                    <input
                        type="radio"
                        name={`${testIdPrefix}-range`}
                        checked={value === "all"}
                        onChange={() => onChange("all")}
                        data-testid={`${testIdPrefix}-range-all`}
                    />
                    全部时间
                </InputLabel>
            ) : null}
        </>
    );
}

