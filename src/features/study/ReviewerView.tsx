import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { FloatingMenu, cn, menuSeparator } from "../../ui";
import type { MenuEntry } from "../../ui";
import { STUDY_STRINGS as S, RATING_LABELS } from "./strings";
import {
    DEFAULT_AUTO_ADVANCE,
    RATINGS,
    addNote,
    answerCard,
    buryOrSuspend,
    countsFromQueued,
    ensureCurrentDeck,
    errorMessage,
    fallbackNextLabels,
    getAutoAdvanceSettings,
    getCongratsInfo,
    getDeck,
    getNotetype,
    compareAnswer,
    extractClozeForTyping,
    getNextStateLabels,
    getNote,
    getQueuedCards,
    getStudiedToday,
    getUndoStatus,
    newNote,
    redo,
    removeNote,
    removeNoteTags,
    addNoteTags,
    renderExistingCard,
    setCardFlag,
    unburyDeck,
    undo,
    userFlag,
} from "./data";
import type { AutoAdvanceSettings, BuryMode, Card, CongratsInfo, Counts, Note, QueuedCard, UndoStatus } from "./data";
import { buildRenderedCardAsync, cardHostClassName, escapeStyleValue, resolveMediaUrl } from "./cardHtml";
import type { RenderedCard } from "./cardHtml";
import { containsMathJax, typesetMathJax } from "../../runtime/mathjax";
import { isImageOcclusionCard, setupImageOcclusionFor } from "../../runtime/imageOcclusion";
import { emitPluginEvent, runPluginCardScripts } from "../plugins/runtime";
import { CardInfoDialog, DeckPromptDialog, RecordVoiceDialog, ResetCardDialog, SetDueDateDialog } from "./dialogs";
import { CongratsPage } from "./congrats";
import type { ReviewerViewProps } from "./StudyView";
import { DownTriangle, ErrorBox, FlagGlyph, MarkGlyph, Spinner, hasBlockingOverlay, useIsDarkTheme, useStudyTooltip } from "./common";
import type { Notify } from "./common";

type Phase = "loading" | "question" | "answer" | "congrats" | "error";

type Rating = "AGAIN" | "HARD" | "GOOD" | "EASY";

/* --------------------------------------------------------------------------
 * Review-local preferences (首选项 → 复习, written by options' PreferencesDialog
 * to localStorage "ankiweb-ng.reviewPrefs"): answer keys + 空格键评估.
 * Desktop: profiles.py default_answer_keys / answer_keys / get_answer_key
 * and spacebar_rates_card; reviewer.py _shortcutKeys + onEnterKey.
 * ------------------------------------------------------------------------ */
const REVIEW_PREFS_STORAGE_KEY = "ankiweb-ng.reviewPrefs";
const DEFAULT_ANSWER_KEYS: Record<Rating, string> = { AGAIN: "1", HARD: "2", GOOD: "3", EASY: "4" };
const RATING_ORDER: Rating[] = ["AGAIN", "HARD", "GOOD", "EASY"];
const EASE_BY_NUMBER: Record<number, Rating> = { 1: "AGAIN", 2: "HARD", 3: "GOOD", 4: "EASY" };
/** Plain keys owned by fixed reviewer shortcuts (desktop _shortcutKeys registers
 * them before generate_default_answer_keys), so they win on conflicts. The web
 * back-to-overview key "s" is NOT fixed: desktop review state replaces the main
 * window shortcuts, so a custom answer key bound to "s" rates the card. */
const FIXED_PLAIN_KEYS = new Set(["m", "e", "o", "i", "r", "u", "v", "5", "6", "7"]);

interface ReviewLocalPrefs {
    answerKeys: Record<Rating, string>;
    spacebarRatesCard: boolean;
}

function readReviewLocalPrefs(): ReviewLocalPrefs {
    const fallback: ReviewLocalPrefs = {
        answerKeys: { ...DEFAULT_ANSWER_KEYS },
        spacebarRatesCard: false,
    };
    try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(REVIEW_PREFS_STORAGE_KEY) : null;
        if (!raw) return fallback;
        const data = JSON.parse(raw) as {
            answerKeys?: Partial<Record<"again" | "hard" | "good" | "easy", unknown>>;
            spacebarRatesCard?: unknown;
        };
        const rawKeys = data?.answerKeys;
        const pick = (id: "again" | "hard" | "good" | "easy", rating: Rating): string => {
            const value = rawKeys?.[id];
            return typeof value === "string" ? value : DEFAULT_ANSWER_KEYS[rating];
        };
        return {
            answerKeys: {
                AGAIN: pick("again", "AGAIN"),
                HARD: pick("hard", "HARD"),
                GOOD: pick("good", "GOOD"),
                EASY: pick("easy", "EASY"),
            },
            spacebarRatesCard: typeof data?.spacebarRatesCard === "boolean" ? data.spacebarRatesCard : false,
        };
    } catch {
        return fallback;
    }
}

/** Exact single-character key -> rating. First binding in ease order wins (Qt
 * fires the first matching shortcut registered in _shortcutKeys). Multi-char or
 * empty values never match a single keydown. */
function buildAnswerKeyMap(prefs: ReviewLocalPrefs): Map<string, Rating> {
    const map = new Map<string, Rating>();
    for (const rating of RATING_ORDER) {
        const key = prefs.answerKeys[rating];
        if (key.length === 1 && !map.has(key)) map.set(key, rating);
    }
    return map;
}

function sameReviewPrefs(a: ReviewLocalPrefs, b: ReviewLocalPrefs): boolean {
    return (
        a.spacebarRatesCard === b.spacebarRatesCard &&
        RATING_ORDER.every((rating) => a.answerKeys[rating] === b.answerKeys[rating])
    );
}

/** Desktop reviewer bottom selectedAnswerButton(): if focus sits on one of the
 * answer buttons (data-ease 1-4), onEnterKey rates that ease instead of GOOD. */
function focusedRatingEase(): Rating | null {
    const el = typeof document !== "undefined" ? document.activeElement : null;
    if (!(el instanceof Element)) return null;
    const holder = el.closest("[data-ease]");
    const ease = Number(holder?.getAttribute("data-ease") ?? 0);
    return EASE_BY_NUMBER[ease] ?? null;
}

const EMPTY_COUNTS: Counts = { new: 0, learning: 0, review: 0 };
const EMPTY_UNDO: UndoStatus = { undo: "", redo: "", lastStep: 0 };
const DEFAULT_LABELS: [string, string, string, string] = ["", "", "", ""];

interface ReviewState {
    phase: Phase;
    card: QueuedCard | null;
    counts: Counts;
    rendered: RenderedCard | null;
    /** Answer side HTML when it had to be post-processed ({{type:…}} comparison). */
    answerHtml: string | null;
    labels: [string, string, string, string];
    marked: boolean;
    flag: number;
    answering: boolean;
    error: string | null;
    congrats: CongratsInfo | null;
    studiedToday: string;
    undoStatus: UndoStatus;
    autoAdvance: boolean;
    /** Deck preset settings used by auto advance / screen timer / autoplay. */
    autoConfig: AutoAdvanceSettings;
    /** Incremented every time a card (re)appears; re-arms the auto advance timer. */
    showSeq: number;
}

const INITIAL_STATE: ReviewState = {
    phase: "loading",
    card: null,
    counts: EMPTY_COUNTS,
    rendered: null,
    answerHtml: null,
    labels: DEFAULT_LABELS,
    marked: false,
    flag: 0,
    answering: false,
    error: null,
    congrats: null,
    studiedToday: "",
    undoStatus: EMPTY_UNDO,
    autoAdvance: false,
    autoConfig: DEFAULT_AUTO_ADVANCE,
    showSeq: 0,
};

/* ==========================================================================
 * Type-in-the-answer ({{type:Field}}, legacy reviewer.py typeAnsFilter)
 * ========================================================================== */

const TYPE_ANS_RE = /\[\[type:(.+?)\]\]/g;

interface TypeAnswerInfo {
    expected: string;
    combining: boolean;
    ignoreCase: boolean;
    font: string;
    size: number;
}

/**
 * Replaces the [[type:…]] marker left by the backend template filter with the
 * desktop's <input id=typeans> and resolves the expected answer. Returns the
 * original HTML when the card is not a type-in card.
 */
async function prepareTypeAnswer(
    questionHtml: string,
    card: Card,
    note: Note | null,
): Promise<{ html: string; info: TypeAnswerInfo | null }> {
    const m = /\[\[type:(.+?)\]\]/.exec(questionHtml);
    if (!m) return { html: questionHtml, info: null };
    const parts = m[1].split(":");
    const fieldName = parts.pop() ?? "";
    const modifiers = parts;
    const combining = !modifiers.includes("nc");
    const ignoreCase = modifiers.includes("ci");
    const cloze = modifiers.includes("cloze");
    let font = "Arial";
    let size = 20;
    let fieldIdx = -1;
    if (note) {
        try {
            const notetype = await getNotetype(note.notetypeId);
            const fields = Array.isArray(notetype.fields) ? notetype.fields : [];
            fieldIdx = fields.findIndex((f) => String(f.name ?? "") === fieldName);
            if (fieldIdx >= 0) {
                const cfg = fields[fieldIdx].config ?? {};
                if (cfg.fontName) font = String(cfg.fontName);
                if (cfg.fontSize) size = Number(cfg.fontSize) || size;
            }
        } catch {
            /* treat as unknown field below */
        }
    }
    if (fieldIdx < 0 || !note) {
        return { html: questionHtml.replace(TYPE_ANS_RE, () => S.typeAnswerUnknownField(fieldName)), info: null };
    }
    let expected = String(note.fields?.[fieldIdx] ?? "");
    if (cloze) {
        try {
            expected = await extractClozeForTyping(expected, Number(card.templateIdx ?? 0) + 1);
        } catch {
            expected = "";
        }
        if (!expected) {
            return { html: questionHtml.replace(TYPE_ANS_RE, () => S.emptyCardsWarning), info: null };
        }
    } else if (!expected) {
        return { html: questionHtml.replace(TYPE_ANS_RE, () => ""), info: null };
    }
    const inputHtml =
        `<center><input type="text" id="typeans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" style="font-family: '${escapeStyleValue(font)}'; font-size: ${size}px;"></center>`;
    return {
        html: questionHtml.replace(TYPE_ANS_RE, () => inputHtml),
        info: { expected, combining, ignoreCase, font, size },
    };
}

/* ==========================================================================
 * Recording helpers (record own voice / replay own voice)
 * ========================================================================== */

interface RecordingSession {
    stream: MediaStream;
    recorder: MediaRecorder;
    chunks: Blob[];
    /** Set when the dialog was cancelled / unmounted: discard the clip on stop. */
    discard: boolean;
    startedAt: number;
    timerId: number | null;
}

function pickRecorderMime(): string | undefined {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined;
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
    for (const type of candidates) {
        try {
            if (MediaRecorder.isTypeSupported(type)) return type;
        } catch {
            /* ignore */
        }
    }
    return undefined;
}

function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/*
 * Module-level keydown dispatcher. It is registered when this module is first
 * imported — i.e. before the shell's global hotkey effect registers its own
 * window listener — so the reviewer can consume its shortcut keys (and the
 * synthetic keydown events the shell dispatches for Edit > Undo/Redo while the
 * reviewer is active) before the global handler sees them.
 */
type ReviewKeyHandler = (e: KeyboardEvent) => void;
let activeReviewKeyHandler: ReviewKeyHandler | null = null;
if (typeof window !== "undefined") {
    window.addEventListener(
        "keydown",
        (e) => {
            activeReviewKeyHandler?.(e);
        },
        true,
    );
}

export function ReviewerView(props: ReviewerViewProps) {
    const { deckId } = props;
    const callbacksRef = useRef(props);
    callbacksRef.current = props;

    const [state, setState] = useState<ReviewState>(INITIAL_STATE);
    const stateRef = useRef<ReviewState>(INITIAL_STATE);
    const patch = useCallback((partial: Partial<ReviewState>) => {
        stateRef.current = { ...stateRef.current, ...partial };
        setState(stateRef.current);
    }, []);

    const genRef = useRef(0);
    const busyRef = useRef(false);
    const shownAtRef = useRef(0);
    const previousCardRef = useRef<Card | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const cardHostRef = useRef<HTMLDivElement>(null);
    const moreBtnRef = useRef<HTMLButtonElement>(null);
    const audioRef = useRef<{ el: HTMLAudioElement | null; token: number }>({ el: null, token: 0 });
    /** True while a queued card sound is still playing (used by auto advance waitForAudio). */
    const isAudioPlayingRef = useRef(false);
    /** Invoked when the last sound of the current queue finished (or failed to play). */
    const audioEndRef = useRef<() => void>(() => undefined);
    /** Auto advance timer (question → answer / answer → next). */
    const autoTimerRef = useRef<number | null>(null);
    /** Side whose auto-advance timer expired while waiting for audio to finish. */
    const pendingAutoRef = useRef<"question" | "answer" | null>(null);
    /** When the answer side was first shown for the current card (screen timer freeze). */
    const answerShownAtRef = useRef(0);
    /** Expected answer / comparison flags of the current {{type:…}} card. */
    const typeAnsRef = useRef<TypeAnswerInfo | null>(null);
    /** True while the CompareAnswer RPC is in flight (guards double Space presses). */
    const typeBusyRef = useRef(false);
    /** Latest action callbacks for the auto-advance timer (assigned after their definitions). */
    const showAnswerRef = useRef<() => void>(() => undefined);
    const rateRef = useRef<(rating: "AGAIN" | "HARD" | "GOOD" | "EASY") => Promise<void>>(async () => undefined);
    const burySuspendRef = useRef<(scope: "card" | "note", mode: BuryMode, doneText: (count: number) => string) => Promise<void>>(
        async () => undefined,
    );
    /** Re-render tick for the on-screen timer (m:ss in the 更多 button). */
    const [, setTimerTick] = useState(0);
    /** Saved (or in-progress) voice recording. */
    const recSessionRef = useRef<RecordingSession | null>(null);
    const recConfirmRef = useRef(0);
    const recordDialogRef = useRef(false);
    const savedRecordingRef = useRef<string | null>(null);
    const [recordDialog, setRecordDialog] = useState<{ status: "starting" | "recording"; elapsedMs: number } | null>(null);
    const [, setHasRecording] = useState(false);
    const voiceAudioRef = useRef<HTMLAudioElement | null>(null);

    const { notify, tooltip } = useStudyTooltip();
    const notifyRef = useRef<Notify>(notify);
    notifyRef.current = notify;
    const darkTheme = useIsDarkTheme();

    /* ---- dialogs ---- */
    const [moreOpen, setMoreOpen] = useState(false);
    const [moreAnchor, setMoreAnchor] = useState<{ left: number; top: number } | null>(null);
    const [cardInfo, setCardInfo] = useState<{ cardId: number | null; title: string } | null>(null);
    // 首选项 → 复习 (answer keys / 空格键评估). Read fresh on every keypress too;
    // this state only keeps the rating-button shortcut tooltips in sync (the
    // options dialog writes localStorage in the same window, so no storage
    // event fires; refresh on focus/visibility plus a cheap poll).
    const [reviewPrefs, setReviewPrefs] = useState<ReviewLocalPrefs>(() => readReviewLocalPrefs());
    const [dueDialog, setDueDialog] = useState<{ cardId: number } | null>(null);
    const [deckPrompt, setDeckPrompt] = useState<{ decks: Array<{ id: number; name: string }> } | null>(null);
    const [resetDialog, setResetDialog] = useState<{ cardId: number } | null>(null);

    const decksChanged = useCallback(() => {
        callbacksRef.current.onRefreshDecks?.();
    }, []);

    /* ---- audio ---- */
    const stopSound = useCallback(() => {
        const audio = audioRef.current;
        audio.token += 1;
        isAudioPlayingRef.current = false;
        if (audio.el) {
            try {
                audio.el.pause();
            } catch {
                /* ignore */
            }
            audio.el.onended = null;
            audio.el.onerror = null;
            audio.el = null;
        }
    }, []);

    const playSounds = useCallback(
        (names: string[]) => {
            stopSound();
            const list = names.filter(Boolean);
            if (list.length === 0) return;
            const token = audioRef.current.token;
            isAudioPlayingRef.current = true;
            const next = (index: number) => {
                if (token !== audioRef.current.token) return;
                if (index >= list.length) {
                    audioRef.current.el = null;
                    isAudioPlayingRef.current = false;
                    // Let auto advance (waitForAudio) continue once the audio queue drained.
                    audioEndRef.current();
                    return;
                }
                let el: HTMLAudioElement;
                try {
                    el = new Audio(resolveMediaUrl(list[index]));
                } catch {
                    next(index + 1);
                    return;
                }
                audioRef.current.el = el;
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    if (token === audioRef.current.token) next(index + 1);
                };
                el.onended = finish;
                el.onerror = finish;
                try {
                    // Autoplay blocked / unsupported: treat as finished so waitForAudio cannot stall.
                    void el.play().catch(finish);
                } catch {
                    finish();
                }
            };
            next(0);
        },
        [stopSound],
    );

    const clearAutoTimer = useCallback(() => {
        if (autoTimerRef.current !== null) {
            window.clearTimeout(autoTimerRef.current);
            autoTimerRef.current = null;
        }
        pendingAutoRef.current = null;
    }, []);

    /* ======================================================================
     * Loading the queue / card
     * ====================================================================== */

    const syncUndoStatus = useCallback(() => {
        const gen = genRef.current;
        getUndoStatus()
            .then((status) => {
                if (gen !== genRef.current) return;
                patch({ undoStatus: status });
            })
            .catch(() => undefined);
    }, [patch]);

    const enterCongrats = useCallback(
        (gen: number) => {
            stopSound();
            busyRef.current = false;
            typeAnsRef.current = null;
            typeBusyRef.current = false;
            patch({ phase: "congrats", card: null, rendered: null, answerHtml: null, answering: false, error: null });
            void Promise.allSettled([getCongratsInfo(), getStudiedToday(), getUndoStatus()]).then(([c, s, u]) => {
                if (gen !== genRef.current) return;
                const partial: Partial<ReviewState> = {};
                if (c.status === "fulfilled") partial.congrats = c.value;
                if (s.status === "fulfilled") partial.studiedToday = s.value;
                if (u.status === "fulfilled") partial.undoStatus = u.value;
                patch(partial);
            });
        },
        [patch, stopSound],
    );

    const loadCard = useCallback(
        async (queued: QueuedCard, gen: number): Promise<boolean> => {
            // Desktop resolves the preset from the card's original deck (filtered
            // decks fall back to their source deck, then to the default preset).
            const configDeckId =
                queued.card.originalDeckId && queued.card.originalDeckId > 0
                    ? queued.card.originalDeckId
                    : queued.card.deckId && queued.card.deckId > 0
                      ? queued.card.deckId
                      : deckId;
            const [renderRes, noteRes, labelsRes, configRes] = await Promise.allSettled([
                renderExistingCard(queued.card.id),
                getNote(queued.card.noteId),
                getNextStateLabels(queued.states),
                getAutoAdvanceSettings(configDeckId),
            ]);
            if (gen !== genRef.current) return false;
            if (renderRes.status === "rejected") throw renderRes.reason;
            let rendered = await buildRenderedCardAsync(renderRes.value, { cardId: queued.card.id });
            const note = noteRes.status === "fulfilled" ? noteRes.value : null;
            const noteMarked = Array.isArray(note?.tags) && note.tags.includes("marked");
            // {{type:Field}}: like desktop _showQuestion, swap [[type:…]] for the
            // #typeans input and remember the expected answer for the answer side.
            const prepared = await prepareTypeAnswer(rendered.questionHtml, queued.card, note);
            if (gen !== genRef.current) return false;
            typeAnsRef.current = prepared.info;
            typeBusyRef.current = false;
            if (prepared.html !== rendered.questionHtml) rendered = { ...rendered, questionHtml: prepared.html };
            const rawLabels = labelsRes.status === "fulfilled" ? labelsRes.value : fallbackNextLabels(queued.states);
            const labels: [string, string, string, string] = [
                String(rawLabels[0] ?? ""),
                String(rawLabels[1] ?? ""),
                String(rawLabels[2] ?? ""),
                String(rawLabels[3] ?? ""),
            ];
            const autoConfig = configRes.status === "fulfilled" ? configRes.value : DEFAULT_AUTO_ADVANCE;
            shownAtRef.current = performance.now();
            answerShownAtRef.current = 0;
            patch({
                phase: "question",
                card: queued,
                rendered,
                answerHtml: null,
                labels,
                marked: noteMarked,
                flag: userFlag(queued.card),
                answering: false,
                error: null,
                autoConfig,
                showSeq: stateRef.current.showSeq + 1,
            });
            if (scrollRef.current) scrollRef.current.scrollTop = 0;
            if (rendered.questionSounds.length > 0 && !autoConfig.disableAutoplay) {
                playSounds(rendered.questionSounds);
            }
            return true;
        },
        [deckId, patch, playSounds],
    );

    const loadQueue = useCallback(
        async (mode: "initial" | "next" | "reload") => {
            const gen = ++genRef.current;
            clearAutoTimer();
            busyRef.current = true;
            if (mode === "initial") {
                stopSound();
                typeAnsRef.current = null;
                typeBusyRef.current = false;
                patch({ phase: "loading", error: null, card: null, rendered: null, answerHtml: null, answering: false });
            }
            try {
                if (mode === "initial") {
                    // The queue RPCs operate on the collection's current deck; when the
                    // reviewer is opened directly (deep link / view=review) make sure the
                    // studied deck is selected first.
                    try {
                        await ensureCurrentDeck(deckId);
                    } catch (err) {
                        console.warn("[study] SetCurrentDeck failed", err);
                    }
                    if (gen !== genRef.current) return;
                }
                const queued = await getQueuedCards(1);
                if (gen !== genRef.current) return;
                const counts = countsFromQueued(queued);
                const next = queued.cards && queued.cards.length > 0 ? queued.cards[0] : null;
                if (!next) {
                    typeAnsRef.current = null;
                    typeBusyRef.current = false;
                    patch({ counts, card: null, rendered: null, answerHtml: null, answering: false });
                    if (callbacksRef.current.onBackToOverview) {
                        // Desktop: reviewer.nextCard() → moveToState("overview"), where the
                        // overview renders the congrats page when nothing is queued.
                        busyRef.current = false;
                        callbacksRef.current.onBackToOverview();
                        return;
                    }
                    enterCongrats(gen);
                    return;
                }
                patch({ counts, card: next });
                await loadCard(next, gen);
                if (gen !== genRef.current) return;
                busyRef.current = false;
                syncUndoStatus();
            } catch (err) {
                if (gen !== genRef.current) return;
                busyRef.current = false;
                stopSound();
                patch({ phase: "error", error: errorMessage(err), answering: false });
            }
        },
        [clearAutoTimer, deckId, enterCongrats, loadCard, patch, stopSound, syncUndoStatus],
    );

    // Load on mount / deck change / new session; clean up on unmount or switch.
    const sessionKey = props.sessionKey;
    useEffect(() => {
        previousCardRef.current = null;
        patch({ ...INITIAL_STATE, undoStatus: EMPTY_UNDO });
        void loadQueue("initial");
        return () => {
            genRef.current += 1;
            busyRef.current = false;
            clearAutoTimer();
            stopSound();
        };
    }, [clearAutoTimer, deckId, sessionKey, loadQueue, patch, stopSound]);

    // MathJax and Image Occlusion runtimes act on the rendered card DOM. The card
    // is injected with dangerouslySetInnerHTML (inline <script> tags do not run),
    // so typeset math and set up the IO canvas explicitly after each render/flip.
    useEffect(() => {
        const host = cardHostRef.current;
        const currentPhase = state.phase;
        if (!host || !state.card || !state.rendered || (currentPhase !== "question" && currentPhase !== "answer")) return;
        const html = currentPhase === "question" ? state.rendered.questionHtml : (state.answerHtml ?? state.rendered.answerHtml);
        if (containsMathJax(host)) void typesetMathJax(host);
        if (isImageOcclusionCard(html) || isImageOcclusionCard(host)) void setupImageOcclusionFor(host);
        // Browser JS plugins: run registered card scripts and notify plugin hooks.
        const runKey = `${state.card.card.id}:${currentPhase}`;
        if (host.dataset.pluginRunKey !== runKey) {
            host.dataset.pluginRunKey = runKey;
            runPluginCardScripts();
        }
        const hookPayload = { cardId: state.card.card.id, side: currentPhase };
        emitPluginEvent(currentPhase === "question" ? "reviewer:show-question" : "reviewer:show-answer", hookPayload);
        emitPluginEvent("card:rendered", { ...hookPayload, html });
    }, [state.phase, state.card, state.rendered, state.answerHtml]);

    // Clean up audio / own-voice recording / object URLs on unmount.
    useEffect(() => {
        return () => {
            recConfirmRef.current += 1;
            recordDialogRef.current = false;
            const session = recSessionRef.current;
            if (session) {
                session.discard = true;
                session.recorder.onstop = null;
                try {
                    session.recorder.stop();
                } catch {
                    /* ignore */
                }
                if (session.timerId !== null) window.clearInterval(session.timerId);
                try {
                    session.stream.getTracks().forEach((track) => track.stop());
                } catch {
                    /* ignore */
                }
                recSessionRef.current = null;
            }
            stopSound();
            if (voiceAudioRef.current) {
                try {
                    voiceAudioRef.current.pause();
                } catch {
                    /* ignore */
                }
                voiceAudioRef.current = null;
            }
            if (savedRecordingRef.current) {
                try {
                    URL.revokeObjectURL(savedRecordingRef.current);
                } catch {
                    /* ignore */
                }
                savedRecordingRef.current = null;
            }
        };
    }, [stopSound]);

    /* ======================================================================
     * Actions
     * ====================================================================== */

    const showAnswer = useCallback(() => {
        if (busyRef.current || typeBusyRef.current) return;
        const s = stateRef.current;
        if (s.phase !== "question" || !s.card || !s.rendered) return;
        const reveal = (answerHtml: string | null) => {
            answerShownAtRef.current = performance.now();
            patch({ phase: "answer", answerHtml });
            // Like Anki, bring the answer into view when it is below the fold.
            requestAnimationFrame(() => {
                const root = contentRef.current;
                if (!root) return;
                const answer = root.querySelector("#answer");
                if (answer instanceof HTMLElement) {
                    try {
                        answer.scrollIntoView({ block: "start" });
                    } catch {
                        /* ignore */
                    }
                }
            });
        };
        const info = typeAnsRef.current;
        if (info) {
            // Desktop: _getTypedAnswer() → compare_answer() → _showAnswer(); the
            // comparison HTML replaces [[type:…]] in the answer side.
            typeBusyRef.current = true;
            const input = document.getElementById("typeans") as HTMLInputElement | null;
            const provided = input?.value ?? "";
            const answerRaw = s.rendered.answerHtml;
            compareAnswer(info.expected, provided, info.combining, info.ignoreCase)
                .catch(() => "")
                .then((output) => {
                    typeBusyRef.current = false;
                    const cur = stateRef.current;
                    if (cur.phase !== "question" || cur.card !== s.card) return;
                    let answerHtml: string | null = null;
                    if (output && /\[\[type:(.+?)\]\]/.test(answerRaw)) {
                        // Desktop _typeAnsAnswerFilter(): strip <hr id=answer> first and
                        // re-insert it before the comparison (so a {{FrontSide}} marker
                        // ends up below the q/a separator, not above it).
                        const hadHR = answerRaw.includes("<hr id=answer>");
                        const stripped = answerRaw.replace("<hr id=answer>", "");
                        const wrapped = `<div style="font-family: '${escapeStyleValue(info.font)}'; font-size: ${info.size}px">${output}</div>`;
                        const repl = hadHR ? `<hr id=answer>${wrapped}` : wrapped;
                        answerHtml = stripped.replace(TYPE_ANS_RE, () => repl);
                    }
                    reveal(answerHtml);
                    if (!cur.autoConfig.disableAutoplay) playSounds(s.rendered!.answerSounds);
                });
            return;
        }
        reveal(null);
        if (!s.autoConfig.disableAutoplay) playSounds(s.rendered.answerSounds);
    }, [patch, playSounds]);

    /** Return to the question side from the answer side (host hook for plugins). */
    const showQuestion = useCallback(() => {
        if (busyRef.current || typeBusyRef.current) return;
        const s = stateRef.current;
        if (s.phase !== "answer") return;
        answerShownAtRef.current = 0;
        patch({ phase: "question", answerHtml: null });
    }, [patch]);

    useEffect(() => {
        const onShowQuestion = () => showQuestion();
        window.addEventListener("ankiweb-ng:reviewer-show-question", onShowQuestion);
        return () => window.removeEventListener("ankiweb-ng:reviewer-show-question", onShowQuestion);
    }, [showQuestion]);

    const rate = useCallback(
        async (rating: "AGAIN" | "HARD" | "GOOD" | "EASY") => {
            if (busyRef.current) return;
            const s = stateRef.current;
            if (s.phase !== "answer" || !s.card) return;
            const queued = s.card;
            const gen = genRef.current;
            const elapsed = performance.now() - shownAtRef.current;
            const answeredAtMillis = Date.now();
            clearAutoTimer();
            busyRef.current = true;
            patch({ answering: true });
            try {
                await answerCard({
                    card: queued.card,
                    states: queued.states,
                    rating,
                    answeredAtMillis,
                    millisecondsTaken: elapsed,
                });
                previousCardRef.current = queued.card;
                if (gen !== genRef.current) return;
                decksChanged();
                await loadQueue("next");
            } catch (err) {
                if (gen !== genRef.current) return;
                busyRef.current = false;
                patch({ answering: false });
                notifyRef.current(`${S.answerFailed}：${errorMessage(err)}`, "error");
            }
        },
        [clearAutoTimer, decksChanged, loadQueue, patch],
    );

    const doUndo = useCallback(async () => {
        if (busyRef.current) return;
        const s = stateRef.current;
        if (s.phase === "loading") return;
        const gen = ++genRef.current;
        busyRef.current = true;
        patch({ answering: false });
        try {
            const status = await getUndoStatus();
            if (gen !== genRef.current) return;
            if (!status.undo) {
                patch({ undoStatus: status });
                busyRef.current = false;
                notifyRef.current(S.noUndo, "info");
                return;
            }
            const res = await undo();
            if (gen !== genRef.current) return;
            emitPluginEvent("undo:done", {
                scope: "review",
                direction: "undo",
                operation: String(res.operation ?? status.undo ?? ""),
            });
            patch({ undoStatus: res.newStatus ?? status });
            notifyRef.current(S.undoDone(String(res.operation ?? status.undo ?? "")), "info");
            decksChanged();
            await loadQueue("reload");
        } catch (err) {
            if (gen !== genRef.current) return;
            busyRef.current = false;
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
            await loadQueue("reload");
        }
    }, [decksChanged, loadQueue, patch]);

    const doRedo = useCallback(async () => {
        if (busyRef.current) return;
        const s = stateRef.current;
        if (s.phase === "loading") return;
        const gen = ++genRef.current;
        busyRef.current = true;
        patch({ answering: false });
        try {
            const status = await getUndoStatus();
            if (gen !== genRef.current) return;
            if (!status.redo) {
                patch({ undoStatus: status });
                busyRef.current = false;
                notifyRef.current(S.noRedo, "info");
                return;
            }
            const res = await redo();
            if (gen !== genRef.current) return;
            emitPluginEvent("redo:done", {
                scope: "review",
                direction: "redo",
                operation: String(res.operation ?? status.redo ?? ""),
            });
            patch({ undoStatus: res.newStatus ?? status });
            notifyRef.current(S.redoDone(String(res.operation ?? status.redo ?? "")), "info");
            decksChanged();
            await loadQueue("reload");
        } catch (err) {
            if (gen !== genRef.current) return;
            busyRef.current = false;
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
            await loadQueue("reload");
        }
    }, [decksChanged, loadQueue, patch]);

    const currentQueued = useCallback((): QueuedCard | null => {
        const s = stateRef.current;
        if (!s.card) return null;
        if (s.phase !== "question" && s.phase !== "answer") return null;
        return s.card;
    }, []);

    const setFlag = useCallback(
        async (desired: number) => {
            if (busyRef.current) return;
            const queued = currentQueued();
            if (!queued) return;
            const card = queued.card;
            const next = userFlag(card) === desired ? 0 : desired;
            const gen = genRef.current;
            busyRef.current = true;
            try {
                await setCardFlag([card.id], next);
                if (gen !== genRef.current) return;
                const latest = stateRef.current.card;
                if (latest && latest.card.id === card.id) {
                    const updatedCard: Card = { ...latest.card, flags: (Number(latest.card.flags ?? 0) & ~7) | next };
                    patch({ flag: next, card: { ...latest, card: updatedCard } });
                } else {
                    patch({ flag: next });
                }
                busyRef.current = false;
                syncUndoStatus();
            } catch (err) {
                if (gen !== genRef.current) return;
                busyRef.current = false;
                notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
            }
        },
        [currentQueued, patch, syncUndoStatus],
    );

    const toggleMark = useCallback(async () => {
        if (busyRef.current) return;
        const queued = currentQueued();
        if (!queued) return;
        const noteId = queued.card.noteId;
        const gen = genRef.current;
        busyRef.current = true;
        try {
            const note = await getNote(noteId);
            if (gen !== genRef.current) return;
            const has = Array.isArray(note.tags) && note.tags.includes("marked");
            if (has) await removeNoteTags(noteId, "marked");
            else await addNoteTags(noteId, "marked");
            if (gen !== genRef.current) return;
            patch({ marked: !has });
            busyRef.current = false;
            syncUndoStatus();
        } catch (err) {
            if (gen !== genRef.current) return;
            busyRef.current = false;
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
        }
    }, [currentQueued, patch, syncUndoStatus]);

    const burySuspend = useCallback(
        async (scope: "card" | "note", mode: BuryMode, doneText: (count: number) => string) => {
            if (busyRef.current) return;
            const queued = currentQueued();
            if (!queued) return;
            const gen = genRef.current;
            busyRef.current = true;
            patch({ answering: true });
            try {
                const count =
                    scope === "card"
                        ? await buryOrSuspend({ cardIds: [queued.card.id], mode })
                        : await buryOrSuspend({ noteIds: [queued.card.noteId], mode });
                if (gen !== genRef.current) return;
                notifyRef.current(doneText(count), "info");
                decksChanged();
                await loadQueue("next");
            } catch (err) {
                if (gen !== genRef.current) return;
                busyRef.current = false;
                patch({ answering: false });
                notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
            }
        },
        [currentQueued, decksChanged, loadQueue, patch],
    );

    const deleteCurrentNote = useCallback(async () => {
        if (busyRef.current) return;
        const queued = currentQueued();
        if (!queued) return;
        const gen = genRef.current;
        busyRef.current = true;
        patch({ answering: true });
        try {
            const removed = await removeNote(queued.card.noteId);
            if (gen !== genRef.current) return;
            // Desktop: remove_notes(...).success(tooltip(browsing_cards_deleted(count)))
            notifyRef.current(S.deleteCardsDone(removed || 1), "info");
            decksChanged();
            await loadQueue("next");
        } catch (err) {
            if (gen !== genRef.current) return;
            busyRef.current = false;
            patch({ answering: false });
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
        }
    }, [currentQueued, decksChanged, loadQueue, patch]);

    const createCopy = useCallback(async () => {
        if (busyRef.current) return;
        const queued = currentQueued();
        if (!queued) return;
        const cb = callbacksRef.current;
        if (cb.onCreateCopy) {
            cb.onCreateCopy(queued.card.noteId, queued.card.deckId);
            return;
        }
        const gen = genRef.current;
        busyRef.current = true;
        try {
            const note: Note = await getNote(queued.card.noteId);
            if (gen !== genRef.current) return;
            const fresh = await newNote(note.notetypeId);
            if (gen !== genRef.current) return;
            fresh.fields = [...(note.fields ?? [])];
            fresh.tags = [...(note.tags ?? [])];
            await addNote(fresh, queued.card.deckId);
            if (gen !== genRef.current) return;
            busyRef.current = false;
            notifyRef.current(S.copyCreated, "success");
            decksChanged();
        } catch (err) {
            if (gen !== genRef.current) return;
            busyRef.current = false;
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
        }
    }, [currentQueued, decksChanged]);

    const openOptions = useCallback(async () => {
        const cb = callbacksRef.current;
        if (!cb.onOpenOptions) {
            notifyRef.current(S.optionsUnavailable, "info");
            return;
        }
        // Desktop confirm_deck_then_display_options(): when the studied deck and
        // the card's deck(s) differ, ask which deck's options to show.
        const queued = currentQueued();
        const ids: number[] = [];
        const add = (id: number | undefined | null) => {
            const n = Number(id ?? 0);
            if (n > 0 && !ids.includes(n)) ids.push(n);
        };
        add(deckId);
        if (queued) {
            add(queued.card.originalDeckId);
            add(queued.card.deckId);
        }
        if (ids.length <= 1) {
            cb.onOpenOptions(ids[0] ?? deckId);
            return;
        }
        try {
            const decks = await Promise.all(
                ids.map(async (id) => {
                    const deck = await getDeck(id);
                    return { id, name: deck.name, filtered: !!deck.filtered };
                }),
            );
            decks.sort((a, b) => Number(a.filtered) - Number(b.filtered));
            setDeckPrompt({ decks: decks.map(({ id, name }) => ({ id, name })) });
        } catch {
            cb.onOpenOptions(deckId);
        }
    }, [currentQueued, deckId]);

    const openCustomStudy = useCallback(() => {
        const cb = callbacksRef.current;
        if (cb.onCustomStudy) cb.onCustomStudy(deckId);
        else notifyRef.current(S.customStudyUnavailable, "info");
    }, [deckId]);

    const editCurrent = useCallback(() => {
        const queued = currentQueued();
        if (!queued) return;
        const cb = callbacksRef.current;
        if (cb.onEditCard) cb.onEditCard(queued.card.id, queued.card.noteId);
        else if (cb.onBrowseCard) cb.onBrowseCard(queued.card.id, queued.card.noteId);
        else notifyRef.current(S.editUnavailable, "info");
    }, [currentQueued]);

    const replayAudio = useCallback(() => {
        const s = stateRef.current;
        if (!s.rendered) return;
        // Desktop replay_audio(card, False): answer-side replay plays the answer
        // tags, and unless skip_question_when_replaying_answer (replayq) is set,
        // re-plays the question tags first.
        const names =
            s.phase === "question"
                ? s.rendered.questionSounds
                : s.autoConfig.skipQuestionWhenReplayingAnswer
                  ? s.rendered.answerSounds
                  : [...s.rendered.questionSounds, ...s.rendered.answerSounds];
        if (names.length > 0) playSounds(names);
    }, [playSounds]);

    const togglePauseAudio = useCallback(() => {
        const el = audioRef.current.el;
        if (!el) return;
        if (el.paused) {
            try {
                void el.play().catch(() => undefined);
            } catch {
                /* ignore */
            }
        } else {
            try {
                el.pause();
            } catch {
                /* ignore */
            }
        }
    }, []);

    const seekAudio = useCallback((delta: number) => {
        const el = audioRef.current.el;
        if (!el) return;
        try {
            const duration = Number.isFinite(el.duration) ? el.duration : Number.POSITIVE_INFINITY;
            el.currentTime = Math.max(0, Math.min(duration, el.currentTime + delta));
        } catch {
            /* ignore */
        }
    }, []);

    /* ---- own voice: record (Shift+V) / replay (V) — desktop RecordDialog flow ---- */
    const playVoiceUrl = useCallback((url: string) => {
        const prev = voiceAudioRef.current;
        if (prev) {
            try {
                prev.pause();
            } catch {
                /* ignore */
            }
        }
        try {
            const el = new Audio(url);
            voiceAudioRef.current = el;
            el.onended = () => {
                if (voiceAudioRef.current === el) voiceAudioRef.current = null;
            };
            void el.play().catch(() => undefined);
        } catch {
            /* ignore */
        }
    }, []);

    const recordVoice = useCallback(async () => {
        if (recordDialogRef.current || recSessionRef.current) return;
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            notifyRef.current(S.recordFailed, "error");
            return;
        }
        recordDialogRef.current = true;
        const confirm = ++recConfirmRef.current;
        setRecordDialog({ status: "starting", elapsedMs: 0 });
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
            if (confirm === recConfirmRef.current) {
                recordDialogRef.current = false;
                setRecordDialog(null);
            }
            console.warn("[study] getUserMedia failed", err);
            notifyRef.current(S.recordFailed, "error");
            return;
        }
        if (confirm !== recConfirmRef.current) {
            // Cancelled / unmounted while the microphone was still starting.
            try {
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
            return;
        }
        let recorder: MediaRecorder | null = null;
        try {
            const mime = pickRecorderMime();
            recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        } catch {
            try {
                recorder = new MediaRecorder(stream);
            } catch (err) {
                recorder = null;
                console.warn("[study] MediaRecorder failed", err);
            }
        }
        if (!recorder) {
            try {
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
            recordDialogRef.current = false;
            setRecordDialog(null);
            notifyRef.current(S.recordFailed, "error");
            return;
        }
        const session: RecordingSession = {
            stream,
            recorder,
            chunks: [],
            discard: false,
            startedAt: performance.now(),
            timerId: null,
        };
        recSessionRef.current = session;
        recorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) session.chunks.push(event.data);
        };
        recorder.onstop = () => {
            if (session.timerId !== null) {
                window.clearInterval(session.timerId);
                session.timerId = null;
            }
            try {
                session.stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
            if (recSessionRef.current === session) recSessionRef.current = null;
            recordDialogRef.current = false;
            setRecordDialog((cur) => (cur ? null : cur));
            if (session.discard) return;
            if (session.chunks.length === 0) {
                notifyRef.current(S.recordFailed, "error");
                return;
            }
            let url: string;
            try {
                const blob = new Blob(session.chunks, { type: recorder.mimeType || "audio/webm" });
                url = URL.createObjectURL(blob);
            } catch {
                notifyRef.current(S.recordFailed, "error");
                return;
            }
            if (savedRecordingRef.current) {
                try {
                    URL.revokeObjectURL(savedRecordingRef.current);
                } catch {
                    /* ignore */
                }
            }
            savedRecordingRef.current = url;
            setHasRecording(true);
            // Desktop onRecordVoice.after_record: keep the clip and replay it right away.
            playVoiceUrl(url);
        };
        recorder.onerror = () => {
            // Stop unexpectedly: discard whatever was captured.
            session.discard = true;
        };
        try {
            recorder.start();
        } catch (err) {
            try {
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
            recSessionRef.current = null;
            recordDialogRef.current = false;
            setRecordDialog(null);
            console.warn("[study] MediaRecorder.start failed", err);
            notifyRef.current(S.recordFailed, "error");
            return;
        }
        setRecordDialog({ status: "recording", elapsedMs: 0 });
        session.timerId = window.setInterval(() => {
            setRecordDialog((cur) =>
                cur && cur.status === "recording"
                    ? { ...cur, elapsedMs: performance.now() - session.startedAt }
                    : cur,
            );
        }, 100);
    }, [playVoiceUrl]);

    /** Stop the microphone: save=true keeps the clip (and replays it), false discards it. */
    const stopRecording = useCallback((save: boolean) => {
        recConfirmRef.current += 1;
        const session = recSessionRef.current;
        if (!session) {
            // Still waiting for getUserMedia: cancel the pending request.
            recordDialogRef.current = false;
            setRecordDialog(null);
            return;
        }
        session.discard = !save;
        try {
            session.recorder.stop();
        } catch {
            try {
                session.stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* ignore */
            }
            if (recSessionRef.current === session) recSessionRef.current = null;
            recordDialogRef.current = false;
            setRecordDialog(null);
        }
    }, []);

    const replayVoice = useCallback(() => {
        const url = savedRecordingRef.current;
        if (!url || recSessionRef.current) {
            notifyRef.current(S.notRecorded, "info");
            return;
        }
        playVoiceUrl(url);
    }, [playVoiceUrl]);

    /* ---- auto advance (Shift+A) + screen timer — desktop reviewer.py semantics ---- */
    showAnswerRef.current = showAnswer;
    rateRef.current = rate;
    burySuspendRef.current = burySuspend;

    const runAutoAction = useCallback((side: "question" | "answer") => {
        const s = stateRef.current;
        if (side === "question") {
            if (s.phase !== "question" || busyRef.current) return;
            if (s.autoConfig.questionAction === "SHOW_REMINDER") {
                notifyRef.current(S.questionTimeElapsed, "info");
                return;
            }
            showAnswerRef.current();
            return;
        }
        if (s.phase !== "answer" || busyRef.current) return;
        switch (s.autoConfig.answerAction) {
            case "ANSWER_AGAIN":
                void rateRef.current("AGAIN");
                break;
            case "ANSWER_HARD":
                void rateRef.current("HARD");
                break;
            case "ANSWER_GOOD":
                void rateRef.current("GOOD");
                break;
            case "SHOW_REMINDER":
                notifyRef.current(S.answerTimeElapsed, "info");
                break;
            case "BURY_CARD":
            default:
                void burySuspendRef.current("card", "BURY_USER", S.cardBuried);
                break;
        }
    }, []);

    /** Arms the auto-advance timer for the side currently shown (desktop _auto_advance_to_*_if_enabled). */
    const scheduleAutoAdvance = useCallback(() => {
        if (autoTimerRef.current !== null) {
            window.clearTimeout(autoTimerRef.current);
            autoTimerRef.current = null;
        }
        pendingAutoRef.current = null;
        const s = stateRef.current;
        if (!s.autoAdvance) return;
        if (s.phase !== "question" && s.phase !== "answer") return;
        if (busyRef.current) return;
        const side = s.phase;
        const secs = side === "question" ? s.autoConfig.secondsToShowQuestion : s.autoConfig.secondsToShowAnswer;
        if (!(secs > 0)) return;
        const gen = genRef.current;
        const seq = s.showSeq;
        const delay = Math.max(0, Math.round(secs * 1000));
        autoTimerRef.current = window.setTimeout(() => {
            autoTimerRef.current = null;
            const now = stateRef.current;
            if (gen !== genRef.current || now.showSeq !== seq || now.phase !== side) return;
            if (!now.autoAdvance || busyRef.current) return;
            // Desktop disables auto advance when the main window lost focus (a
            // dialog / menu / child window is open, the tab is hidden, or another
            // browser window took focus).
            if (hasBlockingOverlay() || document.hidden || !document.hasFocus()) {
                patch({ autoAdvance: false });
                return;
            }
            if (now.autoConfig.waitForAudio && isAudioPlayingRef.current) {
                // Desktop waits for the audio to finish, then runs the timed action.
                pendingAutoRef.current = side;
                return;
            }
            runAutoAction(side);
        }, delay);
    }, [patch, runAutoAction]);

    audioEndRef.current = () => {
        const pending = pendingAutoRef.current;
        if (!pending) return;
        pendingAutoRef.current = null;
        const s = stateRef.current;
        if (!s.autoAdvance || s.phase !== pending || busyRef.current) return;
        runAutoAction(pending);
    };

    const toggleAutoAdvance = useCallback(() => {
        const next = !stateRef.current.autoAdvance;
        patch({ autoAdvance: next });
        notifyRef.current(next ? S.autoAdvanceOn : S.autoAdvanceOff, "info");
    }, [patch]);

    const unburyFromCongrats = useCallback(async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        try {
            await unburyDeck(deckId, "ALL");
            notifyRef.current(S.unbury, "success");
            decksChanged();
            await loadQueue("reload");
        } catch (err) {
            busyRef.current = false;
            notifyRef.current(`${S.operationFailed}：${errorMessage(err)}`, "error");
        }
    }, [deckId, decksChanged, loadQueue]);

    const continueStudy = useCallback(async () => {
        await loadQueue("reload");
        if (stateRef.current.phase === "congrats") notifyRef.current(S.noCardsDue, "info");
    }, [loadQueue]);

    const exitStudy = useCallback(() => {
        const cb = callbacksRef.current;
        if (cb.onExit) cb.onExit();
        else if (cb.onBackToOverview) cb.onBackToOverview();
        else notifyRef.current(S.noCardsDue, "info");
    }, []);

    /* ======================================================================
     * More menu
     * ====================================================================== */

    const openMore = useCallback(() => {
        const button = moreBtnRef.current;
        if (!button) return;
        const rect = button.getBoundingClientRect();
        setMoreAnchor({ left: Math.max(4, rect.right - 212), top: Math.max(4, rect.top - 500) });
        setMoreOpen(true);
    }, []);

    const closeMore = useCallback(() => setMoreOpen(false), []);

    useLayoutEffect(() => {
        if (!moreOpen || !moreAnchor) return;
        const panel = document.querySelector('[data-testid="review-more-menu"]') as HTMLElement | null;
        const button = moreBtnRef.current;
        if (!panel || !button) return;
        const panelRect = panel.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        const left = Math.max(4, Math.min(window.innerWidth - panelRect.width - 4, buttonRect.right - panelRect.width));
        const top = Math.max(4, Math.min(window.innerHeight - panelRect.height - 4, buttonRect.top - panelRect.height - 2));
        if (Math.abs(left - moreAnchor.left) > 0.5 || Math.abs(top - moreAnchor.top) > 0.5) {
            setMoreAnchor({ left, top });
        }
    }, [moreOpen, moreAnchor]);

    useEffect(() => {
        if (!moreOpen) return;
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element | null;
            if (target?.closest(".ui-menu")) return;
            if (target?.closest('[data-testid="review-more"]')) return;
            setMoreOpen(false);
        };
        const onDismiss = () => setMoreOpen(false);
        const id = window.setTimeout(() => {
            window.addEventListener("pointerdown", onPointerDown, true);
            window.addEventListener("resize", onDismiss);
            window.addEventListener("blur", onDismiss);
        }, 0);
        return () => {
            window.clearTimeout(id);
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("resize", onDismiss);
            window.removeEventListener("blur", onDismiss);
        };
    }, [moreOpen]);

    const openCardInfo = useCallback((previous: boolean) => {
        if (previous) {
            setCardInfo({ cardId: previousCardRef.current?.id ?? null, title: S.previousCardInfo });
        } else {
            const queued = currentQueued();
            if (!queued) return;
            setCardInfo({ cardId: queued.card.id, title: S.cardInfo });
        }
    }, [currentQueued]);

    const openResetDialog = useCallback(() => {
        const queued = currentQueued();
        if (!queued) return;
        setResetDialog({ cardId: queued.card.id });
    }, [currentQueued]);

    const openDueDialog = useCallback(() => {
        const queued = currentQueued();
        if (!queued) return;
        setDueDialog({ cardId: queued.card.id });
    }, [currentQueued]);

    const moreEntries = useMemo<MenuEntry[]>(() => {
        const s = state;
        return [
            {
                id: "flag-card",
                label: S.flagCard,
                submenu: S.flagLabels.map((label, index) => ({
                    id: `flag-${index + 1}`,
                    label,
                    shortcut: `Ctrl+${index + 1}`,
                    checked: s.flag === index + 1,
                    group: "flag",
                    testId: `review-flag-${index + 1}`,
                    onSelect: () => void setFlag(index + 1),
                })),
            },
            { id: "bury-card", label: S.buryCard, shortcut: "-", testId: "review-menu-bury-card", onSelect: () => void burySuspend("card", "BURY_USER", S.cardBuried) },
            { id: "forget-card", label: `${S.forgetCard}…`, shortcut: "Ctrl+Alt+N", testId: "review-menu-forget-card", onSelect: openResetDialog },
            { id: "set-due", label: `${S.setDueDate}…`, shortcut: "Ctrl+Shift+D", testId: "review-menu-set-due", onSelect: openDueDialog },
            { id: "suspend-card", label: S.suspendCard, shortcut: "@", testId: "review-menu-suspend-card", onSelect: () => void burySuspend("card", "SUSPEND", () => S.cardSuspended) },
            { id: "options", label: S.options, shortcut: "O", testId: "review-menu-options", onSelect: openOptions },
            { id: "card-info", label: S.cardInfo, shortcut: "I", testId: "review-menu-card-info", onSelect: () => openCardInfo(false) },
            { id: "prev-card-info", label: S.previousCardInfo, shortcut: "Ctrl+Alt+I", testId: "review-menu-prev-card-info", onSelect: () => openCardInfo(true) },
            menuSeparator,
            { id: "mark-note", label: S.markNote, shortcut: "*", checked: s.marked, testId: "review-menu-mark", onSelect: () => void toggleMark() },
            { id: "bury-note", label: S.buryNote, shortcut: "=", testId: "review-menu-bury-note", onSelect: () => void burySuspend("note", "BURY_USER", S.cardBuried) },
            { id: "suspend-note", label: S.suspendNote, shortcut: "!", testId: "review-menu-suspend-note", onSelect: () => void burySuspend("note", "SUSPEND", () => S.noteSuspended) },
            { id: "create-copy", label: `${S.createCopy}…`, shortcut: "Ctrl+Alt+E", testId: "review-menu-create-copy", onSelect: () => void createCopy() },
            { id: "delete-note", label: S.deleteNote, shortcut: "Ctrl+Del", testId: "review-menu-delete-note", onSelect: () => void deleteCurrentNote() },
            menuSeparator,
            { id: "replay-audio", label: S.replayAudio, shortcut: "R", testId: "review-menu-replay-audio", onSelect: replayAudio },
            { id: "pause-audio", label: S.pauseAudio, shortcut: "5", testId: "review-menu-pause-audio", onSelect: togglePauseAudio },
            { id: "audio-back", label: S.audioBack5s, shortcut: "6", testId: "review-menu-audio-back", onSelect: () => seekAudio(-5) },
            { id: "audio-forward", label: S.audioForward5s, shortcut: "7", testId: "review-menu-audio-forward", onSelect: () => seekAudio(5) },
            { id: "record-voice", label: S.recordVoice, shortcut: "Shift+V", testId: "review-menu-record-voice", onSelect: () => void recordVoice() },
            { id: "replay-voice", label: S.replayVoice, shortcut: "V", testId: "review-menu-replay-voice", onSelect: replayVoice },
            { id: "auto-advance", label: S.autoAdvance, shortcut: "Shift+A", checked: s.autoAdvance, testId: "review-menu-auto-advance", onSelect: toggleAutoAdvance },
        ];
    }, [
        state,
        setFlag,
        burySuspend,
        openResetDialog,
        openDueDialog,
        openOptions,
        openCardInfo,
        toggleMark,
        createCopy,
        deleteCurrentNote,
        replayAudio,
        togglePauseAudio,
        seekAudio,
        recordVoice,
        replayVoice,
        toggleAutoAdvance,
    ]);

    useEffect(() => {
        const sync = () => {
            setReviewPrefs((prev) => {
                const next = readReviewLocalPrefs();
                return sameReviewPrefs(prev, next) ? prev : next;
            });
        };
        sync();
        window.addEventListener("storage", sync);
        window.addEventListener("focus", sync);
        document.addEventListener("visibilitychange", sync);
        const timer = window.setInterval(sync, 1000);
        return () => {
            window.removeEventListener("storage", sync);
            window.removeEventListener("focus", sync);
            document.removeEventListener("visibilitychange", sync);
            window.clearInterval(timer);
        };
    }, []);

    /* ======================================================================
     * Keyboard shortcuts (capture phase so the shell's global hotkeys defer)
     * ====================================================================== */

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            // The shell's Edit > Undo / Redo menu dispatches a synthetic keydown
            // directly on window while the reviewer is active (it cannot wait for
            // the menu to unmount); let those through even though a menu is open.
            const syntheticForReviewer = e.target === window && !e.isTrusted;
            if (!syntheticForReviewer) {
                // Desktop typeans onkeypress="_typeAnsPress()": Enter shows the answer.
                if (e.target instanceof HTMLInputElement && e.target.id === "typeans") {
                    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        showAnswer();
                    }
                    return;
                }
                if (isTypingTarget(e.target)) return;
                if (hasBlockingOverlay()) return;
            }
            const s = stateRef.current;
            if (s.phase === "loading" || s.phase === "error") return;
            const ctrl = e.ctrlKey || e.metaKey;
            const alt = e.altKey;
            const shift = e.shiftKey;
            const key = e.key;
            const lower = key.length === 1 ? key.toLowerCase() : key;
            const consume = () => {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
            };

            // Ctrl+Alt+... combinations first.
            if (ctrl && alt) {
                if (lower === "n") {
                    consume();
                    openResetDialog();
                } else if (lower === "e") {
                    consume();
                    void createCopy();
                } else if (lower === "i") {
                    consume();
                    openCardInfo(true);
                }
                return;
            }
            if (ctrl && shift) {
                if (lower === "z") {
                    consume();
                    void doRedo();
                } else if (lower === "d") {
                    consume();
                    openDueDialog();
                }
                return;
            }
            if (ctrl) {
                if (lower === "z") {
                    consume();
                    void doUndo();
                } else if (lower === "y") {
                    consume();
                    void doRedo();
                } else if (key === "Delete") {
                    consume();
                    void deleteCurrentNote();
                } else if (key === "Backspace") {
                    // macOS uses Ctrl+Backspace for Delete Note.
                    consume();
                    void deleteCurrentNote();
                } else if (/^[1-7]$/.test(key)) {
                    consume();
                    void setFlag(Number(key));
                }
                return;
            }
            if (alt) return;

            // Plain / shifted keys.
            if (key === " " || key === "Enter") {
                // Desktop onEnterKey(): question side shows the answer (typing
                // cards submit in the #typeans branch above); answer side only
                // rates when 首选项 → 复习「空格键评估」 is on, using the focused
                // answer button's ease (selectedAnswerButton) or GOOD (3).
                consume();
                if (s.phase === "question") {
                    showAnswer();
                } else if (s.phase === "answer") {
                    const prefs = readReviewLocalPrefs();
                    if (prefs.spacebarRatesCard) void rate(focusedRatingEase() ?? "GOOD");
                }
                return;
            }
            if (key === "*") {
                consume();
                void toggleMark();
                return;
            }
            if (key === "-") {
                consume();
                void burySuspend("card", "BURY_USER", S.cardBuried);
                return;
            }
            if (key === "=") {
                consume();
                void burySuspend("note", "BURY_USER", S.cardBuried);
                return;
            }
            if (key === "!") {
                consume();
                void burySuspend("note", "SUSPEND", () => S.noteSuspended);
                return;
            }
            if (key === "@") {
                consume();
                void burySuspend("card", "SUSPEND", () => S.cardSuspended);
                return;
            }
            if (key === "F5") {
                consume();
                replayAudio();
                return;
            }
            // Custom answer keys (desktop _shortcutKeys generate_default_answer_keys):
            // non-fixed single-character keys map to a rating; digits 1-4 are not
            // fixed shortcuts so custom mappings (including onto 1-4) still apply.
            // Case is matched exactly against KeyboardEvent.key.
            {
                const answerKeys = buildAnswerKeyMap(readReviewLocalPrefs());
                const fixedKey = shift ? lower === "a" || lower === "v" : FIXED_PLAIN_KEYS.has(lower);
                if (!fixedKey) {
                    const mapped = answerKeys.get(key);
                    if (mapped) {
                        consume();
                        if (s.phase === "answer") void rate(mapped);
                        return;
                    }
                }
            }
            if (shift) {
                if (lower === "a") {
                    consume();
                    toggleAutoAdvance();
                } else if (lower === "v") {
                    consume();
                    void recordVoice();
                }
                return;
            }
            switch (lower) {
                case "m":
                    consume();
                    openMore();
                    break;
                case "e":
                    consume();
                    editCurrent();
                    break;
                case "o":
                    consume();
                    openOptions();
                    break;
                case "i":
                    consume();
                    openCardInfo(false);
                    break;
                case "r":
                    consume();
                    replayAudio();
                    break;
                case "5":
                    consume();
                    togglePauseAudio();
                    break;
                case "6":
                    consume();
                    seekAudio(-5);
                    break;
                case "7":
                    consume();
                    seekAudio(5);
                    break;
                case "u":
                    consume();
                    void doUndo();
                    break;
                case "s":
                    // Desktop main window: ("s", self.onStudyKey) -> review goes back to overview.
                    consume();
                    callbacksRef.current.onBackToOverview?.();
                    break;
                case "v":
                    consume();
                    replayVoice();
                    break;
                default:
                    break;
            }
        };
        activeReviewKeyHandler = onKeyDown;
        return () => {
            if (activeReviewKeyHandler === onKeyDown) activeReviewKeyHandler = null;
        };
    }, [
        deleteCurrentNote,
        doRedo,
        doUndo,
        editCurrent,
        openCardInfo,
        openDueDialog,
        openMore,
        openOptions,
        openResetDialog,
        rate,
        recordVoice,
        replayAudio,
        replayVoice,
        seekAudio,
        setFlag,
        showAnswer,
        burySuspend,
        toggleAutoAdvance,
        toggleMark,
        togglePauseAudio,
        createCopy,
    ]);

    /* Focus the type-in-the-answer input whenever a new question appears
     * (desktop reviewer index.ts onShownHook: typeans.focus()). */
    useEffect(() => {
        if (state.phase !== "question") return;
        const input = document.getElementById("typeans") as HTMLInputElement | null;
        if (input) {
            try {
                input.focus({ preventScroll: true });
            } catch {
                input.focus();
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.phase, state.showSeq]);

    /* ======================================================================
     * Congrats page side effects
     * ====================================================================== */

    useEffect(() => {
        if (state.phase !== "congrats") return;
        const id = window.setInterval(() => {
            const gen = genRef.current;
            void Promise.allSettled([getCongratsInfo(), getStudiedToday()]).then(([c, s]) => {
                if (gen !== genRef.current || stateRef.current.phase !== "congrats") return;
                const partial: Partial<ReviewState> = {};
                if (c.status === "fulfilled") partial.congrats = c.value;
                if (s.status === "fulfilled") partial.studiedToday = s.value;
                patch(partial);
            });
        }, 60000);
        return () => window.clearInterval(id);
    }, [state.phase, patch]);

    /* ======================================================================
     * Auto advance + screen timer (desktop reviewer.py / reviewer-bottom.ts)
     * ====================================================================== */

    // Re-arm the auto-advance timer whenever the displayed side, card, enabled
    // flag or preset changes. Manual actions clear it before awaiting.
    useEffect(() => {
        scheduleAutoAdvance();
    }, [scheduleAutoAdvance, state.phase, state.autoAdvance, state.autoConfig, state.showSeq]);

    // The screen timer (deck preset: 显示屏幕计时器) counts up from 0 in the 更多
    // button and turns red once it reaches 回答时间记录上限 (capAnswerTimeToSecs);
    // 显示答案后停止屏幕计时器 freezes it when the answer is shown.
    const timerVisible =
        state.autoConfig.showTimer && (state.phase === "question" || state.phase === "answer") && !!state.card;
    const timerFrozen = state.phase === "answer" && state.autoConfig.stopTimerOnAnswer;
    const timerRunning = timerVisible && !timerFrozen;
    useEffect(() => {
        if (!timerRunning) return;
        const id = window.setInterval(() => setTimerTick((n) => n + 1), 250);
        return () => window.clearInterval(id);
    }, [timerRunning, state.showSeq, state.phase]);

    /* ======================================================================
     * Render
     * ====================================================================== */

    const phase = state.phase;
    const hasCard = !!state.card && (phase === "question" || phase === "answer");
    const activeQueue = state.card?.queue ?? "";
    const showAnswerButton = phase !== "answer";

    const timerSeconds = (() => {
        if (!timerVisible) return null;
        const start = shownAtRef.current;
        const end = timerFrozen ? answerShownAtRef.current || start : performance.now();
        const elapsedMs = Math.max(0, end - start);
        const total = Math.floor(elapsedMs / 1000);
        const minutes = Math.floor(total / 60);
        const seconds = total % 60;
        const cap = state.autoConfig.capAnswerTimeToSecs;
        return {
            text: `${minutes}:${String(seconds).padStart(2, "0")}`,
            over: cap > 0 && elapsedMs >= cap * 1000,
        };
    })();

    const finished = phase === "congrats";

    const onContentClick = useCallback(
        (e: ReactMouseEvent<HTMLDivElement>) => {
            const target = e.target as Element | null;
            const link = target?.closest("a.replay-button, a.soundLink") as HTMLElement | null;
            if (!link) return;
            e.preventDefault();
            const sound = link.getAttribute("data-sound");
            if (sound) playSounds([sound]);
        },
        [playSounds],
    );

    return (
        <div className="study-view study-view--review" data-testid="study-view" data-study-view="review">
            <div
                className="study-review"
                data-testid="reviewer"
                data-phase={phase}
                data-answering={state.answering ? "true" : "false"}
                data-auto-advance={state.autoAdvance ? "true" : "false"}
                data-timer={timerSeconds ? (timerSeconds.over ? "over" : "on") : "off"}
            >
                {hasCard && state.rendered && state.card ? (
                    <>
                        {state.flag > 0 ? (
                            <div className="study-review__flag" aria-hidden="true" data-testid="review-flag-icon" data-flag={state.flag}>
                                <FlagGlyph flag={state.flag} />
                            </div>
                        ) : null}
                        {state.marked ? (
                            <div className="study-review__mark" aria-hidden="true" data-testid="review-mark-icon">
                                <MarkGlyph />
                            </div>
                        ) : null}
                    </>
                ) : null}
                <div
                    ref={(node) => {
                        scrollRef.current = node;
                        contentRef.current = node;
                    }}
                    className={cn("study-review__stage", phase === "congrats" && "is-congrats")}
                    data-testid="review-stage"
                    onClick={onContentClick}
                >
                    {phase === "loading" ? <Spinner label={S.loading} /> : null}
                    {phase === "error" ? (
                        <ErrorBox
                            message={S.reviewLoadFailed}
                            detail={state.error ?? undefined}
                            onRetry={() => void loadQueue("initial")}
                            testId="reviewer-error"
                        />
                    ) : null}
                    {phase === "congrats" ? (
                        // Fallback only: StudyView always provides onBackToOverview, so a
                        // drained queue returns to the overview's congrats page like desktop.
                        <CongratsPage
                            prefix="review"
                            info={state.congrats}
                            studiedToday={state.studiedToday}
                            onUnbury={() => void unburyFromCongrats()}
                            unburyDisabled={finished || state.answering}
                            onCustomStudy={openCustomStudy}
                            onContinue={() => void continueStudy()}
                            onExit={exitStudy}
                        />
                    ) : null}
                    {hasCard && state.rendered && state.card ? (
                        <>
                            <div
                                key={`${state.card.card.id}:${phase}`}
                                ref={cardHostRef}
                                className={cardHostClassName(
                                    state.card.card.templateIdx,
                                    darkTheme ? "nightMode night_mode" : undefined,
                                )}
                                data-testid="review-card-content"
                                data-side={phase === "question" ? "question" : "answer"}
                                data-card-id={state.card.card.id}
                                dangerouslySetInnerHTML={{
                                    __html:
                                        phase === "question"
                                            ? state.rendered.questionHtml
                                            : (state.answerHtml ?? state.rendered.answerHtml),
                                }}
                            />
                        </>
                    ) : null}
                    <style>{state.rendered?.scopedCss ?? ""}</style>
                </div>

                {phase !== "congrats" ? (
                    <div className="study-review__bar" data-testid="reviewer-bar">
                        <button
                            type="button"
                            className="study-bar-btn study-bar-btn--edit"
                            data-testid="review-edit"
                            title={S.shortcutHint("E")}
                            disabled={!hasCard}
                            onClick={editCurrent}
                        >
                            {S.edit}
                        </button>
                        <div className="study-review__center">
                            {showAnswerButton ? (
                                <div className="study-review__answerwrap">
                                    {phase !== "error" ? (
                                        <div className="study-review__counts" data-testid="reviewer-counts" aria-label="待学习数量">
                                            <span
                                                className={cn("study-count", "study-count--new", activeQueue === "NEW" && "is-current")}
                                                data-testid="review-count-new"
                                            >
                                                {activeQueue === "NEW" ? <u>{state.counts.new}</u> : state.counts.new}
                                            </span>
                                            <span className="study-review__plus">+</span>
                                            <span
                                                className={cn("study-count", "study-count--learn", activeQueue === "LEARNING" && "is-current")}
                                                data-testid="review-count-learn"
                                            >
                                                {activeQueue === "LEARNING" ? <u>{state.counts.learning}</u> : state.counts.learning}
                                            </span>
                                            <span className="study-review__plus">+</span>
                                            <span
                                                className={cn("study-count", "study-count--review", activeQueue === "REVIEW" && "is-current")}
                                                data-testid="review-count-review"
                                            >
                                                {activeQueue === "REVIEW" ? <u>{state.counts.review}</u> : state.counts.review}
                                            </span>
                                        </div>
                                    ) : null}
                                    <button
                                        type="button"
                                        className="study-bar-btn study-review__show"
                                        data-testid="review-show-answer"
                                        title={S.shortcutHint("空格键")}
                                        disabled={phase !== "question"}
                                        onClick={showAnswer}
                                    >
                                        {S.showAnswer}
                                    </button>
                                </div>
                            ) : (
                                <div className="study-review__ratings" data-testid="reviewer-ratings">
                                    {RATINGS.map((rating, index) => (
                                        <div className="study-review__rating" key={rating}>
                                            <span
                                                className="study-review__ease-label"
                                                data-testid={`review-ease-label-${rating.toLowerCase()}`}
                                            >
                                                {state.labels[index]}
                                            </span>
                                            <button
                                                type="button"
                                                className={cn("study-bar-btn", "study-review__ease", rating === "GOOD" && "is-default")}
                                                data-testid={`review-rating-${rating.toLowerCase()}`}
                                                data-ease={index + 1}
                                                title={
                                                    reviewPrefs.answerKeys[rating as Rating]
                                                        ? S.shortcutHint(reviewPrefs.answerKeys[rating as Rating])
                                                        : undefined
                                                }
                                                disabled={phase !== "answer" || state.answering}
                                                onClick={() => void rate(rating)}
                                            >
                                                {RATING_LABELS[rating]}
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                        <button
                            type="button"
                            ref={moreBtnRef}
                            className="study-bar-btn study-bar-btn--more"
                            data-testid="review-more"
                            title={S.shortcutHint("M")}
                            aria-haspopup="menu"
                            aria-expanded={moreOpen}
                            disabled={!hasCard}
                            onClick={() => (moreOpen ? closeMore() : openMore())}
                        >
                            {timerSeconds ? (
                                <span
                                    className={cn("study-bar-timer", timerSeconds.over && "is-over")}
                                    data-testid="review-timer"
                                    data-over={timerSeconds.over ? "true" : "false"}
                                    aria-hidden="true"
                                >
                                    {timerSeconds.text}
                                </span>
                            ) : null}
                            {S.more}
                            <DownTriangle />
                        </button>
                    </div>
                ) : null}

                <FloatingMenu
                    open={moreOpen}
                    anchor={moreAnchor}
                    entries={moreEntries}
                    onClose={closeMore}
                    testId="review-more-menu"
                    ariaLabel={S.more}
                    minWidth={212}
                />

                <CardInfoDialog
                    open={cardInfo !== null}
                    cardId={cardInfo?.cardId ?? null}
                    title={cardInfo?.title}
                    onClose={() => setCardInfo(null)}
                    onCopied={(message) => notify(message, "info")}
                />
                <SetDueDateDialog
                    open={dueDialog !== null}
                    cardIds={dueDialog ? [dueDialog.cardId] : []}
                    onClose={() => setDueDialog(null)}
                    onDone={(_days, count) => {
                        notify(S.setDueDateDone(count), "success");
                        decksChanged();
                        void loadQueue("reload");
                    }}
                />
                <DeckPromptDialog
                    open={deckPrompt != null}
                    decks={deckPrompt?.decks ?? []}
                    onPick={(id) => {
                        setDeckPrompt(null);
                        callbacksRef.current.onOpenOptions?.(id);
                    }}
                    onClose={() => setDeckPrompt(null)}
                />
                <ResetCardDialog
                    open={resetDialog !== null}
                    cardIds={resetDialog ? [resetDialog.cardId] : []}
                    onClose={() => setResetDialog(null)}
                    onDone={(count) => {
                        notify(S.forgotCards(count), "success");
                        decksChanged();
                        void loadQueue("reload");
                    }}
                />
                <RecordVoiceDialog
                    open={recordDialog !== null}
                    status={recordDialog?.status ?? "starting"}
                    elapsedMs={recordDialog?.elapsedMs ?? 0}
                    onSave={() => stopRecording(true)}
                    onCancel={() => stopRecording(false)}
                />
                {tooltip}
            </div>
        </div>
    );
}

export default ReviewerView;
