import type { ReactNode } from "react";
import { cn } from "./cn";

export interface GroupBoxProps {
    title?: ReactNode;
    children: ReactNode;
    className?: string;
    /** Remove the default inner padding. */
    flush?: boolean;
}

/** Qt QGroupBox equivalent: bold centred caption over a bordered panel. */
export function GroupBox({ title, children, className, flush }: GroupBoxProps) {
    return (
        <fieldset className={cn("ui-groupbox", className)}>
            {title != null ? <legend className="ui-groupbox__title">{title}</legend> : null}
            <div className={cn("ui-groupbox__body", flush && "is-flush")}>{children}</div>
        </fieldset>
    );
}

export interface SeparatorProps {
    className?: string;
    orientation?: "horizontal" | "vertical";
}

export function Separator({ className, orientation = "horizontal" }: SeparatorProps) {
    return <div role="separator" aria-orientation={orientation} className={cn("ui-separator", `ui-separator--${orientation}`, className)} />;
}
