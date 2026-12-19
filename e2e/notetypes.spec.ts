import { expect, test } from "@playwright/test";
import { gotoApp, openMenuItem, reloadApp, trackErrors } from "./helpers";

test.describe("note types: field options persist", () => {
    test("field font, font size and RTL option are saved to the core and survive close + reload", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        await openMenuItem(page, "menubar-tools", "menu-note-types");
        await expect(page.getByTestId("note-types-dialog")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("note-types-window")).toBeVisible({ timeout: 20_000 });
        const items = page.locator('[data-testid^="nt-item-"]');
        await expect(items.first()).toBeVisible({ timeout: 30_000 });

        // Pick the basic Q&A notetype (问答题).
        const item = items.filter({ hasText: /^问答题/ }).first();
        await expect(item).toBeVisible({ timeout: 15_000 });
        const itemTestId = String(await item.getAttribute("data-testid"));
        await item.click();

        // 26.11 structure: the manager has no tabs; 字段… opens the fields dialog for the selected notetype.
        await expect(page.getByTestId("nt-open-fields")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("nt-open-fields").click();
        await expect(page.getByTestId("fields-dialog")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("nt-field-form")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("nt-field-0")).toBeVisible({ timeout: 15_000 });
        const font = page.getByTestId("nt-field-font");
        const fontSize = page.getByTestId("nt-field-fontsize");
        const rtl = page.getByTestId("nt-field-rtl");
        await expect(fontSize).toBeVisible({ timeout: 15_000 });
        await expect(fontSize).not.toHaveValue("27");
        await fontSize.fill("27");
        await expect(fontSize).toHaveValue("27");
        const fontValues = await font.locator("option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
        const currentFont = await font.inputValue();
        const newFont = fontValues.find((v) => v && v !== currentFont) ?? currentFont;
        await font.selectOption(newFont);
        await expect(font).toHaveValue(newFont);
        if (!(await rtl.isChecked())) await rtl.click();
        await expect(rtl).toBeChecked();

        // fields-save persists to the core and closes the fields dialog (the manager stays open).
        await page.getByTestId("fields-save").click();
        await expect(page.getByTestId("fields-dialog")).toHaveCount(0, { timeout: 20_000 });
        await expect(page.getByTestId("note-types-dialog")).toBeVisible();

        // Reopen the fields dialog: the values come back from the saved notetype.
        await page.getByTestId("nt-open-fields").click();
        await expect(page.getByTestId("fields-dialog")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("nt-field-fontsize")).toHaveValue("27", { timeout: 20_000 });
        await expect(page.getByTestId("nt-field-font")).toHaveValue(newFont);
        await expect(page.getByTestId("nt-field-rtl")).toBeChecked();
        await page.getByTestId("fields-cancel").click();
        await expect(page.getByTestId("fields-dialog")).toHaveCount(0, { timeout: 15_000 });
        await page.getByTestId("nt-close").click();
        await expect(page.getByTestId("note-types-dialog")).toHaveCount(0, { timeout: 15_000 });

        // Reload and reopen: the field options are read back from the real collection.
        await reloadApp(page);
        await openMenuItem(page, "menubar-tools", "menu-note-types");
        await expect(page.getByTestId("note-types-dialog")).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-testid^="nt-item-"]').first()).toBeVisible({ timeout: 30_000 });
        await page.getByTestId(itemTestId).click();
        await page.getByTestId("nt-open-fields").click();
        await expect(page.getByTestId("fields-dialog")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("nt-field-fontsize")).toHaveValue("27", { timeout: 20_000 });
        await expect(page.getByTestId("nt-field-font")).toHaveValue(newFont);
        await expect(page.getByTestId("nt-field-rtl")).toBeChecked();
        await page.getByTestId("fields-cancel").click();
        await expect(page.getByTestId("fields-dialog")).toHaveCount(0, { timeout: 15_000 });
        await page.getByTestId("nt-close").click();
        await expect(page.getByTestId("note-types-dialog")).toHaveCount(0, { timeout: 15_000 });

        tracker.expectClean();
    });
});
