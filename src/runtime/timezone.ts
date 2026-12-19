// POSIX TZ string derivation for wasi-libc's localtime (which has no IANA tzdata).
// Uses Intl to inspect the host timezone and emits a POSIX TZ value with DST rules
// for the current year, e.g. 'EST5EDT4,M3.2.0/2,M11.1.0/2' for America/New_York or
// '<+08>-8' for Asia/Shanghai. Falls back to a fixed offset when Intl lacks the zone.

const MINUTE_MS = 60_000;

export interface PosixTimezoneResult {
  /** IANA zone name from Intl, or null when only the host offset is known. */
  timeZone: string | null;
  /** POSIX TZ string suitable for the WASI TZ environment variable. */
  posix: string;
  standardOffsetMin: number;
  daylightOffsetMin: number;
  hasDst: boolean;
  /** DST start/end rules in POSIX M-format (e.g. M3.2.0/2), when DST applies. */
  startRule?: string;
  endRule?: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** UTC offset (minutes east of UTC) of `timeZone` at the given instant. */
export function getUtcOffsetMinutes(utcMs: number, timeZone: string): number {
  const parts = zoneFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    switch (part.type) {
      case 'year': year = Number(part.value); break;
      case 'month': month = Number(part.value); break;
      case 'day': day = Number(part.value); break;
      case 'hour': hour = Number(part.value); break;
      case 'minute': minute = Number(part.value); break;
      case 'second': second = Number(part.value); break;
      default: break;
    }
  }
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const instantSec = Math.floor(utcMs / 1000) * 1000;
  return Math.round((asUtc - instantSec) / MINUTE_MS);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function posixAngleName(offsetMin: number): string {
  const sign = offsetMin > 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  return '<' + sign + pad2(hh) + (mm ? ':' + pad2(mm) : '') + '>';
}

/** POSIX offset field: positive west of UTC, i.e. the opposite sign of the UTC offset. */
function posixOffsetField(offsetMin: number): string {
  const west = -offsetMin;
  if (west === 0) return '0';
  const sign = west > 0 ? '' : '-';
  const abs = Math.abs(west);
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  return sign + hh + (mm ? ':' + pad2(mm) : '');
}

function fixedPosix(offsetMin: number): string {
  if (offsetMin === 0) return 'UTC0';
  return posixAngleName(offsetMin) + posixOffsetField(offsetMin);
}

function sanitizeAbbreviation(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // POSIX names must be at least 3 characters; prefer plain ASCII letters.
  if (/^[A-Za-z]{3,10}$/.test(trimmed)) return trimmed;
  return null;
}

// English locales whose short timezone names are actual abbreviations (CET, BST,
// AEDT, NZST, ...) rather than numeric 'GMT+2' fallbacks.
const ABBREV_LOCALES = ['en-US', 'en-GB', 'en-AU', 'en-NZ', 'en-CA', 'en-IE'];

function zoneAbbreviation(utcMs: number, timeZone: string): string | null {
  for (const locale of ABBREV_LOCALES) {
    try {
      const parts = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' }).formatToParts(new Date(utcMs));
      const found = parts.find((p) => p.type === 'timeZoneName');
      const name = sanitizeAbbreviation(found ? found.value : undefined);
      if (name) return name;
    } catch {
      // Try the next locale.
    }
  }
  return null;
}

interface Transition {
  /** UTC instant (ms) at which the offset changes. */
  atMs: number;
  fromOffsetMin: number;
  toOffsetMin: number;
  kind: 'start' | 'end';
}

function transitionTimeRule(atMs: number, preOffsetMin: number): string {
  // Local wall-clock time just before the transition.
  const local = new Date(atMs + preOffsetMin * MINUTE_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth(); // 0-based
  const day = local.getUTCDate();
  const hour = local.getUTCHours();
  const minute = local.getUTCMinutes();
  const second = local.getUTCSeconds();
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // POSIX week 5 means "the last weekday of the month".
  const week = day + 7 > daysInMonth ? 5 : Math.floor((day - 1) / 7) + 1;
  let time: string;
  if (minute === 0 && second === 0) time = String(hour);
  else if (second === 0) time = hour + ':' + pad2(minute);
  else time = hour + ':' + pad2(minute) + ':' + pad2(second);
  return 'M' + (month + 1) + '.' + week + '.' + weekday + '/' + time;
}

function findTransitions(timeZone: string, year: number): Transition[] {
  const from = Date.UTC(year - 1, 11, 15);
  const to = Date.UTC(year + 1, 0, 15);
  const stepMs = 12 * 60 * MINUTE_MS; // 12-hour coarse scan
  const transitions: Transition[] = [];
  let prevMs = from;
  let prevOffset = getUtcOffsetMinutes(prevMs, timeZone);
  for (let ms = from + stepMs; ms <= to; ms += stepMs) {
    const offset = getUtcOffsetMinutes(ms, timeZone);
    if (offset !== prevOffset) {
      // Binary search (to the second) for the first instant with the new offset.
      let lo = Math.floor(prevMs / 1000);
      let hi = Math.floor(ms / 1000);
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (getUtcOffsetMinutes(mid * 1000, timeZone) === prevOffset) lo = mid;
        else hi = mid;
      }
      const atMs = hi * 1000;
      transitions.push({
        atMs,
        fromOffsetMin: prevOffset,
        toOffsetMin: offset,
        kind: offset > prevOffset ? 'start' : 'end',
      });
    }
    prevMs = ms;
    prevOffset = offset;
  }
  return transitions;
}

function resolveTimeZone(explicit?: string): string | null {
  if (explicit) {
    try {
      getUtcOffsetMinutes(0, explicit);
      return explicit;
    } catch {
      return null;
    }
  }
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) {
      getUtcOffsetMinutes(0, zone);
      return zone;
    }
  } catch {
    // Intl unavailable or zone unsupported.
  }
  return null;
}

function fixedFallback(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  if (!Number.isFinite(offsetMinutes)) return 'UTC0';
  return fixedPosix(offsetMinutes);
}

/** Describes the POSIX TZ derivation for the given date / IANA timezone. */
export function describePosixTimezone(date: Date = new Date(), timeZone?: string): PosixTimezoneResult {
  const zone = resolveTimeZone(timeZone);
  if (!zone) {
    const offset = -date.getTimezoneOffset();
    return { timeZone: null, posix: fixedFallback(date), standardOffsetMin: offset, daylightOffsetMin: offset, hasDst: false };
  }
  const year = date.getFullYear();
  const transitions = findTransitions(zone, year);
  if (transitions.length === 0) {
    // No DST observed around this year: derive a fixed offset from the zone itself.
    const offset = getUtcOffsetMinutes(date.getTime(), zone);
    return { timeZone: zone, posix: fixedPosix(offset), standardOffsetMin: offset, daylightOffsetMin: offset, hasDst: false };
  }
  // Determine standard vs daylight offsets from the transitions (handles both hemispheres).
  let standardOffset = transitions[0]!.fromOffsetMin;
  let daylightOffset = transitions[0]!.fromOffsetMin;
  const starts = transitions.filter((t) => t.kind === 'start');
  const ends = transitions.filter((t) => t.kind === 'end');
  if (starts.length > 0) standardOffset = starts[0]!.fromOffsetMin;
  else if (ends.length > 0) standardOffset = ends[0]!.toOffsetMin;
  if (starts.length > 0) daylightOffset = starts[0]!.toOffsetMin;
  else if (ends.length > 0) daylightOffset = ends[0]!.fromOffsetMin;
  const start = starts[0] ?? null;
  const end = ends[0] ?? null;
  if (!start || !end || standardOffset === daylightOffset) {
    const offset = getUtcOffsetMinutes(date.getTime(), zone);
    return { timeZone: zone, posix: fixedPosix(offset), standardOffsetMin: offset, daylightOffsetMin: offset, hasDst: false };
  }
  let stdName = zoneAbbreviation(start.atMs - 3600_000, zone) ?? null;
  let dstName = zoneAbbreviation(start.atMs + 3600_000, zone) ?? null;
  if (!stdName) stdName = 'STD';
  if (!dstName) dstName = 'DST';
  const startRule = transitionTimeRule(start.atMs, standardOffset);
  const endRule = transitionTimeRule(end.atMs, daylightOffset);
  const posix = stdName + posixOffsetField(standardOffset) + dstName + posixOffsetField(daylightOffset) + ',' + startRule + ',' + endRule;
  return {
    timeZone: zone,
    posix,
    standardOffsetMin: standardOffset,
    daylightOffsetMin: daylightOffset,
    hasDst: true,
    startRule,
    endRule,
  };
}

/**
 * POSIX TZ string for the current (or given) date, with DST rules when the host
 * timezone observes DST. Pass `timeZone` (IANA name) to describe a specific zone.
 */
export function derivePosixTimezone(date: Date = new Date(), timeZone?: string): string {
  return describePosixTimezone(date, timeZone).posix;
}
