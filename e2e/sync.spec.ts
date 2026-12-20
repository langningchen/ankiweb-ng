import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addNote, openMenuItem, trackErrors, waitForCore, zhStorageState, type ErrorTracker } from "./helpers";

/**
 * Real sync end-to-end: browser wasm core -> syncAction() (global flow) -> relay
 * (8092) -> upstream sync fixture (27712). Uses its own ports and a unique temp
 * data directory so the lead's relay/fixture on 8081/27701 are never touched.
 *
 * 26.11 flow: toolbar-sync while logged out opens the 250x203 login dialog; a
 * successful login closes it and starts the sync in the background. Full-sync
 * choices/confirmations are overlay dialogs (dialog-sync-full / dialog-sync-confirm),
 * progress and completion live in the main-window status indicator
 * ([data-testid="sync-status"][data-phase]). When logged in, toolbar-sync starts
 * the background sync directly (no dialog). Logout lives in Preferences → 同步.
 */
const RELAY_PORT = Number(process.env.E2E_RELAY_PORT || 8092);
const FIXTURE_PORT = Number(process.env.E2E_FIXTURE_PORT || 27712);
const RELAY_URL = `http://127.0.0.1:${RELAY_PORT}/`;
const TARGET_URL = `http://127.0.0.1:${FIXTURE_PORT}/`;
const ACCOUNT_KEY = "ankiweb-ng.sync.default";

let baseDir = "";
let relayProc: ChildProcess | null = null;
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

/** True when something already answers on the port (a stale/foreign service we must not reuse). */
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

async function waitForCoreIdle(page: Page, expectedProfile = "default"): Promise<void> {
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, expectedProfile);
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid^="deck-row-"]').first()).toBeVisible({ timeout: 30_000 });
}

function syncStatus(page: Page) {
    return page.getByTestId("main-window").getByTestId("sync-status");
}

/**
 * Install a MutationObserver on the main-window status indicator that counts
 * "done" transitions. The done message is NOT a reliable "new run finished"
 * signal: after a normal (incremental) sync the core reports required=NO_CHANGES,
 * and the indicator may already show a previous done message — counting phase
 * transitions avoids matching a stale "done".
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

/**
 * Wait for the background sync to finish. Handles the overlay full-sync choice
 * (dialog-sync-full) and the empty-collection confirmation (dialog-sync-confirm),
 * and waits for a NEW "done" transition (armed before the trigger) on the
 * main-window status indicator.
 */
async function settleSync(page: Page, choice: "upload" | "download", timeoutMs = 90_000): Promise<void> {
    const status = syncStatus(page);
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
        // Collection sync finishes first; media sync continues in the background
        // (toolbar spinner) and must settle before the next sync is triggered.
        if (snap.done > 0 && snap.phase === "done" && /同步完成/.test(snap.text) && snap.mediaSyncing === null) return;
        await page.waitForTimeout(100);
    }
    throw new Error(
        "sync did not settle: phase=" + (await status.getAttribute("data-phase").catch(() => "?")) + " text=" + (await status.innerText().catch(() => "?")),
    );
}

/** Arm the done-counter, trigger the sync, then wait for the new run to complete. */
async function runSync(page: Page, trigger: () => Promise<void>, choice: "upload" | "download", timeoutMs = 90_000): Promise<void> {
    await armSyncDoneCounter(page);
    await trigger();
    await settleSync(page, choice, timeoutMs);
}

/** Toolbar 同步 while logged out: opens the 250x203 login dialog. */
async function openSync(page: Page): Promise<void> {
    await page.getByTestId("toolbar-sync").click();
    await expect(page.getByTestId("dialog-sync")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
}

async function fillLoginForm(page: Page, username: string, password: string): Promise<void> {
    await expect(page.getByTestId("sync-username")).toBeVisible({ timeout: 20_000 });
    // Relay/target addresses live in the secondary “服务器…” view of the login dialog.
    await page.getByTestId("sync-servers-open").click();
    await expect(page.getByTestId("sync-servers-view")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("sync-relay-url").fill(RELAY_URL);
    await page.getByTestId("sync-target-url").fill(TARGET_URL);
    await page.getByTestId("sync-servers-back").click();
    await expect(page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("sync-username").fill(username);
    await page.getByTestId("sync-password").fill(password);
}

async function openPreferencesSyncTab(page: Page): Promise<void> {
    await openMenuItem(page, "menubar-tools", "menu-preferences");
    await expect(page.getByTestId("preferences-dialog")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: /同步/ }).click();
    await expect(page.getByTestId("preferences-tab-sync")).toBeVisible({ timeout: 20_000 });
}

interface SyncContext {
    context: BrowserContext;
    page: Page;
    tracker: ErrorTracker;
}

async function openSyncContext(context: BrowserContext): Promise<SyncContext> {
    const page = await context.newPage();
    const tracker = trackErrors(page);
    // In-page screens (?windows=inapp) so toolbar-add / toolbar-browse stay in the main window.
    await page.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
    await waitForCoreIdle(page);
    return { context, page, tracker };
}

test.describe("sync via relay and local upstream fixture", () => {
    test.beforeAll(async () => {
        const root = process.cwd();
        baseDir = mkdtempSync(join(tmpdir(), "qa-sync-e2e-"));
        const fixtureDir = join(root, "server", "test-fixtures", "upstream-sync-server");
        const fixtureBin = join(fixtureDir, "bin", "test-upstream-sync-server");
        if (!existsSync(fixtureBin)) throw new Error("fixture binary missing: " + fixtureBin);
        // Refuse to silently reuse a foreign/stale service on the test ports:
        // the assertions rely on a fresh fixture data directory owned by this run.
        if (await isReachable(`http://127.0.0.1:${RELAY_PORT}/health`)) {
            throw new Error(`Port ${RELAY_PORT} is already serving a relay; refusing to reuse it (set E2E_RELAY_PORT to a free port).`);
        }
        if (await isReachable(`http://127.0.0.1:${FIXTURE_PORT}/health`)) {
            throw new Error(`Port ${FIXTURE_PORT} is already serving an upstream fixture; refusing to reuse it (set E2E_FIXTURE_PORT to a free port).`);
        }

        fixtureProc = spawn(fixtureBin, [], {
            cwd: fixtureDir,
            env: {
                ...process.env,
                TEST_USER1: "test:test",
                TEST_BASE: baseDir,
                TEST_PORT: String(FIXTURE_PORT),
            },
            stdio: "ignore",
        });
        relayProc = spawn(process.execPath, [join(root, "server", "relay.mjs")], {
            cwd: root,
            env: {
                ...process.env,
                RELAY_PORT: String(RELAY_PORT),
                RELAY_HOST: "127.0.0.1",
                RELAY_ALLOWED_HOSTS: "127.0.0.1,localhost",
            },
            stdio: "ignore",
        });
        await waitForHttp(`http://127.0.0.1:${FIXTURE_PORT}/health`);
        await waitForHttp(`http://127.0.0.1:${RELAY_PORT}/health`);
        if (fixtureProc.exitCode !== null) throw new Error(`fixture exited early with code ${fixtureProc.exitCode}`);
        if (relayProc.exitCode !== null) throw new Error(`relay exited early with code ${relayProc.exitCode}`);
    });

    test.afterAll(async () => {
        await stopProcess(relayProc);
        await stopProcess(fixtureProc);
        relayProc = null;
        fixtureProc = null;
        if (baseDir) {
            try {
                rmSync(baseDir, { recursive: true, force: true });
            } catch {
                /* ignore */
            }
        }
    });

    test("wrong password, first full upload, second device download, incremental both ways, media sync and logout", async ({ browser }) => {
        test.setTimeout(240_000);
        const ctxA = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState() });
        const ctxB = await browser.newContext({ viewport: { width: 1280, height: 840 }, storageState: zhStorageState() });
        const a = await openSyncContext(ctxA);
        const b = await openSyncContext(ctxB);
        try {
            // ---- A: one card, then login (wrong password first) ----
            await addNote(a.page, "同步卡片一", "答案一");
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

            await openSync(a.page);
            await fillLoginForm(a.page, "test", "wrong-password");
            // Hold the login preflight so the login-phase UI can be inspected:
            // the login dialog is modal on its own and the centred sync progress
            // card must not appear behind it (no overlapping windows).
            let releaseLogin: (() => void) | null = null;
            let loginHeld = false;
            const loginHold = new Promise<void>((resolve) => {
                releaseLogin = resolve;
            });
            const loginRoute = "**/t/**/health";
            await a.page.route(loginRoute, async (route) => {
                if (!loginHeld) {
                    loginHeld = true;
                    await loginHold;
                }
                await route.continue();
            });
            await a.page.getByTestId("sync-login").click();
            await expect(syncStatus(a.page)).toHaveAttribute("data-phase", "login");
            await expect(a.page.getByTestId("dialog-sync")).toBeVisible();
            await expect(a.page.getByTestId("sync-status-layer")).not.toHaveClass(/is-blocking/);
            await expect(syncStatus(a.page)).toBeHidden();
            releaseLogin!();
            const syncError = a.page.getByTestId("sync-error");
            await expect(syncError).toBeVisible({ timeout: 30_000 });
            await expect(syncError).toContainText("用户名或密码错误");
            await a.page.unroute(loginRoute);
            // Still on the login form, and no account was stored.
            await expect(a.page.getByTestId("sync-username")).toBeVisible();
            await expect(a.page.getByTestId("sync-now")).toHaveCount(0);
            expect(await a.page.evaluate((key) => localStorage.getItem(key), ACCOUNT_KEY)).toBeNull();

            // Correct password: the login dialog closes and the sync runs in the background.
            // Local has data, remote is empty -> full upload (prompt handled in settleSync).
            await a.page.getByTestId("sync-password").fill("test");
            await runSync(a.page, async () => { await a.page.getByTestId("sync-login").click(); }, "upload");
            await expect(a.page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 20_000 });
            await expect(syncStatus(a.page)).toHaveAttribute("data-phase", "done");
            await expect(syncStatus(a.page)).toContainText(/同步完成/);
            // Successful sync hides immediately: no lingering centred completion notice.
            await expect(a.page.getByTestId("sync-status-layer")).not.toHaveClass(/is-notice|is-blocking/);
            await expect(syncStatus(a.page)).toBeHidden();
            const storedAccount = await a.page.evaluate((key) => localStorage.getItem(key), ACCOUNT_KEY);
            expect(storedAccount).toBeTruthy();
            const parsed = JSON.parse(String(storedAccount));
            expect(parsed.username).toBe("test");
            expect(parsed.targetUrl).toContain(`127.0.0.1:${FIXTURE_PORT}`);
            expect(parsed.relayUrl).toContain(`127.0.0.1:${RELAY_PORT}`);
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

            // The stored account is shown in Preferences → 同步.
            await openPreferencesSyncTab(a.page);
            await expect(a.page.getByTestId("pref-sync-username")).toHaveText("test", { timeout: 15_000 });
            await expect(a.page.getByTestId("pref-sync-relay")).toHaveText(RELAY_URL);
            await expect(a.page.getByTestId("pref-sync-target")).toHaveText(TARGET_URL);
            await a.page.getByTestId("preferences-close").click();
            await expect(a.page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

            // Logged in: toolbar 同步 runs in the background with NO dialog; nothing to change.
            // Hold the first /sync/ request so the centred, application-modal progress
            // can be inspected while the sync is in flight.
            let releaseHold: (() => void) | null = null;
            let held = false;
            const hold = new Promise<void>((resolve) => {
                releaseHold = resolve;
            });
            // The main-thread relay preflight health probe runs after the runtime
            // enters the syncing state; holding it keeps the modal on screen without
            // touching the core worker's own network requests.
            const syncRoute = "**/t/**/health";
            await a.page.route(syncRoute, async (route) => {
                if (!held) {
                    held = true;
                    await hold;
                }
                await route.continue();
            });
            await armSyncDoneCounter(a.page);
            await a.page.getByTestId("toolbar-sync").click();
            const modalStatus = syncStatus(a.page);
            await expect(modalStatus).toBeVisible({ timeout: 15_000 });
            await expect(a.page.getByTestId("sync-status-layer")).toHaveClass(/is-blocking/);
            await expect(a.page.getByTestId("sync-abort")).toBeVisible();
            await expect(a.page.getByTestId("sync-progress-bar")).toBeVisible();
            const statusBox = await modalStatus.boundingBox();
            const viewport = a.page.viewportSize();
            expect(statusBox).not.toBeNull();
            expect(viewport).not.toBeNull();
            expect(Math.abs(statusBox!.x + statusBox!.width / 2 - viewport!.width / 2)).toBeLessThan(4);
            expect(Math.abs(statusBox!.y + statusBox!.height / 2 - viewport!.height / 2)).toBeLessThan(4);
            // Main-window regions are inert and pointer/keyboard shortcuts are ignored.
            await expect(a.page.getByTestId("main-content")).toHaveAttribute("inert", "");
            await expect(a.page.getByTestId("top-toolbar")).toHaveAttribute("inert", "");
            await expect(a.page.getByTestId("app-menubar")).toHaveAttribute("inert", "");
            await a.page.keyboard.press("b");
            await a.page.waitForTimeout(150);
            const browseBox = await a.page.getByTestId("toolbar-browse").boundingBox();
            expect(browseBox).not.toBeNull();
            await a.page.mouse.click(browseBox!.x + browseBox!.width / 2, browseBox!.y + browseBox!.height / 2);
            await a.page.waitForTimeout(150);
            expect(new URL(a.page.url()).pathname).toBe("/");
            await expect(a.page.getByTestId("main-window")).toBeVisible();
            await expect(modalStatus).toBeVisible();
            releaseHold!();
            await settleSync(a.page, "upload");
            await a.page.unroute(syncRoute);
            await expect(a.page.getByTestId("dialog-sync")).toHaveCount(0);
            await expect(a.page.getByTestId("sync-full-prompt")).toHaveCount(0);

            // ---- A: add a normal note and a note with a real media file, then sync in the background ----
            await addNote(a.page, "同步卡片二", "答案二");
            const media = await a.page.evaluate(async () => {
                const anki = (window as unknown as { __anki: { rpc: (s: string, m: string, r: unknown) => Promise<Record<string, unknown>> } }).__anki;
                const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const added = await anki.rpc("MediaService", "AddMediaFile", { desiredName: "qa_sync.png", data: bytes });
                const name = typeof added?.val === "string" && added.val ? added.val : "qa_sync.png";
                const defaults = await anki.rpc("NotesService", "DefaultsForAdding", { homeDeckOfCurrentReviewCard: 0 });
                const note = await anki.rpc("NotesService", "NewNote", { ntid: defaults.notetypeId });
                note.fields = [`<img src="${name}">`, "媒体答案"];
                note.tags = ["qa-e2e"];
                await anki.rpc("NotesService", "AddNote", { note, deckId: defaults.deckId });
                return { name };
            });
            expect(media.name).toBe("qa_sync.png");
            // Refresh the store data after the RPC write (no page reload: reload would auto-sync on open).
            await a.page.evaluate(() => (window as unknown as { __ankiUi?: { refresh?: () => void } }).__ankiUi?.refresh?.());
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("3", { timeout: 20_000 });
            await runSync(a.page, async () => { await a.page.getByTestId("toolbar-sync").click(); }, "upload");

            // The media sync log is available from Preferences → 同步 → 媒体日志.
            await openPreferencesSyncTab(a.page);
            await a.page.getByTestId("pref-sync-media-log").click();
            const mediaLogDialog = a.page.getByTestId("dialog-sync-media-log");
            await expect(mediaLogDialog).toBeVisible({ timeout: 15_000 });
            const mediaLogText = await a.page.getByTestId("sync-media-log").innerText();
            expect(mediaLogText).toMatch(/媒体同步(开始|完成)/);
            expect(mediaLogText).toContain("已检查");
            await a.page.getByTestId("sync-media-log-close").click();
            await expect(mediaLogDialog).toHaveCount(0, { timeout: 10_000 });
            await a.page.getByTestId("preferences-close").click();
            await expect(a.page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

            // ---- B: fresh device logs in and downloads the collection + media ----
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("0");
            await openSync(b.page);
            await fillLoginForm(b.page, "test", "test");
            await runSync(b.page, async () => { await b.page.getByTestId("sync-login").click(); }, "download");
            await expect(b.page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 20_000 });
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("3", { timeout: 30_000 });
            const mediaExists = await b.page.evaluate(async () => {
                const anki = (window as unknown as { __anki: { fileExists: (p: string) => Promise<boolean> } }).__anki;
                return await anki.fileExists("/anki/profiles/default/collection.media/qa_sync.png");
            });
            expect(mediaExists, "media file synced to the second device").toBe(true);
            // The downloaded cards are visible in the browser (in-app screen).
            await b.page.getByTestId("toolbar-browse").click();
            await expect(b.page.getByTestId("window-browse")).toBeVisible({ timeout: 20_000 });
            await expect(b.page.locator('[data-testid^="browse-row-"]')).toHaveCount(3, { timeout: 30_000 });
            await b.page.getByTestId("screen-back").click();
            await expect(b.page.getByTestId("window-browse")).toHaveCount(0, { timeout: 10_000 });
            await expect(b.page.getByTestId("main-window")).toBeVisible({ timeout: 15_000 });

            // ---- Incremental B -> A ----
            await addNote(b.page, "B 端新增", "B 答案");
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("4", { timeout: 20_000 });
            await runSync(b.page, async () => { await b.page.getByTestId("toolbar-sync").click(); }, "upload");
            await expect(b.page.getByTestId("dialog-sync")).toHaveCount(0);

            await runSync(a.page, async () => { await a.page.getByTestId("toolbar-sync").click(); }, "download");
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("4", { timeout: 20_000 });

            // ---- Incremental A -> B ----
            await addNote(a.page, "A 端新增", "A 答案");
            await expect(a.page.getByTestId("deck-count-new-1")).toHaveText("5", { timeout: 20_000 });
            await runSync(a.page, async () => { await a.page.getByTestId("toolbar-sync").click(); }, "upload");

            await runSync(b.page, async () => { await b.page.getByTestId("toolbar-sync").click(); }, "download");
            await expect(b.page.getByTestId("deck-count-new-1")).toHaveText("5", { timeout: 20_000 });

            // ---- Logout via Preferences → 同步 clears the stored account ----
            await openPreferencesSyncTab(a.page);
            await expect(a.page.getByTestId("pref-sync-logout")).toBeEnabled({ timeout: 20_000 });
            await a.page.getByTestId("pref-sync-logout").click();
            await expect(a.page.getByTestId("pref-sync-login-open")).toBeVisible({ timeout: 15_000 });
            await expect(a.page.getByTestId("pref-sync-account")).toHaveCount(0);
            expect(await a.page.evaluate((key) => localStorage.getItem(key), ACCOUNT_KEY)).toBeNull();
            await a.page.getByTestId("preferences-close").click();
            await expect(a.page.getByTestId("preferences-dialog")).toHaveCount(0, { timeout: 20_000 });

            // toolbar 同步 now opens the login dialog again (250x203 “需要账号”, empty password).
            await a.page.getByTestId("toolbar-sync").click();
            await expect(a.page.getByTestId("dialog-sync")).toBeVisible({ timeout: 20_000 });
            await expect(a.page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
            await expect(a.page.getByTestId("dialog-sync")).toContainText("需要账号");
            await expect(a.page.getByTestId("sync-username")).toBeVisible();
            await expect(a.page.getByTestId("sync-password")).toHaveValue("");
            await expect(a.page.getByTestId("sync-login")).toContainText("确定");
            await expect(a.page.getByTestId("sync-now")).toHaveCount(0);
            // The 服务器… view stays reachable after logout.
            await a.page.getByTestId("sync-servers-open").click();
            await expect(a.page.getByTestId("sync-servers-view")).toBeVisible({ timeout: 15_000 });
            await expect(a.page.getByTestId("sync-relay-url")).toBeVisible();
            await expect(a.page.getByTestId("sync-target-url")).toBeVisible();
            await a.page.getByTestId("sync-servers-back").click();
            await expect(a.page.getByTestId("sync-login-view")).toBeVisible({ timeout: 15_000 });
            await a.page.keyboard.press("Escape");
            await expect(a.page.getByTestId("dialog-sync")).toHaveCount(0, { timeout: 10_000 });

            a.tracker.expectClean();
            b.tracker.expectClean();
        } finally {
            await ctxA.close();
            await ctxB.close();
        }
    });
});
