/**
 * 隐藏鼠标指针（Hide Mouse Cursor）— 非官方自制网页版复刻，与 Anki 官方及原作无关。
 *
 * 对齐原桌面插件的「无计时器」行为：
 *   - 仅在适用范围（复习界面 / 全屏，按设置）内隐藏指针；有模态弹窗、窗口、菜单时显示指针；
 *   - 复习状态变化（显示答案、下一张、切卡）与 reviewer shown 事件时立即隐藏，不使用定时器；
 *   - 隐藏状态对应原插件安装在主窗口/应用上的全局事件过滤器：mousemove / pointermove 先恢复
 *     指针并放行，其余鼠标点击/释放/双击/滚轮/hover/触摸/右键菜单等事件在整个页面窗口被吞掉，
 *     隐藏瞬间清除 hover/tooltip；键盘快捷键不受影响；
 *   - 复习区域仍保留 CSS pointer-events 屏蔽（对应原插件只注入复习 webview 的样式盾）；
 *   - 鼠标移动（mousemove / pointermove，任意位置）是唯一恢复方式：立即显示指针并放行本次事件，
 *     之后保持可见直到下一次状态变化或适用范围变化；
 *   - 页面左下角小按钮与「工具 → Hide Cursor Settings…」菜单项均可打开设置面板；
 *   - 设置「仅全屏生效」「仅复习界面生效」两个开关，持久化到本地存储。
 *
 * 单文件 ES module，无外部依赖，不发起网络请求；禁用或卸载时清理全部 DOM、样式与监听器。
 */

export const manifest = {
    name: "隐藏鼠标指针（Hide Mouse Cursor）",
    version: "1.2.0",
    author: "用户自制网页版复刻（非官方）",
    description:
        "非官方自制网页版插件，与 Anki 官方及原作者无关。复习或全屏时自动隐藏鼠标指针，移动鼠标恢复，显示答案/切卡时重新隐藏；隐藏时全局吞掉鼠标点击/悬停/滚轮事件并清除悬停提示。提供左下角小按钮与 Tools 菜单设置入口，可设置仅复习界面、仅全屏时生效。复刻自 Hide Mouse Cursor (694959714)。",
};

const SLUG = "hide-mouse-cursor";
const ROOT_SELECTOR = '[data-awp="hide-mouse-cursor"]';
const HIDE_CLASS = "awp-hide-mouse-cursor-hidden";
const STORAGE_KEY = "ankiweb-ng.plugin.hide-mouse-cursor";

const STYLE_CSS = `
/* 仅在激活时（根元素带隐藏类）隐藏页面内指针；插件自身 UI 始终显示指针。 */
html.awp-hide-mouse-cursor-hidden,
html.awp-hide-mouse-cursor-hidden * {
    cursor: none !important;
}
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"],
html.awp-hide-mouse-cursor-hidden [data-awp="hide-mouse-cursor"] * {
    cursor: auto !important;
}
/* 隐藏状态下屏蔽复习内容区域的指针事件（对应原插件注入进复习页面的样式盾）。 */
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
        /* 存储损坏或不可用时回落到默认值 */
    }
    return cfg;
}

function saveConfig(cfg) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
        /* 写入失败时仅本次会话生效 */
    }
}

export default function setup(api) {
    if (typeof document === "undefined" || !document.documentElement) {
        return () => {};
    }

    const doc = document;
    const win = typeof window !== "undefined" ? window : null;
    const html = doc.documentElement;

    // 防御性清理：同一文档中若残留上一次注入的根节点或隐藏类，先移除。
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

    /* ---------------- 范围判定 ---------------- */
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

    /* ---------------- hover / tooltip 清理 ---------------- */
    function collectHovered(reviewer) {
        const list = [];
        if (!reviewer) return list;
        try {
            if (typeof reviewer.matches === "function" && reviewer.matches(":hover")) list.push(reviewer);
            const nodes = reviewer.querySelectorAll(":hover");
            for (const el of nodes) list.push(el);
        } catch {
            /* :hover 查询不可用时忽略 */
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
            // 对应原插件：向复习页面派发 (-9999,-9999) 的 mousemove 并触发 mouseleave/mouseout 清掉残留 hover/tooltip。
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

    /* ---------------- 显示 / 隐藏（无定时器） ---------------- */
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

    // 对应原插件 _apply_scope_change(initial)：
    //   不适用 / 有模态时显示指针；适用时仅 initial（profile 打开/初始进入）立即隐藏，
    //   其余 scope 变化保持当前状态（已隐藏保持隐藏，可见保持可见）。
    function applyScopeChange(initial = false) {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        if (initial && !hidden) hideNow();
    }

    // 对应原插件 _on_reviewer_shown：显示问题/答案（含切卡）时立即隐藏。
    function onReviewerShown() {
        if (disposed) return;
        if (!isApplicable()) {
            showCursor();
            return;
        }
        hideNow();
    }

    // 对应原插件 _on_state_change：适用范围内状态变化立即隐藏；离开适用范围时显示。
    function onStateChanged() {
        if (disposed) return;
        if (isApplicable()) hideNow();
        else showCursor();
    }

    function onProfileOpened() {
        if (disposed) return;
        applyScopeChange(true);
    }

    /* ---------------- 鼠标事件：移动恢复 / 隐藏时屏蔽 ---------------- */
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

    // 隐藏状态下 mouse/pointer 移动：立即恢复指针并放行本次事件（原插件 eventFilter 的 MouseMove 分支）。
    function onShowMouseEvent() {
        if (disposed || scrubbing) return;
        if (!hidden) return;
        showCursor();
    }

    // 隐藏状态下吞掉鼠标按下/释放/双击/滚轮/hover/触摸/右键菜单等事件（全局，等价原插件 eventFilter）。
    // 插件自身 UI 目标放行，避免设置入口被拦截；键盘触发的 click 激活（detail === 0）也放行。
    function onBlockMouseEvent(ev) {
        if (disposed || scrubbing || !hidden || !ev) return;
        // 键盘触发的 click 激活（detail === 0，非指针点击）放行，保证键盘可达性不受影响。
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

    /* rAF 合并 DOM 变更，重算范围 / 处理 reviewer shown 与 state change */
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

    /* ---------------- 设置界面 ---------------- */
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

    /* ---------------- Tools 菜单入口：注入「Hide Cursor Settings…」 ---------------- */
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
        btn.setAttribute("title", "Hide Cursor Settings…（非官方自制）");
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
        trigger.textContent = "隐藏指针";
        trigger.title = "隐藏鼠标指针设置（非官方自制插件）";
        trigger.setAttribute("aria-label", "隐藏鼠标指针设置");
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-expanded", "false");

        panel = doc.createElement("div");
        panel.className = "awp-hide-mouse-cursor-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "隐藏鼠标指针设置");
        panel.hidden = true;

        const head = doc.createElement("div");
        head.className = "awp-hide-mouse-cursor-head";
        const title = doc.createElement("span");
        title.className = "awp-hide-mouse-cursor-title";
        title.textContent = "隐藏鼠标指针";
        xBtn = doc.createElement("button");
        xBtn.type = "button";
        xBtn.className = "awp-hide-mouse-cursor-close";
        xBtn.textContent = "×";
        xBtn.setAttribute("aria-label", "关闭设置");
        head.append(title, xBtn);

        const rowReview = doc.createElement("label");
        rowReview.className = "awp-hide-mouse-cursor-row";
        reviewBox = doc.createElement("input");
        reviewBox.type = "checkbox";
        reviewBox.checked = !!config.only_review;
        const reviewText = doc.createElement("span");
        reviewText.textContent = "仅在复习界面生效";
        rowReview.append(reviewBox, reviewText);

        const rowFullscreen = doc.createElement("label");
        rowFullscreen.className = "awp-hide-mouse-cursor-row";
        fullscreenBox = doc.createElement("input");
        fullscreenBox.type = "checkbox";
        fullscreenBox.checked = !!config.only_fullscreen;
        const fullscreenText = doc.createElement("span");
        fullscreenText.textContent = "仅在全屏时生效";
        rowFullscreen.append(fullscreenBox, fullscreenText);

        const hint = doc.createElement("p");
        hint.className = "awp-hide-mouse-cursor-hint";
        hint.textContent = "鼠标移动即恢复指针；显示答案或切卡时再次隐藏。";

        const limit = doc.createElement("p");
        limit.className = "awp-hide-mouse-cursor-limit";
        limit.textContent =
            "网页版：隐藏时全局拦截鼠标点击/滚轮/hover（键盘不受影响）；浏览器原生 UI（地址栏/标签栏）无法隐藏指针。入口：左下角按钮或 工具 → Hide Cursor Settings…。";

        const foot = doc.createElement("div");
        foot.className = "awp-hide-mouse-cursor-foot";
        const disclaimer = doc.createElement("span");
        disclaimer.className = "awp-hide-mouse-cursor-disclaimer";
        disclaimer.textContent = "非官方自制 · 与官方无关";
        doneBtn = doc.createElement("button");
        doneBtn.type = "button";
        doneBtn.className = "awp-hide-mouse-cursor-done";
        doneBtn.textContent = "关闭";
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

    /* ---------------- 装配 ---------------- */
    buildUi();

    const offs = [];
    if (typeof api.on === "function") {
        try {
            offs.push(api.on("main:ready", onProfileOpened));
            offs.push(api.on("profile:changed", onProfileOpened));
            offs.push(api.on("screen:opened", onStateChanged));
            offs.push(api.on("reviewer:show-question", onReviewerShown));
            offs.push(api.on("reviewer:show-answer", onReviewerShown));
        } catch {
            /* 事件订阅失败时仍依靠 DOM 观察降级工作 */
        }
    }

    // 鼠标移动是唯一恢复方式；其余鼠标类事件在隐藏时被全局吞掉（等价原插件 eventFilter）。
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

    // 初始进入适用范围时立即隐藏（对应原插件 profile_did_open 的 initial 行为）。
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
