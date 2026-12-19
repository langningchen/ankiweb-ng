// WASI snapshot preview1 implementation over the in-memory Vfs.
// All functions are synchronous; imports are exposed as an import object for
// WebAssembly.instantiate(). See wasiConstants.ts for the numeric ABI values.
import { Vfs, VfsError, resolvePath, type FdEntry } from './vfs.ts';
import {
  ERRNO, FILETYPE, OFLAGS, FDFLAGS, WHENCE, CLOCKID, EVENTTYPE, PREOPENTYPE, SUBCLOCKFLAGS,
} from './wasiConstants.ts';
import { AnkiError } from './errors.ts';

const RIGHTS_ALL = (1n << 30n) - 1n;
const NS_PER_MS = 1_000_000;

export class ProcExit {
  code: number;
  constructor(code: number) {
    this.code = code;
  }
}

export interface WasiOptions {
  args?: string[];
  env?: Record<string, string>;
  randomFill?: (buf: Uint8Array) => void;
  maxPollSleepMs?: number;
}

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0, ms);
    return;
  } catch {
    // SharedArrayBuffer / Atomics.wait unavailable: busy wait.
    const end = Date.now() + ms;
    while (Date.now() < end) {
      /* spin */
    }
  }
}

function perfNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

export class Wasi {
  readonly vfs: Vfs;
  private memory: WebAssembly.Memory | null = null;
  private args: string[];
  private envEntries: string[];
  private randomFill?: (buf: Uint8Array) => void;
  private maxPollSleepMs: number;
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
  /** Last unexpected (non-VFS) error thrown inside an import; handy for debugging. */
  lastError: unknown = null;
  /** Set when the core calls proc_exit. */
  exitCode: number | null = null;
  private importsObj: Record<string, (...args: number[]) => number> | null = null;

  constructor(vfs: Vfs, options: WasiOptions = {}) {
    this.vfs = vfs;
    this.args = options.args && options.args.length > 0 ? options.args : ['anki'];
    this.envEntries = Object.entries(options.env ?? {}).map(([k, v]) => k + '=' + v);
    this.randomFill = options.randomFill;
    this.maxPollSleepMs = options.maxPollSleepMs ?? 1000;
    // Preopen fd 3 -> '/' so absolute guest paths resolve.
    vfs.registerPreopen('/', '/');
  }

  attachMemory(memory: WebAssembly.Memory): void {
    this.memory = memory;
  }

  // --------------------------------------------------------- memory helpers

  private view(): { u8: Uint8Array; dv: DataView } {
    if (!this.memory) throw new AnkiError('trap', 'WASI import called before memory was attached');
    const buffer = this.memory.buffer;
    return { u8: new Uint8Array(buffer), dv: new DataView(buffer) };
  }

  private readU32(ptr: number): number {
    return this.view().dv.getUint32(ptr, true);
  }

  private writeU32(ptr: number, value: number): void {
    this.view().dv.setUint32(ptr, value >>> 0, true);
  }

  private writeU64(ptr: number, value: bigint): void {
    this.view().dv.setBigUint64(ptr, BigInt.asUintN(64, value), true);
  }

  private readU64(ptr: number): bigint {
    return this.view().dv.getBigUint64(ptr, true);
  }

  private readStr(ptr: number, len: number): string {
    const { u8 } = this.view();
    return this.decoder.decode(u8.subarray(ptr, ptr + len));
  }

  private writeBytes(ptr: number, bytes: Uint8Array): void {
    const { u8 } = this.view();
    u8.set(bytes, ptr);
  }

  private readIovecs(iovsPtr: number, count: number): Array<{ buf: number; len: number }> {
    const { dv } = this.view();
    const out: Array<{ buf: number; len: number }> = [];
    for (let i = 0; i < count; i++) {
      const base = iovsPtr + i * 8;
      out.push({ buf: dv.getUint32(base, true), len: dv.getUint32(base + 4, true) });
    }
    return out;
  }

  private gatherIovecs(iovsPtr: number, count: number): Uint8Array {
    const iovs = this.readIovecs(iovsPtr, count);
    let total = 0;
    for (const iov of iovs) total += iov.len;
    const out = new Uint8Array(total);
    const { u8 } = this.view();
    let off = 0;
    for (const iov of iovs) {
      if (iov.len > 0) {
        out.set(u8.subarray(iov.buf, iov.buf + iov.len), off);
        off += iov.len;
      }
    }
    return out;
  }

  private writeFilestat(ptr: number, info: { filetype: number; size: number; mtimeMs: number; ctimeMs: number; ino: number }): void {
    const { dv } = this.view();
    dv.setBigUint64(ptr + 0, 0n, true);
    dv.setBigUint64(ptr + 8, BigInt(info.ino), true);
    dv.setUint8(ptr + 16, info.filetype);
    dv.setBigUint64(ptr + 24, 1n, true);
    dv.setBigUint64(ptr + 32, BigInt(info.size), true);
    const mt = BigInt(Math.floor(info.mtimeMs)) * BigInt(NS_PER_MS);
    const ct = BigInt(Math.floor(info.ctimeMs)) * BigInt(NS_PER_MS);
    dv.setBigUint64(ptr + 40, mt, true);
    dv.setBigUint64(ptr + 48, mt, true);
    dv.setBigUint64(ptr + 56, ct, true);
  }

  private nowNs(clockId: number): bigint {
    if (clockId === CLOCKID.REALTIME) return BigInt(Date.now()) * BigInt(NS_PER_MS);
    if (clockId === CLOCKID.MONOTONIC || clockId === CLOCKID.PROCESS_CPUTIME_ID || clockId === CLOCKID.THREAD_CPUTIME_ID) {
      return BigInt(Math.round(perfNowMs() * NS_PER_MS));
    }
    throw new VfsError(ERRNO.INVAL, 'invalid clock id ' + clockId);
  }

  // ------------------------------------------------------------- entrypoints

  private errnoOf(err: unknown): number {
    if (err instanceof VfsError) return err.errno;
    if (err instanceof AnkiError) throw err;
    this.lastError = err;
    if (typeof console !== 'undefined') console.error('[wasi] unexpected error:', err);
    return ERRNO.IO;
  }

  private wrap(fn: (...args: any[]) => number | void): (...args: number[]) => number {
    return (...args: number[]): number => {
      try {
        const res = fn(...args);
        return typeof res === 'number' ? res : ERRNO.SUCCESS;
      } catch (err) {
        if (err instanceof ProcExit) {
          this.exitCode = err.code;
          throw err;
        }
        return this.errnoOf(err);
      }
    };
  }

  /** The wasi_snapshot_preview1 import functions. */
  getImports(): Record<string, (...args: number[]) => number> {
    if (this.importsObj) return this.importsObj;
    const vfs = this.vfs;

    const argsSizesGet = this.wrap((argcPtr: number, bufSizePtr: number) => {
      let size = 0;
      for (const a of this.args) size += this.encoder.encode(a).length + 1;
      this.writeU32(argcPtr, this.args.length);
      this.writeU32(bufSizePtr, size);
    });
    const argsGet = this.wrap((argvPtr: number, bufPtr: number) => {
      let cursor = bufPtr;
      this.args.forEach((a, i) => {
        const bytes = this.encoder.encode(a);
        this.writeU32(argvPtr + i * 4, cursor);
        this.writeBytes(cursor, bytes);
        this.writeBytes(cursor + bytes.length, new Uint8Array([0]));
        cursor += bytes.length + 1;
      });
    });
    const environSizesGet = this.wrap((countPtr: number, bufSizePtr: number) => {
      let size = 0;
      for (const e of this.envEntries) size += this.encoder.encode(e).length + 1;
      this.writeU32(countPtr, this.envEntries.length);
      this.writeU32(bufSizePtr, size);
    });
    const environGet = this.wrap((envPtr: number, bufPtr: number) => {
      let cursor = bufPtr;
      this.envEntries.forEach((e, i) => {
        const bytes = this.encoder.encode(e);
        this.writeU32(envPtr + i * 4, cursor);
        this.writeBytes(cursor, bytes);
        this.writeBytes(cursor + bytes.length, new Uint8Array([0]));
        cursor += bytes.length + 1;
      });
    });
    const clockResGet = this.wrap((id: number, resPtr: number) => {
      if (id > 3) throw new VfsError(ERRNO.INVAL, 'invalid clock id');
      this.writeU64(resPtr, 1000n);
    });
    const clockTimeGet = this.wrap((id: number, _precision: bigint, timePtr: number) => {
      this.writeU64(timePtr, this.nowNs(id));
    });
    const fdAdvise = this.wrap((fd: number) => {
      vfs.getFd(fd);
    });
    const fdAllocate = this.wrap((fd: number, offset: bigint, len: bigint) => {
      const entry = vfs.getFd(fd);
      if (entry.kind !== 'file') throw new VfsError(entry.kind === 'dir' ? ERRNO.ISDIR : ERRNO.BADF);
      if (!entry.writable) throw new VfsError(ERRNO.BADF, 'EBADF: not writable');
      const end = Number(offset + len);
      const st = vfs.fdFilestat(fd);
      if (end > st.size) vfs.fdsetSize(fd, end);
    });
    const fdClose = this.wrap((fd: number) => {
      vfs.closeFd(fd);
    });
    const fdDatasync = this.wrap((fd: number) => {
      vfs.getFd(fd);
    });
    const fdFdstatGet = this.wrap((fd: number, buf: number) => {
      const entry = vfs.getFd(fd);
      const { dv } = this.view();
      let filetype: number = FILETYPE.REGULAR_FILE;
      if (entry.kind === 'stdio') filetype = FILETYPE.CHARACTER_DEVICE;
      else if (entry.kind === 'dir') filetype = FILETYPE.DIRECTORY;
      dv.setUint8(buf + 0, filetype);
      dv.setUint16(buf + 2, entry.append ? FDFLAGS.APPEND : 0, true);
      dv.setBigUint64(buf + 8, RIGHTS_ALL, true);
      dv.setBigUint64(buf + 16, RIGHTS_ALL, true);
    });
    const fdFdstatSetFlags = this.wrap((fd: number, flags: number) => {
      vfs.setFdFlags(fd, flags);
    });
    const fdFdstatSetRights = this.wrap((fd: number, _base: bigint, _inh: bigint) => {
      vfs.getFd(fd);
    });
    const fdFilestatGet = this.wrap((fd: number, buf: number) => {
      this.writeFilestat(buf, vfs.fdFilestat(fd));
    });
    const fdFilestatSetSize = this.wrap((fd: number, size: bigint) => {
      vfs.fdsetSize(fd, Number(size));
    });
    const applyTimes = (fstflags: number, atim: bigint, mtim: bigint): { atimeMs?: number; mtimeMs?: number } => {
      const ATIM = 1, ATIM_NOW = 2, MTIM = 4, MTIM_NOW = 8;
      if ((fstflags & ATIM && fstflags & ATIM_NOW) || (fstflags & MTIM && fstflags & MTIM_NOW)) {
        throw new VfsError(ERRNO.INVAL, 'conflicting fstflags');
      }
      const now = Number(this.nowNs(CLOCKID.REALTIME) / BigInt(NS_PER_MS));
      const out: { atimeMs?: number; mtimeMs?: number } = {};
      if (fstflags & ATIM) out.atimeMs = Number(atim / BigInt(NS_PER_MS));
      else if (fstflags & ATIM_NOW) out.atimeMs = now;
      if (fstflags & MTIM) out.mtimeMs = Number(mtim / BigInt(NS_PER_MS));
      else if (fstflags & MTIM_NOW) out.mtimeMs = now;
      return out;
    };
    const fdFilestatSetTimes = this.wrap((fd: number, atim: bigint, mtim: bigint, fstflags: number) => {
      const t = applyTimes(fstflags, atim, mtim);
      vfs.fdsetTimes(fd, t.atimeMs, t.mtimeMs);
    });

    const readIntoIovecs = (fd: number, iovsPtr: number, iovsLen: number, offset: number | null): number => {
      const iovs = this.readIovecs(iovsPtr, iovsLen);
      let total = 0;
      let pos = offset;
      for (const iov of iovs) {
        if (iov.len === 0) continue;
        const chunk = pos === null ? vfs.readFd(fd, iov.len) : vfs.preadFd(fd, iov.len, pos);
        if (chunk.length > 0) {
          this.writeBytes(iov.buf, chunk);
          total += chunk.length;
          if (pos !== null) pos += chunk.length;
        }
        if (chunk.length < iov.len) break;
      }
      return total;
    };

    const fdPread = this.wrap((fd: number, iovsPtr: number, iovsLen: number, offset: bigint, nreadPtr: number) => {
      const n = readIntoIovecs(fd, iovsPtr, iovsLen, Number(offset));
      this.writeU32(nreadPtr, n);
    });
    const fdPrestatGet = this.wrap((fd: number, buf: number) => {
      const entry = vfs.getFd(fd);
      if (!entry.preopen) throw new VfsError(ERRNO.BADF, 'EBADF: not a preopen');
      const { dv } = this.view();
      dv.setUint8(buf + 0, PREOPENTYPE.DIR);
      dv.setUint32(buf + 4, this.encoder.encode(entry.preopen).length, true);
    });
    const fdPrestatDirName = this.wrap((fd: number, pathPtr: number, pathLen: number) => {
      const entry = vfs.getFd(fd);
      if (!entry.preopen) throw new VfsError(ERRNO.BADF, 'EBADF: not a preopen');
      const bytes = this.encoder.encode(entry.preopen);
      if (pathLen < bytes.length) throw new VfsError(ERRNO.NAMETOOLONG, 'preopen name too long');
      this.writeBytes(pathPtr, bytes);
    });
    const fdPwrite = this.wrap((fd: number, iovsPtr: number, iovsLen: number, offset: bigint, nwrittenPtr: number) => {
      const data = this.gatherIovecs(iovsPtr, iovsLen);
      const n = vfs.pwriteFd(fd, data, Number(offset));
      this.writeU32(nwrittenPtr, n);
    });
    const fdRead = this.wrap((fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number) => {
      const n = readIntoIovecs(fd, iovsPtr, iovsLen, null);
      this.writeU32(nreadPtr, n);
    });
    const fdReaddir = this.wrap((fd: number, buf: number, bufLen: number, cookie: bigint, bufusedPtr: number) => {
      const start = Number(cookie);
      const entries = vfs.readdirFd(fd, start);
      const { u8, dv } = this.view();
      let written = 0;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const nameBytes = this.encoder.encode(e.name);
        const entrySize = 24 + nameBytes.length;
        const remaining = bufLen - written;
        if (remaining <= 0) break;
        const header = new Uint8Array(24);
        const hdv = new DataView(header.buffer);
        hdv.setBigUint64(0, BigInt(start + i + 1), true);
        hdv.setBigUint64(8, BigInt(e.ino), true);
        hdv.setUint32(16, nameBytes.length, true);
        hdv.setUint8(20, e.type === 'dir' ? FILETYPE.DIRECTORY : FILETYPE.REGULAR_FILE);
        if (remaining >= entrySize) {
          u8.set(header, buf + written);
          u8.set(nameBytes, buf + written + 24);
          written += entrySize;
        } else {
          // Partial trailing entry (allowed by WASI).
          const hpart = Math.min(remaining, 24);
          u8.set(header.subarray(0, hpart), buf + written);
          if (remaining > 24) u8.set(nameBytes.subarray(0, remaining - 24), buf + written + 24);
          written = bufLen;
          break;
        }
      }
      dv.setUint32(bufusedPtr, written, true);
    });
    const fdRenumber = this.wrap((from: number, to: number) => {
      vfs.fdRenumber(from, to);
    });
    const fdSeek = this.wrap((fd: number, offset: bigint, whence: number, newoffsetPtr: number) => {
      const pos = vfs.seekFd(fd, Number(offset), whence);
      this.writeU64(newoffsetPtr, BigInt(pos));
    });
    const fdSync = this.wrap((fd: number) => {
      vfs.getFd(fd);
    });
    const fdTell = this.wrap((fd: number, offsetPtr: number) => {
      this.writeU64(offsetPtr, BigInt(vfs.tellFd(fd)));
    });
    const fdWrite = this.wrap((fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number) => {
      const data = this.gatherIovecs(iovsPtr, iovsLen);
      const n = vfs.writeFd(fd, data);
      this.writeU32(nwrittenPtr, n);
    });

    const resolve = (fd: number, pathPtr: number, pathLen: number): string => {
      const dirPath = vfs.fdPath(fd);
      const rel = this.readStr(pathPtr, pathLen);
      if (rel.includes('\0')) throw new VfsError(ERRNO.INVAL, 'NUL in path');
      return resolvePath(dirPath, rel);
    };
    const pathCreateDirectory = this.wrap((fd: number, pathPtr: number, pathLen: number) => {
      vfs.mkdir(resolve(fd, pathPtr, pathLen));
    });
    const pathFilestatGet = this.wrap((fd: number, _flags: number, pathPtr: number, pathLen: number, buf: number) => {
      const st = vfs.stat(resolve(fd, pathPtr, pathLen));
      this.writeFilestat(buf, { filetype: st.type === 'dir' ? FILETYPE.DIRECTORY : FILETYPE.REGULAR_FILE, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: 0 });
    });
    const pathFilestatSetTimes = this.wrap((fd: number, _flags: number, pathPtr: number, pathLen: number, atim: bigint, mtim: bigint, fstflags: number) => {
      const t = applyTimes(fstflags, atim, mtim);
      vfs.utimes(resolve(fd, pathPtr, pathLen), t.atimeMs, t.mtimeMs);
    });
    const pathLink = this.wrap(() => {
      throw new VfsError(ERRNO.NOTSUP, 'hard links are not supported');
    });
    const pathOpen = this.wrap((
      fd: number, _dirflags: number, pathPtr: number, pathLen: number,
      oflags: number, rightsBase: bigint, _rightsInheriting: bigint, fdflags: number, openedFdPtr: number,
    ) => {
      const full = resolve(fd, pathPtr, pathLen);
      const read = rightsBase === 0n ? true : (rightsBase & (1n << 1n)) !== 0n;
      const write = rightsBase === 0n ? false : (rightsBase & (1n << 6n)) !== 0n;
      const create = (oflags & OFLAGS.CREAT) !== 0;
      const directory = (oflags & OFLAGS.DIRECTORY) !== 0;
      const exclusive = (oflags & OFLAGS.EXCL) !== 0;
      const truncate = (oflags & OFLAGS.TRUNC) !== 0;
      const append = (fdflags & FDFLAGS.APPEND) !== 0;
      const newFd = vfs.openFd(full, { read, write, create, exclusive, truncate, append, directory });
      this.writeU32(openedFdPtr, newFd);
    });
    const pathReadlink = this.wrap(() => {
      throw new VfsError(ERRNO.INVAL, 'not a symlink');
    });
    const pathRemoveDirectory = this.wrap((fd: number, pathPtr: number, pathLen: number) => {
      vfs.rmdir(resolve(fd, pathPtr, pathLen));
    });
    const pathRename = this.wrap((oldFd: number, oldPtr: number, oldLen: number, newFd: number, newPtr: number, newLen: number) => {
      const oldFull = resolve(oldFd, oldPtr, oldLen);
      const newFull = resolve(newFd, newPtr, newLen);
      vfs.rename(oldFull, newFull);
    });
    const pathSymlink = this.wrap(() => {
      throw new VfsError(ERRNO.NOTSUP, 'symlinks are not supported');
    });
    const pathUnlinkFile = this.wrap((fd: number, pathPtr: number, pathLen: number) => {
      vfs.unlink(resolve(fd, pathPtr, pathLen));
    });

    const pollOneoff = this.wrap((inPtr: number, outPtr: number, nsubs: number, neventsPtr: number) => {
      interface Sub { userdata: bigint; type: number; clockId?: number; timeout?: bigint; flags?: number; fd?: number; event?: { userdata: bigint; error: number; type: number; nbytes: bigint }; dueNs?: bigint }
      const { dv } = this.view();
      const subs: Sub[] = [];
      for (let i = 0; i < nsubs; i++) {
        const off = inPtr + i * 48;
        const userdata = dv.getBigUint64(off, true);
        const type = dv.getUint8(off + 8);
        if (type === EVENTTYPE.CLOCK) {
          const clockId = dv.getUint32(off + 16, true);
          const timeout = dv.getBigUint64(off + 24, true);
          const flags = dv.getUint16(off + 40, true);
          subs.push({ userdata, type, clockId, timeout, flags });
        } else if (type === EVENTTYPE.FD_READ || type === EVENTTYPE.FD_WRITE) {
          const fd = dv.getUint32(off + 16, true);
          subs.push({ userdata, type, fd });
        } else {
          subs.push({ userdata, type, event: { userdata, error: ERRNO.INVAL, type, nbytes: 0n } });
        }
      }
      const events: Array<{ userdata: bigint; error: number; type: number; nbytes: bigint }> = [];
      const pendingClocks: Sub[] = [];
      const nowFor = (clockId: number): bigint => this.nowNs(clockId);
      for (const sub of subs) {
        if (sub.event) { events.push(sub.event); continue; }
        if (sub.type === EVENTTYPE.CLOCK) {
          const clockId = sub.clockId!;
          if (clockId > 3) { events.push({ userdata: sub.userdata, error: ERRNO.INVAL, type: EVENTTYPE.CLOCK, nbytes: 0n }); continue; }
          const now = nowFor(clockId);
          const absolute = (sub.flags! & SUBCLOCKFLAGS.ABSTIME) !== 0;
          const due = absolute ? sub.timeout! : now + sub.timeout!;
          sub.dueNs = due;
          if (due <= now) events.push({ userdata: sub.userdata, error: 0, type: EVENTTYPE.CLOCK, nbytes: 0n });
          else pendingClocks.push(sub);
          continue;
        }
        const fd = sub.fd!;
        let entry: FdEntry;
        try {
          entry = vfs.getFd(fd);
        } catch {
          events.push({ userdata: sub.userdata, error: ERRNO.BADF, type: sub.type, nbytes: 0n });
          continue;
        }
        if (sub.type === EVENTTYPE.FD_READ) {
          if (entry.kind === 'stdio') {
            if (entry.stdio === 'stdin') events.push({ userdata: sub.userdata, error: 0, type: sub.type, nbytes: 0n });
            else events.push({ userdata: sub.userdata, error: ERRNO.BADF, type: sub.type, nbytes: 0n });
          } else if (entry.kind === 'dir') {
            events.push({ userdata: sub.userdata, error: ERRNO.ISDIR, type: sub.type, nbytes: 0n });
          } else if (!entry.readable) {
            events.push({ userdata: sub.userdata, error: ERRNO.BADF, type: sub.type, nbytes: 0n });
          } else {
            const avail = Math.max(0, entry.node!.data.length - entry.pos);
            events.push({ userdata: sub.userdata, error: 0, type: sub.type, nbytes: BigInt(avail) });
          }
        } else {
          if (entry.writable) events.push({ userdata: sub.userdata, error: 0, type: sub.type, nbytes: 65536n });
          else events.push({ userdata: sub.userdata, error: ERRNO.BADF, type: sub.type, nbytes: 0n });
        }
      }
      if (events.length === 0 && pendingClocks.length > 0) {
        // Wait until the earliest clock fires (bounded so the worker stays responsive).
        let earliest = pendingClocks[0]!;
        for (const c of pendingClocks) if (c.dueNs! < earliest.dueNs!) earliest = c;
        const clockId = earliest.clockId!;
        let waitNs = earliest.dueNs! - nowFor(clockId);
        if (waitNs < 0n) waitNs = 0n;
        let waitMs = Number(waitNs / BigInt(NS_PER_MS));
        const capped = waitMs > this.maxPollSleepMs;
        if (capped) waitMs = this.maxPollSleepMs;
        // Give the event loop a chance between sleeps in the worker.
        sleepSync(Math.max(0, waitMs));
        const nowAfter = nowFor(clockId);
        for (const c of pendingClocks) {
          if (c.dueNs! <= nowAfter) events.push({ userdata: c.userdata, error: 0, type: EVENTTYPE.CLOCK, nbytes: 0n });
        }
        if (events.length === 0) {
          // Bounded wait elapsed before the deadline: report the earliest clock as fired.
          events.push({ userdata: earliest.userdata, error: 0, type: EVENTTYPE.CLOCK, nbytes: 0n });
        }
      }
      const view = this.view();
      let outOff = outPtr;
      for (const ev of events) {
        view.dv.setBigUint64(outOff + 0, ev.userdata, true);
        view.dv.setUint16(outOff + 8, ev.error, true);
        view.dv.setUint8(outOff + 10, ev.type);
        view.dv.setBigUint64(outOff + 16, ev.nbytes, true);
        view.dv.setUint16(outOff + 24, 0, true);
        outOff += 32;
      }
      view.dv.setUint32(neventsPtr, events.length, true);
    });

    const procExit = (code: number): number => {
      this.exitCode = code >>> 0;
      throw new ProcExit(code >>> 0);
    };
    const procRaise = this.wrap(() => {
      throw new VfsError(ERRNO.NOSYS, 'proc_raise unsupported');
    });
    const randomGet = this.wrap((buf: number, len: number) => {
      const bytes = new Uint8Array(len);
      if (this.randomFill) {
        this.randomFill(bytes);
      } else if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
        for (let off = 0; off < len; off += 65536) {
          globalThis.crypto.getRandomValues(bytes.subarray(off, Math.min(len, off + 65536)));
        }
      } else {
        for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      this.writeBytes(buf, bytes);
    });
    const schedYield = (): number => ERRNO.SUCCESS;
    const sockUnsupported = this.wrap(() => {
      throw new VfsError(ERRNO.NOTSUP, 'sockets are not supported in the browser runtime');
    });

    this.importsObj = {
      args_get: argsGet,
      args_sizes_get: argsSizesGet,
      clock_res_get: clockResGet,
      clock_time_get: clockTimeGet,
      environ_get: environGet,
      environ_sizes_get: environSizesGet,
      fd_advise: fdAdvise,
      fd_allocate: fdAllocate,
      fd_close: fdClose,
      fd_datasync: fdDatasync,
      fd_fdstat_get: fdFdstatGet,
      fd_fdstat_set_flags: fdFdstatSetFlags,
      fd_fdstat_set_rights: fdFdstatSetRights,
      fd_filestat_get: fdFilestatGet,
      fd_filestat_set_size: fdFilestatSetSize,
      fd_filestat_set_times: fdFilestatSetTimes,
      fd_pread: fdPread,
      fd_prestat_get: fdPrestatGet,
      fd_prestat_dir_name: fdPrestatDirName,
      fd_pwrite: fdPwrite,
      fd_read: fdRead,
      fd_readdir: fdReaddir,
      fd_renumber: fdRenumber,
      fd_seek: fdSeek,
      fd_sync: fdSync,
      fd_tell: fdTell,
      fd_write: fdWrite,
      path_create_directory: pathCreateDirectory,
      path_filestat_get: pathFilestatGet,
      path_filestat_set_times: pathFilestatSetTimes,
      path_link: pathLink,
      path_open: pathOpen,
      path_readlink: pathReadlink,
      path_remove_directory: pathRemoveDirectory,
      path_rename: pathRename,
      path_symlink: pathSymlink,
      path_unlink_file: pathUnlinkFile,
      poll_oneoff: pollOneoff,
      proc_exit: procExit,
      proc_raise: procRaise,
      random_get: randomGet,
      sched_yield: schedYield,
      sock_accept: sockUnsupported,
      sock_recv: sockUnsupported,
      sock_send: sockUnsupported,
      sock_shutdown: sockUnsupported,
    };
    return this.importsObj;
  }
}
