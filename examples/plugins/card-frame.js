/**
 * Anki Web NG sample plugin: card frame.
 *
 * Demonstrates the card injection API: api.addCardStyle(css) registers CSS
 * that the host appends to rendered card HTML (review / preview) through
 * getPluginCardCss(). The style disappears when the plugin is disabled or
 * deleted.
 *
 * Host wiring (see docs/PLUGINS.md): cardHtml / CardPreviewDialog need to
 * append `<style>${getPluginCardCss()}</style>` (and each
 * getPluginCardScripts() entry as a <script>) inside the card document.
 */
export const manifest = {
    name: "示例：卡片边框",
    version: "1.0.0",
    author: "Anki Web NG",
    description: "通过 addCardStyle 为复习与预览卡片添加边框（需宿主接线卡片注入接口）。",
};

export default function setup(ankiApi) {
    const removeCardStyle = ankiApi.addCardStyle(`
        .card {
            border: 2px solid #306bec !important;
            border-radius: 10px !important;
            padding: 14px 18px !important;
            box-sizing: border-box;
        }
        .card.nightMode,
        .card.night_mode {
            border-color: #7aa7ff !important;
        }
    `);

    return () => {
        removeCardStyle();
    };
}
