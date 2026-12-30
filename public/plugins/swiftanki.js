/**
 * SwiftAnki 快捷键复刻（浏览器单文件插件）
 * 非官方自制网页版复刻，与 Anki 官方及原作无关。
 *
 * 复刻对象：SwiftAnki 在牌组浏览页提供的键盘操作与相关钩子（进入视图聚焦/焦点移回主内容区、选择同步、原生快捷键与 Enter 避让）。
 * 仅使用公开的插件 API 与页面 DOM，不修改宿主代码，不发起外部请求。
 */

export const manifest = {
    name: "SwiftAnki 快捷键复刻（非官方）",
    version: "1.2.0",
    author: "用户自制网页版复刻（非官方）",
    description:
        "非官方自制网页版插件，与 Anki 官方及原作者无关。复刻 SwiftAnki 的牌组浏览快捷键：↑/↓（小键盘 8/2、K/J）切换牌组，←/→（小键盘 4/6、H/L）折叠或展开当前牌组，O 打开当前牌组选项菜单（重命名、选项、导出、删除），S/Enter 打开当前牌组，D 回到牌组列表，A 添加笔记，B 浏览当前牌组，T 统计当前牌组，Y 同步；对齐原版焦点移回主视图与 Enter 统一处理，附带快捷键说明面板、说明与限制及停用开关。",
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
    { keys: ["↑", "小键盘 8", "K"], label: "上一个牌组" },
    { keys: ["↓", "小键盘 2", "J"], label: "下一个牌组" },
    { keys: ["←", "→", "小键盘 4 / 6", "H / L"], label: "折叠 / 展开当前牌组" },
    { keys: ["O"], label: "当前牌组选项菜单" },
    { keys: ["S", "Enter", "小键盘 Enter"], label: "打开当前牌组" },
    { keys: ["D"], label: "回到牌组列表" },
    { keys: ["A"], label: "添加笔记" },
    { keys: ["B"], label: "浏览当前牌组" },
    { keys: ["T"], label: "统计当前牌组" },
    { keys: ["Y"], label: "同步" },
];

const CSS = [
    ".awp-swiftanki-root { position: fixed; right: 16px; bottom: 92px; z-index: 900; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font-family: var(--font-ui, system-ui, -apple-system, 'Segoe UI', sans-serif); font-size: var(--fs-ui, 12px); color: var(--fg, #020202); }",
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
/* 纯辅助函数                                                          */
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
        /* 存储不可用或内容损坏时回落默认值 */
    }
    return { enabled: true };
}

function savePrefs(enabled) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled: !!enabled }));
    } catch (err) {
        /* 忽略写入失败（隐私模式、配额不足） */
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
    /* 极旧浏览器缺少 KeyboardEvent.code 时退回 event.key */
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
        /* 忽略滚动失败 */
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
/* 插件主体                                                            */
/* ------------------------------------------------------------------ */

export default function setup(api) {
    if (!api || typeof api !== "object") {
        return function noop() {};
    }

    const doc = document;
    const win = window;

    /* 清理可能残留的同名 UI（例如热重载异常中断时）。 */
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
        fabVisible: false,
        seenDeckBrowser: false,
        pendingScroll: false,
        lastRowSignature: null,
    };

    let wantId = null;       /* 本地锁定的目标牌组（等待后端/刷新确认） */
    let syncedId = null;     /* 最近一次已同步到后端的牌组 */
    let activeRun = null;    /* 正在执行的切换牌组流程 */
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

    /* 当前行已经是应用选中的牌组时无需重复 RPC；否则请求切换并同步到后端 */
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

    /* 选中牌组是否已确认写入后端/应用，决定是否可使用 deck:current 查询 */
    function selectionConfirmed(id) {
        if (lastSyncOk && syncedId === id) return true;
        const rows = getDeckRows();
        for (let i = 0; i < rows.length; i += 1) {
            if (parseDeckId(rows[i]) === id) return rows[i].classList.contains("is-current");
        }
        return false;
    }

    /* 对应原版 mw.web.setFocus() / focus_did_change：
       焦点容器是主内容区（非激活容器，类似桌面主 webview；无该节点时退回牌组浏览容器）。 */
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

    /* ---------------- 选择同步 ---------------- */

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
            /* 应用状态已经追上目标牌组 */
            for (let i = 0; i < rows.length; i += 1) {
                if (rows[i].classList.contains(LOCAL_CLASS)) rows[i].classList.remove(LOCAL_CLASS);
            }
            clearWant();
            return;
        }
        /* 乐观高亮：把旧行上的 is-current 移除，目标行用本地高亮类 */
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            if (row === target) continue;
            if (row.classList.contains("is-current")) row.classList.remove("is-current");
            if (row.classList.contains(LOCAL_CLASS)) row.classList.remove(LOCAL_CLASS);
        }
        if (!target.classList.contains(LOCAL_CLASS)) target.classList.add(LOCAL_CLASS);

        /* RPC 已成功但应用状态还没追上来时，补发一次刷新（最多两次） */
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
                        safeNotify("SwiftAnki：同步当前牌组失败，已仅在本地高亮所选牌组。", "error");
                    }
                    break;
                }
            } else {
                /* 没有真实核心（demo/mock）时，走应用自带的 Shift+点击选中牌组路径 */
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
            /* 与原插件一致：没有选中行时默认选中第一行 */
            row = rows[0];
            selectRow(rows, row);
        }
        return row;
    }

    /* ---------------- 快捷键动作 ---------------- */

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
                /* 原版在牌组浏览页重绘后会再次把当前牌组 ±3 行滚动到可视区 */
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
        safeNotify("SwiftAnki：未找到当前牌组的打开入口。", "error");
    }

    /* 对应原插件 KeyO：先选中当前牌组，再触发当前行的选项（齿轮）入口。
       原版点击选项链接会弹出牌组选项菜单；网页版同一入口也是 重命名 / 选项 / 导出 / 删除，
       菜单支持方向键与 Enter，打开期间快捷键自动停用。 */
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
                /* fallthrough：降级为直接打开牌组选项 */
            }
        }
        try {
            api.openWindow("deckOptions", { deckId: id });
            return;
        } catch (err) {
            /* fallthrough */
        }
        safeNotify("SwiftAnki：无法打开当前牌组选项。", "error");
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
            safeNotify("SwiftAnki：无法打开添加窗口。", "error");
        }
    }

    async function openBrowse() {
        const cur = await prepareCurrent();
        if (!cur) return;
        /* 桌面版 mw.onBrowse() 默认按 deck:current 过滤；仅在同步未确认时退回按牌组名查询 */
        const query = selectionConfirmed(cur.id) ? CURRENT_SEARCH : deckQueryFor(cur.row);
        try {
            api.openWindow("browse", { initialSearch: query });
            return;
        } catch (err) {
            /* fallthrough */
        }
        if (!clickSelector('[data-testid="toolbar-browse"]')) {
            safeNotify("SwiftAnki：无法打开浏览窗口。", "error");
        }
    }

    async function openStats() {
        const cur = await prepareCurrent();
        if (!cur) return;
        /* 桌面版 mw.onStats() 以当前选中牌组打开「牌组」范围；同步未确认时退回按牌组名查询 */
        const query = selectionConfirmed(cur.id) ? CURRENT_SEARCH : deckQueryFor(cur.row);
        try {
            api.openWindow("stats", { search: query });
            return;
        } catch (err) {
            /* fallthrough */
        }
        if (!clickSelector('[data-testid="toolbar-stats"]')) {
            safeNotify("SwiftAnki：无法打开统计窗口。", "error");
        }
    }

    async function syncNow() {
        const cur = await prepareCurrent();
        if (!cur) return;
        const btn = doc.querySelector('[data-testid="toolbar-sync"]');
        if (!btn) {
            safeNotify("SwiftAnki：未找到同步按钮。", "error");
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
        /* 对应原版回到牌组浏览页后重新把当前行滚动到可视区 */
        if (opened && isDeckBrowserVisible()) scheduleScrollToCurrent();
    }

    /* ---------------- 面板与按钮 ---------------- */

    function updateFab() {
        if (!fab) return;
        fab.classList.toggle("is-paused", !state.enabled);
        fab.title = state.enabled
            ? "SwiftAnki 快捷键说明（非官方自制）"
            : "SwiftAnki 快捷键已暂停（点击查看或重新启用）";
        if (toggleInput) toggleInput.checked = state.enabled;
    }

    function setPanel(open, restoreFocus) {
        state.panelOpen = !!open;
        if (panel) panel.hidden = !state.panelOpen;
        if (fab) fab.setAttribute("aria-expanded", state.panelOpen ? "true" : "false");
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
        } else if (restoreFocus && fab) {
            try {
                fab.focus({ preventScroll: true });
            } catch (err) {
                /* ignore */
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
        fabText.textContent = "快捷键";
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
        panel.setAttribute("aria-label", "SwiftAnki 快捷键说明（非官方自制）");
        panel.setAttribute("tabindex", "-1");
        panel.hidden = true;

        const head = doc.createElement("div");
        head.className = "awp-swiftanki-panel__head";
        const title = doc.createElement("span");
        title.className = "awp-swiftanki-panel__title";
        title.textContent = "SwiftAnki 快捷键";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "awp-swiftanki-close";
        closeBtn.setAttribute("aria-label", "关闭快捷键说明");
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
        toggleText.textContent = "启用牌组浏览快捷键";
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
        noteTitle.textContent = "说明与限制";
        note.appendChild(noteTitle);
        const notes = doc.createElement("ul");
        notes.className = "awp-swiftanki-notes";
        [
            "仅在牌组浏览页生效；输入框或可编辑区域、已打开菜单/弹窗/其它窗口、按住 Ctrl/Alt/Meta/Shift 或输入法组合时不触发。",
            "切换行会同步当前牌组（SetCurrentDeck）。原版在选中行变化后禁用桌面原生 A/S/D/T/B/Y 快捷键以免冲突；网页版在牌组浏览页直接接管这些键并在动作前同步当前牌组，效果一致。",
            "O 打开与原版相同的牌组选项菜单（重命名 / 选项 / 导出 / 删除），可用方向键与 Enter 选择；菜单不可用时退化为直接打开牌组选项。",
            "浏览（B）与统计（T）以当前牌组（deck:current）打开，对应原版 mw.onBrowse()/mw.onStats()；添加（A）会预选当前牌组；同步失败时退回按牌组名查询。",
            "原版进入牌组浏览页及焦点落到工具栏/底栏时会把焦点移回主视图（mw.web.setFocus()/focus_did_change）；网页版对应把焦点放到主内容区（非激活容器），焦点落到工具栏/底栏/菜单栏时移回主内容区。牌组浏览页内 Enter/S 等由插件统一 preventDefault 处理，不会触发聚焦链接/按钮的网页原生激活；输入框/可编辑区域、菜单、弹窗与其它窗口仍按原版忽略。",
            "滚动范围与原版一致（当前行上下各 3 行，平滑滚动），边界处做钳制以规避原版负索引；无真实核心（mock）时改用应用的 Shift+点击选择路径；同步失败时仅保留本地高亮。",
            "停用后恢复应用原有行为（A/B/D/T/Y 等仍可用，O/S/Enter 不再接管）。",
        ].forEach(function (text) {
            const li = doc.createElement("li");
            li.textContent = text;
            notes.appendChild(li);
        });
        note.appendChild(notes);

        const foot = doc.createElement("div");
        foot.className = "awp-swiftanki-foot";
        foot.textContent = "非官方自制 · 与官方无关";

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

    /* ---------------- 视图观察 ---------------- */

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
            /* 原版 state_did_change：进入 deckBrowser 时 mw.web.setFocus() */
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
            /* 原版每次牌组浏览页重绘都会重新注入脚本，500ms 后滚动当前牌组 ±3 行 */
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

    /* ---------------- 事件处理 ---------------- */

    function onPointerDown(e) {
        if (disposed) return;
        const target = e.target;
        if (state.panelOpen && root && !(target instanceof Node && root.contains(target))) {
            closePanel(false);
        }
        if (target instanceof Element && target.closest('[data-testid="deck-browser"] tr.deck-row')) {
            /* 用户主动点击牌组行：以应用自身的选择为准 */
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
        /* 原版 focus_did_change：焦点落到工具栏/底栏（网页版含菜单栏/状态栏）时切回主视图，
           避免 Enter 等快捷键被这些控件截获 */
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
        /* 原版在牌组浏览页始终由插件处理 Enter/S（键位统一 preventDefault，不触发聚焦链接/按钮的原生激活）；
           仅本插件自己的浮层按钮（如帮助按钮）保留原生激活，方便键盘打开帮助面板 */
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

    /* ---------------- 初始化与清理 ---------------- */

    buildUi();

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
