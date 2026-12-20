import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * The Chromium revision expected by this @playwright/test version may not be
 * installed. Prefer an explicit override (`CHROMIUM_PATH` /
 * `PLAYWRIGHT_CHROMIUM_EXECUTABLE`), otherwise reuse a Chromium already
 * present in the Playwright browser cache.
 */
function findChromiumExecutable(): string | undefined {
    if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
    const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache", "ms-playwright");
    if (!existsSync(cacheDir)) return undefined;
    const candidates: string[] = [];
    for (const dir of readdirSync(cacheDir).sort().reverse()) {
        for (const rel of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-win/chrome.exe"]) {
            const full = join(cacheDir, dir, rel);
            if (dir.startsWith("chromium-") && existsSync(full)) candidates.push(full);
        }
    }
    return candidates[0];
}

const chromiumExecutable = findChromiumExecutable();

/** Dedicated preview port so stale dev/preview servers on 4173 are never reused. */
const PORT = Number(process.env.E2E_PORT || 4190);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
    testDir: "./e2e",
    testMatch: /.*\.spec\.ts$/,
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: [["list"]],
    // Real wasm core (~35 MB): the first load and collection open can take several seconds.
    timeout: 90_000,
    expect: { timeout: 15_000 },
    use: {
        baseURL: BASE_URL,
        acceptDownloads: true,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        viewport: { width: 1280, height: 840 },
        // Most legacy e2e cases assert the Chinese UI; without a stored choice
        // the product follows the browser/system language with English fallback
        // (covered separately by the fresh-default i18n tests).
        storageState: {
            cookies: [],
            origins: [{ origin: BASE_URL, localStorage: [{ name: "ankiweb-ng.lang", value: "zh-CN" }] }],
        },
        launchOptions: {
            args: ["--no-sandbox"],
            ...(chromiumExecutable ? { executablePath: chromiumExecutable } : {}),
        },
    },
    projects: [
        {
            name: "chromium",
            use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 840 } },
        },
    ],
    webServer: {
        // Build first, then serve the production bundle on an isolated port.
        // `--bypass-lock` is required because Vite refuses to start a second
        // preview server for the same project when another one is running.
        command: `pnpm build && pnpm exec vite preview --port ${PORT} --strictPort --bypass-lock`,
        url: BASE_URL,
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: "pipe",
        stderr: "pipe",
    },
});
