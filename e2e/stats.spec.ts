import { expect, test } from "@playwright/test";
import { addNote, gotoApp, startReviewOfDefaultDeck, trackErrors } from "./helpers";

test.describe("statistics", () => {
    test("after 1 card / 1 review the stats window shows today, future due, reviews and card counts", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Perform one real review so the stats include review activity.
        await startReviewOfDefaultDeck(page);
        await page.getByTestId("review-show-answer").click();
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer");
        await page.getByTestId("review-rating-good").click();
        await expect(page.getByTestId("review-count-learn")).toHaveText("1", { timeout: 20_000 });

        // Open the stats window from the toolbar.
        await page.getByTestId("toolbar-stats").click();
        await expect(page.getByTestId("window-stats")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("stats-panel")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("stats-grid")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("stats-error")).toHaveCount(0);

        // Expected graph cards: 今天 / 预测 / 复习 / 卡片数量 / 复习间隔 / 日程表.
        const today = page.getByTestId("stats-today");
        await expect(today).toBeVisible({ timeout: 20_000 });
        await expect(today).toContainText("今天");
        const futureDue = page.getByTestId("stats-future-due");
        await expect(futureDue).toBeVisible();
        await expect(futureDue).toContainText("预测");
        const reviews = page.getByTestId("stats-reviews");
        await expect(reviews).toBeVisible();
        await expect(reviews).toContainText("复习");
        // 1 review was just recorded in the real core.
        await expect(reviews).toContainText("1");
        const cardCounts = page.getByTestId("stats-card-counts");
        await expect(cardCounts).toBeVisible();
        await expect(cardCounts).toContainText("卡片数量");
        await expect(page.getByTestId("stats-intervals")).toContainText("复习间隔");
        await expect(page.getByTestId("stats-calendar")).toContainText("日程表");
        // At least one chart canvas/svg is rendered inside the grid.
        await expect(page.getByTestId("stats-grid").locator("canvas, svg").first()).toBeVisible({ timeout: 20_000 });

        // Leave the stats screen through the page-level back button.
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-stats")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        tracker.expectClean();
    });
});
