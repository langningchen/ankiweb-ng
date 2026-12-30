import test from 'node:test';
import assert from 'node:assert/strict';
import { Vfs, VfsError, normalizePath, resolvePath } from '../../src/runtime/vfs.ts';
import { ERRNO } from '../../src/runtime/wasiConstants.ts';
import { ownerOfPath, ownerOfPath as storageOwnerOfPath } from '../../src/runtime/storage.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

function expectErrno(fn: () => void, errno: number) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof VfsError, 'expected VfsError, got ' + String(err));
    assert.equal(err.errno, errno);
    return;
  }
  assert.fail('expected VfsError ' + errno);
}

test('path helpers normalize POSIX paths', () => {
  assert.equal(normalizePath(''), '/');
  assert.equal(normalizePath('/anki//profiles/./default/../default/collection.anki2'), '/anki/profiles/default/collection.anki2');
  assert.equal(normalizePath('../../etc/passwd'), '/etc/passwd');
  assert.equal(resolvePath('/anki/profiles/default', 'collection.media/x.png'), '/anki/profiles/default/collection.media/x.png');
  assert.equal(resolvePath('/anki', '/tmp/a'), '/tmp/a');
});

test('ownerOfPath scopes profile files and keeps imports/exports global', () => {
  assert.equal(ownerOfPath('/anki/profiles/default/collection.anki2'), 'default');
  assert.equal(ownerOfPath('/anki/profiles/p-abc123/collection.media/a.png'), 'p-abc123');
  assert.equal(ownerOfPath('/anki/imports/deck.apkg'), '');
  assert.equal(ownerOfPath('/anki/exports/out.apkg'), '');
  assert.equal(ownerOfPath('/anki/profiles'), '');
  assert.equal(storageOwnerOfPath('/anki/profiles/default/collection.anki2-wal'), 'default');
});

test('host file API: write/read/list/stat/remove/mkdir', () => {
  const changes: Array<{ type: string; path: string }> = [];
  const vfs = new Vfs({ now: () => 1000, onChange: (c) => changes.push(c) });
  vfs.writeHostFile('/anki/imports/x.apkg', enc.encode('package'));
  assert.equal(vfs.exists('/anki/imports/x.apkg'), true);
  assert.equal(dec.decode(vfs.readHostFile('/anki/imports/x.apkg')), 'package');
  // Writing a new version replaces content and emits a single write change.
  vfs.writeHostFile('/anki/imports/x.apkg', enc.encode('v2'));
  assert.equal(dec.decode(vfs.readHostFile('/anki/imports/x.apkg')), 'v2');
  assert.deepEqual(changes, [
    { type: 'write', path: '/anki/imports/x.apkg' },
    { type: 'write', path: '/anki/imports/x.apkg' },
  ]);
  vfs.ensureDir('/anki/exports/sub');
  vfs.writeHostFile('/anki/exports/sub/out.apkg', enc.encode('out'));
  const listing = vfs.listDir('/anki/exports');
  assert.deepEqual(listing.map((e) => e.name + ':' + e.type), ['sub:dir']);
  assert.deepEqual(vfs.listDir('/anki/exports/sub').map((e) => e.name), ['out.apkg']);
  assert.deepEqual(vfs.stat('/anki/exports/sub/out.apkg'), { type: 'file', size: 3, mtimeMs: 1000, ctimeMs: 1000 });
  expectErrno(() => vfs.readHostFile('/anki/nope'), ERRNO.NOENT);
  expectErrno(() => vfs.readHostFile('/anki/imports'), ERRNO.ISDIR);
  expectErrno(() => vfs.writeHostFile('/anki/imports', new Uint8Array(1)), ERRNO.ISDIR);
  vfs.removeHostFile('/anki/imports/x.apkg');
  assert.equal(vfs.exists('/anki/imports/x.apkg'), false);
  assert.deepEqual(changes[changes.length - 1], { type: 'delete', path: '/anki/imports/x.apkg' });
  expectErrno(() => vfs.removeHostFile('/anki/imports/x.apkg'), ERRNO.NOENT);
  expectErrno(() => vfs.removeHostFile('/anki/exports'), ERRNO.ISDIR);
  vfs.removeDirRecursive('/anki/exports');
  assert.equal(vfs.exists('/anki/exports/sub'), false);
  assert.ok(changes.some((c) => c.type === 'delete' && c.path === '/anki/exports/sub/out.apkg'));
  // Base directories always exist after removal of their parent? /anki/exports is gone now.
  vfs.ensureDir('/anki/exports');
});

test('fd lifecycle: open/create/truncate/append/seek/pread/pwrite/rename/unlink', () => {
  const changes: Array<{ type: string; path: string }> = [];
  const vfs = new Vfs({ onChange: (c) => changes.push(c) });
  vfs.ensureDir('/anki/profiles/p');
  const fd = vfs.openFd('/anki/profiles/p/collection.anki2', { read: true, write: true, create: true });
  assert.equal(vfs.writeFd(fd, enc.encode('hello')), 5);
  assert.equal(vfs.seekFd(fd, 0, 0), 0);
  assert.equal(dec.decode(vfs.readFd(fd, 100)), 'hello');
  assert.equal(vfs.readFd(fd, 100).length, 0);
  // seek past end and write: zero-filled gap
  assert.equal(vfs.seekFd(fd, 8, 0), 8);
  vfs.writeFd(fd, enc.encode('X'));
  assert.equal(dec.decode(vfs.readHostFile('/anki/profiles/p/collection.anki2')), 'hello\u0000\u0000\u0000X');
  // pwrite does not move the cursor
  const posBefore = vfs.tellFd(fd);
  vfs.pwriteFd(fd, enc.encode('Y'), 1);
  assert.equal(vfs.tellFd(fd), posBefore);
  assert.equal(dec.decode(vfs.preadFd(fd, 1, 1)), 'Y');
  // append mode
  vfs.setFdFlags(fd, 1);
  vfs.writeFd(fd, enc.encode('!'));
  assert.equal(dec.decode(vfs.readHostFile('/anki/profiles/p/collection.anki2')).endsWith('!'), true);
  vfs.fdsetSize(fd, 2);
  assert.equal(dec.decode(vfs.readHostFile('/anki/profiles/p/collection.anki2')), 'hY');
  vfs.closeFd(fd);
  expectErrno(() => vfs.closeFd(fd), ERRNO.BADF);
  expectErrno(() => vfs.openFd('/anki/missing', { read: true }), ERRNO.NOENT);
  const roFd = vfs.openFd('/anki/profiles/p/collection.anki2', { read: true });
  expectErrno(() => vfs.writeFd(roFd, new Uint8Array(1)), ERRNO.BADF);
  vfs.closeFd(roFd);
  void changes;
});

test('rename and unlink keep open fds usable and emit persistence events', () => {
  const changes: Array<{ type: string; path: string }> = [];
  const vfs = new Vfs({ onChange: (c) => changes.push(c) });
  vfs.ensureDir('/anki/profiles/q');
  vfs.writeHostFile('/anki/profiles/p/wal', enc.encode('wal'));
  changes.length = 0;
  const fd = vfs.openFd('/anki/profiles/p/wal', { read: true, write: true });
  vfs.rename('/anki/profiles/p/wal', '/anki/profiles/p/wal2');
  assert.equal(vfs.fdPath(fd), '/anki/profiles/p/wal2');
  assert.deepEqual(changes, [
    { type: 'delete', path: '/anki/profiles/p/wal' },
    { type: 'write', path: '/anki/profiles/p/wal2' },
  ]);
  // An unlinked file stays readable through an open fd but disappears from the tree.
  vfs.unlink('/anki/profiles/p/wal2');
  assert.equal(vfs.exists('/anki/profiles/p/wal2'), false);
  changes.length = 0;
  vfs.seekFd(fd, 0, 0);
  assert.equal(dec.decode(vfs.readFd(fd, 10)), 'wal');
  vfs.writeFd(fd, enc.encode('x'));
  assert.equal(changes.length, 0, 'writes to unlinked files are not persisted');
  vfs.closeFd(fd);
  // Renaming a directory moves the subtree and emits file events.
  vfs.ensureDir('/anki/profiles/p/collection.media');
  vfs.writeHostFile('/anki/profiles/p/collection.media/a.png', enc.encode('png'));
  changes.length = 0;
  vfs.rename('/anki/profiles/p/collection.media', '/anki/profiles/q/collection.media');
  assert.equal(vfs.exists('/anki/profiles/q/collection.media/a.png'), true);
  assert.equal(vfs.exists('/anki/profiles/p/collection.media/a.png'), false);
  assert.ok(changes.some((c) => c.type === 'write' && c.path === '/anki/profiles/q/collection.media/a.png'));
  expectErrno(() => vfs.rename('/anki/profiles/p', '/anki/profiles/q'), ERRNO.NOTEMPTY);
});

test('directory fd readdir lists dot entries and children', () => {
  const vfs = new Vfs();
  vfs.writeHostFile('/anki/imports/b.csv', new Uint8Array(1));
  vfs.writeHostFile('/anki/imports/a.apkg', new Uint8Array(2));
  vfs.ensureDir('/anki/imports/dir');
  const dirFd = vfs.openFd('/anki/imports', { read: true, directory: true });
  const names = vfs.readdirFd(dirFd, 0).map((e) => e.name + ':' + e.type);
  assert.deepEqual(names, ['.:dir', '..:dir', 'a.apkg:file', 'b.csv:file', 'dir:dir']);
  assert.deepEqual(vfs.readdirFd(dirFd, 2).map((e) => e.name), ['a.apkg', 'b.csv', 'dir']);
});

test('directory mtime bumps when children are written or removed (media sync change tracking)', () => {
  let clock = 1000;
  const vfs = new Vfs({ now: () => clock });
  const dir = '/anki/profiles/default/collection.media';
  vfs.ensureDir(dir);
  const dirMtime = () => vfs.stat(dir).mtimeMs;
  const m0 = dirMtime();
  clock = 2000;
  vfs.writeHostFile(`${dir}/_settings.json`, enc.encode('{}'));
  const m1 = dirMtime();
  assert.ok(m1 > m0, 'creating a child must bump the directory mtime');
  clock = 3000;
  vfs.writeHostFile(`${dir}/_settings.json`, enc.encode('{"a":1}'));
  const m2 = dirMtime();
  assert.ok(m2 > m1, 'updating a child must bump the directory mtime');
  clock = 4000;
  vfs.unlink(`${dir}/_settings.json`);
  const m3 = dirMtime();
  assert.ok(m3 > m2, 'removing a child must bump the directory mtime');
});
