/**
 * Hide Mouse Cursor - unofficial web port, not affiliated with Anki or the original authors.
 * Hides the pointer during review/fullscreen, restores it on mouse movement, and hides it again
 * on card/answer changes while swallowing mouse events (matches the desktop add-on).
 */

export const manifest = {
    name: "Hide Mouse Cursor",
    version: "1.3.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Hide Mouse Cursor (694959714). Not affiliated with Anki or the original authors. Hides the pointer during review or fullscreen and restores it on mouse movement.",
};

const SLUG = "hide-mouse-cursor";
const ROOT_SELECTOR = '[data-awp="hide-mouse-cursor"]';
const HIDE_CLASS = "awp-hide-mouse-cursor-hidden";
const STORAGE_KEY = "ankiweb-ng.plugin.hide-mouse-cursor";

const STYLE_CSS = `
/* Hide the pointer only while active; plugin UI keeps its pointer. */
html.awp-hide-mouse-cursor-hidden,
html.awp-hide-mouse-cursor-hidden * {
    cursor: none !important;
}
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"],
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"] * {
    cursor: auto !important;
}
/* Shield review-area pointer events while hidden (matches the original review-page shield). */
html.awp-hide-mouse-cursor-hidden [data-testid="reviewer"],
html.awp-hide-mouse-cursor-hidden [data-testid="reviewer"] * {
    pointer-events: none !important;
}

/* Inner content of the unified host settings dialog (host owns frame/title/footer). */
.awp-hide-mouse-cursor-settings {
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-sizing: border-box;
    font-family: var(--font-ui, "Segoe UI", "Microsoft YaHei", sans-serif);
    font-size: 13px;
    line-height: 1.45;
    color: var(--fg, #020202);
}
.awp-hide-mouse-cursor-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.awp-hide-mouse-cursor-option {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    color: var(--fg, #020202);
    cursor: default;
}
.awp-hide-mouse-cursor-option input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent, #2f73e5);
    cursor: default;
}
.awp-hide-mouse-cursor-note {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--fg-subtle, #737373);
}
.awp-hide-mouse-cursor-disclaimer {
    margin: 0;
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle, #e4e4e4);
    font-size: 11px;
    color: var(--fg-faint, #afafaf);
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
        /* Fall back to defaults on bad storage. */
    }
    return cfg;
}

function saveConfig(cfg) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
        /* Ignore storage write failures (session-only). */
    }
}

export default function setup(api) {
    if (typeof document === "undefined" || !document.documentElement) {
        return () => {};
    }

    const doc = document;
    const win = typeof window !== "undefined" ? window : null;
    const html = doc.documentElement;

    // Remove leftovers from a previous injection.
    try {
        doc.querySelectorAll(ROOT_SELECTOR).forEach((node) => node.remove());
        html.classList.remove(HIDE_CLASS);
    } catch {
        /* ignore */
    }

    let config = loadConfig();
    let settingsOpen = false;
    let disposed = false;
    let hidden = false;
    let scrubbing = false;
    let rafId = 0;
    let pendingShown = false;
    let pendingScope = false;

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
        if (settingsOpen) return false;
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
            /* ignore */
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
            // Clear stale hover/tooltips: mousemove at -9999 plus mouseleave/mouseout.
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

    // Matches the original _apply_scope_change(initial): show when out of scope or modal;
    // hide only on initial scope entry; otherwise keep the current state.
    function applyScopeChange(initial = false) {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        if (initial && !hidden) hideNow();
    }

    // Matches the original _on_reviewer_shown: hide immediately when a question/answer appears.
    function onReviewerShown() {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        hideNow();
    }

    // Matches the original _on_state_change: hide in scope, show when leaving scope.
    function onStateChanged() {
        if (disposed) return;
        if (isApplicable()) hideNow();
        else showCursor();
    }

    function onProfileOpened() {
        if (disposed) return;
        reloadConfig();
        applyScopeChange(true);
    }

    /* ---------------- Mouse events: restore on move / block while hidden ---------------- */
    // Hidden mouse/pointer move: restore the pointer and let the event through (original MouseMove branch).
    function onShowMouseEvent() {
        if (disposed || scrubbing) return;
        if (!hidden) return;
        showCursor();
    }

    // While hidden, swallow mouse/touch/context events globally (original eventFilter).
    // Allow keyboard-triggered clicks (detail === 0) and modal overlays (host settings dialog).
    function onBlockMouseEvent(ev) {
        if (disposed || scrubbing || !hidden || !ev) return;
        // Allow keyboard-triggered click activation (detail === 0).
        if (ev.type === "click" && ev.detail === 0) return;
        if (hasBlockingOverlay()) {
            applyScopeChange(false);
            return;
        }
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

    /* Coalesce DOM mutations with rAF to re-evaluate scope. */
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

    function reloadConfig() {
        const loaded = loadConfig();
        config.only_fullscreen = loaded.only_fullscreen;
        config.only_review = loaded.only_review;
    }

    /* ---------------- Unified host settings dialog: inner content ---------------- */
    function renderSettingsPanel(container, _ctx) {
        if (!container || typeof container.appendChild !== "function") {
            return () => {};
        }
        reloadConfig();
        settingsOpen = true;

        const wrapper = doc.createElement("div");
        wrapper.className = "awp-hide-mouse-cursor-settings";
        wrapper.setAttribute("data-awp", SLUG);

        const form = doc.createElement("div");
        form.className = "awp-hide-mouse-cursor-form";

        const fsRow = doc.createElement("label");
        fsRow.className = "awp-hide-mouse-cursor-option";
        const fsBox = doc.createElement("input");
        fsBox.type = "checkbox";
        fsBox.setAttribute("data-testid", "hide-mouse-cursor-only-fullscreen");
        fsBox.checked = !!config.only_fullscreen;
        const fsText = doc.createElement("span");
        fsText.textContent = "Only when fullscreen";
        fsRow.append(fsBox, fsText);

        const reviewRow = doc.createElement("label");
        reviewRow.className = "awp-hide-mouse-cursor-option";
        const reviewBox = doc.createElement("input");
        reviewBox.type = "checkbox";
        reviewBox.setAttribute("data-testid", "hide-mouse-cursor-only-review");
        reviewBox.checked = !!config.only_review;
        const reviewText = doc.createElement("span");
        reviewText.textContent = "Only on the Review screen";
        reviewRow.append(reviewBox, reviewText);

        form.append(fsRow, reviewRow);

        const note = doc.createElement("p");
        note.className = "awp-hide-mouse-cursor-note";
        note.textContent = "Move the mouse to show the pointer; browser chrome cannot hide it.";

        const disclaimer = doc.createElement("p");
        disclaimer.className = "awp-hide-mouse-cursor-disclaimer";
        disclaimer.textContent = "Unofficial web port - not affiliated with Anki";

        wrapper.append(form, note, disclaimer);
        container.appendChild(wrapper);

        function onFullscreenChange() {
            config.only_fullscreen = !!fsBox.checked;
            saveConfig(config);
            applyScopeChange(false);
        }
        function onReviewChange() {
            config.only_review = !!reviewBox.checked;
            saveConfig(config);
            applyScopeChange(false);
        }
        fsBox.addEventListener("change", onFullscreenChange);
        reviewBox.addEventListener("change", onReviewChange);

        applyScopeChange(false);

        return function cleanup() {
            try {
                fsBox.removeEventListener("change", onFullscreenChange);
                reviewBox.removeEventListener("change", onReviewChange);
            } catch {
                /* ignore */
            }
            try {
                if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
            } catch {
                /* ignore */
            }
            settingsOpen = false;
            if (!disposed) applyScopeChange(false);
        };
    }

    /* ---------------- Wiring ---------------- */
    if (typeof api.registerSettingsPanel === "function") {
        try {
            api.registerSettingsPanel(renderSettingsPanel);
        } catch {
            /* ignore */
        }
    }
    if (typeof api.registerToolsMenu === "function") {
        try {
            api.registerToolsMenu([
                {
                    id: "settings",
                    label: "Hide Cursor Settings…",
                    testId: "menu-hide-cursor-settings",
                    onSelect: () => {
                        try {
                            if (typeof api.openSettings === "function") api.openSettings();
                        } catch {
                            /* ignore */
                        }
                    },
                },
            ]);
        } catch {
            /* ignore */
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
            /* DOM observation remains as fallback. */
        }
    }

    // Only mouse movement restores the pointer; other mouse events are swallowed globally while hidden.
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
        observer.observe(html, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["class", "data-phase", "data-card-id"],
        });
    } catch {
        /* ignore */
    }

    // Hide immediately on initial scope entry (matches profile open).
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
        settingsOpen = false;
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
