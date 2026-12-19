# Study View — Overview + Review

`src/features/study/**` implements the main window's “Study Overview” and “Review” screens, calling the official RPCs
directly (`anki.rpc(service, method, request)`, camelCase fields, enum names, empty repeated fields omitted).
Entry point: `StudyView`, mounted by `src/shell/StudyScreen.tsx` according to `view = overview | review`.

## 1. Components and exports

- `StudyView` (default export): `{ deckId, initialMode?, mode?, onModeChange?, onExit?, onRefreshDecks?,
  onBrowseCard?, onEditCard?, onCreateCopy?, onOpenOptions?, onCustomStudy?, refreshKey?, onOverviewLoaded? }`
- `OverviewView`: overview / congrats page (`onStartStudy`, `onExit`, `onOpenOptions`, `onCustomStudy`, ...)
- `ReviewerView`: review screen; when the queue is exhausted it calls `onBackToOverview` to return to the overview (desktop semantics).
- `dialogs.tsx`: `DeckDescriptionDialog`, `CardInfoDialog`, `SetDueDateDialog`, `ResetCardDialog`,
  `RecordVoiceDialog`; `congrats.tsx`: `CongratsPage`; `common.tsx`: tooltips/icons/`hasBlockingOverlay`/`useIsDarkTheme`.
- `data.ts`: RPC adapter layer (`getDeckConfig`, `getAutoAdvanceSettings`, `loadOverviewData`, `answerCard`,
  `undo/redo/getUndoStatus`, etc.); `cardHtml.ts`: card HTML normalization, media URLs, scoped card CSS + night mode;
  `strings.ts`: Chinese UI strings; `study.css`: styles and theme tokens.

## 2. Overview and congrats page (aligned with desktop 26.11)

Desktop basis: `core/qt/aqt/overview.py:190` `if self.mw.col.sched._is_finished(): _show_finished_screen()`;
`_is_finished()` in the v3 scheduler is `not get_queued_cards().cards` (**no cards immediately available to study**,
not `counts == 0/0/0`); `core/qt/aqt/reviewer.py:258` calls `moveToState("overview")` when the review queue is exhausted.

So this implementation:

- `loadOverviewData` uses `SchedulerService.GetQueuedCards(fetchLimit: 1)` (counts identical to limit=0, `cards` checked for emptiness)
  plus `CongratsInfo`, `StudiedToday`, `DeckTree`. `hasQueuedCard = cards.length > 0`.
- When `hasQueuedCard === false`, the overview shows the congrats page directly (`data-finished="true"` on `data-testid="overview-view"`,
  containing `overview-congrats`), and keeps the bottom bar `Options / Custom Study / Unbury (when buried cards exist) / Description` (for filtered decks: Rebuild/Empty).
- When cards are queued, it shows the title/description/counts table + `Start Study` (matching reference screenshot 04-overview).
- When the review queue is exhausted, `ReviewerView` returns to the overview (`onBackToOverview`) and the overview shows the congrats page (the shell's view also goes back to
  `overview` and the toolbar reverts to the pill style, matching desktop moveToState(overview)). `review-congrats*` is only a fallback
  when `onBackToOverview` is absent.
- Congrats page content: title, next learn card hint, today's review/new-card limit hints, buried-cards row (with an inline “Unbury” link),
  custom study row, deck description (`CongratsInfo.deckDescription`), `StudiedToday` stats row,
  `Continue` (re-checks the queue: starts review if cards are available, otherwise tooltip “No cards are due yet.” = desktop `studying-no-cards-are-due-yet`),
  `Back to Deck List`. `Continue / Back to Deck List / StudiedToday` are web client additions (the desktop congrats page has no buttons and relies on the toolbar/D key,
  and has no stats row); the remaining copy and order follow `core/ts/routes/congrats/CongratsPage.svelte`.
- Congrats page layout/copy corrected per 26.11 FTL: title 30px/700, `scheduling-congratulations-finished` =
  “Congratulations! You have finished this deck for now!”; paragraphs `margin:1em 0`; content block max-width 450px centered, 46px from the top
  (container `padding-block:1rem` + `.congrats margin-top:2em`); description box 1px `--border` + 1em padding;
  “Next learn card” per `scheduling-next-learn-due` (no extra spaces), “Today's review limit” per
  `scheduling-today-review-limit-reached` verbatim (line breaks collapse to spaces in the page, matching desktop `<p>`).
- While the congrats page is shown, the queue is silently re-checked every 30 seconds (desktop `onRefreshTimer` refreshes the overview periodically); if cards become available it reverts to the counts table.
- On the congrats page, Enter/Space/S are equivalent to “Continue” (desktop: pressing S on the overview → `moveToState("review")` → back to overview
  with “No cards are due yet.” if none are available). `O/C/U/E/R` behave as in the regular overview.

## 3. Review screen and “More” menu

- Phases: `loading | question | answer | congrats | error` (`reviewer[data-phase]`); `review-card-content[data-side]`.
- Top card area (x/y aligned to 05/06 screenshots), flag/mark icons, 68px bottom bar: Edit, Show Answer/four rating keys, More.
- Keyboard (capture phase, registered at module load, before shell global shortcuts; automatically yields keys inside inputs/menus/dialogs/sub-windows):
  Space/Enter (question side shows the answer; typing questions submit; answer side rates only when the preference “Spacebar rates card” is on — if focus is on a rating button it uses that button's ease,
  otherwise Good; does nothing when off), answer keys (Preferences → Review “Answer keys”, stored in localStorage `ankiweb-ng.reviewPrefs`,
  defaults 1/2/3/4; single characters matched exactly, mappable to any non-fixed key including `s`), `e` edit current note, `m` more menu, `r`/`F5` replay audio,
  `5` pause audio, `6`/`7` rewind/forward 5 seconds, `Shift+V` record own voice, `V` replay own voice, `Shift+A` auto advance,
  `i` card info, `Ctrl+Alt+I` previous card info, `o` options, `Ctrl+Z` undo, `Ctrl+Shift+Z`/`Ctrl+Y` redo,
  `Ctrl+1..7` flags, `*` mark note, `-` bury card, `=` bury note, `!` suspend note, `@` suspend card,
  `Ctrl+Shift+D` set due date, `Ctrl+Alt+N` reset card, `Ctrl+Alt+E` create copy, `Ctrl+Delete` delete note, `u` undo,
  `s` return to overview (desktop main window `("s", onStudyKey)`), `Esc` returns to the deck list (handled by the shell). Clicking the custom-drawn card replay button also triggers
  `playSounds` via `onContentClick`. `o` options: when the current deck differs from the card's deck, it first shows “Which deck's options would you like to show?”
  (`dialog-deck-prompt`). Delete note shows “N card(s) deleted.” (FTL `browsing-cards-deleted`).
- The “More” menu matches 26.11 `reviewer.py:_contextMenu` item for item (20 items + 2 separators, last item Auto Advance):
  Flag Card submenu, Bury Card, Reset Card…, Set Due Date…, Suspend Card, Options, Card Info, Previous Card Info, Mark Note,
  Bury Note, Suspend Note, Create Copy…, Delete Note, Replay/Pause/Rewind/Forward Audio, Record/Replay Own Voice, Auto Advance.
  (The old web-only “Edit Current Note/Undo/Redo” items at the end were removed; undo/redo goes through the Edit menu, Ctrl+Z / Ctrl+Shift+Z, and the `u` key;
  editing the current note goes through `E`/the Edit button/Edit menu.) Menu geometry matches screenshot 07 (212 wide, 24px row height, 96px label column, left-aligned shortcut column,
  arrows on the right); when opened it anchors above the “More” button and is clamped to the viewport (desktop QMenu pops up at the mouse and may overflow the main window — an intentional web adaptation);
  closes on outside click/Esc.
- The shell's Edit > Undo/Redo triggers in the review view via `window.dispatchEvent(new KeyboardEvent("keydown", { key: "z",
  ctrlKey, shiftKey? }))`; this module's module-level keydown listener catches it before the shell's hotkeys (bypassing the “menu is open”
  check and calling `stopImmediatePropagation`), and re-fetches the queue after undo/redo; outside the review view the shell calls the exported
  `getUndoStatus()/undo()/redo()` directly.
- **Typing questions `{{type:字段}}`** (matching `reviewer.py`'s `typeAnsQuestionFilter/typeAnsAnswerFilter`): the
  `[[type:…]]` marker in the question stem is replaced with `<center><input id=typeans …></center>` (field font/size from the note template, auto-focused;
  `nc`/`ci`/`cloze` modifiers and the “unknown field/empty field/empty card” hints follow upstream); Enter inside `#typeans` or global Space/Enter shows the answer,
  and on the answer side `CardRenderingService.CompareAnswer` is called (cloze uses `ExtractClozeForTyping`) and `[[type:…]]` is replaced with
  `<code id=typeans>…</code>`; in the `{{FrontSide}}` case `<hr id=answer>` is moved before the comparison result.
- **Hints `{{hint:字段}}`**: the `<a class=hint onclick=…>` and hidden `div.hint` generated by backend `template_filters.rs` are injected as-is,
  and expand on click (no extra JS needed).
- **Options (O) multi-deck confirmation**: `DeckPromptDialog` (`dialog-deck-prompt`, `deck-prompt-<id>`, `deck-prompt-cancel`),
  with the filtered-deck button ordered last; picking a deck calls `onOpenOptions(id)`.
- **Set due date**: prefills and selects the last input (`ConfigService.GetConfigString("SET_DUE_REVIEWER")`), submits with
  `configKey: "SET_DUE_REVIEWER"`; shows “Set due date of N card(s).”.
- All RPC actions have `busyRef` + `genRef` guards; cancel/reload/unmount invalidates stale responses.
- `AnswerCard` injects `card.customData` into `currentState/newState` per the proto comment; after answering it refreshes
  `onRefreshDecks`. Bidi control characters are stripped from `DescribeNextStates`; on failure it falls back to the local `formatNextInterval`.
- When entering review (including directly with `initialMode="review"`), if the current deck is not `deckId`, `SetCurrentDeck` is called first
  (producing a “Select Deck” undo entry, matching desktop).

## 4. Auto Advance

Desktop basis: `reviewer.py:408-527`, `toggle_auto_advance` (1218), `shortcuts` (640 `Shift+A`).

### Configuration reading

1. `DecksService.GetDeck({ did })` → `normal.configId` (filtered/unknown decks fall back to 1); for cards in filtered decks, prefer
   `card.originalDeckId` (= desktop `card.current_deck_id()`).
2. `DeckConfigService.GetDeckConfig({ dcid })` → `DeckConfig { id, name, config }`; from `config`, at minimum read:

| Field | Proto full name | Description |
| --- | --- | --- |
| `secondsToShowQuestion` | `Config.seconds_to_show_question` (float) | Seconds to wait on the question side; 0 = disabled |
| `secondsToShowAnswer` | `Config.seconds_to_show_answer` (float) | Seconds to wait on the answer side; 0 = disabled |
| `questionAction` | `Config.question_action` | `QUESTION_ACTION_SHOW_ANSWER`(0) / `QUESTION_ACTION_SHOW_REMINDER`(1) |
| `answerAction` | `Config.answer_action` | `ANSWER_ACTION_BURY_CARD`(0, default) / `ANSWER_ACTION_ANSWER_AGAIN`(1) / `ANSWER_ACTION_ANSWER_GOOD`(2) / `ANSWER_ACTION_ANSWER_HARD`(3) / `ANSWER_ACTION_SHOW_REMINDER`(4) |
| `waitForAudio` | `Config.wait_for_audio` | Wait for audio playback to finish |
| `showTimer` / `stopTimerOnAnswer` / `capAnswerTimeToSecs` | `show_timer` / `stop_timer_on_answer` / `cap_answer_time_to_secs` | On-screen timer (see §5) |
| `disableAutoplay` | `Config.disable_autoplay` | Disable automatic playback of card question/answer audio |

These are read in parallel on every card load (`getAutoAdvanceSettings` in `loadCard`); on failure (e.g. `?mock` mode) it falls back to
`DEFAULT_AUTO_ADVANCE`: 0 seconds, `SHOW_ANSWER`, `BURY_CARD`, `waitForAudio=true`, `showTimer=false`,
`capAnswerTimeToSecs=60`, `disableAutoplay=false` (matching `rslib/src/deckconfig/mod.rs` defaults).

### Behavior (item-for-item with desktop)

- `Shift+A` / More menu “Auto Advance” toggles the switch (checked state + tooltip “Auto advance enabled”/“Auto advance disabled”).
  Once enabled it immediately arms timing for the current side (desktop `auto_advance_if_enabled()`); when the seconds are 0 it only toggles state without arming.
- While the question side is shown (when `secondsToShowQuestion > 0`), timing → timeout:
  - `SHOW_ANSWER` → auto-reveal the answer (and start answer-side timing from that moment);
  - `SHOW_REMINDER` → tooltip “Question time elapsed”, no advance (no timer re-arm).
- While the answer side is shown (when `secondsToShowAnswer > 0`), timing → timeout:
  - `ANSWER_AGAIN/HARD/GOOD` → submit the corresponding rating (same `rate()` path as manual rating, with busy/gen guards);
  - `SHOW_REMINDER` → tooltip “Answer time elapsed”;
  - `BURY_CARD` (default) → `BuryOrSuspendCards({ cardIds, mode: BURY_USER })`, the same effect as the “Bury Card” menu item.
- When `waitForAudio=true` and card audio is currently playing: the timeout is deferred until the audio queue finishes (`ended`/`error`/autoplay rejected),
  then executes immediately; manually switching sides or leaving the card clears the pending action.
- If at timeout the “main window is not focused” (a menu/dialog/sub-window overlay is open, the tab is hidden `document.hidden`, or `document.hasFocus()`
  is false), auto advance is **silently disabled** per desktop semantics (`data-auto-advance` reverts to `false`) and no action executes.
- Manually revealing the answer/rating/burying/deleting/undoing/redoing/switching cards clears the old timer; a new card load (`showSeq` change) or the answer side appearing
  re-arms it. In `?mock` or on config failure the seconds are 0 and the toggle only flips state.
- Exposes `reviewer[data-auto-advance="true|false"]` for e2e assertions. Desktop auto advance has **no** visible countdown;
  the visible timer is the deck config's “on-screen timer” (§5).

### Manual testing / how to configure non-zero seconds

Option 1 (real UI): deck gear → Options → Auto Advance: set “Seconds to show question” / “Seconds to show answer”,
the question/answer actions, and wait for audio; Timer: show timer, etc. After saving, press `Shift+A` in the review screen.

Option 2 (RPC, for tests/scripts; used for this phase's manual testing, see `/tmp/study/parity-b.mjs`):

```js
const raw = await anki.rpc("DeckConfigService", "GetDeckConfigsForUpdate", { did: 1 });
const configs = raw.allConfig.map((e) => e.config);
const cur = configs.find((c) => c.id === raw.currentDeck.configId) ?? configs[0];
Object.assign(cur.config, {
  secondsToShowQuestion: 0.5,
  secondsToShowAnswer: 0.5,
  questionAction: "QUESTION_ACTION_SHOW_ANSWER",
  answerAction: "ANSWER_ACTION_ANSWER_GOOD",
  waitForAudio: false,
});
await anki.rpc("DeckConfigService", "UpdateDeckConfigs", {
  targetDeckId: 1, configs, removedConfigIds: [], mode: "UPDATE_DECK_CONFIGS_MODE_NORMAL",
  cardStateCustomizer: raw.cardStateCustomizer ?? "",
  newCardsIgnoreReviewLimit: !!raw.newCardsIgnoreReviewLimit,
  applyAllParentLimits: !!raw.applyAllParentLimits, fsrs: !!raw.fsrs,
  fsrsReschedule: false, fsrsHealthCheck: false,
  // pass limits (review/new/...) only when a deck-level override exists
});
```

Default preset (measured over RPC): `secondsToShowQuestion = secondsToShowAnswer = 0`, `questionAction = SHOW_ANSWER`,
`answerAction = BURY_CARD`, `waitForAudio = true`, `showTimer = false`, `capAnswerTimeToSecs = 60`;
so **enabling auto advance with the defaults does not auto-flip** (matching desktop) — you must set seconds in the deck options first.

## 5. On-screen timer (Timer setting)

Desktop basis: `reviewer.py:860` `maxTime = card.time_limit()/1000 if card.should_show_timer() else 0`;
pylib `should_show_timer() = conf["timer"]`, `time_limit() = conf["maxTaken"] * 1000` (= `show_timer`,
`cap_answer_time_to_secs`); `reviewer-bottom.scss` `.stattxt { position:absolute; top:-3px; left:50%;
transform: translate(-50%,-100%) }` placed inside the “More” button; `reviewer-bottom.ts updateTime`: `m:ss`,
turns red when maxTime is reached.

- When `showTimer=true` and on the question/answer side, shows `m:ss` directly above the “More” button (`review-timer`,
  `data-over="true|false"`, `reviewer[data-timer="off|on|over"]`); timing starts when the card appears and resets on card switch.
- Turns red ( `var(--state-learn)` ) when reaching `capAnswerTimeToSecs` (>0).
- `stopTimerOnAnswer=true`: freezes at the instant the answer is shown; false: timing continues on the answer side.
- Timing only affects display; `AnswerCard.millisecondsTaken` is capped by the backend with the same `capAnswerTimeToSecs`.

## 6. Audio

- Autoplay is controlled by `disableAutoplay` (on question-side load and when showing the answer); manual `R`/clicking the card replay button is not restricted.
- `[sound:x]` inside cards is normalized to Anki's replay button (`a.replay-button.soundLink[data-sound]`); clicking plays it;
  submitting an answer, switching cards, or leaving stops the current audio and increments the token, invalidating ended/error callbacks from the old queue.
- `5` pauses/resumes current card audio; `6`/`7` rewind/forward 5 seconds on the current `HTMLAudioElement`; no-op when there is no current audio
  (matching desktop `av_player` behavior); pressing `R` again replays all audio of the current side from the start.
- `replayq` (preset field `skip_question_when_replaying_answer`, default false = replay question audio): on the answer side, `R`/`F5` follows desktop
  `replay_audio(card, False)` and plays question audio then answer audio; when the field is true, only answer audio plays. Autoplay when showing the answer
  plays only the answer template's own sounds (question audio embedded in `{{FrontSide}}` is not repeated — matching desktop `answer_av_tags`;
  `buildRenderedCard` strips the front side embedded in the answer HTML before extracting answer audio).

## 7. Record Own Voice / Replay Own Voice

Desktop basis: `reviewer.py:1194-1208` (`Shift+V` → `aqt.sound.record_audio(..., encode=False, after_record)`;
`after_record` sets `_recordedAudio = path` and immediately calls `onReplayRecorded()`; `V` replays; with no recording, tooltip
“No recording yet.”); `aqt.sound.RecordDialog`: modal window, starts recording on open, shows `Recording… / Time: x.x`
(`media-recordingtime`, refreshed every 100ms), `Save` stops and keeps, `Cancel` stops and discards; on failure shows `qt-misc-unable-to-record`
“Unable to record. Please make sure a microphone is connected and that Anki has permission to use it.” **Does not insert into the note** (inserting a recording belongs to the Add/Edit screens).

This implementation:

- `Shift+V` / More menu “Record Own Voice” → modal dialog `dialog-record-voice` (title “Record Own Voice”;
  the desktop window title is literally "Anki", so the feature name is used here for the Chinese UI — recorded as a literal difference from desktop):
  - Opening requests `navigator.mediaDevices.getUserMedia({ audio: true })` (state `starting`, copy “Preparing to record…”, 
    `Save` disabled); on success `new MediaRecorder(stream, { mimeType })` (trying `audio/webm;codecs=opus`,
    `audio/webm`, `audio/ogg;codecs=opus`, `audio/mp4` in order, taking the first supported by `MediaRecorder.isTypeSupported`,
    otherwise the browser default) and `start()`, state `recording`, copy “Recording…” + “Time: 0.0” refreshed every 100ms
    (`record-timer`, `(performance.now() - startedAt)/1000` with 1 decimal).
  - `Save` (`record-save`, default focus): `recorder.stop()` → collect the Blob from `dataavailable` → `URL.createObjectURL`
    → close the dialog → **replace** the old recording (first `revokeObjectURL` the old URL) → immediately auto-replay (desktop `after_record`).
  - `Cancel` / Esc / close button (`record-cancel`): marks as discarded and `stop()`s, produces no URL, no replay, and keeps the old recording.
  - Permission denied / no microphone / no `MediaRecorder` / `start()` throws: close the dialog and show the same error copy as desktop.
    (If Cancel is pressed while still awaiting `getUserMedia`, a confirm counter invalidates the result and stops any tracks already obtained.)
  - `MediaRecorder.onerror` → discard this recording.
- `V` / More menu “Replay Own Voice”: plays the currently saved recording (`new Audio(objectUrl)`); when there is no recording or one is being recorded,
  shows “No recording yet.”. Replaying own voice does not interfere with card audio (separate `HTMLAudioElement`, does not interrupt card audio,
  and is unaffected by `disableAutoplay`).
- Lifecycle: recordings are kept only in memory (Blob + object URL) and persist across the review session (across cards); leaving the review screen or unmounting the component
  stops any in-progress recording, stops tracks, calls `revokeObjectURL`, and pauses replay; nothing is written to IndexedDB or the collection media library.

### Browser limitations

- A secure context (`https://` or `localhost/127.0.0.1`) is required for `navigator.mediaDevices` to exist; otherwise an error message is shown directly.
- No microphone / not authorized (including headless Chromium): `getUserMedia` rejects → error message, no crash, no leak.
- Output encoding is decided by the browser (Chromium: webm/opus; Firefox: ogg/opus; Safari: mp4/aac, etc.), not the desktop's wav/mp3;
  MediaRecorder does not encode mp3 (the desktop reviewer does not transcode either).
- No device selection, no system-level macOS native recorder, no Anki `reviewer_will_replay_recording` plugin hook.
- On first entry, if the page has not been granted microphone permission the browser shows a permission prompt; it can be revoked at any time in the browser's site settings.
- Recording length has no upper limit (same as desktop); `Pause` is not supported.

## 8. Dark theme (`html[data-theme="dark"]`)

- Hard-coded light values in `study.css` were replaced with `tokens.css` theme variables (`--fg`, `--canvas`, `--canvas-elevated`,
  `--button-bg`, `--button-gradient-start/end`, `--button-pressed-bg`, `--border`, `--border-subtle`,
  `--control-disabled-bg/border/border-bottom`, `--danger*`, `--elevation-1`, `--fg-link`, etc.),
  and study-specific variables were added (`--study-review-bg`, `--study-counts-fg`, `--study-plus-fg`, `--study-success-*`, etc.);
  light values stay consistent with the 26.11 screenshot measurements (e.g. `#fcfcfc` buttons, `#f5f5f5` bottom bar, `#c4c4c4`/`#e4e4e4` borders).
- Review area background/bottom bar: light `#ffffff` / `#f5f5f5`; dark `--canvas` (`#2c2c2c`), and the bottom bar's top border uses
  `--border-subtle` per desktop `reviewer-bottom.scss .nightMode #outer`.
- Card content (without breaking official card styles):
  - The card host `review-card-content` gets the additional `nightMode night_mode` classes in dark theme (desktop puts these two classes on
    `body.card.cardN`); `useIsDarkTheme()` in `common.tsx` follows `data-theme` via `MutationObserver`.
  - `cardHtml.ts` appends `.study-card-scope.card.nightMode, .study-card-scope.card.night_mode
    { background-color: var(--canvas); color: var(--fg); }` to the end of the base styles (corresponding to `reviewer.scss body.nightMode`), placed
    before the note CSS: the note's own `.card.nightMode` / `.card1.nightMode` rules can still override (same cascade as desktop).
  - Scoping rules: `.nightMode …` / `.night_mode …` map to the host's own class (`.study-card-scope.nightMode …`),
    `body.nightMode`/`html.nightMode`/`.card.nightMode` likewise land on the host; `html/body/:root` and `.card` rules
    keep mapping to the host, and other selectors get the `.study-card-scope` prefix, never polluting the shell.
  - Inline colors in card HTML (e.g. `color: #000` set by user templates) keep official behavior and are not force-inverted; only the base `.card` rule
    switches to canvas/foreground colors in night mode.
- Flag/mark icons, the record dialog (red microphone `--danger-strong`), the timer (readable foreground, `--state-learn` on timeout),
  the More menu (shell FloatingMenu uses theme variables), the congrats page, and all dialogs (shell Dialog) have been checked for readability.
- Flag colors: fills in `common.tsx FlagGlyph` changed to `var(--flag-<n>, official light fallback)` (no hard-coded hex); `--flag-1..7`
  are provided by `src/styles/tokens.css` with official light/dark pairs (matching `src/generated/original-flags.json`: light #ef4444/#fb923c/
  #4ade80/#3b82f6/#e879f9/#2dd4bf/#a855f7, dark #f87171/#fdba74/#86efac/#60a5fa/#f0abfc/#5eead4/#c084fc),
  black outline/flagpole stay `#111`, and shape/testid (`review-flag-icon[data-flag]`) is unchanged. Measured computed values for all 7 colors in light/dark match official.

## 9. Localization (en-US)

- Runtime: `scripts/i18n-vite-plugin.mjs` wraps UI strings containing Chinese characters in `__t(...)` at build/dev time; `zh-CN` is returned as-is;
  `en-US` merges `public/i18n/en-US.json` (auto FTL dictionary) + `src/i18n/dict/en-US/*.json` (overrides the auto dictionary).
- `src/i18n/dict/en-US/study.json`: 53 entries. `node scripts/i18n-extract.mjs --area study` went from 49 missing to
  **missing en-US: 0** (study 96/96). Covers overview/review/More menu/card info/congrats page/recording/auto advance/timer/description dialog, etc.,
  preferring official FTL English (e.g. `Congratulations! You have finished this deck for now.`, `Recording...`, `Time: {0}`,
  `Unable to record...`, `Set due date of {0} card(s).`, `Reset {0} card(s).`, `Buried {0} card(s).`,
  `{0} undone`, `{0} redone`, `Question time elapsed`, etc.).
- The punctuation-only `"。"` (end of the congrats page's bury/custom-study sentences) contains no Chinese characters and is not auto-wrapped, so `strings.ts` translates it explicitly with `__t("。")`
  (`"。": "."`), avoiding a Chinese full stop in the English UI.
- Template placeholders `{0}`/`{1}` are generated by the AST transform (e.g. `下一张学习中的卡片将于{0} {1}内准备就绪。`, `时间：{0}`,
  `已搁置 {0} 张卡片。`, `{0} 分 {1} 秒`), and values match the generated keys.
- Measured under en-US: no leftover Chinese characters in overview/review bottom bar/More menu/card info/congrats page/record dialog; core-returned copy
  (`StudiedToday`, `DescribeNextStates` interval labels) is English because the core language is English.
- Shared-label note: keys in card info such as “Added”, “Card Type”, “Note Type”, “Difficulty”, and “Stability” (`添加日期`, `卡片模板`, `笔记模板`, `难度`, `记忆稳定期`) are also used by
  browse/editor/options/stats; their English comes from the global auto dictionary (currently Created / Card / Note / Difficulty /
  Stability) and is not overridden in study.json to avoid affecting other areas; only study-exclusive keys (遗忘次数→Lapses, 状态→Type,
  学习→Learn, 复习历史→Review History) are overridden in this dictionary.

## 10. Data calls (RPC)

- Overview: `DecksService.{GetDeck, GetCurrentDeck, SetCurrentDeck, DeckTree, UpdateDeck}`,
  `SchedulerService.{GetQueuedCards(fetchLimit:1), CongratsInfo, StudiedToday, UnburyDeck, RebuildFilteredDeck, EmptyFilteredDeck}`,
  `CardRenderingService.RenderMarkdown`, `DeckConfigService.{GetDeckConfig, GetDeckConfigsForUpdate, UpdateDeckConfigs}` (the last is for tests/validation only).
- Review: `SchedulerService.{GetQueuedCards(1), DescribeNextStates, AnswerCard, BuryOrSuspendCards, SetDueDate, ScheduleCardsAsNewDefaults, ScheduleCardsAsNew, CongratsInfo, StudiedToday}`,
  `CardRenderingService.RenderExistingCard`, `CollectionService.{GetUndoStatus, Undo, Redo}`,
  `CardsService.{GetCard, SetFlag}`, `NotesService.{GetNote, NewNote, AddNote, RemoveNotes}`,
  `TagsService.{AddNoteTags, RemoveNoteTags}`, `StatsService.CardStats`, `DeckConfigService.GetDeckConfig`.

## 11. testid overview (for e2e; existing ids unchanged)

- Overview: `study-view[data-study-view=overview]`, `overview-view[data-finished]`, `overview-title`,
  `overview-description`, `overview-counts`, `overview-count-new/learn/review`, `overview-study`, `overview-bottom`,
  `overview-options`, `overview-custom-study`, `overview-unbury`, `overview-description-button`,
  `overview-rebuild`, `overview-empty`, `overview-error`, `overview-error-retry`, `study-loading`.
- Overview congrats page (new): `overview-congrats`, `overview-congrats-next-learn`, `overview-congrats-unbury`,
  `overview-congrats-custom-study`, `overview-congrats-description`, `overview-congrats-stats`,
  `overview-congrats-continue`, `overview-congrats-exit`.
- Review: `study-view[data-study-view=review]`, `reviewer[data-phase,data-answering,data-auto-advance,data-timer]`,
  `review-stage`, `review-card-content[data-side,data-card-id]`, `reviewer-bar`, `review-edit`, `reviewer-counts`,
  `review-count-new/learn/review`, `review-show-answer`, `reviewer-ratings`, `review-ease-label-*`,
  `review-rating-again/hard/good/easy`, `review-more`, `review-more-menu`, `review-menu-*`, `review-flag-N`,
  `review-flag-icon[data-flag]`, `review-mark-icon`, `review-timer[data-over]` (new), `reviewer-error`.
- Congrats page (review fallback): `review-congrats` and child ids with the same prefix.
- Dialogs: `dialog-deck-description`, `deck-description-input/save`, `dialog-set-due-date`, `set-due-date-input/ok`,
  `dialog-reset-card`, `reset-card-restore-position/reset-counts/ok`, `dialog-card-info`, `card-info-content`,
  `card-info-close`, `card-info-row-<label>`; multi-deck confirmation (new): `dialog-deck-prompt`, `deck-prompt-<deckId>`,
  `deck-prompt-cancel`, `set-due-date-form`; recording (new): `dialog-record-voice`, `record-body[data-status]`,
  `record-state`, `record-timer`, `record-save`, `record-cancel`.
  Removed: `review-menu-edit-current`, `review-menu-undo`, `review-menu-redo` (removed along with the web-only menu additions; e2e now uses the
  Edit menu / Ctrl+Z / `u`). `card-info-row-<label>` is retained, but the “Original Deck” row was removed (merged into Deck), and FSRS row names follow
  FTL (Stability/Difficulty/Retrievability).
- Tooltips: `study-tooltip` (shared by tooltips and notifications; undo/redo etc. are inline hints).

## 12. Verification record (this phase)

Environment: real wasm core + temporary `vite` dev server (`127.0.0.1:5199`, closed after use), Playwright Chromium headless;
scripts in `/tmp/study/` (not committed):

- `parity-abd.mjs` (overview congrats page + timer): opening an empty deck shows the congrats page immediately (no counts/Start Study, bottom bar kept); pressing S on the congrats page →
  tooltip “No cards are due yet.” and stays; with cards → counts table; burying two cards in a row → automatically returns to the overview congrats page with an “Unbury” link;
  clicking the link restores counts to 2 new; rating both “Easy” → back to overview congrats page (shell `data-view=overview`, includes StudiedToday, Back to Deck List
  works); timer `0:00 → 0:01 → 0:02` turns red at the limit (`data-over=true`, `rgb(220,38,38)`); with `stopTimerOnAnswer=false` it keeps timing on the answer side,
  with `true` it freezes at `0:01`.
- `parity-b.mjs` (auto advance): with the default 0 seconds, enabling only shows a tooltip and never auto-flips; after configuring 0.5/0.5 + `SHOW_ANSWER` +
  `ANSWER_GOOD` and enabling: after ~0.5s the answer is revealed automatically → after ~0.5s it rates Good automatically → next card, counts 1+1+0, the second card loops the same way;
  after disabling, no automatic action for 1.1s; `SHOW_REMINDER` → tooltip “Question time elapsed” and stays on the question side; `ANSWER_BURY_CARD` buries automatically on answer-side
  timeout → returns to the overview congrats page with an unbury link; timing out while the More menu is open → auto advance is silently disabled and does not flip.
- `parity-c.mjs` (recording; mocking `getUserMedia`/`MediaRecorder` + intercepting `URL.createObjectURL`/`revokeObjectURL` and
  `HTMLMediaElement.play`): Save closes the dialog and auto-replays the new Blob; tracks are stopped; V replays the same Blob; Cancel produces no URL/no replay/
  keeps the old recording replayable; recording again replaces the old Blob and revokes the old URL; leaving the review screen revokes the last URL and stops tracks 3 times total;
  permission denied → same desktop error tooltip + dialog closes + later V says nothing recorded yet; missing `MediaRecorder` → direct error message,
  no dialog; **real headless with no microphone** (unmocked): `getUserMedia` rejects → error tooltip, no dialog, no uncaught errors.
- `parity-e.mjs` + `debug-e.mjs` (en-US + data-theme=dark, `localStorage` presets lang/theme): no Chinese residue in overview/review/congrats page/
  More menu/card info/record dialog; background `rgb(44,44,44)`, title and card text `rgb(252,252,252)`,
  buttons `rgb(61,61,61)`, card host contains `card card1 study-card-scope nightMode night_mode` with correct computed background/foreground,
  record dialog dark panel with English `Record Own Voice / Recording... / Time: 0.5 / Cancel / Save`; screenshots in
  `/tmp/study/shots/` (`dark-en-overview.png`, `dark-en-review-question.png`, `dark-en-more-menu.png`,
  `dark-en-overview-congrats.png`, `dark-en-card-info.png`, `dark-en-record-dialog.png`, `record-dialog.png`,
  `review-timer.png`, `overview-congrats-*.png`).
- `e2e/study.spec.ts` (in repo, original 2 cases), `e2e/tools.spec.ts`, `e2e/shell.spec.ts`: see final report (tests unchanged).
- `npx tsc -p tsconfig.app.json --noEmit`: passed; `pnpm build`: passed.

## 13. Remaining gaps and reasons

> Gaps added/revised in the audit round (see `docs/audit/study.md`): typing and hint questions added/re-verified; card info rewritten per 26.11
> `rowsFromStats` and `Revlog.svelte` (800×800, six-column review history, `timeSpan`+`Intl` number format);
> the “More” menu drops web-only additions and matches 07 geometry; overview/review/dialog geometry corrected pixel by pixel per screenshots.
> Maximize/multi-window phase (see `docs/audit/study.md` §8): full-viewport adaptation and dialogs 95vw/92vh; congrats page layout/copy corrected per 26.11
> FTL; `replayq` (replay question audio on the answer side) and card info `Ctrl+C` debug copy implemented; More menu flag submenu flips to
> the left at the right edge (previously overflowed the window); screenshot evidence at 1280×840 and 1600×1000.
> Remaining gaps (reasons in `docs/audit/study.md` §3): MathJax/LaTeX is wired in through runtime-gaps' `runtime/mathjax.ts`
> (this module keeps only injection hooks and font/night rules), review-state top bar background (shell), timebox (this repo's rslib/proto has no
> `timeboxReached/startTimebox` or timebox config fields; desktop is pylib/Qt-only), FSRS forgetting curve, card info debug JSON
> missing raw DB `cardRow`/revlog rows.

1. **Auto advance has no separate countdown style**: desktop 26.11 auto advance only has the menu check + enabled/disabled tooltip +
   timeout tooltip; the only visible timer is the “on-screen timer” (`m:ss` above `More`). This implementation matches desktop; if the product wants an extra
   remaining-seconds display for auto advance, that would be new UI (not done, to stay faithful to the desktop screenshots).
2. **Recording encoding/storage**: limited by the browser's MediaRecorder (webm/ogg/mp4, not wav/mp3), kept only in memory and the current review session;
   not written to notes or the media library (the desktop reviewer also only stores a temporary file and replays it within the session; inserting recordings belongs to the Add/Edit screens).
   Does not support pausing recordings, device selection, the native macOS recorder, or desktop plugin hooks.
3. **Focus detection**: browsers cannot know OS-level window focus ownership, so “an overlay/sub-window/menu is open || `document.hidden` ||
   `!document.hasFocus()`” approximates desktop's “main window not focused → disable auto advance”; in extreme cases (e.g. devtools focused) it disables earlier.
4. **waitForAudio** only tracks the card `[sound:]` queue (including the same queue triggered by clicking the replay button/replay); it does not track custom
   `<audio>`/video elements or audio in embedded iframes inside the card; audio blocked by browser autoplay policy is treated as “finished” and never gets stuck.
5. The congrats page's “Continue / Back to Deck List / StudiedToday” are web additions; the desktop congrats page only has text and the unbury/custom-study links.
6. Three shared labels in card info take their English from the global auto dictionary (Created/Card/Note) and are not overridden to avoid affecting browse/editor etc.;
   if they should be unified as Added/Card Type/Note Type, adjust the global auto dictionary or the i18n pipeline consistently.
7. `skip_question_when_replaying_answer` (`replayq`) is implemented (see §6 Audio): by default `R` on the answer side plays the question then the answer;
   when configured true only answer audio plays; answer-side autoplay no longer repeats the question audio from `{{FrontSide}}`. Both configurations' playback sequences were verified with a temporary `声音测试` template +
   silent WAV (`/tmp/audit2/replayq.mjs`, not committed).
8. In `?mock` mode, when no `DeckConfigService.GetDeckConfig` data exists it silently falls back to defaults (no auto advance, no timer),
   without affecting the existing shell/mock e2e.
9. **timebox (study time limit) is not implemented and is infeasible on the current stack**: desktop `reviewer.py:check_timebox()` depends on pylib
   `col.timeboxReached()/startTimebox()`; this repo's rslib (WASM core) and `core/proto/anki/*.proto` have no corresponding RPC,
   and the `Preferences` proto has no timebox fields either (only the legacy FTL `preferences-timebox-time-limit`); it needs a core-runtime extension of the
   proto/backend first — the reason is recorded in the audit report.
10. **Card info `Ctrl+C` debug copy** is implemented (when `dialog-card-info` is open and there is no selected text, copies the JSON and shows “Copied to clipboard”;
    with selected text it uses normal browser copying). The JSON includes the card stats proto, `deck` (without name/usn/desc), `config` (preset fields, without name),
    and `rollover` (`ConfigService.GetPreferences`); desktop's raw DB `cardRow` and raw revlog rows are not exposed by any RPC and are not included.
11. **Full viewport/dialog limits**: the view fills the browser window (measured at 1600×1000 with no scrollbars/clipping); study dialogs add
    `.ui-dialog.study-dialog { max-width:95vw; max-height:92vh }` (at 1280×840 card info is 800×772.8 with a scrollable content area;
    at 1600×1000 it is 800×800). In narrow windows (≤640px) the card info table/Revlog wraps.
12. **More menu flag submenu**: the shared `ui/Menu.tsx` `MenuPanel` expands with fixed `left:100%`, so when the More menu is near the right edge the submenu overflows
    the viewport; this module flips it in `study.css` scope (`right:100%`), and measured at 1600 the submenu spans x=1199..1379, fully visible. The shared component itself
    still recommends web-shell apply viewport flipping consistently.

## 14. Maximized browser window (full viewport, this round)

- No longer relies on a fixed 1280×840 client area: `StudyView`/`OverviewView`/`ReviewerView` use `absolute inset:0` + flex to fill
  `screen-frame` (100vw×100vh); overview title/counts/Start Study (400px table centered), bottom bar three buttons (+9px old content-box offset),
  review bottom bar (Edit left 9 / More right 9 / Show Answer and four rating keys centered at 50% / counts and timer centered relative to the buttons), `#answer` divider
  (stage width − 2×20) all center/stretch with the window, with no max-width.
- Measured at 1600×1000: `documentElement.scrollWidth/Height = 1600/1000` (no overflow); title center x=800, counts center x=700,
  Start Study center x=898.5 (= same ratio as desktop's 400px table + padding); bottom bar center 809 (= 800+9);
  Edit x=9 / More x=1509 / Show Answer center 800 / rating centers 650·750·850·950 / `#answer` x=20..1580 / timer
  x≈1536 y≈933 (above the More button); congrats page content block 450 wide centered (x=575..1025), 46px from the top of the content area.
- Dialogs keep their natural width (description 400×272, due date 400, reset 235, more confirmation 300, recording 380, card info 800×800),
  constrained by `.ui-dialog.study-dialog { max-width:95vw; max-height:92vh }` with the body scrolling internally; in narrow windows (≤640px)
  the card info table column widths adapt, the six Revlog columns wrap, and the record dialog stacks vertically.
- Screenshots: `/tmp/audit2/shots/{overview,review-front,review-back,menu,menu-submenu,congrats}-1600.png`,
  `overview-1280.png`, `congrats-1280.png`, `desc-1600.png`, `cardinfo-1600.png`, `cardinfo-1280.png`
  (temporary scripts `/tmp/audit2/{verify,replayq,extra}.mjs`, not committed; temporary preview server on 4295 closed after use).

## 15. MathJax and Image Occlusion review runtime (runtime-gaps)

> Full details and remaining limitations are in `docs/RUNTIME-GAPS.md`. This section lists only the integration relevant to the study screen.

- **MathJax**: `src/runtime/mathjax.ts` (`containsMathJax` / `ensureMathJax` / `typesetMathJax`) lazily loads from offline
  `/mathjax/tex-chtml-full.js` (config aligned with `core/ts/mathjax/index.ts`: only `\(...\)` and `\[...\]` are handled).
  `ReviewerView` attaches a `ref` to the card host and, in the post-render (question side) and flip (answer side) effects, calls `typesetMathJax(host)` only when math is detected;
  a serial queue prevents concurrency on rapid card switches/flips, failures only `console.warn`, never block non-math cards, and do not change the existing
  `dangerouslySetInnerHTML`, scrolling, and delay logic. Measured with real core `\(x^2\)` / `\[\frac{1}{2}\]` cards: 1 `mjx-container` on the front,
  2 on the answer side, no console/page errors, offline with no external network requests.
- **Image Occlusion review**: the default “Image Occlusion” note type's card template calls `anki.imageOcclusion.setup()` inline;
  `dangerouslySetInnerHTML` does not execute `<script>`, so `ReviewerView` detects `isImageOcclusionCard(html/host)` in the same post-render effect
  and calls `setupImageOcclusionFor(host)`. `src/main.tsx` calls `installImageOcclusionRuntime()` on startup to set up `window.anki.imageOcclusion` (the real runtime is provided by
  `public/io-runtime.js` and other `window.anki` properties are preserved). `cardHtml.ts`'s `REVIEWER_BASE_CSS` appends the original `image-occlusion/review.scss`
  layout rules for `#image-occlusion-container` / `img` / `canvas` (scoped to `.study-card-scope`).
  Measured with real core + a real image (320×200 PNG): the question side draws the current numbered mask, the answer side draws `.cloze-highlight` and shows
  the “Toggle Masks” button; clicking it clears the canvas and clicking again restores it; `oi=1`'s inactive mask draws per upstream; we verified 4 shapes:
  rectangle/ellipse/polygon/text. Screenshots: `docs/audit/runtime-gaps/{01-review-math-question,02-review-math-answer,03-review-io-question,04-review-io-answer,05-review-io-masks-hidden}.png`.
- **Still missing**: the Image Occlusion editor (`ImageOcclusionService` is not wired, so the UI cannot create/edit masks); live MathJax preview inside fields
  is not implemented (card rendering/preview works correctly). Detailed evidence and wiring points are in `docs/RUNTIME-GAPS.md`.

## 16. Answer keys / Spacebar rates (Preferences → Review wiring, incremental)

Preferences → Review “Answer keys” (again/hard/good/easy) and “Spacebar rates card” are written by options to
`localStorage["ankiweb-ng.reviewPrefs"]` (`{ answerKeys: { again, hard, good, easy }, spacebarRatesCard }`,
defaults `1/2/3/4`, `false`). `ReviewerView` now aligns with desktop `profiles.py` + `reviewer.py`:

- **Answer keys**: on every keydown it reads that localStorage and builds a single-character `KeyboardEvent.key` → rating mapping
  (`AGAIN/HARD/GOOD/EASY`; empty or multi-character values never match; when the same character is bound twice, again→hard→good→easy wins first-come-first-served, matching Qt
  `_shortcutKeys` order). Only active in review state (question/answer) and not in inputs/menus/dialogs; on the question side pressing the key only swallows it without rating
  (matching desktop `_answerCard` returning early when `state != "answer"`); on the answer side it rates per the mapping (Ease 1–4).
  - **Conflicts with fixed keys**: in desktop `_shortcutKeys`, fixed keys are registered before `generate_default_answer_keys`, so fixed keys take precedence:
    `e` edit, `m` more, `r`/`F5` replay, `o` options, `i` card info, `u` undo, `v` replay recording, `Shift+V` record, `Shift+A` auto advance,
    `5/6/7` audio, `*` `-` `=` `!` `@`, the Ctrl series, and the Ctrl+Alt/Shift series. `1–4` are not fixed keys: once overridden by a custom mapping
    they act per the mapping (defaults are 1–4). `s` (web return-to-overview, a desktop main-window key) is overridden by reviewer-state shortcuts on the desktop review screen,
    so **when a custom mapping binds a rating to `s`, `s` rates** instead of returning to the overview (when unbound, `s` still returns to the overview).
    Exact case matching (binding `Q` makes lowercase `q` not rate, while `Shift+Q` rates; binding `a` leaves `Shift+A` as fixed auto advance).
- **Space/Enter** (`onEnterKey`): question side → show answer (Enter inside a typing question's `#typeans` still only submits, see existing branch);
  answer side → rate only when `spacebarRatesCard=true`: if `document.activeElement` is on a rating button (`[data-ease="1..4"]`)
  rate with its ease (desktop `selectedAnswerButton()` + `_onAnswerButton`), otherwise default to Good (`_defaultEase()=3`);
  when `false`, Space/Enter on the answer side only swallows the key and does nothing (it does not trigger the focused button's native click).
- **Rating button tooltips**: button `title` changed from fixed `1..4` to the current `answerKeys` values (`Shortcut: a`; no title when empty),
  matching desktop `_answerButtons`' `get_answer_key(i)`; the component syncs via `storage`/`focus`/visibility events + 1s polling
  (the options dialog and the review screen write localStorage in the same window, which does not fire `storage` events), while behavior reads it fresh on every keypress, without lag.
- Self-check (real wasm core + Playwright, `/tmp/audit2/answerkeys.mjs`, not committed; 1600×1000): custom `{again:'a',hard:'s',good:'d',easy:'f'}`
  → `a/s/d/f` produce `buttonChosen` 1/2/3/4 respectively; with `spacebarRatesCard=false`, Space/Enter on the answer side never rate (card stays,
  revlog unchanged); with `true`, Space/Enter → Good(3), and with focus on the “Easy”/“Hard” buttons Space→4, Enter→2; with an uppercase binding `Q`,
  `q` does not rate and `Shift+Q` → Again(1); binding `e` leaves `e` opening the edit-current dialog without rating, and binding `s` makes `s` → Hard(2); after deleting the preference,
  1/2/3/4 → 1/2/3/4 and unbound `a` does nothing and opens no dialog; typing `asdf 1 4` (including spaces/digits) in a typing-question input does not misfire, Enter submits
  the answer, and `d` on the answer side → Good(3); tooltips follow the preference and show `Shortcut: a/s/d/f` and `Shortcut: 1..4`; no console/page errors.
- Note: the hint copy on the answer-key inputs in options (“browser version not yet wired to reviewer keys…”) is outdated (options scope, unchanged; options-ui should update it).
