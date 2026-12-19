import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, Dialog, Input, Textarea } from "../../ui";
import { STUDY_STRINGS as S } from "./strings";
import {
    getCard,
    getCardStats,
    getConfigString,
    getDeck,
    getDeckConfig,
    getRolloverHour,
    errorMessage,
    isFilteredDeck,
    scheduleCardsAsNew,
    scheduleCardsAsNewDefaults,
    setDueDate,
    updateDeck,
} from "./data";
import type { CardStatsResponse, Deck, Note, StatsRevlogEntry } from "./data";
import { CancelGlyph, CloseGlyph, ErrorBox, OkGlyph, Spinner } from "./common";

/* ==========================================================================
 * Deck description (描述)
 * ========================================================================== */

export interface DeckDescriptionDialogProps {
    open: boolean;
    deckId: number;
    /** Already-loaded deck, if available (avoids a flash while reloading). */
    initialDeck?: Deck | null;
    onClose: () => void;
    onSaved: (deck: Deck) => void;
}

export function DeckDescriptionDialog({ open, deckId, initialDeck, onClose, onSaved }: DeckDescriptionDialogProps) {
    const [deck, setDeck] = useState<Deck | null>(initialDeck ?? null);
    const [description, setDescription] = useState(initialDeck?.normal?.description ?? "");
    const [markdown, setMarkdown] = useState(!!initialDeck?.normal?.markdownDescription);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const requestRef = useRef(0);

    const load = useCallback(async () => {
        const token = ++requestRef.current;
        setLoading(true);
        setLoadError(null);
        setError(null);
        try {
            const fresh = await getDeck(deckId);
            if (token !== requestRef.current) return;
            setDeck(fresh);
            setDescription(String(fresh.normal?.description ?? ""));
            setMarkdown(!!fresh.normal?.markdownDescription);
        } catch (err) {
            if (token !== requestRef.current) return;
            setLoadError(errorMessage(err));
        } finally {
            if (token === requestRef.current) setLoading(false);
        }
    }, [deckId]);

    useEffect(() => {
        if (!open) return;
        setDeck(initialDeck ?? null);
        setDescription(initialDeck?.normal?.description ?? "");
        setMarkdown(!!initialDeck?.normal?.markdownDescription);
        setError(null);
        setLoadError(null);
        void load();
    }, [open, deckId, initialDeck, load]);

    const filtered = isFilteredDeck(deck ?? initialDeck);

    const save = async () => {
        if (saving || loading) return;
        setSaving(true);
        setError(null);
        try {
            // Always update the latest copy so we don't clobber other deck fields.
            const latest = deck ?? (await getDeck(deckId));
            const updated: Deck = {
                ...latest,
                normal: {
                    ...(latest.normal ?? {}),
                    description,
                    markdownDescription: markdown,
                },
            };
            await updateDeck(updated);
            onSaved(updated);
            onClose();
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={S.description}
            onClose={onClose}
            width={400}
            height={272}
            testId="dialog-deck-description"
            className="study-dialog study-dialog--description"
            bodyClassName="study-dialog__body"
            footer={
                <Button
                    className="study-dialog-btn"
                    icon={<OkGlyph />}
                    onClick={() => void save()}
                    disabled={saving || loading || filtered}
                    data-testid="deck-description-save"
                >
                    {saving ? "保存中…" : S.confirm}
                </Button>
            }
        >
            <div className="study-desc" data-testid="deck-description-form">
                {loadError ? (
                    <ErrorBox message={S.loadFailed} detail={loadError} onRetry={() => void load()} />
                ) : loading && !deck ? (
                    <Spinner label={S.loading} />
                ) : filtered ? (
                    <div className="study-form__hint">{S.filteredDeckDescription}</div>
                ) : (
                    <>
                        <span className="study-desc__checkwrap" title={S.markdownDescriptionHint}>
                            <Checkbox
                                className="study-desc__check"
                                label={S.markdownDescription}
                                checked={markdown}
                                onChange={(e) => setMarkdown(e.currentTarget.checked)}
                                data-testid="deck-description-markdown"
                            />
                        </span>
                        <Textarea
                            value={description}
                            placeholder=""
                            onChange={(e) => setDescription(e.currentTarget.value)}
                            className="study-desc__textarea"
                            data-testid="deck-description-input"
                            autoFocus
                        />
                        {error ? <div className="study-form__error">{error}</div> : null}
                    </>
                )}
            </div>
        </Dialog>
    );
 }

/* ==========================================================================
 * Set due date (设置到期日...)
 * ========================================================================== */

export interface SetDueDateDialogProps {
    open: boolean;
    cardIds: number[];
    onClose: () => void;
    onDone?: (days: string, count: number) => void;
}

export function SetDueDateDialog({ open, cardIds, onClose, onDone }: SetDueDateDialogProps) {
    const [value, setValue] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setValue("");
        setError(null);
        setBusy(false);
        // Desktop set_due_date_dialog(): default_text = get_config_string(SET_DUE_REVIEWER),
        // filled in and selected on open.
        getConfigString("SET_DUE_REVIEWER").then((text) => {
            if (cancelled || !text) return;
            setValue(text);
            requestAnimationFrame(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            });
        });
        return () => {
            cancelled = true;
        };
    }, [open]);

    const submit = async () => {
        const days = value.trim();
        if (busy) return;
        if (!days) {
            onClose();
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await setDueDate(cardIds, days, "SET_DUE_REVIEWER");
            onDone?.(days, cardIds.length);
            onClose();
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={S.setDueDate}
            onClose={onClose}
            width={400}
            testId="dialog-set-due-date"
            className="study-dialog study-dialog--prompt"
            bodyClassName="study-dialog__body"
            footer={
                <>
                    <Button className="study-dialog-btn" icon={<CancelGlyph />} onClick={onClose} disabled={busy}>
                        {S.cancel}
                    </Button>
                    <Button
                        className="study-dialog-btn"
                        icon={<OkGlyph />}
                        onClick={() => void submit()}
                        disabled={busy}
                        data-testid="set-due-date-ok"
                    >
                        {S.confirm}
                    </Button>
                </>
            }
        >
            <div className="study-form study-form--prompt" data-testid="set-due-date-form">
                <div className="study-form__prompt study-form__prompt--pre">
                    {S.setDueDatePrompt}
                    {"\n"}
                    {S.setDueDateHint}
                </div>
                <Input
                    ref={inputRef}
                    value={value}
                    onChange={(e) => setValue(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            void submit();
                        }
                    }}
                    data-testid="set-due-date-input"
                    autoFocus
                />
                {error ? <div className="study-form__error">{error}</div> : null}
            </div>
        </Dialog>
    );
}


/* ==========================================================================
 * Reset card (重置卡片...)
 * ========================================================================== */

export interface ResetCardDialogProps {
    open: boolean;
    cardIds: number[];
    onClose: () => void;
    onDone?: (count: number) => void;
}

export function ResetCardDialog({ open, cardIds, onClose, onDone }: ResetCardDialogProps) {
    const [restorePosition, setRestorePosition] = useState(false);
    const [resetCounts, setResetCounts] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setError(null);
        setBusy(false);
        let cancelled = false;
        scheduleCardsAsNewDefaults("REVIEWER")
            .then((defaults) => {
                if (cancelled) return;
                setRestorePosition(defaults.restorePosition);
                setResetCounts(defaults.resetCounts);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [open]);

    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            await scheduleCardsAsNew(cardIds, { restorePosition, resetCounts });
            onDone?.(cardIds.length);
            onClose();
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={S.forgetCard}
            onClose={onClose}
            width={235}
            testId="dialog-reset-card"
            className="study-dialog study-dialog--reset"
            bodyClassName="study-dialog__body"
            footer={
                <>
                    <Button className="study-dialog-btn" icon={<CancelGlyph />} onClick={onClose} disabled={busy}>
                        {S.cancel}
                    </Button>
                    <Button
                        className="study-dialog-btn"
                        icon={<OkGlyph />}
                        onClick={() => void submit()}
                        disabled={busy}
                        data-testid="reset-card-ok"
                    >
                        {S.confirm}
                    </Button>
                </>
            }
        >
            <div className="study-form study-form--reset">
                <Checkbox
                    label={S.restorePosition}
                    checked={restorePosition}
                    onChange={(e) => setRestorePosition(e.currentTarget.checked)}
                    data-testid="reset-card-restore-position"
                />
                <Checkbox
                    label={S.resetCounts}
                    checked={resetCounts}
                    onChange={(e) => setResetCounts(e.currentTarget.checked)}
                    data-testid="reset-card-reset-counts"
                />
                {error ? <div className="study-form__error">{error}</div> : null}
            </div>
        </Dialog>
    );
}



/* ==========================================================================
 * Which deck's options? (aqt.deckoptions._deck_prompt_dialog)
 * ========================================================================== */

export interface DeckPromptDialogProps {
    open: boolean;
    decks: Array<{ id: number; name: string }>;
    onPick: (deckId: number) => void;
    onClose: () => void;
}

export function DeckPromptDialog({ open, decks, onPick, onClose }: DeckPromptDialogProps) {
    return (
        <Dialog
            open={open}
            title="Anki"
            onClose={onClose}
            width={300}
            testId="dialog-deck-prompt"
            className="study-dialog study-dialog--deckprompt"
            bodyClassName="study-dialog__body"
        >
            <div className="study-form study-deckprompt">
                <div className="study-form__prompt">{S.whichDeck}</div>
                <div className="study-deckprompt__buttons">
                    {decks.map((deck) => (
                        <Button
                            key={deck.id}
                            className="study-dialog-btn study-deckprompt__btn"
                            onClick={() => onPick(deck.id)}
                            data-testid={`deck-prompt-${deck.id}`}
                        >
                            {deck.name}
                        </Button>
                    ))}
                    <Button
                        className="study-dialog-btn study-deckprompt__btn"
                        onClick={onClose}
                        data-testid="deck-prompt-cancel"
                    >
                        {S.cancel}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}

/* ==========================================================================
 * Card info (卡片信息 / 上一张卡片信息)
 * ========================================================================== */

export interface CardInfoDialogProps {
    open: boolean;
    cardId: number | null;
    /** Title override; defaults to 卡片信息. */
    title?: string;
    onClose: () => void;
    /** Called with the toast text after Ctrl+C copied the debug info. */
    onCopied?: (message: string) => void;
}

/**
 * Desktop card_info.py copy_card_info(): Ctrl+C copies a JSON dump of the card
 * stats + its deck + preset config (+ rollover). Raw cards/revlog DB rows are
 * not exposed by our RPCs, so the proto-shaped stats (incl. revlog entries)
 * stand in for them.
 */
async function buildCardInfoDebug(cardId: number, stats: CardStatsResponse): Promise<Record<string, unknown>> {
    const info: Record<string, unknown> = { ...(stats as unknown as Record<string, unknown>) };
    delete info.usn;
    delete info.cardType;
    delete info.notetype;
    delete info.preset;
    let configId = 1;
    try {
        const card = await getCard(cardId);
        try {
            const deck = await getDeck(card.deckId);
            const deckOut: Record<string, unknown> = { ...(deck as unknown as Record<string, unknown>) };
            delete deckOut.name;
            delete deckOut.usn;
            const normal = deckOut.normal as Record<string, unknown> | undefined;
            if (normal && typeof normal === "object") {
                const trimmed = { ...normal };
                delete trimmed.description;
                deckOut.normal = trimmed;
                const id = Number((normal as { configId?: number }).configId ?? 0);
                if (Number.isFinite(id) && id > 0) configId = id;
            }
            info.deck = deckOut;
        } catch {
            /* deck unavailable: keep stats only */
        }
    } catch {
        /* card unavailable: keep stats only */
    }
    try {
        const cfg = await getDeckConfig(configId);
        const cfgOut: Record<string, unknown> = { ...((cfg.config ?? {}) as Record<string, unknown>) };
        delete cfgOut.name;
        info.config = cfgOut;
    } catch {
        /* preset unavailable: keep stats only */
    }
    const rollover = await getRolloverHour();
    if (rollover != null) info.rollover = rollover;
    return info;
}

async function writeClipboardText(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        /* fall through to execCommand */
    }
    try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        ta.style.top = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
    } catch {
        return false;
    }
}

/* ---- time/date helpers mirrored from core/ts/lib/tslib/time.ts ---- */

const TIME_SECOND = 1;
const TIME_MINUTE = 60 * TIME_SECOND;
const TIME_HOUR = 60 * TIME_MINUTE;
const TIME_DAY = 24 * TIME_HOUR;
const TIME_YEAR = 365 * TIME_DAY;
const TIME_MONTH = TIME_YEAR / 12;

type TimeSpanUnit = "seconds" | "minutes" | "hours" | "days" | "months" | "years";
const TIME_UNITS: TimeSpanUnit[] = ["seconds", "minutes", "hours", "days", "months", "years"];

function naturalUnit(secs: number): TimeSpanUnit {
    const s = Math.abs(secs);
    if (s < TIME_MINUTE) return "seconds";
    if (s < TIME_HOUR) return "minutes";
    if (s < TIME_DAY) return "hours";
    if (s < TIME_MONTH) return "days";
    if (s < TIME_YEAR) return "months";
    return "years";
}

function unitSeconds(unit: TimeSpanUnit): number {
    switch (unit) {
        case "seconds":
            return TIME_SECOND;
        case "minutes":
            return TIME_MINUTE;
        case "hours":
            return TIME_HOUR;
        case "days":
            return TIME_DAY;
        case "months":
            return TIME_MONTH;
        case "years":
            return TIME_YEAR;
    }
}

/**
 * Port of the official timeSpan() (core/ts/lib/tslib/time.ts): largest natural
 * unit, rounded only for !precise with days-or-smaller units. The "short" flag
 * only changes the English wording (zh FTL values are identical).
 */
const SPAN_NUMBER_FORMAT = new Intl.NumberFormat(undefined);

function timeSpan(seconds: number, short = false, precise = true, maxUnit: TimeSpanUnit = "years"): string {
    let unit = naturalUnit(seconds);
    if (TIME_UNITS.indexOf(unit) > TIME_UNITS.indexOf(maxUnit)) unit = maxUnit;
    let amount = seconds / unitSeconds(unit);
    if (!precise && TIME_UNITS.indexOf(unit) < TIME_UNITS.indexOf("months")) amount = Math.round(amount);
    void short;
    // Fluent formats { $amount } (a number) with Intl.NumberFormat defaults: max 3
    // fraction digits, so float32 inputs like 0.8930000066757202 render as "0.893".
    return S.timeSpan[unit](SPAN_NUMBER_FORMAT.format(amount));
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

/** Timestamp.dateString(): local YYYY-MM-DD. */
function dateString(secs: number): string {
    const d = new Date(Number(secs) * 1000);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Timestamp.timeString(): local HH:MM. */
function timeString(secs: number): string {
    const d = new Date(Number(secs) * 1000);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function reviewKindKey(kind: string | undefined): string {
    const raw = String(kind ?? "").toUpperCase();
    for (const name of ["RELEARNING", "LEARNING", "REVIEW", "FILTERED", "MANUAL", "RESCHEDULED"]) {
        if (raw === name || raw.endsWith("_" + name)) return name;
    }
    return raw;
}

const REVIEW_KIND_LABELS: Record<string, string> = {
    LEARNING: S.cardStats.typeLearn,
    REVIEW: S.cardStats.typeReview,
    RELEARNING: S.cardStats.typeRelearn,
    FILTERED: S.cardStats.typeFiltered,
    MANUAL: S.cardStats.typeManual,
    RESCHEDULED: S.cardStats.typeRescheduled,
};

/** Revlog.svelte reviewKindClass(). */
function reviewKindClass(kind: string): string {
    switch (kind) {
        case "LEARNING":
            return "study-cardinfo__revlog-learn";
        case "REVIEW":
            return "study-cardinfo__revlog-review";
        case "RELEARNING":
            return "study-cardinfo__revlog-relearn";
        default:
            return "";
    }
}

/** Revlog.svelte formatEaseOrDifficulty(). */
function formatEaseOrDifficulty(ease: number | undefined): string {
    const value = Number(ease ?? 0);
    if (value === 0) return "";
    const asPct = value / 10;
    if (asPct <= 110) return `D:${(asPct - 10).toFixed(0)}%`;
    return `${asPct.toFixed(0)}%`;
}

/**
 * Mirrors the Card Info window from Anki 26.11 (reference screenshots
 * 23-card-info.png / 23-card-info-bottom.png): rowsFromStats() row order
 * (core/ts/routes/card-info/lib.ts) and the Revlog column layout
 * (Revlog.svelte).
 */
function CardInfoContent({ stats }: { stats: CardStatsResponse }) {
    const cs = S.cardStats;
    const rows: Array<[string, string]> = [];
    rows.push([cs.added, dateString(stats.added)]);
    if (stats.firstReview != null) rows.push([cs.firstReview, dateString(stats.firstReview)]);
    if (stats.latestReview != null) rows.push([cs.latestReview, dateString(stats.latestReview)]);
    if (stats.dueDate != null) rows.push([S.dueDate, dateString(stats.dueDate)]);
    if (stats.duePosition != null) rows.push([cs.newCardPosition, String(stats.duePosition)]);
    if (Number(stats.interval ?? 0) !== 0) {
        rows.push([cs.interval, timeSpan(Number(stats.interval) * TIME_DAY)]);
    }
    if (stats.memoryState) {
        const stabilityDays = Number(stats.memoryState.stability ?? 0);
        let stability = timeSpan(stabilityDays * 86400, false, false);
        if (stabilityDays > 31) stability += ` (${timeSpan(stabilityDays * 86400, false, false, "days")})`;
        rows.push([cs.fsrsStability, stability]);
        rows.push([
            cs.fsrsDifficulty,
            `${(((Number(stats.memoryState.difficulty ?? 0) - 1) / 9) * 100).toFixed(0)}%`,
        ]);
        if (stats.fsrsRetrievability != null) {
            rows.push([cs.fsrsRetrievability, `${(Number(stats.fsrsRetrievability) * 100).toFixed(0)}%`]);
        }
    } else if (Number(stats.ease ?? 0) !== 0 && !stats.fsrsEnabled) {
        rows.push([cs.ease, `${Number(stats.ease) / 10}%`]);
    }
    rows.push([cs.reviewCount, String(Number(stats.reviews ?? 0))]);
    rows.push([cs.lapseCount, String(Number(stats.lapses ?? 0))]);
    if (Number(stats.totalSecs ?? 0) !== 0) {
        rows.push([cs.averageTime, timeSpan(Number(stats.averageSecs ?? 0))]);
        rows.push([cs.totalTime, timeSpan(Number(stats.totalSecs ?? 0))]);
    }
    rows.push([cs.cardTemplate, stats.cardType]);
    rows.push([cs.noteType, stats.notetype]);
    rows.push([cs.deckName, stats.originalDeck ? `${stats.deck} (${stats.originalDeck})` : stats.deck]);
    rows.push([cs.preset, stats.preset]);
    rows.push([cs.cardId, String(stats.cardId)]);
    rows.push([cs.noteId, String(stats.noteId)]);
    if (stats.customData) {
        let value = stats.customData;
        try {
            const parsed = JSON.parse(stats.customData) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                const entries = Object.entries(parsed as Record<string, unknown>).map(([k, v]) => {
                    if (typeof v === "string") return `${k}=${v}`;
                    if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) {
                        return `${k}=${String((v as Record<string, unknown>).value)}`;
                    }
                    return `${k}=${JSON.stringify(v)}`;
                });
                if (entries.length) value = entries.join(" ");
            }
        } catch {
            /* keep the raw text */
        }
        rows.push([cs.customData, value]);
    }
    const revlog: StatsRevlogEntry[] = Array.isArray(stats.revlog) ? stats.revlog : [];
    return (
        <div className="study-cardinfo" data-testid="card-info-content">
            <div className="study-cardinfo__row">
                <table className="study-cardinfo__table">
                    <tbody>
                        {rows.map(([label, value]) => (
                            <tr key={label}>
                                <th>{label}</th>
                                <td data-testid={`card-info-row-${label}`}>{value}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {revlog.length > 0 ? (
                <div className="study-cardinfo__row">
                    <div className="study-cardinfo__revlog">
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.reviewLogDate}</div>
                            <div className="study-cardinfo__revcontent">
                                {revlog.map((entry, index) => (
                                    <div key={`d-${entry.time}-${index}`}>
                                        <b>{dateString(entry.time)}</b> <span>@ {timeString(entry.time)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.reviewLogType}</div>
                            <div className="study-cardinfo__revcontent">
                                {revlog.map((entry, index) => {
                                    const kind = reviewKindKey(entry.reviewKind);
                                    return (
                                        <div key={`t-${entry.time}-${index}`} className={reviewKindClass(kind)}>
                                            {REVIEW_KIND_LABELS[kind] ?? ""}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.reviewLogRating}</div>
                            <div className="study-cardinfo__revcontent">
                                {revlog.map((entry, index) => (
                                    <div
                                        key={`r-${entry.time}-${index}`}
                                        className={
                                            Number(entry.buttonChosen ?? 0) === 1
                                                ? "study-cardinfo__revlog-ease1"
                                                : undefined
                                        }
                                    >
                                        {entry.buttonChosen != null ? String(entry.buttonChosen) : ""}
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.interval}</div>
                            <div className="study-cardinfo__revcontent study-cardinfo__revcontent--right">
                                {revlog.map((entry, index) => (
                                    <div key={`i-${entry.time}-${index}`}>{timeSpan(Number(entry.interval ?? 0))}</div>
                                ))}
                            </div>
                        </div>
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.ease}</div>
                            <div className="study-cardinfo__revcontent">
                                {revlog.map((entry, index) => (
                                    <div key={`e-${entry.time}-${index}`}>{formatEaseOrDifficulty(entry.ease)}</div>
                                ))}
                            </div>
                        </div>
                        <div className="study-cardinfo__revcol">
                            <div className="study-cardinfo__revhead">{cs.reviewLogTime}</div>
                            <div className="study-cardinfo__revcontent study-cardinfo__revcontent--right">
                                {revlog.map((entry, index) => (
                                    <div key={`s-${entry.time}-${index}`}>{timeSpan(Number(entry.takenSecs ?? 0), true)}</div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}

export function CardInfoDialog({ open, cardId, title, onClose, onCopied }: CardInfoDialogProps) {
    const [stats, setStats] = useState<CardStatsResponse | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const requestRef = useRef(0);
    const statsRef = useRef<CardStatsResponse | null>(null);
    statsRef.current = stats;
    const onCopiedRef = useRef(onCopied);
    onCopiedRef.current = onCopied;

    const load = useCallback(async () => {
        if (cardId == null) {
            setStats(null);
            setError(null);
            return;
        }
        const token = ++requestRef.current;
        setLoading(true);
        setError(null);
        setStats(null);
        try {
            const res = await getCardStats(cardId);
            if (token !== requestRef.current) return;
            setStats(res);
        } catch (err) {
            if (token !== requestRef.current) return;
            setError(errorMessage(err));
        } finally {
            if (token === requestRef.current) setLoading(false);
        }
    }, [cardId]);

    useEffect(() => {
        if (!open) return;
        void load();
    }, [open, load]);

    // Desktop QShortcut("ctrl+c", ...): selected text keeps normal copy; otherwise
    // dump the debug JSON to the clipboard and show "已复制到剪贴板".
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            const ctrl = e.ctrlKey || e.metaKey;
            if (!ctrl || e.altKey || e.shiftKey) return;
            if (e.key !== "c" && e.key !== "C") return;
            const selection = typeof window !== "undefined" ? (window.getSelection()?.toString() ?? "") : "";
            if (selection.length > 0) return;
            const current = statsRef.current;
            if (cardId == null || !current) return;
            e.preventDefault();
            e.stopPropagation();
            void buildCardInfoDebug(cardId, current)
                .then((info) => writeClipboardText(JSON.stringify(info, null, 2)).then((ok) => ok ? info : null))
                .then((info) => {
                    if (info) onCopiedRef.current?.(S.copiedToClipboard);
                })
                .catch(() => undefined);
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [cardId, open]);

    return (
        <Dialog
            open={open}
            title={title ?? S.cardInfo}
            onClose={onClose}
            width={800}
            height={800}
            testId="dialog-card-info"
            className="study-dialog study-dialog--cardinfo"
            bodyClassName="study-cardinfo-body"
            footer={
                <Button
                    className="study-dialog-btn"
                    icon={<CloseGlyph />}
                    onClick={onClose}
                    data-testid="card-info-close"
                >
                    {S.close}
                </Button>
            }
        >
            {cardId == null ? (
                <div className="study-cardinfo study-cardinfo--placeholder" data-testid="card-info-empty">
                    {S.cardStats.noCard}
                </div>
            ) : loading ? (
                <div className="study-cardinfo study-cardinfo--placeholder">
                    <Spinner label={S.loading} />
                </div>
            ) : error ? (
                <div className="study-cardinfo study-cardinfo--placeholder">
                    <ErrorBox message={S.loadFailed} detail={error} onRetry={() => void load()} />
                </div>
            ) : stats ? (
                <CardInfoContent stats={stats} />
            ) : null}
        </Dialog>
    );
}

/* ==========================================================================
 * Record voice (录制自己的声音)
 * ========================================================================== */

export interface RecordVoiceDialogProps {
    open: boolean;
    /** "starting" while the microphone permission request is pending. */
    status: "starting" | "recording";
    /** Elapsed recording time in milliseconds (displayed as 时间：x.x). */
    elapsedMs: number;
    /** 保存: stop recording, keep the clip and replay it. */
    onSave: () => void;
    /** 取消 / Esc: stop recording and discard it. */
    onCancel: () => void;
}

function RecordGlyph() {
    return (
        <svg width="56" height="56" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
            <path
                d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

/**
 * Mirrors desktop aqt.sound.RecordDialog: recording starts as soon as the
 * dialog opens, the elapsed time ticks every 100ms (media-recordingtime),
 * 保存 stops the recording and keeps it (the reviewer then replays it), and
 * 取消 / Esc stops and discards it. The recording is only kept for replay in
 * the reviewer — it is never inserted into the note.
 */
export function RecordVoiceDialog({ open, status, elapsedMs, onSave, onCancel }: RecordVoiceDialogProps) {
    const secs = (Math.max(0, elapsedMs) / 1000).toFixed(1);
    return (
        <Dialog
            open={open}
            title={S.recordTitle}
            onClose={onCancel}
            width={380}
            testId="dialog-record-voice"
            className="study-dialog study-dialog--rec"
            bodyClassName="study-dialog__body"
            footer={
                <>
                    <Button className="study-dialog-btn" icon={<CancelGlyph />} onClick={onCancel} data-testid="record-cancel">
                        {S.cancel}
                    </Button>
                    <Button
                        className="study-dialog-btn"
                        icon={<OkGlyph />}
                        onClick={onSave}
                        disabled={status !== "recording"}
                        data-testid="record-save"
                        autoFocus
                    >
                        {S.save}
                    </Button>
                </>
            }
        >
            <div className="study-rec" data-testid="record-body" data-status={status}>
                <div className="study-rec__icon" aria-hidden="true">
                    <RecordGlyph />
                </div>
                <div className="study-rec__text">
                    {status === "recording" ? (
                        <>
                            <div className="study-rec__state" data-testid="record-state">
                                {S.recording}
                            </div>
                            <div className="study-rec__timer" data-testid="record-timer">
                                {S.recordTimeLabel(secs)}
                            </div>
                        </>
                    ) : (
                        <div className="study-rec__state" data-testid="record-state">
                            {S.recordPreparing}
                        </div>
                    )}
                </div>
            </div>
        </Dialog>
    );
}
