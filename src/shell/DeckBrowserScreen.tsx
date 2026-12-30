import { useCallback, useMemo, useState } from "react";
import { useAppStore } from "@/app/store";
import type { DeckTreeNode } from "@/app/backend";
import { zhCN } from "@/locales";
import { ContextMenu } from "@/ui";
import type { MenuEntry } from "@/ui";
import { DeckBrowser } from "./DeckBrowser";

function findByDeckId(nodes: DeckTreeNode[], deckId: number): DeckTreeNode | null {
    for (const node of nodes) {
        if (node.id === deckId) return node;
        const hit = findByDeckId(node.children, deckId);
        if (hit) return hit;
    }
    return null;
}

interface DeckMenuState {
    deckId: number;
    x: number;
    y: number;
}

/**
 * Store-connected deck browser screen. Owns the deck context menu
 * (重命名 / 选项 / 导出 / 删除), matching Anki's gear button menu.
 */
export function DeckBrowserScreen() {
    const decks = useAppStore((s) => s.decks);
    const currentDeckId = useAppStore((s) => s.currentDeckId);
    const studiedToday = useAppStore((s) => s.studiedToday);
    const loadingDecks = useAppStore((s) => s.loadingDecks);
    const deckDataLoaded = useAppStore((s) => s.deckDataLoaded);
    const openDeck = useAppStore((s) => s.openDeck);
    const toggleDeckCollapsed = useAppStore((s) => s.toggleDeckCollapsed);
    const setActiveDeck = useAppStore((s) => s.setActiveDeck);
    const openDialog = useAppStore((s) => s.openDialog);
    const openWindow = useAppStore((s) => s.openWindow);
    const reparentDeck = useAppStore((s) => s.reparentDeck);
    const notify = useAppStore((s) => s.notify);

    const [menu, setMenu] = useState<DeckMenuState | null>(null);

    const closeMenu = useCallback(() => setMenu(null), []);

    const menuDeck = useMemo(
        () => (menu ? findByDeckId(decks, menu.deckId) : null),
        [menu, decks],
    );

    const entries: MenuEntry[] = useMemo(() => {
        if (!menu || !menuDeck) return [];
        const deckId = menu.deckId;
        return [
            { id: "rename", label: zhCN.actions.rename, testId: "deck-menu-rename", onSelect: () => openDialog("renameDeck", { deckId }) },
            { id: "options", label: zhCN.actions.options, testId: "deck-menu-options", onSelect: () => openWindow("deckOptions", { deckId }) },
            { id: "export", label: zhCN.actions.export, testId: "deck-menu-export", onSelect: () => openDialog("export", { deckId }) },
            { id: "delete", label: zhCN.actions.delete, testId: "deck-menu-delete", onSelect: () => openDialog("deleteDeck", { deckId }) },
        ];
    }, [menu, menuDeck, openDialog, openWindow]);

    return (
        <>
            <DeckBrowser
                decks={decks}
                currentDeckId={currentDeckId}
                studiedToday={studiedToday}
                loading={loadingDecks && !deckDataLoaded}
                onOpenDeck={(deckId) => {
                    void openDeck(deckId);
                }}
                onToggleCollapse={toggleDeckCollapsed}
                onSelectDeck={(deckId) => {
                    void setActiveDeck(deckId);
                }}
                onReparentDeck={(deckId, newParentId) => {
                    void reparentDeck(deckId, newParentId).catch((err) =>
                        notify(err instanceof Error ? err.message : String(err), "error"),
                    );
                }}
                onDeckMenu={(deckId, position) => setMenu({ deckId, ...position })}
                onGetShared={() => {
                    // Desktop Anki opens the shared decks page in the browser.
                    window.open("https://ankiweb.net/shared/decks", "_blank", "noopener,noreferrer");
                }}
                onCreateDeck={() => openDialog("createDeck")}
                onImportFile={() => openDialog("import")}
            />
            <ContextMenu
                open={menu !== null && menuDeck !== null}
                x={menu?.x ?? 0}
                y={menu?.y ?? 0}
                entries={entries}
                onClose={closeMenu}
                testId="deck-context-menu"
                ariaLabel="牌组选项"
            />
        </>
    );
}
