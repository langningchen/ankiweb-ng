// Vite plugin: auto-wrap translatable UI strings with __t(...) at transform time.
// Uses the TypeScript parser (see scripts/i18n-ast.mjs); no Babel dependency.
import { isExcludedFromI18n, transformI18n } from "./i18n-ast.mjs";

/**
 * @param {{ root?: string }} [options]
 * @returns {import("vite").Plugin}
 */
export function i18nPlugin(options = {}) {
    const includeFeatures = options.includeFeatures !== false;
    return {
        name: "anki-i18n",
        enforce: "pre",
        transform(code, id) {
            const cleanId = id.split("?")[0];
            if (!cleanId.startsWith("/") || !cleanId.includes("/src/")) return null;
            if (cleanId.includes("/node_modules/")) return null;
            if (!includeFeatures && cleanId.includes("/src/features/")) return null;
            if (isExcludedFromI18n(cleanId)) return null;
            try {
                const result = transformI18n(code, cleanId, { fn: "__t", moduleName: "@/i18n/runtime" });
                if (!result) return null;
                return { code: result.code, map: null };
            } catch (err) {
                this.warn(`[anki-i18n] failed to process ${cleanId}: ${err && err.message ? err.message : err}`);
                return null;
            }
        },
    };
}

export default i18nPlugin;
