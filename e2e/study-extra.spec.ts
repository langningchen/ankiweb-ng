import { expect, test } from "@playwright/test";
import { addNote, gotoApp, startReviewOfDefaultDeck, trackErrors } from "./helpers";

test.describe("study extras: completion page, auto-advance toggle, recording failure", () => {
    test("rating the last new card 简单 completes the queue and shows the overview congrats page", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "完成页卡片", "完成页答案");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await startReviewOfDefaultDeck(page);
        await page.getByTestId("review-show-answer").click();
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer");
        // 简单 graduates the only new card, so the queue is exhausted.
        await page.getByTestId("review-rating-easy").click();

        // The reviewer returns to the overview, which shows the completion page.
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("overview-view")).toHaveAttribute("data-finished", "true");
        const congrats = page.getByTestId("overview-congrats");
        await expect(congrats).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("reviewer")).toHaveCount(0);
        const congratsText = await congrats.innerText();
        expect(congratsText.trim().length).toBeGreaterThan(0);
        await expect(page.getByTestId("overview-congrats-continue")).toBeVisible();
        await expect(page.getByTestId("overview-congrats-exit")).toBeVisible();
        // The card left the new queue.
        await page.getByTestId("overview-congrats-exit").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("0", { timeout: 20_000 });
        await expect(page.getByTestId("studied-today")).toContainText("学习了 1 张卡片", { timeout: 20_000 });

        tracker.expectClean();
    });

    test("auto-advance toggles via the 更多 menu; recording with a denied microphone shows the error hint", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "自动前进卡片", "答案");
        await startReviewOfDefaultDeck(page);
        const reviewer = page.getByTestId("reviewer");
        await expect(reviewer).toHaveAttribute("data-auto-advance", "false");

        // Toggle auto-advance on and off from the 更多 menu.
        await page.getByTestId("review-more").click();
        await expect(page.getByTestId("review-more-menu")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("review-menu-auto-advance").click();
        await expect(reviewer).toHaveAttribute("data-auto-advance", "true", { timeout: 10_000 });
        await page.getByTestId("review-more").click();
        await page.getByTestId("review-menu-auto-advance").click();
        await expect(reviewer).toHaveAttribute("data-auto-advance", "false", { timeout: 10_000 });
        await expect(reviewer).toContainText("自动前进", { timeout: 10_000 });

        // Back to the deck browser, open 添加 and deny microphone access.
        await page.getByTestId("toolbar-decks").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await page.getByTestId("toolbar-add").click();
        await expect(page.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => {
            const deny = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
            const md = navigator.mediaDevices;
            if (md) {
                md.getUserMedia = deny as typeof md.getUserMedia;
            } else {
                Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: deny } });
            }
        });
        await page.getByTestId("toolbar-record").click();
        // The failure is surfaced in the add window status area (no crash, no recording dialog).
        await expect(page.getByTestId("add-status")).toContainText("无法录音：麦克风权限被拒绝", { timeout: 15_000 });
        await expect(page.getByTestId("add-window")).toBeVisible();
        await page.getByTestId("add-close").click();
        await expect(page.getByTestId("add-window")).toHaveCount(0, { timeout: 10_000 });

        tracker.expectClean();
    });

    test("answer keys and spacebar rating: custom keys rate cards, Enter shows the answer, Space on the answer rates Good when enabled", async ({ page }) => {
        test.setTimeout(120_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "按键卡片", "按键答案");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        // Local review prefs (首选项 → 复习 writes the same key): custom answer keys + spacebar rating on.
        await page.evaluate(() =>
            localStorage.setItem(
                "ankiweb-ng.reviewPrefs",
                JSON.stringify({ answerKeys: { again: "a", hard: "s", good: "d", easy: "f" }, spacebarRatesCard: true }),
            ),
        );
        await startReviewOfDefaultDeck(page);
        const reviewer = page.getByTestId("reviewer");
        await expect(reviewer).toHaveAttribute("data-phase", "question");

        // Enter on the question side shows the answer (answer keys only rate on the answer side).
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer", { timeout: 10_000 });
        // Rating-button tooltip reflects the custom key.
        await expect(page.getByTestId("review-rating-good")).toBeVisible({ timeout: 10_000 });
        await expect(page.getByTestId("review-rating-good")).toHaveAttribute("title", /d/);

        // Custom key "d" rates Good (same as clicking 良好).
        await page.keyboard.press("d");
        await expect(page.getByTestId("review-count-learn")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("review-count-new")).toHaveText("0");
        // Undo restores the question side.
        await page.keyboard.press("Control+z");
        await expect(page.getByTestId("review-count-new")).toHaveText("1", { timeout: 20_000 });
        await expect(reviewer).toHaveAttribute("data-phase", "question");

        // Enter shows the answer again; Space on the answer side rates Good because spacebarRatesCard is enabled.
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer", { timeout: 10_000 });
        await page.keyboard.press(" ");
        await expect(page.getByTestId("review-count-learn")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("review-count-new")).toHaveText("0");

        tracker.expectClean();
    });
});
