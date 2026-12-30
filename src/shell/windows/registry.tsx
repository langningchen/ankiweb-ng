import { useAppStore, selectActiveDeckName } from "@/app/store";
import { AddWindow } from "./AddWindow";
import { BrowseWindow } from "./BrowseWindow";
import { StatsWindow } from "./StatsWindow";
import { DeckOptionsWindow } from "./DeckOptionsWindow";
import { PluginCatalogWindow } from "./PluginCatalogWindow";
import { __t } from "@/i18n";
import type { WindowDefinition } from "./types";
import type { WindowKind } from "@/app/store";

/**
 * Registry of separate Anki screens (添加 / 浏览 / 统计 / 牌组选项).
 * Each screen fills its browser window (popup) or the in-page ScreenLayer —
 * there are no fixed reference pixel sizes any more. App.tsx reads this map
 * for the component + accessible title only.
 */
export const windowRegistry: Record<WindowKind, WindowDefinition> = {
    add: {
        component: AddWindow,
        title: () => "添加",
    },
    browse: {
        component: BrowseWindow,
        title: () => "浏览",
    },
    stats: {
        component: StatsWindow,
        title: () => "统计",
    },
    pluginCatalog: {
        component: PluginCatalogWindow,
        title: () => __t("插件"),
    },
    deckOptions: {
        component: DeckOptionsWindow,
        title: (params) => {
            const state = useAppStore.getState();
            const deckId = params.deckId as number | undefined;
            if (deckId != null && state.activeDeckId === deckId) {
                const name = selectActiveDeckName(state);
                if (name) return `${name} 选项`;
            }
            const find = (nodes: typeof state.decks): string | null => {
                for (const node of nodes) {
                    if (node.id === deckId) return node.name;
                    const hit = find(node.children);
                    if (hit) return hit;
                }
                return null;
            };
            const name = find(state.decks) ?? (deckId != null && state.overview?.deckId === deckId ? state.overview.deckName : null) ?? selectActiveDeckName(state);
            return name ? `${name} 选项` : "牌组选项";
        },
    },
};

export { AddWindow, BrowseWindow, StatsWindow, DeckOptionsWindow, PluginCatalogWindow };
export type { WindowContentProps, WindowDefinition } from "./types";
