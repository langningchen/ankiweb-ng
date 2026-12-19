import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Button, Checkbox, Dialog, Input, Radio, Select } from "@/ui";
import type { NotetypeData, StockNotetypeKind, TemplateConfigData, TemplateData } from "./data";
import {
    buildCardDocument,
    countCardsForTemplate,
    errorMessage,
    getOrCreateDeckIdByName,
    listDecks,
    renderUncommittedCard,
} from "./data";
import { ChoiceDialog, ConfirmDialog, EditorPopover, PromptDialog } from "./EditorPopover";
import {
    localRenderTemplate,
    makeNewTemplate,
    moveTemplateList,
    STOCK_NOTE_TYPES,
    STR,
    templateSummary,
} from "./helpers";
import { AddFieldDialog, SelectStockKindDialog } from "./choosers";
import { playMediaSound, preparePreviewHtml, previewSoundFromEvent, stopMediaSounds } from "./preview";
import { ChevronDownSmallIcon } from "./icons";

export type TemplatePane = "front" | "back" | "style";

export interface TemplatesEditorProps {
    notetype: NotetypeData;
    onChange: (next: NotetypeData) => void;
    /** Notes using this note type ("N 张使用此卡片模板的笔记将会受影响"). */
    useCount?: number;
    saving?: boolean;
    /** test id prefix (defaults to "ct"). */
    testIdPrefix?: string;
    initialTemplateOrd?: number;
    onSave: () => void;
    onCancel: () => void;
    /** Called after the confirm dialog / stock kind picker, with optional forced kind. */
    onRestoreDefault: (forceKind?: StockNotetypeKind) => void;
    onHelp?: () => void;
    onNotice?: (tone: "error" | "success" | "info", message: string) => void;
}

interface PreviewState {
    questionHtml: string;
    answerHtml: string;
    css: string;
    error: string | null;
    isEmpty: boolean;
}

const EMPTY_PREVIEW: PreviewState = { questionHtml: "", answerHtml: "", css: "", error: null, isEmpty: false };

type PromptState =
    | { kind: "rename"; title: string; label: string; value: string; error?: string | null }
    | { kind: "reposition"; title: string; label: string; value: string; error?: string | null }
    | { kind: "deck"; title: string; label: string; value: string; error?: string | null }
    | null;

function clampIndex(idx: number, count: number): number {
    if (count <= 0) return 0;
    return Math.min(Math.max(0, idx), count - 1);
}

function templateOrd(template: TemplateData, index: number): number {
    return template.origOrd != null ? template.origOrd : index;
}

/**
 * 卡片模板 (Card Types) editor content, mirroring aqt/clayout.py + forms:
 * top row 卡片模板：select + 选项▾; left "内容模板" group (正面/背面/样式 radios,
 * Search box, affect hint, code editor); right "预览" group (正面/背面 preview
 * radios + 选项▾, iframe); bottom row 帮助 | 添加字段 翻转 | 保存 取消.
 * Owned by CardTypesDialog (loads/saves the note type via UpdateNotetype).
 */
export function TemplatesEditor({
    notetype,
    onChange,
    useCount,
    saving = false,
    testIdPrefix = "ct",
    initialTemplateOrd = 0,
    onSave,
    onCancel,
    onRestoreDefault,
    onHelp,
    onNotice,
}: TemplatesEditorProps) {
    const isCloze = notetype.config.kind === "KIND_CLOZE";
    const templates = notetype.templates;
    const [templateIndex, setTemplateIndex] = useState(() => (isCloze ? 0 : clampIndex(initialTemplateOrd, templates.length)));
    const [pane, setPane] = useState<TemplatePane>("front");
    const [previewSide, setPreviewSide] = useState<"front" | "back">("front");
    const [preview, setPreview] = useState<PreviewState>(EMPTY_PREVIEW);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewNonce, setPreviewNonce] = useState(0);
    const [fillEmpty, setFillEmpty] = useState(true);
    const [nightMode, setNightMode] = useState(() => {
        try {
            return document.documentElement.dataset.theme === "dark";
        } catch {
            return false;
        }
    });
    const [mobileClass, setMobileClass] = useState(false);
    const [search, setSearch] = useState("");
    const [searchMiss, setSearchMiss] = useState(false);
    const [optionsAnchor, setOptionsAnchor] = useState<HTMLElement | null>(null);
    const [previewOptionsAnchor, setPreviewOptionsAnchor] = useState<HTMLElement | null>(null);
    const [prompt, setPrompt] = useState<PromptState>(null);
    const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
    const [deleteCount, setDeleteCount] = useState<number | null>(null);
    const [addFieldOpen, setAddFieldOpen] = useState(false);
    const [stockPickerOpen, setStockPickerOpen] = useState(false);
    const [restoreConfirm, setRestoreConfirm] = useState<{ forceKind?: StockNotetypeKind } | null>(null);
    const [infoMessage, setInfoMessage] = useState<string | null>(null);
    const [createConfirmCount, setCreateConfirmCount] = useState<number | null>(null);
    const [browserOpen, setBrowserOpen] = useState(false);
    const [browserDraft, setBrowserDraft] = useState({ qfmt: "", afmt: "", override: false, font: "Arial", size: 12 });
    const [cardCount, setCardCount] = useState<number | null>(null);
    const [decks, setDecks] = useState<Array<{ id: number; fullName: string }>>([]);
    const previewSeqRef = useRef(0);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const prevNotetypeIdRef = useRef(notetype.id);
    const mainRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ startX: number; startW: number } | null>(null);
    const [leftWidth, setLeftWidth] = useState(467);
    const [dragging, setDragging] = useState(false);

    const selectedIndex = isCloze ? 0 : clampIndex(templateIndex, templates.length);
    const template: TemplateData | undefined = templates[selectedIndex];

    const notify = useCallback(
        (tone: "error" | "success" | "info", message: string) => {
            onNotice?.(tone, message);
        },
        [onNotice],
    );

    useEffect(() => {
        if (prevNotetypeIdRef.current !== notetype.id) {
            prevNotetypeIdRef.current = notetype.id;
            setTemplateIndex(isCloze ? 0 : clampIndex(initialTemplateOrd, templates.length));
            setPane("front");
            setPreviewSide("front");
            setPrompt(null);
            setDeleteConfirm(null);
            setOptionsAnchor(null);
            setPreviewOptionsAnchor(null);
            setInfoMessage(null);
            setBrowserOpen(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notetype.id]);

    useEffect(() => {
        setTemplateIndex((prev) => (prev > templates.length - 1 ? Math.max(0, templates.length - 1) : prev));
    }, [templates.length]);

    /* ---- Draft mutation helpers ----------------------------------------- */

    const updateTemplate = (idx: number, patch: Partial<Omit<TemplateData, "config">> & { config?: Partial<TemplateConfigData> }) => {
        const nextTemplates = templates.map((item, i) => {
            if (i !== idx) return item;
            return {
                ...item,
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                config: patch.config ? { ...item.config, ...patch.config } : item.config,
            };
        });
        onChange({ ...notetype, templates: nextTemplates });
    };

    const setTemplateConfig = (patch: Partial<TemplateConfigData>) => {
        if (!template) return;
        updateTemplate(selectedIndex, { config: patch });
    };

    /* ---- Pane / preview side coupling (clayout.on_editor_toggled) -------- */

    const selectPane = (next: TemplatePane) => {
        setPane(next);
        setSearchMiss(false);
        if (next === "front") setPreviewSide("front");
        else if (next === "back") setPreviewSide("back");
    };

    /* ---- Search in the code editor (clayout.on_search_changed) ----------- */

    const runSearch = (query: string) => {
        const el = textareaRef.current;
        const text = pane === "front" ? template?.config.qFormat ?? "" : pane === "back" ? template?.config.aFormat ?? "" : notetype.config.css;
        if (!el || !query) {
            setSearchMiss(false);
            return;
        }
        const haystack = text.toLowerCase();
        const needle = query.toLowerCase();
        let from = el.selectionEnd ?? 0;
        let at = haystack.indexOf(needle, from);
        if (at < 0) at = haystack.indexOf(needle, 0);
        if (at < 0) {
            setSearchMiss(true);
            return;
        }
        setSearchMiss(false);
        el.focus();
        el.setSelectionRange(at, at + query.length);
        const before = text.slice(0, at).split("\n").length - 1;
        const lineHeight = 19;
        el.scrollTop = Math.max(0, before * lineHeight - el.clientHeight / 2);
    };

    /* ---- Card counts / decks / preview ----------------------------------- */

    const templatesLength = templates.length;
    const notetypeMtime = notetype.mtimeSecs;
    useEffect(() => {
        let alive = true;
        if (notetype.id <= 0 || !notetype.name) {
            setCardCount(null);
            return;
        }
        const ord = template ? templateOrd(template, selectedIndex) : selectedIndex;
        const timer = window.setTimeout(() => {
            void countCardsForTemplate(notetype.name, ord)
                .then((count) => {
                    if (alive) setCardCount(count);
                })
                .catch(() => {
                    if (alive) setCardCount(null);
                });
        }, 180);
        return () => {
            alive = false;
            window.clearTimeout(timer);
        };
    }, [notetype.id, notetype.name, notetypeMtime, templatesLength, selectedIndex, previewNonce, template]);

    const fieldNamesKey = notetype.fields.map((f) => f.name).join("\u0000");
    const templateKey = template ? `${selectedIndex}|${template.config.qFormat}|${template.config.aFormat}` : "";

    useEffect(() => {
        if (!template) {
            setPreview({ ...EMPTY_PREVIEW, css: notetype.config.css || "" });
            return;
        }
        const seq = ++previewSeqRef.current;
        setPreviewLoading(true);
        const timer = window.setTimeout(() => {
            void (async () => {
                try {
                    let questionHtml = "";
                    let answerHtml = "";
                    let css = notetype.config.css || "";
                    let isEmpty = false;
                    if (notetype.id > 0) {
                        const note = {
                            id: 0,
                            guid: "",
                            notetypeId: notetype.id,
                            mtimeSecs: 0,
                            usn: 0,
                            tags: [],
                            fields: notetype.fields.map(() => ""),
                        };
                        const res = await renderUncommittedCard(note, selectedIndex, template, fillEmpty);
                        questionHtml = res.questionHtml;
                        answerHtml = res.answerHtml;
                        isEmpty = res.isEmpty;
                        if (!css && res.css) css = res.css;
                    } else {
                        const local = localRenderTemplate(
                            notetype.fields.map((f) => f.name),
                            notetype.fields.map(() => ""),
                            template,
                            template.config.aFormat,
                            fillEmpty,
                        );
                        questionHtml = local.questionHtml;
                        answerHtml = local.answerHtml;
                        isEmpty = fillEmpty ? false : questionHtml.trim() === "" && answerHtml.trim() === "";
                    }
                    if (seq !== previewSeqRef.current) return;
                    setPreview({ questionHtml, answerHtml, css, error: null, isEmpty });
                } catch (err) {
                    if (seq !== previewSeqRef.current) return;
                    setPreview({
                        questionHtml: "",
                        answerHtml: "",
                        css: notetype.config.css || "",
                        error: errorMessage(err),
                        isEmpty: false,
                    });
                } finally {
                    if (seq === previewSeqRef.current) setPreviewLoading(false);
                }
            })();
        }, 220);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notetype, selectedIndex, templateKey, fieldNamesKey, fillEmpty, previewNonce]);

    const sideHtml = previewSide === "front" ? preview.questionHtml : preview.answerHtml;
    const previewDoc = useMemo(
        () =>
            buildCardDocument(preparePreviewHtml(sideHtml), {
                css: preview.css,
                ord: selectedIndex,
                side: previewSide === "front" ? "question" : "answer",
                nightMode,
                mobile: mobileClass,
            }),
        [sideHtml, preview.css, selectedIndex, previewSide, nightMode, mobileClass],
    );

    // Replay sounds: clicks on replay icons inside the sandboxed preview iframe
    // are forwarded via postMessage and played by this (parent) window.
    useEffect(() => {
        const onMessage = (ev: MessageEvent) => {
            const name = previewSoundFromEvent(ev);
            if (name) playMediaSound(name);
        };
        window.addEventListener("message", onMessage);
        return () => {
            window.removeEventListener("message", onMessage);
            stopMediaSounds();
        };
    }, []);

    /* ---- Splitter between the template editor and preview --------------- */

    const clampLeftWidth = useCallback((value: number) => {
        const mainWidth = mainRef.current?.clientWidth ?? 925;
        const min = 240;
        const max = Math.max(min, mainWidth - 36 - 260);
        return Math.round(Math.min(Math.max(value, min), max));
    }, []);

    const onSplitterDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.preventDefault();
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
            /* ignore */
        }
        dragRef.current = { startX: e.clientX, startW: leftWidth };
        setDragging(true);
    };

    const onSplitterMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        setLeftWidth(clampLeftWidth(drag.startW + (e.clientX - drag.startX)));
    };

    const endSplitterDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!dragRef.current) return;
        dragRef.current = null;
        setDragging(false);
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
            /* ignore */
        }
    };

    const onSplitterKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        let next: number | null = null;
        if (e.key === "ArrowLeft") next = leftWidth - 16;
        else if (e.key === "ArrowRight") next = leftWidth + 16;
        else if (e.key === "Home") next = 240;
        else if (e.key === "End") next = Number.MAX_SAFE_INTEGER;
        if (next == null) return;
        e.preventDefault();
        setLeftWidth(clampLeftWidth(next));
    };

    /* ---- Template operations (clayout.py) -------------------------------- */

    const closeOptionsMenu = useCallback(() => setOptionsAnchor(null), []);

    const newCardName = () => {
        let n = templates.length + 1;
        while (templates.some((t) => t.name === `卡片 ${n}`)) n += 1;
        return `卡片 ${n}`;
    };

    const addCardInner = () => {
        if (!template) return;
        const created = makeNewTemplate(newCardName(), template.config.qFormat, template.config.aFormat);
        const next = [...templates, created];
        onChange({ ...notetype, templates: next });
        setTemplateIndex(next.length - 1);
        setPane("front");
        setPreviewSide("front");
    };

    const requestAddCard = () => {
        setOptionsAnchor(null);
        if (isCloze) return;
        if (useCount && useCount > 0) {
            setCreateConfirmCount(useCount);
            return;
        }
        addCardInner();
    };

    const confirmCreateCards = () => {
        setCreateConfirmCount(null);
        addCardInner();
    };

    const requestRemove = async () => {
        setOptionsAnchor(null);
        if (isCloze || !template) return;
        if (templates.length < 2) {
            setInfoMessage(STR.atLeastOneTemplateMsg);
            return;
        }
        setDeleteCount(null);
        setDeleteConfirm(selectedIndex);
        try {
            const ord = templateOrd(template, selectedIndex);
            const count = await countCardsForTemplate(notetype.name, ord);
            setDeleteCount(count);
        } catch {
            setDeleteCount(0);
        }
    };

    const confirmDeleteTemplate = () => {
        if (deleteConfirm == null) return;
        const idx = deleteConfirm;
        setDeleteConfirm(null);
        if (templates.length < 2) {
            setInfoMessage(STR.atLeastOneTemplateMsg);
            return;
        }
        const next = templates.filter((_, i) => i !== idx);
        onChange({ ...notetype, templates: next });
        setTemplateIndex(Math.max(0, Math.min(idx, next.length - 1)));
        setPreviewNonce((v) => v + 1);
    };

    const openRenamePrompt = () => {
        setOptionsAnchor(null);
        if (isCloze || !template) return;
        setPrompt({ kind: "rename", title: STR.templateRenameLabel.replace(/：$/, ""), label: STR.templateRenameLabel, value: template.name, error: null });
    };

    const openRepositionPrompt = () => {
        setOptionsAnchor(null);
        if (isCloze || !template) return;
        setPrompt({
            kind: "reposition",
            title: STR.cardTypeReposition.replace(/…$/, ""),
            label: STR.flipPromptPosition(templates.length),
            value: String(selectedIndex + 1),
            error: null,
        });
    };

    const openDeckPrompt = () => {
        setOptionsAnchor(null);
        if (isCloze || !template) return;
        const currentDeckId = template.config.targetDeckId || 0;
        const currentName = decks.find((d) => d.id === currentDeckId)?.fullName ?? "";
        void listDecks()
            .then((list) => {
                setDecks(list.map((d) => ({ id: d.id, fullName: d.fullName })));
                const freshName = list.find((d) => d.id === currentDeckId)?.fullName ?? currentName;
                setPrompt({
                    kind: "deck",
                    title: STR.cardTypeDeckOverride.replace(/…$/, ""),
                    label: STR.enterDeckToPlaceNew(template.name),
                    value: freshName,
                    error: null,
                });
            })
            .catch(() => {
                setPrompt({
                    kind: "deck",
                    title: STR.cardTypeDeckOverride.replace(/…$/, ""),
                    label: STR.enterDeckToPlaceNew(template.name),
                    value: currentName,
                    error: null,
                });
            });
    };

    const openBrowserAppearance = () => {
        setOptionsAnchor(null);
        if (!template) return;
        setBrowserDraft({
            qfmt: template.config.qFormatBrowser || "",
            afmt: template.config.aFormatBrowser || "",
            override: Boolean(template.config.browserFontName),
            font: template.config.browserFontName || "Arial",
            size: template.config.browserFontSize || 12,
        });
        setBrowserOpen(true);
    };

    const saveBrowserAppearance = () => {
        if (!template) return;
        const patch: Partial<TemplateConfigData> = {
            qFormatBrowser: browserDraft.qfmt.trim(),
            aFormatBrowser: browserDraft.afmt.trim(),
        };
        if (browserDraft.override) {
            patch.browserFontName = browserDraft.font;
            patch.browserFontSize = Math.max(1, Math.round(browserDraft.size) || 12);
        } else {
            patch.browserFontName = "";
            patch.browserFontSize = 0;
        }
        setTemplateConfig(patch);
        setBrowserOpen(false);
    };

    const openRestore = () => {
        setOptionsAnchor(null);
        if (!notetype.config.originalStockKind) {
            setStockPickerOpen(true);
            return;
        }
        setRestoreConfirm({});
    };

    const chooseStockKind = (kind: StockNotetypeKind) => {
        setStockPickerOpen(false);
        setRestoreConfirm({ forceKind: kind });
    };

    const confirmRestore = () => {
        const forceKind = restoreConfirm?.forceKind;
        setRestoreConfirm(null);
        onRestoreDefault(forceKind);
    };

    const copyInfo = async () => {
        setOptionsAnchor(null);
        if (!template) return;
        const sanitize = (md: string) => md.replace(/```/g, "\\`\\`\\`");
        const markdown =
            "## Front Template\n" +
            "```html\n" +
            sanitize(template.config.qFormat) +
            "\n```\n" +
            "## Back Template\n" +
            "```html\n" +
            sanitize(template.config.aFormat) +
            "\n```\n" +
            "## Styling\n" +
            "```css\n" +
            sanitize(notetype.config.css) +
            "\n```\n";
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(markdown);
            } else {
                const ta = document.createElement("textarea");
                ta.value = markdown;
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                ta.remove();
            }
            notify("info", STR.copiedToClipboard);
        } catch (err) {
            notify("error", errorMessage(err));
        }
    };

    const flipQA = () => {
        if (!template || isCloze) return;
        const afmt = template.config.aFormat;
        const marker = "<hr id=answer>";
        const at = afmt.indexOf(marker);
        if (at < 0 || at === 0 || at + marker.length >= afmt.length) {
            setInfoMessage(STR.flipNoSeparator);
            return;
        }
        const newQ = afmt.slice(at + marker.length).trim();
        const newA = "{{FrontSide}}\n\n<hr id=answer>\n\n" + template.config.qFormat;
        updateTemplate(selectedIndex, { config: { qFormat: newQ, aFormat: newA } });
        setPreviewNonce((v) => v + 1);
    };

    const insertField = (field: string, font: string, size: number) => {
        setAddFieldOpen(false);
        if (!template || pane === "style") return;
        const snippet = `\n<div style='font-family: "${font}"; font-size: ${size}px;'>{{{${field}}}}</div>\n`;
        if (pane === "front") {
            setTemplateConfig({ qFormat: template.config.qFormat + snippet });
        } else {
            setTemplateConfig({ aFormat: template.config.aFormat + snippet });
        }
        setPreviewNonce((v) => v + 1);
    };

    const handlePromptConfirm = async (value: string) => {
        if (!prompt) return;
        if (prompt.kind === "rename") {
            if (!template) {
                setPrompt(null);
                return;
            }
            const name = value.replace(/"/g, "").trim();
            setPrompt(null);
            if (name) updateTemplate(selectedIndex, { name });
            return;
        }
        if (prompt.kind === "reposition") {
            const pos = Number(value.trim());
            setPrompt(null);
            if (!Number.isInteger(pos) || pos < 1 || pos > templates.length) return;
            const to = pos - 1;
            if (to === selectedIndex) return;
            const next = moveTemplateList(templates, selectedIndex, to);
            onChange({ ...notetype, templates: next });
            setTemplateIndex(to);
            setPreviewNonce((v) => v + 1);
            return;
        }
        // deck override
        const raw = value.trim();
        setPrompt(null);
        if (!template) return;
        if (!raw) {
            setTemplateConfig({ targetDeckId: 0 });
            return;
        }
        try {
            const existing = decks.find((d) => d.fullName.toLowerCase() === raw.toLowerCase());
            const did = existing ? existing.id : await getOrCreateDeckIdByName(raw);
            if (did > 0) {
                setTemplateConfig({ targetDeckId: did });
            } else {
                notify("error", "无法找到或创建牌组。");
            }
        } catch (err) {
            notify("error", errorMessage(err));
        }
    };

    /* ---- Render ------------------------------------------------------------ */

    const templateOptions = templates.map((item, i) => ({ value: String(i), label: templateSummary(i, item) }));
    const promptInputTestId =
        prompt?.kind === "rename"
            ? `${testIdPrefix}-template-rename-input`
            : prompt?.kind === "reposition"
              ? `${testIdPrefix}-template-reposition-input`
              : `${testIdPrefix}-deck-input`;

    const deleteMessage =
        deleteConfirm != null && templates[deleteConfirm]
            ? `确定删除「${templates[deleteConfirm].name}」卡片模板及从属于它的 ${deleteCount ?? 0} 张卡片吗？`
            : "";

    const currentDeckId = template?.config.targetDeckId || 0;

    return (
        <div className="ed-ct-layout" data-testid={`${testIdPrefix}-templates-editor`}>
            {/* ---- Top row: 卡片模板： select + 选项▾ ---------------------- */}
            <div className="ed-ct-top">
                <span className="ed-ct-top__label">{STR.cardTypeLabel}</span>
                <Select
                    className="ed-ct-top__select"
                    selectSize="sm"
                    value={String(selectedIndex)}
                    options={templateOptions}
                    disabled={isCloze || templates.length === 0 || saving}
                    aria-label={STR.cardTemplate}
                    data-testid={`${testIdPrefix}-template-select`}
                    onChange={(e) => {
                        setTemplateIndex(Number(e.target.value));
                        setPreviewNonce((v) => v + 1);
                    }}
                />
                <Button
                    size="sm"
                    className="ed-ct-top__options"
                    onClick={(e) => {
                        const anchor = e.currentTarget;
                        setPreviewOptionsAnchor(null);
                        setOptionsAnchor((prev) => (prev ? null : anchor));
                    }}
                    iconRight={<ChevronDownSmallIcon size={10} />}
                    aria-haspopup="menu"
                    aria-expanded={!!optionsAnchor}
                    disabled={saving}
                    data-testid={`${testIdPrefix}-options`}
                >
                    {STR.options}
                </Button>
            </div>

            {/* ---- Main split: 内容模板 / 预览 --------------------------- */}
            <div
                className="ed-ct-main"
                ref={mainRef}
                style={{ "--ct-left": `${leftWidth}px` } as CSSProperties}
                data-testid={`${testIdPrefix}-main`}
            >
                <div className="ed-ct-group ed-ct-group--editor" data-testid={`${testIdPrefix}-template-box`}>
                    <div className="ed-ct-group__title">{STR.templateBox}</div>
                    <div className="ed-ct-radios" role="radiogroup" aria-label={STR.templateBox}>
                        <Radio
                            name={`${testIdPrefix}-pane`}
                            label={STR.paneFront}
                            checked={pane === "front"}
                            disabled={saving}
                            onChange={() => selectPane("front")}
                            data-testid={`${testIdPrefix}-pane-front`}
                        />
                        <Radio
                            name={`${testIdPrefix}-pane`}
                            label={STR.paneBack}
                            checked={pane === "back"}
                            disabled={saving}
                            onChange={() => selectPane("back")}
                            data-testid={`${testIdPrefix}-pane-back`}
                        />
                        <Radio
                            name={`${testIdPrefix}-pane`}
                            label={STR.paneStyle}
                            checked={pane === "style"}
                            disabled={saving}
                            onChange={() => selectPane("style")}
                            data-testid={`${testIdPrefix}-pane-style`}
                        />
                    </div>
                    <div className="ed-ct-search">
                        <Input
                            inputSize="sm"
                            value={search}
                            placeholder={STR.searchPlaceholder}
                            aria-label={STR.searchPlaceholder}
                            title={searchMiss ? STR.noMatches : undefined}
                            data-testid={`${testIdPrefix}-search`}
                            onChange={(e) => {
                                setSearch(e.target.value);
                                runSearch(e.target.value);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    runSearch(search);
                                }
                            }}
                        />
                        {searchMiss ? (
                            <span className="ed-ct-search__miss" data-testid={`${testIdPrefix}-search-miss`}>
                                {STR.noMatches}
                            </span>
                        ) : null}
                    </div>
                    {useCount != null ? (
                        <div className="ed-ct-affect" data-testid={`${testIdPrefix}-affect-hint`}>
                            {STR.affectNotes(useCount)}
                        </div>
                    ) : null}
                    {pane === "style" ? (
                        <textarea
                            ref={textareaRef}
                            className="ed-ct-code"
                            value={notetype.config.css}
                            spellCheck={false}
                            disabled={saving}
                            aria-label={STR.paneStyle}
                            data-testid={`${testIdPrefix}-css`}
                            onChange={(e) => onChange({ ...notetype, config: { ...notetype.config, css: e.target.value } })}
                        />
                    ) : pane === "front" ? (
                        <textarea
                            ref={textareaRef}
                            className="ed-ct-code"
                            value={template?.config.qFormat ?? ""}
                            spellCheck={false}
                            disabled={saving}
                            aria-label={STR.paneFront}
                            data-testid={`${testIdPrefix}-qfmt`}
                            onChange={(e) => setTemplateConfig({ qFormat: e.target.value })}
                        />
                    ) : (
                        <textarea
                            ref={textareaRef}
                            className="ed-ct-code"
                            value={template?.config.aFormat ?? ""}
                            spellCheck={false}
                            disabled={saving}
                            aria-label={STR.paneBack}
                            data-testid={`${testIdPrefix}-afmt`}
                            onChange={(e) => setTemplateConfig({ aFormat: e.target.value })}
                        />
                    )}
                </div>

                <div
                    className={`ed-ct-splitter${dragging ? " is-dragging" : ""}`}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={STR.splitterLabel}
                    aria-valuenow={Math.round(leftWidth)}
                    aria-valuemin={240}
                    tabIndex={0}
                    data-testid={`${testIdPrefix}-splitter`}
                    onPointerDown={onSplitterDown}
                    onPointerMove={onSplitterMove}
                    onPointerUp={endSplitterDrag}
                    onPointerCancel={endSplitterDrag}
                    onDoubleClick={() => setLeftWidth(467)}
                    onKeyDown={onSplitterKey}
                />

                <div className="ed-ct-group ed-ct-group--preview" data-testid={`${testIdPrefix}-preview-box`}>
                    <div className="ed-ct-group__title">{STR.previewBox}</div>
                    <div className="ed-ct-previewhead">
                        <div className="ed-ct-radios" role="radiogroup" aria-label={STR.previewBox}>
                            <Radio
                                name={`${testIdPrefix}-preview-side`}
                                label={STR.frontPreview}
                                checked={previewSide === "front"}
                                onChange={() => setPreviewSide("front")}
                                data-testid={`${testIdPrefix}-preview-front-tab`}
                            />
                            <Radio
                                name={`${testIdPrefix}-preview-side`}
                                label={STR.backPreview}
                                checked={previewSide === "back"}
                                onChange={() => setPreviewSide("back")}
                                data-testid={`${testIdPrefix}-preview-back-tab`}
                            />
                        </div>
                        <Button
                            size="sm"
                            className="ed-ct-previewhead__options"
                            onClick={(e) => {
                                const anchor = e.currentTarget;
                                setOptionsAnchor(null);
                                setPreviewOptionsAnchor((prev) => (prev ? null : anchor));
                            }}
                            iconRight={<ChevronDownSmallIcon size={10} />}
                            aria-haspopup="menu"
                            aria-expanded={!!previewOptionsAnchor}
                            data-testid={`${testIdPrefix}-preview-options`}
                        >
                            {STR.previewSettings}
                        </Button>
                    </div>
                    {preview.error ? (
                        <div className="ed-banner ed-banner--error" role="alert" data-testid={`${testIdPrefix}-preview-error`}>
                            {preview.error}
                        </div>
                    ) : null}
                    <div className="ed-ct-preview__frame-wrap">
                        {previewLoading ? <div className="ed-ct-preview__loading">正在渲染…</div> : null}
                        <iframe
                            title={previewSide === "front" ? STR.frontPreview : STR.backPreview}
                            className="ed-ct-preview__frame"
                            sandbox="allow-scripts allow-same-origin"
                            srcDoc={previewDoc}
                            data-testid={`${testIdPrefix}-preview-frame`}
                        />
                    </div>
                </div>
            </div>

            {/* ---- Bottom buttons --------------------------------------- */}
            <div className="ed-ct-buttons">
                <Button size="sm" onClick={onHelp} data-testid={`${testIdPrefix}-help`}>
                    {STR.help}
                </Button>
                <span className="ed-ct-buttons__spacer" />
                {pane !== "style" ? (
                    <Button size="sm" onClick={() => setAddFieldOpen(true)} disabled={saving || !template} data-testid={`${testIdPrefix}-add-field`}>
                        {STR.fieldAdd}
                    </Button>
                ) : null}
                {!isCloze ? (
                    <Button size="sm" onClick={flipQA} disabled={saving || !template} data-testid={`${testIdPrefix}-flip`}>
                        {STR.flip}
                    </Button>
                ) : null}
                <span className="ed-ct-buttons__spacer" />
                <Button size="sm" variant="primary" onClick={onSave} disabled={saving} data-testid={`${testIdPrefix}-save`}>
                    {saving ? "保存中…" : STR.save}
                </Button>
                <Button size="sm" onClick={onCancel} disabled={saving} data-testid={`${testIdPrefix}-cancel`}>
                    {STR.cancel}
                </Button>
            </div>

            {/* ---- Options menu (top 选项▾) ------------------------------- */}
            <EditorPopover
                open={!!optionsAnchor}
                anchor={optionsAnchor}
                onClose={closeOptionsMenu}
                align="right"
                width={236}
                testId={`${testIdPrefix}-template-options-menu`}
            >
                <div className="ed-menu" role="menu">
                    <button type="button" role="menuitem" className="ed-menu__item" onClick={openRestore} data-testid={`${testIdPrefix}-menu-restore`}>
                        <span className="ed-menu__check" />
                        <span>{STR.restoreDefaultEllipsis}</span>
                    </button>
                    {!isCloze ? (
                        <>
                            <button type="button" role="menuitem" className="ed-menu__item" onClick={requestAddCard} data-testid={`${testIdPrefix}-menu-add`}>
                                <span className="ed-menu__check" />
                                <span>{STR.cardTypeAdd}</span>
                            </button>
                            <button type="button" role="menuitem" className="ed-menu__item" onClick={() => void requestRemove()} data-testid={`${testIdPrefix}-menu-delete`}>
                                <span className="ed-menu__check" />
                                <span>{STR.cardTypeRemove}</span>
                            </button>
                            <button type="button" role="menuitem" className="ed-menu__item" onClick={openRenamePrompt} data-testid={`${testIdPrefix}-menu-rename`}>
                                <span className="ed-menu__check" />
                                <span>{STR.cardTypeRename}</span>
                            </button>
                            <button type="button" role="menuitem" className="ed-menu__item" onClick={openRepositionPrompt} data-testid={`${testIdPrefix}-menu-reposition`}>
                                <span className="ed-menu__check" />
                                <span>{STR.cardTypeReposition}</span>
                            </button>
                            <div className="ed-menu__separator" />
                            <button
                                type="button"
                                role="menuitem"
                                className="ed-menu__item"
                                onClick={() => {
                                    void openDeckPrompt();
                                }}
                                data-testid={`${testIdPrefix}-menu-deck`}
                            >
                                <span className="ed-menu__check" />
                                <span>
                                    {STR.cardTypeDeckOverride}
                                    {currentDeckId ? STR.cardTypeDeckOn : STR.cardTypeDeckOff}
                                </span>
                            </button>
                        </>
                    ) : null}
                    <button type="button" role="menuitem" className="ed-menu__item" onClick={() => void copyInfo()} data-testid={`${testIdPrefix}-menu-copy`}>
                        <span className="ed-menu__check" />
                        <span>{STR.cardTypeCopyInfo}</span>
                    </button>
                    <button type="button" role="menuitem" className="ed-menu__item" onClick={openBrowserAppearance} data-testid={`${testIdPrefix}-menu-browser`}>
                        <span className="ed-menu__check" />
                        <span>{STR.cardTypeBrowserAppearance}</span>
                    </button>
                </div>
            </EditorPopover>

            {/* ---- Preview options menu --------------------------------- */}
            <EditorPopover
                open={!!previewOptionsAnchor}
                anchor={previewOptionsAnchor}
                onClose={() => setPreviewOptionsAnchor(null)}
                align="right"
                width={190}
                testId={`${testIdPrefix}-preview-options-menu`}
            >
                <div className="ed-menu" role="menu">
                    <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={fillEmpty}
                        className="ed-menu__item"
                        onClick={() => setFillEmpty((v) => !v)}
                        data-testid={`${testIdPrefix}-preview-fill-empty`}
                    >
                        <span className="ed-menu__check">{fillEmpty ? "✓" : ""}</span>
                        <span>{STR.fillEmpty}</span>
                    </button>
                    <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={nightMode}
                        className="ed-menu__item"
                        onClick={() => setNightMode((v) => !v)}
                        data-testid={`${testIdPrefix}-preview-night-mode`}
                    >
                        <span className="ed-menu__check">{nightMode ? "✓" : ""}</span>
                        <span>{STR.nightMode}</span>
                    </button>
                    <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={mobileClass}
                        className="ed-menu__item"
                        onClick={() => setMobileClass((v) => !v)}
                        data-testid={`${testIdPrefix}-preview-mobile-class`}
                    >
                        <span className="ed-menu__check">{mobileClass ? "✓" : ""}</span>
                        <span>{STR.mobileClass}</span>
                    </button>
                </div>
            </EditorPopover>

            {/* ---- Prompt dialog (rename / reposition / deck override) --- */}
            <PromptDialog
                open={!!prompt}
                title={prompt?.title ?? ""}
                label={prompt?.label}
                defaultValue={prompt?.value ?? ""}
                error={prompt?.error ?? null}
                confirmLabel={STR.confirm}
                cancelLabel={STR.cancel}
                inputTestId={promptInputTestId}
                onValueChange={() => {
                    if (prompt?.error) setPrompt((prev) => (prev ? { ...prev, error: null } : prev));
                }}
                onCancel={() => setPrompt(null)}
                onConfirm={(value) => void handlePromptConfirm(value)}
                testId={`${testIdPrefix}-template-prompt`}
            />

            <ConfirmDialog
                open={deleteConfirm !== null}
                title={STR.deleteCardTemplate}
                message={deleteMessage}
                confirmLabel={STR.delete}
                cancelLabel={STR.cancel}
                danger
                onCancel={() => setDeleteConfirm(null)}
                onConfirm={confirmDeleteTemplate}
                testId={`${testIdPrefix}-template-delete-confirm`}
            />

            <ConfirmDialog
                open={restoreConfirm !== null}
                title={STR.restoreDefault}
                message={STR.restoreDefaultConfirm}
                confirmLabel={STR.restoreDefault}
                cancelLabel={STR.cancel}
                danger
                onCancel={() => setRestoreConfirm(null)}
                onConfirm={confirmRestore}
                testId={`${testIdPrefix}-restore-confirm`}
            />

            <SelectStockKindDialog
                open={stockPickerOpen}
                stockChoices={STOCK_NOTE_TYPES}
                onConfirm={chooseStockKind}
                onClose={() => setStockPickerOpen(false)}
            />

            <AddFieldDialog
                open={addFieldOpen}
                fieldNames={notetype.fields.map((f) => f.name)}
                onConfirm={insertField}
                onClose={() => setAddFieldOpen(false)}
            />

            {/* ---- Browser appearance dialog (browserdisp.ui 412x241) --- */}
            <Dialog
                open={browserOpen}
                title={STR.browserAppearance}
                onClose={() => setBrowserOpen(false)}
                width={412}
                height={241}
                className="ed-dialog ed-browserdisp-dialog"
                bodyClassName="ed-browserdisp-dialog__body"
                testId="browser-appearance-dialog"
                footer={
                    <>
                        <Button size="sm" onClick={() => setBrowserOpen(false)} data-testid="browser-appearance-cancel">
                            {STR.cancel}
                        </Button>
                        <Button size="sm" variant="primary" onClick={saveBrowserAppearance} data-testid="browser-appearance-save">
                            {STR.save}
                        </Button>
                    </>
                }
            >
                <div className="ed-browserdisp">
                    <label className="ed-browserdisp__field">
                        <span>{STR.browserOverrideFront}</span>
                        <Input
                            inputSize="sm"
                            value={browserDraft.qfmt}
                            onChange={(e) => setBrowserDraft((d) => ({ ...d, qfmt: e.target.value }))}
                            data-testid="browser-appearance-qfmt"
                        />
                    </label>
                    <label className="ed-browserdisp__field">
                        <span>{STR.browserOverrideBack}</span>
                        <Input
                            inputSize="sm"
                            value={browserDraft.afmt}
                            onChange={(e) => setBrowserDraft((d) => ({ ...d, afmt: e.target.value }))}
                            data-testid="browser-appearance-afmt"
                        />
                    </label>
                    <Checkbox
                        label={STR.browserOverrideFont}
                        checked={browserDraft.override}
                        onChange={(e) => setBrowserDraft((d) => ({ ...d, override: e.target.checked }))}
                        data-testid="browser-appearance-override-font"
                    />
                    <div className="ed-browserdisp__fontrow">
                        <Select
                            selectSize="sm"
                            value={browserDraft.font}
                            options={Array.from(new Set(["Arial", "Microsoft YaHei", "Segoe UI", "Helvetica", "Times New Roman", browserDraft.font])).map((f) => ({ value: f, label: f }))}
                            disabled={!browserDraft.override}
                            onChange={(e) => setBrowserDraft((d) => ({ ...d, font: e.target.value }))}
                            data-testid="browser-appearance-font"
                        />
                        <Input
                            inputSize="sm"
                            type="number"
                            min={1}
                            max={300}
                            value={browserDraft.size}
                            disabled={!browserDraft.override}
                            onChange={(e) => {
                                const n = Number(e.target.value);
                                if (Number.isFinite(n)) setBrowserDraft((d) => ({ ...d, size: n }));
                            }}
                            data-testid="browser-appearance-fontsize"
                        />
                    </div>
                </div>
            </Dialog>

            <ChoiceDialog
                open={createConfirmCount !== null}
                title="Anki"
                message={createConfirmCount != null ? STR.thisWillCreateCardProceed(createConfirmCount) : ""}
                buttons={[
                    { label: STR.confirm, value: "ok", variant: "primary", testId: `${testIdPrefix}-create-cards-ok` },
                    { label: STR.cancel, value: "cancel", testId: `${testIdPrefix}-create-cards-cancel` },
                ]}
                onSelect={(value) => {
                    if (value === "ok") confirmCreateCards();
                    else setCreateConfirmCount(null);
                }}
                onCancel={() => setCreateConfirmCount(null)}
                testId={`${testIdPrefix}-create-cards-dialog`}
            />

            <ChoiceDialog
                open={infoMessage !== null}
                title="Anki"
                message={infoMessage}
                buttons={[{ label: STR.confirm, value: "ok", variant: "primary", testId: `${testIdPrefix}-info-ok` }]}
                onSelect={() => setInfoMessage(null)}
                onCancel={() => setInfoMessage(null)}
                testId={`${testIdPrefix}-info-dialog`}
            />
        </div>
    );
}
