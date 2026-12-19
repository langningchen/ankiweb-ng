import { expect, test, type Page } from "@playwright/test";
import { addNote, gotoApp, openMenuItem, startReviewOfDefaultDeck, trackErrors, waitForCore } from "./helpers";

/** Wait until the iframe rendered by a CardFrame (srcDoc) typesets MathJax (mjx-container). */
async function expectIframeMathJax(page: Page, frameLocator: ReturnType<Page["frameLocator"]>, timeout = 25_000): Promise<void> {
    await expect(frameLocator.locator("mjx-container").first()).toBeVisible({ timeout });
}

test.describe("MathJax and Image Occlusion preview runtime", () => {
    test("MathJax: \(x^2\) renders as mjx-container offline in review, browse card frame and browse preview, and in the card-template preview", async ({ page }) => {
        test.setTimeout(210_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await addNote(page, "计算 \\(x^2\\)", "平方");
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Review: question and answer sides both typeset the LaTeX from the front field.
        await startReviewOfDefaultDeck(page);
        const reviewer = page.getByTestId("reviewer");
        await expect(reviewer.locator("mjx-container").first()).toBeVisible({ timeout: 25_000 });
        await expect(reviewer).toContainText("计算");
        await page.getByTestId("review-show-answer").click();
        await expect(page.getByTestId("review-card-content")).toHaveAttribute("data-side", "answer");
        await expect(reviewer.locator("mjx-container").first()).toBeVisible({ timeout: 20_000 });
        await page.getByTestId("toolbar-decks").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });

        // Browse (in-app screen): the editor card frame typesets the rendered card.
        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(1, { timeout: 30_000 });
        await rows.first().click();
        // Browse renders cards in the preview overlay (its CardFrame is the only browse card iframe).
        await page.getByTestId("browse-tab-preview").click();
        const preview = page.getByTestId("browse-preview-overlay");
        await expect(preview).toBeVisible({ timeout: 20_000 });
        await expect(preview.getByTestId("browse-card-frame")).toBeVisible({ timeout: 20_000 });
        await expectIframeMathJax(page, preview.frameLocator('[data-testid="browse-card-frame"]'));
        await page.keyboard.press("Escape");
        await expect(preview).toHaveCount(0, { timeout: 15_000 });
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        // Card-template preview: put \(x^2\) in the front template -> the preview iframe typesets it.
        await openMenuItem(page, "menubar-tools", "menu-note-types");
        await expect(page.getByTestId("note-types-dialog")).toBeVisible({ timeout: 20_000 });
        const items = page.locator('[data-testid^="nt-item-"]');
        await expect(items.first()).toBeVisible({ timeout: 30_000 });
        await items.filter({ hasText: /^问答题/ }).first().click();
        await page.getByTestId("nt-open-cards").click();
        const cards = page.getByTestId("card-types-dialog");
        await expect(cards).toBeVisible({ timeout: 20_000 });
        const qfmt = page.getByTestId("ct-qfmt");
        await expect(qfmt).toBeVisible({ timeout: 20_000 });
        await qfmt.fill("\\(x^2\\) {{正面}}");
        await expect(page.getByTestId("ct-preview-frame")).toBeVisible({ timeout: 20_000 });
        await expectIframeMathJax(page, page.frameLocator('[data-testid="ct-preview-frame"]'));
        // Leave without saving: cancel -> discard changes.
        await page.getByTestId("ct-cancel").click();
        const discard = page.getByTestId("ct-discard-dialog");
        await expect(discard).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("ct-discard-discard").click();
        await expect(cards).toHaveCount(0, { timeout: 15_000 });
        await page.getByTestId("nt-close").click();
        await expect(page.getByTestId("note-types-dialog")).toHaveCount(0, { timeout: 15_000 });

        tracker.expectClean();
    });

    test("Image Occlusion: creating the 图片遮盖 note type works and its card-template preview renders the IO runtime without ReferenceError", async ({ page }) => {
        test.setTimeout(120_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        await openMenuItem(page, "menubar-tools", "menu-note-types");
        const manager = page.getByTestId("note-types-dialog");
        await expect(manager).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('[data-testid^="nt-item-"]').first()).toBeVisible({ timeout: 30_000 });

        // A fresh collection already ships the built-in 图片遮盖 (Image Occlusion) note type.
        const ioItem = page.locator('[data-testid^="nt-item-"]').filter({ hasText: "图片遮盖" }).first();
        await expect(ioItem).toBeVisible({ timeout: 20_000 });

        // Open its card templates: the preview iframe must render the Image Occlusion runtime.
        await ioItem.click();
        await page.getByTestId("nt-open-cards").click();
        const cards = page.getByTestId("card-types-dialog");
        await expect(cards).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("ct-preview-error")).toHaveCount(0);
        await expect(page.getByTestId("ct-preview-frame")).toBeVisible({ timeout: 20_000 });
        // The template preview iframe is re-created/re-rendered while the preview loads
        // (srcDoc navigation), so re-acquire its frame on every poll rather than holding a
        // stale Frame handle (which can throw "Execution context was destroyed").
        const previewProbe = async (): Promise<{ io: boolean; text: string } | null> => {
            const handle = await page.getByTestId("ct-preview-frame").first().elementHandle().catch(() => null);
            if (!handle) return null;
            const frame = await handle.contentFrame().catch(() => null);
            if (!frame) return null;
            try {
                const io = await frame.evaluate(() => Boolean((window as unknown as { anki?: { imageOcclusion?: unknown } }).anki?.imageOcclusion));
                const text = (await frame.locator("body").innerText()).trim();
                return { io, text };
            } catch {
                return null; // navigation in progress; retry on next poll
            }
        };
        // The IO review runtime is injected into the preview document and the empty-field
        // preview shows the runtime placeholder from io-runtime.js (no ReferenceError).
        await expect
            .poll(async () => {
                const probe = await previewProbe();
                return Boolean(probe && probe.io && probe.text.includes("No image to show"));
            }, { timeout: 25_000 })
            .toBe(true);
        const probe = await previewProbe();
        expect(probe).not.toBeNull();
        const bodyText = probe!.text;
        expect(bodyText).not.toContain("ReferenceError");
        expect(bodyText).not.toContain("加载图片遮盖时候出错");
        await expect(page.getByTestId("ct-preview-error")).toHaveCount(0);
        // Close: unedited card types close directly with ct-cancel, then close the manager.
        await page.getByTestId("ct-cancel").click();
        await expect(cards).toHaveCount(0, { timeout: 15_000 });
        await page.getByTestId("nt-close").click();
        await expect(manager).toHaveCount(0, { timeout: 15_000 });

        tracker.expectClean();
    });
});
