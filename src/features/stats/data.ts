/**
 * Data access for the statistics window. All calls go through the shared Anki
 * core client (src/core/index.ts); shapes are plain camelCase objects.
 */
import { anki } from "../../core/index";
import type { DeckOption, DeckState, GraphPreferences, GraphsResponse } from "./types";

export const DEFAULT_GRAPH_PREFERENCES: GraphPreferences = {
    calendarFirstDayOfWeek: "SUNDAY",
    cardCountsSeparateInactive: true,
    browserLinksSupported: true,
    futureDueShowBacklog: true,
};

/** Fetch the graph data for a search query. `days = 0` means all history. */
export async function fetchGraphs(search: string, days: number): Promise<GraphsResponse> {
    return await anki.rpc<GraphsResponse>("StatsService", "Graphs", { search, days });
}

export async function fetchGraphPreferences(): Promise<GraphPreferences> {
    const prefs = await anki.rpc<Partial<GraphPreferences>>("StatsService", "GetGraphPreferences", {});
    return { ...DEFAULT_GRAPH_PREFERENCES, ...prefs };
}

/** Persist graph preferences (best effort; failures are ignored by callers). */
export async function saveGraphPreferences(prefs: GraphPreferences): Promise<void> {
    await anki.rpc("StatsService", "SetGraphPreferences", prefs);
}

interface WireDeckNode {
    deckId?: number;
    name?: string;
    level?: number;
    filtered?: boolean;
    children?: WireDeckNode[];
}

interface WireDeck {
    id?: number;
    name?: string;
}

function flattenDeckTree(root: WireDeckNode | null | undefined): DeckOption[] {
    const out: DeckOption[] = [];
    const walk = (node: WireDeckNode, parentName: string, depth: number) => {
        const leaf = node.name ?? "";
        const fullName = parentName && leaf ? `${parentName}::${leaf}` : leaf;
        const id = node.deckId ?? 0;
        // The synthetic root node has deckId 0 and an empty name.
        if (id > 0) {
            out.push({ id, name: fullName, depth });
        }
        for (const child of node.children ?? []) walk(child, fullName, depth + 1);
    };
    if (!root) return out;
    if ((root.deckId ?? 0) === 0) {
        for (const child of root.children ?? []) walk(child, "", 0);
    } else {
        walk(root, "", 0);
    }
    return out;
}

/** Load the deck list (for the footer chooser) and the collection's current deck. */
export async function fetchDecks(): Promise<DeckState> {
    const [tree, current] = await Promise.all([
        anki.rpc<WireDeckNode>("DecksService", "DeckTree", { now: Date.now() }),
        anki.rpc<WireDeck>("DecksService", "GetCurrentDeck", {}).catch(() => null),
    ]);
    const decks = flattenDeckTree(tree);
    const currentDeckId = current && typeof current.id === "number" && current.id > 0 ? current.id : decks[0]?.id ?? null;
    const matched = decks.find((d) => d.id === currentDeckId);
    const currentDeckName = matched?.name ?? current?.name ?? decks[0]?.name ?? "";
    return { decks, currentDeckId, currentDeckName };
}

/** Make `deckId` the collection's current deck (so `deck:current` resolves to it). */
export async function setCurrentDeck(deckId: number): Promise<void> {
    await anki.rpc("DecksService", "SetCurrentDeck", { did: deckId });
}

export function errorText(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string" && err) return err;
    return "未知错误";
}

