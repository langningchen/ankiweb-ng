# Reference layout and deviations (Layout Notes)

> For reviewers/maintainers: why small 1–3px layout differences remain even though the UI fills the browser viewport and is aligned to official source metrics.
> Related docs: [docs/audit/screen-refactor.md](audit/screen-refactor.md) (full viewport + standalone browser window model and layout wrap-up), [docs/audit/shell.md](audit/shell.md) (main window/menu/deck table/dialog measurements), [docs/frontend.md](frontend.md) (shell and visual spec).

## 1. What the reference is

- Reference screenshots: the 52 screenshots in `docs/reference/screenshots/` of **official Anki 26.11 desktop on Windows 11** (compiled from the official Linux package under `.reference-anki/` and real-machine references; UI inventory in `docs/reference/ui-inventory.md`).
- Reference sources: `core/qt/aqt/forms/*.ui` (Qt Designer widget geometry/sizePolicy), `core/qt/aqt/*.py`, `core/ts/routes/**` (the official Web frontend embedded in Qt WebEngine), `core/ts/lib/sass/_vars.scss`, `_color-palette.scss`, `core/ftl/**` (copy/tooltips/shortcuts).
- This app: React + browser CSS (Chromium); data/layout are taken from the sources above; **Windows window chrome is no longer simulated**, and the UI fills the browser viewport (the 1280×840 reference is only a design baseline).

## 2. Why differences remain

### 2.1 Different rendering engines and font metrics (main cause)

- Control text in the reference screenshots is rendered by **Qt/Chromium on Windows using Segoe UI / Microsoft YaHei UI** (plus ClearType subpixel anti-aliasing and Windows DPI scaling); this app is rendered by **the user's browser Chromium on Linux/macOS/Windows** using the CSS font stack.
- Current CSS font stack (`--font-ui` in `src/styles/tokens.css`):
  `"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", "Droid Sans Fallback", "Helvetica Neue", Arial, sans-serif`.
- The reference screenshot environment has Segoe UI/Microsoft YaHei; **Linux does not have these fonts**. Measured with `fc-match` on this machine: `Segoe UI`, `Microsoft YaHei UI`, `Microsoft YaHei`, `PingFang SC`, `Noto Sans CJK SC`, `Noto Sans SC`, `Helvetica Neue` all fall back to `DejaVu Sans`, `Arial` falls back to `Liberation Sans`, and `Droid Sans Fallback` exists (CJK fallback). Chromium falls back glyph by glyph, so both Chinese and English end up on a combination of DejaVu Sans / Liberation Sans / Droid Sans Fallback.
- Result: **with the same CSS font size/weight/padding, glyph widths, line heights, cap heights, and punctuation widths differ** → text origins, button content widths, and menu item widths jitter by 1–3px; this is a metric difference of the font files themselves, not a CSS mistake.
- ClearType's colored subpixel edges do not appear in environments without subpixel rendering (screenshots use headless Chromium / ordinary Linux desktop); even with identical glyphs, screenshots show visible micro-differences at RGB edges.

### 2.2 Qt layout model vs CSS layout model

- Qt's `QHBoxLayout`/`sizeHint`/`minimumSizeHint` compute in integral logical pixels, and control text is drawn by the Qt style; browsers use the CSS box model, subpixel layout, line height (normal line height is determined by font metrics), flex/grid, and `min-width`.
- So Qt's “button width = text sizeHint + padding” becomes “actual laid-out text width + padding + possible minimum width” in CSS, and font metric differences get amplified by 1–2px on buttons/menus/labels.
- Qt standard icons (`QStyle.StandardPixmap`) are drawn by Qt; this app substitutes SVG/text, so icon size and optical alignment differ by roughly ±1px (`docs/audit/shell.md` §9 etc.).
- Native controls (the up/down arrows of `<input type="number">`, `<select>`, file picker, scrollbars, etc.) are drawn by the browser and cannot exactly match Qt controls (e.g. number spinner arrows only appear on hover/focus, `docs/audit/shell.md` §9).

### 2.3 The real upstream is itself inconsistent across OS/DPI

- The official desktop app's fonts and layout already vary across systems/scaling factors: Windows 100%/125%/150% DPI, macOS PingFang SC/Helvetica Neue, Linux Noto/DejaVu; the same 26.11 installer produces different pixel coordinates on different machines.
- The reference screenshots are just one frame under a **specific Windows DPI/font configuration**; this app aligns to the official sources (`forms/*.ui` sizeHints/margins, `_vars.scss` tokens, screenshot measurements), and **absolute pixel-for-pixel parity across OSes is unreachable in principle**; meaningful verification compares under “same font / same DPI / same viewport”.

### 2.4 Historical reasons (mostly eliminated)

- Earlier, some approximate sizes/spacings were hard-coded for a fixed reference client area (main window 1280×840, add 750×493, browse 1200×780, stats 800×800, deck options 800×800, etc.) and centered in a fixed `.screen-frame`; combined with “full viewport + real official metrics” this accumulated deviations.
- Current approach: **remove the fixed reference sizes** (`.screen-frame` becomes 100vw×100vh or 100vw×(100vh−34px)), the main window fills the viewport; layout values come first from official sources/metrics and `src/generated/original-tokens.json` (generated by `pnpm constants:gen`, see `docs/audit/reuse.md`); the 1280×840 reference is only a 1:1 baseline viewport.

## 3. Fixed issues / current alignment (2026-12-18 final phase)

Based on `docs/audit/screen-refactor.md` §5 (1280×840 measurements) and `docs/audit/shell.md` §1/§5/§12:

| Item | Reference (Windows Qt 26.11 screenshot measurements) | Current implementation (Linux Chromium 1280×840, plus 1600×1000 verification) | Conclusion |
| --- | --- | --- | --- |
| Main window | 1280×840 client area (no OS chrome) | fills any viewport; measured at 1600×1000 `main=[1600,1000]`, deck table center x=800, width 518 | Aligned (full viewport) |
| Top menu bar | 20px high; File 14..49, Edit 66..104, View 121..160, Tools 181..215, Help 232..272 | 20px high; File 15..49, Edit 67..105, View 123..161, Tools 184..216, Help 235..273 | **+1~+3px per item** (font metrics); padding already matches `main.ui`/reference, no further manual tuning |
| Deck table | border x=381..898 (width 518), top 86, header divider 129, bottom 200 | border 381..898, 86 / 129 / 200 | **pixel-identical** (fixed from 517 to 518 this phase) |
| Table column text | Decks 400..428, New 665..701, Learn 730..773, Due 795..833 | 399..427, 663..699, 729..751/759..773, 795..823 | ≤2px (font metrics) |
| Today row | text center y≈255 | 250..260 | consistent (font height difference) |
| Deck browser bottom buttons | top/bottom 787/823 (height 36), inner 528..593 / 616..681 / 704..769, group center x≈648 | 787..823; 528..593 / 615..680 / 702..767; group center 648 | top/bottom/first button exact; last two buttons ±1–2px (font metrics). The official measurement is height 36/y=787 (the earlier audit's 34px/y=791 was a visual estimation error, corrected per measurement) |
| Review bottom buttons | Edit x=9..90, y=791..827; More right-aligned; Show Answer centered | Edit [9,791,82,36] ✓; More [1189,791,82,36]; Show Answer [599,793,82,36] | Aligned |
| Top nav pill | centered white pill ≈311×32 (x≈484..795, y≈20..51) | `.top-toolbar__bar` = [485,20,311,32] (same for deck browser/overview/review) | Aligned |
| Overview/review background | 05/06: white client area from y=20; gray bottom-bar strip y=772..840, top edge #c4c4c4; pill bottom edge light, no shadow | x=300 vertical pixels 0..18 #f5f5f5 → 19 #e4e4e4 → 20 #ffffff; pill bottom edge y=51 ≈#e1e1e1; bottom bar 68px | Aligned (this phase fixed the review state being flattened into a full-width white strip) |
| Dialogs | natural size centered; small prompts 400×~94 etc. | global `.ui-dialog` `max-width:95vw; max-height:92vh` + body internal scrolling; create-deck dialog is still 400×94 at 1600×1000; clamped to 336 in a 360-wide viewport | Aligned (responsive) |
| Color/theme tokens | 101 official `_vars.scss` color tokens (light/dark) | `src/styles/tokens.css` aligned: **91/91 directly comparable hex/rgba values match exactly** (diff 0, only-official 0); 9 Sass `color.scale(...)` values converted to equivalent hex; missing official tokens added (flag-1..7, state-suspended/marked, accent-*, scrollbar-*, shadow-*, button-* etc., 21 per light/dark + `--shadow-focus`) | Aligned (see `docs/audit/shell.md` §12.2) |
| Flag colors | official light/dark `flag-1..7` pairs | `FlagGlyph` reads `var(--flag-<n>)` and switches automatically between light/dark (fallback is the official light color) | Aligned |
| Full viewport / popups | On Windows desktop these are separate OS windows (each with its own client area) | Add/Browse/Stats/Deck Options open in a **new browser window** by default (`window.open` requested sizes: add 900×750, browse 1300×900, stats 950×900, deckOptions 950×900, clamped to `screen.availWidth/Height−24` and centered); the actual content fills that window (`100vw×100vh`, no back bar); in-page fallback is `100vw×(100vh−34px)` | Architectural difference: browser windows are managed by the browser/OS, `window.open` sizes are requests and not guaranteed exact; the content itself adapts to any screen |

> Note: the earlier record in `docs/audit/shell.md` §1 (“menu items +5–6px wide, plugins shown as an unsupported notice”) is a previous-phase snapshot; treat the **+1~+3px** measurements in this table and `docs/audit/screen-refactor.md` §5 as authoritative (padding is already aligned to `main.ui`/reference, and plugins are already usable browser JS plugins).

## 4. Retained minor differences (deliberately not chased)

1. **Menu bar text origin/width +1~+3px per item**: font metric difference between Linux Chromium and Windows Qt; source padding already matches, and further manual tuning would only introduce new deviations on other OSes.
2. **Table column text ≤2px, last two bottom buttons ±1–2px**: same as above — different text content widths due to font metrics.
3. **Different font names/fallbacks**: the reference environment uses `Segoe UI`/`Microsoft YaHei UI`; on Linux this machine `Arial`→`Liberation Sans` and the rest→`DejaVu Sans`/`Droid Sans Fallback` (same CSS font stack; on Windows it uses Segoe UI/Microsoft YaHei). Glyph fallback across browsers (Noto/DejaVu/Liberation) may also introduce ±1px differences.
4. **ClearType subpixel colored edges**: Linux has no subpixel anti-aliasing / screenshots use headless, so these cannot be reproduced; they only affect screenshot appearance, not layout.
5. **Qt icons/native control appearance**: Qt standard button icons are replaced with SVG/text; number spinners, dropdowns, scrollbars, etc. are drawn natively by the browser (e.g. number arrows show only on hover/focus); rounded corners/shadow anti-aliasing is browser subpixel rendering.
6. **Module-level unfixed differences** (not layout metrics issues; recorded per feature/interaction under “unfixed” in each audit): Qt modal HelpModal not reproduced item by item (mostly title/collapsible panels), card template splitter not draggable, browser editor attachments/recording/preview audio not wired, Find Duplicates is a frontend implementation (limit 2000) etc.; see `docs/audit/{shell,editor,browse,options,stats,study,transfer}.md`.
7. **Different viewports/scaling/browsers**: the UI adapts to all viewports (including 360-wide dialog clamping, 640×380 menu/submenu flipping); however, browser zoom (90%/110%) or browser font substitution introduces extra pixel differences, which belong to the user's environment rather than the app layout.

## 5. How to verify

### 5.1 Fixed-viewport screenshots (recommended)

1. Start: `pnpm build && pnpm preview` (or `pnpm dev`), open `http://127.0.0.1:4173/`.
2. With Playwright/Chromium (extension-free, closest to the reference screenshots), set the viewport to `1280×840` (reference baseline) and `1600×1000` (large screen/full viewport):
   - Screenshot comparison: main window `docs/audit/shots/shell/main-1600x1000.png`, `layout-decks.png`; standalone windows `popup-add.png`, `popup-browse.png`, `popup-deck-options.png`; in-page `inpage-stats.png`; browse `docs/audit/browse-1280x840.png` / `browse-1600x1000.png`; MathJax/IO see `docs/audit/runtime-gaps/*.png`.
   - Compare with references: `docs/reference/screenshots/03-deck-browser.png`, `04-overview.png`, `05-review-front.png`, etc. (numbering follows `docs/reference/ui-inventory.md`).
3. Measure: use Playwright to get element `boundingBox()` (deck table border should be 381..898 / top 86 / header 129 / bottom 200; pill [485,20,311,32]; bottom buttons y=787..823, etc.), or read the measurement table in `docs/audit/screen-refactor.md` §5 directly.
4. Mind the environment: browser zoom 100%, no extensions/custom minimum font size, no user styles; at a `1280×840` viewport the main window should fill 1280×840.

### 5.2 Font check

- Browser console: `document.fonts.check('12px "Segoe UI"')`, `getComputedStyle(document.body).fontFamily` confirm the current fallback; on Linux `fc-match "Segoe UI"` etc. show the actual fallback font (this machine: DejaVu Sans; Arial → Liberation Sans).
- For strict alignment with the reference screenshots: open the same page in Chromium on **Windows at 100% DPI** (using Segoe UI/Microsoft YaHei) with a fixed 1280×840 viewport; the reference screenshots' ClearType edges are still only visible locally on Windows.

### 5.3 Automation

- Layout/window behavior self-check record: `docs/audit/screen-refactor.md` §5/§7 (Playwright, mock 27/27, real wasm core + SharedWorker 36/36, submenu flip 4/4; temporary scripts deleted).
- End-to-end regression: `pnpm test:e2e` (final two runs in [docs/QA-REPORT.md](QA-REPORT.md)).
- Color/token regression: `pnpm constants:gen` generates `src/generated/original-tokens.json`, compared against `src/styles/tokens.css` (see `docs/audit/shell.md` §12.2).

## 6. Related evidence and docs

- [docs/audit/screen-refactor.md](audit/screen-refactor.md): full viewport + new browser window model, layout wrap-up measurements, popup/floating menu tests.
- [docs/audit/shell.md](audit/shell.md): §1 main window/menu, §4 deck browser, §5 overview/review shell, §9 unfixed differences, §12 reuse integration (tokens/flags/ellipsis).
- [docs/audit/browse.md](audit/browse.md), [editor.md](audit/editor.md), [options.md](audit/options.md), [stats.md](audit/stats.md), [study.md](audit/study.md), [transfer.md](audit/transfer.md), [sync.md](audit/sync.md): item-by-item upstream comparison and unfixed lists per module.
- [docs/reference/ui-inventory.md](reference/ui-inventory.md), `docs/reference/screenshots/`: Anki 26.11 real-device UI inventory and 52 reference screenshots.
- [docs/frontend.md](frontend.md) §9, [docs/audit/reuse.md](audit/reuse.md) §2 (tokens/flags etc. constant alignment).
