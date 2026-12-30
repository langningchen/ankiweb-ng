// Copies user-facing documentation files into public/ so they are served by
// the dev server and included in the production dist/ bundle (the plugin
// dialog links to /docs/PLUGINS.md).
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["docs/PLUGINS.md", "docs/WEB-PLUGINS.md", "docs/audit/reuse.md"];
for (const rel of files) {
  const dest = resolve(root, "public", rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(resolve(root, rel), dest);
}
console.log("[docs] copied", files.length, "files into public/");

