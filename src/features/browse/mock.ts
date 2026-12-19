/**
 * In-memory Browse data source used when the shell runs on the mock backend
 * (i.e. the wasm core could not be loaded). It mirrors the collection Demo
 * data shown by the deck browser/placeholder and supports the Anki search
 * syntax subset used by the sidebar (deck:, tag:, note:, is:, flag:, added:,
 * edited:, rated:, introduced:, resched:, prop:due=, ...) as well as all
 * mutations exposed by the browser window.
 */
import { stripHtmlLocally } from "./format";
import type {
    BrowseCard,
    BrowseDataSource,
    BrowseNote,
    BrowseNotetype,
    BrowseNotetypeName,
    ChangeNotetypeInfoData,
    ChangeNotetypeRequestData,
    DeckTreeNodeData,
    ExportCsvOptions,
    ExportCsvResult,
    FilteredDeckOptions,
    FindAndReplaceArgs,
    GradeRating,
    RenderedCard,
    SuspendMode,
    TagTreeNodeData,
    TimingInfo,
    UndoInfo,
} from "./types";

const DAY = 86400;
const nowSecs = () => Math.floor(Date.now() / 1000);

const MOCK_CSS = [
    ".card {",
    "  font-family: Arial, 'Microsoft YaHei', 'PingFang SC', sans-serif;",
    "  font-size: 20px;",
    "  text-align: center;",
    "  color: #111111;",
    "  background-color: #ffffff;",
    "}",
    "#answer {",
    "  border-top: 1px solid #d0d0d0;",
    "  margin-top: 14px;",
    "  padding-top: 10px;",
    "  color: #1d4ed8;",
    "}",
].join("\n");

const NOTETYPES: BrowseNotetype[] = [
    {
        id: 1,
        name: "图片遮挡",
        fields: [
            { ord: 0, name: "图片" },
            { ord: 1, name: "遮挡" },
        ],
        templates: [{ ord: 0, name: "图片遮挡" }],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_NORMAL",
    },
    {
        id: 2,
        name: "填空题",
        fields: [
            { ord: 0, name: "文字" },
            { ord: 1, name: "背面额外" },
        ],
        templates: [{ ord: 0, name: "填空题" }],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_CLOZE",
    },
    {
        id: 3,
        name: "问答题",
        fields: [
            { ord: 0, name: "正面" },
            { ord: 1, name: "背面" },
        ],
        templates: [{ ord: 0, name: "卡片 1" }],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_NORMAL",
    },
    {
        id: 4,
        name: "问答题（可选附翻转卡片）",
        fields: [
            { ord: 0, name: "正面" },
            { ord: 1, name: "背面" },
        ],
        templates: [
            { ord: 0, name: "卡片 1" },
            { ord: 1, name: "卡片 2" },
        ],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_NORMAL",
    },
    {
        id: 5,
        name: "问答题（输入答案）",
        fields: [
            { ord: 0, name: "正面" },
            { ord: 1, name: "背面" },
        ],
        templates: [{ ord: 0, name: "卡片 1" }],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_NORMAL",
    },
    {
        id: 6,
        name: "问答题（附翻转卡片）",
        fields: [
            { ord: 0, name: "正面" },
            { ord: 1, name: "背面" },
        ],
        templates: [
            { ord: 0, name: "卡片 1" },
            { ord: 1, name: "卡片 2" },
        ],
        sortFieldIdx: 0,
        css: MOCK_CSS,
        kind: "KIND_NORMAL",
    },
];

interface MockDeck {
    deckId: number;
    name: string;
    parentId: number;
    filtered: boolean;
}

const MOCK_DECKS: MockDeck[] = [
    { deckId: 1, name: "默认", parentId: 0, filtered: false },
    { deckId: 10, name: "日语", parentId: 0, filtered: false },
    { deckId: 11, name: "日语::JLPT N2", parentId: 10, filtered: false },
    { deckId: 12, name: "日语::JLPT N2::词汇", parentId: 11, filtered: false },
    { deckId: 13, name: "日语::JLPT N2::语法", parentId: 11, filtered: false },
    { deckId: 14, name: "日语::日常会话", parentId: 10, filtered: false },
    { deckId: 20, name: "英语", parentId: 0, filtered: false },
    { deckId: 21, name: "英语::雅思核心词汇", parentId: 20, filtered: false },
    { deckId: 30, name: "筛选牌组", parentId: 0, filtered: true },
];

const CURRENT_DECK_ID = 11;

function codepointCompare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function isNew(card: BrowseCard): boolean {
    return card.queue === 0 || card.ctype === 0;
}

function unquote(value: string): string {
    let v = value;
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
        v = v.slice(1, -1);
    }
    return v.split('\\"').join('"').split("\\\\").join("\\");
}

function tokenize(search: string): string[] {
    const terms: string[] = [];
    let current = "";
    let inQuote = false;
    for (let i = 0; i < search.length; i++) {
        const ch = search[i];
        if (ch === '"') {
            inQuote = !inQuote;
            current += ch;
        } else if (!inQuote && (ch === " " || ch === "\t" || ch === "\n" || ch === "\r")) {
            if (current) {
                terms.push(current);
                current = "";
            }
        } else {
            current += ch;
        }
    }
    if (current) terms.push(current);
    return terms;
}

function findColonOutsideQuotes(term: string): number {
    let inQuote = false;
    for (let i = 0; i < term.length; i++) {
        const ch = term[i];
        if (ch === '"') inQuote = !inQuote;
        else if (ch === ":" && !inQuote) return i;
    }
    return -1;
}

function wildcardMatch(haystack: string, pattern: string): boolean {
    const text = haystack.toLowerCase();
    const pat = pattern.toLowerCase();
    if (!pat.includes("*")) return text.includes(pat);
    const parts = pat.split("*").filter((p) => p.length > 0);
    let pos = 0;
    for (const part of parts) {
        const idx = text.indexOf(part, pos);
        if (idx < 0) return false;
        pos = idx + part.length;
    }
    return true;
}

const MOCK_ORDER_LABELS = [
    "最旧查看优先",
    "随机",
    "间隔递增",
    "间隔递减",
    "失误次数",
    "添加顺序",
    "到期日",
    "最新添加优先",
    "记忆可提取性递增",
    "记忆可提取性递减",
    "相对逾期程度",
];

function csvCell(value: string): string {
    if (/[",\n\r]/.test(value)) {
        return '"' + value.split('"').join('""') + '"';
    }
    return value;
}

export function createMockBrowseSource(): BrowseDataSource {
    const baseNow = Date.now();
    const collectionCreatedSecs = Math.floor(baseNow / 1000) - 30 * DAY;
    const notes = new Map<number, BrowseNote>();
    const cards = new Map<number, BrowseCard>();
    let cardSeq = 0;
    const deckCollapsed = new Map<number, boolean>();
    const tagCollapsed = new Map<string, boolean>();
    const undoStack: Array<{ label: string; snapshot: Snapshot }> = [];
    const redoStack: Array<{ label: string; snapshot: Snapshot }> = [];

    /* ---- seed data ------------------------------------------------------- */

    let noteCounter = 0;
    const seedNote = (
        notetypeId: number,
        fields: string[],
        tags: string[],
        createdDaysAgo: number,
        editedHoursAgo: number,
    ): BrowseNote => {
        noteCounter += 1;
        const id = baseNow - createdDaysAgo * DAY * 1000 - noteCounter * 1000;
        const note: BrowseNote = {
            id,
            guid: `mock-note-${noteCounter}`,
            notetypeId,
            mtimeSecs: nowSecs() - Math.round(editedHoursAgo * 3600),
            tags: [...tags],
            fields: [...fields],
        };
        notes.set(id, note);
        return note;
    };
    const seedCard = (note: BrowseNote, partial: Partial<BrowseCard>): BrowseCard => {
        cardSeq += 1;
        const id = baseNow - 500_000 + cardSeq * 1000;
        const card: BrowseCard = {
            id,
            noteId: note.id,
            deckId: 12,
            templateIdx: 0,
            mtimeSecs: nowSecs() - 2 * 3600,
            usn: -1,
            ctype: 0,
            queue: 0,
            due: cardSeq,
            interval: 0,
            easeFactor: 0,
            reps: 0,
            lapses: 0,
            remainingSteps: 0,
            originalDue: 0,
            originalDeckId: 0,
            flags: 0,
            customData: "",
            ...partial,
        };
        cards.set(id, card);
        return card;
    };

    {
        const n1 = seedNote(3, ["取り消す", "取消，撤销"], ["N2", "动词", "marked"], 0, 1);
        seedCard(n1, { deckId: 12, due: 1, flags: 0, ctype: 0, queue: 0 });

        const n2 = seedNote(3, ["締め切り", "截止日期"], ["N2", "名词"], 0, 3);
        seedCard(n2, { deckId: 12, due: 2, flags: 1, ctype: 0, queue: 0 });

        const n3 = seedNote(2, ["（　）に間に合うように、早めに家を出た。", "締め切り"], ["N2", "语法"], 1, 5);
        seedCard(n3, { deckId: 13, due: 1, ctype: 0, queue: 0 });

        const n4 = seedNote(3, ["abandon", "放弃；抛弃"], ["雅思"], 12, 6);
        seedCard(n4, {
            deckId: 21,
            ctype: 2,
            queue: 2,
            due: 30, // daysElapsed is 30 → due today
            interval: 5,
            easeFactor: 2500,
            reps: 6,
            lapses: 1,
            mtimeSecs: nowSecs() - 5 * 3600,
            flags: 0,
            lastReviewTimeSecs: nowSecs() - 2 * 3600,
        });

        const n5 = seedNote(3, ["ambiguous", "模棱两可的"], ["雅思"], 21, 20);
        seedCard(n5, {
            deckId: 21,
            ctype: 2,
            queue: 2,
            due: 32,
            interval: 12,
            easeFactor: 2400,
            reps: 9,
            lapses: 2,
            flags: 4,
            memoryState: { stability: 12.5, difficulty: 5.5 },
            lastReviewTimeSecs: nowSecs() - 20 * 3600,
        });

        const n6 = seedNote(3, ["お世話になっております", "承蒙关照（商务寒暄）"], ["会话"], 4, 2);
        seedCard(n6, {
            deckId: 14,
            ctype: 1,
            queue: 1,
            due: nowSecs() + 600,
            easeFactor: 2500,
            reps: 1,
            mtimeSecs: nowSecs() - 3600,
        });

        const n7 = seedNote(3, ["よろしくお願いいたします", "请多关照"], ["会话"], 6, 8);
        seedCard(n7, {
            deckId: 14,
            ctype: 1,
            queue: 1,
            due: nowSecs() + 1800,
            easeFactor: 2300,
            reps: 2,
            mtimeSecs: nowSecs() - 8 * 3600,
        });

        const n8 = seedNote(6, ["富士山の高さは？", "3776メートル"], ["地理"], 7, 12);
        seedCard(n8, { deckId: 12, templateIdx: 0, due: 3, ctype: 0, queue: 0 });
        seedCard(n8, { deckId: 12, templateIdx: 1, due: 4, ctype: 0, queue: 0 });

        const n9 = seedNote(6, ["日本的首都は？", "東京"], ["地理", "N2"], 18, 30);
        seedCard(n9, {
            deckId: 12,
            templateIdx: 0,
            ctype: 2,
            queue: 2,
            due: 30,
            interval: 3,
            easeFactor: 2600,
            reps: 2,
            mtimeSecs: nowSecs() - 2 * DAY,
        });
        seedCard(n9, {
            deckId: 12,
            templateIdx: 1,
            ctype: 2,
            queue: 2,
            due: 31,
            interval: 3,
            easeFactor: 2600,
            reps: 2,
            mtimeSecs: nowSecs() - 2 * DAY,
        });

        const n10 = seedNote(3, ["約束", "约定"], ["N2", "名词"], 15, 40);
        seedCard(n10, {
            deckId: 14,
            ctype: 2,
            queue: -1,
            due: 34,
            interval: 8,
            easeFactor: 2200,
            reps: 4,
            flags: 2,
            mtimeSecs: nowSecs() - 40 * 3600,
        });

        const n11 = seedNote(3, ["地図", "地图"], ["N2", "名词"], 11, 16);
        seedCard(n11, {
            deckId: 12,
            ctype: 2,
            queue: -3,
            due: 30,
            interval: 4,
            easeFactor: 2350,
            reps: 3,
            flags: 7,
            mtimeSecs: nowSecs() - 16 * 3600,
        });

        const n12 = seedNote(3, ["旅行", "旅行"], ["会话"], 25, 50);
        seedCard(n12, {
            deckId: 14,
            ctype: 2,
            queue: -2,
            due: 29,
            interval: 6,
            easeFactor: 2450,
            reps: 5,
            flags: 0,
            mtimeSecs: nowSecs() - 50 * 3600,
        });

        const n13 = seedNote(3, ["取消", "取消；废除"], ["N2", "动词"], 2, 4);
        seedCard(n13, { deckId: 12, due: 5, flags: 3, ctype: 0, queue: 0 });
    }

    const notetypeById = new Map<number, BrowseNotetype>(NOTETYPES.map((nt) => [nt.id, nt]));
    const deckById = new Map<number, MockDeck>(MOCK_DECKS.map((d) => [d.deckId, d]));

    /* ---- snapshots / undo ------------------------------------------------ */

    interface Snapshot {
        notes: Map<number, BrowseNote>;
        cards: Map<number, BrowseCard>;
        decks: Map<number, MockDeck>;
    }

    const cloneNotes = () =>
        new Map<number, BrowseNote>(
            Array.from(notes.entries()).map(([id, n]) => [
                id,
                { ...n, tags: [...n.tags], fields: [...n.fields] },
            ]),
        );
    const cloneCards = () =>
        new Map<number, BrowseCard>(
            Array.from(cards.entries()).map(([id, c]) => [id, { ...c, memoryState: c.memoryState ? { ...c.memoryState } : undefined }]),
        );
    const cloneDecks = () =>
        new Map<number, MockDeck>(Array.from(deckById.entries()).map(([id, d]) => [id, { ...d }]));
    const snapshot = (): Snapshot => ({ notes: cloneNotes(), cards: cloneCards(), decks: cloneDecks() });
    const restore = (snap: Snapshot) => {
        notes.clear();
        cards.clear();
        deckById.clear();
        for (const [id, n] of snap.notes) notes.set(id, { ...n, tags: [...n.tags], fields: [...n.fields] });
        for (const [id, c] of snap.cards) cards.set(id, { ...c });
        for (const [id, d] of snap.decks) deckById.set(id, { ...d });
    };

    function mutate<T>(label: string, fn: () => T): T {
        const before = snapshot();
        let result: T;
        try {
            result = fn();
        } catch (err) {
            restore(before);
            throw err;
        }
        undoStack.push({ label, snapshot: before });
        if (undoStack.length > 40) undoStack.shift();
        redoStack.length = 0;
        return result;
    }

    const timing = (): TimingInfo => {
        const now = nowSecs();
        const daysElapsed = Math.floor((now - collectionCreatedSecs) / DAY);
        const nextDayAt = collectionCreatedSecs + (daysElapsed + 1) * DAY;
        return { daysElapsed, nextDayAt };
    };

    const sortFieldText = (note: BrowseNote, notetype: BrowseNotetype | undefined): string => {
        const idx = notetype?.sortFieldIdx ?? 0;
        return stripHtmlLocally(note.fields[idx] ?? note.fields[0] ?? "");
    };

    const addTagsToNote = (note: BrowseNote, tagString: string) => {
        const incoming = tagString.split(/\s+/).map((t) => t.trim()).filter(Boolean);
        const existingLower = new Set(note.tags.map((t) => t.toLowerCase()));
        for (const tag of incoming) {
            if (!existingLower.has(tag.toLowerCase())) {
                note.tags.push(tag);
                existingLower.add(tag.toLowerCase());
            }
        }
    };

    /* ---- search ---------------------------------------------------------- */

    interface EvalContext {
        card: BrowseCard;
        note: BrowseNote;
        notetype: BrowseNotetype | undefined;
        deck: MockDeck | undefined;
        daysElapsed: number;
        now: number;
    }

    const countMatches = (ctx: EvalContext, term: string): boolean => {
        const { card, note, notetype, deck, daysElapsed, now } = ctx;
        let t = term;
        let negate = false;
        if (t.startsWith("-") && t.length > 1) {
            negate = true;
            t = t.slice(1);
        }
        const result = matchPositive(ctx, t);
        return negate ? !result : result;
    };

    const matchPositive = (ctx: EvalContext, term: string): boolean => {
        const { card, note, notetype, deck, daysElapsed, now } = ctx;
        const colon = findColonOutsideQuotes(term);
        if (colon <= 0) {
            const needle = unquote(term);
            const haystack = [
                sortFieldText(note, notetype),
                ...note.fields.map((f) => stripHtmlLocally(f)),
                note.tags.join(" "),
                deck?.name ?? "",
                notetype?.name ?? "",
            ].join(" ");
            return wildcardMatch(haystack, needle);
        }
        const key = term.slice(0, colon).toLowerCase();
        const rawVal = term.slice(colon + 1);
        const val = unquote(rawVal);
        const flag = card.flags & 0b111;

        switch (key) {
            case "deck": {
                const target = val.trim();
                const targetLower = target.toLowerCase();
                let deckName: string;
                if (targetLower === "current") {
                    const cur = deckById.get(CURRENT_DECK_ID);
                    if (!cur) return false;
                    return !!deck && (deck.deckId === cur.deckId || deck.name === cur.name || deck.name.startsWith(`${cur.name}::`));
                }
                if (/^\d+$/.test(target)) {
                    const did = Number(target);
                    const byId = deckById.get(did);
                    if (byId && byId.deckId === card.deckId) return true;
                }
                deckName = (deck?.name ?? "").toLowerCase();
                return deckName === targetLower || deckName.startsWith(`${targetLower}::`) || wildcardMatch(deckName, targetLower);
            }
            case "tag": {
                const target = val.trim();
                if (target.toLowerCase() === "none") return note.tags.length === 0;
                return note.tags.some((tag) => {
                    const lower = tag.toLowerCase();
                    const q = target.toLowerCase();
                    return lower === q || lower.startsWith(`${q}::`) || wildcardMatch(lower, q);
                });
            }
            case "note":
                return wildcardMatch(notetype?.name ?? "", val.trim());
            case "card": {
                const ordinal = Number(val);
                if (Number.isInteger(ordinal) && ordinal >= 1) return card.templateIdx === ordinal - 1;
                const tpl = notetype?.templates.find((t) => t.ord === card.templateIdx);
                return wildcardMatch(tpl?.name ?? "", val.trim());
            }
            case "flag": {
                const v = val.trim().toLowerCase();
                if (v === "any") return flag !== 0;
                if (v === "none") return flag === 0;
                const numVal = Number(v);
                return Number.isInteger(numVal) && flag === numVal;
            }
            case "is": {
                const v = val.trim().toLowerCase();
                switch (v) {
                    case "new":
                        return card.queue >= 0 && isNew(card);
                    case "learn":
                        return card.queue >= 0 && (card.ctype === 1 || card.queue === 1);
                    case "review":
                        return card.queue >= 0 && (card.ctype === 2 || card.ctype === 3 || card.queue === 2);
                    case "suspended":
                        return card.queue === -1;
                    case "buried":
                        return card.queue === -2 || card.queue === -3;
                    case "buried-manually":
                        return card.queue === -3;
                    case "buried-sibling":
                        return card.queue === -2;
                    case "due": {
                        if (card.queue === 1) return card.due <= now;
                        if (card.queue === 2) return card.due <= daysElapsed;
                        return false;
                    }
                    default:
                        return false;
                }
            }
            case "added": {
                const days = Number(val);
                if (!Number.isFinite(days)) return false;
                return Math.floor(note.id / 1000) >= now - days * DAY;
            }
            case "edited": {
                const days = Number(val);
                if (!Number.isFinite(days)) return false;
                return note.mtimeSecs >= now - days * DAY;
            }
            case "rated": {
                const parts = val.split(":");
                const days = Number(parts[0]);
                if (!Number.isFinite(days)) return false;
                if (card.lastReviewTimeSecs == null) return false;
                if (card.lastReviewTimeSecs < now - days * DAY) return false;
                if (parts[1] !== undefined) {
                    const rating = Number(parts[1]);
                    if (rating === 1) return card.lapses > 0;
                    if (rating === 4) return card.easeFactor >= 2500;
                }
                return true;
            }
            case "introduced": {
                const days = Number(val);
                if (!Number.isFinite(days)) return false;
                if (card.lastReviewTimeSecs == null) return false;
                return card.ctype === 2 && card.lastReviewTimeSecs >= now - days * DAY;
            }
            case "resched":
                return card.customData === "rescheduled";
            case "prop": {
                const m = val.trim().toLowerCase();
                const dueMatch = m.startsWith("due=") || m.startsWith("due>") || m.startsWith("due<");
                if (!dueMatch) return false;
                const op = m[3];
                const n = Number(m.slice(4));
                if (!Number.isFinite(n)) return false;
                let dayOffset: number | null = null;
                if (card.queue === 2) dayOffset = card.due - daysElapsed;
                else if (card.queue === 1) dayOffset = card.due <= now ? 0 : Math.ceil((card.due - now) / DAY);
                if (dayOffset == null) return false;
                if (op === "=") return dayOffset === n;
                if (op === ">") return dayOffset > n;
                return dayOffset < n;
            }
            case "did": {
                const ids = val.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
                return ids.includes(card.deckId);
            }
            case "mid":
                return Number(val) === note.notetypeId;
            case "nid": {
                const ids = val.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
                return ids.includes(note.id);
            }
            case "cid": {
                const ids = val.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
                return ids.includes(card.id);
            }
            default: {
                const field = notetype?.fields.find((f) => f.name.toLowerCase() === key);
                if (field) {
                    const text = stripHtmlLocally(note.fields[field.ord] ?? "");
                    return wildcardMatch(text, val);
                }
                const haystack = [
                    sortFieldText(note, notetype),
                    ...note.fields.map((f) => stripHtmlLocally(f)),
                    note.tags.join(" "),
                    deck?.name ?? "",
                    notetype?.name ?? "",
                ].join(" ");
                return wildcardMatch(haystack, term);
            }
        }
    };

    const matchesSearch = (search: string, ctx: EvalContext): boolean => {
        const terms = tokenize(search);
        for (const term of terms) {
            if (term.toLowerCase() === "or") continue;
            if (!countMatches(ctx, term)) return false;
        }
        return true;
    };

    const makeContext = (card: BrowseCard, note: BrowseNote, daysElapsed: number, now: number): EvalContext => ({
        card,
        note,
        notetype: notetypeById.get(note.notetypeId),
        deck: deckById.get(card.deckId),
        daysElapsed,
        now,
    });

    const snapshotNow = () => {
        const t = timing();
        return { daysElapsed: t.daysElapsed, now: nowSecs() };
    };

    const search = (searchText: string, notesMode: boolean): number[] => {
        const { daysElapsed, now } = snapshotNow();
        if (notesMode) {
            const out: number[] = [];
            for (const note of notes.values()) {
                const noteCards = Array.from(cards.values()).filter((c) => c.noteId === note.id);
                if (noteCards.length === 0) continue;
                if (noteCards.some((card) => matchesSearch(searchText, makeContext(card, note, daysElapsed, now)))) {
                    out.push(note.id);
                }
            }
            return out;
        }
        const out: number[] = [];
        for (const card of cards.values()) {
            const note = notes.get(card.noteId);
            if (!note) continue;
            if (matchesSearch(searchText, makeContext(card, note, daysElapsed, now))) {
                out.push(card.id);
            }
        }
        return out;
    };

    /* ---- deck / tag trees ------------------------------------------------ */

    const buildDeckTree = (): DeckTreeNodeData[] => {
        const byParent = new Map<number, MockDeck[]>();
        for (const deck of deckById.values()) {
            const list = byParent.get(deck.parentId) ?? [];
            list.push(deck);
            byParent.set(deck.parentId, list);
        }
        for (const list of byParent.values()) list.sort((a, b) => codepointCompare(a.name, b.name));
        const build = (deck: MockDeck): DeckTreeNodeData => {
            const localName = deck.name.split("::").pop() ?? deck.name;
            const name = deck.name;
            const children = (byParent.get(deck.deckId) ?? []).map((child) => build(child));
            const own = Array.from(cards.values()).filter((c) => c.deckId === deck.deckId);
            return {
                deckId: deck.deckId,
                name,
                localName,
                level: name.split("::").length,
                collapsed: deckCollapsed.get(deck.deckId) ?? false,
                filtered: deck.filtered,
                newCount: own.filter((c) => c.queue >= 0 && isNew(c)).length,
                learnCount: own.filter((c) => c.queue >= 0 && c.ctype === 1).length,
                reviewCount: own.filter((c) => c.queue >= 0 && c.ctype === 2).length,
                totalInDeck: own.length,
                children,
            };
        };
        return (byParent.get(0) ?? []).map((deck) => build(deck));
    };

    const buildTagTree = (): TagTreeNodeData[] => {
        interface Node {
            name: string;
            children: Map<string, Node>;
        }
        const roots = new Map<string, Node>();
        for (const note of notes.values()) {
            for (const tag of note.tags) {
                const parts = tag.split("::").filter(Boolean);
                let level = roots;
                let path = "";
                for (const part of parts) {
                    path = path ? `${path}::${part}` : part;
                    let node = level.get(part);
                    if (!node) {
                        node = { name: path, children: new Map() };
                        level.set(part, node);
                    }
                    level = node.children;
                }
            }
        }
        const toData = (node: Node, level: number): TagTreeNodeData => {
            const localName = node.name.split("::").pop() ?? node.name;
            const children = Array.from(node.children.values())
                .sort((a, b) => codepointCompare(a.name, b.name))
                .map((child) => toData(child, level + 1));
            return {
                name: node.name,
                localName,
                level,
                collapsed: tagCollapsed.get(node.name) ?? false,
                children,
            };
        };
        return Array.from(roots.values())
            .sort((a, b) => codepointCompare(a.name, b.name))
            .map((node) => toData(node, 1));
    };

    const nextNoteId = (): number => {
        const maxId = Math.max(0, ...Array.from(notes.keys()));
        return Math.max(Date.now(), maxId + 1);
    };

    const nextCardId = (): number => {
        const maxId = Math.max(0, ...Array.from(cards.keys()));
        return Math.max(Date.now() + 1, maxId + 1);
    };

    const nextNewPosition = (deckId: number): number => {
        const positions = Array.from(cards.values())
            .filter((c) => c.deckId === deckId && c.queue === 0)
            .map((c) => c.due);
        return positions.length ? Math.max(...positions) + 1 : 1;
    };

    const findNote = (noteId: number): BrowseNote => {
        const note = notes.get(noteId);
        if (!note) throw new Error("笔记不存在。");
        return note;
    };

    const touchNote = (note: BrowseNote) => {
        note.mtimeSecs = Math.max(note.mtimeSecs, nowSecs());
    };

    const source: BrowseDataSource = {
        kind: "mock",

        async searchCards(searchText: string) {
            return search(searchText, false);
        },

        async searchNotes(searchText: string) {
            return search(searchText, true);
        },

        async getCard(cardId: number): Promise<BrowseCard> {
            const card = cards.get(cardId);
            if (!card) throw new Error("卡片不存在。");
            return { ...card, memoryState: card.memoryState ? { ...card.memoryState } : undefined };
        },

        async getNote(noteId: number): Promise<BrowseNote> {
            const note = findNote(noteId);
            return { ...note, tags: [...note.tags], fields: [...note.fields] };
        },

        async getNotetype(notetypeId: number): Promise<BrowseNotetype> {
            const nt = notetypeById.get(notetypeId);
            if (!nt) throw new Error("笔记模板不存在。");
            return { ...nt, fields: nt.fields.map((f) => ({ ...f })), templates: nt.templates.map((t) => ({ ...t })) };
        },

        async getNotetypeNames(): Promise<BrowseNotetypeName[]> {
            return [...NOTETYPES]
                .sort((a, b) => codepointCompare(a.name, b.name))
                .map((nt) => ({ id: nt.id, name: nt.name }));
        },

        async getDeckTree(): Promise<DeckTreeNodeData[]> {
            return buildDeckTree();
        },

        async getTagTree(): Promise<TagTreeNodeData[]> {
            return buildTagTree();
        },

        async getTiming(): Promise<TimingInfo> {
            return timing();
        },

        async htmlToText(html: string): Promise<string> {
            return stripHtmlLocally(html);
        },

        async renderCard(cardId: number): Promise<RenderedCard> {
            const card = cards.get(cardId);
            if (!card) throw new Error("卡片不存在。");
            const note = findNote(card.noteId);
            const nt = notetypeById.get(note.notetypeId);
            const field = (ord: number) => note.fields[ord] ?? "";
            let front: string;
            let back: string;
            if (nt?.kind === "KIND_CLOZE") {
                front = field(0).split("（　）").join("[…]").split("[]").join("[…]");
                back = `${front}<hr id="answer">${field(1)}`;
            } else if (card.templateIdx === 1 && note.fields.length > 1) {
                front = field(1);
                back = `${field(1)}<hr id="answer">${field(0)}`;
            } else {
                front = field(0);
                back = `${field(0)}<hr id="answer">${field(1)}`;
            }
            return {
                questionHtml: front,
                answerHtml: back,
                css: nt?.css ?? MOCK_CSS,
                isEmpty: front.trim() === "",
            };
        },

        async cardsOfNote(noteId: number): Promise<number[]> {
            return Array.from(cards.values())
                .filter((c) => c.noteId === noteId)
                .sort((a, b) => a.templateIdx - b.templateIdx || a.id - b.id)
                .map((c) => c.id);
        },

        async newNote(notetypeId: number): Promise<BrowseNote> {
            const nt = notetypeById.get(notetypeId);
            if (!nt) throw new Error("笔记模板不存在。");
            return {
                id: 0,
                guid: "",
                notetypeId,
                mtimeSecs: 0,
                tags: [],
                fields: Array.from({ length: nt.fields.length }, () => ""),
            };
        },

        async addNote(note: BrowseNote, deckId: number): Promise<number> {
            return mutate("添加笔记", () => {
                const nt = notetypeById.get(note.notetypeId);
                if (!nt) throw new Error("笔记模板不存在。");
                const deck = deckById.get(deckId);
                if (!deck) throw new Error("牌组不存在。");
                if (deck.filtered) throw new Error("不能手动移动卡片到筛选牌组。");
                const id = nextNoteId();
                const stored: BrowseNote = {
                    id,
                    guid: note.guid || `mock-${id.toString(36)}`,
                    notetypeId: note.notetypeId,
                    mtimeSecs: nowSecs(),
                    tags: [...note.tags],
                    fields: [...note.fields],
                };
                notes.set(id, stored);
                for (const template of nt.templates) {
                    const cid = nextCardId();
                    cards.set(cid, {
                        id: cid,
                        noteId: id,
                        deckId,
                        templateIdx: template.ord,
                        mtimeSecs: nowSecs(),
                        usn: -1,
                        ctype: 0,
                        queue: 0,
                        due: nextNewPosition(deckId),
                        interval: 0,
                        easeFactor: 0,
                        reps: 0,
                        lapses: 0,
                        remainingSteps: 0,
                        originalDue: 0,
                        originalDeckId: 0,
                        flags: 0,
                        customData: "",
                    });
                }
                return id;
            });
        },

        async updateNotes(list: BrowseNote[]): Promise<void> {
            if (list.length === 0) return;
            mutate("编辑笔记", () => {
                for (const incoming of list) {
                    const note = findNote(incoming.id);
                    note.fields = [...incoming.fields];
                    note.tags = [...incoming.tags];
                    touchNote(note);
                }
            });
        },

        async removeNotes(noteIds: number[]): Promise<void> {
            if (noteIds.length === 0) return;
            mutate("删除笔记", () => {
                for (const nid of noteIds) {
                    notes.delete(nid);
                    for (const [cid, card] of Array.from(cards.entries())) {
                        if (card.noteId === nid) cards.delete(cid);
                    }
                }
            });
        },

        async removeCards(cardIds: number[]): Promise<void> {
            if (cardIds.length === 0) return;
            mutate("移除卡片", () => {
                for (const cid of cardIds) cards.delete(cid);
            });
        },

        async setDeck(cardIds: number[], deckId: number): Promise<void> {
            if (cardIds.length === 0) return;
            const deck = deckById.get(deckId);
            if (!deck) throw new Error("牌组不存在。");
            if (deck.filtered) throw new Error("不能手动移动卡片到筛选牌组。");
            mutate("更改所属牌组", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    card.deckId = deckId;
                    card.originalDeckId = 0;
                    card.originalDue = 0;
                    card.mtimeSecs = nowSecs();
                }
            });
        },

        async setFlag(cardIds: number[], flag: number): Promise<void> {
            if (cardIds.length === 0) return;
            mutate(flag === 0 ? "清除旗标" : "设置旗标", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    card.flags = (card.flags & ~0b111) | (flag & 0b111);
                    card.mtimeSecs = nowSecs();
                }
            });
        },

        async buryOrSuspend(cardIds: number[], mode: SuspendMode): Promise<void> {
            if (cardIds.length === 0) return;
            mutate(mode === "suspend" ? "暂停卡片" : "搁置卡片", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    if (mode === "suspend") {
                        if (card.queue !== -1) {
                            card.queue = -1;
                            card.mtimeSecs = nowSecs();
                        }
                    } else if (card.queue !== -2 && card.queue !== -3) {
                        card.queue = -2;
                        card.mtimeSecs = nowSecs();
                    }
                }
            });
        },

        async restoreCards(cardIds: number[]): Promise<void> {
            if (cardIds.length === 0) return;
            mutate("取消暂停/搁置", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card || card.queue >= 0) continue;
                    card.queue = card.ctype === 0 ? 0 : card.ctype === 1 ? 1 : 2;
                    card.mtimeSecs = nowSecs();
                }
            });
        },

        async addNoteTags(noteIds: number[], tags: string): Promise<void> {
            if (noteIds.length === 0 || !tags.trim()) return;
            mutate("添加标签", () => {
                for (const nid of noteIds) {
                    const note = findNote(nid);
                    addTagsToNote(note, tags);
                    touchNote(note);
                }
            });
        },

        async removeNoteTags(noteIds: number[], tags: string): Promise<void> {
            if (noteIds.length === 0 || !tags.trim()) return;
            const toRemove = new Set(tags.split(/\s+/).map((t) => t.trim().toLowerCase()).filter(Boolean));
            mutate("删除标签", () => {
                for (const nid of noteIds) {
                    const note = findNote(nid);
                    note.tags = note.tags.filter((t) => !toRemove.has(t.toLowerCase()));
                    touchNote(note);
                }
            });
        },

        async clearUnusedTags(): Promise<void> {
            // Tags are derived from notes in the mock, so there is nothing to clear.
        },

        async findAndReplace(args: FindAndReplaceArgs): Promise<number> {
            if (args.noteIds.length === 0 || args.search === "") return 0;
            let total = 0;
            mutate("查找并替换", () => {
                for (const nid of args.noteIds) {
                    const note = notes.get(nid);
                    if (!note) continue;
                    const nt = notetypeById.get(note.notetypeId);
                    const targetIdx = args.fieldName
                        ? nt?.fields.find((f) => f.name === args.fieldName)?.ord ?? -1
                        : -1;
                    note.fields = note.fields.map((field, idx) => {
                        if (args.fieldName && idx !== targetIdx) return field;
                        if (args.regex) {
                            try {
                                const re = new RegExp(args.search, args.matchCase ? "g" : "gi");
                                return field.replace(re, (...m: unknown[]) => {
                                    total += 1;
                                    return String(args.replacement).replace(/\$(\d+)/g, (_all, g: string) => String(m[Number(g)] ?? ""));
                                });
                            } catch {
                                throw new Error("正则表达式无效。");
                            }
                        }
                        const hay = args.matchCase ? field : field.toLowerCase();
                        const needle = args.matchCase ? args.search : args.search.toLowerCase();
                        if (!needle) return field;
                        let out = "";
                        let pos = 0;
                        let idxFound = hay.indexOf(needle, pos);
                        while (idxFound >= 0) {
                            total += 1;
                            out += field.slice(pos, idxFound) + args.replacement;
                            pos = idxFound + needle.length;
                            idxFound = hay.indexOf(needle, pos);
                        }
                        out += field.slice(pos);
                        return out;
                    });
                    if (total > 0) touchNote(note);
                }
                if (total === 0) {
                    // discard the no-op undo entry
                    undoStack.pop();
                }
            });
            return total;
        },

        async undo(): Promise<void> {
            const entry = undoStack.pop();
            if (!entry) return;
            redoStack.push({ label: entry.label, snapshot: snapshot() });
            restore(entry.snapshot);
        },

        async redo(): Promise<void> {
            const entry = redoStack.pop();
            if (!entry) return;
            undoStack.push({ label: entry.label, snapshot: snapshot() });
            restore(entry.snapshot);
        },

        async getUndoStatus(): Promise<UndoInfo> {
            return {
                undo: undoStack.length ? undoStack[undoStack.length - 1].label : "",
                redo: redoStack.length ? redoStack[redoStack.length - 1].label : "",
            };
        },

        /* ---- scheduling operations ---- */

        async setDueDate(cardIds: number[], days: string): Promise<void> {
            if (cardIds.length === 0) return;
            const match = /^(\d+)(?:-(\d+))?(!)?$/.exec(days.trim());
            if (!match) throw new Error("无效的到期日。请输入天数，例如 3、3-7 或 1!。");
            const min = Number(match[1]);
            const max = match[2] !== undefined ? Number(match[2]) : min;
            const forceReset = Boolean(match[3]);
            const lo = Math.min(min, max);
            const hi = Math.max(min, max);
            const picked = lo + Math.floor(Math.random() * (hi - lo + 1));
            const { daysElapsed } = timing();
            mutate("设置到期日", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    card.ctype = 2;
                    card.queue = 2;
                    card.originalDeckId = 0;
                    card.originalDue = 0;
                    card.remainingSteps = 0;
                    card.due = daysElapsed + picked;
                    card.interval = forceReset ? 1 : Math.max(card.interval, 1);
                    if (!card.easeFactor) card.easeFactor = 2500;
                    card.mtimeSecs = nowSecs();
                }
            });
        },

        async gradeNow(cardIds: number[], rating: GradeRating): Promise<void> {
            if (cardIds.length === 0) return;
            const dayMap: Record<GradeRating, number> = { AGAIN: 1, HARD: 2, GOOD: 4, EASY: 7 };
            const { daysElapsed } = timing();
            const now = nowSecs();
            mutate("立即评分", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    const days = dayMap[rating];
                    card.ctype = 2;
                    card.queue = 2;
                    card.remainingSteps = 0;
                    card.due = daysElapsed + days;
                    card.interval = days;
                    if (!card.easeFactor) card.easeFactor = 2500;
                    if (rating === "AGAIN") {
                        card.lapses += 1;
                        card.easeFactor = Math.max(1300, card.easeFactor - 200);
                    } else if (rating === "HARD") {
                        card.easeFactor = Math.max(1300, card.easeFactor - 150);
                    } else if (rating === "EASY") {
                        card.easeFactor += 150;
                    }
                    card.reps += 1;
                    card.lastReviewTimeSecs = now;
                    card.mtimeSecs = now;
                }
            });
        },

        async resetCards(
            cardIds: number[],
            opts: { restorePosition: boolean; resetCounts: boolean },
        ): Promise<void> {
            if (cardIds.length === 0) return;
            mutate("重置卡片", () => {
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    card.ctype = 0;
                    card.queue = 0;
                    card.interval = 0;
                    card.easeFactor = 0;
                    card.remainingSteps = 0;
                    card.originalDeckId = 0;
                    card.originalDue = 0;
                    card.due =
                        opts.restorePosition && card.originalPosition != null
                            ? card.originalPosition
                            : nextNewPosition(card.deckId);
                    if (opts.resetCounts) {
                        card.reps = 0;
                        card.lapses = 0;
                        card.lastReviewTimeSecs = undefined;
                    }
                    card.mtimeSecs = nowSecs();
                }
            });
        },

        async resetCardsDefaults(): Promise<{ restorePosition: boolean; resetCounts: boolean }> {
            return { restorePosition: false, resetCounts: true };
        },

        async repositionDefaults(): Promise<{ random: boolean; shift: boolean }> {
            return { random: false, shift: false };
        },

        async sortCards(
            cardIds: number[],
            opts: { startingFrom: number; stepSize: number; randomize: boolean; shiftExisting: boolean },
        ): Promise<number> {
            if (cardIds.length === 0) return 0;
            const sorted = cardIds
                .map((cid) => cards.get(cid))
                .filter((c): c is BrowseCard => !!c)
                .sort((a, b) => a.due - b.due || a.id - b.id);
            if (opts.randomize) {
                for (let i = sorted.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
                }
            }
            mutate("重排位置", () => {
                let position = Math.max(0, opts.startingFrom);
                const step = Math.max(1, opts.stepSize);
                for (const card of sorted) {
                    if (opts.shiftExisting) {
                        for (const other of cards.values()) {
                            if (other.deckId === card.deckId && other.id !== card.id && other.queue === 0 && other.due >= position) {
                                other.due += step;
                            }
                        }
                    }
                    card.queue = 0;
                    card.ctype = 0;
                    card.due = position;
                    card.mtimeSecs = nowSecs();
                    position += step;
                }
            });
            return sorted.length;
        },

        /* ---- note type change ---- */

        async getSingleNotetypeOfNotes(noteIds: number[]): Promise<number> {
            const ids = new Set<number>();
            for (const nid of noteIds) {
                const note = notes.get(nid);
                if (!note) throw new Error("笔记不存在。");
                ids.add(note.notetypeId);
            }
            if (ids.size === 0) throw new Error("未选中笔记。");
            if (ids.size > 1) throw new Error("选中的笔记使用了不同的笔记模板。");
            return Array.from(ids)[0];
        },

        async getChangeNotetypeInfo(oldNotetypeId: number, newNotetypeId: number): Promise<ChangeNotetypeInfoData> {
            const oldNt = notetypeById.get(oldNotetypeId);
            const newNt = notetypeById.get(newNotetypeId);
            if (!oldNt || !newNt) throw new Error("笔记模板不存在。");
            const isCloze = oldNt.kind === "KIND_CLOZE" || newNt.kind === "KIND_CLOZE";
            const newFields = newNt.fields.map((f) => oldNt.fields.findIndex((o) => o.name === f.name));
            const newTemplates = isCloze
                ? []
                : newNt.templates.map((t) => oldNt.templates.findIndex((o) => o.name === t.name));
            return {
                oldFieldNames: oldNt.fields.map((f) => f.name),
                oldTemplateNames: oldNt.templates.map((t) => t.name),
                newFieldNames: newNt.fields.map((f) => f.name),
                newTemplateNames: newNt.templates.map((t) => t.name),
                oldNotetypeName: oldNt.name,
                input: {
                    noteIds: [],
                    newFields,
                    newTemplates,
                    oldNotetypeId,
                    newNotetypeId,
                    currentSchema: Date.now(),
                    oldNotetypeName: oldNt.name,
                    isCloze,
                },
            };
        },

        async changeNotetype(request: ChangeNotetypeRequestData): Promise<void> {
            const oldNt = notetypeById.get(request.oldNotetypeId);
            const newNt = notetypeById.get(request.newNotetypeId);
            if (!oldNt || !newNt) throw new Error("笔记模板不存在。");
            mutate("更改笔记模板", () => {
                for (const nid of request.noteIds) {
                    const note = notes.get(nid);
                    if (!note) continue;
                    if (note.notetypeId !== request.oldNotetypeId) {
                        throw new Error("选中的笔记使用了不同的笔记模板。");
                    }
                    const oldFields = [...note.fields];
                    note.fields = newNt.fields.map((_f, newIdx) => {
                        const oldIdx = request.newFields[newIdx] ?? -1;
                        return oldIdx >= 0 ? oldFields[oldIdx] ?? "" : "";
                    });
                    note.notetypeId = newNt.id;
                    const oldCards = Array.from(cards.values()).filter((c) => c.noteId === nid);
                    const deckId = oldCards[0]?.deckId ?? 1;
                    for (const oc of oldCards) cards.delete(oc.id);
                    newNt.templates.forEach((template, newIdx) => {
                        const oldTplIdx = request.newTemplates[newIdx] ?? -1;
                        const src = oldTplIdx >= 0 ? oldCards.find((c) => c.templateIdx === oldTplIdx) : undefined;
                        const cid = nextCardId();
                        cards.set(cid, {
                            id: cid,
                            noteId: nid,
                            deckId,
                            templateIdx: template.ord,
                            mtimeSecs: nowSecs(),
                            usn: -1,
                            ctype: src?.ctype ?? 0,
                            queue: src?.queue ?? 0,
                            due: src?.due ?? nextNewPosition(deckId),
                            interval: src?.interval ?? 0,
                            easeFactor: src?.easeFactor ?? 0,
                            reps: src?.reps ?? 0,
                            lapses: src?.lapses ?? 0,
                            remainingSteps: 0,
                            originalDue: 0,
                            originalDeckId: 0,
                            flags: src?.flags ?? 0,
                            customData: "",
                        });
                    });
                    touchNote(note);
                }
            });
        },

        /* ---- export ---- */

        async exportCsv(kind: "notes" | "cards", opts: ExportCsvOptions): Promise<ExportCsvResult> {
            const lines: string[] = [];
            if (kind === "notes") {
                let noteIds: number[];
                if (opts.wholeCollection) noteIds = Array.from(notes.keys());
                else if (opts.scope === "selected" && opts.noteIds.length > 0) noteIds = opts.noteIds;
                else noteIds = opts.noteIds;
                for (const nid of noteIds) {
                    const note = notes.get(nid);
                    if (!note) continue;
                    const nt = notetypeById.get(note.notetypeId);
                    const cells: string[] = note.fields.map((f) => (opts.withHtml ? f : stripHtmlLocally(f)));
                    if (opts.withTags) cells.push(note.tags.join(" "));
                    if (opts.withDeck) {
                        const card = Array.from(cards.values()).find((c) => c.noteId === nid);
                        cells.push(card ? deckById.get(card.deckId)?.name ?? "" : "");
                    }
                    if (opts.withNotetype) cells.push(nt?.name ?? "");
                    if (opts.withGuid) cells.push(note.guid);
                    lines.push(cells.map(csvCell).join(","));
                }
            } else {
                const cardIds = opts.wholeCollection ? Array.from(cards.keys()) : opts.cardIds;
                for (const cid of cardIds) {
                    const card = cards.get(cid);
                    if (!card) continue;
                    const note = notes.get(card.noteId);
                    if (!note) continue;
                    const nt = notetypeById.get(note.notetypeId);
                    let front = note.fields[0] ?? "";
                    let back = note.fields[1] ?? "";
                    if (card.templateIdx === 1 && note.fields.length > 1) {
                        front = note.fields[1] ?? "";
                        back = note.fields[0] ?? "";
                    }
                    void nt;
                    const cells = opts.withHtml ? [front, back] : [stripHtmlLocally(front), stripHtmlLocally(back)];
                    lines.push(cells.map(csvCell).join(","));
                }
            }
            const text = lines.length ? lines.join("\n") + "\n" : "";
            return { count: lines.length, bytes: new TextEncoder().encode(text) };
        },

        /* ---- sidebar operations ---- */

        async renameTag(currentPrefix: string, newPrefix: string): Promise<number> {
            const prefix = currentPrefix.trim();
            const nextPrefix = newPrefix.trim();
            if (!prefix || !nextPrefix) throw new Error("标签名称不能为空。");
            const p = prefix.toLowerCase();
            const isMatch = (tag: string) => {
                const l = tag.toLowerCase();
                return l === p || l.startsWith(p + "::");
            };
            let count = 0;
            for (const note of notes.values()) if (note.tags.some(isMatch)) count++;
            if (count === 0) return 0;
            mutate("重命名标签", () => {
                for (const note of notes.values()) {
                    let changed = false;
                    const seen = new Set<string>();
                    const nextTags: string[] = [];
                    for (const tag of note.tags) {
                        const out = isMatch(tag) ? nextPrefix + tag.slice(prefix.length) : tag;
                        if (out !== tag) changed = true;
                        const key = out.toLowerCase();
                        if (!seen.has(key)) {
                            seen.add(key);
                            nextTags.push(out);
                        }
                    }
                    if (changed) {
                        note.tags = nextTags;
                        touchNote(note);
                    }
                }
            });
            return count;
        },

        async removeTag(tag: string): Promise<number> {
            const prefix = tag.trim();
            if (!prefix) return 0;
            const p = prefix.toLowerCase();
            const isMatch = (t: string) => {
                const l = t.toLowerCase();
                return l === p || l.startsWith(p + "::");
            };
            let count = 0;
            for (const note of notes.values()) if (note.tags.some(isMatch)) count++;
            if (count === 0) return 0;
            mutate("删除标签", () => {
                for (const note of notes.values()) {
                    const before = note.tags.length;
                    note.tags = note.tags.filter((t) => !isMatch(t));
                    if (note.tags.length !== before) touchNote(note);
                }
            });
            return count;
        },

        async renameDeck(deckId: number, newName: string): Promise<void> {
            const target = deckById.get(deckId);
            if (!target) throw new Error("牌组不存在。");
            const trimmed = newName.trim();
            if (!trimmed) throw new Error("名称不能为空。");
            if (trimmed.split("::").some((p) => !p.trim())) throw new Error("牌组名称无效。");
            if (Array.from(deckById.values()).some((d) => d.deckId !== deckId && d.name === trimmed)) {
                throw new Error("名称已存在。");
            }
            mutate("重命名牌组", () => {
                const oldName = target.name;
                for (const d of deckById.values()) {
                    if (d.deckId === deckId) d.name = trimmed;
                    else if (d.name.startsWith(oldName + "::")) d.name = trimmed + d.name.slice(oldName.length);
                }
                const ordered = Array.from(deckById.values()).sort(
                    (a, b) => a.name.split("::").length - b.name.split("::").length,
                );
                for (const d of ordered) {
                    const parentName = d.name.split("::").slice(0, -1).join("::");
                    if (!parentName) {
                        d.parentId = 0;
                    } else {
                        const parent = ordered.find((p) => p.deckId !== d.deckId && p.name === parentName);
                        d.parentId = parent ? parent.deckId : 0;
                    }
                }
            });
        },

        async removeDeck(deckId: number): Promise<number> {
            if (!deckById.has(deckId)) return 0;
            if (deckId === 1) throw new Error("不能删除默认牌组。");
            const targets = new Set<number>();
            const collect = (id: number) => {
                targets.add(id);
                for (const d of deckById.values()) if (d.parentId === id) collect(d.deckId);
            };
            collect(deckId);
            return mutate("删除牌组", () => {
                let removedCards = 0;
                for (const [cid, c] of Array.from(cards.entries())) {
                    if (targets.has(c.deckId)) {
                        cards.delete(cid);
                        removedCards += 1;
                    }
                }
                for (const t of targets) deckById.delete(t);
                for (const [nid, n] of Array.from(notes.entries())) {
                    void n;
                    if (!Array.from(cards.values()).some((c) => c.noteId === nid)) notes.delete(nid);
                }
                return removedCards;
            });
        },

        async getFilteredDeckOrderLabels(): Promise<string[]> {
            return [...MOCK_ORDER_LABELS];
        },

        async createFilteredDeck(opts: FilteredDeckOptions): Promise<number> {
            const trimmed = opts.name.trim();
            if (!trimmed) throw new Error("牌组名称不能为空。");
            if (!opts.search.trim()) throw new Error("搜索条件不能为空。");
            if (Array.from(deckById.values()).some((d) => d.name === trimmed)) {
                throw new Error("名称已存在。");
            }
            return mutate("创建筛选牌组", () => {
                const id = Math.max(1000, ...Array.from(deckById.keys())) + 1;
                deckById.set(id, { deckId: id, name: trimmed, parentId: 0, filtered: true });
                return id;
            });
        },
    };


    return source;
}
