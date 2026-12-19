# audit-study: Overview / Review screen / Card Info · Description · Due date · Reset card · Recording

> Module owner: study-ui. Write scope: `src/features/study/**`, `docs/audit/study.md`, `docs/study.md`, `src/i18n/dict/en-US/study.json`.
> Phase: audit round (2026-12-18 morning) → **maximize/full-viewport + remaining details (this round, see §8)**. New model: no fixed 1280×840 client area anymore; the UI maximizes to the browser window (`screen-frame` 100vw×100vh); the `?popup=1` standalone window is handled by web-shell (review/overview live in the main window and are not involved).
> Reference baseline (all from 26.11 live client-area screenshots in the repo / original source):
> - `docs/reference/screenshots/04-overview.png` (1280×840), `05-review-front.png` (1280×840), `06-review-back.png` (1280×840), `07-review-more-menu.png` (490×630 crop: menu panel 212×500), `14-deck-description.png` (400×272), `23-card-info.png` / `23-card-info-bottom.png` (800×800).
> - `core/qt/aqt/overview.py` + `core/qt/aqt/data/web/css/overview.scss` + `core/qt/aqt/toolbar.py` (`BottomBar._centerBody`).
> - `core/qt/aqt/reviewer.py` (`_contextMenu` / `_shortcutKeys` / `_bottomHTML` / `_showAnswerButton` / `_answerButtons` / `_remaining` / `typeAnsQuestionFilter` / `typeAnsAnswerFilter` / `_onTypedAnswer`), `core/qt/aqt/data/web/css/reviewer-bottom.scss`, `core/ts/lib/sass/buttons.scss`, `_button-mixins.scss` (`base`), `core/ts/reviewer/index.ts` (`_typeAnsPress`), `core/ts/reviewer/reviewer.scss`, `core/qt/aqt/flags.py`.
> - `core/ts/routes/card-info/*` (`CardInfo.svelte` / `CardStats.svelte` / `Revlog.svelte` / `lib.ts`), `core/qt/aqt/browser/card_info.py`, `core/ts/lib/tslib/time.ts` (`timeSpan` / `Timestamp`).
> - `core/qt/aqt/deckdescription.py`, `core/qt/aqt/operations/scheduling.py` (`set_due_date_dialog` / `forget_cards`), `core/qt/aqt/forms/forget.ui`, `core/qt/aqt/utils.py` (`GetTextDialog`), `core/qt/aqt/deckoptions.py` (`confirm_deck_then_display_options` / `_deck_prompt_dialog`).
> - `core/ftl/core-repo/core/zh-CN/{card-stats,studying,actions,scheduling,deck-config,browsing,statistics}.ftl` (zh copy compared verbatim).
> - `docs/reference/ui-inventory.md` (where its entries apply).
> - Current model: shell `StudyScreen.tsx` remains unchanged; `Dialog` was changed by lead to have no OS title bar (only `ui-window__body` + `ui-window__footer`, `title` is aria-label only). This module adds no title bar/close button/drag/window shadow.
> - Self-check renders (from this implementation, not committed): `/tmp/audit/shots3/*.png` (overview, description, review front/back, More menu, Previous Card Info, typed answer), `/tmp/audit/shots4/*.png` (due date, reset card, hint card). All captured on the real wasm core + `127.0.0.1:4195` (existing `vite preview` dist) + Playwright Chromium 1280×840.

## 0. Summary of findings

| # | Item | Original (26.11) | Current implementation (after this round) | Status |
| --- | --- | --- | --- | --- |
| O1 | Overview title/counts/Start Studying | 04: title ink y89–105; count ink rows y135–149/161–175/187–202, labels x506.., values x563..; Start Studying button **x702..774 y153..186 (73×34)** | Title from y89; counts same; Start Studying **702..774 / y153..186 (73×34)** | ✅ Fixed (was 703..777 / y151, 14px/400/radius17) |
| O2 | Overview bottom-bar three buttons | 04: Options 543..591 (49), Custom Study 605..692 (88), Description 706..754 (49); height 36, radius 15, border #e4e4e4/#c4c4c4, font 13px/500; overall center 648.5 (not 640) | Identical: 543..591 / 605..692 / 706..754, height 36, radius 15px, 13px/500, center +9px | ✅ Fixed |
| O3 | Overview finished page (no due cards) | congrats page + bottom bar retained (implemented in the previous phase, re-checked this round) | `overview-view[data-finished]`, `overview-congrats*`, bottom bar retained | ✅ Aligned |
| O4 | Overview description / shortcuts | `.descmid` 70% centered, `.descfont` 1em, preformatted; O Options / R Rebuild / E Empty (filtered decks only) / C Custom Study / U Unbury; main window S = Start Studying | Same; R/E/C shown only for filtered decks; S/Enter starts studying | ✅ Aligned |
| R1 | Review card stage | 05/06: question ink y82–100; `<hr id=answer>` y126 (darkgray #a9a9a9, x20..1259); answer ink y152–171; white card background, body margin 20 | ink y82–100; hr y126; answer y152–171; `#answer` color rgb(169,169,169) | ✅ Fixed (was 1px taller overall; added `drawing`/`latex` night filters and other reviewer.scss rules) |
| R2 | Review bottom-bar buttons | 05/06: Edit/more/rating buttons **82×36**, border y791..826; Show Answer y793..828 (2px lower); radius 15px; font 13px/500; Edit/more x9 / right 9; ratings x449/549/649/749 | Edit x9 y791 82×36; More x1189 y791 82×36; Show Answer x599 y793 82×36; ratings 449/549/649/749 y791 82×36 | ✅ Fixed (was height 37, radius 18.5, padding 14, weight 400) |
| R3 | Counts row / interval label / timer | Count ink y779–787 + underline y789, total width x608..670; interval label ink y775–784 (`small`, 3px above the button) | Counts x608.1..671.9 (ink y779–788, underline 790); label ink y775–785 (box y772..788, margin-bottom 3px); timer at `.stattxt` size | ✅ Fixed (was counts gap 5 / label 14px+padding2+margin1, too low) |
| R4 | "More" menu | 07: panel **212×500**; 20 items + 2 separators; row height **24px**; label left 19; shortcut column left-aligned at 115; submenu arrow ink 199..201; no "Edit Current Note/Undo/Redo" | Panel 212×496; 20 items + 2 separators; row height 24; label left 19; shortcut left 115; arrow ink 198..201; last item is Auto Advance | ✅ Fixed (was 220×596, row height 25, right-aligned shortcuts, 3 extra Web items at the end) |
| R5 | Audio/video / auto advance / on-screen timer / recording / undo-redo | See `docs/study.md` §4–§7, implemented in the previous phase | Same; re-checked this round with no regressions | ✅ (limitations in §2.4 and `docs/study.md` §13) |
| R6 | Typed answer `{{type:field}}` | `reviewer.py` `typeAnsQuestionFilter/typeAnsAnswerFilter`: question side replaced with `<center><input id=typeans …>`; answer side replaces `[[type:…]]` with `CompareAnswer` result; in the `{{FrontSide}}` case moves `<hr id=answer>` before the comparison result | Implemented: question side inserts `#typeans` (field font/size from Notetype, auto-focus); Enter/Space shows answer; `CompareAnswer` + `ExtractClozeForTyping`; `<hr id=answer>` hoisting; `nc`/`ci`/`cloze` modifiers | ✅ Fixed (previously missing: `[[type:…]]` shown verbatim) |
| R7 | Hint `{{hint:field}}` | Backend `template_filters.rs` generates `<a class=hint onclick=…>` + hidden `div.hint`, shown on click | Backend returns it as-is; after injection via `dangerouslySetInnerHTML` the inline onclick runs normally and the div is shown on click (verified) | ✅ Aligned (no code needed in this module) |
| R8 | Math / MathJax | `core/ts/reviewer/index.ts` lazy-loads mathjax and typesets `\(…\)` / `\[…\]`; night `.latex { filter: invert(100%) }` | runtime-gaps provides `src/runtime/mathjax.ts` (`containsMathJax/typesetMathJax`) and `src/runtime/imageOcclusion.ts`; `ReviewerView` calls them after card render/flip (this module keeps the `.nightMode .latex` rule and injection hook). Verified a card with `\(x^2\)` renders `mjx-container` | ✅ Wired by runtime-gaps (this module only keeps the hook; see §8) |
| R9 | Options (O) multi-deck confirmation | `confirm_deck_then_display_options`: when current deck ≠ card deck (or filtered deck's original deck for a filtered deck), shows "Which deck do you want to show options for?" + one button per deck + Cancel | Implemented `DeckPromptDialog` (`dialog-deck-prompt`; filtered decks sorted last; selecting a deck calls `onOpenOptions(id)`) | ✅ Fixed |
| R10 | Set Due Date… | `set_due_date_dialog` + `GetTextDialog` (min-width 400, single QLabel = prompt + 3-line hint, input pre-filled and select-all with last value `Config.String.SET_DUE_REVIEWER`, OK/Cancel) | 400px; single prompt+hint block (4 lines, same font size); input pre-filled and select-all with `SET_DUE_REVIEWER`; `SetDueDate` writes back with `configKey`; Cancel red X / OK green check icons | ✅ Fixed (was 420, two font sizes, no default value restore) |
| R11 | Reset Cards… | `forget.ui` (235×118 including title bar; two checkboxes: Restore position if possible. / Reset review and forgetting counts; defaults from `ScheduleCardsAsNewDefaults(REVIEWER)`; Cancel/OK) | 235px, two checkboxes (defaults match RPC, measured [true,false]), Cancel/OK with icons; compact layout (client height 90; Qt 118 including title bar) | ✅ Fixed (was 440 wide, blue primary button, no icons) |
| R12 | Card Info / Previous Card Info | 23: **800×800**; Container max-width 720 centered, padding 8/16; stats table th 228px, td x284, row height 24.5; `rowsFromStats` row order/conditions; Revlog 6-column flex (date/state/rating/interval/ease/time) + state and Again coloring; bottom-right Close 78×24 (right/bottom 10); empty state "(No card to display)" | Measured: dialog x240 y20 800×800; label x296(=56), value x524(=284), th 228, row height 24.5; row order and conditions per `lib.ts`; Revlog 6 columns same structure/coloring; Close button 78×24 at x712 y766; time via `timeSpan`+`Intl.NumberFormat` (0.884 seconds / 10 minutes) | ✅ Fixed (was 520 wide, 13px, custom th/td row order, 4-column review history table, no original-deck parentheses) |
| R13 | Recording dialog | `core/qt/aqt/reviewer.py` `onRecordVoice` (Qt native recorder, see previous phase) | Kept Web implementation; this round added `.study-dialog-btn` + icons + dialog canvas background | ✅ (limitations in `docs/study.md` §7/§13) |
| R14 | Delete notes message | `remove_notes(...).success(tooltip(browsing_cards_deleted(count)))` → "1 card deleted." | Changed to `S.deleteCardsDone(count)` (FTL `browsing-cards-deleted`) | ✅ Fixed (was "Delete Notes") |
| R15 | Create Copy… | `on_create_copy` → opens the Add window pre-filled with the current note (`AddCards.set_note(note, deckId)`) | Wired in shell: `StudyScreen` passes `onCreateCopy(noteId, deckId)` → opens Add window pre-filled (verified by lead); `ReviewerView`'s `onCreateCopy` branch is preferred, direct `AddNote` copy only as fallback without callback | ✅ Aligned (shell/app wiring done; see §3 note) |
| R16 | Edit Current Note (E / Edit button) | `onEditCurrent` opens the Edit Current window | `StudyScreen` passes `onEditCard` → app `editCurrent` dialog (app module) | ✅ Aligned (implemented in app/shell) |
| R17 | Deck Description… | `deckdescription.py` + 14: 400×272; top-left checkbox "Parse as Markdown" (18×18, tooltip = 3-line hint), multiline text below 378×192, bottom-right OK 78×24 (with green check); no Cancel; canvas background #f5f5f5 | Measured: 400×272; checkbox x11 y13 18×18, label x38; tooltip = 3-line FTL hint (takes no layout space); text x11 y39 378×192; OK x311 y237 78×24 | ✅ Fixed (was 500 wide, hint always visible, checkbox 14px, text height 174) |
| R18 | `replayq` (replay question audio on answer side) | `replay_audio(card, False)`: replay on answer side = answer audio, and when `replayq` (`skip_question_when_replaying_answer` false, the default) first replays question audio; `answer_av_tags` excludes question audio embedded in `{{FrontSide}}` | `data.ts AutoAdvanceSettings.skipQuestionWhenReplayingAnswer` reads the preset field; `ReviewerView.replayAudio` on answer side: true→answer audio only, false→question+answer; `buildRenderedCard` strips embedded front side from answer audio (answer-side autoplay no longer repeats question audio). Measured `q/a/r` sequences: default `[q] [a] [q,a]`, skip enabled `[q] [a] [a]` | ✅ Fixed (see §8) |
| R19 | Study time limit / timebox | `check_timebox()`: after `col.timeboxReached()` shows "You have studied {cards} cards in {minutes} minutes." + Continue/Finish | Not implemented | ❌ Not feasible (this repo's rslib/proto has no `timeboxReached/startTimebox` RPC, `Preferences` has no timebox field; desktop-only pylib/Qt; needs core-runtime extension; see §3) |
| R20 | Card Info `Ctrl+C` debug copy | `card_info.py copy_card_info()`: with no selected text copies JSON (stats proto + deck/config with names stripped + rollover + raw cardRow/revlog DB rows), shows "Copied to clipboard"; with selected text does normal copy | Implemented (`buildCardInfoDebug` + `writeClipboardText` + `onCopied` → tooltip); JSON contains stats, `deck` (name/usn/desc stripped), `config`, `rollover`; raw DB `cardRow`/revlog rows unavailable via RPC, replaced by `revlog` inside stats; measured clipboard JSON has 17 keys + tooltip "Copied to clipboard" | ✅ Fixed (some fields limited; see §8) |

## 1. Item-by-item comparison and change details

### 1.1 Overview (04-overview.png / `overview.py` / `overview.scss` / `toolbar.py`)

- **Bottom bar three buttons (fixed)**: `src/features/study/study.css`
  - Original buttons come from `buttons.scss` + `_button-mixins.scss base`: `padding:8px 10px`, `margin:0 4px`, `font-weight:500`, `border:1px solid var(--border-subtle); border-bottom-color:var(--shadow)`, under `.fancy` `border-radius: var(--border-radius-large)` (prop `large` = **15px**, not a full pill), `@include elevation(1, $opacity-boost:-0.08)`; `.isWin button { font-size: 12px }` actually renders as 13px glyphs on the reference machine (screenshot: 4 chars 47px wide, ink height 12).
  - Current implementation: `.study-pill-btn { height:36px; padding:0 10.5px; font-size:13px; font-weight:500; border-radius:15px }`, hover gradient + `border-color: var(--border)` (desktop hover `border:1px solid var(--shadow)`, #c4c4c4), `--elevation-1`. Widths 49/88/49, gap 13px, pixel-identical to 04's x543/605/706.
  - **Source of the +9px offset**: desktop bottom bar is `<center><table width=100% id=header>` (`toolbar.py:481 _centerBody`), `toolbar-bottom.scss` adds `padding:9px` to `#header`; webview defaults to `box-sizing: content-box` (`webview.scss` `*{box-sizing:content-box}`), so `width:100%+18px` overflows and shifts right → content center = 640+9 = 649 (04 measured three-button center 648.5). `.study-overview__bottom` adds `transform: translateX(9px)` to reproduce this (also holds for filtered decks with 4 buttons).
- **Start Studying (fixed)**: `overview.py` `but("study", …, extra=" autofocus")` + `overview.scss #study { @include button.base($primary:true) }`: `--button-primary-bg`, hover gradient, active inner shadow, radius 15px, 13px/500. `study.css .study-primary-btn` changed from 14px/400/17px to 13px/500/15px; `.study-overview__study-cell .study-primary-btn { left:-1.5px; top:2px }` aligns to 04's x702 y153 (73×34). Desktop main table is `width=400 cellpadding=5` with two roughly equal columns, button center 738 (ours was 740).
- **Title / counts / description**: title 21px/700, counts 16px (line-height 26px, label right 5px, bold values), `.study-bury-count` gray 12px bold; description `.descmid` 70% centered + `padding:1em` + `fg-subtle` + `pre-wrap` (matches `overview.scss`). Unchanged this round.
- **Filtered decks**: only filtered decks show Rebuild/Empty/Unbury? (desktop: Rebuild R, Empty E, Unbury U — is U only shown for non-dyn? `overview.py`'s `_make_bottom_links` shows "Rebuild/Empty" for dyn and "Options/Custom Study/Unbury (if buried today)/Description" for non-dyn) — current implementation matches (`OverviewView.check`). Unchanged on re-check.
- **Shortcuts**: `overview.py:_shortcutKeys` = `o/r/e/c/u`; main-window global `("s", self.onStudyKey)` (`main.py:1182`) enters review from overview and returns to overview from review. Current implementation added `s` → `onBackToOverview()` to `ReviewerView` keyboard handling (see 1.2).

### 1.2 Review screen (05/06/07 + `reviewer.py` / `reviewer-bottom.scss` / `buttons.scss`)

- **Card stage**: `study.css .study-review__stage { padding:24px 20px 20px }` (was 23; our white background starts at the shell top bar's lower edge y=52, while the reference starts at y=20; after +1px the absolute positions match 05/06: question ink y82–100, hr y126, answer y152–171). The `hr` rule `background:darkgray; margin:1em 0; border:none; height:1px` (`reviewer.scss`) is already in `cardHtml.ts REVIEWER_BASE_CSS`, measured `#answer` = rgb(169,169,169) ✓. This round added the remaining `reviewer.scss` rules: `#typeans { width:100%; box-sizing:border-box; line-height:1.75 }`, `code#typeans`, `.typeGood/.typeBad/.typeMissed`, `.drawing { zoom:50% }`, `.nightMode .latex { filter:invert(100%) }`, `.nightMode img.drawing { filter: invert(1) hue-rotate(180deg) }`.
- **Bottom bar**: `reviewer-bottom.scss`: `#outer { border-top:1px solid var(--border) }`, `button { min-width:60px; margin:9px; position:relative }` (content-box → 82px border box; `.stat { padding-top:10px }` → top 791); `#middle td[align=center]{padding-top:10px}` + Show Answer wrapped in an outer table with default `border-spacing:2px` → button top 793; `.nobold/.stattxt { position:absolute; top:-3px; left:50%; translate(-50%,-100%); font-size:small }` (3px above the button); `.stat2`/`#defease` have no extra styles.
  - Current implementation: `.study-bar-btn { height:36px; min-width:82px; padding:0 10px; font-size:13px; font-weight:500; border-radius:15px }`; `.study-review__rating { padding-top:0 }`, `.study-review__ease-label { height:16px; margin-bottom:3px; font-size:13px }`; `.study-review__answerwrap { padding-top:4px }` + `.study-review__counts { height:16px; margin-bottom:1px; gap:6px; font-size:14px }` (Linux font fallback is 1–2px narrower than Windows; total width 64 vs reference 63).
- **Counts row colors/underline**: `card-counts.scss` (`span.new-count/learn-count/review-count` + `<u>` for the current queue) → current implementation `--state-new/learn/review` + `.study-review__counts u` (kept). Only the gap was adjusted this round.
- **"More" menu (key fix)**:
  - `reviewer.py:_contextMenu` (26.11) has only **20 items + 2 separators**, and the last item is Auto Advance. The previous implementation appended three extra Web items at the end ("Edit Current Note / Undo / Redo", used to expose `UndoStatus`). Removed for 1:1 alignment (undo/redo remain available via the Edit menu, `Ctrl+Z`/`Ctrl+Shift+Z`, and the `u` key; Edit Current Note via the `E` key / Edit button / Edit menu (app layer)).
  - Submenu "Flag Card": `flags.py` default labels Red/Orange/Green/Blue/Pink/Turquoise/Purple + `Ctrl+1..7`, with a check on the current flag; now consistent with `actions-flag-*`.
  - Flag colors (final wiring): `common.tsx FlagGlyph` previously hard-coded `#e11d48/#ea580c/#16a34a/#2563eb/#db2777/#0891b2/#7c3aed`,
    which did not match official `flags.py` + `_vars.scss flag-1..7` (`src/generated/original-flags.json`). Now changed to
    `style={{ fill: "var(--flag-<n>, <official light fallback>)" }}` (SVG presentation attributes do not reliably support `var()`, hence inline style; fallbacks are in
    `FLAG_FALLBACK`); shape/stroke `#111`/testids (`review-flag-icon[data-flag]`, svg `data-flag`) unchanged.
    Measured light-mode computed values = #ef4444/#fb923c/#4ade80/#3b82f6/#e879f9/#2dd4bf/#a855f7, dark (`html[data-theme=dark]`) =
    #f87171/#fdba74/#86efac/#60a5fa/#f0abfc/#5eead4/#c084fc, matching `original-flags.json` colorLight/colorDark item by item;
    pressing the same key again clears it (icon disappears). Script: `/tmp/audit/flag-check.mjs` (not committed).
  - Geometry (scoped override for `[data-testid="review-more-menu"]` in `study.css`; shared `src/ui/menu.css` untouched): panel `minWidth=212`, `padding:2px 0`; row height 24px, `margin-bottom:0`; item `padding:0 5px 0 18px`; `.ui-menu__check` absolutely positioned on the left (check does not push the label); `.ui-menu__label { flex:0 0 96px }`; `.ui-menu__shortcut { margin-left:0 }`; `.ui-menu__chevron { margin-left:auto }`; separator `margin:2px 0`. Measured 212×496 (reference 212×500), row height 24, label x+19, shortcut column x+115, arrow ink +198..201 (reference 199..201).
  - Popup position: desktop `QMenu.exec_(QCursor.pos())` pops up at the **mouse cursor** and can extend beyond the main window (as in screenshot 07); Web `FloatingMenu` anchors above the More button, right-aligned, clamped to the viewport (`ReviewerView.openMore` + `useLayoutEffect`, bottom 2px above button top; measured button y791, menu bottom 789). Keeping this Web adaptation as an intentional difference.
- **Keyboard**: full comparison against `reviewer.py:_shortcutKeys`: `e`, Space/Enter/Numpad Enter, `m`, `r`/`F5`, `Ctrl+1..7`, `*`, `=`, `-`, `!`, `@`, `Ctrl+Alt+N`, `Ctrl+Alt+E`, `Ctrl+Delete` (mac `Ctrl+Backspace`), `Ctrl+Shift+D`, `v` (replay own voice), `Shift+V`, `o`, `i`, `Ctrl+Alt+I`, answer keys 1–4, `u`, `5`/`6`/`7`, `Shift+A`; main window `s`, `Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y`. Current implementation covers all; this round added `s` (back to overview) and Enter inside `#typeans` (show answer). The `Delete` key in preview/non-review state is handled by the shell. **Increment (Preferences → Review wiring, see §8.4)**: answer keys now read `answerKeys` from `ankiweb-ng.reviewPrefs` (default 1–4, single character with exact case, fixed keys take priority); Space/Enter on the answer side only rate when `spacebarRatesCard=true` (focused rating button uses its ease, otherwise Good), and do nothing when `false`.
- **Delete notes message**: `browsing-cards-deleted` → "{count} card(s) deleted." (previously showed the menu name "Delete Notes").
- **Options (O) multi-deck confirmation**: `deckoptions.py:confirm_deck_then_display_options`: `decks=[current deck]`; if the card has `odid` and it differs from current, append the original deck; if card `did` is not in the list, append it; when >1, `_deck_prompt_dialog` (title Anki, `deck-config-which-deck`, one button per deck + Cancel, sorted by `dyn`). Current implementation `dialogs.tsx DeckPromptDialog` + `ReviewerView.openOptions` (`getDeck` for names, filtered decks last; selection calls `onOpenOptions(id)`).
- **Typed answer (new, see R6)**: `ReviewerView.tsx` module-level `prepareTypeAnswer()` + `showAnswer` CompareAnswer branch + `#typeans` focus effect; `data.ts` adds `getNotetype` / `compareAnswer` / `extractClozeForTyping`; `cardHtml.ts` adds `escapeStyleValue` and typeans CSS. Corresponding to `reviewer.py`:
  - Modifiers: `nc` → combining=false; `ci` → ignoreCase=true; `cloze` → expected=`ExtractClozeForTyping(field, card.templateIdx+1)`; `card.templateIdx` is `card.ord`.
  - Failure branches: field missing → "Answer: unknown field {field}"; empty field → remove marker; cloze unavailable → "Please run Tools > Empty Cards" (all zh FTL originals).
  - Answer side: `CompareAnswer` returns `<code id=typeans>…</code>` wrapped in `<div style="font-family:…;font-size:…">` (original `_typeAnsAnswerFilter`), and replicates `hadHR` logic: strip `<hr id=answer>` then re-insert before the comparison result.
  - Verified (`{{Front}}<br>{{type:Back}}` + `{{FrontSide}}<hr id=answer>{{Back}}`): question has `#typeans` and auto-focus, style=Arial 20px; after typing `東京` + Enter the answer side is `書き方<br><hr id=answer><div …><code id=typeans><span class=typeGood>東京</span></code></div>東京`.
- **Hints `{{hint:}}` (re-check passed)**: `<a class=hint onclick="…">` generated by `template_filters.rs` is clickable after injection via `dangerouslySetInnerHTML`, and `div#hint…` goes none→block (measured).
- **MathJax**: wired by runtime-gaps (`runtime/mathjax.ts`; `ReviewerView`'s effect calls `containsMathJax/typesetMathJax`); this round verified `mjx-container` is generated; **timebox** not feasible (see §3); `replayq` implemented (see §8).

### 1.3 Card Info (23-card-info / `core/ts/routes/card-info` / `card_info.py`)

- **Window**: `CardInfoDialog` (Python) default 800×800, min 400×300, webview content + bottom `QDialogButtonBox(Close)` (margins `10,0,10,10`, `Ctrl+C` copies JSON debug info, title bar text from caller: Card Info / Previous Card Info). Current implementation `Dialog width={800} height={800}`, `title` is aria-label only, footer single button "Close" (red X icon, 78×24, right/bottom 9px + 1px border = visually 10px).
- **Content layout**: `CardInfo.svelte` `<Container breakpoint="md" --gutter-inline="1rem" --gutter-block="0.5rem">`: `.container-md` `max-width:720px; margin:0 auto; padding:8px 16px` → at width 800, content x=56 (screenshot label/value x=56/284); `Row` 8px top/bottom. Current implementation `.study-cardinfo { width:720px; margin:0 auto; padding:8px 16px }`, `.study-cardinfo__row { padding:8px 0 }`; measured th x=296(=56), td x=524(=284), th 228px (= `688-460`), `border-spacing:1em 0`, `line-height:1.5`, th/td `padding:1px 0` → row height 24.5, 10 rows height 245. Font 15px (`prop(font-size)` defaults to 15px).
- **Row order/conditions (rewritten per `lib.ts rowsFromStats`)**: Added → First Review (if any) → Last Review (if any) → Due (`statistics-due-date` = "Due", if any) → Position (if any) → Interval (non-zero, `timeSpan(interval*DAY)`) → if `memoryState`: Memory Stability (`timeSpan(stability*86400,false,false)`, append ` (N days)` if >31 days), Difficulty `(d-1)/9*100` rounded %, Retrievability (`r*100` rounded %); otherwise if `ease≠0 && !fsrsEnabled`: Ease `ease/10`% (**not rounded**, e.g. 250%) → Review Count → Lapses → when `totalSecs≠0` Average Time/Total Time (`timeSpan(averageSecs)` / `totalSecs`) → Card Template → Note Template → Deck (when there is an original deck, `Deck (original deck)`, no separate "Original Deck" row) → Preset → Card ID → Note ID → Custom Data (JSON parsed into space-joined `k=v`, otherwise as-is).
  - Differences from the old implementation: old version put FSRS at the end with `toFixed(2)`/`toFixed(1)`; old version had a separate "Original Deck" row; old version rounded Ease; old version used custom `formatDuration` (`x hours y minutes`) instead of `timeSpan`; old version did not parse Custom Data. All rewritten per the official version (`dialogs.tsx CardInfoContent` / `timeSpan` / `dateString` / `timeString` / `formatEaseOrDifficulty` / `reviewKindKey`).
- **Number formatting**: `timeSpan` ported from `core/ts/lib/tslib/time.ts` (natural units; rounds only when `!precise && unit < Months`); Fluent `{ $amount }` uses `Intl.NumberFormat` default for numbers (up to 3 decimals), so `Intl.NumberFormat().format(amount)`: float32 `0.884…` → "0.884"; `interval*86400` (10 minutes) → "10 minutes". zh units come from FTL `scheduling-time-span-*`/`statistics-elapsed-time-*` (this round `strings.ts timeSpan.*`).
- **Review history (`Revlog.svelte`)**: no "Review History" heading; `.revlog-table { display:flex; justify-content:space-between; white-space:nowrap; max-width:50em }`, columns `.column` (`margin-right:0.5em`, none on the last) + `.column-head` bold + `.column-content` vertically centered (`right` right-aligned; `:empty::after  `); **6 columns**: Date (`<b>YYYY-MM-DD</b> @ HH:MM`, local time), State, Rating (`buttonChosen` number, 1 → `.revlog-ease1` red), Interval (right-aligned `timeSpan(interval)`), Ease (`formatEaseOrDifficulty`: 0→empty; `ease/10 ≤ 110` → `D:{x-10}%`; otherwise `{x}%`), Time (right-aligned `timeSpan(takenSecs, true)`). Elapsed and FSRS Stability columns are commented out in the 26.11 source and not displayed. State colors: learning→`--state-new`, review→`--state-review`, relearning→`--state-learn`. Current implementation `study.css .study-cardinfo__rev*` matches item by item; measured 1 record with 6 columns (date/learning/3/10 minutes/empty/0.884 seconds) and correct class names.
- **Empty state**: `card-stats-no-card` = "(No card to display)" (`card-info-empty`, kept).
- **Not fixed**:
  - `ForgettingCurve.svelte` (FSRS forgetting curve chart; shown only when `fsrsEnabled && showCurve` and the card has `fsrsParams`). Reason: default deck config `fsrs=false` (`core/rslib/src/deckconfig/update.rs:517`), not shown when FSRS is disabled; a full port requires a chart component and FSRS memory-state sampling logic (`core/ts/routes/card-info/forgetting-curve.ts` etc.), beyond this round's UI alignment scope, listed as not fixed.
  - ~~`Ctrl+C` copy JSON debug info~~ implemented (see §8): when `dialog-card-info` is open and there is no selected text, copies debug JSON and shows "Copied to clipboard"; with selected text uses default browser copy.
  - Title bar: on desktop, Card Info / Previous Card Info is the window title; the new model has no OS title bar, changed to `Dialog title` → aria-label (`aria-label="Previous Card Info"` measured), no title bar rendered (consistent with lead's new model).

### 1.4 Deck Description / Set Due Date / Reset Cards / Recording / Multi-deck confirmation (dialogs.tsx)

- **Description (14-deck-description.png 400×272)**:
  - Reference `deckdescription.py`: `setMinimumWidth(400)`; QCheckBox (`deck-config-description-new-handling2` = "Parse as Markdown", tooltip=`…new-handling-hint` 3 lines); `QPlainTextEdit`; QDialogButtonBox(Ok). No Cancel; title bar "Description".
  - Current implementation: `Dialog width=400 height=272`, body/footer `--canvas`(#f5f5f5), `.study-dialog--description .study-dialog__body { padding:12px 10px 0 }`; checkbox 18×18, border #858585, radius 3px, label 13px, gap 9px; `title` on the wrapping span (whole-row hover tooltip with 3 lines of FTL copy); textarea 378×192, border `--border-subtle`, radius 5px, background `--canvas-inset`; footer "OK" 78×24 (green check). Measured: checkbox rel(11,13) 18×18, label x=38, textarea rel(11,39) 378×192, OK rel(311,237) 78×24, tooltip text complete.
  - Old implementation: 500×301, always-visible hint line, checkbox 14px, textarea 466×174, OK button 74×26; changed.
- **Set Due Date (GetTextDialog)**: `set_due_date_dialog()`: prompt=`scheduling-set-due-date-prompt` + `\n` + `-prompt-hint` (3 lines), title=Set Due Date, default=`get_config_string(SET_DUE_REVIEWER)` and `selectAll()`, buttons Cancel/OK. Current implementation: `Dialog width=400`, single `.study-form__prompt--pre` four-line text (`white-space: pre-line`), `Input` pre-filled and select-all, `getConfigString("SET_DUE_REVIEWER")`, submits `setDueDate(cardIds, days, "SET_DUE_REVIEWER")`; measured new collection default "1" → after submitting 7 and reopening, pre-fills "7"; message "Set due date for 1 card."
- **Reset Cards (forget.ui)**: 235×118 (including title bar; client area about 235×88), two left-aligned QCheckBoxes (`scheduling-restore-position` = "Restore position if possible." / `scheduling-reset-counts` = "Reset review and forgetting counts"), spacer, Cancel|Ok. Current implementation `Dialog width=235`, `.study-dialog--reset .study-dialog__body { padding:11px 11px 4px }`, checkbox gap 6, Cancel/OK with icons; measured 235×90, default checked values from `ScheduleCardsAsNewDefaults("REVIEWER")` ([true,false]).
- **Multi-deck confirmation (`_deck_prompt_dialog`)**: `Dialog width=300`, `title="Anki"` (aria), `deck-config-which-deck` + full-width deck buttons + Cancel (`DeckPromptDialog`; `deck-prompt-<id>` / `deck-prompt-cancel`, new testids).
- **Recording dialog**: structure and buttons from the previous phase; this round buttons switched to `.study-dialog-btn` + red X/green check icons, body/footer use `--canvas`; width 380 (desktop native dialog, no reference screenshot, kept).
- **Button sizes**: Qt `QDialogButtonBox` in reference screenshots (14/23) is 78×24, 12px, icon + text; `.study-dialog-btn { min-width:78px; height:24px; padding:0 14px; font-size:12px; gap:4px }`, Cancel uses `CancelGlyph` (red X), OK uses `OkGlyph` (green check) — consistent with the Qt dialog button style in 17-create-filtered-deck.png; button order per Qt/reference (Cancel left, primary right).

## 2. Known differences from the reference (environment / intentional)

1. **Font fallback**: the reference machine is Windows (Segoe UI / Microsoft YaHei family); on this Linux Chromium the fallback font digits are narrower: counts row total width 64 vs 63, menu shortcut text width 56 vs 64, title "JLPT N2" ink width 82 vs 75; positions, font sizes, weights, line heights, and gaps are all aligned to the original CSS.
2. **Top bar background (shell)**: the reference review screen has a white (#fff) background starting at y=20 with a glass-pill toolbar floating above it; the current shell top bar is a 52px opaque #f5f5f5 strip with a bottom border. This module uses stage `padding-top:24px` so card content absolute positions match 05/06 (ink y82 / hr 126 / answer y152). This is shell scope, see §3.
3. **Menu popup position**: desktop pops up at the mouse position (can extend beyond the main window); Web anchors above the More button and clamps within the viewport (see 1.2).
4. **Card Info window has no title bar**: per lead's new model, `Dialog` does not render a title strip (`title` is aria-label only).
5. **Finished-page Web extra buttons** (Continue / Back to Deck List / StudiedToday) kept (see `docs/study.md` §13.5).
6. **Recording/auto-advance/timer/undo-redo** Web limitations, see `docs/study.md` §13.
7. **The old note in `docs/study.md` about "Edit Current Note/Undo/Redo appended to the More menu" no longer applies** — removed, matching the 26.11 menu.

## 3. Not fixed / differences requiring cross-module collaboration

| Item | Original | Current implementation | Reason / suggestion |
| --- | --- | --- | --- |
| ~~Create Copy… (Ctrl+Alt+E)~~ | `on_create_copy` opens the Add window pre-filled with the note (`AddCards.set_note(note, deckId)`) | ✅ Wired by web-shell: `StudyScreen` passes `onCreateCopy(noteId, deckId)` → Add window pre-filled (verified by lead); this module's fallback branch kept as a safety net | Resolved (no longer listed as a gap). |
| ~~MathJax / LaTeX~~ | mathjax typeset + `.nightMode .latex` | ✅ runtime-gaps provides `runtime/mathjax.ts` + `runtime/imageOcclusion.ts`; `ReviewerView` calls them after card injection/flip (this module keeps the hook and related CSS); measured `mjx-container` appears | Resolved (cross-module collaboration done). |
| Review screen top bar background | White background from y=20, glass-pill toolbar floating above (05/06 top) | shell top bar 52px #f5f5f5 + bottom border, white background from y=52 | shell scope (`shell.css`/`TopBar`); if shell makes the review/overview top bar transparent/glass, this module can drop the stage's 1px compensation (currently +1 for alignment). |
| Custom Study dialog | 13-custom-study.png (332×380): tabs/options (Add New Cards/Add Due Cards Only/Preview…) etc. | Located in `src/app` (web-shell's responsibility); this module only opens it via `onCustomStudy(deckId)` | Outside this module's write scope; see §4 comparison note. |
| Edit Current Note window | desktop Edit Current window (`onEditCurrent`) | app `editCurrent` dialog (`StudyScreen.onEditCard`) | app/shell scope; this module's E key/Edit button/menu already wired. |
| Card preview window | 24-preview.png (640×516, `core/qt/aqt/browser/previewer.py`) | app/editor preview implementation | Outside this module's scope. |
| Study time limit (timebox) | `check_timebox()` on timeout shows "You have studied {cards} cards in {minutes} minutes." + Continue/Finish; `main.py` calls `col.startTimebox()` when entering review | Not implemented | **Not feasible (current stack)**: the desktop implementation relies on pylib `Collection.timeboxReached()/startTimebox()`; this repo's rslib (WASM core) and `core/proto/anki/*.proto` have no corresponding RPC, and the `Preferences` proto has no timebox field (only legacy FTL `preferences-timebox-time-limit`). Requires core-runtime to add timebox state and APIs in proto/backend, beyond this module's write scope; kept as not fixed with the reason recorded. |
| ~~`skip_question_when_replaying_answer` (replayq)~~ | Skip question audio when replaying on the answer side | ✅ Implemented (see §8) | Resolved. |
| FSRS forgetting curve (Card Info) | `ForgettingCurve.svelte` | Not implemented (only stats rows and review history shown; FSRS off by default) | See §1.3; needs a chart component + `fsrsParams`/`desiredRetention` data sampling. |
| ~~Card Info `Ctrl+C` copy JSON~~ | `card_info.py` debug shortcut | ✅ Implemented (see §8): copies stats proto + deck/config (names stripped) + rollover by default; raw DB `cardRow` and raw revlog rows unavailable via RPC, omitted | Resolved (only raw DB rows missing). |
| Duplicate testid dependency in e2e | `e2e/study.spec.ts:49` uses `review-menu-undo` (removed along with the Web extra menu items) | Removed `review-menu-edit-current` / `review-menu-undo` / `review-menu-redo` | QA must update e2e (use Edit > Undo, Ctrl+Z, or the `u` key; `reviewer` text still contains "Undone"). See §5. |

## 4. Reference screenshot notes (outside this module, for later comparison)

- **13-custom-study.png (332×380)**: Custom Study dialog in `src/app`; unchanged this round. During acceptance, verify its tabs/buttons against the screenshot (`core/qt/aqt/customstudy.py` / `custom-study` route).
- **24-preview.png (640×516)**: `previewer.py` (desktop preview window: 600×500 content + button bar), corresponding to app/editor's card preview.
- **08-deck-browser.png / 15–22 etc.**: other module scopes.

## 5. testid changes (old → new)

- **Removed**: `review-menu-edit-current`, `review-menu-undo`, `review-menu-redo` (`e2e/study.spec.ts` line 49 depends on `review-menu-undo`; change to Edit menu / Ctrl+Z / press `u`; functionality is not removed).
- **Added**: `dialog-deck-prompt`, `deck-prompt-<deckId>`, `deck-prompt-cancel` (multi-deck options confirmation); `set-due-date-form`; `card-info-row-<label>` still exists, but the "Original Deck" row is removed (merged into the Deck value "Deck (original deck)"), and the FSRS rows are renamed "Memory Stability / Difficulty / Retrievability".
- **Structural change**: in `deck-description-form`, the `hint` element becomes a `title` on the checkbox-wrapping span (no more `.study-form__hint` markdown hint element); `deck-description-markdown` / `deck-description-input` / `deck-description-save` kept. `card-info-*` / `set-due-date-*` / `reset-card-*` / `record-*` all kept.
- **Kept**: all existing overview/finished/review/timer/recording testids (see `docs/study.md` §11).

## 6. Verification record (this round)

Environment: real wasm core + existing `vite preview` (`127.0.0.1:4195`, dist built by `pnpm build`) + Playwright Chromium 1280×840; scripts `/tmp/audit/{shots2,shots3,shots4}.mjs` (not committed); measurement tool `/tmp/measure.mjs` (Node PNG decode/ink scan).

- `npx tsc -p tsconfig.app.json --noEmit`: passed (other modules briefly had WIP errors at run time; final `pnpm typecheck` passed, `features/study` 0 errors).
- `pnpm build`: passed (tsc + vite build; rebuilt at 19:4x and re-checked 4195=200).
- `node scripts/i18n-extract.mjs --area study`: **missing en-US: 0** (new strings `{0} minutes/hours/months/years`, `{0} card(s) deleted.`, `Answer: unknown field {0}`, etc. are covered by the FTL auto dictionary/patterns or the en-US shard; `src/i18n/dict/en-US/study.json` removed the outdated Markdown hint old copy and added `{0} card(s) deleted.`).
- Measured geometry (this round's render vs reference):
  - Overview: Start Studying 702..774/y153..186 (73×34); bottom bar 543..591 / 605..692 / 706..754, height 36; description dialog 400×272 (checkbox rel 11,13 18×18; textarea rel 11,39 378×192; OK rel 311,237 78×24; tooltip 3 lines of FTL copy).
  - Review: Edit 9/791 82×36; More 1189/791 82×36; Show Answer 599/793 82×36; ratings 449/549/649/749 791 82×36; label box y772 h16, ink y775–785; counts x608.1 w63.8; question ink y82–100, hr y126, answer ink y152–171; More menu 212×496 (x1059 y293; row height 24; label +19; shortcut +115; arrow ink 198..201; 2 separators y490/y615).
  - Card Info: 800×800 (x240 y20); content 720 (x280); table x296 (=56), th 228, td x524 (=284), row height 24.5 (10 rows 245); Close 78×24 at x957.9(≈712 rel) y785(≈766 rel); Previous Card Info (reviewed once): rows = Added/First Review/Last Review/Due/Position/Review Count=1/Lapses=0/Average Time 0.884 seconds/Total Time 0.884 seconds/Card Template Card 1/Note Template Basic/Deck JLPT N2/Preset Default/Card ID/Note ID; Revlog 6 columns = 2026-12-18 @ 19:29 / Learn (state-new class) / 3 / 10 minutes / empty / 0.884 seconds.
  - Due date: 400×166; initial value "1", after submitting 7 and reopening pre-fills "7"; Reset Cards 235×90 default [true,false].
  - Typed answer (temporary "Typing Test" note type created in the preview collection, browser IndexedDB only, not committed): `#typeans` appears and is focused (Arial 20px), typing `東京` + Enter → answer side `code#typeans > span.typeGood` = 東京, and `<hr id=answer>` is before the comparison result (`{{FrontSide}}` case).
  - Hint card (temporary "Hint Test" template): `a.hint` exists, clicking makes `div.hint` display none→block, text `ヒント本文`.
  - Keyboard: `s` on the review screen returns to overview (`overview-view` visible).
  - No console/page errors.

## 7. Follow-up suggestions (by priority)

1. ~~Make `StudyScreen` accept `onCreateCopy`~~ (done: web-shell wired it and prefill was verified; this module's fallback branch kept as a safety net).
2. MathJax (runtime/worker assets + typeset after card render) — affects all cards containing LaTeX.
3. shell review-state top bar background (white / glass pill) aligned to the 05/06 top; this module can then drop the 1px stage compensation.
4. QA e2e: update the `review-menu-undo` case; add typed answer / hint / multi-deck options confirmation / Card Info row order and Revlog assertions; Card Info 800×800 and description dialog 400×272 can serve as visual regressions.
5. FSRS forgetting curve (not done; FSRS off by default); timebox needs core-runtime to add proto/backend APIs first (see §3).
6. The submenu in shared `ui/Menu.tsx` currently always expands to the right (`left:100%`): this module flips the More menu to the left in `study.css`; right-edge menus in other modules may still overflow if they have submenus — web-shell should implement viewport flipping in the shared component.
7. Raw DB `cardRow`/revlog rows, `usn`, and other desktop-only fields in Card Info debug JSON need backend RPCs; currently replaced by stats-proto revlog etc.

## 8. Maximize / full-viewport phase (this round: 2026-12-18 afternoon)

Environment: real wasm core + `node server/app.mjs --port 4295` (static dist + same-origin proxy, temporary server closed after use) + Playwright Chromium;
scripts `/tmp/audit2/{verify,replayq,extra}.mjs` (not committed), screenshots `/tmp/audit2/shots/*.png`.

### 8.1 Full viewport (measured at 1280×840 and 1600×1000)

| Item | 1280×840 | 1600×1000 | Conclusion |
| --- | --- | --- | --- |
| Window/content | main-window 0,0 1280×840; `scrollWidth/Height` = 1280/840 (no overflow) | main-window 0,0 1600×1000; `scrollWidth/Height` = 1600/1000 (no overflow) | ✅ View fills via absolute inset:0 + flex, no max-width limit |
| Overview | Title center 640; counts center 540; Start Studying 702..774 (center 738.5); bottom bar center 649 (three buttons 543/605/706) | Title center 800; counts center 700; Start Studying 862..935 (center 898.5); bottom bar center 809 (three buttons 703/765/866) | ✅ Same proportions as 04's desktop 400px centered table + bottom bar +9px offset; no white margins or clipping in wide windows |
| Review stage | stage 0..1280, bar full width | stage 0..1600×879 (from y52), bar 0..1600×69 (from y931); `#answer` hr x=20..1580 | ✅ Card area/bottom bar stretch to full width |
| Review bottom bar | Edit x9 / More x1189 / Show Answer center 640 / ratings center 489.5·589.5·689.5·789.5 | Edit x9 / More x1509 / Show Answer center 800 / ratings center 650·750·850·950 / counts center 800 / interval label center 650 | ✅ All centered at 50% or anchored 9px from edges |
| Timer | — | `review-timer` 0:01→0:02, rect x1536.4 y933 (2px above the More button y951, matching desktop top:-3px relative to the button) | ✅ Positioned relative to the button, works in wide windows |
| "More" menu | — | 212×496 @ x1379..1591 (right edge 9px from, right edge of the More button), bottom 949 is 2px above the button top | ✅ Clamped within the viewport |
| Flag submenu | — | 180×174 @ x1199..1379 (1px left of the parent menu), fully visible; "Orange" checked | ✅ Fixed (previously `left:100%` went to x1591..1771, off-viewport; see 8.2) |
| Finished page | content block 450 wide @ x415..865, y98 (content top 52 + 46) | content block 450 wide @ x575..1025, y98 | ✅ Centered; title 30px, paragraphs/description box match desktop |
| Dialogs | Description 400×272 centered; Card Info 800×772.8 (y33.6, `max-height:92vh` active, body scrollable) | Description 400×272; Card Info 800×800 (y100, 92vh=920 not triggered) | ✅ 95vw/92vh cap + internal scroll; natural width kept |
| Narrow window (≤640px) | — | — | ✅ Card Info table columns 38%, Revlog wraps, content padding 10px; recording dialog vertical (CSS, not screenshotted) |

### 8.2 Fixes/implementations this round

1. **Finished page aligned to 26.11** (`congrats.tsx` + `strings.ts` + `study.css`):
   - Title copy changed to FTL `scheduling-congratulations-finished` "Congratulations! You have finished this deck for now!" (was the old "Congratulations! You have finished today's study.");
     the English translation follows the auto dictionary: `Congratulations! You have finished this deck for now.`.
   - `nextLearnDue` follows the FTL template, removing the extra space after the preposition (`Ready in {amount} {unit}.`, units seconds/minutes/hours same as `unitName`).
   - `todayReviewLimitReached` changed to the FTL original (two lines → the page joins them with a space via `<p>`; previously a one-sentence paraphrase).
   - Typography: content block `max-width:450px` (desktop `.congrats{max-width:30em}` @15px), `margin:30px auto 0`, font 15px;
     title 30px/700, `margin:0 0 0.67em`; paragraphs `margin:1em 0`; description box `border:1px var(--border); padding:1em; margin:0`;
     content area `padding-top:16px` (desktop Container `padding-block:1rem`); links `--fg-link` with no underline; `.study-link` remains a link-style button.
   - Kept Web extras (`StudiedToday` stats row, Continue/Back to Deck List buttons) and the 30s recheck; bottom bar kept on the finished page (desktop bottom bar is a separate webview).
2. **`replayq` implementation** (`data.ts`, `ReviewerView.tsx`, `cardHtml.ts`):
   - `AutoAdvanceSettings.skipQuestionWhenReplayingAnswer` (preset proto field, default false; the inverse of legacy `replayq` default true).
   - `ReviewerView.replayAudio`: question side = question audio; answer side: `skipQuestionWhenReplayingAnswer ? answerSounds : [...questionSounds, ...answerSounds]` (`R`/`F5`).
   - `buildRenderedCard`: when answer HTML embeds `{{FrontSide}}`, strip the embedded question HTML before extracting `answerSounds` (matching desktop template rendering, where the front side is injected with `[anki:play:q:N]` markers and `answer_av_tags` contains only the answer template's own sounds); thus answer-side autoplay no longer repeats question audio.
   - Verified (temporary "Sound Test" template: `{{Front}}<br>[sound:q.wav]` / `{{FrontSide}}<hr id=answer>{{Back}}[sound:a.wav]` + silent WAV, listening to `Audio` construction order):
     default (`replayq`=true): question autoplay `[q]`, answer autoplay `[a]`, pressing `R` on the answer side → `[q,a]`;
     after `AddOrUpdateDeckConfigLegacy` sets `replayq=false` → `GetDeckConfig.config.skipQuestionWhenReplayingAnswer=true`, answer-side `R` → `[a]`.
3. **Card Info `Ctrl+C` debug copy** (`dialogs.tsx`):
   - When `CardInfoDialog` is open, globally capture `Ctrl/Cmd+C`: if `window.getSelection()` has text → do not intercept (normal copy); otherwise copy
     `JSON.stringify(info, null, 2)` and call `onCopied` (`ReviewerView` → tooltip "Copied to clipboard" = FTL `about-copied-to-clipboard`).
   - `info` = card stats proto (including `revlog`); remove `usn/cardType/notetype/preset`; `deck` = `CardsService.GetCard(cardId).deckId` corresponding to
     `DecksService.GetDeck` (strip `name/usn`, remove `normal.description`); `config` = `DeckConfigService.GetDeckConfig(deck.normal.configId).config`
     (strip `name`); `rollover` = `ConfigService.GetPreferences().scheduling.rollover` (measured 4). Clipboard fallback: `navigator.clipboard.writeText` → hidden textarea + `execCommand('copy')`.
   - Difference from desktop: desktop additionally appends raw DB rows (`cardRow`, `{row, info}` pairs for `revlog`); this repo has no corresponding RPC, so they are omitted (`stats.revlog` remains).
   - Measured: clipboard 2409-character JSON parses, top-level keys `revlog, fsrsParams, cardId, noteId, deck, added, … config, rollover`; `deck` keys
     `id, mtimeSecs, common, normal` (no name/usn); toast = "Copied to clipboard".
4. **"More" menu flag submenu flip** (`study.css`): shared `MenuPanel` hard-codes `style={{left:"100%"}}`, and the More menu sits at the right edge → the submenu
   went off-viewport (previously x1591..1771 at 1600). Scoped override `[data-testid="review-more-menu"] .ui-menu--submenu { left:auto; right:100%; margin-right:1px }`
   (inline style overridden with `!important`); submenu geometry 180×174 @ x1199..1379, check state (Orange) and main-menu checks (Mark Note/Auto Advance) all correct.
   Shared `ui/Menu.tsx` still lacks generic viewport flipping (recommend web-shell handle it uniformly; this module did not modify `src/ui/**`).
5. **Timer / auto-advance re-check**: at 1600×1000 `review-timer` 0:01→0:02 works and is positioned above the More button; with `stopTimerOnAnswer=false` the answer side keeps timing (desktop default);
   auto-advance/mark checks display correctly in the menu (`ui-menu__check` svg). The recording dialog follows the previous implementation, only adding 95vw/92vh and narrow-window vertical layout.
6. **MathJax / image occlusion (runtime-gaps collaboration)**: `ReviewerView`'s existing `runtime/mathjax.ts` / `runtime/imageOcclusion.ts` calls and
   the IO layout rules in `cardHtml.ts` are kept unchanged; verified a `\(x^2\)` card renders `mjx-container`. This round this module only changed
   answer-audio extraction in `buildRenderedCard` (fields unrelated to MathJax/IO), without touching its calls.
7. **Full-viewport CSS** (`study.css`): `.ui-dialog.study-dialog { max-width:95vw; max-height:92vh }`; `@media (max-width:640px)`
   overview padding / Card Info table and Revlog / finished page / recording dialog narrow-window adaptation. All original 1280×840 reference geometry preserved (overview 543/605/706, Start Studying 702×153,
   bottom bar 8·82×36, Card Info 720 container/th 228, etc., measured unchanged).

### 8.3 Verification this round

- `pnpm typecheck`: no errors in study (at the time the repo only had one WIP error from someone else in `src/features/plugins/__tests__/plugins.test.ts`; study 0 errors).
- `npx vite build`: passed (dist updated; temporary preview 4295 returned 200).
- `node scripts/i18n-extract.mjs --area study`: **missing en-US: 0** (new/rewritten finished-page copy and "Copied to clipboard" covered by the FTL auto dictionary;
  `study.json` removed 2 obsolete keys and added `The next card to study will be ready in {0} {1}.`).
- Verification checklist: 1600×1000 and 1280×840 viewport size/overflow, overview/review/bottom bar/menu/submenu/finished page/dialog geometry, Ctrl+C copy and tooltip,
  audio sequence under both `replayq` configurations, timer, MathJax rendering, menu check states; no console/page errors.
- Screenshots: `/tmp/audit2/shots/{overview-1280,overview-1600,review-front-1600,review-back-1600,menu-1600,menu-submenu-1600,desc-1600,congrats-1280,congrats-1600,cardinfo-1600,cardinfo-1280}.png`.
- This round **no testid changes** (the added ones are still the previous round's `dialog-deck-prompt` / `deck-prompt-*` / `set-due-date-form`; the removed ones are still `review-menu-{edit-current,undo,redo}`).

### 8.4 Answer keys and spacebar rating wiring (increment, user "unfinished details")

Background: options-ui Preferences → Review "Answer keys" (`pref-answer-key-again/hard/good/easy`) and "Spacebar rates card"
(`pref-spacebar-rates-card`) only write `localStorage["ankiweb-ng.reviewPrefs"]` (`{ answerKeys: { again, hard, good, easy },
spacebarRatesCard }`, defaults `1/2/3/4` + `false`), which `ReviewerView` did not read. This round wired per `core/qt/aqt/reviewer.py`
(`_shortcutKeys` / `onEnterKey` / `_onAnswerButton` / `_defaultEase` / `_answerButtons`) and
`profiles.py` (`get_answer_key` / `spacebar_rates_card`) in `ReviewerView.tsx` (options untouched):

1. **Reading and mapping**: every keydown reads localStorage (`readReviewLocalPrefs`); `buildAnswerKeyMap` maps non-empty single-character
   `answerKeys` (`e.key` exact match, case-sensitive) to `AGAIN/HARD/GOOD/EASY`, with duplicate bindings resolved first-come in again→hard→good→easy
   order (same order as Qt). Empty/multi-character values do not match. The component also has `reviewPrefs` state for rating-button tooltips
   (`storage`/`focus`/visibility events + 1s polling; options writing localStorage in the same window does not fire `storage` events).
2. **Priority**: fixed keys (`e/m/o/i/r/u/v/5/6/7`, `Shift+A`, `Shift+V`, `F5`, `* - = ! @`, Ctrl/Ctrl+Alt/Ctrl+Shift combos)
   come first — matching desktop where fixed keys in `_shortcutKeys` are registered before `generate_default_answer_keys`; `1–4` are not fixed and follow the mapping;
   if a custom key is `s` (Web back to overview), it overrides the back key in review state (desktop review-state shortcuts override main-window keys); when unbound, `s` still goes back to overview;
   binding `Q` requires `Shift+Q`, and binding `a` does not change `Shift+A` (fixed auto-advance). On the question side, mapped keys are swallowed without rating (desktop
   `_answerCard` returns when `state != "answer"`); inactive while an input/menu/dialog exists (existing early returns unchanged).
3. **Space/Enter**: question side → `showAnswer()` (Enter inside `#typeans` for typed answers only submits; the existing branch takes priority);
   answer side → rates only when `spacebarRatesCard=true`: `focusedRatingEase()` reads `document.activeElement.closest("[data-ease]")`
   (rating buttons `data-ease=1..4`) → matching ease, otherwise `GOOD` (`_defaultEase()=3`); when `false`, swallows the key without action
   (does not trigger native click on the focused button). `focusedRatingEase` corresponds to desktop `selectedAnswerButton()`.
4. **Tooltip**: rating button `title` changed from fixed `String(index+1)` to the current `answerKeys` value (empty → no title), matching desktop
   `_answerButtons`'s `actions_shortcut_key(get_answer_key(i))`.
5. **Self-check** (real wasm core + temporary `server/app.mjs --port 4296` + Playwright; script `/tmp/audit2/answerkeys.mjs` not committed;
   1600×1000; rating results verified via `StatsService.CardStats.revlog[].buttonChosen` and `CardsService.GetCard`; all passed, no console/page errors):
   - `answerKeys {a,s,d,f}`: `a/s/d/f` → `buttonChosen` 1/2/3/4; answer-side tooltip = `Shortcut: a/s/d/f`.
   - `spacebarRatesCard=false`: on the answer side, Space and Enter after 600ms remain on the same card's answer side, revlog count unchanged.
   - `spacebarRatesCard=true` + default 1–4: answer-side Space → 3 (Good); question-side Enter shows answer; answer-side Enter → 3;
     with focus on `review-rating-easy`, Space → 4; with focus on `review-rating-hard`, Enter → 2; tooltip `Shortcut: 1..4`.
   - Exact uppercase matching: binding `Q` → lowercase `q` does not rate (still answer side, revlog unchanged); `Shift+Q` → 1.
   - Fixed-key priority: binding `e` → pressing `e` opens `edit-current-dialog`, does not rate (revlog unchanged); after closing, pressing `s` (bound to hard) on the same card → 2.
   - After deleting preferences, default 1–4: `1/2/3/4` → 1/2/3/4; unbound `a` → no action, no revlog, no edit dialog.
   - Typed answer (temporary `Typing Test` template `{{Front}}{{type:Back}}` / `{{FrontSide}}<hr id=answer>{{Back}}`): typing in `#typeans`
     `asdf 1 4` (spaces and digits) → value intact, still on question, revlog 0, no dialog; Enter → answer side; answer-side `d` → 3.
6. **Note**: the tooltip on the answer-keys input in options, "Browser version does not yet wire reviewer keys; settings are saved in the current browser.", is outdated
   (options scope, unchanged; lead/options-ui already told it can be updated); answer keys remain a browser-local preference (not account-synced), consistent with options.

### Follow-up fix: FSRS parameter compatibility for synced collections and finished-page false positive (2026-12-18 evening)

- **User report**: after syncing the same collection, the overview always shows the finished page ("Congratulations! You have finished this deck for now!"), while `StudiedToday`/`CongratsInfo` show real data (e.g. 763 cards today).
- **Root cause 1 (core compatibility)**: the user's desktop (newer Anki) stores FSRS 6 parameters in the `other` JSON of `deck_config.config` (`fsrsParams6`, 21 floats), while the old `fsrs_params_3/5/6` fields hold only 1 value; core `DeckConfig::fsrs_params()` reads only the old fields → `FSRS::new` reports "The provided FSRS parameters are invalid. You can leave them empty to use the default parameters." → `SchedulerService.GetQueuedCards` throws. `GetDeckTree`/`CongratsInfo`/`StudiedToday` do not trigger FSRS, so the overview still shows real stats.
- **Root cause 2 (errors swallowed)**: `loadOverviewData` uses `Promise.allSettled` for `GetQueuedCards`; on queue failure `queued=null` → `hasQueuedCard=false` → the overview treats failure as "no cards to study" and shows the finished page instead of an error.
- **Fix**:
  - `core/rslib/src/deckconfig/mod.rs`: added `migrate_fsrs_params_from_other` (on decode, prefer `other.fsrsParams6/5/4` into the corresponding fields, keeping old fields intact) and `sync_fsrs_params_to_other` (on write-back, sync existing JSON keys so newer desktop clients do not read stale values after options changes); `core/rslib/src/storage/deckconfig/mod.rs` `row_to_deckconf` calls the migration, and the 4 encode/write paths go through `encode_deck_config`; rebuilt `public/anki_core.wasm` (37,122,260 bytes).
  - `src/features/study/data.ts`: in `loadOverviewData`, `GetQueuedCards` failure throws directly; the overview shows load failure/retry (`overview-error`) instead of falsely showing the finished page.
- **Verification**: ran the real wasm core on a copy of the user's synced collection (read-only copy via the server, online collection untouched; local `/tmp` script, not committed): before the fix `GetQueuedCards` reported invalid FSRS parameters; after the fix the current deck (parent deck) and `181-190`/`231-240`/`241-250`/`251-260`/`School` all return queued cards (e.g. parent deck counts `{new:337, learn:17, review:16}`), and `GetQueuedCards` no longer errors; `pnpm typecheck` 0 errors, `pnpm test:core` 61/61.
- **Compatibility**: old collections (parameters in old fields) keep the original logic; new collections (`other.fsrsParams6`) are compatible for both read and write-back; this run only read the data and did not actively write back to the measured collection.
