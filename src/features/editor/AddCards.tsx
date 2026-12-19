import { useCallback, useEffect, useRef, useState } from "react";
import "./editor.css";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Button, ChevronDownIcon, Dialog } from "@/ui";
import type { DeckChoice, NotetypeData, NotetypeSummary, NoteData } from "./data";
import {
    addNote,
    defaultsForAdding,
    errorMessage,
    getCard,
    getNote,
    getNoteCards,
    getNotetype,
    listDecks,
    listNotetypes,
    newNote,
    renderUncommittedCard,
} from "./data";
import type { FocusRequest } from "./NoteEditor";
import { NoteEditor } from "./NoteEditor";
import { CardTypesDialog } from "./CardTypesDialog";
import { FieldsManagerDialog } from "./FieldsEditor";
import { ChoiceDialog } from "./EditorPopover";
import { DeckChooserDialog, NoteTypeChooserDialog } from "./choosers";
import { htmlToText, isFieldEmpty, STR, truncateText } from "./helpers";
import { __tEn } from "@/i18n";

export interface AddedNoteInfo {
    noteId: number;
    deckId: number;
    notetypeId: number;
}

export type StatusTone = "info" | "error" | "success";

export interface AddCardsPanelProps {
    /** Close request from the 关闭 button (or Ctrl+Enter handled internally). */
    onClose: () => void;
    initialDeckId?: number;
    initialNotetypeId?: number;
    /** Prefills the form from an existing note (创建副本); nothing is saved until 添加. */
    initialCopyNoteId?: number;
    onAdded?: (info: AddedNoteInfo) => void;
    /** Called when an entry of 最近添加 is chosen (real Anki opens the Browser). */
    onEditNote?: (noteId: number) => void;
    /** Open the note types manager (used by the fields dialog's help/manage hooks). */
    onManageNotetypes?: (notetypeId?: number) => void;
    onHelp?: () => void;
    /** Optional status sink for the host shell (toasts etc.). */
    onStatus?: (message: string, tone: StatusTone) => void;
    className?: string;
}

interface HistoryEntry {
    noteId: number;
    text: string;
}

interface StatusMessage {
    text: string;
    tone: StatusTone;
}

const HELP_URL = "https://docs.ankiweb.net/adding-cards.html";

function openHelpDefault(onHelp?: () => void) {
    if (onHelp) {
        onHelp();
        return;
    }
    try {
        window.open(HELP_URL, "_blank", "noopener,noreferrer");
    } catch {
        /* popup blocked */
    }
}

/**
 * 添加 — the complete add-notes editor content (template/deck selectors,
 * formatting toolbar, fields, tags and the bottom button row). This component
 * has no outer window chrome so it can be hosted in a ChildWindow
 * (src/shell/windows/AddWindow.tsx) or wrapped by <AddCardsDialog>.
 */
export function AddCardsPanel({
    onClose,
    initialDeckId,
    initialNotetypeId,
    initialCopyNoteId,
    onAdded,
    onEditNote,
    onManageNotetypes,
    onHelp,
    onStatus,
    className,
}: AddCardsPanelProps) {
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [notetypes, setNotetypes] = useState<NotetypeSummary[]>([]);
    const [decks, setDecks] = useState<DeckChoice[]>([]);
    const [notetypeId, setNotetypeId] = useState<number | null>(null);
    const [deckId, setDeckId] = useState<number | null>(null);
    const [notetype, setNotetype] = useState<NotetypeData | null>(null);
    const [fields, setFields] = useState<string[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [draftGuid, setDraftGuid] = useState("");
    const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
    const [adding, setAdding] = useState(false);
    const [addedCount, setAddedCount] = useState(0);
    const [status, setStatus] = useState<StatusMessage | null>(null);
    const [history, setHistory] = useState<HistoryEntry[]>([]);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [chooser, setChooser] = useState<"notetype" | "deck" | null>(null);
    const [discardOpen, setDiscardOpen] = useState(false);
    const [fieldsDialogOpen, setFieldsDialogOpen] = useState(false);
    const [cardTypesOpen, setCardTypesOpen] = useState(false);
    const [switching, setSwitching] = useState(false);

    const switchSeqRef = useRef(0);
    const initialRef = useRef({ initialDeckId, initialNotetypeId, initialCopyNoteId });
    const lastAddedFieldsRef = useRef<string[] | null>(null);

    const pushStatus = useCallback(
        (text: string, tone: StatusTone = "info") => {
            setStatus({ text, tone });
            onStatus?.(text, tone);
        },
        [onStatus],
    );

    const focusField = useCallback((index: number) => {
        setFocusRequest((prev) => ({ index, token: (prev?.token ?? 0) + 1 }));
    }, []);

    const loadInitial = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const [defaults, nts, dks] = await Promise.all([defaultsForAdding(), listNotetypes(), listDecks()]);
            setNotetypes(nts);
            setDecks(dks);
            const wantedNt = initialRef.current.initialNotetypeId;
            let ntId = wantedNt != null && nts.some((n) => n.id === wantedNt) ? wantedNt : defaults.notetypeId;
            if (!nts.some((n) => n.id === ntId)) ntId = nts[0]?.id ?? 0;
            const wantedDeck = initialRef.current.initialDeckId;
            let dkId = wantedDeck != null && dks.some((d) => d.id === wantedDeck) ? wantedDeck : defaults.deckId;
            if (!dks.some((d) => d.id === dkId)) dkId = dks[0]?.id ?? 0;
            // 创建副本: prefill from an existing note (never auto-saves).
            let copyNote: NoteData | null = null;
            const copyId = initialRef.current.initialCopyNoteId;
            if (copyId != null && copyId > 0) {
                try {
                    copyNote = await getNote(copyId);
                } catch {
                    copyNote = null;
                }
                if (copyNote && nts.some((n) => n.id === copyNote!.notetypeId)) ntId = copyNote.notetypeId;
                if (copyNote && wantedDeck == null) {
                    try {
                        const cids = await getNoteCards(copyId);
                        if (cids.length > 0) {
                            const card = await getCard(cids[0]);
                            if (dks.some((d) => d.id === card.deckId)) dkId = card.deckId;
                        }
                    } catch {
                        /* keep defaults.deckId */
                    }
                }
            }
            if (!ntId) throw new Error("集合中没有任何笔记模板。");
            if (!dkId) throw new Error("集合中没有任何牌组。");
            const [nt, note] = await Promise.all([getNotetype(ntId), newNote(ntId)]);
            const startFields = nt.fields.map((_, i) =>
                copyNote && copyNote.id !== 0 && copyNote.notetypeId === ntId ? (copyNote.fields[i] ?? "") : (note.fields[i] ?? ""),
            );
            setNotetypeId(ntId);
            setDeckId(dkId);
            setNotetype(nt);
            setFields(startFields);
            setTags(copyNote ? (copyNote.tags ?? []) : (note.tags ?? []));
            setDraftGuid(note.guid);
            setAddedCount(0);
            setStatus(null);
            focusField(0);
        } catch (err) {
            setLoadError(errorMessage(err));
        } finally {
            setLoading(false);
        }
    }, [focusField]);

    useEffect(() => {
        void loadInitial();
        // Only load once per mount; the panel is mounted fresh whenever the window opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleNotetypeChange = async (value: string) => {
        const ntId = Number(value);
        if (!ntId || ntId === notetypeId) return;
        const seq = ++switchSeqRef.current;
        setNotetypeId(ntId);
        setSwitching(true);
        setStatus(null);
        try {
            const [nt, note] = await Promise.all([getNotetype(ntId), newNote(ntId)]);
            if (seq !== switchSeqRef.current) return;
            setNotetype(nt);
            setFields(nt.fields.map((_, i) => note.fields[i] ?? ""));
            setTags(note.tags ?? []);
            setDraftGuid(note.guid);
            focusField(0);
        } catch (err) {
            if (seq !== switchSeqRef.current) return;
            pushStatus(errorMessage(err), "error");
        } finally {
            if (seq === switchSeqRef.current) setSwitching(false);
        }
    };

    const handleDeckChange = (value: string) => {
        const id = Number(value);
        if (id) setDeckId(id);
    };

    const handleAdd = async () => {
        if (adding || switching || !notetype || notetypeId == null || deckId == null) return;
        const first = fields[0] ?? "";
        if (isFieldEmpty(first)) {
            pushStatus(STR.isEmpty, "error");
            focusField(0);
            return;
        }
        setAdding(true);
        setStatus(null);
        try {
            const note = {
                id: 0,
                guid: draftGuid,
                notetypeId,
                mtimeSecs: 0,
                usn: 0,
                tags,
                fields: notetype.fields.map((_, i) => fields[i] ?? ""),
            };
            const res = await addNote(note, deckId);
            const nextCount = addedCount + 1;
            setAddedCount(nextCount);
            if (res.noteId > 0) {
                const joined = fields
                    .map((value) => htmlToText(value))
                    .filter((value) => value !== "")
                    .join(", ");
                const text = truncateText(joined, 30);
                setHistory((prev) => [...prev, { noteId: res.noteId, text }].slice(-15));
                lastAddedFieldsRef.current = notetype.fields.map((_, i) => fields[i] ?? "");
            }
            pushStatus(STR.addedCount(nextCount), "success");
            // Clear fields, keeping the selected note type, deck and tags.
            // Sticky fields keep their content (like Anki's _load_new_note).
            // Ask the core for a fresh note so the next note gets a new GUID.
            const nextFields = notetype.fields.map((f, i) => (f.config.sticky ? fields[i] ?? "" : ""));
            try {
                const fresh = await newNote(notetypeId);
                setDraftGuid(fresh.guid);
            } catch {
                setDraftGuid("");
            }
            setFields(nextFields);
            focusField(0);
            onAdded?.({ noteId: res.noteId, deckId, notetypeId });
        } catch (err) {
            pushStatus(errorMessage(err), "error");
        } finally {
            setAdding(false);
        }
    };

    const handleRootKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.key === "Return")) {
            e.preventDefault();
            e.stopPropagation();
            void handleAdd();
        }
    };

    const handleFieldsSaved = (updated: NotetypeData) => {
        setNotetype(updated);
        setFields((prev) => updated.fields.map((_, i) => prev[i] ?? ""));
        // Refresh the note type summary (name may stay the same).
        setNotetypes((prev) => prev.map((n) => (n.id === updated.id ? { ...n, name: updated.name } : n)));
    };

    const handleCardTypesSaved = (updated: NotetypeData) => {
        setNotetype(updated);
    };

    /** clayout.reject / addcards.ifCanClose equivalent: prompt when there is unsaved input. */
    const shouldPromptBeforeClosing = useCallback(() => {
        if (!notetype) return false;
        const strip = (v: string) => v.replace(/<br\s*\/?>/gi, "").trim();
        for (let i = 0; i < notetype.fields.length; i += 1) {
            const value = strip(fields[i] ?? "");
            const allowed = new Set(["", "<br>"]);
            if (lastAddedFieldsRef.current && notetype.fields[i].config.sticky) {
                allowed.add(strip(lastAddedFieldsRef.current[i] ?? ""));
            }
            if (!allowed.has(value)) return true;
        }
        return false;
    }, [fields, notetype]);

    const requestClose = useCallback(() => {
        if (shouldPromptBeforeClosing()) setDiscardOpen(true);
        else onClose?.();
    }, [onClose, shouldPromptBeforeClosing]);

    // Refresh notetype/deck names after dialogs close or the window regains focus.
    useEffect(() => {
        const refresh = async () => {
            if (document.hidden) return;
            try {
                const [nts, dks] = await Promise.all([listNotetypes(), listDecks()]);
                setNotetypes(nts);
                setDecks(dks);
                if (notetypeId != null) {
                    const current = await getNotetype(notetypeId);
                    setNotetype(current);
                    setFields((prev) => current.fields.map((_, i) => prev[i] ?? ""));
                }
            } catch {
                /* ignore refresh errors */
            }
        };
        window.addEventListener("focus", refresh);
        return () => window.removeEventListener("focus", refresh);
    }, [notetypeId]);

    const currentNotetypeName = notetype?.name ?? notetypes.find((nt) => nt.id === notetypeId)?.name ?? "";
    const currentDeckName = decks.find((deck) => deck.id === deckId)?.fullName ?? "";
    const historyEntries = history;

    return (
        <div
            className={`ed-add-root${className ? " " + className : ""}`}
            data-testid="add-window"
            onKeyDown={handleRootKeyDown}
        >
            {loadError ? (
                <div className="ed-banner ed-banner--error ed-add-banner" role="alert" data-testid="add-error">
                    <span>无法加载添加笔记窗口：{loadError}</span>
                    <Button size="sm" onClick={() => void loadInitial()} data-testid="add-retry">
                        重试
                    </Button>
                </div>
            ) : null}

            <div className="ed-add-selectors">
                <div className="ed-add-selector ed-add-selector--notetype">
                    <span className="ed-add-selector__label">{STR.noteType}</span>
                    <button
                        type="button"
                        className="ed-combo"
                        aria-label="笔记模板"
                        aria-haspopup="dialog"
                        data-testid="add-notetype"
                        disabled={loading || adding || switching}
                        onClick={() => setChooser("notetype")}
                    >
                        <span className="ed-combo__value">{currentNotetypeName || (loading ? "加载中…" : "")}</span>
                        <ChevronDownIcon size={10} />
                    </button>
                </div>
                <div className="ed-add-selector ed-add-selector--deck">
                    <span className="ed-add-selector__label">{__tEn(STR.deck, "Deck")}</span>
                    <button
                        type="button"
                        className="ed-combo"
                        aria-label="目标牌组"
                        aria-haspopup="dialog"
                        data-testid="add-deck"
                        disabled={loading || adding || switching}
                        onClick={() => setChooser("deck")}
                    >
                        <span className="ed-combo__value">{currentDeckName || (loading ? "加载中…" : "")}</span>
                        <ChevronDownIcon size={10} />
                    </button>
                </div>
            </div>

            <NoteEditor
                key={notetypeId ?? 0}
                notetype={notetype}
                fields={fields}
                onFieldsChange={setFields}
                tags={tags}
                onTagsChange={setTags}
                focusRequest={focusRequest}
                onOpenFields={() => setFieldsDialogOpen(true)}
                onOpenCardTypes={() => setCardTypesOpen(true)}
                onStickyChanged={(idx, sticky) =>
                    setNotetype((prev) =>
                        prev
                            ? {
                                  ...prev,
                                  fields: prev.fields.map((f, i) =>
                                      i === idx ? { ...f, config: { ...f.config, sticky } } : f,
                                  ),
                              }
                            : prev,
                    )
                }
                initialPreviewOrd={0}
                disabled={loading || adding || switching || (!!loadError && !notetype)}
                onStatus={(message, tone) => pushStatus(message, tone ?? "info")}
                fieldTestIdPrefix="add-field"
                tagInputTestId="add-tags"
            />

            {loading ? <div className="ed-loading-overlay">正在加载…</div> : null}

            <div className="ed-add-footer">
                <Button className="ed-footer-btn ed-footer-btn--help" onClick={() => openHelpDefault(onHelp)} data-testid="add-help">
                    {STR.help}
                </Button>
                <div className="ed-add-footer__status" aria-live="polite">
                    {status ? (
                        <span
                            className={`ed-status ed-status--${status.tone}`}
                            data-testid="add-status"
                            data-tone={status.tone}
                        >
                            {status.tone === "success" ? "✓ " : status.tone === "error" ? "⚠ " : ""}
                            {status.text}
                        </span>
                    ) : addedCount > 0 ? (
                        <span className="ed-status ed-status--success" data-testid="add-count">
                            已添加 {addedCount} 条笔记
                        </span>
                    ) : null}
                </div>
                <div className="ed-add-footer__actions">
                    <Button
                        className="ed-footer-btn"
                        onClick={() => void handleAdd()}
                        disabled={adding || switching || !notetype || loading || !!loadError}
                        title="Ctrl+Enter"
                        data-testid="add-submit"
                    >
                        {adding ? "添加中…" : STR.add}
                    </Button>
                    <Button
                        className="ed-footer-btn ed-footer-btn--history"
                        onClick={() => setHistoryOpen(true)}
                        disabled={historyEntries.length === 0}
                        iconRight={<ChevronDownIcon size={10} />}
                        title="Ctrl+H"
                        data-testid="add-history"
                    >
                        {STR.recentAdded}
                    </Button>
                    <Button className="ed-footer-btn" onClick={requestClose} data-testid="add-close">
                        {STR.close}
                    </Button>
                </div>
            </div>

            <Dialog
                open={historyOpen}
                title={STR.recentAdded}
                onClose={() => setHistoryOpen(false)}
                width={480}
                className="ed-dialog ed-history-dialog"
                testId="add-history-modal"
                footer={
                    <Button size="sm" onClick={() => setHistoryOpen(false)} data-testid="add-history-cancel">
                        {STR.cancel}
                    </Button>
                }
            >
                <ul className="ed-history-list">
                    {historyEntries.map((entry) => (
                        <li key={entry.noteId}>
                            <button
                                type="button"
                                className="ed-history-entry"
                                onClick={() => {
                                    setHistoryOpen(false);
                                    if (onEditNote) {
                                        onEditNote(entry.noteId);
                                    } else {
                                        pushStatus("该笔记已保存，可在浏览器中编辑。", "info");
                                    }
                                }}
                                data-testid={`add-history-item-${entry.noteId}`}
                            >
                                {entry.text || "（空）"}
                            </button>
                        </li>
                    ))}
                </ul>
            </Dialog>

            <NoteTypeChooserDialog
                open={chooser === "notetype"}
                currentId={notetypeId}
                onChoose={(id) => {
                    setChooser(null);
                    void handleNotetypeChange(String(id));
                }}
                onClose={() => setChooser(null)}
                onManage={
                    onManageNotetypes
                        ? (notetypeIdValue) => {
                              setChooser(null);
                              onManageNotetypes(notetypeIdValue ?? notetypeId ?? undefined);
                          }
                        : undefined
                }
                onHelp={() => openHelpDefault(onHelp)}
            />

            <DeckChooserDialog
                open={chooser === "deck"}
                currentId={deckId}
                onChoose={(id) => {
                    setChooser(null);
                    handleDeckChange(String(id));
                }}
                onClose={() => setChooser(null)}
                onHelp={() => openHelpDefault(onHelp)}
            />

            <ChoiceDialog
                open={discardOpen}
                title={STR.addingDiscardInput}
                buttons={[
                    { label: STR.addingDiscard, value: "discard", testId: "add-discard-confirm" },
                    { label: STR.addingKeepEditing, value: "keep", variant: "primary", testId: "add-discard-cancel" },
                ]}
                onSelect={(value) => {
                    setDiscardOpen(false);
                    if (value === "discard") onClose?.();
                }}
                onCancel={() => setDiscardOpen(false)}
                testId="add-discard-dialog"
            />

            <CardTypesDialog
                open={cardTypesOpen}
                notetypeId={notetypeId}
                onClose={() => setCardTypesOpen(false)}
                onSaved={handleCardTypesSaved}
                onHelp={() => openHelpDefault(onHelp)}
            />

            <FieldsManagerDialog
                open={fieldsDialogOpen}
                notetypeId={notetypeId}
                onClose={() => setFieldsDialogOpen(false)}
                onSaved={handleFieldsSaved}
                onHelp={() => {
                    try {
                        window.open("https://docs.ankiweb.net/editing.html", "_blank", "noopener,noreferrer");
                    } catch {
                        /* ignore */
                    }
                }}
            />

        </div>
    );
}

/* ==========================================================================
 * AddCardsDialog — modal wrapper around AddCardsPanel (title bar 添加)
 * ========================================================================== */

export interface AddCardsDialogProps {
    open: boolean;
    onClose: () => void;
    initialDeckId?: number;
    initialNotetypeId?: number;
    onAdded?: (info: AddedNoteInfo) => void;
    onEditNote?: (noteId: number) => void;
    onManageNotetypes?: (notetypeId?: number) => void;
    onHelp?: () => void;
    onStatus?: (message: string, tone: StatusTone) => void;
}

export function AddCardsDialog({ open, ...rest }: AddCardsDialogProps) {
    if (!open) return null;
    return <AddCardsDialogInner {...rest} />;
}

function AddCardsDialogInner(props: Omit<AddCardsDialogProps, "open">) {
    return (
        <Dialog
            open
            title="添加"
            onClose={props.onClose}
            width="min(752px, 95vw)"
            height="min(640px, 92vh)"
            className="ed-dialog ed-add-dialog"
            bodyClassName="ed-add-dialog__body"
            testId="add-dialog"
        >
            <AddCardsPanel {...props} />
        </Dialog>
    );
}
