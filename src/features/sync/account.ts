/**
 * Per-profile sync account storage.
 *
 * Key: `ankiweb-ng.sync.<profileId>` in localStorage.
 * Value: JSON { username, hkey, relayUrl, targetUrl, lastSyncAt, hostNumber }.
 *
 * Every accessor accepts an optional profileId; when omitted it resolves the
 * currently open profile from `anki.getState().profileId`.
 */
import { currentSyncProfileId } from "./profile.ts";
import {
  buildSyncEndpoint,
  connectionModeOf,
  normalizeRelayBase,
  normalizeTargetBase,
  tryNormalizeRelayBase,
  tryNormalizeTargetBase,
} from "./endpoint.ts";
import type { SyncAccount, SyncAuth, SyncConnectionMode, SyncEndpointSettings } from "./types.ts";

export const SYNC_STORAGE_PREFIX = "ankiweb-ng.sync.";

/** Last-used connection settings, kept across logout / auth expiry. */
export const LAST_ENDPOINT_STORAGE_KEY = "ankiweb-ng.sync.lastEndpoint";

export function syncStorageKey(profileId: string): string {
  return SYNC_STORAGE_PREFIX + profileId;
}

function storage(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Accessing localStorage can throw in sandboxed iframes / private mode.
  }
  return null;
}

/**
 * Coerce a stored/partial value into a valid SyncAccount. Requires a non-empty
 * username and hkey; URLs fall back to defaults and are normalized.
 */
export function normalizeSyncAccount(raw: unknown): SyncAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const username = typeof data.username === "string" ? data.username.trim() : "";
  const hkey = typeof data.hkey === "string" ? data.hkey.trim() : "";
  if (!username || !hkey) return null;
  const lastSyncAt =
    typeof data.lastSyncAt === "number" && Number.isFinite(data.lastSyncAt) ? data.lastSyncAt : null;
  const hostNumber =
    typeof data.hostNumber === "number" && Number.isFinite(data.hostNumber) ? data.hostNumber : null;
  return {
    username,
    hkey,
    relayUrl: normalizeRelayBase(typeof data.relayUrl === "string" ? data.relayUrl : undefined),
    targetUrl: normalizeTargetBase(typeof data.targetUrl === "string" ? data.targetUrl : undefined),
    // Legacy accounts (stored before connection modes existed) are relay.
    mode: data.mode === "direct" ? "direct" : "relay",
    lastSyncAt,
    hostNumber,
  };
}

/** Read the stored sync account for a profile (null when logged out / unavailable). */
export function getSyncAccount(profileId?: string): SyncAccount | null {
  const pid = profileId ?? currentSyncProfileId();
  if (!pid) return null;
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(syncStorageKey(pid));
    if (!raw) return null;
    return normalizeSyncAccount(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Persist a sync account. Returns the normalized account, or null when invalid/no profile. */
export function setSyncAccount(account: SyncAccount, profileId?: string): SyncAccount | null {
  const pid = profileId ?? currentSyncProfileId();
  if (!pid) return null;
  const normalized = normalizeSyncAccount(account);
  if (!normalized) return null;
  try {
    storage()?.setItem(syncStorageKey(pid), JSON.stringify(normalized));
  } catch {
    // Storage full / disabled: continue with in-memory state.
  }
  return normalized;
}

/** Remove the stored sync account for a profile (logout). */
export function clearSyncAccount(profileId?: string): void {
  const pid = profileId ?? currentSyncProfileId();
  if (!pid) return;
  try {
    storage()?.removeItem(syncStorageKey(pid));
  } catch {
    // ignore
  }
}

/** Merge a partial update into the stored account. Returns the updated account. */
export function updateSyncAccount(
  patch: Partial<SyncAccount>,
  profileId?: string,
): SyncAccount | null {
  const existing = getSyncAccount(profileId);
  if (!existing) return null;
  const merged = normalizeSyncAccount({ ...existing, ...patch });
  if (!merged) return null;
  return setSyncAccount(merged, profileId);
}

/**
 * Build the SyncAuth object passed to the core: { hkey, endpoint } where
 * endpoint is the derived relay URL. Returns null when not logged in.
 */
export function getSyncAuth(profileId?: string): SyncAuth | null {
  const account = getSyncAccount(profileId);
  if (!account) return null;
  return buildSyncAuth(account);
}

export function buildSyncAuth(account: SyncAccount): SyncAuth {
  return {
    hkey: account.hkey,
    endpoint: buildSyncEndpoint(connectionModeOf(account), account.relayUrl, account.targetUrl),
  };
}

/**
 * Remember the last connection mode + addresses (used to prefill the login /
 * "服务器…" form after logout or auth expiry, so a direct-mode user does not
 * silently fall back to relay). Pure convenience; never contains credentials.
 */
export function getLastEndpointSettings(): SyncEndpointSettings | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(LAST_ENDPOINT_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!data || typeof data !== "object") return null;
    return {
      mode: data.mode === "direct" ? "direct" : "relay",
      relayUrl: normalizeRelayBase(typeof data.relayUrl === "string" ? data.relayUrl : undefined),
      targetUrl: normalizeTargetBase(typeof data.targetUrl === "string" ? data.targetUrl : undefined),
    };
  } catch {
    return null;
  }
}

/** Persist the last connection settings (merges with any existing value). */
export function setLastEndpointSettings(
  settings: { mode?: SyncConnectionMode; relayUrl?: string | null; targetUrl?: string | null },
): void {
  const store = storage();
  if (!store) return;
  try {
    const prev = getLastEndpointSettings();
    const relay = normalizeRelayBase(
      typeof settings.relayUrl === "string" && settings.relayUrl.trim() ? settings.relayUrl : prev?.relayUrl,
    );
    const target = normalizeTargetBase(
      typeof settings.targetUrl === "string" && settings.targetUrl.trim() ? settings.targetUrl : prev?.targetUrl,
    );
    const next: SyncEndpointSettings = {
      mode: settings.mode ?? prev?.mode ?? "relay",
      relayUrl: relay,
      targetUrl: target,
    };
    store.setItem(LAST_ENDPOINT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be unavailable / full; remembering endpoints is best-effort.
  }
}

/** Validate/normalize the two server addresses entered in the login form. */
export function normalizeSyncEndpoints(input: {
  relayUrl?: string | null;
  targetUrl?: string | null;
}): { relayUrl: string; targetUrl: string } | { error: "relay" | "target" } {
  const rawRelay = input.relayUrl ?? "";
  const rawTarget = input.targetUrl ?? "";
  const relayBase = tryNormalizeRelayBase(rawRelay) ?? (rawRelay.trim() === "" ? tryNormalizeRelayBase(undefined) : null);
  if (!relayBase) return { error: "relay" };
  const targetBase = tryNormalizeTargetBase(rawTarget) ?? (rawTarget.trim() === "" ? tryNormalizeTargetBase(undefined) : null);
  if (!targetBase) return { error: "target" };
  return { relayUrl: relayBase + "/", targetUrl: targetBase + "/" };
}
