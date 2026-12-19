import { useAppStore } from "@/app/store";
import { AddCardsPanel } from "@/features/editor";
import type { WindowContentProps } from "./types";

/**
 * Add window (添加) wired to the official backend through the editor feature
 * module. The child window chrome (title bar, drag, close) is provided by
 * App.tsx's WindowLayer.
 */
export function AddWindow({ window, params }: WindowContentProps) {
    const closeWindow = useAppStore((s) => s.closeWindow);
    const openDialog = useAppStore((s) => s.openDialog);
    const openWindow = useAppStore((s) => s.openWindow);
    const notify = useAppStore((s) => s.notify);
    const state = useAppStore.getState();
    const initialDeckRaw = params.deckId;
    const initialDeckId =
        typeof initialDeckRaw === "number" && initialDeckRaw > 0
            ? initialDeckRaw
            : (state.activeDeckId ?? state.currentDeckId ?? 1);
    const copyNoteRaw = params.copyNoteId;
    const initialCopyNoteId =
        typeof copyNoteRaw === "number" && copyNoteRaw > 0 ? copyNoteRaw : undefined;
    return (
        <AddCardsPanel
            onClose={() => closeWindow(window.id)}
            initialDeckId={initialDeckId}
            initialCopyNoteId={initialCopyNoteId}
            onAdded={() => {
                useAppStore.setState({ deckDataLoaded: false });
                void useAppStore.getState().refreshAll();
            }}
            onEditNote={(noteId) => {
                openWindow("browse", { initialSearch: `nid:${noteId}` });
            }}
            onManageNotetypes={(notetypeId) => openDialog("noteTypes", notetypeId != null ? { initialNotetypeId: notetypeId } : {})}
            onHelp={() => notify("打开帮助文档")}
            onStatus={(message, tone) => notify(message, tone)}
        />
    );
}
