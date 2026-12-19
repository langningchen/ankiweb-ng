import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Input, cn } from "../../ui";
import { stepsToString, stringToSteps } from "./data";

/* ==========================================================================
 * NumberInput — controlled numeric field with a local draft string, so the
 * user can clear/type freely while the parent always holds a valid number.
 * ========================================================================== */

export interface NumberInputProps {
    value: number;
    onChange: (value: number) => void;
    min?: number;
    max?: number;
    step?: number;
    /** Number of decimal places shown when not focused. 0 = integer. */
    decimals?: number;
    suffix?: string;
    disabled?: boolean;
    id?: string;
    testId?: string;
    ariaLabel?: string;
    className?: string;
    width?: number | string;
    placeholder?: string;
}

export function formatNumber(value: number, decimals: number): string {
    if (!Number.isFinite(value)) return "";
    const factor = 10 ** Math.max(0, decimals);
    const rounded = Math.round(value * factor) / factor;
    if (decimals <= 0) return String(Math.round(rounded));
    return rounded.toFixed(decimals);
}

export function NumberInput({
    value,
    onChange,
    min,
    max,
    step,
    decimals = 0,
    suffix,
    disabled,
    id,
    testId,
    ariaLabel,
    className,
    width,
    placeholder,
}: NumberInputProps) {
    const [text, setText] = useState(() => formatNumber(value, decimals));
    const [focused, setFocused] = useState(false);
    const lastEmitted = useRef(value);

    useEffect(() => {
        if (focused) return;
        // Only resync if the value really changed from outside (avoids
        // clobbering a freshly typed value whose rounding matches).
        if (Math.abs(value - lastEmitted.current) > 1e-9 || text === "") {
            setText(formatNumber(value, decimals));
        }
        lastEmitted.current = value;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, focused, decimals]);

    const normalize = (raw: string): number | null => {
        const cleaned = raw.trim().replace(",", ".");
        if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
        const parsed = Number(cleaned);
        if (!Number.isFinite(parsed)) return null;
        let next = decimals <= 0 ? Math.round(parsed) : parsed;
        if (min != null && next < min) next = min;
        if (max != null && next > max) next = max;
        return next;
    };

    const handleChange = (raw: string) => {
        setText(raw);
        const parsed = Number(raw.trim().replace(",", "."));
        if (raw.trim() === "" || !Number.isFinite(parsed)) return;
        // Only propagate while within range so out-of-range input shows as
        // invalid instead of silently storing a bogus value.
        if (min != null && parsed < min) return;
        if (max != null && parsed > max) return;
        const next = decimals <= 0 ? Math.round(parsed) : parsed;
        lastEmitted.current = next;
        onChange(next);
    };

    const commit = () => {
        setFocused(false);
        const parsed = normalize(text);
        if (parsed == null) {
            setText(formatNumber(value, decimals));
            return;
        }
        lastEmitted.current = parsed;
        setText(formatNumber(parsed, decimals));
        if (Math.abs(parsed - value) > 1e-9) onChange(parsed);
    };

    const parsedDraft = Number(text.trim().replace(",", "."));
    const draftInvalid =
        text.trim() !== "" &&
        (!Number.isFinite(parsedDraft) ||
            (min != null && parsedDraft < min) ||
            (max != null && parsedDraft > max));

    return (
        <span className={cn("opts-number", className)} style={width != null ? { width } : undefined}>
            <Input
                id={id}
                type="text"
                inputMode={decimals > 0 ? "decimal" : "numeric"}
                value={text}
                disabled={disabled}
                placeholder={placeholder}
                invalid={draftInvalid}
                className="opts-number__input"
                aria-label={ariaLabel}
                data-testid={testId}
                onChange={(e) => handleChange(e.target.value)}
                onFocus={(e) => {
                    setFocused(true);
                    e.currentTarget.select();
                }}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        commit();
                        (e.currentTarget as HTMLInputElement).blur();
                    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault();
                        const delta = (step ?? (decimals > 0 ? 1 / 10 ** decimals : 1)) * (e.key === "ArrowUp" ? 1 : -1);
                        let next = (Number.isFinite(parsedDraft) ? parsedDraft : value) + delta;
                        if (decimals <= 0) next = Math.round(next);
                        if (min != null) next = Math.max(min, next);
                        if (max != null) next = Math.min(max, next);
                        lastEmitted.current = next;
                        onChange(next);
                        setText(formatNumber(next, decimals));
                    }
                }}
            />
            {suffix ? <span className="opts-number__suffix">{suffix}</span> : null}
        </span>
    );
}

/* ==========================================================================
 * StepsInput — "1m 10m" learning-step list editor.
 * ========================================================================== */

export interface StepsInputProps {
    value: number[];
    onChange: (steps: number[]) => void;
    disabled?: boolean;
    id?: string;
    testId?: string;
    ariaLabel?: string;
    invalid?: boolean;
}

export function StepsInput({ value, onChange, disabled, id, testId, ariaLabel, invalid }: StepsInputProps) {
    const [text, setText] = useState(() => stepsToString(value));
    const [focused, setFocused] = useState(false);

    useEffect(() => {
        if (!focused) setText(stepsToString(value));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, focused]);

    return (
        <Input
            id={id}
            type="text"
            value={text}
            disabled={disabled}
            invalid={invalid}
            placeholder="例如：1m 10m"
            className="opts-steps__input"
            aria-label={ariaLabel}
            data-testid={testId}
            onChange={(e) => {
                const raw = e.target.value;
                setText(raw);
                onChange(stringToSteps(raw));
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => {
                setFocused(false);
                setText(stepsToString(value));
            }}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    setText(stepsToString(value));
                    (e.currentTarget as HTMLInputElement).blur();
                }
            }}
        />
    );
}
/* ==========================================================================
 * OptionalNumberInput — nullable numeric field for deck/today overrides.
 * An empty draft means "no override" and emits null.
 * ========================================================================== */

export interface OptionalNumberInputProps {
    value: number | null;
    onChange: (value: number | null) => void;
    min?: number;
    max?: number;
    step?: number;
    /** Number of decimal places shown when not focused. 0 = integer. */
    decimals?: number;
    suffix?: string;
    disabled?: boolean;
    id?: string;
    testId?: string;
    ariaLabel?: string;
    className?: string;
    placeholder?: string;
}

export function OptionalNumberInput({
    value,
    onChange,
    min,
    max,
    step,
    decimals = 0,
    suffix,
    disabled,
    id,
    testId,
    ariaLabel,
    className,
    placeholder,
}: OptionalNumberInputProps) {
    const format = (v: number | null): string => (v == null ? "" : formatNumber(v, decimals));
    const [text, setText] = useState(() => format(value));
    const [focused, setFocused] = useState(false);

    useEffect(() => {
        if (focused) return;
        setText(format(value));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, focused, decimals]);

    const clamp = (n: number): number => {
        let next = decimals <= 0 ? Math.round(n) : n;
        if (min != null && next < min) next = min;
        if (max != null && next > max) next = max;
        return next;
    };

    const handleChange = (raw: string) => {
        setText(raw);
        const trimmed = raw.trim().replace(",", ".");
        if (trimmed === "") {
            onChange(null);
            return;
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) return;
        if (min != null && parsed < min) return;
        if (max != null && parsed > max) return;
        onChange(decimals <= 0 ? Math.round(parsed) : parsed);
    };

    const commit = () => {
        setFocused(false);
        const trimmed = text.trim().replace(",", ".");
        if (trimmed === "") {
            setText("");
            if (value != null) onChange(null);
            return;
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
            setText(format(value));
            return;
        }
        const next = clamp(parsed);
        setText(format(next));
        if (value == null || Math.abs(next - value) > 1e-9) onChange(next);
    };

    const parsedDraft = Number(text.trim().replace(",", "."));
    const draftInvalid =
        text.trim() !== "" &&
        (!Number.isFinite(parsedDraft) ||
            (min != null && parsedDraft < min) ||
            (max != null && parsedDraft > max));

    return (
        <span className={cn("opts-number", className)}>
            <Input
                id={id}
                type="text"
                inputMode={decimals > 0 ? "decimal" : "numeric"}
                value={text}
                disabled={disabled}
                placeholder={placeholder}
                invalid={draftInvalid}
                className="opts-number__input"
                aria-label={ariaLabel}
                data-testid={testId}
                onChange={(e) => handleChange(e.target.value)}
                onFocus={(e) => {
                    setFocused(true);
                    e.currentTarget.select();
                }}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        commit();
                        (e.currentTarget as HTMLInputElement).blur();
                    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault();
                        const base = value ?? (min != null ? min : 0);
                        const delta = (step ?? (decimals > 0 ? 1 / 10 ** decimals : 1)) * (e.key === "ArrowUp" ? 1 : -1);
                        const next = clamp(base + delta);
                        onChange(next);
                        setText(format(next));
                    }
                }}
            />
            {suffix ? <span className="opts-number__suffix">{suffix}</span> : null}
        </span>
    );
}

/* ==========================================================================
 * ScopeTabs — small segmented control for 预设配置 / 当前牌组 / 仅限今日.
 * ========================================================================== */

export interface ScopeOption<T extends string> {
    value: T;
    label: ReactNode;
    testId?: string;
    title?: string;
    /** Show a dot marking that this scope currently has an override. */
    marked?: boolean;
}

export interface ScopeTabsProps<T extends string> {
    options: ScopeOption<T>[];
    value: T;
    onChange: (value: T) => void;
    disabled?: boolean;
    ariaLabel?: string;
}

export function ScopeTabs<T extends string>({ options, value, onChange, disabled, ariaLabel }: ScopeTabsProps<T>) {
    return (
        <div className="opts-scope-tabs" role="group" aria-label={ariaLabel}>
            {options.map((option) => {
                const active = option.value === value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        className={cn("opts-scope-tab", active && "is-active")}
                        aria-pressed={active}
                        disabled={disabled}
                        title={option.title}
                        data-testid={option.testId}
                        onClick={() => onChange(option.value)}
                    >
                        {option.label}
                        {option.marked ? <span className="opts-scope-tab__dot" aria-hidden="true" /> : null}
                    </button>
                );
            })}
        </div>
    );
}

/* ==========================================================================
 * Layout helpers
 * ========================================================================== */

export interface OptionRowProps {
    label: ReactNode;
    title?: string;
    hint?: ReactNode;
    htmlFor?: string;
    children: ReactNode;
    className?: string;
    /** Stack control below label (for textareas / wide inputs). */
    stacked?: boolean;
}

/** Label on the left, control on the right — matches Qt form rows. */
export function OptionRow({ label, title, hint, htmlFor, children, className, stacked }: OptionRowProps) {
    return (
        <div className={cn("opts-row", stacked && "opts-row--stacked", className)}>
            {htmlFor ? (
                <label className="opts-row__label" htmlFor={htmlFor} title={title}>
                    {label}
                </label>
            ) : (
                <div className="opts-row__label" title={title}>
                    {label}
                </div>
            )}
            <div className="opts-row__control">
                {children}
                {hint ? <div className="opts-row__hint">{hint}</div> : null}
            </div>
        </div>
    );
}

export interface NoticeProps {
    tone?: "info" | "warning" | "error" | "success";
    children: ReactNode;
    className?: string;
    testId?: string;
}

export function Notice({ tone = "info", children, className, testId }: NoticeProps) {
    return (
        <div
            className={cn("opts-notice", `opts-notice--${tone}`, className)}
            role={tone === "error" ? "alert" : undefined}
            data-testid={testId}
        >
            {children}
        </div>
    );
}

export interface ErrorBannerProps {
    message: string;
    onRetry?: () => void;
    retryLabel?: string;
}

export function ErrorBanner({ message, onRetry, retryLabel = "重试" }: ErrorBannerProps) {
    return (
        <div className="opts-error" role="alert">
            <span className="opts-error__text">{message}</span>
            {onRetry ? (
                <Button size="sm" onClick={onRetry}>
                    {retryLabel}
                </Button>
            ) : null}
        </div>
    );
}

export function LoadingPane({ label = "正在加载…" }: { label?: string }) {
    return (
        <div className="opts-loading" role="status" aria-live="polite">
            <span className="opts-spinner" aria-hidden="true" />
            <span>{label}</span>
        </div>
    );
}

/** Simple accessible fieldset used to group settings inside a tab. */
export function OptionsGroup({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
    return (
        <section className={cn("opts-group", className)}>
            {title != null ? <h3 className="opts-group__title">{title}</h3> : null}
            <div className="opts-group__body">{children}</div>
        </section>
    );
}

/** Stable id helper for label/input wiring inside dialogs. */
export function useControlId(prefix: string): string {
    return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}
