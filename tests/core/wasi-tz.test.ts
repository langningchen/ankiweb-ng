// Verifies the DST-aware POSIX TZ strings against real wasi-libc localtime
// (compiled test fixture tests/core/fixtures/tz_probe.wasm, run on our WASI runtime).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vfs } from '../../src/runtime/vfs.ts';
import { Wasi, ProcExit } from '../../src/runtime/wasi.ts';
import { derivePosixTimezone } from '../../src/runtime/timezone.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixturePath = path.join(root, 'tests', 'core', 'fixtures', 'tz_probe.wasm');
const fixtureAvailable = fs.existsSync(fixturePath);

interface ProbeRow {
  stamp: number;
  local: string;
  isdst: number;
  gmtoff: number;
  zone: string;
}

function runProbe(tz: string): ProbeRow[] {
  const vfs = new Vfs();
  const wasi = new Wasi(vfs, { args: ['tz_probe'], env: { TZ: tz } });
  const module = new WebAssembly.Module(fs.readFileSync(fixturePath));
  // The C probe only imports WASI functions implemented by our runtime.
  const instance = new WebAssembly.Instance(module, {
    wasi_snapshot_preview1: wasi.getImports() as unknown as WebAssembly.Imports,
  });
  wasi.attachMemory(instance.exports.memory as WebAssembly.Memory);
  try {
    (instance.exports._start as () => void)();
  } catch (err) {
    if (!(err instanceof ProcExit) || err.code !== 0) throw err;
  }
  const lines = vfs.stdout.split('\n').filter((l) => l.length > 0);
  return lines.map((line) => {
    const [stamp, local, isdst, gmtoff, zone] = line.split('|');
    return { stamp: Number(stamp), local: local ?? '', isdst: Number(isdst), gmtoff: Number(gmtoff), zone: zone ?? '' };
  });
}

function row(rows: ProbeRow[], stamp: number): ProbeRow {
  const found = rows.find((r) => r.stamp === stamp);
  assert.ok(found, 'missing probe row for ' + stamp + ' in ' + JSON.stringify(rows));
  return found;
}

test('wasi-libc localtime uses the New York DST POSIX TZ (EST/EDT + spring/fall transitions)', (t) => {
  if (!fixtureAvailable) return t.skip('tests/core/fixtures/tz_probe.wasm missing');
  const tz = derivePosixTimezone(new Date('2026-06-15T12:00:00Z'), 'America/New_York');
  assert.equal(tz, 'EST5EDT4,M3.2.0/2,M11.1.0/2');
  const rows = runProbe(tz);
  // 2026-01-15T17:00:00Z -> 12:00 EST (UTC-5)
  assert.deepEqual(row(rows, 1768496400), { stamp: 1768496400, local: '2026-01-15 12:00:00', isdst: 0, gmtoff: -18000, zone: 'EST' });
  // 2026-07-01T13:00:00Z -> 09:00 EDT (UTC-4)
  assert.deepEqual(row(rows, 1782910800), { stamp: 1782910800, local: '2026-07-01 09:00:00', isdst: 1, gmtoff: -14400, zone: 'EDT' });
  // Spring-forward at 2026-03-08T07:00:00Z: 06:30Z is EST, 07:30Z is EDT.
  assert.deepEqual(row(rows, 1772951400), { stamp: 1772951400, local: '2026-03-08 01:30:00', isdst: 0, gmtoff: -18000, zone: 'EST' });
  assert.deepEqual(row(rows, 1772955000), { stamp: 1772955000, local: '2026-03-08 03:30:00', isdst: 1, gmtoff: -14400, zone: 'EDT' });
  // Fall-back at 2026-11-01T06:00:00Z: 05:30Z is EDT, 06:30Z is EST (both 01:30 local).
  assert.deepEqual(row(rows, 1793511000), { stamp: 1793511000, local: '2026-11-01 01:30:00', isdst: 1, gmtoff: -14400, zone: 'EDT' });
  assert.deepEqual(row(rows, 1793514600), { stamp: 1793514600, local: '2026-11-01 01:30:00', isdst: 0, gmtoff: -18000, zone: 'EST' });
});

test('wasi-libc localtime uses the Berlin DST POSIX TZ (fall-back transition)', (t) => {
  if (!fixtureAvailable) return t.skip('tests/core/fixtures/tz_probe.wasm missing');
  const tz = derivePosixTimezone(new Date('2026-06-15T12:00:00Z'), 'Europe/Berlin');
  assert.equal(tz, 'CET-1CEST-2,M3.5.0/2,M10.5.0/3');
  const rows = runProbe(tz);
  // EU fall-back at 2025-10-26T01:00:00Z: 00:30Z is 02:30 CEST, 02:30Z is 03:30 CET.
  assert.deepEqual(row(rows, 1761438600), { stamp: 1761438600, local: '2025-10-26 02:30:00', isdst: 1, gmtoff: 7200, zone: 'CEST' });
  assert.deepEqual(row(rows, 1761445800), { stamp: 1761445800, local: '2025-10-26 03:30:00', isdst: 0, gmtoff: 3600, zone: 'CET' });
  // Summer/winter sanity: 2026-07-01T13:00Z -> 15:00 CEST, 2026-01-15T17:00Z -> 18:00 CET.
  assert.deepEqual(row(rows, 1782910800), { stamp: 1782910800, local: '2026-07-01 15:00:00', isdst: 1, gmtoff: 7200, zone: 'CEST' });
  assert.deepEqual(row(rows, 1768496400), { stamp: 1768496400, local: '2026-01-15 18:00:00', isdst: 0, gmtoff: 3600, zone: 'CET' });
});

test('wasi-libc localtime handles fixed-offset POSIX TZ strings', (t) => {
  if (!fixtureAvailable) return t.skip('tests/core/fixtures/tz_probe.wasm missing');
  const shanghai = runProbe(derivePosixTimezone(new Date(), 'Asia/Shanghai'));
  // 2026-01-15T17:00:00Z -> 2026-01-16 01:00 CST (UTC+8)
  // wasi-libc exposes the angle-bracket name without brackets as tm_zone.
  assert.deepEqual(row(shanghai, 1768496400), { stamp: 1768496400, local: '2026-01-16 01:00:00', isdst: 0, gmtoff: 28800, zone: '+08' });
  assert.deepEqual(row(shanghai, 1782910800), { stamp: 1782910800, local: '2026-07-01 21:00:00', isdst: 0, gmtoff: 28800, zone: '+08' });
  const utc = runProbe('UTC0');
  assert.deepEqual(row(utc, 1768496400), { stamp: 1768496400, local: '2026-01-15 17:00:00', isdst: 0, gmtoff: 0, zone: 'UTC' });
});
