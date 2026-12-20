import { expect, test, type Page } from "@playwright/test";
import { E2E_ORIGIN, trackErrors, waitForCore } from "./helpers";

/** Seed the stored UI language once, before the first document script runs. */
async function seedLanguage(page: Page, code: string): Promise<void> {
    await page.addInitScript((lang) => {
        try {
            if (!localStorage.getItem("qa-e2e.lang-seeded")) {
                localStorage.setItem("ankiweb-ng.lang", lang);
                localStorage.setItem("qa-e2e.lang-seeded", "1");
            }
        } catch {
            /* ignore */
        }
    }, code);
}

async function waitReady(page: Page): Promise<void> {
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid^="deck-row-"]').first()).toBeVisible({ timeout: 30_000 });
}

async function openPreferences(page: Page): Promise<void> {
    await page.getByTestId("menubar-tools").click();
    await expect(page.getByTestId("menu-preferences")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("menu-preferences").click();
    await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("pref-language")).toBeVisible({ timeout: 20_000 });
}

async function expectHtmlLang(page: Page, lang: string): Promise<void> {
    await expect(page.locator("html")).toHaveAttribute("lang", lang, { timeout: 45_000 });
    await waitReady(page);
}

test.describe("language and theme", () => {
    test("fresh default (system en-US): no stored preference -> English UI and English core locale", async ({ browser }) => {
        test.setTimeout(120_000);
        const context = await browser.newContext({
            viewport: { width: 1280, height: 840 },
            locale: "en-US",
            storageState: { cookies: [], origins: [] },
        });
        const page = await context.newPage();
        const tracker = trackErrors(page);
        try {
            // No storageState / no seeded language: this is the real first-visit default.
            await page.goto(`${E2E_ORIGIN}/?windows=inapp`, { waitUntil: "domcontentloaded" });
            await waitReady(page);
            await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
            await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
            await expect(page.getByTestId("app-menubar")).toContainText("File");
            await expect(page.getByTestId("app-menubar")).not.toContainText("文件");
            await expect(page.getByTestId("top-toolbar")).toContainText("Decks");
            await expect(page.getByTestId("deck-table")).toContainText("Default", { timeout: 20_000 });
            await expect(page.getByTestId("deck-table")).not.toContainText("系统默认");
            await expect(page.getByTestId("studied-today")).toContainText("Studied 0 cards in 0 seconds today", { timeout: 20_000 });
            expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).toBeNull();
            tracker.expectClean();
        } finally {
            await context.close();
        }
    });

    test("fresh system locale zh-CN: no stored preference -> Chinese UI and Chinese core locale", async ({ browser }) => {
        test.setTimeout(120_000);
        const context = await browser.newContext({
            viewport: { width: 1280, height: 840 },
            locale: "zh-CN",
            storageState: { cookies: [], origins: [] },
        });
        const page = await context.newPage();
        const tracker = trackErrors(page);
        try {
            await page.goto(`${E2E_ORIGIN}/?windows=inapp`, { waitUntil: "domcontentloaded" });
            await waitReady(page);
            await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
            await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
            await expect(page.getByTestId("app-menubar")).toContainText("文件");
            await expect(page.getByTestId("app-menubar")).not.toContainText("File");
            await expect(page.getByTestId("deck-table")).toContainText("系统默认", { timeout: 20_000 });
            await expect(page.getByTestId("studied-today")).toContainText("学习了 0 张卡片", { timeout: 20_000 });
            // Auto-detection does not persist a choice: the stored preference stays unset.
            expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).toBeNull();
            tracker.expectClean();
        } finally {
            await context.close();
        }
    });

    test("fresh system locale ja-JP: region variant falls back to base locale ja", async ({ browser }) => {
        test.setTimeout(120_000);
        const context = await browser.newContext({
            viewport: { width: 1280, height: 840 },
            locale: "ja-JP",
            storageState: { cookies: [], origins: [] },
        });
        const page = await context.newPage();
        const tracker = trackErrors(page);
        try {
            await page.goto(`${E2E_ORIGIN}/?windows=inapp`, { waitUntil: "domcontentloaded" });
            await waitReady(page);
            await expect(page.locator("html")).toHaveAttribute("lang", "ja");
            await expect(page.getByTestId("top-toolbar")).toContainText("デッキ");
            await expect(page.getByTestId("studied-today")).toContainText("今日は 0 枚のカードを 0 秒で学習しています", { timeout: 20_000 });
            expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).toBeNull();
            tracker.expectClean();
        } finally {
            await context.close();
        }
    });

    test("fresh unsupported system locale (cy-GB): falls back to English UI and core locale", async ({ browser }) => {
        test.setTimeout(120_000);
        const context = await browser.newContext({
            viewport: { width: 1280, height: 840 },
            locale: "cy-GB",
            storageState: { cookies: [], origins: [] },
        });
        const page = await context.newPage();
        const tracker = trackErrors(page);
        try {
            await page.goto(`${E2E_ORIGIN}/?windows=inapp`, { waitUntil: "domcontentloaded" });
            await waitReady(page);
            await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
            await expect(page.getByTestId("app-menubar")).toContainText("File");
            await expect(page.getByTestId("deck-table")).toContainText("Default", { timeout: 20_000 });
            expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).toBeNull();
            tracker.expectClean();
        } finally {
            await context.close();
        }
    });

    test("fresh en-US: core deck/notetypes/studied-today plus menus, add, browse, stats, deck options and preferences are English", async ({ page }) => {
        const tracker = trackErrors(page);
        await seedLanguage(page, "en-US");
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(page);

        await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
        await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

        // Shell chrome (menus / toolbar) is English.
        const menubar = page.getByTestId("app-menubar");
        await expect(menubar).toContainText("File");
        await expect(menubar).toContainText("Edit");
        await expect(menubar).toContainText("View");
        await expect(menubar).toContainText("Tools");
        await expect(menubar).toContainText("Help");
        await expect(menubar).not.toContainText("文件");
        const toolbar = page.getByTestId("top-toolbar");
        for (const label of ["Decks", "Add", "Browse", "Stats", "Sync"]) {
            await expect(toolbar).toContainText(label);
        }

        // Fresh English collection: default deck and studied-today come from the core in English.
        const table = page.getByTestId("deck-table");
        await expect(table).toContainText("Default", { timeout: 20_000 });
        // 26.11 English: the toolbar says "Decks"; the deck table caption is "Deck list" and the header is "Deck".
        await expect(page.getByTestId("top-toolbar")).toContainText("Decks");
        await expect(table).toContainText("Deck list");
        await expect(table.getByRole("columnheader", { name: "Deck", exact: true })).toBeVisible();
        await expect(table).toContainText("New");
        await expect(table).toContainText("Learning");
        await expect(table).toContainText("Due");
        await expect(table).not.toContainText("系统默认");
        const studiedToday = page.getByTestId("studied-today");
        await expect(studiedToday).toContainText("Studied 0 cards in 0 seconds today", { timeout: 20_000 });
        await expect(studiedToday).not.toContainText("今天在");

        // Add window: English notetypes and field names; adding a note works.
        await page.getByTestId("toolbar-add").click();
        await expect(page.getByTestId("add-window")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
        const addText = await page.getByTestId("add-window").innerText();
        for (const word of ["Basic", "Front", "Back", "Add", "Close"]) {
            expect(addText).toContain(word);
        }
        // 26.11: add-notetype is a button combo; the list of note types lives in the chooser dialog.
        await page.getByTestId("add-notetype").click();
        const notetypeChooser = page.getByTestId("notetype-chooser-dialog");
        await expect(notetypeChooser).toBeVisible({ timeout: 15_000 });
        await expect(notetypeChooser).toContainText("Basic");
        await expect(notetypeChooser).toContainText("Cloze");
        await page.getByTestId("notetype-chooser-cancel").click();
        await expect(notetypeChooser).toHaveCount(0, { timeout: 10_000 });
        await page.getByTestId("add-field-0").click();
        await page.keyboard.type("Capital of Japan?");
        await page.getByTestId("add-field-1").click();
        await page.keyboard.type("Tokyo");
        await page.getByTestId("add-submit").click();
        await expect(page.getByTestId("add-status")).toContainText("1", { timeout: 20_000 });
        const addStatus = await page.getByTestId("add-status").innerText();
        expect(addStatus).not.toContain("已添加");
        expect(addStatus).not.toContain("{count}");
        expect(addStatus).toMatch(/added/i);
        await page.getByTestId("add-close").click();
        await expect(page.getByTestId("add-window")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Browse window: English chrome and the new card.
        await page.getByTestId("toolbar-browse").click();
        await expect(page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
        const browseMenu = page.getByTestId("browse-menubar");
        await expect(browseMenu).toContainText("Edit");
        await expect(browseMenu).toContainText("View");
        await expect(browseMenu).toContainText("Help");
        const rows = page.locator('[data-testid^="browse-row-"]');
        await expect(rows).toHaveCount(1, { timeout: 30_000 });
        await expect(rows.first()).toContainText("Capital of Japan?");
        await expect(page.getByTestId("browse-status")).toContainText("1");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-browse")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        // Statistics window: English graph titles.
        await page.getByTestId("toolbar-stats").click();
        await expect(page.getByTestId("window-stats")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("stats-grid")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("stats-today")).toContainText("Today");
        await expect(page.getByTestId("stats-future-due")).toContainText("Future Due");
        await expect(page.getByTestId("stats-reviews")).toContainText("Review");
        await expect(page.getByTestId("stats-card-counts")).toContainText("Card Counts");
        await expect(page.getByTestId("stats-today")).not.toContainText("今天");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-stats")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        // Deck options window: English tabs / limits.
        await page.getByTestId("deck-row-1").hover();
        await page.getByTestId("deck-gear-1").click();
        await expect(page.getByTestId("deck-context-menu")).toBeVisible({ timeout: 10_000 });
        await page.getByTestId("deck-menu-options").click();
        await expect(page.getByTestId("window-deckOptions")).toBeVisible({ timeout: 20_000 });
        const opts = page.getByTestId("deck-options-panel");
        await expect(opts).toContainText("Preset", { timeout: 20_000 });
        await expect(opts).toContainText("Daily Limits");
        await expect(opts).toContainText("New cards/day");
        await expect(opts).not.toContainText("每日上限");
        await page.getByTestId("screen-back").click();
        await expect(page.getByTestId("window-deckOptions")).toHaveCount(0, { timeout: 10_000 });
        await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

        // Preferences dialog: English tabs.
        await openPreferences(page);
        const prefs = page.getByTestId("preferences-dialog");
        // 26.11 Preferences has no in-content title; the dialog accessible name carries the localized title.
        await expect(prefs).toHaveAttribute("aria-label", "Preferences");
        await expect(prefs).toContainText("Appearance");
        await expect(prefs).toContainText("Review");
        await expect(prefs).toContainText("Backups");
        await page.getByRole("tab", { name: "Review" }).click();
        await expect(page.getByTestId("preferences-tab-review")).toBeVisible({ timeout: 15_000 });
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

        tracker.expectClean();
    });

    test("switching language in preferences reloads to English, survives reload, and switches back to Chinese", async ({ page }) => {
        const tracker = trackErrors(page);
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.getByTestId("deck-table")).toContainText("系统默认");

        // zh-CN -> en-US (26.11: no Save button; closing preferences persists the language and reloads).
        await openPreferences(page);
        await page.getByTestId("pref-language").selectOption("en-US");
        await page.getByTestId("preferences-close").click();
        await expectHtmlLang(page, "en-US");
        await expect(page.getByTestId("app-menubar")).toContainText("File");
        await expect(page.getByTestId("deck-table")).toContainText("Deck list");
        await expect(page.getByTestId("top-toolbar")).toContainText("Decks");
        await expect(page.getByTestId("studied-today")).toContainText("Studied 0 cards in 0 seconds today", { timeout: 20_000 });
        await expect(page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).resolves.toBe("en-US");

        // The language choice survives a full page reload.
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
        await expect(page.getByTestId("app-menubar")).toContainText("File");
        await expect(page.getByTestId("studied-today")).toContainText("Studied 0 cards in 0 seconds today", { timeout: 20_000 });

        // en-US -> zh-CN (closing preferences persists the language and reloads again).
        await openPreferences(page);
        await page.getByTestId("pref-language").selectOption("zh-CN");
        await page.getByTestId("preferences-close").click();
        await expectHtmlLang(page, "zh-CN");
        await expect(page.getByTestId("app-menubar")).toContainText("文件");
        await expect(page.getByTestId("app-menubar")).toContainText("工具");
        await expect(page.getByTestId("deck-table")).toContainText("系统默认");
        await expect(page.getByTestId("deck-table")).toContainText("牌组");
        await expect(page.getByTestId("studied-today")).toContainText("今天在", { timeout: 20_000 });
        await expect(page.getByTestId("studied-today")).toContainText("学习了 0 张卡片");
        await expect(page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"))).resolves.toBe("zh-CN");

        tracker.expectClean();
    });

    test("theme: dark applies immediately, persists across reload, and system/light can be restored", async ({ page }) => {
        const tracker = trackErrors(page);
        await page.emulateMedia({ colorScheme: "light" });
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
        const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

        // Choose dark in Preferences: the theme applies before saving/closing.
        await openPreferences(page);
        await page.getByTestId("pref-theme").selectOption("dark");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 10_000 });
        const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        expect(darkBg).not.toBe(lightBg);
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.theme"))).toBe("dark");
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

        // Reload keeps dark.
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(darkBg);
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.theme"))).toBe("dark");

        // system follows the emulated OS preference live.
        await openPreferences(page);
        await page.emulateMedia({ colorScheme: "dark" });
        await page.getByTestId("pref-theme").selectOption("system");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 10_000 });
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.theme"))).toBe("system");
        await page.emulateMedia({ colorScheme: "light" });
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light", { timeout: 10_000 });

        // light is stored explicitly and survives reload.
        await page.getByTestId("pref-theme").selectOption("light");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.theme"))).toBe("light");
        await page.getByTestId("preferences-close").click();
        await expect(page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
        expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.theme"))).toBe("light");

        tracker.expectClean();
    });

    test("official FTL language ja: core deck name, table headers, studied-today and notetypes are localized", async ({ page }) => {
        const tracker = trackErrors(page);
        await seedLanguage(page, "ja");
        await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(page);
        await expect(page.locator("html")).toHaveAttribute("lang", "ja");

        const table = page.getByTestId("deck-table");
        await expect(table).toContainText("デフォルト", { timeout: 20_000 });
        await expect(table).toContainText("デッキ");
        await expect(table).toContainText("新規");
        await expect(table).toContainText("習得中");
        await expect(table).toContainText("復習");
        await expect(table).not.toContainText("系统默认");
        await expect(page.getByTestId("studied-today")).toContainText("今日は 0 枚のカードを 0 秒で学習しています", { timeout: 20_000 });
        const toolbar = page.getByTestId("top-toolbar");
        await expect(toolbar).toContainText("デッキ");
        await expect(toolbar).toContainText("追加");
        await expect(toolbar).toContainText("統計");
        await expect(toolbar).toContainText("同期");

        // Core notetypes and field names are Japanese in a fresh ja collection.
        await page.getByTestId("toolbar-add").click();
        await expect(page.getByTestId("add-window")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
        const addText = await page.getByTestId("add-window").innerText();
        for (const word of ["基本", "表面", "裏面", "閉じる"]) {
            expect(addText).toContain(word);
        }
        await page.getByTestId("add-notetype").click();
        const notetypeChooser = page.getByTestId("notetype-chooser-dialog");
        await expect(notetypeChooser).toBeVisible({ timeout: 15_000 });
        await expect(notetypeChooser).toContainText("穴埋め問題");
        await page.getByTestId("notetype-chooser-cancel").click();
        await expect(notetypeChooser).toHaveCount(0, { timeout: 10_000 });
        await page.getByTestId("add-close").click();
        await expect(page.getByTestId("add-window")).toHaveCount(0, { timeout: 10_000 });

        tracker.expectClean();
    });
});
