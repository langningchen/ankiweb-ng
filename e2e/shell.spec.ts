import { expect, test } from "@playwright/test";

/**
 * Shell end-to-end smoke tests (run against `vite preview` after `pnpm build`).
 * Every test starts from the built-in mock backend via ?mock so results do not
 * depend on wasm compilation; real-core wiring is covered by core-runtime's
 * browser smoke script (pnpm run smoke:browser).
 */

// ?windows=inapp keeps the legacy in-page screen model for the shell regression
// suite (?mock backend). Browser-window (popup) behaviour is covered by windows-popup.spec.ts.
const MOCK = "/?mock&windows=inapp";

async function openApp(page: import("@playwright/test").Page, query = "", expectDeckBrowser = true) {
    await page.goto(MOCK + query);
    await expect(page.getByTestId("main-window")).toBeVisible();
    if (expectDeckBrowser) await expect(page.getByTestId("deck-row-12")).toBeVisible();
}

/** Pathname of the current browser URL (the browser is the windowing system now). */
async function expectPath(page: import("@playwright/test").Page, path: string): Promise<void> {
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
}

test.describe("main window", () => {
    test("shows menu bar, toolbar pill, deck table and bottom buttons", async ({ page }) => {
        await openApp(page);
        const menubar = page.getByTestId("menubar");
        for (const label of ["文件", "编辑", "视图", "工具", "帮助"]) {
            await expect(menubar.getByRole("menuitem", { name: new RegExp(label) })).toBeVisible();
        }
        for (const id of ["decks", "add", "browse", "stats", "sync"]) {
            await expect(page.getByTestId(`toolbar-${id}`)).toBeVisible();
        }
        await expect(page.getByTestId("toolbar-decks")).toHaveText("牌组");
        const table = page.getByTestId("deck-table");
        await expect(table.getByRole("columnheader").filter({ hasText: "牌组" })).toBeVisible();
        for (const header of ["未学习", "学习中", "待复习"]) {
            await expect(table.getByRole("columnheader", { name: header })).toBeVisible();
        }
        // Subdecks are rendered as an indented tree with the leaf name; the full path stays in the tooltip.
        await expect(page.getByTestId("deck-link-12")).toHaveText("词汇");
        await expect(page.getByTestId("deck-link-12")).toHaveAttribute("title", "日语::JLPT N2::词汇");
        await expect(page.getByTestId("deck-row-12")).toHaveClass(/is-current/);
        await expect(page.getByTestId("deck-count-new-12")).toHaveText("5");
        await expect(page.getByTestId("deck-count-learn-12")).toHaveText("1");
        await expect(page.getByTestId("deck-count-review-12")).toHaveText("9");
        await expect(page.getByTestId("studied-today")).toContainText("今天在 12 分内学习了 27 张卡片");
        await expect(page.getByTestId("deck-get-shared")).toHaveText("获取牌组");
        await expect(page.getByTestId("deck-create")).toHaveText("创建牌组");
        await expect(page.getByTestId("deck-import")).toHaveText("导入文件");
        await expect(page.getByTestId("toolbar-sync")).toHaveAttribute("data-sync-status", "idle");
    });

    test("collapse and expand deck branches", async ({ page }) => {
        await openApp(page);
        await expect(page.getByTestId("deck-row-20")).toHaveCount(0); // 英语::雅思核心词汇 hidden (parent collapsed)
        await page.getByTestId("deck-collapse-21").click();
        await expect(page.getByTestId("deck-row-20")).toBeVisible();
        await expect(page.getByTestId("deck-collapse-21")).toHaveText("−");
        await page.getByTestId("deck-collapse-21").click();
        await expect(page.getByTestId("deck-row-20")).toHaveCount(0);
    });

    test("fullscreen hides the menu bar, locks keyboard shortcuts and exits on held Esc", async ({ page, context }) => {
        await openApp(page);
        const root = page.getByTestId("app-root");
        const menubar = page.getByTestId("app-menubar");
        await expect(menubar).toBeVisible();

        await page.keyboard.press("F11");
        await expect(root).toHaveClass(/is-fullscreen/);
        await expect(menubar).toBeHidden();
        // The navigation pill stays at the top of the fullscreen window.
        await expect(page.getByTestId("top-toolbar")).toBeVisible();
        // Keyboard Lock resolved (toast hint) so browser shortcuts reach the app.
        await expect(page.getByTestId("toast")).toContainText("长按 Esc", { timeout: 10_000 });
        await page.keyboard.press("Control+Shift+N");
        await expect(page.getByTestId("note-types-dialog")).toBeVisible({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("note-types-dialog")).toHaveCount(0, { timeout: 15_000 });

        // A single Esc stays fullscreen; holding Esc for ~2 seconds exits via the
        // browser's keyboard-lock escape hatch.
        await page.keyboard.press("Escape");
        await expect(root).toHaveClass(/is-fullscreen/);
        // Real held keys auto-repeat; emit the repeated keydowns so Chrome's
        // 2-second keyboard-lock escape timer fires.
        const cdp = await context.newCDPSession(page);
        const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
        await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
        for (let i = 0; i < 25; i += 1) {
            await page.waitForTimeout(100);
            await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, autoRepeat: true });
        }
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
        await expect(root).not.toHaveClass(/is-fullscreen/, { timeout: 10_000 });

        await expect(menubar).toBeVisible();
    });

    test("login dialog offers language selection and switching reloads into English", async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => (window as unknown as { __ankiUi?: { openDialog?: (kind: string) => void } }).__ankiUi?.openDialog?.("sync"));
        await expect(page.getByTestId("dialog-sync")).toBeVisible({ timeout: 10_000 });
        const language = page.getByTestId("sync-login-language");
        await expect(language).toBeVisible();
        await expect(language).toHaveValue("zh-CN");
        await language.selectOption("en-US");
        await expect(page.locator("html")).toHaveAttribute("lang", "en-US", { timeout: 15_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });
        await page.evaluate(() => (window as unknown as { __ankiUi?: { openDialog?: (kind: string) => void } }).__ankiUi?.openDialog?.("sync"));
        await expect(page.getByTestId("dialog-sync")).toContainText("Account Required", { timeout: 10_000 });
        await expect(page.getByTestId("sync-login-language")).toHaveValue("en-US");
    });
});

test.describe("menus", () => {
    test("Help > Install App uses the captured PWA install prompt and the manifest is installable", async ({ page }) => {
        await openApp(page);
        const manifestResponse = await page.request.get("/manifest.webmanifest");
        expect(manifestResponse.ok()).toBeTruthy();
        const manifest = await manifestResponse.json();
        expect(manifest.name).toBe("Anki Web NG");
        expect(manifest.display).toBe("standalone");
        expect(manifest.start_url).toBe("/");
        expect(manifest.icons.some((icon: { sizes?: string }) => icon.sizes === "192x192")).toBeTruthy();
        expect(manifest.icons.some((icon: { sizes?: string }) => icon.sizes === "512x512")).toBeTruthy();
        expect(await page.locator('link[rel="manifest"]').getAttribute("href")).toBe("/manifest.webmanifest");
        for (const icon of manifest.icons as Array<{ src: string }>) {
            const response = await page.request.get(icon.src);
            expect(response.ok(), `icon ${icon.src}`).toBeTruthy();
        }

        // Simulate Chrome's beforeinstallprompt: the menu item must replay its prompt.
        await page.evaluate(() => {
            const w = window as unknown as { __pwaPrompted?: boolean };
            w.__pwaPrompted = false;
            const event = new Event("beforeinstallprompt", { cancelable: true });
            Object.assign(event, {
                prompt: async () => {
                    w.__pwaPrompted = true;
                },
                userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }),
            });
            window.dispatchEvent(event);
        });
        await page.getByTestId("menubar-help").click();
        await expect(page.getByTestId("menu-install-app")).toBeVisible();
        await page.getByTestId("menu-install-app").click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __pwaPrompted?: boolean }).__pwaPrompted)).toBe(true);

        // Without a captured event the menu falls back to browser install instructions.
        await page.getByTestId("menubar-help").click();
        await page.getByTestId("menu-install-app").click();
        await expect(page.getByTestId("toast")).toContainText("安装应用", { timeout: 5_000 });
    });

    test("File menu opens with the real Anki items and shortcuts", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("menubar-file").click();
        const menu = page.locator(".ui-menu");
        await expect(menu).toBeVisible();
        await expect(menu.getByRole("menuitem", { name: /切换账户/ })).toContainText("Ctrl+Shift+P");
        await expect(menu.getByRole("menuitem", { name: /导入/ })).toContainText("Ctrl+Shift+I");
        await expect(menu.getByRole("menuitem", { name: /导出/ })).toContainText("Ctrl+E");
        await expect(menu.getByRole("menuitem", { name: /退出/ })).toContainText("Ctrl+Q");
    });

    test("keyboard: Alt+T opens 工具, arrows navigate, Escape closes and restores focus", async ({ page }) => {
        await openApp(page);
        await page.keyboard.press("Alt+t");
        await expect(page.locator(".ui-menu")).toBeVisible();
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter"); // 选择牌组学习...
        await expect(page.getByTestId("dialog-study-deck")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("dialog-study-deck")).toHaveCount(0);
        await expect(page.getByTestId("menubar-tools")).toBeFocused();
    });

    test("right arrow cycles top-level menus while open", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("menubar-file").click();
        await expect(page.locator(".ui-menu")).toContainText("切换账户");
        await page.keyboard.press("ArrowRight");
        await expect(page.locator(".ui-menu")).toContainText("撤销");
        await page.keyboard.press("Escape");
        await expect(page.locator(".ui-menu")).toHaveCount(0);
    });
});

test.describe("deck browser actions", () => {
    test("create deck dialog creates a new deck (Enter submits)", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-create").click();
        const dialog = page.getByTestId("dialog-create-deck");
        await expect(dialog).toBeVisible();
        const input = page.getByTestId("create-deck-input");
        await expect(input).toBeFocused();
        await input.fill("测试牌组::子牌组");
        await input.press("Enter");
        await expect(dialog).toHaveCount(0);
        // "测试牌组::子牌组" creates the implicit parent 测试牌组 and the child 子牌组 (leaf names in the tree).
        await expect(page.getByTestId("deck-browser")).toContainText("测试牌组");
        await expect(page.getByTestId("deck-browser")).toContainText("子牌组");
    });

    test("create deck rejects duplicate names with an inline error", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-create").click();
        await page.getByTestId("create-deck-input").fill("日语");
        await page.getByTestId("create-deck-ok").click();
        await expect(page.getByTestId("create-deck-error")).toContainText("名称已存在");
        await page.getByTestId("create-deck-input").press("Escape");
        await expect(page.getByTestId("dialog-create-deck")).toHaveCount(0);
    });

    test("gear menu opens deck options window", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-gear-12").click();
        const menu = page.getByTestId("deck-context-menu");
        await expect(menu).toContainText("重命名");
        await expect(menu).toContainText("选项");
        await expect(menu).toContainText("导出");
        await expect(menu).toContainText("删除");
        await page.getByTestId("deck-menu-options").click();
        // Deck options is a full screen (no simulated OS window/title bar).
        await expect(page.getByTestId("window-deckOptions")).toBeVisible();
        await expect(page.getByTestId("screen-layer")).toBeVisible();
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);
        await expectPath(page, "/deck-options");
        expect(new URL(page.url()).searchParams.get("deck")).toBe("12");
    });

    test("rename and delete a deck through dialogs", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-row-30").hover();
        await page.getByTestId("deck-gear-30").click();
        await page.getByTestId("deck-menu-rename").click();
        const rename = page.getByTestId("dialog-rename-deck");
        await expect(rename).toBeVisible();
        await page.getByTestId("rename-deck-input").fill("筛选牌组（已重命名）");
        await page.getByTestId("rename-deck-ok").click();
        await expect(rename).toHaveCount(0);
        await expect(page.getByTestId("deck-browser")).toContainText("筛选牌组（已重命名）");

        await page.getByTestId("deck-row-30").hover();
        await page.getByTestId("deck-gear-30").click();
        await page.getByTestId("deck-menu-delete").click();
        await expect(page.getByTestId("dialog-delete-deck")).toContainText("筛选牌组（已重命名）");
        await page.getByTestId("delete-deck-ok").click();
        await expect(page.getByTestId("dialog-delete-deck")).toHaveCount(0);
        await expect(page.getByTestId("deck-row-30")).toHaveCount(0);
    });
});

test.describe("routing: overview & review", () => {
    // The overview/review content itself is the study feature module (real core);
    // these tests only cover the shell's view routing + Escape handling.
    test("clicking a deck switches the main view to overview; Escape returns to the deck browser", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-link-12").click();
        await expect(page.getByTestId("main-window")).toHaveAttribute("data-view", "overview");
        await expect(page.getByTestId("deck-browser")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("main-window")).toHaveAttribute("data-view", "decks");
        await expect(page.getByTestId("deck-browser")).toBeVisible();
    });

    test("window.__ankiUi.navigate switches between decks / overview / review", async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.__ankiUi?.navigate?.("review"));
        await expect(page.getByTestId("main-window")).toHaveAttribute("data-view", "review");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("main-window")).toHaveAttribute("data-view", "decks");
        await page.evaluate(() => window.__ankiUi?.navigate?.("overview"));
        await expect(page.getByTestId("main-window")).toHaveAttribute("data-view", "overview");
        await page.evaluate(() => window.__ankiUi?.navigate?.("browse"));
        await expect(page.getByTestId("window-browse")).toBeVisible();
        await expectPath(page, "/browse");
    });
});

test.describe("screens", () => {
    test("toolbar opens 添加 / 浏览 / 统计 screens; screen-back and Escape return to the main window", async ({ page }) => {
        await openApp(page);
        // A screen replaces the main window in the DOM: no floating OS-like window,
        // no title bar, no close ×; the page-level 返回 button / Escape leaves it.
        await page.getByTestId("toolbar-add").click();
        const add = page.getByTestId("window-add");
        await expect(add).toBeVisible();
        await expect(page.getByTestId("screen-layer")).toBeVisible();
        await expect(add).toHaveAttribute("data-screen", "add");
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);
        await expectPath(page, "/add");
        await page.getByTestId("screen-back").click();
        await expect(add).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        await expectPath(page, "/");

        await page.getByTestId("toolbar-browse").click();
        const browse = page.getByTestId("window-browse");
        await expect(browse).toBeVisible();
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);
        await expectPath(page, "/browse");
        await page.keyboard.press("Escape");
        await expect(browse).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expectPath(page, "/");

        await page.getByTestId("toolbar-stats").click();
        const stats = page.getByTestId("window-stats");
        await expect(stats).toBeVisible();
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expectPath(page, "/stats");
        await page.getByTestId("screen-back").click();
        await expect(stats).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
    });

    test("main-window shortcuts D/A/B/T open views and screens; they are inactive while a screen is open", async ({ page }) => {
        await openApp(page);
        // A opens the Add screen from the main window.
        await page.keyboard.press("a");
        const add = page.getByTestId("window-add");
        await expect(add).toBeVisible();
        await expectPath(page, "/add");
        // While a screen is open the main-window shortcuts B/T/D are inactive.
        await page.keyboard.press("b");
        await expect(page.getByTestId("window-browse")).toHaveCount(0);
        await expect(add).toBeVisible();
        await page.keyboard.press("t");
        await expect(page.getByTestId("window-stats")).toHaveCount(0);
        await expect(add).toBeVisible();
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        // Back on the main window the shortcuts work again.
        await page.keyboard.press("b");
        await expect(page.getByTestId("window-browse")).toBeVisible();
        await expectPath(page, "/browse");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("window-browse")).toHaveCount(0);
        await page.keyboard.press("t");
        await expect(page.getByTestId("window-stats")).toBeVisible();
        await expectPath(page, "/stats");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("window-stats")).toHaveCount(0);
        await page.keyboard.press("d");
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        await expectPath(page, "/");
    });

    test("deck options opens as a full screen; 返回 and Escape return to the main window", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-gear-12").click();
        await page.getByTestId("deck-menu-options").click();
        const win = page.getByTestId("window-deckOptions");
        await expect(win).toBeVisible();
        await expect(page.getByTestId("screen-layer")).toBeVisible();
        await expect(win).toHaveAttribute("data-screen", "deckOptions");
        await expect(page.getByTestId("main-window")).toHaveCount(0);
        await expect(page.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(page.locator(".ui-window__close")).toHaveCount(0);
        await expectPath(page, "/deck-options");
        expect(new URL(page.url()).searchParams.get("deck")).toBe("12");
        const box = await win.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThan(0);
        expect(box?.height ?? 0).toBeGreaterThan(0);
        await page.getByTestId("screen-back").click();
        await expect(win).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        await expectPath(page, "/");
        // Reopen and leave with Escape.
        await page.getByTestId("deck-gear-12").click();
        await page.getByTestId("deck-menu-options").click();
        await expect(page.getByTestId("window-deckOptions")).toBeVisible();
        await expectPath(page, "/deck-options");
        await page.keyboard.press("Escape");
        await expect(win).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        await expectPath(page, "/");
    });
});

test.describe("dialogs & primitives", () => {
    test("preferences: Ctrl+P opens the modal, Escape closes it and restores focus", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("deck-create").focus();
        await page.keyboard.press("Control+p");
        const dialog = page.getByTestId("preferences-dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAttribute("role", "dialog");
        await expect(dialog).toHaveAttribute("aria-modal", "true");
        // Dialogs no longer draw an OS-like title bar or close ×.
        await expect(dialog.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(dialog.locator(".ui-window__close")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("deck-create")).toBeFocused();
    });

    test("tools > 选择牌组学习 opens the study-deck modal and Escape closes it", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("menubar-tools").click();
        await page.getByTestId("menu-study-deck").click();
        const dialog = page.getByTestId("dialog-study-deck");
        await expect(dialog).toBeVisible();
        await expect(dialog.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(dialog.locator(".ui-window__close")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.locator(".ui-dialog-layer")).toHaveCount(0);
        await expect(page.getByTestId("main-window")).toBeVisible();
    });

    test("同步 toolbar link in ?mock (no profile): syncAction reports failure in the status indicator; legacy sync dialog opens via __ankiUi and closes with Escape", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("toolbar-sync").click();
        // ?mock has no real profile: the global sync action reports the failure in the status
        // indicator (no crash, no login dialog).
        await expect(page.getByTestId("main-window").getByTestId("sync-status")).toContainText("同步失败", { timeout: 10_000 });
        await expect(page.getByTestId("dialog-sync")).toHaveCount(0);
        // Legacy DialogKind "sync" (?dialog=sync / __ankiUi.openDialog) still renders the sync dialog; Escape closes it.
        await page.evaluate(() => (window as unknown as { __ankiUi?: { openDialog?: (kind: string) => void } }).__ankiUi?.openDialog?.("sync"));
        const dialog = page.getByTestId("dialog-sync");
        await expect(dialog).toBeVisible({ timeout: 10_000 });
        await expect(dialog.locator(".ui-window__titlebar")).toHaveCount(0);
        await expect(dialog.locator(".ui-window__close")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible();
    });

    test("exit dialog/screen via 文件 > 退出 and relaunch", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("menubar-file").click();
        await page.getByTestId("menu-exit").click();
        await expect(page.getByTestId("exit-screen")).toBeVisible();
        await page.getByTestId("relaunch").click();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
    });

    test("notifications use the original bottom-left tooltip box with larger padding", async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => {
            (window as unknown as { __ankiUi?: { notify?: (text: string, tone?: string) => void } }).__ankiUi?.notify?.(
                "没有可撤销的操作。",
            );
        });
        const toast = page.getByTestId("toast");
        await expect(toast).toBeVisible();
        await expect(toast).toContainText("没有可撤销的操作");
        const box = await toast.boundingBox();
        const viewport = page.viewportSize();
        expect(box).not.toBeNull();
        expect(viewport).not.toBeNull();
        // Bottom-left corner, like Qt tooltip(): x=0 and ~100px above the bottom.
        expect(box!.x).toBeLessThanOrEqual(2);
        const bottomGap = viewport!.height - (box!.y + box!.height);
        expect(bottomGap).toBeGreaterThanOrEqual(40);
        expect(bottomGap).toBeLessThanOrEqual(70);
        const style = await toast.evaluate((el) => {
            const s = getComputedStyle(el);
            return {
                paddingTop: parseFloat(s.paddingTop),
                paddingLeft: parseFloat(s.paddingLeft),
                borderTop: parseFloat(s.borderTopWidth),
                background: s.backgroundColor,
            };
        });
        expect(style.paddingTop).toBeGreaterThanOrEqual(12);
        expect(style.paddingLeft).toBeGreaterThanOrEqual(18);
        expect(style.borderTop).toBe(2);
        expect(style.background).not.toBe("rgb(45, 45, 45)");
    });
});
