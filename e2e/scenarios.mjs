import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const outDir = process.env.OUT_DIR ?? "e2e/screenshots";
mkdirSync(outDir, { recursive: true });
const exe = (() => {
  const baseDir = join(process.env.HOME ?? "", ".cache/ms-playwright");
  if (!existsSync(baseDir)) return undefined;
  for (const d of readdirSync(baseDir)) {
    for (const candidate of [join(baseDir, d, "chrome-linux64/chrome"), join(baseDir, d, "chrome-linux/chrome")]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
})();

const only = process.argv[2];
const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
const errors = [];
const results = [];

async function scenario(name, fn, url = `${base}/?mock`) {
  if (only && only !== name) return;
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`[${name}] console: ${m.text()}`); });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="main-window"]');
  await page.waitForTimeout(250);
  await fn(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(outDir, name + ".png") });
  results.push(name);
  await page.close();
}

await scenario("main", async () => {});
await scenario("menu-file", async (page) => { await page.getByTestId("menubar-file").click(); });
await scenario("menu-tools", async (page) => { await page.getByTestId("menubar-tools").click(); });
await scenario("menu-view", async (page) => { await page.getByTestId("menubar-view").click(); });
await scenario("menu-help", async (page) => { await page.getByTestId("menubar-help").click(); });
await scenario("overview", async (page) => { await page.getByTestId("deck-link-12").click(); await page.waitForSelector('[data-testid="overview-screen"]'); });
await scenario("review", async (page) => { await page.getByTestId("deck-link-12").click(); await page.getByTestId("study-now").click(); await page.waitForSelector('[data-testid="review-screen"]'); });
await scenario("add-window", async (page) => { await page.getByTestId("toolbar-add").click(); await page.waitForSelector('[data-testid="window-add"]'); });
await scenario("browse-window", async (page) => { await page.getByTestId("toolbar-browse").click(); await page.waitForSelector('[data-testid="window-browse"]'); });
await scenario("stats-window", async (page) => { await page.getByTestId("toolbar-stats").click(); await page.waitForSelector('[data-testid="window-stats"]'); });
await scenario("create-deck", async (page) => { await page.getByTestId("deck-create").click(); await page.waitForSelector('[data-testid="dialog-create-deck"]'); });
await scenario("deck-context", async (page) => { await page.getByTestId("deck-gear-12").click(); await page.waitForSelector('[data-testid="deck-context-menu"]'); });
await scenario("deck-options", async (page) => { await page.getByTestId("deck-gear-12").click(); await page.getByTestId("deck-menu-options").click(); await page.waitForSelector('[data-testid="window-deckOptions"]'); });
await scenario("study-deck", async (page) => { await page.getByTestId("menubar-tools").click(); await page.getByTestId("menu-study-deck").click(); await page.waitForSelector('[data-testid="dialog-study-deck"]'); });
await scenario("preferences", async (page) => { await page.getByTestId("menubar-tools").click(); await page.getByTestId("menu-preferences").click(); await page.waitForSelector('[data-testid="dialog-preferences"]'); });
await scenario("sync", async (page) => { await page.getByTestId("toolbar-sync").click(); await page.waitForTimeout(1200); });
await scenario("about", async (page) => { await page.getByTestId("menubar-help").click(); await page.getByTestId("menu-about").click(); await page.waitForSelector('[data-testid="dialog-about"]'); });

console.log("captured:", results.join(", "));
console.log("errors:", errors.length ? errors : "none");
await browser.close();
