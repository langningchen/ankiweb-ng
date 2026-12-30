import { expect, test, type Page } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, reloadApp as reloadStartup, startReviewOfDefaultDeck, trackErrors } from "./helpers";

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

/** Open Tools → <plugin name> → item; the host renders grouped plugin submenus. */
async function openToolsPluginItem(page: Page, pluginName: string, itemTestId: string): Promise<void> {
    await page.getByTestId("menubar-tools").click();
    const menu = page.getByTestId("menubar-tools-menu");
    await expect(menu).toBeVisible({ timeout: 10_000 });
    const row = menu.locator('[role="menuitem"]').filter({ hasText: pluginName }).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click();
    const item = page.getByTestId(itemTestId);
    await expect(item).toBeVisible({ timeout: 10_000 });
    await item.click();
    await expect(page.getByTestId("dialog-plugin-settings")).toBeVisible({ timeout: 10_000 });
}

async function closePluginSettings(page: Page): Promise<void> {
    await page.getByTestId("plugin-settings-close").click();
    await expect(page.getByTestId("dialog-plugin-settings")).toHaveCount(0, { timeout: 10_000 });
}

/** Open Add-ons → select a plugin → Config (host unified settings dialog). */
async function openPluginSettingsViaAddons(page: Page, pluginName: string): Promise<void> {
    await openMenuItem(page, "menubar-tools", "menu-addons");
    const addons = page.getByTestId("dialog-addons");
    await expect(addons).toBeVisible({ timeout: 15_000 });
    const item = addons.locator('[data-testid^="plugin-item-"]').filter({ hasText: pluginName }).first();
    await expect(item).toBeVisible({ timeout: 15_000 });
    await item.click();
    await expect(addons.getByTestId("plugin-settings")).toBeEnabled({ timeout: 10_000 });
    await addons.getByTestId("plugin-settings").click();
    await expect(page.getByTestId("dialog-plugin-settings")).toBeVisible({ timeout: 10_000 });
}

test.describe("unofficial web-plugin ports", () => {
    test("install all 8 from /plugins/*.js; unified host settings, grouped Tools menu and review features work without errors", async ({ page }) => {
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

        // Plugins must not draw their own buttons/badges/FABs on the main UI.
        await expect(page.getByTestId("awp-enhance-main-window-entry")).toHaveCount(0);
        await expect(page.getByTestId("awp-auto-sync-badge")).toHaveCount(0);
        await expect(page.getByTestId("awp-fsrs-helper-fab")).toHaveCount(0);
        await expect(page.locator('[data-awp="swiftanki"]')).toHaveCount(0);
        await expect(page.locator('[data-awp-fab="swiftanki"]')).toHaveCount(0);
        await expect(page.locator(".awp-hide-mouse-cursor-btn")).toHaveCount(0);
        await expect(page.getByTestId("awp-progress-bar-entry")).toHaveCount(0);
        await expect(page.locator(".awp-pb-gear")).toHaveCount(0);

        // Progress Bar: original QDockWidget-style bar docked in the deck browser.
        await expect(page.locator('[data-testid="deck-browser"] > [data-awp="progress-bar"]')).toBeVisible({ timeout: 15_000 });

        // -------------------------------------------------------- deck browser UI
        // Enhance main window: injected columns + host settings dialog via Tools submenu.
        await expect(page.locator('table.deck-table[data-awp-emw="1"]')).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('thead th[data-awp-emw-col]').first()).toBeVisible();
        await openToolsPluginItem(page, "Enhance main window", "menu-enhance-main-window-options");
        const emwPanel = page.locator('[data-awp-emw-panel="1"]');
        await expect(emwPanel).toBeVisible();
        await expect(page.getByTestId("dialog-plugin-settings")).toContainText("Enhance main window");
        await expect(emwPanel.locator("[data-awp-json-input]")).toBeVisible();
        await expect(emwPanel.locator("[data-awp-col-drag]").first()).toBeVisible();
        await closePluginSettings(page);
        await expect(emwPanel).toHaveCount(0);

        // Review Heatmap: original panel + SVG grid + host settings dialog via the gear.
        await expect(page.locator("#awp-rh-root")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator("#awp-rh-root")).toContainText("Unofficial", { timeout: 20_000 });
        await expect(page.locator("#awp-rh-root svg")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-awp-rh="nav-prev"]').first()).toBeVisible();
        await expect(page.locator('[data-awp-rh="nav-next"]').first()).toBeVisible();
        await page.locator('[data-awp-rh="open-settings"]').first().click();
        const rhSettings = page.locator('[data-testid="plugin-settings-content"] [data-awp-rh-settings="1"]');
        await expect(rhSettings).toBeVisible({ timeout: 10_000 });
        await expect(rhSettings).toContainText("Unofficial");
        await closePluginSettings(page);
        await expect(rhSettings).toHaveCount(0);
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

        // SwiftAnki: no main-UI button; settings open via Add-ons → Config; S opens the current deck.
        await openPluginSettingsViaAddons(page, "SwiftAnki");
        const swSettings = page.locator('[data-testid="plugin-settings-content"] [data-testid="awp-swiftanki-settings"]');
        await expect(swSettings).toBeVisible({ timeout: 10_000 });
        await expect(swSettings).toContainText("Unofficial");
        await expect(page.getByTestId("awp-swiftanki-enabled")).toBeChecked();
        await closePluginSettings(page);
        await page.keyboard.press("s");
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('[data-testid="overview-view"] > [data-awp="progress-bar"]')).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 15_000 });

        // Auto Sync: host settings dialog via Tools → Auto Sync → Options...
        await openToolsPluginItem(page, "Auto Sync", "menu-auto-sync-options");
        const syncDialog = page.getByTestId("awp-auto-sync-dialog");
        await expect(syncDialog).toBeVisible();
        await expect(syncDialog).toContainText("Unofficial");
        await closePluginSettings(page);
        await expect(syncDialog).toHaveCount(0);

        // Tools menu groups plugin entries under per-plugin submenus.
        await page.getByTestId("menubar-tools").click();
        const toolsMenu = page.getByTestId("menubar-tools-menu");
        await expect(toolsMenu).toBeVisible({ timeout: 10_000 });
        for (const name of ["Auto Sync", "Enhance main window", "FSRS Helper", "Hide Mouse Cursor", "Progress Bar", "Review Heatmap"]) {
            await expect(toolsMenu.locator('[role="menuitem"]').filter({ hasText: name }).first()).toBeVisible();
        }
        await expect(page.getByTestId("menu-auto-sync-options")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("menubar-tools-menu")).toHaveCount(0);

        // FSRS Helper: host settings dialog via Tools → FSRS Helper → Settings...
        await openToolsPluginItem(page, "FSRS Helper", "menu-fsrs-panel");
        const fsrsPanel = page.getByTestId("awp-fsrs-helper-panel");
        await expect(fsrsPanel).toBeVisible();
        await expect(fsrsPanel).toContainText("Unofficial");
        await expect(fsrsPanel).toContainText("Reschedule");
        await expect(fsrsPanel).toContainText("Steps Stats");
        // The panel loads deck scope/stats asynchronously.
        await expect(fsrsPanel.locator('[data-action="compute-steps-stats"]')).toBeEnabled({ timeout: 15_000 });
        // Exercise the read-only Steps Stats SQL path (AnkidroidService.RunDbCommand) once.
        await fsrsPanel.locator('[data-action="compute-steps-stats"]').click();
        await expect(fsrsPanel).toContainText(/No review records|Steps Stats failed/, { timeout: 15_000 });
        await expect(fsrsPanel).not.toContainText("Steps Stats failed");
        await closePluginSettings(page);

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
        await targetRHeader.click();
        await expect(targetRHeader).toHaveAttribute("data-awp-fsrs-sorted", /asc|desc/, { timeout: 10_000 });
        await expect(page.locator('[data-awp-fsrs-col="td"]').first()).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 15_000 });

        // Hide Mouse Cursor: 2 options in the unified host settings dialog.
        await openToolsPluginItem(page, "Hide Mouse Cursor", "menu-hide-cursor-settings");
        const hmcSettings = page.locator('[data-testid="plugin-settings-content"] [data-awp="hide-mouse-cursor"]');
        await expect(hmcSettings).toBeVisible();
        await expect(hmcSettings).toContainText("Unofficial");
        const fullscreenBox = page.getByTestId("hide-mouse-cursor-only-fullscreen");
        await expect(fullscreenBox).toBeChecked();
        await fullscreenBox.uncheck();
        await expect(fullscreenBox).not.toBeChecked();
        await closePluginSettings(page);

        // ------------------------------------------------------------- review flow
        await addNote(page, "Web plugin front", "Web plugin back");
        await startReviewOfDefaultDeck(page);
        const reviewer = page.getByTestId("reviewer");
        // Progress Bar: docked bar with remaining cards; clicking it opens the host settings dialog.
        const progressRoot = page.locator('[data-awp="progress-bar"]');
        await expect(progressRoot).toBeVisible({ timeout: 15_000 });
        await expect(progressRoot).toContainText(/Left \d+ cards/, { timeout: 10_000 });
        // Hide Mouse Cursor hides the cursor and shields the reviewer until the first mouse move
        // (original add-on behavior); move the mouse like a real user before clicking the bar.
        await page.mouse.move(640, 420);
        await progressRoot.locator(".awp-pb-track").first().click();
        const pbPanel = page.locator('[data-awp="progress-bar-panel"]');
        await expect(pbPanel).toBeVisible();
        await expect(pbPanel).toContainText("Unofficial");
        await closePluginSettings(page);
        await expect(pbPanel).toHaveCount(0);

        // Toggle front and back card: c switches the real phase; Ctrl+; also toggles.
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "answer", { timeout: 10_000 });
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "answer", { timeout: 10_000 });
        await expect(page.locator('[data-awp="toggle-front-back"]')).toHaveCount(0);
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "question", { timeout: 10_000 });

        // Hide Mouse Cursor: hides immediately on state changes; first mouse move shows it again and no timer re-hides it.
        const htmlRoot = page.locator("html");
        await expect(htmlRoot).toHaveClass(/awp-hide-mouse-cursor-hidden/, { timeout: 10_000 });
        await page.mouse.move(500, 400);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);
        await page.waitForTimeout(1500);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);
        await page.keyboard.press("c");
        await expect(reviewer).toHaveAttribute("data-phase", "answer", { timeout: 10_000 });
        await expect(htmlRoot).toHaveClass(/awp-hide-mouse-cursor-hidden/, { timeout: 10_000 });
        await page.mouse.move(520, 420);
        await expect(htmlRoot).not.toHaveClass(/awp-hide-mouse-cursor-hidden/);

        tracker.expectClean();
    });
});

test("plugin UI placement: heatmap below deck list, progress bar top overlay and no startup layout shift", async ({ page }) => {
    test.setTimeout(180_000);
    await page.context().addInitScript(() => {
        (window as any).__shifts = [];
        try {
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries() as any[]) {
                    if (!entry.hadRecentInput) (window as any).__shifts.push({ value: Number(entry.value), sources: (entry.sources || []).map((s: any) => (s.node && s.node.className) || "") });
                }
            }).observe({ type: "layout-shift", buffered: true });
        } catch {
            /* layout-shift unsupported */
        }
    });
    const tracker = trackErrors(page);
    await gotoApp(page);
    const origin = new URL(page.url()).origin;
    await openMenuItem(page, "menubar-tools", "menu-addons");
    const addonsDialog = page.getByTestId("dialog-addons");
    await expect(addonsDialog).toBeVisible();
    for (const file of ["progress-bar.js", "review-heatmap.js"]) {
        await addonsDialog.getByTestId("plugin-url-open").click();
        const urlDialog = page.getByTestId("dialog-plugin-url");
        await expect(urlDialog).toBeVisible();
        await urlDialog.getByTestId("plugin-url-input").fill(`${origin}/plugins/${file}`);
        await expect(urlDialog.getByTestId("plugin-install-url")).toBeEnabled({ timeout: 30_000 });
        await urlDialog.getByTestId("plugin-install-url").click();
        await expect(urlDialog).toHaveCount(0, { timeout: 30_000 });
    }
    await addonsDialog.getByTestId("plugin-close").click();
    await expect(addonsDialog).toHaveCount(0);
    await reloadStartup(page);
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#awp-rh-root")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-testid="deck-browser"] > [data-awp="progress-bar"]')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1200);
    const info = await page.evaluate(() => {
        const rect = (sel: string) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
            table: rect("table.deck-table"),
            today: rect('[data-testid="studied-today"]'),
            heatmap: rect("#awp-rh-root"),
            progress: rect('[data-awp="progress-bar"]'),
            bottom: rect('[data-testid="deck-browser-bottom"]'),
            shifts: (window as any).__shifts || [],
        };
    });
    expect(info.table).not.toBeNull();
    expect(info.heatmap).not.toBeNull();
    expect(info.progress).not.toBeNull();
    // Heatmap sits below the deck list / studied-today line (original stats section position).
    expect(info.heatmap!.top).toBeGreaterThan(info.today!.bottom);
    // Progress bar keeps the original top dock position (above the deck list) but overlays
    // the top padding instead of taking flow space; the deck list must not move.
    expect(info.progress!.top).toBeLessThan(info.table!.top);
    expect(info.progress!.top).toBeGreaterThan(0);
    // Startup injection caused no layout shift after the placement fix.
    expect(info.shifts.length).toBe(0);
    tracker.expectClean();
});
