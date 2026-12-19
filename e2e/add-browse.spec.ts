import { expect, test } from "@playwright/test";
import { gotoApp, trackErrors } from "./helpers";

test.describe("adding and browsing notes", () => {
    test("add a Q&A note -> deck count 1 -> browse row, search 日本, editor fields, close", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        // Add "日本的首都是？" / "东京" in the 添加 window.
        await page.getByTestId("toolbar-add").click();
        await expect(page.getByTestId("add-window")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
        await page.getByTestId("add-field-0").click();
        await page.keyboard.type("日本的首都是？");
        await page.getByTestId("add-field-1").click();
        await page.keyboard.type("东京");
        await page.getByTestId("add-submit").click();
        await expect(page.getByTestId("add-status")).toContainText("已添加 1 条笔记", { timeout: 20_000 });
        await expect(page.getByTestId("add-submit")).toBeEnabled();
        await page.getByTestId("add-close").click();
        await expect(page.getByTestId("add-window")).toHaveCount(0, { timeout: 10_000 });

        // Deck browser now shows 1 new card in 系统默认.
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("deck-count-learn-1")).toHaveText("0");
        await expect(page.getByTestId("deck-count-review-1")).toHaveText("0");
        await expect(page.getByTestId("deck-row-1")).toContainText("系统默认");

        // Open the 浏览 window from the toolbar.
        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("browse-panel")).toBeVisible();
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(1, { timeout: 30_000 });
        await expect(rows.first()).toContainText("日本的首都是？");
        await expect(page.getByTestId("browse-status")).toContainText("共 1 张卡片");

        // Select the row: the editor pane shows both fields with their content.
        await rows.first().click();
        await expect(page.getByTestId("browse-fields")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("browse-fields")).toContainText("正面");
        await expect(page.getByTestId("browse-fields")).toContainText("背面");
        const field0 = page.locator('[data-testid="browse-fields"] textarea[data-field-ord="0"]');
        const field1 = page.locator('[data-testid="browse-fields"] textarea[data-field-ord="1"]');
        await expect(field0).toHaveValue("日本的首都是？");
        await expect(field1).toHaveValue("东京");
        await expect(page.getByTestId("browse-status")).toContainText("已选择 1 张卡片");

        // Search for 日本: still exactly one row, still the same card.
        await page.getByTestId("browse-search").fill("日本");
        await page.getByTestId("browse-search").press("Enter");
        await expect(rows).toHaveCount(1, { timeout: 20_000 });
        await expect(rows.first()).toContainText("日本的首都是？");
        await expect(page.getByTestId("browse-status")).toContainText("共 1 张卡片");

        // Leave the browse screen through the page-level back button.
        await expect(page.getByTestId("screen-layer")).toBeVisible();
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1");

        tracker.expectClean();
    });
});
