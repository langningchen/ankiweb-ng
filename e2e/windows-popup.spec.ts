import { expect, test, type Page } from "@playwright/test";
import { gotoApp, trackErrors, typeInto, waitForCore } from "./helpers";

async function expectPath(page: Page, path: string): Promise<void> {
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
}

async function openPopup(page: Page, action: () => Promise<void>): Promise<Page> {
    const [popup] = await Promise.all([page.waitForEvent("popup"), action()]);
    await popup.waitForLoadState("domcontentloaded");
    return popup;
}

/** A standalone popup (?popup=1) fills the whole browser viewport (100vw x 100vh), no back bar. */
async function expectPopupChrome(popup: Page, frameTestId: string): Promise<void> {
    await expect(popup.getByTestId(frameTestId)).toBeVisible({ timeout: 45_000 });
    await expect(popup.getByTestId("main-window")).toHaveCount(0);
    await expect(popup.getByTestId("screen-nav")).toHaveCount(0);
    await expect(popup.getByTestId("screen-back")).toHaveCount(0);
    await expect(popup.locator(".ui-window__titlebar")).toHaveCount(0);
    await expect(popup.locator(".ui-window__close")).toHaveCount(0);
    await expect(popup.getByTestId("screen-layer")).toHaveAttribute("data-standalone", "1");
    const vp = popup.viewportSize();
    if (!vp) throw new Error("popup viewport unavailable");
    await expect.poll(async () => {
        const box = await popup.getByTestId(frameTestId).boundingBox();
        if (!box) return "no-box";
        const ok = Math.abs(box.width - vp.width) <= 2 && Math.abs(box.height - vp.height) <= 2;
        return ok ? "ok" : `${box.width.toFixed(1)}x${box.height.toFixed(1)} (viewport ${vp.width}x${vp.height})`;
    }, { timeout: 15_000, message: `popup frame should fill the ${vp.width}x${vp.height} viewport` }).toBe("ok");
}

/** Insert one basic note through the real core RPC (for browse/stats popup content). */
async function addCardViaRpc(page: Page, front: string, back: string): Promise<void> {
    await page.evaluate(async ({ front, back }) => {
        const anki = (window as unknown as { __anki: { rpc: (s: string, m: string, r: unknown) => Promise<Record<string, unknown>> } }).__anki;
        const defaults = await anki.rpc("NotesService", "DefaultsForAdding", { homeDeckOfCurrentReviewCard: 0 });
        const note = await anki.rpc("NotesService", "NewNote", { ntid: defaults.notetypeId });
        note.fields = [front, back];
        note.tags = ["qa-e2e"];
        await anki.rpc("NotesService", "AddNote", { note, deckId: defaults.deckId });
    }, { front, back });
    await page.evaluate(() => (window as unknown as { __ankiUi?: { refresh?: () => void } }).__ankiUi?.refresh?.());
    await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
}

test.describe("browser windows (popup) for add / browse / stats / deck options", () => {
    test("toolbar Add opens a real browser window (/add?popup=1): fills viewport, no back bar, Esc does not close, Add Close closes it and the main window refreshes", async ({ page }) => {
        test.setTimeout(150_000);
        const tracker = trackErrors(page);
        await gotoApp(page, "/");
        const addPopup = await openPopup(page, () => page.getByTestId("toolbar-add").click());
        const popupTracker = trackErrors(addPopup);
        await expectPath(addPopup, "/add");
        expect(new URL(addPopup.url()).searchParams.get("popup")).toBe("1");
        await expectPopupChrome(addPopup, "window-add");
        await waitForCore(addPopup, "default");
        await expect(addPopup.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });

        await typeInto(addPopup, "add-field-0", "弹窗卡片");
        await typeInto(addPopup, "add-field-1", "弹窗答案");
        // In a popup Esc belongs to the content: it must not close the window or the add screen.
        await addPopup.keyboard.press("Escape");
        await addPopup.waitForTimeout(300);
        expect(addPopup.isClosed(), "Escape must not close a popup").toBe(false);
        await expect(addPopup.getByTestId("window-add")).toBeVisible();

        await addPopup.getByTestId("add-submit").click();
        await expect(addPopup.getByTestId("add-status")).toContainText("已添加 1 条笔记", { timeout: 20_000 });
        // Add Close closes the browser window (window.close()); the main window refreshes its counts.
        await addPopup.getByTestId("add-close").click();
        await expect.poll(() => addPopup.isClosed(), { timeout: 15_000 }).toBe(true);
        await page.bringToFront();
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        popupTracker.expectClean();
        tracker.expectClean();
    });

    test("Browse / Deck options open popups; a Stats popup opens a nested Browse popup and Stats Close closes only its own window", async ({ page }) => {
        test.setTimeout(180_000);
        const tracker = trackErrors(page);
        await gotoApp(page, "/");
        await addCardViaRpc(page, "共享卡片", "答案");

        // Toolbar Browse -> /browse?popup=1 (1200x780 content fills the window).
        const browsePopup = await openPopup(page, () => page.getByTestId("toolbar-browse").click());
        const browseTracker = trackErrors(browsePopup);
        await expectPath(browsePopup, "/browse");
        expect(new URL(browsePopup.url()).searchParams.get("popup")).toBe("1");
        await expectPopupChrome(browsePopup, "window-browse");
        await waitForCore(browsePopup, "default");
        await expect(browsePopup.locator('[data-testid^="browse-row-"]')).toHaveCount(1, { timeout: 30_000 });
        await browsePopup.close();

        // Deck gear -> 选项 opens /deck-options?deck=1&popup=1.
        await page.getByTestId("deck-row-1").hover();
        await page.getByTestId("deck-gear-1").click();
        await expect(page.getByTestId("deck-context-menu")).toBeVisible({ timeout: 10_000 });
        const optsPopup = await openPopup(page, () => page.getByTestId("deck-menu-options").click());
        const optsTracker = trackErrors(optsPopup);
        await expectPath(optsPopup, "/deck-options");
        const optsUrl = new URL(optsPopup.url());
        expect(optsUrl.searchParams.get("popup")).toBe("1");
        expect(optsUrl.searchParams.get("deck")).toBe("1");
        await expectPopupChrome(optsPopup, "window-deckOptions");
        await waitForCore(optsPopup, "default");
        await expect(optsPopup.getByTestId("deck-options-panel")).toBeVisible({ timeout: 20_000 });
        await optsPopup.close();

        // Toolbar Stats -> /stats?popup=1; a counts-table link opens another Browse popup, Stats stays open.
        const statsPopup = await openPopup(page, () => page.getByTestId("toolbar-stats").click());
        const statsTracker = trackErrors(statsPopup);
        await expectPath(statsPopup, "/stats");
        expect(new URL(statsPopup.url()).searchParams.get("popup")).toBe("1");
        await expectPopupChrome(statsPopup, "window-stats");
        await waitForCore(statsPopup, "default");
        await expect(statsPopup.getByTestId("stats-grid")).toBeVisible({ timeout: 30_000 });
        await expect(statsPopup.getByTestId("stats-counts-row-newCards")).toBeVisible({ timeout: 30_000 });
        const nestedBrowse = await openPopup(statsPopup, () => statsPopup.getByTestId("stats-counts-row-newCards").getByRole("button").click());
        const nestedTracker = trackErrors(nestedBrowse);
        await expectPath(nestedBrowse, "/browse");
        const nestedUrl = new URL(nestedBrowse.url());
        expect(nestedUrl.searchParams.get("popup")).toBe("1");
        expect(nestedUrl.searchParams.get("search") ?? "", "stats link carries the search query").not.toBe("");
        await expect(nestedBrowse.getByTestId("window-browse")).toBeVisible({ timeout: 30_000 });
        expect(statsPopup.isClosed(), "the stats window stays open when a link opens Browse").toBe(false);
        await expect(statsPopup.getByTestId("window-stats")).toBeVisible();
        await nestedBrowse.close();
        // Stats Close closes the stats browser window.
        await statsPopup.getByTestId("stats-close").click();
        await expect.poll(() => statsPopup.isClosed(), { timeout: 15_000 }).toBe(true);
        await expect(page.getByTestId("main-window")).toBeVisible();

        browseTracker.expectClean();
        optsTracker.expectClean();
        statsTracker.expectClean();
        nestedTracker.expectClean();
        tracker.expectClean();
    });

    test("popup deep links (?popup=1) render standalone screens without back bar and fill the viewport", async ({ page, context }) => {
        test.setTimeout(120_000);
        const mainTracker = trackErrors(page);
        await gotoApp(page, "/");

        // /browse?popup=1&search=is:new: standalone, search applied, no back bar, fills viewport.
        const browseDeep = await context.newPage();
        const browseTracker = trackErrors(browseDeep);
        await browseDeep.goto("/browse?popup=1&search=is%3Anew", { waitUntil: "domcontentloaded" });
        await expectPopupChrome(browseDeep, "window-browse");
        await waitForCore(browseDeep, "default");
        const bUrl = new URL(browseDeep.url());
        expect(bUrl.pathname).toBe("/browse");
        expect(bUrl.searchParams.get("popup")).toBe("1");
        expect(bUrl.searchParams.get("search")).toBe("is:new");
        await expect(browseDeep.getByTestId("browse-search")).toHaveValue("is:new", { timeout: 20_000 });
        await browseDeep.close();
        browseTracker.expectClean();

        // /add?popup=1&deck=1: standalone Add screen with the chosen deck, no back bar, fills viewport.
        const addDeep = await context.newPage();
        const addTracker = trackErrors(addDeep);
        await addDeep.goto("/add?popup=1&deck=1", { waitUntil: "domcontentloaded" });
        await expectPopupChrome(addDeep, "window-add");
        await waitForCore(addDeep, "default");
        const aUrl = new URL(addDeep.url());
        expect(aUrl.pathname).toBe("/add");
        expect(aUrl.searchParams.get("popup")).toBe("1");
        expect(aUrl.searchParams.get("deck")).toBe("1");
        await expect(addDeep.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
        await expect(addDeep.getByTestId("add-deck")).toContainText("系统默认", { timeout: 20_000 });
        await addDeep.close();
        addTracker.expectClean();

        mainTracker.expectClean();
    });

    test("Preferences can switch Add/Browse/Stats to in-page windows (no popup, no reload)", async ({ page }) => {
        const tracker = trackErrors(page);
        await gotoApp(page, "/");
        await page.getByTestId("menubar-tools").click();
        await page.getByTestId("menu-preferences").click();
        await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
        const mode = page.getByTestId("pref-windows-mode");
        await expect(mode).toBeVisible({ timeout: 20_000 });
        await expect(mode).toHaveValue("popup");
        await mode.selectOption("inapp");
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

        await page.evaluate(() => {
            (window as unknown as { __qaNoReload?: number }).__qaNoReload = 1;
        });
        await page.keyboard.press("b");
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        expect(await page.evaluate(() => (window as unknown as { __qaNoReload?: number }).__qaNoReload)).toBe(1);
        expect(new URL(page.url()).searchParams.get("popup")).toBeNull();
        tracker.expectClean();
    });

    test("fullscreen + b opens Browse in-page, stays fullscreen and closes via Windows-style ×", async ({ page, context }) => {
        const tracker = trackErrors(page);
        await gotoApp(page, "/");
        await page.keyboard.press("F11");
        await expect(page.getByTestId("app-root")).toHaveClass(/is-fullscreen/);
        await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

        await page.keyboard.press("b");
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        // A fullscreen page may not own a second browser window (Chrome exits
        // fullscreen when a popup opens); the screen is rendered in-page instead.
        await expect(page.getByTestId("app-root")).toHaveClass(/is-fullscreen/);
        expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
        expect(context.pages().length).toBe(1);

        // In fullscreen the back control is a Windows-caption-style × in the top-right corner.
        await expect(page.getByTestId("screen-title")).toContainText("浏览");
        await expect(page.getByTestId("screen-title").locator("img")).toBeVisible();
        const barColors = await page.evaluate(() => {
            const nav = document.querySelector('[data-testid="screen-nav"]');
            const frame = document.querySelector('[data-testid="screen-layer"]');
            return {
                nav: nav ? getComputedStyle(nav).backgroundColor : "",
                canvas: frame ? getComputedStyle(frame).backgroundColor : "",
            };
        });
        expect(barColors.nav).not.toBe(barColors.canvas);
        const close = page.getByTestId("screen-back");
        await expect(close).toBeVisible();
        await expect(close).toHaveText("");
        const closeBox = await close.boundingBox();
        expect(closeBox).not.toBeNull();
        expect(Math.round(closeBox!.x + closeBox!.width)).toBe(1280);
        expect(closeBox!.y).toBeLessThan(2);
        expect(Math.round(closeBox!.width)).toBe(46);
        await expect(close.locator("svg")).toBeVisible();
        await close.hover();
        await expect.poll(() => close.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(196, 43, 28)");
        await expect.poll(() => close.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");

        await close.click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("app-root")).toHaveClass(/is-fullscreen/);
        tracker.expectClean();
    });

});
