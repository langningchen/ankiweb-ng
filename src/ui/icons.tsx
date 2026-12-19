import type { CSSProperties, ReactNode, SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
    size?: number | string;
}

function Svg({ size = 16, children, ...rest }: IconProps & { children: ReactNode }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
            {...rest}
        >
            {children}
        </svg>
    );
}

/* ---- Window caption glyphs (Windows 11) --------------------------------- */
export function WinMinimizeIcon(props: IconProps) {
    return (
        <Svg strokeWidth={1} {...props}>
            <path d="M3 8h10" />
        </Svg>
    );
}

export function WinMaximizeIcon(props: IconProps) {
    return (
        <Svg strokeWidth={1} {...props}>
            <rect x="3.5" y="3.5" width="9" height="9" rx="0.5" />
        </Svg>
    );
}

export function WinRestoreIcon(props: IconProps) {
    return (
        <Svg strokeWidth={1} {...props}>
            <rect x="3.5" y="5.5" width="7" height="7" rx="0.5" />
            <path d="M5.5 3.5h6a1 1 0 0 1 1 1v6" />
        </Svg>
    );
}

export function WinCloseIcon(props: IconProps) {
    return (
        <Svg strokeWidth={1} {...props}>
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </Svg>
    );
}

/* ---- Navigation ---------------------------------------------------------- */
export function ChevronDownIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M4 6l4 4 4-4" />
        </Svg>
    );
}

export function ChevronRightIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M6 4l4 4-4 4" />
        </Svg>
    );
}

export function ChevronLeftIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M10 4L6 8l4 4" />
        </Svg>
    );
}

export function ChevronUpIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M4 10l4-4 4 4" />
        </Svg>
    );
}

export function ArrowLeftIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M13 8H3M7 4L3 8l4 4" />
        </Svg>
    );
}

export function ArrowRightIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M3 8h10M9 4l4 4-4 4" />
        </Svg>
    );
}

export function CloseIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </Svg>
    );
}

export function CheckIcon(props: IconProps) {
    return (
        <Svg strokeWidth={1.8} {...props}>
            <path d="M3 8.5l3.2 3.2L13 4.5" />
        </Svg>
    );
}

export function MinusIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M3 8h10" />
        </Svg>
    );
}

export function PlusIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 3v10M3 8h10" />
        </Svg>
    );
}

export function MoreHorizontalIcon(props: IconProps) {
    return (
        <Svg fill="currentColor" stroke="none" {...props}>
            <circle cx="3.5" cy="8" r="1.2" />
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="12.5" cy="8" r="1.2" />
        </Svg>
    );
}

export function SearchIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L13.5 13.5" />
        </Svg>
    );
}

export function GearIcon({ size = 16, style, ...rest }: IconProps) {
    // Official Anki gears.svg path (60x60) inlined for pixel parity.
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 60 60"
            fill="currentColor"
            aria-hidden="true"
            focusable="false"
            style={style as CSSProperties}
            {...rest}
        >
            <path d="M34.69,2.396C31.586,1.868 28.414,1.868 25.31,2.396C24.89,5.368 24.478,8.342 24.072,11.316C22.306,11.877 20.628,12.685 19.088,13.716C16.51,12.179 13.928,10.647 11.342,9.122C8.994,11.22 7.017,13.7 5.494,16.456C7.556,18.637 9.624,20.814 11.697,22.985C11.033,24.716 10.619,26.532 10.466,28.378C7.656,29.436 4.849,30.499 2.044,31.57C2.221,34.714 2.926,37.806 4.131,40.715C7.123,40.463 10.114,40.203 13.104,39.937C14.043,41.534 15.204,42.99 16.553,44.262C15.627,47.117 14.709,49.975 13.797,52.836C16.365,54.654 19.223,56.034 22.249,56.906C23.916,54.41 25.578,51.909 27.234,49.405C29.069,49.667 30.931,49.667 32.766,49.405C34.422,51.909 36.084,54.41 37.751,56.906C40.777,56.034 43.635,54.654 46.203,52.836C45.291,49.975 44.373,47.117 43.447,44.262C44.796,42.99 45.957,41.534 46.896,39.937C49.886,40.203 52.877,40.463 55.869,40.715C57.074,37.806 57.779,34.714 57.956,31.57C55.151,30.499 52.344,29.436 49.534,28.378C49.381,26.532 48.967,24.716 48.303,22.985C50.376,20.814 52.444,18.637 54.506,16.456C52.983,13.7 51.006,11.22 48.658,9.122C46.072,10.647 43.49,12.179 40.912,13.716C39.372,12.685 37.694,11.877 35.928,11.316C35.522,8.342 35.11,5.368 34.69,2.396ZM30,22.545C34.114,22.545 37.455,25.886 37.455,30C37.455,34.114 34.114,37.455 30,37.455C25.886,37.455 22.545,34.114 22.545,30C22.545,25.886 25.886,22.545 30,22.545Z" />
        </svg>
    );
}

export function RefreshIcon({ size = 16, spin = false, style, ...rest }: IconProps & { spin?: boolean }) {
    return (
        <Svg
            size={size}
            style={{ animation: spin ? "anki-spin 1.1s linear infinite" : undefined, ...(style as CSSProperties) }}
            {...rest}
        >
            <path d="M13.2 6.6A5.4 5.4 0 0 0 3.6 5.1M2.8 9.4a5.4 5.4 0 0 0 9.6 1.5" />
            <path d="M13.3 3.2v3.5h-3.5M2.7 12.8V9.3h3.5" />
        </Svg>
    );
}

export function InfoIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="6" />
            <path d="M8 7.2v3.8M8 5.1v.2" strokeWidth={1.7} />
        </Svg>
    );
}

export function WarningIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 2.2l6 10.6H2L8 2.2z" />
            <path d="M8 6.3v3.1M8 11.1v.2" strokeWidth={1.6} />
        </Svg>
    );
}

export function ErrorIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="6" />
            <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
        </Svg>
    );
}

export function ExternalLinkIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M11 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3" />
        </Svg>
    );
}

export function FolderIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M2 4.2a1 1 0 0 1 1-1h3l1.4 1.6H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.2z" />
        </Svg>
    );
}

export function DeckIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <rect x="2.5" y="3" width="11" height="10" rx="1.4" />
            <path d="M2.5 6.2h11M6 3v3.2" />
        </Svg>
    );
}

export function FilterIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M2.5 3.5h11L9.4 8.2v4.1l-2.8 1V8.2L2.5 3.5z" />
        </Svg>
    );
}

export function ClockIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="6" />
            <path d="M8 4.6V8l2.4 1.4" />
        </Svg>
    );
}

export function FlagIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M3.5 14V2.4M3.5 3h8.2l-1.8 2.6 1.8 2.6H3.5" />
        </Svg>
    );
}

export function TagIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M2.5 2.5h5.2l5.8 5.8-5.2 5.2-5.8-5.8V2.5z" />
            <circle cx="5.4" cy="5.4" r="0.9" fill="currentColor" stroke="none" />
        </Svg>
    );
}

export function NoteIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M3.5 2.5h6l3 3v8h-9v-11z" />
            <path d="M9.5 2.5v3h3M5.5 8h5M5.5 10.4h5" />
        </Svg>
    );
}

export function CardIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <rect x="2" y="4" width="12" height="8.5" rx="1.2" />
            <path d="M2 6.6h12" />
        </Svg>
    );
}

export function StatsIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M2.5 13.5h11M4.5 13.5V8M8 13.5V3.5M11.5 13.5V6" />
        </Svg>
    );
}

export function SyncIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M13.2 6.6A5.4 5.4 0 0 0 3.6 5.1M2.8 9.4a5.4 5.4 0 0 0 9.6 1.5" />
            <path d="M13.3 3.2v3.5h-3.5M2.7 12.8V9.3h3.5" />
        </Svg>
    );
}

export function ImportIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 2.5v7.5M5 7.2L8 10.2l3-3M2.5 12.5h11" />
        </Svg>
    );
}

export function ExportIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 10.5V3M5 5.8L8 2.8l3 3M2.5 12.5h11" />
        </Svg>
    );
}

export function SettingsIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="2.1" />
            <path d="M8 1.9v1.6M8 12.5v1.6M1.9 8h1.6M12.5 8h1.6M3.7 3.7l1.1 1.1M11.2 11.2l1.1 1.1M12.3 3.7l-1.1 1.1M4.8 11.2l-1.1 1.1" />
        </Svg>
    );
}

export function HelpIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="6" />
            <path d="M6.2 6.2a1.9 1.9 0 1 1 2.9 1.6c-.7.4-1.1.9-1.1 1.7M8 11.7v.2" />
        </Svg>
    );
}

export function HeartIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 13.2S2.5 10 2.5 6.2A2.9 2.9 0 0 1 8 4.6a2.9 2.9 0 0 1 5.5 1.6C13.5 10 8 13.2 8 13.2z" />
        </Svg>
    );
}

export function UndoIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M5.2 3.2L2.4 6l2.8 2.8M2.6 6h6.6a3.6 3.6 0 0 1 0 7.2H6.4" />
        </Svg>
    );
}

export function RedoIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M10.8 3.2L13.6 6l-2.8 2.8M13.4 6H6.8a3.6 3.6 0 0 0 0 7.2h2.8" />
        </Svg>
    );
}

export function DatabaseIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <ellipse cx="8" cy="3.8" rx="5" ry="1.9" />
            <path d="M3 3.8v8.4c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V3.8M3 8c0 1 2.2 1.9 5 1.9s5-.9 5-1.9" />
        </Svg>
    );
}

export function MediaIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <rect x="2" y="3" width="12" height="9" rx="1.2" />
            <path d="M6.3 5.7l3.6 1.8-3.6 1.8V5.7z" fill="currentColor" stroke="none" />
            <path d="M5 14h6" />
        </Svg>
    );
}

export function TrashIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4 4.2l.6 9h6.8l.6-9M6.6 6.6v4.3M9.4 6.6v4.3" />
        </Svg>
    );
}

export function DownloadIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 2.5v7.5M5 7.2L8 10.2l3-3M2.5 12.5h11" />
        </Svg>
    );
}

export function UploadIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M8 10.5V3M5 5.8L8 2.8l3 3M2.5 12.5h11" />
        </Svg>
    );
}

export function SunIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <circle cx="8" cy="8" r="2.8" />
            <path d="M8 1.6v1.7M8 12.7v1.7M1.6 8h1.7M12.7 8h1.7M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2" />
        </Svg>
    );
}

export function MoonIcon(props: IconProps) {
    return (
        <Svg {...props}>
            <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.8 5.8 0 1 0 6.8 6.8z" />
        </Svg>
    );
}
