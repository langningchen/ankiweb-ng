/**
 * Anki Web NG sample plugin: Hello.
 *
 * Single-file ES module:
 *   - `manifest` is optional (name/version/author/description).
 *   - default export is `setup(ankiApi)`; return a function to dispose.
 *
 * Install from Tools → Plugins → "Install Sample Plugins" (or pick this file
 * with "Install Local Plugin…").
 */
export const manifest = {
    name: "Sample: Hello",
    version: "1.0.0",
    author: "Anki Web NG",
    description: "Shows a welcome toast after installation and adds a global page style.",
};

export default async function setup(ankiApi) {
    // Toast: uses the host toast when wired, otherwise a built-in fallback toast.
    ankiApi.notify(`Hello from ${ankiApi.manifest.name}!`, "success");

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
        ankiApi.notify("Plugin ready: Hello is running.", "info");
    });

    // Sample plugin API usage for card injection (read by the host card renderer):
    //   getPluginCardCss() / getPluginCardScripts()
    // Nothing is injected here to keep this sample unobtrusive.

    return () => {
        offReady();
        removeStyle();
    };
}
