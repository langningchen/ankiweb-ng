// Integration hook discovered by the web shell:
//   const mods = import.meta.glob('/src/core/bootstrap.{ts,tsx}');
//   for (const m of Object.values(mods)) await m.install();
// install() initializes the wasm core, opens (or creates) the default profile and
// registers the real CollectionBackend via setBackend(). On failure it logs a
// clear error, leaves the mock backend in place and dispatches an 'anki-install-error'
// window event so the UI can surface the problem.
import { setBackend } from '@/app/backend';
import { useAppStore } from '@/app/store';
import { anki } from './index.ts';
import { createAnkiBackend } from './backendAdapter.ts';
import { AnkiError, errorToPlain } from '../runtime/errors.ts';

export interface InstallOptions {
  wasmUrl?: string;
  preferredLangs?: string[];
  /** Profile to open; defaults to the last used profile or the first one. */
  profileId?: string;
  /** Set true to reject on failure instead of falling back to the mock backend. */
  throwOnError?: boolean;
  /** Take over a profile that is currently locked by another tab. */
  takeover?: boolean;
}

export interface InstallResult {
  ok: boolean;
  version?: string;
  profileId?: string;
  error?: { code: string; message: string; profileId?: string; canTakeOver?: boolean };
}

let installPromise: Promise<InstallResult> | null = null;
let lastError: { code: string; message: string; profileId?: string; canTakeOver?: boolean } | null = null;
let lastInstallOptions: InstallOptions = {};

export function getInstallError(): { code: string; message: string; profileId?: string; canTakeOver?: boolean } | null {
  return lastError;
}

/** localStorage key holding the UI language preference (plain code like "zh-CN" or a JSON array). */
export const LANGUAGE_STORAGE_KEY = 'ankiweb-ng.lang';
const LANGUAGE_STORAGE_ALIASES = [LANGUAGE_STORAGE_KEY, 'ankiweb-ng:language', 'ankiweb-ng.language'];

function normalizeLangs(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const list = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
    return list.length > 0 ? list : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const raw = value.trim();
    if (raw.startsWith('[')) {
      try {
        return normalizeLangs(JSON.parse(raw));
      } catch {
        return null;
      }
    }
    return [raw];
  }
  return null;
}

/** Reads the preferred language list persisted by the UI shell (i18n). */
export function readStoredPreferredLangs(): string[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    for (const key of LANGUAGE_STORAGE_ALIASES) {
      const langs = normalizeLangs(localStorage.getItem(key));
      if (langs) return langs;
    }
  } catch {
    // localStorage may be unavailable (privacy mode); fall through to defaults.
  }
  return null;
}

/**
 * Resolves preferredLangs for install(): explicit option > localStorage language >
 * <html lang> > navigator.languages > [] (core default). Nothing is hardcoded.
 */
export function resolveInstallPreferredLangs(options: InstallOptions = {}): string[] {
  if (options.preferredLangs && options.preferredLangs.length > 0) return options.preferredLangs.filter((l) => typeof l === 'string' && l.trim().length > 0);
  const stored = readStoredPreferredLangs();
  if (stored) return stored;
  if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) return [document.documentElement.lang];
  if (typeof navigator !== 'undefined') {
    const langs = Array.isArray(navigator.languages) && navigator.languages.length > 0 ? navigator.languages : navigator.language ? [navigator.language] : [];
    const list = langs.filter((l): l is string => typeof l === 'string' && l.length > 0);
    if (list.length > 0) return list;
  }
  return [];
}

/**
 * Register the media service worker that serves card media from IndexedDB
 * under /collection.media/<filename>. Best-effort: on non-secure origins (or
 * environments without service workers) media simply stays unavailable.
 */
async function registerMediaServiceWorker(waitForReady = true): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = navigator.serviceWorker.register('/media-sw.js', { scope: '/' });
    if (!waitForReady) {
      // Popup windows: the main window already registered/activated the worker;
      // don't block the popup's first paint waiting for ready (up to 3s).
      void registration.catch(() => undefined);
      return;
    }
    await registration;
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch (err) {
    if (typeof console !== 'undefined') {
      console.warn('[anki] media service worker registration failed:', err);
    }
  }
}

/** Initializes the Anki core and registers the real CollectionBackend. Idempotent. */
export async function install(options: InstallOptions = {}): Promise<InstallResult> {
  if (installPromise) return installPromise;
  lastInstallOptions = { ...options };
  installPromise = (async (): Promise<InstallResult> => {
    try {
      if (typeof window !== 'undefined') {
        // Best-effort backup + flush so a refresh/tab close neither loses write-ahead
        // data nor skips a due collection backup (the core dedups by interval/changes).
        // Closing a window deliberately does NOT close the profile: with the SharedWorker
        // transport other windows keep using the open collection (the shared core ends
        // when the last window is gone), and in the dedicated fallback the per-tab Web
        // Lock is released automatically when the worker dies. The UI closes a profile
        // explicitly through anki.closeProfile() only when switching/deleting accounts.
        const onLeave = () => {
          anki.backup().catch(() => {});
          anki.flush().catch(() => {});
        };
        window.addEventListener('pagehide', onLeave);
        window.addEventListener('beforeunload', onLeave);
      }
      const preferredLangs = resolveInstallPreferredLangs(options);
      const info = await anki.init({ wasmUrl: options.wasmUrl, preferredLangs });
      // Popup windows attach to the already-warm shared core; waiting for the
      // media service worker can add seconds before the popup renders, and the
      // main window normally has it active already.
      const isPopup = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('popup') === '1';
      await registerMediaServiceWorker(!isPopup);
      // No explicit profileId: let the engine resolve the last opened profile (shared by
      // all windows through lastProfileId metadata), else the first profile, else create
      // the implicit default. Under the SharedWorker transport this is what lets a popup
      // window attach to the profile already open in the main window instead of trying
      // to switch to the oldest profile.
      const profile = await anki.openProfile(options.profileId, { takeover: options.takeover === true });
      const backend = createAnkiBackend(anki);
      // Browser debugging entry: run `await __anki.rpc('DecksService', 'DeckTree', { now: ... })` in devtools.
      if (typeof window !== 'undefined') (window as unknown as { __anki?: unknown }).__anki = anki;
      setBackend(backend);
      // The store captures getBackend() at module-evaluation time (when it was still the
      // mock), so it must be told about the real backend explicitly before React mounts.
      useAppStore.getState().attachBackend(backend);
      lastError = null;
      return { ok: true, version: info.version, profileId: profile.id };
    } catch (err) {
      const plain = errorToPlain(err);
      lastError = {
        code: plain.code,
        message: plain.message,
        ...(plain.profileId !== undefined ? { profileId: plain.profileId } : {}),
        ...(plain.canTakeOver !== undefined ? { canTakeOver: plain.canTakeOver } : {}),
      };
      // Keep the mock backend active so the shell still renders.
      if (typeof console !== 'undefined') {
        console.error('[anki] Failed to initialise the real Anki backend:', err instanceof AnkiError ? err.message : err);
      }
      if (typeof window !== 'undefined') {
        try {
          window.dispatchEvent(new CustomEvent('anki-install-error', { detail: lastError }));
        } catch {
          // CustomEvent unavailable: ignore.
        }
      }
      installPromise = null;
      if (options.throwOnError) throw err;
      return { ok: false, error: lastError };
    }
  })();
  return installPromise;
}

/**
 * Retry the last install while taking over the profile from the tab that
 * currently holds its lock. Used by the multi-tab lock screen.
 */
export async function takeOverLastProfile(): Promise<InstallResult> {
  return install({ ...lastInstallOptions, takeover: true });
}

export default install;
