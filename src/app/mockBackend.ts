import { zhCN } from "@/locales";
import { DEFAULT_DECK_ID, registerMockFactory } from "./backend";
import type {
    CollectionBackend,
    DeckBrowserData,
    DeckCounts,
    DeckTreeNode,
    OverviewData,
    SyncState,
} from "./backend";

interface MockDeck {
    id: number;
    name: string;
    filtered?: boolean;
    counts: DeckCounts;
    description?: string;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function zeroCounts(): DeckCounts {
    return { new: 0, learn: 0, review: 0 };
}

/**
 * In-memory collection used for UI development and visual tests.
 * Data is intentionally shaped exactly like the real adapter will return.
 */
export function createMockBackend(): CollectionBackend {
    let nextId = 100;
    let currentDeckId = 12;
    let decks: MockDeck[] = [
        { id: 1, name: "系统默认", counts: { new: 0, learn: 0, review: 0 } },
        {
            id: 12,
            name: "日语::JLPT N2::词汇",
            counts: { new: 5, learn: 1, review: 9 },
            description: "JLPT N2 核心词汇。\n每天学习 20 张新卡片，复习时注意区分自动词与他动词。",
        },
        { id: 13, name: "日语::JLPT N2::语法", counts: { new: 3, learn: 0, review: 5 }, description: "N2 语法句型与例句。" },
        { id: 11, name: "日语::JLPT N2", counts: { new: 8, learn: 1, review: 14 } },
        { id: 14, name: "日语::日常会话", counts: { new: 4, learn: 2, review: 11 }, description: "日常会话常用表达。" },
        { id: 10, name: "日语", counts: { new: 12, learn: 3, review: 25 } },
        { id: 20, name: "英语::雅思核心词汇", counts: { new: 20, learn: 0, review: 43 }, description: "雅思高频词汇（Academic Word List）。" },
        { id: 21, name: "英语", counts: { new: 20, learn: 0, review: 43 } },
        { id: 30, name: "筛选牌组", filtered: true, counts: { new: 0, learn: 2, review: 7 }, description: "" },
        { id: 40, name: "中医::方剂学", counts: { new: 0, learn: 0, review: 0 } },
        { id: 41, name: "中医", counts: { new: 0, learn: 0, review: 0 } },
    ];
    // Collapse a couple of branches by default so the expand/collapse affordance is visible.
    const collapsedIds = new Set<number>([21, 41]);

    // Persisted study stats used for the "studied today" line.
    const studied = { cards: 27, seconds: 720 };

    function buildTree(): DeckTreeNode[] {
        const roots: DeckTreeNode[] = [];
        const byName = new Map<string, DeckTreeNode>();

        // Definition order keeps the tree stable across locales.
        for (const deck of decks) {
            const parts = deck.name.split("::");
            let parent: DeckTreeNode | null = null;
            let path = "";
            for (let i = 0; i < parts.length; i++) {
                path = i === 0 ? parts[i] : `${path}::${parts[i]}`;
                const existing = byName.get(path);
                if (existing) {
                    parent = existing;
                    continue;
                }
                const own = decks.find((d) => d.name === path);
                // Intermediate parents that are not real decks are synthesised.
                const node: DeckTreeNode = {
                    id: own ? own.id : -Math.abs(hashString(path)),
                    name: path,
                    level: i + 1,
                    collapsed: own ? collapsedIds.has(own.id) : false,
                    filtered: own?.filtered ?? false,
                    children: [],
                    counts: own ? { ...own.counts } : (parent ? { ...parent.counts } : zeroCounts()),
                };
                byName.set(path, node);
                (parent ? parent.children : roots).push(node);
                parent = node;
            }
        }
        return roots;
    }

    function hashString(text: string): number {
        let hash = 0;
        for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
        return hash;
    }

    function findDeck(deckId: number): MockDeck | undefined {
        return decks.find((d) => d.id === deckId);
    }

    async function buildDeckBrowserData(): Promise<DeckBrowserData> {
        return {
            decks: buildTree(),
            currentDeckId,
            studiedToday: zhCN.studiedToday(studied.cards, studied.seconds),
        };
    }

    async function buildOverview(deckId: number): Promise<OverviewData> {
        const deck = findDeck(deckId);
        if (!deck) {
            return {
                deckId,
                deckName: zhCN.decks.noDeck,
                filtered: false,
                description: "",
                counts: { new: 0, learning: 0, review: 0 },
                buried: { new: 0, learning: 0, review: 0 },
                hasBuried: false,
            };
        }
        return {
            deckId,
            deckName: deck.name,
            filtered: !!deck.filtered,
            description: deck.description ?? "",
            counts: { new: deck.counts.new, learning: deck.counts.learn, review: deck.counts.review },
            buried: { new: 0, learning: 0, review: 0 },
            hasBuried: false,
        };
    }

    function validateName(name: string): string {
        const trimmed = name.trim();
        if (!trimmed) throw new Error("名称不能为空。");
        if (trimmed.includes("::")) {
            // Keep support for nested creation when a parent exists.
            const parts = trimmed.split("::").map((p) => p.trim());
            if (parts.some((p) => !p)) throw new Error("牌组名称无效。");
            return parts.join("::");
        }
        return trimmed;
    }

    return {
        id: "mock",

        async getDeckBrowser() {
            await delay(0);
            return buildDeckBrowserData();
        },

        async getOverview(deckId) {
            return buildOverview(deckId);
        },

        async selectDeck(deckId) {
            if (findDeck(deckId)) currentDeckId = deckId;
        },

        async createDeck(rawName) {
            const name = validateName(rawName);
            if (decks.some((d) => d.name === name)) {
                throw new Error("名称已存在。");
            }
            const id = ++nextId;
            decks = [...decks, { id, name, counts: zeroCounts() }];
            currentDeckId = id;
            return DEFAULT_DECK_ID === id ? DEFAULT_DECK_ID : id;
        },

        async renameDeck(deckId, rawName) {
            const deck = findDeck(deckId);
            if (!deck) throw new Error("牌组不存在。");
            const name = validateName(rawName);
            const oldName = deck.name;
            if (decks.some((d) => d.id !== deckId && d.name === name)) {
                throw new Error("名称已存在。");
            }
            decks = decks.map((d) => {
                if (d.id === deckId) return { ...d, name };
                if (d.name.startsWith(`${oldName}::`)) return { ...d, name: `${name}${d.name.slice(oldName.length)}` };
                return d;
            });
        },

        async deleteDeck(deckId) {
            const deck = findDeck(deckId);
            if (!deck) return;
            const prefix = `${deck.name}::`;
            decks = decks.filter((d) => d.id !== deckId && !d.name.startsWith(prefix));
            if (currentDeckId === deckId || !findDeck(currentDeckId)) {
                currentDeckId = findDeck(DEFAULT_DECK_ID) ? DEFAULT_DECK_ID : (decks[0]?.id ?? DEFAULT_DECK_ID);
            }
        },

        async setDeckCollapsed(deckId, collapsed) {
            if (collapsed) collapsedIds.add(deckId);
            else collapsedIds.delete(deckId);
        },

        async reparentDeck(deckId, newParentId) {
            const deck = findDeck(deckId);
            if (!deck) throw new Error("牌组不存在。");
            const parent = newParentId ? findDeck(newParentId) : null;
            if (newParentId && !parent) throw new Error("目标牌组不存在。");
            if (parent && (parent.id === deck.id || parent.name.startsWith(`${deck.name}::`))) {
                throw new Error("不能将牌组移动到自身或其子牌组下。");
            }
            const oldName = deck.name;
            const base = oldName.split("::").pop() ?? oldName;
            const newName = parent ? `${parent.name}::${base}` : base;
            if (decks.some((d) => d.id !== deckId && d.name === newName)) throw new Error("名称已存在。");
            decks = decks.map((d) => {
                if (d.id === deckId) return { ...d, name: newName };
                if (d.name.startsWith(`${oldName}::`)) return { ...d, name: `${newName}${d.name.slice(oldName.length)}` };
                return d;
            });
        },

        async getSyncState(): Promise<SyncState> {
            return { status: "idle", account: "本地账户" };
        },

        async sync(): Promise<SyncState> {
            await delay(900);
            studied.cards += 0;
            return { status: "idle", account: "本地账户" };
        },
    };
}

registerMockFactory(createMockBackend);
