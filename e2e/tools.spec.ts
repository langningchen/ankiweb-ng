import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, trackErrors } from "./helpers";

test.describe("tools dialogs", () => {
    test("check database, empty cards, check media, create filtered deck and custom study", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        // Add one card so 系统默认 is non-empty (an empty default deck is hidden by
        // the official core once a filtered/other deck exists) and the filtered
        // deck has something to search against.
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // 工具 -> 检查数据库
        await openMenuItem(page, "menubar-tools", "menu-check-database");
        await expect(page.getByTestId("dialog-check-database")).toBeVisible({ timeout: 15_000 });
        const checkOk = page.getByTestId("check-db-ok");
        await expect(checkOk).toBeVisible({ timeout: 30_000 });
        await expect(checkOk).toContainText("未发现问题");
        await page.getByTestId("check-db-close").click();
        await expect(page.getByTestId("dialog-check-database")).toHaveCount(0, { timeout: 10_000 });

        // 工具 -> 空卡片
        await openMenuItem(page, "menubar-tools", "menu-empty-cards");
        await expect(page.getByTestId("dialog-empty-cards")).toBeVisible({ timeout: 15_000 });
        const emptyNone = page.getByTestId("empty-cards-none");
        await expect(emptyNone).toBeVisible({ timeout: 30_000 });
        await expect(emptyNone).toContainText("没有发现空卡片");
        await page.getByTestId("dialog-empty-cards").getByRole("button", { name: "关闭" }).last().click();
        await expect(page.getByTestId("dialog-empty-cards")).toHaveCount(0, { timeout: 10_000 });

        // 工具 -> 检查媒体
        await openMenuItem(page, "menubar-tools", "menu-check-media");
        await expect(page.getByTestId("dialog-check-media")).toBeVisible({ timeout: 15_000 });
        const missing = page.getByTestId("media-check-missing");
        await expect(missing).toBeVisible({ timeout: 30_000 });
        await expect(missing).toHaveText(/缺失的文件数：.*0/);
        await expect(page.getByTestId("media-check-unused")).toHaveText(/未被使用的文件数：.*0/);
        await expect(page.getByTestId("media-check-report")).toContainText("缺失的文件数");
        await expect(page.getByTestId("media-check-report")).toContainText(/未被使用的文件数：.*0/);
        await expect(page.getByTestId("media-check-error")).toHaveCount(0);
        await page.getByTestId("media-check-close").click();
        await expect(page.getByTestId("dialog-check-media")).toHaveCount(0, { timeout: 10_000 });

        // 工具 -> 创建筛选牌组 (is:due matches nothing, so the card stays in 系统默认)
        await openMenuItem(page, "menubar-tools", "menu-create-filtered");
        await expect(page.getByTestId("dialog-create-filtered")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("filtered-name").fill("筛选牌组测试");
        await page.getByTestId("filtered-search").fill("is:due");
        // 26.11: creating an empty filtered deck requires the explicit "create even if empty" checkbox.
        await page.getByTestId("filtered-allow-empty").check();
        await page.getByTestId("create-filtered-ok").click();
        await expect(page.getByTestId("dialog-create-filtered")).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId("toast")).toContainText("已创建筛选牌组", { timeout: 20_000 });
        const filteredLink = page.locator('[data-testid^="deck-link-"]').filter({ hasText: "筛选牌组测试" });
        await expect(filteredLink).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-table")).toContainText("筛选牌组测试");
        // 系统默认 still visible with its 1 new card.
        await expect(page.getByTestId("deck-link-1")).toBeVisible();
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // 自定义学习 on 系统默认: increase today's new-card limit by 5.
        await page.getByTestId("deck-link-1").click();
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
        await page.getByTestId("overview-custom-study").click();
        await expect(page.getByTestId("dialog-custom-study")).toBeVisible({ timeout: 15_000 });
        const amount = page.locator("#custom-study-amount-new");
        await expect(amount).toBeVisible({ timeout: 15_000 });
        await amount.fill("5");
        await expect(amount).toHaveValue("5");
        await page.getByTestId("custom-study-ok").click();
        await expect(page.getByTestId("dialog-custom-study")).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId("toast")).toContainText("已创建自定义学习", { timeout: 20_000 });
        // The app re-opens the deck overview after applying custom study.
        await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("overview-view")).not.toContainText("失败");

        tracker.expectClean();
    });
});
