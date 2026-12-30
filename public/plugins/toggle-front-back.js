/*
 * Toggle front and back card — 非官方自制网页版复刻。
 *
 * 非官方自制网页版复刻，与 Anki 官方及原作无关。
 * 本文件是从零编写的浏览器单文件插件，不复用官方或原作的代码。
 *
 * 对应原桌面插件：Toggle front and back card（编号 1240106570）。
 * 原功能只有一项：复习界面按 c 或 Ctrl+; 在问题（正面）与答案（背面）之间切换。
 *
* 网页版行为：
*   - 问题阶段：与点击“显示答案”按钮一致（触发 review-show-answer）。
 *   - 答案阶段：优先调用宿主提供的能力真实切回问题阶段：
 *     window.__ankiUi.reviewerShowQuestion() 或窗口事件 ankiweb-ng:reviewer-show-question。
 *     确认 phase 回到 question 即完成，不隐藏评分按钮、不显示额外角标。
 *   - 旧版宿主/钩子未生效时的回退：网页版没有“回到问题”按钮。插件在问题阶段保存
 *     正面快照，答案阶段按快捷键时临时替换为正面快照，再按一次恢复答案；
 *     若中途加载导致没有正面快照，则回退为临时隐藏 #answer 及其后的答案内容。
 *   - 切换下一张卡、阶段变化或 card:rendered 事件都会清理快照与恢复状态。
 *
 * 不拦截评分、空格、e、m、1-4 等原有快捷键；非复习界面、输入框、弹窗/菜单中完全静默。
 */

export const manifest = {
    name: "Toggle front and back card（网页版复刻）",
    version: "1.0.0",
    author: "用户自制网页版复刻（非官方）",
    description:
        "非官方自制网页版插件，与 Anki 官方及原作者无关。复习界面按 c 或 Ctrl+; 在问题（正面）与答案（背面）之间真实切换：答案阶段优先调用宿主回到问题的钩子，旧版宿主回退为临时显示正面快照并可再按一次恢复（原桌面插件 Toggle front and back card，编号 1240106570）。",
};

const SLUG = "toggle-front-back";
const PREVIEW_CLASS = "awp-toggle-front-back--preview";
const CARD_MARK_ATTR = "data-awp-toggle-front-back";
const HIDDEN_ATTR = "data-awp-toggle-front-back-hidden";
const BADGE_CLASS = "awp-toggle-front-back__badge";
const DISCLAIMER = "非官方自制 · 与官方无关";
const PREVIEW_TEXT = "仅正面 · 按 c 恢复答案";
const NO_SNAPSHOT_TEXT = "无法回到正面：未找到正面快照";
const REVIEWER_SELECTOR = '[data-testid="reviewer"]';
const CARD_SELECTOR = '[data-testid="review-card-content"]';
const SHOW_ANSWER_SELECTOR = '[data-testid="review-show-answer"]';
const RATINGS_SELECTOR = '[data-testid="reviewer-ratings"]';
const HOST_EVENT = "ankiweb-ng:reviewer-show-question";
const HOST_SWITCH_TIMEOUT_MS = 120;

const CSS = [
    // 复习界面角落的状态角标（仅“仅正面”预览或轻量提示时出现）。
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
    // 处于“仅正面”预览时，隐藏答案阶段才出现的评分按钮（键盘 1-4 仍可用）。
    `.${PREVIEW_CLASS} ${RATINGS_SELECTOR} {
        display: none !important;
    }`,
    // 无正面快照时的回退：隐藏 #answer 及其后的答案节点（仅临时隐藏，恢复时还原）。
    `[${HIDDEN_ATTR}] {
        display: none !important;
    }`,
].join("\n");

/** 上一次 setup 的清理函数，保证重复 setup 不会叠加监听。 */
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
        /** 问题阶段采集到的正面快照：{ cardId, html }。 */
        snapshot: null,
        /** 当前“仅正面”预览：{ mode: "snapshot"|"fallback", reviewer, card, cardId, savedFrag, hidden }。 */
        preview: null,
        /** 轻量提示文本（显示在角标上，自动消失）。 */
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
    /** 正在等待宿主把 answer 切回 question。 */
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
     * 角标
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
     * 预览状态：答案 ↔ 仅正面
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
                // snapshot 模式：答案节点保存在 DocumentFragment 中；卡片已被 React 替换/移除时直接丢弃即可。
                if (p.card) p.card.removeAttribute(CARD_MARK_ATTR);
                if (p.reviewer) p.reviewer.classList.remove(PREVIEW_CLASS);
            }
        } catch {
            /* ignore */
        }
        if (p) clearStrayMarkers();
    };

    const applySnapshotPreview = (reviewer, card, snapshot) => {
        // 把答案侧真实节点（保留事件监听）移入 DocumentFragment，再放入正面快照。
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
        // 隐藏 #answer 本身及其后的兄弟节点，再逐层向上隐藏祖先的后续兄弟节点。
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
     * 宿主“回到问题”钩子（优先）与旧宿主回退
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

    /** 钩子不可用或未切换时，才使用旧的正面快照 / 隐藏答案回退。 */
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
        // 宿主的 React 状态更新可能在当前任务结束后的微任务中提交，因此分阶段确认。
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
                // 函数钩子未生效时再尝试一次窗口事件（兼容只监听事件的宿主）。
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
     * 观察与状态同步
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
                // 仅在问题阶段采集正面快照；MathJax 等异步排版会继续触发 DOM 变化并刷新快照。
                state.snapshot = { cardId, html: card.innerHTML };
            }
            syncBadge();
            return;
        }
        // answer 阶段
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
     * 事件与快捷键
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
                // 答案侧卡片刚被 React 重渲染：放弃旧预览，避免恢复过期节点。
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
            // 在点击“显示答案”前同步刷新正面快照，避免 MathJax 排版尚未被 rAF 捕获。
            tick();
            const showBtn = reviewer.querySelector(SHOW_ANSWER_SELECTOR);
            if (!(showBtn instanceof HTMLElement)) return;
            if (showBtn.disabled || showBtn.getAttribute("aria-disabled") === "true") return;
            consume(e);
            showBtn.click();
            return;
        }

        // answer 阶段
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
     * 启动与清理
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

    // 立即同步一次（插件可能在任何时刻安装，包括已经处于复习界面时）。
    tick();

    activeDispose = dispose;
    return dispose;
}
