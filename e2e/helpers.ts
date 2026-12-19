import { expect, type Page } from "@playwright/test";

/** Origin used by the e2e preview server (E2E_PORT overrides it). */
export const E2E_ORIGIN = `http://127.0.0.1:${process.env.E2E_PORT || 4190}`;

/** Storage state that seeds the Chinese UI for legacy e2e assertions. */
export function zhStorageState(origin: string = E2E_ORIGIN) {
    return {
        cookies: [],
        origins: [{ origin, localStorage: [{ name: "ankiweb-ng.lang", value: "zh-CN" }] }],
    };
}

/** Console / page errors that are environment noise and not product defects. */
export const HARMLESS_ERROR_PATTERNS: RegExp[] = [
    // Missing favicon or other static asset probes from the browser.
    /favicon\.ico/i,
    /Failed to load resource: the server responded with a status of 404/i,
    // Sandboxed iframe script interception warning from embedded card HTML.
    /sandboxed/i,
];

export interface ErrorTracker {
    errors: string[];
    unexpected(): string[];
    expectClean(): void;
}

/** Record console errors and uncaught page errors for the lifetime of the page. */
export function trackErrors(page: Page): ErrorTracker {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
        if (msg.type() !== "error") return;
        const loc = msg.location();
        const where = loc?.url ? ` @ ${loc.url}` : "";
        errors.push(`console: ${msg.text()}${where}`);
    });
    const unexpected = () => errors.filter((e) => !HARMLESS_ERROR_PATTERNS.some((rx) => rx.test(e)));
    return {
        errors,
        unexpected,
        expectClean() {
            expect(unexpected(), `Unexpected console/page errors:\n${unexpected().join("\n")}`).toEqual([]);
        },
    };
}

interface AnkiState {
    initialized: boolean;
    profileId: string | null;
    busy: boolean;
}

/**
 * Wait until the real wasm Anki core has finished opening the profile and is idle.
 *
 * Uses a single polling snapshot for the idle gate + assertions: with the shared
 * core / cross-window refresh a background RPC (e.g. a focus-triggered
 * refreshAll) can start right after an idle read, so re-reading the state and
 * asserting busy===false separately is racy under heavy parallel load.
 */
export async function waitForCore(page: Page, expectedProfileId?: string): Promise<AnkiState> {
    let last: AnkiState | null = null;
    await expect
        .poll(
            async () => {
                last = (await page.evaluate(() => {
                    const anki = (window as unknown as { __anki?: { getState?: () => AnkiState } }).__anki;
                    return anki && typeof anki.getState === "function" ? anki.getState() : null;
                })) as AnkiState | null;
                if (!last) return "missing";
                if (last.initialized !== true) return "uninitialized";
                if (last.profileId == null) return "no-profile";
                if (last.busy !== false) return "busy";
                if (expectedProfileId && last.profileId !== expectedProfileId) return "profile:" + last.profileId;
                return "ok";
            },
            { timeout: 45_000, intervals: [100, 150, 250, 500] },
        )
        .toBe("ok");
    const state = last as AnkiState;
    expect(state.initialized).toBe(true);
    expect(state.busy).toBe(false);
    expect(state.profileId).not.toBeNull();
    if (expectedProfileId) expect(state.profileId).toBe(expectedProfileId);
    return state;
}

/**
 * Open the app (real core) and wait for the deck browser backed by the real collection.
 *
 * Default URL keeps the legacy in-page screen model (?windows=inapp): toolbar/menu
 * clicks open the add/browse/stats/deck-options screens inside the same page.
 * Browser-window (popup) behaviour is covered explicitly by windows-popup.spec.ts.
 */
export async function gotoApp(page: Page, path = "/?windows=inapp", expectDeck = true): Promise<void> {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    if (expectDeck) {
        await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId("deck-table")).toContainText("系统默认", { timeout: 30_000 });
    }
}

/** Reload the page and wait for the real core + deck browser again. */
export async function reloadApp(page: Page): Promise<void> {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("main-window")).toBeVisible({ timeout: 45_000 });
    await waitForCore(page, "default");
    await expect(page.getByTestId("deck-browser")).toBeVisible({ timeout: 30_000 });
    // The default deck may legitimately be hidden by the core when it is empty
    // and other decks exist, so only require that the deck table has rows.
    await expect(page.locator('[data-testid^="deck-row-"]').first()).toBeVisible({ timeout: 30_000 });
}

/** Type into a contenteditable/input field after focusing it. */
export async function typeInto(page: Page, testId: string, text: string): Promise<void> {
    const field = page.getByTestId(testId);
    await expect(field).toBeVisible({ timeout: 20_000 });
    await field.click();
    await page.keyboard.type(text);
}

/** Add a basic Q&A note through the 添加 window and close it. */
export async function addNote(page: Page, front: string, back: string): Promise<void> {
    await page.getByTestId("toolbar-add").click();
    await expect(page.getByTestId("add-field-0")).toBeVisible({ timeout: 30_000 });
    await typeInto(page, "add-field-0", front);
    await typeInto(page, "add-field-1", back);
    await page.getByTestId("add-submit").click();
    await expect(page.getByTestId("add-status")).toContainText("已添加 1 条笔记", { timeout: 20_000 });
    await page.getByTestId("add-close").click();
    await expect(page.getByTestId("add-window")).toHaveCount(0, { timeout: 10_000 });
}

/** Open the 系统默认 deck overview and start reviewing. */
export async function startReviewOfDefaultDeck(page: Page): Promise<void> {
    await page.getByTestId("deck-link-1").click();
    await expect(page.getByTestId("overview-view")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("overview-study").click();
    await expect(page.getByTestId("reviewer")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("reviewer")).toHaveAttribute("data-phase", "question", { timeout: 20_000 });
}

/** Open a top-level menu item by test id. */
export async function openMenuItem(page: Page, menuTestId: string, itemTestId: string): Promise<void> {
    await page.getByTestId(menuTestId).click();
    await expect(page.getByTestId(itemTestId)).toBeVisible({ timeout: 10_000 });
    await page.getByTestId(itemTestId).click();
}

/** Open the deck gear context menu and choose one of its entries. */
export async function openDeckMenu(page: Page, deckId: number | string, itemTestId: string): Promise<void> {
    // The gear button is hidden (visibility: hidden) until the row is hovered or current.
    await page.getByTestId(`deck-row-${deckId}`).hover();
    await page.getByTestId(`deck-gear-${deckId}`).click();
    await expect(page.getByTestId("deck-context-menu")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId(itemTestId).click();
}
