// Storage abstraction for profiles and the persisted virtual filesystem.
// Browser builds use IdbStorage (idbStorage.ts); tests use MemoryStorage here.

export interface ProfileRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredFile {
  path: string;
  data: Uint8Array;
  mtimeMs: number;
  /** '' for globally-scoped files (/anki/imports, /anki/exports), else the profile id. */
  owner: string;
}

export interface FileWrite {
  path: string;
  data: Uint8Array;
  mtimeMs: number;
  owner: string;
}

export interface AnkiStorage {
  init(): Promise<void>;
  listProfiles(): Promise<ProfileRecord[]>;
  getProfile(id: string): Promise<ProfileRecord | undefined>;
  putProfile(profile: ProfileRecord): Promise<void>;
  /** Deletes the profile record and all files owned by that profile. */
  deleteProfile(id: string): Promise<void>;
  getMeta<T = unknown>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  listProfileFiles(profileId: string): Promise<StoredFile[]>;
  listGlobalFiles(): Promise<StoredFile[]>;
  /** Atomically persists file writes and deletions. */
  writeFiles(files: FileWrite[], deletedPaths: string[]): Promise<void>;
}

const PROFILE_PREFIX = '/anki/profiles/';

/** Returns the owning profile id for a path, or '' for global files. */
export function ownerOfPath(path: string): string {
  if (!path.startsWith(PROFILE_PREFIX)) return '';
  const rest = path.slice(PROFILE_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return '';
  return rest.slice(0, slash);
}

export const DEFAULT_PROFILE_ID = 'default';
export const DEFAULT_PROFILE_NAME = '默认';

function cloneFile(f: StoredFile): StoredFile {
  return { path: f.path, data: f.data.slice(), mtimeMs: f.mtimeMs, owner: f.owner };
}

/** In-memory storage backend used by Node tests and as a fallback. */
export class MemoryStorage implements AnkiStorage {
  private profiles = new Map<string, ProfileRecord>();
  private files = new Map<string, StoredFile>();
  private meta = new Map<string, unknown>();
  private opened = false;

  async init(): Promise<void> {
    this.opened = true;
  }

  async listProfiles(): Promise<ProfileRecord[]> {
    return [...this.profiles.values()].map((p) => ({ ...p })).sort((a, b) => a.createdAt - b.createdAt);
  }

  async getProfile(id: string): Promise<ProfileRecord | undefined> {
    const p = this.profiles.get(id);
    return p ? { ...p } : undefined;
  }

  async putProfile(profile: ProfileRecord): Promise<void> {
    this.profiles.set(profile.id, { ...profile });
  }

  async deleteProfile(id: string): Promise<void> {
    this.profiles.delete(id);
    for (const [path, file] of [...this.files]) {
      if (file.owner === id) this.files.delete(path);
    }
  }

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    return this.meta.get(key) as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    this.meta.set(key, value);
  }

  async listProfileFiles(profileId: string): Promise<StoredFile[]> {
    return [...this.files.values()].filter((f) => f.owner === profileId).map(cloneFile);
  }

  async listGlobalFiles(): Promise<StoredFile[]> {
    return [...this.files.values()].filter((f) => f.owner === '').map(cloneFile);
  }

  async writeFiles(files: FileWrite[], deletedPaths: string[]): Promise<void> {
    for (const p of deletedPaths) this.files.delete(p);
    for (const f of files) this.files.set(f.path, { path: f.path, data: f.data.slice(), mtimeMs: f.mtimeMs, owner: f.owner });
  }

  /** Test helper: inspect persisted files. */
  snapshot(): StoredFile[] {
    return [...this.files.values()].map(cloneFile);
  }
}
