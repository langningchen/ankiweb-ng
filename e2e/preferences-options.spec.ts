import { expect, test } from "@playwright/test";
import { gotoApp, openDeckMenu, openMenuItem, reloadApp, trackErrors } from "./helpers";

test.describe("preferences and deck options", () => {
    test("preferences: 复习 time limit saves to the core and survives reopen + reload", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openMenuItem(page, "menubar-tools", "menu-preferences");
        await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
        await page.getByRole("tab", { name: "复习" }).click();
        await expect(page.getByTestId("preferences-tab-review")).toBeVisible({ timeout: 20_000 });
        const timeLimit = page.getByTestId("pref-time-limit");
        await expect(timeLimit).toBeVisible();
        await timeLimit.fill("25");
        await expect(timeLimit).toHaveValue("25");
        // 26.11: preferences have no Save button; closing flushes pending changes to the core.
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

        // Reopen: the saved value is read back from the real core.
        await openMenuItem(page, "menubar-tools", "menu-preferences");
        await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
        await page.getByRole("tab", { name: "复习" }).click();
        await expect(page.getByTestId("pref-time-limit")).toHaveValue("25", { timeout: 15_000 });
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

        // Reload the page and confirm the setting is persisted in the collection.
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-preferences");
        await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
        await page.getByRole("tab", { name: "复习" }).click();
        await expect(page.getByTestId("pref-time-limit")).toHaveValue("25", { timeout: 15_000 });
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

        tracker.expectClean();
    });

    test("deck options: change daily new-card limit, save, reopen after reload and read it back", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openDeckMenu(page, 1, "deck-menu-options");
        await expect(page.getByTestId("window-deckOptions")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-options-panel")).toBeVisible({ timeout: 20_000 });
        const newPerDay = page.getByTestId("deck-options-new-per-day");
        await expect(newPerDay).toBeVisible({ timeout: 20_000 });
        const initial = await newPerDay.inputValue();
        expect(initial).toMatch(/^\d+$/);
        const target = initial === "7" ? "8" : "7";
        await newPerDay.fill(target);
        await expect(newPerDay).toHaveValue(target);
        await page.getByTestId("deck-options-save").click();
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 25_000 });

        // Reload: reopening the deck options reads the value from the real core.
        await reloadApp(page);
        await openDeckMenu(page, 1, "deck-menu-options");
        await expect(page.getByTestId("window-deckOptions")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-options-new-per-day")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-options-new-per-day")).toHaveValue(target, { timeout: 15_000 });
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        tracker.expectClean();
    });

    test("preferences new controls: check-updates / auto-sync / sync-media / answer keys / spacebar persist, add-on updates stays disabled, media log dialog opens", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openMenuItem(page, "menubar-tools", "menu-preferences");
        const prefs = page.getByTestId("preferences-dialog");
        await expect(prefs).toBeVisible({ timeout: 20_000 });

        // 显示 tab: update checks (manual/local pref) + read-only add-on updates checkbox.
        const checkUpdates = page.getByTestId("pref-check-updates");
        await expect(checkUpdates).toBeChecked({ timeout: 15_000 });
        await expect(page.getByTestId("pref-check-addon-updates")).toBeDisabled();
        await checkUpdates.evaluate((el) => (el as HTMLElement).click());
        await expect(checkUpdates).not.toBeChecked({ timeout: 10_000 });
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.checkUpdates"))).toBe("0");

        // 复习 tab: answer keys + spacebar rating (saved locally, applied after reload).
        await page.getByRole("tab", { name: "复习" }).click();
        await expect(page.getByTestId("preferences-tab-review")).toBeVisible({ timeout: 15_000 });
        const spacebar = page.getByTestId("pref-spacebar-rates-card");
        await expect(spacebar).toBeVisible();
        const spacebarBefore = await spacebar.isChecked();
        await spacebar.evaluate((el) => (el as HTMLElement).click());
        if (spacebarBefore) await expect(spacebar).not.toBeChecked({ timeout: 10_000 });
        else await expect(spacebar).toBeChecked({ timeout: 10_000 });
        const goodKey = page.getByTestId("pref-answer-key-good");
        const goodBefore = await goodKey.inputValue();
        const newGoodKey = goodBefore === "g" ? "h" : "g";
        await goodKey.fill(newGoodKey);
        await expect(goodKey).toHaveValue(newGoodKey);

        // 同步 tab: auto-sync + media sync toggles bind to sync-ui local prefs; the media-log button opens the dialog.
        await page.getByRole("tab", { name: /同步/ }).click();
        await expect(page.getByTestId("preferences-tab-sync")).toBeVisible({ timeout: 15_000 });
        const autoSync = page.getByTestId("pref-auto-sync");
        await expect(autoSync).toBeChecked();
        await autoSync.evaluate((el) => (el as HTMLElement).click());
        await expect(autoSync).not.toBeChecked({ timeout: 10_000 });
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.sync.autoOnOpen"))).toBe("0");
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.sync.autoOnClose"))).toBe("0");
        const syncMedia = page.getByTestId("pref-sync-media");
        await expect(syncMedia).toBeChecked();
        await syncMedia.evaluate((el) => (el as HTMLElement).click());
        await expect(syncMedia).not.toBeChecked({ timeout: 10_000 });
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.sync.syncMedia"))).toBe("0");

        await page.getByTestId("pref-sync-media-log").click();
        const mediaLog = page.getByTestId("dialog-sync-media-log");
        await expect(mediaLog).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("sync-media-log")).toBeVisible();
        await page.getByTestId("sync-media-log-close").click();
        await expect(mediaLog).toHaveCount(0, { timeout: 10_000 });
        await expect(prefs).toBeVisible();

        // Closing saves the core-backed prefs (if any) and closes the dialog.
        await page.getByTestId("preferences-close").click();
        await expect(prefs).toHaveCount(0, { timeout: 20_000 });

        // Reload and reopen: every toggle/key persists (localStorage prefs + core prefs).
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-preferences");
        await expect(prefs).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("pref-check-updates")).not.toBeChecked({ timeout: 15_000 });
        await page.getByRole("tab", { name: "复习" }).click();
        await expect(page.getByTestId("preferences-tab-review")).toBeVisible({ timeout: 15_000 });
        if (spacebarBefore) await expect(page.getByTestId("pref-spacebar-rates-card")).not.toBeChecked();
        else await expect(page.getByTestId("pref-spacebar-rates-card")).toBeChecked();
        await expect(page.getByTestId("pref-answer-key-good")).toHaveValue(newGoodKey);
        await page.getByRole("tab", { name: /同步/ }).click();
        await expect(page.getByTestId("preferences-tab-sync")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("pref-auto-sync")).not.toBeChecked({ timeout: 10_000 });
        await expect(page.getByTestId("pref-sync-media")).not.toBeChecked();
        await page.getByTestId("preferences-close").click();
        await expect(prefs).toHaveCount(0, { timeout: 20_000 });

        tracker.expectClean();
    });
});
