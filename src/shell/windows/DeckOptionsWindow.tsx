import { useEffect, useState } from "react";
import { useAppStore } from "@/app/store";
import { anki } from "@/core";
import { __t } from "@/i18n";
import { DeckOptionsPanel, FilteredDeckOptionsPanel } from "@/features/options";
import type { WindowContentProps } from "./types";

/**
 * Deck options window backed by the official backend (DeckConfigService).
 * Filtered decks open the filtered-deck options form (desktop
 * FilteredDeckConfigDialog parity) instead of normal deck options.
 */
export function DeckOptionsWindow({ window, params }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    const state = useAppStore.getState();
    const rawDeckId = params.deckId;
    const deckId =
        typeof rawDeckId === "number"
            ? rawDeckId
            : typeof rawDeckId === "string" && rawDeckId
              ? Number(rawDeckId)
              : (state.activeDeckId ?? state.currentDeckId ?? 1);
    const safeDeckId = Number.isFinite(deckId) && deckId > 0 ? deckId : 1;
    const [kind, setKind] = useState<"normal" | "filtered" | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const deck = await anki.rpc<{ normal?: unknown; filtered?: unknown }>("DecksService", "GetDeck", {
                    did: safeDeckId,
                });
                if (cancelled) return;
                setKind(deck && deck.normal == null ? "filtered" : "normal");
            } catch {
                if (!cancelled) setKind("normal");
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [safeDeckId]);

    const onClose = () => closeWindow(window.id);
    const onSaved = () => {
        void useAppStore.getState().refreshAll();
    };
    if (kind === null) {
        return (
            <div className="opts-deck-panel" data-testid="deck-options-panel">
                <div className="opts-panel__state">
                    <div className="opts-loading">
                        <span className="opts-spinner" aria-hidden="true" />
                        {__t("正在加载牌组选项…")}
                    </div>
                </div>
            </div>
        );
    }
    if (kind === "filtered") {
        return <FilteredDeckOptionsPanel deckId={safeDeckId} onClose={onClose} onSaved={onSaved} />;
    }
    return <DeckOptionsPanel deckId={safeDeckId} onClose={onClose} onSaved={onSaved} />;
}
