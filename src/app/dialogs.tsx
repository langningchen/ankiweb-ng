import { useCallback, useEffect, useState } from "react";
import { zhCN } from "@/locales";
import { Button, Dialog, Input, cn } from "@/ui";
import { CheckUpdatesDialog } from "./CheckUpdatesDialog";
import { useAppStore } from "./store";
import type { AppState, DialogKind, ToastState } from "./store";
import type { DeckTreeNode } from "./backend";
import * as actions from "./actions";
import {
    CheckDatabaseDialog as RealCheckDatabaseDialog,
    CreateFilteredDeckDialog as RealCreateFilteredDialog,
    CustomStudyDialog as RealCustomStudyDialog,
    EmptyCardsDialog as RealEmptyCardsDialog,
    RestoreBackupDialog as RealRestoreBackupDialog,
    StudyDeckDialog as RealStudyDeckDialog,
} from "./extraDialogs";
import {
    AboutDialog as RealAboutDialog,
    PreferencesDialog as RealPreferencesDialog,
    ProfilesDialog as RealProfilesDialog,
} from "@/features/options";
import {
    CheckMediaDialog as RealCheckMediaDialog,
    CreateBackupDialog as RealCreateBackupDialog,
    ExportDialog as RealExportDialog,
    ImportDialog as RealImportDialog,
} from "@/features/transfer";
import { EditCurrentDialog as RealEditCurrentDialog, NoteTypesDialog as RealNoteTypesDialog } from "@/features/editor";
import { DeckDescriptionDialog as RealDeckDescriptionDialog } from "@/features/study";
import { SyncDialog as RealSyncDialog } from "@/features/sync";
import { AddonsDialog as RealAddonsDialog, PluginSettingsDialog as RealPluginSettingsDialog } from "@/features/plugins";
import "./dialogs.css";

/* ==========================================================================
 * Small shared pieces
 * ========================================================================== */

function AppIcon({ size = 16 }: { size?: number }) {
    return <img src="/anki.png" width={size} height={size} alt="" draggable={false} data-no-drag />;
}

/** Qt standard "Ok" glyph: green check mark. */
function OkGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.2 8.6l3.6 3.6L13.8 3.6" fill="none" stroke="#1f9d3f" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

/** Qt standard "Cancel" glyph: red cross. */
function CancelGlyph() {
    return (
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.2 3.2l9.6 9.6M12.8 3.2l-9.6 9.6" fill="none" stroke="#d0342c" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
    );
}

function findDeck(nodes: DeckTreeNode[], deckId: number | null | undefined): DeckTreeNode | null {
    if (deckId == null) return null;
    for (const node of nodes) {
        if (node.id === deckId) return node;
        const hit = findDeck(node.children, deckId);
        if (hit) return hit;
    }
    return null;
}

function useDialogCloser() {
    return useAppStore((s) => s.closeDialog);
}

function useErrorMessage(): [string | null, (err: unknown) => void, () => void] {
    const [error, setError] = useState<string | null>(null);
    const set = useCallback((err: unknown) => {
        if (err instanceof Error && err.message) setError(err.message);
        else if (err instanceof Error) setError("操作失败，请重试。");
        else if (err == null) setError("操作失败，请重试。");
        else {
            const text = String(err);
            setError(text && text !== "null" && text !== "undefined" ? text : "操作失败，请重试。");
        }
    }, []);
    const clear = useCallback(() => setError(null), []);
    return [error, set, clear];
}

/* ==========================================================================
 * Deck dialogs
 * ========================================================================== */

function CreateDeckDialog({ params }: { params: Record<string, unknown> }) {
    const close = useDialogCloser();
    const createDeck = useAppStore((s) => s.createDeck);
    const currentDeckName = useAppStore((s) => findDeck(s.decks, s.currentDeckId)?.name ?? "");
    // Reference add_deck_dialog: prefilled with the current deck name (or the
    // study-deck filter text when opened from the chooser).
    const initialName = typeof params.initialName === "string" && params.initialName ? params.initialName : currentDeckName;
    const [name, setName] = useState(initialName);
    const [error, setError, clearError] = useErrorMessage();
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        if (busy) return;
        if (!name.trim()) {
            setError(new Error("牌组名称不能为空。"));
            return;
        }
        setBusy(true);
        try {
            const id = await createDeck(name);
            close();
            // Opened from the study-deck chooser: return there with the new deck selected.
            if (params.thenStudyDeck) {
                useAppStore.getState().openDialog("studyDeck", { deckId: id });
            }
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open
            title={zhCN.decks.createDeck}
            icon={<AppIcon />}
            onClose={close}
            width={400}
            className="dialog-compact"
            testId="dialog-create-deck"
            footer={
                <>
                    <Button icon={<CancelGlyph />} onClick={close}>
                        取消
                    </Button>
                    <Button icon={<OkGlyph />} className="is-default" data-testid="create-deck-ok" onClick={() => void submit()}>
                        确定
                    </Button>
                </>
            }
        >
            <form
                className="dialog-form"
                onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                }}
            >
                <label className="dialog-label" htmlFor="create-deck-input">
                    {zhCN.decks.newDeckName}
                </label>
                <Input
                    id="create-deck-input"
                    data-testid="create-deck-input"
                    autoFocus
                    value={name}
                    invalid={!!error}
                    onChange={(e) => {
                        setName(e.target.value);
                        clearError();
                    }}
                    onFocus={(e) => e.currentTarget.select()}
                />
                {error ? (
                    <div className="dialog-error" role="alert" data-testid="create-deck-error">
                        {error}
                    </div>
                ) : null}
            </form>
        </Dialog>
    );
}

function RenameDeckDialog({ params }: { params: Record<string, unknown> }) {
    const close = useDialogCloser();
    const deckId = params.deckId as number;
    const deck = useAppStore((s) => findDeck(s.decks, deckId));
    const renameDeck = useAppStore((s) => s.renameDeck);
    const [name, setName] = useState(deck?.name ?? "");
    const [error, setError, clearError] = useErrorMessage();
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        if (busy) return;
        if (!name.trim()) {
            setError(new Error("牌组名称不能为空。"));
            return;
        }
        setBusy(true);
        try {
            await renameDeck(deckId, name);
            close();
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open
            title={zhCN.actions.rename}
            icon={<AppIcon />}
            onClose={close}
            width={400}
            className="dialog-compact"
            testId="dialog-rename-deck"
            footer={
                <>
                    <Button icon={<CancelGlyph />} onClick={close}>
                        取消
                    </Button>
                    <Button icon={<OkGlyph />} className="is-default" data-testid="rename-deck-ok" onClick={() => void submit()}>
                        确定
                    </Button>
                </>
            }
        >
            <form
                className="dialog-form"
                onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                }}
            >
                <label className="dialog-label" htmlFor="rename-deck-input">
                    {zhCN.decks.newDeckName}
                </label>
                <Input
                    id="rename-deck-input"
                    data-testid="rename-deck-input"
                    autoFocus
                    value={name}
                    invalid={!!error}
                    onChange={(e) => {
                        setName(e.target.value);
                        clearError();
                    }}
                    onFocus={(e) => e.currentTarget.select()}
                />
                {error ? (
                    <div className="dialog-error" role="alert">
                        {error}
                    </div>
                ) : null}
            </form>
        </Dialog>
    );
}

function DeleteDeckDialog({ params }: { params: Record<string, unknown> }) {
    const close = useDialogCloser();
    const deckId = params.deckId as number;
    const deck = useAppStore((s) => findDeck(s.decks, deckId));
    const deleteDeck = useAppStore((s) => s.deleteDeck);
    const notify = useAppStore((s) => s.notify);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useErrorMessage();
    const name = deck?.name ?? "";

    const confirm = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await deleteDeck(deckId);
            notify(`已删除牌组「${name}」。`, "success");
            close();
        } catch (err) {
            setError(err);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open
            title={zhCN.decks.deleteDeck}
            icon={<AppIcon />}
            onClose={close}
            width={420}
            testId="dialog-delete-deck"
            footer={
                <>
                    <Button icon={<CancelGlyph />} onClick={close} data-autofocus>
                        取消
                    </Button>
                    <Button icon={<OkGlyph />} variant="danger" data-testid="delete-deck-ok" onClick={() => void confirm()}>
                        删除
                    </Button>
                </>
            }
        >
            <div className="dialog-message">
                <div className="dialog-message__main">{zhCN.decks.deleteConfirm(name)}</div>
                <div className="dialog-message__note">{zhCN.decks.deleteNote}</div>
                {error ? <div className="dialog-error">{error}</div> : null}
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Dialog layer — maps store.dialog to the right modal
 * ========================================================================== */

export function DialogLayer() {
    const dialog = useAppStore((s) => s.dialog);
    const notify = useAppStore((s) => s.notify);
    const closeDialog = useAppStore((s) => s.closeDialog);
    if (!dialog) return null;
    const { kind, params } = dialog as { kind: DialogKind; params: Record<string, unknown> };

    switch (kind) {
        case "createDeck":
            return <CreateDeckDialog key="createDeck" params={params} />;
        case "renameDeck":
            return <RenameDeckDialog key={`rename-${String(params.deckId)}`} params={params} />;
        case "deleteDeck":
            return <DeleteDeckDialog key={`delete-${String(params.deckId)}`} params={params} />;
        case "studyDeck":
            return (
                <RealStudyDeckDialog
                    key="studyDeck"
                    open
                    onClose={closeDialog}
                    initialDeckId={typeof params.deckId === "number" ? params.deckId : undefined}
                />
            );
        case "customStudy":
            return (
                <RealCustomStudyDialog
                    key="customStudy"
                    open
                    onClose={closeDialog}
                    deckId={
                        typeof params.deckId === "number"
                            ? params.deckId
                            : (useAppStore.getState().activeDeckId ?? useAppStore.getState().currentDeckId ?? 1)
                    }
                />
            );
        case "deckDescription": {
            // Reuse the study module's Anki 26.11 description dialog (400×272;
            // checkbox + textarea + 确定; saves Deck.Normal.description /
            // markdownDescription). Normally opened from the overview screen.
            const state = useAppStore.getState();
            const deckId = typeof params.deckId === "number" ? params.deckId : (state.activeDeckId ?? state.currentDeckId ?? state.overview?.deckId ?? 1);
            return (
                <RealDeckDescriptionDialog
                    key={`deckDescription-${String(deckId)}`}
                    open
                    deckId={deckId}
                    onClose={closeDialog}
                    onSaved={() => {
                        void useAppStore.getState().refreshOverview(deckId);
                    }}
                />
            );
        }
        case "preferences":
            return (
                <RealPreferencesDialog key="preferences" open onClose={() => useAppStore.getState().closeDialog()} />
            );
        case "sync":
            return (
                <RealSyncDialog
                    key="sync"
                    open
                    onClose={() => useAppStore.getState().closeDialog()}
                    onSynced={async () => {
                        const store = useAppStore.getState();
                        if (store.view === "overview" || store.view === "review") {
                            useAppStore.setState({ studyRefreshKey: (store.studyRefreshKey ?? 0) + 1 });
                        }
                        await store.refreshAll();
                    }}
                />
            );
        case "about":
            return <RealAboutDialog key="about" open onClose={() => useAppStore.getState().closeDialog()} />;
        case "export":
            return (
                <RealExportDialog
                    key="export"
                    open
                    onClose={closeDialog}
                    deckId={typeof params.deckId === "number" ? params.deckId : undefined}
                />
            );
        case "createFiltered":
            return <RealCreateFilteredDialog key="createFiltered" open onClose={closeDialog} />;
        case "noteTypes":
            return (
                <RealNoteTypesDialog
                    key="noteTypes"
                    open
                    onClose={closeDialog}
                    initialNotetypeId={typeof params.initialNotetypeId === "number" ? params.initialNotetypeId : undefined}
                    onChanged={() => {
                        void useAppStore.getState().refreshAll();
                    }}
                />
            );
        case "editCurrent":
            return (
                <RealEditCurrentDialog
                    key={`editCurrent-${String(params.cardId ?? "none")}`}
                    open
                    cardId={typeof params.cardId === "number" ? params.cardId : null}
                    onClose={closeDialog}
                    onSaved={() => {
                        void useAppStore.getState().refreshAll();
                    }}
                    onManageNotetypes={(notetypeId) =>
                        useAppStore
                            .getState()
                            .openDialog("noteTypes", notetypeId != null ? { initialNotetypeId: notetypeId } : {})
                    }
                    onStatus={(message, tone) => useAppStore.getState().notify(message, tone)}
                />
            );
        case "import":
            return (
                <RealImportDialog
                    key="import"
                    open
                    onClose={closeDialog}
                    onImported={() => {
                        useAppStore.setState({ deckDataLoaded: false });
                        void useAppStore.getState().refreshAll();
                    }}
                />
            );
        case "switchProfile":
            return (
                <RealProfilesDialog
                    key="switchProfile"
                    open
                    onClose={() => useAppStore.getState().closeDialog()}
                    onSwitched={async () => {
                        useAppStore.setState({
                            activeDeckId: null,
                            currentDeckId: null,
                            overview: null,
                            view: "decks",
                            windows: [],
                            activeWindowId: null,
                            collapsedOverrides: {},
                        });
                        await useAppStore.getState().refreshAll();
                    }}
                />
            );
        case "createBackup":
            return (
                <RealCreateBackupDialog key="createBackup" open onClose={closeDialog} />
            );
        case "restoreBackup":
            return <RealRestoreBackupDialog key="restoreBackup" open onClose={closeDialog} />;
        case "checkDatabase":
            return <RealCheckDatabaseDialog key="checkDatabase" open onClose={closeDialog} />;
        case "checkMedia":
            return (
                <RealCheckMediaDialog key="checkMedia" open onClose={closeDialog} />
            );
        case "emptyCards":
            return <RealEmptyCardsDialog key="emptyCards" open onClose={closeDialog} />;
        case "addons":
            return <RealAddonsDialog key="addons" open onClose={closeDialog} />;
        case "pluginSettings":
            return (
                <RealPluginSettingsDialog
                    key={`pluginSettings-${String(params.pluginId ?? "")}`}
                    pluginId={String(params.pluginId ?? "")}
                    onClose={closeDialog}
                />
            );
        case "checkUpdates":
            return <CheckUpdatesDialog key="checkUpdates" open onClose={closeDialog} />;
        default:
            return null;
    }
}

/** Toast host (notification pill); exported for App.tsx. */
export function ToastHost() {
    const toast = useAppStore((s) => s.toast);
    const dismiss = useAppStore((s) => s.dismissToast);
    if (!toast) return null;
    const tone: ToastState["tone"] = toast.tone;
    return (
        <div
            key={toast.id}
            className={cn("app-toast", `is-${tone}`)}
            role={tone === "error" ? "alert" : "status"}
            aria-live={tone === "error" ? "assertive" : "polite"}
            data-testid="toast"
            onClick={dismiss}
        >
            {toast.text}
        </div>
    );
}

// Re-exported for tests that need the dialog kind type.
export type { DialogKind };
// Keep AppState import used for typing convenience in this module.
export type { AppState };
