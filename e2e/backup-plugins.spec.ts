import { expect, test } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, reloadApp, trackErrors, waitForCore } from "./helpers";

test.describe("plugins and backup restore", () => {
    test("plugins dialog (original Anki layout): 工具→插件 and Ctrl+Shift+A; Get Add-ons opens a separate browser window; toggle, settings, reject unsupported files/URLs, delete; persists across reload", async ({ page }) => {
        test.setTimeout(200_000);
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openMenuItem(page, "menubar-tools", "menu-addons");
        const dialog = page.getByTestId("dialog-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("plugin-close")).toBeVisible();
        await expect(page.getByTestId("plugin-desktop-notice")).toBeVisible();
        await expect(dialog.getByTestId("plugin-desktop-notice")).toContainText("仅支持浏览器 JS 插件");
        await expect(page.getByTestId("plugin-empty")).toBeVisible({ timeout: 15_000 });
        // Original layout: list on the left, action column on the right; the built-in catalog is NOT embedded.
        await expect(dialog.getByTestId("plugin-list")).toBeVisible();
        await expect(dialog.getByTestId("plugin-get-addons")).toBeVisible();
        await expect(dialog.getByTestId("plugin-catalog")).toHaveCount(0);
        await expect(dialog.getByTestId("plugin-settings")).toBeDisabled();
        await expect(dialog.getByTestId("plugin-toggle")).toBeDisabled();
        await expect(dialog.getByTestId("plugin-delete")).toBeDisabled();

        // "Get Add-ons…" opens a real browser window (/plugin-catalog?popup=1), not an in-app dialog.
        const [catalogPopup] = await Promise.all([
            page.waitForEvent("popup"),
            dialog.getByTestId("plugin-get-addons").click(),
        ]);
        await catalogPopup.waitForLoadState("domcontentloaded");
        const popupTracker = trackErrors(catalogPopup);
        await waitForCore(catalogPopup, "default");
        await expect.poll(() => new URL(catalogPopup.url()).pathname).toBe("/plugin-catalog");
        expect(new URL(catalogPopup.url()).searchParams.get("popup")).toBe("1");
        await expect(catalogPopup.getByTestId("screen-layer")).toHaveAttribute("data-standalone", "1");
        await expect(catalogPopup.getByTestId("plugin-catalog-window")).toBeVisible({ timeout: 45_000 });
        await expect(catalogPopup.getByTestId("plugin-catalog-window")).toContainText("Anki Web NG 插件");
        await expect(catalogPopup.getByTestId("plugin-catalog-window")).toContainText("与 Anki 官方及原作者无关");
        await expect(catalogPopup.locator('[data-testid^="plugin-catalog-item-"]')).toHaveCount(8);
        await expect(catalogPopup.getByTestId("plugin-catalog-window")).toContainText("Hide Mouse Cursor");
        await expect(catalogPopup.getByTestId("plugin-catalog-window")).toContainText("Toggle front and back card");
        // Install two built-ins from the catalog window.
        await catalogPopup.getByTestId("plugin-catalog-install-toggle-front-back").click();
        await expect(catalogPopup.getByTestId("plugin-catalog-status")).toContainText("已安装并加载插件", { timeout: 20_000 });
        await expect(catalogPopup.getByTestId("plugin-catalog-status")).toContainText("Toggle front and back card");
        await expect(catalogPopup.getByTestId("plugin-catalog-install-toggle-front-back")).toBeDisabled();
        await expect(catalogPopup.getByTestId("plugin-catalog-install-toggle-front-back")).toContainText("已安装");
        await catalogPopup.getByTestId("plugin-catalog-install-hide-mouse-cursor").click();
        await expect(catalogPopup.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeDisabled({ timeout: 20_000 });
        await expect(catalogPopup.getByTestId("plugin-catalog-status")).toContainText("Hide Mouse Cursor");
        // The main window Add-ons list updates across windows (storage sync).
        const items = dialog.locator('[data-testid^="plugin-item-"]');
        await expect(items).toHaveCount(2, { timeout: 20_000 });
        await expect(dialog).toContainText("Toggle front and back card");
        await expect(dialog).toContainText("Hide Mouse Cursor");
        // Check for Updates reports no updates when installed plugins are current.
        await expect(dialog.getByTestId("plugin-check-updates")).toContainText("检查更新");
        await dialog.getByTestId("plugin-check-updates").click();
        await expect(dialog.getByTestId("plugin-status")).toContainText("没有可用更新。", { timeout: 15_000 });
        // The catalog Close button closes the browser window.
        await catalogPopup.getByTestId("plugin-catalog-close").click();
        await expect.poll(() => catalogPopup.isClosed(), { timeout: 15_000 }).toBe(true);
        popupTracker.expectClean();
        await page.bringToFront();

        // Select an item: action buttons become enabled; toggle it off/on.
        const toggleItem = items.filter({ hasText: "Toggle front and back card" }).first();
        await toggleItem.click();
        await expect(toggleItem).toHaveAttribute("aria-selected", "true");
        await expect(dialog.getByTestId("plugin-toggle")).toBeEnabled();
        await expect(dialog.getByTestId("plugin-delete")).toBeEnabled();
        await expect(dialog.getByTestId("plugin-settings")).toBeDisabled();
        await dialog.getByTestId("plugin-toggle").click();
        await expect(toggleItem).toContainText("已禁用", { timeout: 10_000 });
        await expect(dialog.getByTestId("plugin-status")).toContainText("已禁用插件", { timeout: 10_000 });
        await dialog.getByTestId("plugin-toggle").click();
        await expect(toggleItem).not.toContainText("已禁用", { timeout: 10_000 });
        await expect(dialog.getByTestId("plugin-status")).toContainText("已启用插件", { timeout: 10_000 });

        // Desktop Python/.ankiaddon plugins are rejected with an explanation (no crash).
        await dialog.getByTestId("plugin-install-file").setInputFiles({
            name: "desktop-plugin.py",
            mimeType: "text/x-python",
            buffer: Buffer.from("print(desktop plugin)\n"),
        });
        await expect(dialog.getByTestId("plugin-status")).toContainText("无法在浏览器中运行", { timeout: 10_000 });
        await expect(items).toHaveCount(2);
        // Non-http(s) URLs are rejected inside the separate Install-from-URL dialog.
        await dialog.getByTestId("plugin-url-open").click();
        const urlDialog = page.getByTestId("dialog-plugin-url");
        await expect(urlDialog).toBeVisible();
        await urlDialog.getByTestId("plugin-url-input").fill("ftp://example.com/evil.js");
        await urlDialog.getByTestId("plugin-install-url").click();
        await expect(urlDialog.getByTestId("plugin-url-error")).toContainText("仅支持从 http/https 地址安装插件", { timeout: 10_000 });
        await urlDialog.getByTestId("plugin-url-cancel").click();
        await expect(urlDialog).toHaveCount(0, { timeout: 10_000 });
        await expect(items).toHaveCount(2);

        // Close, reload, reopen: installed plugins persist.
        await dialog.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(dialog.locator('[data-testid^="plugin-item-"]')).toHaveCount(2, { timeout: 20_000 });
        const [catalogPopup2] = await Promise.all([
            page.waitForEvent("popup"),
            dialog.getByTestId("plugin-get-addons").click(),
        ]);
        await catalogPopup2.waitForLoadState("domcontentloaded");
        const popupTracker2 = trackErrors(catalogPopup2);
        await waitForCore(catalogPopup2, "default");
        await expect(catalogPopup2.getByTestId("plugin-catalog-window")).toBeVisible({ timeout: 45_000 });
        await expect(catalogPopup2.getByTestId("plugin-catalog-install-toggle-front-back")).toBeDisabled();
        await expect(catalogPopup2.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeDisabled();
        await catalogPopup2.getByTestId("plugin-catalog-close").click();
        await expect.poll(() => catalogPopup2.isClosed(), { timeout: 15_000 }).toBe(true);
        popupTracker2.expectClean();
        await page.bringToFront();

        // Config button: select Hide Mouse Cursor and open the unified host settings window.
        const mouseItem = dialog.locator('[data-testid^="plugin-item-"]').filter({ hasText: "Hide Mouse Cursor" }).first();
        await mouseItem.click();
        await expect(dialog.getByTestId("plugin-settings")).toBeEnabled();
        await dialog.getByTestId("plugin-settings").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        const settingsDialog = page.getByTestId("dialog-plugin-settings");
        await expect(settingsDialog).toBeVisible({ timeout: 10_000 });
        await expect(settingsDialog).toContainText("Hide Mouse Cursor");
        const hmcSettings = page.locator('[data-testid="plugin-settings-content"] [data-awp="hide-mouse-cursor"]');
        await expect(hmcSettings).toBeVisible();
        await expect(hmcSettings).toContainText("Only when fullscreen");
        await expect(hmcSettings).toContainText("Only on the Review screen");
        await expect(hmcSettings).toContainText("Unofficial");
        await page.getByTestId("plugin-settings-close").click();
        await expect(settingsDialog).toHaveCount(0, { timeout: 10_000 });

        // Delete one plugin; the deletion persists across another reload.
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        const mouseItem2 = dialog.locator('[data-testid^="plugin-item-"]').filter({ hasText: "Hide Mouse Cursor" }).first();
        await mouseItem2.click();
        await dialog.getByTestId("plugin-delete").click();
        await expect(dialog.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(dialog.getByTestId("plugin-status")).toContainText("已删除插件", { timeout: 10_000 });
        await expect(dialog.getByTestId("plugin-status")).toContainText("Hide Mouse Cursor");
        await dialog.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(dialog.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 20_000 });
        // The deleted built-in can be installed again from the catalog window.
        const [catalogPopup3] = await Promise.all([
            page.waitForEvent("popup"),
            dialog.getByTestId("plugin-get-addons").click(),
        ]);
        await catalogPopup3.waitForLoadState("domcontentloaded");
        await waitForCore(catalogPopup3, "default");
        await expect(catalogPopup3.getByTestId("plugin-catalog-window")).toBeVisible({ timeout: 45_000 });
        await expect(catalogPopup3.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeEnabled();
        await catalogPopup3.getByTestId("plugin-catalog-close").click();
        await expect.poll(() => catalogPopup3.isClosed(), { timeout: 15_000 }).toBe(true);
        await page.bringToFront();

        // Ctrl+Shift+A opens the same dialog; Escape closes it.
        await dialog.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await page.keyboard.press("Control+Shift+A");
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        tracker.expectClean();
    });

    test("legacy installed built-in plugins (old Chinese names/code) are migrated to the shipped English plugin automatically", async ({ page }) => {
        test.setTimeout(120_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await page.evaluate(() => {
            const legacy = {
                id: "plugin-legacy-hmc",
                name: "隐藏鼠标指针（Hide Mouse Cursor）",
                version: "1.2.0",
                author: "用户自制网页版复刻（非官方）",
                description: "legacy Chinese description",
                code: "export const manifest = { name: \"隐藏鼠标指针（Hide Mouse Cursor）\", version: \"1.2.0\", author: \"x\", description: \"legacy\" }; export default function setup(api) {};",
                enabled: true,
                installedAt: 12345,
            };
            localStorage.setItem("ankiweb-ng.plugins", JSON.stringify([legacy]));
            localStorage.setItem("ankiweb-ng.plugin.hide-mouse-cursor", JSON.stringify({ only_fullscreen: false, only_review: true }));
        });
        await reloadApp(page);
        await expect
            .poll(async () => {
                return await page.evaluate(() => {
                    const raw = localStorage.getItem("ankiweb-ng.plugins");
                    const list = raw ? JSON.parse(raw) : [];
                    const p = list[0];
                    return p ? { id: p.id, name: p.name, version: p.version, hasChinese: /[\u4e00-\u9fff]/.test(p.code), english: p.code.includes("Unofficial web port") } : null;
                });
            }, { timeout: 30_000 })
            .toEqual({ id: "plugin-legacy-hmc", name: "Hide Mouse Cursor", version: "1.3.0", hasChinese: false, english: true });
        // Existing settings are preserved.
        const storedSettings = await page.evaluate(() => localStorage.getItem("ankiweb-ng.plugin.hide-mouse-cursor"));
        expect(storedSettings).toContain("only_fullscreen");
        await openMenuItem(page, "menubar-tools", "menu-addons");
        const dialog = page.getByTestId("dialog-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(dialog).toContainText("Hide Mouse Cursor");
        await expect(dialog).not.toContainText("隐藏鼠标指针");
        await page.getByTestId("plugin-close").click();
        await expect(dialog).toHaveCount(0, { timeout: 10_000 });
        tracker.expectClean();
    });

    test("plugin UI is English when the app language is English (host, catalog window and plugin settings contain no Chinese)", async ({ page }) => {
        test.setTimeout(120_000);
        const tracker = trackErrors(page);
        await page.addInitScript(() => {
            try { localStorage.setItem("ankiweb-ng.lang", "en-US"); } catch {}
        });
        await gotoApp(page, "/?windows=inapp", false);
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
        await openMenuItem(page, "menubar-tools", "menu-addons");
        const dialog = page.getByTestId("dialog-addons");
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(dialog).toContainText("Add-ons");
        await expect(dialog).toContainText("Get Add-ons…");
        await expect(dialog).toContainText("Install from file…");
        await expect(dialog.getByTestId("plugin-check-updates")).toContainText("Check for Updates");
        expect(await dialog.innerText()).not.toMatch(/[\u4e00-\u9fff]/);
        await dialog.getByTestId("plugin-check-updates").click();
        await expect(dialog.getByTestId("plugin-status")).toContainText("No updates available.", { timeout: 15_000 });

        const [popup] = await Promise.all([
            page.waitForEvent("popup"),
            dialog.getByTestId("plugin-get-addons").click(),
        ]);
        await popup.waitForLoadState("domcontentloaded");
        await waitForCore(popup, "default");
        await expect(popup.getByTestId("plugin-catalog-window")).toBeVisible({ timeout: 45_000 });
        expect(await popup.getByTestId("plugin-catalog-window").innerText()).not.toMatch(/[\u4e00-\u9fff]/);
        await popup.getByTestId("plugin-catalog-install-hide-mouse-cursor").click();
        await expect(popup.getByTestId("plugin-catalog-install-hide-mouse-cursor")).toBeDisabled({ timeout: 20_000 });
        await expect(popup.getByTestId("plugin-catalog-status")).toContainText("Hide Mouse Cursor");
        await expect(popup.getByTestId("plugin-catalog-status")).not.toContainText('plugin ""');
        expect(await popup.getByTestId("plugin-catalog-window").innerText()).not.toMatch(/[\u4e00-\u9fff]/);
        await popup.getByTestId("plugin-catalog-close").click();
        await expect.poll(() => popup.isClosed(), { timeout: 15_000 }).toBe(true);
        await page.bringToFront();

        const item = dialog.locator('[data-testid^="plugin-item-"]').filter({ hasText: "Hide Mouse Cursor" }).first();
        await expect(item).toBeVisible({ timeout: 20_000 });
        await item.click();
        await dialog.getByTestId("plugin-settings").click();
        const settings = page.getByTestId("dialog-plugin-settings");
        await expect(settings).toBeVisible({ timeout: 10_000 });
        await expect(settings).toContainText("Hide Mouse Cursor");
        expect(await settings.innerText()).not.toMatch(/[\u4e00-\u9fff]/);
        await page.getByTestId("plugin-settings-close").click();
        await expect(settings).toHaveCount(0, { timeout: 10_000 });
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