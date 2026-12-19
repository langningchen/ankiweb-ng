import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "./cn";

export interface TabItem {
    id: string;
    label: ReactNode;
    icon?: ReactNode;
    disabled?: boolean;
    badge?: ReactNode;
}

export interface TabsProps {
    items: TabItem[];
    value: string;
    onChange: (id: string) => void;
    className?: string;
    /** Content of the active tab. Omit for a tab bar only. */
    children?: ReactNode;
    /** Accessible label for the tab list. */
    ariaLabel?: string;
    /** Fill available height with the panel. */
    fill?: boolean;
}

/** Qt tab widget look: raised inactive tabs and a connected active tab. */
export function Tabs({ items, value, onChange, className, children, ariaLabel, fill }: TabsProps) {
    const listRef = useRef<HTMLDivElement>(null);

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const enabled = items.filter((t) => !t.disabled);
        if (!enabled.length) return;
        const index = enabled.findIndex((t) => t.id === value);
        let next = -1;
        if (e.key === "ArrowRight") next = (index + 1) % enabled.length;
        else if (e.key === "ArrowLeft") next = (index - 1 + enabled.length) % enabled.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = enabled.length - 1;
        if (next >= 0) {
            e.preventDefault();
            onChange(enabled[next].id);
            const el = listRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${enabled[next].id}"]`);
            el?.focus();
        }
    };

    return (
        <div className={cn("ui-tabs", fill && "ui-tabs--fill", className)}>
            <div className="ui-tabs__list" role="tablist" aria-label={ariaLabel} ref={listRef} onKeyDown={onKeyDown}>
                {items.map((tab) => {
                    const selected = tab.id === value;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            data-tab-id={tab.id}
                            aria-selected={selected}
                            aria-controls={`tabpanel-${tab.id}`}
                            id={`tab-${tab.id}`}
                            tabIndex={selected ? 0 : -1}
                            disabled={tab.disabled}
                            className={cn("ui-tab", selected && "is-selected")}
                            onClick={() => !tab.disabled && onChange(tab.id)}
                        >
                            {tab.icon ? <span className="ui-tab__icon">{tab.icon}</span> : null}
                            <span className="ui-tab__label">{tab.label}</span>
                            {tab.badge != null ? <span className="ui-tab__badge">{tab.badge}</span> : null}
                        </button>
                    );
                })}
            </div>
            {children != null ? (
                <div
                    className="ui-tabs__panel"
                    role="tabpanel"
                    id={`tabpanel-${value}`}
                    aria-labelledby={`tab-${value}`}
                    tabIndex={0}
                >
                    {children}
                </div>
            ) : null}
        </div>
    );
}
