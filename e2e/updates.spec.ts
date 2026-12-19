import { expect, test } from "@playwright/test";
import { gotoApp, openMenuItem, trackErrors } from "./helpers";

const API_URL = "https://api.github.com/repos/ankitects/anki/releases/latest";
const RELEASES_GLOB = "https://github.com/ankitects/anki/releases/**";

const CORS = {
    "access-control-allow-origin": "*",
    "content-type": "application/json",
};

function releaseJson(version: string) {
    return JSON.stringify({
        tag_name: `v${version}`,
        name: `Anki ${version}`,
        html_url: `https://github.com/ankitects/anki/releases/tag/${version}`,
        published_at: "2026-12-01T08:00:00Z",
    });
}

test.describe("check updates (mocked GitHub API) and shared decks", () => {
    test("newer release, up-to-date, HTTP error + retry, network failure and rate limit", async ({ page, context }) => {
        const tracker = trackErrors(page);
        let mode: "newer" | "latest" | "error500" | "abort" | "ratelimit" = "newer";
        await context.route(API_URL, async (route) => {
            if (mode === "newer") {
                await route.fulfill({ status: 200, headers: CORS, body: releaseJson("26.12") });
            } else if (mode === "latest") {
                await route.fulfill({ status: 200, headers: CORS, body: releaseJson("26.11") });
            } else if (mode === "error500") {
                await route.fulfill({ status: 500, headers: CORS, body: "{}" });
            } else if (mode === "ratelimit") {
                await route.fulfill({
                    status: 403,
                    headers: {
                        ...CORS,
                        // Real GitHub sends expose-headers so the browser fetch can read these.
                        "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-reset",
                        "x-ratelimit-remaining": "0",
                        "x-ratelimit-reset": "1797500000",
                    },
                    body: "{}",
                });
            } else {
                await route.abort("failed");
            }
        });
        // Release pages opened in a new tab are fulfilled locally (no real network).
        await context.route(RELEASES_GLOB, (route) =>
            route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>Anki Releases (mocked)</body></html>" }),
        );

        await gotoApp(page);

        // 1) Newer release available.
        await openMenuItem(page, "menubar-tools", "menu-check-updates");
        await expect(page.getByTestId("dialog-check-updates")).toBeVisible({ timeout: 15_000 });
        const result = page.getByTestId("check-updates-result");
        await expect(result).toBeVisible({ timeout: 20_000 });
        await expect(result).toHaveAttribute("data-state", "available");
        await expect(result).toHaveAttribute("data-version", "26.12");
        await expect(page.getByTestId("check-updates-headline")).toContainText("26.12");
        await expect(page.getByTestId("check-updates-current")).toHaveText("26.11");
        await expect(page.getByTestId("check-updates-latest")).toHaveText("26.12");
        await expect(page.getByTestId("check-updates-url")).toContainText("releases/tag/26.12");
        await expect(page.getByTestId("check-updates-error")).toHaveCount(0);

        // "打开发布页面" opens the release URL in a new tab.
        const popupPromise = context.waitForEvent("page");
        await page.getByTestId("check-updates-open").click();
        const popup = await popupPromise;
        await popup.waitForLoadState("domcontentloaded");
        expect(popup.url()).toContain("github.com/ankitects/anki/releases/tag/26.12");
        await popup.close();
        await page.getByTestId("check-updates-close").click();
        await expect(page.getByTestId("dialog-check-updates")).toHaveCount(0, { timeout: 10_000 });

        // 2) Already up to date.
        mode = "latest";
        await openMenuItem(page, "menubar-tools", "menu-check-updates");
        await expect(result).toBeVisible({ timeout: 20_000 });
        await expect(result).toHaveAttribute("data-state", "latest");
        await expect(page.getByTestId("check-updates-headline")).toContainText("最新版本");
        await expect(page.getByTestId("check-updates-latest")).toHaveText("26.11");
        await page.getByTestId("check-updates-close").click();
        await expect(page.getByTestId("dialog-check-updates")).toHaveCount(0, { timeout: 10_000 });

        // 3) HTTP 500 shows an explicit error with retry; retry succeeds after the API recovers.
        mode = "error500";
        await openMenuItem(page, "menubar-tools", "menu-check-updates");
        const error = page.getByTestId("check-updates-error");
        await expect(error).toBeVisible({ timeout: 20_000 });
        await expect(error).toContainText("检查更新失败（HTTP 500）");
        await expect(result).toHaveCount(0);
        const retry = page.getByTestId("check-updates-retry");
        await expect(retry).toBeVisible();
        mode = "newer";
        await retry.click();
        await expect(result).toBeVisible({ timeout: 20_000 });
        await expect(result).toHaveAttribute("data-state", "available");
        await expect(error).toHaveCount(0);
        await page.getByTestId("check-updates-close").click();
        await expect(page.getByTestId("dialog-check-updates")).toHaveCount(0, { timeout: 10_000 });

        // 4) Network failure (route aborted) shows a connection error.
        mode = "abort";
        await openMenuItem(page, "menubar-tools", "menu-check-updates");
        await expect(error).toBeVisible({ timeout: 20_000 });
        await expect(error).toContainText("无法连接 GitHub 发布接口");
        await expect(page.getByTestId("check-updates-retry")).toBeVisible();
        await page.getByTestId("check-updates-close").click();
        await expect(page.getByTestId("dialog-check-updates")).toHaveCount(0, { timeout: 10_000 });

        // 5) Rate limit (403 + x-ratelimit-remaining: 0) is reported explicitly.
        mode = "ratelimit";
        await openMenuItem(page, "menubar-tools", "menu-check-updates");
        await expect(error).toBeVisible({ timeout: 20_000 });
        await expect(error).toContainText("限流");
        await page.getByTestId("check-updates-close").click();
        await expect(page.getByTestId("dialog-check-updates")).toHaveCount(0, { timeout: 10_000 });

        // The browser logs "Failed to load resource" for the intentionally failed/500/403
        // mocked GitHub requests; those are the scenarios under test, not product errors.
        const unexpected = tracker
            .unexpected()
            .filter((line) => !/Failed to load resource.*api\.github\.com\/repos\/ankitects\/anki\/releases\/latest/.test(line));
        expect(unexpected, `Unexpected console/page errors:\n${unexpected.join("\n")}`).toEqual([]);
    });

    test("获取共享牌组 opens the AnkiWeb shared decks page in a new tab", async ({ page, context }) => {
        const tracker = trackErrors(page);
        await context.route("https://ankiweb.net/shared/decks", (route) =>
            route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>Shared Decks (mocked)</body></html>" }),
        );
        await gotoApp(page);
        const popupPromise = context.waitForEvent("page");
        await page.getByTestId("deck-get-shared").click();
        const popup = await popupPromise;
        await popup.waitForLoadState("domcontentloaded").catch(() => undefined);
        expect(popup.url()).toMatch(/^https:\/\/ankiweb\.net\/shared\/decks/);
        await popup.close();
        await expect(page.getByTestId("deck-browser")).toBeVisible();
        tracker.expectClean();
    });
});
