#include <stdio.h>
#include <time.h>
#include <stdint.h>

int main(void) {
  // Fixed UTC instants: winter/summer plus both sides of US spring/fall and EU fall transitions.
  static const int64_t stamps[] = {
    1768496400, /* 2026-01-15T17:00:00Z */
    1782910800, /* 2026-07-01T13:00:00Z */
    1772951400, /* 2026-03-08T06:30:00Z (US spring-forward at 07:00Z) */
    1772955000, /* 2026-03-08T07:30:00Z */
    1793511000, /* 2026-11-01T05:30:00Z (US fall-back at 06:00Z) */
    1793514600, /* 2026-11-01T06:30:00Z */
    1761438600, /* 2025-10-26T00:30:00Z (EU fall-back at 01:00Z) */
    1761445800, /* 2025-10-26T02:30:00Z */
  };
  for (unsigned i = 0; i < sizeof(stamps) / sizeof(stamps[0]); i++) {
    time_t t = (time_t)stamps[i];
    struct tm tm;
    if (!localtime_r(&t, &tm)) {
      printf("ERR %lld\n", (long long)t);
      continue;
    }
    char buf[32];
    strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M:%S", &tm);
    printf("%lld|%s|%d|%ld|%s\n", (long long)t, buf, tm.tm_isdst, (long)tm.tm_gmtoff, tm.tm_zone ? tm.tm_zone : "-");
  }
  return 0;
}
