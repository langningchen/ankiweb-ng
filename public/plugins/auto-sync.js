/**
 * Auto Sync（自动同步）— 非官方自制网页版复刻
 *
 * 非官方自制网页版复刻，与 Anki 官方及原作者无关。
 * 原桌面插件：Auto Sync（桌面插件编号 501542723）。
 *
 * 对照原桌面插件逐项还原：
 *   - 选项：Sync after（分钟，默认 1）、When the program is idle, sync every（分钟，默认 10）、
 *     Strictly avoid interruptions (recommended)（默认开）、Show log ...、Close；
 *   - 行为：0.2 分钟倒计时检查 → 同步定时器（0.9 / 9.9 分钟，对应原版减去半个倒计时）→
 *     到点前检测联网（navigator.onLine 替代原版 TCP 探测）→ 优先调用 window.__ankiUi.syncNow()
 *     （主窗口被 screen-layer 覆盖也可用），仅在宿主的旧版本没有该钩子时回退点击工具栏同步按钮；
 *   - 暂停条件：Sync in progress、对话框/子窗口打开、主窗口有焦点、主窗口不在
 *     deckBrowser/overview（如复习中）；用户键鼠操作会停止同步定时器并重新倒计时；
 *   - 日志：原版同款文本（Loaded config / Waiting / Started sync timer / Can't start sync timer /
 *     User activity / Syncing / Sync initiated / Sync completed ...），以独立可拖动非模态的
 *     「Auto Sync Log」窗口显示（保留最近 100000 行；原版无上限，内存中累积）；
 *   - 后台：Web Worker 唤醒定时器 + visibilitychange/focus/online 恢复时立即补触发；
 *   - 入口：右上角状态徽标 + Tools 菜单注入的「Auto Sync Options ...」；
 *   - 设置保存在 localStorage: ankiweb-ng.plugin.auto-sync（交给宿主做媒体同步镜像）。
 */

export const manifest = {
    name: "Auto Sync（自动同步）",
    version: "3.0.0",
    author: "用户自制网页版复刻（非官方）",
    description:
        "非官方自制网页版插件，与 Anki 官方及原作者无关。按原桌面插件 Auto Sync（编号 501542723）逻辑自动同步：Sync after 操作后等待、空闲时按空闲间隔后台同步、Strictly avoid interruptions 在复习/打开窗口/主窗口有焦点时避开打断；通过宿主 window.__ankiUi.syncNow() 触发同步（旧宿主回退点击工具栏按钮），提供 Auto Sync Options 设置、独立可拖动 Auto Sync Log 日志窗口、Tools 菜单入口与状态徽标。",
};

export default function setup(ankiApi) {
    if (typeof document === "undefined" || !document.body) return () => {};
    const api = ankiApi && typeof ankiApi === "object" ? ankiApi : {};
    const SLUG = "auto-sync";
    const STORAGE_KEY = "ankiweb-ng.plugin.auto-sync";
    const SYNC_ACCOUNT_PREFIX = "ankiweb-ng.sync.";
    const DISCLAIMER = "非官方自制 · 与官方无关";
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

    /* ---------- 配置（localStorage: ankiweb-ng.plugin.auto-sync） ---------- */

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

    /* ---------- 基础工具 ---------- */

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

    /* ---------- 日志（原版同款文本，独立可拖动 Auto Sync Log 窗口显示） ---------- */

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

    /* ---------- 登录状态（只读宿主同步账户存储，用于在登录后恢复被挂起的自动同步） ---------- */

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

    /* ---------- 浏览器 DOM 条件（映射原版 is_good_state / aqt_dialogs / mw.state） ---------- */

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
        if (getSyncNowHook()) return "window.__ankiUi.syncNow()（宿主同步入口，屏幕遮挡时同样可用）";
        if (getToolbar()) return "回退：点击主窗口工具栏 [data-testid=\"toolbar-sync\"]（宿主未提供 syncNow）";
        return "不可用（无 window.__ankiUi.syncNow 且找不到工具栏同步按钮）";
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
            if (win.closest(".screen-layer")) continue;
            add(win.getAttribute("data-testid") || win.getAttribute("aria-label") || "");
        }
        const layers = doc.querySelectorAll(".ui-dialog-layer");
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            if (root && root.contains(layer)) continue;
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

    /* ---------- 原版状态机：0.2 分钟倒计时 ↔ 同步定时器 ---------- */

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
                notifyFailure("自动同步失败：" + truncate(errorMessage || "请检查同步账户或网络连接", 80));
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
        notifyFailure("自动同步未能启动，请检查同步状态或登录。");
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

    /* ---------- 状态描述与徽标 ---------- */

    function resultLabel(result) {
        if (!result) return "";
        if (result.type === "synced") return result.status === "no-changes" ? "成功（无变化）" : "成功";
        if (result.type === "error") return "失败";
        if (result.type === "cancelled") return "已取消";
        if (result.type === "login") return "需登录";
        if (result.type === "ended") return "已结束";
        return "";
    }

    function shortReasonFrom(reason, mwState) {
        if (reason.indexOf("Sync in progress") === 0) return "同步中";
        if (reason.indexOf("Login required") === 0) return "需登录";
        if (reason.indexOf("Windows are open") === 0) return "对话框/窗口";
        if (reason.indexOf("Main Window has focus") === 0) return "主窗口有焦点";
        if (reason.indexOf("Main Window is not on deck browser") === 0) return mwState === "review" ? "复习中" : "非牌组/概览";
        if (reason.indexOf("Sync trigger is not available") === 0) return "触发入口不可用";
        if (reason.indexOf("Idle threshold") === 0) return "未到空闲阈值";
        return "已暂停";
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
            badgeMeta = "已停用";
            stateLine = "已停用（高级选项：Enable automatic sync）";
            nextLine = "—";
        } else if (hostSyncing || phase === "syncing") {
            state = "syncing";
            badgeMeta = "同步中…";
            stateLine = "同步进行中";
            nextLine = "同步结束后按空闲间隔继续";
        } else if (loginRequired || phase === "hold") {
            state = "login";
            badgeMeta = "需登录";
            stateLine = "已暂停：需要登录同步账号";
            nextLine = "登录后自动恢复（检测到同步账户后重新计时）";
        } else if (phase === "waiting") {
            state = "active";
            nextAt = timerEndsAt;
            badgeMeta = "下次 " + formatCountdown(timerEndsAt - now);
            stateLine = "自动同步计时中（" + (activitySinceSync ? "Sync after" : "空闲间隔") + "，等待 " + formatTimeoutMinutes(timerTimeoutMs) + " minutes）";
            nextLine = formatClock(timerEndsAt) + "（" + formatCountdown(timerEndsAt - now) + " 后）";
        } else if (phase === "countdown") {
            if (reasons.length > 0) {
                state = "paused";
                badgeMeta = shortReasonFrom(reasons[0], mwState) + " · 检查 " + formatCountdown(countdownEndsAt - now);
                stateLine = "已暂停：" + reasons.join("；");
                nextLine = "每 0.2 分钟重试检查（" + formatClock(countdownEndsAt) + "）";
            } else {
                state = "active";
                nextAt = countdownEndsAt + timeoutMs;
                badgeMeta = "下次 " + formatCountdown(nextAt - now);
                stateLine = "准备开始计时（" + (activitySinceSync ? "Sync after" : "空闲间隔") + "）";
                nextLine = formatClock(nextAt) + "（" + formatCountdown(nextAt - now) + " 后）";
            }
        } else {
            state = "active";
            badgeMeta = "下次 —";
            stateLine = "未知状态";
            nextLine = "—";
        }
        if (config.enabled && state === "active" && lastResult && lastResult.type === "error" && now - lastResult.at < 600000) {
            state = "error";
        }
        const lastLine = lastResult
            ? formatClock(lastResult.at) + " " + resultLabel(lastResult) +
              (lastResult.status && lastResult.status !== lastResult.type && lastResult.type !== "login" ? "（" + lastResult.status + "）" : "") +
              (lastResult.error ? " — " + truncate(lastResult.error, 80) : "")
            : "尚未同步";
        let reasonLine;
        if (state === "paused" || state === "login") reasonLine = reasons.join("；");
        else if (state === "syncing" || hostSyncing || phase === "syncing") reasonLine = reasons.length > 0 ? reasons.join("；") : "Sync in progress";
        else if (phase === "waiting") reasonLine = reasons.length > 0 ? "计时中（原版逻辑：开始计时后不再检查这些条件）：" + reasons.join("；") : "无";
        else reasonLine = reasons.length > 0 ? reasons.join("；") : "无";
        const online = hasInternetConnection();
        const networkLine = online
            ? "在线/未知（navigator.onLine = true 或不可用；无法进行原版 TCP 探测，失败以宿主同步结果为准）"
            : "离线（navigator.onLine = false；原版 TCP 探测的浏览器替代）";
        const triggerLine = describeTriggerMethod();
        const subText = lastResult
            ? "上次 " + formatClock(lastResult.at) + " " + resultLabel(lastResult) + " · " + DISCLAIMER
            : "尚未同步 · " + DISCLAIMER;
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
                "Auto Sync 自动同步 — 非官方自制网页版复刻",
                "非官方自制，与 Anki 官方及原作者无关。",
                "状态：" + stateLine,
                "下次同步：" + nextLine,
                "上次同步：" + lastLine,
                "跳过原因：" + reasonLine,
                "配置：Sync after " + config.syncTimeout + " 分钟 / 空闲每 " + config.idleSyncTimeout + " 分钟 / Strictly avoid interruptions " + onOff(config.strictlyAvoidInterruptions),
                "网络：" + networkLine,
                "触发方式：" + triggerLine,
                "点击打开 Auto Sync Options",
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
        badge.setAttribute("aria-label", "自动同步状态：" + info.badgeMeta + "。点击打开设置。非官方自制，与官方无关。");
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

    /* ---------- 设置弹层（Auto Sync Options） ---------- */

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
                        '<span class="awp-auto-sync-tag">非官方自制</span>' +
                        '<button type="button" class="awp-auto-sync-close" data-awp-action="close" aria-label="关闭设置" title="Close">×</button>' +
                    '</div>' +
                    '<p class="awp-auto-sync-lead">原桌面插件 Auto Sync（编号 501542723）的非官方网页版复刻。按原版逻辑自动同步：操作后等待 Sync after、空闲时按空闲间隔后台同步；Strictly avoid interruptions 会在复习、打开窗口或主窗口有焦点时避免打断。</p>' +
                    '<form class="awp-auto-sync-form" autocomplete="off" novalidate>' +
                        '<div class="awp-auto-sync-option">' +
                            '<label for="awp-auto-sync-sync-timeout" title="How many minutes after you have last interacted with Anki the program will wait to start the sync">Sync after</label>' +
                            '<span class="awp-auto-sync-control"><input id="awp-auto-sync-sync-timeout" type="number" data-awp-field="syncTimeout" min="1" max="99" step="1" inputmode="numeric" title="How many minutes after you have last interacted with Anki the program will wait to start the sync" /><span class="awp-auto-sync-suffix" data-awp-suffix="syncTimeout">minutes</span></span>' +
                        '</div>' +
                        '<p class="awp-auto-sync-help">How many minutes after you have last interacted with Anki the program will wait to start the sync（最后一次与 Anki 交互后等待多少分钟再开始同步；默认 1 分钟）。</p>' +
                        '<div class="awp-auto-sync-option">' +
                            '<label for="awp-auto-sync-idle-timeout" title="While you are not using Anki, the program will keep syncing in the background">When the program is idle, sync every</label>' +
                            '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-timeout" type="number" data-awp-field="idleSyncTimeout" min="1" max="99" step="1" inputmode="numeric" title="While you are not using Anki, the program will keep syncing in the background" /><span class="awp-auto-sync-suffix" data-awp-suffix="idleSyncTimeout">minutes</span></span>' +
                        '</div>' +
                        '<p class="awp-auto-sync-help">While you are not using Anki, the program will keep syncing in the background（空闲时每隔多少分钟在后台同步一次；默认 10 分钟）。</p>' +
                        '<label class="awp-auto-sync-check awp-auto-sync-strict" title="Will not auto sync if cards are being reviewed, the card browser or similar windows are open, or the main window has focus"><input type="checkbox" data-awp-field="strictlyAvoidInterruptions" /><span>Strictly avoid interruptions (recommended)</span></label>' +
                        '<p class="awp-auto-sync-help">Will not auto sync if cards are being reviewed, the card browser or similar windows are open, or the main window has focus (isn\'t minimized or in the background)（复习卡片、打开浏览等窗口、或主窗口有焦点/未最小化时不会自动同步）。</p>' +
                    '</form>' +
                    '<details class="awp-auto-sync-advanced">' +
                        '<summary>高级选项（网页版附加，默认保持原版行为）</summary>' +
                        '<div class="awp-auto-sync-advanced-body">' +
                            '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="enabled" /><span>Enable automatic sync（启用自动同步）</span></label>' +
                            '<div class="awp-auto-sync-option">' +
                                '<label for="awp-auto-sync-idle-threshold">空闲阈值（秒）</label>' +
                                '<span class="awp-auto-sync-control"><input id="awp-auto-sync-idle-threshold" type="number" data-awp-field="idleThresholdSec" min="0" max="3600" step="5" inputmode="numeric" /><span class="awp-auto-sync-suffix">秒</span></span>' +
                            '</div>' +
                            '<p class="awp-auto-sync-help">0 = 关闭（与原版一致）。大于 0 时，最近该秒数内有过键鼠操作则暂不开始同步计时。</p>' +
                            '<label class="awp-auto-sync-check"><input type="checkbox" data-awp-field="notifyOnFailure" /><span>同步失败时提示一次（网页版附加；成功后重置）</span></label>' +
                            '<div><button type="button" class="awp-auto-sync-link" data-awp-action="reset">恢复默认设置</button></div>' +
                        '</div>' +
                    '</details>' +
                    '<div class="awp-auto-sync-status" data-role="status">' +
                        '<div class="awp-auto-sync-status-line"><span>当前状态</span><span data-role="status-state">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>下次同步</span><span data-role="status-next">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>上次同步</span><span data-role="status-last">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>跳过原因</span><span data-role="status-reason">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>网络</span><span data-role="status-network">—</span></div>' +
                        '<div class="awp-auto-sync-status-line"><span>触发方式</span><span data-role="status-trigger">—</span></div>' +
                    '</div>' +
                    '<div class="awp-auto-sync-limits">' +
                        '<strong>说明/限制：</strong>' +
                        '<ul>' +
                            '<li>唯一无法实现的是原版的裸 TCP 联网探测（8.8.8.8:53）：浏览器不能发起裸 TCP 连接，这里改用 navigator.onLine 判断离线，并由宿主同步结果兜底。</li>' +
                            '<li>同步触发优先调用宿主 window.__ankiUi.syncNow()（打开添加/浏览/统计等子窗口、主窗口被 screen-layer 覆盖时同样可用）；仅当宿主未提供该钩子时回退点击主窗口工具栏 [data-testid="toolbar-sync"]，两者都没有时跳过并按原版 0.2 分钟节奏重试。</li>' +
                            '<li>Show log ... 打开原版风格的独立「Auto Sync Log」窗口：可拖动标题栏移动、非模态（日志窗口自身不设遮罩层，也不阻挡主窗口；下方的 Auto Sync Options 仍保持原版模态），只读、不换行、自动滚动到底部；日志保存在内存中，最多保留最近 100000 行（原版不设上限），不写入 localStorage/媒体同步。</li>' +
                            '<li>浏览器后台标签页的定时器会被节流：这里额外使用 Web Worker 唤醒定时器，并在 visibilitychange/focus/online 恢复时立即补触发（仍遵守原版的严格模式/空闲/活动状态机）；若浏览器整体冻结页面，同步可能延迟。</li>' +
                            '<li>主窗口焦点判定映射为页面可见、document.hasFocus() 且焦点不在对话框/窗口；主窗口界面映射 data-view=decks→deckBrowser、overview、review；未登录时 syncNow 只弹登录层，检测到后进入 Login required 挂起直到登录/同步成功（网页防刷屏适配）。</li>' +
                            '<li>原版 Tools 菜单项「Auto Sync Options ...」在 Tools 菜单打开时注入（data-testid="menu-auto-sync-options"）；若宿主菜单结构变更则使用右上角徽标入口。</li>' +
                        '</ul>' +
                    '</div>' +
                '</div>' +
                '<div class="ui-window__footer awp-auto-sync-footer">' +
                    '<div class="awp-auto-sync-note"><span>' + DISCLAIMER + '</span><span class="awp-auto-sync-note-sub">原桌面插件 Auto Sync 的非官方网页版复刻</span></div>' +
                    '<div class="awp-auto-sync-actions">' +
                        '<button type="button" class="awp-auto-sync-btn" data-awp-action="sync-now">Sync now（立即同步）</button>' +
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
                '<div class="awp-auto-sync-log-caption" data-role="log-caption" title="拖动标题栏移动 Auto Sync Log 窗口">' +
                    '<h2 class="awp-auto-sync-title" id="awp-auto-sync-log-title">Auto Sync Log</h2>' +
                    '<span class="awp-auto-sync-tag">非官方自制</span>' +
                    '<span class="awp-auto-sync-log-hint">可拖动 · 非模态窗口</span>' +
                    '<button type="button" class="awp-auto-sync-close" data-awp-action="close-log" aria-label="关闭日志" title="Close">×</button>' +
                '</div>' +
                '<div class="ui-window__body awp-auto-sync-log-body">' +
                    '<pre class="awp-auto-sync-log" data-role="log" tabindex="0" aria-label="Auto Sync Log"></pre>' +
                    '<div class="awp-auto-sync-log-note">' + DISCLAIMER + ' · 只读日志（最多保留最近 100000 行）</div>' +
                '</div>' +
                '<div class="ui-window__footer awp-auto-sync-footer">' +
                    '<div class="awp-auto-sync-note"><span>' + DISCLAIMER + '</span><span class="awp-auto-sync-note-sub">关闭 Auto Sync Options 时会一并关闭日志</span></div>' +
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
        if (root && dialogLayer) root.appendChild(dialogLayer);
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

    /* ---------- Tools 菜单入口：注入「Auto Sync Options ...」 ---------- */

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
        btn.setAttribute("title", "Auto Sync Options ...（非官方自制）");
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

    /* ---------- 后台唤醒：Worker 定时器 + 可见性/焦点恢复补触发 ---------- */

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

    /* ---------- 事件与清理 ---------- */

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
                    '<span class="awp-auto-sync-badge__label">自动同步</span>' +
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

    /* ---------- 样式 ---------- */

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

    /* ---------- 初始化 ---------- */

    createDom();
    if (typeof api.addGlobalStyle === "function") {
        try { removeStyle = api.addGlobalStyle(CSS); } catch (err) { removeStyle = null; }
    }
    registerListeners();
    installMenuIntegration();
    startWorkerTimer();
    saveConfig();
    log("Auto Sync 非官方自制网页版已加载（原桌面插件编号 501542723，与 Anki 官方及原作者无关）");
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
