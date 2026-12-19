import test from 'node:test';
import assert from 'node:assert/strict';
import { Vfs } from '../../src/runtime/vfs.ts';
import { Wasi, ProcExit } from '../../src/runtime/wasi.ts';
import { ERRNO, EVENTTYPE, CLOCKID } from '../../src/runtime/wasiConstants.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function harness() {
  const changes: Array<{ type: string; path: string }> = [];
  const vfs = new Vfs({ now: () => 1_700_000_000_000, onChange: (c) => changes.push(c) });
  const wasi = new Wasi(vfs, { env: { FOO: 'bar', TZ: 'UTC0' }, args: ['anki', '--flag'] });
  const memory = new WebAssembly.Memory({ initial: 4 });
  wasi.attachMemory(memory);
  const imports = wasi.getImports();
  const dv = () => new DataView(memory.buffer);
  const u8 = () => new Uint8Array(memory.buffer);
  const putString = (ptr: number, s: string) => {
    const bytes = encoder.encode(s);
    u8().set(bytes, ptr);
    return bytes.length;
  };
  const readCStr = (ptr: number) => {
    const bytes = u8();
    let end = ptr;
    while (bytes[end] !== 0) end++;
    return decoder.decode(bytes.subarray(ptr, end));
  };
  return { vfs, wasi, memory, imports, dv, u8, putString, readCStr, changes };
}

test('args and environ are exposed to the guest', () => {
  const h = harness();
  assert.equal(h.imports.args_sizes_get(0x100, 0x104), 0);
  assert.equal(h.dv().getUint32(0x100, true), 2);
  const bufSize = h.dv().getUint32(0x104, true);
  assert.equal(bufSize, 'anki'.length + 1 + '--flag'.length + 1);
  assert.equal(h.imports.args_get(0x200, 0x300), 0);
  assert.equal(h.readCStr(h.dv().getUint32(0x200, true)), 'anki');
  assert.equal(h.readCStr(h.dv().getUint32(0x204, true)), '--flag');
  assert.equal(h.imports.environ_sizes_get(0x100, 0x104), 0);
  assert.equal(h.dv().getUint32(0x100, true), 2);
  assert.equal(h.imports.environ_get(0x200, 0x300), 0);
  assert.equal(h.readCStr(h.dv().getUint32(0x200, true)), 'FOO=bar');
  assert.equal(h.readCStr(h.dv().getUint32(0x204, true)), 'TZ=UTC0');
});

test('preopen root is exposed on fd 3', () => {
  const h = harness();
  assert.equal(h.imports.fd_prestat_get(3, 0x100), 0);
  assert.equal(h.u8()[0x100], 0);
  assert.equal(h.dv().getUint32(0x104, true), 1);
  assert.equal(h.imports.fd_prestat_dir_name(3, 0x200, 1), 0);
  assert.equal(h.u8()[0x200], '/'.charCodeAt(0));
  assert.equal(h.imports.fd_prestat_get(0, 0x100), ERRNO.BADF);
});

test('path_open + fd_write + fd_read + fd_seek + filestat work on a new file', () => {
  const h = harness();
  const pathLen = h.putString(0x100, 'anki/hello.txt');
  // O_CREAT | O_TRUNC, rights: FD_READ | FD_WRITE
  const err = h.imports.path_open(3, 0, 0x100, pathLen, 1 | 8, (1n << 1n) | (1n << 6n), 0n, 0, 0x180);
  assert.equal(err, 0);
  const fd = h.dv().getUint32(0x180, true);
  assert.ok(fd >= 4);
  // iovec at 0x200 -> buffer 0x300
  const payload = encoder.encode('hello anki');
  h.u8().set(payload, 0x300);
  h.dv().setUint32(0x200, 0x300, true);
  h.dv().setUint32(0x204, payload.length, true);
  assert.equal(h.imports.fd_write(fd, 0x200, 1, 0x240), 0);
  assert.equal(h.dv().getUint32(0x240, true), payload.length);
  assert.equal(decoder.decode(h.vfs.readHostFile('/anki/hello.txt')), 'hello anki');

  // fd_filestat_get
  assert.equal(h.imports.fd_filestat_get(fd, 0x400), 0);
  assert.equal(h.dv().getUint8(0x400 + 16), 4); // regular file
  assert.equal(Number(h.dv().getBigUint64(0x400 + 32, true)), payload.length);

  // fd_seek to 0 and read back
  assert.equal(h.imports.fd_seek(fd, 0n, 0, 0x280), 0);
  assert.equal(h.dv().getBigUint64(0x280, true), 0n);
  h.dv().setUint32(0x200, 0x500, true);
  h.dv().setUint32(0x204, 64, true);
  assert.equal(h.imports.fd_read(fd, 0x200, 1, 0x240), 0);
  assert.equal(h.dv().getUint32(0x240, true), payload.length);
  assert.equal(decoder.decode(h.u8().subarray(0x500, 0x500 + payload.length)), 'hello anki');

  // fd_fdstat_get: regular file + fs_flags 0 + rights
  assert.equal(h.imports.fd_fdstat_get(fd, 0x600), 0);
  assert.equal(h.u8()[0x600], 4);

  // fd_filestat_set_size truncates
  assert.equal(h.imports.fd_filestat_set_size(fd, 5n), 0);
  assert.equal(decoder.decode(h.vfs.readHostFile('/anki/hello.txt')), 'hello');

  assert.equal(h.imports.fd_close(fd), 0);
  assert.equal(h.imports.fd_close(fd), ERRNO.BADF);
  assert.ok(h.changes.some((c) => c.type === 'write' && c.path === '/anki/hello.txt'));
});

test('path_open error cases and directory operations', () => {
  const h = harness();
  let n = h.putString(0x100, 'anki/missing.txt');
  assert.equal(h.imports.path_open(3, 0, 0x100, n, 0, (1n << 1n), 0n, 0, 0x180), ERRNO.NOENT);
  n = h.putString(0x100, 'anki/hello.txt');
  assert.equal(h.imports.path_open(3, 0, 0x100, n, 1, (1n << 1n), 0n, 0, 0x180), 0);
  const fd = h.dv().getUint32(0x180, true);
  // Opening an existing file with O_EXCL|O_CREAT fails with EEXIST.
  assert.equal(h.imports.path_open(3, 0, 0x100, n, 1 | 4, (1n << 1n) | (1n << 6n), 0n, 0, 0x180), ERRNO.EXIST);
  // Writing through a read-only fd fails.
  h.dv().setUint32(0x200, 0x300, true);
  h.dv().setUint32(0x204, 3, true);
  assert.equal(h.imports.fd_write(fd, 0x200, 1, 0x240), ERRNO.BADF);
  assert.equal(h.imports.fd_close(fd), 0);

  // mkdir / readdir / rmdir
  n = h.putString(0x100, 'anki/newdir');
  assert.equal(h.imports.path_create_directory(3, 0x100, n), 0);
  assert.equal(h.imports.path_create_directory(3, 0x100, n), ERRNO.EXIST);
  const dirPathLen = h.putString(0x120, 'anki/newdir');
  assert.equal(h.imports.path_open(3, 0, 0x120, dirPathLen, 2, 0n, 0n, 0, 0x180), 0);
  const dirFd = h.dv().getUint32(0x180, true);
  assert.equal(h.imports.fd_readdir(dirFd, 0x700, 512, 0n, 0x240), 0);
  const used = h.dv().getUint32(0x240, true);
  assert.ok(used >= 24 * 2); // at least "." and ".."
  // Parse first entry name.
  const firstLen = h.dv().getUint32(0x700 + 16, true);
  assert.equal(decoder.decode(h.u8().subarray(0x700 + 24, 0x700 + 24 + firstLen)), '.');
  // fd_readdir with cookie 1 starts at ".."
  assert.equal(h.imports.fd_readdir(dirFd, 0x700, 512, 1n, 0x240), 0);
  const secondLen = h.dv().getUint32(0x700 + 16, true);
  assert.equal(decoder.decode(h.u8().subarray(0x700 + 24, 0x700 + 24 + secondLen)), '..');
  assert.equal(h.imports.fd_close(dirFd), 0);
  // rmdir non-empty fails, empty succeeds
  const nested = h.putString(0x100, 'anki/newdir/child.txt');
  assert.equal(h.imports.path_open(3, 0, 0x100, nested, 1 | 8, (1n << 1n) | (1n << 6n), 0n, 0, 0x180), 0);
  assert.equal(h.imports.fd_close(h.dv().getUint32(0x180, true)), 0);
  n = h.putString(0x100, 'anki/newdir');
  assert.equal(h.imports.path_remove_directory(3, 0x100, n), ERRNO.NOTEMPTY);
  const childLen = h.putString(0x120, 'anki/newdir/child.txt');
  assert.equal(h.imports.path_unlink_file(3, 0x120, childLen), 0);
  assert.equal(h.imports.path_remove_directory(3, 0x100, n), 0);
  assert.equal(h.vfs.exists('/anki/newdir'), false);
});

test('path_rename moves files and directories', () => {
  const h = harness();
  h.vfs.writeHostFile('/anki/a.txt', encoder.encode('A'));
  h.vfs.ensureDir('/anki/dir/sub');
  h.vfs.writeHostFile('/anki/dir/sub/f.txt', encoder.encode('F'));
  let from = h.putString(0x100, 'anki/a.txt');
  let to = h.putString(0x180, 'anki/b.txt');
  assert.equal(h.imports.path_rename(3, 0x100, from, 3, 0x180, to), 0);
  assert.equal(h.vfs.exists('/anki/a.txt'), false);
  assert.equal(decoder.decode(h.vfs.readHostFile('/anki/b.txt')), 'A');
  from = h.putString(0x100, 'anki/dir');
  to = h.putString(0x180, 'anki/dir2');
  assert.equal(h.imports.path_rename(3, 0x100, from, 3, 0x180, to), 0);
  assert.equal(decoder.decode(h.vfs.readHostFile('/anki/dir2/sub/f.txt')), 'F');
});

test('clock, random, sched_yield and proc_exit', () => {
  const h = harness();
  assert.equal(h.imports.clock_time_get(CLOCKID.REALTIME, 0n, 0x100), 0);
  const nowNs = Number(h.dv().getBigUint64(0x100, true));
  assert.ok(Math.abs(nowNs / 1e6 - Date.now()) < 5000);
  assert.equal(h.imports.clock_res_get(CLOCKID.MONOTONIC, 0x100), 0);
  assert.equal(h.imports.random_get(0x200, 32), 0);
  assert.equal(h.imports.sched_yield(), 0);
  let got: unknown = null;
  try {
    h.imports.proc_exit(7);
  } catch (err) {
    got = err;
  }
  assert.ok(got instanceof ProcExit);
  assert.equal((got as ProcExit).code, 7);
  assert.equal(h.wasi.exitCode, 7);
});

test('poll_oneoff fires a relative clock subscription', () => {
  const h = harness();
  // subscription at 0x100: userdata=42, type=clock, clock.id=monotonic, timeout=5ms, flags=0 (relative)
  h.dv().setBigUint64(0x100, 42n, true);
  h.u8()[0x108] = EVENTTYPE.CLOCK;
  h.dv().setUint32(0x110, CLOCKID.MONOTONIC, true);
  h.dv().setBigUint64(0x118, 5_000_000n, true);
  h.dv().setBigUint64(0x120, 0n, true);
  h.dv().setUint16(0x128, 0, true);
  const t0 = performance.now();
  assert.equal(h.imports.poll_oneoff(0x100, 0x300, 1, 0x240), 0);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed >= 3, 'poll slept at least ~5ms (got ' + elapsed + 'ms)');
  assert.equal(h.dv().getUint32(0x240, true), 1);
  assert.equal(h.dv().getBigUint64(0x300, true), 42n);
  assert.equal(h.u8()[0x30a], EVENTTYPE.CLOCK);
  assert.equal(h.dv().getUint16(0x308, true), 0);
});

test('poll_oneoff reports fd readiness for a readable file', () => {
  const h = harness();
  h.vfs.writeHostFile('/anki/r.txt', encoder.encode('abc'));
  const n = h.putString(0x100, 'anki/r.txt');
  assert.equal(h.imports.path_open(3, 0, 0x100, n, 0, (1n << 1n), 0n, 0, 0x180), 0);
  const fd = h.dv().getUint32(0x180, true);
  h.dv().setBigUint64(0x200, 7n, true);
  h.u8()[0x208] = EVENTTYPE.FD_READ;
  h.dv().setUint32(0x210, fd, true);
  assert.equal(h.imports.poll_oneoff(0x200, 0x300, 1, 0x240), 0);
  assert.equal(h.dv().getUint32(0x240, true), 1);
  assert.equal(h.dv().getBigUint64(0x300, true), 7n);
  assert.equal(h.u8()[0x30a], EVENTTYPE.FD_READ);
  assert.equal(Number(h.dv().getBigUint64(0x310, true)), 3);
});

test('stdout writes are captured and sockets are unsupported', () => {
  const h = harness();
  const msg = encoder.encode('hello\n');
  h.u8().set(msg, 0x300);
  h.dv().setUint32(0x200, 0x300, true);
  h.dv().setUint32(0x204, msg.length, true);
  assert.equal(h.imports.fd_write(1, 0x200, 1, 0x240), 0);
  assert.equal(h.vfs.stdout, 'hello\n');
  assert.equal(h.dv().getUint32(0x240, true), msg.length);
  assert.equal(h.imports.sock_accept(0, 0, 0), ERRNO.NOTSUP);
});
