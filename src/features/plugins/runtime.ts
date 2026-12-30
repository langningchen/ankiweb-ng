/**
 * Anki Web NG — browser JS plugin runtime.
 *
 * Desktop Anki add-ons are Python programs on top of PyQt6/QtWebEngine and
 * cannot run in a browser. This runtime instead implements a deliberately
 * small "browser JS plugin" format: a single-file ES module that exports an
 * optional `manifest` object and a `setup(ankiApi)` function (default export
 * or named `setup`). Plugins are stored in localStorage, loaded with dynamic
 * `import(blob: URL)`, and run in the page's own JS context (the same
 * privilege as the app itself — only install trusted code).
 *
 * See docs/PLUGINS.md for the author guide, API reference, event contract and
 * host wiring instructions.
 */
import { __t } from "@/i18n";
import { BUILTIN_PLUGINS, builtinPluginUrl, findBuiltinPluginEntry } from "./catalog";
import {
    __resetMediaSyncForTests,
    configureMediaSync,
    initMediaSync,
    notifyPluginsChanged,
} from "./mediaSync";

/* ==========================================================================
 * Constants & public types
 * ========================================================================== */

export const PLUGINS_STORAGE_KEY = "ankiweb-ng.plugins";
/** Version of the plugin API object passed to setup(api). */
export const PLUGIN_API_VERSION = "1.0.0";
/** Maximum plugin source size (UTF-8 bytes). */
export const MAX_PLUGIN_BYTES = 512 * 1024;
/** How long rpc() waits for window.__anki before rejecting. */
const DEFAULT_RPC_READY_TIMEOUT_MS = 5000;

/** Events the host is expected to emit (see docs/PLUGINS.md for wiring). */
export const PLUGIN_EVENTS = [
    "main:ready",
    "reviewer:show-question",
    "reviewer:show-answer",
    "card:rendered",
    "screen:opened",
    "profile:changed",
    "sync:finished",
] as const;

export type PluginErrorCode =
    | "empty"
    | "too_large"
    | "desktop_plugin"
    | "unsupported"
    | "syntax"
    | "invalid"
    | "setup"
    | "not_found"
    | "network"
    | "storage"
    | "unavailable";

export class PluginError extends Error {
    readonly code: PluginErrorCode;
    constructor(code: PluginErrorCode, message: string) {
        super(message);
        this.name = "PluginError";
        this.code = code;
    }
}

export interface PluginManifest {
    name: string;
    version: string;
    author: string;
    description: string;
}

/** Persisted plugin record (localStorage value entries). */
export interface PluginRecord {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    code: string;
    enabled: boolean;
    installedAt: number;
    /** Original http(s) URL for URL-installed plugins (used by Check for Updates). */
    sourceUrl?: string;
}

export interface PluginErrorInfo {
    pluginId: string;
    name: string;
    message: string;
    at: number;
}

export type PluginTone = "info" | "success" | "error";

export type PluginEventHandler = (payload: unknown) => void;

/** Context passed to plugin-registered card template field filters (e.g. fsrs-D). */
export interface PluginFieldFilterContext {
    /** Lower-cased filter name, e.g. "fsrs-d". */
    filter: string;
    /** Field name the filter was applied to (may be empty for filter-only expressions). */
    fieldName: string;
    /** Text produced so far by the core's built-in filters. */
    currentText: string;
    /** Card currently being rendered, when known. */
    cardId?: number;
    /** Which card side is being rendered. */
    side?: "question" | "answer";
}

/** Handler for a plugin field filter; returns replacement text (null/undefined keeps currentText). */
export type PluginFieldFilterHandler = (context: PluginFieldFilterContext) => string | null | undefined;

/** Optional async hook run before a card is rendered, so filters can prefetch data for cardId. */
export type PluginFieldFilterPreparer = (context: { cardId?: number }) => Promise<void> | void;

/** Context for plugin-provided Browser column sort values (client-side sorting). */
export interface PluginBrowserSortContext {
    /** Sort key (lower-case/identity supplied by the plugin). */
    key: string;
    mode: "cards" | "notes";
    daysElapsed: number;
    /** Browse RowModel: { card?, cards, note, ... }. */
    row: unknown;
}

/** Returns a comparable value for a plugin browser column sort key. */
export type PluginBrowserSortValue = (context: PluginBrowserSortContext) => string | number;

/** Opens the plugin's own settings UI (legacy; prefer registerSettingsPanel). */
export type PluginSettingsOpener = () => void | Promise<void>;

/** One entry contributed by a plugin to the host Tools menu. */
export interface PluginMenuItem {
    id: string;
    label: string;
    checked?: boolean;
    disabled?: boolean;
    /** Optional data-testid for the rendered menu item. */
    testId?: string;
    onSelect: () => void;
}

export interface PluginMenuGroup {
    pluginId: string;
    pluginName: string;
    items: PluginMenuItem[];
}

export interface PluginSettingsContext {
    pluginId: string;
    manifest: PluginManifest;
    /** Close the host settings window. */
    close: () => void;
}

/** Renders plugin-specific settings into the host-provided container. */
export type PluginSettingsRenderer = (
    container: HTMLElement,
    context: PluginSettingsContext,
) => void | (() => void) | Promise<void | (() => void)>;

export interface AnkiCoreLike {
    rpc?: <T = unknown>(service: string, method: string, request?: unknown) => Promise<T>;
    getState?: () => unknown;
    [key: string]: unknown;
}

/** The object passed to a plugin's setup(ankiApi). */
export interface AnkiPluginApi {
    /** Plugin API version (PLUGIN_API_VERSION). */
    readonly version: string;
    /** Id of the installed plugin record. */
    readonly pluginId: string;
    /** Resolved manifest (name/version/author/description, never undefined). */
    readonly manifest: PluginManifest;
    /** window.__anki when the real core is ready, otherwise null. */
    readonly anki: AnkiCoreLike | null;
    /** Call an Anki core RPC method. Waits briefly for window.__anki, then rejects. */
    rpc<T = unknown>(service: string, method: string, request?: unknown): Promise<T>;
    /** Show a toast. Prefers window.__ankiUi.notify, falls back to a DOM toast. */
    notify(text: string, tone?: PluginTone): void;
    /** Open a host dialog by kind (same kinds the app's DialogLayer accepts). */
    openDialog(kind: string, params?: Record<string, unknown>): void;
    /** Open a host child window ("add" | "browse" | "stats" | "deckOptions"). */
    openWindow(kind: string, params?: Record<string, unknown>): void;
    /** Ask the host to refresh collection data. */
    refresh(): void;
    /** Current profile id from window.__anki.getState(), or null. */
    getProfileId(): string | null;
    /** window.__anki.getState(), or null when the core is unavailable. */
    getState(): unknown;
    /** Subscribe to a host/plugin event. Returns an unsubscribe function. */
    on(event: string, handler: PluginEventHandler): () => void;
    /** Emit an event to all subscribers (including other plugins). */
    emit(event: string, payload?: unknown): void;
    /** Inject a <style> element into the page; removed when the plugin is unloaded. */
    addGlobalStyle(css: string): () => void;
    /** Register CSS for card rendering (read via getPluginCardCss()). */
    addCardStyle(css: string): () => void;
    /** Register JS for card rendering (read via getPluginCardScripts()). */
    addCardScript(js: string): () => void;
    /** Register a custom card-template filter (e.g. "fsrs-D") resolved at render time. */
    registerFieldFilter(name: string, handler: PluginFieldFilterHandler): () => void;
    /** Register an async preparer called before each card render (prefetch data for filters). */
    registerFieldFilterPreparer(handler: PluginFieldFilterPreparer): () => void;
    /** Register a client-side sort value for an extra Browser column key (see browse columns). */
    registerBrowserSortValue(key: string, handler: PluginBrowserSortValue): () => void;
    /** Register a renderer for this plugin's settings (rendered inside the host settings window). */
    registerSettingsPanel(renderer: PluginSettingsRenderer): () => void;
    /** Register items shown under Tools → <plugin name> (grouped per plugin). */
    registerToolsMenu(items: PluginMenuItem[]): () => void;
    /** Open this plugin's unified host settings window. */
    openSettings(): void;
    /** Legacy: register an opener for the plugin's own settings UI. */
    registerSettingsOpener(opener: PluginSettingsOpener): () => void;
}

export type PluginSetupFn = (api: AnkiPluginApi) => unknown | Promise<unknown>;

export interface PluginModuleShape {
    manifest?: unknown;
    default?: unknown;
    setup?: unknown;
    [key: string]: unknown;
}

export type PluginModuleLoader = (code: string, context: { pluginId: string }) => Promise<PluginModuleShape>;

export interface AnkiWebPluginsBridge {
    version: string;
    emit: (event: string, payload?: unknown) => void;
    on: (event: string, handler: PluginEventHandler) => () => void;
    getPlugins: () => PluginRecord[];
    getErrors: () => PluginErrorInfo[];
}

declare global {
    interface Window {
        /**
         * Host <-> plugin event bridge (also callable from the host):
         *   window.ankiWebPlugins?.emit("main:ready", { ... })
         */
        ankiWebPlugins?: AnkiWebPluginsBridge;
    }
}

/* ==========================================================================
 * Environment helpers
 * ========================================================================== */

interface PluginUiHooks {
    navigate?: (screen: string, params?: Record<string, unknown>) => void;
    /** Dispatch the host reviewer "show question" action (answer -> question). */
    reviewerShowQuestion?: () => void;
    /** Trigger the host's normal sync flow (works without the toolbar button). */
    syncNow?: () => void;
    openDialog?: (dialog: string, params?: Record<string, unknown>) => void;
    openWindow?: (kind: string, params?: Record<string, unknown>) => void;
    refresh?: () => void;
    notify?: (text: string, tone?: string) => void;
}

interface PluginWindowLike {
    __anki?: unknown;
    __ankiUi?: PluginUiHooks;
    ankiWebPlugins?: AnkiWebPluginsBridge;
    location?: { href?: string };
    [key: string]: unknown;
}

function getWindow(): PluginWindowLike | null {
    if (typeof window !== "undefined") return window as unknown as PluginWindowLike;
    const g = globalThis as unknown as { window?: PluginWindowLike };
    return g.window ?? null;
}

function getDocument(): Document | null {
    if (typeof document !== "undefined") return document;
    const g = globalThis as unknown as { document?: Document };
    return g.document ?? null;
}

function getStorage(): Storage | null {
    try {
        if (typeof localStorage !== "undefined" && localStorage) return localStorage;
    } catch {
        /* Accessing localStorage can throw in some privacy modes. */
    }
    const g = globalThis as unknown as { localStorage?: Storage };
    try {
        return g.localStorage ?? null;
    } catch {
        return null;
    }
}

function errorMessage(err: unknown): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === "string") return err;
    if (err && typeof err === "object" && "message" in err) {
        const value = (err as { message?: unknown }).message;
        if (typeof value === "string" && value) return value;
    }
    try {
        return String(err);
    } catch {
        return "unknown error";
    }
}

function utf8ByteLength(text: string): number {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
    if (typeof Blob !== "undefined") return new Blob([text]).size;
    return text.length;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getAnkiCore(): AnkiCoreLike | null {
    const w = getWindow();
    const core = w?.__anki;
    if (!core || (typeof core !== "object" && typeof core !== "function")) return null;
    return core as AnkiCoreLike;
}

function getAnkiState(): Record<string, unknown> | null {
    const core = getAnkiCore();
    if (!core || typeof core.getState !== "function") return null;
    try {
        const state = core.getState();
        return state && typeof state === "object" ? (state as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/* ==========================================================================
 * Storage
 * ========================================================================== */

function sanitizeRecord(raw: unknown): PluginRecord | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id.trim()) return null;
    if (typeof r.code !== "string" || !r.code.trim()) return null;
    return {
        id: r.id,
        name: typeof r.name === "string" && r.name.trim() ? r.name : __t("未命名插件"),
        version: typeof r.version === "string" && r.version.trim() ? r.version : "0.0.0",
        author: typeof r.author === "string" ? r.author : "",
        description: typeof r.description === "string" ? r.description : "",
        code: r.code,
        enabled: r.enabled !== false,
        installedAt: typeof r.installedAt === "number" && Number.isFinite(r.installedAt) ? r.installedAt : 0,
        ...(typeof r.sourceUrl === "string" && r.sourceUrl.trim() ? { sourceUrl: r.sourceUrl.trim() } : {}),
    };
}

/** Read the persisted plugin list (always from localStorage; corrupted data is ignored). */
export function getPlugins(): PluginRecord[] {
    const storage = getStorage();
    if (!storage) return [];
    let raw: string | null = null;
    try {
        raw = storage.getItem(PLUGINS_STORAGE_KEY);
    } catch {
        return [];
    }
    if (!raw) return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    const out: PluginRecord[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
        const record = sanitizeRecord(item);
        if (record && !seen.has(record.id)) {
            seen.add(record.id);
            out.push(record);
        }
    }
    return out;
}

let suppressPluginsMediaPush = false;

function writePlugins(plugins: PluginRecord[]): void {
    const storage = getStorage();
    if (!storage) throw new PluginError("storage", __t("无法访问本地存储，插件无法保存。"));
    try {
        storage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(plugins));
    } catch (err) {
        throw new PluginError("storage", __t("无法保存插件到本地存储：{detail}", { detail: errorMessage(err) }));
    }
    if (!suppressPluginsMediaPush) {
        try {
            notifyPluginsChanged(plugins);
        } catch {
            /* media sync is best-effort; never block plugin management */
        }
    }
}

let storageSyncListener: { handler: (event: { key?: string | null }) => void } | null = null;

/** Keep this window's loaded plugins in sync when another window changes the plugin registry. */
async function syncPluginsFromStorage(): Promise<void> {
    const records = getPlugins();
    const byId = new Map(records.map((record) => [record.id, record]));
    for (const [id, state] of [...loaded]) {
        const record = byId.get(id);
        if (!record || !record.enabled || record.code !== state.record.code) {
            await unloadPlugin(id, { clearError: false });
        }
    }
    for (const id of [...pluginErrors.keys()]) {
        if (!byId.has(id)) pluginErrors.delete(id);
    }
    for (const record of records) {
        if (!record.enabled) continue;
        if (loaded.has(record.id) || pendingLoads.has(record.id)) continue;
        await loadPluginRecord(record);
    }
    notifyChange();
}

function ensurePluginStorageSync(): void {
    if (storageSyncListener) return;
    const w = getWindow();
    const add = (w as unknown as { addEventListener?: (type: string, fn: (event: { key?: string | null }) => void) => void } | null)?.addEventListener;
    if (!w || typeof add !== "function") return;
    const handler = (event: { key?: string | null }) => {
        if (!event || event.key !== PLUGINS_STORAGE_KEY || !initialized) return;
        void syncPluginsFromStorage();
    };
    add.call(w, "storage", handler);
    storageSyncListener = { handler };
}

/** Refresh installed built-in plugins (including legacy pre-English names) to the shipped version. */
async function migrateBuiltinPluginRecords(records: PluginRecord[]): Promise<boolean> {
    const w = getWindow();
    const href = w?.location?.href;
    if (!href) return false;
    let origin: string;
    try {
        origin = new URL(href).origin;
    } catch {
        return false;
    }
    const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
    const baseUrl = env?.BASE_URL || "/";
    let changed = false;
    for (const record of records) {
        const entry = findBuiltinPluginEntry(record.name);
        if (!entry) continue;
        if (record.name === entry.name && record.version === entry.version) continue;
        let code = "";
        try {
            const response = await fetch(builtinPluginUrl(entry, origin, baseUrl), { cache: "no-store" });
            if (!response.ok) continue;
            code = await response.text();
        } catch {
            continue;
        }
        if (!code.trim()) continue;
        try {
            assertNotDesktopPlugin(code, entry.file);
            if (utf8ByteLength(code) > MAX_PLUGIN_BYTES) continue;
            const mod = await moduleLoader(code, { pluginId: record.id });
            if (!extractSetup(mod)) continue;
            const rawManifest = extractRawManifest(mod);
            if (rawManifest !== undefined && (rawManifest === null || typeof rawManifest !== "object" || Array.isArray(rawManifest))) {
                continue;
            }
            const manifest = resolveManifest(rawManifest, { name: entry.name });
            const next = {
                name: manifest.name,
                version: manifest.version,
                author: manifest.author,
                description: manifest.description,
                code,
            };
            if (
                record.name === next.name &&
                record.version === next.version &&
                record.author === next.author &&
                record.description === next.description &&
                record.code === next.code
            ) {
                continue;
            }
            record.name = next.name;
            record.version = next.version;
            record.author = next.author;
            record.description = next.description;
            record.code = next.code;
            changed = true;
        } catch (err) {
            console.warn(`[plugins] failed to refresh built-in plugin "${entry.name}":`, err);
        }
    }
    return changed;
}

export interface PluginUpdateResult {
    /** Installed plugins with a known update source that were checked. */
    checked: number;
    /** Plugins updated to a newer/different source. */
    updated: number;
    /** Plugins whose update source failed to fetch or validate. */
    failed: number;
}

/** Check built-in plugins (shipped under /plugins) and URL-installed plugins for updates. */
export async function checkForPluginUpdates(): Promise<PluginUpdateResult> {
    const result: PluginUpdateResult = { checked: 0, updated: 0, failed: 0 };
    const records = getPlugins();
    const w = getWindow();
    const href = w?.location?.href;
    if (!href) return result;
    let origin: string;
    try {
        origin = new URL(href).origin;
    } catch {
        return result;
    }
    const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
    const baseUrl = env?.BASE_URL || "/";
    for (const record of records) {
        const entry = findBuiltinPluginEntry(record.name);
        let url: string | null = null;
        let filename = "plugin.js";
        if (entry) {
            url = builtinPluginUrl(entry, origin, baseUrl);
            filename = entry.file;
        } else if (record.sourceUrl) {
            try {
                const parsed = new URL(record.sourceUrl, href);
                if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                    url = parsed.toString();
                    filename = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() || "plugin.js");
                }
            } catch {
                url = null;
            }
        }
        if (!url) continue;
        result.checked += 1;
        let code = "";
        try {
            const response = await fetch(url, {
                method: "GET",
                headers: { Accept: "text/javascript, application/javascript, text/plain, */*" },
                credentials: "omit",
                cache: "no-store",
            });
            if (!response.ok) {
                result.failed += 1;
                continue;
            }
            code = await response.text();
        } catch {
            result.failed += 1;
            continue;
        }
        if (!code.trim() || code === record.code) continue;
        try {
            assertNotDesktopPlugin(code, filename);
            if (utf8ByteLength(code) > MAX_PLUGIN_BYTES) {
                result.failed += 1;
                continue;
            }
            const mod = await moduleLoader(code, { pluginId: record.id });
            if (!extractSetup(mod)) {
                result.failed += 1;
                continue;
            }
            const rawManifest = extractRawManifest(mod);
            if (rawManifest !== undefined && (rawManifest === null || typeof rawManifest !== "object" || Array.isArray(rawManifest))) {
                result.failed += 1;
                continue;
            }
            const manifest = resolveManifest(rawManifest, { name: record.name });
            record.name = manifest.name;
            record.version = manifest.version;
            record.author = manifest.author;
            record.description = manifest.description;
            record.code = code;
            result.updated += 1;
        } catch {
            result.failed += 1;
        }
    }
    if (result.updated > 0) {
        writePlugins(records);
        if (initialized) {
            const byId = new Map(records.map((record) => [record.id, record]));
            for (const [id, state] of [...loaded]) {
                const record = byId.get(id);
                if (!record || !record.enabled || record.code !== state.record.code) {
                    await unloadPlugin(id, { clearError: false });
                }
            }
            for (const record of records) {
                if (!record.enabled) continue;
                if (loaded.has(record.id) || pendingLoads.has(record.id)) continue;
                await loadPluginRecord(record);
            }
        }
        notifyChange();
    }
    return result;
}

/** Replace the local plugin registry with records pulled from media sync. */
async function applySyncedPlugins(records: PluginRecord[]): Promise<void> {
    const clean: PluginRecord[] = [];
    const seen = new Set<string>();
    for (const raw of records) {
        const record = sanitizeRecord(raw);
        if (record && !seen.has(record.id)) {
            seen.add(record.id);
            clean.push(record);
        }
    }
    await migrateBuiltinPluginRecords(clean);
    suppressPluginsMediaPush = true;
    try {
        if (!initialized) {
            // Startup pull happens before initPlugins loads plugins.
            writePlugins(clean);
            notifyChange();
            return;
        }
        const remoteById = new Map(clean.map((record) => [record.id, record]));
        for (const [id, state] of [...loaded]) {
            const record = remoteById.get(id);
            if (!record || !record.enabled || record.code !== state.record.code) {
                await unloadPlugin(id, { clearError: false });
            }
        }
        for (const id of [...pluginErrors.keys()]) {
            if (!remoteById.has(id)) pluginErrors.delete(id);
        }
        writePlugins(clean);
        for (const record of clean) {
            if (!record.enabled) continue;
            if (loaded.has(record.id) || pendingLoads.has(record.id)) continue;
            await loadPluginRecord(record);
        }
        notifyChange();
    } finally {
        suppressPluginsMediaPush = false;
    }
}

/** Re-run loaded plugins so they re-read settings that arrived through sync. */
async function reloadLoadedPluginsForSettings(): Promise<void> {
    if (!initialized) return;
    const ids = [...loaded.keys()];
    if (ids.length === 0) return;
    for (const id of ids) await unloadPlugin(id, { clearError: false });
    const byId = new Map(getPlugins().map((plugin) => [plugin.id, plugin]));
    for (const id of ids) {
        const record = byId.get(id);
        if (record && record.enabled) await loadPluginRecord(record);
    }
    notifyChange();
}

function generatePluginId(existing: PluginRecord[]): string {
    const used = new Set(existing.map((p) => p.id));
    for (let attempt = 0; attempt < 16; attempt++) {
        const rand = Math.random().toString(36).slice(2, 8);
        const id = `plugin-${Date.now().toString(36)}-${rand}`;
        if (!used.has(id)) return id;
    }
    let n = existing.length;
    while (used.has(`plugin-${Date.now().toString(36)}-${n}`)) n++;
    return `plugin-${Date.now().toString(36)}-${n}`;
}

/* ==========================================================================
 * Errors, loading state, subscriptions
 * ========================================================================== */

interface LoadedPlugin {
    record: PluginRecord;
    manifest: PluginManifest;
    disposers: Array<() => void>;
    dispose: (() => unknown) | null;
    api: AnkiPluginApi | null;
}

const loaded = new Map<string, LoadedPlugin>();
const pendingLoads = new Map<string, Promise<void>>();
const pluginErrors = new Map<string, { message: string; at: number }>();
const changeListeners = new Set<() => void>();
let initPromise: Promise<void> | null = null;
let initialized = false;

const apiConfig = {
    rpcReadyTimeoutMs: DEFAULT_RPC_READY_TIMEOUT_MS,
};

function notifyChange(): void {
    for (const listener of [...changeListeners]) {
        try {
            listener();
        } catch (err) {
            console.error("[plugins] change listener failed:", err);
        }
    }
}

/** Subscribe to runtime changes (install/delete/toggle/load state). */
export function subscribePlugins(listener: () => void): () => void {
    changeListeners.add(listener);
    return () => {
        changeListeners.delete(listener);
    };
}

export function isPluginLoaded(id: string): boolean {
    return loaded.has(id);
}

export function getPluginError(id: string): string | null {
    return pluginErrors.get(id)?.message ?? null;
}

export function getPluginErrors(): PluginErrorInfo[] {
    const plugins = getPlugins();
    const nameById = new Map(plugins.map((p) => [p.id, p.name]));
    return [...pluginErrors.entries()].map(([pluginId, info]) => ({
        pluginId,
        name: nameById.get(pluginId) ?? pluginId,
        message: info.message,
        at: info.at,
    }));
}

/* ==========================================================================
 * Event bus
 * ========================================================================== */

const eventListeners = new Map<string, Set<PluginEventHandler>>();

export function onPluginEvent(event: string, handler: PluginEventHandler): () => void {
    if (typeof handler !== "function") return () => undefined;
    let set = eventListeners.get(event);
    if (!set) {
        set = new Set();
        eventListeners.set(event, set);
    }
    set.add(handler);
    return () => {
        const current = eventListeners.get(event);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) eventListeners.delete(event);
    };
}

export function emitPluginEvent(event: string, payload?: unknown): void {
    const set = eventListeners.get(event);
    if (!set || set.size === 0) return;
    for (const handler of [...set]) {
        try {
            handler(payload);
        } catch (err) {
            console.error(`[plugins] handler for event "${event}" failed:`, err);
        }
    }
}

/* ==========================================================================
 * Card injection registry (read by cardHtml / preview wiring)
 * ========================================================================== */

interface CardEntry {
    pluginId: string;
    content: string;
}

const cardCssEntries: CardEntry[] = [];
const cardScriptEntries: CardEntry[] = [];

interface FieldFilterEntry {
    pluginId: string;
    name: string;
    handler: PluginFieldFilterHandler;
}

const fieldFilterEntries: FieldFilterEntry[] = [];
const fieldFilterPreparers: Array<{ pluginId: string; handler: PluginFieldFilterPreparer }> = [];
const browserSortEntries: Array<{ pluginId: string; key: string; handler: PluginBrowserSortValue }> = [];
const settingsOpeners = new Map<string, PluginSettingsOpener>();
const settingsRenderers = new Map<string, PluginSettingsRenderer>();
const pluginToolsMenus = new Map<string, PluginMenuGroup>();

function registerPluginBrowserSortValue(pluginId: string, rawKey: string, handler: PluginBrowserSortValue): () => void {
    const key = rawKey.trim();
    const entry = { pluginId, key, handler };
    browserSortEntries.push(entry);
    return () => {
        const index = browserSortEntries.lastIndexOf(entry);
        if (index >= 0) browserSortEntries.splice(index, 1);
    };
}

/** Look up the most recently registered plugin sort value handler for a key. */
export function getPluginBrowserSortValue(key: string): PluginBrowserSortValue | null {
    for (let i = browserSortEntries.length - 1; i >= 0; i -= 1) {
        if (browserSortEntries[i].key === key) return browserSortEntries[i].handler;
    }
    return null;
}

/** Whether the loaded plugin registered a settings panel (or legacy opener). */
export function hasPluginSettings(id: string): boolean {
    return settingsRenderers.has(id) || settingsOpeners.has(id);
}

/** Tools-menu groups contributed by loaded plugins, sorted by plugin name. */
export function getPluginToolsMenuGroups(): PluginMenuGroup[] {
    return [...pluginToolsMenus.values()]
        .filter((group) => group.items.length > 0)
        .sort((a, b) => a.pluginName.toLowerCase().localeCompare(b.pluginName.toLowerCase()));
}

/** Mount a plugin's settings renderer into the host-provided container. */
export async function mountPluginSettings(
    id: string,
    container: HTMLElement,
    context: PluginSettingsContext,
): Promise<(() => void) | null> {
    const renderer = settingsRenderers.get(id);
    if (renderer) {
        const result = await renderer(container, context);
        return typeof result === "function" ? result : () => {};
    }
    const opener = settingsOpeners.get(id);
    if (opener) {
        await opener();
        return () => {};
    }
    return null;
}

/** Invoke the plugin's registered settings opener; returns false when none is registered. */
export async function openPluginSettings(id: string): Promise<boolean> {
    const renderer = settingsRenderers.get(id);
    if (renderer) return true;
    const opener = settingsOpeners.get(id);
    if (!opener) return false;
    await opener();
    return true;
}

/** Register a plugin-provided template field filter (internal; use api.registerFieldFilter). */
function registerPluginFieldFilter(pluginId: string, rawName: string, handler: PluginFieldFilterHandler): () => void {
    const name = rawName.trim().toLowerCase();
    const entry: FieldFilterEntry = { pluginId, name, handler };
    fieldFilterEntries.push(entry);
    return () => {
        const index = fieldFilterEntries.lastIndexOf(entry);
        if (index >= 0) fieldFilterEntries.splice(index, 1);
    };
}

/** Run all registered field-filter preparers (best effort, never throws). */
export async function preparePluginFieldFilters(context: { cardId?: number } = {}): Promise<void> {
    if (fieldFilterPreparers.length === 0) return;
    await Promise.all(
        fieldFilterPreparers.map(async (entry) => {
            try {
                await entry.handler(context);
            } catch (err) {
                console.warn("[plugins] field filter preparer failed:", err);
            }
        }),
    );
}

/** Apply plugin-registered filters (in template order) to a partial replacement. */
export function applyPluginFieldFilters(
    filters: string[],
    currentText: string,
    fieldName: string,
    context: { cardId?: number; side?: "question" | "answer" } = {},
): string {
    let text = currentText;
    for (const raw of filters) {
        const name = String(raw ?? "").trim().toLowerCase();
        if (!name) continue;
        const entry = [...fieldFilterEntries].reverse().find((item) => item.name === name);
        if (!entry) continue;
        try {
            const out = entry.handler({
                filter: name,
                fieldName,
                currentText: text,
                ...(context.cardId !== undefined ? { cardId: context.cardId } : {}),
                ...(context.side !== undefined ? { side: context.side } : {}),
            });
            if (typeof out === "string") text = out;
        } catch (err) {
            console.error(`[plugins] field filter "${name}" failed:`, err);
        }
    }
    return text;
}

/** Combined CSS registered by all loaded plugins via api.addCardStyle(css). */
export function getPluginCardCss(): string {
    return cardCssEntries.map((entry) => entry.content).join("\n");
}

/** JS snippets registered by all loaded plugins via api.addCardScript(js). */
export function getPluginCardScripts(): string[] {
    return cardScriptEntries.map((entry) => entry.content);
}

/** Execute the card scripts registered by loaded plugins in the current document.
 *  Called by the reviewer after each card render/flip (React's JSX <script> tags
 *  do not execute, so scripts are appended as real DOM elements). */
export function runPluginCardScripts(): void {
    if (typeof document === "undefined") return;
    for (const entry of cardScriptEntries) {
        try {
            const el = document.createElement("script");
            el.textContent = entry.content;
            document.body.appendChild(el);
            el.remove();
        } catch (err) {
            console.warn("[plugins] card script failed", err);
        }
    }
}

/* ==========================================================================
 * Host notifications, global styles
 * ========================================================================== */

function hostNotify(text: unknown, tone: PluginTone = "info"): void {
    const message = String(text ?? "");
    const w = getWindow();
    const uiNotify = w?.__ankiUi?.notify;
    if (typeof uiNotify === "function") {
        try {
            uiNotify(message, tone);
            return;
        } catch (err) {
            console.error("[plugins] host notify failed:", err);
        }
    }
    const doc = getDocument();
    if (doc && doc.body && typeof doc.createElement === "function") {
        try {
            const el = doc.createElement("div");
            el.className = "anki-plugin-toast";
            el.setAttribute("data-anki-plugin-toast", tone);
            el.setAttribute("role", tone === "error" ? "alert" : "status");
            el.textContent = message;
            const bg = tone === "error" ? "#b91c1c" : tone === "success" ? "#166534" : "#1f2937";
            el.style.cssText = [
                "position:fixed",
                "left:50%",
                "bottom:24px",
                "transform:translateX(-50%)",
                "z-index:2147483000",
                "max-width:min(520px,calc(100vw - 32px))",
                "padding:8px 14px",
                "border-radius:6px",
                "font:12px/1.5 var(--font-ui,system-ui,sans-serif)",
                `background:${bg}`,
                "color:#fff",
                "box-shadow:0 6px 20px rgba(0,0,0,.28)",
                "pointer-events:none",
                "word-break:break-word",
            ].join(";");
            doc.body.appendChild(el);
            const timer = setTimeout(() => {
                try {
                    el.remove();
                } catch {
                    /* ignore */
                }
            }, 3200);
            (timer as unknown as { unref?: () => void })?.unref?.();
            return;
        } catch (err) {
            console.error("[plugins] DOM toast failed:", err);
        }
    }
    if (typeof console !== "undefined") console.info(`[plugin] ${message}`);
}

function createGlobalStyleElement(css: string, pluginId: string): () => void {
    const doc = getDocument();
    let el: HTMLStyleElement | null = null;
    if (doc && doc.head && typeof doc.createElement === "function") {
        el = doc.createElement("style");
        el.setAttribute("data-anki-plugin", pluginId);
        el.textContent = css;
        doc.head.appendChild(el);
    }
    return () => {
        if (!el) return;
        try {
            if (typeof el.remove === "function") el.remove();
            else el.parentNode?.removeChild(el);
        } catch {
            /* ignore */
        }
        el = null;
    };
}

/* ==========================================================================
 * Module loading
 * ========================================================================== */

function isNodeRuntime(): boolean {
    const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
    return !!(proc && proc.versions && proc.versions.node);
}

async function defaultPluginModuleLoader(code: string): Promise<PluginModuleShape> {
    // Browsers load plugins through a blob: URL (revoked as soon as the import
    // settles, before setup() runs). Node's ESM loader — used by the unit tests
    // — cannot import blob: URLs, so it uses a data: URL with the same code.
    const canUseBlob =
        !isNodeRuntime() &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function" &&
        typeof Blob !== "undefined";
    if (canUseBlob) {
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        try {
            return (await import(/* @vite-ignore */ url)) as PluginModuleShape;
        } finally {
            try {
                URL.revokeObjectURL(url);
            } catch {
                /* ignore */
            }
        }
    }
    const dataUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;
    return (await import(/* @vite-ignore */ dataUrl)) as PluginModuleShape;
}

let moduleLoader: PluginModuleLoader = defaultPluginModuleLoader;

/** Test hook: replace the module loader (pass null to restore the browser loader). */
export function __setPluginModuleLoader(loader: PluginModuleLoader | null): void {
    moduleLoader = loader ?? defaultPluginModuleLoader;
}

/** Test hook: adjust how long rpc() waits for window.__anki. */
export function __setPluginRpcReadyTimeoutForTests(ms: number): void {
    apiConfig.rpcReadyTimeoutMs = Math.max(0, Number(ms) || 0);
}

/* ==========================================================================
 * Manifest / setup extraction
 * ========================================================================== */

function cleanText(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function resolveManifest(raw: unknown, fallback: Partial<PluginManifest> & { name?: string }): PluginManifest {
    const m = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return {
        name: cleanText(m.name) || cleanText(fallback.name) || __t("未命名插件"),
        version: cleanText(m.version) || cleanText(fallback.version) || "0.0.0",
        author: cleanText(m.author) || cleanText(fallback.author),
        description: cleanText(m.description) || cleanText(fallback.description),
    };
}

function extractRawManifest(mod: PluginModuleShape): unknown {
    if (mod.manifest !== undefined) return mod.manifest;
    const def = mod.default;
    if (def && typeof def === "object" && (def as Record<string, unknown>).manifest !== undefined) {
        return (def as Record<string, unknown>).manifest;
    }
    return undefined;
}

function extractSetup(mod: PluginModuleShape): PluginSetupFn | null {
    if (typeof mod.default === "function") return mod.default as PluginSetupFn;
    if (typeof mod.setup === "function") return mod.setup as PluginSetupFn;
    const def = mod.default;
    if (def && typeof def === "object" && typeof (def as Record<string, unknown>).setup === "function") {
        return (def as { setup: PluginSetupFn }).setup;
    }
    return null;
}

function filenameToName(filename: string | undefined): string {
    const base = String(filename ?? "").split(/[\\/]/).pop() ?? "";
    return base.replace(/\.(js|mjs|javascript)$/i, "").trim();
}

const DESKTOP_EXTENSIONS = [".ankiaddon", ".zip", ".py"];
const DESKTOP_CODE_PATTERN = /python|pyqt|qtwebengine|ankiaddon|\baqt\b/i;

function isDesktopAddonFilename(filename: string | undefined): boolean {
    const lower = String(filename ?? "").toLowerCase();
    return DESKTOP_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function assertNotDesktopPlugin(code: string, filename?: string): void {
    const name = String(filename ?? "");
    if (isDesktopAddonFilename(name)) {
        throw new PluginError(
            "desktop_plugin",
            __t(
                "「{filename}」是 Anki 桌面版插件（Python/Qt 或 .ankiaddon 压缩包），无法在浏览器中运行。请安装浏览器 JS 插件（单文件 ES module，.js/.mjs）；详见 docs/PLUGINS.md。",
                { filename: name },
            ),
        );
    }
    const match = code.match(DESKTOP_CODE_PATTERN);
    if (match) {
        throw new PluginError(
            "desktop_plugin",
            __t(
                "插件代码含有桌面版插件标识（{marker}，依赖 Python/PyQt），无法在浏览器中运行。浏览器插件必须是纯 JavaScript ES module；详见 docs/PLUGINS.md。",
                { marker: match[0] },
            ),
        );
    }
}

/* ==========================================================================
 * Loading / unloading plugins
 * ========================================================================== */

async function waitForAnkiCore(timeoutMs: number): Promise<AnkiCoreLike> {
    const existing = getAnkiCore();
    if (existing) return existing;
    const deadline = Date.now() + Math.max(0, timeoutMs);
    while (Date.now() < deadline) {
        await delay(Math.min(50, Math.max(1, deadline - Date.now())));
        const core = getAnkiCore();
        if (core) return core;
    }
    throw new PluginError("unavailable", __t("Anki 核心尚未就绪（可能是演示模式或仍在加载），无法调用 rpc。"));
}

function createPluginApi(record: PluginRecord, state: LoadedPlugin): AnkiPluginApi {
    const registerDisposer = (disposer: () => void): (() => void) => {
        let disposed = false;
        state.disposers.push(disposer);
        return () => {
            if (disposed) return;
            disposed = true;
            const index = state.disposers.indexOf(disposer);
            if (index >= 0) state.disposers.splice(index, 1);
            try {
                disposer();
            } catch (err) {
                console.error("[plugins] disposer failed:", err);
            }
        };
    };

    const api: AnkiPluginApi = {
        version: PLUGIN_API_VERSION,
        pluginId: record.id,
        get manifest(): PluginManifest {
            return { ...state.manifest };
        },
        get anki(): AnkiCoreLike | null {
            return getAnkiCore();
        },
        async rpc<T = unknown>(service: string, method: string, request?: unknown): Promise<T> {
            const core = await waitForAnkiCore(apiConfig.rpcReadyTimeoutMs);
            if (typeof core.rpc !== "function") {
                throw new PluginError("unavailable", __t("Anki 核心尚未就绪，无法调用 rpc。"));
            }
            return (await core.rpc<T>(service, method, request)) as T;
        },
        notify(text: string, tone?: PluginTone): void {
            hostNotify(text, tone ?? "info");
        },
        openDialog(kind: string, params?: Record<string, unknown>): void {
            const ui = getWindow()?.__ankiUi;
            if (!ui || typeof ui.openDialog !== "function") {
                throw new PluginError("unavailable", __t("当前环境不支持打开对话框。"));
            }
            ui.openDialog(kind, params ?? {});
        },
        openWindow(kind: string, params?: Record<string, unknown>): void {
            const ui = getWindow()?.__ankiUi;
            if (ui && typeof ui.openWindow === "function") {
                ui.openWindow(kind, params ?? {});
                return;
            }
            if (ui && typeof ui.navigate === "function") {
                ui.navigate(kind, params ?? {});
                return;
            }
            throw new PluginError("unavailable", __t("当前环境不支持打开窗口。"));
        },
        refresh(): void {
            const ui = getWindow()?.__ankiUi;
            if (ui && typeof ui.refresh === "function") ui.refresh();
        },
        getProfileId(): string | null {
            const state = getAnkiState();
            return state && typeof state.profileId === "string" ? state.profileId : null;
        },
        getState(): unknown {
            return getAnkiState();
        },
        on(event: string, handler: PluginEventHandler): () => void {
            const off = onPluginEvent(event, handler);
            return registerDisposer(off);
        },
        emit(event: string, payload?: unknown): void {
            emitPluginEvent(event, payload);
        },
        addGlobalStyle(css: string): () => void {
            const remove = createGlobalStyleElement(String(css ?? ""), record.id);
            return registerDisposer(remove);
        },
        addCardStyle(css: string): () => void {
            const entry: CardEntry = { pluginId: record.id, content: String(css ?? "") };
            cardCssEntries.push(entry);
            return registerDisposer(() => {
                const index = cardCssEntries.indexOf(entry);
                if (index >= 0) cardCssEntries.splice(index, 1);
            });
        },
        addCardScript(js: string): () => void {
            const entry: CardEntry = { pluginId: record.id, content: String(js ?? "") };
            cardScriptEntries.push(entry);
            return registerDisposer(() => {
                const index = cardScriptEntries.indexOf(entry);
                if (index >= 0) cardScriptEntries.splice(index, 1);
            });
        },
        registerFieldFilter(name: string, handler: PluginFieldFilterHandler): () => void {
            if (typeof name !== "string" || !name.trim() || typeof handler !== "function") {
                throw new PluginError("invalid", __t("registerFieldFilter 需要非空的过滤器名称与函数。"));
            }
            return registerDisposer(registerPluginFieldFilter(record.id, name, handler));
        },
        registerFieldFilterPreparer(handler: PluginFieldFilterPreparer): () => void {
            if (typeof handler !== "function") {
                throw new PluginError("invalid", __t("registerFieldFilterPreparer 需要一个函数。"));
            }
            const entry = { pluginId: record.id, handler };
            fieldFilterPreparers.push(entry);
            return registerDisposer(() => {
                const index = fieldFilterPreparers.lastIndexOf(entry);
                if (index >= 0) fieldFilterPreparers.splice(index, 1);
            });
        },
        registerBrowserSortValue(key: string, handler: PluginBrowserSortValue): () => void {
            if (typeof key !== "string" || !key.trim() || typeof handler !== "function") {
                throw new PluginError("invalid", __t("registerBrowserSortValue 需要非空的排序键与函数。"));
            }
            return registerDisposer(registerPluginBrowserSortValue(record.id, key, handler));
        },
        registerSettingsPanel(renderer: PluginSettingsRenderer): () => void {
            if (typeof renderer !== "function") {
                throw new PluginError("invalid", __t("registerSettingsPanel 需要一个函数。"));
            }
            settingsRenderers.set(record.id, renderer);
            notifyChange();
            return registerDisposer(() => {
                if (settingsRenderers.get(record.id) === renderer) settingsRenderers.delete(record.id);
                notifyChange();
            });
        },
        registerToolsMenu(items: PluginMenuItem[]): () => void {
            if (!Array.isArray(items)) {
                throw new PluginError("invalid", __t("registerToolsMenu 需要一个数组。"));
            }
            const clean = items
                .filter((item) => item && typeof item === "object" && item.id && item.label && typeof item.onSelect === "function")
                .map((item) => ({
                    id: String(item.id),
                    label: String(item.label),
                    checked: item.checked,
                    disabled: item.disabled,
                    testId: item.testId,
                    onSelect: item.onSelect,
                }));
            pluginToolsMenus.set(record.id, { pluginId: record.id, pluginName: record.name, items: clean });
            notifyChange();
            return registerDisposer(() => {
                const current = pluginToolsMenus.get(record.id);
                if (current && current.items === clean) pluginToolsMenus.delete(record.id);
                notifyChange();
            });
        },
        openSettings(): void {
            const ui = getWindow()?.__ankiUi;
            if (!ui || typeof ui.openDialog !== "function") {
                throw new PluginError("unavailable", __t("当前环境不支持打开对话框。"));
            }
            ui.openDialog("pluginSettings", { pluginId: record.id });
        },
        registerSettingsOpener(opener: PluginSettingsOpener): () => void {
            if (typeof opener !== "function") {
                throw new PluginError("invalid", __t("registerSettingsOpener 需要一个函数。"));
            }
            settingsOpeners.set(record.id, opener);
            return registerDisposer(() => {
                if (settingsOpeners.get(record.id) === opener) settingsOpeners.delete(record.id);
            });
        },
    };
    return api;
}

function runDisposers(state: LoadedPlugin): void {
    const dispose = state.dispose;
    state.dispose = null;
    if (typeof dispose === "function") {
        try {
            const result = dispose();
            if (result && typeof (result as Promise<unknown>).catch === "function") {
                (result as Promise<unknown>).catch((err) => console.error(`[plugins] dispose failed for ${state.record.id}:`, err));
            }
        } catch (err) {
            console.error(`[plugins] dispose failed for ${state.record.id}:`, err);
        }
    }
    const disposers = state.disposers.splice(0).reverse();
    for (const disposer of disposers) {
        try {
            disposer();
        } catch (err) {
            console.error("[plugins] disposer failed:", err);
        }
    }
}

function loadPluginRecord(record: PluginRecord): Promise<void> {
    if (loaded.has(record.id)) return Promise.resolve();
    const pending = pendingLoads.get(record.id);
    if (pending) return pending;

    const task = (async () => {
        const state: LoadedPlugin = {
            record: { ...record },
            manifest: resolveManifest(undefined, record),
            disposers: [],
            dispose: null,
            api: null,
        };
        try {
            let mod: PluginModuleShape;
            try {
                mod = await moduleLoader(record.code, { pluginId: record.id });
            } catch (err) {
                throw new PluginError("syntax", __t("插件模块无法加载（语法错误或模块导入失败）：{detail}", { detail: errorMessage(err) }));
            }
            const setup = extractSetup(mod);
            if (!setup) {
                throw new PluginError("invalid", __t("插件必须导出 default async function setup(ankiApi) 或具名 setup 函数。"));
            }
            const rawManifest = extractRawManifest(mod);
            state.manifest = resolveManifest(rawManifest, record);
            state.api = createPluginApi(record, state);
            loaded.set(record.id, state);
            let result: unknown;
            try {
                result = await setup(state.api);
            } catch (err) {
                throw new PluginError("setup", __t("插件 setup 执行失败：{detail}", { detail: errorMessage(err) }));
            }
            if (typeof result === "function") state.dispose = result as () => unknown;
            pluginErrors.delete(record.id);
        } catch (err) {
            if (loaded.get(record.id) === state) loaded.delete(record.id);
            runDisposers(state);
            pluginErrors.set(record.id, { message: errorMessage(err), at: Date.now() });
        } finally {
            pendingLoads.delete(record.id);
            notifyChange();
        }
    })();
    pendingLoads.set(record.id, task);
    return task;
}

async function unloadPlugin(id: string, options: { clearError?: boolean } = {}): Promise<void> {
    const pending = pendingLoads.get(id);
    if (pending) {
        try {
            await pending;
        } catch {
            /* load errors are already recorded */
        }
    }
    const state = loaded.get(id);
    if (state) {
        loaded.delete(id);
        runDisposers(state);
    }
    if (options.clearError !== false) pluginErrors.delete(id);
    notifyChange();
}

/* ==========================================================================
 * Public operations
 * ========================================================================== */

export interface InstallSourceOptions {
    /** Original filename; used for the manifest name fallback and extension checks. */
    filename?: string;
    /** Original URL when installed from the network. */
    sourceUrl?: string;
}

/** Validate and install a single-file ES module plugin from source text. */
export async function installPluginSource(code: string, options: InstallSourceOptions = {}): Promise<PluginRecord> {
    installGlobalBridge();
    const filename = options.filename?.trim() || undefined;
    if (typeof code !== "string" || code.trim() === "") {
        throw new PluginError("empty", __t("插件代码不能为空。"));
    }
    assertNotDesktopPlugin(code, filename);
    const bytes = utf8ByteLength(code);
    if (bytes > MAX_PLUGIN_BYTES) {
        throw new PluginError(
            "too_large",
            __t("插件过大（{size} KB），浏览器插件大小上限为 512 KB。", { size: Math.ceil(bytes / 1024) }),
        );
    }

    // Validate module syntax and exports by importing it before storing anything.
    let mod: PluginModuleShape;
    try {
        mod = await moduleLoader(code, { pluginId: "validate" });
    } catch (err) {
        throw new PluginError("syntax", __t("插件模块无法加载（语法错误或模块导入失败）：{detail}", { detail: errorMessage(err) }));
    }
    const setup = extractSetup(mod);
    if (!setup) {
        throw new PluginError("invalid", __t("插件必须导出 default async function setup(ankiApi) 或具名 setup 函数。"));
    }
    const rawManifest = extractRawManifest(mod);
    if (rawManifest !== undefined && (rawManifest === null || typeof rawManifest !== "object" || Array.isArray(rawManifest))) {
        throw new PluginError("invalid", __t("插件 manifest 必须是对象。"));
    }
    const manifest = resolveManifest(rawManifest, { name: filenameToName(filename) });

    const plugins = getPlugins();
    const record: PluginRecord = {
        id: generatePluginId(plugins),
        name: manifest.name,
        version: manifest.version,
        author: manifest.author,
        description: manifest.description,
        code,
        enabled: true,
        installedAt: Date.now(),
        ...(options.sourceUrl ? { sourceUrl: options.sourceUrl } : {}),
    };
    plugins.push(record);
    writePlugins(plugins);
    notifyChange();

    // Load immediately (errors are recorded on the record and surfaced by the UI).
    await loadPluginRecord(record);
    return { ...record };
}

export interface PluginFileLike {
    name: string;
    text(): Promise<string>;
}

/** Install a local .js/.mjs file. Desktop .ankiaddon/.zip/.py files are rejected with an explanation. */
export async function installPluginFromFile(file: PluginFileLike | File): Promise<PluginRecord> {
    const filename = String(file?.name ?? "");
    const lower = filename.toLowerCase();
    if (lower.endsWith(".ankiaddon") || lower.endsWith(".zip") || lower.endsWith(".py")) {
        assertNotDesktopPlugin("", filename);
    }
    if (!/\.(js|mjs)$/i.test(lower)) {
        throw new PluginError(
            "unsupported",
            __t("仅支持单文件 ES module 插件（.js / .mjs），不支持「{filename}」。详见 docs/PLUGINS.md。", { filename: filename || "?" }),
        );
    }
    let code: string;
    try {
        code = await file.text();
    } catch (err) {
        throw new PluginError("unsupported", __t("无法读取插件文件「{filename}」：{detail}", { filename, detail: errorMessage(err) }));
    }
    return await installPluginSource(code, { filename });
}

/** Fetch a plugin script from an http(s) URL and install it. */
export async function installPluginFromUrl(input: string): Promise<PluginRecord> {
    const raw = String(input ?? "").trim();
    if (!raw) throw new PluginError("empty", __t("请输入插件地址。"));
    let parsed: URL;
    try {
        const base = getWindow()?.location?.href || (typeof location !== "undefined" ? location.href : undefined);
        parsed = base ? new URL(raw, base) : new URL(raw);
    } catch {
        throw new PluginError("invalid", __t("插件地址无效：{url}", { url: raw }));
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new PluginError("unsupported", __t("仅支持从 http/https 地址安装插件。"));
    }
    const filename = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() || "plugin.js");
    assertNotDesktopPlugin("", filename);

    let response: Response;
    try {
        response = await fetch(parsed.toString(), {
            method: "GET",
            headers: { Accept: "text/javascript, application/javascript, text/plain, */*" },
            credentials: "omit",
            cache: "no-store",
        });
    } catch (err) {
        throw new PluginError(
            "network",
            __t("无法获取插件脚本（可能是跨域 CORS 限制或网络错误）：{detail}", { detail: errorMessage(err) }),
        );
    }
    if (!response.ok) {
        throw new PluginError("network", __t("获取插件失败：HTTP {status}。", { status: response.status }));
    }
    let code: string;
    try {
        code = await response.text();
    } catch (err) {
        throw new PluginError("network", __t("读取插件响应失败：{detail}", { detail: errorMessage(err) }));
    }
    const head = code.trimStart().slice(0, 32).toLowerCase();
    if (head.startsWith("<!doctype") || head.startsWith("<html")) {
        throw new PluginError("unsupported", __t("该地址返回的是网页而不是 JavaScript 插件文件。请确认 URL 指向 .js/.mjs 源文件。"));
    }
    return await installPluginSource(code, { filename, sourceUrl: parsed.toString() });
}

/** Enable or disable a plugin. Disabling disposes the running plugin and removes its styles/listeners. */
export async function setPluginEnabled(id: string, enabled: boolean): Promise<PluginRecord> {
    const plugins = getPlugins();
    const record = plugins.find((plugin) => plugin.id === id);
    if (!record) throw new PluginError("not_found", __t("插件不存在或已被删除。"));
    if (record.enabled === enabled) {
        if (enabled && !loaded.has(id)) await loadPluginRecord(record);
        return { ...record };
    }
    record.enabled = enabled;
    writePlugins(plugins);
    pluginErrors.delete(id);
    notifyChange();
    if (enabled) {
        await loadPluginRecord(record);
    } else {
        await unloadPlugin(id);
    }
    const latest = getPlugins().find((plugin) => plugin.id === id) ?? record;
    return { ...latest };
}

/** Delete a plugin from storage and dispose it if loaded. */
export async function deletePlugin(id: string): Promise<void> {
    const plugins = getPlugins();
    const next = plugins.filter((plugin) => plugin.id !== id);
    if (next.length === plugins.length) throw new PluginError("not_found", __t("插件不存在或已被删除。"));
    writePlugins(next);
    await unloadPlugin(id);
    pluginErrors.delete(id);
    notifyChange();
}

/** Dispose and load a plugin again (hot reload / retry after a failure). */
export async function reloadPlugin(id: string): Promise<PluginRecord> {
    const record = getPlugins().find((plugin) => plugin.id === id);
    if (!record) throw new PluginError("not_found", __t("插件不存在或已被删除。"));
    await unloadPlugin(id);
    if (record.enabled) await loadPluginRecord(record);
    return { ...record };
}

function installGlobalBridge(): void {
    const w = getWindow();
    if (!w) return;
    w.ankiWebPlugins = {
        version: PLUGIN_API_VERSION,
        emit: emitPluginEvent,
        on: onPluginEvent,
        getPlugins: () => getPlugins(),
        getErrors: () => getPluginErrors(),
    };
}

/**
 * Load all enabled plugins. Idempotent: repeated calls return the same
 * promise and do not run plugins twice. Individual plugin failures are
 * recorded (getPluginError) and never prevent other plugins from loading.
 * Also installs the window.ankiWebPlugins event bridge.
 */
export function initPlugins(): Promise<void> {
    installGlobalBridge();
    if (!initPromise) {
        initPromise = (async () => {
            ensurePluginStorageSync();
            configureMediaSync({
                getPlugins: () => getPlugins(),
                applyRemotePlugins: (records) => applySyncedPlugins(records),
                onSettingsApplied: () => reloadLoadedPluginsForSettings(),
            });
            try {
                await initMediaSync();
            } catch (err) {
                console.warn("[plugins] media sync init failed:", err);
            }
            const records = getPlugins();
            if (await migrateBuiltinPluginRecords(records)) {
                writePlugins(records);
            }
            initialized = true;
            const plugins = records.filter((plugin) => plugin.enabled);
            await Promise.all(plugins.map((plugin) => loadPluginRecord(plugin)));
            notifyChange();
        })();
    }
    return initPromise;
}

export function isPluginsInitialized(): boolean {
    return initialized;
}

/** Test helper: unload everything and restore module state without touching localStorage. */
export async function __resetPluginRuntimeForTests(): Promise<void> {
    for (const [id, state] of [...loaded]) {
        loaded.delete(id);
        runDisposers(state);
    }
    pendingLoads.clear();
    pluginErrors.clear();
    eventListeners.clear();
    cardCssEntries.length = 0;
    cardScriptEntries.length = 0;
    fieldFilterEntries.length = 0;
    fieldFilterPreparers.length = 0;
    browserSortEntries.length = 0;
    settingsOpeners.clear();
    settingsRenderers.clear();
    pluginToolsMenus.clear();
    initPromise = null;
    initialized = false;
    suppressPluginsMediaPush = false;
    __resetMediaSyncForTests();
    moduleLoader = defaultPluginModuleLoader;
    apiConfig.rpcReadyTimeoutMs = DEFAULT_RPC_READY_TIMEOUT_MS;
    const w = getWindow();
    if (w && w.ankiWebPlugins) delete w.ankiWebPlugins;
    if (storageSyncListener && w) {
        const remove = (w as unknown as { removeEventListener?: (type: string, fn: (event: { key?: string | null }) => void) => void }).removeEventListener;
        if (typeof remove === "function") remove.call(w, "storage", storageSyncListener.handler);
        storageSyncListener = null;
    }
    notifyChange();
}

// Make the host bridge available as soon as this module is imported (browser).
installGlobalBridge();
