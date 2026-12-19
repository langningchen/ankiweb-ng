import { forwardRef, useId } from "react";
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
    invalid?: boolean;
    inputSize?: "sm" | "md";
}

/** Single-line text field shaped after Anki's `QLineEdit`. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
    { invalid, inputSize = "md", className, type = "text", ...rest },
    ref,
) {
    return (
        <input
            ref={ref}
            type={type}
            aria-invalid={invalid || undefined}
            className={cn("ui-input", inputSize === "sm" && "ui-input--sm", invalid && "ui-input--invalid", className)}
            {...rest}
        />
    );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
    invalid?: boolean;
}

/** Multi-line text field shaped after Anki's `QPlainTextEdit`. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
    { invalid, className, rows = 4, ...rest },
    ref,
) {
    return (
        <textarea
            ref={ref}
            rows={rows}
            aria-invalid={invalid || undefined}
            className={cn("ui-textarea", invalid && "ui-input--invalid", className)}
            {...rest}
        />
    );
});

export interface FieldProps {
    label?: ReactNode;
    hint?: ReactNode;
    error?: ReactNode;
    htmlFor?: string;
    className?: string;
    children: ReactNode;
    /** Render label and control on one row (Windows settings style). */
    inline?: boolean;
}

/** Label + control + hint/error, used inside dialogs. */
export function Field({ label, hint, error, htmlFor, className, children, inline }: FieldProps) {
    return (
        <div className={cn("ui-field", inline && "ui-field--inline", className)}>
            {label != null ? (
                <label className="ui-field__label" htmlFor={htmlFor}>
                    {label}
                </label>
            ) : null}
            <div className="ui-field__control">
                {children}
                {error ? (
                    <div className="ui-field__error" role="alert">
                        {error}
                    </div>
                ) : hint ? (
                    <div className="ui-field__hint">{hint}</div>
                ) : null}
            </div>
        </div>
    );
}

/** Hook that returns a stable id, useful for wiring labels to inputs. */
export function useFieldId(prefix = "field"): string {
    return `${prefix}-${useId()}`;
}
