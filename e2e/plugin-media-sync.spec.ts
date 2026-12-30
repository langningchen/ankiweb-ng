import { expect, test } from "@playwright/test";
import { gotoApp, openMenuItem, reloadApp, trackErrors } from "./helpers";

const MEDIA_PLUGINS = "_ankiweb_ng_plugins.json";
const MEDIA_SETTINGS = "_ankiweb_ng_settings.json";

async function readMediaFile(page: import("@playwright/test").Page, name: string): Promise<unknown | null> {
    return await page.evaluate(async (filename) => {
        const core = (window as unknown as { __anki?: { getState?: () => { profileId?: string | null }; readFile?: (p: string) => Promise<Uint8Array> } }).__anki;
        if (!core || typeof core.readFile !== "function") return null;
        const pid = core.getState?.()?.profileId;
        if (!pid) return null;
        try {
            const bytes = await core.readFile(`/anki/profiles/${pid}/collection.media/${filename}`);
            return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        } catch {
            return null;
        }
    }, name);
}

async function writeMediaFile(page: import("@playwright/test").Page, name: string, value: unknown): Promise<void> {
    await page.evaluate(
        async ({ filename, text }) => {
            const core = (window as unknown as { __anki?: { getState?: () => { profileId?: string | null }; writeFile?: (p: string, d: Uint8Array) => Promise<void> } }).__anki;
            if (!core || typeof core.writeFile !== "function") throw new Error("no core");
            const pid = core.getState?.()?.profileId;
            if (!pid) throw new Error("no profile");
            await core.writeFile(`/anki/profiles/${pid}/collection.media/${filename}`, new TextEncoder().encode(text));
        },
        { filename: name, text: JSON.stringify(value) },
    );
}

async function profileIdOf(page: import("@playwright/test").Page): Promise<string> {
    const pid = await page.evaluate(() => (window as unknown as { __anki?: { getState?: () => { profileId?: string | null } } }).__anki?.getState?.()?.profileId ?? null);
    if (!pid) throw new Error("no profile id");
    return pid;
}

async function mediaSyncDirty(page: import("@playwright/test").Page, pid: string): Promise<{ plugins: boolean; settings: boolean }> {
    return await page.evaluate((profileId) => {
        const read = (kind: string): boolean => {
            try {
                const raw = localStorage.getItem(`ankiweb-ng.mediaSync.${profileId}.${kind}`);
                if (!raw) return false;
                const parsed = JSON.parse(raw) as { dirty?: boolean };
                return parsed.dirty === true;
            } catch {
                return false;
            }
        };
        return { plugins: read("plugins"), settings: read("settings") };
    }, pid);
}

test.describe("media-synced plugin registry and settings", () => {
    test("plugin list and settings are mirrored to collection.media and applied from remote media files", async ({ page }) => {
        test.setTimeout(240_000);
        const tracker = trackErrors(page);
        await gotoApp(page);
        const origin = new URL(page.url()).origin;
        const pid = await profileIdOf(page);

        // 1) Install one plugin -> media plugins file is written with the local registry.
        await openMenuItem(page, "menubar-tools", "menu-addons");
        await expect(page.getByTestId("dialog-addons")).toBeVisible();
        await page.getByTestId("plugin-url-open").click();
        const urlDialog = page.getByTestId("dialog-plugin-url");
        await expect(urlDialog).toBeVisible();
        await urlDialog.getByTestId("plugin-url-input").fill(`${origin}/plugins/hide-mouse-cursor.js`);
        await expect(urlDialog.getByTestId("plugin-install-url")).toBeEnabled({ timeout: 30_000 });
        await urlDialog.getByTestId("plugin-install-url").click();
        await expect(urlDialog).toHaveCount(0, { timeout: 30_000 });
        await expect(page.locator('[data-testid^="plugin-item-"]')).toHaveCount(1, { timeout: 30_000 });
        await page.getByTestId("plugin-close").click();
        await expect(page.getByTestId("dialog-addons")).toHaveCount(0);
        await expect(page.locator(".awp-hide-mouse-cursor-btn")).toHaveCount(0);

        await expect
            .poll(async () => {
                const raw = (await readMediaFile(page, MEDIA_PLUGINS)) as { plugins?: Array<{ name?: string }> } | null;
                return raw && Array.isArray(raw.plugins) ? raw.plugins.length : 0;
            }, { timeout: 20_000 })
            .toBe(1);
        const mediaPlugins = (await readMediaFile(page, MEDIA_PLUGINS)) as { schema?: number; updatedAt?: number; plugins?: Array<{ id?: string; name?: string; enabled?: boolean }> };
        expect(mediaPlugins.schema).toBe(1);
        expect(typeof mediaPlugins.updatedAt).toBe("number");
        expect(mediaPlugins.plugins?.[0]?.name).toBe("Hide Mouse Cursor");
        expect(mediaPlugins.plugins?.[0]?.enabled).not.toBe(false);
        await expect.poll(async () => (await mediaSyncDirty(page, pid)).plugins, { timeout: 15_000 }).toBe(false);

        // 2) Change a plugin setting -> media settings file mirrors the plugin setting.
        // Settings live in the unified host dialog (Add-ons → select plugin → Config).
        await openMenuItem(page, "menubar-tools", "menu-addons");
        const addons = page.getByTestId("dialog-addons");
        await expect(addons).toBeVisible({ timeout: 15_000 });
        await addons.locator('[data-testid^="plugin-item-"]').filter({ hasText: "Hide Mouse Cursor" }).first().click();
        await expect(addons.getByTestId("plugin-settings")).toBeEnabled({ timeout: 10_000 });
        await addons.getByTestId("plugin-settings").click();
        const settingsDialog = page.getByTestId("dialog-plugin-settings");
        await expect(settingsDialog).toBeVisible({ timeout: 10_000 });
        const fullscreenBox = page.getByTestId("hide-mouse-cursor-only-fullscreen");
        await expect(fullscreenBox).toBeChecked();
        await fullscreenBox.uncheck();
        await expect(fullscreenBox).not.toBeChecked();
        await page.getByTestId("plugin-settings-close").click();
        await expect(settingsDialog).toHaveCount(0, { timeout: 10_000 });

        await expect
            .poll(async () => {
                const raw = (await readMediaFile(page, MEDIA_SETTINGS)) as { settings?: Record<string, string> } | null;
                const value = raw?.settings?.["ankiweb-ng.plugin.hide-mouse-cursor"];
                if (!value) return null;
                try {
                    return (JSON.parse(value) as { only_fullscreen?: boolean }).only_fullscreen;
                } catch {
                    return null;
                }
            }, { timeout: 20_000 })
            .toBe(false);
        const localSettings = (await readMediaFile(page, MEDIA_SETTINGS)) as { settings?: Record<string, string> };
        expect(localSettings.settings?.["ankiweb-ng.plugin.hide-mouse-cursor"]).toBeTruthy();
        // Credentials / sync account keys must never be mirrored.
        expect(Object.keys(localSettings.settings ?? {}).some((key) => key.startsWith("ankiweb-ng.sync.") && !["ankiweb-ng.sync.syncMedia", "ankiweb-ng.sync.autoOnOpen", "ankiweb-ng.sync.autoOnClose"].includes(key))).toBe(false);
        await expect.poll(async () => (await mediaSyncDirty(page, pid)).settings, { timeout: 15_000 }).toBe(false);

        // 3) Simulate another device: newer media files arrive, then the app is told sync finished.
        const currentPluginsFile = (await readMediaFile(page, MEDIA_PLUGINS)) as { plugins: Array<Record<string, unknown>> };
        const remotePluginCode = [
            "export const manifest = { name: 'Remote Sync Test Plugin', version: '1.0.0', author: 'test', description: 'test' };",
            "export default function setup() { window.__remoteSyncPluginLoaded = true; return () => { delete window.__remoteSyncPluginLoaded; }; }",
        ].join("\n");
        const remotePlugins = [
            ...currentPluginsFile.plugins,
            {
                id: "plugin-remote-test",
                name: "Remote Sync Test Plugin",
                version: "1.0.0",
                author: "test",
                description: "test",
                code: remotePluginCode,
                enabled: true,
                installedAt: Date.now(),
            },
        ];
        const remoteTs = Date.now() + 60_000;
        await writeMediaFile(page, MEDIA_PLUGINS, { schema: 1, updatedAt: remoteTs, plugins: remotePlugins });
        await writeMediaFile(page, MEDIA_SETTINGS, {
            schema: 1,
            updatedAt: remoteTs,
            settings: {
                "ankiweb-ng.plugin.hide-mouse-cursor": JSON.stringify({ only_fullscreen: true, only_review: true }),
                "ankiweb-ng.theme": "dark",
            },
        });
        await page.evaluate(() => {
            const bridge = (window as unknown as { ankiWebPlugins?: { emit?: (event: string, payload?: unknown) => void } }).ankiWebPlugins;
            bridge?.emit?.("sync:finished", { type: "synced" });
        });
        await expect.poll(async () => page.evaluate(() => (window as unknown as { __remoteSyncPluginLoaded?: boolean }).__remoteSyncPluginLoaded === true), { timeout: 20_000 }).toBe(true);
        await expect.poll(async () => page.evaluate(() => localStorage.getItem("ankiweb-ng.theme")), { timeout: 15_000 }).toBe("dark");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 15_000 });
        await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("ankiweb-ng.plugin.hide-mouse-cursor") || "{}").only_fullscreen), { timeout: 15_000 }).toBe(true);
        await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("ankiweb-ng.plugins") || "[]").length), { timeout: 15_000 }).toBe(2);

        // 4) Simulate startup on a device with empty local plugin storage: remote files are pulled before plugins load.
        const startupTs = Date.now() + 120_000;
        await writeMediaFile(page, MEDIA_PLUGINS, { schema: 1, updatedAt: startupTs, plugins: remotePlugins });
        await writeMediaFile(page, MEDIA_SETTINGS, {
            schema: 1,
            updatedAt: startupTs,
            settings: {
                "ankiweb-ng.plugin.hide-mouse-cursor": JSON.stringify({ only_fullscreen: false, only_review: true }),
                "ankiweb-ng.theme": "dark",
            },
        });
        await page.evaluate(() => {
            localStorage.removeItem("ankiweb-ng.plugins");
            localStorage.removeItem("ankiweb-ng.plugin.hide-mouse-cursor");
            localStorage.removeItem("ankiweb-ng.theme");
            const keys: string[] = [];
            for (let i = 0; i < localStorage.length; i += 1) {
                const key = localStorage.key(i);
                if (key && key.startsWith("ankiweb-ng.mediaSync.")) keys.push(key);
            }
            for (const key of keys) localStorage.removeItem(key);
        });
        await reloadApp(page);
        await expect.poll(async () => page.evaluate(() => (window as unknown as { __remoteSyncPluginLoaded?: boolean }).__remoteSyncPluginLoaded === true), { timeout: 30_000 }).toBe(true);
        await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("ankiweb-ng.plugins") || "[]").some((p: { name?: string }) => p.name === "Hide Mouse Cursor")), { timeout: 20_000 }).toBe(true);
        await expect(page.locator(".awp-hide-mouse-cursor-btn")).toHaveCount(0);
        await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("ankiweb-ng.plugin.hide-mouse-cursor") || "{}").only_fullscreen), { timeout: 15_000 }).toBe(false);
        await expect.poll(async () => page.evaluate(() => localStorage.getItem("ankiweb-ng.theme")), { timeout: 15_000 }).toBe("dark");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 15_000 });
        await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("ankiweb-ng.plugins") || "[]").length), { timeout: 15_000 }).toBe(2);

        tracker.expectClean();
    });
});
