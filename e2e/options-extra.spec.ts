import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openDeckMenu, reloadApp, trackErrors } from "./helpers";

async function openOptions(page: import("@playwright/test").Page): Promise<void> {
    await openDeckMenu(page, 1, "deck-menu-options");
    await expect(page.getByTestId("window-deckOptions")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("deck-options-panel")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("deck-options-topbar")).toBeVisible({ timeout: 20_000 });
    // The active scope can be preset / this deck / today (remembered); wait for the daily-limits card instead.
    await expect(page.getByTestId("deck-options-new-limit-scope-preset")).toBeVisible({ timeout: 20_000 });
}

test.describe("deck options: per-deck / today limits, FSRS simulator, easy days", () => {
    test("deck override + today-only new limit, FSRS simulator, easy days and FSRS flag persist after save + reload", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "选项卡片", "答案");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        await openOptions(page);

        // 26.11 card flow: the new-card limit row has a preset / this-deck / today scope tab
        // (role=tab) and a single input whose testid follows the active scope.
        // Per-deck override for today's new-card limit.
        await page.getByTestId("deck-options-new-limit-scope-deck").click();
        const deckInput = page.getByTestId("deck-options-new-limit-deck");
        await expect(deckInput).toBeVisible({ timeout: 15_000 });
        await deckInput.fill("9");
        await expect(deckInput).toHaveValue("9");
        // Today-only limit (resets tomorrow).
        await page.getByTestId("deck-options-new-limit-scope-today").click();
        const todayInput = page.getByTestId("deck-options-new-limit-today");
        await expect(todayInput).toBeVisible({ timeout: 15_000 });
        await todayInput.fill("3");
        await expect(todayInput).toHaveValue("3");

        // FSRS card (vertical card flow, no tabs): enable FSRS, run the simulator, change an easy day.
        const fsrs = page.getByTestId("deck-options-fsrs");
        await expect(fsrs).toBeVisible({ timeout: 15_000 });
        if (!(await fsrs.isChecked())) {
            // The real checkbox is overlaid by the styled switch track; a native .click() toggles it like a user click on the track.
            await fsrs.evaluate((el) => (el as HTMLElement).click());
            await expect(fsrs).toBeChecked({ timeout: 10_000 });
        }
        // Easy days are rendered in the easy-days card (always present in 26.11; FSRS is enabled above).
        const easyDay0 = page.locator('input[data-testid="deck-options-easy-day-0"]');
        await easyDay0.scrollIntoViewIfNeeded();
        await expect(easyDay0).toBeVisible({ timeout: 15_000 });
        await easyDay0.evaluate((el) => {
            const input = el as HTMLInputElement;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            setter.call(input, "0.5");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await expect(page.getByTestId("deck-options-easy-day-value-0")).toHaveText("减少");

        // FSRS simulator: expand the experimental simulator, "模拟复习" produces a result; "清除结果" removes it.
        await page.getByTestId("deck-options-sim-toggle").click();
        await expect(page.getByTestId("deck-options-fsrs-simulator")).toBeVisible({ timeout: 10_000 });
        const simRun = page.getByTestId("deck-options-sim-run");
        await expect(simRun).toBeEnabled({ timeout: 15_000 });
        await simRun.click();
        const simResult = page.getByTestId("deck-options-sim-review-result");
        await expect(simResult).toBeVisible({ timeout: 45_000 });
        await expect(simResult).toContainText("总复习");
        await page.getByTestId("deck-options-sim-clear").click();
        await expect(simResult).toHaveCount(0, { timeout: 10_000 });
        await expect(simResult).toHaveCount(0);

        await page.getByTestId("deck-options-save").click();
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 25_000 });

        // Reload and reopen: the saved values are read back from the real core.
        await reloadApp(page);
        await openOptions(page);
        await page.getByTestId("deck-options-new-limit-scope-deck").click();
        await expect(page.getByTestId("deck-options-new-limit-deck")).toHaveValue("9", { timeout: 15_000 });
        await page.getByTestId("deck-options-new-limit-scope-today").click();
        await expect(page.getByTestId("deck-options-new-limit-today")).toHaveValue("3", { timeout: 15_000 });
        await expect(page.getByTestId("deck-options-fsrs")).toBeChecked({ timeout: 15_000 });
        await expect(page.locator('input[data-testid="deck-options-easy-day-0"]')).toHaveValue("0.5", { timeout: 15_000 });
        await expect(page.getByTestId("deck-options-easy-day-value-0")).toHaveText("减少");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        tracker.expectClean();
    });
});
