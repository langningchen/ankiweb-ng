/**
 * Sync preferences (localStorage), mirroring desktop Anki's per-profile profile
 * config (core/qt/aqt/profiles.py: autoSync / syncMedia, both default true).
 *
 *  - autoOnOpen:  sync automatically after a profile is opened (desktop autoSync, open half)
 *  - autoOnClose: best-effort sync before the profile/page is closed (desktop autoSync, close half)
 *  - syncMedia:   "同时同步音频和图片" (desktop syncMedia)
 *
 * Stored globally (not per profile) under ankiweb-ng.sync.* as "1"/"0".
 */
export interface SyncPrefs {
  autoOnOpen: boolean;
  autoOnClose: boolean;
  syncMedia: boolean;
}

export type AutoSyncPrefs = Pick<SyncPrefs, "autoOnOpen" | "autoOnClose">;

const KEYS: Record<keyof SyncPrefs, string> = {
  autoOnOpen: "ankiweb-ng.sync.autoOnOpen",
  autoOnClose: "ankiweb-ng.sync.autoOnClose",
  syncMedia: "ankiweb-ng.sync.syncMedia",
};

/** Desktop defaults (profiles.py: autoSync=True, syncMedia=True). */
export const DEFAULT_SYNC_PREFS: SyncPrefs = {
  autoOnOpen: true,
  autoOnClose: true,
  syncMedia: true,
};

const listeners = new Set<() => void>();
/**
 * Cached, frozen snapshot. getSyncPrefs() returns this exact reference so it
 * is safe to use as a useSyncExternalStore getSnapshot (returning a fresh
 * object each call causes React's getSnapshot-should-be-cached loop).
 * setSyncPrefs() / refreshSyncPrefs() replace it with a new frozen object.
 */
let cached: SyncPrefs | null = null;

function readBool(key: string, fallback: boolean): boolean {
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    if (raw === "1" || raw === "true" || raw === "on") return true;
    if (raw === "0" || raw === "false" || raw === "off") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeBool(key: string, value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Storage may be unavailable (private mode / quota); keep the in-memory value.
  }
}

function loadPrefs(): SyncPrefs {
  return {
    autoOnOpen: readBool(KEYS.autoOnOpen, DEFAULT_SYNC_PREFS.autoOnOpen),
    autoOnClose: readBool(KEYS.autoOnClose, DEFAULT_SYNC_PREFS.autoOnClose),
    syncMedia: readBool(KEYS.syncMedia, DEFAULT_SYNC_PREFS.syncMedia),
  };
}

function getPrefs(): SyncPrefs {
  if (cached === null) cached = Object.freeze(loadPrefs());
  return cached;
}

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // Listener errors must not break preference updates.
    }
  }
}

/** Invalidate the cache (tests / storage events). */
export function refreshSyncPrefs(): SyncPrefs {
  cached = Object.freeze(loadPrefs());
  emit();
  return cached;
}

/**
 * Current sync preferences — a stable, frozen snapshot (same reference until a
 * preference changes), safe as a useSyncExternalStore getSnapshot. Do not
 * mutate the returned object.
 */
export function getSyncPrefs(): SyncPrefs {
  return getPrefs();
}

/** Update one or more preferences; returns the new full prefs (new snapshot). */
export function setSyncPrefs(patch: Partial<SyncPrefs>): SyncPrefs {
  const next: SyncPrefs = { ...getPrefs(), ...patch };
  if (patch.autoOnOpen !== undefined) writeBool(KEYS.autoOnOpen, next.autoOnOpen);
  if (patch.autoOnClose !== undefined) writeBool(KEYS.autoOnClose, next.autoOnClose);
  if (patch.syncMedia !== undefined) writeBool(KEYS.syncMedia, next.syncMedia);
  cached = Object.freeze(next);
  emit();
  return cached;
}

/**
 * Auto-sync preferences only (desktop "账户启动和关闭时自动同步").
 * Convenience copy — not a stable snapshot; subscribe with useSyncPrefs() /
 * useAutoSyncPrefs() or subscribeSyncPrefs() in components.
 */
export function getAutoSyncPrefs(): AutoSyncPrefs {
  const prefs = getPrefs();
  return { autoOnOpen: prefs.autoOnOpen, autoOnClose: prefs.autoOnClose };
}

/** Update auto-sync preferences (partial update); returns the new values. */
export function setAutoSyncPrefs(patch: Partial<AutoSyncPrefs>): AutoSyncPrefs {
  const next = setSyncPrefs(patch);
  return { autoOnOpen: next.autoOnOpen, autoOnClose: next.autoOnClose };
}

/** Subscribe to preference changes. */
export function subscribeSyncPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Storage key lookup (tests / docs). */
export const SYNC_PREF_KEYS = KEYS;
