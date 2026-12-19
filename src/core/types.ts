// Public types for the Anki client API (shared by AnkiEngine, worker and AnkiClient).
import type { ProfileRecord } from '../runtime/storage.ts';

export type { ProfileRecord };

export interface InitOptions {
  /** URL of anki_core.wasm. Defaults to <document.baseURI>/anki_core.wasm in the browser. */
  wasmUrl?: string;
  /** Locale preference order passed to anki_init. Defaults to the resolved UI language (en-US unless overridden). */
  preferredLangs?: string[];
  /** Passed to anki_init; always false for the pure browser build. */
  server?: boolean;
  /** Extra environment variables for the WASI runtime (e.g. TZ). */
  env?: Record<string, string>;
  /** POSIX TZ string (e.g. 'CST-8'); defaults to a fixed-offset string derived from the browser timezone. */
  timezone?: string;
  /** IndexedDB database name (default 'ankiweb-ng'). Useful for tests / isolated debug sessions. */
  dbName?: string;
}

export interface InitResult {
  /** Core version string (from anki_version). */
  version: string;
  wasmBytes: number;
  preferredLangs: string[];
  server: boolean;
}

export interface DirEntryInfo {
  name: string;
  type: 'file' | 'dir';
  size: number;
  mtimeMs: number;
}

export interface FileStatInfo {
  type: 'file' | 'dir';
  size: number;
  mtimeMs: number;
}

export interface ErrorSummary {
  code: string;
  message: string;
  kind?: string;
  service?: string;
  method?: string;
  profileId?: string;
  canTakeOver?: boolean;
}

/** Options for openProfile(). */
export interface BackupOptions {
  /** Force a backup even if the configured backup interval has not elapsed. */
  force?: boolean;
  /** Override the backup folder (default '/anki/backups'). */
  folder?: string;
}

export interface OpenProfileOptions {
  /**
   * Ask the tab currently holding the profile lock to close it and take over.
   * Without this flag a locked profile rejects with AnkiProfileLockedError
   * (code 'locked', message '该账户已在其他标签页打开').
   */
  takeover?: boolean;
}

export interface RpcEvent {
  type: 'rpc';
  service: string;
  method: string;
  ok: boolean;
  durationMs: number;
  error?: ErrorSummary;
}

export interface ProfileEvent {
  type: 'profile';
  action: 'opened' | 'closed' | 'created' | 'deleted';
  profile?: ProfileRecord;
  profileId?: string;
}

export interface StorageEvent {
  type: 'storage';
  action: 'flushed' | 'error';
  files?: number;
  error?: ErrorSummary;
}

export interface StateEvent {
  type: 'state';
  state: AnkiState;
}

/** Multi-tab profile lock notifications (BroadcastChannel). */
export interface LockEvent {
  type: 'lock';
  action: 'acquired' | 'released' | 'takeover-request' | 'lost';
  profileId: string;
  /** Tab that acquired/released the lock (for 'released'/'acquired' from other tabs). */
  tabId?: string;
  /** True when the event originated from another tab. */
  fromOtherTab?: boolean;
}

export type AnkiEvent = RpcEvent | ProfileEvent | StorageEvent | StateEvent | LockEvent;
export type AnkiEventListener = (event: AnkiEvent) => void;

export interface AnkiState {
  initialized: boolean;
  profileId: string | null;
  busy: boolean;
}

export interface EngineDiagnostics {
  version: string;
  profileId: string | null;
  initialized: boolean;
  unknownImports: string[];
  wasiLastError: string | null;
  stdout: string;
  stderr: string;
  dirtyWrites: number;
  dirtyDeletes: number;
  /** Cross-tab lock backend in use ('web-locks' | 'broadcast-lease' | 'memory' | 'none'). */
  lockKind: string;
  lockTabId: string | null;
  /** Whether an anki_net HTTP handler is active ('sync-xhr' | 'custom' | 'unavailable'). */
  net: string;
  /**
   * Client-to-core transport, filled in by AnkiClient (raw AnkiEngine diagnostics omit it):
   * 'shared-worker' = one core shared by all same-origin windows, 'dedicated-worker' = the
   * per-window fallback, 'custom' = a caller-provided createWorker factory.
   */
  transport?: 'shared-worker' | 'dedicated-worker' | 'custom';
}

/** Alias kept for compatibility with the earlier openCollection/closeCollection naming. */
export type WriteFileData = Uint8Array | ArrayBuffer | ArrayBufferView | string;

export interface AnkiApi {
  /** Loads anki_core.wasm, runs anki_init and opens the persistence layer. */
  init(options?: InitOptions): Promise<InitResult>;
  listProfiles(): Promise<ProfileRecord[]>;
  createProfile(name: string, options?: { id?: string }): Promise<ProfileRecord>;
  deleteProfile(id: string): Promise<void>;
  /**
   * Opens a profile: restores its files from storage and calls CollectionService.OpenCollection.
   * Throws AnkiProfileLockedError when the profile is open in another tab, unless
   * options.takeover is true (asks the other tab to close and releases its lock).
   */
  openProfile(id?: string, options?: OpenProfileOptions): Promise<ProfileRecord>;
  /** Takes over a profile that is currently open in another tab. */
  takeOverProfile(id?: string): Promise<ProfileRecord>;
  /**
   * Creates a collection backup in /anki/backups (core decides via backup preferences
   * and minimum interval unless force is true). Returns true when a backup was created.
   * Requires an open profile; returns false when no profile is open.
   */
  backup(options?: BackupOptions): Promise<boolean>;
  /** Closes the open collection, forces a flush to persistent storage. */
  closeProfile(): Promise<void>;
  openCollection(id?: string, options?: OpenProfileOptions): Promise<ProfileRecord>;
  closeCollection(): Promise<void>;
  /** Typed-ish RPC: plain JS request object -> plain JS response object (camelCase fields, enums as names). */
  rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T>;
  call<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T>;
  /** Raw protobuf RPC: request bytes -> response bytes. */
  rpcRaw(service: string, method: string, requestBytes?: Uint8Array): Promise<Uint8Array>;
  writeFile(path: string, data: WriteFileData): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  removeFile(path: string): Promise<void>;
  removeDir(path: string, options?: { recursive?: boolean }): Promise<void>;
  listDir(path: string): Promise<DirEntryInfo[]>;
  makeDir(path: string): Promise<void>;
  fileExists(path: string): Promise<boolean>;
  statFile(path: string): Promise<FileStatInfo | null>;
  flush(): Promise<void>;
  getState(): AnkiState;
  subscribe(listener: AnkiEventListener): () => void;
  onRpc(listener: (event: RpcEvent) => void): () => void;
}
