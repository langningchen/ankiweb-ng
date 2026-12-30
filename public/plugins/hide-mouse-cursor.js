/**
 * Hide Mouse Cursor - unofficial web port, not affiliated with Anki or the original authors.
 *
 * Mirrors the original desktop add-on's timer-free behaviour:
 *   - Hides the pointer only within scope (review screen / fullscreen, per settings); shows it when a modal dialog, window or menu is open.
 *   - Hides immediately on review state changes (show answer, next card, card flip) and reviewer-shown events; no timer is used.
 *   - While hidden, behaves like the original app-wide event filter: mousemove / pointermove first restores
 *     the pointer and lets the event through; all other mouse click/release/double-click/wheel/hover/touch/context-menu events are swallowed
 *     across the whole page window, hover/tooltips are cleared at the moment of hiding, and keyboard shortcuts are unaffected.
 *   - The review area keeps a CSS pointer-events shield (matching the original, which only injected it into the review webview).
 *   - Mouse movement (mousemove / pointermove, anywhere) is the only way to restore the pointer: it shows immediately and lets the event through,
 *     then stays visible until the next state change or scope change.
 *   - The small button at the bottom-left and the Tools -> "Hide Cursor Settings..." menu item both open the settings panel.
 *   - Two switches, "only when fullscreen" and "only on the review screen", persisted in local storage.
 *
 * Single-file ES module with no external dependencies or network requests; cleans up all DOM, styles and listeners on disable/unload.
 */

export const manifest = {
    name: "Hide Mouse Cursor",
    version: "1.2.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Hide Mouse Cursor (694959714). Not affiliated with Anki or the original authors. Hides the mouse pointer automatically on the review screen or in fullscreen, restores it on mouse movement, and hides it again when the answer is shown or the card changes; while hidden it globally swallows mouse click/hover/wheel events and clears hover tooltips. Settings can be opened from the bottom-left button or the Tools menu, with options for review-only and fullscreen-only mode.",
};

const SLUG = "hide-mouse-cursor";
const ROOT_SELECTOR = '[data-awp="hide-mouse-cursor"]';
const HIDE_CLASS = "awp-hide-mouse-cursor-hidden";
const STORAGE_KEY = "ankiweb-ng.plugin.hide-mouse-cursor";

const STYLE_CSS = `
/* Hide the in-page pointer only while active (root element carries the hidden class); the plugin's own UI always shows the pointer. */
html.awp-hide-mouse-cursor-hidden,
html.awp-hide-mouse-cursor-hidden * {
    cursor: none !important;
}
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"],
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"] * {
    cursor: auto !important;
}
/* While hidden, disable pointer events inside the review content area (matches the style shield the original injected into the review page). */
html.awp-hide-mouse-cursor-hidden [data-testid="reviewer"],
html.awp-hide-mouse-cursor-hidden [data-testid="reviewer"] * {
    pointer-events: none !important;
}

.awp-hide-mouse-cursor-root {
    position: fixed;
    left: 8px;
    bottom: 8px;
    z-index: 90;
    pointer-events: none;
    font-family: var(--font-ui, "Segoe UI", "Microsoft YaHei", sans-serif);
    font-size: 11px;
    line-height: 1.4;
    color: var(--fg, #020202);
    text-align: left;
}
.awp-hide-mouse-cursor-btn {
    pointer-events: auto;
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle, rgba(127, 127, 127, 0.3));
    background: var(--canvas-elevated, #ffffff);
    color: var(--fg-subtle, #737373);
    font: inherit;
    font-size: 10px;
    opacity: 0.42;
    transition: opacity 120ms ease;
    cursor: default;
}
.awp-hide-mouse-cursor-btn:hover,
.awp-hide-mouse-cursor-btn:focus-visible {
    opacity: 1;
}
.awp-hide-mouse-cursor-btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring, 0 0 0 2px rgba(59, 130, 246, 0.35));
}
.awp-hide-mouse-cursor-panel {
    pointer-events: auto;
    position: absolute;
    left: 0;
    bottom: 28px;
    width: 236px;
    box-sizing: border-box;
    padding: 10px 12px 8px;
    border: 1px solid var(--border, #c4c4c4);
    border-radius: 10px;
    background: var(--canvas-elevated, #ffffff);
    color: var(--fg, #020202);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}
.awp-hide-mouse-cursor-panel[hidden] {
    display: none;
}
.awp-hide-mouse-cursor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
}
.awp-hide-mouse-cursor-title {
    font-size: 12px;
    font-weight: 600;
}
.awp-hide-mouse-cursor-close {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--fg-subtle, #737373);
    font: inherit;
    font-size: 14px;
    line-height: 1;
    padding: 2px 5px;
    border-radius: 4px;
    cursor: default;
}
.awp-hide-mouse-cursor-close:hover {
    background: var(--canvas-dim, rgba(0, 0, 0, 0.06));
}
.awp-hide-mouse-cursor-row {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 3px 0;
    font-size: 11px;
    cursor: default;
}
.awp-hide-mouse-cursor-row input {
    margin: 2px 0 0;
    width: 13px;
    height: 13px;
    accent-color: var(--accent, #2f73e5);
    cursor: default;
}
.awp-hide-mouse-cursor-hint {
    margin: 6px 0 0;
    font-size: 10px;
    color: var(--fg-subtle, #737373);
}
.awp-hide-mouse-cursor-limit {
    margin: 3px 0 0;
    font-size: 10px;
    color: var(--fg-faint, #afafaf);
}
.awp-hide-mouse-cursor-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--border-subtle, #e4e4e4);
}
.awp-hide-mouse-cursor-disclaimer {
    font-size: 10px;
    color: var(--fg-faint, #afafaf);
    white-space: nowrap;
}
.awp-hide-mouse-cursor-done {
    appearance: none;
    height: 24px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--border, #c4c4c4);
    background: var(--button-bg, #fcfcfc);
    color: var(--fg, #020202);
    font: inherit;
    font-size: 11px;
    cursor: default;
}
.awp-hide-mouse-cursor-done:hover {
    border-color: var(--button-hover-border, #999999);
}
`;

function defaultConfig() {
    return { only_fullscreen: true, only_review: true };
}

function loadConfig() {
    const cfg = defaultConfig();
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return cfg;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
            if (typeof parsed.only_fullscreen === "boolean") cfg.only_fullscreen = parsed.only_fullscreen;
            if (typeof parsed.only_review === "boolean") cfg.only_review = parsed.only_review;
        }
    } catch {
        /* Fall back to defaults if storage is corrupted or unavailable. */
    }
    return cfg;
}

function saveConfig(cfg) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
        /* If writing fails, the change only applies to this session. */
    }
}

export default function setup(api) {
    if (typeof document === "undefined" || !document.documentElement) {
        return () => {};
    }

    const doc = document;
    const win = typeof window !== "undefined" ? window : null;
    const html = doc.documentElement;

    // Defensive cleanup: remove any root node or hidden class left over from a previous injection in the same document.
    try {
        doc.querySelectorAll(ROOT_SELECTOR).forEach((node) => node.remove());
        html.classList.remove(HIDE_CLASS);
    } catch {
        /* ignore */
    }

    let config = loadConfig();
    let panelOpen = false;
    let disposed = false;
    let hidden = false;
    let scrubbing = false;
    let rafId = 0;
    let pendingShown = false;
    let pendingScope = false;
    let lastFocused = null;
    let root = null;
    let trigger = null;
    let panel = null;
    let reviewBox = null;
    let fullscreenBox = null;
    let xBtn = null;
    let doneBtn = null;

    const removeStyle = api.addGlobalStyle(STYLE_CSS);

    function q(selector) {
        try {
            return doc.querySelector(selector);
        } catch {
            return null;
        }
    }

    function matchesSelector(el, selector) {
        try {
            return !!(el && typeof el.matches === "function" && el.matches(selector));
        } catch {
            return false;
        }
    }

    function hasReviewer() {
        return !!q('[data-testid="reviewer"]');
    }

    /* ---------------- Scope checks ---------------- */
    function isReviewActive() {
        const reviewer = q('[data-testid="reviewer"]');
        if (!reviewer) return false;
        const phase = String(reviewer.getAttribute("data-phase") || "").toLowerCase();
        if (phase === "congrats" || phase === "loading" || phase === "error") return false;
        return true;
    }

    function isFullscreen() {
        try {
            if (doc.fullscreenElement) return true;
            if (doc.webkitFullscreenElement) return true;
        } catch {
            /* ignore */
        }
        try {
            return !!doc.querySelector(".app-root.is-fullscreen");
        } catch {
            return false;
        }
    }

    function hasBlockingOverlay() {
        try {
            return !!doc.querySelector(
                ".ui-dialog-layer, .ui-window, .ui-menu, .screen-layer.is-standalone, .sync-status-layer.is-blocking",
            );
        } catch {
            return false;
        }
    }

    function isApplicable() {
        if (disposed) return false;
        if (panelOpen) return false;
        if (hasBlockingOverlay()) return false;
        if (config.only_review && !isReviewActive()) return false;
        if (config.only_fullscreen && !isFullscreen()) return false;
        return true;
    }

    /* ---------------- Hover / tooltip cleanup ---------------- */
    function collectHovered(reviewer) {
        const list = [];
        if (!reviewer) return list;
        try {
            if (typeof reviewer.matches === "function" && reviewer.matches(":hover")) list.push(reviewer);
            const nodes = reviewer.querySelectorAll(":hover");
            for (const el of nodes) list.push(el);
        } catch {
            /* Ignore when the :hover query is unavailable. */
        }
        return list;
    }

    function makeMouseEvent(type, init) {
        try {
            if (typeof MouseEvent === "function") return new MouseEvent(type, init);
        } catch {
            /* ignore */
        }
        return null;
    }

    function scrubHover(reviewer, hovered) {
        if (!reviewer) return;
        scrubbing = true;
        try {
            // Matching the original: dispatch a (-9999,-9999) mousemove to the review page and send mouseleave/mouseout to clear stale hover/tooltips.
            const move = makeMouseEvent("mousemove", { clientX: -9999, clientY: -9999, bubbles: true });
            if (move) {
                try {
                    reviewer.dispatchEvent(move);
                } catch {
                    /* ignore */
                }
            }
            for (const el of hovered || []) {
                if (!el || typeof el.dispatchEvent !== "function") continue;
                try {
                    const leave = makeMouseEvent("mouseleave", { bubbles: true, relatedTarget: null });
                    if (leave) el.dispatchEvent(leave);
                } catch {
                    /* ignore */
                }
                try {
                    const out = makeMouseEvent("mouseout", { bubbles: true, relatedTarget: null });
                    if (out) el.dispatchEvent(out);
                } catch {
                    /* ignore */
                }
            }
        } finally {
            scrubbing = false;
        }
    }

    /* ---------------- Show / hide (no timer) ---------------- */
    function showCursor() {
        if (!hidden && !html.classList.contains(HIDE_CLASS)) return;
        hidden = false;
        try {
            html.classList.remove(HIDE_CLASS);
        } catch {
            /* ignore */
        }
    }

    function hideNow() {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        const reviewer = q('[data-testid="reviewer"]');
        const hovered = collectHovered(reviewer);
        hidden = true;
        try {
            if (!html.classList.contains(HIDE_CLASS)) html.classList.add(HIDE_CLASS);
        } catch {
            /* ignore */
        }
        scrubHover(reviewer, hovered);
    }

    // Matching the original _apply_scope_change(initial):
    //   show the pointer when out of scope or when a modal is open; when in scope, hide immediately only on initial (profile open / initial entry),
    //   and otherwise keep the current state (stay hidden if hidden, stay visible if visible).
    function applyScopeChange(initial = false) {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        if (initial && !hidden) hideNow();
    }

    // Matching the original _on_reviewer_shown: hide immediately when a question/answer is shown (including card flips).
    function onReviewerShown() {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        hideNow();
    }

    // Matching the original _on_state_change: hide immediately on state changes within scope; show the pointer when leaving scope.
    function onStateChanged() {
        if (disposed) return;
        if (isApplicable()) hideNow();
        else showCursor();
    }

    function onProfileOpened() {
        if (disposed) return;
        applyScopeChange(true);
    }

    /* ---------------- Mouse events: restore on move / block while hidden ---------------- */
    function isPluginTarget(target) {
        if (!root || !target) return false;
        const el = target.nodeType === 1 ? target : target.parentElement;
        if (!el) return false;
        try {
            return el === root || root.contains(el);
        } catch {
            return false;
        }
    }

    // Hidden mouse/pointer movement: restore the pointer immediately and let this event through (the original eventFilter MouseMove branch).
    function onShowMouseEvent() {
        if (disposed || scrubbing) return;
        if (!hidden) return;
        showCursor();
    }

    // While hidden, swallow mouse press/release/double-click/wheel/hover/touch/context-menu events (globally, equivalent to the original eventFilter).
    // Targets inside the plugin's own UI are allowed so the settings entry is never blocked; keyboard-triggered click activation (detail === 0) is allowed too.
    function onBlockMouseEvent(ev) {
        if (disposed || scrubbing || !hidden || !ev) return;
        // Allow keyboard-triggered click activation (detail === 0, not a pointer click) so keyboard accessibility is unaffected.
        if (ev.type === "click" && ev.detail === 0) return;
        if (isPluginTarget(ev.target)) return;
        try {
            if (typeof ev.preventDefault === "function") ev.preventDefault();
        } catch {
            /* ignore */
        }
        try {
            if (typeof ev.stopPropagation === "function") ev.stopPropagation();
        } catch {
            /* ignore */
        }
        try {
            if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
        } catch {
            /* ignore */
        }
    }

    function onFullscreenMaybeChanged() {
        if (disposed) return;
        applyScopeChange(false);
    }

    function isOwnNode(node) {
        if (!node || node.nodeType !== 1) return false;
        try {
            return node.matches(ROOT_SELECTOR) || !!node.closest(ROOT_SELECTOR);
        } catch {
            return false;
        }
    }

    /* Coalesce DOM mutations with rAF to re-evaluate scope and handle reviewer shown / state changes */
    function cancelScopeCheck() {
        if (!rafId) return;
        try {
            clearTimeout(rafId);
        } catch {
            /* ignore */
        }
        try {
            if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
        } catch {
            /* ignore */
        }
        rafId = 0;
    }

    let reviewerPresent = hasReviewer();

    function flushScopeCheck() {
        if (disposed) return;
        if (pendingShown) {
            pendingShown = false;
            pendingScope = false;
            onReviewerShown();
        }
        if (pendingScope) {
            pendingScope = false;
            const nowPresent = hasReviewer();
            if (nowPresent !== reviewerPresent) {
                reviewerPresent = nowPresent;
                if (nowPresent) {
                    onReviewerShown();
                } else {
                    applyScopeChange(false);
                }
            } else {
                applyScopeChange(false);
            }
        }
        ensureToolsMenuItem();
    }

    function scheduleScopeCheck() {
        if (disposed || rafId) return;
        const run = () => {
            rafId = 0;
            flushScopeCheck();
        };
        if (typeof requestAnimationFrame === "function") {
            rafId = requestAnimationFrame(run);
        } else {
            rafId = setTimeout(run, 16);
        }
    }

    const observer = new MutationObserver((records) => {
        if (disposed) return;
        let scopeDirty = false;
        let shownDirty = false;
        for (const rec of records) {
            if (rec.type === "attributes") {
                const target = rec.target;
                if (!target || target === html) continue;
                if (isOwnNode(target)) continue;
                if (rec.attributeName === "data-phase") {
                    if (matchesSelector(target, '[data-testid="reviewer"]')) {
                        const phase = String(target.getAttribute("data-phase") || "").toLowerCase();
                        if (phase === "congrats" || phase === "loading" || phase === "error") {
                            scopeDirty = true;
                        } else if (phase === "question" || phase === "answer") {
                            shownDirty = true;
                            scopeDirty = true;
                        } else {
                            scopeDirty = true;
                        }
                    }
                } else if (rec.attributeName === "data-card-id") {
                    if (matchesSelector(target, '[data-testid="review-card-content"]')) shownDirty = true;
                } else if (rec.attributeName === "class") {
                    if (
                        matchesSelector(
                            target,
                            ".app-root, .screen-layer, .ui-dialog-layer, .ui-window, .ui-menu, .sync-status-layer, [data-testid='reviewer']",
                        )
                    ) {
                        scopeDirty = true;
                    }
                }
            } else if (rec.type === "childList") {
                const target = rec.target;
                if (!target || isOwnNode(target)) continue;
                if (target.nodeType === 1 && typeof target.closest === "function") {
                    try {
                        if (target.closest('[data-testid="reviewer"]')) continue;
                    } catch {
                        /* ignore */
                    }
                }
                scopeDirty = true;
            }
        }
        if (shownDirty) pendingShown = true;
        if (scopeDirty) pendingScope = true;
        if (pendingShown || pendingScope) scheduleScopeCheck();
    });

    /* ---------------- Settings panel ---------------- */
    function setPanelOpen(open) {
        if (disposed) return;
        const next = !!open;
        if (next === panelOpen) return;
        if (next) {
            lastFocused = doc.activeElement;
            reviewBox.checked = !!config.only_review;
            fullscreenBox.checked = !!config.only_fullscreen;
        }
        panelOpen = next;
        panel.hidden = !next;
        trigger.setAttribute("aria-expanded", next ? "true" : "false");
        applyScopeChange(false);
        if (next) {
            try {
                reviewBox.focus({ preventScroll: true });
            } catch {
                /* ignore */
            }
        } else {
            try {
                if (lastFocused && lastFocused.isConnected && lastFocused !== doc.body && typeof lastFocused.focus === "function") {
                    lastFocused.focus({ preventScroll: true });
                } else {
                    trigger.focus({ preventScroll: true });
                }
            } catch {
                /* ignore */
            }
        }
    }

    function commitConfig() {
        config = {
            only_fullscreen: !!fullscreenBox.checked,
            only_review: !!reviewBox.checked,
        };
        saveConfig(config);
        applyScopeChange(false);
    }

    function onPanelKeydown(ev) {
        if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            setPanelOpen(false);
        }
    }

    function onDocPointerDown(ev) {
        if (!panelOpen) return;
        const target = ev.target;
        if (root && target && typeof root.contains === "function" && root.contains(target)) return;
        setPanelOpen(false);
    }

    /* ---------------- Tools menu entry: inject "Hide Cursor Settings..." ---------------- */
    function removeInjectedMenuItems() {
        const rows = doc.querySelectorAll(".awp-hide-mouse-cursor-menu-row");
        for (const row of [...rows]) {
            try {
                if (row.parentNode) row.parentNode.removeChild(row);
            } catch {
                /* ignore */
            }
        }
    }

    function findInjectedMenuItem() {
        const menu = q('[data-testid="menubar-tools-menu"]');
        if (!menu) return null;
        try {
            return menu.querySelector(".awp-hide-mouse-cursor-menu-item");
        } catch {
            return null;
        }
    }

    function onToolsMenuAction(ev) {
        if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
        }
        try {
            const toolsBtn = q('[data-testid="menubar-tools"]');
            if (toolsBtn && typeof toolsBtn.click === "function") toolsBtn.click();
        } catch {
            /* ignore */
        }
        setPanelOpen(true);
    }

    function ensureToolsMenuItem() {
        if (disposed) return;
        const menu = q('[data-testid="menubar-tools-menu"]');
        if (!menu) return;
        if (findInjectedMenuItem()) return;
        const row = doc.createElement("div");
        row.className = "ui-menu__row awp-hide-mouse-cursor-menu-row";
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "ui-menu__item awp-hide-mouse-cursor-menu-item";
        btn.setAttribute("role", "menuitem");
        btn.setAttribute("tabindex", "-1");
        btn.setAttribute("data-testid", "menu-hide-cursor-settings");
        btn.setAttribute("title", "Hide Cursor Settings... (unofficial web port)");
        const label = doc.createElement("span");
        label.className = "ui-menu__label";
        label.textContent = "Hide Cursor Settings…";
        btn.appendChild(label);
        btn.addEventListener("click", onToolsMenuAction);
        row.appendChild(btn);
        menu.appendChild(row);
    }

    let menuTimers = [];

    function scheduleMenuEnsure() {
        if (disposed) return;
        try {
            menuTimers.push(setTimeout(ensureToolsMenuItem, 0));
            menuTimers.push(setTimeout(ensureToolsMenuItem, 60));
        } catch {
            /* ignore */
        }
    }

    function clearMenuTimers() {
        for (const id of menuTimers) {
            try {
                clearTimeout(id);
            } catch {
                /* ignore */
            }
        }
        menuTimers = [];
    }

    function onDocumentClickCapture(ev) {
        if (disposed) return;
        const target = ev && ev.target;
        const el = target && target.nodeType === 1 ? target : target && target.parentElement;
        if (!el || typeof el.closest !== "function") return;
        try {
            if (el.closest('[data-testid="menubar-tools"], [data-testid="menubar-tools-menu"]')) scheduleMenuEnsure();
        } catch {
            /* ignore */
        }
    }

    function buildUi() {
        root = doc.createElement("div");
        root.setAttribute("data-awp", SLUG);
        root.className = "awp-hide-mouse-cursor-root";

        trigger = doc.createElement("button");
        trigger.type = "button";
        trigger.className = "awp-hide-mouse-cursor-btn";
        trigger.textContent = "Hide cursor";
        trigger.title = "Hide Mouse Cursor settings (unofficial web port)";
        trigger.setAttribute("aria-label", "Hide Mouse Cursor settings");
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-expanded", "false");

        panel = doc.createElement("div");
        panel.className = "awp-hide-mouse-cursor-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "Hide Mouse Cursor settings");
        panel.hidden = true;

        const head = doc.createElement("div");
        head.className = "awp-hide-mouse-cursor-head";
        const title = doc.createElement("span");
        title.className = "awp-hide-mouse-cursor-title";
        title.textContent = "Hide Mouse Cursor";
        xBtn = doc.createElement("button");
        xBtn.type = "button";
        xBtn.className = "awp-hide-mouse-cursor-close";
        xBtn.textContent = "×";
        xBtn.setAttribute("aria-label", "Close settings");
        head.append(title, xBtn);

        const rowReview = doc.createElement("label");
        rowReview.className = "awp-hide-mouse-cursor-row";
        reviewBox = doc.createElement("input");
        reviewBox.type = "checkbox";
        reviewBox.checked = !!config.only_review;
        const reviewText = doc.createElement("span");
        reviewText.textContent = "Only on the review screen";
        rowReview.append(reviewBox, reviewText);

        const rowFullscreen = doc.createElement("label");
        rowFullscreen.className = "awp-hide-mouse-cursor-row";
        fullscreenBox = doc.createElement("input");
        fullscreenBox.type = "checkbox";
        fullscreenBox.checked = !!config.only_fullscreen;
        const fullscreenText = doc.createElement("span");
        fullscreenText.textContent = "Only when fullscreen";
        rowFullscreen.append(fullscreenBox, fullscreenText);

        const hint = doc.createElement("p");
        hint.className = "awp-hide-mouse-cursor-hint";
        hint.textContent = "Move the mouse to show the pointer; it hides again when you show the answer or change cards.";

        const limit = doc.createElement("p");
        limit.className = "awp-hide-mouse-cursor-limit";
        limit.textContent =
            "Web port: while hidden, mouse click/wheel/hover are blocked globally (keyboard is unaffected); the browser's native UI (address bar / tabs) cannot hide the pointer. Open from the bottom-left button or Tools -> Hide Cursor Settings...";

        const foot = doc.createElement("div");
        foot.className = "awp-hide-mouse-cursor-foot";
        const disclaimer = doc.createElement("span");
        disclaimer.className = "awp-hide-mouse-cursor-disclaimer";
        disclaimer.textContent = "Unofficial web port - not affiliated with Anki";
        doneBtn = doc.createElement("button");
        doneBtn.type = "button";
        doneBtn.className = "awp-hide-mouse-cursor-done";
        doneBtn.textContent = "Close";
        foot.append(disclaimer, doneBtn);

        panel.append(head, rowReview, rowFullscreen, hint, limit, foot);
        root.append(trigger, panel);
        (doc.body || html).appendChild(root);

        trigger.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            setPanelOpen(!panelOpen);
        });
        xBtn.addEventListener("click", () => setPanelOpen(false));
        doneBtn.addEventListener("click", () => setPanelOpen(false));
        reviewBox.addEventListener("change", commitConfig);
        fullscreenBox.addEventListener("change", commitConfig);
        panel.addEventListener("keydown", onPanelKeydown);
    }

    /* ---------------- Wiring ---------------- */
    buildUi();

    // Expose the settings panel to the host plugin manager (auto-disposed by the runtime).
    if (typeof api.registerSettingsOpener === "function") {
        try {
            api.registerSettingsOpener(() => setPanelOpen(true));
        } catch {
            /* Ignore if the host rejects the registration. */
        }
    }

    const offs = [];
    if (typeof api.on === "function") {
        try {
            offs.push(api.on("main:ready", onProfileOpened));
            offs.push(api.on("profile:changed", onProfileOpened));
            offs.push(api.on("screen:opened", onStateChanged));
            offs.push(api.on("reviewer:show-question", onReviewerShown));
            offs.push(api.on("reviewer:show-answer", onReviewerShown));
        } catch {
            /* If event subscription fails, DOM observation still provides a fallback. */
        }
    }

    // Mouse movement is the only way to restore the pointer; all other mouse-like events are swallowed globally while hidden (equivalent to the original eventFilter).
    const showEvents = ["mousemove", "pointermove"];
    const blockedEvents = [
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
        "dblclick",
        "auxclick",
        "contextmenu",
        "wheel",
        "mouseover",
        "mouseout",
        "mouseenter",
        "mouseleave",
        "pointerover",
        "pointerout",
        "pointerenter",
        "pointerleave",
        "touchstart",
        "touchmove",
        "touchend",
        "touchcancel",
    ];
    if (win) {
        for (const ev of showEvents) {
            try {
                win.addEventListener(ev, onShowMouseEvent, { capture: true, passive: true });
            } catch {
                /* ignore */
            }
        }
        for (const ev of blockedEvents) {
            try {
                win.addEventListener(ev, onBlockMouseEvent, { capture: true, passive: false });
            } catch {
                /* ignore */
            }
        }
    }
    try {
        doc.addEventListener("fullscreenchange", onFullscreenMaybeChanged);
        doc.addEventListener("webkitfullscreenchange", onFullscreenMaybeChanged);
    } catch {
        /* ignore */
    }
    try {
        doc.addEventListener("pointerdown", onDocPointerDown, true);
    } catch {
        /* ignore */
    }
    try {
        doc.addEventListener("click", onDocumentClickCapture, true);
    } catch {
        /* ignore */
    }

    try {
        observer.observe(html, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["class", "data-phase", "data-card-id"],
        });
    } catch {
        /* ignore */
    }

    // Hide immediately when initially entering scope (matching the original profile_did_open initial behaviour).
    ensureToolsMenuItem();
    applyScopeChange(true);

    function dispose() {
        if (disposed) return;
        disposed = true;
        cancelScopeCheck();
        try {
            observer.disconnect();
        } catch {
            /* ignore */
        }
        try {
            doc.removeEventListener("fullscreenchange", onFullscreenMaybeChanged);
            doc.removeEventListener("webkitfullscreenchange", onFullscreenMaybeChanged);
        } catch {
            /* ignore */
        }
        try {
            doc.removeEventListener("pointerdown", onDocPointerDown, true);
        } catch {
            /* ignore */
        }
        try {
            doc.removeEventListener("click", onDocumentClickCapture, true);
        } catch {
            /* ignore */
        }
        clearMenuTimers();
        removeInjectedMenuItems();
        if (win) {
            for (const ev of showEvents) {
                try {
                    win.removeEventListener(ev, onShowMouseEvent, { capture: true });
                } catch {
                    /* ignore */
                }
            }
            for (const ev of blockedEvents) {
                try {
                    win.removeEventListener(ev, onBlockMouseEvent, { capture: true });
                } catch {
                    /* ignore */
                }
            }
        }
        for (const off of offs) {
            try {
                if (typeof off === "function") off();
            } catch {
                /* ignore */
            }
        }
        offs.length = 0;
        try {
            if (panel) panel.removeEventListener("keydown", onPanelKeydown);
        } catch {
            /* ignore */
        }
        try {
            if (root && root.parentNode) root.parentNode.removeChild(root);
        } catch {
            /* ignore */
        }
        root = null;
        trigger = null;
        panel = null;
        reviewBox = null;
        fullscreenBox = null;
        xBtn = null;
        doneBtn = null;
        panelOpen = false;
        scrubbing = false;
        hidden = false;
        pendingShown = false;
        pendingScope = false;
        try {
            html.classList.remove(HIDE_CLASS);
        } catch {
            /* ignore */
        }
        try {
            removeStyle();
        } catch {
            /* ignore */
        }
    }

    return dispose;
}
