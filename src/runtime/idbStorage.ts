// IndexedDB-backed persistence for profiles and the virtual filesystem.
// Database name: ankiweb-ng (version 1). Object stores:
//   profiles  { id, name, createdAt, updatedAt }          keyPath 'id'
//   files     { path, owner, data: Uint8Array, mtimeMs }  keyPath 'path', index 'owner'
//   meta      { key, value }                              keyPath 'key'
// Every file under /anki/profiles/<id>/ is owned by <id>; everything else
// (e.g. /anki/imports/**, /anki/exports/**) is owned by '' (global).
import type { AnkiStorage, FileWrite, ProfileRecord, StoredFile } from './storage.ts';

export const DEFAULT_DB_NAME = 'ankiweb-ng';
const DB_VERSION = 1;
const STORE_PROFILES = 'profiles';
const STORE_FILES = 'files';
const STORE_META = 'meta';

export interface IdbStorageOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
}

interface ProfileRow extends ProfileRecord {}
interface FileRow {
  path: string;
  owner: string;
  data: Uint8Array;
  mtimeMs: number;
}
interface MetaRow {
  key: string;
  value: unknown;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const store = db.createObjectStore(STORE_FILES, { keyPath: 'path' });
        store.createIndex('owner', 'owner', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB database "' + name + '"'));
    request.onblocked = () => reject(new Error('IndexedDB database "' + name + '" is blocked by another open connection'));
  });
}

function rowToFile(row: FileRow): StoredFile {
  const data = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data as ArrayBuffer);
  return { path: row.path, data, mtimeMs: row.mtimeMs, owner: row.owner };
}

export class IdbStorage implements AnkiStorage {
  readonly dbName: string;
  private factory?: IDBFactory;
  private db: IDBDatabase | null = null;

  constructor(options: IdbStorageOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.factory = options.indexedDB;
  }

  private database(): IDBDatabase {
    if (!this.db) throw new Error('IdbStorage.init() must be called before using the database');
    return this.db;
  }

  async init(): Promise<void> {
    if (this.db) return;
    const factory = this.factory ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    this.db = await openDatabase(factory, this.dbName);
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async listProfiles(): Promise<ProfileRecord[]> {
    const db = this.database();
    const tx = db.transaction(STORE_PROFILES, 'readonly');
    const rows = await requestToPromise(tx.objectStore(STORE_PROFILES).getAll() as IDBRequest<ProfileRow[]>);
    await transactionDone(tx);
    return rows.map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt })).sort((a, b) => a.createdAt - b.createdAt);
  }

  async getProfile(id: string): Promise<ProfileRecord | undefined> {
    const db = this.database();
    const tx = db.transaction(STORE_PROFILES, 'readonly');
    const row = await requestToPromise(tx.objectStore(STORE_PROFILES).get(id) as IDBRequest<ProfileRow | undefined>);
    await transactionDone(tx);
    return row ? { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt } : undefined;
  }

  async putProfile(profile: ProfileRecord): Promise<void> {
    const db = this.database();
    const tx = db.transaction(STORE_PROFILES, 'readwrite');
    tx.objectStore(STORE_PROFILES).put({ ...profile } satisfies ProfileRow);
    await transactionDone(tx);
  }

  async deleteProfile(id: string): Promise<void> {
    const db = this.database();
    const tx = db.transaction([STORE_PROFILES, STORE_FILES], 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(STORE_PROFILES).delete(id);
    const filesStore = tx.objectStore(STORE_FILES);
    const keysRequest = filesStore.index('owner').getAllKeys(IDBKeyRange.only(id));
    keysRequest.onsuccess = () => {
      for (const key of keysRequest.result) filesStore.delete(key);
    };
    await done;
  }

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    const db = this.database();
    const tx = db.transaction(STORE_META, 'readonly');
    const row = await requestToPromise(tx.objectStore(STORE_META).get(key) as IDBRequest<MetaRow | undefined>);
    await transactionDone(tx);
    return row ? (row.value as T) : undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    const db = this.database();
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value } satisfies MetaRow);
    await transactionDone(tx);
  }

  private async listFilesByOwner(owner: string): Promise<StoredFile[]> {
    const db = this.database();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const rows = await requestToPromise(tx.objectStore(STORE_FILES).index('owner').getAll(IDBKeyRange.only(owner)) as IDBRequest<FileRow[]>);
    await transactionDone(tx);
    return rows.map(rowToFile).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  async listProfileFiles(profileId: string): Promise<StoredFile[]> {
    return this.listFilesByOwner(profileId);
  }

  async listGlobalFiles(): Promise<StoredFile[]> {
    return this.listFilesByOwner('');
  }

  async writeFiles(files: FileWrite[], deletedPaths: string[]): Promise<void> {
    if (files.length === 0 && deletedPaths.length === 0) return;
    const db = this.database();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const done = transactionDone(tx);
    const store = tx.objectStore(STORE_FILES);
    for (const file of files) {
      const row: FileRow = { path: file.path, owner: file.owner, data: file.data, mtimeMs: file.mtimeMs };
      store.put(row);
    }
    for (const path of deletedPaths) store.delete(path);
    await done;
  }
}
