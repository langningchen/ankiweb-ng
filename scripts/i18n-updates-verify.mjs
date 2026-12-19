// Verifies the 检查更新 dialog (real fetch + mocked success / newer release /
// HTTP error / rate limit / network failure) and the 获取牌组 shared-decks link.
// Builds to a private dist and serves it with vite preview on an isolated port.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.I18N_VERIFY_PORT || 4312);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = "/tmp/i18n-verify";
const DIST = "/tmp/i18n-verify-dist-updates";
mkdirSync(SHOTS, { recursive: true });

function findChromiumExecutable() {
    if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
    const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache", "ms-playwright");
    if (!existsSync(cacheDir)) return undefined;
    const candidates = [];
    for (const dir of readdirSync(cacheDir).sort().reverse()) {
        for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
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
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const cjkCount = (s) => (String(s).match(HAN_RE) || []).length;
const norm = (s) => String(s).replace(/\s+/g, " ").trim();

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

async function openApp(browser, { lang = "zh-CN" } = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 } });
    await context.addInitScript((l) => {
        try {
            localStorage.setItem("ankiweb-ng.lang", l);
            localStorage.setItem("ankiweb-ng.theme", "light");
        } catch {
            /* ignore */
        }
    }, lang);
    const page = await context.newPage();
    // Capture window.open calls instead of opening real tabs.
    await page.addInitScript(() => {
        window.__opened = [];
        window.open = (...args) => {
            window.__opened.push(args);
            return null;
        };
    });
    await page.goto(BASE + "/?mock", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="deck-browser"]', { timeout: 30_000 });
    await page.waitForSelector('[data-testid="deck-table"]', { timeout: 30_000 });
    await page.waitForTimeout(300);
    return { context, page };
}

async function openCheckUpdates(page) {
    await page.getByTestId("menubar-tools").click();
    await page.locator(".ui-menu").last().waitFor({ state: "visible", timeout: 10_000 });
    await page.getByTestId("menu-check-updates").click();
    await page.locator('[data-testid="dialog-check-updates"]').waitFor({ state: "visible", timeout: 10_000 });
}

async function closeDialog(page) {
    await page.getByTestId("check-updates-close").click();
    await page.locator('[data-testid="dialog-check-updates"]').waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(150);
}

let server;
let browser;
try {
    const build = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", DIST, "--emptyOutDir"], { cwd: ROOT, encoding: "utf8", env: process.env });
    if (build.status !== 0) {
        console.error((build.stdout || "") + (build.stderr || ""));
        throw new Error("vite build failed");
    }
    server = spawn("pnpm", ["exec", "vite", "preview", "--outDir", DIST, "--port", String(PORT), "--strictPort", "--bypass-lock"], { cwd: ROOT, stdio: "ignore", env: process.env });
    if (!(await waitServer())) throw new Error("preview server did not start");
    browser = await chromium.launch({ args: ["--no-sandbox"], ...(findChromiumExecutable() ? { executablePath: findChromiumExecutable() } : {}) });

    /* ---- 1. zh-CN: real network (or real error if offline) ---- */
    {
        const { context, page } = await openApp(browser, { lang: "zh-CN" });
        await openCheckUpdates(page);
        const loadingOrResult = await page.locator('[data-testid="check-updates-result"], [data-testid="check-updates-error"]').first().waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false);
        record("zh-CN: dialog shows loading then finishes", loadingOrResult);
        const text = norm(await page.locator('[data-testid="dialog-check-updates"]').innerText());
        const isResult = (await page.locator('[data-testid="check-updates-result"]').count()) > 0;
        if (isResult) {
            const headline = (await page.getByTestId("check-updates-headline").innerText()).trim();
            const latest = (await page.getByTestId("check-updates-latest").innerText()).trim();
            const current = (await page.getByTestId("check-updates-current").innerText()).trim();
            record("zh-CN real: shows current 26.11 + latest GitHub version + published date", current === "26.11" && /^\d/.test(latest) && text.includes("发布时间"), text);
            // Dialogs no longer render a caption bar: Dialog keeps the title as its
            // accessible name (aria-label), so check that instead of innerText.
            const dialogLabel = (await page.getByTestId("dialog-check-updates").getAttribute("aria-label")) || "";
            record("zh-CN real: title translated", text.includes("检查更新") || dialogLabel.includes("检查更新"), (text.slice(0, 60) + " | aria-label=" + dialogLabel));
            await page.getByTestId("check-updates-open").click();
            const opened = await page.evaluate(() => window.__opened);
            record("zh-CN real: 打开发布页面 opens GitHub release page", opened.length === 1 && /^https:\/\/github\.com\/ankitects\/anki\/releases/.test(opened[0][0]) && opened[0][1] === "_blank" && /noopener/.test(String(opened[0][2])), JSON.stringify(opened));
            console.log("INFO zh-CN real headline:", headline, "| latest:", latest);
            await page.screenshot({ path: join(SHOTS, "10-check-updates-zh.png") });
        } else {
            record("zh-CN real: clear error (not pretending up to date)", text.includes("检查更新失败") || text.includes("无法连接") || text.includes("超时") || text.includes("限流"), text);
            record("zh-CN real: no up-to-date claim on error", !text.includes("当前已是最新版本"), text);
            await page.screenshot({ path: join(SHOTS, "10-check-updates-zh-error.png") });
        }
        await closeDialog(page);

        // Shared decks button opens the AnkiWeb shared deck page.
        await page.evaluate(() => {
            window.__opened = [];
        });
        await page.getByTestId("deck-get-shared").click();
        const opened = await page.evaluate(() => window.__opened);
        record("zh-CN: 获取牌组 opens https://ankiweb.net/shared/decks in a new tab", opened.length === 1 && opened[0][0] === "https://ankiweb.net/shared/decks" && opened[0][1] === "_blank" && String(opened[0][2]).includes("noopener") && String(opened[0][2]).includes("noreferrer"), JSON.stringify(opened));

        // Mocked newer release.
        await page.route("**/releases/latest", (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                headers: { "access-control-allow-origin": "*" },
                body: JSON.stringify({ tag_name: "26.12", name: "26.12", published_at: "2026-12-20T08:00:00Z", html_url: "https://github.com/ankitects/anki/releases/tag/26.12" }),
            }),
        );
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-result"]').waitFor({ state: "visible", timeout: 10_000 });
        const state = await page.getByTestId("check-updates-result").getAttribute("data-state");
        const headline = (await page.getByTestId("check-updates-headline").innerText()).trim();
        const latest = (await page.getByTestId("check-updates-latest").innerText()).trim();
        record("zh-CN mock 26.12: reports new version available", state === "available" && headline.includes("26.12") && latest === "26.12" && headline.includes("发现新版本"), headline + " | latest=" + latest);
        await closeDialog(page);

        // Mocked rate limit.
        await page.unroute("**/releases/latest");
        await page.route("**/releases/latest", (route) =>
            route.fulfill({ status: 403, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-reset", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) }, body: JSON.stringify({ message: "API rate limit exceeded" }) }),
        );
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-error"]').waitFor({ state: "visible", timeout: 10_000 });
        const rateText = norm(await page.getByTestId("check-updates-error").innerText());
        record("zh-CN mock 403: rate limit error with reset time, no up-to-date claim", rateText.includes("限流") && rateText.includes("限流重置时间"), rateText);
        await page.screenshot({ path: join(SHOTS, "11-check-updates-rate-limit.png") });
        await closeDialog(page);

        // Mocked network failure.
        await page.unroute("**/releases/latest");
        await page.route("**/releases/latest", (route) => route.abort("failed"));
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-error"]').waitFor({ state: "visible", timeout: 10_000 });
        const netText = norm(await page.getByTestId("check-updates-error").innerText());
        record("zh-CN mock network failure: clear error + retry button", netText.includes("无法连接 GitHub") && (await page.getByTestId("check-updates-retry").count()) === 1, netText);
        await page.unroute("**/releases/latest");
        await context.close();
    }

    /* ---- 2. en-US: labels English + error/success text ---- */
    {
        const { context, page } = await openApp(browser, { lang: "en-US" });
        await page.route("**/releases/latest", (route) =>
            route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ tag_name: "26.11", name: "26.11", published_at: "2026-12-09T16:57:23Z", html_url: "https://github.com/ankitects/anki/releases/tag/26.11" }) }),
        );
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-result"]').waitFor({ state: "visible", timeout: 10_000 });
        const text = norm(await page.getByTestId("dialog-check-updates").innerText());
        record("en-US mock 26.11: up to date, all labels English, no CJK", text.includes("You are on the latest version.") && text.includes("Current UI version") && text.includes("Latest Anki version") && text.includes("Published") && text.includes("Open Release Page") && cjkCount(text) === 0, text);
        await page.screenshot({ path: join(SHOTS, "12-check-updates-en.png") });
        await closeDialog(page);

        await page.unroute("**/releases/latest");
        await page.route("**/releases/latest", (route) => route.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-error"]').waitFor({ state: "visible", timeout: 10_000 });
        const errText = norm(await page.getByTestId("check-updates-error").innerText());
        record("en-US mock HTTP 500: English error, no CJK, no up-to-date claim", errText.includes("Update check failed (HTTP 500).") && cjkCount(errText) === 0 && !errText.includes("latest version"), errText);
        await closeDialog(page);

        await page.unroute("**/releases/latest");
        await page.route("**/releases/latest", (route) => route.abort("failed"));
        await openCheckUpdates(page);
        await page.locator('[data-testid="check-updates-error"]').waitFor({ state: "visible", timeout: 10_000 });
        const netText = norm(await page.getByTestId("check-updates-error").innerText());
        record("en-US mock network failure: English error + Retry", netText.includes("Could not reach the GitHub releases API") && (await page.getByTestId("check-updates-retry").innerText()).trim() === "Retry" && cjkCount(netText) === 0, netText);
        await page.unroute("**/releases/latest");
        await context.close();
    }
} catch (err) {
    console.error("VERIFY ERROR:", err && err.stack ? err.stack : err);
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
console.log("\n=== check-updates verification: " + (results.length - failed.length) + "/" + results.length + " passed ===");
if (failed.length) {
    for (const f of failed) console.log("FAILED: " + f.name + " — " + f.detail);
    process.exit(1);
}
