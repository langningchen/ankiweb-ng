import { expect, test } from "@playwright/test";
import { addNote, gotoApp, startReviewOfDefaultDeck, trackErrors } from "./helpers";

test.describe("reviewing", () => {
    test("overview -> study -> show answer -> rate 良好 -> learning counts -> undo restores queue", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Deck overview for 系统默认 shows 1 new card.
        await page.getByTestId("deck-link-1").click();
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("overview-count-new")).toHaveText("1");
        await expect(page.getByTestId("overview-count-learn")).toHaveText("0");

        // Start studying.
        await page.getByTestId("overview-study").click();
        await expect(page.getByTestId("reviewer")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("reviewer")).toHaveAttribute("data-phase", "question", { timeout: 20_000 });
        const card = page.getByTestId("review-card-content");
        await expect(card).toBeVisible();
        await expect(card).toContainText("日本的首都是？");
        await expect(card).toHaveAttribute("data-side", "question");
        await expect(page.getByTestId("review-count-new")).toHaveText("1");
        await expect(page.getByTestId("review-count-learn")).toHaveText("0");

        // Reveal the answer.
        await page.getByTestId("review-show-answer").click();
        await expect(card).toHaveAttribute("data-side", "answer");
        await expect(card).toContainText("日本的首都是？");
        await expect(card).toContainText("东京");
        for (const rating of ["again", "hard", "good", "easy"]) {
            await expect(page.getByTestId(`review-rating-${rating}`)).toBeVisible();
            await expect(page.getByTestId(`review-rating-${rating}`)).toBeEnabled();
        }

        // Rate 良好: the new card enters learning and the session continues.
        await page.getByTestId("review-rating-good").click();
        await expect(page.getByTestId("review-count-learn")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("review-count-new")).toHaveText("0");
        await expect(page.getByTestId("reviewer")).toHaveAttribute("data-phase", "question", { timeout: 20_000 });
        await expect(card).toContainText("日本的首都是？");
        await expect(page.getByTestId("review-congrats")).toHaveCount(0);

        // 26.11: the 更多 menu has no 撤销/重做/编辑当前; undo lives in the 编辑 menu (and Ctrl+Z).
        await page.getByTestId("menubar-edit").click();
        const undoItem = page.getByTestId("menu-undo");
        await expect(undoItem).toBeVisible({ timeout: 10_000 });
        await expect(undoItem).toBeEnabled();
        await expect(undoItem).toContainText("撤销");
        await undoItem.click();
        await expect(page.getByTestId("reviewer")).toContainText("已撤销", { timeout: 15_000 });
        await expect(page.getByTestId("review-count-new")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("review-count-learn")).toHaveText("0");
        await expect(card).toHaveAttribute("data-side", "question");
        await expect(card).toContainText("日本的首都是？");
        await expect(page.getByTestId("reviewer")).toHaveAttribute("data-phase", "question");

        // Back to the deck browser: counts are back to 1 new / 0 learning.
        await page.getByTestId("toolbar-decks").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("deck-count-learn-1")).toHaveText("0");
        await expect(page.getByTestId("deck-count-review-1")).toHaveText("0");

        tracker.expectClean();
    });

    test("rating updates deck counts (learning) and Ctrl+Z also undoes the answer", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await startReviewOfDefaultDeck(page);
        await page.getByTestId("review-show-answer").click();
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer");
        await page.getByTestId("review-rating-good").click();
        await expect(page.getByTestId("review-count-learn")).toHaveText("1", { timeout: 20_000 });

        // Leave the reviewer: deck browser reflects the learning card.
        await page.getByTestId("toolbar-decks").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-count-learn-1")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("0");

        // Re-enter the reviewer; the card is still in the learning queue.
        await page.getByTestId("deck-link-1").click();
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("overview-count-learn")).toHaveText("1");
        await page.getByTestId("overview-study").click();
        await expect(page.getByTestId("reviewer")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("reviewer")).toHaveAttribute("data-phase", "question", { timeout: 20_000 });

        // Ctrl+Z inside the reviewer undoes the last answer (Anki shortcut).
        await page.keyboard.press("Control+z");
        await expect(page.getByTestId("review-count-new")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("review-count-learn")).toHaveText("0");
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "question");

        tracker.expectClean();
    });
});
