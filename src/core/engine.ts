// AnkiEngine: high-level orchestration used by the Web Worker and by Node tests.
// Owns the wasm core, the in-memory VFS, persistence (dirty-file tracking) and
// profile lifecycle. The browser client talks to this through the worker.
import { AnkiCore } from '../runtime/ankiCore.ts';
import { Vfs, VfsError, normalizePath, type FsChange } from '../runtime/vfs.ts';
import { AnkiError, AnkiInitError, AnkiProfileLockedError, AnkiRpcError, errorToPlain } from '../runtime/errors.ts';
import {
  ownerOfPath, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME,
  type AnkiStorage, type FileWrite, type ProfileRecord, type StoredFile,
} from '../runtime/storage.ts';
import { derivePosixTimezone } from '../runtime/timezone.ts';
import { createDefaultProfileLock, isBrowserEnvironment, type ProfileLock } from '../runtime/profileLock.ts';
import type { AnkiNetHandler } from '../runtime/ankiNet.ts';
import { encodeRequest, decodeResponse, decodeBackendError, resolveMethod, type ResolvedMethod } from './proto.ts';
import type {
  AnkiApi, AnkiEvent, AnkiEventListener, AnkiState, DirEntryInfo, EngineDiagnostics, FileStatInfo,
  BackupOptions, InitOptions, InitResult, OpenProfileOptions, RpcEvent, WriteFileData,
} from './types.ts';

export type { EngineDiagnostics } from './types.ts';

export interface AnkiEngineOptions {
  storage: AnkiStorage;
  /** Loads the wasm bytes. The worker fetches options.wasmUrl; tests read the file. */
  loadWasm: (options: InitOptions) => Promise<Uint8Array | ArrayBuffer>;
  now?: () => number;
  /** Debounce for background persistence after filesystem changes (ms). Default 1000. */
  persistDebounceMs?: number;
  randomFill?: (buf: Uint8Array) => void;
  onEvent?: (event: AnkiEvent) => void;
  onLog?: (line: string, stream: 'stdout' | 'stderr') => void;
  /** Synchronous HTTP handler for the anki_net import (tests/Node); defaults to sync XHR in workers. */
  netHandler?: AnkiNetHandler;
  /**
   * Cross-tab profile lock. Omit to auto-detect (browser: Web Locks / BroadcastChannel;
   * Node: disabled). Pass null to disable explicitly, or a ProfileLock (tests).
   */
  profileLock?: ProfileLock | null;
  /**
   * Automatic backups before closing/switching a profile. Defaults to enabled with
   * folder '/anki/backups' and force=false (the core applies its own interval/rotation
   * preferences). Backup failures never block closing.
   */
  backup?: { enabled?: boolean; folder?: string; force?: boolean };
}

const COLLECTION_SERVICE = 'CollectionService';

function toBytes(data: WriteFileData): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new AnkiError('fs', 'Unsupported file data type; expected Uint8Array, ArrayBuffer, ArrayBufferView or string');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateProfileId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return 'p' + Date.now().toString(36) + rand;
}

export class AnkiEngine implements AnkiApi {
  readonly storage: AnkiStorage;
  readonly vfs: Vfs;
  private loadWasm: (options: InitOptions) => Promise<Uint8Array | ArrayBuffer>;
  private now: () => number;
  private persistDebounceMs: number;
  private randomFill?: (buf: Uint8Array) => void;
  private onEvent?: (event: AnkiEvent) => void;
  private listeners = new Set<AnkiEventListener>();
  private core: AnkiCore | null = null;
  private initialized = false;
  private initResult: InitResult | null = null;
  private initPromise: Promise<InitResult> | null = null;
  private currentProfile: ProfileRecord | null = null;
  private dirtyWrites = new Set<string>();
  private dirtyDeletes = new Set<string>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private lastPersistError: string | null = null;
  private netHandler?: AnkiNetHandler;
  private lock: ProfileLock | null = null;
  private takeoverHandling = false;
  private backupEnabled = true;
  private backupFolder = '/anki/backups';
  private backupForce = false;

  constructor(options: AnkiEngineOptions) {
    this.storage = options.storage;
    this.loadWasm = options.loadWasm;
    this.now = options.now ?? (() => Date.now());
    this.persistDebounceMs = options.persistDebounceMs ?? 1000;
    this.randomFill = options.randomFill;
    this.onEvent = options.onEvent;
    this.netHandler = options.netHandler;
    if (options.backup) {
      if (options.backup.enabled !== undefined) this.backupEnabled = options.backup.enabled;
      if (options.backup.folder) this.backupFolder = options.backup.folder;
      if (options.backup.force !== undefined) this.backupForce = options.backup.force;
    }
    if (options.profileLock !== undefined) {
      this.lock = options.profileLock;
    } else {
      this.lock = isBrowserEnvironment() ? createDefaultProfileLock() : null;
    }
    if (this.lock) {
      this.lock.setCallbacks({
        onTakeoverRequest: (profileId, fromTabId) => {
          void this.handleTakeoverRequest(profileId, fromTabId);
        },
        onReleased: (profileId, tabId) => {
          this.emit({ type: 'lock', action: 'released', profileId, tabId, fromOtherTab: true });
        },
        onAcquired: (profileId, tabId) => {
          this.emit({ type: 'lock', action: 'acquired', profileId, tabId, fromOtherTab: true });
        },
      });
    }
    this.vfs = new Vfs({
      now: this.now,
      onChange: (change) => this.handleFsChange(change),
      onStdout: (text) => options.onLog?.(text, 'stdout'),
      onStderr: (text) => options.onLog?.(text, 'stderr'),
    });
  }

  // ------------------------------------------------------------- lifecycle

  async init(options: InitOptions = {}): Promise<InitResult> {
    if (this.initialized && this.initResult) return this.initResult;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit(options).finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async doInit(options: InitOptions): Promise<InitResult> {
    // Language is chosen by the caller (bootstrap/i18n); an empty list lets the core decide.
    const preferredLangs = options.preferredLangs ? options.preferredLangs.filter((l) => typeof l === 'string' && l.trim().length > 0) : [];
    const server = options.server ?? false;
    let raw: Uint8Array | ArrayBuffer;
    try {
      raw = await this.loadWasm(options);
    } catch (err) {
      if (err instanceof AnkiError) throw err;
      throw new AnkiInitError('Failed to load Anki core wasm: ' + errorMessage(err), { cause: err });
    }
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (bytes.byteLength < 8) {
      throw new AnkiInitError('Anki core wasm is empty or invalid (' + bytes.byteLength + ' bytes). Has public/anki_core.wasm been built?');
    }
    const defaults: Record<string, string> = {
      TZ: derivePosixTimezone(),
      HOME: '/anki',
      TMPDIR: '/tmp',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      RUST_BACKTRACE: '0',
    };
    const env: Record<string, string> = { ...defaults, ...(options.env ?? {}) };
    if (options.timezone) env.TZ = options.timezone;
    let core: AnkiCore;
    try {
      core = await AnkiCore.instantiate(bytes, {
        vfs: this.vfs,
        wasiOptions: { env, args: ['anki'], randomFill: this.randomFill },
        ...(this.netHandler ? { netHandler: this.netHandler } : {}),
      });
    } catch (err) {
      if (err instanceof AnkiError) throw new AnkiInitError(err.message, { cause: err });
      throw new AnkiInitError('Failed to instantiate Anki core wasm: ' + errorMessage(err), { cause: err });
    }
    this.core = core;
    try {
      core.init({ preferredLangs, server });
    } catch (err) {
      this.core = null;
      if (err instanceof AnkiInitError) throw err;
      if (err instanceof AnkiError) throw new AnkiInitError(err.message, { cause: err });
      throw new AnkiInitError('anki_init failed: ' + errorMessage(err), { cause: err });
    }
    try {
      await this.storage.init();
    } catch (err) {
      this.core = null;
      throw new AnkiInitError('Failed to open persistent storage: ' + errorMessage(err), { cause: err });
    }
    // Restore globally-scoped files (/anki/imports, /anki/exports, ...).
    this.vfs.setTracking(false);
    try {
      for (const file of await this.storage.listGlobalFiles()) {
        try {
          this.vfs.importFile(file.path, file.data, file.mtimeMs);
        } catch {
          // Ignore malformed stored paths.
        }
      }
    } finally {
      this.vfs.setTracking(true);
    }
    this.dirtyWrites.clear();
    this.dirtyDeletes.clear();
    this.initialized = true;
    this.initResult = { version: core.version(), wasmBytes: bytes.byteLength, preferredLangs, server };
    this.emitState();
    return this.initResult;
  }

  private requireInitialized(): void {
    if (!this.initialized || !this.core) {
      throw new AnkiInitError('The Anki core is not initialized yet. Call anki.init() first.');
    }
  }

  private nowMs(): number {
    return this.now();
  }

  // --------------------------------------------------------------- profiles

  async listProfiles(): Promise<ProfileRecord[]> {
    this.requireInitialized();
    return this.storage.listProfiles();
  }

  async createProfile(name: string, options: { id?: string } = {}): Promise<ProfileRecord> {
    this.requireInitialized();
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) throw new AnkiError('protocol', 'Profile name must not be empty');
    let id = options.id;
    if (id !== undefined) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new AnkiError('protocol', 'Invalid profile id "' + id + '" (allowed: letters, digits, _ and -)');
      if (await this.storage.getProfile(id)) throw new AnkiError('protocol', 'A profile with id "' + id + '" already exists');
    }
    const existing = await this.storage.listProfiles();
    if (existing.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new AnkiError('protocol', 'A profile named "' + trimmed + '" already exists');
    }
    if (!id) {
      do {
        id = generateProfileId();
      } while (await this.storage.getProfile(id));
    }
    const t = this.nowMs();
    const profile: ProfileRecord = { id, name: trimmed, createdAt: t, updatedAt: t };
    await this.storage.putProfile(profile);
    this.emit({ type: 'profile', action: 'created', profile: { ...profile } });
    return profile;
  }

  async deleteProfile(id: string): Promise<void> {
    this.requireInitialized();
    const profile = await this.storage.getProfile(id);
    if (!profile) throw new AnkiError('protocol', 'User profile "' + id + '" does not exist');
    if (this.currentProfile && this.currentProfile.id === id) {
      await this.closeProfile();
    }
    await this.storage.deleteProfile(id);
    const lastId = await this.storage.getMeta<string>('lastProfileId');
    if (lastId === id) await this.storage.setMeta('lastProfileId', null);
    this.emit({ type: 'profile', action: 'deleted', profileId: id, profile });
  }

  private async resolveTargetProfile(id?: string): Promise<ProfileRecord> {
    if (id !== undefined && id !== null && id !== '') {
      const profile = await this.storage.getProfile(id);
      if (profile) return profile;
      // Convenience for a fresh database: opening the implicit default profile creates it.
      if (id === DEFAULT_PROFILE_ID && (await this.storage.listProfiles()).length === 0) {
        return this.createProfile(DEFAULT_PROFILE_NAME, { id: DEFAULT_PROFILE_ID });
      }
      throw new AnkiError('protocol', 'User profile "' + id + '" does not exist');
    }
    const lastId = await this.storage.getMeta<string>('lastProfileId');
    if (lastId) {
      const last = await this.storage.getProfile(lastId);
      if (last) return last;
    }
    const all = await this.storage.listProfiles();
    if (all.length > 0) return all[0]!;
    return this.createProfile(DEFAULT_PROFILE_NAME, { id: DEFAULT_PROFILE_ID });
  }

  async openProfile(id?: string, options: OpenProfileOptions = {}): Promise<ProfileRecord> {
    this.requireInitialized();
    const target = await this.resolveTargetProfile(id);
    // Already open in this tab: nothing to do (avoids releasing/reacquiring the lock).
    if (this.currentProfile && this.currentProfile.id === target.id) return this.currentProfile;
    if (this.currentProfile) await this.closeProfile();

    // Cross-tab exclusivity: only one tab may have a profile open at a time.
    if (this.lock) {
      let acquired = await this.lock.tryAcquire(target.id);
      if (!acquired && options.takeover) {
        this.emit({ type: 'lock', action: 'takeover-request', profileId: target.id, tabId: this.lock.tabId });
        this.lock.requestTakeover(target.id);
        const deadline = Date.now() + this.lock.takeoverTimeoutMs;
        while (!acquired && Date.now() < deadline) {
          await delay(50);
          acquired = await this.lock.tryAcquire(target.id);
        }
      }
      if (!acquired) {
        const message = options.takeover
          ? '该账户已在其他标签页打开，且对方标签页未响应接管请求'
          : '该账户已在其他标签页打开';
        throw new AnkiProfileLockedError(target.id, message);
      }
      this.emit({ type: 'lock', action: 'acquired', profileId: target.id, tabId: this.lock.tabId });
    }

    const releaseLock = (): void => {
      if (this.lock && this.lock.isHeldByMe(target.id)) {
        this.lock.release(target.id);
        this.emit({ type: 'lock', action: 'released', profileId: target.id, tabId: this.lock.tabId });
      }
    };

    try {
      // Persist any pending global file changes before switching.
      await this.autoPersist();

      const profileDir = '/anki/profiles/' + target.id;
      const collectionPath = profileDir + '/collection.anki2';
      const mediaFolderPath = profileDir + '/collection.media';
      const mediaDbPath = profileDir + '/collection.media.db2';

      // Restore this profile's files from persistence into the VFS.
      let stored: StoredFile[] = [];
      try {
        stored = await this.storage.listProfileFiles(target.id);
      } catch (err) {
        throw new AnkiError('storage', 'Failed to load profile files from storage: ' + errorMessage(err), { cause: err });
      }
      this.vfs.setTracking(false);
      try {
        this.vfs.clearSubtree('/anki/profiles');
        this.vfs.ensureDir('/anki/profiles');
        this.vfs.ensureDir(profileDir);
        this.vfs.ensureDir(profileDir + '/collection.media');
        for (const file of stored) {
          if (!file.path.startsWith(profileDir + '/')) continue;
          this.vfs.importFile(file.path, file.data, file.mtimeMs);
        }
      } finally {
        this.vfs.setTracking(true);
      }
      this.dirtyWrites.clear();
      this.dirtyDeletes.clear();
      this.clearPersistTimer();

      await this.rpc(COLLECTION_SERVICE, 'OpenCollection', {
        collectionPath,
        mediaFolderPath,
        mediaDbPath,
      });
      this.currentProfile = target;
      const updated: ProfileRecord = { ...target, updatedAt: this.nowMs() };
      this.currentProfile = updated;
      try {
        await this.storage.putProfile(updated);
        await this.storage.setMeta('lastProfileId', target.id);
      } catch (err) {
        // Non-fatal: the collection is open even if metadata could not be written.
        this.emit({ type: 'storage', action: 'error', error: errorToPlain(new AnkiError('storage', errorMessage(err))) });
      }
      // Force the newly created collection files to disk immediately.
      try {
        await this.flushDirty();
      } catch {
        // Error already emitted via the storage event.
      }
      this.emit({ type: 'profile', action: 'opened', profile: updated });
      this.emitState();
      return updated;
    } catch (err) {
      // Clean up so a failed open does not leave a half-loaded profile or lock behind.
      this.vfs.setTracking(false);
      try {
        this.vfs.clearSubtree('/anki/profiles');
        this.vfs.ensureDir('/anki/profiles');
      } finally {
        this.vfs.setTracking(true);
      }
      this.dirtyWrites.clear();
      this.dirtyDeletes.clear();
      if (this.currentProfile && this.currentProfile.id === target.id) this.currentProfile = null;
      releaseLock();
      throw err;
    }
  }

  async takeOverProfile(id?: string): Promise<ProfileRecord> {
    return this.openProfile(id, { takeover: true });
  }

  /**
   * Resolves which profile openProfile(id) would target without opening it (or closing the
   * current one). Used by the SharedWorker coordinator to decide whether a request would
   * switch profiles while other windows still use the open collection.
   */
  async resolveOpenTarget(id?: string): Promise<ProfileRecord> {
    this.requireInitialized();
    return await this.resolveTargetProfile(id);
  }

  /**
   * Creates a collection backup now (subject to the core's backup preferences unless
   * force is true). Returns true when a backup was created, false when skipped.
   */
  async backup(options: BackupOptions = {}): Promise<boolean> {
    this.requireInitialized();
    if (!this.currentProfile) return false;
    const folder = this.resolveBackupFolder(options.folder);
    // The core expects the backup folder to exist already.
    this.fsCall(() => this.vfs.ensureDir(folder));
    const result = await this.rpc<{ val?: boolean }>(COLLECTION_SERVICE, 'CreateBackup', {
      backupFolder: folder,
      force: options.force ?? this.backupForce,
      waitForCompletion: true,
    });
    return !!result.val;
  }

  private resolveBackupFolder(folder?: string): string {
    const raw = folder ?? this.backupFolder;
    const p = raw.startsWith('/') ? raw : '/anki/' + raw;
    return normalizePath(p);
  }

  /** Another tab asked us to close `profileId` so it can take over. */
  private async handleTakeoverRequest(profileId: string, fromTabId: string): Promise<void> {
    this.emit({ type: 'lock', action: 'takeover-request', profileId, tabId: fromTabId, fromOtherTab: true });
    if (!this.currentProfile || this.currentProfile.id !== profileId) return;
    if (this.takeoverHandling) return;
    this.takeoverHandling = true;
    try {
      // Graceful close flushes the collection and releases the lock for the other tab.
      await this.closeProfile();
    } catch {
      // Best effort: make sure the lock is released even if closing failed.
      if (this.lock && this.lock.isHeldByMe(profileId)) this.lock.release(profileId);
    } finally {
      this.takeoverHandling = false;
    }
  }

  async closeProfile(): Promise<void> {
    if (!this.initialized) return;
    const profile = this.currentProfile;
    if (!profile) {
      try {
        await this.flushDirty();
      } catch {
        // Already reported through the storage event.
      }
      return;
    }
    // Best-effort automatic backup before closing/switching/exiting. The core decides
    // whether a backup is due (interval/rotation preferences); failures must never block.
    if (this.backupEnabled) {
      try {
        const folder = this.resolveBackupFolder();
        this.vfs.ensureDir(folder);
        await this.rpc(COLLECTION_SERVICE, 'CreateBackup', {
          backupFolder: folder,
          force: this.backupForce,
          waitForCompletion: true,
        });
      } catch {
        // Ignore backup failures (they are reported through the rpc event).
      }
    }
    try {
      await this.rpc(COLLECTION_SERVICE, 'CloseCollection', { downgradeToSchema11: false });
    } catch {
      // Core may report that no collection is open; we still flush and reset below.
    }
    let flushError: unknown = null;
    this.clearPersistTimer();
    try {
      await this.flushDirty();
    } catch (err) {
      flushError = err;
    }
    // Drop the profile's in-memory files; keep global files (/anki/imports, /anki/exports).
    this.vfs.setTracking(false);
    try {
      this.vfs.clearSubtree('/anki/profiles');
      this.vfs.ensureDir('/anki/profiles');
    } finally {
      this.vfs.setTracking(true);
    }
    this.dirtyWrites.clear();
    this.dirtyDeletes.clear();
    this.currentProfile = null;
    if (this.lock && this.lock.isHeldByMe(profile.id)) {
      this.lock.release(profile.id);
      this.emit({ type: 'lock', action: 'released', profileId: profile.id, tabId: this.lock.tabId });
    }
    this.emit({ type: 'profile', action: 'closed', profileId: profile.id, profile });
    this.emitState();
    if (flushError) throw flushError;
  }

  async openCollection(id?: string, options: OpenProfileOptions = {}): Promise<ProfileRecord> {
    return this.openProfile(id, options);
  }

  async closeCollection(): Promise<void> {
    return this.closeProfile();
  }

  /** Releases timers and the cross-tab lock (used when tearing the engine down). */
  dispose(): void {
    this.clearPersistTimer();
    if (this.lock) {
      this.lock.close();
      this.lock = null;
    }
  }

  // -------------------------------------------------------------------- RPC

  private async invokeRpc(resolved: ResolvedMethod, requestBytes: Uint8Array): Promise<Uint8Array> {
    const core = this.core;
    if (!core) throw new AnkiInitError('The Anki core is not initialized yet. Call anki.init() first.');
    const raw = core.rpc(resolved.service.index, resolved.method.index, requestBytes);
    let failure: unknown = null;
    let response: Uint8Array = new Uint8Array(0);
    if (raw.status === 0) {
      response = raw.data;
    } else if (raw.status === 1) {
      const info = decodeBackendError(raw.data);
      failure = new AnkiRpcError({
        message: info.message,
        kind: info.kind,
        service: resolved.service.name,
        method: resolved.method.name,
        context: info.context,
        backtrace: info.backtrace,
      });
    } else {
      const text = new TextDecoder().decode(raw.data).trim();
      failure = new AnkiRpcError({
        message: text || 'Anki core reported an unspecified error',
        kind: 'UNKNOWN',
        service: resolved.service.name,
        method: resolved.method.name,
      });
    }
    // Persist any files the call created/changed (including partial writes on failure).
    await this.autoPersist();
    if (failure) throw failure;
    return response;
  }

  private emitRpcFailure(label: { service: string; method: string }, startedAt: number, err: unknown): void {
    this.emit({
      type: 'rpc',
      service: label.service,
      method: label.method,
      ok: false,
      durationMs: Math.max(0, this.nowMs() - startedAt),
      error: errorToPlain(err),
    });
  }

  async rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    this.requireInitialized();
    const startedAt = this.nowMs();
    const label = { service, method };
    try {
      const resolved = resolveMethod(service, method);
      label.service = resolved.service.name;
      label.method = resolved.method.name;
      const requestBytes = encodeRequest(resolved.method, request);
      const responseBytes = await this.invokeRpc(resolved, requestBytes);
      const decoded = decodeResponse(resolved.method, responseBytes) as T;
      this.emit({ type: 'rpc', service: label.service, method: label.method, ok: true, durationMs: Math.max(0, this.nowMs() - startedAt) });
      return decoded;
    } catch (err) {
      this.emitRpcFailure(label, startedAt, err);
      throw err;
    }
  }

  async call<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    return this.rpc<T>(service, method, request);
  }

  async rpcRaw(service: string, method: string, requestBytes?: Uint8Array): Promise<Uint8Array> {
    this.requireInitialized();
    const startedAt = this.nowMs();
    const label = { service, method };
    try {
      const resolved = resolveMethod(service, method);
      label.service = resolved.service.name;
      label.method = resolved.method.name;
      const response = await this.invokeRpc(resolved, requestBytes ?? new Uint8Array(0));
      this.emit({ type: 'rpc', service: label.service, method: label.method, ok: true, durationMs: Math.max(0, this.nowMs() - startedAt) });
      return response;
    } catch (err) {
      this.emitRpcFailure(label, startedAt, err);
      throw err;
    }
  }

  // ------------------------------------------------------------- file system

  private apiPath(path: string): string {
    if (typeof path !== 'string' || !path.trim()) throw new AnkiError('fs', 'Path must not be empty');
    const p = path.startsWith('/') ? path : '/anki/' + path;
    return normalizePath(p);
  }

  private fsCall<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof VfsError) throw new AnkiError('fs', 'File operation failed: ' + err.message, { cause: err });
      throw err;
    }
  }

  async writeFile(path: string, data: WriteFileData): Promise<void> {
    this.requireInitialized();
    const p = this.apiPath(path);
    const bytes = toBytes(data);
    this.fsCall(() => this.vfs.writeHostFile(p, bytes, { mkdirs: true }));
    await this.flushDirty();
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.requireInitialized();
    const p = this.apiPath(path);
    return this.fsCall(() => this.vfs.readHostFile(p));
  }

  async removeFile(path: string): Promise<void> {
    this.requireInitialized();
    const p = this.apiPath(path);
    this.fsCall(() => this.vfs.removeHostFile(p));
    await this.flushDirty();
  }

  async removeDir(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    this.requireInitialized();
    const p = this.apiPath(path);
    this.fsCall(() => {
      if (options.recursive) this.vfs.removeDirRecursive(p);
      else this.vfs.rmdir(p);
    });
    await this.flushDirty();
  }

  async listDir(path: string): Promise<DirEntryInfo[]> {
    this.requireInitialized();
    const p = this.apiPath(path);
    return this.fsCall(() => this.vfs.listDir(p));
  }

  async makeDir(path: string): Promise<void> {
    this.requireInitialized();
    const p = this.apiPath(path);
    this.fsCall(() => this.vfs.ensureDir(p));
  }

  async fileExists(path: string): Promise<boolean> {
    this.requireInitialized();
    const p = this.apiPath(path);
    return this.vfs.exists(p);
  }

  async statFile(path: string): Promise<FileStatInfo | null> {
    this.requireInitialized();
    const p = this.apiPath(path);
    if (!this.vfs.exists(p)) return null;
    const st = this.fsCall(() => this.vfs.stat(p));
    return { type: st.type, size: st.size, mtimeMs: st.mtimeMs };
  }

  // ------------------------------------------------------------- persistence

  private handleFsChange(change: FsChange): void {
    if (change.type === 'write') {
      this.dirtyDeletes.delete(change.path);
      this.dirtyWrites.add(change.path);
    } else {
      this.dirtyWrites.delete(change.path);
      this.dirtyDeletes.add(change.path);
    }
    if (this.initialized) this.schedulePersist();
  }

  private clearPersistTimer(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushDirty().catch(() => {
        // Errors are reported via the storage event; dirty paths stay queued for retry.
      });
    }, this.persistDebounceMs);
  }

  private async autoPersist(): Promise<void> {
    if (this.dirtyWrites.size === 0 && this.dirtyDeletes.size === 0) return;
    this.clearPersistTimer();
    try {
      await this.flushDirty();
    } catch {
      // Errors are reported via the storage event; RPC results still return.
    }
  }

  /** Queue a persistence pass; passes are serialized so snapshots never race. */
  private flushDirty(): Promise<void> {
    this.clearPersistTimer();
    const task = this.persistChain.catch(() => {}).then(() => this.persistDirtyOnce());
    this.persistChain = task.catch(() => {});
    return task;
  }

  private async persistDirtyOnce(): Promise<void> {
    const writePaths = [...this.dirtyWrites];
    const deleted = [...this.dirtyDeletes];
    this.dirtyWrites.clear();
    this.dirtyDeletes.clear();
    if (writePaths.length === 0 && deleted.length === 0) return;
    const deletedSet = new Set(deleted);
    const files: FileWrite[] = [];
    for (const path of writePaths) {
      if (deletedSet.has(path)) continue;
      if (!this.vfs.exists(path)) {
        deleted.push(path);
        deletedSet.add(path);
        continue;
      }
      try {
        const st = this.vfs.stat(path);
        if (st.type !== 'file') continue;
        const data = this.vfs.readHostFile(path);
        files.push({ path, data, mtimeMs: st.mtimeMs, owner: ownerOfPath(path) });
      } catch {
        deleted.push(path);
        deletedSet.add(path);
      }
    }
    try {
      await this.storage.writeFiles(files, deleted);
      this.lastPersistError = null;
      this.emit({ type: 'storage', action: 'flushed', files: files.length + deleted.length });
    } catch (err) {
      for (const f of files) this.dirtyWrites.add(f.path);
      for (const p of deleted) this.dirtyDeletes.add(p);
      const error = new AnkiError('storage', 'Failed to persist files: ' + errorMessage(err), { cause: err });
      this.lastPersistError = error.message;
      this.emit({ type: 'storage', action: 'error', error: errorToPlain(error) });
      throw error;
    }
  }

  async flush(): Promise<void> {
    this.requireInitialized();
    await this.flushDirty();
  }

  // ------------------------------------------------------------ state/events

  getState(): AnkiState {
    return {
      initialized: this.initialized,
      profileId: this.currentProfile ? this.currentProfile.id : null,
      busy: false,
    };
  }

  getDiagnostics(): EngineDiagnostics {
    return {
      version: this.initResult?.version ?? '',
      profileId: this.currentProfile?.id ?? null,
      initialized: this.initialized,
      unknownImports: this.core ? [...this.core.unknownImports] : [],
      wasiLastError: this.core && this.core.wasi.lastError ? errorMessage(this.core.wasi.lastError) : null,
      stdout: this.vfs.stdout,
      stderr: this.vfs.stderr,
      dirtyWrites: this.dirtyWrites.size,
      dirtyDeletes: this.dirtyDeletes.size,
      lockKind: this.lock ? this.lock.kind : 'none',
      lockTabId: this.lock ? this.lock.tabId : null,
      net: this.netHandler ? 'custom' : typeof XMLHttpRequest !== 'undefined' ? 'sync-xhr' : 'unavailable',
    };
  }

  subscribe(listener: AnkiEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onRpc(listener: (event: RpcEvent) => void): () => void {
    return this.subscribe((event) => {
      if (event.type === 'rpc') listener(event);
    });
  }

  private emit(event: AnkiEvent): void {
    if (this.onEvent) {
      try {
        this.onEvent(event);
      } catch {
        // Listener errors must never break RPC handling.
      }
    }
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  private emitState(): void {
    this.emit({ type: 'state', state: this.getState() });
  }
}
