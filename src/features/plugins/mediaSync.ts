/**
 * Media-synced plugin registry and settings (unofficial web app feature).
 *
 * The installed plugin list and the web settings (plugin settings + a small
 * allow-list of app preferences) are mirrored into two JSON files inside the
 * profile's collection.media folder:
 *
 *   _ankiweb_ng_plugins.json   { schema, updatedAt, plugins: PluginRecord[] }
 *   _ankiweb_ng_settings.json  { schema, updatedAt, settings: Record<string, string> }
 *
 * Leading underscores keep them out of Anki's "unused media" report while
 * still participating in official media sync (files are written through the
 * core VFS). The relay/server never stores anything; SyncMedia uploads the
 * files to the user's own AnkiWeb (or configured sync server) account.
 */
import type { PluginRecord } from "./runtime";

export const PLUGINS_MEDIA_FILE = "_ankiweb_ng_plugins.json";
export const SETTINGS_MEDIA_FILE = "_ankiweb_ng_settings.json";

const SCHEMA = 1;
const WRITE_DEBOUNCE_MS = 250;
const SETTINGS_POLL_MS = 350;
const WRITE_RETRY_MS = 1200;
const MAX_WRITE_RETRIES = 3;
const PLUGIN_SETTING_PREFIX = "ankiweb-ng.plugin.";
const APP_SETTING_PREFIXES = ["ankiweb-ng.browse."] as const;
const APP_SETTING_KEYS = [
    "ankiweb-ng.theme",
    "ankiweb-ng.lang",
    "ankiweb-ng.language",
    "ankiweb-ng.reviewPrefs",
    "ankiweb-ng.distractions",
    "ankiweb-ng.zoom",
    "ankiweb-ng.checkUpdates",
    "ankiweb-ng.sync.syncMedia",
    "ankiweb-ng.sync.autoOnOpen",
    "ankiweb-ng.sync.autoOnClose",
] as const;
const META_PREFIX = "ankiweb-ng.mediaSync.";

export interface MediaSyncHandlers {
    getPlugins: () => PluginRecord[];
    applyRemotePlugins: (plugins: PluginRecord[]) => Promise<void> | void;
    onSettingsApplied: () => Promise<void> | void;
}

interface CoreFs {
    readFile: (path: string) => Promise<Uint8Array>;
    writeFile: (path: string, data: Uint8Array | ArrayBuffer | string) => Promise<void>;
    getState?: () => unknown;
}

interface BridgeLike {
    on?: (event: string, handler: (payload: unknown) => void) => () => void;
}

interface PluginsFile {
    schema: number;
    updatedAt: number;
    plugins: PluginRecord[];
}

interface SettingsFile {
    schema: number;
    updatedAt: number;
    settings: Record<string, string>;
}

type SyncKind = "plugins" | "settings";

interface SyncMeta {
    base: number;
    localUpdatedAt: number;
    dirty: boolean;
}

interface PendingPlugins {
    updatedAt: number;
    plugins: PluginRecord[];
}

interface PendingSettings {
    updatedAt: number;
    settings: Record<string, string>;
}

export interface MediaPullResult {
    plugins: boolean;
    settings: boolean;
}

const state: {
    handlers: MediaSyncHandlers | null;
    started: boolean;
    applyingRemote: boolean;
    profileId: string | null;
    pluginsPending: PendingPlugins | null;
    settingsPending: PendingSettings | null;
    pluginsTimer: ReturnType<typeof setTimeout> | null;
    settingsTimer: ReturnType<typeof setTimeout> | null;
    pluginsWriting: Promise<void>;
    settingsWriting: Promise<void>;
    lastWriteSec: Record<SyncKind, number>;
    retries: Record<SyncKind, number>;
    pollTimer: ReturnType<typeof setInterval> | null;
    lastSnapshot: Record<string, string> | null;
    unsubSync: (() => void) | null;
    unsubMedia: (() => void) | null;
    unsubProfile: (() => void) | null;
    syncPullTimer: ReturnType<typeof setTimeout> | null;
} = {
    handlers: null,
    started: false,
    applyingRemote: false,
    profileId: null,
    pluginsPending: null,
    settingsPending: null,
    pluginsTimer: null,
    settingsTimer: null,
    pluginsWriting: Promise.resolve(),
    settingsWriting: Promise.resolve(),
    lastWriteSec: { plugins: 0, settings: 0 },
    retries: { plugins: 0, settings: 0 },
    pollTimer: null,
    lastSnapshot: null,
    unsubSync: null,
    unsubMedia: null,
    unsubProfile: null,
    syncPullTimer: null,
};

/* ==========================================================================
 * Environment helpers
 * ========================================================================== */

function getWindowLike(): (Window & { __anki?: unknown; ankiWebPlugins?: BridgeLike }) | null {
    if (typeof window === "undefined") return null;
    return window as unknown as Window & { __anki?: unknown; ankiWebPlugins?: BridgeLike };
}

function getStorage(): Storage | null {
    try {
        if (typeof localStorage !== "undefined" && localStorage) return localStorage;
    } catch {
        /* localStorage can throw in private modes */
    }
    return null;
}

function getCore(): CoreFs | null {
    const w = getWindowLike();
    const core = w?.__anki;
    if (!core || typeof core !== "object") return null;
    const c = core as Partial<CoreFs>;
    if (typeof c.readFile !== "function" || typeof c.writeFile !== "function") return null;
    return core as CoreFs;
}

function getProfileId(core: CoreFs): string | null {
    try {
        if (typeof core.getState !== "function") return null;
        const s = core.getState();
        if (s && typeof s === "object") {
            const id = (s as { profileId?: unknown }).profileId;
            if (typeof id === "string" && id) return id;
        }
    } catch {
        /* ignore */
    }
    return null;
}

function mediaPath(profileId: string, filename: string): string {
    return `/anki/profiles/${profileId}/collection.media/${filename}`;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        (timer as unknown as { unref?: () => void }).unref?.();
    });
}

function unrefTimer(timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>): void {
    (timer as unknown as { unref?: () => void }).unref?.();
}

function cloneRecords(plugins: PluginRecord[]): PluginRecord[] {
    return plugins.map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        author: p.author,
        description: p.description,
        code: p.code,
        enabled: p.enabled !== false,
        installedAt: typeof p.installedAt === "number" && Number.isFinite(p.installedAt) ? p.installedAt : 0,
    }));
}

/* ==========================================================================
 * Managed settings keys
 * ========================================================================== */

function isManagedSettingKey(key: string): boolean {
    if (!key) return false;
    if (key.startsWith(PLUGIN_SETTING_PREFIX)) return true;
    if ((APP_SETTING_KEYS as readonly string[]).includes(key)) return true;
    for (const prefix of APP_SETTING_PREFIXES) {
        if (key.startsWith(prefix)) return true;
    }
    return false;
}

function readSettingsSnapshot(): Record<string, string> {
    const storage = getStorage();
    const out: Record<string, string> = {};
    if (!storage) return out;
    try {
        const keys: string[] = [];
        for (let i = 0; i < storage.length; i += 1) {
            const key = storage.key(i);
            if (key && isManagedSettingKey(key)) keys.push(key);
        }
        keys.sort();
        for (const key of keys) {
            try {
                const value = storage.getItem(key);
                if (value !== null) out[key] = value;
            } catch {
                /* ignore */
            }
        }
    } catch {
        /* ignore */
    }
    return out;
}

function snapshotsEqual(a: Record<string, string> | null, b: Record<string, string> | null): boolean {
    if (!a || !b) return a === b;
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (const key of ak) {
        if (!Object.prototype.hasOwnProperty.call(b, key) || a[key] !== b[key]) return false;
    }
    return true;
}

/* ==========================================================================
 * Persisted sync metadata (per profile, per kind)
 * ========================================================================== */

function metaKey(profileId: string, kind: SyncKind): string {
    return `${META_PREFIX}${profileId}.${kind}`;
}

function readMeta(storage: Storage, profileId: string, kind: SyncKind): SyncMeta {
    const fallback: SyncMeta = { base: 0, localUpdatedAt: 0, dirty: false };
    try {
        const raw = storage.getItem(metaKey(profileId, kind));
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as Partial<SyncMeta> | null;
        if (!parsed || typeof parsed !== "object") return fallback;
        return {
            base: typeof parsed.base === "number" && Number.isFinite(parsed.base) ? parsed.base : 0,
            localUpdatedAt:
                typeof parsed.localUpdatedAt === "number" && Number.isFinite(parsed.localUpdatedAt)
                    ? parsed.localUpdatedAt
                    : 0,
            dirty: parsed.dirty === true,
        };
    } catch {
        return fallback;
    }
}

function writeMeta(storage: Storage, profileId: string, kind: SyncKind, meta: SyncMeta): void {
    try {
        storage.setItem(metaKey(profileId, kind), JSON.stringify(meta));
    } catch {
        /* quota / privacy mode: best effort */
    }
}

/* ==========================================================================
 * Local change queues
 * ========================================================================== */

function clearKindTimer(kind: SyncKind): void {
    if (kind === "plugins") {
        if (state.pluginsTimer) clearTimeout(state.pluginsTimer);
        state.pluginsTimer = null;
    } else {
        if (state.settingsTimer) clearTimeout(state.settingsTimer);
        state.settingsTimer = null;
    }
}

function scheduleWrite(kind: SyncKind): void {
    clearKindTimer(kind);
    const timer = setTimeout(() => {
        if (kind === "plugins") state.pluginsTimer = null;
        else state.settingsTimer = null;
        void queueWrite(kind);
    }, WRITE_DEBOUNCE_MS);
    unrefTimer(timer);
    if (kind === "plugins") state.pluginsTimer = timer;
    else state.settingsTimer = timer;
}

function queueWrite(kind: SyncKind): Promise<void> {
    const previous = kind === "plugins" ? state.pluginsWriting : state.settingsWriting;
    const next = previous
        .catch(() => undefined)
        .then(() => performWrite(kind))
        .catch((err) => {
            console.warn("[plugins] media-sync write failed:", err);
        });
    if (kind === "plugins") state.pluginsWriting = next;
    else state.settingsWriting = next;
    return next;
}

async function performWrite(kind: SyncKind): Promise<void> {
    const core = getCore();
    const storage = getStorage();
    if (!core || !storage) return;
    const profileId = state.profileId ?? getProfileId(core);
    if (!profileId) return;
    if (!state.pluginsPending && !state.settingsPending) return;

    // Media sync's change tracker compares file mtimes at one-second
    // resolution. Keep writes to the same file at least one second apart so a
    // quick follow-up edit cannot be skipped as "unchanged".
    const lastSec = state.lastWriteSec[kind];
    const nowMs = Date.now();
    if (Math.floor(nowMs / 1000) <= lastSec) {
        await delay((lastSec + 1) * 1000 - nowMs + 25);
    }

    const pending = kind === "plugins" ? state.pluginsPending : state.settingsPending;
    if (!pending) return;
    const updatedAt = Math.max(pending.updatedAt, Date.now());
    let payload: PluginsFile | SettingsFile;
    let filename: string;
    if (kind === "plugins") {
        payload = { schema: SCHEMA, updatedAt, plugins: (pending as PendingPlugins).plugins };
        filename = PLUGINS_MEDIA_FILE;
    } else {
        payload = { schema: SCHEMA, updatedAt, settings: (pending as PendingSettings).settings };
        filename = SETTINGS_MEDIA_FILE;
    }
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    try {
        await core.writeFile(mediaPath(profileId, filename), bytes);
        state.lastWriteSec[kind] = Math.floor(Date.now() / 1000);
        state.retries[kind] = 0;
        const meta = readMeta(storage, profileId, kind);
        meta.base = Math.max(meta.base, updatedAt);
        meta.localUpdatedAt = updatedAt;
        const current = kind === "plugins" ? state.pluginsPending : state.settingsPending;
        if (current === pending) {
            if (kind === "plugins") state.pluginsPending = null;
            else state.settingsPending = null;
            meta.dirty = false;
        } else {
            meta.dirty = true;
        }
        writeMeta(storage, profileId, kind, meta);
        if (current && current !== pending) scheduleWrite(kind);
    } catch (err) {
        console.warn("[plugins] media-sync write failed:", err);
        const meta = readMeta(storage, profileId, kind);
        meta.dirty = true;
        writeMeta(storage, profileId, kind, meta);
        state.retries[kind] += 1;
        if (state.retries[kind] < MAX_WRITE_RETRIES) {
            const timer = setTimeout(() => {
                void queueWrite(kind);
            }, WRITE_RETRY_MS);
            unrefTimer(timer);
        }
    }
}

function queuePluginsPush(plugins: PluginRecord[], minUpdatedAt = 0): void {
    const core = getCore();
    const storage = getStorage();
    if (!core || !storage) return;
    const profileId = state.profileId ?? getProfileId(core);
    if (!profileId) return;
    const meta = readMeta(storage, profileId, "plugins");
    const updatedAt = Math.max(Date.now(), meta.localUpdatedAt + 1, meta.base + 1, minUpdatedAt);
    meta.dirty = true;
    meta.localUpdatedAt = updatedAt;
    writeMeta(storage, profileId, "plugins", meta);
    state.pluginsPending = { updatedAt, plugins: cloneRecords(plugins) };
    scheduleWrite("plugins");
}

function queueSettingsPush(snapshot: Record<string, string>, minUpdatedAt = 0): void {
    const core = getCore();
    const storage = getStorage();
    if (!core || !storage) return;
    const profileId = state.profileId ?? getProfileId(core);
    if (!profileId) return;
    const meta = readMeta(storage, profileId, "settings");
    const updatedAt = Math.max(Date.now(), meta.localUpdatedAt + 1, meta.base + 1, minUpdatedAt);
    meta.dirty = true;
    meta.localUpdatedAt = updatedAt;
    writeMeta(storage, profileId, "settings", meta);
    state.settingsPending = { updatedAt, settings: { ...snapshot } };
    scheduleWrite("settings");
}

/** Called by the plugin runtime whenever the local plugin list changes. */
export function notifyPluginsChanged(plugins: PluginRecord[]): void {
    if (state.applyingRemote) return;
    queuePluginsPush(plugins);
}

/* ==========================================================================
 * Media file parsing / applying
 * ========================================================================== */

async function readJsonFile(core: CoreFs, profileId: string, filename: string): Promise<unknown | null> {
    try {
        const bytes = await core.readFile(mediaPath(profileId, filename));
        if (!bytes || bytes.byteLength === 0) return null;
        const text = new TextDecoder().decode(bytes);
        return JSON.parse(text) as unknown;
    } catch {
        return null;
    }
}

function sanitizePluginsFile(raw: unknown): PluginsFile | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt)) return null;
    if (!Array.isArray(r.plugins)) return null;
    const plugins: PluginRecord[] = [];
    const seen = new Set<string>();
    for (const item of r.plugins) {
        if (!item || typeof item !== "object") continue;
        const p = item as Record<string, unknown>;
        if (typeof p.id !== "string" || !p.id.trim() || seen.has(p.id)) continue;
        if (typeof p.code !== "string" || !p.code.trim()) continue;
        seen.add(p.id);
        plugins.push({
            id: p.id,
            name: typeof p.name === "string" && p.name.trim() ? p.name : "Plugin",
            version: typeof p.version === "string" && p.version.trim() ? p.version : "0.0.0",
            author: typeof p.author === "string" ? p.author : "",
            description: typeof p.description === "string" ? p.description : "",
            code: p.code,
            enabled: p.enabled !== false,
            installedAt:
                typeof p.installedAt === "number" && Number.isFinite(p.installedAt) ? p.installedAt : 0,
        });
    }
    return { schema: typeof r.schema === "number" ? r.schema : SCHEMA, updatedAt: r.updatedAt, plugins };
}

function sanitizeSettingsFile(raw: unknown): SettingsFile | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt)) return null;
    if (!r.settings || typeof r.settings !== "object") return null;
    const settings: Record<string, string> = {};
    for (const [key, value] of Object.entries(r.settings as Record<string, unknown>)) {
        if (!isManagedSettingKey(key)) continue;
        if (typeof value === "string") settings[key] = value;
    }
    return { schema: typeof r.schema === "number" ? r.schema : SCHEMA, updatedAt: r.updatedAt, settings };
}

async function applyRemoteSettings(settings: Record<string, string>): Promise<void> {
    const storage = getStorage();
    if (!storage) return;
    state.applyingRemote = true;
    let themeChanged = false;
    try {
        for (const [key, value] of Object.entries(settings)) {
            if (!isManagedSettingKey(key)) continue;
            try {
                storage.setItem(key, value);
            } catch {
                /* quota */
            }
            if (key === "ankiweb-ng.theme") themeChanged = true;
        }
        state.lastSnapshot = readSettingsSnapshot();
        if (themeChanged) {
            try {
                const theme = await import("@/appearance/theme");
                theme.setTheme(theme.getThemePreference(), { persist: false });
            } catch {
                /* theme applies on next load */
            }
        }
    } finally {
        state.applyingRemote = false;
    }
    try {
        await state.handlers?.onSettingsApplied?.();
    } catch (err) {
        console.warn("[plugins] applying synced settings failed:", err);
    }
}

/* ==========================================================================
 * Pull / push / lifecycle
 * ========================================================================== */

export async function pullMediaSync(): Promise<MediaPullResult> {
    const result: MediaPullResult = { plugins: false, settings: false };
    const core = getCore();
    const storage = getStorage();
    if (!core || !storage) return result;
    const profileId = getProfileId(core);
    if (!profileId) return result;
    state.profileId = profileId;

    // ---- settings first, so newly applied plugin list loads with fresh settings
    try {
        const remote = sanitizeSettingsFile(await readJsonFile(core, profileId, SETTINGS_MEDIA_FILE));
        const meta = readMeta(storage, profileId, "settings");
        const pendingTs = state.settingsPending?.updatedAt ?? 0;
        const localTs = Math.max(meta.localUpdatedAt, pendingTs);
        if (remote) {
            if (remote.updatedAt > meta.base) {
                if ((meta.dirty || pendingTs > 0) && localTs > remote.updatedAt) {
                    queueSettingsPush(readSettingsSnapshot(), remote.updatedAt + 1);
                } else {
                    await applyRemoteSettings(remote.settings);
                    state.settingsPending = null;
                    clearKindTimer("settings");
                    const next = readMeta(storage, profileId, "settings");
                    next.base = remote.updatedAt;
                    next.localUpdatedAt = remote.updatedAt;
                    next.dirty = false;
                    writeMeta(storage, profileId, "settings", next);
                    state.lastSnapshot = readSettingsSnapshot();
                    result.settings = true;
                }
            } else if (meta.dirty || pendingTs > 0) {
                queueSettingsPush(readSettingsSnapshot(), Math.max(remote.updatedAt + 1, Date.now()));
            }
        } else {
            const snapshot = readSettingsSnapshot();
            if (pendingTs === 0 && Object.keys(snapshot).length > 0) queueSettingsPush(snapshot);
        }
    } catch (err) {
        console.warn("[plugins] pulling synced settings failed:", err);
    }

    // ---- plugin registry
    try {
        const remote = sanitizePluginsFile(await readJsonFile(core, profileId, PLUGINS_MEDIA_FILE));
        const meta = readMeta(storage, profileId, "plugins");
        const pendingTs = state.pluginsPending?.updatedAt ?? 0;
        const localTs = Math.max(meta.localUpdatedAt, pendingTs);
        if (remote) {
            if (remote.updatedAt > meta.base) {
                if ((meta.dirty || pendingTs > 0) && localTs > remote.updatedAt) {
                    queuePluginsPush(state.handlers?.getPlugins() ?? [], remote.updatedAt + 1);
                } else {
                    await state.handlers?.applyRemotePlugins(remote.plugins);
                    state.pluginsPending = null;
                    clearKindTimer("plugins");
                    const next = readMeta(storage, profileId, "plugins");
                    next.base = remote.updatedAt;
                    next.localUpdatedAt = remote.updatedAt;
                    next.dirty = false;
                    writeMeta(storage, profileId, "plugins", next);
                    result.plugins = true;
                }
            } else if (meta.dirty || pendingTs > 0) {
                queuePluginsPush(state.handlers?.getPlugins() ?? [], Math.max(remote.updatedAt + 1, Date.now()));
            }
        } else {
            const local = state.handlers?.getPlugins() ?? [];
            if (pendingTs === 0 && local.length > 0) queuePluginsPush(local);
        }
    } catch (err) {
        console.warn("[plugins] pulling synced plugin list failed:", err);
    }
    return result;
}

function schedulePullAfterSync(): void {
    if (state.syncPullTimer) clearTimeout(state.syncPullTimer);
    const timer = setTimeout(() => {
        state.syncPullTimer = null;
        void pullMediaSync().catch(() => undefined);
    }, 80);
    unrefTimer(timer);
    state.syncPullTimer = timer;
}

function ensureSubscriptions(): void {
    const bridge = getWindowLike()?.ankiWebPlugins;
    if (!bridge || typeof bridge.on !== "function") return;
    if (!state.unsubSync) {
        state.unsubSync = bridge.on("sync:finished", (payload: unknown) => {
            const p = payload as { type?: string; ok?: boolean } | null;
            if (p && (p.type === "synced" || p.ok === true)) schedulePullAfterSync();
        });
    }
    if (!state.unsubMedia) {
        state.unsubMedia = bridge.on("sync:media-finished", (payload: unknown) => {
            const p = payload as { ok?: boolean } | null;
            if (!p || p.ok !== false) schedulePullAfterSync();
        });
    }
    if (!state.unsubProfile) {
        state.unsubProfile = bridge.on("profile:changed", () => {
            state.profileId = null;
            void initMediaSync().catch(() => undefined);
        });
    }
}

function ensureSettingsWatcher(): void {
    const w = getWindowLike();
    if (!w || state.pollTimer !== null) return;
    state.lastSnapshot = readSettingsSnapshot();
    const timer = setInterval(() => {
        if (state.applyingRemote || !state.handlers) return;
        const core = getCore();
        if (!core) return;
        const profileId = getProfileId(core);
        if (!profileId) return;
        if (state.profileId !== profileId) {
            state.profileId = profileId;
            void pullMediaSync().catch(() => undefined);
            return;
        }
        const snapshot = readSettingsSnapshot();
        if (snapshotsEqual(snapshot, state.lastSnapshot)) return;
        state.lastSnapshot = snapshot;
        queueSettingsPush(snapshot);
    }, SETTINGS_POLL_MS);
    unrefTimer(timer);
    state.pollTimer = timer;
}

/** Configure callbacks (called by the plugin runtime before initMediaSync). */
export function configureMediaSync(handlers: MediaSyncHandlers): void {
    state.handlers = handlers;
}

/** Pull the media files and start watching for local changes. Idempotent. */
export async function initMediaSync(): Promise<void> {
    if (!state.handlers) return;
    const core = getCore();
    if (!core) return;
    const profileId = getProfileId(core);
    if (!profileId) return;
    const profileChanged = state.profileId !== profileId;
    state.profileId = profileId;
    if (!state.started || profileChanged) {
        await pullMediaSync();
    }
    state.started = true;
    if (profileChanged || state.pollTimer === null) {
        state.lastSnapshot = readSettingsSnapshot();
    }
    ensureSettingsWatcher();
    ensureSubscriptions();
}

/** Flush any pending plugin-settings/list changes to media files (call before sync). */
export async function flushMediaSync(): Promise<void> {
    const core = getCore();
    const storage = getStorage();
    if (core && storage && state.handlers) {
        // Pick up settings writes that happened within the last poll interval.
        const snapshot = readSettingsSnapshot();
        if (state.lastSnapshot && !snapshotsEqual(snapshot, state.lastSnapshot)) {
            state.lastSnapshot = snapshot;
            queueSettingsPush(snapshot);
        }
    }
    clearKindTimer("plugins");
    clearKindTimer("settings");
    for (let round = 0; round < 4; round += 1) {
        const jobs: Promise<void>[] = [];
        if (state.pluginsPending) jobs.push(queueWrite("plugins"));
        if (state.settingsPending) jobs.push(queueWrite("settings"));
        if (jobs.length === 0) break;
        await Promise.all(jobs.map((job) => job.catch(() => undefined)));
        if (!state.pluginsPending && !state.settingsPending) break;
        if (state.retries.plugins >= MAX_WRITE_RETRIES && state.retries.settings >= MAX_WRITE_RETRIES) break;
    }
}

/** Stop timers/subscriptions (used by tests). */
export function stopMediaSync(): void {
    clearKindTimer("plugins");
    clearKindTimer("settings");
    if (state.pollTimer !== null) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }
    if (state.syncPullTimer) {
        clearTimeout(state.syncPullTimer);
        state.syncPullTimer = null;
    }
    if (state.unsubSync) {
        try {
            state.unsubSync();
        } catch {
            /* ignore */
        }
        state.unsubSync = null;
    }
    if (state.unsubMedia) {
        try {
            state.unsubMedia();
        } catch {
            /* ignore */
        }
        state.unsubMedia = null;
    }
    if (state.unsubProfile) {
        try {
            state.unsubProfile();
        } catch {
            /* ignore */
        }
        state.unsubProfile = null;
    }
    state.started = false;
    state.profileId = null;
    state.lastSnapshot = null;
    state.pluginsPending = null;
    state.settingsPending = null;
    state.lastWriteSec = { plugins: 0, settings: 0 };
    state.retries = { plugins: 0, settings: 0 };
}

/** Test helper: reset module state (keeps handlers unset). */
export function __resetMediaSyncForTests(): void {
    stopMediaSync();
    state.handlers = null;
    state.applyingRemote = false;
    state.pluginsWriting = Promise.resolve();
    state.settingsWriting = Promise.resolve();
}
