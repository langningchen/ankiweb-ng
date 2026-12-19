import { chromium } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const outDir = process.env.OUT_DIR ?? "e2e/screenshots";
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

const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });

const target = process.argv[2] ?? "main";
const url = process.argv[3] ?? `${base}/?mock`;
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(500);
await page.screenshot({ path: join(outDir, target + ".png") });
console.log("saved", join(outDir, target + ".png"), "errors:", errors.length ? errors : "none");
await browser.close();
