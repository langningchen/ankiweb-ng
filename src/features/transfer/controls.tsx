import type { ReactNode } from "react";

/** Native checkbox styled as the switch used by Anki's import options. */
export function TransferSwitch({
    checked,
    disabled,
    onChange,
    testId,
    label,
}: {
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
    testId?: string;
    label: string;
}) {
    return (
        <span className={`transfer-switch${checked ? " is-on" : ""}${disabled ? " is-disabled" : ""}`}>
            <input
                type="checkbox"
                role="switch"
                className="transfer-switch__input"
                checked={checked}
                disabled={disabled}
                aria-label={label}
                data-testid={testId}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span className="transfer-switch__track" aria-hidden="true">
                <span className="transfer-switch__thumb" />
            </span>
        </span>
    );
}

/** Round "?" help badge shown at the right of an import card title. */
export function HelpBadge({ help }: { help: string }) {
    return (
        <span className="transfer-help" role="img" aria-label={help} title={help}>
            ?
        </span>
    );
}

/** Tag glyph shown inside the tag inputs of the CSV import options. */
export function TagGlyph({ children }: { children?: ReactNode }) {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" className="transfer-tag-icon">
            <path
                d="M2.2 2.6c0-.4.3-.7.7-.7h4.7c.2 0 .4.1.6.2l5.2 5.2c.4.4.4 1 0 1.4l-4.4 4.4c-.4.4-1 .4-1.4 0L2.4 7.9a.9.9 0 0 1-.2-.6V2.6z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
            />
            <circle cx="5.3" cy="5.3" r="0.9" fill="currentColor" />
            {children}
        </svg>
    );
}
