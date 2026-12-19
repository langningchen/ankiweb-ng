import { statSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addNote, gotoApp, trackErrors } from "./helpers";

async function openBrowseMenu(page: Page, menuName: RegExp, itemTestId: string): Promise<void> {
    await page.getByTestId("browse-menubar").getByRole("menuitem", { name: menuName }).first().click();
    await expect(page.getByTestId(itemTestId)).toBeVisible({ timeout: 10_000 });
    await page.getByTestId(itemTestId).click();
}

test.describe("browser extra operations", () => {
    test("sidebar filter, export CSV download, find duplicates, change notetype, set due date and reposition", async ({ page }, testInfo) => {
        test.setTimeout(150_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "重复问题", "答案一");
        await addNote(page, "重复问题", "答案二");
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("3", { timeout: 20_000 });

        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("browse-panel")).toBeVisible();
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(3, { timeout: 30_000 });
        await expect(page.getByTestId("browse-status")).toContainText("共 3 张卡片");

        const sidebar = page.getByTestId("browse-sidebar");
        // Sidebar filter narrows the sidebar entries and clear restores them.
        const filter = page.getByTestId("browse-sidebar-filter");
        await expect(sidebar).toContainText("系统默认", { timeout: 20_000 });
        await expect(sidebar).toContainText("问答题");
        await filter.fill("系统默认");
        await expect(sidebar).toContainText("系统默认");
        await expect(sidebar).not.toContainText("问答题", { timeout: 10_000 });
        await page.getByTestId("browse-sidebar-filter-clear").click();
        await expect(filter).toHaveValue("");
        await expect(sidebar).toContainText("问答题", { timeout: 10_000 });

        // Select one row, then 笔记 -> 导出笔记: a CSV download is triggered.
        await rows.first().click();
        await expect(page.getByTestId("browse-status")).toContainText("已选择 1 张卡片", { timeout: 10_000 });
        await openBrowseMenu(page, /^笔记/, "menu-export-notes");
        await expect(page.getByTestId("export-dialog")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("export-scope-selected")).toBeVisible();
        const downloadPromise = page.waitForEvent("download", { timeout: 45_000 });
        await page.getByTestId("export-submit").click();
        const download = await downloadPromise;
        expect(download.suggestedFilename()).toMatch(/\.(csv|txt)$/i);
        const csvOut = testInfo.outputPath("browse-export.csv");
        await download.saveAs(csvOut);
        expect(statSync(csvOut).size).toBeGreaterThan(0);
        if (await page.getByTestId("export-dialog").count()) {
            const cancel = page.getByTestId("export-cancel");
            if (await cancel.isVisible().catch(() => false)) await cancel.click();
        }
        await expect(page.getByTestId("export-dialog")).toHaveCount(0, { timeout: 15_000 });

        // 笔记 -> 查找重复: two notes share the first field, so one duplicate group is reported.
        await openBrowseMenu(page, /^笔记/, "menu-find-duplicates");
        await expect(page.getByTestId("finddupes-dialog")).toBeVisible({ timeout: 15_000 });
        const run = page.getByTestId("finddupes-run");
        await expect(run).toBeEnabled({ timeout: 15_000 });
        // The default field belongs to the first notetype (图片遮盖); select 正面 (问答题) where the duplicates live.
        await page.getByTestId("finddupes-field").selectOption({ label: "正面" });
        await run.click();
        await expect(page.getByTestId("finddupes-results")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("finddupes-results")).toContainText("重复问题");
        await expect(page.getByTestId("finddupes-group-0")).toBeVisible();
        await expect(page.getByTestId("finddupes-error")).toHaveCount(0);
        await page.getByTestId("finddupes-close").click();
        await expect(page.getByTestId("finddupes-dialog")).toHaveCount(0, { timeout: 10_000 });

        // 笔记 -> 更改笔记模板: switch the selected 日本 note to another notetype with the same fields.
        await rows.filter({ hasText: "日本的首都是？" }).first().click();
        await expect(page.getByTestId("browse-status")).toContainText("已选择 1 张卡片", { timeout: 10_000 });
        await openBrowseMenu(page, /^笔记/, "menu-change-notetype");
        await expect(page.getByTestId("change-notetype-dialog")).toBeVisible({ timeout: 15_000 });
        const ntSelect = page.getByTestId("change-notetype-select");
        await expect(ntSelect).toBeVisible({ timeout: 15_000 });
        const options = await ntSelect.locator("option").evaluateAll((els) => els.map((e) => ({ value: (e as HTMLOptionElement).value, label: (e as HTMLOptionElement).textContent ?? "" })));
        const target = options.find((o) => o.label.includes("附翻转卡片")) ?? options.find((o) => o.label !== "问答题" && o.label.length > 0);
        expect(target, "a different notetype is available").toBeTruthy();
        await ntSelect.selectOption(target!.value);
        const save = page.getByTestId("change-notetype-save");
        await expect(save).toBeEnabled({ timeout: 15_000 });
        await save.click();
        await expect(page.getByTestId("change-notetype-dialog")).toHaveCount(0, { timeout: 25_000 });
        await expect(page.getByTestId("browse-error-banner")).toHaveCount(0);
        await expect(rows).toHaveCount(3, { timeout: 20_000 });

        // 卡片 -> 设置到期日: move the selected card 3 days out.
        await rows.first().click();
        await expect(page.getByTestId("browse-status")).toContainText("已选择 1 张卡片", { timeout: 10_000 });
        await openBrowseMenu(page, /^卡片/, "menu-set-due-date");
        await expect(page.getByTestId("prompt-input")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("prompt-input").fill("3");
        await page.getByTestId("prompt-confirm").click();
        await expect(page.getByTestId("prompt-input")).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId("browse-notice")).toContainText("设置到期日", { timeout: 15_000 });

        // 卡片 -> 重排位置: reposition the selected card(s).
        await expect(rows.first()).toBeVisible({ timeout: 15_000 });
        await rows.first().click();
        await expect(page.getByTestId("browse-status")).toContainText("已选择 1 张卡片", { timeout: 10_000 });
        await openBrowseMenu(page, /^卡片/, "menu-reposition");
        await expect(page.getByTestId("reposition-dialog")).toBeVisible({ timeout: 15_000 });
        const repositionOk = page.getByTestId("reposition-ok");
        await expect(repositionOk).toBeEnabled({ timeout: 20_000 });
        await repositionOk.click();
        await expect(page.getByTestId("reposition-dialog")).toHaveCount(0, { timeout: 25_000 });
        await expect(page.getByTestId("browse-error-banner")).toHaveCount(0);

        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        tracker.expectClean();
    });

    test("row state colours and checkable menus: flag / marked / suspended / buried rows are tinted; 笔记 menu, row context menu and column header menu show visible checkboxes and the Cards+Notes submenu structure", async ({ page }) => {
        test.setTimeout(180_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "状态卡片甲", "状态答案甲");
        await addNote(page, "状态卡片乙", "状态答案乙");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });

        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(2, { timeout: 30_000 });
        // A card carries one row colour: flag > suspended/buried > marked (core get_row_color).
        // Row A tests marked + flag; row B tests suspended + buried from a plain state.
        const rowA = rows.filter({ hasText: "状态卡片甲" });
        const rowB = rows.filter({ hasText: "状态卡片乙" });
        await expect(rowA).toHaveCount(1);
        await expect(rowB).toHaveCount(1);
        const rowBackground = (row: import("@playwright/test").Locator) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
        const initialBg = await rowBackground(rowA);
        // Untouched rows are transparent (page/table background shows through).
        expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(initialBg);
        expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(await rowBackground(rowB));
        const expectTinted = (bg: string) => {
            expect(["rgba(0, 0, 0, 0)", "transparent", "rgb(255, 255, 255)"]).not.toContain(bg);
        };
        // Checkable menu items reserve a small square (border + >=10px box) even when unchecked.
        const expectVisibleBox = async (item: import("@playwright/test").Locator) => {
            const box = item.locator(".ui-menu__check");
            await expect(box).toBeVisible();
            const info = await box.evaluate((el) => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return { w: r.width, h: r.height, border: cs.borderTopWidth, display: cs.display };
            });
            expect(info.w).toBeGreaterThanOrEqual(10);
            expect(info.h).toBeGreaterThanOrEqual(10);
            expect(info.border).not.toBe("0px");
        };

        // 1) Top menubar 笔记 menu: 添加/移除标记 is a menuitemcheckbox with a visible (unchecked) box.
        const menubar = page.getByTestId("browse-menubar");
        await menubar.getByRole("menuitem", { name: /^笔记/ }).first().click();
        const markItem = page.getByRole("menuitemcheckbox", { name: /添加\/移除标记/ }).first();
        await expect(markItem).toBeVisible({ timeout: 10_000 });
        await expect(markItem).toHaveAttribute("aria-checked", "false");
        await expectVisibleBox(markItem);
        await page.keyboard.press("Escape");
        await expect(page.locator('[role="menuitemcheckbox"]')).toHaveCount(0);

        // 2) Row A context menu: official structure = whole 卡片 menu + separator + the 笔记 submenu.
        const rowMenu = page.getByTestId("browse-row-menu");
        await rowA.click({ button: "right" });
        await expect(rowMenu).toBeVisible({ timeout: 10_000 });
        await expect(rowMenu.getByRole("menuitem", { name: /更改所属牌组/ })).toBeVisible();
        const suspendItem = rowMenu.getByRole("menuitemcheckbox", { name: /暂停\/取消暂停/ });
        const buryItem = rowMenu.getByRole("menuitemcheckbox", { name: /搁置\/取消搁置/ });
        await expect(suspendItem).toBeVisible();
        await expect(buryItem).toBeVisible();
        await expect(suspendItem).toHaveAttribute("aria-checked", "false");
        await expectVisibleBox(suspendItem);
        await expectVisibleBox(buryItem);
        // The other menu is an unexpanded submenu item.
        const otherMenu = rowMenu.getByRole("menuitem", { name: /^笔记/ }).first();
        await expect(otherMenu).toBeVisible();
        await expect(otherMenu).toHaveAttribute("aria-haspopup", "menu");
        // Hover it: the 笔记 menu's checkable item appears in the submenu with its own box.
        await otherMenu.hover();
        const markInSub = page.getByRole("menuitemcheckbox", { name: /添加\/移除标记/ }).first();
        await expect(markInSub).toBeVisible({ timeout: 10_000 });
        await expect(markInSub).toHaveAttribute("aria-checked", "false");
        await expectVisibleBox(markInSub);
        // Toggle the mark from the submenu -> row A is tinted (is-marked).
        await markInSub.click();
        await expect(rowA).toHaveClass(/is-marked/, { timeout: 20_000 });
        await expect(rowMenu).toHaveCount(0, { timeout: 10_000 });
        const markedBg = await rowBackground(rowA);
        expectTinted(markedBg);
        expect(markedBg).not.toBe(initialBg);

        // 3) 旗标 submenu from row A's context menu -> flag 3 tints the row (is-flag3).
        await rowA.click({ button: "right" });
        await expect(rowMenu).toBeVisible({ timeout: 10_000 });
        await rowMenu.getByRole("menuitem", { name: /^旗标/ }).first().hover();
        await expect(page.getByTestId("menu-flag-3")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("menu-flag-3").click();
        await expect(rowA).toHaveClass(/is-flag3/, { timeout: 20_000 });
        const flagBg = await rowBackground(rowA);
        expectTinted(flagBg);
        expect(flagBg).not.toBe(markedBg);

        // 4) Suspend row B from its row context menu (main 卡片 menu checkbox): tinted; reopening shows checked.
        await rowB.click({ button: "right" });
        await expect(rowMenu).toBeVisible({ timeout: 10_000 });
        const suspendAgain = rowMenu.getByRole("menuitemcheckbox", { name: /暂停\/取消暂停/ });
        await expect(suspendAgain).toHaveAttribute("aria-checked", "false");
        await suspendAgain.click();
        await expect(rowB).toHaveClass(/is-suspended/, { timeout: 20_000 });
        const suspendedBg = await rowBackground(rowB);
        expectTinted(suspendedBg);
        await rowB.click({ button: "right" });
        await expect(rowMenu).toBeVisible({ timeout: 10_000 });
        const suspendChecked = rowMenu.getByRole("menuitemcheckbox", { name: /暂停\/取消暂停/ });
        await expect(suspendChecked).toHaveAttribute("aria-checked", "true");
        await expect(suspendChecked.locator(".ui-menu__check svg")).toBeVisible();
        // Un-suspend again so the bury step starts from a plain card.
        await suspendChecked.click();
        await expect(rowB).not.toHaveClass(/is-suspended/, { timeout: 20_000 });
        expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(await rowBackground(rowB));

        // 5) Bury row B from its row context menu: row tinted (is-buried).
        await rowB.click({ button: "right" });
        await expect(rowMenu).toBeVisible({ timeout: 10_000 });
        await rowMenu.getByRole("menuitemcheckbox", { name: /搁置\/取消搁置/ }).click();
        await expect(rowB).toHaveClass(/is-buried/, { timeout: 20_000 });
        const buriedBg = await rowBackground(rowB);
        expectTinted(buriedBg);
        expect(buriedBg).not.toBe(flagBg);
        expect(buriedBg).not.toBe(suspendedBg);

        // 6) Column header context menu: checkable column toggles with visible boxes.
        await page.locator("table thead th").first().click({ button: "right" });
        const columnMenu = page.getByTestId("browse-column-menu");
        await expect(columnMenu).toBeVisible({ timeout: 10_000 });
        const columnChecks = columnMenu.getByRole("menuitemcheckbox");
        await expect(columnChecks.first()).toBeVisible();
        expect(await columnChecks.count()).toBeGreaterThanOrEqual(5);
        await expectVisibleBox(columnChecks.first());
        await page.keyboard.press("Escape");
        await expect(columnMenu).toHaveCount(0, { timeout: 10_000 });

        tracker.expectClean();
    });
});
