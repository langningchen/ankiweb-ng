# Stats screen — Implementation notes (26.11 aligned · full viewport)

> For the detailed upstream comparison, pixel measurements, differences, and unfixed items see `docs/audit/stats.md`; this file is the implementation overview and maintenance notes.

## 1. Structure

- Entry: `src/shell/windows/StatsWindow.tsx` (standalone popup `?popup=1` / in-page fallback `/stats`) → `StatsPanel`.
- Full-page `ScreenLayer`: in a standalone browser window (`window.open` + `?popup=1`) stats fills `100vw×100vh` with no back bar; the in-page fallback/direct link uses a 34px back bar + the frame filling the remaining viewport. `window-stats` is `.screen-frame`, with a single child `.stats-panel`.
- `src/features/stats/`:
  - `StatsPanel.tsx`: top bar RangeBox (deck/collection/search, last year/all, load `◐`) + scrollable chart grid + footer (deck button + menu, Save PDF, Close).
  - `official.ts`: upstream constants and math (600×250 bounds, d3 ticks/nice/bin, d3 `interpolateRgbBasis` + ColorBrewer color scale, percentage quantiles, card-count color table).
  - `transforms.ts`: data transforms for 13 charts (bins/colors/tooltip HTML/table rows/click queries/calendar day mapping/retention).
  - `charts.tsx`: `HistogramChart`, `StackedBarChart`, `HoursChart`, `GroupedBarChart`, `TooltipPortal` (tick font sizes controlled by CSS container queries).
  - `GraphCard.tsx`: card shell (TitledContainer counterpart), InputBox, TableData, `RangeRadios`; with `onHelpClick` the help badge is a `<button>`.
  - `cards/*.tsx`: Today / FutureDue / Reviews / HistogramCards (Intervals, Stability, Ease, Difficulty, Retrievability, Added) / CardCounts / ActivityCards (TrueRetention, Calendar, Hours, Buttons).
  - `format.ts` / `data.ts` / `types.ts` / `theme.ts` / `stats.css`.
  - Removed: the old feature-local `StatsWindow.tsx` wrapper, `punctuation.ts`.

## 2. Data sources and chart list

- Data: `StatsService.Graphs { search, days }` (`days=0` = all); preferences `Get/SetGraphPreferences` (`calendarFirstDayOfWeek`, `cardCountsSeparateInactive`, `browserLinksSupported`, `futureDueShowBacklog`; core defaults: backlog true, separate inactive counts true); decks `DecksService.DeckTree/GetCurrentDeck/SetCurrentDeck`.
- Top-bar range: `Last year (365)` / `All (0)` (the upstream RangeBox only has these two); in-chart ranges: Future Due/Added always 1 month / 3 months / 1 year / all time; Reviews/Hours/Buttons use their own defaults and stay linked to the page's revlogRange (Year↔All); Intervals/Stability 1 month / 50% / 95% (default) / all time; Difficulty/Retrievability 50% / 95% / 100% / all time (default all time); Ease has no controls; Reviews defaults to 1 month; Hours/Buttons default to 1 year.
- Chart order matches the upstream `+page.svelte` list: Today, Future Due, Calendar, Reviews, Card Counts, Review Intervals, Stability (FSRS)/Ease (SM-2), Difficulty (FSRS), Retrievability (FSRS), True Retention, Hourly Breakdown, Answer Buttons, Added. 11 charts for SM-2; 14 for FSRS.
- No Lapses/Leeches charts: neither the 26.11 core nor the chart list has them; only the `stats-footnote` below the grid explains this (no fabricated data).

## 3. Responsive layout (upstream GraphsPage breakpoints)

`.stats-panel` is an inline-size container (`container-type: inline-size; container-name: stats`); CSS uses `cqw`/`@container stats` to mirror upstream `vw`/`@media` (the popup/in-page frame width equals the container width):

- Grid: `repeat(3, minmax(0,1fr))`, gap 1em, width `calc(100% - 3em)`, 1em left/right; `@container stats (max-width:1400px)` → 2 columns; `(max-width:1200px)` → 1 column; `(max-width:600px)` → `calc(100% - 1rem)`, `.5rem`, 12px.
- Title: `calc(22px + 1.5cqw)`, `@container stats (min-width:1200px)` → `40px` (upstream bootstrap `calc(1.375rem+1.5vw)`→2.5rem equals 34/40px with root 16px; this app has root 14px, hence px instead of rem).
- Ticks: `Graph.svelte` rules → default 10px, `≤800px` 13px, `≤600px` 16px (CSS container queries, inherited by SVG; no longer fixed attributes).
- Card counts: `margin: 0 4cqw`, `padding-left: 4cqw`, `td padding: 0 min(4cqw, 40px)` (= upstream 4vw/min(4vw,40px)); `@container stats (min-width:1401px)` (3 columns) tightens to `margin 16px / padding-left 0 / td 12px` so 4vw tables don't overflow a 1/3-width card (upstream overflows in 3 columns).
- Top bar 65px / footer 36px full width, footer pinned to the bottom (flex column: fixed topbar + scroll flex1 + fixed footer); card rows stretch by default (upstream grid stretch — whitespace under short cards is upstream behavior).
- Measured: 1600×1000 → 3 columns/card 508px/grid 1555 (x=15); 1280×840 → 2 columns/610px/1235; 800×800 → 1 column/755 (x=15, y=87), title 34px, ticks 13px, card counts side by side (4cqw=32); no horizontal overflow anywhere.

## 4. Size details (800×800 reference parity, measured)

- Top bar 65px (padding .5em, bottom border `--border`), input 212×26, radius 5, padding 8; row centered, 0.3em after radio.
- Card: `--canvas-elevated`, 1px `--border-subtle`, radius 10px, padding `16px 28px 12px 20px`, elevation(3) shadow, h1 + 1px `--border` underline, subtitle centered + margin-bottom 1em; table `td padding 3px`, `label:` ASCII colon centered.
- Chart SVG `viewBox 0 0 600 250` (705×294 rendered at 800; 460×192 at 1600 in 3 columns), margins 70/70/20/25; opacity .5; no plot-area fill; bars rx=1, 1px gaps; cumulative area + right axis; NoDataOverlay covers the whole chart. Calendar `600×120` (margins 20/20/20/25); pie `225×250` (center 105,125, r=105).
- Footer: left deck label + deck button (76×20); right Save PDF (118×24, blue border `#3b82f6`) + Close (76×24); right margin 19, gap 8.

## 5. Interactions

- Scope: deck = `deck:current`, collection = empty search, custom search (focus/typing enters custom, Enter/blur commits); search box `id=statisticsSearchText`.
- Deck selection: the button shows the current deck name; clicking opens `stats-deck-menu` (`stats-deck-option-<id>`, hierarchy indentation, closes on Esc/outside click, selecting calls `SetCurrentDeck` + re-fetches Graphs + `refreshAll`).
- Preferences: `applyPrefs` updates optimistically and calls `SetGraphPreferences` (failures silent); the backlog checkbox shows only when `haveBacklog`; separate inactive counts affects the card-counts rows/pie/query; clicking the Sunday/Monday/Friday/Saturday labels in the calendar changes the first day of the week (saves `SUNDAY/MONDAY/FRIDAY/SATURDAY`).
- Chart clicks: Future Due `prop:due=start` / range; Added `added:start` or `added:start` AND `-added:end`; Intervals `prop:ivl>=a` `prop:ivl<=b` (single value `prop:ivl=x`); Stability `prop:s>=a-0.5` `prop:s<b+0.5`; Ease `prop:ease>=a` AND `prop:ease<b`; Difficulty `prop:d>=a` AND `prop:d<b` (last bar `<=1`); Retrievability `prop:r>=a` AND `prop:r<b` (last bar `<=1`); Calendar `prop:rated=<day>`; Card Counts `is:new` etc. 7 kinds (with separate inactive counts, conditions excluding buried/suspended are appended) → `onSearch` → `openWindow('browse', {search})`. The Reviews chart is not clickable.
- Chart click → Browse behavior (see audit §5-3): in the standalone stats popup Browse currently opens in the same window via the in-page stack (search works, no back bar); in the in-page fallback mode, if Browse is already open it does not re-search (the browse side needs to listen to `params.search`; pending browse/lead); if the standalone popup should also open a new window, web-shell needs to adjust `openWindow`'s standalone guard.
- Retention `?`: a `<button>` opens a modal dialog (title “Retention”, body, “For more information, please see the Expected retention section of the manual.” → manual link, OK); Esc / backdrop click / close button / OK all close it without closing the stats screen; opening focuses OK, closing returns focus to `?`; `max-width 95vw`, `max-height 92vh` with internal scrolling; hidden when printing.
- Save PDF: scroll to top first, then `window.print()`; print styles live in `stats.css` `@media print` (scoped by `body:has(.stats-panel)`) and hide the back bar/top bar/footer/footnote/help dialog, expand the scroll area and frame, force white background/light colors, single column, avoid card page breaks (about 7270px tall when expanded at full viewport 1600).
- Errors/loading: initial `stats-loading`; invalid search shows `stats-error` + core error message + `stats-retry`; deck switch/print failure → `stats-notice`; top bar `stats-spinner` loading spinner.

## 6. i18n / dark mode

- The source uses FTL zh original text as keys (automatically reusing FTL en translations); explicit `__t('无数据')` is used for the chart empty state; `src/i18n/dict/en-US/stats.json` maintains overrides (tooltip templates, button/key-press count templates, weekday names, `全部=all history`, `集合=collection`, `牌组=deck`, `无数据=NO DATA`, etc.); `node scripts/i18n-extract.mjs --area stats` → missing 0.
- Help sentences must use the auto-converted template string (`` `更多信息，请参阅帮助手册中的 ${label}。` ``); explicit `__t(literal, vars)` gets double-wrapped by Vite, which strips the English placeholder (already hit and recorded in audit §2).
- Known i18n limits: the `近一年` FTL key collides in English (the top bar shows `Last year` vs upstream `last 12 months`; the retention row is correct); FTL plurals are flattened (`1 reviews`, etc.).
- Dark mode: follows the shell tokens on `html[data-theme=dark]`; JS-computed colors are recalculated with the theme: calendar empty cells `#333`, weekdays `#ddd`, area fill white .08 / stroke black .18; the help dialog/cards use `--canvas-elevated`.

## 7. Known deviations (see audit §5)

1. Save PDF goes through the browser print dialog (no silent file write and no “Saved.” message).
2. Deck selection is a button + popover list (not a native QMenu); the core's `DeckTree` does not return an empty default deck.
3. Chart click → Browse: in the standalone popup it opens in the same window (in-page stack) with search applied; in the in-page fallback, an already-open browse does not re-search (browse side); opening a new window requires web-shell changes.
4. English: the `近一年` collision and flattened plurals; curves are a quadratic B-spline approximation; no d3 transition animations; font metric offsets (acceptable); classic scrollbar width differences.
5. Full-viewport trade-offs: card-row stretching/whitespace (upstream), 3-column calendar shrinks (upstream geometry), card counts tighten margins in 3 columns, ≤600 compact breakpoint not screenshot-regressed.
6. Retained project extensions: footnote, notice, error/retry, keyboard accessibility; legacy `.stats-*` rules in `windows.css` awaiting shell cleanup.

## 8. Key testIds (`e2e/stats.spec.ts` compatibility)

- Panel/top bar: `stats-panel`, `stats-filter-bar`, `stats-scope-deck/collection`, `stats-search-input`, `stats-range-year/all`, `stats-spinner`, `stats-scroll`, `stats-grid`, `stats-loading`, `stats-error`, `stats-error-message`, `stats-retry`, `stats-notice`, `stats-footnote`.
- Cards: `stats-{today,future-due,calendar,reviews,card-counts,intervals,stability,ease,difficulty,retrievability,true-retention,hours,buttons,added}` + `-controls` (when controls exist)/`-chart`/`-table` (when a table exists); chart svg: `stats-<name>-svg` (+ `-svg-wrap`).
- Details: `stats-future-due-backlog`, `stats-reviews-time-toggle`, `stats-card-counts-separate`, `stats-{future-due,reviews,hours,buttons,added}-range-*`, `stats-{intervals,stability}-range-{month,p50,p95,all}`, `stats-{difficulty,retrievability}-range-{p50,p95,p100,all}`, `stats-true-retention-mode-{young,mature,all}`, `stats-true-retention-help` (button), `stats-help-dialog/-backdrop/-close/-link/-ok`, `stats-calendar-{prev,next,year,grid,empty,weekday-*,cell-*}`, `stats-counts-row-*` (including `total`), `stats-counts-slice-*`, `stats-tooltip`, `stats-deck-menu`, `stats-deck-option-<id>`.
- Footer: `stats-footer`, `stats-deck-select` (button), `stats-save-pdf`, `stats-close`.
- Removed: `stats-refresh`, `stats-range-month`, `stats-range-threeMonths`.

## 9. Self-check

- Type check: 0 errors in the stats directory; `i18n-extract --area stats` missing 0; `vite build` succeeded (when full `tsc`/`pnpm build` was affected by parallel WIP, lead/QA re-ran it).
- Full viewport (`/tmp/stats-wide-check.mjs`, real core + `vite preview` 4398): **27/27 PASS**, 0 console errors (1600×1000, 1280×840 standalone popup; 1280×840 in-page fallback; 800×800 reference parity; Help dialog Esc/OK/backdrop; wide-screen print media; no overflow).
- Other: `/tmp/stats-en-help.mjs` (English help copy correct, 0 Han characters), `/tmp/probe-popup-click.mjs` (toolbar opens the stats popup + clicking a link inside stats opens Browse).
- Previous phase: `/tmp/stats-audit-check.mjs` 66/66, `/tmp/stats-interactions.mjs` 16/16 (800×800 in-page frame record; interaction coverage still valid).
- Screenshot evidence: `docs/audit/shots/stats/*.png` (including `wide-1600x1000.png`, `wide-1280x840.png`, `inapp-1280x840.png`, `wide-1600x1000-help.png`, `wide-1600x1000-card-counts.png`, `wide-1600x1000-calendar.png`, `print-wide-1600x1000.png`, `parity-800x800.png`).
