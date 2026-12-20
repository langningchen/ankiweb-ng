import { expect, test } from "@playwright/test";
import { trackErrors, waitForCore } from "./helpers";

/**
 * Cold start against the real wasm Anki core (not ?mock):
 * boot splash -> main window -> deck browser with 系统默认 -> studied-today
 * text produced by the real core (0 cards).
 */
test("cold start: loading splash -> main window, real core, 0 studied today, no errors", async ({ page }) => {
    const tracker = trackErrors(page);

    // Record the order of the boot splash and the main window mount. The wasm
    // file is large enough that the splash is normally visible, but recording
    // it via MutationObserver keeps the assertion deterministic on fast machines.
    await page.addInitScript(() => {
        const w = window as unknown as { __bootLog?: string[] };
        w.__bootLog = [];
        const record = () => {
            if (!document.body) return;
            const text = document.body.textContent || "";
            if (text.includes("正在加载 Anki 核心") && !w.__bootLog!.includes("splash")) w.__bootLog!.push("splash");
            if (document.querySelector('[data-testid="main-window"]') && !w.__bootLog!.includes("main")) w.__bootLog!.push("main");
        };
        new MutationObserver(record).observe(document, { childList: true, subtree: true, characterData: true });
        document.addEventListener("DOMContentLoaded", record);
        record();
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("deck-table")).toContainText("系统默认", { timeout: 30_000 });
    await expect(page.getByTestId("deck-browser")).not.toContainText("正在加载…");

    // Splash came before the main window.
    const bootLog = await page.evaluate(() => (window as unknown as { __bootLog: string[] }).__bootLog);
    expect(bootLog).toContain("splash");
    expect(bootLog).toContain("main");
    expect(bootLog.indexOf("splash")).toBeLessThan(bootLog.indexOf("main"));

    // Real core state: default profile opened, idle, initialized.
    // Re-read the core state with a poll: a background RPC (e.g. a focus/refreshAll
    // triggered after boot) can briefly set busy=true right after waitForCore's idle
    // snapshot, so wait for busy to settle instead of asserting a bare re-read.
    await expect
        .poll(
            async () => {
                const state = await page.evaluate(() => (window as unknown as { __anki: { getState: () => unknown } }).__anki.getState());
                return state;
            },
            { timeout: 10_000 },
        )
        .toMatchObject({ initialized: true, profileId: "default", busy: false });

    // The fresh real collection has only the built-in deck with zero counts.
    await expect(page.getByTestId("deck-row-1")).toBeVisible();
    await expect(page.getByTestId("deck-count-new-1")).toHaveText("0");
    await expect(page.getByTestId("deck-count-learn-1")).toHaveText("0");
    await expect(page.getByTestId("deck-count-review-1")).toHaveText("0");
    await expect(page.getByTestId("deck-table")).toContainText("系统默认");

    // Studied-today sentence comes from the real core, not the mock ("27 张卡片").
    const studiedToday = page.getByTestId("studied-today");
    await expect(studiedToday).toContainText("今天在", { timeout: 30_000 });
    await expect(studiedToday).toContainText("学习了 0 张卡片");
    await expect(studiedToday).not.toContainText("27");
    const coreToday = await page.evaluate(async () => {
        const anki = (window as unknown as { __anki: { rpc: (s: string, m: string, r: unknown) => Promise<{ val?: string }> } }).__anki;
        const res = await anki.rpc("SchedulerService", "StudiedToday", {});
        return String(res?.val ?? "");
    });
    // The core wraps numbers in Unicode bidi isolates; the UI strips them.
    const coreTodayText = coreToday.replace(/[\u2066\u2067\u2068\u2069]/g, "").trim();
    expect(coreTodayText).toContain("学习了 0 张卡片");
    await expect(studiedToday).toHaveText(coreTodayText);

    tracker.expectClean();
});
