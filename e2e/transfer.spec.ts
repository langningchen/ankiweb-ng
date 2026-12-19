import { statSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { addNote, gotoApp, openDeckMenu, trackErrors, zhStorageState } from "./helpers";

/** Export 系统默认 as .apkg through the real export dialog and return the saved path. */
async function exportDefaultDeck(page: Page, testInfo: TestInfo): Promise<string> {
    await openDeckMenu(page, 1, "deck-menu-export");
    await expect(page.getByTestId("dialog-export")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("export-format")).toHaveValue("apkg");
    const downloadPromise = page.waitForEvent("download", { timeout: 45_000 });
    await page.getByTestId("export-ok").click();
    const download = await downloadPromise;
    const suggested = download.suggestedFilename();
    expect(suggested).toMatch(/\.apkg$/);
    const target = testInfo.outputPath("roundtrip.apkg");
    await download.saveAs(target);
    const size = statSync(target).size;
    expect(size).toBeGreaterThan(1024);
    await expect(page.getByTestId("export-status")).toContainText("已导出 1 条笔记", { timeout: 20_000 });
    await expect(page.getByTestId("export-status")).toContainText(".apkg");
    await page.getByTestId("export-cancel").click();
    await expect(page.getByTestId("dialog-export")).toHaveCount(0, { timeout: 10_000 });
    return target;
}

/** Import a package file through the real import dialog and return the result text. */
async function importPackage(page: Page, filePath: string): Promise<string> {
    await page.getByTestId("deck-import").click();
    await expect(page.getByTestId("dialog-import")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("import-file-input").setInputFiles(filePath);
    await expect(page.getByTestId("import-file-name")).toContainText("roundtrip.apkg", { timeout: 15_000 });
    await expect(page.getByTestId("import-ok")).toBeEnabled();
    await page.getByTestId("import-ok").click();
    const result = page.getByTestId("import-result");
    const error = page.getByTestId("import-error");
    await expect(result.or(error)).toBeVisible({ timeout: 45_000 });
    await expect(error).toHaveCount(0);
    const text = (await result.innerText()).trim();
    await page.getByTestId("import-close").click();
    await expect(page.getByTestId("dialog-import")).toHaveCount(0, { timeout: 10_000 });
    return text;
}

test.describe("import / export", () => {
    test("export .apkg (non-empty download), re-import into the same collection reports duplicates", async ({ page }, testInfo) => {
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "日本的首都是？", "东京");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        const apkg = await exportDefaultDeck(page, testInfo);

        const result = await importPackage(page, apkg);
        expect(result).toContain("导入成功");
        expect(result).toContain("已在您的集合中");

        // The card count is unchanged: the duplicate note did not create a second card.
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("deck-row-1")).toContainText("系统默认");
        // No stray "Default" deck is created by the round trip (QA-REPORT Bug 1, fixed).
        await expect(page.locator('[data-testid^="deck-row-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(page.getByTestId("deck-table")).not.toContainText("Default");
        await expect(page.getByTestId("deck-browser")).toBeVisible();

        tracker.expectClean();
    });

    // Regression test for QA-REPORT Bug 1 (fixed): the exported package stores the
    // default deck as "Default" while this collection shows it as "系统默认";
    // importing into a fresh collection must map it back onto the default deck
    // instead of creating a duplicate "Default" deck and a second card.
    test("importing the exported .apkg into a fresh collection merges into 系统默认 without a stray Default deck", async ({ browser }, testInfo) => {
        const sourceContext = await browser.newContext({ viewport: { width: 1280, height: 840 }, acceptDownloads: true, storageState: zhStorageState() });
        const sourcePage = await sourceContext.newPage();
        await gotoApp(sourcePage);
        await addNote(sourcePage, "日本的首都是？", "东京");
        await expect(sourcePage.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        const apkg = await exportDefaultDeck(sourcePage, testInfo);
        await sourceContext.close();

        const targetContext = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState() });
        const targetPage = await targetContext.newPage();
        await gotoApp(targetPage);
        const result = await importPackage(targetPage, apkg);
        expect(result).toContain("导入成功");
        expect(result).toContain("已导入 1 条新笔记");
        // Only the default deck should exist, holding exactly one new card.
        await expect(targetPage.locator('[data-testid^="deck-row-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(targetPage.getByTestId("deck-table")).not.toContainText("Default");
        await expect(targetPage.getByTestId("deck-table")).toContainText("系统默认");
        await expect(targetPage.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await targetContext.close();
    });
});
