import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, trackErrors, waitForCore } from "./helpers";

test.describe("profiles", () => {
    test("create 测试账户, open it (fresh collection), switch back to 默认 (data preserved)", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        // Data in the default profile.
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // 文件 -> 切换账户
        await openMenuItem(page, "menubar-file", "menu-switch-profile");
        await expect(page.getByTestId("profiles-dialog")).toBeVisible({ timeout: 20_000 });
        const defaultRow = page.getByTestId("profile-row-default");
        await expect(defaultRow).toBeVisible({ timeout: 20_000 });
        await expect(defaultRow).toContainText("默认");
        await expect(defaultRow).toContainText("当前");

        // Create a new profile 测试账户.
        await page.getByTestId("profiles-add").click();
        await expect(page.getByTestId("profile-add-name")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("profile-add-name").fill("测试账户");
        await page.getByTestId("profile-add-confirm").click();
        const newRow = page.locator('[data-testid^="profile-row-"]').filter({ hasText: "测试账户" }).first();
        await expect(newRow).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("profiles-dialog")).toContainText("已创建账户");
        const newId = String(await newRow.getAttribute("data-testid")).replace("profile-row-", "");
        expect(newId.length).toBeGreaterThan(0);
        expect(newId).not.toBe("default");

        // Select and open it: the main window switches to the new, empty collection.
        await newRow.click();
        await page.getByTestId("profiles-open").click();
        await expect(page.getByTestId("profiles-dialog")).toHaveCount(0, { timeout: 30_000 });
        await page.waitForFunction(
            (expected) => {
                const anki = (window as unknown as { __anki?: { getState?: () => { initialized: boolean; profileId: string | null; busy: boolean } } }).__anki;
                if (!anki || typeof anki.getState !== "function") return false;
                const s = anki.getState();
                return !!s && s.initialized === true && s.busy === false && s.profileId === expected;
            },
            newId,
            { timeout: 45_000 },
        );
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-table")).toContainText("系统默认", { timeout: 20_000 });
        // Only 系统默认 exists in the new collection, with 0 cards.
        await expect(page.locator('[data-testid^="deck-row-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("0", { timeout: 20_000 });

        // Switch back to 默认: the previously added card is still there.
        await openMenuItem(page, "menubar-file", "menu-switch-profile");
        await expect(page.getByTestId("profiles-dialog")).toBeVisible({ timeout: 20_000 });
        const defaultRowAgain = page.getByTestId("profile-row-default");
        await expect(defaultRowAgain).toBeVisible({ timeout: 20_000 });
        await defaultRowAgain.click();
        await page.getByTestId("profiles-open").click();
        await expect(page.getByTestId("profiles-dialog")).toHaveCount(0, { timeout: 30_000 });
        await waitForCore(page, "default");
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("deck-table")).toContainText("系统默认", { timeout: 20_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        tracker.expectClean();
    });
});
