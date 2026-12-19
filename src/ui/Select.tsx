import { forwardRef } from "react";
import type { SelectHTMLAttributes } from "react";
import { cn } from "./cn";
import { ChevronDownIcon } from "./icons";

export interface SelectOption {
    value: string;
    label: string;
    disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
    /** Options to render; alternatively pass <option> children. */
    options?: SelectOption[];
    selectSize?: "sm" | "md";
    wrapperClassName?: string;
}

/** Combo box matching Anki's styled `QComboBox`. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
    { options, selectSize = "md", className, wrapperClassName, children, ...rest },
    ref,
) {
    return (
        <span className={cn("ui-select", selectSize === "sm" && "ui-select--sm", wrapperClassName)}>
            <select ref={ref} className={cn("ui-select__control", className)} {...rest}>
                {options ? options.map((o) => (
                    <option key={o.value} value={o.value} disabled={o.disabled}>
                        {o.label}
                    </option>
                )) : children}
            </select>
            <ChevronDownIcon className="ui-select__chevron" size={12} />
        </span>
    );
});
