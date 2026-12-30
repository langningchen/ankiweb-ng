import type { BrowseMode, ColumnKey, SortDir, SortState, RowModel } from "./types";
import { __t, __tEn } from "@/i18n";
import { retrievabilityRatio } from "./format";
import { getPluginBrowserSortValue } from "@/features/plugins/runtime";

export interface ColumnDef {
    key: ColumnKey;
    cardsLabel: string;
    notesLabel: string;
    align: "left" | "center";
    width: number;
    sortable: boolean;
    /** Official notes-mode sorting can be disabled for FSRS columns. Defaults to `sortable`. */
    notesSortable?: boolean;
    /** Default direction when this column is chosen as the sort column. */
    defaultDir: SortDir;
    cardsDefault: boolean;
    notesDefault: boolean;
    tooltip?: string;
}

/** Column catalogue mirroring core/rslib/src/browser_table.rs (zh-CN labels). */
export const BROWSER_COLUMNS: ColumnDef[] = [
    {
        key: "sortField",
        cardsLabel: "排序字段",
        notesLabel: "排序字段",
        align: "left",
        width: 100,
        sortable: true,
        defaultDir: "asc",
        cardsDefault: true,
        notesDefault: true,
        tooltip: "笔记的排序字段",
    },
    {
        key: "question",
        cardsLabel: "问题",
        notesLabel: "问题",
        align: "left",
        width: 260,
        sortable: false,
        defaultDir: "asc",
        cardsDefault: false,
        notesDefault: false,
        tooltip: "卡片正面，可在内容模板编辑器中自定义",
    },
    {
        key: "answer",
        cardsLabel: "答案",
        notesLabel: "答案",
        align: "left",
        width: 260,
        sortable: false,
        defaultDir: "asc",
        cardsDefault: false,
        notesDefault: false,
        tooltip: "卡片背面，可在内容模板编辑器中自定义",
    },
    {
        key: "template",
        cardsLabel: "卡片模板",
        notesLabel: "卡片",
        align: "left",
        width: 100,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: true,
        notesDefault: true,
        tooltip: "卡片从属的内容模板名称",
    },
    {
        key: "deck",
        cardsLabel: __tEn(__t("牌组"), "Deck"),
        notesLabel: __tEn(__t("牌组"), "Deck"),
        align: "left",
        width: 190,
        sortable: true,
        defaultDir: "asc",
        cardsDefault: true,
        notesDefault: false,
    },
    {
        key: "due",
        cardsLabel: "到期",
        notesLabel: "到期",
        align: "center",
        width: 76,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: true,
        notesDefault: false,
    },
    {
        key: "interval",
        cardsLabel: "间隔",
        notesLabel: "平均间隔",
        align: "center",
        width: 96,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "ease",
        cardsLabel: "简易度",
        notesLabel: "平均简易度",
        align: "center",
        width: 96,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "reps",
        cardsLabel: "复习",
        notesLabel: "复习",
        align: "center",
        width: 76,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "lapses",
        cardsLabel: "遗忘",
        notesLabel: "遗忘",
        align: "center",
        width: 76,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "notetype",
        cardsLabel: "笔记模板",
        notesLabel: "笔记模板",
        align: "left",
        width: 150,
        sortable: true,
        defaultDir: "asc",
        cardsDefault: false,
        notesDefault: true,
        tooltip: "笔记的笔记模板名称",
    },
    {
        key: "tags",
        cardsLabel: "标签",
        notesLabel: "标签",
        align: "left",
        width: 170,
        sortable: true,
        defaultDir: "asc",
        cardsDefault: false,
        notesDefault: true,
    },
    {
        key: "modified",
        cardsLabel: "笔记修改日期",
        notesLabel: "笔记修改日期",
        align: "center",
        width: 150,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
        tooltip: "上一次笔记修改，通常是修改字段内容或编辑标签",
    },
    {
        key: "cardModified",
        cardsLabel: "卡片修改日期",
        notesLabel: "卡片修改日期",
        align: "center",
        width: 150,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
        tooltip: "上一次卡片修改，包括复习、旗标和牌组变化",
    },
    {
        key: "created",
        cardsLabel: "添加日期",
        notesLabel: "添加日期",
        align: "center",
        width: 150,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "stability",
        cardsLabel: "记忆稳定期",
        notesLabel: "记忆稳定期",
        align: "center",
        width: 110,
        sortable: true,
        notesSortable: false,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "difficulty",
        cardsLabel: "难度",
        notesLabel: "难度",
        align: "center",
        width: 76,
        sortable: true,
        notesSortable: false,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "originalPosition",
        cardsLabel: "所在位置",
        notesLabel: "所在位置",
        align: "center",
        width: 90,
        sortable: true,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
    {
        key: "retrievability",
        cardsLabel: "记忆可提取性",
        notesLabel: "记忆可提取性",
        align: "center",
        width: 110,
        sortable: true,
        notesSortable: false,
        defaultDir: "desc",
        cardsDefault: false,
        notesDefault: false,
    },
];

export const COLUMN_BY_KEY: Record<ColumnKey, ColumnDef> = Object.fromEntries(
    BROWSER_COLUMNS.map((c) => [c.key, c]),
) as Record<ColumnKey, ColumnDef>;

export const ALL_COLUMN_KEYS: ColumnKey[] = BROWSER_COLUMNS.map((c) => c.key);

export function columnLabel(key: ColumnKey, mode: BrowseMode): string {
    const def = COLUMN_BY_KEY[key];
    return mode === "notes" ? def.notesLabel : def.cardsLabel;
}

/** Official BrowserDefaults: cards [noteFld, template, cardDue, deck]; notes [noteFld, note, template, noteTags]. */
export const DEFAULT_CARD_COLUMNS: ColumnKey[] = ["sortField", "template", "due", "deck"];
export const DEFAULT_NOTE_COLUMNS: ColumnKey[] = ["sortField", "notetype", "template", "tags"];

export function defaultColumns(mode: BrowseMode): ColumnKey[] {
    return mode === "notes" ? [...DEFAULT_NOTE_COLUMNS] : [...DEFAULT_CARD_COLUMNS];
}

export function defaultSort(mode: BrowseMode): SortState {
    return mode === "notes" ? { key: "sortField", dir: "asc" } : { key: "sortField", dir: "asc" };
}

export function isColumnKey(value: unknown): value is ColumnKey {
    return typeof value === "string" && value in COLUMN_BY_KEY;
}

export function isColumnSortable(key: ColumnKey, mode: BrowseMode): boolean {
    if (getPluginBrowserSortValue(key)) return true;
    const def = COLUMN_BY_KEY[key];
    if (!def) return false;
    if (mode === "notes") return def.notesSortable ?? def.sortable;
    return def.sortable;
}

/** Official collection config key for one of our column keys. */
const TO_OFFICIAL: Record<ColumnKey, string> = {
    sortField: "noteFld",
    question: "question",
    answer: "answer",
    template: "template",
    deck: "deck",
    due: "cardDue",
    interval: "cardIvl",
    ease: "cardEase",
    reps: "cardReps",
    lapses: "cardLapses",
    notetype: "note",
    tags: "noteTags",
    modified: "noteMod",
    cardModified: "cardMod",
    created: "noteCrt",
    stability: "stability",
    difficulty: "difficulty",
    originalPosition: "originalPosition",
    retrievability: "retrievability",
};

export function toOfficialColumnKey(key: ColumnKey): string {
    return TO_OFFICIAL[key] ?? key;
}

export function fromOfficialColumnKey(key: string): ColumnKey | null {
    for (const [ours, official] of Object.entries(TO_OFFICIAL)) {
        if (official === key) return ours as ColumnKey;
    }
    return null;
}

export function columnsFromOfficial(value: unknown, mode: BrowseMode): ColumnKey[] | null {
    if (!Array.isArray(value)) return null;
    const out: ColumnKey[] = [];
    for (const raw of value) {
        if (typeof raw !== "string") continue;
        const key = fromOfficialColumnKey(raw);
        if (key && !out.includes(key)) out.push(key);
    }
    return out.length > 0 ? out : null;
}

export function sortFromOfficial(sortKey: unknown, backwards: unknown, mode: BrowseMode): SortState | null {
    if (typeof sortKey !== "string") return null;
    const key = fromOfficialColumnKey(sortKey);
    if (!key) return null;
    return { key, dir: backwards === true ? "desc" : "asc" };
}

function textCompare(a: string, b: string): number {
    const sa = a.toLowerCase();
    const sb = b.toLowerCase();
    return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function cardDueSortValue(card: RowModel["cards"][number], daysElapsed: number): number {
    const now = Math.floor(Date.now() / 1000);
    if (card.queue === 0 || card.ctype === 0) return card.due;
    if (card.queue === 1 || card.queue === 4) return card.due;
    const due = card.originalDeckId !== 0 ? card.originalDue || card.due : card.due;
    if (due > 1_000_000_000) return due;
    return now + (due - daysElapsed) * 86400;
}

/**
 * Front-end sorting matching Anki's browser ordering closely enough for
 * interactive use (the back-end search is still used for filtering).
 */
export function sortValue(row: RowModel, key: ColumnKey, mode: BrowseMode, daysElapsed: number): string | number {
    const cards = row.cards;
    const primary = row.card;
    switch (key) {
        case "sortField":
            return row.sortField;
        case "question":
            return row.questionText ?? "";
        case "answer":
            return row.answerText ?? "";
        case "template":
            if (mode === "notes") return cards.length;
            return row.templateName;
        case "deck":
            return row.deckName;
        case "due": {
            if (mode === "notes") {
                const dueCards = cards.filter((c) => !(c.originalDeckId !== 0 || c.ctype === 0 || c.queue === 0 || c.queue < 0));
                if (dueCards.length === 0) return Number.MAX_SAFE_INTEGER;
                return Math.min(...dueCards.map((c) => cardDueSortValue(c, daysElapsed)));
            }
            return primary ? cardDueSortValue(primary, daysElapsed) : Number.MAX_SAFE_INTEGER;
        }
        case "interval": {
            if (mode === "notes") {
                const ivls = cards.map((c) => c.interval);
                return ivls.length ? ivls.reduce((a, b) => a + b, 0) / ivls.length : 0;
            }
            return primary ? primary.interval : 0;
        }
        case "ease": {
            const eases = cards.filter((c) => c.ctype !== 0).map((c) => c.easeFactor);
            if (eases.length === 0) return -1;
            return eases.reduce((a, b) => a + b, 0) / eases.length;
        }
        case "reps":
            return mode === "notes" ? cards.reduce((a, c) => a + c.reps, 0) : primary?.reps ?? 0;
        case "lapses":
            return mode === "notes" ? cards.reduce((a, c) => a + c.lapses, 0) : primary?.lapses ?? 0;
        case "notetype":
            return row.notetype?.name ?? "";
        case "tags":
            return row.tagsText;
        case "modified":
            return row.note.mtimeSecs;
        case "cardModified": {
            if (cards.length === 0) return 0;
            return Math.max(...cards.map((c) => c.mtimeSecs));
        }
        case "created":
            return Math.floor(row.note.id / 1000);
        case "stability": {
            const states = cards.map((c) => c.memoryState).filter((s): s is { stability: number; difficulty: number } => !!s);
            if (states.length === 0) return -1;
            return states.reduce((a, s) => a + s.stability, 0) / states.length;
        }
        case "difficulty": {
            const states = cards.map((c) => c.memoryState).filter((s): s is { stability: number; difficulty: number } => !!s);
            if (states.length === 0) return -1;
            return states.reduce((a, s) => a + s.difficulty, 0) / states.length;
        }
        case "originalPosition": {
            if (!primary) return -1;
            if (primary.originalPosition !== undefined) return primary.originalPosition;
            return primary.ctype === 0 ? primary.due : -1;
        }
        case "retrievability": {
            const r = primary ? retrievabilityRatio(primary, daysElapsed) : null;
            return r == null ? -1 : r;
        }
        default: {
            const pluginValue = getPluginBrowserSortValue(key);
            if (pluginValue) {
                try {
                    const value = pluginValue({ key, mode, daysElapsed, row });
                    if (typeof value === "number" || typeof value === "string") return value;
                } catch (err) {
                    console.warn("[browse] plugin sort value failed", err);
                }
            }
            return "";
        }
    }
}

export function sortRows(rows: RowModel[], sort: SortState, mode: BrowseMode, daysElapsed: number): RowModel[] {
    const def = COLUMN_BY_KEY[sort.key];
    const pluginSort = getPluginBrowserSortValue(sort.key);
    if (!pluginSort && (!def || !isColumnSortable(sort.key, mode))) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    const decorated = rows.map((row) => ({ row, value: sortValue(row, sort.key, mode, daysElapsed) }));
    decorated.sort((a, b) => {
        const va = a.value;
        const vb = b.value;
        let cmp: number;
        if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
        else if (typeof va === "number") cmp = -1;
        else if (typeof vb === "number") cmp = 1;
        else cmp = textCompare(va, vb);
        if (cmp === 0) cmp = a.row.key - b.row.key;
        return cmp * dir;
    });
    return decorated.map((d) => d.row);
}
