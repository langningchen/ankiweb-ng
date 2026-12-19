import type { CSSProperties } from "react";

export interface BrowseIconProps {
    size?: number;
    className?: string;
    style?: CSSProperties;
}

function Svg({
    size = 13,
    className,
    style,
    children,
    fill = "none",
    strokeWidth = 1.4,
}: BrowseIconProps & { children: React.ReactNode; fill?: string; strokeWidth?: number }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 16 16"
            fill={fill}
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
            className={className}
            style={style}
        >
            {children}
        </svg>
    );
}

/** Flag with a diagonal slash, used for the 无旗标 sidebar/menu item. */
export function NoFlagIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M3.5 14V2.4M3.5 3h8.2l-1.8 2.6 1.8 2.6H3.5" />
            <path d="M2.4 13.6l11.2-11.2" />
        </Svg>
    );
}

/** Tag with a diagonal slash, used for the 无标签 sidebar item. */
export function NoTagIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M2.2 3.3v3.9l5.3 5.3 4.4-4.4-5.3-5.3H2.2z" />
            <circle cx="4.6" cy="5.1" r="0.9" fill="currentColor" stroke="none" />
            <path d="M1.8 14.2L14.2 1.8" />
        </Svg>
    );
}

/** Dashed selection rectangle with cursor (sidebar "select" tool). */
export function SelectIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M2 5V2.6h2.4M8 2.6h2.4M13 3.8v2M13 8.6v2M10.4 13.4H8M5 13.4H2.6V11" strokeDasharray="1.6 1.4" />
            <path d="M9.2 8.2l3.6 1.4-1.5.8-.8 1.5-1.3-3.7z" fill="currentColor" stroke="none" />
        </Svg>
    );
}

export function PaperclipIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M11.6 5.2L6.4 10.4a2.1 2.1 0 0 1-3-3l5.6-5.6a1.4 1.4 0 0 1 2 2L5.6 9.2a.7.7 0 0 1-1-1l4.6-4.6" />
        </Svg>
    );
}

export function MicIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <rect x="6" y="1.8" width="4" height="7.2" rx="2" />
            <path d="M3.6 7.4a4.4 4.4 0 0 0 8.8 0M8 11.8v2.4M5.6 14.2h4.8" />
        </Svg>
    );
}

export function BulletListIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <circle cx="2.6" cy="4" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="2.6" cy="8" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="2.6" cy="12" r="0.9" fill="currentColor" stroke="none" />
            <path d="M5.4 4h8.2M5.4 8h8.2M5.4 12h8.2" />
        </Svg>
    );
}

export function NumberListIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style} strokeWidth={1.3}>
            <path d="M2 3.2l1.1-.6v3M1.8 8.1c.3-.6 1.1-.8 1.5-.3.4.5 0 1-.8 1.6l-1 .9h1.9M1.8 11.4h1.6l-.8.9c.7 0 1.1.4 1 .9-.1.5-.8.7-1.4.4" />
            <path d="M6.2 3.6h7.4M6.2 8h7.4M6.2 12.4h7.4" />
        </Svg>
    );
}

export function AlignIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M2.2 3.6h11.6M2.2 6.6h8.4M2.2 9.6h11.6M2.2 12.6h8.4" />
        </Svg>
    );
}

export function HighlighterIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M9.7 2.4l3.4 3.4-5.6 5.6-3.8.5.5-3.8 5.5-5.7z" />
            <path d="M8.2 3.9l3.4 3.4M7.8 11.7l-2.2-2.2" />
        </Svg>
    );
}

export function EraserIcon({ size = 13, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style}>
            <path d="M6.4 12.6l-3.2-3.2a1.2 1.2 0 0 1 0-1.7l5-5a1.2 1.2 0 0 1 1.7 0l3.2 3.2a1.2 1.2 0 0 1 0 1.7l-4.6 5H6.4z" />
            <path d="M5.3 5.9l5.4 5.4M6.4 12.6h7.2" />
        </Svg>
    );
}

export function GearIconSmall({ size = 14, className, style }: BrowseIconProps) {
    return (
        <Svg size={size} className={className} style={style} strokeWidth={1.3}>
            <circle cx="8" cy="8" r="2.1" />
            <path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" />
        </Svg>
    );
}
