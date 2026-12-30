/**
 * Unit tests for the browser JS plugin runtime.
 *
 * Run: node --experimental-strip-types --test src/features/plugins/__tests__/plugins.test.ts
 *
 * Uses Vite's SSR module loader (same pattern as the sync controller tests) so
 * "@/" aliases, the ?raw example imports and the i18n dictionary resolve. The
 * default module loader falls back from blob: to data: URLs in Node, so plugin
 * modules are really imported and executed; localStorage/window/document are
 * minimal in-memory mocks.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

class MemoryStorage {
    private map = new Map<string, string>();
    failWrites = false;
    get length(): number {
        return this.map.size;
    }
    clear(): void {
        this.map.clear();
    }
    getItem(key: string): string | null {
        return this.map.has(key) ? (this.map.get(key) as string) : null;
    }
    key(index: number): string | null {
        return Array.from(this.map.keys())[index] ?? null;
    }
    removeItem(key: string): void {
        this.map.delete(key);
    }
    setItem(key: string, value: string): void {
        if (this.failWrites) throw new Error("QuotaExceededError");
        this.map.set(key, String(value));
    }
}

interface FakeElement {
    tagName: string;
    attributes: Record<string, string>;
    style: Record<string, string> & { cssText?: string };
    textContent: string;
    className: string;
    children: FakeElement[];
    parentNode: FakeElement | null;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    appendChild(child: FakeElement): FakeElement;
    removeChild(child: FakeElement): void;
    remove(): void;
}

function makeElement(tag: string): FakeElement {
    const el: FakeElement = {
        tagName: tag.toUpperCase(),
        attributes: {},
        style: {},
        textContent: "",
        className: "",
        children: [],
        parentNode: null,
        setAttribute(name: string, value: string) {
            el.attributes[name] = String(value);
        },
        getAttribute(name: string) {
            return el.attributes[name] ?? null;
        },
        appendChild(child: FakeElement) {
            child.parentNode = el;
            el.children.push(child);
            return child;
        },
        removeChild(child: FakeElement) {
            const index = el.children.indexOf(child);
            if (index >= 0) el.children.splice(index, 1);
            child.parentNode = null;
        },
        remove() {
            if (el.parentNode) el.parentNode.removeChild(el);
        },
    };
    return el;
}

function makeDocument(): { head: FakeElement; body: FakeElement; createElement(tag: string): FakeElement } {
    return {
        head: makeElement("head"),
        body: makeElement("body"),
        createElement: (tag: string) => makeElement(tag),
    };
}

let runtime: any;
let storage: MemoryStorage;
let win: Record<string, any>;
let doc: ReturnType<typeof makeDocument>;
let coreRpcCalls: any[][];
let openedDialogs: any[][];
let navigated: any[][];
let openedWindows: any[][];
let refreshed: number;
let notified: any[][];
let v = 0;

function resetGlobals(): void {
    v++;
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
    coreRpcCalls = [];
    openedDialogs = [];
    navigated = [];
    openedWindows = [];
    refreshed = 0;
    notified = [];
    win = {
        location: { href: "http://127.0.0.1:4173/" },
        __ankiUi: {
            openDialog: (kind: string, params: unknown) => openedDialogs.push([kind, params]),
            navigate: (kind: string, params: unknown) => navigated.push([kind, params]),
            refresh: () => {
                refreshed++;
            },
            notify: (text: string, tone: string) => notified.push([text, tone]),
        },
    };
    (globalThis as any).window = win;
    doc = makeDocument();
    (globalThis as any).document = doc;
    (globalThis as any).__pluginCalls = [];
    (globalThis as any).__pluginEvents = [];
    (globalThis as any).__setupCount = 0;
    (globalThis as any).__disposeCount = 0;
    (globalThis as any).__disposeCalls = 0;
}

before(async () => {
    resetGlobals();
    const server = await createServer({
        root: ROOT,
        configFile: false,
        logLevel: "silent",
        server: { middlewareMode: true, hmr: false },
        appType: "custom",
        resolve: { alias: { "@": path.join(ROOT, "src") } },
    });
    (globalThis as any).__viteServer = server;
    runtime = await server.ssrLoadModule("/src/features/plugins/runtime.ts");
});

after(async () => {
    const server = (globalThis as any).__viteServer;
    if (server) await server.close();
});

beforeEach(async () => {
    if (runtime) await runtime.__resetPluginRuntimeForTests();
    resetGlobals();
    if (runtime) await runtime.__resetPluginRuntimeForTests();
});

function installCoreStub(): Record<string, any> {
    const core: Record<string, any> = {
        marker: `core-${v}`,
        rpc: async (...args: any[]) => {
            coreRpcCalls.push(args);
            return { echoed: args };
        },
        getState: () => ({ profileId: "p1", initialized: true }),
    };
    win.__anki = core;
    return core;
}

function makePluginSource(name: string, setupBody: string, manifest?: Record<string, unknown>): string {
    const manifestJson = JSON.stringify(manifest ?? { name, version: "1.0.0", author: "Tester", description: "Test plugin" });
    return `
        export const manifest = ${manifestJson};
        export default async function setup(api) {
            globalThis.__pluginCalls.push({ name: ${JSON.stringify(name)}, api });
            ${setupBody}
        }
    `;
}

async function eventually(check: () => void, timeoutMs = 1000): Promise<void> {
    const start = Date.now();
    let lastError: unknown = null;
    while (Date.now() - start < timeoutMs) {
        try {
            check();
            return;
        } catch (err) {
            lastError = err;
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    }
    throw lastError;
}

/* ==========================================================================
 * Install / load / API
 * ========================================================================== */

test("installPluginSource persists the record, loads it and exposes the full API", async () => {
    const core = installCoreStub();

    const source = makePluginSource(
        "API Plugin",
        `
            globalThis.__disposeCalls = 0;
            api.notify("hello from plugin", "success");
            api.openDialog("addons", { from: "plugin" });
            api.openWindow("browse", { query: "tag:x" });
            api.refresh();
            api.addGlobalStyle(".from-plugin { color: red; }");
            api.addCardStyle(".card { border: 1px solid red; }");
            api.addCardScript("globalThis.__cardScript = 1;");
            const off = api.on("custom:event", (payload) => {
                globalThis.__pluginEvents.push(payload);
            });
            const offSecond = api.on("second:event", (payload) => {
                globalThis.__pluginEvents.push(payload);
            });
            return () => {
                globalThis.__disposeCalls++;
                off();
                offSecond();
            };
        `,
        { name: "API Plugin", version: "2.3.4", author: "Author X", description: "Exercises every API method" },
    );

    const record = await runtime.installPluginSource(source, { filename: "api-plugin.js" });

    assert.equal(record.name, "API Plugin");
    assert.equal(record.version, "2.3.4");
    assert.equal(record.author, "Author X");
    assert.equal(record.description, "Exercises every API method");
    assert.equal(record.enabled, true);
    assert.equal(record.code, source);
    assert.match(record.id, /^plugin-/);
    assert.equal(typeof record.installedAt, "number");

    // Persisted in localStorage under the expected key as an array.
    const persisted = JSON.parse(storage.getItem(runtime.PLUGINS_STORAGE_KEY) as string);
    assert.equal(Array.isArray(persisted), true);
    assert.equal(persisted.length, 1);
    assert.deepEqual(persisted[0], record);
    assert.deepEqual(runtime.getPlugins(), [record]);
    assert.equal(runtime.isPluginLoaded(record.id), true);
    assert.equal(runtime.getPluginError(record.id), null);

    assert.equal((globalThis as any).__pluginCalls.length, 1);
    const call = (globalThis as any).__pluginCalls[0];
    assert.equal(call.name, "API Plugin");
    const api = call.api;

    assert.equal(api.version, runtime.PLUGIN_API_VERSION);
    assert.equal(api.pluginId, record.id);
    assert.deepEqual(api.manifest, {
        name: "API Plugin",
        version: "2.3.4",
        author: "Author X",
        description: "Exercises every API method",
    });
    assert.equal(api.anki, core);
    assert.deepEqual(api.getState(), { profileId: "p1", initialized: true });
    assert.equal(api.getProfileId(), "p1");

    // Host delegation.
    assert.deepEqual(notified, [["hello from plugin", "success"]]);
    assert.deepEqual(openedDialogs, [["addons", { from: "plugin" }]]);
    assert.deepEqual(navigated, [["browse", { query: "tag:x" }]]);
    assert.equal(refreshed, 1);
    await api.rpc("DecksService", "DeckTree", { now: 123 });
    assert.deepEqual(coreRpcCalls, [["DecksService", "DeckTree", { now: 123 }]]);

    // openWindow prefers __ankiUi.openWindow when the host provides it.
    win.__ankiUi.openWindow = (kind: string, params: unknown) => openedWindows.push([kind, params]);
    api.openWindow("stats", { deckId: 5 });
    assert.deepEqual(openedWindows, [["stats", { deckId: 5 }]]);

    // Card injection registry + global style DOM.
    assert.match(runtime.getPluginCardCss(), /.card \{ border: 1px solid red; \}/);
    assert.deepEqual(runtime.getPluginCardScripts(), ["globalThis.__cardScript = 1;"]);
    const styles = doc.head.children.filter((el) => el.tagName === "STYLE");
    assert.equal(styles.length, 1);
    assert.equal(styles[0].attributes["data-anki-plugin"], record.id);
    assert.equal(styles[0].textContent, ".from-plugin { color: red; }");

    // Events: global host bridge + api.emit.
    assert.equal(typeof win.ankiWebPlugins?.emit, "function");
    win.ankiWebPlugins.emit("custom:event", { n: 1 });
    api.emit("second:event", { n: 2 });
    assert.deepEqual((globalThis as any).__pluginEvents, [{ n: 1 }, { n: 2 }]);

    // Disable: dispose runs, styles/listeners/card injections are removed, storage updated.
    await runtime.setPluginEnabled(record.id, false);
    assert.equal((globalThis as any).__disposeCalls, 1);
    assert.equal(runtime.isPluginLoaded(record.id), false);
    assert.equal(doc.head.children.length, 0);
    assert.equal(runtime.getPluginCardCss(), "");
    assert.deepEqual(runtime.getPluginCardScripts(), []);
    win.ankiWebPlugins?.emit("custom:event", { n: 3 });
    assert.deepEqual((globalThis as any).__pluginEvents, [{ n: 1 }, { n: 2 }]);
    assert.equal(runtime.getPlugins()[0].enabled, false);

    // Re-enable loads a fresh instance.
    const enabled = await runtime.setPluginEnabled(record.id, true);
    assert.equal(enabled.enabled, true);
    assert.equal(runtime.isPluginLoaded(record.id), true);
    assert.equal((globalThis as any).__pluginCalls.length, 2);
    assert.equal(runtime.getPluginCardCss().includes(".card"), true);
    // Disabling cleared the previous disposer/listener set, so the new instance's
    // listeners are registered once (api.emit reaches them exactly once).
    win.ankiWebPlugins?.emit("custom:event", { n: 4 });
    assert.deepEqual((globalThis as any).__pluginEvents, [{ n: 1 }, { n: 2 }, { n: 4 }]);
});

test("named setup export and manifest fallbacks use the filename", async () => {
    const record = await runtime.installPluginSource(
        `export function setup(api) {
            globalThis.__namedManifest = api.manifest;
            globalThis.__pluginCalls.push({ name: "named", api });
        }`,
        { filename: "fallback-name.mjs" },
    );
    assert.equal(record.name, "fallback-name");
    assert.equal(record.version, "0.0.0");
    assert.equal(record.author, "");
    assert.equal(record.description, "");
    assert.deepEqual((globalThis as any).__namedManifest, {
        name: "fallback-name",
        version: "0.0.0",
        author: "",
        description: "",
    });
    assert.equal((globalThis as any).__pluginCalls.length, 1);

    // Default export object with { setup, manifest } is also accepted.
    const obj = await runtime.installPluginSource(
        `export default {
            manifest: { name: "Object Form", version: "0.2.0" },
            setup(api) { globalThis.__objectForm = api.manifest.name; },
        }`,
        { filename: "object-form.js" },
    );
    assert.equal(obj.name, "Object Form");
    assert.equal(obj.version, "0.2.0");
    assert.equal((globalThis as any).__objectForm, "Object Form");
});

test("deletePlugin disposes and removes; missing ids are rejected", async () => {
    const record = await runtime.installPluginSource(
        makePluginSource("Deletable", `return () => { globalThis.__disposeCalls++; };`),
        { filename: "deletable.js" },
    );
    await runtime.deletePlugin(record.id);
    assert.deepEqual(runtime.getPlugins(), []);
    assert.equal(runtime.isPluginLoaded(record.id), false);
    assert.equal((globalThis as any).__disposeCalls, 1);
    assert.equal(storage.getItem(runtime.PLUGINS_STORAGE_KEY), "[]");

    await assert.rejects(() => runtime.deletePlugin(record.id), (err: any) => err.code === "not_found");
    await assert.rejects(() => runtime.setPluginEnabled(record.id, true), (err: any) => err.code === "not_found");
    await assert.rejects(() => runtime.reloadPlugin(record.id), (err: any) => err.code === "not_found");
});

/* ==========================================================================
 * Initialization, isolation and persistence
 * ========================================================================== */

test("initPlugins is idempotent and only runs enabled plugins", async () => {
    await runtime.installPluginSource(
        makePluginSource("Enabled One", `return () => { globalThis.__disposeCount++; };`),
        { filename: "enabled.js" },
    );
    const disabled = await runtime.installPluginSource(
        makePluginSource("Disabled One", `globalThis.__setupCount++; globalThis.__pluginCalls.push({ name: "disabled" });`),
        { filename: "disabled.js" },
    );
    await runtime.setPluginEnabled(disabled.id, false);

    const callsBefore = (globalThis as any).__pluginCalls.length;
    const setupBefore = (globalThis as any).__setupCount;
    await runtime.__resetPluginRuntimeForTests();
    assert.equal(typeof win.ankiWebPlugins, "undefined");
    assert.equal(runtime.isPluginLoaded(disabled.id), false);

    // Simulate a page load: initPlugins loads the enabled plugin, skips the disabled one.
    const first = runtime.initPlugins();
    const second = runtime.initPlugins();
    assert.equal(first, second);
    await first;
    assert.equal(runtime.isPluginsInitialized(), true);
    assert.equal(typeof win.ankiWebPlugins?.emit, "function");
    assert.equal(runtime.isPluginLoaded(disabled.id), false);
    assert.equal((globalThis as any).__setupCount, setupBefore);
    // Only the enabled plugin runs again on the simulated page load.
    assert.equal((globalThis as any).__pluginCalls.length, callsBefore + 1);
    assert.equal(runtime.getPlugins().filter((p: any) => p.enabled).length, 1);
    assert.equal(runtime.isPluginLoaded(runtime.getPlugins().find((p: any) => p.enabled).id), true);

    // Calling it again after completion is still a no-op.
    await runtime.initPlugins();
    assert.equal((globalThis as any).__setupCount, setupBefore);
});

test("initPlugins isolates failing plugins and records errors for the dialog", async () => {
    const goodSource = makePluginSource(
        "Good",
        `api.addCardStyle(".good { color: green; }"); globalThis.__goodLoaded = true;`,
        { name: "Good", version: "1.0.0" },
    );
    const badSetupSource = makePluginSource("Bad Setup", `throw new Error("setup boom");`, { name: "Bad Setup", version: "1.0.0" });
    const syntaxSource = `export default function setup( {`;
    const missingSetupSource = `export const manifest = { name: "No Setup" };`;
    const disabledSource = makePluginSource("Disabled", `throw new Error("must not run");`, { name: "Disabled", version: "1.0.0" });

    const seed = [
        { id: "p-good", name: "Good", version: "1.0.0", author: "", description: "", code: goodSource, enabled: true, installedAt: 1 },
        { id: "p-bad-setup", name: "Bad Setup", version: "1.0.0", author: "", description: "", code: badSetupSource, enabled: true, installedAt: 2 },
        { id: "p-syntax", name: "Syntax", version: "1.0.0", author: "", description: "", code: syntaxSource, enabled: true, installedAt: 3 },
        { id: "p-no-setup", name: "No Setup", version: "1.0.0", author: "", description: "", code: missingSetupSource, enabled: true, installedAt: 4 },
        { id: "p-disabled", name: "Disabled", version: "1.0.0", author: "", description: "", code: disabledSource, enabled: false, installedAt: 5 },
    ];
    storage.setItem(runtime.PLUGINS_STORAGE_KEY, JSON.stringify(seed));

    const origError = console.error;
    console.error = () => {};
    try {
        await runtime.initPlugins();
    } finally {
        console.error = origError;
    }

    assert.equal(runtime.isPluginLoaded("p-good"), true);
    assert.equal((globalThis as any).__goodLoaded, true);
    assert.equal(runtime.isPluginLoaded("p-bad-setup"), false);
    assert.equal(runtime.isPluginLoaded("p-syntax"), false);
    assert.equal(runtime.isPluginLoaded("p-no-setup"), false);
    assert.equal(runtime.isPluginLoaded("p-disabled"), false);

    assert.match(runtime.getPluginError("p-bad-setup"), /setup boom/);
    assert.match(runtime.getPluginError("p-bad-setup"), /setup 执行失败/);
    assert.match(runtime.getPluginError("p-syntax"), /无法加载/);
    assert.match(runtime.getPluginError("p-no-setup"), /必须导出/);
    assert.equal(runtime.getPluginError("p-good"), null);
    assert.equal(runtime.getPluginError("p-disabled"), null);

    const errors = runtime.getPluginErrors();
    assert.equal(errors.length, 3);
    assert.deepEqual(
        errors.map((e: any) => e.pluginId).sort(),
        ["p-bad-setup", "p-no-setup", "p-syntax"],
    );
    assert.equal(errors.find((e: any) => e.pluginId === "p-bad-setup").name, "Bad Setup");

    // The good plugin's card style survived the failures of the others.
    assert.match(runtime.getPluginCardCss(), /\.good/);
});

test("reloadPlugin disposes and re-runs setup; enable after failure surfaces the error", async () => {
    const record = await runtime.installPluginSource(
        `export default async function setup(api) {
            globalThis.__setupCount++;
            api.addCardStyle(".reload-style { color: blue; }");
            return () => { globalThis.__disposeCount++; };
        }`,
        { filename: "reload.js" },
    );
    assert.equal((globalThis as any).__setupCount, 1);
    await runtime.reloadPlugin(record.id);
    assert.equal((globalThis as any).__setupCount, 2);
    assert.equal((globalThis as any).__disposeCount, 1);
    assert.equal(runtime.getPluginCardCss().split(".reload-style").length - 1, 1);
    assert.equal(runtime.isPluginLoaded(record.id), true);

    // Failing on enable: record stays enabled, error is recorded, disable clears it.
    const flaky = await runtime.installPluginSource(
        `export default async function setup(api) {
            globalThis.__flakyRuns = (globalThis.__flakyRuns || 0) + 1;
            if (globalThis.__flakyThrow) throw new Error("flaky failure");
            return () => { globalThis.__flakyDisposed = (globalThis.__flakyDisposed || 0) + 1; };
        }`,
        { filename: "flaky.js" },
    );
    await runtime.setPluginEnabled(flaky.id, false);
    (globalThis as any).__flakyThrow = true;
    const enabled = await runtime.setPluginEnabled(flaky.id, true);
    assert.equal(enabled.enabled, true);
    assert.equal(runtime.isPluginLoaded(flaky.id), false);
    assert.match(runtime.getPluginError(flaky.id), /flaky failure/);
    await runtime.setPluginEnabled(flaky.id, false);
    assert.equal(runtime.getPluginError(flaky.id), null);
    (globalThis as any).__flakyThrow = false;
    await runtime.setPluginEnabled(flaky.id, true);
    assert.equal(runtime.getPluginError(flaky.id), null);
    assert.equal(runtime.isPluginLoaded(flaky.id), true);
});

/* ==========================================================================
 * Validation and installation sources
 * ========================================================================== */

test("install rejects empty, oversized, syntactically broken and malformed plugins without storing them", async () => {
    await assert.rejects(
        () => runtime.installPluginSource("   \n  "),
        (err: any) => err.name === "PluginError" && err.code === "empty" && /不能为空/.test(err.message),
    );

    const tooLarge = "x".repeat(runtime.MAX_PLUGIN_BYTES + 1);
    await assert.rejects(
        () => runtime.installPluginSource(tooLarge),
        (err: any) => err.code === "too_large" && /512 KB/.test(err.message),
    );

    await assert.rejects(
        () => runtime.installPluginSource("export default function setup( {"),
        (err: any) => err.code === "syntax" && /无法加载/.test(err.message),
    );
    await assert.rejects(
        () => runtime.installPluginSource("throw new Error('top-level boom'); export default function setup() {}"),
        (err: any) => err.code === "syntax" && /顶层|top-level boom|无法加载/.test(err.message),
    );
    await assert.rejects(
        () => runtime.installPluginSource("export const manifest = { name: 'x' };"),
        (err: any) => err.code === "invalid" && /必须导出/.test(err.message),
    );
    await assert.rejects(
        () => runtime.installPluginSource("export const manifest = 42; export default function setup() {}"),
        (err: any) => err.code === "invalid" && /manifest 必须是对象/.test(err.message),
    );

    assert.deepEqual(runtime.getPlugins(), []);
    assert.equal(storage.getItem(runtime.PLUGINS_STORAGE_KEY), null);

    // Exactly at the size limit is accepted (padded with a JS comment).
    const base = `export default function setup() {}`;
    const pad = runtime.MAX_PLUGIN_BYTES - base.length - 5;
    const exact = `${base}\n/*${"x".repeat(pad)}*/`;
    assert.equal(new TextEncoder().encode(exact).length, runtime.MAX_PLUGIN_BYTES);
    const record = await runtime.installPluginSource(exact, { filename: "exact-limit.js" });
    assert.equal(record.name, "exact-limit");
    await runtime.deletePlugin(record.id);
    assert.deepEqual(runtime.getPlugins(), []);
});

test("install rejects desktop Anki add-ons (.ankiaddon/.zip/.py and Python/PyQt markers)", async () => {
    const desktopCases: Array<{ code: string; filename?: string; marker: RegExp }> = [
        { code: "import aqt\nexport default function setup() {}", filename: "desktop.js", marker: /桌面版/ },
        { code: "from aqt import mw\nexport default function setup() {}", filename: "desktop.js", marker: /桌面版/ },
        { code: "// written for python\nexport default function setup() {}", filename: "desktop.js", marker: /桌面版/ },
        { code: "import PyQt6\nexport default function setup() {}", filename: "desktop.js", marker: /桌面版/ },
        { code: "export default function setup() {}", filename: "addon.ankiaddon", marker: /桌面版/ },
        { code: "export default function setup() {}", filename: "addon.zip", marker: /桌面版/ },
        { code: "export default function setup() {}", filename: "addon.py", marker: /桌面版/ },
    ];
    for (const testCase of desktopCases) {
        await assert.rejects(
            () => runtime.installPluginSource(testCase.code, { filename: testCase.filename }),
            (err: any) => {
                assert.equal(err.code, "desktop_plugin");
                assert.match(err.message, testCase.marker);
                assert.match(err.message, /docs\/PLUGINS\.md/);
                return true;
            },
        );
    }
    // Nothing slipped into storage.
    assert.deepEqual(runtime.getPlugins(), []);
    // Loading a desktop file also refuses before reading.
    await assert.rejects(
        () => runtime.installPluginFromFile({ name: "my-addon.ankiaddon", text: async () => "export default function setup() {}" }),
        (err: any) => err.code === "desktop_plugin",
    );
    await assert.rejects(
        () => runtime.installPluginFromFile({ name: "my-addon.py", text: async () => "print('hi')" }),
        (err: any) => err.code === "desktop_plugin",
    );
});

test("installPluginFromFile accepts .js/.mjs, falls back to the filename and rejects other extensions", async () => {
    const manifestSource = makePluginSource("From File", `api.addCardStyle(".file-style {}");`);
    const fromFile = await runtime.installPluginFromFile({
        name: "picked-file.js",
        text: async () => manifestSource,
    });
    assert.equal(fromFile.name, "From File");
    assert.equal(runtime.isPluginLoaded(fromFile.id), true);
    assert.match(runtime.getPluginCardCss(), /\.file-style/);

    const noManifest = await runtime.installPluginFromFile({
        name: "my-local.mjs",
        text: async () => `export default function setup() { globalThis.__mjsLoaded = true; }`,
    });
    assert.equal(noManifest.name, "my-local");
    assert.equal(noManifest.version, "0.0.0");
    assert.equal((globalThis as any).__mjsLoaded, true);

    await assert.rejects(
        () => runtime.installPluginFromFile({ name: "notes.txt", text: async () => "export default function setup() {}" }),
        (err: any) => err.code === "unsupported" && /仅支持单文件/.test(err.message),
    );
    await assert.rejects(
        () => runtime.installPluginFromFile({ name: "bad.js", text: async () => "export default function setup( {" }),
        (err: any) => err.code === "syntax",
    );
    await assert.rejects(
        () => runtime.installPluginFromFile({ name: "unreadable.js", text: async () => Promise.reject(new Error("read failed")) }),
        (err: any) => err.code === "unsupported" && /read failed/.test(err.message),
    );
    assert.equal(runtime.getPlugins().length, 2);
});

test("installPluginFromUrl fetches scripts and reports CORS/HTTP/HTML failures clearly", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: any[] = [];
    let mode: "ok" | "cors" | "404" | "html" = "ok";
    let servedCode = makePluginSource("From URL", `globalThis.__fromUrl = api.manifest.name;`);
    globalThis.fetch = (async (input: any, init: any) => {
        fetchCalls.push([String(input), init]);
        if (mode === "cors") throw new TypeError("Failed to fetch");
        if (mode === "404") return { ok: false, status: 404, text: async () => "not found" } as any;
        if (mode === "html") return { ok: true, status: 200, text: async () => "<!doctype html><html><body>login</body></html>" } as any;
        return { ok: true, status: 200, text: async () => servedCode } as any;
    }) as typeof fetch;

    try {
        // 1) Successful install; name comes from the manifest.
        const record = await runtime.installPluginFromUrl("https://plugins.example.test/remote-plugin.js?raw=1");
        assert.equal(record.name, "From URL");
        assert.equal(record.version, "1.0.0");
        assert.equal((globalThis as any).__fromUrl, "From URL");
        assert.equal(runtime.isPluginLoaded(record.id), true);
        assert.equal(fetchCalls.length, 1);
        assert.equal(fetchCalls[0][0], "https://plugins.example.test/remote-plugin.js?raw=1");
        assert.equal(fetchCalls[0][1].method, "GET");

        // 2) Manifestless remote plugin falls back to the URL filename.
        servedCode = `export default function setup() { globalThis.__urlFallback = true; }`;
        const fallback = await runtime.installPluginFromUrl("https://plugins.example.test/path/remote-fallback.mjs");
        assert.equal(fallback.name, "remote-fallback");
        assert.equal((globalThis as any).__urlFallback, true);

        // 3) CORS / network failure explains the likely cause.
        mode = "cors";
        const callsBefore = fetchCalls.length;
        await assert.rejects(
            () => runtime.installPluginFromUrl("https://plugins.example.test/cors.js"),
            (err: any) => err.code === "network" && /CORS/.test(err.message) && /Failed to fetch/.test(err.message),
        );
        assert.equal(fetchCalls.length, callsBefore + 1);

        // 4) HTTP error.
        mode = "404";
        await assert.rejects(
            () => runtime.installPluginFromUrl("https://plugins.example.test/missing.js"),
            (err: any) => err.code === "network" && /HTTP 404/.test(err.message),
        );

        // 5) HTML page instead of JS.
        mode = "html";
        await assert.rejects(
            () => runtime.installPluginFromUrl("https://plugins.example.test/redirected.js"),
            (err: any) => err.code === "unsupported" && /网页/.test(err.message),
        );

        // 6) Input validation (no fetch performed).
        const callsBeforeValidation = fetchCalls.length;
        await assert.rejects(
            () => runtime.installPluginFromUrl("   "),
            (err: any) => err.code === "empty" && /请输入插件地址/.test(err.message),
        );
        await assert.rejects(
            () => runtime.installPluginFromUrl("http://[bad"),
            (err: any) => err.code === "invalid" && /地址无效/.test(err.message),
        );
        await assert.rejects(
            () => runtime.installPluginFromUrl("file:///tmp/plugin.js"),
            (err: any) => err.code === "unsupported" && /http\/https/.test(err.message),
        );
        await assert.rejects(
            () => runtime.installPluginFromUrl("https://plugins.example.test/desktop.ankiaddon"),
            (err: any) => err.code === "desktop_plugin",
        );
        assert.equal(fetchCalls.length, callsBeforeValidation);
        assert.equal(runtime.getPlugins().length, 2);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("built-in plugin catalog lists the 8 unofficial plugins and matches shipped manifests", async () => {
    const server = (globalThis as any).__viteServer;
    const catalog = await server.ssrLoadModule("/src/features/plugins/catalog.ts");
    const fs = await import("node:fs");
    const entries = catalog.BUILTIN_PLUGINS as Array<{
        slug: string;
        file: string;
        name: string;
        version: string;
        description: string;
        original: string;
    }>;
    assert.equal(entries.length, 8);
    assert.equal(new Set(entries.map((entry) => entry.slug)).size, 8);
    assert.equal(new Set(entries.map((entry) => entry.file)).size, 8);
    assert.equal(new Set(entries.map((entry) => entry.name)).size, 8);
    for (const entry of entries) {
        assert.match(entry.file, /^[a-z0-9-]+\.js$/);
        assert.ok(entry.description.trim().length > 0, entry.slug);
        assert.ok(entry.original.trim().length > 0, entry.slug);
        const source = fs.readFileSync(path.join(ROOT, "public/plugins", entry.file), "utf8");
        assert.ok(source.includes("export const manifest = {"), entry.file);
        assert.ok(source.includes(`name: ${JSON.stringify(entry.name)}`), `${entry.file} manifest name matches catalog`);
        assert.ok(source.includes(`version: ${JSON.stringify(entry.version)}`), `${entry.file} manifest version matches catalog`);
        assert.match(source, /unofficial/i, `${entry.file} carries the unofficial disclaimer`);
        assert.match(source, /(not affiliated|unaffiliated)/i, `${entry.file} carries the non-affiliation disclaimer`);
        assert.ok(!/[\u4e00-\u9fff]/.test(source), `${entry.file} is English-first (no CJK)`);
        assert.ok(!/[\u4e00-\u9fff]/.test(entry.name + entry.description + entry.original), `catalog entry ${entry.slug} is English-first`);
    }
    const first = entries[0];
    assert.equal(catalog.builtinPluginUrl(first, "https://example.test", "/"), "https://example.test/plugins/auto-sync.js");
    assert.equal(
        catalog.builtinPluginUrl(first, "https://example.test", "/app/"),
        "https://example.test/app/plugins/auto-sync.js",
    );
    assert.equal(catalog.isBuiltinPluginInstalled(first, [{ name: "Other plugin" }]), false);
    assert.equal(catalog.isBuiltinPluginInstalled(first, [{ name: first.name }]), true);
});

/* ==========================================================================
 * rpc readiness, events, storage resilience
 * ========================================================================== */

test("rpc waits briefly for window.__anki, resolves when it appears and rejects in demo mode", async () => {
    // Demo mode: no __anki; rpc rejects after the configured wait.
    runtime.__setPluginRpcReadyTimeoutForTests(20);
    await runtime.installPluginSource(
        `export default async function setup(api) {
            globalThis.__demoAnki = api.anki;
            globalThis.__demoProfile = api.getProfileId();
            try {
                await api.rpc("DecksService", "DeckTree", {});
                globalThis.__demoRpcError = null;
            } catch (err) {
                globalThis.__demoRpcError = err.message;
            }
        }`,
        { filename: "demo-rpc.js" },
    );
    assert.equal((globalThis as any).__demoAnki, null);
    assert.equal((globalThis as any).__demoProfile, null);
    assert.match((globalThis as any).__demoRpcError, /核心尚未就绪/);
    assert.match((globalThis as any).__demoRpcError, /rpc/);

    // Core becomes ready shortly after setup starts: rpc waits and then succeeds.
    runtime.__setPluginRpcReadyTimeoutForTests(1000);
    const coreCalls: any[] = [];
    setTimeout(() => {
        win.__anki = {
            rpc: async (...args: any[]) => {
                coreCalls.push(args);
                return { deck: "ok" };
            },
            getState: () => ({ profileId: "p-late" }),
        };
    }, 40);
    await runtime.installPluginSource(
        `export default async function setup(api) {
            globalThis.__lateModuleResult = await api.rpc("DecksService", "DeckTree", { now: 1 });
            globalThis.__lateProfile = api.getProfileId();
            globalThis.__lateAnkiReady = api.anki !== null;
        }`,
        { filename: "late-rpc.js" },
    );
    assert.deepEqual((globalThis as any).__lateModuleResult, { deck: "ok" });
    assert.deepEqual(coreCalls, [["DecksService", "DeckTree", { now: 1 }]]);
    assert.equal((globalThis as any).__lateProfile, "p-late");
    assert.equal((globalThis as any).__lateAnkiReady, true);
});

test("event bus isolates throwing handlers and supports unsubscribe", () => {
    const received: unknown[] = [];
    const origError = console.error;
    const errors: unknown[] = [];
    console.error = (...args: unknown[]) => errors.push(args);
    try {
        const offBad = runtime.onPluginEvent("test:event", () => {
            throw new Error("handler boom");
        });
        const offGood = runtime.onPluginEvent("test:event", (payload: unknown) => received.push(payload));
        runtime.emitPluginEvent("test:event", { a: 1 });
        assert.deepEqual(received, [{ a: 1 }]);
        assert.equal(errors.length, 1);

        offGood();
        runtime.emitPluginEvent("test:event", { a: 2 });
        assert.deepEqual(received, [{ a: 1 }]);

        offBad();
        runtime.emitPluginEvent("test:other", { a: 3 });
        assert.deepEqual(received, [{ a: 1 }]);
    } finally {
        console.error = origError;
    }
});

test("storage corruption is ignored and write failures surface as storage errors", async () => {
    storage.setItem(runtime.PLUGINS_STORAGE_KEY, "{not valid json");
    assert.deepEqual(runtime.getPlugins(), []);
    await runtime.initPlugins();

    storage.setItem(runtime.PLUGINS_STORAGE_KEY, JSON.stringify([{ id: 1 }, { code: "x" }, null, "junk"]));
    assert.deepEqual(runtime.getPlugins(), []);

    storage.setItem(runtime.PLUGINS_STORAGE_KEY, JSON.stringify([{ id: "p1", code: "export default function setup() {}", name: "Kept" }]));
    const sanitized = runtime.getPlugins();
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].name, "Kept");
    assert.equal(sanitized[0].version, "0.0.0");
    assert.equal(sanitized[0].enabled, true);
    assert.equal(sanitized[0].installedAt, 0);

    storage.clear();
    storage.failWrites = true;
    await assert.rejects(
        () => runtime.installPluginSource(makePluginSource("No Storage", ""), { filename: "ns.js" }),
        (err: any) => err.code === "storage" && /QuotaExceededError/.test(err.message),
    );
    assert.equal(runtime.getPlugins().length, 0);
    assert.equal(runtime.isPluginLoaded(runtime.getPlugins()[0]?.id), false);
    storage.failWrites = false;
});

test("notify falls back to an in-page toast when the host has no notify hook", async () => {
    delete win.__ankiUi.notify;
    await runtime.installPluginSource(
        `export default function setup(api) {
            api.notify("fallback toast", "error");
        }`,
        { filename: "toast.js" },
    );
    const toast = doc.body.children.find((el) => el.className === "anki-plugin-toast");
    assert.ok(toast, "expected a fallback toast element");
    assert.equal(toast?.textContent, "fallback toast");
    assert.equal(toast?.attributes["data-anki-plugin-toast"], "error");
    assert.equal(toast?.attributes.role, "alert");
});

test("field filter API applies custom template filters and preparers, and cleans up on unload", async () => {
    const server = (globalThis as any).__viteServer;
    const cardHtml = await server.ssrLoadModule("/src/features/study/cardHtml.ts");
    const record = await runtime.installPluginSource(
        makePluginSource(
            "Filter Plugin",
            [
                "let cached = '';",
                "api.registerFieldFilterPreparer(async ({ cardId }) => { cached = 'prep:' + cardId; });",
                "api.registerFieldFilter('my-X', (ctx) => (cached ? cached + '|' + ctx.fieldName + '|' + ctx.side + '|' : '') + ctx.currentText.toUpperCase());",
            ].join("\n"),
        ),
        { filename: "filter.js" },
    );
    assert.equal(runtime.applyPluginFieldFilters(["my-x"], "abc", "Front", { cardId: 7, side: "answer" }), "ABC");
    await runtime.preparePluginFieldFilters({ cardId: 7 });
    assert.equal(runtime.applyPluginFieldFilters(["my-x"], "abc", "Front", { cardId: 7, side: "answer" }), "prep:7|Front|answer|ABC");
    const html = cardHtml.flattenNodes(
        [
            { text: "A" },
            { replacement: { fieldName: "Front", currentText: "abc", filters: ["my-x"] } },
        ],
        { cardId: 7, side: "answer" },
    );
    assert.equal(html, "Aprep:7|Front|answer|ABC");

    await runtime.installPluginSource(
        makePluginSource("Filter Plugin 2", "api.registerFieldFilter('my-x', () => 'override');"),
        { filename: "filter2.js" },
    );
    assert.equal(runtime.applyPluginFieldFilters(["my-x"], "abc", "Front", {}), "override");
    await runtime.setPluginEnabled(record.id, false);
    assert.equal(runtime.applyPluginFieldFilters(["my-x"], "abc", "Front", {}), "override");
    await runtime.__resetPluginRuntimeForTests();
    assert.equal(runtime.applyPluginFieldFilters(["my-x"], "abc", "Front", {}), "abc");
});

test("browser sort value API sorts plugin columns and cleans up", async () => {
    const server = (globalThis as any).__viteServer;
    const columns = await server.ssrLoadModule("/src/features/browse/columns.ts");
    const rows = [
        { key: 1, card: { interval: 3 }, cards: [{ interval: 3 }], note: { id: 1, fields: [], tags: [] } },
        { key: 2, card: { interval: 1 }, cards: [{ interval: 1 }], note: { id: 2, fields: [], tags: [] } },
        { key: 3, card: { interval: 2 }, cards: [{ interval: 2 }], note: { id: 3, fields: [], tags: [] } },
    ];
    const record = await runtime.installPluginSource(
        makePluginSource("Sort Plugin", "api.registerBrowserSortValue('mySort', ({ row }) => row.card.interval);"),
        { filename: "sort.js" },
    );
    assert.equal(columns.isColumnSortable("mySort", "cards"), true);
    const sorted = columns.sortRows(rows, { key: "mySort", dir: "desc" }, "cards", 0);
    assert.deepEqual(sorted.map((r: any) => r.key), [1, 3, 2]);
    await runtime.setPluginEnabled(record.id, false);
    assert.equal(columns.isColumnSortable("mySort", "cards"), false);
    const unsorted = columns.sortRows(rows, { key: "mySort", dir: "desc" }, "cards", 0);
    assert.deepEqual(unsorted.map((r: any) => r.key), [1, 2, 3]);
});

test("checkForPluginUpdates refreshes URL-installed and built-in plugins, preserving sourceUrl and settings", async () => {
    const originalFetch = globalThis.fetch;
    try {
        const oldUrlSource = makePluginSource("Updatable Plugin", "", {
            name: "Updatable Plugin",
            version: "1.0.0",
            author: "Tester",
            description: "old",
        });
        const urlRecord = await runtime.installPluginSource(oldUrlSource, {
            filename: "updatable.js",
            sourceUrl: "https://example.test/plugins/updatable.js",
        });
        assert.equal(urlRecord.sourceUrl, "https://example.test/plugins/updatable.js");
        const oldBuiltinSource = makePluginSource("Hide Mouse Cursor", "", {
            name: "Hide Mouse Cursor",
            version: "1.0.0",
            author: "Tester",
            description: "old builtin",
        });
        const builtinRecord = await runtime.installPluginSource(oldBuiltinSource, { filename: "hide-mouse-cursor.js" });
        const newUrlSource = makePluginSource("Updatable Plugin", "", {
            name: "Updatable Plugin",
            version: "2.0.0",
            author: "Tester",
            description: "new",
        });
        const newBuiltinSource = makePluginSource("Hide Mouse Cursor", "", {
            name: "Hide Mouse Cursor",
            version: "9.9.9",
            author: "Tester",
            description: "new builtin",
        });
        const calls: string[] = [];
        globalThis.fetch = (async (input: any) => {
            const url = String(input);
            calls.push(url);
            const body = url.endsWith("/plugins/hide-mouse-cursor.js") ? newBuiltinSource : newUrlSource;
            return { ok: true, status: 200, text: async () => body };
        }) as any;
        const result = await runtime.checkForPluginUpdates();
        assert.equal(result.checked, 2);
        assert.equal(result.updated, 2);
        assert.equal(result.failed, 0);
        assert.equal(calls.some((url) => url === "https://example.test/plugins/updatable.js"), true);
        assert.equal(calls.some((url) => url.endsWith("/plugins/hide-mouse-cursor.js")), true);
        const records = runtime.getPlugins();
        const updatedUrl = records.find((p: any) => p.id === urlRecord.id);
        assert.equal(updatedUrl.version, "2.0.0");
        assert.equal(updatedUrl.code, newUrlSource);
        assert.equal(updatedUrl.sourceUrl, "https://example.test/plugins/updatable.js");
        const updatedBuiltin = records.find((p: any) => p.id === builtinRecord.id);
        assert.equal(updatedBuiltin.version, "9.9.9");
        assert.equal(updatedBuiltin.code, newBuiltinSource);
        // A second check fetches again but reports no changes.
        const again = await runtime.checkForPluginUpdates();
        assert.equal(again.updated, 0);
        assert.equal(again.failed, 0);
        // Failed downloads/validation are reported, not thrown.
        globalThis.fetch = (async () => ({ ok: false, status: 500, text: async () => "" })) as any;
        const failed = await runtime.checkForPluginUpdates();
        assert.equal(failed.failed, 2);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("settings panel and Tools menu APIs mount content and clean up on unload", async () => {
    (globalThis as any).__settingsMounted = 0;
    (globalThis as any).__settingsCleaned = 0;
    (globalThis as any).__menuClicks = 0;
    const record = await runtime.installPluginSource(
        makePluginSource(
            "Settings Plugin",
            `
                api.registerSettingsPanel((container, ctx) => {
                    globalThis.__settingsMounted = (globalThis.__settingsMounted || 0) + 1;
                    globalThis.__settingsCtx = { pluginId: ctx.pluginId, close: typeof ctx.close };
                    container.textContent = "inner-settings";
                    return () => { globalThis.__settingsCleaned = (globalThis.__settingsCleaned || 0) + 1; };
                });
                api.registerToolsMenu([
                    { id: "options", label: "Options…", testId: "menu-test-options", onSelect: () => { globalThis.__menuClicks = (globalThis.__menuClicks || 0) + 1; } },
                    { id: "toggle", label: "Enabled", checked: true, testId: "menu-test-toggle", onSelect: () => {} },
                ]);
            `,
        ),
        { filename: "settings.js" },
    );
    assert.equal(runtime.hasPluginSettings(record.id), true);
    const groups = runtime.getPluginToolsMenuGroups();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].pluginId, record.id);
    assert.equal(groups[0].pluginName, "Settings Plugin");
    assert.deepEqual(groups[0].items.map((item: any) => item.testId), ["menu-test-options", "menu-test-toggle"]);
    groups[0].items[0].onSelect();
    assert.equal((globalThis as any).__menuClicks, 1);
    const container: any = { textContent: "", children: [] };
    const cleanup = await runtime.mountPluginSettings(record.id, container, {
        pluginId: record.id,
        manifest: { name: "Settings Plugin", version: "1.0.0", author: "Tester", description: "Test plugin" },
        close: () => {},
    });
    assert.equal(container.textContent, "inner-settings");
    assert.equal((globalThis as any).__settingsMounted, 1);
    assert.deepEqual((globalThis as any).__settingsCtx, { pluginId: record.id, close: "function" });
    assert.equal(typeof cleanup, "function");
    cleanup();
    assert.equal((globalThis as any).__settingsCleaned, 1);

    // Legacy opener still works for pre-round-8 plugin code.
    (globalThis as any).__settingsOpened = 0;
    const legacy = await runtime.installPluginSource(
        makePluginSource(
            "Legacy Settings Plugin",
            "api.registerSettingsOpener(() => { globalThis.__settingsOpened = (globalThis.__settingsOpened || 0) + 1; });",
        ),
        { filename: "legacy-settings.js" },
    );
    assert.equal(await runtime.openPluginSettings(legacy.id), true);
    assert.equal((globalThis as any).__settingsOpened, 1);

    await runtime.setPluginEnabled(record.id, false);
    assert.equal(runtime.hasPluginSettings(record.id), false);
    assert.equal(
        runtime.getPluginToolsMenuGroups().some((group: any) => group.pluginId === record.id),
        false,
    );
    await runtime.setPluginEnabled(record.id, true);
    assert.equal(runtime.hasPluginSettings(record.id), true);
    assert.equal(
        runtime.getPluginToolsMenuGroups().some((group: any) => group.pluginId === record.id),
        true,
    );
    await runtime.deletePlugin(record.id);
    await runtime.deletePlugin(legacy.id);
    assert.equal(runtime.hasPluginSettings(record.id), false);
});
