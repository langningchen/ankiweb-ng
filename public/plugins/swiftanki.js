/**
 * SwiftAnki - unofficial browser port (single-file plugin)
 * Unofficial web port, not affiliated with Anki or the original author.
 *
 * Ports the SwiftAnki deck-browser keyboard shortcuts and related hooks (focus on entering the view /
 * focus moved back to the main content, selection sync, native shortcut and Enter handling). Uses only the public plugin API and page DOM; no host edits, no external requests.
 */

export const manifest = {
    name: "SwiftAnki",
    version: "1.2.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on SwiftAnki (1467361433). Not affiliated with Anki or the original authors. Adds keyboard shortcuts to the deck browser: Up/Down (Numpad 8/2, K/J) move between decks, Left/Right (Numpad 4/6, H/L) collapse or expand the current deck, O opens the current deck's options menu (rename, options, export, delete), S/Enter opens the current deck, D returns to the deck list, A adds a note, B browses the current deck, T shows stats for the current deck, and Y syncs. Mirrors the original focus handling and Enter routing, and includes a shortcut help panel with a disable toggle.",
};

const SLUG = "swiftanki";
const STORAGE_KEY = "ankiweb-ng.plugin.swiftanki";
const LOCAL_CLASS = "awp-swiftanki-current";
const DECK_BROWSER_SEL = '[data-testid="deck-browser"]';
const DECK_ROWS_SEL = '[data-testid="deck-browser"] tr.deck-row[data-deck-id]';
const BLOCKING_SEL = ".screen-layer, .ui-dialog-layer, .ui-menu, .ui-window, .sync-status-layer.is-blocking";
const EDITABLE_SEL =
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="combobox"], [role="searchbox"]';
const CONTROL_SEL = 'button, a, input, select, textarea, summary, [role="button"], [role="link"]';
const CHROME_SEL =
    '[data-testid="top-toolbar"], [data-testid="deck-browser-bottom"], [data-testid="app-menubar"], [data-testid="status-bar"], .sync-indicator';
const FOCUS_CONTAINER_SEL = '[data-testid="main-content"], [data-testid="deck-browser"]';
const CURRENT_SEARCH = "deck:current";

const PANEL_BLOCKED_CODES = {
    ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1,
    Numpad8: 1, Numpad2: 1, Numpad4: 1, Numpad6: 1, NumpadEnter: 1,
    KeyK: 1, KeyJ: 1, KeyH: 1, KeyL: 1, KeyO: 1, KeyS: 1, KeyD: 1,
    KeyA: 1, KeyB: 1, KeyT: 1, KeyY: 1, Enter: 1, KeyF: 1, KeyC: 1, Slash: 1, F1: 1,
};

const SHORTCUT_ROWS = [
    { keys: ["↑", "Numpad 8", "K"], label: "Previous deck" },
    { keys: ["↓", "Numpad 2", "J"], label: "Next deck" },
    { keys: ["←", "→", "Numpad 4 / 6", "H / L"], label: "Collapse / expand current deck" },
    { keys: ["O"], label: "Current deck options menu" },
    { keys: ["S", "Enter", "Numpad Enter"], label: "Open current deck" },
    { keys: ["D"], label: "Back to deck list" },
    { keys: ["A"], label: "Add note" },
    { keys: ["B"], label: "Browse current deck" },
    { keys: ["T"], label: "Stats for current deck" },
    { keys: ["Y"], label: "Sync" },
];

const CSS = [
    ".awp-swiftanki-root { position: fixed; right: 16px; bottom: 92px; z-index: 900; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font-family: var(--font-ui, system-ui, -apple-system, 'Segoe UI', sans-serif); font-size: var(--fs-ui, 12px); color: var(--fg, #020202); }",
    ".awp-swiftanki-root.awp-swiftanki-root--top { z-index: 9000; }",
    ".awp-swiftanki-root [hidden] { display: none !important; }",
    ".awp-swiftanki-fab { appearance: none; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: var(--radius-pill, 15px); border: 1px solid var(--border, #c4c4c4); background: var(--canvas-elevated, #ffffff); color: var(--fg, #020202); font: inherit; font-size: 12px; line-height: 1; box-shadow: var(--menu-shadow, 0 1px 2px rgba(0,0,0,0.08), 0 4px 12px rgba(0,0,0,0.1)); cursor: pointer; opacity: 0.92; transition: opacity 120ms ease, border-color 120ms ease; }",
    ".awp-swiftanki-fab:hover { opacity: 1; border-color: var(--border-strong, #858585); }",
    ".awp-swiftanki-fab:focus-visible { outline: 2px solid var(--focus-border, #2f73e5); outline-offset: 2px; }",
    ".awp-swiftanki-fab.is-paused { color: var(--fg-subtle, #737373); }",
    ".awp-swiftanki-fab__icon { font-size: 13px; line-height: 1; }",
    ".awp-swiftanki-panel { width: 360px; max-width: calc(100vw - 32px); max-height: min(75vh, 580px); overflow: auto; box-sizing: border-box; padding: 10px 12px 8px; border-radius: var(--radius-md, 8px); border: 1px solid var(--dialog-border, #9d9d9d); background: var(--dialog-bg, #f0f0f0); color: var(--fg, #020202); box-shadow: var(--menu-shadow, 0 1px 2px rgba(0,0,0,0.08), 0 4px 12px rgba(0,0,0,0.1)); user-select: text; }",
    ".awp-swiftanki-panel:focus { outline: none; }",
    ".awp-swiftanki-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }",
    ".awp-swiftanki-panel__title { font-size: 13px; font-weight: 600; }",
    ".awp-swiftanki-close { appearance: none; border: none; background: transparent; color: var(--fg-subtle, #737373); font-size: 16px; line-height: 1; width: 22px; height: 22px; border-radius: 4px; cursor: pointer; padding: 0; }",
    ".awp-swiftanki-close:hover { background: var(--canvas-dim, rgba(0,0,0,0.045)); color: var(--fg, #020202); }",
    ".awp-swiftanki-close:focus-visible { outline: 2px solid var(--focus-border, #2f73e5); outline-offset: 1px; }",
    ".awp-swiftanki-toggle { display: flex; align-items: center; gap: 6px; padding: 4px 0 8px; border-bottom: 1px solid var(--border-subtle, #e4e4e4); cursor: pointer; }",
    ".awp-swiftanki-toggle input { margin: 0; accent-color: var(--accent, #2f73e5); }",
    ".awp-swiftanki-list { display: flex; flex-direction: column; gap: 4px; padding: 8px 0; }",
    ".awp-swiftanki-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }",
    ".awp-swiftanki-keys { display: flex; flex-wrap: wrap; gap: 4px; flex: 0 0 auto; max-width: 64%; }",
    ".awp-swiftanki-keys kbd { display: inline-block; min-width: 18px; padding: 1px 5px; text-align: center; font-family: inherit; font-size: 11px; color: var(--kbd-fg, #333333); background: var(--kbd-bg, #fafafa); border: 1px solid var(--kbd-border, #c9c9c9); border-bottom-color: var(--kbd-border-bottom, #b0b0b0); border-radius: 3px; box-shadow: var(--kbd-shadow, 0 1px 0 rgba(0,0,0,0.04)); }",
    ".awp-swiftanki-desc { flex: 1 1 auto; text-align: right; white-space: nowrap; }",
    ".awp-swiftanki-note { padding-top: 6px; border-top: 1px solid var(--border-subtle, #e4e4e4); color: var(--fg-subtle, #737373); font-size: 11px; line-height: 1.5; }",
    ".awp-swiftanki-note__title { font-weight: 600; margin-bottom: 2px; }",
    ".awp-swiftanki-notes { margin: 0; padding-left: 15px; }",
    ".awp-swiftanki-notes li { margin: 2px 0; }",
    ".awp-swiftanki-foot { margin-top: 6px; text-align: right; color: var(--fg-faint, #afafaf); font-size: 10px; letter-spacing: 0.02em; }",
    ".deck-row.awp-swiftanki-current > td { background: var(--border-subtle, #e4e4e4); }",
    ".deck-row.awp-swiftanki-current > td:first-child { border-radius: 12px 0 0 12px; }",
    ".deck-row.awp-swiftanki-current > td:last-child { border-radius: 0 12px 12px 0; }",
    ".deck-row.awp-swiftanki-current .deck-row__gear { visibility: visible; }",
    '[data-testid="main-content"]:focus, [data-testid="deck-browser"]:focus { outline: none; }',
].join("\n");

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

function delay(ms) {
    return new Promise(function (resolve) {
        window.setTimeout(resolve, ms);
    });
}

function loadPrefs() {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object" && typeof parsed.enabled === "boolean") {
                return { enabled: parsed.enabled };
            }
        }
    } catch (err) {
        /* Fall back to defaults when storage is unavailable or corrupted */
    }
    return { enabled: true };
}

function savePrefs(enabled) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled: !!enabled }));
    } catch (err) {
        /* Ignore write failures (private mode, quota) */
    }
}

function parseDeckId(row) {
    if (!row || typeof row.getAttribute !== "function") return null;
    const raw = row.getAttribute("data-deck-id");
    if (raw == null || raw === "") return null;
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : null;
}

function getDeckRows() {
    const rows = Array.from(document.querySelectorAll(DECK_ROWS_SEL));
    return rows.filter(function (row) {
        return parseDeckId(row) != null;
    });
}

function mapShortcut(code, key) {
    const c = code || "";
    switch (c) {
        case "ArrowUp":
        case "Numpad8":
        case "KeyK":
            return "up";
        case "ArrowDown":
        case "Numpad2":
        case "KeyJ":
            return "down";
        case "ArrowLeft":
        case "Numpad4":
        case "KeyH":
        case "ArrowRight":
        case "Numpad6":
        case "KeyL":
            return "collapse";
        case "KeyO":
            return "options";
        case "KeyS":
        case "Enter":
        case "NumpadEnter":
            return "open";
        case "KeyD":
            return "decks";
        case "KeyA":
            return "add";
        case "KeyB":
            return "browse";
        case "KeyT":
            return "stats";
        case "KeyY":
            return "sync";
        default:
            break;
    }
    if (c) return null;
    /* Fall back to event.key on very old browsers without KeyboardEvent.code */
    const k = String(key || "").toLowerCase();
    if (k === "arrowup" || k === "k" || key === "8") return "up";
    if (k === "arrowdown" || k === "j" || key === "2") return "down";
    if (k === "arrowleft" || k === "arrowright" || k === "h" || k === "l" || key === "4" || key === "6") return "collapse";
    if (k === "o") return "options";
    if (k === "s" || k === "enter") return "open";
    if (k === "d") return "decks";
    if (k === "a") return "add";
    if (k === "b") return "browse";
    if (k === "t") return "stats";
    if (k === "y") return "sync";
    return null;
}

function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    try {
        return target.closest(EDITABLE_SEL) !== null;
    } catch (err) {
        return false;
    }
}

function isControlTarget(target) {
    if (!(target instanceof Element)) return false;
    try {
        return target.closest(CONTROL_SEL) !== null;
    } catch (err) {
        return false;
    }
}

function isDeckBrowserVisible() {
    return !!document.querySelector(DECK_BROWSER_SEL) && !document.querySelector(".screen-layer");
}

function isDeckBrowserActive() {
    if (!document.querySelector(DECK_BROWSER_SEL)) return false;
    return !document.querySelector(BLOCKING_SEL);
}

function rowFullName(row) {
    if (!row) return "";
    const link = row.querySelector(".deck-row__name") || row.querySelector('[data-testid^="deck-link-"]');
    if (!link) return "";
    const title = link.getAttribute("title");
    if (title && title.trim()) return title.trim();
    return (link.textContent || "").trim();
}

function quoteSearchValue(value) {
    return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function deckQueryFor(row) {
    const name = rowFullName(row);
    return name ? "deck:" + quoteSearchValue(name) : "deck:current";
}

function scrollRangeIntoView(rows, index, range) {
    if (!rows || !rows.length || index < 0 || index >= rows.length) return;
    const start = Math.max(0, index - range);
    const end = Math.min(rows.length - 1, index + range);
    const from = rows[start];
    const to = rows[end];
    const opts = { block: "nearest", behavior: "smooth" };
    try {
        if (from && typeof from.scrollIntoView === "function") from.scrollIntoView(opts);
        if (to && to !== from && typeof to.scrollIntoView === "function") to.scrollIntoView(opts);
        const current = rows[index];
        if (current && typeof current.scrollIntoView === "function") current.scrollIntoView(opts);
    } catch (err) {
        /* Ignore scroll failures */
    }
}

function clickSelector(selector) {
    const node = document.querySelector(selector);
    if (!node) return false;
    try {
        node.click();
        return true;
    } catch (err) {
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* Plugin body                                                         */
/* ------------------------------------------------------------------ */

export default function setup(api) {
    if (!api || typeof api !== "object") {
        return function noop() {};
    }

    const doc = document;
    const win = window;

    /* Remove leftover UI from the same plugin (e.g. after an interrupted hot reload). */
    try {
        doc.querySelectorAll('[data-awp="' + SLUG + '"]').forEach(function (node) {
            node.remove();
        });
    } catch (err) {
        /* ignore */
    }

    const state = {
        enabled: loadPrefs().enabled,
        panelOpen: false,
        panelElevated: false,
        fabVisible: false,
        seenDeckBrowser: false,
        pendingScroll: false,
        lastRowSignature: null,
    };

    let wantId = null;       /* Target deck locked locally (waiting for backend/refresh confirmation) */
    let syncedId = null;     /* Last deck successfully synced to the backend */
    let activeRun = null;    /* Selection sync currently in progress */
    let lastSyncOk = false;
    let refreshAt = 0;
    let healTries = 0;
    let rpcWarned = false;
    let healTimer = 0;
    let scrollTimer = 0;
    let rafId = 0;
    let disposed = false;

    let root = null;
    let fab = null;
    let panel = null;
    let toggleInput = null;
    let observer = null;
    const offs = [];

    let removeStyle = null;
    try {
        removeStyle = api.addGlobalStyle(CSS);
    } catch (err) {
        removeStyle = null;
    }

    function hasCore() {
        try {
            return !!(api && api.anki);
        } catch (err) {
            return false;
        }
    }

    function safeNotify(text, tone) {
        try {
            if (api && typeof api.notify === "function") api.notify(text, tone || "info");
        } catch (err) {
            /* ignore */
        }
    }

    function findRow(id) {
        const rows = getDeckRows();
        for (let i = 0; i < rows.length; i += 1) {
            if (parseDeckId(rows[i]) === id) return rows[i];
        }
        return null;
    }

    /* No RPC needed when the row is already the app's selected deck; otherwise request a change and sync it */
    function ensureSelected(row, id) {
        if (wantId == null && row && row.classList.contains("is-current")) {
            syncedId = id;
            lastSyncOk = true;
            return;
        }
        requestSelect(id);
    }

    async function waitForCurrentRow(id, timeoutMs) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const row = findRow(id);
            if (!row) return false;
            if (row.classList.contains("is-current")) return true;
            await delay(25);
        }
        return false;
    }

    /* Whether the selected deck is confirmed written to the backend/app; decides if deck:current can be used */
    function selectionConfirmed(id) {
        if (lastSyncOk && syncedId === id) return true;
        const rows = getDeckRows();
        for (let i = 0; i < rows.length; i += 1) {
            if (parseDeckId(rows[i]) === id) return rows[i].classList.contains("is-current");
        }
        return false;
    }

    /* Mirrors the original mw.web.setFocus() / focus_did_change: the focus container is the main content area
       (a non-activating container similar to the desktop main webview; falls back to the deck browser container). */
    function getFocusContainer() {
        try {
            return doc.querySelector(FOCUS_CONTAINER_SEL);
        } catch (err) {
            return null;
        }
    }

    function isOwnUiTarget(target) {
        return !!(root && target instanceof Node && root.contains(target));
    }

    function isChromeTarget(target) {
        if (!(target instanceof Element)) return false;
        try {
            return target.closest(CHROME_SEL) !== null;
        } catch (err) {
            return false;
        }
    }

    function focusMainView() {
        const container = getFocusContainer();
        if (!container) return false;
        try {
            if (container.getAttribute("tabindex") !== "-1") container.setAttribute("tabindex", "-1");
            if (doc.activeElement !== container) container.focus({ preventScroll: true });
            return doc.activeElement === container;
        } catch (err) {
            return false;
        }
    }

    function clearHealTimer() {
        if (healTimer) {
            try {
                win.clearTimeout(healTimer);
            } catch (err) {
                /* ignore */
            }
            healTimer = 0;
        }
    }

    function cancelScrollTimer() {
        if (scrollTimer) {
            try {
                win.clearTimeout(scrollTimer);
            } catch (err) {
                /* ignore */
            }
            scrollTimer = 0;
        }
    }

    function scheduleHealCheck(ms) {
        clearHealTimer();
        healTimer = win.setTimeout(function () {
            healTimer = 0;
            if (disposed) return;
            reconcileHighlight();
        }, Math.max(30, ms));
    }

    function clearWant() {
        wantId = null;
        healTries = 0;
        clearHealTimer();
    }

    /* ---------------- Selection sync ---------------- */

    function reconcileHighlight() {
        if (wantId == null) return;
        if (!isDeckBrowserVisible()) {
            clearWant();
            return;
        }
        const rows = getDeckRows();
        if (!rows.length) {
            clearWant();
            return;
        }
        let target = null;
        for (let i = 0; i < rows.length; i += 1) {
            if (parseDeckId(rows[i]) === wantId) {
                target = rows[i];
                break;
            }
        }
        if (!target) {
            clearWant();
            return;
        }
        if (target.classList.contains("is-current")) {
            /* App state has caught up with the target deck */
            for (let i = 0; i < rows.length; i += 1) {
                if (rows[i].classList.contains(LOCAL_CLASS)) rows[i].classList.remove(LOCAL_CLASS);
            }
            clearWant();
            return;
        }
        /* Optimistic highlight: remove is-current from the old row and mark the target row with the local class */
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            if (row === target) continue;
            if (row.classList.contains("is-current")) row.classList.remove("is-current");
            if (row.classList.contains(LOCAL_CLASS)) row.classList.remove(LOCAL_CLASS);
        }
        if (!target.classList.contains(LOCAL_CLASS)) target.classList.add(LOCAL_CLASS);

        /* RPC succeeded but app state has not caught up yet: issue one extra refresh (at most twice) */
        if (syncedId === wantId && lastSyncOk && !activeRun && healTries < 2) {
            const wait = 300 - (Date.now() - refreshAt);
            if (wait > 0) {
                scheduleHealCheck(wait + 40);
            } else {
                healTries += 1;
                refreshAt = Date.now();
                try {
                    api.refresh();
                } catch (err) {
                    /* ignore */
                }
                scheduleHealCheck(450);
            }
        }
    }

    async function runSelectionLoop() {
        while (wantId != null && syncedId !== wantId) {
            if (disposed) break;
            const target = wantId;
            if (hasCore()) {
                try {
                    await api.rpc("DecksService", "SetCurrentDeck", { did: target });
                    syncedId = target;
                    lastSyncOk = true;
                    rpcWarned = false;
                } catch (err) {
                    lastSyncOk = false;
                    if (!rpcWarned) {
                        rpcWarned = true;
                        safeNotify("SwiftAnki: failed to sync the current deck; only the local highlight was kept.", "error");
                    }
                    break;
                }
            } else {
                /* No real core (demo/mock): use the app's own Shift+click deck selection path */
                const row = findRow(target);
                const link = row ? row.querySelector(".deck-row__name") : null;
                if (!link) {
                    syncedId = target;
                    lastSyncOk = false;
                    break;
                }
                try {
                    link.dispatchEvent(
                        new win.MouseEvent("click", {
                            bubbles: true,
                            cancelable: true,
                            shiftKey: true,
                            view: win,
                        })
                    );
                } catch (err) {
                    syncedId = target;
                    lastSyncOk = false;
                    break;
                }
                syncedId = target;
                lastSyncOk = false;
                await waitForCurrentRow(target, 600);
            }
        }
        if (wantId != null && syncedId === wantId && lastSyncOk && hasCore()) {
            refreshAt = Date.now();
            try {
                api.refresh();
            } catch (err) {
                /* ignore */
            }
        }
        if (wantId != null) scheduleHealCheck(360);
    }

    function requestSelect(id) {
        wantId = id;
        healTries = 0;
        clearHealTimer();
        if (activeRun) return;
        const run = runSelectionLoop();
        activeRun = run.then(
            function () {
                activeRun = null;
            },
            function () {
                activeRun = null;
            }
        );
    }

    async function flushSelection(limitMs) {
        const budget = typeof limitMs === "number" ? limitMs : 1500;
        const start = Date.now();
        while (activeRun && Date.now() - start < budget) {
            await Promise.race([activeRun, delay(100)]);
        }
    }

    function selectRow(rows, row) {
        const id = parseDeckId(row);
        if (id == null) return null;
        if (row.classList.contains("is-current")) {
            syncedId = id;
            lastSyncOk = true;
        }
        wantId = id;
        healTries = 0;
        clearHealTimer();
        reconcileHighlight();
        if (wantId != null) requestSelect(id);
        return id;
    }

    function getCurrentRow(rows) {
        if (!rows || !rows.length) return null;
        let row = null;
        if (wantId != null) {
            for (let i = 0; i < rows.length; i += 1) {
                if (parseDeckId(rows[i]) === wantId) {
                    row = rows[i];
                    break;
                }
            }
        }
        if (!row) {
            for (let i = 0; i < rows.length; i += 1) {
                if (rows[i].classList.contains("is-current")) {
                    row = rows[i];
                    break;
                }
            }
        }
        if (!row) {
            for (let i = 0; i < rows.length; i += 1) {
                if (rows[i].classList.contains(LOCAL_CLASS)) {
                    row = rows[i];
                    break;
                }
            }
        }
        if (!row) {
            /* Same as the original: default to the first row when no row is selected */
            row = rows[0];
            selectRow(rows, row);
        }
        return row;
    }

    /* ---------------- Shortcut actions ---------------- */

    function moveSelection(direction) {
        const rows = getDeckRows();
        if (!rows.length) return false;
        const current = getCurrentRow(rows);
        if (!current) return false;
        const index = rows.indexOf(current);
        if (index < 0) return false;
        const nextIndex = index + (direction === "up" ? -1 : 1);
        if (nextIndex < 0 || nextIndex >= rows.length) {
            try {
                win.scrollBy({ top: direction === "up" ? -20 : 20, behavior: "smooth" });
            } catch (err) {
                /* ignore */
            }
            return true;
        }
        const next = rows[nextIndex];
        selectRow(rows, next);
        scrollRangeIntoView(rows, nextIndex, 3);
        return true;
    }

    function toggleCollapseCurrent() {
        const rows = getDeckRows();
        if (!rows.length) return false;
        const current = getCurrentRow(rows);
        if (!current) return false;
        const id = parseDeckId(current);
        if (id != null) ensureSelected(current, id);
        const btn = current.querySelector("button.deck-row__collapse");
        if (btn) {
            try {
                btn.click();
                /* The original re-scrolls the current deck (+/-3 rows) into view after the deck browser re-renders */
                scheduleScrollToCurrent();
            } catch (err) {
                /* ignore */
            }
        }
        return true;
    }

    async function prepareCurrent() {
        const rows = getDeckRows();
        if (!rows.length) return null;
        const current = getCurrentRow(rows);
        if (!current) return null;
        const id = parseDeckId(current);
        if (id == null) return null;
        ensureSelected(current, id);
        await flushSelection(1500);
        const freshRows = getDeckRows();
        let row = null;
        for (let i = 0; i < freshRows.length; i += 1) {
            if (parseDeckId(freshRows[i]) === id) {
                row = freshRows[i];
                break;
            }
        }
        if (!row) {
            if (!current.isConnected) return null;
            row = current;
        }
        return { id: id, row: row };
    }

    async function openCurrentDeck() {
        const cur = await prepareCurrent();
        if (!cur) return;
        const link = cur.row.querySelector(".deck-row__name") || cur.row.querySelector('[data-testid^="deck-link-"]');
        if (link) {
            try {
                link.click();
                return;
            } catch (err) {
                /* fallthrough */
            }
        }
        safeNotify("SwiftAnki: no open action found for the current deck.", "error");
    }

    /* Mirrors KeyO in the original: select the current deck, then trigger the current row's options (gear) entry.
       The original's options link opens the deck options menu; the web app's same entry offers Rename / Options /
       Export / Delete. The menu supports arrow keys and Enter, and shortcuts pause while it is open. */
    function openCurrentOptions() {
        const rows = getDeckRows();
        if (!rows.length) return;
        const current = getCurrentRow(rows);
        if (!current) return;
        const id = parseDeckId(current);
        if (id == null) return;
        ensureSelected(current, id);
        const gear = current.querySelector(".deck-row__gear");
        if (gear) {
            try {
                gear.click();
                return;
            } catch (err) {
                /* fallthrough: degrade to opening deck options directly */
            }
        }
        try {
            api.openWindow("deckOptions", { deckId: id });
            return;
        } catch (err) {
            /* fallthrough */
        }
        safeNotify("SwiftAnki: could not open the current deck options.", "error");
    }

    async function openAdd() {
        const cur = await prepareCurrent();
        if (!cur) return;
        try {
            api.openWindow("add", { deckId: cur.id });
            return;
        } catch (err) {
            /* fallthrough */
        }
        if (!clickSelector('[data-testid="toolbar-add"]')) {
            safeNotify("SwiftAnki: could not open the Add window.", "error");
        }
    }

    async function openBrowse() {
        const cur = await prepareCurrent();
        if (!cur) return;
        /* Desktop mw.onBrowse() filters by deck:current by default; fall back to a deck-name query when sync is unconfirmed */
        const query = selectionConfirmed(cur.id) ? CURRENT_SEARCH : deckQueryFor(cur.row);
        try {
            api.openWindow("browse", { initialSearch: query });
            return;
        } catch (err) {
            /* fallthrough */
        }
        if (!clickSelector('[data-testid="toolbar-browse"]')) {
            safeNotify("SwiftAnki: could not open the Browse window.", "error");
        }
    }

    async function openStats() {
        const cur = await prepareCurrent();
        if (!cur) return;
        /* Desktop mw.onStats() opens the Deck scope for the currently selected deck; fall back to a deck-name query when sync is unconfirmed */
        const query = selectionConfirmed(cur.id) ? CURRENT_SEARCH : deckQueryFor(cur.row);
        try {
            api.openWindow("stats", { search: query });
            return;
        } catch (err) {
            /* fallthrough */
        }
        if (!clickSelector('[data-testid="toolbar-stats"]')) {
            safeNotify("SwiftAnki: could not open the Stats window.", "error");
        }
    }

    async function syncNow() {
        const cur = await prepareCurrent();
        if (!cur) return;
        const btn = doc.querySelector('[data-testid="toolbar-sync"]');
        if (!btn) {
            safeNotify("SwiftAnki: sync button not found.", "error");
            return;
        }
        try {
            btn.click();
        } catch (err) {
            /* ignore */
        }
    }

    async function showDecks() {
        const rows = getDeckRows();
        if (rows.length) {
            const current = getCurrentRow(rows);
            const id = current ? parseDeckId(current) : null;
            if (id != null && current) {
                ensureSelected(current, id);
                await flushSelection(800);
            }
        }
        let opened = clickSelector('[data-testid="toolbar-decks"]');
        if (!opened) {
            try {
                const ui = win.__ankiUi;
                if (ui && typeof ui.navigate === "function") {
                    ui.navigate("decks");
                    opened = true;
                }
            } catch (err) {
                /* ignore */
            }
        }
        /* Mirrors the original: scroll the current row into view again after returning to the deck browser */
        if (opened && isDeckBrowserVisible()) scheduleScrollToCurrent();
    }

    /* ---------------- Panel and button ---------------- */

    function updateFab() {
        if (!fab) return;
        fab.classList.toggle("is-paused", !state.enabled);
        fab.title = state.enabled
            ? "SwiftAnki shortcut help (unofficial web port)"
            : "SwiftAnki shortcuts paused (click to view or re-enable)";
        if (toggleInput) toggleInput.checked = state.enabled;
    }

    function setPanel(open, restoreFocus) {
        state.panelOpen = !!open;
        if (panel) panel.hidden = !state.panelOpen;
        if (fab) fab.setAttribute("aria-expanded", state.panelOpen ? "true" : "false");
        if (root) root.classList.toggle("awp-swiftanki-root--top", state.panelOpen && state.panelElevated);
        if (state.panelOpen) {
            if (panel) {
                try {
                    panel.focus({ preventScroll: true });
                } catch (err) {
                    try {
                        panel.focus();
                    } catch (e) {
                        /* ignore */
                    }
                }
            }
        } else {
            state.panelElevated = false;
            if (restoreFocus && fab) {
                try {
                    fab.focus({ preventScroll: true });
                } catch (err) {
                    /* ignore */
                }
            }
        }
    }

    function closePanel(restoreFocus) {
        if (state.panelOpen) setPanel(false, restoreFocus);
    }

    function togglePanel() {
        if (!state.fabVisible) return;
        setPanel(!state.panelOpen, false);
    }

    /* Opened from the host Add-ons dialog settings button: show the panel even when the FAB
       is hidden and raise it above modal layers so it stays reachable. */
    function openSettingsPanel() {
        state.panelElevated = true;
        setPanel(true, false);
    }

    function buildUi() {
        root = doc.createElement("div");
        root.className = "awp-swiftanki-root";
        root.setAttribute("data-awp", SLUG);

        fab = doc.createElement("button");
        fab.type = "button";
        fab.className = "awp-swiftanki-fab";
        fab.setAttribute("data-awp-fab", SLUG);
        fab.setAttribute("aria-expanded", "false");
        fab.setAttribute("aria-controls", "awp-swiftanki-panel");
        fab.hidden = true;
        const fabIcon = doc.createElement("span");
        fabIcon.className = "awp-swiftanki-fab__icon";
        fabIcon.setAttribute("aria-hidden", "true");
        fabIcon.textContent = "⌨";
        const fabText = doc.createElement("span");
        fabText.textContent = "Shortcuts";
        fab.appendChild(fabIcon);
        fab.appendChild(fabText);
        fab.addEventListener("click", function (e) {
            e.preventDefault();
            togglePanel();
        });

        panel = doc.createElement("div");
        panel.className = "awp-swiftanki-panel";
        panel.id = "awp-swiftanki-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "SwiftAnki shortcut help (unofficial web port)");
        panel.setAttribute("tabindex", "-1");
        panel.hidden = true;

        const head = doc.createElement("div");
        head.className = "awp-swiftanki-panel__head";
        const title = doc.createElement("span");
        title.className = "awp-swiftanki-panel__title";
        title.textContent = "SwiftAnki shortcuts";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "awp-swiftanki-close";
        closeBtn.setAttribute("aria-label", "Close shortcut help");
        closeBtn.textContent = "×";
        closeBtn.addEventListener("click", function () {
            closePanel(true);
        });
        head.appendChild(title);
        head.appendChild(closeBtn);

        const toggleLabel = doc.createElement("label");
        toggleLabel.className = "awp-swiftanki-toggle";
        toggleInput = doc.createElement("input");
        toggleInput.type = "checkbox";
        toggleInput.className = "awp-swiftanki-toggle__input";
        toggleInput.checked = state.enabled;
        toggleInput.addEventListener("change", function () {
            state.enabled = !!toggleInput.checked;
            savePrefs(state.enabled);
            updateFab();
        });
        const toggleText = doc.createElement("span");
        toggleText.textContent = "Enable deck browser shortcuts";
        toggleLabel.appendChild(toggleInput);
        toggleLabel.appendChild(toggleText);

        const list = doc.createElement("div");
        list.className = "awp-swiftanki-list";
        SHORTCUT_ROWS.forEach(function (item) {
            const rowEl = doc.createElement("div");
            rowEl.className = "awp-swiftanki-row";
            const keysEl = doc.createElement("span");
            keysEl.className = "awp-swiftanki-keys";
            item.keys.forEach(function (k) {
                const kbd = doc.createElement("kbd");
                kbd.textContent = k;
                keysEl.appendChild(kbd);
            });
            const descEl = doc.createElement("span");
            descEl.className = "awp-swiftanki-desc";
            descEl.textContent = item.label;
            rowEl.appendChild(keysEl);
            rowEl.appendChild(descEl);
            list.appendChild(rowEl);
        });

        const note = doc.createElement("div");
        note.className = "awp-swiftanki-note";
        const noteTitle = doc.createElement("div");
        noteTitle.className = "awp-swiftanki-note__title";
        noteTitle.textContent = "Notes and limitations";
        note.appendChild(noteTitle);
        const notes = doc.createElement("ul");
        notes.className = "awp-swiftanki-notes";
        [
            "Only active in the deck browser; ignored while focus is in an input or editable area, while a menu/dialog/other window is open, with Ctrl/Alt/Meta/Shift held, or during IME composition.",
            "Moving the selection syncs the current deck (SetCurrentDeck). The original disables the desktop native A/S/D/T/B/Y shortcuts once the selected row changes; the web port captures these keys directly in the deck browser and syncs the current deck before acting, which is equivalent.",
            "O opens the same deck options menu as the original (Rename / Options / Export / Delete), navigable with arrow keys and Enter; if the menu is unavailable it falls back to opening deck options directly.",
            "Browse (B) and Stats (T) open for the current deck (deck:current), matching the original mw.onBrowse()/mw.onStats(); Add (A) preselects the current deck; if syncing the deck fails they fall back to a deck-name query.",
            "The original moves focus back to the main view when entering the deck browser and when focus lands on the toolbar/bottom bar (mw.web.setFocus()/focus_did_change); the web port focuses the main content area (a non-activating container) and moves focus back there when it lands on the toolbar/bottom bar/menu bar. Inside the deck browser, Enter/S and other shortcuts are handled by the plugin with preventDefault, so focused links/buttons are not activated natively; inputs/editable areas, menus, dialogs and other windows remain ignored as in the original.",
            "Scroll range matches the original (current row +/-3 rows, smooth scrolling), clamped at the edges to avoid the original negative-index bug; without a real core (mock) the app's Shift+click selection path is used; on sync failure only the local highlight remains.",
            "Disabling restores the app's original behavior (A/B/D/T/Y etc. still work; O/S/Enter are no longer intercepted).",
        ].forEach(function (text) {
            const li = doc.createElement("li");
            li.textContent = text;
            notes.appendChild(li);
        });
        note.appendChild(notes);

        const foot = doc.createElement("div");
        foot.className = "awp-swiftanki-foot";
        foot.textContent = "Unofficial web port - not affiliated with Anki";

        panel.appendChild(head);
        panel.appendChild(toggleLabel);
        panel.appendChild(list);
        panel.appendChild(note);
        panel.appendChild(foot);

        root.appendChild(fab);
        root.appendChild(panel);
        if (doc.body) doc.body.appendChild(root);
        updateFab();
    }

    /* ---------------- View observation ---------------- */

    function cancelScrollForLeave() {
        cancelScrollTimer();
        state.pendingScroll = false;
    }

    function scheduleScrollToCurrent() {
        cancelScrollTimer();
        scrollTimer = win.setTimeout(function () {
            scrollTimer = 0;
            if (disposed || !isDeckBrowserVisible()) return;
            const rows = getDeckRows();
            if (!rows.length) return;
            let current = null;
            if (wantId != null) {
                for (let i = 0; i < rows.length; i += 1) {
                    if (parseDeckId(rows[i]) === wantId) {
                        current = rows[i];
                        break;
                    }
                }
            }
            if (!current) {
                for (let i = 0; i < rows.length; i += 1) {
                    if (rows[i].classList.contains("is-current")) {
                        current = rows[i];
                        break;
                    }
                }
            }
            if (!current) {
                for (let i = 0; i < rows.length; i += 1) {
                    if (rows[i].classList.contains(LOCAL_CLASS)) {
                        current = rows[i];
                        break;
                    }
                }
            }
            if (!current) return;
            const index = rows.indexOf(current);
            if (index >= 0) scrollRangeIntoView(rows, index, 3);
        }, 500);
    }

    function reconcile() {
        if (disposed) return;
        const visible = isDeckBrowserVisible();
        if (state.fabVisible !== visible) {
            state.fabVisible = visible;
            if (fab) fab.hidden = !visible;
            if (!visible) {
                closePanel(false);
                if (panel) panel.hidden = true;
            }
        }
        if (!visible) {
            if (wantId != null) clearWant();
            state.lastRowSignature = null;
            if (state.seenDeckBrowser) {
                state.seenDeckBrowser = false;
                cancelScrollForLeave();
            }
            return;
        }
        if (!state.seenDeckBrowser) {
            state.seenDeckBrowser = true;
            state.pendingScroll = true;
            /* Mirrors the original state_did_change: entering deckBrowser calls mw.web.setFocus() */
            if (state.enabled && isDeckBrowserActive()) focusMainView();
        }
        const rowsNow = getDeckRows();
        const signature = rowsNow
            .map(function (row) {
                return String(parseDeckId(row));
            })
            .join(",");
        if (state.pendingScroll) {
            if (rowsNow.length) {
                state.pendingScroll = false;
                scheduleScrollToCurrent();
            }
        } else if (state.lastRowSignature !== null && signature !== state.lastRowSignature && rowsNow.length) {
            /* The original re-injects the script on every deck browser re-render and scrolls the current deck +/-3 rows after 500ms */
            scheduleScrollToCurrent();
        }
        state.lastRowSignature = signature;
        reconcileHighlight();
    }

    function scheduleReconcile() {
        if (disposed || rafId) return;
        try {
            rafId = win.requestAnimationFrame(function () {
                rafId = 0;
                if (disposed) return;
                reconcile();
            });
        } catch (err) {
            rafId = 0;
            win.setTimeout(function () {
                reconcile();
            }, 16);
        }
    }

    /* ---------------- Event handlers ---------------- */

    function onPointerDown(e) {
        if (disposed) return;
        const target = e.target;
        if (state.panelOpen && root && !(target instanceof Node && root.contains(target))) {
            closePanel(false);
        }
        if (target instanceof Element && target.closest('[data-testid="deck-browser"] tr.deck-row')) {
            /* User clicked a deck row directly: trust the app's own selection */
            if (wantId != null) clearWant();
            const rows = getDeckRows();
            let hasCurrent = false;
            for (let i = 0; i < rows.length; i += 1) {
                if (rows[i].classList.contains("is-current")) {
                    hasCurrent = true;
                    break;
                }
            }
            if (hasCurrent) {
                for (let i = 0; i < rows.length; i += 1) {
                    if (rows[i].classList.contains(LOCAL_CLASS)) rows[i].classList.remove(LOCAL_CLASS);
                }
            }
        }
    }

    function onFocusIn(e) {
        if (disposed || !state.enabled) return;
        if (state.panelOpen) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (isOwnUiTarget(target) || isEditableTarget(target)) return;
        if (!isDeckBrowserActive()) return;
        if (!isChromeTarget(target)) return;
        /* Mirrors the original focus_did_change: when focus lands on the toolbar/bottom bar (including the menu
           bar/status bar on the web), move it back to the main view so shortcuts such as Enter are not swallowed by those controls */
        focusMainView();
    }

    function onKeyDown(e) {
        if (disposed) return;
        const code = e.code || "";
        const key = e.key || "";
        const isEscape = code === "Escape" || key === "Escape";

        if (state.panelOpen) {
            if (isEscape) {
                e.preventDefault();
                e.stopImmediatePropagation();
                closePanel(true);
                return;
            }
            if (isEditableTarget(e.target)) return;
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const isActivation =
                key === " " || key === "Spacebar" || key === "Enter" || code === "Enter" || code === "NumpadEnter" || code === "Space";
            if (isActivation && isControlTarget(e.target)) return;
            if (PANEL_BLOCKED_CODES[code] || (!code && key === "Enter")) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
            return;
        }

        if (!state.enabled) return;
        if (e.defaultPrevented) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (isEditableTarget(e.target)) return;
        if (!isDeckBrowserActive()) return;

        const action = mapShortcut(code, key);
        if (!action) return;

        const isEnter = code === "Enter" || code === "NumpadEnter" || (!code && key === "Enter");
        /* The original always handles Enter/S from the plugin inside the deck browser (uniform preventDefault, no native
           activation of a focused link/button); only this plugin's own overlay buttons (e.g. the help button) keep native activation so the help panel can be opened from the keyboard */
        if (action === "open" && isEnter && isOwnUiTarget(e.target)) return;

        if (action !== "decks" && getDeckRows().length === 0) return;
        if (action === "sync") {
            const btn = doc.querySelector('[data-testid="toolbar-sync"]');
            if (!btn || btn.getAttribute("data-sync-status") === "syncing") return;
        }

        const repeating = e.repeat;
        e.preventDefault();
        e.stopImmediatePropagation();

        if (repeating && action !== "up" && action !== "down" && action !== "collapse") return;

        switch (action) {
            case "up":
                moveSelection("up");
                break;
            case "down":
                moveSelection("down");
                break;
            case "collapse":
                toggleCollapseCurrent();
                break;
            case "options":
                openCurrentOptions();
                break;
            case "open":
                void openCurrentDeck();
                break;
            case "decks":
                void showDecks();
                break;
            case "add":
                void openAdd();
                break;
            case "browse":
                void openBrowse();
                break;
            case "stats":
                void openStats();
                break;
            case "sync":
                void syncNow();
                break;
            default:
                break;
        }
    }

    /* ---------------- Init and cleanup ---------------- */

    buildUi();

    if (typeof api.registerSettingsOpener === "function") {
        try {
            offs.push(
                api.registerSettingsOpener(function () {
                    openSettingsPanel();
                })
            );
        } catch (err) {
            /* Older or limited host: the settings opener is optional. */
        }
    }

    try {
        win.addEventListener("keydown", onKeyDown, true);
        doc.addEventListener("pointerdown", onPointerDown, true);
        doc.addEventListener("mousedown", onPointerDown, true);
        doc.addEventListener("focusin", onFocusIn, true);
    } catch (err) {
        /* ignore */
    }

    try {
        if (typeof api.on === "function") {
            offs.push(api.on("main:ready", scheduleReconcile));
            offs.push(api.on("screen:opened", scheduleReconcile));
        }
    } catch (err) {
        /* ignore */
    }

    try {
        observer = new MutationObserver(function () {
            scheduleReconcile();
        });
        if (doc.body) {
            observer.observe(doc.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["class", "hidden", "data-view", "data-has-screen"],
            });
        }
    } catch (err) {
        observer = null;
    }

    reconcile();
    scheduleReconcile();

    function dispose() {
        if (disposed) return;
        disposed = true;
        try {
            win.removeEventListener("keydown", onKeyDown, true);
        } catch (err) {
            /* ignore */
        }
        try {
            doc.removeEventListener("pointerdown", onPointerDown, true);
        } catch (err) {
            /* ignore */
        }
        try {
            doc.removeEventListener("mousedown", onPointerDown, true);
        } catch (err) {
            /* ignore */
        }
        try {
            doc.removeEventListener("focusin", onFocusIn, true);
        } catch (err) {
            /* ignore */
        }
        if (observer) {
            try {
                observer.disconnect();
            } catch (err) {
                /* ignore */
            }
            observer = null;
        }
        if (rafId) {
            try {
                win.cancelAnimationFrame(rafId);
            } catch (err) {
                /* ignore */
            }
            rafId = 0;
        }
        clearHealTimer();
        cancelScrollTimer();
        wantId = null;
        syncedId = null;
        activeRun = null;
        for (let i = 0; i < offs.length; i += 1) {
            try {
                if (typeof offs[i] === "function") offs[i]();
            } catch (err) {
                /* ignore */
            }
        }
        offs.length = 0;
        if (root && root.parentNode) {
            try {
                root.parentNode.removeChild(root);
            } catch (err) {
                /* ignore */
            }
        }
        root = null;
        fab = null;
        panel = null;
        toggleInput = null;
        try {
            if (typeof removeStyle === "function") removeStyle();
        } catch (err) {
            /* ignore */
        }
        removeStyle = null;
    }

    return dispose;
}
