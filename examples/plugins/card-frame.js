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
    name: "Sample: Card Border",
    version: "1.0.0",
    author: "Anki Web NG",
    description: "Adds a border to review and preview cards via addCardStyle (requires the host card-injection wiring).",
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
