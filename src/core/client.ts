// Main-thread client for the Anki core worker.
// All methods are async and exchange structured-cloneable values with the worker.
import type {
  AnkiApi, AnkiEvent, AnkiEventListener, AnkiState, DirEntryInfo, EngineDiagnostics, ErrorSummary,
  BackupOptions, FileStatInfo, InitOptions, InitResult, OpenProfileOptions, ProfileRecord, RpcEvent, WriteFileData,
} from './types.ts';
import type { WorkerOp, WorkerRequest, WorkerResponse, WorkerPing } from '../workers/protocol.ts';
import { AnkiError, AnkiInitError, deserializeError } from '../runtime/errors.ts';

/** SharedWorker name; same origin + URL + name => same worker instance across windows. */
export const SHARED_WORKER_NAME = 'anki-core';

/** How a client reaches the Anki core. */
export type AnkiTransport = 'shared-worker' | 'dedicated-worker' | 'custom';

/**
 * Common interface implemented by Worker (dedicated) and the SharedWorker port adapter.
 * SharedWorker itself is not a Worker: its MessagePort is the message channel, while
 * script load errors surface on the SharedWorker object's `onerror`.
 */
interface WorkerLike {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  terminate(): void;
}

export interface AnkiClientOptions {
  /** Custom worker factory (useful for tests or non-Vite bundlers). Forces the dedicated path. */
  createWorker?: () => Worker;
  /** Override the dedicated worker entry URL; defaults to ../workers/anki.worker.ts via import.meta.url. */
  workerUrl?: string | URL;
  /**
   * Use a SharedWorker so every same-origin window (main window + popup windows) shares
   * one Anki core / one open collection. Defaults to true when SharedWorker is available
   * in a browser; falls back to a dedicated Worker when SharedWorker is missing or its
   * construction throws. Set false to force the legacy per-window worker + Web Locks
   * profile lock (also the fallback for browsers without SharedWorker).
   */
  useSharedWorker?: boolean;
  /** Override the SharedWorker entry URL; defaults to ../workers/anki.shared.worker.ts. */
  sharedWorkerUrl?: string | URL;
  /** SharedWorker instance name (same URL + name => same worker). Defaults to 'anki-core'. */
  sharedWorkerName?: string;
  /** Default IndexedDB database name used when init() does not provide one (smoke tests). */
  dbName?: string;
}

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
declare const __ANKI_BUILD_ID__: string;

export class AnkiClient implements AnkiApi {
  private readonly options: AnkiClientOptions;
  private worker: WorkerLike | null = null;
  private transport: AnkiTransport = 'dedicated-worker';
  private cleanupSharedListeners: (() => void) | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void; op: string }>();
  private listeners = new Set<AnkiEventListener>();
  private rpcListeners = new Set<(event: RpcEvent) => void>();
  private state: AnkiState = { initialized: false, profileId: null, busy: false };
  private initResult: InitResult | null = null;
  private initPromise: Promise<InitResult> | null = null;
  private lastError: ErrorSummary | null = null;

  constructor(options: AnkiClientOptions = {}) {
    this.options = { ...options };
  }

  /** Transport currently in use (or the one that will be used before the first request). */
  getTransport(): AnkiTransport {
    if (this.worker) return this.transport;
    if (this.options.createWorker) return 'custom';
    return this.prefersSharedWorker() ? 'shared-worker' : 'dedicated-worker';
  }

  private prefersSharedWorker(): boolean {
    if (this.options.createWorker || this.options.workerUrl) return false;
    if (this.options.useSharedWorker === false) return false;
    return typeof SharedWorker !== 'undefined' && typeof window !== 'undefined' && typeof location !== 'undefined';
  }

  /**
   * Creates the message channel to the Anki core: a SharedWorker port when possible
   * (default in browsers), otherwise a dedicated Worker.
   */
  private createEndpoint(): WorkerLike {
    if (this.prefersSharedWorker()) {
      try {
        const name = this.options.sharedWorkerName ?? SHARED_WORKER_NAME;
        const shared = this.options.sharedWorkerUrl
          ? new SharedWorker(this.options.sharedWorkerUrl, { type: 'module', name })
          : // Keep this expression inline: Vite detects `new SharedWorker(new URL(..., import.meta.url))`
            // and bundles the worker entry for both dev and production builds.
            new SharedWorker(new URL('../workers/anki.shared.worker.ts', import.meta.url), { type: 'module', name });
        this.transport = 'shared-worker';
        return this.adaptSharedWorker(shared);
      } catch (err) {
        if (typeof console !== 'undefined') {
          console.warn('[anki] SharedWorker unavailable, falling back to a dedicated worker:', errorMessage(err));
        }
      }
    }
    if (this.options.createWorker) {
      this.transport = 'custom';
      return this.options.createWorker() as unknown as WorkerLike;
    }
    const url = this.options.workerUrl ?? new URL('../workers/anki.worker.ts', import.meta.url);
    this.transport = 'dedicated-worker';
    return new Worker(url, { type: 'module', name: SHARED_WORKER_NAME }) as unknown as WorkerLike;
  }

  /**
   * Adapts a SharedWorker to the same postMessage/onmessage/onerror surface as a
   * dedicated Worker. terminate() only disconnects this window's port (detach + close);
   * the shared core keeps running for the other windows.
   */
  private adaptSharedWorker(shared: SharedWorker): WorkerLike {
    const port = shared.port;
    const endpoint: WorkerLike = {
      postMessage: (message) => port.postMessage(message),
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate: () => {
        try {
          port.postMessage({ op: 'detach', requestId: 0 });
        } catch {
          // Port already closed.
        }
        try {
          port.close();
        } catch {
          // Port already closed.
        }
        this.cleanupSharedListeners?.();
        this.cleanupSharedListeners = null;
      },
    };
    port.onmessage = (event: MessageEvent) => {
      endpoint.onmessage?.(event);
    };
    port.onmessageerror = (event: MessageEvent) => {
      endpoint.onmessageerror?.(event);
    };
    shared.onerror = (event: ErrorEvent) => {
      endpoint.onerror?.(event);
    };
    try {
      port.start();
    } catch {
      // Older engines start the port automatically when onmessage is assigned.
    }
    if (typeof window !== 'undefined') {
      const detach = () => {
        try {
          port.postMessage({ op: 'detach', requestId: 0 });
        } catch {
          // Port already closed.
        }
      };
      const onPageShow = (event: PageTransitionEvent) => {
        // After a bfcache restore the worker may have dropped this port as dead while
        // the page was frozen; re-attach to the current profile so events flow again.
        if (event.persisted && this.state.profileId) {
          void this.request({ op: 'openProfile', profileId: this.state.profileId }).catch(() => {
            // Another window may have switched profiles meanwhile; the UI state stays as-is.
          });
        }
      };
      window.addEventListener('pagehide', detach);
      window.addEventListener('beforeunload', detach);
      window.addEventListener('pageshow', onPageShow);
      this.cleanupSharedListeners = () => {
        window.removeEventListener('pagehide', detach);
        window.removeEventListener('beforeunload', detach);
        window.removeEventListener('pageshow', onPageShow);
      };
    }
    return endpoint;
  }

  // ------------------------------------------------------------- lifecycle

  private defaultWasmUrl(): string {
    const base = (import.meta.env && import.meta.env.BASE_URL) || '/';
    const baseWithSlash = base.endsWith('/') ? base : base + '/';
    const origin = typeof location !== 'undefined' && location.href ? location.href : 'http://localhost/';
    const url = new URL(baseWithSlash + 'anki_core.wasm', origin);
    // The wasm URL is served with Cache-Control: max-age=3600. A per-build
    // query keeps the browser from reusing a previous build's core after a
    // deploy (the worker is passed this URL in its init options).
    const buildId = typeof __ANKI_BUILD_ID__ !== 'undefined' ? __ANKI_BUILD_ID__ : '';
    if (buildId) url.searchParams.set('v', buildId);
    return url.href;
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    let worker: WorkerLike;
    try {
      worker = this.createEndpoint();
    } catch (err) {
      throw new AnkiInitError('Failed to create the Anki worker: ' + errorMessage(err), { cause: err });
    }
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as WorkerResponse | WorkerPing | null;
      if (data && typeof data === 'object' && 'ping' in data) {
        // Liveness probe from the SharedWorker's "is another window using the profile?" check.
        try {
          worker.postMessage({ op: 'pong', seq: (data as WorkerPing).ping, requestId: 0 });
        } catch {
          // Ignore: the port may already be gone.
        }
        return;
      }
      this.handleMessage(data as WorkerResponse);
    };
    worker.onerror = (event: ErrorEvent) => {
      const message = event && event.message ? event.message : 'unknown worker error';
      const err = new AnkiError('wasm', 'Anki worker crashed: ' + message);
      this.failAllPending(err);
      this.worker = null;
      this.initResult = null;
      this.state = { ...this.state, initialized: false };
      this.emitState();
      this.emit({ type: 'state', state: { ...this.state } });
    };
    worker.onmessageerror = () => {
      const err = new AnkiError('protocol', 'Failed to deserialize a message from the Anki worker');
      this.failAllPending(err);
    };
    this.worker = worker;
    return worker;
  }

  private failAllPending(err: unknown): void {
    this.lastError = { code: err instanceof AnkiError ? err.code : 'unknown', message: errorMessage(err) };
    for (const [, entry] of this.pending) entry.reject(err);
    this.pending.clear();
    this.updateBusy();
  }

  private handleMessage(message: WorkerResponse): void {
    if ('event' in message) {
      const event = message.event;
      if (event.type === 'state') {
        this.state = { ...this.state, initialized: event.state.initialized, profileId: event.state.profileId };
      } else if (event.type === 'profile') {
        if (event.action === 'opened' && event.profile) this.state = { ...this.state, profileId: event.profile.id };
        if (event.action === 'closed') this.state = { ...this.state, profileId: null };
        if (event.action === 'deleted' && event.profileId && this.state.profileId === event.profileId) this.state = { ...this.state, profileId: null };
      }
      this.emit(event);
      return;
    }
    const entry = this.pending.get(message.requestId);
    if (!entry) return;
    this.pending.delete(message.requestId);
    this.updateBusy();
    if (message.ok) {
      entry.resolve(message.result);
    } else {
      const err = deserializeError(message.error);
      this.lastError = { code: message.error.code, message: message.error.message, kind: message.error.kind, service: message.error.service, method: message.error.method };
      entry.reject(err);
    }
  }

  private updateBusy(): void {
    const busy = this.pending.size > 0;
    if (busy !== this.state.busy) {
      this.state = { ...this.state, busy };
      this.emitState();
    }
  }

  private emitState(): void {
    this.emit({ type: 'state', state: { ...this.state } });
  }

  private emit(event: AnkiEvent): void {
    if (event.type === 'rpc') {
      for (const listener of [...this.rpcListeners]) {
        try {
          listener(event);
        } catch {
          // Ignore listener errors.
        }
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

  private request<T>(payload: WorkerOp): Promise<T> {
    let worker: WorkerLike;
    try {
      worker = this.ensureWorker();
    } catch (err) {
      return Promise.reject(err);
    }
    const id = this.nextId++;
    // requestId is assigned last so operation payload fields can never overwrite it.
    const message = { ...payload, requestId: id } as WorkerRequest;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, op: payload.op });
      this.updateBusy();
      try {
        worker.postMessage(message);
      } catch (err) {
        this.pending.delete(id);
        this.updateBusy();
        reject(new AnkiError('protocol', 'Failed to send message to the Anki worker: ' + errorMessage(err), { cause: err }));
      }
    });
  }

  async init(options: InitOptions = {}): Promise<InitResult> {
    if (this.initResult) return this.initResult;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const resolved: InitOptions = { ...options };
      if (!resolved.wasmUrl) resolved.wasmUrl = this.defaultWasmUrl();
      if (!resolved.dbName && this.options.dbName) resolved.dbName = this.options.dbName;
      const result = await this.request<InitResult>({ op: 'init', options: resolved });
      this.initResult = result;
      this.state = { ...this.state, initialized: true };
      this.emitState();
      return result;
    })().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  // --------------------------------------------------------------- profiles

  async listProfiles(): Promise<ProfileRecord[]> {
    return await this.request<ProfileRecord[]>({ op: 'listProfiles' });
  }

  async createProfile(name: string, options: { id?: string } = {}): Promise<ProfileRecord> {
    return await this.request<ProfileRecord>({ op: 'createProfile', name, profileId: options.id });
  }

  async deleteProfile(id: string): Promise<void> {
    await this.request<void>({ op: 'deleteProfile', profileId: id });
    if (this.state.profileId === id) {
      this.state = { ...this.state, profileId: null };
      this.emitState();
    }
  }

  async openProfile(id?: string, options: OpenProfileOptions = {}): Promise<ProfileRecord> {
    const profile = await this.request<ProfileRecord>({
      op: 'openProfile',
      profileId: id,
      ...(options.takeover ? { takeover: true } : {}),
    });
    this.state = { ...this.state, profileId: profile.id };
    this.emitState();
    return profile;
  }

  async takeOverProfile(id?: string): Promise<ProfileRecord> {
    return this.openProfile(id, { takeover: true });
  }

  async closeProfile(): Promise<void> {
    await this.request<void>({ op: 'closeProfile' });
    this.state = { ...this.state, profileId: null };
    this.emitState();
  }

  async openCollection(id?: string, options: OpenProfileOptions = {}): Promise<ProfileRecord> {
    return this.openProfile(id, options);
  }

  async closeCollection(): Promise<void> {
    return this.closeProfile();
  }

  async backup(options: BackupOptions = {}): Promise<boolean> {
    return await this.request<boolean>({ op: 'backup', force: options.force, folder: options.folder });
  }

  // -------------------------------------------------------------------- RPC

  async rpc<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    return await this.request<T>({ op: 'rpc', service, method, request });
  }

  async call<T = Record<string, unknown>>(service: string, method: string, request?: unknown): Promise<T> {
    return this.rpc<T>(service, method, request);
  }

  async rpcRaw(service: string, method: string, requestBytes?: Uint8Array): Promise<Uint8Array> {
    const result = await this.request<Uint8Array>({ op: 'rpcRaw', service, method, requestBytes });
    return result instanceof Uint8Array ? result : new Uint8Array(result as ArrayBuffer);
  }

  // ------------------------------------------------------------- file system

  async writeFile(path: string, data: WriteFileData): Promise<void> {
    const bytes = toBytes(data);
    // Copy views so structured clone does not retain extra bytes / buffers.
    const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
    await this.request<void>({ op: 'writeFile', path, data: copy });
  }

  async readFile(path: string): Promise<Uint8Array> {
    const result = await this.request<Uint8Array>({ op: 'readFile', path });
    return result instanceof Uint8Array ? result : new Uint8Array(result as ArrayBuffer);
  }

  async removeFile(path: string): Promise<void> {
    await this.request<void>({ op: 'removeFile', path });
  }

  async removeDir(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    await this.request<void>({ op: 'removeDir', path, recursive: options.recursive });
  }

  async listDir(path: string): Promise<DirEntryInfo[]> {
    return await this.request<DirEntryInfo[]>({ op: 'listDir', path });
  }

  async makeDir(path: string): Promise<void> {
    await this.request<void>({ op: 'makeDir', path });
  }

  async fileExists(path: string): Promise<boolean> {
    return await this.request<boolean>({ op: 'fileExists', path });
  }

  async statFile(path: string): Promise<FileStatInfo | null> {
    return await this.request<FileStatInfo | null>({ op: 'statFile', path });
  }

  async flush(): Promise<void> {
    await this.request<void>({ op: 'flush' });
  }

  async getDiagnostics(): Promise<EngineDiagnostics> {
    const diagnostics = await this.request<EngineDiagnostics>({ op: 'diagnostics' });
    return { ...diagnostics, transport: this.getTransport() };
  }

  // ------------------------------------------------------------ state/events

  getState(): AnkiState {
    return { ...this.state };
  }

  /** Last error seen by the client (RPC/workflow errors included). */
  getLastError(): ErrorSummary | null {
    return this.lastError ? { ...this.lastError } : null;
  }

  subscribe(listener: AnkiEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onRpc(listener: (event: RpcEvent) => void): () => void {
    this.rpcListeners.add(listener);
    return () => {
      this.rpcListeners.delete(listener);
    };
  }

  /**
   * Terminates the worker (in-flight requests reject). For the SharedWorker transport
   * this only disconnects this window's port: the shared core stays alive for the other
   * windows. Call init() again to reconnect/restart.
   */
  terminate(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.cleanupSharedListeners?.();
      this.cleanupSharedListeners = null;
    }
    this.failAllPending(new AnkiInitError('Anki client was terminated'));
    this.initResult = null;
    this.state = { initialized: false, profileId: null, busy: false };
    this.emitState();
  }
}
