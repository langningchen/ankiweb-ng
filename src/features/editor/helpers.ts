/**
 * Pure helpers used by the editor UI (no RPC).
 */
import type { FieldData, NotetypeData, TemplateData } from "./data";
import { defaultFieldConfig, defaultTemplateConfig, escapeHtml } from "./data";

/* ---- Chinese UI strings (taken from Anki's zh-CN FTL files) --------------- */

/* ---- Media helpers (fields + previews) ----------------------------------- */

const MEDIA_PREFIX = "/collection.media/";

/** Resolve a media filename relative to /collection.media/ (absolute URLs pass through). */
export function resolveMediaUrl(name: string): string {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(trimmed)) return trimmed;
    return MEDIA_PREFIX + encodeURI(trimmed);
}

const MEDIA_TAG_SRC_RE = /(<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2/gi;

/**
 * Field HTML as shown in the rich-text editor: relative media files are pointed
 * at /collection.media/ so images/audio/video load from the media service
 * worker (Anki's editor resolves media the same way). Stored values stay
 * relative; see fieldHtmlForStorage().
 */
export function fieldHtmlForDisplay(html: string): string {
    if (!html) return html;
    return html.replace(MEDIA_TAG_SRC_RE, (match, prefix: string, quote: string, src: string) => {
        const resolved = resolveMediaUrl(src);
        return resolved === src ? match : prefix + quote + resolved + quote;
    });
}

const STORED_MEDIA_SRC_RE = /(<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*)(["'])\/collection\.media\/([^"']*)\2/gi;

/** Convert rich-editor innerHTML back to Anki's stored HTML (relative media names). */
export function fieldHtmlForStorage(html: string): string {
    if (!html) return html;
    return html.replace(STORED_MEDIA_SRC_RE, (match, prefix: string, quote: string, rest: string) => {
        let name = rest;
        try {
            name = decodeURIComponent(rest);
        } catch {
            /* keep encoded form */
        }
        return prefix + quote + name + quote;
    });
}

export const STR = {
    add: "添加",
    close: "关闭",
    help: "帮助",
    save: "保存",
    cancel: "取消",
    confirm: "确定",
    rename: "重命名",
    delete: "删除",
    fields: "字段",
    cards: "卡片",
    fieldsDots: "字段...",
    cardsDots: "卡片...",
    noteType: "模板",
    deck: "牌组",
    tags: "标签",
    recentAdded: "最近添加",
    added: "已添加",
    preview: "预览",
    frontPreview: "正面预览",
    backPreview: "背面预览",
    editHtml: "编辑 HTML",
    toggleHtml: "打开/关闭 HTML 编辑器",
    toggleSticky: "固定/取消固定",
    tagCount: (count: number) => `${count} 个标签`,
    addedCount: (count: number) => `已添加 ${count} 条笔记`,
    noteCount: (count: number) => `${count} 条笔记`,
    historyEdit: (text: string) => `编辑「${text}」`,
    isEmpty: "首字段为空。",
    noNoteTypes: "请先添加另一个笔记模板。",
    deleteNoteTypeConfirm: "删除该笔记模板及其所有卡片？",
    deleteUnusedNoteTypeConfirm: "删除该未使用的笔记模板？",
    atLeastOneField: "笔记应至少包含一个字段。",
    atLeastOneTemplate: "至少保留一种卡片模板",
    fieldNameUsed: "此字段名已被使用。",
    fieldNameFirstLetter: "字段名不能以「#」「^」或「/」开头。",
    fieldNameInvalid: '字段名不能包含「:」「"」「{」或「}」。',
    fieldNameEmpty: "字段名不能为空。",
    templateNameEmpty: "卡片模板名称不能为空。",
    templateNameUsed: "卡片模板名称已被使用。",
    changesSaved: "更改已保存",
    addedSuccess: "已添加",
    discardChanges: "放弃更改？",
    // ---- Fields dialog (§13.2) ----
    fieldAdd: "添加字段",
    fieldDelete: "删除",
    fieldRename: "重命名",
    fieldReposition: "重排位置",
    fieldDuplicate: "复制",
    fieldRestore: "还原",
    fieldRestoreTip: "恢复字段默认设置",
    fieldNameLabel: "字段名称：",
    fieldNewNameLabel: "新名称：",
    fieldDescription: "描述",
    fieldDescriptionPlaceholder: "字段为空时显示的文字",
    fieldEditingFont: "编辑界面字体",
    fieldSize: "大小：",
    fieldOptions: "选项",
    fieldSortBy: "作为浏览器中的排序字段",
    fieldRtl: "文字方向从右至左（RTL）",
    fieldHtmlByDefault: "默认使用 HTML 编辑器",
    fieldCollapseByDefault: "默认折叠",
    fieldExcludeFromSearch: "排除未限定条件的搜索（较慢）",
    fieldRequired: "这是必要字段，且无法被删除。",
    fieldNewPosition: (max: number) => `新位置（1...${max}）：`,
    fieldDeleteConfirm: (name: string) => `删除字段「${name}」？`,
    fieldDeleteRefs: (templates: string[]) =>
        `内容模板 ${templates.map((t) => `「${t}」`).join("、")} 引用了此字段，删除后模板中的引用将被移除。`,
    fieldDeleteAffected: (count: number) => `使用该笔记模板的 ${count} 条笔记将受影响。`,
    fieldDuplicated: (name: string) => `已复制字段为「${name}」（保存后生效）。`,
    fieldRestored: "已恢复字段默认设置（保存后生效）。",
    fieldPositionInvalid: (max: number) => `请输入 1 到 ${max} 之间的位置。`,
    // ---- Card templates (§13.3) ----
    cardTemplate: "卡片模板",
    cardTemplateName: "名称：",
    cardTemplateLabel: "卡片模板：",
    contentTemplate: "内容模板",
    paneFront: "正面内容模版",
    paneBack: "背面内容模版",
    paneStyle: "样式",
    paneOptions: "模板选项",
    browserFont: "浏览器字体",
    browserFontSize: "浏览器字号",
    browserFontDefault: "（使用默认）",
    browserQfmt: "正面浏览器模板",
    browserAfmt: "背面浏览器模板",
    browserPlaceholder: "留空则使用内容模版",
    overrideDeck: "覆盖牌组",
    overrideDeckNone: "（不覆盖）",
    generatedCards: (count: number) => `已生成卡片：${count} 张`,
    affectNotes: (count: number) => `${count} 张使用此卡片模板的笔记将会受影响`,
    cardCount: (count: number) => `${count} 张卡片`,
    deleteTemplateConfirm: (name: string, cards: number) =>
        `确定删除「${name}」卡片模板及从属于它的 ${cards} 张卡片吗？`,
    templateNewPosition: (max: number) => `新位置（1...${max}）：`,
    templateRenameLabel: "新名称：",
    atLeastOneTemplateMsg: "至少保留一种卡片模板",
    templateNameEmptyMsg: "卡片模板名称不能为空。",
    templateNameUsedMsg: "卡片模板名称已被使用。",
    restoreDefault: "恢复默认",
    restoreDefaultConfirm: "此操作将重置该笔记模板中的所有字段和模板，并移除所有附加字段和模板及其中的内容和自定义样式。要继续吗？",
    restoredToDefault: "笔记模板已恢复至初始状态。",
    restoreDefaultUnavailable: "该笔记模板没有可用的原始模板，无法恢复默认。",
    fillEmpty: "在空字段中填入内容",
    nightMode: "夜间模式",
    previewOptions: "选项",
    openStandaloneHint: "在独立窗口中编辑卡片模板",
    cardsBtn: "卡片…",
    editCardTemplates: "编辑卡片模板…",
    cardTypesFor: (name: string) => `${name} 的卡片模板`,
    fieldsFor: (name: string) => `${name} 的字段`,
    optionsFor: (name: string) => `${name} 的选项`,
    selectField: "请先选择一个字段。",
    // ---- audit-editor (original Anki labels) ----
    discard: "放弃",
    discardChangesTitle: "放弃更改？",
    discardInputTitle: "是否放弃当前输入？",
    keepEditing: "继续编辑",
    addNoteType: "添加笔记模板",
    addModelStock: (name: string) => `添加：${name}`,
    addModelClone: (name: string) => `复制：${name}`,
    latexTab: "LaTeX",
    latexHeader: "标题",
    latexFooter: "底部",
    cardTypeLabel: "卡片模板：",
    templateBox: "内容模板",
    previewBox: "预览",
    noMatches: "未找到匹配项。",
    flip: "翻转",
    flipNoSeparator: "Anki 无法区分问题与答案。请手动调整内容模版以明确问题与答案。",
    restoreDefaultEllipsis: "恢复为默认…",
    cardTypeAdd: "添加卡片模板…",
    cardTypeRemove: "删除卡片模板…",
    cardTypeRename: "重命名卡片模板…",
    cardTypeReposition: "调整卡片模板顺序…",
    cardTypeDeckOverride: "覆盖牌组…",
    cardTypeDeckOn: "（开）",
    cardTypeDeckOff: "（关）",
    cardTypeCopyInfo: "复制信息到剪切板",
    cardTypeBrowserAppearance: "浏览器预置样式…",
    copiedToClipboard: "已复制到剪贴板",
    browserOverrideFront: "忽略正面内容模版：",
    browserOverrideBack: "忽略背面内容模版：",
    browserOverrideFont: "覆盖字体设置：",
    browserAppearance: "浏览器外观",
    previewSettings: "选项",
    mobileClass: "添加移动设备的类",
    flipPromptPosition: (max: number) => `请输入新卡片的位置（1...${max}）：`,
    enterDeckToPlaceNew: (name: string) => `请输入要将 ${name} 张新卡片放入的牌组名称（可留空）：`,
    thisWillCreateCardProceed: (count: number) => `这将在 ${count} 条笔记中创建卡片，是否继续？`,
    chooseNotetype: "选择笔记模板",
    chooseDeck: "选择牌组",
    filterLabel: "筛选：",
    choose: "选择",
    manageDots: "管理…",
    addFieldDialog: "添加字段",
    fieldLabel: "字段：",
    fontLabel: "字体：",
    sizeLabel: "大小：",
    fieldCopyMenu: "复制字段",
    fieldRestoreMenu: "还原字段默认设置",
    replayAudio: "重播音频",
    backSideOnly: "仅背面",
    noteCountForDelete: (count: number) => `删除 ${count} 条笔记的字段？`,
    noNotetypesAvailable: "没有可用的笔记模板。",
    fieldSettingsInvalid: "字段设置无效。",
    options: "选项",
    searchPlaceholder: "Search",
    deleteCardTemplate: "删除卡片模板",
    splitterLabel: "调整内容模板与预览的宽度",
    addingDiscardInput: "是否放弃当前输入？",
    addingKeepEditing: "继续编辑",
    addingDiscard: "放弃",
    templateNameLabel: "名称：",
    stockImageOcclusion: "图片遮盖",
    nameLabel: "名称：",
    noteTypesTitle: "笔记模板",
    noNoteTypesList: "没有笔记模板。",
    addModelOrderHint: [],
} as const;

export const STOCK_NOTE_TYPES: Array<{ kind: import("./data").StockNotetypeKind; name: string }> = [
    { kind: "KIND_BASIC", name: "问答题" },
    { kind: "KIND_BASIC_AND_REVERSED", name: "问答题（附翻转卡片）" },
    { kind: "KIND_BASIC_OPTIONAL_REVERSED", name: "问答题（可选附翻转卡片）" },
    { kind: "KIND_BASIC_TYPING", name: "问答题（输入答案）" },
    { kind: "KIND_CLOZE", name: "填空题" },
    { kind: "KIND_IMAGE_OCCLUSION", name: "图片遮盖" },
];

/* ---- Formatting palette --------------------------------------------------- */

export const TEXT_COLORS: Array<{ name: string; value: string }> = [
    { name: "黑色", value: "#000000" },
    { name: "深灰", value: "#3f3f3f" },
    { name: "灰色", value: "#7f7f7f" },
    { name: "浅灰", value: "#bfbfbf" },
    { name: "红色", value: "#ff0000" },
    { name: "橙色", value: "#ff7f00" },
    { name: "黄色", value: "#ffff00" },
    { name: "绿色", value: "#00b050" },
    { name: "青色", value: "#00ffff" },
    { name: "蓝色", value: "#0070c0" },
    { name: "紫色", value: "#7030a0" },
    { name: "白色", value: "#ffffff" },
];

export const HIGHLIGHT_COLORS: Array<{ name: string; value: string }> = [
    { name: "黄色", value: "#ffff00" },
    { name: "绿色", value: "#00ff00" },
    { name: "青色", value: "#00ffff" },
    { name: "蓝色", value: "#66b2ff" },
    { name: "粉色", value: "#ff99cc" },
    { name: "橙色", value: "#ffcc66" },
    { name: "红色", value: "#ff6666" },
    { name: "紫色", value: "#cc99ff" },
];

/* ---- HTML <-> text helpers ------------------------------------------------ */

/** Extracts plain text from a field's HTML (used for history entries and checks). */
export function htmlToText(html: string): string {
    if (!html) return "";
    if (typeof document !== "undefined") {
        const el = document.createElement("div");
        el.innerHTML = html;
        return (el.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    }
    return html
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, " ")
        .trim();
}

/** True when a field would be considered blank by Anki (no text and no media). */
export function isFieldEmpty(html: string): boolean {
    if (!html) return true;
    if (/<(img|audio|video|object|embed|iframe)\b/i.test(html)) return false;
    if (/\[sound:[^\]]+\]/i.test(html)) return false;
    const text = htmlToText(html);
    return text.length === 0;
}

export function truncateText(text: string, max = 30): string {
    const chars = Array.from(text);
    if (chars.length <= max) return text;
    return chars.slice(0, max).join("") + "...";
}

/** Normalises the HTML emitted by contenteditable so an "empty" field stays "". */
export function normalizeEditableHtml(html: string): string {
    if (!html) return "";
    const compact = html.replace(/<br\s*\/?>/gi, "").replace(/<div[^>]*>\s*<\/div>/gi, "").replace(/&nbsp;/gi, "").trim();
    if (compact === "") return "";
    return html;
}

/* ---- Tags ----------------------------------------------------------------- */

/** Splits a raw tag string (whitespace separated) into clean tags. */
export function parseTags(text: string): string[] {
    return text
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean);
}

/** Adds a tag (or whitespace-separated tags) unless already present. */
export function addTags(tags: string[], raw: string): string[] {
    const next = [...tags];
    for (const tag of parseTags(raw)) {
        if (!next.some((t) => t.toLowerCase() === tag.toLowerCase())) next.push(tag);
    }
    return next;
}

export function removeTag(tags: string[], tag: string): string[] {
    return tags.filter((t) => t !== tag);
}

/* ---- Note type validation ------------------------------------------------- */

export interface ValidationResult {
    ok: boolean;
    error?: string;
}

/** Validates the field list before saving a notetype (mirrors Anki's checks). */
export function validateFields(fields: FieldData[]): ValidationResult {
    if (fields.length === 0) return { ok: false, error: STR.atLeastOneField };
    const seen = new Set<string>();
    for (const field of fields) {
        const name = field.name.trim();
        if (!name) return { ok: false, error: STR.fieldNameEmpty };
        if (/^[#^/]/.test(name)) return { ok: false, error: STR.fieldNameFirstLetter };
        if (/[:{}"]/.test(name)) return { ok: false, error: STR.fieldNameInvalid };
        const key = name.toLowerCase();
        if (seen.has(key)) return { ok: false, error: STR.fieldNameUsed };
        seen.add(key);
    }
    return { ok: true };
}

export function validateTemplates(templates: TemplateData[]): ValidationResult {
    if (templates.length === 0) return { ok: false, error: STR.atLeastOneTemplate };
    const seen = new Set<string>();
    for (const template of templates) {
        const name = template.name.trim();
        if (!name) return { ok: false, error: STR.templateNameEmpty };
        const key = name.toLowerCase();
        if (seen.has(key)) return { ok: false, error: STR.templateNameUsed };
        seen.add(key);
    }
    return { ok: true };
}

export function validateNotetype(nt: NotetypeData): ValidationResult {
    const nameCheck = nt.name.trim();
    if (!nameCheck) return { ok: false, error: "名称不能为空。" };
    if (nameCheck.includes('"')) return { ok: false, error: '名称不能包含「"」。' };
    const fields = validateFields(nt.fields);
    if (!fields.ok) return fields;
    const templates = validateTemplates(nt.templates);
    if (!templates.ok) return templates;
    return { ok: true };
}

/* ---- Note type construction helpers --------------------------------------- */

export function uniqueFieldName(base: string, existing: string[]): string {
    const used = new Set(existing.map((n) => n.toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    let i = 2;
    while (used.has(`${base} ${i}`.toLowerCase())) i++;
    return `${base} ${i}`;
}

export function uniqueTemplateName(base: string, existing: string[]): string {
    const used = new Set(existing.map((n) => n.toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    let i = 2;
    while (used.has(`${base} ${i}`.toLowerCase())) i++;
    return `${base} ${i}`;
}

export function makeNewField(name: string): FieldData {
    return { name, config: defaultFieldConfig() };
}

export function makeNewTemplate(name: string, qFormat: string, aFormat: string): TemplateData {
    return {
        name,
        mtimeSecs: 0,
        usn: 0,
        config: { ...defaultTemplateConfig(), qFormat, aFormat },
    };
}

/** Default answer format for a template, mirroring Anki's stock templates. */
export function defaultAnswerFormat(fieldNames: string[]): string {
    return `{{FrontSide}}\n\n<hr id=answer>\n\n{{${fieldNames[1] ?? fieldNames[0] ?? "Front"}}}`;
}

/** A minimal normal notetype used when the collection has no notetype to clone. */
export function makeBlankNotetype(name: string): NotetypeData {
    return {
        id: 0,
        name,
        mtimeSecs: 0,
        usn: 0,
        config: {
            kind: "KIND_NORMAL",
            sortFieldIdx: 0,
            css: ".card {\n  font-family: arial;\n  font-size: 20px;\n  text-align: center;\n  color: black;\n  background-color: white;\n}\n",
            latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
            latexPost: "\\end{document}",
            latexSvg: false,
            reqs: [],
            originalStockKind: "ORIGINAL_STOCK_KIND_BASIC",
            other: new Uint8Array(0),
        },
        fields: [makeNewField("正面"), makeNewField("背面")],
        templates: [makeNewTemplate("卡片 1", "{{正面}}", "{{FrontSide}}\n\n<hr id=answer>\n\n{{背面}}")],
    };
}

/* ---- Local template rendering (fallback for unsaved notetypes) ----------- */

function renderTemplateSide(fmt: string, values: Map<string, string>, frontSide: string, isAnswer: boolean): string {
    const withoutComments = fmt.replace(/<!--[\s\S]*?-->/g, "");
    return withoutComments.replace(/\{\{([^{}]+)\}\}/g, (_match, exprRaw: string) => {
        let expr = String(exprRaw).trim();
        if (!expr) return "";
        if (expr === "FrontSide") return isAnswer ? frontSide : "";
        if (expr === "Tags") return values.get("Tags") ?? "";
        if (expr === "Type") return values.get("Type") ?? "";
        const colon = expr.lastIndexOf(":");
        let filter = "";
        if (colon >= 0) {
            filter = expr.slice(0, colon).trim().toLowerCase();
            expr = expr.slice(colon + 1).trim();
        }
        let value = values.get(expr);
        if (value === undefined) return "";
        if (filter === "text" || filter === "cloze") value = escapeHtml(htmlToText(value));
        if (filter === "type") value = escapeHtml(htmlToText(value));
        return value;
    });
}

/** Very small local renderer used before a new notetype has been saved (no core call). */
export function localRenderTemplate(
    fieldNames: string[],
    fields: string[],
    template: TemplateData,
    answerFormat: string = template.config.aFormat,
    fillEmpty = true,
): { questionHtml: string; answerHtml: string } {
    const values = new Map<string, string>();
    fieldNames.forEach((name, i) => {
        const raw = fields[i] ?? "";
        values.set(name, raw !== "" ? raw : fillEmpty ? `(${name})` : "");
    });
    const questionHtml = renderTemplateSide(template.config.qFormat, values, "", false);
    const answerHtml = renderTemplateSide(answerFormat, values, questionHtml, true);
    return { questionHtml, answerHtml };
}

/* ---- Field / template reference helpers ----------------------------------- */

/** Common editing fonts offered in the fields dialog (the desktop lists system fonts). */
export const EDITOR_FONTS: string[] = [
    "Arial",
    "Microsoft YaHei",
    "Microsoft YaHei UI",
    "Segoe UI",
    "SimSun",
    "SimHei",
    "KaiTi",
    "FangSong",
    "Noto Sans",
    "Noto Sans CJK SC",
    "Noto Serif CJK SC",
    "PingFang SC",
    "Helvetica",
    "Times New Roman",
    "Georgia",
    "Calibri",
    "Verdana",
    "Tahoma",
    "Courier New",
    "Liberation Sans",
];

export function fontOptions(current: string): Array<{ value: string; label: string }> {
    const list = [...EDITOR_FONTS];
    if (current && !list.includes(current)) list.unshift(current);
    return list.map((font) => ({ value: font, label: font }));
}

/** Field names referenced by a template format string (mirrors clayout.py _fieldsOnTemplate). */
export function fieldsOnTemplate(fmt: string): string {
    const stripped = fmt.replace(/<!--[\s\S]*?-->/g, "");
    const matches = stripped.match(/\{\{[^#/}]+?\}\}/g) ?? [];
    let allowed = 30;
    const names: string[] = [];
    for (const match of matches) {
        let name = match.replace(/[{}]/g, "");
        const colon = name.lastIndexOf(":");
        if (colon >= 0) name = name.slice(colon + 1);
        name = name.trim();
        if (!name || name === "FrontSide") continue;
        names.push(name);
        allowed -= name.length;
        if (allowed <= 0) break;
    }
    let text = names.join("+");
    if (allowed <= 0) text += "+...";
    return text;
}

/** Desktop-style template label: "1: 卡片 1: 正面 -> 背面". */
export function templateSummary(index: number, template: TemplateData): string {
    return `${index + 1}: ${template.name}: ${fieldsOnTemplate(template.config.qFormat)} -> ${fieldsOnTemplate(template.config.aFormat)}`;
}

/** All field names referenced by a mustache template string. */
export function templateFieldRefs(fmt: string): string[] {
    const stripped = fmt.replace(/<!--[\s\S]*?-->/g, "");
    const out: string[] = [];
    const re = /\{\{([^{}]+)\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(stripped))) {
        let inner = match[1].trim();
        if (!inner) continue;
        if (inner.startsWith("#") || inner.startsWith("^") || inner.startsWith("/")) inner = inner.slice(1);
        const colon = inner.lastIndexOf(":");
        if (colon >= 0) inner = inner.slice(colon + 1);
        const name = inner.trim();
        if (!name || name === "FrontSide") continue;
        if (!out.includes(name)) out.push(name);
    }
    return out;
}

/** Names of the templates that reference a given field. */
export function fieldReferenceInfo(nt: NotetypeData, fieldName: string): string[] {
    const names: string[] = [];
    nt.templates.forEach((template, index) => {
        const refs = new Set([
            ...templateFieldRefs(template.config.qFormat),
            ...templateFieldRefs(template.config.aFormat),
            ...templateFieldRefs(template.config.qFormatBrowser),
            ...templateFieldRefs(template.config.aFormatBrowser),
        ]);
        if (refs.has(fieldName)) names.push(template.name || `卡片 ${index + 1}`);
    });
    return names;
}

/** Returns a copy of the notetype with a moved field (used by reorder / reposition). */
export function moveFieldList(fields: FieldData[], from: number, to: number): FieldData[] {
    if (from === to || from < 0 || to < 0 || from >= fields.length || to >= fields.length) return fields;
    const next = [...fields];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}

/** New sort-field index after moving a field from `from` to `to`. */
export function moveSortIndex(sortIdx: number, from: number, to: number): number {
    if (sortIdx === from) return to;
    if (from < to && sortIdx > from && sortIdx <= to) return sortIdx - 1;
    if (to < from && sortIdx >= to && sortIdx < from) return sortIdx + 1;
    return sortIdx;
}

export function moveTemplateList(templates: TemplateData[], from: number, to: number): TemplateData[] {
    if (from === to || from < 0 || to < 0 || from >= templates.length || to >= templates.length) return templates;
    const next = [...templates];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}
