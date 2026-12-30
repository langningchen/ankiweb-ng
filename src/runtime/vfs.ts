// In-memory POSIX-like virtual filesystem backing the WASI runtime and the
// browser-side file transfer API. Persistence is handled by the engine via
// the change callback (files only; empty directories are recreated on demand).
import { ERRNO } from './wasiConstants.ts';

export interface Stat {
  type: 'file' | 'dir';
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

export interface DirEntry {
  name: string;
  type: 'file' | 'dir';
  size: number;
  mtimeMs: number;
}

export interface VfsFileSnapshot {
  path: string;
  data: Uint8Array;
  mtimeMs: number;
}

export type FsChange = { type: 'write'; path: string } | { type: 'delete'; path: string };

export class VfsError extends Error {
  errno: number;

  constructor(errno: number, detail?: string) {
    super(detail ?? 'VFS error ' + errno);
    this.name = 'VfsError';
    this.errno = errno;
  }
}

interface FsNode {
  type: 'file' | 'dir';
  data: Uint8Array;
  mtimeMs: number;
  ctimeMs: number;
  deleted: boolean;
  ino: number;
}

export type FdKind = 'stdio' | 'file' | 'dir';

export interface FdEntry {
  fd: number;
  kind: FdKind;
  path: string;
  node: FsNode | null;
  pos: number;
  append: boolean;
  readable: boolean;
  writable: boolean;
  stdio?: 'stdin' | 'stdout' | 'stderr';
  preopen?: string;
  dirty: boolean;
}

export interface OpenFdOptions {
  read?: boolean;
  write?: boolean;
  create?: boolean;
  exclusive?: boolean;
  truncate?: boolean;
  append?: boolean;
  directory?: boolean;
}

export function normalizePath(input: string): string {
  if (!input) return '/';
  const out: string[] = [];
  for (const part of input.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return '/' + out.join('/');
}

export function resolvePath(baseDir: string, rel: string): string {
  if (rel.startsWith('/')) return normalizePath(rel);
  const base = normalizePath(baseDir);
  return normalizePath((base === '/' ? '' : base) + '/' + rel);
}

export function parentPath(path: string): string {
  const p = normalizePath(path);
  if (p === '/') return '/';
  const idx = p.lastIndexOf('/');
  return idx <= 0 ? '/' : p.slice(0, idx);
}

export function baseName(path: string): string {
  const p = normalizePath(path);
  if (p === '/') return '';
  return p.slice(p.lastIndexOf('/') + 1);
}

const MAX_STDIO_CAPTURE = 256 * 1024;

export interface VfsOptions {
  now?: () => number;
  onChange?: (change: FsChange) => void;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
}

export class Vfs {
  private nodes = new Map<string, FsNode>();
  private fds = new Map<number, FdEntry>();
  private nextFd = 0;
  private nextIno = 1;
  private tracking = true;
  private now: () => number;
  private onChange?: (change: FsChange) => void;
  private onStdout?: (text: string) => void;
  private onStderr?: (text: string) => void;
  stdout = '';
  stderr = '';

  constructor(options: VfsOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange;
    this.onStdout = options.onStdout;
    this.onStderr = options.onStderr;
    this.reset();
  }

  setChangeHandler(handler: ((change: FsChange) => void) | undefined): void {
    this.onChange = handler;
  }

  setTracking(enabled: boolean): void {
    this.tracking = enabled;
  }

  /** Wipe all files and fds, then recreate the base directory tree and stdio. */
  reset(): void {
    this.nodes.clear();
    this.fds.clear();
    this.nextFd = 0;
    this.nextIno = 1;
    this.stdout = '';
    this.stderr = '';
    const root = this.makeNode('dir');
    this.nodes.set('/', root);
    for (const dir of ['/tmp', '/anki', '/anki/profiles', '/anki/imports', '/anki/exports']) {
      this.ensureDir(dir);
    }
    // stdio: 0=stdin, 1=stdout, 2=stderr
    this.addStdio('stdin', 0);
    this.addStdio('stdout', 1);
    this.addStdio('stderr', 2);
  }

  private addStdio(which: 'stdin' | 'stdout' | 'stderr', fd: number): void {
    this.fds.set(fd, {
      fd,
      kind: 'stdio',
      path: '/dev/' + which,
      node: null,
      pos: 0,
      append: false,
      readable: which === 'stdin',
      writable: which !== 'stdin',
      stdio: which,
      dirty: false,
    });
    if (this.nextFd <= fd) this.nextFd = fd + 1;
  }

  private makeNode(type: 'file' | 'dir', data?: Uint8Array): FsNode {
    const t = this.now();
    return {
      type,
      data: data ?? new Uint8Array(0),
      mtimeMs: t,
      ctimeMs: t,
      deleted: false,
      ino: this.nextIno++,
    };
  }

  private emitWrite(path: string): void {
    if (this.tracking && this.onChange) this.onChange({ type: 'write', path });
  }

  /** Bump the parent directory mtime after a child is added/updated/removed.
   * Media sync (core ChangeTracker) keys off the media folder mtime before it
   * rescans file mtimes, so children changes must update the directory too. */
  private touchParentDir(path: string): void {
    const parent = this.nodes.get(parentPath(path));
    if (parent && !parent.deleted && parent.type === 'dir') {
      parent.mtimeMs = this.now();
      parent.ctimeMs = parent.mtimeMs;
    }
  }

  private emitDelete(path: string): void {
    if (this.tracking && this.onChange) this.onChange({ type: 'delete', path });
  }

  private getNode(path: string): FsNode {
    const node = this.nodes.get(path);
    if (!node || node.deleted) throw new VfsError(ERRNO.NOENT, 'ENOENT: ' + path);
    return node;
  }

  private getParentDir(path: string): FsNode {
    const parent = this.nodes.get(parentPath(path));
    if (!parent || parent.deleted) throw new VfsError(ERRNO.NOENT, 'ENOENT: ' + parentPath(path));
    if (parent.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + parentPath(path));
    return parent;
  }

  private childrenOf(dirPath: string): string[] {
    const prefix = dirPath === '/' ? '/' : dirPath + '/';
    const names: string[] = [];
    for (const [key, node] of this.nodes) {
      if (key === dirPath || node.deleted) continue;
      if (key.startsWith(prefix)) {
        const rest = key.slice(prefix.length);
        if (rest && !rest.includes('/')) names.push(rest);
      }
    }
    names.sort();
    return names;
  }

  private assertNotRoot(path: string): void {
    if (path === '/') throw new VfsError(ERRNO.BUSY, 'cannot modify root');
  }

  // ------------------------------------------------------------------ paths

  exists(path: string): boolean {
    const node = this.nodes.get(normalizePath(path));
    return !!node && !node.deleted;
  }

  /** mkdir -p for the host / runtime. Creates missing parents. */
  ensureDir(path: string): void {
    const p = normalizePath(path);
    if (p === '/') return;
    let cur = '';
    for (const part of p.split('/').filter(Boolean)) {
      cur += '/' + part;
      const existing = this.nodes.get(cur);
      if (existing && !existing.deleted) {
        if (existing.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + cur);
        continue;
      }
      const node = this.makeNode('dir');
      this.nodes.set(cur, node);
    }
  }

  stat(path: string): Stat {
    const node = this.getNode(normalizePath(path));
    return { type: node.type, size: node.type === 'file' ? node.data.length : 0, mtimeMs: node.mtimeMs, ctimeMs: node.ctimeMs };
  }

  /** WASI path_create_directory semantics (parent must exist). */
  mkdir(path: string): void {
    const p = normalizePath(path);
    this.assertNotRoot(p);
    this.getParentDir(p);
    if (this.nodes.has(p) && !this.nodes.get(p)!.deleted) throw new VfsError(ERRNO.EXIST, 'EEXIST: ' + p);
    this.nodes.set(p, this.makeNode('dir'));
  }

  /** mkdir -p semantics for the host API. */
  makeDir(path: string): void {
    this.ensureDir(path);
  }

  rmdir(path: string): void {
    const p = normalizePath(path);
    this.assertNotRoot(p);
    const node = this.getNode(p);
    if (node.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + p);
    if (this.childrenOf(p).length > 0) throw new VfsError(ERRNO.NOTEMPTY, 'ENOTEMPTY: ' + p);
    this.nodes.delete(p);
    node.deleted = true;
  }

  /** Remove a directory tree; emits delete events for all contained files. */
  removeDirRecursive(path: string): void {
    const p = normalizePath(path);
    this.assertNotRoot(p);
    const node = this.getNode(p);
    if (node.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + p);
    const prefix = p + '/';
    const keys: string[] = [];
    for (const [key, n] of this.nodes) {
      if (key === p || key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const n = this.nodes.get(key)!;
      if (n.type === 'file') this.emitDelete(key);
      n.deleted = true;
      this.nodes.delete(key);
    }
  }

  unlink(path: string): void {
    const p = normalizePath(path);
    this.assertNotRoot(p);
    const node = this.getNode(p);
    if (node.type === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + p);
    this.nodes.delete(p);
    node.deleted = true;
    this.touchParentDir(p);
    this.emitDelete(p);
  }

  rename(oldPathRaw: string, newPathRaw: string): void {
    const oldPath = normalizePath(oldPathRaw);
    const newPath = normalizePath(newPathRaw);
    this.assertNotRoot(oldPath);
    this.assertNotRoot(newPath);
    if (oldPath === newPath) {
      this.getNode(oldPath);
      return;
    }
    const oldNode = this.getNode(oldPath);
    this.getParentDir(newPath);
    if (oldNode.type === 'dir' && newPath.startsWith(oldPath + '/')) throw new VfsError(ERRNO.INVAL, 'EINVAL: rename into self');

    const existing = this.nodes.get(newPath);
    if (existing && !existing.deleted) {
      if (existing === oldNode) return;
      if (oldNode.type === 'file') {
        if (existing.type === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + newPath);
        this.nodes.delete(newPath);
        existing.deleted = true;
        this.emitDelete(newPath);
      } else {
        if (existing.type === 'file') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + newPath);
        if (this.childrenOf(newPath).length > 0) throw new VfsError(ERRNO.NOTEMPTY, 'ENOTEMPTY: ' + newPath);
        this.nodes.delete(newPath);
        existing.deleted = true;
      }
    }

    if (oldNode.type === 'file') {
      this.nodes.delete(oldPath);
      this.nodes.set(newPath, oldNode);
      oldNode.ctimeMs = this.now();
      this.touchParentDir(oldPath);
      this.touchParentDir(newPath);
      this.emitDelete(oldPath);
      this.emitWrite(newPath);
      for (const fd of this.fds.values()) {
        if (fd.kind === 'file' && fd.path === oldPath) fd.path = newPath;
        if (fd.kind === 'dir' && (fd.path === oldPath)) fd.path = newPath;
      }
      return;
    }

    // Directory rename: move the subtree.
    const prefix = oldPath + '/';
    const moved: Array<[string, string, FsNode]> = [];
    for (const [key, n] of this.nodes) {
      if (key === oldPath || key.startsWith(prefix)) {
        moved.push([key, newPath + key.slice(oldPath.length), n]);
      }
    }
    for (const [key] of moved) this.nodes.delete(key);
    for (const [oldKey, newKey, n] of moved) {
      this.nodes.set(newKey, n);
      if (n.type === 'file') {
        this.emitDelete(oldKey);
        this.emitWrite(newKey);
      }
    }
    for (const fd of this.fds.values()) {
      if (fd.path === oldPath) fd.path = newPath;
      else if (fd.path.startsWith(prefix)) fd.path = newPath + fd.path.slice(oldPath.length);
    }
    this.touchParentDir(oldPath);
    this.touchParentDir(newPath);
  }

  private resizeNode(node: FsNode, size: number): void {
    if (size < 0 || !Number.isSafeInteger(size)) throw new VfsError(ERRNO.INVAL, 'invalid size');
    if (size === node.data.length) return;
    const next = new Uint8Array(size);
    next.set(node.data.subarray(0, Math.min(size, node.data.length)));
    node.data = next;
    node.mtimeMs = this.now();
    node.ctimeMs = node.mtimeMs;
  }

  truncate(path: string, size: number): void {
    const p = normalizePath(path);
    const node = this.getNode(p);
    if (node.type !== 'file') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + p);
    this.resizeNode(node, size);
    this.emitWrite(p);
  }

  utimes(path: string, atimeMs?: number, mtimeMs?: number): void {
    const p = normalizePath(path);
    const node = this.getNode(p);
    const t = this.now();
    if (mtimeMs !== undefined) node.mtimeMs = mtimeMs;
    node.ctimeMs = t;
    void atimeMs;
  }

  // ------------------------------------------------------------- host / API

  writeHostFile(path: string, data: Uint8Array, options: { mkdirs?: boolean; mtimeMs?: number } = {}): void {
    const p = normalizePath(path);
    this.assertNotRoot(p);
    if (options.mkdirs !== false) this.ensureDir(parentPath(p));
    else this.getParentDir(p);
    const existing = this.nodes.get(p);
    if (existing && !existing.deleted) {
      if (existing.type === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + p);
      existing.data = data.slice();
      existing.mtimeMs = options.mtimeMs ?? this.now();
      existing.ctimeMs = existing.mtimeMs;
    } else {
      const node = this.makeNode('file', data.slice());
      if (options.mtimeMs !== undefined) {
        node.mtimeMs = options.mtimeMs;
        node.ctimeMs = options.mtimeMs;
      }
      this.nodes.set(p, node);
    }
    this.touchParentDir(p);
    this.emitWrite(p);
  }

  readHostFile(path: string): Uint8Array {
    const p = normalizePath(path);
    const node = this.getNode(p);
    if (node.type !== 'file') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + p);
    return node.data.slice();
  }

  removeHostFile(path: string): void {
    const p = normalizePath(path);
    const node = this.getNode(p);
    if (node.type === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + p);
    this.unlink(p);
  }

  /** Host listDir: returns dirs first, then files, each sorted by name. */
  listDir(path: string): DirEntry[] {
    const p = normalizePath(path);
    const node = this.getNode(p);
    if (node.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + p);
    const out: DirEntry[] = [];
    for (const name of this.childrenOf(p)) {
      const child = this.nodes.get(p === '/' ? '/' + name : p + '/' + name)!;
      out.push({ name, type: child.type, size: child.type === 'file' ? child.data.length : 0, mtimeMs: child.mtimeMs });
    }
    out.sort((a, b) => (a.type === b.type ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.type === 'dir' ? -1 : 1));
    return out;
  }

  /** Insert a file loaded from storage without emitting change events. */
  importFile(path: string, data: Uint8Array, mtimeMs?: number): void {
    const p = normalizePath(path);
    this.ensureDir(parentPath(p));
    const existing = this.nodes.get(p);
    const t = mtimeMs ?? this.now();
    if (existing && !existing.deleted && existing.type === 'file') {
      existing.data = data.slice();
      existing.mtimeMs = t;
      existing.ctimeMs = t;
      return;
    }
    if (existing && existing.type === 'dir') {
      // A file cannot overwrite a directory; drop the (empty) directory.
      this.removeDirRecursive(p);
    }
    const node = this.makeNode('file', data.slice());
    node.mtimeMs = t;
    node.ctimeMs = t;
    this.nodes.set(p, node);
  }

  /** Remove every node under a directory prefix without emitting events. */
  clearSubtree(path: string): void {
    const p = normalizePath(path);
    if (p === '/') {
      this.reset();
      return;
    }
    const prefix = p + '/';
    for (const key of [...this.nodes.keys()]) {
      if (key === p || key.startsWith(prefix)) {
        const n = this.nodes.get(key)!;
        n.deleted = true;
        this.nodes.delete(key);
      }
    }
    for (const fd of this.fds.values()) {
      if (fd.kind === 'file' && (fd.path === p || fd.path.startsWith(prefix))) {
        if (fd.node) fd.node.deleted = true;
      }
    }
  }

  listAllFiles(pathPrefix = '/'): VfsFileSnapshot[] {
    const out: VfsFileSnapshot[] = [];
    const prefix = normalizePath(pathPrefix);
    for (const [key, node] of this.nodes) {
      if (node.type !== 'file' || node.deleted) continue;
      if (prefix !== '/' && !(key === prefix || key.startsWith(prefix + '/'))) continue;
      out.push({ path: key, data: node.data, mtimeMs: node.mtimeMs });
    }
    out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return out;
  }

  // -------------------------------------------------------------- fd / WASI

  registerPreopen(name: string, targetPath = '/'): number {
    const fd = this.nextFd++;
    const dirPath = normalizePath(targetPath);
    const node = this.getNode(dirPath);
    if (node.type !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'preopen target is not a directory');
    this.fds.set(fd, {
      fd,
      kind: 'dir',
      path: dirPath,
      node,
      pos: 0,
      append: false,
      readable: true,
      writable: false,
      preopen: name,
      dirty: false,
    });
    return fd;
  }

  getFd(fd: number): FdEntry {
    const entry = this.fds.get(fd);
    if (!entry) throw new VfsError(ERRNO.BADF, 'EBADF: ' + fd);
    return entry;
  }

  fdPath(fd: number): string {
    return this.getFd(fd).path;
  }

  openFd(pathRaw: string, options: OpenFdOptions = {}): number {
    const path = normalizePath(pathRaw);
    const read = options.read !== false;
    const write = !!options.write;
    const existing = this.nodes.get(path);
    let node: FsNode;
    if (existing && !existing.deleted) {
      if (existing.type === 'dir') {
        if (options.directory) {
          if (write || options.truncate) throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + path);
          const fd = this.nextFd++;
          this.fds.set(fd, { fd, kind: 'dir', path, node: existing, pos: 0, append: false, readable: true, writable: false, dirty: false });
          return fd;
        }
        throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + path);
      }
      if (options.directory) throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: ' + path);
      if (options.create && options.exclusive) throw new VfsError(ERRNO.EXIST, 'EEXIST: ' + path);
      node = existing;
      if (options.truncate) {
        if (!write) throw new VfsError(ERRNO.ACCES, 'EACCES: truncate without write: ' + path);
        if (node.data.length > 0) {
          node.data = new Uint8Array(0);
          node.mtimeMs = this.now();
          node.ctimeMs = node.mtimeMs;
        }
      }
    } else {
      if (!options.create) throw new VfsError(ERRNO.NOENT, 'ENOENT: ' + path);
      if (options.directory) throw new VfsError(ERRNO.NOENT, 'ENOENT: ' + path);
      this.getParentDir(path);
      node = this.makeNode('file');
      this.nodes.set(path, node);
    }
    const fd = this.nextFd++;
    const entry: FdEntry = {
      fd,
      kind: 'file',
      path,
      node,
      pos: options.append ? node.data.length : 0,
      append: !!options.append,
      readable: read,
      writable: write,
      dirty: false,
    };
    this.fds.set(fd, entry);
    if (options.create || (options.truncate && write)) {
      this.touchParentDir(path);
      entry.dirty = true;
      this.emitWrite(path);
    }
    return fd;
  }

  closeFd(fd: number): void {
    const entry = this.getFd(fd);
    if (entry.kind === 'file' && entry.dirty) {
      if (entry.node && !entry.node.deleted) this.emitWrite(entry.path);
    }
    this.fds.delete(fd);
  }

  fdExists(fd: number): boolean {
    return this.fds.has(fd);
  }

  readFd(fd: number, maxBytes: number): Uint8Array {
    const entry = this.getFd(fd);
    if (entry.kind === 'stdio') {
      if (entry.stdio === 'stdin') return new Uint8Array(0);
      throw new VfsError(ERRNO.BADF, 'EBADF: read from ' + entry.stdio);
    }
    if (entry.kind === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + entry.path);
    if (!entry.readable) throw new VfsError(ERRNO.BADF, 'EBADF: not readable');
    const node = entry.node!;
    const len = Math.max(0, Math.min(maxBytes, node.data.length - entry.pos));
    if (len <= 0) return new Uint8Array(0);
    const out = node.data.slice(entry.pos, entry.pos + len);
    entry.pos += len;
    return out;
  }

  preadFd(fd: number, maxBytes: number, offset: number): Uint8Array {
    const entry = this.getFd(fd);
    if (entry.kind !== 'file') {
      if (entry.kind === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR');
      throw new VfsError(ERRNO.BADF, 'EBADF: pread on stdio');
    }
    if (!entry.readable) throw new VfsError(ERRNO.BADF, 'EBADF: not readable');
    if (offset < 0) throw new VfsError(ERRNO.INVAL, 'EINVAL: negative offset');
    const node = entry.node!;
    const len = Math.max(0, Math.min(maxBytes, node.data.length - offset));
    if (len <= 0) return new Uint8Array(0);
    return node.data.slice(offset, offset + len);
  }

  private writeIntoNode(entry: FdEntry, data: Uint8Array, pos: number, updatePos: boolean): number {
    const node = entry.node!;
    const start = Math.max(0, pos);
    const end = start + data.length;
    if (end > node.data.length) {
      const next = new Uint8Array(end);
      next.set(node.data);
      node.data = next;
    }
    node.data.set(data, start);
    node.mtimeMs = this.now();
    node.ctimeMs = node.mtimeMs;
    if (updatePos) entry.pos = end;
    if (!node.deleted) {
      this.touchParentDir(entry.path);
      entry.dirty = true;
      this.emitWrite(entry.path);
    }
    return data.length;
  }

  writeFd(fd: number, data: Uint8Array): number {
    const entry = this.getFd(fd);
    if (entry.kind === 'stdio') {
      if (entry.stdio === 'stdin') throw new VfsError(ERRNO.BADF, 'EBADF: write to stdin');
      const text = new TextDecoder().decode(data);
      if (entry.stdio === 'stdout') {
        this.stdout = (this.stdout + text).slice(-MAX_STDIO_CAPTURE);
        this.onStdout?.(text);
      } else {
        this.stderr = (this.stderr + text).slice(-MAX_STDIO_CAPTURE);
        this.onStderr?.(text);
      }
      return data.length;
    }
    if (entry.kind === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: ' + entry.path);
    if (!entry.writable) throw new VfsError(ERRNO.BADF, 'EBADF: not writable');
    const pos = entry.append ? entry.node!.data.length : entry.pos;
    return this.writeIntoNode(entry, data, pos, true);
  }

  pwriteFd(fd: number, data: Uint8Array, offset: number): number {
    const entry = this.getFd(fd);
    if (entry.kind !== 'file') {
      if (entry.kind === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR');
      throw new VfsError(ERRNO.BADF, 'EBADF: pwrite on stdio');
    }
    if (!entry.writable) throw new VfsError(ERRNO.BADF, 'EBADF: not writable');
    if (offset < 0) throw new VfsError(ERRNO.INVAL, 'EINVAL: negative offset');
    return this.writeIntoNode(entry, data, offset, false);
  }

  seekFd(fd: number, offset: number, whence: number): number {
    const entry = this.getFd(fd);
    if (entry.kind === 'dir') throw new VfsError(ERRNO.ISDIR, 'EISDIR: seek on dir');
    if (entry.kind === 'stdio') {
      if (entry.stdio === 'stdin') return 0;
      throw new VfsError(ERRNO.SPIPE, 'ESPIPE: seek on ' + entry.stdio);
    }
    if (!entry.readable && !entry.writable) throw new VfsError(ERRNO.BADF, 'EBADF');
    const size = entry.node!.data.length;
    let next: number;
    if (whence === 0) next = offset;
    else if (whence === 1) next = entry.pos + offset;
    else if (whence === 2) next = size + offset;
    else throw new VfsError(ERRNO.INVAL, 'EINVAL: whence');
    if (next < 0) throw new VfsError(ERRNO.INVAL, 'EINVAL: negative seek position');
    entry.pos = next;
    return next;
  }

  tellFd(fd: number): number {
    const entry = this.getFd(fd);
    if (entry.kind === 'dir') return 0;
    return entry.pos;
  }

  truncateFd(fd: number, size: number): void {
    const entry = this.getFd(fd);
    if (entry.kind !== 'file') throw new VfsError(entry.kind === 'dir' ? ERRNO.ISDIR : ERRNO.BADF);
    if (!entry.writable) throw new VfsError(ERRNO.ACCES, 'EACCES: ftruncate on read-only fd');
    const node = entry.node!;
    this.resizeNode(node, size);
    entry.dirty = true;
    if (!node.deleted) this.emitWrite(entry.path);
  }

  setFdFlags(fd: number, fdflags: number): void {
    const entry = this.getFd(fd);
    if (entry.kind === 'file') entry.append = (fdflags & 1) !== 0;
  }

  fdFilestat(fd: number): { filetype: number; size: number; mtimeMs: number; ctimeMs: number; ino: number } {
    const entry = this.getFd(fd);
    if (entry.kind === 'stdio') return { filetype: 2, size: 0, mtimeMs: this.now(), ctimeMs: this.now(), ino: 0 };
    const node = entry.node!;
    return { filetype: node.type === 'dir' ? 3 : 4, size: node.type === 'file' ? node.data.length : 0, mtimeMs: node.mtimeMs, ctimeMs: node.ctimeMs, ino: node.ino };
  }

  fdsetTimes(fd: number, atimeMs?: number, mtimeMs?: number): void {
    const entry = this.getFd(fd);
    if (entry.kind !== 'file') return;
    const node = entry.node!;
    if (mtimeMs !== undefined) node.mtimeMs = mtimeMs;
    node.ctimeMs = this.now();
    void atimeMs;
  }

  fdsetSize(fd: number, size: number): void {
    const entry = this.getFd(fd);
    if (entry.kind !== 'file') throw new VfsError(entry.kind === 'dir' ? ERRNO.ISDIR : ERRNO.BADF);
    if (!entry.writable) throw new VfsError(ERRNO.ACCES, 'EACCES: ftruncate on read-only fd');
    const node = entry.node!;
    this.resizeNode(node, size);
    entry.dirty = true;
    if (!node.deleted) this.emitWrite(entry.path);
  }

  /** Return directory entries starting at `cookie` (index into the entry list). */
  readdirFd(fd: number, cookie: number): Array<{ name: string; type: 'file' | 'dir'; ino: number }> {
    const entry = this.getFd(fd);
    if (entry.kind !== 'dir') throw new VfsError(ERRNO.NOTDIR, 'ENOTDIR: readdir');
    const dirPath = entry.path;
    const dirNode = this.nodes.get(dirPath);
    const items: Array<{ name: string; type: 'file' | 'dir'; ino: number }> = [];
    items.push({ name: '.', type: 'dir', ino: dirNode ? dirNode.ino : 1 });
    const parent = parentPath(dirPath);
    const parentNode = this.nodes.get(parent);
    items.push({ name: '..', type: 'dir', ino: parentNode ? parentNode.ino : 1 });
    for (const name of this.childrenOf(dirPath)) {
      const child = this.nodes.get(dirPath === '/' ? '/' + name : dirPath + '/' + name)!;
      items.push({ name, type: child.type, ino: child.ino });
    }
    const start = Math.max(0, Math.floor(cookie));
    return items.slice(start);
  }

  fdRenumber(from: number, to: number): void {
    const entry = this.getFd(from);
    if (from === to) return;
    this.fds.delete(from);
    this.fds.delete(to);
    entry.fd = to;
    this.fds.set(to, entry);
    if (this.nextFd <= to) this.nextFd = to + 1;
  }
}
