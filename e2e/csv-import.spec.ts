import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { gotoApp, trackErrors } from "./helpers";

const CSV_CONTENT = [
    "Front,Back,Tags",
    '"日本的首都是？","东京，日本",geo',
    '"他说：""你好""","第一行\n第二行",quote',
    '"Comma, test","a,b,c",x y',
    "",
].join("\n");

test.describe("CSV import", () => {
    test("import a UTF-8 CSV with Chinese, commas, quotes and a newline; mapping; card count and browse verify", async ({ page }, testInfo) => {
        const tracker = trackErrors(page);
        const csvPath = testInfo.outputPath("qa-import.csv");
        writeFileSync(csvPath, CSV_CONTENT, "utf8");

        await gotoApp(page);
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("0");

        // Open 导入 and pick the CSV file.
        await page.getByTestId("deck-import").click();
        await expect(page.getByTestId("dialog-import")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("import-file-input").setInputFiles(csvPath);
        await expect(page.getByTestId("import-file-name")).toContainText("qa-import.csv", { timeout: 15_000 });
        await expect(page.getByTestId("csv-panel")).toBeVisible({ timeout: 20_000 });

        // Auto-detected preview shows the parsed values (Chinese / quotes / newline row).
        const preview = page.getByTestId("csv-preview");
        await expect(preview).toContainText("日本的首都是？", { timeout: 20_000 });
        await expect(preview).toContainText("东京，日本");
        await expect(preview).toContainText('他说："你好"');
        await expect(preview).toContainText("Comma, test");
        await expect(preview).toContainText("第一行");
        await expect(preview).toContainText("第二行");
        await expect(page.getByTestId("csv-encoding")).toContainText("UTF-8");

        // Mark the first row as a header: preview headers become column labels and fields auto-map by name.
        await page.getByTestId("csv-header").click();
        await expect(preview).toContainText("1: Front", { timeout: 20_000 });
        await expect(preview).toContainText("2: Back");
        await expect(preview).toContainText("3: Tags");
        // The header row itself is not a data row anymore.
        await expect(preview).not.toContainText("Front\tBack\tTags");

        // Field mapping selects: 正面 -> Front column (1), 背面 -> Back column (2).
        const field0 = page.getByTestId("csv-field-0");
        const field1 = page.getByTestId("csv-field-1");
        await expect(field0).toHaveValue("1", { timeout: 15_000 });
        await expect(field1).toHaveValue("2");
        const label0 = await field0.locator("option:checked").innerText();
        const label1 = await field1.locator("option:checked").innerText();
        expect(label0).toContain("1: Front");
        expect(label1).toContain("2: Back");
        const fieldRows = await page.locator(".transfer-csv__field-label").allInnerTexts();
        expect(fieldRows.join("|")).toContain("正面");
        expect(fieldRows.join("|")).toContain("背面");
        await expect(page.getByTestId("csv-deck")).toHaveValue("1");
        await expect(page.getByTestId("import-ok")).toBeEnabled();

        // Import through the real core.
        await page.getByTestId("import-ok").click();
        const result = page.getByTestId("import-result");
        const error = page.getByTestId("import-error");
        await expect(result.or(error)).toBeVisible({ timeout: 45_000 });
        await expect(error).toHaveCount(0);
        await expect(result).toContainText("导入成功");
        await expect(result).toContainText("找到 3 条笔记");
        await expect(result).toContainText("已导入 3 条新笔记");
        await page.getByTestId("import-close").click();
        await expect(page.getByTestId("dialog-import")).toHaveCount(0, { timeout: 10_000 });

        // Deck count shows 3 new cards in 系统默认.
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("3", { timeout: 20_000 });

        // Browse: 3 rows with the expected first fields; field contents keep Chinese, commas, quotes and the newline.
        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(3, { timeout: 30_000 });
        await expect(page.getByTestId("browse-status")).toContainText("共 3 张卡片");
        const rowTexts = (await rows.allInnerTexts()).join("\n");
        expect(rowTexts).toContain("日本的首都是？");
        expect(rowTexts).toContain('他说："你好"');
        expect(rowTexts).toContain("Comma, test");

        const textareas = page.locator('[data-testid="browse-fields"] textarea');
        // Select the 日本 row: front/back keep the comma and Chinese text verbatim.
        await rows.filter({ hasText: "日本的首都是？" }).first().click();
        await expect(page.getByTestId("browse-fields")).toBeVisible({ timeout: 15_000 });
        await expect(textareas.nth(0)).toHaveValue("日本的首都是？");
        await expect(textareas.nth(1)).toHaveValue("东京，日本");

        // Select the row with quotes and a newline.
        await rows.filter({ hasText: '他说："你好"' }).first().click();
        await expect(textareas.nth(0)).toHaveValue(/他说：.*你好/);
        await expect(textareas.nth(1)).toHaveValue(/第一行[\s\S]*第二行/);
        // The quote characters survive import (stored HTML-escaped as &quot;).
        const frontValue = await textareas.nth(0).inputValue();
        expect(frontValue).toMatch(/他说：(“|"|&quot;)你好(“|"|&quot;)/);

        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        tracker.expectClean();
    });
});
