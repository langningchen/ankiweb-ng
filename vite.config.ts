import { fileURLToPath, URL } from "node:url";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { i18nPlugin } from "./scripts/i18n-vite-plugin.mjs";

// Cache-bust only when the wasm core changes, so a page rebuild without a
// core change keeps the cached 35 MB wasm instead of re-downloading it.
const wasmPath = fileURLToPath(new URL("./public/anki_core.wasm", import.meta.url));
const ankiWasmBuildId = existsSync(wasmPath)
    ? createHash("sha256").update(readFileSync(wasmPath)).digest("hex").slice(0, 12)
    : "dev";

/**
 * Vite's worker detection only recognises an inline
 * `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })`
 * expression. The Anki client (src/core/client.ts) first stores the URL in a
 * local variable, so Vite treats anki.worker.ts as a plain asset and emits the
 * raw TypeScript file in production builds — the module worker then fails to
 * load. Rewrite that single expression to a `?worker&url` import so the
 * worker is bundled as JavaScript (and served correctly by the dev server).
 */
function ankiWorkerUrlPlugin(): Plugin {
    return {
        name: "anki-worker-url",
        enforce: "pre",
        transform(code, id) {
            const cleanId = id.split("?")[0];
            if (!cleanId.endsWith("/src/core/client.ts")) return null;
            const needle = "new URL('../workers/anki.worker.ts', import.meta.url)";
            if (!code.includes(needle) || code.includes("__ankiWorkerUrl")) return null;
            return {
                code: `import __ankiWorkerUrl from '../workers/anki.worker.ts?worker&url';\n` + code.replace(needle, "__ankiWorkerUrl"),
                map: null,
            };
        },
    };
}

// https://vite.dev/config/
export default defineConfig({
    plugins: [ankiWorkerUrlPlugin(), i18nPlugin(), react()],
    // Build-time id used only to cache-bust the 35 MB wasm fetch from the page
    // (the worker bundle itself is unaffected, keeping the SharedWorker identity stable).
    define: { __ANKI_BUILD_ID__: JSON.stringify(ankiWasmBuildId) },
    resolve: {
        alias: {
            "@": fileURLToPath(new URL("./src", import.meta.url)),
        },
    },
    server: {
        port: 5173,
        strictPort: false,
        // 开发时同源转发：浏览器请求 /t/<token>/...（以及 /relay/t/...、/health）由 Vite 代理到
        // 独立 relay（pnpm relay，默认 127.0.0.1:8081），这样 dev 下默认同源 relay 端点也可用。
        proxy: {
            "^/t/": { target: "http://127.0.0.1:8081" },
            "^/relay/t/": { target: "http://127.0.0.1:8081" },
            "^/health$": { target: "http://127.0.0.1:8081" },
        },
    },
    preview: {
        port: 4173,
    },
    worker: {
        format: "es",
    },
    build: {
        target: "es2022",
        sourcemap: false,
        chunkSizeWarningLimit: 2000,
    },
});
