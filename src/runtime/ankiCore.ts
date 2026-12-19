// Loads the Anki Rust core wasm module and wraps the C ABI:
//   anki_alloc(len: u32) -> u32
//   anki_free(ptr, len)
//   anki_init(ptr, len) -> u64 ((ptr << 32) | len)
//   anki_rpc(service: u32, method: u32, ptr, len) -> u64 ((ptr << 32) | len)
//   anki_version() -> u32
import { Wasi, ProcExit, type WasiOptions } from './wasi.ts';
import { Vfs } from './vfs.ts';
import { ERRNO } from './wasiConstants.ts';
import { AnkiError, AnkiInitError } from './errors.ts';
import { createAnkiNetImports, createDefaultNetHandler, type AnkiNetHandler, type AnkiNetImports } from './ankiNet.ts';

export interface AnkiCoreExports {
  memory: WebAssembly.Memory;
  anki_alloc?: (len: number) => number;
  anki_free?: (ptr: number, len: number) => void;
  anki_init?: (ptr: number, len: number) => bigint | number;
  anki_rpc?: (service: number, method: number, ptr: number, len: number) => bigint | number;
  anki_version?: () => bigint | number;
  _initialize?: () => void;
}

export interface AnkiCoreInstantiateOptions {
  vfs?: Vfs;
  wasi?: Wasi;
  wasiOptions?: WasiOptions;
  /** Optional callback invoked for each unknown wasi import that gets stubbed. */
  onUnknownImport?: (name: string) => void;
  /**
   * Synchronous HTTP handler backing the `anki_net` import module (SyncService).
   * Defaults to sync XMLHttpRequest in workers and to a transport failure in Node.
   */
  netHandler?: AnkiNetHandler;
}

export interface RawRpcResult {
  /** 0 = ok (protobuf response), 1 = BackendError protobuf, 2 = plain text error. */
  status: number;
  data: Uint8Array;
}

export interface AnkiInitPayload {
  preferredLangs: string[];
  server: boolean;
}

const REQUIRED_EXPORTS = ['memory', 'anki_alloc', 'anki_free', 'anki_init', 'anki_rpc'] as const;

export class AnkiCore {
  readonly instance: WebAssembly.Instance;
  readonly exports: AnkiCoreExports;
  readonly vfs: Vfs;
  readonly wasi: Wasi;
  readonly memory: WebAssembly.Memory;
  readonly unknownImports: string[];
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();

  private constructor(instance: WebAssembly.Instance, exports: AnkiCoreExports, vfs: Vfs, wasi: Wasi, unknownImports: string[]) {
    this.instance = instance;
    this.exports = exports;
    this.vfs = vfs;
    this.wasi = wasi;
    this.memory = exports.memory;
    this.unknownImports = unknownImports;
  }

  static async instantiate(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, options: AnkiCoreInstantiateOptions = {}): Promise<AnkiCore> {
    const vfs = options.vfs ?? options.wasi?.vfs ?? new Vfs();
    const wasi = options.wasi ?? new Wasi(vfs, options.wasiOptions);
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm as BufferSource);
    // The anki_net module is always provided; wasm builds without sync support simply
    // do not import it. Its closures resolve the instance lazily (set right after
    // instantiation, before any guest code can run).
    let instanceRef: WebAssembly.Instance | null = null;
    const netExports = (): AnkiCoreExports => {
      if (!instanceRef) throw new AnkiError('wasm', 'anki_net called before the wasm instance was ready');
      return instanceRef.exports as unknown as AnkiCoreExports;
    };
    const netHandler = options.netHandler ?? createDefaultNetHandler();
    const netImports: AnkiNetImports = createAnkiNetImports({
      readMemory: () => new Uint8Array(netExports().memory.buffer),
      alloc: (length: number) => {
        const ptr = netExports().anki_alloc!(length) >>> 0;
        if (length > 0 && ptr === 0) throw new AnkiError('wasm', 'anki_alloc(' + length + ') returned a null pointer');
        return ptr;
      },
      writeMemory: (ptr: number, bytes: Uint8Array) => {
        const mem = netExports().memory;
        if (ptr + bytes.length > mem.buffer.byteLength) throw new AnkiError('wasm', 'anki_net response write out of bounds');
        new Uint8Array(mem.buffer).set(bytes, ptr);
      },
      free: (ptr: number, length: number) => {
        try {
          netExports().anki_free!(ptr, length);
        } catch {
          // Ignore free errors from http_release.
        }
      },
      httpRequest: (request) => netHandler(request),
    });
    const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {
      wasi_snapshot_preview1: wasi.getImports() as unknown as Record<string, WebAssembly.ImportValue>,
      anki_net: netImports as unknown as Record<string, WebAssembly.ImportValue>,
    };
    const unknownImports: string[] = [];
    for (const imp of WebAssembly.Module.imports(module)) {
      if (imp.kind !== 'function') continue;
      const mod = (imports[imp.module] ??= {});
      if (imp.name in mod) continue;
      const fullName = imp.module + '.' + imp.name;
      unknownImports.push(fullName);
      options.onUnknownImport?.(fullName);
      if (imp.module === 'wasi_snapshot_preview1' || imp.module.startsWith('wasi_')) {
        // Unknown WASI function: report ENOSYS so libc can degrade gracefully.
        mod[imp.name] = (() => ERRNO.NOSYS) as unknown as WebAssembly.ImportValue;
      } else {
        mod[imp.name] = (() => {
          throw new AnkiError('wasm', 'Anki core called unknown import ' + fullName);
        }) as unknown as WebAssembly.ImportValue;
      }
    }
    let instance: WebAssembly.Instance;
    try {
      instance = await WebAssembly.instantiate(module, imports);
    } catch (err) {
      throw new AnkiError('wasm', 'Failed to instantiate Anki core wasm: ' + (err instanceof Error ? err.message : String(err)), { cause: err });
    }
    instanceRef = instance;
    const exports = instance.exports as unknown as AnkiCoreExports;
    const missing = REQUIRED_EXPORTS.filter((name) => exports[name] === undefined);
    if (missing.length > 0) {
      throw new AnkiError('wasm', 'Anki core wasm is missing required export(s): ' + missing.join(', ') + '. The wasm file may be stale or built with the wrong ABI.');
    }
    if (!(exports.memory instanceof WebAssembly.Memory)) {
      throw new AnkiError('wasm', 'Anki core wasm export "memory" is not a WebAssembly.Memory');
    }
    wasi.attachMemory(exports.memory);
    if (typeof exports._initialize === 'function') {
      try {
        exports._initialize();
      } catch (err) {
        throw AnkiCore.wrapTrap('_initialize', err);
      }
    }
    return new AnkiCore(instance, exports, vfs, wasi, unknownImports);
  }

  private static wrapTrap(what: string, err: unknown): AnkiError {
    if (err instanceof AnkiError) return err;
    if (err instanceof ProcExit) {
      return new AnkiError('trap', 'Anki core called proc_exit(' + err.code + ') during ' + what, { cause: err });
    }
    if (err instanceof WebAssembly.RuntimeError) {
      return new AnkiError('trap', 'Anki core wasm trapped during ' + what + ': ' + err.message, { cause: err });
    }
    return new AnkiError('trap', 'Anki core failed during ' + what + ': ' + (err instanceof Error ? err.message : String(err)), { cause: err });
  }

  private callWasm<T>(what: string, fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      throw AnkiCore.wrapTrap(what, err);
    }
  }

  private allocBytes(bytes: Uint8Array): { ptr: number; len: number } {
    const len = bytes.length;
    const ptr = this.exports.anki_alloc!(len) >>> 0;
    if (len > 0) {
      if (ptr === 0) throw new AnkiError('wasm', 'anki_alloc(' + len + ') returned a null pointer');
      new Uint8Array(this.memory.buffer).set(bytes, ptr);
    }
    return { ptr, len };
  }

  private freeBytes(ptr: number, len: number): void {
    if (ptr === 0 && len === 0) return;
    try {
      this.exports.anki_free!(ptr, len);
    } catch {
      // Ignore free errors to avoid masking the original failure.
    }
  }

  private readResult(raw: bigint | number): Uint8Array {
    const value = typeof raw === 'bigint' ? raw : BigInt(raw);
    const ptr = Number((value >> 32n) & 0xffffffffn);
    const len = Number(value & 0xffffffffn);
    if (len === 0) return new Uint8Array(0);
    if (ptr === 0) throw new AnkiError('wasm', 'Anki core returned a null result pointer with length ' + len);
    let copy: Uint8Array;
    try {
      copy = new Uint8Array(this.memory.buffer, ptr, len).slice();
    } finally {
      this.freeBytes(ptr, len);
    }
    return copy;
  }

  /** Returns the core version string (anki_version returns a packed UTF-8 string). */
  version(): string {
    if (typeof this.exports.anki_version !== 'function') return 'unknown';
    const raw = this.callWasm('anki_version', () => this.exports.anki_version!());
    if (typeof raw === 'bigint') {
      const bytes = this.readResult(raw);
      const text = this.decoder.decode(bytes).trim();
      return text || 'unknown';
    }
    return String(raw >>> 0);
  }

  /** Calls anki_init with the JSON configuration; throws AnkiInitError on failure. */
  init(payload: AnkiInitPayload): void {
    const input = this.encoder.encode(JSON.stringify(payload));
    const { ptr, len } = this.allocBytes(input);
    let raw: bigint | number;
    try {
      raw = this.callWasm('anki_init', () => this.exports.anki_init!(ptr, len));
    } finally {
      this.freeBytes(ptr, len);
    }
    const out = this.readResult(raw);
    let parsed: { ok?: boolean; error?: string };
    try {
      parsed = JSON.parse(this.decoder.decode(out) || '{}') as { ok?: boolean; error?: string };
    } catch (err) {
      throw new AnkiInitError('anki_init returned invalid JSON: ' + this.decoder.decode(out).slice(0, 300), { cause: err });
    }
    if (!parsed.ok) {
      throw new AnkiInitError('Anki core initialisation failed: ' + (parsed.error || 'unknown error'));
    }
  }

  /** Calls anki_rpc and returns the raw status byte + payload. Never throws for status 1/2. */
  rpc(serviceIndex: number, methodIndex: number, request: Uint8Array): RawRpcResult {
    const { ptr, len } = this.allocBytes(request);
    let raw: bigint | number;
    try {
      raw = this.callWasm('anki_rpc(' + serviceIndex + ',' + methodIndex + ')', () => this.exports.anki_rpc!(serviceIndex, methodIndex, ptr, len));
    } finally {
      this.freeBytes(ptr, len);
    }
    const payload = this.readResult(raw);
    if (payload.length === 0) {
      throw new AnkiError('protocol', 'anki_rpc(' + serviceIndex + ',' + methodIndex + ') returned an empty payload (missing status byte)');
    }
    return { status: payload[0]!, data: payload.subarray(1) };
  }
}
