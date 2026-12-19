import { useAppStore } from "@/app/store";
import { DeckOptionsPanel } from "@/features/options";
import type { WindowContentProps } from "./types";

/**
 * Deck options window backed by the official backend (DeckConfigService).
 * The child window chrome is provided by App.tsx; the feature module renders
 * the panel content.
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
    return (
        <DeckOptionsPanel
            deckId={Number.isFinite(deckId) && deckId > 0 ? deckId : 1}
            onClose={() => closeWindow(window.id)}
            onSaved={() => {
                void useAppStore.getState().refreshAll();
            }}
        />
    );
}
