import { expect, test } from "@playwright/test";
import { gotoApp, openDeckMenu, reloadApp, trackErrors } from "./helpers";

/** Read the full-name -> deck id mapping from the deck browser links. */
async function deckIdByText(page: import("@playwright/test").Page, text: string): Promise<string> {
    const link = page.locator('[data-testid^="deck-link-"]').filter({ hasText: text }).first();
    await expect(link).toBeVisible();
    const testId = await link.getAttribute("data-testid");
    return String(testId).replace("deck-link-", "");
}

test.describe("deck management", () => {
    test("create a nested deck, expand it, persist across reload, rename and delete", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page);

        // Create nested deck "测试牌组::子牌组" via the 创建牌组 dialog.
        await page.getByTestId("deck-create").click();
        await expect(page.getByTestId("dialog-create-deck")).toBeVisible();
        await page.getByTestId("create-deck-input").fill("测试牌组::子牌组");
        await page.getByTestId("create-deck-ok").click();
        await expect(page.getByTestId("dialog-create-deck")).toHaveCount(0, { timeout: 15_000 });

        // Parent appears; the child is revealed after expanding the parent.
        const parentId = await deckIdByText(page, "测试牌组");
        const parentToggle = page.getByTestId(`deck-collapse-${parentId}`);
        await expect(parentToggle).toBeVisible();
        await expect(page.getByTestId("deck-table")).toContainText("测试牌组");
        if ((await parentToggle.getAttribute("aria-expanded")) === "false") {
            await parentToggle.click();
        }
        await expect(page.getByTestId("deck-table")).toContainText("子牌组");
        const childId = await deckIdByText(page, "子牌组");
        await expect(page.getByTestId(`deck-link-${childId}`)).toHaveText("子牌组");
        await expect(page.getByTestId(`deck-link-${parentId}`)).toHaveText("测试牌组");
        await expect(page.getByTestId(`deck-count-new-${childId}`)).toHaveText("0");

        // Both decks still exist after a full page reload.
        await reloadApp(page);
        await expect(page.getByTestId("deck-table")).toContainText("测试牌组");
        await expect(page.getByTestId(`deck-link-${parentId}`)).toBeVisible();
        const toggleAfterReload = page.getByTestId(`deck-collapse-${parentId}`);
        await expect(toggleAfterReload).toBeVisible();
        if ((await toggleAfterReload.getAttribute("aria-expanded")) === "false") {
            await toggleAfterReload.click();
        }
        await expect(page.getByTestId(`deck-link-${childId}`)).toBeVisible();
        await expect(page.getByTestId(`deck-link-${childId}`)).toHaveText("子牌组");

        // Rename the child through the deck gear menu.
        await openDeckMenu(page, childId, "deck-menu-rename");
        await expect(page.getByTestId("dialog-rename-deck")).toBeVisible();
        // Deck names are full "::"-joined paths: keep the parent prefix so the
        // renamed deck stays nested under 测试牌组.
        await page.getByTestId("rename-deck-input").fill("测试牌组::改名子牌组");
        // Editing the name must clear any prior error instead of showing a bogus "null" error.
        await expect(page.getByTestId("dialog-rename-deck").locator(".dialog-error")).toHaveCount(0);
        await page.getByTestId("rename-deck-ok").click();
        await expect(page.getByTestId("dialog-rename-deck")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator('[data-testid^="deck-link-"]').filter({ hasText: "改名子牌组" })).toBeVisible();
        await expect(page.getByTestId("deck-table")).toContainText("改名子牌组");
        await expect(page.getByTestId("deck-table")).toContainText("测试牌组");
        const renamedId = await deckIdByText(page, "改名子牌组");

        // Rename survives a reload.
        await reloadApp(page);
        const toggleAfterRename = page.getByTestId(`deck-collapse-${parentId}`);
        await expect(toggleAfterRename).toBeVisible({ timeout: 20_000 });
        if ((await toggleAfterRename.getAttribute("aria-expanded")) === "false") {
            await toggleAfterRename.click();
        }
        await expect(page.getByTestId(`deck-link-${renamedId}`)).toHaveText("改名子牌组");

        // Delete the child (with confirmation dialog).
        await openDeckMenu(page, renamedId, "deck-menu-delete");
        await expect(page.getByTestId("dialog-delete-deck")).toBeVisible();
        await page.getByTestId("delete-deck-ok").click();
        await expect(page.getByTestId("dialog-delete-deck")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator('[data-testid^="deck-link-"]').filter({ hasText: "改名子牌组" })).toHaveCount(0);
        await expect(page.getByTestId("deck-table")).toContainText("测试牌组");
        await expect(page.getByTestId("deck-table")).not.toContainText("改名子牌组");

        // Deletion persists across a reload.
        await reloadApp(page);
        await expect(page.getByTestId("deck-table")).toContainText("测试牌组");
        await expect(page.getByTestId("deck-table")).not.toContainText("改名子牌组");
        // The empty default deck is hidden by the official core while another deck exists.
        await expect(page.getByTestId("deck-table")).not.toContainText("系统默认");

        tracker.expectClean();
    });

    test("filtered deck Options opens the filtered-deck options form instead of failing with deck not normal", async ({ page }) => {
        test.setTimeout(150_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        const deckId = await page.evaluate(async () => {
            const anki = (window as unknown as { __anki: { rpc: (s: string, m: string, r?: unknown) => Promise<any> } }).__anki;
            const base = await anki.rpc("DecksService", "GetOrCreateFilteredDeck", { did: 0 });
            const payload = {
                ...base,
                id: base?.id ?? 0,
                name: "FilteredOptionsDeck",
                allowEmpty: true,
                config: {
                    ...(base?.config || {}),
                    reschedule: false,
                    searchTerms: [{ search: "is:new", limit: 1, order: 1 }],
                },
            };
            const res = await anki.rpc("DecksService", "AddOrUpdateFilteredDeck", payload);
            return Number(res?.id ?? 0);
        });
        expect(deckId).toBeGreaterThan(0);
        await reloadApp(page);
        await expect(page.getByTestId(`deck-link-${deckId}`)).toBeVisible({ timeout: 15_000 });
        await openDeckMenu(page, deckId, "deck-menu-options");
        await expect(page.getByTestId("window-deckOptions")).toBeVisible({ timeout: 15_000 });
        const panel = page.getByTestId("filtered-deck-options-panel");
        await expect(panel).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId("deck-options-error")).toHaveCount(0);
        await expect(page.getByTestId("fdopts-name")).toHaveValue("FilteredOptionsDeck");
        await expect(page.getByTestId("fdopts-1-search")).toBeVisible();
        // Saving a renamed filtered deck updates the deck list and closes the options window.
        await page.getByTestId("fdopts-name").fill("FilteredOptionsDeck2");
        // The deck has no matching cards yet; allow saving an empty filtered deck.
        await page.getByTestId("fdopts-allow-empty").check();
        await page.getByTestId("fdopts-save").click();
        await expect(panel).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator('[data-testid^="deck-link-"]').filter({ hasText: "FilteredOptionsDeck2" }).first()).toBeVisible({ timeout: 15_000 });
        tracker.expectClean();
    });
});
