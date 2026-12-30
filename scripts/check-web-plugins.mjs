#!/usr/bin/env node
/**
 * Static + import checks for the unofficial browser plugins under public/plugins/.
 * Run: node scripts/check-web-plugins.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = join(ROOT, "public", "plugins");
const MAX_BYTES = 512 * 1024;
const BANNED = /python|pyqt|qtwebengine|ankiaddon|\baqt\b/i;

const expected = [
  "auto-sync.js",
  "enhance-main-window.js",
  "fsrs-helper.js",
  "hide-mouse-cursor.js",
  "progress-bar.js",
  "review-heatmap.js",
  "swiftanki.js",
  "toggle-front-back.js",
];

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
}

const present = existsSync(PLUGIN_DIR) ? readdirSync(PLUGIN_DIR).filter((f) => f.endsWith(".js")) : [];
check("plugin directory exists", existsSync(PLUGIN_DIR), PLUGIN_DIR);
for (const file of expected) {
  const full = join(PLUGIN_DIR, file);
  if (!existsSync(full)) {
    check(file, false, "missing");
    continue;
  }
  const code = readFileSync(full, "utf8");
  const bytes = Buffer.byteLength(code, "utf8");
  check(`${file}: size <= 512KB`, bytes > 0 && bytes <= MAX_BYTES, `${bytes} bytes`);
  const banned = code.match(BANNED);
  check(`${file}: no desktop-plugin markers`, !banned, banned ? `found "${banned[0]}"` : "");
  check(`${file}: no import/require (single-file module)`, !/^\s*import\s/m.test(code) && !/\brequire\s*\(/.test(code));
  check(`${file}: declares manifest + setup`, /export\s+const\s+manifest\s*=/.test(code) && /export\s+default\s+(async\s+)?function\s+setup|export\s+(async\s+)?function\s+setup/.test(code));
  check(
    `${file}: contains unofficial disclaimer`,
    /unofficial/i.test(code) && /(not affiliated|unaffiliated)/i.test(code),
  );
  check(`${file}: English-first (no CJK characters)`, !/[\u4e00-\u9fff]/.test(code));
  try {
    const url = "data:text/javascript;charset=utf-8," + encodeURIComponent(code);
    const mod = await import(url);
    const m = mod.manifest;
    check(`${file}: manifest fields`, !!m && typeof m === "object" && ["name", "version", "author", "description"].every((k) => typeof m[k] === "string" && m[k].length > 0), m ? `${m.name} / ${m.version}` : "");
    const manifestText = String(m?.author ?? "") + String(m?.description ?? "");
    check(`${file}: manifest marks unofficial`, !!m && /unofficial/i.test(manifestText) && /(not affiliated|unaffiliated)/i.test(manifestText));
    check(`${file}: manifest name is English-first`, !!m && !/[\u4e00-\u9fff]/.test(String(m.name ?? "")));
    const setup = mod.default ?? mod.setup;
    check(`${file}: setup is function`, typeof setup === "function");
  } catch (err) {
    check(`${file}: module imports cleanly`, false, String(err && err.message ? err.message : err));
  }
}
for (const file of present) {
  if (!expected.includes(file)) console.log(`INFO extra plugin file: ${file}`);
}
console.log(failed === 0 ? "\nAll web-plugin checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
