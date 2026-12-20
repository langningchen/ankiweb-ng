import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addNote, trackErrors, waitForCore, zhStorageState, type ErrorTracker } from "./helpers";

/**
 * Merged service (server/app.mjs): static dist + same-origin /t/ sync relay + /health.
 * Uses its own ports (merged 4196, fixture 27713) and a unique temp fixture data
 * directory; never touches 8081/27701/8092/27712. The dist is built by the
 * Playwright webServer before tests start.
 */
test.describe.configure({ mode: "serial" });

const MERGED_PORT = Number(process.env.E2E_MERGED_PORT || 4196);
const FIXTURE_PORT = Number(process.env.E2E_MERGED_FIXTURE_PORT || 27713);
const MERGED_URL = `http://127.0.0.1:${MERGED_PORT}/`;
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/`;
const FIXTURE_TARGET = `http://127.0.0.1:${FIXTURE_PORT}`;
const ACCOUNT_KEY = "ankiweb-ng.sync.default";

let baseDir = "";
let appProc: ChildProcess | null = null;
let fixtureProc: ChildProcess | null = null;

async function waitForHttp(url: string, timeoutMs = 20_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastError = "no response";
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
            if (res.ok) return;
            lastError = `HTTP ${res.status}`;
        } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Service at ${url} did not become ready: ${lastError}`);
}

async function isReachable(url: string): Promise<boolean> {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(600) });
        return res.ok;
    } catch {
        return false;
    }
}

async function stopProcess(proc: ChildProcess | null): Promise<void> {
    if (!proc || proc.exitCode !== null) return;
    await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
            try {
                proc.kill("SIGKILL");
            } catch {
                /* ignore */
            }
            resolve();
        }, 4000);
        proc.once("exit", () => {
            clearTimeout(timer);
            resolve();
        });
        try {
            proc.kill("SIGTERM");
        } catch {
            clearTimeout(timer);
            resolve();
        }
    });
}

async function bootApp(page: Page, path = "/"): Promise<void> {
    await page.goto(MERGED_URL.replace(/\/$/, "") + path, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("main-window").or(page.getByTestId("screen-layer"))).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    await expect(page.locator('[data-testid^="deck-row-"]').first().or(page.getByTestId("screen-layer"))).toBeVisible({ timeout: 30_000 });
}

async function fillLoginForm(page: Page, username: string, password: string): Promise<void> {
    await expect(page.getByTestId("sync-username")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("sync-servers-open").click();
    await expect(page.getByTestId("sync-servers-view")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("sync-relay-url").fill(MERGED_URL);
    await page.getByTestId("sync-target-url").fill(FIXTURE_URL);
    await page.getByTestId("sync-servers-back").click();
    await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("sync-username").fill(username);
    await page.getByTestId("sync-password").fill(password);
}

/**
 * Wait for the background sync started by syncAction() to finish.
 * Login closes the 250x203 dialog and runs the sync in the background: full-sync
 * choices/confirmations appear as overlay dialogs, progress/done live in the
 * main-window status indicator. A MutationObserver counts "done" transitions so
 * a stale done from a previous run is never mistaken for the new one.
 */
async function armSyncDoneCounter(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as { __qaSyncDone?: number; __qaSyncObs?: MutationObserver };
        w.__qaSyncObs?.disconnect();
        w.__qaSyncDone = 0;
        const el = () => document.querySelector('[data-testid="main-window"] [data-testid="sync-status"]');
        const target = el();
        if (!target) throw new Error("main-window sync-status indicator missing");
        (target as unknown as { __qaLastPhase?: string }).__qaLastPhase = target.getAttribute("data-phase") ?? "";
        const obs = new MutationObserver(() => {
            const e = el();
            if (!e) return;
            const phase = e.getAttribute("data-phase") ?? "";
            const last = (e as unknown as { __qaLastPhase?: string }).__qaLastPhase ?? "";
            if (phase === "done" && last !== "done") w.__qaSyncDone = (w.__qaSyncDone ?? 0) + 1;
            (e as unknown as { __qaLastPhase?: string }).__qaLastPhase = phase;
        });
        obs.observe(target, { attributes: true, attributeFilter: ["data-phase"] });
        w.__qaSyncObs = obs;
    });
}

async function settleSync(page: Page, choice: "upload" | "download", timeoutMs = 90_000): Promise<void> {
    const status = page.getByTestId("main-window").getByTestId("sync-status");
    const deadline = Date.now() + timeoutMs;
    let chosen = false;
    while (Date.now() < deadline) {
        if (await page.getByTestId("dialog-sync-full").count()) {
            if (!chosen) {
                const button = page.getByTestId(choice === "upload" ? "sync-full-upload" : "sync-full-download");
                await expect(button).toBeEnabled({ timeout: 10_000 });
                await button.click();
                chosen = true;
            }
            await page.waitForTimeout(120);
            continue;
        }
        if (await page.getByTestId("dialog-sync-confirm").count()) {
            if (!chosen) {
                await page.getByTestId("sync-full-confirm-yes").click();
                chosen = true;
            }
            await page.waitForTimeout(120);
            continue;
        }
        const snap = await status.evaluate((el) => ({
            phase: el.getAttribute("data-phase"),
            text: el.textContent ?? "",
            mediaSyncing: el.getAttribute("data-media-syncing"),
            done: (window as unknown as { __qaSyncDone?: number }).__qaSyncDone ?? 0,
        }));
        if (snap.phase === "error") throw new Error("sync error: " + snap.text);
        if (snap.done > 0 && snap.phase === "done" && /同步完成/.test(snap.text) && snap.mediaSyncing === null) return;
        await page.waitForTimeout(100);
    }
    throw new Error(
        "sync did not settle: phase=" + (await status.getAttribute("data-phase").catch(() => "?")) + " text=" + (await status.innerText().catch(() => "?")),
    );
}

async function runSync(page: Page, trigger: () => Promise<void>, choice: "upload" | "download", timeoutMs = 90_000): Promise<void> {
    await armSyncDoneCounter(page);
    await trigger();
    await settleSync(page, choice, timeoutMs);
}

async function openSync(page: Page): Promise<void> {
    await page.getByTestId("toolbar-sync").click();
    await expect(page.getByTestId("dialog-sync")).toBeVisible({ timeout: 20_000 });
}

interface Client { context: BrowserContext; page: Page; tracker: ErrorTracker }

async function openClient(context: BrowserContext, path = "/"): Promise<Client> {
    const page = await context.newPage();
    const tracker = trackErrors(page);
    await bootApp(page, path);
    return { context, page, tracker };
}

test.describe("merged server: static dist + same-origin /t/ relay", () => {
    test.beforeAll(async () => {
        const root = process.cwd();
        baseDir = mkdtempSync(join(tmpdir(), "qa-merged-e2e-"));
        const fixtureDir = join(root, "server", "test-fixtures", "upstream-sync-server");
        const fixtureBin = join(fixtureDir, "bin", "test-upstream-sync-server");
        if (!existsSync(fixtureBin)) throw new Error("fixture binary missing: " + fixtureBin);
        if (!existsSync(join(root, "dist", "index.html"))) throw new Error("dist/index.html missing; build first");
        if (await isReachable(`${MERGED_URL}health`)) throw new Error(`Port ${MERGED_PORT} already serving; refusing to reuse it`);
        if (await isReachable(`${FIXTURE_URL}health`)) throw new Error(`Port ${FIXTURE_PORT} already serving; refusing to reuse it`);

        fixtureProc = spawn(fixtureBin, [], {
            cwd: fixtureDir,
            env: { ...process.env, TEST_USER1: "test:test", TEST_BASE: baseDir, TEST_PORT: String(FIXTURE_PORT) },
            stdio: "ignore",
        });
        appProc = spawn(process.execPath, [join(root, "server", "app.mjs")], {
            cwd: root,
            env: {
                ...process.env,
                HOST: "127.0.0.1",
                PORT: String(MERGED_PORT),
                APP_DIST_DIR: join(root, "dist"),
            },
            stdio: "ignore",
        });
        await waitForHttp(`${FIXTURE_URL}health`);
        await waitForHttp(`${MERGED_URL}health`);
        if (fixtureProc.exitCode !== null) throw new Error(`fixture exited early with code ${fixtureProc.exitCode}`);
        if (appProc.exitCode !== null) throw new Error(`merged app server exited early with code ${appProc.exitCode}`);
    });

    test.afterAll(async () => {
        await stopProcess(appProc);
        await stopProcess(fixtureProc);
        appProc = null;
        fixtureProc = null;
        if (baseDir) {
            try {
                rmSync(baseDir, { recursive: true, force: true });
            } catch {
                /* ignore */
            }
        }
    });

    test("serves /health, SPA deep-link fallbacks and same-origin /t/ forwarding to the fixture", async ({ request }) => {
        // Relay health endpoint (same-origin).
        const health = await request.get(`${MERGED_URL}health`);
        expect(health.status()).toBe(200);
        expect(health.headers()["content-type"]).toContain("application/json");
        const healthJson = await health.json();
        expect(healthJson.status).toBe("ok");
        expect(healthJson.service).toBe("anki-sync-relay");

        // SPA fallback: every screen route returns the same index.html as "/".
        const rootRes = await request.get(MERGED_URL);
        expect(rootRes.status()).toBe(200);
        const rootHtml = await rootRes.text();
        expect(rootHtml).toContain('<div id="root">');
        for (const route of ["/add", "/browse", "/stats", "/deck-options?deck=1"]) {
            const res = await request.get(MERGED_URL.replace(/\/$/, "") + route);
            expect(res.status(), `deep link ${route}`).toBe(200);
            expect(res.headers()["content-type"]).toContain("text/html");
            expect(await res.text(), `SPA fallback for ${route}`).toBe(rootHtml);
        }

        // Missing static assets stay 404 (no HTML fallback for asset paths).
        const missing = await request.get(`${MERGED_URL}assets/__qa_missing__.js`);
        expect(missing.status()).toBe(404);

        // Same-origin /t/<base64url(target)>/... is forwarded to the upstream fixture.
        const token = Buffer.from(FIXTURE_TARGET, "utf8").toString("base64url");
        const upstreamHealth = await request.get(`${MERGED_URL}t/${token}/health`, {
            headers: { origin: "http://localhost:5173" },
        });
        expect(upstreamHealth.status()).toBe(200);
        // The fixture's /health has an empty body (official route); the relay adds CORS headers.
        expect(upstreamHealth.headers()["access-control-allow-origin"]).toBeTruthy();
    });

    test("browser boots from a merged-server deep link and syncs between two contexts through same-origin /t/", async ({ browser }) => {
        test.setTimeout(180_000);
        const ctxA = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState(new URL(MERGED_URL).origin) });
        const ctxB = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState(new URL(MERGED_URL).origin) });
        const a = await openClient(ctxA, "/add?windows=inapp");
        const b = await openClient(ctxB, "/?windows=inapp");
        try {
            // Deep link /add boots directly into the Add screen (real core served by the merged server).
            await expect(a.page.getByTestId("window-add")).toBeVisible({ timeout: 30_000 });
            await expect(a.page.getByTestId("screen-layer")).toBeVisible();
            await expect(a.page.getByTestId("main-window")).toHaveCount(0);
            await a.page.getByTestId("screen-back").click();
            await expect(a.page.getByTestId("window-add")).toHaveCount(0, { timeout: 15_000 });
            await expect(a.page.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
            await expect(a.page.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });

            // A adds a card, then logs in through the merged server (relay = merged origin, target = fixture).
            await addNote(a.page, "合并服务卡片", "答案");
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
            await openSync(a.page);
            await fillLoginForm(a.page, "test", "test");
            // Login succeeds -> the dialog closes and the sync runs in the background through same-origin /t/.
            await runSync(a.page, async () => { await a.page.getByTestId("sync-login").click(); }, "upload");
            await expect(a.page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 20_000 });
            const stored = await a.page.evaluate((key) => localStorage.getItem(key), ACCOUNT_KEY);
            expect(stored).toBeTruthy();
            const parsed = JSON.parse(String(stored));
            expect(parsed.username).toBe("test");
            expect(parsed.relayUrl).toBe(MERGED_URL);
            expect(parsed.targetUrl).toBe(FIXTURE_URL);

            // B (fresh browser context) downloads the same card through the merged server.
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("0");
            await openSync(b.page);
            await fillLoginForm(b.page, "test", "test");
            await runSync(b.page, async () => { await b.page.getByTestId("sync-login").click(); }, "download");
            await expect(b.page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 20_000 });
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 30_000 });

            a.tracker.expectClean();
            b.tracker.expectClean();
        } finally {
            await ctxA.close();
            await ctxB.close();
        }
    });

    test("login preflight: an unreachable sync target shows the relay-unreachable error, keeps the login dialog and stores no account", async ({ browser }) => {
        test.setTimeout(120_000);
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState(new URL(MERGED_URL).origin) });
        const page = await ctx.newPage();
        const tracker = trackErrors(page);
        try {
            await bootApp(page, "/?windows=inapp");
            await page.getByTestId("toolbar-sync").click();
            await expect(page.getByTestId("dialog-sync")).toBeVisible({ timeout: 20_000 });
            await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
            await page.getByTestId("sync-servers-open").click();
            await expect(page.getByTestId("sync-servers-view")).toBeVisible({ timeout: 15_000 });
            await page.getByTestId("sync-relay-url").fill(MERGED_URL);
            await page.getByTestId("sync-target-url").fill("http://127.0.0.1:1/");
            await page.getByTestId("sync-servers-back").click();
            await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
            await page.getByTestId("sync-username").fill("test");
            await page.getByTestId("sync-password").fill("test");
            await page.getByTestId("sync-login").click();
            const error = page.getByTestId("sync-error");
            await expect(error).toBeVisible({ timeout: 30_000 });
            await expect(error).toContainText("转发服务器无法访问同步服务器");
            await expect(error).not.toContainText("用户名或密码错误");
            // Still on the login form; no account was stored (the preflight fails before SyncLogin).
            await expect(page.getByTestId("sync-login-view")).toBeVisible();
            expect(await page.evaluate(() => localStorage.getItem("ankiweb-ng.sync.default"))).toBeNull();
            await page.keyboard.press("Escape");
            await expect(page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 10_000 });
            // The failed /health preflight logs a browser network-resource error (expected); anything else is a bug.
            expect(tracker.unexpected().filter((line) => !/Failed to load resource/.test(line))).toEqual([]);
        } finally {
            await ctx.close();
        }
    });
});
