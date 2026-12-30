import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, reloadApp, trackErrors, waitForCore } from "./helpers";

test.describe("plugins and backup restore", () => {
    test("plugins dialog: 工具→插件 and Ctrl+Shift+A open dialog-addons; built-in Anki Web NG catalog install, toggle, reject unsupported files/URLs, delete; persists across reload", async ({ page }) => {
        test.setTimeout(150_000);
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openMenuItem(page, "menubar-tools", "menu-addons");
        const dialog = page.getByTestId("dialog-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("plugin-close")).toBeVisible();
        await expect(page.getByTestId("plugin-desktop-notice")).toBeVisible();
        await expect(page.getByTestId("plugin-empty")).toBeVisible({ timeout: 15_000 });

        // Anki Web NG 自制插件列表（非 Anki 官方）: 8 built-in unofficial plugins.
        const catalog = page.getByTestId("plugin-catalog");
        await expect(catalog).toBeVisible();
        await expect(catalog).toContainText("Anki Web NG 自制插件（非 Anki 官方）");
        await expect(catalog).toContainText("与 Anki 官方及原作者无关");
        await expect(page.locator('[data-testid^="plugin-catalog-item-"]')).toHaveCount(8);
        await expect(page.getByTestId("plugin-install-sample")).toHaveCount(0);

        // Install two built-ins from the catalog (toggle-front-back and hide-mouse-cursor).
        const items = page.locator('[data-testid^="plugin-item-"]');
        await page.getByTestId("plugin-catalog-install-toggle-front-back").click();
        await expect(page.getByTestId("plugin-status")).toContainText("已安装并加载插件", { timeout: 20_000 });
        await expect(items).toHaveCount(1, { timeout: 20_000 });
        await expect(page.getByTestId("plugin-catalog-install-toggle-front-back")).toBeDisabled();
        await expect(page.getByTestId("plugin-catalog-install-toggle-front-back")).toContainText("已安装");
        await page.getByTestId("plugin-catalog-install-hide-mouse-cursor").click();
        await expect(items).toHaveCount(2, { timeout: 20_000 });
        await expect(dialog).toContainText("Toggle front and back card（网页版复刻）");
        await expect(dialog).toContainText("隐藏鼠标指针（Hide Mouse Cursor）");
        await expect(page.getByTestId("plugin-empty")).toHaveCount(0);

        // Toggle the toggle-front-back plugin off/on (native checkbox inside a styled switch).
        const toggleItem = items.filter({ hasText: "Toggle front and back card（网页版复刻）" }).first();
        const toggleId = String(await toggleItem.getAttribute("data-testid")).replace("plugin-item-", "");
        const toggleSwitch = page.getByTestId(`plugin-toggle-${toggleId}`);
        await expect(toggleSwitch).toBeChecked();
        await toggleSwitch.evaluate((el) => (el as HTMLElement).click());
        await expect(toggleSwitch).not.toBeChecked({ timeout: 10_000 });
        await expect(toggleItem).toContainText("已禁用");
        await expect(page.getByTestId("plugin-status")).toContainText("已禁用插件", { timeout: 10_000 });
        await toggleSwitch.evaluate((el) => (el as HTMLElement).click());
        await expect(toggleSwitch).toBeChecked({ timeout: 10_000 });
        await expect(toggleItem).toContainText("已启用");

        // Desktop Python/.ankiaddon plugins are rejected with an explanation (no crash).
        await page.getByTestId("plugin-install-file").setInputFiles({
            name: "desktop-plugin.py",
            mimeType: "text/x-python",
            buffer: Buffer.from("print('desktop plugin')\n"),
        });
        await expect(page.getByTestId("plugin-status")).toContainText("无法在浏览器中运行", { timeout: 10_000 });
        await expect(items).toHaveCount(2);
        // Non-http(s) URLs are rejected too.
        await page.getByTestId("plugin-url-input").fill("ftp://example.com/evil.js");
        await page.getByTestId("plugin-install-url").click();
        await expect(page.getByTestId("plugin-status")).toContainText("仅支持从 http/https 地址安装插件", { timeout: 10_000 });
        await expect(items).toHaveCount(2);

        // Close, reload, reopen: installed plugins persist.
        await page.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-testid^="plugin-item-"]')).toHaveCount(2, { timeout: 20_000 });
        await expect(page.getByTestId("plugin-catalog-install-toggle-front-back")).toBeDisabled();
        await expect(page.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeDisabled();

        // Delete one plugin; the deletion persists across another reload.
        const mouseItem = page.locator('[data-testid^="plugin-item-"]').filter({ hasText: "隐藏鼠标指针（Hide Mouse Cursor）" }).first();
        const mouseId = String(await mouseItem.getAttribute("data-testid")).replace("plugin-item-", "");
        await page.getByTestId(`plugin-delete-${mouseId}`).click();
        await expect(page.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(page.getByTestId("plugin-status")).toContainText("已删除插件", { timeout: 10_000 });
        await page.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 20_000 });
        // The deleted built-in can be installed again from the catalog.
        await expect(page.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeEnabled();

        // Ctrl+Shift+A opens the same dialog; Escape closes it.
        await page.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await page.keyboard.press("Control+Shift+A");
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        tracker.expectClean();
    });

    test("check database first writes a backup; restoring that saved backup reverts changes made after it", async ({ page }) => {
        test.setTimeout(180_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "备份卡片一", "备份答案一");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // 检查数据库 now creates a backup in /anki/backups before checking (dbcheck.py parity).
        await openMenuItem(page, "menubar-tools", "menu-check-database");
        await expect(page.getByTestId("dialog-check-database")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("check-db-ok")).toContainText("未发现问题", { timeout: 45_000 });
        await page.getByTestId("check-db-close").click();
        await expect(page.getByTestId("dialog-check-database")).toHaveCount(0, { timeout: 10_000 });

        // A card added AFTER the backup.
        await addNote(page, "备份卡片二", "备份答案二");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });

        // 文件 → 恢复备份: the saved-backup list (newest first) contains the check-db backup.
        await openMenuItem(page, "menubar-file", "menu-restore-backup");
        const dlg = page.getByTestId("dialog-restore-backup");
        await expect(dlg).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("restore-backup-choose-file")).toBeVisible();
        await expect(page.getByTestId("restore-backup-file")).toHaveCount(1);
        await expect(page.getByTestId("restore-backup-refresh")).toBeVisible();
        const radios = page.locator('input[name="restore-backup-choice"]');
        await expect(radios.first()).toBeVisible({ timeout: 20_000 });
        // Newest first: the backup check-db just created (taken when only 备份卡片一 existed).
        await radios.first().check();
        await expect(page.getByTestId("restore-backup-ok")).toBeEnabled({ timeout: 10_000 });
        await page.getByTestId("restore-backup-ok").click();
        await expect(dlg).toHaveCount(0, { timeout: 60_000 });
        await expect(page.getByTestId("toast")).toContainText("已从备份恢复集合", { timeout: 20_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 30_000 });
        await waitForCore(page, "default");
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
        // The collection was replaced by the backup: only 备份卡片一 remains.
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 30_000 });

        tracker.expectClean();
    });

    test("restore backup from a chosen .colpkg file: a confirmation hint appears first, then 恢复 replaces the collection", async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "文件备份卡片", "文件备份答案");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Export the collection as .colpkg (File → 导出; default format colpkg) to get a real backup file.
        await openMenuItem(page, "menubar-file", "menu-export");
        await expect(page.getByTestId("dialog-export")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("export-format")).toHaveValue("colpkg", { timeout: 15_000 });
        const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-ok").click()]);
        const backupPath = testInfo.outputPath("collection-backup.colpkg");
        await download.saveAs(backupPath);
        // ExportCollectionPackage temporarily closes the collection; the dialog reopens the current
        // collection via CollectionService.OpenCollection before returning, so the main window stays usable.
        await expect(page.getByTestId("export-status")).toContainText("已导出集合", { timeout: 20_000 });
        await page.getByTestId("export-cancel").click();
        await expect(page.getByTestId("dialog-export")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();
        // Still usable after the colpkg export (no CollectionNotOpen): add another card.
        await addNote(page, "文件备份卡片二", "文件备份答案二");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });

        // Pick the exported .colpkg through the hidden file input: confirm hint appears before restoring.
        await openMenuItem(page, "menubar-file", "menu-restore-backup");
        const dlg = page.getByTestId("dialog-restore-backup");
        await expect(dlg).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("restore-backup-file").setInputFiles(backupPath);
        const confirm = page.getByTestId("restore-backup-confirm");
        await expect(confirm).toBeVisible({ timeout: 15_000 });
        await expect(confirm).toContainText("collection-backup.colpkg");
        await expect(page.getByTestId("restore-backup-ok")).toBeEnabled({ timeout: 10_000 });
        await page.getByTestId("restore-backup-ok").click();
        await expect(dlg).toHaveCount(0, { timeout: 60_000 });
        await expect(page.getByTestId("toast")).toContainText("已从备份恢复集合", { timeout: 20_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 30_000 });
        await waitForCore(page, "default");
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
        // Back to the exported state: only 文件备份卡片 remains.
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 30_000 });

        tracker.expectClean();
    });
});
