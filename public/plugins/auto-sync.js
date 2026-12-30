/**
 * Auto Sync — unofficial web port
 *
 * Unofficial web port. Not affiliated with Anki or the original authors.
 * Original desktop add-on: Auto Sync (add-on id 501542723).
 *
 * Mirrors the original desktop add-on:
 *   - Options: Sync after (minutes, default 1), When the program is idle, sync every (minutes, default 10),
 *     Strictly avoid interruptions (recommended) (default on), Show log ..., Close;
 *   - Behaviour: 0.2-minute countdown check -> sync timer (0.9 / 9.9 minutes, original half-countdown offset) ->
 *     connectivity check (navigator.onLine replaces the original raw TCP probe) -> prefer window.__ankiUi.syncNow()
 *     (works even when the main window is covered by a screen-layer); fall back to clicking the toolbar sync button
 *     only when the host lacks that hook; Pause conditions: Sync in progress, dialogs/child windows open, main window
 *     has focus, main window not on deckBrowser/overview (e.g. reviewing); keyboard/mouse activity stops the timer;
 *   - Log: original-style lines (Loaded config / Waiting / Started sync timer / Can't start sync timer /
 *     User activity / Syncing / Sync initiated / Sync completed ...) in an independent draggable non-modal
 *     "Auto Sync Log" window (keeps the latest 100000 lines; the original keeps them in memory unbounded);
 *   - Background: Web Worker wake timer + immediate catch-up on visibilitychange/focus/online;
 *   - Entry points: top-right status badge + injected Tools menu item "Auto Sync Options ...";
 *   - Settings are stored in localStorage: ankiweb-ng.plugin.auto-sync (mirrored by the host for media sync).
 */

export const manifest = {
    name: "Auto Sync",
    version: "3.0.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Auto Sync (501542723). Not affiliated with Anki or the original authors. Auto-syncs the collection on the original add-on's schedule: waits Sync after minutes after the last interaction, syncs every idle interval in the background, and Strictly avoid interruptions avoids syncing while reviewing, with windows open, or while the main window has focus. Triggers sync through the host window.__ankiUi.syncNow() hook (falls back to clicking the toolbar sync button) and provides Auto Sync Options, a draggable non-modal Auto Sync Log window, a Tools menu entry, and a status badge.",
};

export default function setup(ankiApi) {
    if (typeof document === "undefined" || !document.body) return () => {};
    const api = ankiApi && typeof ankiApi === "object" ? ankiApi : {};
    const SLUG = "auto-sync";
    const STORAGE_KEY = "ankiweb-ng.plugin.auto-sync";
    const SYNC_ACCOUNT_PREFIX = "ankiweb-ng.sync.";
    const DISCLAIMER = "Unofficial web port - not affiliated with Anki";
    const TICK_MS = 250;
    const COUNTDOWN_TO_SYNC_TIMER_MS = 0.2 * 60 * 1000;
    const COUNTDOWN_OFFSET_MS = Math.round(COUNTDOWN_TO_SYNC_TIMER_MS / 2);
    const MAX_LOG_LINES = 100000;
    const CONFIG_VERSION = 1;
    const NL = String.fromCharCode(10);
    const FOCUSABLE_SELECTOR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const SCREEN_NAMES = { add: "AddCards", browse: "Browser", stats: "Stats", deckOptions: "DeckOptions" };
    const DEFAULTS = {
        syncTimeout: 1,
        idleSyncTimeout: 10,
        strictlyAvoidInterruptions: true,
        configVersion: CONFIG_VERSION,
        enabled: true,
        idleThresholdSec: 0,
        notifyOnFailure: true,
    };
    const ACTIVITY_EVENTS = ["pointerdown", "mousemove", "keydown", "wheel", "touchstart"];

    const doc = document;
    let disposed = false;
    let config = loadConfig();
    let phase = "countdown";
    let countdownEndsAt = 0;
    let timerEndsAt = 0;
    let timerTimeoutMs = 0;
    let activityTracking = false;
    let syncInProgress = false;
    let activitySinceSync = true;
    let syncStartedAt = 0;
    let syncStartedSeen = false;
    let lastObservedSyncingAt = 0;
    let lastResult = null;
    let failureNotified = false;
    let loginRequired = false;
    let settingsOpen = false;
    let logOpen = false;
    let lastUserActivityAt = Date.now();
    let lastBadgeSignature = "";
    let lastStatusSignature = "";
    let lastFocusedBeforeDialog = null;
    let loginCache = { value: "unknown", at: 0 };
    let tickTimer = 0;
    let timerWorker = null;
    let timerWorkerUrl = null;
    let renderedLogCount = 0;
    let logPosition = null;
    let logDrag = null;
    let logEl = null;
    let root = null;
    let badge = null;
    let badgeMeta = null;
    let badgeSub = null;
    let dialogLayer = null;
    let dialogPanel = null;
    let logLayer = null;
    let logPanel = null;
    let formEls = null;
    let suffixEls = null;
    let statusEls = null;
    let offHandlers = [];
    let listeners = [];
    let removeStyle = null;
    let menuObserver = null;
    const logLines = [];
    const throttleMap = new Map();

    /* ---------- Config (localStorage: ankiweb-ng.plugin.auto-sync) ---------- */

    function clampInt(value, fallback, min, max) {
        const num = typeof value === "number" ? value : Number(value);
        if (!Number.isFinite(num)) return fallback;
        return Math.round(Math.min(max, Math.max(min, num)));
    }

    function loadConfig() {
        const base = Object.assign({}, DEFAULTS);
        let raw = null;
        try {
            raw = localStorage.getItem(STORAGE_KEY);
        } catch (err) {
            return base;
        }
        if (!raw) return base;
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
            const bool = (v, d) => (typeof v === "boolean" ? v : d);
            const syncRaw = typeof parsed.syncTimeout === "number" ? parsed.syncTimeout : parsed.syncIntervalMin;
            const idleRaw = typeof parsed.idleSyncTimeout === "number" ? parsed.idleSyncTimeout : parsed.idleIntervalMin;
            return {
                syncTimeout: clampInt(syncRaw, base.syncTimeout, 1, 99),
                idleSyncTimeout: clampInt(idleRaw, base.idleSyncTimeout, 1, 99),
                strictlyAvoidInterruptions: bool(parsed.strictlyAvoidInterruptions, base.strictlyAvoidInterruptions),
                configVersion: CONFIG_VERSION,
                enabled: bool(parsed.enabled, base.enabled),
                idleThresholdSec: clampInt(parsed.idleThresholdSec, base.idleThresholdSec, 0, 3600),
                notifyOnFailure: bool(parsed.notifyOnFailure, base.notifyOnFailure),
            };
        } catch (err) {
            return base;
        }
    }

    function saveConfig() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
            return true;
        } catch (err) {
            logEvery("save-failed", 60000, "Saving settings failed (browser storage unavailable)");
            return false;
        }
    }

    /* ---------- Helpers ---------- */

    function pad2(n) {
        return (n < 10 ? "0" : "") + n;
    }

    function formatClock(ts) {
        const d = new Date(ts);
        return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
    }

    function formatCountdown(ms) {
        const total = Math.max(0, Math.ceil(ms / 1000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        if (h > 0) return h + ":" + pad2(m) + ":" + pad2(s);
        return pad2(m) + ":" + pad2(s);
    }

    function syncTimeoutMs() {
        return Math.max(0, Math.round(config.syncTimeout * 60000) - COUNTDOWN_OFFSET_MS);
    }

    function idleTimeoutMs() {
        return Math.max(0, Math.round(config.idleSyncTimeout * 60000) - COUNTDOWN_OFFSET_MS);
    }

    function formatTimeoutMinutes(ms) {
        return String(ms / 60000);
    }

    function onOff(v) {
        return v ? "on" : "off";
    }

    function truncate(text, max) {
        const str = String(text == null ? "" : text);
        return str.length > max ? str.slice(0, max - 1) + "…" : str;
    }

    function describeLoadedConfig() {
        return (
            "Loaded config. New sync / idle sync timeout: " +
            formatTimeoutMinutes(syncTimeoutMs()) + " minutes, " +
            formatTimeoutMinutes(idleTimeoutMs()) + " minutes. Strictly avoid interruptions: " +
            onOff(config.strictlyAvoidInterruptions)
        );
    }

    /* ---------- Log (original-style text, shown in the draggable Auto Sync Log window) ---------- */

    function renderLog() {
        if (!logEl || !logOpen) return;
        logEl.textContent = logLines.join(NL);
        renderedLogCount = logLines.length;
        logEl.scrollTop = logEl.scrollHeight;
    }

    function appendLog(text) {
        logEl.appendChild(doc.createTextNode((logLines.length > 1 ? NL : "") + text));
        logEl.scrollTop = logEl.scrollHeight;
    }

    function log(message) {
        if (disposed) return;
        const entry = "[" + formatClock(Date.now()) + "] " + message;
        logLines.push(entry);
        if (logLines.length > MAX_LOG_LINES) {
            logLines.splice(0, logLines.length - MAX_LOG_LINES);
            renderedLogCount = -1;
        }
        if (!logOpen || !logEl) return;
        if (renderedLogCount === logLines.length - 1) {
            appendLog(entry);
            renderedLogCount = logLines.length;
        } else {
            renderLog();
        }
    }

    function logEvery(key, intervalMs, message) {
        const now = Date.now();
        const last = throttleMap.get(key) || 0;
        if (now - last < intervalMs) return;
        throttleMap.set(key, now);
        log(message);
    }

    /* ---------- Login state (read-only host sync account storage; resumes auto sync after login) ---------- */

    function getProfileIdSafe() {
        try {
            if (typeof api.getProfileId === "function") {
                const pid = api.getProfileId();
                if (typeof pid === "string" && pid) return pid;
            }
        } catch (err) { /* ignore */ }
        try {
            if (typeof api.getState === "function") {
                const st = api.getState();
                if (st && typeof st === "object" && typeof st.profileId === "string" && st.profileId) return st.profileId;
            }
        } catch (err) { /* ignore */ }
        try {
            const anki = api.anki || (typeof window !== "undefined" ? window.__anki : null);
            if (anki && typeof anki.getState === "function") {
                const st = anki.getState();
                if (st && typeof st === "object" && typeof st.profileId === "string" && st.profileId) return st.profileId;
            }
        } catch (err) { /* ignore */ }
        return null;
    }

    function readLoginState() {
        let pid = null;
        try { pid = getProfileIdSafe(); } catch (err) { pid = null; }
        if (!pid) return "unknown";
        try {
            const raw = localStorage.getItem(SYNC_ACCOUNT_PREFIX + pid);
            if (!raw) return "logged-out";
            const account = JSON.parse(raw);
            if (!account || typeof account !== "object") return "logged-out";
            const username = typeof account.username === "string" ? account.username.trim() : "";
            const hkey = typeof account.hkey === "string" ? account.hkey.trim() : "";
            return username && hkey ? "logged-in" : "logged-out";
        } catch (err) {
            return "unknown";
        }
    }

    function refreshLoginState(now) {
        if (!loginRequired) return;
        if (now - loginCache.at < 1000) return;
        const next = readLoginState();
        loginCache = { value: next, at: now };
        if (next === "logged-in") {
            loginRequired = false;
            log("Login detected, resuming auto sync");
            if (phase === "hold") {
                activitySinceSync = true;
                startCountdown(now);
            }
            refreshUI();
        }
    }

    /* ---------- Browser DOM conditions (maps original is_good_state / host dialogs / main window state) ---------- */

    function getToolbar() {
        const el = doc.querySelector('[data-testid="toolbar-sync"]');
        return el instanceof HTMLElement ? el : null;
    }

    function getSyncNowHook() {
        try {
            if (typeof window === "undefined" || !window) return null;
            const ui = window.__ankiUi;
            if (ui && typeof ui.syncNow === "function") return ui.syncNow.bind(ui);
        } catch (err) { /* ignore */ }
        return null;
    }

    function describeTriggerMethod() {
        if (getSyncNowHook()) return "window.__ankiUi.syncNow() (host sync entry; works even when the main window is covered)";
        if (getToolbar()) return "Fallback: clicking the toolbar [data-testid=\"toolbar-sync\"] (host does not provide syncNow)";
        return "Unavailable (no window.__ankiUi.syncNow and no toolbar sync button)";
    }

    function hasSyncTrigger() {
        return !!getSyncNowHook() || !!getToolbar();
    }

    function hostSyncingUi(toolbar) {
        const btn = toolbar || getToolbar();
        if (btn && btn.getAttribute("data-sync-status") === "syncing") return true;
        if (doc.querySelector(".sync-status-layer.is-blocking")) return true;
        const statusEl = doc.querySelector('[data-testid="sync-status"]');
        if (statusEl && statusEl.getAttribute("data-status") === "syncing") return true;
        return false;
    }

    function isReviewing() {
        const reviewer = doc.querySelector('[data-testid="reviewer"]');
        if (!reviewer) return false;
        const p = reviewer.getAttribute("data-phase");
        return p === "question" || p === "answer";
    }

    function getMainWindowState() {
        const mw = doc.querySelector('[data-testid="main-window"]');
        if (!mw) return doc.querySelector(".screen-layer") ? "screen" : "unknown";
        const view = mw.getAttribute("data-view") || "unknown";
        if (view === "decks") return "deckBrowser";
        if (view === "overview" || view === "review") return view;
        return view;
    }

    function mainWindowHasFocus() {
        const toolbar = getToolbar();
        if (!toolbar) return false;
        if (doc.visibilityState === "hidden") return false;
        if (typeof doc.hasFocus === "function" && !doc.hasFocus()) return false;
        const active = doc.activeElement;
        if (active && active !== doc.body && active !== doc.documentElement) {
            if (typeof active.closest === "function" && active.closest(".ui-dialog-layer, .ui-window, .screen-layer")) {
                return false;
            }
        }
        return true;
    }

    function getOpenHostWindows() {
        const names = [];
        let count = 0;
        const add = (name) => {
            count += 1;
            if (name && names.indexOf(name) < 0) names.push(name);
        };
        const screens = doc.querySelectorAll(".screen-layer");
        for (let i = 0; i < screens.length; i++) {
            const screen = screens[i].querySelector("[data-screen]");
            const kind = screen ? screen.getAttribute("data-screen") : "";
            add(SCREEN_NAMES[kind] || (kind ? "screen:" + kind : "screen"));
        }
        const windows = doc.querySelectorAll(".ui-window");
        for (let i = 0; i < windows.length; i++) {
            const win = windows[i];
            if (root && root.contains(win)) continue;
            if (typeof win.closest === "function" && win.closest('[data-awp="' + SLUG + '"]')) continue;
            if (win.closest(".screen-layer")) continue;
            add(win.getAttribute("data-testid") || win.getAttribute("aria-label") || "");
        }
        const layers = doc.querySelectorAll(".ui-dialog-layer");
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            if (root && root.contains(layer)) continue;
            if (typeof layer.closest === "function" && layer.closest('[data-awp="' + SLUG + '"]')) continue;
            if (!layer.querySelector(".ui-window")) add("");
        }
        return { count: count, names: names };
    }

    function isLoginPromptOpen() {
        return !!doc.querySelector(".sync-panel--login, [data-testid=\"sync-login-view\"]");
    }

    function isAnySyncDialogOpen() {
        return !!doc.querySelector('.sync-overlay, .sync-panel, [data-testid="dialog-sync"], [data-testid="sync-login-view"]');
    }

    function hasInternetConnection() {
        try {
            if (typeof navigator !== "undefined" && navigator && typeof navigator.onLine === "boolean") {
                return navigator.onLine;
            }
        } catch (err) { /* ignore */ }
        return true;
    }

    function getSkipReasons(now) {
        const reasons = [];
        if (syncInProgress) reasons.push("Sync in progress");
        if (loginRequired) reasons.push("Login required");
        if (config.strictlyAvoidInterruptions) {
            const hostWindows = getOpenHostWindows();
            if (hostWindows.count > 0) {
                reasons.push(hostWindows.names.length > 0 ? "Windows are open: " + hostWindows.names.join(", ") : "Windows are open");
            }
            if (mainWindowHasFocus()) reasons.push("Main Window has focus");
            const state = getMainWindowState();
            if (state !== "deckBrowser" && state !== "overview") {
                reasons.push("Main Window is not on deck browser or overview screen (state: " + state + ")");
            }
        }
        if (!hasSyncTrigger()) reasons.push("Sync trigger is not available (window.__ankiUi.syncNow and toolbar sync button missing)");
        if (config.idleThresholdSec > 0 && now - lastUserActivityAt < config.idleThresholdSec * 1000) {
            reasons.push("Idle threshold not reached (" + config.idleThresholdSec + "s)");
        }
        return reasons;
    }

    /* ---------- Original state machine: 0.2-minute countdown <-> sync timer ---------- */

    function startCountdown(now) {
        activityTracking = false;
        phase = "countdown";
        countdownEndsAt = now + COUNTDOWN_TO_SYNC_TIMER_MS;
        log("Waiting " + String(COUNTDOWN_TO_SYNC_TIMER_MS / 60000) + " minutes to start sync timer");
    }

    function startSyncTimer(now) {
        const timeoutMs = activitySinceSync ? syncTimeoutMs() : idleTimeoutMs();
        log("Started sync timer, waiting for " + formatTimeoutMinutes(timeoutMs) + " minutes");
        phase = "waiting";
        timerTimeoutMs = timeoutMs;
        timerEndsAt = now + timeoutMs;
        activityTracking = true;
    }

    function tryStartSyncTimer(now) {
        const reasons = getSkipReasons(now);
        if (reasons.length === 0) {
            startSyncTimer(now);
        } else {
            log("Can't start sync timer (" + reasons.join(", ") + ")");
            startCountdown(now);
        }
    }

    function onUserActivity() {
        if (disposed) return;
        const now = Date.now();
        lastUserActivityAt = now;
        if (!activityTracking) return;
        log("User activity! Stopped sync timer");
        activitySinceSync = true;
        startCountdown(now);
        refreshUI();
    }

    function notifyFailure(message) {
        if (!config.notifyOnFailure || failureNotified || disposed) return;
        failureNotified = true;
        try {
            if (typeof api.notify === "function") api.notify(message, "error");
        } catch (err) { /* ignore */ }
    }

    function normalizeEventType(payload) {
        if (typeof payload === "string") return payload;
        if (!payload || typeof payload !== "object") return "";
        if (typeof payload.type === "string" && payload.type) return payload.type;
        if (payload.ok === true) return "synced";
        if (payload.ok === false) return "error";
        return "";
    }

    function onSyncFinished(payload) {
        if (disposed) return;
        const type = normalizeEventType(payload);
        const now = Date.now();
        const data = payload && typeof payload === "object" ? payload : {};
        const result = data.result && typeof data.result === "object" ? data.result : {};
        const source = typeof data.source === "string" ? data.source : typeof result.source === "string" ? result.source : "";
        if (type === "started") {
            log("Sync initiated");
            syncInProgress = true;
            phase = "syncing";
            activityTracking = false;
            syncStartedSeen = true;
            lastObservedSyncingAt = now;
            if (!syncStartedAt) syncStartedAt = now;
            loginRequired = false;
            refreshUI();
            return;
        }
        if (type !== "synced" && type !== "error" && type !== "cancelled") return;
        syncInProgress = false;
        syncStartedSeen = false;
        const status = typeof result.status === "string" ? result.status : typeof data.status === "string" ? data.status : "";
        const errorMessage =
            typeof result.error === "string" ? result.error :
            typeof data.error === "string" ? data.error :
            typeof data.message === "string" ? data.message : "";
        if (type === "synced") {
            lastResult = { type: "synced", at: now, status: status || "synced", source: source };
            failureNotified = false;
            loginRequired = false;
        } else if (type === "cancelled") {
            lastResult = { type: "cancelled", at: now, status: status || "cancelled", source: source };
        } else {
            lastResult = { type: "error", at: now, status: status || "error", error: errorMessage, source: source };
        }
        log("Sync completed");
        if (type === "synced") {
            log("Sync result: synced" + (status === "no-changes" ? " (no changes)" : status && status !== "synced" ? " (" + status + ")" : ""));
        } else if (type === "cancelled") {
            log("Sync result: cancelled");
        } else {
            log("Sync result: error" + (errorMessage ? " — " + errorMessage : status ? " — " + status : ""));
            if (!isLoginPromptOpen()) {
                notifyFailure("Auto sync failed: " + truncate(errorMessage || "check your sync account or network connection", 80));
            }
        }
        activitySinceSync = false;
        startCountdown(now);
        refreshUI();
    }

    function detectLoginPrompt(now) {
        if (loginRequired || syncInProgress || phase === "syncing") return;
        if (!isLoginPromptOpen()) return;
        if (readLoginState() === "logged-in") return;
        loginRequired = true;
        phase = "hold";
        activityTracking = false;
        lastResult = { type: "login", at: now, status: "login" };
        log("Login required: auto sync paused until login");
    }

    function reconcileSyncState(now) {
        if (!syncInProgress) return;
        const toolbar = getToolbar();
        const status = toolbar ? toolbar.getAttribute("data-sync-status") || "" : "";
        if (status === "syncing" || doc.querySelector(".sync-status-layer.is-blocking")) {
            lastObservedSyncingAt = now;
            return;
        }
        if (syncStartedSeen) {
            if (isAnySyncDialogOpen()) {
                lastObservedSyncingAt = now;
                return;
            }
            if (now - lastObservedSyncingAt > 6000) {
                syncInProgress = false;
                syncStartedSeen = false;
                lastResult = { type: "ended", at: now, status: "ended" };
                log("Sync completed");
                log("Sync result: ended (completion event not received)");
                activitySinceSync = false;
                startCountdown(now);
            }
            return;
        }
        if (isLoginPromptOpen()) {
            syncInProgress = false;
            loginRequired = true;
            phase = "hold";
            activityTracking = false;
            lastResult = { type: "login", at: now, status: "login" };
            log("Login required: auto sync paused until login");
            return;
        }
        if (now - syncStartedAt < 1500) return;
        syncInProgress = false;
        lastResult = { type: "error", at: now, status: "error", error: "Sync did not start" };
        log("Sync completed");
        log("Sync result: error — sync did not start");
        activitySinceSync = false;
        notifyFailure("Auto sync could not start; check sync status or login.");
        startCountdown(now);
    }

    function triggerHostSync(hook, toolbar) {
        if (hook) {
            hook();
            return;
        }
        toolbar.click();
    }

    function doSync(now) {
        if (!hasInternetConnection()) {
            log("No internet connection, delaying sync for " + formatTimeoutMinutes(syncTimeoutMs()) + " minutes");
            activitySinceSync = true;
            tryStartSyncTimer(now);
            return;
        }
        const hook = getSyncNowHook();
        const toolbar = getToolbar();
        if (!hook && !toolbar) {
            log("Can't sync (sync trigger is not available: neither window.__ankiUi.syncNow nor toolbar sync button)");
            startCountdown(now);
            return;
        }
        if (syncInProgress || hostSyncingUi(toolbar)) {
            log("Can't sync (Sync in progress)");
            startCountdown(now);
            return;
        }
        if (isAnySyncDialogOpen()) {
            log("Can't sync (a sync or login dialog is already open)");
            startCountdown(now);
            return;
        }
        if (!hook && typeof toolbar.closest === "function" && toolbar.closest("[inert]")) {
            log("Can't sync (main window is temporarily inert)");
            startCountdown(now);
            return;
        }
        activityTracking = false;
        phase = "syncing";
        syncInProgress = true;
        syncStartedSeen = false;
        syncStartedAt = now;
        lastObservedSyncingAt = now;
        log("Syncing");
        try {
            triggerHostSync(hook, toolbar);
        } catch (err) {
            syncInProgress = false;
            phase = "countdown";
            log("Can't sync (failed to trigger sync: " + String(err && err.message ? err.message : err) + ")");
            activitySinceSync = false;
            startCountdown(now);
        }
        refreshUI();
    }

    function tick() {
        if (disposed) return;
        const now = Date.now();
        refreshLoginState(now);
        detectLoginPrompt(now);
        reconcileSyncState(now);
        if (config.enabled) {
            if (phase === "countdown" && now >= countdownEndsAt) {
                tryStartSyncTimer(now);
            } else if (phase === "waiting" && now >= timerEndsAt) {
                doSync(now);
            }
        }
        refreshUI();
    }

    /* ---------- Status description and badge ---------- */

    function resultLabel(result) {
        if (!result) return "";
        if (result.type === "synced") return result.status === "no-changes" ? "succeeded (no changes)" : "succeeded";
        if (result.type === "error") return "failed";
        if (result.type === "cancelled") return "cancelled";
        if (result.type === "login") return "login required";
        if (result.type === "ended") return "ended";
        return "";
    }

    function shortReasonFrom(reason, mwState) {
        if (reason.indexOf("Sync in progress") === 0) return "Syncing";
        if (reason.indexOf("Login required") === 0) return "Login required";
        if (reason.indexOf("Windows are open") === 0) return "Dialog/window open";
        if (reason.indexOf("Main Window has focus") === 0) return "Main window focused";
        if (reason.indexOf("Main Window is not on deck browser") === 0) return mwState === "review" ? "Reviewing" : "Not decks/overview";
        if (reason.indexOf("Sync trigger is not available") === 0) return "Trigger unavailable";
        if (reason.indexOf("Idle threshold") === 0) return "Idle threshold";
        return "Paused";
    }

    function reasonKeyFrom(reason) {
        if (reason.indexOf("Sync in progress") === 0) return "syncing";
        if (reason.indexOf("Login required") === 0) return "login";
        if (reason.indexOf("Windows are open") === 0) return "dialog";
        if (reason.indexOf("Main Window has focus") === 0) return "focus";
        if (reason.indexOf("Main Window is not on deck browser") === 0) return "screen";
        if (reason.indexOf("Sync trigger is not available") === 0) return "trigger";
        if (reason.indexOf("Idle threshold") === 0) return "idle";
        return "paused";
    }

    function computeStatus(now) {
        const reasons = getSkipReasons(now);
        const hostSyncing = syncInProgress || hostSyncingUi();
        const mwState = getMainWindowState();
        const timeoutMs = activitySinceSync ? syncTimeoutMs() : idleTimeoutMs();
        let state;
        let badgeMeta;
        let stateLine;
        let nextLine;
        let nextAt = null;
        if (!config.enabled) {
            state = "disabled";
            badgeMeta = "Disabled";
            stateLine = "Disabled (advanced option: Enable automatic sync)";
            nextLine = "—";
        } else if (hostSyncing || phase === "syncing") {
            state = "syncing";
            badgeMeta = "Syncing...";
            stateLine = "Sync in progress";
            nextLine = "Continues with the idle interval after sync";
        } else if (loginRequired || phase === "hold") {
            state = "login";
            badgeMeta = "Login required";
            stateLine = "Paused: sync account login required";
            nextLine = "Resumes after login (detected when the sync account appears)";
        } else if (phase === "waiting") {
            state = "active";
            nextAt = timerEndsAt;
            badgeMeta = "Next " + formatCountdown(timerEndsAt - now);
            stateLine = "Auto sync timer running (" + (activitySinceSync ? "Sync after" : "idle interval") + ", waiting " + formatTimeoutMinutes(timerTimeoutMs) + " minutes)";
            nextLine = formatClock(timerEndsAt) + " (in " + formatCountdown(timerEndsAt - now) + ")";
        } else if (phase === "countdown") {
            if (reasons.length > 0) {
                state = "paused";
                badgeMeta = shortReasonFrom(reasons[0], mwState) + " · check " + formatCountdown(countdownEndsAt - now);
                stateLine = "Paused: " + reasons.join("; ");
                nextLine = "Retry check every 0.2 minutes (" + formatClock(countdownEndsAt) + ")";
            } else {
                state = "active";
                nextAt = countdownEndsAt + timeoutMs;
                badgeMeta = "Next " + formatCountdown(nextAt - now);
                stateLine = "Preparing to start timer (" + (activitySinceSync ? "Sync after" : "idle interval") + ")";
                nextLine = formatClock(nextAt) + " (in " + formatCountdown(nextAt - now) + ")";
            }
        } else {
            state = "active";
            badgeMeta = "Next —";
            stateLine = "Unknown state";
            nextLine = "—";
        }
        if (config.enabled && state === "active" && lastResult && lastResult.type === "error" && now - lastResult.at < 600000) {
            state = "error";
        }
        const lastLine = lastResult
            ? formatClock(lastResult.at) + " " + resultLabel(lastResult) +
              (lastResult.status && lastResult.status !== lastResult.type && lastResult.type !== "login" ? "（" + lastResult.status + "）" : "") +
              (lastResult.error ? " — " + truncate(lastResult.error, 80) : "")
            : "Never synced";
        let reasonLine;
        if (state === "paused" || state === "login") reasonLine = reasons.join("；");
        else if (state === "syncing" || hostSyncing || phase === "syncing") reasonLine = reasons.length > 0 ? reasons.join("；") : "Sync in progress";
        else if (phase === "waiting") reasonLine = reasons.length > 0 ? "Timer running (original logic: not re-checked after timer start): " + reasons.join("; ") : "None";
        else reasonLine = reasons.length > 0 ? reasons.join("; ") : "None";
        const online = hasInternetConnection();
        const networkLine = online
            ? "Online/unknown (navigator.onLine = true or unavailable; raw TCP probe not possible, host sync result is authoritative)"
            : "Offline (navigator.onLine = false; browser substitute for the original TCP probe)";
        const triggerLine = describeTriggerMethod();
        const subText = lastResult
            ? "Last " + formatClock(lastResult.at) + " " + resultLabel(lastResult) + " · " + DISCLAIMER
            : "Never synced · " + DISCLAIMER;
        const reasonKey = reasons.length > 0 ? reasonKeyFrom(reasons[0]) : state === "login" ? "login" : "";
        return {
            state: state,
            reasonKey: reasonKey,
            badgeMeta: badgeMeta,
            badgeSub: subText,
            stateLine: stateLine,
            nextLine: nextLine,
            lastLine: lastLine,
            reasonLine: reasonLine,
            networkLine: networkLine,
            triggerLine: triggerLine,
            nextAt: nextAt,
            countdown: nextAt ? formatCountdown(nextAt - now) : "",
            title: [
                "Auto Sync — unofficial web port",
                "Unofficial web port. Not affiliated with Anki or the original authors.",
                "Status: " + stateLine,
                "Next sync: " + nextLine,
                "Last sync: " + lastLine,
                "Skip reasons: " + reasonLine,
                "Settings: Sync after " + config.syncTimeout + " min / idle every " + config.idleSyncTimeout + " min / Strictly avoid interruptions " + onOff(config.strictlyAvoidInterruptions),
                "Network: " + networkLine,
                "Trigger: " + triggerLine,
                "Click to open Auto Sync Options",
            ].join(NL),
        };
    }

    function renderBadge(info) {
        if (!badge) return;
        const signature = JSON.stringify([info.state, info.reasonKey, info.badgeMeta, info.badgeSub, info.title, phase]);
        if (signature === lastBadgeSignature) return;
        lastBadgeSignature = signature;
        badge.setAttribute("data-state", info.state);
        badge.setAttribute("data-reason", info.reasonKey);
        badge.setAttribute("data-phase", phase);
        badgeMeta.textContent = info.badgeMeta;
        badgeSub.textContent = info.badgeSub;
        badge.title = info.title;
        badge.setAttribute("aria-label", "Auto sync status: " + info.badgeMeta + ". Click to open settings. Unofficial web port, not affiliated with Anki.");
    }

    function renderStatusPanel(info) {
        if (!settingsOpen || !statusEls) return;
        const signature = JSON.stringify([info.stateLine, info.nextLine, info.lastLine, info.reasonLine, info.networkLine, info.triggerLine]);
        if (signature === lastStatusSignature) return;
        lastStatusSignature = signature;
        statusEls.state.textContent = info.stateLine;
        statusEls.next.textContent = info.nextLine;
        statusEls.last.textContent = info.lastLine;
        statusEls.reason.textContent = info.reasonLine;
        statusEls.network.textContent = info.networkLine;
        statusEls.trigger.textContent = info.triggerLine;
    }

    function refreshUI() {
        if (disposed) return;
        const info = computeStatus(Date.now());
        renderBadge(info);
        renderStatusPanel(info);
    }

    /* ---------- Settings dialog (Auto Sync Options) ---------- */

    function buildDialog() {
        if (dialogLayer) return;
        dialogLayer = doc.createElement("div");
        dialogLayer.className = "ui-dialog-layer awp-auto-sync-layer";
        dialogLayer.setAttribute("data-awp", SLUG);
        dialogLayer.setAttribute("data-testid", "awp-auto-sync-layer");
        dialogLayer.innerHTML =
            '<div class="ui-overlay awp-auto-sync-overlay" data-awp-backdrop="1"></div>' +
            '<div class="ui-window ui-dialog awp-auto-sync-panel" data-testid="awp-auto-sync-dialog" role="dialog" aria-modal="true" aria-labelledby="awp-auto-sync-title" tabindex="-1">' +
                '<div class="ui-window__body awp-auto-sync-body">' +
                    '<div class="awp-auto-sync-head">' +
                        '<h2 class="awp-auto-sync-title" id="awp-auto-sync-title">Auto Sync Options</h2>' +
                        '<span class="awp-auto-sync-tag">Unofficial</span>' +
                        '<button type="button" class="awp-auto-sync-close" data-awp-action="close" aria-label="Close settings" title="Close">×</button>' +
                    '</div>' +
                    '<p class="awp-auto-sync-lead">Unofficial web port of the desktop add-on Auto Sync (501542723). Follows the original logic: waits Sync after minutes after interaction, syncs in the background at the idle interval, and Strictly avoid interruptions avoids syncing while reviewing, with windows open, or while the main window has focus.</p>' +
                    '<form class="awp-auto-sync-form" autocomplete="off" novalidate>' +
                        '<div class="awp-auto-sync-option">' +
                            '<label for="awp-auto-sync-sync-timeout" title="How many minutes after you have last interacted with Anki the program will wait to start the sync">Sync after</label>' +
                            '<span class="awp-auto-sync-control"><input id="awp-auto-sync-sync-timeout" type="number" data-awp-field="syncTimeout" min="1" max="99" step="1" inputmode="numeric" title="How many minutes after you have last interacted with Anki the program will wait to start the sync" /><span class="awp-auto-sync-suffix" data-awp-suffix="syncTimeout">minutes</span></span>' +
                        '</div>' +
                        '<p class="awp-auto-sync-help">How many minutes after you have last interacted with Anki the program will wait to start the sync (default: 1 minute).</p>' +
                        '<div class="awp-auto-sync-option">' +
                            '<label for="awp-auto-sync-idle-timeout" title="While you are not using Anki, the program will keep syncing in the background">When the program is idle, sync every</label>' +
                            '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-timeout" type="number" data-awp-field="idleSyncTimeout" min="1" max="99" step="1" inputmode="numeric" title="While you are not using Anki, the program will keep syncing in the background" /><span class="awp-auto-sync-suffix" data-awp-suffix="idleSyncTimeout">minutes</span></span>' +
                        '</div>' +
                        '<p class="awp-auto-sync-help">While you are not using Anki, the program will keep syncing in the background (default: every 10 minutes).</p>' +
                        '<label class="awp-auto-sync-check awp-auto-sync-strict" title="Will not auto sync if cards are being reviewed, the card browser or similar windows are open, or the main window has focus"><input type="checkbox" data-awp-field="strictlyAvoidInterruptions" /><span>Strictly avoid interruptions (recommended)</span></label>' +
                        '<p class="awp-auto-sync-help">Will not auto sync if cards are being reviewed, the card browser or similar windows are open, or the main window has focus (is not minimized or in the background).</p>' +
                    '</form>' +
                    '<details class="awp-auto-sync-advanced">' +
                        '<summary>Advanced options (web-port extras; defaults keep original behaviour)</summary>' +
                        '<div class="awp-auto-sync-advanced-body">' +
                            '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="enabled" /><span>Enable automatic sync</span></label>' +
                            '<div class="awp-auto-sync-option">' +
                                '<label for="awp-auto-sync-idle-threshold">Idle threshold (seconds)</label>' +
                                '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-threshold" type="number" data-awp-field="idleThresholdSec" min="0" max="3600" step="5" inputmode="numeric" /><span class="awp-auto-sync-suffix">sec</span></span>' +
                            '</div>' +
                            '<p class="awp-auto-sync-help">0 = off (matches the original). When greater than 0, auto sync will not start its timer if keyboard/mouse activity happened within the last N seconds.</p>' +
                            '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="notifyOnFailure" /><span>Notify once on sync failure (web-port extra; resets after a successful sync)</span></label>' +
                            '<div><button type="button" class="awp-auto-sync-link" data-awp-action="reset">Reset defaults</button></div>' +
                        '</div>' +
                    '</details>' +
                    '<div class="awp-auto-sync-status" data-role="status">' +
                        '<div class="awp-auto-sync-status-line"><span>Current state</span><span data-role="status-state">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Next sync</span><span data-role="status-next">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Last sync</span><span data-role="status-last">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Skip reasons</span><span data-role="status-reason">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Network</span><span data-role="status-network">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Trigger</span><span data-role="status-trigger">—</span></div>' +
                    '</div>' +
                    '<div class="awp-auto-sync-limits">' +
                        '<strong>Notes / limitations:</strong>' +
                        '<ul>' +
                            '<li>The only feature that cannot be reproduced is the original raw TCP connectivity probe (8.8.8.8:53): browsers cannot open raw TCP connections, so this uses navigator.onLine and falls back to the host sync result.</li>' +
                            '<li>Sync is triggered through the host window.__ankiUi.syncNow() hook when available (works even with child windows open or while the main window is covered by a screen-layer); it falls back to clicking the toolbar [data-testid="toolbar-sync"] only when the host lacks that hook, and skips with 0.2-minute retries when neither is available.</li>' +
                            '<li>Show log ... opens an original-style independent "Auto Sync Log" window: drag the title bar to move it; it is non-modal (the log window itself has no backdrop and does not block the main window; the Auto Sync Options dialog underneath stays modal like the original), read-only, no line wrap, auto-scrolls to the bottom, keeps up to the latest 100000 lines in memory (the original is unbounded), and is never written to localStorage or media sync.</li>' +
                            '<li>Background-tab timers may be throttled by the browser: this port adds a Web Worker wake timer and immediate catch-up on visibilitychange/focus/online (still following the original strict/idle/activity state machine); if the browser freezes the page entirely, sync may be delayed.</li>' +
                            '<li>Main-window focus maps to page visible, document.hasFocus(), and focus not inside a dialog/window; main-window screens map data-view=decks -> deckBrowser, overview, review; when not logged in syncNow only opens the login overlay, which puts auto sync into a Login required hold until login/sync succeeds (web anti-spam adaptation).</li>' +
                            '<li>The original Tools menu item "Auto Sync Options ..." is injected when the Tools menu opens (data-testid="menu-auto-sync-options"); if the host menu structure changes, use the top-right badge entry.</li>' +
                        '</ul>' +
                    '</div>' +
                '</div>' +
                '<div class="ui-window__footer awp-auto-sync-footer">' +
                    '<div class="awp-auto-sync-note"><span>' + DISCLAIMER + '</span><span class="awp-auto-sync-note-sub">Unofficial web port of the desktop add-on Auto Sync</span></div>' +
                    '<div class="awp-auto-sync-actions">' +
                        '<button type="button" class="awp-auto-sync-btn" data-awp-action="sync-now">Sync now</button>' +
                        '<button type="button" class="awp-auto-sync-btn" data-awp-action="show-log">Show log ...</button>' +
                        '<button type="button" class="awp-auto-sync-btn awp-auto-sync-btn--primary" data-awp-action="close">Close</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        dialogPanel = dialogLayer.querySelector(".awp-auto-sync-panel");
        formEls = {
            syncTimeout: dialogLayer.querySelector('[data-awp-field="syncTimeout"]'),
            idleSyncTimeout: dialogLayer.querySelector('[data-awp-field="idleSyncTimeout"]'),
            strictlyAvoidInterruptions: dialogLayer.querySelector('[data-awp-field="strictlyAvoidInterruptions"]'),
            enabled: dialogLayer.querySelector('[data-awp-field="enabled"]'),
            idleThresholdSec: dialogLayer.querySelector('[data-awp-field="idleThresholdSec"]'),
            notifyOnFailure: dialogLayer.querySelector('[data-awp-field="notifyOnFailure"]'),
        };
        suffixEls = {
            syncTimeout: dialogLayer.querySelector('[data-awp-suffix="syncTimeout"]'),
            idleSyncTimeout: dialogLayer.querySelector('[data-awp-suffix="idleSyncTimeout"]'),
        };
        statusEls = {
            state: dialogLayer.querySelector('[data-role="status-state"]'),
            next: dialogLayer.querySelector('[data-role="status-next"]'),
            last: dialogLayer.querySelector('[data-role="status-last"]'),
            reason: dialogLayer.querySelector('[data-role="status-reason"]'),
            network: dialogLayer.querySelector('[data-role="status-network"]'),
            trigger: dialogLayer.querySelector('[data-role="status-trigger"]'),
        };
        dialogLayer.addEventListener("click", onDialogClick);
        const form = dialogLayer.querySelector(".awp-auto-sync-form");
        if (form) {
            form.addEventListener("change", onFormChange);
            form.addEventListener("input", updateSuffixes);
            form.addEventListener("submit", function (ev) { ev.preventDefault(); });
        }
    }

    function buildLogDialog() {
        if (logLayer) return;
        logLayer = doc.createElement("div");
        logLayer.className = "awp-auto-sync-log-window";
        logLayer.setAttribute("data-awp", SLUG);
        logLayer.setAttribute("data-testid", "awp-auto-sync-log-layer");
        logLayer.innerHTML =
            '<div class="ui-window awp-auto-sync-log-panel" data-testid="awp-auto-sync-log-dialog" role="dialog" aria-labelledby="awp-auto-sync-log-title" tabindex="-1">' +
                '<div class="awp-auto-sync-log-caption" data-role="log-caption" title="Drag the title bar to move the Auto Sync Log window">' +
                    '<h2 class="awp-auto-sync-title" id="awp-auto-sync-log-title">Auto Sync Log</h2>' +
                    '<span class="awp-auto-sync-tag">Unofficial</span>' +
                    '<span class="awp-auto-sync-log-hint">Draggable · non-modal window</span>' +
                    '<button type="button" class="awp-auto-sync-close" data-awp-action="close-log" aria-label="Close log" title="Close">×</button>' +
                '</div>' +
                '<div class="ui-window__body awp-auto-sync-log-body">' +
                    '<pre class="awp-auto-sync-log" data-role="log" tabindex="0" aria-label="Auto Sync Log"></pre>' +
                    '<div class="awp-auto-sync-log-note">' + DISCLAIMER + ' · read-only log (keeps the latest 100000 lines)</div>' +
                '</div>' +
                '<div class="ui-window__footer awp-auto-sync-footer">' +
                    '<div class="awp-auto-sync-note"><span>' + DISCLAIMER + '</span><span class="awp-auto-sync-note-sub">Closes together with Auto Sync Options</span></div>' +
                    '<div class="awp-auto-sync-actions">' +
                        '<button type="button" class="awp-auto-sync-btn awp-auto-sync-btn--primary" data-awp-action="close-log">Close</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        logPanel = logLayer.querySelector(".awp-auto-sync-log-panel");
        logEl = logLayer.querySelector('[data-role="log"]');
        logLayer.addEventListener("click", onLogDialogClick);
        const caption = logLayer.querySelector('[data-role="log-caption"]');
        if (caption) caption.addEventListener("pointerdown", onLogDragStart);
    }

    function viewportSize() {
        const vw = (typeof window !== "undefined" && window && window.innerWidth) || 1024;
        const vh = (typeof window !== "undefined" && window && window.innerHeight) || 768;
        return { vw: vw, vh: vh };
    }

    function measureLogWidth() {
        try {
            if (logLayer && typeof logLayer.getBoundingClientRect === "function") {
                const rect = logLayer.getBoundingClientRect();
                if (rect && rect.width) return rect.width;
            }
        } catch (err) { /* ignore */ }
        const vp = viewportSize();
        return Math.min(760, Math.max(260, vp.vw - 24));
    }

    function applyLogPosition() {
        if (!logLayer) return;
        const vp = viewportSize();
        const width = Math.min(760, Math.max(260, vp.vw - 24));
        let left = logPosition ? logPosition.left : Math.round((vp.vw - width) / 2);
        let top = logPosition ? logPosition.top : Math.round(Math.max(12, vp.vh * 0.12));
        left = Math.min(Math.max(8, left), Math.max(8, vp.vw - width - 8));
        top = Math.min(Math.max(4, top), Math.max(4, vp.vh - 48));
        logPosition = { left: left, top: top };
        logLayer.style.left = left + "px";
        logLayer.style.top = top + "px";
    }

    function onLogDragStart(ev) {
        if (!logLayer || !logPosition) return;
        if (ev.button !== undefined && ev.button !== 0) return;
        const target = ev.target;
        if (target instanceof Element && typeof target.closest === "function" && target.closest("button")) return;
        logDrag = {
            startX: typeof ev.clientX === "number" ? ev.clientX : 0,
            startY: typeof ev.clientY === "number" ? ev.clientY : 0,
            left: logPosition.left,
            top: logPosition.top,
        };
        if (typeof ev.preventDefault === "function") ev.preventDefault();
        try {
            window.addEventListener("pointermove", onLogDragMove, { passive: false });
            window.addEventListener("pointerup", onLogDragEnd, false);
            window.addEventListener("pointercancel", onLogDragEnd, false);
        } catch (err) { /* ignore */ }
    }

    function onLogDragMove(ev) {
        if (!logDrag || !logLayer) return;
        const vp = viewportSize();
        const width = measureLogWidth();
        let left = logDrag.left + ((typeof ev.clientX === "number" ? ev.clientX : 0) - logDrag.startX);
        let top = logDrag.top + ((typeof ev.clientY === "number" ? ev.clientY : 0) - logDrag.startY);
        left = Math.min(Math.max(8, left), Math.max(8, vp.vw - width - 8));
        top = Math.min(Math.max(4, top), Math.max(4, vp.vh - 48));
        logPosition = { left: left, top: top };
        logLayer.style.left = left + "px";
        logLayer.style.top = top + "px";
        if (typeof ev.preventDefault === "function") ev.preventDefault();
    }

    function detachLogDrag() {
        if (!logDrag) return;
        logDrag = null;
        try {
            window.removeEventListener("pointermove", onLogDragMove, { passive: false });
            window.removeEventListener("pointerup", onLogDragEnd, false);
            window.removeEventListener("pointercancel", onLogDragEnd, false);
        } catch (err) { /* ignore */ }
    }

    function onLogDragEnd() {
        detachLogDrag();
    }

    function updateSuffixes() {
        if (!formEls || !suffixEls) return;
        const syncVal = clampInt(formEls.syncTimeout.value, config.syncTimeout, 1, 99);
        const idleVal = clampInt(formEls.idleSyncTimeout.value, config.idleSyncTimeout, 1, 99);
        if (suffixEls.syncTimeout) suffixEls.syncTimeout.textContent = syncVal === 1 ? "minute" : "minutes";
        if (suffixEls.idleSyncTimeout) suffixEls.idleSyncTimeout.textContent = idleVal === 1 ? "minute" : "minutes";
    }

    function writeForm() {
        if (!formEls) return;
        formEls.syncTimeout.value = String(config.syncTimeout);
        formEls.idleSyncTimeout.value = String(config.idleSyncTimeout);
        formEls.strictlyAvoidInterruptions.checked = !!config.strictlyAvoidInterruptions;
        formEls.enabled.checked = !!config.enabled;
        formEls.idleThresholdSec.value = String(config.idleThresholdSec);
        formEls.notifyOnFailure.checked = !!config.notifyOnFailure;
        updateSuffixes();
    }

    function readForm() {
        if (!formEls) return null;
        return {
            syncTimeout: clampInt(formEls.syncTimeout.value, config.syncTimeout, 1, 99),
            idleSyncTimeout: clampInt(formEls.idleSyncTimeout.value, config.idleSyncTimeout, 1, 99),
            strictlyAvoidInterruptions: !!formEls.strictlyAvoidInterruptions.checked,
            configVersion: CONFIG_VERSION,
            enabled: !!formEls.enabled.checked,
            idleThresholdSec: clampInt(formEls.idleThresholdSec.value, config.idleThresholdSec, 0, 3600),
            notifyOnFailure: !!formEls.notifyOnFailure.checked,
        };
    }

    function applyForm() {
        if (!formEls) return;
        const prev = config;
        const next = readForm();
        if (!next) return;
        let changed = false;
        const keys = Object.keys(DEFAULTS);
        for (let i = 0; i < keys.length; i++) {
            if (next[keys[i]] !== prev[keys[i]]) {
                changed = true;
                break;
            }
        }
        config = next;
        writeForm();
        if (!changed) return;
        saveConfig();
        log(describeLoadedConfig());
        const now = Date.now();
        if (!config.enabled) {
            activityTracking = false;
            refreshUI();
            return;
        }
        if (next.enabled && !prev.enabled) {
            loginRequired = false;
        }
        if (!loginRequired) startCountdown(now);
        refreshUI();
    }

    function resetToDefaults() {
        config = Object.assign({}, DEFAULTS);
        config.configVersion = CONFIG_VERSION;
        saveConfig();
        writeForm();
        loginRequired = false;
        failureNotified = false;
        log(describeLoadedConfig());
        const now = Date.now();
        if (config.enabled) startCountdown(now);
        refreshUI();
    }

    function onFormChange(ev) {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (!target.matches("[data-awp-field]")) return;
        applyForm();
    }

    function openLogDialog() {
        if (disposed) return;
        buildLogDialog();
        if (logOpen) {
            try { logPanel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
            return;
        }
        logOpen = true;
        applyLogPosition();
        if (root && logLayer) root.appendChild(logLayer);
        renderLog();
        try { logPanel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        refreshUI();
    }

    function closeLogDialog() {
        if (!logOpen) return;
        detachLogDrag();
        logOpen = false;
        if (logLayer && logLayer.parentNode) logLayer.parentNode.removeChild(logLayer);
        const showBtn = dialogLayer ? dialogLayer.querySelector('[data-awp-action="show-log"]') : null;
        if (showBtn && showBtn.isConnected) {
            try { showBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        } else if (dialogPanel) {
            try { dialogPanel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
        refreshUI();
    }

    function openSettings() {
        if (disposed) return;
        buildDialog();
        if (settingsOpen) return;
        lastFocusedBeforeDialog = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
        settingsOpen = true;
        lastStatusSignature = "";
        writeForm();
        // Mount on <body> so the dialog paints above host dialogs opened before it (e.g. the plugin settings opener).
        if (dialogLayer) doc.body.appendChild(dialogLayer);
        if (badge) badge.setAttribute("aria-expanded", "true");
        doc.addEventListener("keydown", onDocumentKeydown, true);
        try { dialogPanel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        refreshUI();
    }

    function closeSettings() {
        if (!settingsOpen) return;
        if (logOpen) closeLogDialog();
        applyForm();
        settingsOpen = false;
        doc.removeEventListener("keydown", onDocumentKeydown, true);
        if (dialogLayer && dialogLayer.parentNode) dialogLayer.parentNode.removeChild(dialogLayer);
        if (badge) badge.setAttribute("aria-expanded", "false");
        const target = lastFocusedBeforeDialog;
        lastFocusedBeforeDialog = null;
        if (target && target.isConnected && target !== doc.body) {
            try { target.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        } else if (badge) {
            try { badge.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
        }
        refreshUI();
    }

    function onDocumentKeydown(ev) {
        if (!settingsOpen) return;
        if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
            if (logOpen) closeLogDialog();
            else closeSettings();
            return;
        }
        if (ev.key === "Tab") {
            const panel = logOpen && logPanel ? logPanel : dialogPanel;
            if (!panel) return;
            const nodes = Array.prototype.slice.call(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(function (el) {
                return !el.disabled && el.getClientRects().length > 0;
            });
            if (nodes.length === 0) return;
            const first = nodes[0];
            const last = nodes[nodes.length - 1];
            const active = doc.activeElement;
            if (ev.shiftKey) {
                if (active === first || !panel.contains(active)) {
                    ev.preventDefault();
                    try { last.focus(); } catch (err) { /* ignore */ }
                }
            } else if (active === last || !panel.contains(active)) {
                ev.preventDefault();
                try { first.focus(); } catch (err) { /* ignore */ }
            }
        }
    }

    function manualSync() {
        closeSettings();
        const now = Date.now();
        const hook = getSyncNowHook();
        const toolbar = getToolbar();
        if (!hook && !toolbar) {
            log("Manual sync skipped (sync trigger is not available: neither window.__ankiUi.syncNow nor toolbar sync button)");
            refreshUI();
            return;
        }
        if (syncInProgress || hostSyncingUi(toolbar)) {
            log("Manual sync skipped (Sync in progress)");
            refreshUI();
            return;
        }
        if (isAnySyncDialogOpen()) {
            log("Manual sync skipped (a sync dialog is already open)");
            refreshUI();
            return;
        }
        activityTracking = false;
        phase = "syncing";
        syncInProgress = true;
        syncStartedSeen = false;
        syncStartedAt = now;
        lastObservedSyncingAt = now;
        log("Manual sync requested");
        try {
            triggerHostSync(hook, toolbar);
        } catch (err) {
            syncInProgress = false;
            phase = "countdown";
            log("Manual sync failed to trigger: " + String(err && err.message ? err.message : err));
            activitySinceSync = false;
            startCountdown(now);
        }
        refreshUI();
    }

    function onDialogClick(ev) {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (target === dialogLayer || target.hasAttribute("data-awp-backdrop")) {
            closeSettings();
            return;
        }
        const actionEl = target.closest("[data-awp-action]");
        if (!actionEl || (root && logLayer && root.contains(actionEl) && logLayer.contains(actionEl))) return;
        const action = actionEl.getAttribute("data-awp-action");
        if (action === "close") closeSettings();
        else if (action === "show-log") openLogDialog();
        else if (action === "sync-now") manualSync();
        else if (action === "reset") resetToDefaults();
    }

    function onLogDialogClick(ev) {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        const actionEl = target.closest("[data-awp-action]");
        if (!actionEl) return;
        if (actionEl.getAttribute("data-awp-action") === "close-log") closeLogDialog();
    }

    function onBadgeClick() {
        if (settingsOpen) return;
        openSettings();
    }

    /* ---------- Tools menu entry: inject "Auto Sync Options ..." ---------- */

    function removeInjectedMenuItems() {
        const rows = doc.querySelectorAll(".awp-auto-sync-menu-row");
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].parentNode) rows[i].parentNode.removeChild(rows[i]);
        }
    }

    function onToolsMenuAction(ev) {
        if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
        }
        const toolsBtn = doc.querySelector('[data-testid="menubar-tools"]');
        if (toolsBtn instanceof HTMLElement) {
            try { toolsBtn.click(); } catch (err) { /* ignore */ }
        }
        openSettings();
    }

    function ensureToolsMenuItem() {
        if (disposed) return;
        const menu = doc.querySelector('[data-testid="menubar-tools-menu"]');
        if (!menu) return;
        if (menu.querySelector(".awp-auto-sync-menu-item")) return;
        const row = doc.createElement("div");
        row.className = "ui-menu__row awp-auto-sync-menu-row";
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "ui-menu__item awp-auto-sync-menu-item";
        btn.setAttribute("role", "menuitem");
        btn.setAttribute("tabindex", "-1");
        btn.setAttribute("data-testid", "menu-auto-sync-options");
        btn.setAttribute("title", "Auto Sync Options ... (unofficial web port)");
        const label = doc.createElement("span");
        label.className = "ui-menu__label";
        label.textContent = "Auto Sync Options ...";
        btn.appendChild(label);
        btn.addEventListener("click", onToolsMenuAction);
        row.appendChild(btn);
        menu.appendChild(row);
    }

    function onDocumentClickCapture(ev) {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (target.closest('[data-testid="menubar-tools"]')) {
            setTimeout(ensureToolsMenuItem, 0);
            setTimeout(ensureToolsMenuItem, 60);
        }
    }

    function installMenuIntegration() {
        doc.addEventListener("click", onDocumentClickCapture, true);
        try {
            if (typeof MutationObserver === "function") {
                menuObserver = new MutationObserver(function () {
                    if (disposed) return;
                    if (doc.querySelector('[data-testid="menubar-tools-menu"]')) ensureToolsMenuItem();
                });
                menuObserver.observe(doc.body, { childList: true });
            }
        } catch (err) { menuObserver = null; }
    }

    /* ---------- Background wake-up: Worker timer + visibility/focus catch-up ---------- */

    function startWorkerTimer() {
        try {
            if (typeof Worker !== "function" || typeof Blob !== "function" || typeof URL !== "function" || typeof URL.createObjectURL !== "function") return;
            const blob = new Blob(["setInterval(function () { postMessage(1); }, 500);"], { type: "text/javascript" });
            const url = URL.createObjectURL(blob);
            const worker = new Worker(url);
            worker.onmessage = function () {
                if (!disposed) tick();
            };
            worker.onerror = function () { /* main-thread interval remains active */ };
            timerWorker = worker;
            timerWorkerUrl = url;
        } catch (err) {
            timerWorker = null;
            timerWorkerUrl = null;
        }
    }

    function stopWorkerTimer() {
        if (timerWorker) {
            try { timerWorker.terminate(); } catch (err) { /* ignore */ }
            timerWorker = null;
        }
        if (timerWorkerUrl) {
            try {
                if (typeof URL === "function" && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(timerWorkerUrl);
            } catch (err) { /* ignore */ }
            timerWorkerUrl = null;
        }
    }

    /* ---------- Events and cleanup ---------- */

    function onVisibilityOrFocusChange() {
        if (disposed) return;
        tick();
    }

    function onStorage(ev) {
        if (!ev || ev.key !== STORAGE_KEY) return;
        config = loadConfig();
        writeForm();
        log(describeLoadedConfig());
        if (config.enabled && !loginRequired) startCountdown(Date.now());
        refreshUI();
    }

    function onMainReady() {
        refreshUI();
    }

    function onScreenOpened() {
        refreshUI();
    }

    function onProfileChanged() {
        loginCache = { value: "unknown", at: 0 };
        loginRequired = false;
        failureNotified = false;
        lastResult = null;
        activitySinceSync = true;
        lastUserActivityAt = Date.now();
        saveConfig();
        log(describeLoadedConfig());
        if (config.enabled) startCountdown(Date.now());
        refreshUI();
    }

    function addWindowListener(type, handler, options) {
        window.addEventListener(type, handler, options);
        listeners.push({ target: window, type: type, handler: handler, options: options });
    }

    function addDocListener(type, handler, options) {
        doc.addEventListener(type, handler, options);
        listeners.push({ target: doc, type: type, handler: handler, options: options });
    }

    function addApiListener(event, handler) {
        if (typeof api.on !== "function") return;
        try {
            const off = api.on(event, handler);
            if (typeof off === "function") offHandlers.push(off);
        } catch (err) { /* ignore */ }
    }

    function registerListeners() {
        const passiveCapture = { passive: true, capture: true };
        for (let i = 0; i < ACTIVITY_EVENTS.length; i++) {
            addWindowListener(ACTIVITY_EVENTS[i], onUserActivity, passiveCapture);
        }
        addDocListener("visibilitychange", onVisibilityOrFocusChange, true);
        addWindowListener("focus", onVisibilityOrFocusChange, true);
        addWindowListener("blur", onVisibilityOrFocusChange, true);
        addWindowListener("online", onVisibilityOrFocusChange, false);
        addWindowListener("offline", onVisibilityOrFocusChange, false);
        addWindowListener("pageshow", onVisibilityOrFocusChange, false);
        addWindowListener("storage", onStorage, false);
        addApiListener("main:ready", onMainReady);
        addApiListener("screen:opened", onScreenOpened);
        addApiListener("profile:changed", onProfileChanged);
        addApiListener("sync:finished", onSyncFinished);
    }

    function createDom() {
        try {
            const stale = doc.querySelectorAll('[data-awp="' + SLUG + '"]');
            for (let i = 0; i < stale.length; i++) {
                const node = stale[i];
                if (node.parentNode) node.parentNode.removeChild(node);
            }
        } catch (err) { /* ignore */ }
        root = doc.createElement("div");
        root.className = "awp-auto-sync-root";
        root.setAttribute("data-awp", SLUG);
        root.innerHTML =
            '<button type="button" class="awp-auto-sync-badge" data-testid="awp-auto-sync-badge" data-awp="auto-sync" aria-haspopup="dialog" aria-expanded="false">' +
                '<span class="awp-auto-sync-badge__row">' +
                    '<span class="awp-auto-sync-badge__dot" aria-hidden="true"></span>' +
                    '<span class="awp-auto-sync-badge__label">Auto sync</span>' +
                    '<span class="awp-auto-sync-badge__meta" data-role="meta"></span>' +
                '</span>' +
                '<span class="awp-auto-sync-badge__sub" data-role="sub"></span>' +
            '</button>';
        doc.body.appendChild(root);
        badge = root.querySelector(".awp-auto-sync-badge");
        badgeMeta = root.querySelector('[data-role="meta"]');
        badgeSub = root.querySelector('[data-role="sub"]');
        if (badge) badge.addEventListener("click", onBadgeClick);
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = 0;
        }
        detachLogDrag();
        stopWorkerTimer();
        try { doc.removeEventListener("keydown", onDocumentKeydown, true); } catch (err) { /* ignore */ }
        try { doc.removeEventListener("click", onDocumentClickCapture, true); } catch (err) { /* ignore */ }
        if (menuObserver) {
            try { menuObserver.disconnect(); } catch (err) { /* ignore */ }
            menuObserver = null;
        }
        for (let i = 0; i < listeners.length; i++) {
            const l = listeners[i];
            try { l.target.removeEventListener(l.type, l.handler, l.options); } catch (err) { /* ignore */ }
        }
        listeners = [];
        for (let i = 0; i < offHandlers.length; i++) {
            try { offHandlers[i](); } catch (err) { /* ignore */ }
        }
        offHandlers = [];
        removeInjectedMenuItems();
        if (logLayer && logLayer.parentNode) logLayer.parentNode.removeChild(logLayer);
        if (dialogLayer && dialogLayer.parentNode) dialogLayer.parentNode.removeChild(dialogLayer);
        if (root && root.parentNode) root.parentNode.removeChild(root);
        if (typeof removeStyle === "function") {
            try { removeStyle(); } catch (err) { /* ignore */ }
        }
        settingsOpen = false;
        logOpen = false;
        dialogLayer = null;
        dialogPanel = null;
        logLayer = null;
        logPanel = null;
        formEls = null;
        suffixEls = null;
        statusEls = null;
        logEl = null;
        badge = null;
        badgeMeta = null;
        badgeSub = null;
        root = null;
    }

    /* ---------- Styles ---------- */

    const CSS = [
        '.awp-auto-sync-root { font-family: var(--font-ui, "Segoe UI", system-ui, sans-serif); }',
        '.awp-auto-sync-badge { position: fixed; top: 2px; right: 10px; z-index: 40; display: flex; flex-direction: column; align-items: flex-start; gap: 0; box-sizing: border-box; margin: 0; padding: 2px 8px 3px; max-width: min(340px, calc(100vw - 20px)); font-family: var(--font-ui, "Segoe UI", system-ui, sans-serif); color: var(--fg, #020202); text-align: left; background: transparent; border: 1px solid transparent; border-radius: 6px; cursor: pointer; -webkit-user-select: none; user-select: none; transition: background 120ms ease, border-color 120ms ease; }',
        '.awp-auto-sync-badge:hover, .awp-auto-sync-badge:focus-visible { background: var(--canvas-elevated, #ffffff); border-color: var(--border-subtle, #e4e4e4); outline: none; }',
        '.awp-auto-sync-badge:focus-visible { border-color: var(--border-focus, #3b82f6); }',
        '.awp-auto-sync-badge__row { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; white-space: nowrap; }',
        '.awp-auto-sync-badge__dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--fg-faint, #afafaf); }',
        '.awp-auto-sync-badge[data-state="active"] .awp-auto-sync-badge__dot { background: var(--state-review, #16a34a); }',
        '.awp-auto-sync-badge[data-state="paused"] .awp-auto-sync-badge__dot { background: var(--state-buried, #f59e0b); }',
        '.awp-auto-sync-badge[data-state="syncing"] .awp-auto-sync-badge__dot { background: var(--accent, #2f73e5); animation: awp-auto-sync-pulse 900ms ease-in-out infinite; }',
        '.awp-auto-sync-badge[data-state="error"] .awp-auto-sync-badge__dot { background: var(--state-learn, #dc2626); }',
        '.awp-auto-sync-badge[data-state="login"] .awp-auto-sync-badge__dot { background: var(--state-buried, #f59e0b); }',
        '.awp-auto-sync-badge__label { font-size: 11px; font-weight: 700; line-height: 14px; color: var(--fg, #020202); }',
        '.awp-auto-sync-badge__meta { overflow: hidden; font-size: 11px; font-weight: 500; line-height: 14px; color: var(--fg-subtle, #737373); text-overflow: ellipsis; }',
        '.awp-auto-sync-badge__sub { max-width: 100%; overflow: hidden; font-size: 9px; line-height: 12px; color: var(--fg-faint, #afafaf); white-space: nowrap; text-overflow: ellipsis; }',
        '@keyframes awp-auto-sync-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }',
        '.awp-auto-sync-overlay { background: var(--overlay-bg, rgba(0, 0, 0, 0.35)); }',
        '.awp-auto-sync-panel.ui-window { width: 600px; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); }',
        '.awp-auto-sync-panel .awp-auto-sync-body { display: flex; flex-direction: column; gap: 9px; padding: 14px 16px; }',
        '.awp-auto-sync-head { display: flex; align-items: center; gap: 8px; }',
        '.awp-auto-sync-title { flex: 1 1 auto; margin: 0; font-size: 15px; font-weight: 700; color: var(--fg, #020202); }',
        '.awp-auto-sync-tag { padding: 1px 7px; font-size: 10px; color: var(--fg-subtle, #737373); white-space: nowrap; border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 999px; }',
        '.awp-auto-sync-close { appearance: none; width: 22px; height: 22px; padding: 0; font-size: 16px; line-height: 1; color: var(--fg-subtle, #737373); cursor: pointer; background: transparent; border: 1px solid transparent; border-radius: 4px; }',
        '.awp-auto-sync-close:hover { color: var(--fg, #020202); background: var(--canvas-glass, rgba(0, 0, 0, 0.05)); border-color: var(--border-subtle, #e4e4e4); }',
        '.awp-auto-sync-lead { margin: 0; font-size: 11px; line-height: 1.6; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-form { display: flex; flex-direction: column; gap: 6px; }',
        '.awp-auto-sync-option { display: flex; align-items: center; justify-content: space-between; gap: 10px; }',
        '.awp-auto-sync-option > label { font-size: 12px; color: var(--fg, #020202); }',
        '.awp-auto-sync-control { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }',
        '.awp-auto-sync-control input[type="number"] { box-sizing: border-box; width: 76px; height: 24px; padding: 0 6px; font: inherit; font-size: 12px; color: var(--fg, #020202); background: var(--canvas-inset, #ffffff); border: 1px solid var(--border, #c4c4c4); border-radius: var(--radius-xs, 3px); }',
        '.awp-auto-sync-control input[type="number"]:focus { outline: none; border-color: var(--border-focus, #3b82f6); }',
        '.awp-auto-sync-suffix { min-width: 48px; font-size: 11px; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-help { margin: -2px 0 2px; font-size: 11px; line-height: 1.5; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--fg, #020202); cursor: pointer; }',
        '.awp-auto-sync-check input { margin: 0; accent-color: var(--accent, #2f73e5); }',
        '.awp-auto-sync-strict { font-weight: 600; }',
        '.awp-auto-sync-advanced { padding: 6px 10px 8px; border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 6px; }',
        '.awp-auto-sync-advanced > summary { font-size: 11px; font-weight: 700; color: var(--fg-subtle, #737373); cursor: pointer; }',
        '.awp-auto-sync-advanced-body { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }',
        '.awp-auto-sync-status { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; font-size: 11px; line-height: 1.5; background: var(--canvas-inset, #ffffff); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 6px; }',
        '.awp-auto-sync-status-line { display: flex; justify-content: space-between; gap: 10px; }',
        '.awp-auto-sync-status-line > span:first-child { flex: 0 0 auto; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-status-line > span:last-child { min-width: 0; color: var(--fg, #020202); text-align: right; word-break: break-word; }',
        '.awp-auto-sync-limits { font-size: 10.5px; line-height: 1.55; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-limits ul { margin: 4px 0 0; padding-left: 16px; }',
        '.awp-auto-sync-limits li { margin: 2px 0; }',
        '.awp-auto-sync-link { padding: 0; font: inherit; font-size: 11px; color: var(--fg-link, #1d4ed8); cursor: pointer; background: none; border: none; }',
        '.awp-auto-sync-link:hover { text-decoration: underline; }',
        '.ui-window__footer.awp-auto-sync-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 16px; background: var(--dialog-content-bg, var(--canvas, #f0f0f0)); }',
        '.awp-auto-sync-note { display: flex; flex-direction: column; gap: 1px; font-size: 10px; line-height: 1.4; color: var(--fg-faint, #9a9a9a); }',
        '.awp-auto-sync-note-sub { font-size: 9px; color: var(--fg-faint, #afafaf); }',
        '.awp-auto-sync-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }',
        '.awp-auto-sync-btn { appearance: none; height: 24px; padding: 0 12px; font: inherit; font-size: 12px; color: var(--fg, #020202); cursor: pointer; background: var(--button-bg, #fcfcfc); border: 1px solid var(--border, #c4c4c4); border-radius: var(--radius, 5px); }',
        '.awp-auto-sync-btn:hover { border-color: var(--button-hover-border, #999999); }',
        '.awp-auto-sync-btn--primary { color: var(--fg-on-accent, #ffffff); background: var(--button-primary-bg, #306bec); border-color: var(--button-primary-bg, #306bec); }',
        '.awp-auto-sync-btn--primary:hover { background: var(--button-primary-hover-end, #306bec); border-color: var(--button-primary-hover-end, #306bec); }',
        '.awp-auto-sync-log-window { position: fixed; z-index: 1001; width: 760px; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); font-family: var(--font-ui, "Segoe UI", system-ui, sans-serif); }',
        '.awp-auto-sync-log-window .awp-auto-sync-log-panel { width: 100%; max-height: calc(100vh - 24px); }',
        '.awp-auto-sync-log-caption { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; background: var(--dialog-bg, #f0f0f0); border-bottom: 1px solid var(--border-subtle, #e4e4e4); cursor: move; -webkit-user-select: none; user-select: none; touch-action: none; }',
        '.awp-auto-sync-log-caption .awp-auto-sync-title { flex: 0 0 auto; font-size: 14px; }',
        '.awp-auto-sync-log-hint { flex: 1 1 auto; min-width: 0; overflow: hidden; font-size: 10px; color: var(--fg-faint, #afafaf); text-align: right; white-space: nowrap; text-overflow: ellipsis; }',
        '.awp-auto-sync-log-panel .awp-auto-sync-log-body { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; flex: 1 1 auto; min-height: 0; }',
        '.awp-auto-sync-log-panel .awp-auto-sync-log { box-sizing: border-box; height: 46vh; min-height: 180px; max-height: 55vh; margin: 0; padding: 8px 10px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.55; color: var(--fg, #020202); white-space: pre; word-break: normal; background: var(--canvas-inset, #ffffff); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 5px; -webkit-user-select: text; user-select: text; }',
        '.awp-auto-sync-log-panel .awp-auto-sync-log:focus { outline: none; border-color: var(--border-focus, #3b82f6); }',
        '.awp-auto-sync-log-note { font-size: 10px; color: var(--fg-faint, #afafaf); text-align: right; }',
    ].join(NL);

    /* ---------- Initialization ---------- */

    createDom();
    if (typeof api.addGlobalStyle === "function") {
        try { removeStyle = api.addGlobalStyle(CSS); } catch (err) { removeStyle = null; }
    }
    registerListeners();
    installMenuIntegration();
    startWorkerTimer();
    if (typeof api.registerSettingsOpener === "function") {
        try { api.registerSettingsOpener(openSettings); } catch (err) { /* ignore */ }
    }
    saveConfig();
    log("Auto Sync unofficial web port loaded (original desktop add-on id 501542723; not affiliated with Anki or the original authors)");
    log(describeLoadedConfig());
    if (config.enabled) {
        startCountdown(Date.now());
    } else {
        log("Automatic sync is disabled (advanced option)");
    }
    tickTimer = setInterval(tick, TICK_MS);
    tick();
    return dispose;
}
