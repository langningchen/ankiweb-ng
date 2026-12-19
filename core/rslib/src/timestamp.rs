// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

use std::time;

use chrono::prelude::*;

use crate::define_newtype;
use crate::prelude::*;

define_newtype!(TimestampSecs, i64);
define_newtype!(TimestampMillis, i64);

/// Minimal POSIX `TZ` parser for wasm32-wasip1.
///
/// chrono's `Local` uses a fixed UTC fallback on wasm, and the wasi-libc linked
/// into Rust's wasm32-wasip1 sysroot also ignores `TZ` (its `localtime_r`
/// always returns UTC). The browser WASI runtime passes a POSIX TZ string
/// (e.g. `EST5EDT4,M3.2.0/2,M11.1.0/2` or `<+08>-8`) generated from `Intl`, so
/// parse it ourselves to compute the UTC offset (including DST transitions).
#[cfg(target_arch = "wasm32")]
mod wasi_posix_tz {
    use chrono::Datelike;
    use chrono::Duration;
    use chrono::FixedOffset;
    use chrono::NaiveDate;
    use chrono::TimeZone;

    #[derive(Clone, Debug)]
    enum RuleDate {
        MonthWeekDay { month: u32, week: u32, weekday: u32 },
        Julian { day: u32, leap_counted: bool },
    }

    #[derive(Clone, Debug)]
    struct Rule {
        date: RuleDate,
        time_secs: i64,
    }

    #[derive(Clone, Debug)]
    pub(crate) struct PosixTz {
        std_offset: i32,
        dst_offset: Option<i32>,
        start: Option<Rule>,
        end: Option<Rule>,
    }

    fn is_leap_year(year: i32) -> bool {
        (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
    }

    fn days_in_month(year: i32, month: u32) -> Option<u32> {
        Some(match month {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            2 => {
                if is_leap_year(year) {
                    29
                } else {
                    28
                }
            }
            _ => return None,
        })
    }

    impl Rule {
        /// UTC timestamp of this transition in `year`. `offset_east` is the
        /// UTC offset of the wall clock used by the rule (standard time for
        /// the DST start rule, daylight time for the DST end rule).
        fn utc_secs(&self, year: i32, offset_east: i32) -> Option<i64> {
            let date = match self.date {
                RuleDate::MonthWeekDay {
                    month,
                    week,
                    weekday,
                } => {
                    let first = NaiveDate::from_ymd_opt(year, month, 1)?;
                    let dim = days_in_month(year, month)? as i64;
                    let first_wd = first.weekday().num_days_from_sunday() as i64;
                    let mut day = 1 + (weekday as i64 - first_wd).rem_euclid(7)
                        + (week as i64 - 1) * 7;
                    if week >= 5 && day > dim {
                        day -= 7;
                    }
                    if day < 1 || day > dim {
                        return None;
                    }
                    NaiveDate::from_ymd_opt(year, month, day as u32)?
                }
                RuleDate::Julian {
                    day,
                    leap_counted,
                } => {
                    let mut days = day as i64;
                    if !leap_counted {
                        // Jn: 1..=365, Feb 29 is never counted.
                        days -= 1;
                        if is_leap_year(year) && day >= 60 {
                            days += 1;
                        }
                    }
                    let base = NaiveDate::from_ymd_opt(year, 1, 1)?;
                    base.checked_add_signed(Duration::days(days))?
                }
            };
            let local_secs = date.and_hms_opt(0, 0, 0)?.and_utc().timestamp() + self.time_secs;
            Some(local_secs - offset_east as i64)
        }
    }

    impl PosixTz {
        pub(crate) fn parse(spec: &str) -> Option<Self> {
            let mut parser = Parser {
                bytes: spec.as_bytes(),
                pos: 0,
            };
            parser.skip_ws();
            parser.parse_name()?;
            let std_west = parser.parse_offset_secs()?;
            let std_offset = i32::try_from(-std_west).ok()?;
            let mut tz = PosixTz {
                std_offset,
                dst_offset: None,
                start: None,
                end: None,
            };
            if parser.at_end() {
                return Some(tz);
            }
            if parser.peek() == Some(b',') {
                // No DST name/offset; remaining rules without a DST zone are
                // treated as a fixed standard-time zone.
                return Some(tz);
            }
            parser.parse_name()?;
            let dst_west = match parser.peek() {
                Some(b'+') | Some(b'-') | Some(b'0'..=b'9') => parser.parse_offset_secs()?,
                _ => std_west - 3600,
            };
            tz.dst_offset = Some(i32::try_from(-dst_west).ok()?);
            if parser.peek() == Some(b',') {
                parser.pos += 1;
                let start = parser.parse_rule()?;
                if parser.peek() != Some(b',') {
                    return None;
                }
                parser.pos += 1;
                let end = parser.parse_rule()?;
                parser.skip_ws();
                if !parser.at_end() {
                    return None;
                }
                tz.start = Some(start);
                tz.end = Some(end);
            } else if !parser.at_end() {
                return None;
            }
            Some(tz)
        }

        pub(crate) fn offset_for_utc_secs(&self, utc_secs: i64) -> FixedOffset {
            let utc_zero = FixedOffset::east_opt(0).unwrap();
            let std_offset = FixedOffset::east_opt(self.std_offset).unwrap_or(utc_zero);
            let (Some(dst_east), Some(start), Some(end)) =
                (self.dst_offset, self.start.as_ref(), self.end.as_ref())
            else {
                return std_offset;
            };
            let Some(dst_offset) = FixedOffset::east_opt(dst_east) else {
                return std_offset;
            };
            let Some(local_std) = std_offset.timestamp_opt(utc_secs, 0).single() else {
                return std_offset;
            };
            let year = local_std.year();
            let (Some(start_utc), Some(end_utc)) = (
                start.utc_secs(year, self.std_offset),
                end.utc_secs(year, dst_east),
            ) else {
                return std_offset;
            };
            let in_dst = if start_utc < end_utc {
                utc_secs >= start_utc && utc_secs < end_utc
            } else {
                // Southern hemisphere: DST spans the new year boundary.
                utc_secs >= start_utc || utc_secs < end_utc
            };
            if in_dst {
                dst_offset
            } else {
                std_offset
            }
        }
    }

    struct Parser<'a> {
        bytes: &'a [u8],
        pos: usize,
    }

    impl Parser<'_> {
        fn peek(&self) -> Option<u8> {
            self.bytes.get(self.pos).copied()
        }

        fn at_end(&self) -> bool {
            self.pos >= self.bytes.len()
        }

        fn skip_ws(&mut self) {
            while matches!(self.peek(), Some(b' ') | Some(b'\t')) {
                self.pos += 1;
            }
        }

        fn parse_name(&mut self) -> Option<()> {
            match self.peek()? {
                b'<' => {
                    self.pos += 1;
                    let start = self.pos;
                    while let Some(c) = self.peek() {
                        self.pos += 1;
                        if c == b'>' {
                            if self.pos - 1 == start {
                                return None;
                            }
                            return Some(());
                        }
                    }
                    None
                }
                c if c.is_ascii_alphabetic() => {
                    while matches!(self.peek(), Some(c) if c.is_ascii_alphabetic()) {
                        self.pos += 1;
                    }
                    Some(())
                }
                _ => None,
            }
        }

        fn parse_uint(&mut self, min_digits: usize, max_digits: usize) -> Option<i64> {
            let start = self.pos;
            let mut value: i64 = 0;
            while let Some(c) = self.peek() {
                if !c.is_ascii_digit() {
                    break;
                }
                value = value.checked_mul(10)?.checked_add((c - b'0') as i64)?;
                self.pos += 1;
                if self.pos - start >= max_digits {
                    break;
                }
            }
            if self.pos - start < min_digits {
                return None;
            }
            Some(value)
        }

        fn parse_hms(&mut self, max_hours_digits: usize) -> Option<i64> {
            let sign = match self.peek() {
                Some(b'+') => {
                    self.pos += 1;
                    1
                }
                Some(b'-') => {
                    self.pos += 1;
                    -1
                }
                _ => 1,
            };
            let hours = self.parse_uint(1, max_hours_digits)?;
            let mut secs = hours * 3600;
            if self.peek() == Some(b':') {
                self.pos += 1;
                let minutes = self.parse_uint(1, 2)?;
                if minutes > 59 {
                    return None;
                }
                secs += minutes * 60;
                if self.peek() == Some(b':') {
                    self.pos += 1;
                    let seconds = self.parse_uint(1, 2)?;
                    if seconds > 59 {
                        return None;
                    }
                    secs += seconds;
                }
            }
            Some(sign * secs)
        }

        fn parse_offset_secs(&mut self) -> Option<i64> {
            self.parse_hms(3)
        }

        fn parse_rule(&mut self) -> Option<Rule> {
            let date = match self.peek()? {
                b'M' => {
                    self.pos += 1;
                    let month = self.parse_uint(1, 2)? as u32;
                    if self.peek() != Some(b'.') {
                        return None;
                    }
                    self.pos += 1;
                    let week = self.parse_uint(1, 1)? as u32;
                    if self.peek() != Some(b'.') {
                        return None;
                    }
                    self.pos += 1;
                    let weekday = self.parse_uint(1, 1)? as u32;
                    if !(1..=12).contains(&month) || !(1..=5).contains(&week) || weekday > 6 {
                        return None;
                    }
                    RuleDate::MonthWeekDay {
                        month,
                        week,
                        weekday,
                    }
                }
                b'J' => {
                    self.pos += 1;
                    let day = self.parse_uint(1, 3)? as u32;
                    if !(1..=365).contains(&day) {
                        return None;
                    }
                    RuleDate::Julian {
                        day,
                        leap_counted: false,
                    }
                }
                c if c.is_ascii_digit() => {
                    let day = self.parse_uint(1, 3)? as u32;
                    if day > 365 {
                        return None;
                    }
                    RuleDate::Julian {
                        day,
                        leap_counted: true,
                    }
                }
                _ => return None,
            };
            let time_secs = if self.peek() == Some(b'/') {
                self.pos += 1;
                self.parse_hms(3)?
            } else {
                2 * 3600
            };
            Some(Rule { date, time_secs })
        }
    }
}

impl TimestampSecs {
    pub fn now() -> Self {
        Self(elapsed().as_secs() as i64)
    }

    pub fn zero() -> Self {
        Self(0)
    }

    pub fn elapsed_secs_since(self, other: TimestampSecs) -> i64 {
        self.0 - other.0
    }

    pub fn elapsed_secs(self) -> u64 {
        (Self::now().0 - self.0).max(0) as u64
    }

    pub fn elapsed_days_since(self, other: TimestampSecs) -> u64 {
        (self.0 - other.0).max(0) as u64 / 86_400
    }

    pub fn as_millis(self) -> TimestampMillis {
        TimestampMillis(self.0 * 1000)
    }

    #[cfg(target_arch = "wasm32")]
    fn wasi_local_offset(self) -> Option<FixedOffset> {
        let spec = std::env::var("TZ").ok()?;
        let tz = wasi_posix_tz::PosixTz::parse(&spec)?;
        Some(tz.offset_for_utc_secs(self.0))
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn local_datetime(self) -> Result<DateTime<Local>> {
        Local
            .timestamp_opt(self.0, 0)
            .latest()
            .or_invalid("invalid timestamp")
    }

    #[cfg(target_arch = "wasm32")]
    pub(crate) fn local_datetime(self) -> Result<DateTime<FixedOffset>> {
        let offset = self
            .wasi_local_offset()
            .unwrap_or_else(|| FixedOffset::east_opt(0).unwrap());
        self.datetime(offset)
    }

    /// YYYY-mm-dd
    pub(crate) fn date_string(self) -> String {
        self.local_datetime()
            .map(|dt| dt.format("%Y-%m-%d").to_string())
            .unwrap_or_else(|_err| "invalid date".to_string())
    }

    /// HH-MM
    pub(crate) fn time_string(self) -> String {
        self.local_datetime()
            .map(|dt| dt.format("%H:%M").to_string())
            .unwrap_or_else(|_err| "invalid date".to_string())
    }

    pub(crate) fn date_and_time_string(self) -> String {
        format!("{} @ {}", self.date_string(), self.time_string())
    }

    pub fn local_utc_offset(self) -> Result<FixedOffset> {
        #[cfg(not(target_arch = "wasm32"))]
        {
            Ok(*self.local_datetime()?.offset())
        }
        #[cfg(target_arch = "wasm32")]
        {
            Ok(self
                .wasi_local_offset()
                .unwrap_or_else(|| FixedOffset::east_opt(0).unwrap()))
        }
    }

    pub fn datetime(self, utc_offset: FixedOffset) -> Result<DateTime<FixedOffset>> {
        utc_offset
            .timestamp_opt(self.0, 0)
            .latest()
            .or_invalid("invalid timestamp")
    }

    pub fn adding_secs(self, secs: i64) -> Self {
        TimestampSecs(self.0 + secs)
    }
}

impl TimestampMillis {
    pub fn now() -> Self {
        Self(elapsed().as_millis() as i64)
    }

    pub fn zero() -> Self {
        Self(0)
    }

    pub fn as_secs(self) -> TimestampSecs {
        TimestampSecs(self.0 / 1000)
    }

    pub fn adding_secs(self, secs: i64) -> Self {
        Self(self.0 + secs * 1000)
    }

    pub fn elapsed_millis(self) -> u64 {
        (Self::now().0 - self.0).max(0) as u64
    }
}

fn elapsed() -> time::Duration {
    if *crate::PYTHON_UNIT_TESTS {
        // shift clock around rollover time to accommodate Python tests that make bad
        // assumptions. we should update the tests in the future and remove this
        // hack.
        let mut elap = time::SystemTime::now()
            .duration_since(time::SystemTime::UNIX_EPOCH)
            .unwrap();
        let now = Local::now();
        if now.hour() >= 2 && now.hour() < 4 {
            elap -= time::Duration::from_secs(60 * 60 * 2);
        }
        elap
    } else {
        time::SystemTime::now()
            .duration_since(time::SystemTime::UNIX_EPOCH)
            .unwrap()
    }
}
