import { useCallback, useEffect, useRef, useState } from "react";
import { OverviewView } from "./OverviewView";
import { ReviewerView } from "./ReviewerView";
import type { OverviewData } from "./data";
import "./study.css";

export type StudyMode = "overview" | "review";

export interface ReviewerViewProps {
    deckId: number;
    /** Leave the study flow (e.g. 返回牌组列表 on the congrats page). */
    onExit?: () => void;
    /** Fallback when onExit is omitted: go back to the deck overview. */
    onBackToOverview?: () => void;
    /** Fired after every answer / bury / suspend / delete / undo so the shell can refresh deck counts. */
    onRefreshDecks?: () => void;
    /** Open the browser (or edit-current window) for the current card (快捷键 E / 编辑). */
    onEditCard?: (cardId: number, noteId?: number) => void;
    /** Fallback for onEditCard when the shell only wires a single browse callback. */
    onBrowseCard?: (cardId: number, noteId?: number) => void;
    /** Open the Add window pre-filled with a copy of the note; falls back to duplicating via RPC. */
    onCreateCopy?: (noteId: number, deckId: number) => void;
    /** Open the deck options window (选项 O). */
    onOpenOptions?: (deckId: number) => void;
    /** Open the custom study dialog (自定义学习 / congrats link). */
    onCustomStudy?: (deckId: number) => void;
    /** Increment to force a fresh review session (re-fetch the queue). */
    sessionKey?: number;
}

export interface StudyViewProps {
    /** Deck to study. */
    deckId: number;
    /** Leave the study flow (e.g. 返回牌组列表 on the congrats page). When omitted the study view returns to its overview. */
    onExit?: () => void;
    /** Refresh deck counts in the shell after answering / burying / suspending / deleting / undo. */
    onRefreshDecks?: () => void;
    /** Open the browser / edit-current dialog for a card (编辑 button, 编辑当前笔记, 更多 menu). */
    onBrowseCard?: (cardId: number, noteId?: number) => void;
    /** Preferred over onBrowseCard for the 编辑 button / E shortcut (e.g. the Edit Current dialog). */
    onEditCard?: (cardId: number, noteId?: number) => void;
    /** Optional: open the Add window pre-filled with a note copy (创建副本...). */
    onCreateCopy?: (noteId: number, deckId: number) => void;
    /** Open deck options for the studied deck (选项 O). */
    onOpenOptions?: (deckId: number) => void;
    /** Open the custom study dialog for the studied deck (自定义学习 / C). */
    onCustomStudy?: (deckId: number) => void;
    /** Initial screen; defaults to "overview". Use "review" to jump straight into studying. */
    initialMode?: StudyMode;
    /** Optional controlled mode; when it changes the view switches accordingly. */
    mode?: StudyMode;
    /** Notified whenever the screen flips between overview and review. */
    onModeChange?: (mode: StudyMode) => void;
    /** Increment to force the overview to reload (e.g. after deck options changed). */
    refreshKey?: number;
    /** Called after the overview data was loaded. */
    onOverviewLoaded?: (data: OverviewData) => void;
}

/**
 * Study flow for one deck: the deck overview (学习概览) and the reviewer
 * (复习界面). `ReviewerView` handles the queue, card rendering, grading,
 * undo, bury/suspend, flags and the 更多 menu; `OverviewView` shows the
 * title, counts and 开始学习 / 选项 / 自定义学习 / 描述.
 */
export function StudyView({
    deckId,
    onExit,
    onRefreshDecks,
    onBrowseCard,
    onEditCard,
    onCreateCopy,
    onOpenOptions,
    onCustomStudy,
    initialMode,
    mode: controlledMode,
    onModeChange,
    refreshKey = 0,
    onOverviewLoaded,
}: StudyViewProps) {
    const [mode, setMode] = useState<StudyMode>(controlledMode ?? initialMode ?? "overview");
    const [sessionKey, setSessionKey] = useState(0);
    const [overviewRefresh, setOverviewRefresh] = useState(0);
    const callbacksRef = useRef({ onModeChange, onExit });
    callbacksRef.current = { onModeChange, onExit };
    const initialModeRef = useRef(initialMode);
    initialModeRef.current = initialMode;
    const modePropRef = useRef(controlledMode);
    modePropRef.current = controlledMode;

    // Switch when the parent changes the controlled mode prop.
    useEffect(() => {
        if (controlledMode && controlledMode !== mode) setMode(controlledMode);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [controlledMode]);

    // Reset to the overview when the studied deck changes.
    const deckRef = useRef(deckId);
    useEffect(() => {
        if (deckRef.current === deckId) return;
        deckRef.current = deckId;
        setSessionKey((k) => k + 1);
        setOverviewRefresh((k) => k + 1);
        setMode(initialModeRef.current ?? modePropRef.current ?? "overview");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deckId]);

    const goMode = useCallback((next: StudyMode) => {
        setMode(next);
        callbacksRef.current.onModeChange?.(next);
    }, []);

    const startStudy = useCallback(() => {
        setSessionKey((k) => k + 1);
        goMode("review");
    }, [goMode]);

    const backToOverview = useCallback(() => {
        setSessionKey((k) => k + 1);
        setOverviewRefresh((k) => k + 1);
        goMode("overview");
    }, [goMode]);

    const handleDecksChanged = useCallback(() => {
        onRefreshDecks?.();
    }, [onRefreshDecks]);

    return (
        <div className="study-flow" data-testid="study-flow" data-mode={mode}>
            {mode === "review" ? (
                <ReviewerView
                    key={`${deckId}:${sessionKey}`}
                    deckId={deckId}
                    sessionKey={sessionKey}
                    onExit={onExit}
                    onBackToOverview={backToOverview}
                    onRefreshDecks={handleDecksChanged}
                    onBrowseCard={onBrowseCard}
                    onEditCard={onEditCard}
                    onCreateCopy={onCreateCopy}
                    onOpenOptions={onOpenOptions}
                    onCustomStudy={onCustomStudy}
                />
            ) : (
                <OverviewView
                    deckId={deckId}
                    refreshKey={refreshKey + overviewRefresh}
                    onStartStudy={startStudy}
                    onExit={onExit}
                    onOpenOptions={onOpenOptions}
                    onCustomStudy={onCustomStudy}
                    onLoaded={onOverviewLoaded}
                    onDecksChanged={handleDecksChanged}
                />
            )}
        </div>
    );
}

export default StudyView;
