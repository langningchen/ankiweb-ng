import { useAppStore } from "./store";
import { getUndoStatus, redo, undo } from "@/features/study";
import { emitPluginEvent } from "@/features/plugins";
import { isInstalledPwa, promptPwaInstall } from "./pwa";

/** Small shared commands used by both the menu bar and global shortcuts. */

let zoomLevel = 1;

function applyZoom(): void {
    // `zoom` on the root element scales fixed-position portals as well.
    document.documentElement.style.zoom = zoomLevel === 1 ? "" : String(zoomLevel);
}

export function zoomIn(): void {
    zoomLevel = Math.min(2, Math.round((zoomLevel + 0.1) * 10) / 10);
    applyZoom();
}

export function zoomOut(): void {
    zoomLevel = Math.max(0.6, Math.round((zoomLevel - 0.1) * 10) / 10);
    applyZoom();
}

export function resetZoom(): void {
    zoomLevel = 1;
    applyZoom();
}

export function getZoom(): number {
    return zoomLevel;
}

export function toggleFullscreen(): void {
    const state = useAppStore.getState();
    const next = !state.fullscreen;
    state.setFullscreen(next);
    try {
        if (next && !document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.().catch(() => undefined);
        } else if (!next && document.fullscreenElement) {
            void document.exitFullscreen?.().catch(() => undefined);
        }
    } catch {
        /* The browser may reject fullscreen without a user gesture; the state flag still toggles. */
    }
}

export async function installAppAction(): Promise<void> {
    const state = useAppStore.getState();
    if (isInstalledPwa()) {
        state.notify("Anki 已经作为应用安装。", "info");
        return;
    }
    const outcome = await promptPwaInstall();
    if (outcome !== "unavailable") return;
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const ios =
        /iPad|iPhone|iPod/.test(ua) ||
        (ua.includes("Macintosh") && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
    state.notify(
        ios
            ? "在 Safari 中点击分享按钮，然后选择“添加到主屏幕”即可安装 Anki。"
            : "请使用浏览器菜单中的“安装应用”（Chrome / Edge 地址栏或菜单），或浏览器右上角的安装图标安装 Anki。",
        "info",
    );
}

export function exitAction(): void {
    useAppStore.getState().exitApp();
}

export async function undoAction(): Promise<void> {
    const state = useAppStore.getState();
    // Inside the reviewer, let the feature's own undo flow refresh the queue.
    if (state.view === "review") {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
        return;
    }
    try {
        const status = await getUndoStatus();
        if (!status.undo) {
            state.notify("没有可撤销的操作。");
            return;
        }
        const result = await undo();
        emitPluginEvent("undo:done", { scope: "app", direction: "undo", operation: result.operation ?? null });
        state.notify(result.operation ? `已撤销：${result.operation}` : "已撤销。", "info");
        useAppStore.setState({ deckDataLoaded: false });
        await useAppStore.getState().refreshAll();
    } catch (err) {
        state.notify(`撤销失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
}

export async function redoAction(): Promise<void> {
    const state = useAppStore.getState();
    if (state.view === "review") {
        window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
        );
        return;
    }
    try {
        const status = await getUndoStatus();
        if (!status.redo) {
            state.notify("没有可恢复的操作。");
            return;
        }
        const result = await redo();
        emitPluginEvent("redo:done", { scope: "app", direction: "redo", operation: result.operation ?? null });
        state.notify(result.operation ? `已重做：${result.operation}` : "已重做。", "info");
        useAppStore.setState({ deckDataLoaded: false });
        await useAppStore.getState().refreshAll();
    } catch (err) {
        state.notify(`重做失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
}

export function addonsAction(): void {
    // 工具 → 插件: browser JS plugins dialog (features/plugins).
    useAppStore.getState().openDialog("addons");
}

export function openHelp(): void {
    try {
        window.open("https://docs.ankiweb.net/", "_blank", "noopener,noreferrer");
    } catch {
        /* popup blocked */
    }
    useAppStore.getState().notify("正在新标签页中打开帮助文档。");
}

export function openSupport(): void {
    try {
        window.open("https://ankiweb.net/donate", "_blank", "noopener,noreferrer");
    } catch {
        /* popup blocked */
    }
    useAppStore.getState().notify("正在新标签页中打开「支持 Anki」。");
}
