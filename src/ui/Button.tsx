import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type ButtonVariant = "default" | "primary" | "danger" | "ghost" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    /** Visual style. `default` mirrors Anki's Qt push button. */
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Leading icon (16px). */
    icon?: ReactNode;
    /** Trailing icon (16px). */
    iconRight?: ReactNode;
    /** Stretch to the width of the parent. */
    fullWidth?: boolean;
}

/**
 * Anki/Qt style push button. The default variant uses the same light gradient
 * and focus border as `QPushButton` under Anki's widget style.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { variant = "default", size = "md", icon, iconRight, fullWidth, className, children, type = "button", ...rest },
    ref,
) {
    return (
        <button
            ref={ref}
            type={type}
            className={cn(
                "ui-btn",
                `ui-btn--${variant}`,
                size !== "md" && `ui-btn--${size}`,
                fullWidth && "ui-btn--full",
                !children && "ui-btn--icon-only",
                className,
            )}
            {...rest}
        >
            {icon ? <span className="ui-btn__icon">{icon}</span> : null}
            {children != null ? <span className="ui-btn__label">{children}</span> : null}
            {iconRight ? <span className="ui-btn__icon">{iconRight}</span> : null}
        </button>
    );
});
