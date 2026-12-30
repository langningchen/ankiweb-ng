import { expect, test } from "@playwright/test";
import { gotoApp, openMenuItem, trackErrors } from "./helpers";

async function createDeck(page: import("@playwright/test").Page, name: string): Promise<void> {
    await page.getByTestId("deck-create").click();
    await expect(page.getByTestId("dialog-create-deck")).toBeVisible();
    await page.getByTestId("create-deck-input").fill(name);
    await page.getByTestId("create-deck-ok").click();
    await expect(page.getByTestId("dialog-create-deck")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('[data-testid^="deck-link-"]').filter({ hasText: name }).first()).toBeVisible({ timeout: 15_000 });
}

function deckLink(page: import("@playwright/test").Page, name: string) {
    return page.locator('[data-testid^="deck-link-"]').filter({ hasText: name }).first();
}

test.describe("deck drag-and-drop reparent (desktop Anki parity)", () => {
    test("dragging a deck onto another deck reparents it; dragging to the top-level row unnests it; works with Enhance main window installed", async ({ page }) => {
        test.setTimeout(180_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        // Install the unofficial Enhance main window plugin: its table header/column injection
        // must not interfere with the host's deck-row drag-and-drop.
        const origin = new URL(page.url()).origin;
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(page.getByTestId("dialog-addons")).toBeVisible();
        await page.getByTestId("plugin-url-open").click();
        const urlDialog = page.getByTestId("dialog-plugin-url");
        await expect(urlDialog).toBeVisible();
        await urlDialog.getByTestId("plugin-url-input").fill(`${origin}/plugins/enhance-main-window.js`);
        await expect(urlDialog.getByTestId("plugin-install-url")).toBeEnabled({ timeout: 30_000 });
        await urlDialog.getByTestId("plugin-install-url").click();
        await expect(urlDialog).toHaveCount(0, { timeout: 30_000 });
        await expect(page.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 30_000 });
        await expect(page.locator('[data-testid^="plugin-error-"]')).toHaveCount(0);
        await page.getByTestId("plugin-close").click();
        await expect(page.getByTestId("dialog-addons")).toHaveCount(0);
        await expect(page.locator('table.deck-table[data-awp-emw="1"]')).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('thead th[data-awp-emw-col]').first()).toBeVisible({ timeout: 15_000 });

        await createDeck(page, "拖拽父牌组");
        await createDeck(page, "拖拽子牌组");
        const parentLink = deckLink(page, "拖拽父牌组");
        const childLink = deckLink(page, "拖拽子牌组");
        await expect(parentLink).toBeVisible();
        await expect(childLink).toBeVisible();
        const parentId = String(await parentLink.getAttribute("data-testid")).replace("deck-link-", "");
        const parentRow = page.getByTestId(`deck-row-${parentId}`);
        const childRow = page.locator('[data-testid^="deck-row-"]').filter({ has: childLink }).first();
        await expect(parentRow).toBeVisible();
        await expect(childRow).toBeVisible();

        // Drag the child onto the parent row -> reparented as a subdeck.
        await childRow.dragTo(parentRow);
        await expect(parentRow).toBeVisible();
        const toggle = page.getByTestId(`deck-collapse-${parentId}`);
        await expect(toggle).toBeVisible({ timeout: 15_000 });
        if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
        await expect(deckLink(page, "拖拽子牌组")).toBeVisible({ timeout: 15_000 });
        await expect(deckLink(page, "拖拽子牌组")).toHaveAttribute("title", "拖拽父牌组::拖拽子牌组", { timeout: 15_000 });

        // Drag the nested child to the top-level drop row -> moved back to the root.
        const nestedChildRow = page.locator('[data-testid^="deck-row-"]').filter({ has: deckLink(page, "拖拽子牌组") }).first();
        await nestedChildRow.dragTo(page.getByTestId("deck-top-level-drop"));
        await expect.poll(async () => deckLink(page, "拖拽子牌组").getAttribute("title"), { timeout: 15_000 }).toBe("拖拽子牌组");
        await expect(deckLink(page, "拖拽父牌组")).toHaveAttribute("title", "拖拽父牌组");

        tracker.expectClean();
    });
});
