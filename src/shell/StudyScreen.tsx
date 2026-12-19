import { useAppStore } from "@/app/store";
import { StudyView } from "@/features/study";

/**
 * Routes the shell's "overview" and "review" main views through the study
 * feature module (official SchedulerService / CardRenderingService).
 */
export function StudyScreen() {
    const view = useAppStore((s) => s.view);
    const deckId = useAppStore((s) => s.activeDeckId ?? s.currentDeckId);
    const backToDecks = useAppStore((s) => s.backToDecks);
    const openWindow = useAppStore((s) => s.openWindow);
    const openDialog = useAppStore((s) => s.openDialog);
    const studyRefreshKey = useAppStore((s) => s.studyRefreshKey ?? 0);

    if (deckId == null) {
        return (
            <div className="overview" data-testid="overview-screen">
                <div className="overview__inner">
                    <p className="overview__empty">请先选择一个牌组。</p>
                </div>
            </div>
        );
    }

    return (
        <StudyView
            deckId={deckId}
            initialMode={view === "review" ? "review" : "overview"}
            refreshKey={studyRefreshKey}
            onModeChange={(mode) => {
                useAppStore.setState({ view: mode === "review" ? "review" : "overview" });
            }}
            onExit={backToDecks}
            onRefreshDecks={() => {
                void useAppStore.getState().refreshDecks();
            }}
            onBrowseCard={(cardId) => {
                openWindow("browse", { initialSearch: `cid:${cardId}` });
            }}
            onEditCard={(cardId) => {
                openDialog("editCurrent", { cardId });
            }}
            onCreateCopy={(noteId, copyDeckId) => {
                // Official "创建副本" opens the Add window pre-filled with a copy
                // of this note (AddCards handles params.copyNoteId).
                openWindow("add", { copyNoteId: noteId, deckId: copyDeckId });
            }}
            onOpenOptions={(id) => {
                openWindow("deckOptions", { deckId: id });
            }}
            onCustomStudy={(id) => {
                openDialog("customStudy", { deckId: id });
            }}
        />
    );
}
