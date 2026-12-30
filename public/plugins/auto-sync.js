/**
 * Auto Sync — unofficial web port.
 *
 * Unofficial web port. Not affiliated with Anki or the original authors.
 * Original desktop add-on: Auto Sync (add-on id 501542723).
 *
 * Mirrors the original add-on's options and scheduling: Sync after / idle interval,
 * Strictly avoid interruptions, Show log ..., Close and Tools menu entries.
 * Settings render inside the host-owned settings dialog (registerSettingsPanel); no main-window UI is added.
 * Sync is triggered via window.__ankiUi.syncNow() when available (falling back to the
 * toolbar sync button); settings live in localStorage key ankiweb-ng.plugin.auto-sync.
 */

export const manifest = {
    name: "Auto Sync",
    version: "3.1.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on Auto Sync (501542723). Not affiliated with Anki or the original authors. Auto-syncs after Sync after minutes or on the idle interval and avoids interrupting reviews, open windows, or a focused main window.",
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
    let lastStatusSignature = "";
    let loginCache = { value: "unknown", at: 0 };
    let tickTimer = 0;
    let timerWorker = null;
    let timerWorkerUrl = null;
    let renderedLogCount = 0;
    let logEl = null;
    let formEls = null;
    let suffixEls = null;
    let statusEls = null;
    let activeSettingsCleanup = null;
    let openLogRequested = false;
    let offHandlers = [];
    let listeners = [];
    let removeStyle = null;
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
            const firstNum = (values) => {
                for (let i = 0; i < values.length; i++) {
                    const v = values[i];
                    if (typeof v === "number" && Number.isFinite(v)) return v;
                    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
                }
                return undefined;
            };
            const firstBool = (values, d) => {
                for (let i = 0; i < values.length; i++) {
                    if (typeof values[i] === "boolean") return values[i];
                }
                return d;
            };
            const syncRaw = firstNum([parsed.syncTimeout, parsed.syncIntervalMin, parsed["sync timeout"]]);
            const idleRaw = firstNum([parsed.idleSyncTimeout, parsed.idleIntervalMin, parsed["idle sync timeout"]]);
            const strictRaw = firstBool([parsed.strictlyAvoidInterruptions, parsed["strictly avoid interruptions"]], base.strictlyAvoidInterruptions);
            return {
                syncTimeout: clampInt(syncRaw, base.syncTimeout, 1, 99),
                idleSyncTimeout: clampInt(idleRaw, base.idleSyncTimeout, 1, 99),
                strictlyAvoidInterruptions: strictRaw,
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
        if (getSyncNowHook()) return "window.__ankiUi.syncNow()";
        if (getToolbar()) return "Toolbar sync button (fallback)";
        return "Unavailable";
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
            if (typeof win.closest === "function" && win.closest('[data-testid="dialog-plugin-settings"]')) continue;
            if (win.closest(".screen-layer")) continue;
            add(win.getAttribute("data-testid") || win.getAttribute("aria-label") || "");
        }
        const layers = doc.querySelectorAll(".ui-dialog-layer");
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            if (layer.querySelector('[data-testid="dialog-plugin-settings"]')) continue;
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

    /* ---------- Status description ---------- */

    function resultLabel(result) {
        if (!result) return "";
        if (result.type === "synced") return result.status === "no-changes" ? "succeeded (no changes)" : "succeeded";
        if (result.type === "error") return "failed";
        if (result.type === "cancelled") return "cancelled";
        if (result.type === "login") return "login required";
        if (result.type === "ended") return "ended";
        return "";
    }

    function computeStatus(now) {
        const reasons = getSkipReasons(now);
        const hostSyncing = syncInProgress || hostSyncingUi();
        const timeoutMs = activitySinceSync ? syncTimeoutMs() : idleTimeoutMs();
        let stateLine;
        let nextLine;
        if (!config.enabled) {
            stateLine = "Disabled";
            nextLine = "—";
        } else if (hostSyncing || phase === "syncing") {
            stateLine = "Syncing...";
            nextLine = "Idle interval after sync";
        } else if (loginRequired || phase === "hold") {
            stateLine = "Login required";
            nextLine = "Resumes after login";
        } else if (phase === "waiting") {
            stateLine = "Timer running (" + (activitySinceSync ? "Sync after" : "idle interval") + ", " + formatTimeoutMinutes(timerTimeoutMs) + " min)";
            nextLine = formatClock(timerEndsAt) + " (" + formatCountdown(timerEndsAt - now) + ")";
        } else if (phase === "countdown") {
            if (reasons.length > 0) {
                stateLine = "Paused: " + reasons.join("; ");
                nextLine = "Retry every 0.2 min (" + formatClock(countdownEndsAt) + ")";
            } else {
                const nextAt = countdownEndsAt + timeoutMs;
                stateLine = "Preparing (" + (activitySinceSync ? "Sync after" : "idle interval") + ")";
                nextLine = formatClock(nextAt) + " (" + formatCountdown(nextAt - now) + ")";
            }
        } else {
            stateLine = "Unknown";
            nextLine = "—";
        }
        const lastLine = lastResult
            ? formatClock(lastResult.at) + " " + resultLabel(lastResult) +
              (lastResult.status && lastResult.status !== lastResult.type && lastResult.type !== "login" ? " (" + lastResult.status + ")" : "") +
              (lastResult.error ? " — " + truncate(lastResult.error, 80) : "")
            : "Never synced";
        let reasonLine;
        if (phase === "waiting") reasonLine = reasons.length > 0 ? "Timer running (not re-checked): " + reasons.join("; ") : "None";
        else reasonLine = reasons.length > 0 ? reasons.join("; ") : "None";
        const online = hasInternetConnection();
        const networkLine = online ? "Online/unknown (navigator.onLine)" : "Offline (navigator.onLine = false)";
        const triggerLine = describeTriggerMethod();
        return {
            stateLine: stateLine,
            nextLine: nextLine,
            lastLine: lastLine,
            reasonLine: reasonLine,
            networkLine: networkLine,
            triggerLine: triggerLine,
        };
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
        if (disposed || !settingsOpen) return;
        renderStatusPanel(computeStatus(Date.now()));
    }

    /* ---------- Host settings panel (inner content only) ---------- */

    function renderSettingsPanel(container, ctx) {
        if (disposed || !container) return function () {};
        settingsOpen = true;
        lastStatusSignature = "";
        logOpen = false;
        logEl = null;
        renderedLogCount = 0;
        const wrap = doc.createElement("div");
        wrap.className = "awp-auto-sync-settings";
        wrap.setAttribute("data-awp", SLUG);
        wrap.setAttribute("data-testid", "awp-auto-sync-dialog");
        wrap.innerHTML =
            '<form class="awp-auto-sync-form" autocomplete="off" novalidate>' +
                '<div class="awp-auto-sync-row">' +
                    '<label for="awp-auto-sync-sync-timeout" title="How many minutes after you have last interacted with Anki the program will wait to start the sync">Sync after</label>' +
                    '<span class="awp-auto-sync-control"><input id="awp-auto-sync-sync-timeout" type="number" data-awp-field="syncTimeout" min="1" max="99" step="1" inputmode="numeric" title="How many minutes after you have last interacted with Anki the program will wait to start the sync" /><span class="awp-auto-sync-suffix" data-awp-suffix="syncTimeout">minutes</span></span>' +
                '</div>' +
                '<div class="awp-auto-sync-row">' +
                    '<label for="awp-auto-sync-idle-timeout" title="While you are not using Anki, the program will keep syncing in the background">When the program is idle, sync every</label>' +
                    '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-timeout" type="number" data-awp-field="idleSyncTimeout" min="1" max="99" step="1" inputmode="numeric" title="While you are not using Anki, the program will keep syncing in the background" /><span class="awp-auto-sync-suffix" data-awp-suffix="idleSyncTimeout">minutes</span></span>' +
                '</div>' +
                '<label class="awp-auto-sync-check awp-auto-sync-strict" title="Will not auto sync if cards are being reviewed, the card browser or similar windows are open, or the main window has focus"><input type="checkbox" data-awp-field="strictlyAvoidInterruptions" /><span>Strictly avoid interruptions (recommended)</span></label>' +
            '</form>' +
            '<details class="awp-auto-sync-more">' +
                '<summary>More</summary>' +
                '<div class="awp-auto-sync-more-body">' +
                    '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="enabled" /><span>Enable auto sync</span></label>' +
                    '<div class="awp-auto-sync-row">' +
                        '<label for="awp-auto-sync-idle-threshold">Idle threshold (s)</label>' +
                        '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-threshold" type="number" data-awp-field="idleThresholdSec" min="0" max="3600" step="5" inputmode="numeric" /><span class="awp-auto-sync-suffix">sec</span></span>' +
                    '</div>' +
                    '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="notifyOnFailure" /><span>Notify on failure</span></label>' +
                    '<div class="awp-auto-sync-status" data-role="status">' +
                        '<div class="awp-auto-sync-status-line"><span>Current state</span><span data-role="status-state">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Next sync</span><span data-role="status-next">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Last sync</span><span data-role="status-last">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Skip reasons</span><span data-role="status-reason">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Network</span><span data-role="status-network">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>Trigger</span><span data-role="status-trigger">—</span></div>' +
                    '</div>' +
                    '<div class="awp-auto-sync-row-actions">' +
                        '<button type="button" class="awp-auto-sync-link" data-awp-action="sync-now">Sync now</button>' +
                        '<button type="button" class="awp-auto-sync-link" data-awp-action="reset">Reset defaults</button>' +
                    '</div>' +
                '</div>' +
            '</details>' +
            '<p class="awp-auto-sync-help">Browser note: raw TCP probe unavailable; uses navigator.onLine and host sync results.</p>' +
            '<div class="awp-auto-sync-actions">' +
                '<button type="button" class="awp-auto-sync-btn" data-awp-action="show-log">Show log ...</button>' +
            '</div>' +
            '<pre class="awp-auto-sync-log" data-testid="awp-auto-sync-log-dialog" data-role="log" tabindex="0" aria-label="Auto Sync Log" hidden></pre>' +
            '<div class="awp-auto-sync-note">' + DISCLAIMER + '</div>';
        container.appendChild(wrap);
        formEls = {
            syncTimeout: wrap.querySelector('[data-awp-field="syncTimeout"]'),
            idleSyncTimeout: wrap.querySelector('[data-awp-field="idleSyncTimeout"]'),
            strictlyAvoidInterruptions: wrap.querySelector('[data-awp-field="strictlyAvoidInterruptions"]'),
            enabled: wrap.querySelector('[data-awp-field="enabled"]'),
            idleThresholdSec: wrap.querySelector('[data-awp-field="idleThresholdSec"]'),
            notifyOnFailure: wrap.querySelector('[data-awp-field="notifyOnFailure"]'),
        };
        suffixEls = {
            syncTimeout: wrap.querySelector('[data-awp-suffix="syncTimeout"]'),
            idleSyncTimeout: wrap.querySelector('[data-awp-suffix="idleSyncTimeout"]'),
        };
        statusEls = {
            state: wrap.querySelector('[data-role="status-state"]'),
            next: wrap.querySelector('[data-role="status-next"]'),
            last: wrap.querySelector('[data-role="status-last"]'),
            reason: wrap.querySelector('[data-role="status-reason"]'),
            network: wrap.querySelector('[data-role="status-network"]'),
            trigger: wrap.querySelector('[data-role="status-trigger"]'),
        };
        const form = wrap.querySelector(".awp-auto-sync-form");
        const logPanel = wrap.querySelector('[data-role="log"]');
        const showLogBtn = wrap.querySelector('[data-awp-action="show-log"]');
        let cleaned = false;

        function setLogVisible(visible) {
            if (!logPanel) return;
            logOpen = !!visible;
            if (logOpen) {
                logEl = logPanel;
                logPanel.hidden = false;
                renderLog();
                if (showLogBtn) showLogBtn.textContent = "Hide log";
            } else {
                logPanel.hidden = true;
                if (showLogBtn) showLogBtn.textContent = "Show log ...";
                logOpen = false;
                logEl = null;
            }
        }

        function onClick(ev) {
            const target = ev.target;
            if (!(target instanceof Element)) return;
            const actionEl = target.closest("[data-awp-action]");
            if (!actionEl || !wrap.contains(actionEl)) return;
            const action = actionEl.getAttribute("data-awp-action");
            if (action === "show-log") setLogVisible(!logOpen);
            else if (action === "sync-now") manualSync();
            else if (action === "reset") resetToDefaults();
        }

        function onChange(ev) {
            onFormChange(ev);
        }

        function onInput(ev) {
            onFormInput(ev);
        }

        function onSubmit(ev) {
            ev.preventDefault();
        }

        wrap.addEventListener("click", onClick);
        if (form) {
            form.addEventListener("change", onChange);
            form.addEventListener("input", onInput);
            form.addEventListener("submit", onSubmit);
        }
        writeForm();
        refreshUI();
        const cleanup = function () {
            if (cleaned) return;
            cleaned = true;
            try { wrap.removeEventListener("click", onClick); } catch (err) { /* ignore */ }
            if (form) {
                try { form.removeEventListener("change", onChange); } catch (err) { /* ignore */ }
                try { form.removeEventListener("input", onInput); } catch (err) { /* ignore */ }
                try { form.removeEventListener("submit", onSubmit); } catch (err) { /* ignore */ }
            }
            if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
            if (activeSettingsCleanup === cleanup) activeSettingsCleanup = null;
            settingsOpen = false;
            logOpen = false;
            logEl = null;
            formEls = null;
            suffixEls = null;
            statusEls = null;
        };
        activeSettingsCleanup = cleanup;
        if (openLogRequested) {
            openLogRequested = false;
            setLogVisible(true);
        }
        return cleanup;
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

    function onFormInput(ev) {
        updateSuffixes();
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (!target.matches("[data-awp-field]")) return;
        const field = target.getAttribute("data-awp-field");
        if (field !== "syncTimeout" && field !== "idleSyncTimeout" && field !== "idleThresholdSec") return;
        const raw = String(target.value).trim();
        if (raw === "") return;
        const value = Number(raw);
        if (!Number.isInteger(value)) return;
        if (field === "idleThresholdSec") {
            if (value < 0 || value > 3600) return;
        } else if (value < 1 || value > 99) {
            return;
        }
        applyForm();
    }

    function onFormChange(ev) {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (!target.matches("[data-awp-field]")) return;
        applyForm();
    }


    function manualSync() {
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

    /* ---------- Tools menu (host-grouped under Auto Sync) ---------- */

    function openHostSettings() {
        try {
            if (typeof api.openSettings === "function") api.openSettings();
        } catch (err) { /* ignore */ }
    }

    function registerToolsMenu() {
        if (typeof api.registerToolsMenu !== "function") return;
        try {
            api.registerToolsMenu([
                { id: "options", label: "Options...", testId: "menu-auto-sync-options", onSelect: function () { openLogRequested = false; openHostSettings(); } },
                { id: "show-log", label: "Show log...", testId: "menu-auto-sync-log", onSelect: function () { openLogRequested = true; openHostSettings(); } },
            ]);
        } catch (err) { /* ignore */ }
    }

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

    function dispose() {
        if (disposed) return;
        disposed = true;
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = 0;
        }
        stopWorkerTimer();
        if (typeof activeSettingsCleanup === "function") {
            try { activeSettingsCleanup(); } catch (err) { /* ignore */ }
        }
        activeSettingsCleanup = null;
        for (let i = 0; i < listeners.length; i++) {
            const l = listeners[i];
            try { l.target.removeEventListener(l.type, l.handler, l.options); } catch (err) { /* ignore */ }
        }
        listeners = [];
        for (let i = 0; i < offHandlers.length; i++) {
            try { offHandlers[i](); } catch (err) { /* ignore */ }
        }
        offHandlers = [];
        if (typeof removeStyle === "function") {
            try { removeStyle(); } catch (err) { /* ignore */ }
        }
        settingsOpen = false;
        logOpen = false;
        logEl = null;
        formEls = null;
        suffixEls = null;
        statusEls = null;
    }

    /* ---------- Styles ---------- */

    const CSS = [
        '.awp-auto-sync-settings { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 520px; font-family: var(--font-ui, "Segoe UI", system-ui, sans-serif); font-size: 12px; color: var(--fg, #020202); }',
        '.awp-auto-sync-form { display: flex; flex-direction: column; gap: 8px; }',
        '.awp-auto-sync-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }',
        '.awp-auto-sync-row > label { font-size: 12px; color: var(--fg, #020202); }',
        '.awp-auto-sync-control { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }',
        '.awp-auto-sync-control input[type="number"] { box-sizing: border-box; width: 76px; height: 24px; padding: 0 6px; font: inherit; font-size: 12px; color: var(--fg, #020202); background: var(--canvas-inset, #ffffff); border: 1px solid var(--border, #c4c4c4); border-radius: var(--radius-xs, 3px); }',
        '.awp-auto-sync-control input[type="number"]:focus { outline: none; border-color: var(--border-focus, #3b82f6); }',
        '.awp-auto-sync-suffix { min-width: 48px; font-size: 11px; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-check { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--fg, #020202); cursor: pointer; }',
        '.awp-auto-sync-check input { margin: 0; accent-color: var(--accent, #2f73e5); }',
        '.awp-auto-sync-strict { font-weight: 600; }',
        '.awp-auto-sync-more { padding: 6px 10px 8px; border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 6px; }',
        '.awp-auto-sync-more > summary { font-size: 11px; font-weight: 700; color: var(--fg-subtle, #737373); cursor: pointer; }',
        '.awp-auto-sync-more-body { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }',
        '.awp-auto-sync-status { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; font-size: 11px; line-height: 1.5; background: var(--canvas-inset, #ffffff); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 6px; }',
        '.awp-auto-sync-status-line { display: flex; justify-content: space-between; gap: 10px; }',
        '.awp-auto-sync-status-line > span:first-child { flex: 0 0 auto; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-status-line > span:last-child { min-width: 0; color: var(--fg, #020202); text-align: right; word-break: break-word; }',
        '.awp-auto-sync-row-actions { display: flex; align-items: center; gap: 12px; }',
        '.awp-auto-sync-link { padding: 0; font: inherit; font-size: 11px; color: var(--fg-link, #1d4ed8); cursor: pointer; background: none; border: none; }',
        '.awp-auto-sync-link:hover { text-decoration: underline; }',
        '.awp-auto-sync-help { margin: 0; font-size: 11px; line-height: 1.5; color: var(--fg-subtle, #737373); }',
        '.awp-auto-sync-actions { display: flex; align-items: center; gap: 6px; }',
        '.awp-auto-sync-btn { appearance: none; height: 24px; padding: 0 12px; font: inherit; font-size: 12px; color: var(--fg, #020202); cursor: pointer; background: var(--button-bg, #fcfcfc); border: 1px solid var(--border, #c4c4c4); border-radius: var(--radius, 5px); }',
        '.awp-auto-sync-btn:hover { border-color: var(--button-hover-border, #999999); }',
        '.awp-auto-sync-log { box-sizing: border-box; width: 100%; height: 220px; margin: 0; padding: 8px 10px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.55; color: var(--fg, #020202); white-space: pre; word-break: normal; background: var(--canvas-inset, #ffffff); border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 5px; -webkit-user-select: text; user-select: text; }',
        '.awp-auto-sync-log:focus { outline: none; border-color: var(--border-focus, #3b82f6); }',
        '.awp-auto-sync-note { font-size: 10px; line-height: 1.4; color: var(--fg-faint, #9a9a9a); }',
    ].join(NL);

    /* ---------- Initialization ---------- */

    if (typeof api.addGlobalStyle === "function") {
        try { removeStyle = api.addGlobalStyle(CSS); } catch (err) { removeStyle = null; }
    }
    registerListeners();
    startWorkerTimer();
    if (typeof api.registerSettingsPanel === "function") {
        try { api.registerSettingsPanel(renderSettingsPanel); } catch (err) { /* ignore */ }
    }
    registerToolsMenu();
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
