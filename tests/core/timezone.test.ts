// Tests for the DST-aware POSIX TZ derivation (used as WASI TZ for wasi-libc localtime).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivePosixTimezone, describePosixTimezone, getUtcOffsetMinutes } from '../../src/runtime/timezone.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// --- Minimal POSIX TZ evaluator used to cross-check the generated strings ---
interface ParsedTz {
  stdWest: number;
  dstWest?: number;
  start?: string;
  end?: string;
}

function parsePosixTz(tz: string): ParsedTz {
  let i = 0;
  const readName = (): string => {
    if (tz[i] === '<') {
      const j = tz.indexOf('>', i);
      const name = tz.slice(i, j + 1);
      i = j + 1;
      return name;
    }
    const start = i;
    while (i < tz.length && /[A-Za-z]/.test(tz[i]!)) i++;
    return tz.slice(start, i);
  };
  const readOffset = (): number => {
    const m = /^([+-]?)(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?/.exec(tz.slice(i));
    if (!m) throw new Error('bad POSIX offset at ' + i + ' in ' + tz);
    i += m[0].length;
    let mins = Number(m[2]) * 60 + Number(m[3] ?? 0) + Math.round(Number(m[4] ?? 0) / 60);
    if (m[1] === '-') mins = -mins;
    return mins;
  };
  const stdName = readName();
  if (!stdName) throw new Error('missing std name in ' + tz);
  const stdWest = readOffset();
  const out: ParsedTz = { stdWest };
  if (i < tz.length) {
    const dstName = readName();
    if (!dstName) throw new Error('missing dst name in ' + tz);
    if (i < tz.length && tz[i] !== ',') out.dstWest = readOffset();
    else out.dstWest = stdWest - 60;
    if (tz[i] === ',') {
      const rest = tz.slice(i + 1);
      const comma = rest.indexOf(',');
      out.start = rest.slice(0, comma);
      out.end = rest.slice(comma + 1);
    }
  }
  return out;
}

function ruleUtcMs(year: number, rule: string, offsetEastMin: number): number {
  const m = /^M(\d+)\.(\d+)\.(\d+)(?:\/([+-]?\d+)(?::(\d{2})(?::(\d{2}))?)?)?$/.exec(rule);
  assert.ok(m, 'bad rule ' + rule);
  const month = Number(m[1]);
  const week = Number(m[2]);
  const weekday = Number(m[3]);
  const sign = m[4] && m[4].startsWith('-') ? -1 : 1;
  const hour = m[4] !== undefined ? Math.abs(Number(m[4])) : 2;
  const minute = m[5] !== undefined ? Number(m[5]) : 0;
  const second = m[6] !== undefined ? Number(m[6]) : 0;
  const timeSec = sign * (hour * 3600 + minute * 60 + second);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  let day = 1 + ((weekday - firstDow + 7) % 7) + (week - 1) * 7;
  if (week === 5) {
    // "week 5" means the last weekday of the month.
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    while (day > daysInMonth) day -= 7;
  }
  return Date.UTC(year, month - 1, day) + timeSec * 1000 - offsetEastMin * 60_000;
}

/** UTC offset (minutes east) produced by a POSIX TZ string at utcMs. */
function posixOffsetMinutes(tz: string, utcMs: number): number {
  const p = parsePosixTz(tz);
  if (p.dstWest === undefined || !p.start || !p.end) return -p.stdWest + 0;
  const stdEast = -p.stdWest;
  const dstEast = -p.dstWest;
  const approxYear = new Date(utcMs + stdEast * 60_000).getUTCFullYear();
  const transitions: Array<{ at: number; to: 'dst' | 'std' }> = [];
  for (const y of [approxYear - 1, approxYear, approxYear + 1]) {
    transitions.push({ at: ruleUtcMs(y, p.start, stdEast), to: 'dst' });
    transitions.push({ at: ruleUtcMs(y, p.end, dstEast), to: 'std' });
  }
  transitions.sort((a, b) => a.at - b.at);
  let active: 'dst' | 'std' = 'std';
  for (const tr of transitions) {
    if (tr.at <= utcMs) active = tr.to;
    else break;
  }
  return (active === 'dst' ? dstEast : stdEast) + 0; // normalize -0 to 0
}

const ZONES = [
  'America/New_York',
  'America/Los_Angeles',
  'America/Chicago',
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'Australia/Sydney',
  'Pacific/Auckland',
  'Asia/Beirut',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'America/Sao_Paulo',
  'UTC',
];

const YEAR = new Date('2026-06-15T12:00:00Z').getFullYear();

test('generated POSIX strings for common zones', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  const expected: Record<string, string> = {
    'America/New_York': 'EST5EDT4,M3.2.0/2,M11.1.0/2',
    'America/Los_Angeles': 'PST8PDT7,M3.2.0/2,M11.1.0/2',
    'Europe/Berlin': 'CET-1CEST-2,M3.5.0/2,M10.5.0/3',
    'Europe/London': 'GMT0BST-1,M3.5.0/1,M10.5.0/2',
    'Australia/Sydney': 'AEST-10AEDT-11,M10.1.0/2,M4.1.0/3',
    'Pacific/Auckland': 'NZST-12NZDT-13,M9.5.0/2,M4.1.0/3',
    'Asia/Shanghai': '<+08>-8',
    'Asia/Kolkata': '<+05:30>-5:30',
    'Asia/Tokyo': '<+09>-9',
    'America/Sao_Paulo': '<-03>3',
    'UTC': 'UTC0',
  };
  for (const [zone, posix] of Object.entries(expected)) {
    assert.equal(describePosixTimezone(ref, zone).posix, posix, zone);
    assert.equal(derivePosixTimezone(ref, zone), posix, zone);
  }
});

test('POSIX TZ rules match Intl UTC offsets across the whole year (incl. transition seconds)', () => {
  const start = Date.UTC(YEAR, 0, 1);
  const end = Date.UTC(YEAR + 1, 0, 1);
  for (const zone of ZONES) {
    const info = describePosixTimezone(new Date(start), zone);
    assert.equal(info.timeZone, zone);
    const stepMs = 6 * 3600_000;
    let prevMs = start;
    let prevOffset = getUtcOffsetMinutes(prevMs, zone);
    // Sanity: POSIX string evaluated by our own parser reproduces the same offsets.
    assert.equal(posixOffsetMinutes(info.posix, prevMs), prevOffset, zone + ' @start');
    for (let ms = start + stepMs; ms <= end; ms += stepMs) {
      const offset = getUtcOffsetMinutes(ms, zone);
      const posixOffset = posixOffsetMinutes(info.posix, ms);
      assert.equal(posixOffset, offset, zone + ' @' + new Date(ms).toISOString() + ' posix=' + info.posix);
      if (offset !== prevOffset) {
        // Locate the exact transition second (Intl) and check the POSIX boundary there.
        let lo = Math.floor(prevMs / 1000);
        let hi = Math.floor(ms / 1000);
        while (hi - lo > 1) {
          const mid = Math.floor((lo + hi) / 2);
          if (getUtcOffsetMinutes(mid * 1000, zone) === prevOffset) lo = mid;
          else hi = mid;
        }
        const t = hi * 1000;
        assert.equal(posixOffsetMinutes(info.posix, t - 1000), prevOffset, zone + ' 1s before ' + new Date(t).toISOString());
        assert.equal(posixOffsetMinutes(info.posix, t), offset, zone + ' at ' + new Date(t).toISOString());
        assert.equal(posixOffsetMinutes(info.posix, t + 1000), offset, zone + ' 1s after ' + new Date(t).toISOString());
      }
      prevMs = ms;
      prevOffset = offset;
    }
  }
});

test('America/New_York current-date offset is correct (EST in December, EDT in July)', () => {
  const posix = derivePosixTimezone(new Date('2026-06-15T12:00:00Z'), 'America/New_York');
  const jan = Date.UTC(YEAR, 0, 15, 12);
  const jul = Date.UTC(YEAR, 6, 15, 12);
  assert.equal(posixOffsetMinutes(posix, jan), -300);
  assert.equal(posixOffsetMinutes(posix, jul), -240);
  assert.equal(posixOffsetMinutes(posix, jan), getUtcOffsetMinutes(jan, 'America/New_York'));
  assert.equal(posixOffsetMinutes(posix, jul), getUtcOffsetMinutes(jul, 'America/New_York'));
  // Whatever "now" is, the POSIX rule agrees with Intl for the current instant.
  const now = Date.now();
  assert.equal(posixOffsetMinutes(posix, now), getUtcOffsetMinutes(now, 'America/New_York'));
});

test('host TZ env drives derivePosixTimezone() (TZ=America/New_York)', () => {
  const script = "import { describePosixTimezone } from './src/runtime/timezone.ts'; console.log(JSON.stringify(describePosixTimezone(new Date('2026-07-01T12:00:00Z'))));";
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root,
    env: { ...process.env, TZ: 'America/New_York' },
    encoding: 'utf8',
  });
  const info = JSON.parse(out.trim()) as { timeZone: string; posix: string; hasDst: boolean };
  assert.equal(info.timeZone, 'America/New_York');
  assert.equal(info.posix, 'EST5EDT4,M3.2.0/2,M11.1.0/2');
  assert.equal(info.hasDst, true);
});

test('invalid/unknown timezone falls back to the host fixed offset', () => {
  const date = new Date('2026-06-15T12:00:00Z');
  const info = describePosixTimezone(date, 'Not/A_Real_Zone');
  assert.equal(info.timeZone, null);
  assert.equal(info.hasDst, false);
  const expected = -date.getTimezoneOffset();
  assert.equal(info.standardOffsetMin, expected);
  if (expected === 0) assert.equal(info.posix, 'UTC0');
  else assert.equal(posixOffsetMinutes(info.posix, date.getTime()), expected);
});
