/**
 * CollectionBackend — the single seam between the UI shell and real Anki data.
 *
 * The shell never talks to wasm/RPC directly. A mock implementation is used
 * until the Anki runtime registers a real adapter via `setBackend()`
 * (e.g. from `src/core/bootstrap.ts`, see docs/frontend.md).
 */

export interface DeckCounts {
    /** New cards waiting to be learned (未学习). */
    new: number;
    /** Cards in learning (学习中). */
    learn: number;
    /** Cards due for review (待复习). */
    review: number;
}

export interface DeckTreeNode {
    id: number;
    /** Full deck name including parents, e.g. "日语::JLPT N2::词汇". */
    name: string;
    /** 1-based depth in the tree. */
    level: number;
    collapsed: boolean;
    filtered: boolean;
    children: DeckTreeNode[];
    counts: DeckCounts;
}

export interface DeckBrowserData {
    /** Top-level decks (children of the root node). */
    decks: DeckTreeNode[];
    /** Deck currently selected in the collection. */
    currentDeckId: number;
    /** Pre-formatted "今天在 X 内学习了 N 张卡片（…）" line. */
    studiedToday: string;
}

export interface OverviewData {
    deckId: number;
    deckName: string;
    filtered: boolean;
    description: string;
    counts: { new: number; learning: number; review: number };
    /** Counts of buried/suspended cards hidden from the due counts. */
    buried: { new: number; learning: number; review: number };
    hasBuried: boolean;
}

/**
 * Sync status colours follow Anki's toolbar:
 *   idle    -> not signed in / nothing to sync (plain)
 *   normal  -> normal sync required (green)
 *   full    -> full sync required (red)
 *   syncing -> spinner running
 *   error   -> last sync failed (red)
 */
export type SyncStatus = "idle" | "normal" | "full" | "syncing" | "error";

export interface SyncState {
    status: SyncStatus;
    message?: string;
    /** Account name shown in the sync dialog, if signed in. */
    account?: string;
}

export interface CollectionBackend {
    readonly id: string;
    getDeckBrowser(): Promise<DeckBrowserData>;
    getOverview(deckId: number): Promise<OverviewData>;
    selectDeck(deckId: number): Promise<void>;
    createDeck(name: string): Promise<number>;
    renameDeck(deckId: number, name: string): Promise<void>;
    deleteDeck(deckId: number): Promise<void>;
    /** Optional: persist collapsed state of the deck tree. */
    setDeckCollapsed?(deckId: number, collapsed: boolean): Promise<void>;
    /** Move a deck under a new parent deck (0 = top level). */
    reparentDeck?(deckId: number, newParentId: number): Promise<void>;
    getSyncState(): Promise<SyncState>;
    /** Run a sync; resolves with the new sync state. */
    sync(): Promise<SyncState>;
}

/** Deck id of Anki's built-in default deck. */
export const DEFAULT_DECK_ID = 1;

let activeBackend: CollectionBackend | null = null;
const backendListeners = new Set<(backend: CollectionBackend) => void>();

/**
 * Subscribe to backend registration. The store uses this so a real adapter
 * registered after module evaluation (e.g. from src/core/bootstrap.ts
 * `install()`) immediately replaces the mock backend.
 */
export function onBackendChange(listener: (backend: CollectionBackend) => void): () => void {
    backendListeners.add(listener);
    return () => {
        backendListeners.delete(listener);
    };
}

/** Register the real Anki adapter. Call before (or after) the app mounts. */
export function setBackend(backend: CollectionBackend | null): void {
    activeBackend = backend;
    if (backend) {
        for (const listener of backendListeners) listener(backend);
    }
}

/** Returns the registered backend, falling back to the built-in mock. */
export function getBackend(): CollectionBackend {
    if (!activeBackend) {
        // A runtime may inject an adapter before the store initialises.
        if (typeof window !== "undefined" && window.__ankiBackend) {
            activeBackend = window.__ankiBackend;
        } else {
            activeBackend = createDefaultMockBackend();
        }
    }
    return activeBackend;
}

/** @internal set by mockBackend.ts to avoid a static import cycle */
let mockFactory: (() => CollectionBackend) | null = null;

export function registerMockFactory(factory: () => CollectionBackend): void {
    mockFactory = factory;
}

function createDefaultMockBackend(): CollectionBackend {
    if (!mockFactory) {
        throw new Error("No mock backend factory registered");
    }
    return mockFactory();
}

export function isWindowKind(value: string): value is import("./store").WindowKind {
    return value === "add" || value === "browse" || value === "stats" || value === "deckOptions" || value === "pluginCatalog";
}
