/*
 * Toggle front and back card - unofficial web port.
 *
 * Unofficial web port - not affiliated with Anki or the original authors.
 * Clean-room single-file browser plugin; does not reuse code from the official app or the original add-on.
 *
 * Desktop add-on: Toggle front and back card (1240106570).
 * Original behavior: in the reviewer, press c or Ctrl+; to switch between the question (front) and answer (back) sides.
 *
 * Web port behavior:
 *   - Question phase: same as clicking "Show Answer" (triggers review-show-answer).
 *   - Answer phase: prefers the host capability to really switch back to the question phase:
 *     window.__ankiUi.reviewerShowQuestion() or the window event ankiweb-ng:reviewer-show-question.
 *     Once data-phase is back to question this is done, without hiding rating buttons or showing any badge.
 *   - Fallback for older hosts or when the hook does not take effect: the web reviewer has no "back to question"
 *     button. It saves a front-side snapshot during the question phase; on the answer side the shortcut
 *     temporarily swaps in that snapshot (press again to restore the answer), or hides #answer and the answer content after it if no snapshot exists (e.g. loaded mid-answer).
 *   - Switching to the next card, phase changes or card:rendered clear the snapshot and preview state.
 *
 * Does not intercept rating keys, space, e, m, 1-4, etc.; stays completely silent outside the reviewer, in inputs and in dialogs/menus.
 */

export const manifest = {
    name: "Toggle front and back card",
    version: "1.0.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Toggle front and back card (1240106570). Not affiliated with Anki or the original authors. In the reviewer, press c or Ctrl+; to switch between the question (front) and answer (back) sides: on the answer side it first asks the host to return to the question, and falls back to temporarily showing a front snapshot (press again to restore the answer) on older hosts.",
};

const SLUG = "toggle-front-back";
const PREVIEW_CLASS = "awp-toggle-front-back--preview";
const CARD_MARK_ATTR = "data-awp-toggle-front-back";
const HIDDEN_ATTR = "data-awp-toggle-front-back-hidden";
const BADGE_CLASS = "awp-toggle-front-back__badge";
const DISCLAIMER = "Unofficial web port - not affiliated with Anki";
const PREVIEW_TEXT = "Front only - press c to restore answer";
const NO_SNAPSHOT_TEXT = "Cannot return to the front: no front snapshot found";
const REVIEWER_SELECTOR = '[data-testid="reviewer"]';
const CARD_SELECTOR = '[data-testid="review-card-content"]';
const SHOW_ANSWER_SELECTOR = '[data-testid="review-show-answer"]';
const RATINGS_SELECTOR = '[data-testid="reviewer-ratings"]';
const HOST_EVENT = "ankiweb-ng:reviewer-show-question";
const HOST_SWITCH_TIMEOUT_MS = 120;

const CSS = [
    // Status badge in the reviewer corner (shown only for the "front only" preview or a lightweight notice).
    `.${BADGE_CLASS} {
        position: absolute;
        top: 36px;
        right: 12px;
        z-index: 5;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 1px;
        max-width: 240px;
        padding: 4px 8px;
        border: 1px solid var(--border, #c4c4c4);
        border-radius: 6px;
        background: var(--canvas, #f5f5f5);
        color: var(--fg, #222222);
        font-size: 12px;
        line-height: 1.35;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
        pointer-events: none;
        user-select: none;
        text-align: right;
    }`,
    `.${BADGE_CLASS} .awp-toggle-front-back__badge-main {
        font-weight: 600;
    }`,
    `.${BADGE_CLASS} .awp-toggle-front-back__badge-note {
        font-size: 10px;
        font-weight: 400;
        opacity: 0.72;
    }`,
    // While previewing the front only, hide the rating buttons that normally appear on the answer side (keys 1-4 still work).
    `.${PREVIEW_CLASS} ${RATINGS_SELECTOR} {
        display: none !important;
    }`,
    // Fallback when no front snapshot exists: hide #answer and the answer nodes after it (temporary, restored on toggle).
    `[${HIDDEN_ATTR}] {
        display: none !important;
    }`,
].join("\n");

/** Cleanup function of the previous setup, so repeated setup calls do not stack listeners. */
let activeDispose = null;

export default function setup(ankiApi) {
    if (typeof activeDispose === "function") {
        try {
            activeDispose();
        } catch {
            /* ignore */
        }
    }
    const hasDom =
        typeof window !== "undefined" &&
        typeof document !== "undefined" &&
        document.body !== null &&
        document.body !== undefined;
    if (!hasDom) return () => {};

    const state = {
        /** Front snapshot captured during the question phase: { cardId, html }. */
        snapshot: null,
        /** Current "front only" preview: { mode: "snapshot"|"fallback", reviewer, card, cardId, savedFrag, hidden }. */
        preview: null,
        /** Lightweight notice text (shown on the badge, auto-hides). */
        noticeText: "",
        disposed: false,
    };

    let rafId = 0;
    let noticeTimer = 0;
    let reviewerObserver = null;
    let observedRoot = null;
    let bodyObserver = null;
    let badge = null;
    let badgeMain = null;
    let badgeNote = null;
    let removeStyle = () => {};
    /** Waiting for the host to switch from answer back to question. */
    let hostPending = false;
    let hostToken = 0;
    let hostRaf = 0;
    let hostTimer = 0;

    const requestFrame = (cb) =>
        typeof window.requestAnimationFrame === "function"
            ? window.requestAnimationFrame(cb)
            : window.setTimeout(cb, 16);
    const cancelFrame = (id) => {
        if (typeof window.cancelAnimationFrame === "function") {
            window.cancelAnimationFrame(id);
        } else {
            window.clearTimeout(id);
        }
    };

    const consume = (e) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const isEditable = (node) => {
        let el = node;
        if (el && el.nodeType === 3) el = el.parentElement;
        if (!(el instanceof Element)) return false;
        if (el instanceof HTMLElement && el.isContentEditable) return true;
        return (
            el.closest(
                "input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']",
            ) !== null
        );
    };

    const hasBlockingOverlay = () => {
        try {
            if (document.querySelector(".ui-menu, .ui-dialog-layer, .ui-window, .sync-status-layer.is-blocking")) {
                return true;
            }
            const active = document.activeElement;
            if (active instanceof Element && active.closest(".ui-window, .ui-dialog-layer")) return true;
        } catch {
            /* ignore */
        }
        return false;
    };

    /* ======================================================================
     * Badge
     * ====================================================================== */

    const ensureBadge = () => {
        if (badge) return badge;
        badge = document.createElement("div");
        badge.setAttribute("data-awp", SLUG);
        badge.className = BADGE_CLASS;
        badge.setAttribute("role", "status");
        badge.setAttribute("aria-live", "polite");
        badgeMain = document.createElement("span");
        badgeMain.className = "awp-toggle-front-back__badge-main";
        badgeNote = document.createElement("span");
        badgeNote.className = "awp-toggle-front-back__badge-note";
        badgeNote.textContent = DISCLAIMER;
        badge.appendChild(badgeMain);
        badge.appendChild(badgeNote);
        return badge;
    };

    const detachBadge = () => {
        try {
            if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
        } catch {
            /* ignore */
        }
    };

    const syncBadge = () => {
        if (state.disposed) return;
        const reviewer = document.querySelector(REVIEWER_SELECTOR);
        const screenshot = !!state.preview;
        const text = screenshot ? PREVIEW_TEXT : state.noticeText;
        if (!reviewer || !text) {
            detachBadge();
            return;
        }
        const el = ensureBadge();
        if (el.parentNode !== reviewer) reviewer.appendChild(el);
        if (badgeMain && badgeMain.textContent !== text) badgeMain.textContent = text;
    };

    const showNotice = (text) => {
        state.noticeText = text;
        if (noticeTimer) window.clearTimeout(noticeTimer);
        noticeTimer = window.setTimeout(() => {
            noticeTimer = 0;
            state.noticeText = "";
            syncBadge();
        }, 2000);
        syncBadge();
    };

    /* ======================================================================
     * Preview state: answer <-> front only
     * ====================================================================== */

    const clearStrayMarkers = () => {
        try {
            document.querySelectorAll(`[${CARD_MARK_ATTR}]`).forEach((el) => {
                el.removeAttribute(CARD_MARK_ATTR);
            });
            document.querySelectorAll(`.${PREVIEW_CLASS}`).forEach((el) => {
                el.classList.remove(PREVIEW_CLASS);
            });
        } catch {
            /* ignore */
        }
    };

    const unhide = (item) => {
        try {
            if (item.kind === "wrap") {
                const span = item.el;
                const parent = span && span.parentNode;
                if (parent) {
                    while (span.firstChild) parent.insertBefore(span.firstChild, span);
                    parent.removeChild(span);
                }
            } else if (item.el) {
                item.el.removeAttribute(HIDDEN_ATTR);
            }
        } catch {
            /* ignore */
        }
    };

    const restorePreview = () => {
        const p = state.preview;
        if (!p) return;
        state.preview = null;
        try {
            if (p.mode === "snapshot" && p.savedFrag) {
                if (p.card && p.card.isConnected) {
                    while (p.card.firstChild) p.card.removeChild(p.card.firstChild);
                    p.card.appendChild(p.savedFrag);
                }
            } else if (p.mode === "fallback") {
                for (const item of p.hidden) unhide(item);
            }
            if (p.card) p.card.removeAttribute(CARD_MARK_ATTR);
            if (p.reviewer) p.reviewer.classList.remove(PREVIEW_CLASS);
        } catch {
            /* ignore */
        }
        clearStrayMarkers();
    };

    const resetPreview = () => {
        const p = state.preview;
        state.preview = null;
        try {
            if (p) {
                if (p.mode === "fallback") {
                    for (const item of p.hidden) unhide(item);
                }
                // snapshot mode: answer nodes live in a DocumentFragment; if React replaces/removes the card, drop it silently.
                if (p.card) p.card.removeAttribute(CARD_MARK_ATTR);
                if (p.reviewer) p.reviewer.classList.remove(PREVIEW_CLASS);
            }
        } catch {
            /* ignore */
        }
        if (p) clearStrayMarkers();
    };

    const applySnapshotPreview = (reviewer, card, snapshot) => {
        // Move the live answer-side nodes (keeping event listeners) into a DocumentFragment, then insert the front snapshot.
        const savedFrag = document.createDocumentFragment();
        while (card.firstChild) savedFrag.appendChild(card.firstChild);
        const tpl = document.createElement("template");
        tpl.innerHTML = snapshot.html;
        card.appendChild(tpl.content);
        card.setAttribute(CARD_MARK_ATTR, "front");
        reviewer.classList.add(PREVIEW_CLASS);
        state.preview = {
            mode: "snapshot",
            reviewer,
            card,
            cardId: snapshot.cardId,
            savedFrag,
            hidden: [],
        };
    };

    const applyFallbackPreview = (reviewer, card, cardId, anchor) => {
        const hidden = [];
        const hideNode = (node) => {
            if (!node) return;
            if (node.nodeType === 1 && typeof node.setAttribute === "function") {
                if (!node.hasAttribute(HIDDEN_ATTR)) {
                    node.setAttribute(HIDDEN_ATTR, "1");
                    hidden.push({ kind: "el", el: node });
                }
            } else if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim() !== "") {
                const parent = node.parentNode;
                if (!parent) return;
                const span = document.createElement("span");
                span.setAttribute(HIDDEN_ATTR, "1");
                span.style.display = "none";
                parent.insertBefore(span, node);
                span.appendChild(node);
                hidden.push({ kind: "wrap", el: span });
            }
        };
        // Hide #answer itself and its following siblings, then walk up hiding each ancestor's following siblings.
        hideNode(anchor);
        let node = anchor;
        while (node && node !== card && node.parentNode) {
            let sib = node.nextSibling;
            while (sib) {
                const next = sib.nextSibling;
                hideNode(sib);
                sib = next;
            }
            node = node.parentNode;
        }
        card.setAttribute(CARD_MARK_ATTR, "fallback");
        reviewer.classList.add(PREVIEW_CLASS);
        state.preview = {
            mode: "fallback",
            reviewer,
            card,
            cardId: cardId == null ? null : String(cardId),
            savedFrag: null,
            hidden,
        };
    };

    const ensurePreviewApplied = (reviewer, card, p) => {
        if (!reviewer.classList.contains(PREVIEW_CLASS)) reviewer.classList.add(PREVIEW_CLASS);
        const want = p.mode === "snapshot" ? "front" : "fallback";
        if (card.getAttribute(CARD_MARK_ATTR) !== want) card.setAttribute(CARD_MARK_ATTR, want);
    };

    /* ======================================================================
     * Host "back to question" hook (preferred) and older-host fallback
     * ====================================================================== */

    const cancelHostSwitch = () => {
        hostPending = false;
        hostToken += 1;
        if (hostRaf) {
            cancelFrame(hostRaf);
            hostRaf = 0;
        }
        if (hostTimer) {
            window.clearTimeout(hostTimer);
            hostTimer = 0;
        }
    };

    const hostSwitchSettled = (card) => {
        const reviewer = document.querySelector(REVIEWER_SELECTOR);
        if (!reviewer) return true;
        const phase = reviewer.getAttribute("data-phase");
        if (phase !== "answer") return true;
        const current = reviewer.querySelector(CARD_SELECTOR);
        if (card && current && current !== card) return true;
        return false;
    };

    const finishHostSwitch = (token) => {
        if (!hostPending || token !== hostToken) return;
        hostPending = false;
        cancelHostSwitch();
        syncBadge();
    };

    /** Only use the old front snapshot / hide-answer fallback when the hook is unavailable or did not switch. */
    const fallbackInAnswerPhase = () => {
        const reviewer = document.querySelector(REVIEWER_SELECTOR);
        if (!reviewer) return;
        if (reviewer.getAttribute("data-phase") !== "answer") return;
        const card = reviewer.querySelector(CARD_SELECTOR);
        if (!(card instanceof HTMLElement)) return;
        const cardId = card.getAttribute("data-card-id");
        const snapshot = state.snapshot;
        if (snapshot && cardId != null && snapshot.cardId === cardId) {
            applySnapshotPreview(reviewer, card, snapshot);
            syncBadge();
            return;
        }
        let anchor = null;
        try {
            anchor = card.querySelector('[id="answer"]');
        } catch {
            anchor = null;
        }
        if (anchor) {
            applyFallbackPreview(reviewer, card, cardId, anchor);
            syncBadge();
            return;
        }
        showNotice(NO_SNAPSHOT_TEXT);
    };

    const dispatchHostQuestionEvent = () => {
        try {
            window.dispatchEvent(new CustomEvent(HOST_EVENT));
            return true;
        } catch {
            return false;
        }
    };

    const beginHostSwitch = (reviewer, card) => {
        cancelHostSwitch();
        const token = hostToken;
        hostPending = true;
        let usedFunction = false;
        try {
            const ui = window.__ankiUi;
            if (ui && typeof ui.reviewerShowQuestion === "function") {
                ui.reviewerShowQuestion();
                usedFunction = true;
            }
        } catch {
            usedFunction = false;
        }
        if (!usedFunction) dispatchHostQuestionEvent();
        const settled = () => hostSwitchSettled(card);
        // The host's React state update may commit in a microtask after this task, so verify in stages.
        if (settled()) {
            finishHostSwitch(token);
            return;
        }
        Promise.resolve().then(() => {
            if (!hostPending || token !== hostToken) return;
            if (settled()) finishHostSwitch(token);
        });
        hostRaf = requestFrame(() => {
            hostRaf = 0;
            if (!hostPending || token !== hostToken) return;
            if (settled()) {
                finishHostSwitch(token);
                return;
            }
            if (usedFunction) {
                // The function hook did not take effect: try the window event once more (for hosts that only listen to the event).
                dispatchHostQuestionEvent();
                if (settled()) {
                    finishHostSwitch(token);
                    return;
                }
                hostTimer = window.setTimeout(() => {
                    hostTimer = 0;
                    if (!hostPending || token !== hostToken) return;
                    if (settled()) {
                        finishHostSwitch(token);
                        return;
                    }
                    cancelHostSwitch();
                    fallbackInAnswerPhase();
                }, HOST_SWITCH_TIMEOUT_MS);
                return;
            }
            cancelHostSwitch();
            fallbackInAnswerPhase();
        });
    };

    /* ======================================================================
     * Observation and state sync
     * ====================================================================== */

    const scheduleTick = () => {
        if (state.disposed || rafId) return;
        rafId = requestFrame(() => {
            rafId = 0;
            tick();
        });
    };

    const attachReviewerObserver = (root) => {
        if (reviewerObserver && observedRoot === root) return;
        if (reviewerObserver) {
            try {
                reviewerObserver.disconnect();
            } catch {
                /* ignore */
            }
            reviewerObserver = null;
            observedRoot = null;
        }
        try {
            reviewerObserver = new MutationObserver(() => scheduleTick());
            reviewerObserver.observe(root, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: ["data-phase", "data-card-id", "data-side", CARD_MARK_ATTR],
            });
            observedRoot = root;
        } catch {
            reviewerObserver = null;
            observedRoot = null;
        }
    };

    const detachReviewerObserver = () => {
        if (reviewerObserver) {
            try {
                reviewerObserver.disconnect();
            } catch {
                /* ignore */
            }
            reviewerObserver = null;
        }
        observedRoot = null;
    };

    const tick = () => {
        if (state.disposed) return;
        const reviewer = document.querySelector(REVIEWER_SELECTOR);
        if (!reviewer) {
            cancelHostSwitch();
            if (state.preview) resetPreview();
            state.snapshot = null;
            if (state.noticeText) state.noticeText = "";
            if (noticeTimer) {
                window.clearTimeout(noticeTimer);
                noticeTimer = 0;
            }
            detachReviewerObserver();
            syncBadge();
            return;
        }
        attachReviewerObserver(reviewer);
        const phase = reviewer.getAttribute("data-phase") || "";
        const card = reviewer.querySelector(CARD_SELECTOR);
        const cardId = card ? card.getAttribute("data-card-id") : null;
        if (phase !== "question" && phase !== "answer") {
            cancelHostSwitch();
            if (state.preview) resetPreview();
            state.snapshot = null;
            syncBadge();
            return;
        }
        if (phase === "question") {
            cancelHostSwitch();
            if (state.preview) resetPreview();
            if (card && cardId != null) {
                // Capture the front snapshot only during the question phase; async typesetting such as MathJax keeps triggering DOM changes and refreshes it.
                state.snapshot = { cardId, html: card.innerHTML };
            }
            syncBadge();
            return;
        }
        // answer phase
        if (state.preview) {
            const sameCard =
                !!card &&
                card === state.preview.card &&
                cardId != null &&
                cardId === state.preview.cardId;
            if (!sameCard) {
                resetPreview();
            } else {
                ensurePreviewApplied(reviewer, card, state.preview);
                syncBadge();
                return;
            }
        }
        if (state.snapshot && cardId != null && state.snapshot.cardId !== cardId) {
            state.snapshot = null;
        }
        syncBadge();
    };

    const onBodyMutations = () => {
        if (state.disposed) return;
        if (
            !state.preview &&
            !state.snapshot &&
            !hostPending &&
            !reviewerObserver &&
            !document.querySelector(REVIEWER_SELECTOR)
        ) {
            return;
        }
        scheduleTick();
    };

    /* ======================================================================
     * Events and shortcuts
     * ====================================================================== */

    const offs = [];
    const bind = (event, handler) => {
        try {
            if (typeof ankiApi?.on === "function") {
                const off = ankiApi.on(event, handler);
                if (typeof off === "function") offs.push(off);
            }
        } catch {
            /* ignore */
        }
    };

    const bindEvents = () => {
        bind("main:ready", scheduleTick);
        bind("screen:opened", scheduleTick);
        bind("profile:changed", () => {
            cancelHostSwitch();
            if (state.preview) resetPreview();
            state.snapshot = null;
            scheduleTick();
        });
        bind("reviewer:show-question", () => {
            cancelHostSwitch();
            if (state.preview) resetPreview();
            state.snapshot = null;
            scheduleTick();
        });
        bind("reviewer:show-answer", scheduleTick);
        bind("card:rendered", (payload) => {
            const side = payload && typeof payload === "object" ? payload.side : undefined;
            const rawId =
                payload && typeof payload === "object" && payload.cardId != null
                    ? String(payload.cardId)
                    : null;
            if (side === "question") {
                cancelHostSwitch();
                if (state.preview) resetPreview();
                state.snapshot = null;
            } else if (side === "answer") {
                // The answer-side card was just re-rendered by React: drop the old preview so stale nodes are not restored.
                if (state.preview) {
                    resetPreview();
                }
                if (state.snapshot && rawId != null && state.snapshot.cardId !== rawId) {
                    state.snapshot = null;
                }
            }
            scheduleTick();
        });
    };

    const matchesShortcut = (e) => {
        if (e.isComposing || e.keyCode === 229) return false;
        if (e.key === ";") {
            return !!(e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        return typeof e.key === "string" && e.key.length === 1 && e.key.toLowerCase() === "c";
    };

    const onKeyDown = (e) => {
        if (state.disposed || e.defaultPrevented) return;
        if (!matchesShortcut(e)) return;
        if (e.repeat) return;
        if (isEditable(e.target) || isEditable(document.activeElement)) return;
        if (hasBlockingOverlay()) return;
        const reviewer = document.querySelector(REVIEWER_SELECTOR);
        if (!reviewer) return;
        const phase = reviewer.getAttribute("data-phase");
        if (phase !== "question" && phase !== "answer") return;

        if (phase === "question") {
            const card = reviewer.querySelector(CARD_SELECTOR);
            const cardId = card ? card.getAttribute("data-card-id") : null;
            if (!card || cardId == null) return;
            // Refresh the front snapshot synchronously before clicking "Show Answer" so MathJax typesetting is not missed by the pending rAF.
            tick();
            const showBtn = reviewer.querySelector(SHOW_ANSWER_SELECTOR);
            if (!(showBtn instanceof HTMLElement)) return;
            if (showBtn.disabled || showBtn.getAttribute("aria-disabled") === "true") return;
            consume(e);
            showBtn.click();
            return;
        }

        // answer phase
        const card = reviewer.querySelector(CARD_SELECTOR);
        if (!(card instanceof HTMLElement)) return;
        if (state.preview) {
            consume(e);
            restorePreview();
            syncBadge();
            scheduleTick();
            return;
        }
        consume(e);
        if (hostPending) return;
        beginHostSwitch(reviewer, card);
    };

    /* ======================================================================
     * Startup and cleanup
     * ====================================================================== */

    const dispose = () => {
        if (state.disposed) return;
        state.disposed = true;
        cancelHostSwitch();
        try {
            window.removeEventListener("keydown", onKeyDown, true);
        } catch {
            /* ignore */
        }
        for (const off of offs) {
            try {
                off();
            } catch {
                /* ignore */
            }
        }
        offs.length = 0;
        if (rafId) {
            cancelFrame(rafId);
            rafId = 0;
        }
        if (noticeTimer) {
            window.clearTimeout(noticeTimer);
            noticeTimer = 0;
        }
        if (bodyObserver) {
            try {
                bodyObserver.disconnect();
            } catch {
                /* ignore */
            }
            bodyObserver = null;
        }
        detachReviewerObserver();
        if (state.preview) restorePreview();
        else clearStrayMarkers();
        state.snapshot = null;
        state.noticeText = "";
        detachBadge();
        try {
            removeStyle();
        } catch {
            /* ignore */
        }
        if (activeDispose === dispose) activeDispose = null;
    };

    try {
        if (typeof ankiApi?.addGlobalStyle === "function") {
            const remover = ankiApi.addGlobalStyle(CSS);
            if (typeof remover === "function") removeStyle = remover;
        }
    } catch {
        /* ignore */
    }

    window.addEventListener("keydown", onKeyDown, true);
    bindEvents();

    try {
        bodyObserver = new MutationObserver(onBodyMutations);
        bodyObserver.observe(document.body, { childList: true, subtree: true });
    } catch {
        bodyObserver = null;
    }

    // Sync once immediately (the plugin may be installed at any time, including while already in the reviewer).
    tick();

    activeDispose = dispose;
    return dispose;
}
