/**
 * Study feature (学习界面): deck overview + reviewer.
 *
 * Main exports for the shell:
 *   import { StudyView } from "@/features/study";
 *   <StudyView deckId={id} onExit={...} onRefreshDecks={...} onBrowseCard={...} />
 *
 * Individual screens, dialogs and the RPC adapter (data.ts) are exported too;
 * e.g. the shell's Edit > Undo / Redo menu can call undo() / redo() /
 * getUndoStatus() from here.
 */
export { StudyView, default } from "./StudyView";
export type { StudyViewProps, ReviewerViewProps, StudyMode } from "./StudyView";
export { OverviewView } from "./OverviewView";
export type { OverviewViewProps } from "./OverviewView";
export { ReviewerView } from "./ReviewerView";
export { DeckDescriptionDialog, CardInfoDialog, SetDueDateDialog, ResetCardDialog, RecordVoiceDialog } from "./dialogs";
export type {
    DeckDescriptionDialogProps,
    CardInfoDialogProps,
    SetDueDateDialogProps,
    ResetCardDialogProps,
    RecordVoiceDialogProps,
} from "./dialogs";
export { CongratsPage } from "./congrats";
export type { CongratsPageProps } from "./congrats";
export { STUDY_STRINGS, RATING_LABELS } from "./strings";
export * from "./data";
