import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { Button, GearIcon, TagIcon, Tooltip, TrashIcon } from "@/ui";
import type { NotetypeData, TemplateData } from "./data";
import { addMediaFile, errorMessage, getNotetype, readFileBytes, updateNotetype } from "./data";
import {
    addTags,
    fieldHtmlForDisplay,
    fieldHtmlForStorage,
    HIGHLIGHT_COLORS,
    isFieldEmpty,
    removeTag,
    STR,
    TEXT_COLORS,
} from "./helpers";
import {
    BoldIcon,
    EraserIcon,
    HighlightIcon,
    HtmlIcon,
    IndentIcon,
    ItalicIcon,
    JustifyCenterIcon,
    JustifyFullIcon,
    JustifyLeftIcon,
    JustifyRightIcon,
    LatexIcon,
    ListOptionsIcon,
    MicIcon,
    OutdentIcon,
    PaperclipIcon,
    PinIcon,
    SubscriptIcon,
    SuperscriptIcon,
    TextColorIcon,
    UnderlineIcon,
    UnorderedListIcon,
    OrderedListIcon,
    ChevronDownSmallIcon,
} from "./icons";
import { EditorPopover } from "./EditorPopover";

export interface FocusRequest {
    index: number;
    token: number;
}

export interface NoteEditorProps {
    notetype: NotetypeData | null;
    fields: string[];
    onFieldsChange: (fields: string[]) => void;
    tags: string[];
    onTagsChange: (tags: string[]) => void;
    /** Requests focus on a field; increment `token` to trigger again. */
    focusRequest?: FocusRequest | null;
    /** Opens the fields manager for the current note type. */
    onOpenFields?: () => void;
    /** Retained for API compatibility (26.11 opens the Card Types window directly from 卡片…). */
    onPreview?: (cardOrd: number) => void;
    /** 卡片… opens the Card Types window (clayout) for the current note type. */
    onOpenCardTypes?: () => void;
    /** Show the sticky pin badge (add mode); hidden in Edit Current, like the original. */
    showSticky?: boolean;
    /** Called after the sticky (pin) flag of a field was toggled. */
    onStickyChanged?: (index: number, sticky: boolean) => void;
    initialPreviewOrd?: number;
    compact?: boolean;
    disabled?: boolean;
    onStatus?: (message: string, tone?: "info" | "error" | "success") => void;
    className?: string;
    fieldTestIdPrefix?: string;
    tagInputTestId?: string;
}

type MenuName = "cards" | "gear" | "textColor" | "highlight" | "eraser" | "align";

interface FormatState {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    superscript: boolean;
    subscript: boolean;
    insertUnorderedList: boolean;
    insertOrderedList: boolean;
    justifyLeft: boolean;
    justifyCenter: boolean;
    justifyRight: boolean;
    justifyFull: boolean;
}

const EMPTY_FORMAT: FormatState = {
    bold: false,
    italic: false,
    underline: false,
    superscript: false,
    subscript: false,
    insertUnorderedList: false,
    insertOrderedList: false,
    justifyLeft: false,
    justifyCenter: false,
    justifyRight: false,
    justifyFull: false,
};

function queryState(command: string): boolean {
    try {
        return document.queryCommandState(command);
    } catch {
        return false;
    }
}

function placeCaretAtEnd(el: HTMLElement) {
    try {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
    } catch {
        /* ignore */
    }
}

function ToolButton({
    label,
    onClick,
    active,
    disabled,
    children,
    className,
    testId,
    ariaLabel,
    hasPopup,
    expanded,
}: {
    label: string;
    onClick?: (e: ReactMouseEvent<HTMLButtonElement>) => void;
    active?: boolean;
    disabled?: boolean;
    children: ReactNode;
    className?: string;
    testId?: string;
    ariaLabel?: string;
    hasPopup?: boolean;
    expanded?: boolean;
}) {
    return (
        <Tooltip content={label} placement="bottom" delay={500}>
            <button
                type="button"
                className={`ed-tool${active ? " is-active" : ""}${className ? " " + className : ""}`}
                aria-label={ariaLabel ?? label}
                aria-pressed={active}
                aria-haspopup={hasPopup ? "menu" : undefined}
                aria-expanded={expanded}
                disabled={disabled}
                data-testid={testId}
                onMouseDown={(e) => {
                    // Keep the selection in the contenteditable field.
                    e.preventDefault();
                }}
                onClick={onClick}
            >
                {children}
            </button>
        </Tooltip>
    );
}

export function NoteEditor({
    notetype,
    fields,
    onFieldsChange,
    tags,
    onTagsChange,
    focusRequest,
    onOpenFields,
    onPreview,
    onOpenCardTypes,
    showSticky = true,
    onStickyChanged,
    initialPreviewOrd = 0,
    compact = false,
    disabled = false,
    onStatus,
    className,
    fieldTestIdPrefix = "field",
    tagInputTestId = "add-tags",
}: NoteEditorProps) {
    const [collapsedFields, setCollapsedFields] = useState<Record<number, boolean>>({});
    const [htmlModes, setHtmlModes] = useState<Record<number, boolean>>({});
    const [sticky, setSticky] = useState<Record<number, boolean>>({});
    const [activeField, setActiveField] = useState<number | null>(0);
    const [previewOrd, setPreviewOrd] = useState(initialPreviewOrd);
    const [menu, setMenu] = useState<{ name: MenuName; anchor: HTMLElement } | null>(null);
    const [textColor, setTextColor] = useState("#0000ff");
    const [highlightColor, setHighlightColor] = useState("#0000ff");
    const [formatState, setFormatState] = useState<FormatState>(EMPTY_FORMAT);
    const [tagCollapsed, setTagCollapsed] = useState(false);
    const [tagInput, setTagInput] = useState("");
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [suggestionIndex, setSuggestionIndex] = useState(-1);
    const [options, setOptions] = useState({ shrinkImages: true, mathjax: true, closeHtmlTags: true });
    const [mediaBusy, setMediaBusy] = useState(false);
    const [recording, setRecording] = useState(false);
    const [recordBusy, setRecordBusy] = useState(false);

    const editablesRef = useRef(new Map<number, HTMLDivElement>());
    const textareasRef = useRef(new Map<number, HTMLTextAreaElement>());
    const savedRangeRef = useRef<Range | null>(null);
    const activeFieldRef = useRef<number | null>(activeField);
    const htmlModesRef = useRef(htmlModes);
    const tagsRef = useRef(tags);
    const tagInputRef = useRef<HTMLInputElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const completionSeqRef = useRef(0);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const chunksRef = useRef<Blob[]>([]);

    activeFieldRef.current = activeField;
    htmlModesRef.current = htmlModes;
    tagsRef.current = tags;

    const status = useCallback(
        (message: string, tone: "info" | "error" | "success" = "info") => {
            onStatus?.(message, tone);
        },
        [onStatus],
    );

    // Keep the selected preview ordinal valid when the note type changes.
    useEffect(() => {
        setPreviewOrd((prev) => {
            const count = notetype?.templates.length ?? 0;
            if (count === 0) return 0;
            return prev < count ? prev : 0;
        });
    }, [notetype?.id, notetype?.templates.length]);

    // Apply the note type's per-field defaults (默认折叠 / 默认使用 HTML 编辑器) whenever
    // the note type changes or its field config is updated (e.g. saved in the fields dialog).
    const notetypeId = notetype?.id ?? 0;
    const fieldCount = notetype?.fields.length ?? 0;
    const fieldDefaultsKey = (notetype?.fields ?? [])
        .map((field) => `${field.config.collapsed ? 1 : 0}${field.config.plainText ? 1 : 0}`)
        .join(",");
    useEffect(() => {
        savedRangeRef.current = null;
        setMenu(null);
        const collapsed: Record<number, boolean> = {};
        const html: Record<number, boolean> = {};
        (notetype?.fields ?? []).forEach((field, i) => {
            collapsed[i] = !!field.config.collapsed;
            html[i] = !!field.config.plainText;
        });
        setCollapsedFields(collapsed);
        setHtmlModes(html);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notetypeId, fieldDefaultsKey]);

    // Keep the sticky (pin) flags in sync with the notetype config.
    const stickyKey = (notetype?.fields ?? []).map((field) => (field.config.sticky ? 1 : 0)).join(",");
    useEffect(() => {
        const next: Record<number, boolean> = {};
        (notetype?.fields ?? []).forEach((field, i) => {
            next[i] = !!field.config.sticky;
        });
        setSticky(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notetypeId, stickyKey]);

    // Initialise contenteditable DOM from the controlled field values.
    useEffect(() => {
        for (const [idx, el] of editablesRef.current) {
            const value = fields[idx] ?? "";
            const display = fieldHtmlForDisplay(value);
            if (el.innerHTML !== display) el.innerHTML = display;
        }
    });

    // Focus handling for "focus first field" requests.
    useEffect(() => {
        if (!focusRequest) return;
        const idx = Math.max(0, Math.min(focusRequest.index, Math.max(0, fieldCount - 1)));
        setActiveField(idx);
        if (htmlModesRef.current[idx]) {
            const ta = textareasRef.current.get(idx);
            ta?.focus();
            ta?.setSelectionRange(ta.value.length, ta.value.length);
            return;
        }
        const el = editablesRef.current.get(idx);
        if (el) {
            el.focus({ preventScroll: true });
            placeCaretAtEnd(el);
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusRequest?.token]);

    const updateFormatState = useCallback((el: HTMLElement) => {
        const sel = window.getSelection();
        const state: FormatState = {
            bold: queryState("bold"),
            italic: queryState("italic"),
            underline: queryState("underline"),
            superscript: queryState("superscript"),
            subscript: queryState("subscript"),
            insertUnorderedList: queryState("insertUnorderedList"),
            insertOrderedList: queryState("insertOrderedList"),
            justifyLeft: queryState("justifyLeft"),
            justifyCenter: queryState("justifyCenter"),
            justifyRight: queryState("justifyRight"),
            justifyFull: queryState("justifyFull"),
        };
        setFormatState((prev) => {
            let same = true;
            for (const key of Object.keys(state) as Array<keyof FormatState>) {
                if (prev[key] !== state[key]) {
                    same = false;
                    break;
                }
            }
            return same ? prev : state;
        });
        if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        }
    }, []);

    useEffect(() => {
        const onSelectionChange = () => {
            const idx = activeFieldRef.current;
            if (idx == null) return;
            const el = editablesRef.current.get(idx);
            if (!el) return;
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            if (el.contains(range.commonAncestorContainer)) {
                savedRangeRef.current = range.cloneRange();
                updateFormatState(el);
            }
        };
        document.addEventListener("selectionchange", onSelectionChange);
        return () => document.removeEventListener("selectionchange", onSelectionChange);
    }, [updateFormatState]);

    const emitFields = useCallback(
        (idx: number, html: string) => {
            const next = [...fields];
            next[idx] = html;
            onFieldsChange(next);
        },
        [fields, onFieldsChange],
    );

    /** Read a contenteditable field back into stored (relative-media) HTML. */
    const emitEditable = useCallback(
        (idx: number, el: HTMLElement) => {
            emitFields(idx, fieldHtmlForStorage(el.innerHTML));
        },
        [emitFields],
    );

    const saveSelection = useCallback(() => {
        const idx = activeFieldRef.current;
        if (idx == null) return;
        const el = editablesRef.current.get(idx);
        if (!el) return;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        }
    }, []);

    const restoreSelection = useCallback((): { el: HTMLDivElement; idx: number } | null => {
        let idx = activeFieldRef.current;
        if (idx == null || idx < 0) idx = 0;
        if (htmlModesRef.current[idx]) return null;
        const el = editablesRef.current.get(idx);
        if (!el) return null;
        try {
            el.focus({ preventScroll: true });
        } catch {
            /* ignore */
        }
        const sel = window.getSelection();
        const range = savedRangeRef.current;
        if (sel && range && el.contains(range.commonAncestorContainer)) {
            sel.removeAllRanges();
            try {
                sel.addRange(range);
            } catch {
                /* ignore */
            }
        }
        return { el, idx };
    }, []);

    const runCommand = useCallback(
        (command: string, value?: string) => {
            if (disabled) return;
            const target = restoreSelection();
            if (!target) {
                status("请先在富文本字段中选中文字。", "info");
                return;
            }
            try {
                const needsCss = command === "foreColor" || command === "hiliteColor" || command === "backColor";
                document.execCommand("styleWithCSS", false, needsCss ? "true" : "false");
                let ok = document.execCommand(command, false, value);
                if (!ok && command === "hiliteColor") ok = document.execCommand("backColor", false, value);
                document.execCommand("styleWithCSS", false, "false");
            } catch {
                /* execCommand not supported for this command */
            }
            emitEditable(target.idx, target.el);
            updateFormatState(target.el);
        },
        [disabled, emitEditable, restoreSelection, status, updateFormatState],
    );

    const applyColor = useCallback(
        (kind: "text" | "highlight", value: string) => {
            if (kind === "text") {
                setTextColor(value);
                runCommand("foreColor", value);
            } else {
                setHighlightColor(value);
                runCommand("hiliteColor", value);
            }
        },
        [runCommand],
    );

    const openMenu = useCallback(
        (name: MenuName, e: ReactMouseEvent<HTMLButtonElement>) => {
            saveSelection();
            const anchor = e.currentTarget;
            setMenu((prev) => (prev && prev.name === name ? null : { name, anchor }));
        },
        [saveSelection],
    );

    const closeMenu = useCallback(() => setMenu(null), []);

    const toggleHtmlMode = (idx: number) => {
        setHtmlModes((prev) => ({ ...prev, [idx]: !prev[idx] }));
    };

    const toggleSticky = useCallback(
        async (idx: number) => {
            if (!notetype) return;
            const next = !sticky[idx];
            setSticky((prev) => ({ ...prev, [idx]: next }));
            onStickyChanged?.(idx, next);
            if (notetype.id <= 0) return;
            try {
                const fresh = await getNotetype(notetype.id);
                const field = fresh.fields[idx];
                if (field) {
                    field.config.sticky = next;
                    await updateNotetype(fresh);
                }
            } catch (err) {
                setSticky((prev) => ({ ...prev, [idx]: !next }));
                onStickyChanged?.(idx, !next);
                status("无法更新固定字段设置：" + errorMessage(err), "error");
            }
        },
        [notetype, sticky, onStickyChanged, status],
    );

    const insertIntoActiveField = useCallback(
        (html: string) => {
            let idx = activeFieldRef.current;
            if (idx == null || idx < 0 || idx >= fields.length) idx = 0;
            if (fields.length === 0) return;
            if (htmlModesRef.current[idx]) {
                const ta = textareasRef.current.get(idx);
                const value = fields[idx] ?? "";
                if (ta) {
                    const start = ta.selectionStart ?? value.length;
                    const end = ta.selectionEnd ?? value.length;
                    const nextValue = value.slice(0, start) + html + value.slice(end);
                    emitFields(idx, nextValue);
                    const pos = start + html.length;
                    window.setTimeout(() => {
                        ta.focus();
                        ta.setSelectionRange(pos, pos);
                    }, 0);
                } else {
                    emitFields(idx, value + html);
                }
                return;
            }
            const el = editablesRef.current.get(idx);
            if (!el) {
                emitFields(idx, (fields[idx] ?? "") + html);
                return;
            }
            el.focus({ preventScroll: true });
            try {
                const sel = window.getSelection();
                const range = savedRangeRef.current;
                if (sel && range && el.contains(range.commonAncestorContainer)) {
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
                const ok = document.execCommand("insertHTML", false, html);
                if (!ok) el.insertAdjacentHTML("beforeend", html);
            } catch {
                el.insertAdjacentHTML("beforeend", html);
            }
            emitEditable(idx, el);
            updateFormatState(el);
        },
        [emitEditable, fields, updateFormatState],
    );

    const applyLatex = useCallback(() => {
        if (disabled) return;
        const target = restoreSelection();
        if (!target) {
            status("请先在富文本字段中选中文字。", "info");
            return;
        }
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (range.collapsed) {
            document.execCommand("insertText", false, "[latex][/latex]");
            try {
                for (let i = 0; i < "[/latex]".length; i++) sel.modify("move", "backward", "character");
            } catch {
                /* ignore */
            }
        } else {
            const div = document.createElement("div");
            div.appendChild(range.cloneContents());
            document.execCommand("insertHTML", false, `[latex]${div.innerHTML}[/latex]`);
        }
        emitEditable(target.idx, target.el);
        updateFormatState(target.el);
    }, [disabled, emitEditable, restoreSelection, status, updateFormatState]);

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
                status("已添加媒体文件。", "success");
            } catch (err) {
                status(`无法添加媒体文件：${err instanceof Error ? err.message : String(err)}`, "error");
            } finally {
                setMediaBusy(false);
            }
        },
        [insertIntoActiveField, status],
    );

    /* ---- Audio recording (MediaRecorder -> MediaService.AddMediaFile) ---- */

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
            stopStreamTracks();
            try {
                const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
                if (blob.size === 0) {
                    setRecording(false);
                    status("未录制到音频。", "error");
                    return;
                }
                const type = blob.type || mimeType || "audio/webm";
                const ext = type.includes("ogg")
                    ? "ogg"
                    : type.includes("mp4")
                      ? "m4a"
                      : type.includes("mpeg")
                        ? "mp3"
                        : type.includes("wav")
                          ? "wav"
                          : "webm";
                const name = `anki-recording-${Date.now()}.${ext}`;
                const bytes = new Uint8Array(await blob.arrayBuffer());
                const stored = await addMediaFile(name, bytes);
                if (!stored) throw new Error("添加媒体文件失败");
                insertIntoActiveField(`[sound:${stored}]`);
                status("已插入录音。", "success");
            } catch (err) {
                status(`无法保存录音：${errorMessage(err)}`, "error");
            } finally {
                setRecording(false);
            }
        },
        [insertIntoActiveField, status, stopStreamTracks],
    );

    const stopRecording = useCallback(() => {
        const rec = recorderRef.current;
        if (rec && rec.state !== "inactive") {
            try {
                rec.stop();
            } catch {
                /* ignore */
            }
        }
    }, []);

    const startRecording = useCallback(async () => {
        if (recordBusy || recording || disabled) return;
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            status("无法录制音频：当前浏览器不支持录音功能。", "error");
            return;
        }
        setRecordBusy(true);
        setMenu(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const candidates = [
                "audio/webm;codecs=opus",
                "audio/webm",
                "audio/ogg;codecs=opus",
                "audio/ogg",
                "audio/mp4",
                "audio/mpeg",
            ];
            let mimeType = "";
            for (const candidate of candidates) {
                try {
                    if (MediaRecorder.isTypeSupported(candidate)) {
                        mimeType = candidate;
                        break;
                    }
                } catch {
                    /* ignore */
                }
            }
            const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
            chunksRef.current = [];
            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
            };
            recorder.onerror = () => {
                recorderRef.current = null;
                chunksRef.current = [];
                stopStreamTracks();
                setRecording(false);
                status("录音过程中发生错误。", "error");
            };
            recorder.onstop = () => {
                void finalizeRecording(recorder.mimeType || mimeType || "audio/webm");
            };
            recorderRef.current = recorder;
            recorder.start();
            setRecording(true);
            status("正在录音…再次点击麦克风按钮停止。", "info");
        } catch (err) {
            stopStreamTracks();
            const name =
                err && typeof err === "object" && "name" in err
                    ? String((err as { name?: unknown }).name)
                    : "";
            let message = `无法录制音频：${errorMessage(err)}`;
            if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
                message = "无法录音：麦克风权限被拒绝，请在浏览器地址栏允许访问麦克风后重试。";
            } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
                message = "无法录音：未找到可用的麦克风设备。";
            } else if (name === "NotReadableError" || name === "TrackStartError") {
                message = "无法录音：麦克风正被其它程序占用。";
            }
            status(message, "error");
        } finally {
            setRecordBusy(false);
        }
    }, [disabled, finalizeRecording, recordBusy, recording, status, stopStreamTracks]);

    const handleRecordAudio = useCallback(() => {
        if (recording) stopRecording();
        else void startRecording();
    }, [recording, startRecording, stopRecording]);

    // Stop recording if the editor becomes disabled, and release the microphone on unmount.
    useEffect(() => {
        if (disabled && recorderRef.current) stopRecording();
    }, [disabled, stopRecording]);

    useEffect(() => {
        return () => {
            const rec = recorderRef.current;
            if (rec) {
                rec.ondataavailable = null;
                rec.onstop = null;
                rec.onerror = null;
                try {
                    if (rec.state !== "inactive") rec.stop();
                } catch {
                    /* ignore */
                }
                recorderRef.current = null;
            }
            chunksRef.current = [];
            const stream = streamRef.current;
            if (stream) {
                try {
                    stream.getTracks().forEach((track) => track.stop());
                } catch {
                    /* ignore */
                }
            }
            streamRef.current = null;
        };
    }, []);

    /* ---- Tags ------------------------------------------------------------ */

    const commitTags = useCallback(
        (raw: string[]) => {
            let next = tagsRef.current;
            let changed = false;
            for (const part of raw) {
                const candidate = addTags(next, part);
                if (candidate.length !== next.length) changed = true;
                next = candidate;
            }
            if (changed) onTagsChange(next);
            setSuggestionIndex(-1);
        },
        [onTagsChange],
    );

    const commitTagInput = useCallback(
        (value?: string) => {
            const raw = (value ?? tagInput).trim();
            if (raw) commitTags([raw]);
            setTagInput("");
            setSuggestions([]);
        },
        [commitTags, tagInput],
    );

    const handleTagInputChange = (value: string) => {
        const parts = value.split(/[\s,，]+/);
        const trailing = /[\s,，]$/.test(value) ? "" : parts.pop() ?? "";
        const complete = parts.filter(Boolean);
        if (complete.length > 0) commitTags(complete);
        setTagInput(trailing);
        setSuggestionIndex(-1);
    };

    // Autocomplete via TagsService.CompleteTag (debounced, ignores failures).
    useEffect(() => {
        const query = tagInput.trim();
        if (!query) {
            setSuggestions([]);
            setSuggestionIndex(-1);
            return;
        }
        const seq = ++completionSeqRef.current;
        const timer = window.setTimeout(() => {
            void import("./data")
                .then((m) => m.completeTag(query, 10))
                .then((result) => {
                    if (completionSeqRef.current !== seq) return;
                    const filtered = result.filter((t) => !tagsRef.current.some((x) => x.toLowerCase() === t.toLowerCase()));
                    setSuggestions(filtered);
                    setSuggestionIndex(-1);
                })
                .catch(() => {
                    if (completionSeqRef.current === seq) setSuggestions([]);
                });
        }, 140);
        return () => window.clearTimeout(timer);
    }, [tagInput, tags]);

    const handleTagKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (suggestions.length > 0 && suggestionIndex >= 0 && suggestionIndex < suggestions.length) {
                commitTagInput(suggestions[suggestionIndex]);
            } else {
                commitTagInput();
            }
            return;
        }
        if (e.key === "ArrowDown" && suggestions.length > 0) {
            e.preventDefault();
            setSuggestionIndex((prev) => (prev + 1) % suggestions.length);
            return;
        }
        if (e.key === "ArrowUp" && suggestions.length > 0) {
            e.preventDefault();
            setSuggestionIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
            return;
        }
        if (e.key === "Tab" && suggestions.length > 0) {
            e.preventDefault();
            const idx = suggestionIndex >= 0 ? suggestionIndex : 0;
            commitTagInput(suggestions[idx]);
            return;
        }
        if (e.key === "Escape" && suggestions.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            setSuggestions([]);
            setSuggestionIndex(-1);
            return;
        }
        if (e.key === "Backspace" && tagInput === "" && tags.length > 0) {
            e.preventDefault();
            onTagsChange(removeTag(tags, tags[tags.length - 1]));
            return;
        }
    };

    /* ---- Render ---------------------------------------------------------- */

    const fieldsList = notetype?.fields ?? [];
    const templates: TemplateData[] = notetype?.templates ?? [];
    const cardsDisabled = !notetype || disabled;

    const alignItems: Array<{ key: string; label: string; icon: ReactNode; command: string; stateKey?: keyof FormatState }> = [
        { key: "left", label: "左对齐", icon: <JustifyLeftIcon size={14} />, command: "justifyLeft", stateKey: "justifyLeft" },
        { key: "center", label: "居中对齐", icon: <JustifyCenterIcon size={14} />, command: "justifyCenter", stateKey: "justifyCenter" },
        { key: "right", label: "右对齐", icon: <JustifyRightIcon size={14} />, command: "justifyRight", stateKey: "justifyRight" },
        { key: "justify", label: "两端对齐", icon: <JustifyFullIcon size={14} />, command: "justifyFull", stateKey: "justifyFull" },
        { key: "outdent", label: "减少缩进", icon: <OutdentIcon size={14} />, command: "outdent" },
        { key: "indent", label: "增加缩进", icon: <IndentIcon size={14} />, command: "indent" },
    ];

    return (
        <div className={`ed-editor${compact ? " ed-editor--compact" : ""}${className ? " " + className : ""}`}>
            <div className="ed-toolbar" role="toolbar" aria-label="编辑工具栏">
                <div className="ed-toolbar__group">
                    <Button
                        size="sm"
                        className="ed-toolbar__labeled"
                        onClick={onOpenFields}
                        disabled={!notetype || disabled}
                        title="自定义字段"
                        data-testid="toolbar-fields"
                    >
                        字段...
                    </Button>
                    <Button
                        size="sm"
                        className="ed-toolbar__labeled"
                        onClick={() => onOpenCardTypes?.()}
                        disabled={cardsDisabled || !onOpenCardTypes}
                        title="自定义卡片内容模板"
                        data-testid="toolbar-cards"
                    >
                        卡片...
                    </Button>
                    <ToolButton
                        label="选项"
                        onClick={(e) => openMenu("gear", e)}
                        disabled={cardsDisabled}
                        hasPopup
                        expanded={menu?.name === "gear"}
                        testId="toolbar-options"
                    >
                        <GearIcon size={16} />
                    </ToolButton>
                </div>

                <span className="ed-toolbar__sep" aria-hidden="true" />

                <div className="ed-toolbar__group ed-toolbar__group--tight ed-toolbar__group--segmented">
                    <ToolButton label="粗体 (Ctrl+B)" active={formatState.bold} disabled={disabled} onClick={() => runCommand("bold")} testId="toolbar-bold">
                        <BoldIcon size={14} />
                    </ToolButton>
                    <ToolButton label="斜体 (Ctrl+I)" active={formatState.italic} disabled={disabled} onClick={() => runCommand("italic")} testId="toolbar-italic">
                        <ItalicIcon size={14} />
                    </ToolButton>
                    <ToolButton label="下划线 (Ctrl+U)" active={formatState.underline} disabled={disabled} onClick={() => runCommand("underline")} testId="toolbar-underline">
                        <UnderlineIcon size={14} />
                    </ToolButton>
                </div>

                <div className="ed-toolbar__group ed-toolbar__group--tight ed-toolbar__group--segmented">
                    <ToolButton label="上标" active={formatState.superscript} disabled={disabled} onClick={() => runCommand("superscript")} testId="toolbar-superscript">
                        <SuperscriptIcon size={14} />
                    </ToolButton>
                    <ToolButton label="下标" active={formatState.subscript} disabled={disabled} onClick={() => runCommand("subscript")} testId="toolbar-subscript">
                        <SubscriptIcon size={14} />
                    </ToolButton>
                </div>

                <span className="ed-toolbar__break" aria-hidden="true" />

                <div className="ed-toolbar__group ed-toolbar__group--tight">
                    <span className="ed-split">
                        <ToolButton label="文字颜色" disabled={disabled} onClick={() => applyColor("text", textColor)} testId="toolbar-text-color">
                            <TextColorIcon size={16} color={textColor} />
                        </ToolButton>
                        <ToolButton
                            label="更改颜色"
                            disabled={disabled}
                            onClick={(e) => openMenu("textColor", e)}
                            hasPopup
                            expanded={menu?.name === "textColor"}
                            className="ed-tool--chevron"
                            ariaLabel="更改文字颜色"
                            testId="toolbar-text-color-menu"
                        >
                            <ChevronDownSmallIcon size={10} />
                        </ToolButton>
                    </span>
                    <span className="ed-split">
                        <ToolButton label="高亮文本" disabled={disabled} onClick={() => applyColor("highlight", highlightColor)} testId="toolbar-highlight">
                            <HighlightIcon size={16} color={highlightColor} />
                        </ToolButton>
                        <ToolButton
                            label="更改高亮颜色"
                            disabled={disabled}
                            onClick={(e) => openMenu("highlight", e)}
                            hasPopup
                            expanded={menu?.name === "highlight"}
                            className="ed-tool--chevron"
                            ariaLabel="更改高亮颜色"
                            testId="toolbar-highlight-menu"
                        >
                            <ChevronDownSmallIcon size={10} />
                        </ToolButton>
                    </span>
                </div>

                <div className="ed-toolbar__group ed-toolbar__group--tight">
                    <span className="ed-split">
                        <ToolButton label="清除格式" disabled={disabled} onClick={() => runCommand("removeFormat")} testId="toolbar-clear-format">
                            <EraserIcon size={16} />
                        </ToolButton>
                        <ToolButton
                            label="选择要清除的格式"
                            disabled={disabled}
                            onClick={(e) => openMenu("eraser", e)}
                            hasPopup
                            expanded={menu?.name === "eraser"}
                            className="ed-tool--chevron"
                            ariaLabel="选择要清除的格式"
                            testId="toolbar-clear-format-menu"
                        >
                            <ChevronDownSmallIcon size={10} />
                        </ToolButton>
                    </span>
                </div>

                <div className="ed-toolbar__group ed-toolbar__group--tight">
                    <ToolButton
                        label="无序列表"
                        active={formatState.insertUnorderedList}
                        disabled={disabled}
                        onClick={() => runCommand("insertUnorderedList")}
                        testId="toolbar-ul"
                    >
                        <UnorderedListIcon size={16} />
                    </ToolButton>
                    <ToolButton
                        label="有序列表"
                        active={formatState.insertOrderedList}
                        disabled={disabled}
                        onClick={() => runCommand("insertOrderedList")}
                        testId="toolbar-ol"
                    >
                        <OrderedListIcon size={16} />
                    </ToolButton>
                    <ToolButton
                        label="对齐"
                        disabled={disabled}
                        onClick={(e) => openMenu("align", e)}
                        hasPopup
                        expanded={menu?.name === "align"}
                        testId="toolbar-align"
                    >
                        <ListOptionsIcon size={16} />
                    </ToolButton>
                </div>

                <div className="ed-toolbar__group ed-toolbar__group--tight">
                    <ToolButton
                        label="附加图片/音频/视频"
                        disabled={disabled || mediaBusy}
                        onClick={() => fileInputRef.current?.click()}
                        testId="toolbar-attach"
                    >
                        <PaperclipIcon size={16} />
                    </ToolButton>
                    <ToolButton
                        label={recording ? "停止录音" : "录制音频"}
                        ariaLabel={recording ? "停止录音" : "录制音频"}
                        active={recording}
                        disabled={disabled || recordBusy}
                        onClick={handleRecordAudio}
                        className={recording ? "is-recording" : undefined}
                        testId="toolbar-record"
                    >
                        <MicIcon size={16} />
                    </ToolButton>
                    <ToolButton label="LaTeX" disabled={disabled} onClick={applyLatex} testId="toolbar-latex">
                        <LatexIcon size={16} />
                    </ToolButton>
                </div>
            </div>

            <input
                ref={fileInputRef}
                type="file"
                className="ed-hidden-file"
                multiple
                accept="image/*,audio/*,video/*"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                    const files = e.target.files;
                    void handleFilesPicked(files);
                    e.target.value = "";
                }}
            />

            <div className="ed-fields" data-testid="editor-fields">
                {!notetype ? (
                    <div className="ed-fields__empty">正在加载…</div>
                ) : fieldsList.length === 0 ? (
                    <div className="ed-fields__empty">没有可编辑的字段。</div>
                ) : (
                    fieldsList.map((field, idx) => {
                        const collapsed = !!collapsedFields[idx];
                        const htmlMode = !!htmlModes[idx];
                        const pinned = !!sticky[idx];
                        const value = fields[idx] ?? "";
                        const fontFamily = field.config.fontName || "Arial";
                        const fontSize = field.config.fontSize || 20;
                        const testId = `${fieldTestIdPrefix}-${idx}`;
                        return (
                            <div className={`ed-field${collapsed ? " is-collapsed" : ""}`} key={`${notetype.id}-${idx}`} data-field-index={idx}>
                                <div className="ed-field__header">
                                    <button
                                        type="button"
                                        className="ed-field__toggle"
                                        aria-expanded={!collapsed}
                                        onClick={() => setCollapsedFields((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                                        data-testid={`field-toggle-${idx}`}
                                    >
                                        <span className={`ed-chevron${collapsed ? " is-collapsed" : ""}`}>
                                            <ChevronDownSmallIcon size={12} />
                                        </span>
                                        <span className="ed-field__name">{field.name}</span>
                                    </button>
                                    <div className="ed-field__actions">
                                        {showSticky ? (
                                            <Tooltip content={pinned ? "取消固定" : "固定"} placement="bottom" delay={500}>
                                                <button
                                                    type="button"
                                                    className={`ed-field__action ed-field__action--sticky${pinned ? " is-active" : ""}`}
                                                    aria-label="固定/取消固定"
                                                    aria-pressed={pinned}
                                                    onClick={() => void toggleSticky(idx)}
                                                    data-testid={`field-sticky-${idx}`}
                                                >
                                                    <PinIcon size={14} filled={pinned} />
                                                </button>
                                            </Tooltip>
                                        ) : null}
                                        <Tooltip content={STR.toggleHtml} placement="bottom" delay={500}>
                                            <button
                                                type="button"
                                                className={`ed-field__action${htmlMode ? " is-active" : ""}`}
                                                aria-label={STR.toggleHtml}
                                                aria-pressed={htmlMode}
                                                onClick={() => toggleHtmlMode(idx)}
                                                data-testid={`field-html-${idx}`}
                                            >
                                                <HtmlIcon size={14} />
                                            </button>
                                        </Tooltip>
                                    </div>
                                </div>
                                {!collapsed ? (
                                    <div className="ed-field__box">
                                        {htmlMode ? (
                                            <textarea
                                                ref={(el) => {
                                                    if (el) textareasRef.current.set(idx, el);
                                                    else textareasRef.current.delete(idx);
                                                }}
                                                className="ed-field__html"
                                                value={value}
                                                placeholder={field.config.description || undefined}
                                                disabled={disabled}
                                                spellCheck={false}
                                                aria-label={`${field.name}（HTML）`}
                                                data-testid={`${testId}-html`}
                                                onChange={(e) => emitFields(idx, e.target.value)}
                                                onFocus={() => setActiveField(idx)}
                                            />
                                        ) : (
                                            <div
                                                ref={(el) => {
                                                    if (el) {
                                                        editablesRef.current.set(idx, el);
                                                        const current = fields[idx] ?? "";
                                                        const display = fieldHtmlForDisplay(current);
                                                        if (el.innerHTML !== display) el.innerHTML = display;
                                                    } else {
                                                        editablesRef.current.delete(idx);
                                                    }
                                                }}
                                                className="ed-field__rich"
                                                contentEditable={!disabled}
                                                suppressContentEditableWarning
                                                spellCheck={false}
                                                role="textbox"
                                                aria-multiline="true"
                                                aria-label={field.name}
                                                data-testid={testId}
                                                style={{ fontFamily, fontSize: `${fontSize}px`, direction: field.config.rtl ? "rtl" : "ltr" }}
                                                onFocus={() => setActiveField(idx)}
                                                onInput={(e) => {
                                                    const el = e.currentTarget;
                                                    setActiveField(idx);
                                                    emitEditable(idx, el);
                                                    updateFormatState(el);
                                                }}
                                                onKeyUp={() => {
                                                    const el = editablesRef.current.get(idx);
                                                    if (el) updateFormatState(el);
                                                }}
                                                onMouseUp={() => {
                                                    const el = editablesRef.current.get(idx);
                                                    if (el) updateFormatState(el);
                                                }}
                                            />
                                        )}
                                        {!htmlMode && field.config.description && isFieldEmpty(value) ? (
                                            <div
                                                className="ed-field__description"
                                                data-testid={`field-description-${idx}`}
                                                style={{
                                                    fontFamily,
                                                    fontSize: `${fontSize}px`,
                                                    direction: field.config.rtl ? "rtl" : "ltr",
                                                }}
                                            >
                                                {field.config.description}
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        );
                    })
                )}
            </div>

            <div className={`ed-tags${tagCollapsed ? " is-collapsed" : ""}`}>
                <div className="ed-tags__header">
                    <button
                        type="button"
                        className="ed-tags__toggle"
                        aria-expanded={!tagCollapsed}
                        onClick={() => setTagCollapsed((v) => !v)}
                        data-testid="tags-toggle"
                    >
                        <span className={`ed-chevron${tagCollapsed ? " is-collapsed" : ""}`}>
                            <ChevronDownSmallIcon size={12} />
                        </span>
                        <span className="ed-tags__label">{tags.length > 0 ? STR.tagCount(tags.length) : STR.tags}</span>
                    </button>
                </div>
                {!tagCollapsed ? (
                    <div className="ed-tags__wrapper">
                        <div
                            className="ed-tags__box"
                            onClick={(e) => {
                                if (e.target === e.currentTarget) tagInputRef.current?.focus();
                            }}
                        >
                            <TagIcon size={16} className="ed-tags__icon" />
                            <div className="ed-tags__chips">
                                {tags.map((tag) => (
                                    <span className="ed-tag" key={tag} data-testid={`tag-chip-${tag}`}>
                                        <span className="ed-tag__text">{tag}</span>
                                        <button
                                            type="button"
                                            className="ed-tag__remove"
                                            aria-label={`删除标签 ${tag}`}
                                            title="删除标签"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onTagsChange(removeTag(tags, tag));
                                            }}
                                        >
                                            <TrashIcon size={12} />
                                        </button>
                                    </span>
                                ))}
                                <input
                                    ref={tagInputRef}
                                    className="ed-tags__input"
                                    type="text"
                                    value={tagInput}
                                    disabled={disabled}
                                    aria-label="添加标签"
                                    aria-autocomplete="list"
                                    autoComplete="off"
                                    spellCheck={false}
                                    data-testid={tagInputTestId}
                                    onChange={(e) => handleTagInputChange(e.target.value)}
                                    onKeyDown={handleTagKeyDown}
                                    onBlur={() => {
                                        if (tagInput.trim()) commitTagInput();
                                        setSuggestions([]);
                                    }}
                                />
                            </div>
                        </div>
                        {suggestions.length > 0 ? (
                            <div className="ed-tag-suggest" role="listbox" aria-label="标签建议">
                                {suggestions.map((suggestion, i) => (
                                    <button
                                        key={suggestion}
                                        type="button"
                                        role="option"
                                        aria-selected={i === suggestionIndex}
                                        className={`ed-tag-suggest__item${i === suggestionIndex ? " is-active" : ""}`}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onMouseEnter={() => setSuggestionIndex(i)}
                                        onClick={() => commitTagInput(suggestion)}
                                    >
                                        {suggestion}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>

            {/* ---- Gear menu ------------------------------------------------- */}
            <EditorPopover
                open={menu?.name === "gear"}
                anchor={menu?.anchor ?? null}
                onClose={closeMenu}
                align="left"
                width={210}
                testId="gear-menu"
            >
                <div className="ed-menu" role="menu">
                    {(
                        [
                            ["shrinkImages", "缩小图像"],
                            ["mathjax", "MathJax 预览"],
                            ["closeHtmlTags", "自闭合 HTML 标签"],
                        ] as Array<[keyof typeof options, string]>
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={options[key]}
                            className="ed-menu__item"
                            data-testid={`gear-menu-${key}`}
                            onClick={() => setOptions((prev) => ({ ...prev, [key]: !prev[key] }))}
                        >
                            <span className="ed-menu__check">{options[key] ? "✓" : ""}</span>
                            <span>{label}</span>
                        </button>
                    ))}
                </div>
            </EditorPopover>

            {/* ---- Text color popover ---------------------------------------- */}
            <EditorPopover
                open={menu?.name === "textColor"}
                anchor={menu?.anchor ?? null}
                onClose={closeMenu}
                align="left"
                preserveFocus={false}
                width={188}
                testId="text-color-menu"
            >
                <ColorPalette
                    palette={TEXT_COLORS}
                    current={textColor}
                    onPick={(value) => {
                        applyColor("text", value);
                        setMenu(null);
                    }}
                    onCustom={(value) => setTextColor(value)}
                    onApplyCustom={(value) => {
                        applyColor("text", value);
                        setMenu(null);
                    }}
                />
            </EditorPopover>

            {/* ---- Highlight color popover ----------------------------------- */}
            <EditorPopover
                open={menu?.name === "highlight"}
                anchor={menu?.anchor ?? null}
                onClose={closeMenu}
                align="left"
                preserveFocus={false}
                width={188}
                testId="highlight-color-menu"
            >
                <ColorPalette
                    palette={HIGHLIGHT_COLORS}
                    current={highlightColor}
                    onPick={(value) => {
                        applyColor("highlight", value);
                        setMenu(null);
                    }}
                    onCustom={(value) => setHighlightColor(value)}
                    onApplyCustom={(value) => {
                        applyColor("highlight", value);
                        setMenu(null);
                    }}
                />
            </EditorPopover>

            {/* ---- Clear formatting popover ---------------------------------- */}
            <EditorPopover
                open={menu?.name === "eraser"}
                anchor={menu?.anchor ?? null}
                onClose={closeMenu}
                align="left"
                width={190}
                testId="eraser-menu"
            >
                <div className="ed-menu" role="menu">
                    <button
                        type="button"
                        role="menuitem"
                        className="ed-menu__item"
                        data-testid="eraser-menu-all"
                        onClick={() => {
                            setMenu(null);
                            runCommand("removeFormat");
                        }}
                    >
                        <span className="ed-menu__check" />
                        <span>清除格式</span>
                    </button>
                    <div className="ed-menu__separator" />
                    {(
                        [
                            ["bold", "粗体", "bold"],
                            ["italic", "斜体", "italic"],
                            ["underline", "下划线", "underline"],
                            ["superscript", "上标", "superscript"],
                            ["subscript", "下标", "subscript"],
                        ] as Array<[keyof FormatState, string, string]>
                    ).map(([key, label, command]) => (
                        <button
                            key={key}
                            type="button"
                            role="menuitem"
                            className="ed-menu__item"
                            onClick={() => {
                                setMenu(null);
                                if (formatState[key]) runCommand(command);
                            }}
                        >
                            <span className="ed-menu__check">{formatState[key] ? "✓" : ""}</span>
                            <span>{label}</span>
                        </button>
                    ))}
                </div>
            </EditorPopover>

            {/* ---- Alignment popover ----------------------------------------- */}
            <EditorPopover
                open={menu?.name === "align"}
                anchor={menu?.anchor ?? null}
                onClose={closeMenu}
                align="left"
                width={168}
                testId="align-menu"
            >
                <div className="ed-menu" role="menu">
                    {alignItems.map((item, i) => (
                        <span key={item.key}>
                            {i === 4 ? <div className="ed-menu__separator" /> : null}
                            <button
                                type="button"
                                role="menuitemradio"
                                aria-checked={item.stateKey ? formatState[item.stateKey] : false}
                                className={`ed-menu__item${item.stateKey && formatState[item.stateKey] ? " is-active" : ""}`}
                                data-testid={`align-menu-${item.key}`}
                                onClick={() => {
                                    setMenu(null);
                                    runCommand(item.command);
                                }}
                            >
                                <span className="ed-menu__icon">{item.icon}</span>
                                <span>{item.label}</span>
                            </button>
                        </span>
                    ))}
                </div>
            </EditorPopover>
        </div>
    );
}

/* ==========================================================================
 * Color palette popover content
 * ========================================================================== */

function ColorPalette({
    palette,
    current,
    onPick,
    onCustom,
    onApplyCustom,
}: {
    palette: Array<{ name: string; value: string }>;
    current: string;
    onPick: (value: string) => void;
    onCustom: (value: string) => void;
    onApplyCustom: (value: string) => void;
}) {
    return (
        <div className="ed-colorpicker">
            <div className="ed-colorpicker__grid">
                {palette.map((color) => (
                    <button
                        key={color.value}
                        type="button"
                        className={`ed-swatch${current.toLowerCase() === color.value.toLowerCase() ? " is-selected" : ""}`}
                        style={{ background: color.value }}
                        title={color.name}
                        aria-label={color.name}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onPick(color.value)}
                    />
                ))}
            </div>
            <div className="ed-colorpicker__custom">
                <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(current) ? current : "#0000ff"}
                    aria-label="自定义颜色"
                    onChange={(e) => onCustom(e.target.value)}
                />
                <span className="ed-colorpicker__value">{current}</span>
                <Button size="sm" onClick={() => onApplyCustom(current)}>
                    应用
                </Button>
            </div>
        </div>
    );
}
