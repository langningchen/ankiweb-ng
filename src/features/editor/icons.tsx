import type { CSSProperties, ReactNode } from "react";

export interface EditorIconProps {
    size?: number;
    className?: string;
    style?: CSSProperties;
}

function Svg({ size = 16, className, style, children, viewBox = "0 0 16 16" }: EditorIconProps & { children: ReactNode; viewBox?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width={size}
            height={size}
            viewBox={viewBox}
            fill="none"
            className={className}
            style={style}
            aria-hidden="true"
            focusable="false"
        >
            {children}
        </svg>
    );
}

/* ---- Inline formatting ---------------------------------------------------- */

export function BoldIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="8" y="12.6" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontWeight="700" fontSize="13" fill="currentColor">
                B
            </text>
        </Svg>
    );
}

export function ItalicIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="8" y="12.6" textAnchor="middle" fontFamily="Georgia, 'Times New Roman', serif" fontStyle="italic" fontWeight="700" fontSize="13" fill="currentColor">
                I
            </text>
        </Svg>
    );
}

export function UnderlineIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="8" y="10.8" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontWeight="600" fontSize="12.5" fill="currentColor">
                U
            </text>
            <line x1="3.2" y1="13.4" x2="12.8" y2="13.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </Svg>
    );
}

export function SuperscriptIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="5.4" y="12.6" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontSize="11.5" fill="currentColor">
                x
            </text>
            <text x="10.9" y="8.2" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontWeight="600" fontSize="8" fill="currentColor">
                2
            </text>
        </Svg>
    );
}

export function SubscriptIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="5.4" y="11" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontSize="11.5" fill="currentColor">
                x
            </text>
            <text x="10.9" y="14.2" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontWeight="600" fontSize="8" fill="currentColor">
                2
            </text>
        </Svg>
    );
}

export function TextColorIcon({ color = "#0000ff", ...props }: EditorIconProps & { color?: string }) {
    return (
        <Svg {...props}>
            <text x="8" y="10.4" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontWeight="600" fontSize="12.5" fill="currentColor">
                A
            </text>
            <rect x="2.4" y="12.6" width="11.2" height="2.2" rx="0.5" fill={color} />
        </Svg>
    );
}

export function HighlightIcon({ color = "#0000ff", ...props }: EditorIconProps & { color?: string }) {
    return (
        <Svg {...props}>
            <path d="M9.4 2.4l4.2 4.2-5.6 5.6H5.4L3.2 10z" stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" />
            <path d="M3.2 10l2.8 2.8-1.5 1.5H2.2V11.2z" fill="currentColor" />
            <rect x="2.4" y="13.6" width="11.2" height="1.9" rx="0.5" fill={color} />
        </Svg>
    );
}

export function EraserIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path
                d="M8.086 2.207a2 2 0 0 1 2.828 0l3.879 3.879a2 2 0 0 1 0 2.828l-5.5 5.5A2 2 0 0 1 7.879 15H5.12a2 2 0 0 1-1.414-.586l-2.5-2.5a2 2 0 0 1 0-2.828l6.879-6.879zm2.121.707a1 1 0 0 0-1.414 0L4.16 7.547l5.293 5.293 4.633-4.633a1 1 0 0 0 0-1.414l-3.879-3.879zM8.746 13.547 3.453 8.254 1.914 9.793a1 1 0 0 0 0 1.414l2.5 2.5a1 1 0 0 0 .707.293H7.88a1 1 0 0 0 .707-.293l.16-.16z"
                fill="currentColor"
            />
        </Svg>
    );
}

/* ---- Block formatting ------------------------------------------------------ */

export function UnorderedListIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path
                fillRule="evenodd"
                d="M5 11.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5zm0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5zm0-4a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 0 1h-9a.5.5 0 0 1-.5-.5zm-3 1a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm0 4a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"
                fill="currentColor"
            />
        </Svg>
    );
}

export function OrderedListIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="2.4" y="5.2" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontSize="5" fill="currentColor">
                1
            </text>
            <text x="2.4" y="9.6" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontSize="5" fill="currentColor">
                2
            </text>
            <text x="2.4" y="14" textAnchor="middle" fontFamily="Arial, 'Segoe UI', sans-serif" fontSize="5" fill="currentColor">
                3
            </text>
            <path d="M5.5 3.2h8M5.5 7.8h8M5.5 12.4h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </Svg>
    );
}

export function ListOptionsIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path
                d="M2 3.5h12M2 7.5h9M2 11.5h12"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
            />
        </Svg>
    );
}

export function JustifyLeftIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path fillRule="evenodd" d="M2 12.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5z" fill="currentColor" />
        </Svg>
    );
}

export function JustifyCenterIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path fillRule="evenodd" d="M4 12.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm-2-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm2-3a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm-2-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5z" fill="currentColor" />
        </Svg>
    );
}

export function JustifyRightIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path fillRule="evenodd" d="M6 12.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm-4-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm4-3a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm-4-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5z" fill="currentColor" />
        </Svg>
    );
}

export function JustifyFullIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path fillRule="evenodd" d="M2 12.5a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5zm0-3a.5.5 0 0 1 .5-.5h11a.5.5 0 0 1 0 1h-11a.5.5 0 0 1-.5-.5z" fill="currentColor" />
        </Svg>
    );
}

export function IndentIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M2 3.5h12M7 7.5h7M7 11.5h7" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            <path d="M2.6 6l2 1.6-2 1.6z" fill="currentColor" />
        </Svg>
    );
}

export function OutdentIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M2 3.5h12M7 7.5h7M7 11.5h7" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            <path d="M4.4 6L2.4 7.6l2 1.6z" fill="currentColor" />
        </Svg>
    );
}

/* ---- Media / extras -------------------------------------------------------- */

export function PaperclipIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path
                d="M14.5 6.5v5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v6a1 1 0 0 1-2 0V5a.5.5 0 0 1 1 0v5.5"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

export function MicIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <rect x="5.6" y="1.8" width="4.8" height="7.6" rx="2.4" stroke="currentColor" strokeWidth="1.2" />
            <path d="M3.4 7.2v.8a4.6 4.6 0 0 0 9.2 0v-.8M8 12.6v2.2M5.4 14.8h5.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </Svg>
    );
}

export function LatexIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <text x="8" y="11.8" textAnchor="middle" fontFamily="Georgia, 'Times New Roman', serif" fontStyle="italic" fontSize="12" fill="currentColor">
                fx
            </text>
        </Svg>
    );
}

/* ---- Field header icons ---------------------------------------------------- */

export function PinIcon({ filled = false, ...props }: EditorIconProps & { filled?: boolean }) {
    return (
        <Svg {...props}>
            <path
                d="M9.3 1.9l4.8 4.8-.9 1-1.8-.5-2.8 2.8.5 2-1.1 1.1-2.5-2.5-3.3 3.3-.6-.6 3.3-3.3-2.5-2.5 1.1-1.1 2 .5 2.8-2.8-.5-1.8z"
                fill={filled ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="1.05"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

export function HtmlIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path
                d="M5.6 4.2L2.2 8l3.4 3.8M10.4 4.2L13.8 8l-3.4 3.8"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
}

export function ChevronDownSmallIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M3.6 5.8L8 10.2l4.4-4.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
    );
}

export function ArrowUpIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M8 3.2l4.4 4.4M8 3.2L3.6 7.6M8 3.4v9.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
    );
}

export function ArrowDownIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M8 12.8L3.6 8.4M8 12.8l4.4-4.4M8 12.6V3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
    );
}

export function PlusSmallIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </Svg>
    );
}

export function MinusSmallIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M3.2 8h9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </Svg>
    );
}

/* ---- Qt standard push-button icons (帮助 / 保存 / 取消) -------------------- */

/** Life-buoy icon used by Qt's standard Help button (帮助). */
export function HelpLifebuoyIcon(props: EditorIconProps) {
    const { size = 14, className, style } = props;
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 16 16" className={className} style={style} aria-hidden="true" focusable="false">
            <circle cx="8" cy="8" r="6.1" fill="#ffffff" stroke="#c0392b" strokeWidth="2.6" />
            <circle cx="8" cy="8" r="2.35" fill="#ffffff" stroke="#c0392b" strokeWidth="1.4" />
            <g stroke="#c0392b" strokeWidth="1.9" strokeLinecap="butt">
                <line x1="8" y1="1.4" x2="8" y2="5.4" />
                <line x1="8" y1="10.6" x2="8" y2="14.6" />
                <line x1="1.4" y1="8" x2="5.4" y2="8" />
                <line x1="10.6" y1="8" x2="14.6" y2="8" />
            </g>
        </svg>
    );
}

/** Blue floppy disk used by Qt's standard Save button (保存). */
export function SaveFloppyIcon(props: EditorIconProps) {
    const { size = 14, className, style } = props;
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 16 16" className={className} style={style} aria-hidden="true" focusable="false">
            <path d="M2 1.6h9.3L14.4 4.7V14a.6.6 0 0 1-.6.6H2a.6.6 0 0 1-.6-.6V2.2A.6.6 0 0 1 2 1.6z" fill="#3f7cc4" stroke="#24568c" strokeWidth="0.8" />
            <rect x="4" y="1.9" width="6.6" height="3.9" rx="0.3" fill="#e9f1fb" />
            <rect x="9.1" y="2.7" width="0.8" height="2.4" fill="#24568c" />
            <rect x="3.6" y="8.6" width="8.8" height="5.2" rx="0.45" fill="#f6f9fd" stroke="#24568c" strokeWidth="0.55" />
            <line x1="4.9" y1="10.2" x2="10.9" y2="10.2" stroke="#8ba8cb" strokeWidth="0.65" />
            <line x1="4.9" y1="11.7" x2="10.9" y2="11.7" stroke="#8ba8cb" strokeWidth="0.65" />
        </svg>
    );
}

/** Red X used by Qt's standard Cancel button (取消). */
export function CancelXIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" stroke="#c0392b" strokeWidth="2.1" strokeLinecap="round" />
        </Svg>
    );
}

export function PreviewEyeIcon(props: EditorIconProps) {
    return (
        <Svg {...props}>
            <path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
            <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.2" />
        </Svg>
    );
}
