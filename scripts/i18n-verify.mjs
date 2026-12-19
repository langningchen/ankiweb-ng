// End-to-end verification of i18n + appearance (real wasm core and ?mock mode).
// Usage: node scripts/i18n-verify.mjs        (expects a fresh `vite build` in dist/)
// Starts its own vite preview server on an isolated port and drives Chromium
// (Playwright) through zh-CN, en-US, zh-TW, ja, ar (RTL), dark/light/system
// themes and mock mode. Screenshots land in /tmp/i18n-verify/.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.I18N_VERIFY_PORT || 4311);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.I18N_VERIFY_SHOTS || "/tmp/i18n-verify";
const DIST = process.env.I18N_VERIFY_DIST || "/tmp/i18n-verify-dist";
mkdirSync(SHOTS, { recursive: true });

function findChromiumExecutable() {
    if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
    const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache", "ms-playwright");
    if (!existsSync(cacheDir)) return undefined;
    const candidates = [];
    for (const dir of readdirSync(cacheDir).sort().reverse()) {
        for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-win/chrome.exe"]) {
            const full = join(cacheDir, dir, rel);
            if (dir.startsWith("chromium-") && existsSync(full)) candidates.push(full);
        }
    }
    return candidates[0];
}

const results = [];
function record(name, ok, detail) {
    results.push({ name, ok: !!ok, detail });
    console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}
function note(name, detail) {
    console.log("INFO " + name + ": " + detail);
}
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const cjkCount = (s) => (String(s).match(HAN_RE) || []).length;
const norm = (s) => String(s).replace(/\s+/g, "");

async function waitServer() {
    for (let i = 0; i < 160; i++) {
        try {
            const res = await fetch(BASE + "/");
            if (res.ok) return true;
        } catch {
            /* not ready */
        }
        await new Promise((r) => setTimeout(r, 250));
    }
    return false;
}

const pageErrors = [];
async function newPage(browser, { lang, theme, path = "/" } = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 } });
    // Screens are verified in-page in this suite: the default UI opens add/browse/
    // stats/deck-options in new browser windows (see docs/audit/screen-refactor.md),
    // so force the supported in-app mode for this Chromium page.
    await context.addInitScript(
        ([l, t]) => {
            try {
                localStorage.setItem("ankiweb-ng.windows", "inapp");
                if (l) localStorage.setItem("ankiweb-ng.lang", l);
                if (t) localStorage.setItem("ankiweb-ng.theme", t);
            } catch {
                /* ignore */
            }
        },
        [lang ?? null, theme ?? null],
    );
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push("[pageerror] " + err.message));
    page.on("console", (msg) => {
        if (msg.type() === "error") pageErrors.push("[console] " + msg.text());
    });
    await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
    return { context, page };
}

async function waitApp(page, { mock = false } = {}) {
    await page.waitForSelector('[data-testid="main-window"]', { timeout: 45_000 });
    if (!mock) {
        await page.waitForFunction(
            () => {
                const a = window.__anki;
                if (!a || typeof a.getState !== "function") return false;
                const s = a.getState();
                return !!(s && s.initialized === true && s.busy === false && s.profileId != null);
            },
            null,
            { timeout: 60_000 },
        );
    }
    await page.waitForSelector('[data-testid="deck-browser"]', { timeout: 30_000 });
    await page.waitForSelector('[data-testid="deck-table"]', { timeout: 30_000 });
    await page.waitForTimeout(400);
}

async function snapshot(page) {
    return page.evaluate(() => {
        const root = document.documentElement;
        const q = (sel) => [...document.querySelectorAll(sel)].map((e) => (e.textContent || "").trim());
        const main = document.querySelector('[data-testid="main-window"]');
        return {
            lang: root.lang,
            dir: root.dir,
            theme: root.dataset.theme || null,
            bodyBg: getComputedStyle(document.body).backgroundColor,
            menuBg: getComputedStyle(document.querySelector(".ui-menubar") || document.body).backgroundColor,
            menubar: q(".ui-menubar__item"),
            toolbar: q(".top-toolbar__link"),
            sync: (document.querySelector('[data-testid="toolbar-sync"]')?.textContent || "").trim(),
            deckTable: (document.querySelector('[data-testid="deck-table"]')?.innerText || "").trim(),
            studied: (document.querySelector('[data-testid="studied-today"]')?.textContent || "").trim(),
            mainText: main ? main.innerText : "",
            storedLang: localStorage.getItem("ankiweb-ng.lang"),
            storedTheme: localStorage.getItem("ankiweb-ng.theme"),
        };
    });
}

async function openMenu(page, menubarTestId) {
    await page.getByTestId(menubarTestId).click();
    const menu = page.locator(".ui-menu").last();
    await menu.waitFor({ state: "visible", timeout: 10_000 });
    return { menu, text: (await menu.innerText()).trim() };
}
async function closeMenu(page) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
}
async function windowText(page, selector) {
    const loc = page.locator(selector).first();
    await loc.waitFor({ state: "visible", timeout: 20_000 });
    return (await loc.innerText()).trim();
}
async function closeChildWindow(page, selector) {
    // Overlay dialogs expose .ui-window__close; route screens (add/browse/stats/
    // deck-options are real URLs in the browser-based windowing system) expose
    // the shell's back button data-testid="screen-back".
    const btn = page.locator(selector + " .ui-window__close").first();
    if ((await btn.count()) > 0) {
        await btn.click();
    } else {
        const back = page.getByTestId("screen-back");
        if ((await back.count()) > 0) {
            await back.click();
            await page.locator('[data-testid="main-window"]').waitFor({ state: "visible", timeout: 15_000 });
        }
    }
    await page.waitForTimeout(300);
}

async function windowTitle(page, kind) {
    const frame = page.locator(`[data-testid="window-${kind}"]`).first();
    if ((await frame.count()) === 0) return "";
    return (await frame.getAttribute("aria-label")) || "";
}
async function quickTitle(page, selector) {
    return page
        .locator(selector)
        .first()
        .innerText({ timeout: 1500 })
        .then((t) => t.trim())
        .catch(() => "");
}
function firstLine(text) {
    return (
        text
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean)[0] || ""
    );
}

let server;
let browser;
try {
    // Build into a private output directory (other agents rebuild dist/ and run
    // dev servers with HMR concurrently) and serve that snapshot with preview.
    const build = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", DIST, "--emptyOutDir"], {
        cwd: ROOT,
        encoding: "utf8",
        env: process.env,
    });
    if (build.status !== 0) {
        console.error((build.stdout || "") + (build.stderr || ""));
        throw new Error("vite build failed (status " + build.status + ")");
    }
    server = spawn("pnpm", ["exec", "vite", "preview", "--outDir", DIST, "--port", String(PORT), "--strictPort", "--bypass-lock"], {
        cwd: ROOT,
        stdio: "ignore",
        env: process.env,
    });
    if (!(await waitServer())) throw new Error("vite preview did not start on " + BASE);
    browser = await chromium.launch({
        args: ["--no-sandbox"],
        ...(findChromiumExecutable() ? { executablePath: findChromiumExecutable() } : {}),
    });

    /* ============ 1. zh-CN default + theme switching + live language switch ============ */
    {
        const { context, page } = await newPage(browser);
        await waitApp(page);
        let s = await snapshot(page);
        record("zh-CN default: html lang zh-CN / dir ltr / light theme", s.lang === "zh-CN" && s.dir === "ltr" && s.theme === "light", JSON.stringify({ lang: s.lang, dir: s.dir, theme: s.theme }));
        record("zh-CN default: menu bar", JSON.stringify(s.menubar.map(norm)) === JSON.stringify(["文件(F)", "编辑(E)", "视图(V)", "工具(T)", "帮助(H)"]), JSON.stringify(s.menubar));
        record("zh-CN default: toolbar", ["牌组", "添加", "浏览", "统计"].every((t) => s.toolbar.includes(t)) && s.sync === "同步", JSON.stringify(s.toolbar) + " sync=" + s.sync);
        record("zh-CN default: core deck name 系统默认", s.deckTable.includes("系统默认"), s.deckTable.replace(/\s+/g, " ").slice(0, 120));
        record("zh-CN default: studied-today sentence", /今天在 0 秒内学习了 0 张卡片/.test(s.studied), s.studied);
        const zhRpcErr = await page.evaluate(async () => {
            try {
                await window.__anki.rpc("SearchService", "SearchCards", { search: "prop:ivl=abc" });
                return { ok: true, message: "" };
            } catch (e) {
                return { ok: false, message: String((e && (e.message || (e.error && e.error.message))) || e) };
            }
        });
        record("zh-CN default: core error localized to Chinese", zhRpcErr.ok === false && zhRpcErr.message.includes("无效的搜索"), zhRpcErr.message.slice(0, 160));
        await page.screenshot({ path: join(SHOTS, "01-zh-light.png") });

        const lightBg = s.bodyBg;
        const lightMenuBg = s.menuBg;
        const darkResolved = await page.evaluate(() => window.__ankiTheme.setTheme("dark"));
        await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
        s = await snapshot(page);
        record("theme: setTheme('dark') applies immediately + persists", darkResolved === "dark" && s.theme === "dark" && s.storedTheme === "dark" && s.bodyBg !== lightBg, JSON.stringify({ resolved: darkResolved, bodyBg: s.bodyBg, lightBg, stored: s.storedTheme }));
        await page.screenshot({ path: join(SHOTS, "02-zh-dark.png") });

        await page.evaluate(() => window.__ankiTheme.setTheme("light"));
        await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
        s = await snapshot(page);
        record("theme: setTheme('light') applies immediately", s.theme === "light" && s.bodyBg === lightBg, s.bodyBg);

        await page.evaluate(() => window.__ankiTheme.setTheme("system"));
        await page.emulateMedia({ colorScheme: "dark" });
        await page.waitForFunction(() => document.documentElement.dataset.theme === "dark", null, { timeout: 5000 }).catch(() => {});
        const sysDark = await page.evaluate(() => document.documentElement.dataset.theme);
        await page.emulateMedia({ colorScheme: "light" });
        await page.waitForFunction(() => document.documentElement.dataset.theme === "light", null, { timeout: 5000 }).catch(() => {});
        const sysLight = await page.evaluate(() => document.documentElement.dataset.theme);
        record("theme: 'system' follows OS preference live", sysDark === "dark" && sysLight === "light", JSON.stringify({ sysDark, sysLight }));

        await page.evaluate(() => window.__ankiTheme.setTheme("dark"));
        await page.reload({ waitUntil: "domcontentloaded" });
        const early = await page.evaluate(() => document.documentElement.dataset.theme);
        await waitApp(page);
        s = await snapshot(page);
        record("theme: dark persisted across reload (pre-paint)", early === "dark" && s.theme === "dark", JSON.stringify({ early, theme: s.theme }));
        await page.evaluate(() => window.__ankiTheme.setTheme("light"));

        // Language switch via API: persists, requires reload; existing collection data keeps its names.
        const needsReload = await page.evaluate(() => window.__ankiI18n.setLanguage("en-US"));
        const langStored = await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"));
        record("i18n: setLanguage('en-US') persists + reports reload needed", needsReload === true && langStored === "en-US", JSON.stringify({ needsReload, langStored }));
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitApp(page);
        s = await snapshot(page);
        record("en-US (same collection): html lang", s.lang === "en-US" && s.dir === "ltr", JSON.stringify({ lang: s.lang, dir: s.dir }));
        record("en-US (same collection): menu bar", JSON.stringify(s.menubar) === JSON.stringify(["File", "Edit", "View", "Tools", "Help"]), JSON.stringify(s.menubar));
        record("en-US (same collection): toolbar", ["Decks", "Add", "Browse", "Stats"].every((t) => s.toolbar.includes(t)) && s.sync === "Sync", JSON.stringify(s.toolbar) + " sync=" + s.sync);
        record("en-US (same collection): studied-today sentence (from core FTL)", /^Studied 0 cards in 0 seconds today \(0s\/card\)$/.test(s.studied.replace(/\s+/g, " ").trim()), s.studied.replace(/\s+/g, " "));
        // The profile's deck names are user data (created under zh-CN) and intentionally stay as stored.
        const uiText = s.mainText.split("系统默认").join("");
        record("en-US (same collection): shell UI has no Chinese text", cjkCount(uiText) === 0, cjkCount(uiText) === 0 ? "" : [...new Set(uiText.match(/[^\n]*[\u4e00-\u9fff][^\n]*/g) || [])].slice(0, 5).join(" / "));

        // Switch back to zh-CN.
        const back = await page.evaluate(() => window.__ankiI18n.setLanguage("zh-CN"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await waitApp(page);
        s = await snapshot(page);
        record("back to zh-CN: menu + studied sentence", back === true && JSON.stringify(s.menubar.map(norm)) === JSON.stringify(["文件(F)", "编辑(E)", "视图(V)", "工具(T)", "帮助(H)"]) && /今天在 0 秒内/.test(s.studied), JSON.stringify(s.menubar));
        await context.close();
    }

    /* ============ 2. fresh en-US context (all shell/common UI + core strings) ============ */
    {
        const { context, page } = await newPage(browser, { lang: "en-US" });
        await waitApp(page);
        let s = await snapshot(page);
        record("en-US fresh: core default deck name is English", s.deckTable.includes("Default") && !s.deckTable.includes("系统默认"), s.deckTable.replace(/\s+/g, " ").slice(0, 120));
        const cjk = cjkCount(s.mainText);
        record("en-US fresh: main window has no Chinese text", cjk === 0, cjk === 0 ? "" : "CJK chars: " + cjk + " | " + [...new Set(s.mainText.match(/[^\n]*[\u4e00-\u9fff][^\n]*/g) || [])].slice(0, 5).join(" / "));
        // Real en-US dictionary (FTL + shards): plural/select messages use placeholders, never literal "{...}".
        const dictChecks = await page.evaluate(() => {
            const tr = window.__ankiI18n.translate;
            return {
                usedBy1: tr("已有 1 个牌组使用"),
                usedBy3: tr("已有 3 个牌组使用"),
                cards1: tr("1 张卡片"),
                cards5: tr("5 张卡片"),
                notes1: tr("1 条笔记"),
                browseTitle: tr("浏览（已选取 1 张卡片，共 3 张）"),
                shortcut: tr("快捷键：D"),
            };
        });
        const dictValues = Object.values(dictChecks);
        record(
            "en-US real dictionary: plural/select auto entries filled, no literal {…}",
            dictValues.every((t) => typeof t === "string" && t.length > 0 && !t.includes("{")) &&
                dictChecks.usedBy1.includes("used by") && dictChecks.usedBy3.includes("used by 3") &&
                dictChecks.cards1.includes("1") && dictChecks.cards5.includes("5") &&
                dictChecks.notes1.includes("1") && dictChecks.browseTitle.includes("1") && dictChecks.browseTitle.includes("3") &&
                dictChecks.shortcut === "Shortcut: D",
            JSON.stringify(dictChecks),
        );
        await page.screenshot({ path: join(SHOTS, "03-en-light.png") });

        const menuExpect = {
            "menubar-file": ["Switch Profile", "Import", "Export", "Create Backup", "Revert to Backup", "Exit"],
            // Anki 26.11 hides Redo until the undo history has steps (fresh profile: only disabled Undo).
            "menubar-edit": ["Undo"],
            "menubar-view": ["Toggle Full Screen", "Zoom In", "Zoom Out", "Reset Zoom"],
            "menubar-tools": ["Preferences"],
            "menubar-help": ["Help Guide", "Support Anki", "About Anki"],
        };
        const menuProblems = [];
        const menuTexts = {};
        for (const [id, expects] of Object.entries(menuExpect)) {
            const { text } = await openMenu(page, id);
            menuTexts[id] = text.replace(/\n/g, " | ");
            const missing = expects.filter((e) => !text.includes(e));
            if (missing.length || cjkCount(text) > 0) menuProblems.push(id + ": missing=" + JSON.stringify(missing) + " cjk=" + cjkCount(text) + " text=" + menuTexts[id].slice(0, 200));
            await closeMenu(page);
        }
        record("en-US fresh: all menus translated, no CJK", menuProblems.length === 0, menuProblems.join(" ; "));
        note("en-US menus", JSON.stringify(menuTexts));

        // Runtime pattern matching: numeric {0} placeholders from auto-wrapped templates.
        const tplChecks = await page.evaluate(() => {
            const tw = window.__ankiI18n.translateWith;
            const out = {};
            out.numeric = tw("en-US", { "已导入 {0} 条新笔记。": "Imported {0} new notes." }, null, "已导入 3 条新笔记。");
            out.named = tw("en-US", { "快捷键：{val}": "Shortcut key: {val}" }, null, "快捷键：D");
            out.reorder = tw("en-US", { "{0} 张卡片，{1} 条笔记": "{1} notes, {0} cards" }, null, "5 张卡片，3 条笔记");
            out.fallback = tw("ja", { "牌组": "デッキ" }, { "自定义": "Custom" }, "自定义");
            out.vars = tw("en-US", { "快捷键：{val}": "Shortcut key: {val}" }, null, "快捷键：{val}", { val: "D" });
            out.fallbackChain = tw("ja", { "牌组": "デッキ" }, { "牌组": "Decks" }, "牌组");
            out.source = tw("ja", {}, null, "未翻译文案");
            // Specificity: a generic wildcard pattern must not shadow a more specific one.
            const specDict = {
                "{0} 次复习": "{0} reviews",
                "{0}年{1}月{2}日：{3} 次复习": "{3} reviews on {1}/{2}/{0}",
                "{0} 天": "{0} days",
                "{0}为 {1} 天": "{0} is {1} days",
                "{0} 张卡片": "{0} cards",
                "{0}：{1} 张卡片": "{0}: {1} cards",
            };
            out.specReview = tw("en-US", specDict, null, "2026年12月17日：2 次复习");
            out.specDays = tw("en-US", specDict, null, "间隔为 30 天");
            out.specCards = tw("en-US", specDict, null, "牌组：5 张卡片");
            out.genericReview = tw("en-US", specDict, null, "今天 2 次复习");
            // Placeholder safety: an exact entry whose target needs a placeholder
            // is ignored (never prints "{decks}"), and leftover placeholders are stripped.
            out.exactUnfillable = tw("en-US", { "已有 1 个牌组使用": "used by {decks} decks" }, null, "已有 1 个牌组使用");
            out.patternFillsOne = tw("en-US", { "已有 {decks} 个牌组使用": "used by {decks} decks", "已有 1 个牌组使用": "used by {decks} decks" }, null, "已有 1 个牌组使用");
            out.noVarsStrip = tw("en-US", { "快捷键：{val}": "Shortcut key: {val}" }, null, "快捷键：{val}");
            return out;
        });
        record(
            "runtime: {0} template patterns + named + reorder + fallback + vars + specificity",
            tplChecks.numeric === "Imported 3 new notes." &&
                tplChecks.named === "Shortcut key: D" &&
                tplChecks.reorder === "3 notes, 5 cards" &&
                tplChecks.fallback === "Custom" &&
                tplChecks.vars === "Shortcut key: D" &&
                tplChecks.fallbackChain === "デッキ" &&
                tplChecks.source === "未翻译文案" &&
                tplChecks.specReview === "2 reviews on 12/17/2026" &&
                tplChecks.specDays === "间隔 is 30 days" &&
                tplChecks.specCards === "牌组: 5 cards" &&
                tplChecks.genericReview === "今天 2 reviews" &&
                tplChecks.exactUnfillable === "已有 1 个牌组使用" &&
                tplChecks.patternFillsOne === "used by 1 decks" &&
                tplChecks.noVarsStrip === "Shortcut key: ",
            JSON.stringify(tplChecks),
        );

        // Core error string in English: an invalid search query via the core RPC.
        const enRpcErr = await page.evaluate(async () => {
            try {
                await window.__anki.rpc("SearchService", "SearchCards", { search: "prop:ivl=abc" });
                return { ok: true, message: "" };
            } catch (e) {
                return { ok: false, message: String((e && (e.message || (e.error && e.error.message))) || e) };
            }
        });
        record("en-US fresh: core error message is English", enRpcErr.ok === false && enRpcErr.message.length > 0 && cjkCount(enRpcErr.message) === 0 && /Invalid search/i.test(enRpcErr.message), enRpcErr.message.slice(0, 160));

        await page.getByTestId("deck-create").click();
        const dlg = page.locator('[data-testid="dialog-create-deck"]');
        await dlg.waitFor({ state: "visible", timeout: 10_000 });
        const dlgText = (await dlg.innerText()).trim();
        record("en-US fresh: create-deck dialog shell strings", cjkCount(dlgText) === 0, "cjk=" + cjkCount(dlgText) + " text=" + dlgText.replace(/\n/g, " | ").slice(0, 140));
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);

        // Feature windows: titles are shell-owned; CJK counts show the remaining feature shard work.
        const windows = [];
        await page.getByTestId("deck-row-1").hover();
        await page.getByTestId("deck-gear-1").click();
        await page.locator(".ui-menu").last().waitFor({ state: "visible", timeout: 10_000 });
        await page.getByTestId("deck-menu-options").click();
        const deckOptText = await windowText(page, '[data-testid="window-deckOptions"]');
        windows.push(["deckOptions", (await windowTitle(page, "deckOptions")) || (await quickTitle(page, '[data-testid="window-deckOptions"] .ui-window__title')) || firstLine(deckOptText)]);
        note("en-US window-deckOptions", "cjk=" + cjkCount(deckOptText) + " first=" + deckOptText.replace(/\n/g, " | ").slice(0, 140));
        await closeChildWindow(page, '[data-testid="window-deckOptions"]');

        await page.getByTestId("menubar-tools").click();
        await page.locator(".ui-menu").last().waitFor({ state: "visible", timeout: 10_000 });
        await page.getByTestId("menu-preferences").click();
        const prefText = await windowText(page, '[data-testid="preferences-dialog"]');
        windows.push(["preferences", prefText.replace(/\n/g, " | ").slice(0, 80)]);
        note("en-US preferences-dialog", "cjk=" + cjkCount(prefText) + " first=" + prefText.replace(/\n/g, " | ").slice(0, 140));
        await page.getByTestId("preferences-close").click();
        await page.waitForTimeout(300);

        await page.getByTestId("toolbar-add").click();
        const addWin = page.locator('[data-testid="add-window"]');
        await addWin.waitFor({ state: "visible", timeout: 20_000 });
        await page.waitForTimeout(500);
        const addText = (await addWin.innerText()).trim();
        const addTitle = (await windowTitle(page, "add")) || (await quickTitle(page, '[data-testid="add-window"] .ui-window__title')) || firstLine(addText);
        windows.push(["add", addTitle]);
        note("en-US add-window", "title=" + addTitle + " cjk=" + cjkCount(addText) + " first=" + addText.replace(/\n/g, " | ").slice(0, 140));
        await page.getByTestId("add-close").click();
        await page.waitForTimeout(400);

        await page.getByTestId("toolbar-browse").click();
        const browseWin = page.locator('[data-testid="window-browse"]');
        await browseWin.waitFor({ state: "visible", timeout: 20_000 });
        await page.waitForTimeout(500);
        const browseText = (await browseWin.innerText()).trim();
        const browseTitle = (await windowTitle(page, "browse")) || (await quickTitle(page, '[data-testid="window-browse"] .ui-window__title')) || firstLine(browseText);
        windows.push(["browse", browseTitle]);
        note("en-US window-browse", "title=" + browseTitle + " cjk=" + cjkCount(browseText) + " first=" + browseText.replace(/\n/g, " | ").slice(0, 120));
        await closeChildWindow(page, '[data-testid="window-browse"]');

        await page.getByTestId("toolbar-stats").click();
        const statsText = await windowText(page, '[data-testid="window-stats"]');
        const statsTitle = (await windowTitle(page, "stats")) || (await quickTitle(page, '[data-testid="window-stats"] .ui-window__title')) || firstLine(statsText);
        windows.push(["stats", statsTitle]);
        note("en-US window-stats", "title=" + statsTitle + " cjk=" + cjkCount(statsText) + " first=" + statsText.replace(/\n/g, " | ").slice(0, 120));
        await closeChildWindow(page, '[data-testid="window-stats"]');
        await page.screenshot({ path: join(SHOTS, "04-en-light.png") });

        const titleProblems = windows.filter(([, t]) => cjkCount(t) > 0 || !/^[A-Za-z]/.test(t));
        record("en-US fresh: child window titles are English", titleProblems.length === 0, JSON.stringify(windows));
        await context.close();
    }

    /* ============ 3. ja (core localized + custom UI fallback English) ============ */
    {
        const { context, page } = await newPage(browser, { lang: "ja" });
        await waitApp(page);
        const s = await snapshot(page);
        record("ja: html lang", s.lang === "ja", s.lang);
        record("ja: toolbar from FTL", s.toolbar.includes("デッキ") && s.toolbar.includes("追加") && s.toolbar.includes("カード管理") && s.toolbar.includes("統計") && s.sync === "同期", JSON.stringify(s.toolbar) + " sync=" + s.sync);
        record("ja: core default deck name デフォルト", s.deckTable.includes("デフォルト"), s.deckTable.replace(/\s+/g, " ").slice(0, 100));
        record("ja: FTL menu labels + English fallback for custom shell text (View/Tools)", JSON.stringify(s.menubar) === JSON.stringify(["ファイル", "編集", "View", "Tools", "ヘルプ"]), JSON.stringify(s.menubar));
        const info = await page.evaluate(() => ({ count: window.__ankiI18n.LOCALES.length, first: window.__ankiI18n.LOCALES.slice(0, 3).map((l) => l.code), rtl: window.__ankiI18n.LOCALES.filter((l) => l.rtl).map((l) => l.code) }));
        record("locales: zh-CN + en-US + official languages, RTL flagged", info.count >= 60 && info.first[0] === "zh-CN" && info.first[1] === "en-US" && info.rtl.includes("ar") && info.rtl.includes("he") && info.rtl.includes("fa"), JSON.stringify(info));
        await page.screenshot({ path: join(SHOTS, "05-ja-light.png") });
        await context.close();
    }

    /* ============ 4. zh-TW ============ */
    {
        const { context, page } = await newPage(browser, { lang: "zh-TW" });
        await waitApp(page);
        const s = await snapshot(page);
        record("zh-TW: html lang", s.lang === "zh-TW", s.lang);
        record("zh-TW: toolbar from FTL", s.toolbar.includes("牌組") && s.toolbar.includes("新增") && s.toolbar.includes("瀏覽") && s.toolbar.includes("統計") && s.sync === "同步", JSON.stringify(s.toolbar) + " sync=" + s.sync);
        record("zh-TW: menus from FTL + en fallback for missing keys", JSON.stringify(s.menubar) === JSON.stringify(["檔案(F)", "編輯(E)", "View(V)", "Tools(T)", "說明(H)"]), JSON.stringify(s.menubar));
        record("zh-TW: core default deck name 預設", s.deckTable.includes("預設"), s.deckTable.replace(/\s+/g, " ").slice(0, 100));
        note("zh-TW menubar (missing FTL keys fall back to English)", JSON.stringify(s.menubar));
        await page.screenshot({ path: join(SHOTS, "06-zh-TW-light.png") });
        await context.close();
    }

    /* ============ 5. ar (RTL) ============ */
    {
        const { context, page } = await newPage(browser, { lang: "ar" });
        await waitApp(page);
        const s = await snapshot(page);
        record("ar: html lang + dir=rtl", s.lang === "ar" && s.dir === "rtl", JSON.stringify({ lang: s.lang, dir: s.dir }));
        record("ar: toolbar/menubar Arabic from FTL", s.toolbar.some((t) => t.includes("رزم") || t.includes("إضافة")) && s.menubar[0] === "ملف", JSON.stringify({ toolbar: s.toolbar, menubar: s.menubar }));
        record("ar: core default deck name افتراضية", s.deckTable.includes("افتراضية"), s.deckTable.replace(/\s+/g, " ").slice(0, 80));
        await page.screenshot({ path: join(SHOTS, "07-ar-rtl-light.png") });
        await context.close();
    }

    /* ============ 6. mock mode (en-US) ============ */
    {
        const { context, page } = await newPage(browser, { lang: "en-US", path: "/?mock" });
        await waitApp(page, { mock: true });
        const s = await snapshot(page);
        const cjk = cjkCount(s.mainText);
        record(
            "mock en-US: shell UI English, no CJK",
            s.lang === "en-US" && s.deckTable.includes("Default") && cjk === 0 && s.toolbar.includes("Decks") && s.toolbar.includes("Browse") && s.menubar.join("|") === "File|Edit|View|Tools|Help",
            cjk === 0 ? "" : "CJK lines: " + [...new Set(s.mainText.match(/[^\n]*[\u4e00-\u9fff][^\n]*/g) || [])].slice(0, 5).join(" / "),
        );
        note("mock en-US studied-today", s.studied);
        await page.screenshot({ path: join(SHOTS, "08-mock-en-light.png") });
        await page.evaluate(() => window.__ankiTheme.setTheme("dark"));
        await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
        await page.screenshot({ path: join(SHOTS, "09-mock-en-dark.png") });
        await context.close();
    }

    /* ============ 7. Preferences UI wiring (language + theme selectors) ============ */
    {
        // Real core: the preferences dialog loads collection preferences from the backend.
        const { context, page } = await newPage(browser);
        await waitApp(page);
        await page.getByTestId("menubar-tools").click();
        await page.locator(".ui-menu").last().waitFor({ state: "visible", timeout: 10_000 });
        await page.getByTestId("menu-preferences").click();
        await page.locator('[data-testid="preferences-dialog"]').waitFor({ state: "visible", timeout: 15_000 });
        await page.getByTestId("pref-theme").waitFor({ state: "visible", timeout: 20_000 });
        await page.getByTestId("pref-theme").selectOption("dark");
        await page.waitForFunction(() => document.documentElement.dataset.theme === "dark", null, { timeout: 5000 });
        const themeDark = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, stored: localStorage.getItem("ankiweb-ng.theme") }));
        await page.getByTestId("pref-theme").selectOption("light");
        await page.waitForFunction(() => document.documentElement.dataset.theme === "light", null, { timeout: 5000 });
        record("prefs UI: theme selector applies immediately + persists", themeDark.theme === "dark" && themeDark.stored === "dark", JSON.stringify(themeDark));
        await page.getByTestId("pref-language").selectOption("en-US");
        const stored = await page.evaluate(() => localStorage.getItem("ankiweb-ng.lang"));
        await page.getByTestId("preferences-close").click();
        await page.waitForFunction(() => document.documentElement.lang === "en-US", null, { timeout: 20_000 });
        await waitApp(page);
        const s = await snapshot(page);
        record(
            "prefs UI: language selector persists + reloads into English",
            stored === "en-US" && s.lang === "en-US" && JSON.stringify(s.menubar) === JSON.stringify(["File", "Edit", "View", "Tools", "Help"]) && s.toolbar.includes("Decks"),
            JSON.stringify({ stored, lang: s.lang, menubar: s.menubar, toolbar: s.toolbar }),
        );
        await page.screenshot({ path: join(SHOTS, "13-prefs-ui-en.png") });
        await context.close();
    }
} catch (err) {
    console.error("VERIFY ERROR:", err && err.stack ? err.stack : err);
    if (pageErrors.length) console.error("PAGE ERRORS:\n  " + pageErrors.slice(-12).join("\n  "));
    results.push({ name: "script", ok: false, detail: String(err) });
} finally {
    try {
        if (browser) await browser.close();
    } catch {
        /* ignore */
    }
    try {
        if (server) server.kill("SIGTERM");
    } catch {
        /* ignore */
    }
}

const failed = results.filter((r) => !r.ok);
console.log("\n=== i18n/theme verification: " + (results.length - failed.length) + "/" + results.length + " passed ===");
if (failed.length) {
    for (const f of failed) console.log("FAILED: " + f.name + " — " + f.detail);
    process.exit(1);
}
