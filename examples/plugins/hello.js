/**
 * Anki Web NG sample plugin: Hello.
 *
 * Single-file ES module:
 *   - `manifest` is optional (name/version/author/description).
 *   - default export is `setup(ankiApi)`; return a function to dispose.
 *
 * Install from Tools → Plugins → "安装示例插件" (or pick this file with
 * "安装本地插件…").
 */
export const manifest = {
    name: "示例：Hello",
    version: "1.0.0",
    author: "Anki Web NG",
    description: "安装后显示欢迎提示，并给页面添加一条全局样式。",
};

export default async function setup(ankiApi) {
    // Toast: uses the host toast when wired, otherwise a built-in fallback toast.
    ankiApi.notify(`Hello from ${ankiApi.manifest.name}！`, "success");

    // Global CSS lives in a <style data-anki-plugin="..."> element and is removed
    // automatically when this plugin is disabled or deleted.
    const removeStyle = ankiApi.addGlobalStyle(`
        .anki-plugin-hello-banner {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 1px 8px;
            border-radius: 999px;
            font-size: 11px;
            color: #1d4ed8;
            background: rgba(37, 99, 235, 0.1);
            border: 1px solid rgba(37, 99, 235, 0.25);
        }
    `);

    // Host events (emitted by the app once wired, or from the devtools bridge):
    //   window.ankiWebPlugins?.emit("main:ready", {})
    const offReady = ankiApi.on("main:ready", () => {
        ankiApi.notify("插件已就绪：Hello 正在运行。", "info");
    });

    // Sample plugin API usage for card injection (read by the host card renderer):
    //   getPluginCardCss() / getPluginCardScripts()
    // Nothing is injected here to keep this sample unobtrusive.

    return () => {
        offReady();
        removeStyle();
    };
}
