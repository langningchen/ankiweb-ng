import { useEffect } from "react";
import type { InputHTMLAttributes, ReactNode, RefObject } from "react";
import { cn } from "./cn";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
    label?: ReactNode;
    description?: ReactNode;
}

/** Qt-style check box. Uses a real input for accessibility and form support. */
export function Checkbox({ label, description, className, ...rest }: CheckboxProps) {
    return (
        <label className={cn("ui-check", rest.disabled && "is-disabled", className)}>
            <input type="checkbox" className="ui-check__input" {...rest} />
            <span className="ui-check__box" aria-hidden="true" />
            {label != null || description != null ? (
                <span className="ui-check__text">
                    {label != null ? <span className="ui-check__label">{label}</span> : null}
                    {description != null ? <span className="ui-check__description">{description}</span> : null}
                </span>
            ) : null}
        </label>
    );
}

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
    label?: ReactNode;
    description?: ReactNode;
}

/** Qt-style radio button. */
export function Radio({ label, description, className, ...rest }: RadioProps) {
    return (
        <label className={cn("ui-check ui-radio", rest.disabled && "is-disabled", className)}>
            <input type="radio" className="ui-check__input" {...rest} />
            <span className="ui-check__box" aria-hidden="true" />
            {label != null || description != null ? (
                <span className="ui-check__text">
                    {label != null ? <span className="ui-check__label">{label}</span> : null}
                    {description != null ? <span className="ui-check__description">{description}</span> : null}
                </span>
            ) : null}
        </label>
    );
}

/** Tri-state helper used by list checkboxes (e.g. select all in tables). */
export function useIndeterminate(ref: RefObject<HTMLInputElement | null>, value: boolean | "indeterminate") {
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = value === "indeterminate";
    }, [ref, value]);
}
