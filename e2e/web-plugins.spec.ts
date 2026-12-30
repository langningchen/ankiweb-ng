import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, startReviewOfDefaultDeck, trackErrors } from "./helpers";

const PLUGIN_FILES = [
    "auto-sync.js",
    "enhance-main-window.js",
    "fsrs-helper.js",
    "hide-mouse-cursor.js",
    "progress-bar.js",
    "review-heatmap.js",
    "swiftanki.js",
    "toggle-front-back.js",
];

test.describe("unofficial web-plugin ports", () => {
    test("install all 8 from /plugins/*.js; deck-browser and review features work without errors", async ({ page }) => {
        test.setTimeout(300_000);
        const tracker = trackErrors(page);
        await gotoApp(page);

        // ---------------------------------------------------------------- install
        await openMenuItem(page, "menubar-tools", "menu-addons");
        const addonsDialog = page.getByTestId("dialog-addons");
        await expect(addonsDialog).toBeVisible();
        const origin = new URL(page.url()).origin;
        const items = page.locator('[data-testid^="plugin-item-"]');
        for (const [index, file] of PLUGIN_FILES.entries()) {
            await addonsDialog.getByTestId("plugin-url-open").click();
            const urlDialog = page.getByTestId("dialog-plugin-url");
            await expect(urlDialog).toBeVisible();
            await urlDialog.getByTestId("plugin-url-input").fill(`${origin}/plugins/${file}`);
            await expect(urlDialog.getByTestId("plugin-install-url")).toBeEnabled({ timeout: 30_000 });
            await urlDialog.getByTestId("plugin-install-url").click();
            await expect(urlDialog).toHaveCount(0, { timeout: 30_000 });
            await expect(items).toHaveCount(index + 1, { timeout: 30_000 });
            await expect(addonsDialog.locator('[data-testid^="plugin-error-"]')).toHaveCount(0);
        }
        await expect(addonsDialog).toContainText("Auto Sync");
        await expect(addonsDialog).toContainText("Enhance main window");
        await addonsDialog.getByTestId("plugin-close").click();
        await expect(addonsDialog).toHaveCount(0);

        // Progress Bar: original QDockWidget-style bar docked in the deck browser.
        await expect(page.locator('[data-testid="deck-browser"] > [data-awp="progress-bar"]')).toBeVisible({ timeout: 15_000 });

        // -------------------------------------------------------- deck browser UI
        // Enhance main window: injected columns + settings panel.
        await expect(page.getByTestId("awp-enhance-main-window-entry")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('table.deck-table[data-awp-emw="1"]')).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('thead th[data-awp-emw-col]').first()).toBeVisible();
        await page.getByTestId("awp-enhance-main-window-entry").click();
        const emwPanel = page.locator('[data-awp-emw-panel="1"]');
        await expect(emwPanel).toBeVisible();
        await expect(emwPanel).toContainText("Unofficial");
        await expect(emwPanel.locator("[data-awp-json-input]")).toBeVisible();
        await expect(emwPanel.locator("[data-awp-col-drag]").first()).toBeVisible();
        await emwPanel.locator(".awp-enhance-main-window-close").click();
        await expect(emwPanel).toHaveCount(0);

        // Review Heatmap: panel + SVG grid + settings modal.
        await expect(page.locator("#awp-rh-root")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator("#awp-rh-root")).toContainText("Unofficial", { timeout: 20_000 });
        await expect(page.locator("#awp-rh-root svg")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-awp-rh="nav-prev"]').first()).toBeVisible();
        await expect(page.locator('[data-awp-rh="nav-next"]').first()).toBeVisible();
        await page.locator('[data-awp-rh="open-settings"]').first().click();
        const rhModal = page.locator("[data-awp-rh-modal]");
        await expect(rhModal).toBeVisible();
        await expect(rhModal).toContainText("Unofficial");
        await rhModal.locator('[aria-label="Close settings"]').click();
        await expect(rhModal).toHaveCount(0);
        // Support/contribution modal + Snanki mini-game (Shift+click the heart button).
        const contribBtn = page.locator('[data-awp-rh="contrib"]').first();
        await expect(contribBtn).toBeVisible();
        await contribBtn.click();
        const contribModal = page.locator('[data-awp-rh-modal][data-awp-rh-modal-kind="contrib"]');
        await expect(contribModal).toBeVisible();
        await expect(contribModal).toContainText("Unofficial");
        await contribModal.locator('[aria-label="Close contributions & support"]').click();
        await expect(contribModal).toHaveCount(0);
        await contribBtn.click({ modifiers: ["Shift"] });
        const snanki = page.locator("[data-awp-rh-snanki]");
        await expect(snanki).toBeVisible();
        await page.locator('[data-awp-rh="snanki-close"]').click();
        await expect(snanki).toHaveCount(0);

        // SwiftAnki: help panel, and S opens the current deck.
        await expect(page.locator('[data-awp="swiftanki"]')).toBeVisible();
        await page.locator('[data-awp-fab="swiftanki"]').click();
        const swPanel = page.locator("#awp-swiftanki-panel");
        await expect(swPanel).toBeVisible();
        await expect(swPanel).toContainText("Unofficial");
        await swPanel.locator('[aria-label="Close shortcut help"]').click();
        await expect(swPanel).toBeHidden();
        await page.keyboard.press("s");
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('[data-testid="overview-view"] > [data-awp="progress-bar"]')).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 15_000 });

        // Auto Sync: status badge + settings dialog.
        const syncBadge = page.getByTestId("awp-auto-sync-badge");
        await expect(syncBadge).toBeVisible({ timeout: 10_000 });
        await syncBadge.click();
        const syncDialog = page.getByTestId("awp-auto-sync-dialog");
        await expect(syncDialog).toBeVisible();
        await expect(syncDialog).toContainText("Unofficial");
        await syncDialog.locator('[data-awp-action="close"]').first().click();
        await expect(page.getByTestId("awp-auto-sync-layer")).toHaveCount(0);

        // Tools menu entries injected by Auto Sync / Hide Mouse Cursor / FSRS Helper.
        await page.getByTestId("menubar-tools").click();
        await expect(page.getByTestId("menu-auto-sync-options")).toBeVisible({ timeout: 10_000 });
        await expect(page.getByTestId("menu-hide-cursor-settings")).toBeVisible({ timeout: 10_000 });
        await expect(page.getByTestId("menu-fsrs-panel")).toBeVisible({ timeout: 10_000 });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("menubar-tools-menu")).toHaveCount(0);

        // FSRS Helper: FAB + panel (no reschedule action executed).
        await expect(page.getByTestId("awp-fsrs-helper-fab")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("awp-fsrs-helper-fab").click();
        const fsrsPanel = page.getByTestId("awp-fsrs-helper-panel");
        await expect(fsrsPanel).toBeVisible();
        await expect(fsrsPanel).toContainText("Unofficial");
        await expect(fsrsPanel).toContainText("Reschedule");
        await expect(fsrsPanel).toContainText("Steps Stats");
        // The panel loads deck scope/stats asynchronously and blocks closing while busy.
        await expect(fsrsPanel.locator(".awp-fsrs-helper-close")).toBeEnabled({ timeout: 15_000 });
        // Exercise the read-only Steps Stats SQL path (AnkidroidService.RunDbCommand) once.
        await fsrsPanel.locator('[data-action="compute-steps-stats"]').click();
        await expect(fsrsPanel).toContainText(/No review records|Steps Stats failed/, { timeout: 15_000 });
        await expect(fsrsPanel).not.toContainText("Steps Stats failed");
        await expect(fsrsPanel.locator(".awp-fsrs-helper-close")).toBeEnabled({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("awp-fsrs-helper-layer")).toHaveCount(0);

        // Add a card so Browse/Stats have data, then verify FSRS Stats injection + Target R column.
        await addNote(page, "Browse Target R card", "Back");
        await page.getByTestId("toolbar-stats").click();
        await expect(page.getByTestId("window-stats")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("stats-grid")).toBeVisible({ timeout: 30_000 });
        const fsrsStats = page.getByTestId("awp-fsrs-helper-stats");
        await expect(fsrsStats).toBeVisible({ timeout: 20_000 });
        await expect(fsrsStats).toContainText(/True Retention|FSRS|保留率/i);
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("browse-panel")).toBeVisible();
        await expect(page.locator('[data-testid^="browse-row-"]').first()).toBeVisible({ timeout: 30_000 });
        const targetRHeader = page.locator('[data-awp-fsrs-col="th"]').first();
        await expect(targetRHeader).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('[data-awp-fsrs-col="td"]').first()).toBeVisible({ timeout: 15_000 });
        // Target R column supports client-side sorting through the host sort hook.
        await targetRHeader.click();
        await expect(targetRHeader).toHaveAttribute("data-awp-fsrs-sorted", /asc|desc/, { timeout: 10_000 });
        await expect(page.locator('[data-awp-fsrs-col="td"]').first()).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 15_000 });

        // Hide Mouse Cursor: settings panel; turn off only_fullscreen for the review test.
        const hmcTrigger = page.locator('[data-awp="hide-mouse-cursor"] .awp-hide-mouse-cursor-btn');
        await expect(hmcTrigger).toBeVisible();
        await hmcTrigger.click();
        const hmcPanel = page.locator(".awp-hide-mouse-cursor-panel");
        await expect(hmcPanel).toBeVisible();
        await expect(hmcPanel).toContainText("Unofficial");
        const fullscreenBox = hmcPanel.locator("label", { hasText: "Only when fullscreen" }).locator('input[type="checkbox"]');
        await fullscreenBox.uncheck();
        await expect(fullscreenBox).not.toBeChecked();
        await hmcPanel.locator(".awp-hide-mouse-cursor-close").click();
        await expect(hmcPanel).toBeHidden();

        // ------------------------------------------------------------- review flow
        await addNote(page, "Web plugin front", "Web plugin back");
        await startReviewOfDefaultDeck(page);
        const reviewer = page.getByTestId("reviewer");
        await expect(reviewer).toHaveAttribute("data-phase", "question", { timeout: 20_000 });

        // Progress bar: visible in the reviewer and settings panel opens/closes.
        const progressRoot = page.locator('[data-awp="progress-bar"]');
        await expect(progressRoot).toBeVisible({ timeout: 15_000 });
        await expect(progressRoot).toContainText(/Left \d+ cards/, { timeout: 10_000 });
        // Hide Mouse Cursor hides the cursor and shields the reviewer until the first mouse move
        // (original add-on behavior); move the mouse like a real user before clicking the gear.
        await page.mouse.move(640, 420);
        await page.locator(".awp-pb-gear").click();
        const pbPanel = page.locator('[data-awp="progress-bar-panel"]');
        await expect(pbPanel).toBeVisible();
        await expect(pbPanel).toContainText("Unofficial");
        await pbPanel.locator(".awp-pb-panel-close").click();
        await expect(pbPanel).toHaveCount(0);

        // Toggle front/back: c shows the answer; c again returns to the question via the host hook.
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "answer", { timeout: 10_000 });
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
        await expect(reviewer).not.toHaveClass(/awp-toggle-front-back--preview/);
        await expect(page.locator('[data-awp="toggle-front-back"]')).toHaveCount(0);
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "answer", { timeout: 10_000 });

        // Hide Mouse Cursor (original behavior): hides immediately on reviewer state changes; the
        // first mouse move shows it again and no timer re-hides it.
        const htmlRoot = page.locator("html");
        await expect(htmlRoot).toHaveClass(/awp-hide-mouse-cursor-hidden/, { timeout: 10_000 });
        await page.mouse.move(500, 400);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);
        await page.waitForTimeout(1500);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
        await expect(htmlRoot).toHaveClass(/awp-hide-mouse-cursor-hidden/, { timeout: 10_000 });
        await page.mouse.move(520, 420);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);

        tracker.expectClean();
    });
});
