import { expect, test } from "@playwright/test";
import { addNote, trackErrors, waitForCore } from "./helpers";

async function waitReady(page: import("@playwright/test").Page): Promise<void> {
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid^="deck-row-"]').first()).toBeVisible({ timeout: 30_000 });
}

/** Add one basic note through the real core RPC and refresh this page's store. */
async function addCardViaRpc(page: import("@playwright/test").Page, front: string, back: string): Promise<void> {
    await page.evaluate(async ({ front, back }) => {
        const anki = (window as unknown as { __anki: { rpc: (s: string, m: string, r: unknown) => Promise<Record<string, unknown>> } }).__anki;
        const defaults = await anki.rpc("NotesService", "DefaultsForAdding", { homeDeckOfCurrentReviewCard: 0 });
        const note = await anki.rpc("NotesService", "NewNote", { ntid: defaults.notetypeId });
        note.fields = [front, back];
        note.tags = ["qa-e2e"];
        await anki.rpc("NotesService", "AddNote", { note, deckId: defaults.deckId });
    }, { front, back });
    await page.evaluate(() => (window as unknown as { __ankiUi?: { refresh?: () => void } }).__ankiUi?.refresh?.());
}

test.describe("multi-tab profile sharing / lock", () => {
    test("fallback without SharedWorker: a second tab shows the lock screen, can take over (other tab releases), or keep using demo data", async ({ context }) => {
        test.setTimeout(120_000);
        // Force the dedicated-worker fallback: no SharedWorker -> the legacy per-tab profile lock applies.
        await context.addInitScript(() => {
            try {
                delete (window as unknown as { SharedWorker?: unknown }).SharedWorker;
            } catch {
                /* ignore */
            }
            try {
                (window as unknown as { SharedWorker?: unknown }).SharedWorker = undefined;
            } catch {
                /* ignore */
            }
        });
        // Tab 1 holds the real profile and has some data.
        const p1 = await context.newPage();
        const t1 = trackErrors(p1);
        await p1.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(p1);
        await addNote(p1, "多标签卡片", "多标签答案");
        await expect(p1.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Tab 2 (same profile) is blocked by the lock screen instead of opening the collection.
        const p2 = await context.newPage();
        const t2 = trackErrors(p2);
        await p2.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        const lock = p2.getByTestId("profile-lock-screen");
        await expect(lock).toBeVisible({ timeout: 30_000 });
        await expect(lock).toContainText("该账户已在其他标签页打开");
        await expect(p2.getByTestId("profile-lock-takeover")).toBeVisible();
        await expect(p2.getByTestId("profile-lock-demo")).toBeVisible();
        // The status line is empty until an action starts (so it has zero height); it must exist.
        await expect(p2.getByTestId("profile-lock-status")).toHaveCount(1);
        await expect(p2.getByTestId("main-window")).toHaveCount(0);
        await expect(p2.getByTestId("deck-browser")).toHaveCount(0);
        // The boot fallback logs the locked-profile error once; anything else would be a real error.
        const lockedLogs = t2.unexpected().filter((line) => line.includes("该账户已在其他标签页打开"));
        expect(lockedLogs.length).toBeGreaterThan(0);
        expect(t2.unexpected().filter((line) => !line.includes("该账户已在其他标签页打开"))).toEqual([]);

        // Take over: tab 2 gets the real collection; tab 1 releases (closes) the profile.
        await p2.getByTestId("profile-lock-takeover").click();
        await waitReady(p2);
        await expect(p2.getByTestId("profile-lock-screen")).toHaveCount(0);
        await expect(p2.getByTestId("deck-table")).toContainText("系统默认");
        await expect(p2.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        // Tab 1 no longer holds the profile.
        await expect.poll(async () => p1.evaluate(() => (window as unknown as { __anki?: { getState: () => { profileId: string | null } } }).__anki?.getState().profileId ?? null), { timeout: 15_000 }).toBeNull();
        // Tab 2 can work with the real core (add a card).
        await addNote(p2, "接管后卡片", "接管后答案");
        await expect(p2.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });
        expect(t2.unexpected().filter((line) => !line.includes("该账户已在其他标签页打开"))).toEqual([]);
        expect(t1.unexpected()).toEqual([]);
        await p1.close();
        // Tab 3 (while tab 2 still holds the profile): choosing the demo option renders the
        // mock demo data instead of the real collection.
        const p3 = await context.newPage();
        await p3.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await expect(p3.getByTestId("profile-lock-screen")).toBeVisible({ timeout: 30_000 });
        await p3.getByTestId("profile-lock-demo").click();
        await expect(p3.getByTestId("main-window")).toBeVisible({ timeout: 20_000 });
        await expect(p3.getByTestId("deck-browser")).toBeVisible({ timeout: 20_000 });
        // Demo data contains the mock-only nested decks, not the real "多标签卡片" collection.
        await expect(p3.getByTestId("deck-table")).toContainText("日语");
        await expect(p3.getByTestId("deck-table")).toContainText("JLPT N2");
        await p3.close();
        await p2.close();
    });

    test("default (SharedWorker): all same-origin pages share one core/profile without a lock screen; edits are visible across pages, a popup survives closing the main page, and data persists after all pages close", async ({ context }) => {
        test.setTimeout(180_000);
        // Page 1 (main window) keeps the default popup model so toolbar clicks open real browser windows.
        const p1 = await context.newPage();
        const t1 = trackErrors(p1);
        await p1.goto("/", { waitUntil: "domcontentloaded" });
        await waitReady(p1);
        await addCardViaRpc(p1, "共享卡片", "共享答案");
        await expect(p1.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });

        // Page 2 opens the same profile: no lock screen, same shared core, sees page 1's card.
        const p2 = await context.newPage();
        const t2 = trackErrors(p2);
        await p2.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(p2);
        await expect(p2.getByTestId("profile-lock-screen")).toHaveCount(0);
        await expect(p2.getByTestId("deck-count-new-1")).toHaveText("1", { timeout: 20_000 });
        expect(await p2.evaluate(() => (window as unknown as { __anki?: { getState: () => { profileId: string | null } } }).__anki?.getState().profileId)).toBe("default");

        // Page 2 adds a card; page 1 refreshes its counts when it regains focus
        // (headless bringToFront does not synthesize a window focus event, so dispatch it).
        await addNote(p2, "共享卡片二", "共享答案二");
        await expect(p2.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });
        await p1.bringToFront();
        await p1.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(p1.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 20_000 });

        // A real popup opened from page 1 shares the same profile and sees both cards.
        const [browsePopup] = await Promise.all([p1.waitForEvent("popup"), p1.getByTestId("toolbar-browse").click()]);
        const t3 = trackErrors(browsePopup);
        await browsePopup.waitForLoadState("domcontentloaded");
        await waitForCore(browsePopup, "default");
        await expect(browsePopup.getByTestId("window-browse")).toBeVisible({ timeout: 30_000 });
        await expect(browsePopup.getByTestId("profile-lock-screen")).toHaveCount(0);
        await expect(browsePopup.locator('[data-testid^="browse-row-"]')).toHaveCount(2, { timeout: 30_000 });

        // Close the main page: the popup keeps the shared core/profile alive and stays interactive.
        await p1.close();
        await browsePopup.getByTestId("browse-search").fill("共享卡片二");
        await browsePopup.getByTestId("browse-search").press("Enter");
        await expect(browsePopup.locator('[data-testid^="browse-row-"]')).toHaveCount(1, { timeout: 20_000 });
        await expect(browsePopup.locator('[data-testid^="browse-row-"]').first()).toContainText("共享卡片二");

        // Close every remaining page, then open a brand-new one: the collection persisted.
        await p2.close();
        await browsePopup.close();
        const p3 = await context.newPage();
        const t4 = trackErrors(p3);
        await p3.goto("/?windows=inapp", { waitUntil: "domcontentloaded" });
        await waitReady(p3);
        await expect(p3.getByTestId("profile-lock-screen")).toHaveCount(0);
        await expect(p3.getByTestId("deck-count-new-1")).toHaveText("2", { timeout: 30_000 });
        await p3.close();

        expect(t1.unexpected()).toEqual([]);
        expect(t2.unexpected()).toEqual([]);
        expect(t3.unexpected()).toEqual([]);
        expect(t4.unexpected()).toEqual([]);
    });
});
