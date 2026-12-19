// Reusable worker-side host for the Anki engine. Shared by the Dedicated Worker
// (src/workers/anki.worker.ts) and the SharedWorker (src/workers/anki.shared.worker.ts).
//
// It owns the single AnkiEngine (wasm + WASI + VFS + IndexedDB storage) and maps
// protocol requests onto engine methods. Request serialization and message plumbing
// stay in the worker entries because they differ between dedicated and shared workers.
import { AnkiEngine } from '../core/engine.ts';
import { IdbStorage } from '../runtime/idbStorage.ts';
import { AnkiError } from '../runtime/errors.ts';
import type { AnkiEvent } from '../core/types.ts';
import type { WorkerRequest } from './protocol.ts';

export interface WorkerCoreOptions {
  /** Called for every engine event (rpc/profile/state/storage/lock) so the entry can forward it. */
  onEvent: (event: AnkiEvent) => void;
  /**
   * Disable the cross-tab profile lock. The SharedWorker sets this: it owns the only
   * engine and the only open collection, so Web Locks / BroadcastChannel exclusivity
   * would wrongly reject other windows or try to hand the profile over to itself.
   */
  disableProfileLock?: boolean;
}

export class WorkerCore {
  private engine: AnkiEngine | null = null;
  private defaultWasmUrl: string | null = null;

  constructor(private readonly options: WorkerCoreOptions) {}

  getEngine(): AnkiEngine {
    if (!this.engine) throw new AnkiError('init', 'Anki worker has not been initialized yet. Call anki.init() first.');
    return this.engine;
  }

  get currentEngine(): AnkiEngine | null {
    return this.engine;
  }

  private async fetchWasm(url: string): Promise<ArrayBuffer> {
    let response: Response;
    try {
      response = await fetch(url, { credentials: 'same-origin' });
    } catch (err) {
      throw new AnkiError('init', 'Failed to fetch Anki core wasm from ' + url + ': ' + (err instanceof Error ? err.message : String(err)) + '. Is public/anki_core.wasm available?', { cause: err });
    }
    if (!response.ok) {
      throw new AnkiError('init', 'Failed to fetch Anki core wasm from ' + url + ': HTTP ' + response.status + ' ' + response.statusText + '. Has public/anki_core.wasm been built?');
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) throw new AnkiError('init', 'Anki core wasm at ' + url + ' is empty. Has public/anki_core.wasm been built?');
    return buffer;
  }

  private createEngine(dbName?: string): AnkiEngine {
    return new AnkiEngine({
      storage: new IdbStorage(dbName ? { dbName } : {}),
      loadWasm: async (options) => {
        const url = options.wasmUrl ?? this.defaultWasmUrl;
        if (!url) throw new AnkiError('init', 'No wasmUrl was provided to the Anki worker');
        return await this.fetchWasm(url);
      },
      ...(this.options.disableProfileLock ? { profileLock: null } : {}),
      onEvent: this.options.onEvent,
      onLog: (line, stream) => {
        // Core stdout/stderr is mostly diagnostics; forward to the worker console.
        if (typeof console !== 'undefined') {
          const text = line.endsWith('\n') ? line.slice(0, -1) : line;
          if (stream === 'stderr') console.warn('[anki-core]', text);
          else console.debug('[anki-core]', text);
        }
      },
    });
  }

  async handle(request: WorkerRequest): Promise<unknown> {
    switch (request.op) {
      case 'init': {
        const options = request.options ?? {};
        if (options.wasmUrl) this.defaultWasmUrl = options.wasmUrl;
        if (!this.engine) this.engine = this.createEngine(options.dbName);
        // Engine.init() is idempotent: later windows get the cached InitResult of the
        // first window (wasm core, locale and timezone are fixed at backend init).
        return await this.engine.init(options);
      }
      case 'listProfiles':
        return await this.getEngine().listProfiles();
      case 'createProfile':
        return await this.getEngine().createProfile(request.name, request.profileId !== undefined ? { id: request.profileId } : {});
      case 'deleteProfile':
        return await this.getEngine().deleteProfile(request.profileId);
      case 'openProfile':
        return await this.getEngine().openProfile(request.profileId, request.takeover ? { takeover: true } : undefined);
      case 'closeProfile':
        return await this.getEngine().closeProfile();
      case 'backup':
        return await this.getEngine().backup({ force: request.force, folder: request.folder });
      case 'rpc':
        return await this.getEngine().rpc(request.service, request.method, request.request);
      case 'rpcRaw':
        return await this.getEngine().rpcRaw(request.service, request.method, request.requestBytes);
      case 'writeFile':
        return await this.getEngine().writeFile(request.path, request.data);
      case 'readFile':
        return await this.getEngine().readFile(request.path);
      case 'removeFile':
        return await this.getEngine().removeFile(request.path);
      case 'removeDir':
        return await this.getEngine().removeDir(request.path, { recursive: request.recursive });
      case 'listDir':
        return await this.getEngine().listDir(request.path);
      case 'makeDir':
        return await this.getEngine().makeDir(request.path);
      case 'fileExists':
        return await this.getEngine().fileExists(request.path);
      case 'statFile':
        return await this.getEngine().statFile(request.path);
      case 'flush':
        return await this.getEngine().flush();
      case 'getState':
        return this.getEngine().getState();
      case 'diagnostics':
        return this.getEngine().getDiagnostics();
      case 'pong':
      case 'detach':
        // Client control messages are handled by the SharedWorker entry; ignore here.
        return null;
      default:
        throw new AnkiError('protocol', 'Unknown worker operation: ' + String((request as { op?: unknown }).op));
    }
  }
}
