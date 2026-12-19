import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import {
    Button,
    ChevronDownIcon,
    ChevronRightIcon,
    CloseIcon,
    GearIcon,
    NoteIcon,
    RefreshIcon,
    TagIcon,
    TrashIcon,
    WarningIcon,
    cn,
} from "@/ui";
import { buildCardDocument, cardStateLabel, formatDue } from "./format";
import { extractSounds, normalizeCardHtml, resolveMediaUrl } from "@/features/study/cardHtml";
import { addMediaFile, readFileBytes } from "@/features/editor/data";
import {
    AlignIcon,
    BulletListIcon,
    EraserIcon,
    HighlighterIcon,
    MicIcon,
    NumberListIcon,
    PaperclipIcon,
} from "./icons";
import type { BrowseNote, BrowseNotetype, RenderedCard, RowModel, TimingInfo } from "./types";

export interface EditorDraft {
    noteId: number;
    base: BrowseNote;
    notetype: BrowseNotetype | null;
    fields: string[];
    tags: string[];
    originalFields: string[];
    originalTags: string[];
}

export interface PreviewState {
    cardId: number | null;
    status: "idle" | "loading" | "ready" | "error";
    data?: RenderedCard;
    error?: string;
}

type FormatTag = "b" | "i" | "u" | "sup" | "sub" | "ul" | "ol" | "clear" | "color" | "bg" | "align" | "mathjax";

export interface EditorPaneHandle {
    applyFormat: (tag: FormatTag) => void;
    focusFirstField: () => void;
    focusTags: () => void;
    getActiveField: () => HTMLTextAreaElement | null;
}

export interface EditorPaneProps {
    mode: "cards" | "notes";
    selectedCount: number;
    row: RowModel | null;
    timing: TimingInfo;
    draft: EditorDraft | null;
    dirty: boolean;
    saving: boolean;
    onFieldChange: (ord: number, value: string) => void;
    onTagsChange: (tags: string[]) => void;
    previewZoom: number;
    previewOpen: boolean;
    onTogglePreview: () => void;
    onOpenFields?: () => void;
    onOpenCards?: () => void;
    onAddNote?: () => void;
    /** Reports attachment/recording results to the browser notice area. */
    onStatus?: (tone: "info" | "error", message: string) => void;
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function autoGrow(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    const next = Math.min(320, Math.max(42, el.scrollHeight + 2));
    el.style.height = `${next}px`;
}

const COLOR_SWATCHES = ["#dc2626", "#ea580c", "#16a34a", "#2563eb", "#7c3aed", "#db2777"];
const BG_SWATCHES = ["#fef08a", "#bbf7d0", "#bfdbfe", "#fecaca", "#e9d5ff", "#fed7aa"];

/** Minimal styles for the replay icons normalizeCardHtml() emits into previews. */
const PREVIEW_SOUND_CSS = `
.replay-button { text-decoration: none; display: inline-flex; vertical-align: middle; margin: 3px; }
.replay-button svg { width: 40px; height: 40px; }
.replay-button svg circle { fill: #fff; stroke: #414141; }
.replay-button svg path { fill: #414141; }
.soundLink { cursor: pointer; }
`;

/** Bridges clicks on in-card replay icons to the previewer's audio player. */
const PREVIEW_SOUND_SCRIPT = `<script>
document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-sound]') : null;
    if (el) {
        ev.preventDefault();
        try { parent.postMessage({ __bpPreviewSound: true, name: el.getAttribute('data-sound') }, '*'); } catch (err) {}
    }
});
document.addEventListener('keydown', function (ev) {
    var k = ev.key;
    if (k === 'Escape' || k === 'ArrowLeft' || k === 'ArrowRight' || k === 'b' || k === 'B' || k === 'r' || k === 'R') {
        try { parent.postMessage({ __bpPreviewKey: k }, '*'); } catch (err) {}
    }
});
</script>`;

const OPTIONS_KEY = "ankiweb-ng.browse.editorOptions";

interface EditorOptions {
    shrinkImages: boolean;
    mathjax: boolean;
    closeTags: boolean;
}

function loadEditorOptions(): EditorOptions {
    try {
        const raw = window.localStorage.getItem(OPTIONS_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<EditorOptions>;
            return {
                shrinkImages: !!parsed.shrinkImages,
                mathjax: !!parsed.mathjax,
                closeTags: !!parsed.closeTags,
            };
        }
    } catch {
        /* ignore */
    }
    return { shrinkImages: true, mathjax: true, closeTags: false };
}

function CardFrame({
    html,
    css,
    zoom,
    title,
    fill,
}: {
    html: string;
    css: string;
    zoom: number;
    title: string;
    fill?: boolean;
}) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(72);
    const doc = useMemo(() => {
        const base = buildCardDocument(normalizeCardHtml(html), css, zoom);
        return base
            .replace("</head>", `<style>${PREVIEW_SOUND_CSS}</style></head>`)
            .replace("</body>", `${PREVIEW_SOUND_SCRIPT}</body>`);
    }, [html, css, zoom]);
    const measure = useCallback(() => {
        const frame = frameRef.current;
        if (!frame) return;
        try {
            const d = frame.contentDocument;
            if (!d) return;
            const h = Math.max(d.body?.scrollHeight ?? 0, d.documentElement?.scrollHeight ?? 0);
            setHeight(Math.min(560, Math.max(40, h + 2)));
        } catch {
            /* sandbox may deny access on some browsers */
        }
    }, []);
    useEffect(() => {
        setHeight(72);
    }, [doc]);
    return (
        <iframe
            ref={frameRef}
            className={cn("bp-card-frame", fill && "bp-card-frame--fill")}
            title={title}
            sandbox="allow-same-origin allow-scripts"
            srcDoc={doc}
            onLoad={() => {
                measure();
                window.setTimeout(measure, 120);
            }}
            style={fill ? undefined : { height }}
            data-testid="browse-card-frame"
        />
    );
}

function EmptyPane({ text, children }: { text: string; children?: ReactNode }) {
    return (
        <div className="bp-editor__empty" data-testid="browse-editor-empty">
            <NoteIcon size={26} />
            <div className="bp-editor__empty-text">{text}</div>
            {children}
        </div>
    );
}

/* ==========================================================================
 * Preview overlay (640x516 previewer window modeled after 24-preview.png)
 * ========================================================================== */

export interface PreviewOverlayProps {
    row: RowModel | null;
    preview: PreviewState;
    previewCardId: number | null;
    zoom: number;
    showAnswer: boolean;
    onlyBack: boolean;
    prevEnabled: boolean;
    nextEnabled: boolean;
    selectedCount: number;
    /** Incremented by the parent when the user asks to replay audio (R). */
    replayTick?: number;
    onPrev: () => void;
    onNext: () => void;
    onToggleOnlyBack: (value: boolean) => void;
    onRetry: () => void;
    onClose: () => void;
}

export function PreviewOverlay({
    row,
    preview,
    previewCardId,
    zoom,
    showAnswer,
    onlyBack,
    prevEnabled,
    nextEnabled,
    selectedCount,
    replayTick = 0,
    onPrev,
    onNext,
    onToggleOnlyBack,
    onRetry,
    onClose,
}: PreviewOverlayProps) {
    const showBack = onlyBack || showAnswer;
    const html = preview.data ? (showBack ? preview.data.answerHtml : preview.data.questionHtml) : "";
    const sounds = useMemo(() => extractSounds(html), [html]);
    const soundsRef = useRef<string[]>(sounds);
    soundsRef.current = sounds;
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const playTimersRef = useRef<number[]>([]);
    const stopAudio = useCallback(() => {
        for (const timer of playTimersRef.current) window.clearTimeout(timer);
        playTimersRef.current = [];
        const audio = audioRef.current;
        audioRef.current = null;
        if (audio) {
            audio.onended = null;
            audio.onerror = null;
            try {
                audio.pause();
            } catch {
                /* ignore */
            }
        }
    }, []);
    const playSoundList = useCallback(
        (names: string[]) => {
            stopAudio();
            const list = names.filter((n) => typeof n === "string" && n.trim().length > 0);
            if (list.length === 0) return;
            let index = 0;
            const playNext = () => {
                if (index >= list.length) return;
                const name = list[index++];
                try {
                    const audio = new Audio(resolveMediaUrl(name));
                    audioRef.current = audio;
                    const advance = () => playNext();
                    audio.onended = advance;
                    audio.onerror = advance;
                    void audio.play().catch(() => advance());
                } catch {
                    playNext();
                }
            };
            playNext();
        },
        [stopAudio],
    );
    useEffect(() => () => stopAudio(), [stopAudio]);
    // Autoplay the sounds of the side that just became visible (browsers may
    // reject playback without a gesture; the Replay Audio button covers that).
    useEffect(() => {
        if (!preview.data || preview.status !== "ready") return;
        playSoundList(soundsRef.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewCardId, showBack, preview.status]);
    useEffect(() => {
        if (replayTick > 0) playSoundList(soundsRef.current);
    }, [replayTick, playSoundList]);
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const data = event.data as { __bpPreviewSound?: boolean; name?: string; __bpPreviewKey?: string } | null;
            if (data && data.__bpPreviewSound && typeof data.name === "string") {
                playSoundList([data.name]);
            }
            if (data && typeof data.__bpPreviewKey === "string") {
                const k = data.__bpPreviewKey;
                if (k === "Escape") onClose();
                else if (k === "ArrowLeft") onPrev();
                else if (k === "ArrowRight") onNext();
                else if (k === "b" || k === "B") onToggleOnlyBack(!onlyBack);
                else if (k === "r" || k === "R") playSoundList(soundsRef.current);
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [onClose, onNext, onPrev, onToggleOnlyBack, onlyBack, playSoundList]);
    return (
        <div className="bp-preview-overlay" data-testid="browse-preview">
            <div
                className="bp-previewer"
                role="dialog"
                aria-label="预览"
                aria-modal="false"
                data-testid="browse-preview-overlay"
            >
                <div className="bp-previewer__content">
                    {!previewCardId ? (
                        <EmptyPane text={selectedCount === 0 ? "未选中卡片或笔记。" : "正在加载卡片…"} />
                    ) : preview.status === "loading" || preview.status === "idle" ? (
                        <div className="bp-editor__empty" role="status" data-testid="browse-preview-loading">
                            <RefreshIcon size={22} spin />
                            <div className="bp-editor__empty-text">正在渲染卡片…</div>
                        </div>
                    ) : preview.status === "error" ? (
                        <div className="bp-editor__empty bp-editor__empty--error" role="alert" data-testid="browse-preview-error">
                            <WarningIcon size={22} />
                            <div className="bp-editor__empty-text">无法渲染卡片：{preview.error}</div>
                            <Button size="sm" onClick={onRetry}>
                                重试
                            </Button>
                        </div>
                    ) : preview.data ? (
                        preview.data.isEmpty ? (
                            <div className="bp-previewer__empty">
                                <div className="bp-preview__warn" role="status">
                                    此卡片内容为空（空卡片）。
                                </div>
                            </div>
                        ) : (
                            <CardFrame html={html} css={preview.data.css} zoom={zoom} title="卡片预览" fill />
                        )
                    ) : (
                        <EmptyPane text="没有可预览的内容。" />
                    )}
                </div>
                <div className="bp-previewer__bar">
                    <button
                        type="button"
                        className="bp-previewer__btn"
                        title="重播音频 (R)"
                        disabled={!preview.data}
                        onClick={() => playSoundList(soundsRef.current)}
                        data-testid="browse-preview-replay"
                    >
                        重播音频
                    </button>
                    <label className="bp-previewer__check" title="仅显示背面 (B)">
                        <input
                            type="checkbox"
                            checked={onlyBack}
                            onChange={(e) => onToggleOnlyBack(e.target.checked)}
                            data-testid="browse-preview-only-back"
                        />
                        <span>仅背面</span>
                    </label>
                    <button
                        type="button"
                        className="bp-previewer__btn bp-previewer__nav"
                        disabled={!prevEnabled}
                        onClick={onPrev}
                        title="上一张卡片 / 返回正面 (←)"
                        data-testid="browse-preview-prev"
                    >
                        ◀
                    </button>
                    <button
                        type="button"
                        className="bp-previewer__btn bp-previewer__btn--primary bp-previewer__nav"
                        disabled={!nextEnabled}
                        onClick={onNext}
                        title="下一张卡片 / 查看背面 (→)"
                        data-testid="browse-preview-next"
                    >
                        ▶
                    </button>
                </div>
            </div>
        </div>
    );
}

/* ==========================================================================
 * Editor pane
 * ========================================================================== */

function FormatButton({
    label,
    title,
    disabled,
    onClick,
    testId,
    className,
}: {
    label: ReactNode;
    title: string;
    disabled?: boolean;
    onClick: () => void;
    testId?: string;
    className?: string;
}) {
    return (
        <button
            type="button"
            className={cn("bp-format-btn", className)}
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={onClick}
            data-testid={testId}
        >
            {label}
        </button>
    );
}

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(function EditorPane(
    {
        selectedCount,
        row,
        timing,
        draft,
        onFieldChange,
        onTagsChange,
        previewOpen,
        onTogglePreview,
        onOpenFields,
        onOpenCards,
        onAddNote,
        onStatus,
    },
    ref,
) {
    const rootRef = useRef<HTMLDivElement>(null);
    const lastFieldOrdRef = useRef(0);
    const tagInputRef = useRef<HTMLInputElement>(null);
    const optionsRef = useRef<HTMLDivElement>(null);
    const paletteRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const streamRef = useRef<MediaStream | null>(null);
    const recordingRef = useRef(false);
    const draftRef = useRef(draft);
    draftRef.current = draft;
    const [collapsedFields, setCollapsedFields] = useState<Record<number, boolean>>({});
    const [tagsCollapsed, setTagsCollapsed] = useState(false);
    const [tagInput, setTagInput] = useState("");
    const [tagError, setTagError] = useState<string | null>(null);
    const [optionsOpen, setOptionsOpen] = useState(false);
    const [palette, setPalette] = useState<{ kind: "color" | "bg"; left: number } | null>(null);
    const [editorOptions, setEditorOptions] = useState<EditorOptions>(loadEditorOptions);
    const [alignIndex, setAlignIndex] = useState(0);
    const [recording, setRecording] = useState(false);
    const [mediaBusy, setMediaBusy] = useState(false);

    const fieldDefs = useMemo(() => {
        if (draft?.notetype) {
            return draft.notetype.fields.map((f) => ({ ord: f.ord, name: f.name }));
        }
        if (draft) {
            return draft.fields.map((_v, i) => ({ ord: i, name: `字段 ${i + 1}` }));
        }
        return [];
    }, [draft]);

    useEffect(() => {
        try {
            window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(editorOptions));
        } catch {
            /* ignore */
        }
    }, [editorOptions]);

    useEffect(() => {
        if (!optionsOpen && !palette) return;
        const onDown = (e: MouseEvent) => {
            const t = e.target as Node | null;
            if (optionsRef.current && t && optionsRef.current.contains(t)) return;
            if (paletteRef.current && t && paletteRef.current.contains(t)) return;
            if ((e.target as HTMLElement | null)?.closest?.(".bp-format__palette-btn")) return;
            setOptionsOpen(false);
            setPalette(null);
        };
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
    }, [optionsOpen, palette]);

    useEffect(() => {
        if (draft && fieldDefs.length > 0 && !fieldDefs.some((f) => f.ord === lastFieldOrdRef.current)) {
            lastFieldOrdRef.current = fieldDefs[0].ord;
        }
    }, [draft, fieldDefs]);

    useEffect(() => {
        setTagInput("");
        setTagError(null);
    }, [draft?.noteId]);

    // Keep textarea heights in sync when switching notes or expanding fields.
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        root.querySelectorAll<HTMLTextAreaElement>("textarea[data-field-ord]").forEach((el) => autoGrow(el));
    }, [draft?.noteId, collapsedFields]);

    const readActiveTextarea = useCallback((): HTMLTextAreaElement | null => {
        const root = rootRef.current;
        if (!root) return null;
        const active = document.activeElement;
        if (active instanceof HTMLTextAreaElement && root.contains(active) && active.dataset.fieldOrd !== undefined) {
            return active;
        }
        return null;
    }, []);

    const insertIntoActiveField = useCallback(
        (text: string) => {
            const cur = draftRef.current;
            if (!cur) return;
            const el = readActiveTextarea();
            const ord = el ? Number(el.dataset.fieldOrd) : lastFieldOrdRef.current;
            const value = cur.fields[ord] ?? "";
            const start = el?.selectionStart ?? value.length;
            const end = el?.selectionEnd ?? value.length;
            const next = value.slice(0, start) + text + value.slice(end);
            onFieldChange(ord, next);
            window.requestAnimationFrame(() => {
                const target =
                    rootRef.current?.querySelector<HTMLTextAreaElement>(`textarea[data-field-ord="${ord}"]`) ?? el;
                target?.focus();
                try {
                    target?.setSelectionRange(start + text.length, start + text.length);
                } catch {
                    /* ignore */
                }
            });
        },
        [onFieldChange, readActiveTextarea],
    );

    /* ---- attachments & audio recording ------------------------------------ */

    const handleFilesPicked = useCallback(
        async (fileList: FileList | null) => {
            if (!fileList || fileList.length === 0) return;
            setMediaBusy(true);
            try {
                for (const file of Array.from(fileList)) {
                    const bytes = await readFileBytes(file);
                    const stored = await addMediaFile(file.name, bytes);
                    if (!stored) throw new Error("添加媒体文件失败");
                    if (file.type.startsWith("image/")) {
                        insertIntoActiveField(`<img src="${stored}">`);
                    } else {
                        insertIntoActiveField(`[sound:${stored}]`);
                    }
                }
                onStatus?.("info", "已添加媒体文件。");
            } catch (err) {
                onStatus?.("error", `无法添加媒体文件：${errText(err)}`);
            } finally {
                setMediaBusy(false);
            }
        },
        [insertIntoActiveField, onStatus],
    );

    const stopStreamTracks = useCallback(() => {
        const stream = streamRef.current;
        if (stream) {
            try {
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
        }
        streamRef.current = null;
    }, []);

    const finalizeRecording = useCallback(
        async (mimeType: string) => {
            const chunks = chunksRef.current;
            chunksRef.current = [];
            recorderRef.current = null;
            recordingRef.current = false;
            setRecording(false);
            stopStreamTracks();
            if (chunks.length === 0) return;
            const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
            const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
            const name = `anki-recording-${Date.now()}.${ext}`;
            try {
                const bytes = new Uint8Array(await blob.arrayBuffer());
                const stored = await addMediaFile(name, bytes);
                if (!stored) throw new Error("添加媒体文件失败");
                insertIntoActiveField(`[sound:${stored}]`);
                onStatus?.("info", "已添加录音。");
            } catch (err) {
                onStatus?.("error", `无法保存录音：${errText(err)}`);
            }
        },
        [insertIntoActiveField, onStatus, stopStreamTracks],
    );

    const startRecording = useCallback(async () => {
        if (mediaBusy || recordingRef.current) return;
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            onStatus?.("error", "当前浏览器不支持录音。");
            return;
        }
        setMediaBusy(true);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
            const mimeType =
                typeof MediaRecorder.isTypeSupported === "function"
                    ? candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? ""
                    : "";
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
            };
            recorder.onstop = () => {
                void finalizeRecording(recorder.mimeType || mimeType || "audio/webm");
            };
            recorderRef.current = recorder;
            recordingRef.current = true;
            recorder.start();
            setRecording(true);
            onStatus?.("info", "正在录音…再次点击麦克风按钮停止。");
        } catch (err) {
            stopStreamTracks();
            const name = err && typeof err === "object" && "name" in err ? String((err as { name?: unknown }).name) : "";
            let message = `无法录制音频：${errText(err)}`;
            if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
                message = "无法录音：麦克风权限被拒绝，请在浏览器地址栏允许访问麦克风后重试。";
            } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
                message = "无法录音：未找到可用的麦克风设备。";
            } else if (name === "NotReadableError" || name === "TrackStartError") {
                message = "无法录音：麦克风正被其它程序占用。";
            }
            onStatus?.("error", message);
        } finally {
            setMediaBusy(false);
        }
    }, [finalizeRecording, mediaBusy, onStatus, stopStreamTracks]);

    const stopRecording = useCallback(() => {
        const recorder = recorderRef.current;
        if (!recorder) {
            recordingRef.current = false;
            setRecording(false);
            stopStreamTracks();
            return;
        }
        try {
            if (recorder.state !== "inactive") recorder.stop();
        } catch {
            recordingRef.current = false;
            setRecording(false);
            stopStreamTracks();
        }
    }, [stopStreamTracks]);

    useEffect(
        () => () => {
            const recorder = recorderRef.current;
            if (recorder) {
                try {
                    recorder.onstop = null;
                    if (recorder.state !== "inactive") recorder.stop();
                } catch {
                    /* ignore */
                }
                recorderRef.current = null;
            }
            chunksRef.current = [];
            stopStreamTracks();
        },
        [stopStreamTracks],
    );

    const applyWrap = useCallback(
        (el: HTMLTextAreaElement, ord: number, open: string, close: string) => {
            const start = el.selectionStart ?? el.value.length;
            const end = el.selectionEnd ?? el.value.length;
            const value = draft?.fields[ord] ?? el.value;
            const selected = value.slice(start, end);
            const next = selected
                ? value.slice(0, start) + open + selected + close + value.slice(end)
                : value.slice(0, start) + open + close + value.slice(end);
            onFieldChange(ord, next);
            window.requestAnimationFrame(() => {
                const target =
                    rootRef.current?.querySelector<HTMLTextAreaElement>(`textarea[data-field-ord="${ord}"]`) ?? el;
                target.focus();
                try {
                    target.setSelectionRange(start + open.length, start + open.length + selected.length);
                } catch {
                    /* ignore */
                }
            });
        },
        [draft, onFieldChange],
    );

    const applyFormat = useCallback(
        (tag: FormatTag) => {
            if (!draft) return;
            const active = readActiveTextarea();
            const ord = active ? Number(active.dataset.fieldOrd) : lastFieldOrdRef.current;
            const el =
                active ??
                rootRef.current?.querySelector<HTMLTextAreaElement>(`textarea[data-field-ord="${ord}"]`) ??
                null;
            if (!el) return;
            const start = el.selectionStart ?? el.value.length;
            const end = el.selectionEnd ?? el.value.length;
            const value = draft.fields[ord] ?? el.value;
            const selected = value.slice(start, end);
            const replace = (nextValue: string) => {
                onFieldChange(ord, nextValue);
                window.requestAnimationFrame(() => {
                    const target =
                        rootRef.current?.querySelector<HTMLTextAreaElement>(`textarea[data-field-ord="${ord}"]`) ?? el;
                    target.focus();
                    try {
                        target.setSelectionRange(start, start);
                    } catch {
                        /* ignore */
                    }
                });
            };
            switch (tag) {
                case "b":
                case "i":
                case "u":
                case "sup":
                case "sub":
                    applyWrap(el, ord, `<${tag}>`, `</${tag}>`);
                    return;
                case "mathjax":
                    applyWrap(el, ord, "\\(", "\\)");
                    return;
                case "clear": {
                    const stripped = selected.replace(/<[^>]+>/g, "");
                    replace(value.slice(0, start) + stripped + value.slice(end));
                    return;
                }
                case "ul":
                case "ol": {
                    const lines = (selected || "列表项").split(/\r?\n/);
                    const inner = lines.map((line) => `<li>${line}</li>`).join("");
                    const next = `<${tag}>${inner}</${tag}>`;
                    replace(value.slice(0, start) + next + value.slice(end));
                    return;
                }
                case "color":
                case "bg":
                    setPalette({ kind: tag, left: 0 });
                    return;
                case "align": {
                    const aligns = ["left", "center", "right"];
                    const align = aligns[alignIndex % aligns.length];
                    const open = `<div style="text-align: ${align};">`;
                    const close = "</div>";
                    replace(value.slice(0, start) + open + (selected || "文本") + close + value.slice(end));
                    setAlignIndex((v) => v + 1);
                    return;
                }
            }
        },
        [alignIndex, applyWrap, draft, onFieldChange, readActiveTextarea],
    );

    const applyColor = (kind: "color" | "bg", color: string) => {
        const el = readActiveTextarea();
        const ord = el ? Number(el.dataset.fieldOrd) : lastFieldOrdRef.current;
        const target =
            el ?? rootRef.current?.querySelector<HTMLTextAreaElement>(`textarea[data-field-ord="${ord}"]`) ?? null;
        setPalette(null);
        if (!target) return;
        const prop = kind === "color" ? "color" : "background-color";
        applyWrap(target, ord, `<span style="${prop}: ${color};">`, "</span>");
    };

    useImperativeHandle(
        ref,
        () => ({
            getActiveField: readActiveTextarea,
            applyFormat,
            focusFirstField: () => {
                const first = fieldDefs[0];
                if (!first) return;
                setCollapsedFields((prev) => ({ ...prev, [first.ord]: false }));
                window.requestAnimationFrame(() => {
                    const el = rootRef.current?.querySelector<HTMLTextAreaElement>(
                        `textarea[data-field-ord="${first.ord}"]`,
                    );
                    el?.focus();
                });
            },
            focusTags: () => {
                setTagsCollapsed(false);
                window.requestAnimationFrame(() => tagInputRef.current?.focus());
            },
        }),
        [applyFormat, fieldDefs, readActiveTextarea],
    );

    const addTagsFromInput = (raw: string) => {
        if (!draft) return;
        const parts = raw
            .split(/[\s,，]+/)
            .map((t) => t.trim())
            .filter(Boolean);
        if (parts.length === 0) return;
        const next = [...draft.tags];
        const existing = new Set(next.map((t) => t.toLowerCase()));
        for (const part of parts) {
            if (existing.has(part.toLowerCase())) {
                setTagError(`标签「${part}」已存在。`);
                continue;
            }
            next.push(part);
            existing.add(part.toLowerCase());
        }
        if (next.length !== draft.tags.length) {
            setTagError(null);
            onTagsChange(next);
        }
        setTagInput("");
    };

    const removeTag = (tag: string) => {
        if (!draft) return;
        setTagError(null);
        onTagsChange(draft.tags.filter((t) => t !== tag));
    };

    const onTagKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter" || e.key === "," || e.key === "，") {
            e.preventDefault();
            e.stopPropagation();
            addTagsFromInput(tagInput);
        } else if (e.key === "Backspace" && tagInput === "" && draft && draft.tags.length > 0) {
            e.preventDefault();
            removeTag(draft.tags[draft.tags.length - 1]);
        }
    };

    const editorDisabled = !draft;

    return (
        <section className="bp-editor" aria-label="笔记编辑器" data-testid="browse-editor">
            <div className="bp-editor__toolbar">
                <div className="bp-editor__choosers">
                    <button
                        type="button"
                        className="bp-toolbar-btn"
                        onClick={() => onOpenFields?.()}
                        title="自定义字段"
                        data-testid="browse-tab-fields"
                    >
                        字段…
                    </button>
                    <button
                        type="button"
                        className="bp-toolbar-btn"
                        onClick={() => onOpenCards?.()}
                        title="自定义卡片模板 (Ctrl+L)"
                        data-testid="browse-tab-card"
                    >
                        卡片…
                    </button>
                    <button
                        type="button"
                        className={cn("bp-toolbar-btn", previewOpen && "is-active")}
                        onClick={onTogglePreview}
                        title="预览 (Ctrl+Shift+P)"
                        aria-pressed={previewOpen}
                        data-testid="browse-tab-preview"
                    >
                        预览
                    </button>
                    <div className="bp-options" ref={optionsRef}>
                        <button
                            type="button"
                            className={cn("bp-toolbar-btn bp-toolbar-btn--icon", optionsOpen && "is-active")}
                            onClick={() => setOptionsOpen((v) => !v)}
                            title="选项"
                            aria-label="选项"
                            aria-expanded={optionsOpen}
                            data-testid="browse-editor-options"
                        >
                            <GearIcon size={15} />
                        </button>
                        {optionsOpen ? (
                            <div className="bp-options__menu" role="menu">
                                <button
                                    type="button"
                                    role="menuitemcheckbox"
                                    aria-checked={editorOptions.shrinkImages}
                                    className="bp-options__item"
                                    onClick={() => setEditorOptions((o) => ({ ...o, shrinkImages: !o.shrinkImages }))}
                                >
                                    <span className={cn("bp-options__check", editorOptions.shrinkImages && "is-checked")} />
                                    <span>缩小图像</span>
                                </button>
                                <button
                                    type="button"
                                    role="menuitemcheckbox"
                                    aria-checked={editorOptions.mathjax}
                                    className="bp-options__item"
                                    onClick={() => setEditorOptions((o) => ({ ...o, mathjax: !o.mathjax }))}
                                >
                                    <span className={cn("bp-options__check", editorOptions.mathjax && "is-checked")} />
                                    <span>MathJax 预览</span>
                                </button>
                                <button
                                    type="button"
                                    role="menuitemcheckbox"
                                    aria-checked={editorOptions.closeTags}
                                    className="bp-options__item"
                                    onClick={() => setEditorOptions((o) => ({ ...o, closeTags: !o.closeTags }))}
                                >
                                    <span className={cn("bp-options__check", editorOptions.closeTags && "is-checked")} />
                                    <span>自动补全 HTML 标签</span>
                                </button>
                            </div>
                        ) : null}
                    </div>
                </div>
                <span className="bp-editor__sep" aria-hidden="true" />
                <div className="bp-format" role="toolbar" aria-label="格式">
                    <div className="bp-format__group">
                        <FormatButton
                            label={<span style={{ fontWeight: 700 }}>B</span>}
                            title="粗体 (Ctrl+B)"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("b")}
                            testId="fmt-bold"
                        />
                        <FormatButton
                            label={<span style={{ fontStyle: "italic" }}>I</span>}
                            title="斜体 (Ctrl+I)"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("i")}
                            testId="fmt-italic"
                        />
                        <FormatButton
                            label={<span style={{ textDecoration: "underline" }}>U</span>}
                            title="下划线 (Ctrl+U)"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("u")}
                            testId="fmt-underline"
                        />
                    </div>
                    <div className="bp-format__group">
                        <FormatButton
                            label={
                                <span>
                                    x<sup>2</sup>
                                </span>
                            }
                            title="上标"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("sup")}
                            testId="fmt-sup"
                        />
                        <FormatButton
                            label={
                                <span>
                                    x<sub>2</sub>
                                </span>
                            }
                            title="下标"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("sub")}
                            testId="fmt-sub"
                        />
                    </div>
                    <div className="bp-format__group bp-format__group--palette">
                        <FormatButton
                            className="bp-format__palette-btn"
                            label={<span className="bp-color-a">A</span>}
                            title="文字颜色"
                            disabled={editorDisabled}
                            onClick={() => setPalette((p) => (p?.kind === "color" ? null : { kind: "color", left: 0 }))}
                            testId="fmt-color"
                        />
                        <FormatButton
                            label={<ChevronDownIcon size={11} />}
                            title="文字颜色"
                            disabled={editorDisabled}
                            onClick={() => setPalette((p) => (p?.kind === "color" ? null : { kind: "color", left: 0 }))}
                            className="bp-format__caret"
                        />
                    </div>
                    <div className="bp-format__group bp-format__group--palette">
                        <FormatButton
                            className="bp-format__palette-btn"
                            label={<HighlighterIcon size={14} />}
                            title="高亮颜色"
                            disabled={editorDisabled}
                            onClick={() => setPalette((p) => (p?.kind === "bg" ? null : { kind: "bg", left: 0 }))}
                            testId="fmt-highlight"
                        />
                        <FormatButton
                            label={<ChevronDownIcon size={11} />}
                            title="高亮颜色"
                            disabled={editorDisabled}
                            onClick={() => setPalette((p) => (p?.kind === "bg" ? null : { kind: "bg", left: 0 }))}
                            className="bp-format__caret"
                        />
                    </div>
                    <div className="bp-format__group">
                        <FormatButton
                            label={<EraserIcon size={14} />}
                            title="清除格式"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("clear")}
                            testId="fmt-clear"
                        />
                        <FormatButton
                            label={<ChevronDownIcon size={11} />}
                            title="清除格式"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("clear")}
                            className="bp-format__caret"
                        />
                    </div>
                    <div className="bp-format__group">
                        <FormatButton
                            label={<BulletListIcon size={14} />}
                            title="项目符号列表"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("ul")}
                            testId="fmt-ul"
                        />
                        <FormatButton
                            label={<NumberListIcon size={14} />}
                            title="编号列表"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("ol")}
                            testId="fmt-ol"
                        />
                        <FormatButton
                            label={<AlignIcon size={14} />}
                            title="对齐"
                            disabled={editorDisabled}
                            onClick={() => applyFormat("align")}
                            testId="fmt-align"
                        />
                    </div>
                    {palette ? (
                        <div className="bp-format__palette" ref={paletteRef} role="menu">
                            {(palette.kind === "color" ? COLOR_SWATCHES : BG_SWATCHES).map((c) => (
                                <button
                                    key={c}
                                    type="button"
                                    className="bp-format__swatch"
                                    style={{ background: c }}
                                    title={c}
                                    aria-label={c}
                                    onClick={() => applyColor(palette.kind, c)}
                                />
                            ))}
                        </div>
                    ) : null}
                </div>
                <span className="bp-editor__toolbar-spacer" />
            </div>

            <div className="bp-editor__attachment-row">
                <div className="bp-attach-group">
                    <button
                        type="button"
                        className="bp-attach-btn"
                        title="添加附件"
                        aria-label="添加附件"
                        disabled={mediaBusy || recording || !draft}
                        onClick={() => fileInputRef.current?.click()}
                        data-testid="browse-attach-file"
                    >
                        <PaperclipIcon size={13} />
                    </button>
                    <button
                        type="button"
                        className={cn("bp-attach-btn", recording && "is-recording")}
                        title={recording ? "停止录音" : "录音"}
                        aria-label={recording ? "停止录音" : "录音"}
                        aria-pressed={recording}
                        disabled={mediaBusy && !recording}
                        onClick={() => {
                            if (recording) stopRecording();
                            else void startRecording();
                        }}
                        data-testid="browse-record-audio"
                    >
                        <MicIcon size={13} />
                    </button>
                    <button
                        type="button"
                        className="bp-attach-btn bp-attach-btn--fx"
                        title="MathJax"
                        aria-label="MathJax"
                        onClick={() => applyFormat("mathjax")}
                    >
                        fx
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        tabIndex={-1}
                        className="bp-attach-input"
                        aria-hidden="true"
                        onChange={(e) => {
                            const files = e.target.files;
                            void handleFilesPicked(files).finally(() => {
                                if (fileInputRef.current) fileInputRef.current.value = "";
                            });
                        }}
                        data-testid="browse-attach-input"
                    />
                </div>
            </div>

            <div className="bp-editor__body" ref={rootRef}>
                {selectedCount === 0 || !row ? (
                    <EmptyPane text="未选中卡片或笔记。">
                        {onAddNote ? (
                            <Button size="sm" onClick={onAddNote}>
                                添加笔记
                            </Button>
                        ) : null}
                    </EmptyPane>
                ) : selectedCount > 1 ? (
                    <div className="bp-editor__notice" data-testid="browse-multi-notice">
                        <div className="bp-editor__notice-title">已选中 {selectedCount} 条笔记</div>
                        <div className="bp-editor__notice-text">
                            编辑字段需要只选中一条笔记。可使用「笔记」或「卡片」菜单对选中的笔记进行批量操作（添加/删除标签、更改牌组、暂停/搁置、设置旗标、删除等）。
                        </div>
                    </div>
                ) : !draft ? (
                    <EmptyPane text="正在加载笔记…" />
                ) : (
                    <div className="bp-fields" data-testid="browse-fields">
                        {fieldDefs.map((field) => {
                            const collapsed = collapsedFields[field.ord] ?? false;
                            const value = draft.fields[field.ord] ?? "";
                            return (
                                <section
                                    className={cn("bp-field", collapsed && "is-collapsed")}
                                    key={field.ord}
                                    data-testid={`browse-field-${field.ord}`}
                                >
                                    <div className="bp-field__header">
                                        <button
                                            type="button"
                                            className="bp-field__toggle"
                                            onClick={() =>
                                                setCollapsedFields((prev) => ({
                                                    ...prev,
                                                    [field.ord]: !collapsed,
                                                }))
                                            }
                                            aria-expanded={!collapsed}
                                        >
                                            {collapsed ? <ChevronRightIcon size={13} /> : <ChevronDownIcon size={13} />}
                                            <span className="bp-field__name">{field.name}</span>
                                        </button>
                                        <span className="bp-field__handle" aria-hidden="true">
                                            ‹›
                                        </span>
                                    </div>
                                    {!collapsed ? (
                                        <textarea
                                            className="ui-textarea bp-field__input"
                                            value={value}
                                            data-field-ord={field.ord}
                                            aria-label={field.name}
                                            spellCheck={false}
                                            placeholder="（空）"
                                            onChange={(e) => {
                                                onFieldChange(field.ord, e.target.value);
                                                autoGrow(e.target);
                                            }}
                                            onFocus={(e) => {
                                                lastFieldOrdRef.current = field.ord;
                                                autoGrow(e.target);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === "Escape") {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    e.currentTarget.blur();
                                                }
                                            }}
                                            ref={(el) => {
                                                if (el) autoGrow(el);
                                            }}
                                        />
                                    ) : null}
                                </section>
                            );
                        })}
                        {fieldDefs.length === 0 ? <div className="bp-side-hint">此笔记模板没有字段。</div> : null}

                        <div className={cn("bp-tags", tagsCollapsed && "is-collapsed")} data-testid="browse-tags">
                            <button
                                type="button"
                                className="bp-tags__header"
                                onClick={() => setTagsCollapsed((v) => !v)}
                                aria-expanded={!tagsCollapsed}
                            >
                                {tagsCollapsed ? <ChevronRightIcon size={13} /> : <ChevronDownIcon size={13} />}
                                <span>{draft.tags.length} 个标签</span>
                            </button>
                            {!tagsCollapsed ? (
                                <div className="bp-tags__box">
                                    <TagIcon size={14} className="bp-tags__icon" />
                                    <div className="bp-tags__chips">
                                        {draft.tags.map((tag) => (
                                            <span className="bp-tag-chip" key={tag} data-testid={`browse-tag-${tag}`}>
                                                <span className="bp-tag-chip__label">{tag}</span>
                                                <button
                                                    type="button"
                                                    className="bp-tag-chip__remove"
                                                    title={`删除标签 ${tag}`}
                                                    aria-label={`删除标签 ${tag}`}
                                                    onClick={() => removeTag(tag)}
                                                >
                                                    <TrashIcon size={11} />
                                                </button>
                                            </span>
                                        ))}
                                        <input
                                            ref={tagInputRef}
                                            className="bp-tags__input"
                                            value={tagInput}
                                            onChange={(e) => {
                                                setTagInput(e.target.value);
                                                setTagError(null);
                                            }}
                                            onKeyDown={onTagKeyDown}
                                            onKeyDownCapture={(e) => {
                                                if (e.key === "Escape") {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    e.currentTarget.blur();
                                                }
                                            }}
                                            onBlur={() => {
                                                if (tagInput.trim()) addTagsFromInput(tagInput);
                                            }}
                                            placeholder={draft.tags.length === 0 ? "添加标签…" : ""}
                                            aria-label="添加标签"
                                            data-testid="browse-tag-input"
                                        />
                                    </div>
                                </div>
                            ) : null}
                            {tagError ? (
                                <div className="bp-tags__error" role="alert">
                                    {tagError}
                                </div>
                            ) : null}
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
});
