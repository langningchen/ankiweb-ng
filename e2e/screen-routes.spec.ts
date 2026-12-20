import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMenuItem, trackErrors, waitForCore } from "./helpers";

const BOOT_TIMEOUT = 45_000;

async function expectPath(page: Page, path: string): Promise<void> {
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
}

async function bootReady(page: Page): Promise<void> {
    await expect(page.getByTestId("main-window").or(page.getByTestId("screen-layer"))).toBeVisible({ timeout: BOOT_TIMEOUT });
    await waitForCore(page, "default");
}

/** Assert the shell renders no simulated OS window chrome. */
async function expectNoOsChrome(page: Page): Promise<void> {
    await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
    await expect(page.locator(".ui-window__close")).toHaveCount(0);
}

/** Screen frame fills the available area: in-app = viewport minus the 34px back bar. */
async function expectInAppFrame(page: Page, frameTestId: string, tolerance = 2): Promise<void> {
    const vp = page.viewportSize();
    if (!vp) throw new Error("viewport size unavailable");
    const frame = page.getByTestId(frameTestId);
    await expect.poll(async () => {
        const box = await frame.boundingBox();
        if (!box) return "no-box";
        const ok = Math.abs(box.width - vp.width) <= tolerance && Math.abs(box.height - (vp.height - 34)) <= tolerance;
        return ok ? "ok" : `${box.width.toFixed(1)}x${box.height.toFixed(1)} (viewport ${vp.width}x${vp.height})`;
    }, { timeout: 15_000, message: `expected the frame to be ${vp.width}x${vp.height - 34} (±${tolerance}px)` }).toBe("ok");
    const nav = page.getByTestId("screen-nav");
    await expect(nav).toBeVisible();
    const navBox = await nav.boundingBox();
    expect(Math.abs((navBox?.height ?? 0) - 34), "in-app back bar is 34px tall").toBeLessThanOrEqual(tolerance);
    await expect(page.getByTestId("screen-back")).toBeVisible();
}

/** Dialog responsive bounds: natural width/height clamped to 95vw x 92vh and fully inside the viewport. */
async function expectDialogBounds(page: Page, locator: Locator): Promise<{ width: number; height: number }> {
    const vp = page.viewportSize();
    if (!vp) throw new Error("viewport size unavailable");
    await expect(locator).toBeVisible({ timeout: 20_000 });
    const box = await locator.boundingBox();
    if (!box) throw new Error("dialog has no bounding box");
    expect(box.width, "dialog width <= 95vw").toBeLessThanOrEqual(vp.width * 0.95 + 2);
    expect(box.height, "dialog height <= 92vh").toBeLessThanOrEqual(vp.height * 0.92 + 2);
    expect(box.x, "dialog left inside viewport").toBeGreaterThanOrEqual(-1);
    expect(box.y, "dialog top inside viewport").toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, "dialog right inside viewport").toBeLessThanOrEqual(vp.width + 1);
    expect(box.y + box.height, "dialog bottom inside viewport").toBeLessThanOrEqual(vp.height + 1);
    return { width: box.width, height: box.height };
}

test.describe("screen routes and responsive dialog sizes (real core)", () => {
    test("in-app deep links /add /browse /stats /deck-options: 34px back bar, viewport fill, refresh, screen-back/Esc and browser history", async ({ page }) => {
        test.setTimeout(210_000);
        const tracker = trackErrors(page);

        // In-app mode (?windows=inapp): toolbar/menu clicks keep using the same-page ScreenLayer.
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await bootReady(page);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("deck-row-1")).toBeVisible({ timeout: 30_000 });
        await expectNoOsChrome(page);

        // Toolbar 添加 -> full-page in-app screen at /add; frame = viewport minus the 34px back bar.
        await page.getByTestId("toolbar-add").click();
        const add = page.getByTestId("window-add");
        await expect(add).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expect(page.getByTestId("screen-layer")).toBeVisible();
        await expect(page.getByTestId("screen-layer")).not.toHaveAttribute("data-standalone", "1");
        await expectNoOsChrome(page);
        await expectPath(page, "/add");
        expect(new URL(page.url()).searchParams.get("popup")).toBeNull();
        await expectInAppFrame(page, "window-add");

        // Refreshing the route keeps the same screen.
        await page.reload({ waitUntil: "domcontentloaded" });
        await bootReady(page);
        await expect(page.getByTestId("window-add")).toBeVisible({ timeout: 30_000 });
        await expectPath(page, "/add");
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expectInAppFrame(page, "window-add");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-add")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");

        // SPA history: pushState on open, browser Back closes the screen, Forward reopens it.
        await page.getByTestId("toolbar-add").click();
        await expect(page.getByTestId("window-add")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/add");
        await page.goBack();
        await expect(page.getByTestId("window-add")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");
        await page.goForward();
        await expect(page.getByTestId("window-add")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/add");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("window-add")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");

        // Direct deep link /browse: same-page screen, viewport fill minus 34px, screen-back returns to "/".
        await page.goto("/browse", { waitUntil: "domcontentloaded" });
        await bootReady(page);
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expectNoOsChrome(page);
        await expectPath(page, "/browse");
        await expectInAppFrame(page, "window-browse");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");

        // Deep link /stats: Escape returns to the main window.
        await page.goto("/stats", { waitUntil: "domcontentloaded" });
        await bootReady(page);
        await expect(page.getByTestId("window-stats")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expectNoOsChrome(page);
        await expectPath(page, "/stats");
        await expectInAppFrame(page, "window-stats");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("window-stats")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");

        // Deep link /deck-options?deck=1 renders Deck options in-app.
        await page.goto("/deck-options?deck=1", { waitUntil: "domcontentloaded" });
        await bootReady(page);
        const opts = page.getByTestId("window-deckOptions");
        await expect(opts).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expectNoOsChrome(page);
        await expectPath(page, "/deck-options");
        expect(new URL(page.url()).searchParams.get("deck")).toBe("1");
        await expectInAppFrame(page, "window-deckOptions");
        await expect(page.getByTestId("deck-options-panel")).toBeVisible({ timeout: 20_000 });
        await page.getByTestId("screen-back").click();
        await expect(opts).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expectPath(page, "/");

        tracker.expectClean();
    });

    test("dialogs have no OS chrome and use responsive natural sizes clamped to 95vw x 92vh (grow on wide viewports)", async ({ page }) => {
        test.setTimeout(150_000);
        const tracker = trackErrors(page);
        await page.setViewportSize({ width: 1280, height: 840 });
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await bootReady(page);
        await expect(page.getByTestId("deck-row-1")).toBeVisible({ timeout: 30_000 });
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);

        // Preferences at 1280x840: responsive large dialog (grew beyond the old fixed 750px), no title bar / ×.
        await page.keyboard.press("Control+p");
        const prefs = page.getByTestId("preferences-dialog");
        await expect(prefs).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("pref-language")).toBeVisible({ timeout: 20_000 });
        await expect(prefs.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(prefs.locator(".ui-window__close")).toHaveCount(0);
        const prefsSmall = await expectDialogBounds(page, prefs);
        expect(prefsSmall.width, "Preferences grows beyond the old 750px fixed width").toBeGreaterThan(800);
        expect(prefsSmall.height, "Preferences grows beyond the old 710px fixed height").toBeGreaterThan(720);
        await page.keyboard.press("Escape");
        await expect(prefs).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        // Same dialog on a wide 1600x1000 viewport: larger (responsive), still within 95vw x 92vh.
        await page.setViewportSize({ width: 1600, height: 1000 });
        await page.keyboard.press("Control+p");
        await expect(prefs).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("pref-language")).toBeVisible({ timeout: 20_000 });
        const prefsWide = await expectDialogBounds(page, prefs);
        expect(prefsWide.width, "Preferences is wider on a 1600px viewport").toBeGreaterThanOrEqual(prefsSmall.width - 2);
        expect(prefsWide.height, "Preferences is taller on a 1000px viewport").toBeGreaterThanOrEqual(prefsSmall.height - 2);
        expect(prefsWide.width, "Preferences expands on wide viewports").toBeGreaterThan(900);
        await page.keyboard.press("Escape");
        await expect(prefs).toHaveCount(0, { timeout: 15_000 });

        // Narrow 360x640 viewport: dialog is clamped to 95vw and stays inside the viewport.
        await page.setViewportSize({ width: 360, height: 640 });
        await page.keyboard.press("Control+p");
        await expect(prefs).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("pref-language")).toBeVisible({ timeout: 20_000 });
        const prefsNarrow = await expectDialogBounds(page, prefs);
        expect(prefsNarrow.width, "narrow viewport clamps the dialog to 95vw").toBeLessThanOrEqual(360 * 0.95 + 2);
        expect(prefsNarrow.width).toBeGreaterThan(280);
        await page.keyboard.press("Escape");
        await expect(prefs).toHaveCount(0, { timeout: 15_000 });

        // Back to 1280x840: About (grew beyond the old 800x664), Import (responsive large), no OS chrome.
        await page.setViewportSize({ width: 1280, height: 840 });
        await openMenuItem(page, "menubar-help", "menu-about");
        const about = page.getByTestId("about-dialog");
        await expect(about).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("about-content")).toBeVisible({ timeout: 20_000 });
        await expect(about.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(about.locator(".ui-window__close")).toHaveCount(0);
        const aboutBox = await expectDialogBounds(page, about);
        expect(aboutBox.width, "About grows beyond the old 800px width").toBeGreaterThan(820);
        await page.getByTestId("about-ok").click();
        await expect(about).toHaveCount(0, { timeout: 15_000 });

        await openMenuItem(page, "menubar-file", "menu-import");
        const imp = page.getByTestId("dialog-import");
        await expect(imp).toBeVisible({ timeout: 20_000 });
        // Initial drop-zone dialog: natural width min(560px, 95vw), inside the responsive bounds.
        const impBox = await expectDialogBounds(page, imp);
        expect(impBox.width, "Import drop-zone dialog keeps its natural 560px width").toBeGreaterThan(400);
        expect(impBox.width).toBeLessThanOrEqual(600);
        // Selecting a CSV file switches to the wide import page: min(1200px, 94vw) x min(940px, 92vh).
        await page.getByTestId("import-file-input").setInputFiles({
            name: "qa-responsive.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("Front,Back\nQA,Answer\n"),
        });
        await expect(page.getByTestId("import-file-name")).toContainText("qa-responsive.csv", { timeout: 15_000 });
        await expect(page.getByTestId("csv-panel")).toBeVisible({ timeout: 20_000 });
        const impWide = await expectDialogBounds(page, imp);
        expect(impWide.width, "CSV import page is the wide 1200px layout").toBeGreaterThan(1000);
        expect(impWide.height, "CSV import page uses the tall layout").toBeGreaterThan(600);
        // In the CSV layout the header offers 取消 (import-cancel) + 导入 (import-ok).
        await page.getByTestId("import-cancel").click();
        await expect(imp).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        // Sync login stays a compact client area (slightly wider than the original 250), still inside the responsive bounds, no OS chrome.
        await page.getByTestId("toolbar-sync").click();
        const sync = page.getByTestId("dialog-sync");
        await expect(sync).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
        await expect(sync).toContainText("需要账号");
        await expect(sync.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(sync.locator(".ui-window__close")).toHaveCount(0);
        await expect.poll(async () => {
            const box = await sync.boundingBox();
            return box ? `${Math.round(box.width)}x${Math.round(box.height)}` : "no-box";
        }, { timeout: 10_000 }).toBe("280x203");
        await expect(page.getByTestId("sync-servers-open")).toBeVisible();
        await page.getByTestId("sync-servers-open").click();
        await expect(page.getByTestId("sync-servers-view")).toBeVisible({ timeout: 15_000 });
        // 连接方式：服务器转发（默认）/ 客户端直连（高级） — UI toggle only (no real direct request here).
        await expect(page.getByTestId("sync-servers-view")).toHaveAttribute("data-mode", "relay");
        await expect(page.getByTestId("sync-connection-mode")).toBeVisible();
        await expect(page.getByTestId("sync-mode-relay")).toBeChecked();
        await expect(page.getByTestId("sync-relay-url")).toBeVisible();
        await expect(page.getByTestId("sync-target-url")).toBeVisible();
        await expect(page.getByTestId("sync-direct-hint")).toHaveCount(0);
        await expect(page.getByTestId("sync-direct-test")).toHaveCount(0);
        // Connection-mode radios stay on one row; record the relay dialog size.
        const modeTops = await page.locator(".sync-mode__option").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
        expect(new Set(modeTops).size).toBe(1);
        const relayBox = await sync.boundingBox();
        expect(relayBox).not.toBeNull();
        // Custom server view copy stays very short (no long hint paragraphs).
        const relayCopy = await page.getByTestId("sync-servers-view").innerText();
        expect(relayCopy).not.toContain("不存储");
        expect(relayCopy.length).toBeLessThan(130);
        // Switch to direct: the relay-server input is removed, the sync server + direct hints/测试直连 appear.
        await page.getByTestId("sync-mode-direct").evaluate((el) => (el as HTMLElement).click());
        await expect(page.getByTestId("sync-mode-direct")).toBeChecked({ timeout: 10_000 });
        await expect(page.getByTestId("sync-servers-view")).toHaveAttribute("data-mode", "direct");
        await expect(page.getByTestId("sync-relay-url")).toHaveCount(0);
        await expect(page.getByTestId("sync-target-url")).toBeVisible();
        await expect(page.getByTestId("sync-direct-hint")).toBeVisible();
        await expect(page.getByTestId("sync-direct-test")).toBeVisible();
        await expect(page.getByTestId("sync-direct-test-result")).toHaveCount(0);
        const directCopy = await page.getByTestId("sync-servers-view").innerText();
        expect(directCopy).not.toContain("Access-Control-Expose-Headers");
        expect(directCopy).not.toContain("面向专业人员");
        expect(directCopy.length).toBeLessThan(170);
        // Direct warnings (CORS + AnkiWeb) share one row, and switching modes keeps
        // the dialog at exactly the same size/position (no layout shift).
        const warningTops = await page.locator(".sync-direct__hints .sync-hint").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
        expect(warningTops.length).toBeGreaterThanOrEqual(2);
        expect(new Set(warningTops).size).toBe(1);
        const directBox = await sync.boundingBox();
        expect(directBox).not.toBeNull();
        expect(Math.round(directBox!.width)).toBe(Math.round(relayBox!.width));
        expect(Math.round(directBox!.height)).toBe(Math.round(relayBox!.height));
        // Switch back to relay: relay-server input returns and the direct section is gone.
        await page.getByTestId("sync-mode-relay").evaluate((el) => (el as HTMLElement).click());
        await expect(page.getByTestId("sync-mode-relay")).toBeChecked({ timeout: 10_000 });
        await expect(page.getByTestId("sync-servers-view")).toHaveAttribute("data-mode", "relay");
        await expect(page.getByTestId("sync-relay-url")).toBeVisible();
        await expect(page.getByTestId("sync-target-url")).toBeVisible();
        await expect(page.getByTestId("sync-direct-hint")).toHaveCount(0);
        await expect(page.getByTestId("sync-direct-test")).toHaveCount(0);
        await page.getByTestId("sync-servers-back").click();
        await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(sync).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();

        tracker.expectClean();
    });
});
