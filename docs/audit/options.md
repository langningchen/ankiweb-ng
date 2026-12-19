# audit-options: Deck Options / Preferences / Profiles / About

> Module owner: options-ui. Write scope: `src/features/options/**`, `src/shell/windows/DeckOptionsWindow.tsx`, `src/features/options/options.css`, `docs/audit/options.md`, `docs/audit/shots/options/*`, `src/i18n/dict/en-US/options.json`.
> Comparison baselines (all are in-repo 26.11 live client-area screenshots / upstream source):
> - `docs/reference/screenshots/10-preferences-*.png` (7 images, 750×710), `12-deck-options*.png` (4 images, 800×800), `22-about.png` (800×664).
> - `core/qt/aqt/preferences.py`, `core/qt/aqt/forms/preferences.ui`, `core/ftl/core/preferences.ftl`, `core/ftl/qt/preferences.ftl`.
> - `core/ts/routes/deck-options/DeckOptionsPage.svelte`, `ConfigSelector`, `SaveButton`, `DailyLimits`, `NewOptions`, `LapseOptions`, `DisplayOrder`, `FsrsOptionsOuter`, `FsrsOptions`, `BuryOptions`, `AudioOptions`, `TimerOptions`, `AutoAdvance`, `EasyDays`, `AdvancedOptions`, `TabbedValue`, `lib.ts`; `core/ts/lib/components/TitledContainer|Row|Col|ConfigInput|HelpModal|SwitchRow|StickyContainer`.
> - `core/qt/aqt/about.py`, `core/qt/aqt/forms/about.ui`, `core/ftl/qt/about.ftl`, `core/qt/aqt/profiles.py`, `core/qt/aqt/forms/profiles.ui`.
> - Current model: App `ScreenLayer` hosts Add/Browse/Stats/Deck Options as standalone full-page client areas (DeckOptions 800×800, `data-testid="window-deckOptions"`); `Dialog` no longer fakes OS title bars/close buttons/dragging. This module does not add any Windows title bar/drag/window shadow simulation.
> - Self-check screenshots (this module, real wasm + Chromium): `docs/audit/shots/options/*.png`.
> - **Full-viewport/multi-window phase (latest)**: reference screenshots such as 800×800 / 750×710 remain the pixel calibration baseline (fonts, spacing, control sizes), but windows are no longer fixed to the reference client area: standalone windows (`?popup=1`) fill 100vw×100vh, in-app fallback (`?windows=inapp` or deep link) is the 34px return bar + remaining viewport; deck options respond to official `Container` breakpoints and use two columns at ≥992px; dialogs are `min(Npx, 94vw) × min(Npx, 90vh)` with internal scrolling/panel stretching. See §8.

## 0. Summary of conclusions

| # | Item | Upstream (26.11) | Current implementation (after changes) | Status |
| --- | --- | --- | --- | --- |
| P1 | Preferences client area | 750×710 (`10-preferences-*.png`) | responsive `width=min(1000px, 94vw)` × `height=min(860px, 90vh)`: 1280×840 → 1000×756, 1600×1000 → 1000×860; content panel flex-stretched, internal scroll, tabs centered | ✅ |
| P2 | Tab bar | 7 tabs centered at top, selected blue background white text, height about 24px | centered, selected `--accent` blue background white text, 24px height | ✅ |
| P3 | Preferences footer | left "Help", right "Close", centered "Some settings will take effect after restarting Anki"; **no save button** (`preferences.ui` QDialogButtonBox only has Close/Help; `preferences.py` writes profile on control change) | removed "Save" and the extra explanation paragraph; control changes write core config after a 350ms debounce (`ConfigService.SetPreferences`), pending changes flushed on close; footer only Help/Close + centered notice | ✅ Fixed |
| P4 | Display page | language/video driver/2 update options/user interface (theme/style/**interface scale spinbox**/**white-background blue-border "Reset Window Sizes"**)/4 distraction options | same order and grouping; interface scale is a number input + up/down stepping (50–300%, step 10) + `%` suffix; "Reset Window Sizes" is an enabled white-background blue-border button that resets local interface scale and window-related preferences; "Check for Program Updates" enabled (local preference `ankiweb-ng.checkUpdates`, default on), "Check for Add-on Updates" read-only + explanation | ✅ Fixed |
| P5 | Review page | scheduler + left "Reviewing" 6 checkboxes + "URL Scheme…" + right "Answer Keys" 4 rows | implemented (two columns, 4 keys, spacebar checkbox, URL scheme button); key wiring see §1.2 | ✅ Layout aligned |
| P6 | Sync page | sync group + AnkiWeb account + self-hosted sync server at bottom | same structure; login form expandable; self-hosted URL binds login targetUrl; "Synchronize Audio and Images" and "Automatically Sync on Profile Open/Close" bound to sync-ui preferences (`pref-sync-media` / `pref-auto-sync`), "Media Log" button opens the sync-ui media log dialog | ✅ Layout/wiring aligned; remaining read-only items see §1.2 |
| P7 | Backups/Third-party/Experimental | see screenshots | aligned | ✅ |
| A1 | About | 800×664; logo, Anki® intro, AGPL, **version 26.11 (3bd44804)**, core version, environment line, website, author Damien Elmes + **143 contributors sorted by Python sorted()** (starting with AMBOSS MD Inc.), copyright | same structure; version line `Version 26.11 (3bd44804)` (official 26.11 build hash); core version `25.06` (empty parentheses removed); all 143 contributors in `about.py` Python `sorted()` order (AMBOSS MD Inc., Aaron Harsh, Abdo, … 🦙 (siid)); environment line stays real "Browser / WebAssembly"; copy debug info has `execCommand` fallback (measured success); responsive `min(880px, 94vw) × min(760px, 90vh)` | ✅ Fixed |
| D1 | Deck Options structure | top sticky: preset dropdown (`System Default (used by N decks)`) + "Save ▾" menu; below, scrolling card flow: Daily Limits→New Cards→Lapses→Display Order→FSRS→Bury→Audio→Timer→Auto Advance→Easy Days→Advanced | **refactored to the 26.11 card flow**: no left preset list, no 6 tabs, no footer; top preset dropdown + split Save button (▾ menu: add/clone/rename/delete preset, save to all subdecks); 11 cards below in upstream order; **full-viewport responsive**: official `Container` breakpoints `max-width` 540/720/960/1140/1320, ≥992px two columns (column 1: Daily Limits/New Cards/Lapses/Display Order/FSRS; column 2: Bury/Audio/Timer/Auto Advance/Easy Days/Advanced, gap 20px), rows 7/13+6/13; `?popup=1` standalone window 100vw×100vh; `?windows=inapp` fallback 34px return bar + remaining viewport | ✅ Fixed |
| D2 | Deck Options fields/logic | §8.2/8.3 | all fields kept; daily limits/desired retention use 26.11 range tabs (preset/deck/today) and **the three scopes are independent**: switching tabs does not change any override value, editing a scope writes only that scope (deck and today overrides can coexist and be saved together); when the active scope has an override, a ↺ button is shown (`deck-options-new-limit-reset` / `-review-limit-reset` / `-desired-retention-reset`) to clear that scope override; with FSRS on, SM2 fields are hidden and the advanced card switches to historical retention + ignore-before; Easy Days always shown; FSRS params/optimize/evaluate/optimize all presets/simulator/custom scheduling/save/preset CRUD all work | ✅ |
| R1 | Profiles | 423×356; "Open"/"Add"/"Delete"/"Close"; empty list hint `Click "Add" to create a profile.` | aligned | ✅ |

---

## 1. Preferences

Reference: `core/qt/aqt/preferences.py`, `forms/preferences.ui`, `core/ftl/qt/preferences.ftl`, `core/ftl/core/preferences.ftl`, `10-preferences-*.png`.

### 1.1 Fixed in this round
- **No save button + immediate persistence** (matching `preferences.ui` Close|Help only):
  - footer keeps only left "Help" + right "Close (X)" + centered "Some settings will take effect after restarting Anki".
  - `prefs` changes call `ConfigService.SetPreferences` after a 350ms debounce; closing (button / Esc / overlay / ×) saves pending changes first then closes; save failure keeps the dialog and shows an error bar.
  - Language: selection writes `ankiweb-ng.lang` (localStorage); on close, if different from at open, the whole page reloads so the core reinitializes the language (upstream semantics: takes effect on restart).
  - Theme (immediate), interface scale (immediate and saved to localStorage), self-hosted sync URL, distraction options (localStorage `ankiweb-ng.distractions`) all remain immediate-write.
- **Display page**:
  - "Interface Scale" changed from dropdown to **number input + up/down stepping** (`pref-zoom`, value 50–300, step 10, `%` shown right after the number; added `pref-zoom-up` / `pref-zoom-down`); any value (e.g. 125) can be entered directly and applied (`documentElement.style.zoom`).
  - "Reset Window Sizes" changed to an **enabled white-background blue-border button** (`pref-reset-window-sizes`, border `--accent`, white background); clicking clears local keys `ankiweb-ng.zoom` / `ankiweb-ng.window*` etc. and restores interface scale to 100%.
  - Removed the extra explanation paragraph inside the dialog (old "Language will reload the interface after saving; …"); explanations moved to each control's `title` (language, video driver, style, interface scale, reset window sizes, distraction items) and this report.
  - Language row hint "The interface will reload after saving to apply the new language." removed, replaced with a title explanation.
- Other groups/fields (review/editing/sync/backups/third-party services/experimental) same as the previous round (see §1.2).

### 1.2 Unfixed / intentional differences
| Item | Upstream | Current implementation | Reason |
| --- | --- | --- | --- |
| Language switch confirmation | confirm dialog after choosing a language "Are you sure you want Anki's interface to be displayed in …?" + restart prompt | writes localStorage on selection, full page reload when closing preferences | Browser reload takes effect immediately; no confirm dialog (simplified interaction, not faking a Qt dialog) |
| Answer keys / spacebar evaluation | stored in profile manager, applies to reviewer | **Wired**: stored in `ankiweb-ng.reviewPrefs` (localStorage), study-ui `ReviewerView` reads and applies them (answer keys + spacebar/Enter evaluation); preferences tooltip updated to "Settings take effect after refresh and are stored only in this browser, not synced with the account" | ✅ Fixed (settings apply after refresh; not synced with account is browser local storage semantics) |
| URL Scheme… | opens allowed URL pattern configuration | disabled with title "Configuring URL schemes is not supported in the browser version." | Browser has no desktop protocol handler |
| Sync: automatic sync / sync both audio and images | configurable (profile manager / SyncDialog) | **Wired** (sync-ui API): `pref-auto-sync` = `getAutoSyncPrefs()` (autoOnOpen && autoOnClose; toggling writes both `autoOnOpen/autoOnClose`), `pref-sync-media` = `syncPrefs.syncMedia` (`setSyncPrefs`), "Sync Now" also reads the same `syncMedia` | ✅ Fixed (sync-ui `getSyncPrefs` returning a new object made `useSyncPrefs` getSnapshot unstable → preferences switched to `getSyncPrefs + subscribeSyncPrefs + useState` subscription; reported to sync-ui) |
| Sync: media log | clickable button opens the media sync log window | **Wired**: `pref-sync-media-log` calls `openMediaLog()`, opening sync-ui `dialog-sync-media-log` (with `sync-media-log` and `sync-media-log-close`); requires App root to mount `<SyncOverlayHost/>` (already wired by web-shell in `src/app/syncBridge.tsx`) | ✅ Fixed |
| Sync: periodically sync media / force one-way sync on next sync / network timeout | configurable | still read-only with title explanation (periodic media and force one-way checkboxes disabled; timeout 60 seconds read-only) | sync-ui does not expose corresponding profile items (periodic media is a desktop background task; force one-way is handled by the Sync dialog full sync flow); avoid fake functionality |
| Video driver / style / add-on update check | configurable | read-only (OpenGL (default), Anki; "Check for Add-on Updates" checkbox disabled with title explaining there is no add-on store) | Browser has no desktop driver/add-ons/styles |
| Check for program updates | auto-check for updates on startup per profile preference | **Local preference implemented**: `pref-check-updates` bound to `ankiweb-ng.checkUpdates` (default on; persists off after reopen); helper `getCheckUpdatesPref/setCheckUpdatesPref/CHECK_UPDATES_STORAGE_KEY` exported from `@/features/options` (`localPrefs.ts`). Already wired by web-shell for startup auto-check: after the main window (non-popup) mounts, `runAutoUpdateCheck()` reads `getCheckUpdatesPref()` (default on), 24h throttle (`ankiweb-ng.checkUpdates.last`), notifies "New Anki version {version} found." on a new version, silent on failure; skipped offline/popup/automation (`navigator.webdriver`); manual "Help > Check for Updates" remains unconditional | ✅ Wired (web-shell) |
| Theme/style | style dropdown (Anki / Native…) | style read-only "Anki" | no native theme engine; dark mode via tokens |
| Number input up/down arrows | Qt QSpinBox has built-in arrows | display page interface scale is an inline spinbox; other number inputs remain custom `NumberInput` without arrows | consistent with ui input controls; arrows added only for the display page spinbox per reference |
| Help link | `openHelp(HelpPage.PREFERENCES)` | `https://docs.ankiweb.net/preferences.html` | kept |

---

## 2. Deck Options

Reference: `core/ts/routes/deck-options/*`, `core/ftl/core-repo/core/zh-CN/deck-config.ftl`, `12-deck-options*.png`.
Implementation files: `src/features/options/DeckOptionsDialog.tsx` (`DeckOptionsPanel` rewritten as a card flow; `DeckOptionsDialog` kept only as a compatibility export), `options.css` ("26.11 Deck Options" section at the end of the file), `data.ts` (added `evaluateFsrsParams`, `fsrsLegacyEvaluate` fields).

### 2.1 Implemented structure (aligned with 26.11)
- **Client area**: `ScreenLayer` `window-deckOptions` (reference size 800×800; full-viewport phase fills standalone windows 100vw×100vh, in-app fallback is 34px return bar `screen-back` + remaining viewport, Esc returns; no OS title bar; responsive layout see §8.1).
- **Top sticky bar** (`.opts-config-topbar`, height 40px, background `--win-app-bg`, bottom edge 1px `--border`):
  - Preset dropdown `deck-options-preset-select`: option text `<Name> (used by N decks)` (N from core `useCount`; new preset 0).
  - Split save button: main button `deck-options-save` (NORMAL) + dropdown arrow `deck-options-save-menu`; menu `deck-options-save-menu-popover`: Add Preset (`deck-options-preset-add`), Clone Preset (`-preset-clone`), Rename Preset (`-preset-rename`), Delete Preset (`-preset-delete`, disabled for the default preset/when only one left), separator, Save to All Subdecks (`deck-options-save-to-children`, APPLY_TO_CHILDREN).
  - Preset modal (`.opts-modal`, `deck-options-prompter`): add/clone/rename (name input `-preset-name`, confirm `-preset-confirm`, cancel `-preset-cancel`, frontend validation for empty/duplicate names); delete confirmation (`-preset-delete-confirm` / `-preset-delete-cancel`, shows the upstream one-way sync notice when not forced sync). Clone preset = frontend deep copy of the current config saved with id=0; deleting the default preset is forbidden; other deleted presets are recorded in `removedConfigIds`.
  - Save error bar `deck-options-error` (duplicate/empty preset name, invalid params, core save failure).
- **Card flow** (`.opts-config-scroll` fills the remaining height and scrolls; `.opts-config-cards` 1 column (<992px)/2 columns (≥992px, official `Container` breakpoints and column grouping see §8.1); card `.opts-card`: white background, 10px radius, 1px `--border-subtle`, reference shadow, padding 16px 28px 14px 20px; title 30px regular; circular `?` button on the right of the title row `deck-options-help-<card>`, clicking expands the FTL help text for all fields of that card `deck-options-help-pop-<card>` + "Open Manual" link).
- **Card order** (consistent with `DeckOptionsPage.svelte` columns 1+2 collapsed into one column at 800 width):
  1. `Daily Limits` (`deck-options-card-daily`)
  2. `New Cards` (`-card-new`)
  3. `Lapses` (`-card-lapses`)
  4. `Display Order` (`-card-order`)
  5. `FSRS` (`-card-fsrs`)
  6. `Bury` (`-card-bury`)
  7. `Audio` (`-card-audio`)
  8. `Timer` (`-card-timer`)
  9. `Auto Advance` (`-card-auto-advance`)
  10. `Easy Days` (`-card-easy-days`)
  11. `Advanced` (`-card-advanced`)
- **Row layout**: `.cfg-row` left 14px label (`:hover` title is the FTL tooltip text), right 295px control column, matching reference measurements (input/dropdown 24px high, no native number spinner; dropdown chevron on the right); global setting names have a globe icon (`GlobalLabel`); switches are 42×21 toggles (`--canvas-dim` track + `--fg-subtle` dot; selected `--accent` + `--fg-on-accent` dot), matching reference measurements.
- **Daily Limits**: scope tabs (Preset / Deck / Today Only) + a single number input (shows/edits the active scope value, input testid switches with scope: `deck-options-new-per-day` / `-new-limit-deck` / `-new-limit-today`, same for review).
  - **Scope semantics (fixed per QA feedback, scopes independent)**: switching tabs only changes the display, does not read/write any override; editing a scope writes only that scope (preset scope writes the preset value, deck scope writes `limits.new`, today scope writes `limits.newToday + newTodayActive`). Display rules: Preset = preset value; Deck = this deck override, otherwise preset value; Today Only = today override, otherwise currently effective value (deck override, otherwise preset value). Initial active scope = innermost existing override (Today > Deck > Preset).
  - Therefore the QA reproduction sequence: preset 20 → deck fill 9 → Today Only (no today override, shows effective 9) fill 3 → switch back to Deck shows 9 (not polluted by 3) → switch back to Today Only shows 3 → save and reopen: today override 3 is effective (initial scope Today Only), deck 9 and today 3 are both persisted; review limit and desired retention follow the same logic.
  - Clear override: only when the active scope has an override, a ↺ button is shown to the right of the input (`deck-options-new-limit-reset` / `deck-options-review-limit-reset`; clears the deck override or clears the today override/cancels active, **does not affect the other scope**; after clearing shows the fallback value). Preset scope has no override concept, no ↺. Upstream `ValueTab` resets previous and disables subsequent tabs when switching (causing deck edits to be lost or today overrides cleared); this implementation intentionally uses independent scopes + explicit clear, confirmed with QA.
  - `reviewsTooLow` warning is computed from the **effective value** (today override > deck override > preset); "New cards ignore review limit" and "Use limits of the top-level deck" are global switches.
- **New Cards**: learning steps (StepsInput, parses `1m 10m`/`1h`/`1d`/`30s`); with FSRS off shows Graduating/Easy interval and three warnings (learning stage ≥1 day, graduating interval shorter than the last step, Easy less than graduating); with FSRS on hides these two SM2 fields (consistent with `NewOptions.svelte`); insertion order (sequential/random + random insert warning).
- **Lapses**: relearning steps + minimum interval hidden when FSRS on + leech threshold/action; warnings correspond to `LapseOptions.svelte`.
- **Display Order**: new card gather order/sort order/new vs review order/interday learning order/review order (different review order option sets for FSRS on/off).
- **FSRS**: default is a one-row toggle only (expands when enabled, matching reference 12-deck-options-2). When on:
  - Desired retention (70–99%, `%` suffix; two scope tabs Preset/Deck, independent: Preset shows the preset value, Deck shows the override or preset; switching does not clear/overwrite each other; when the Deck scope has an override, shows ↺ `deck-options-desired-retention-reset` to clear it; below 80% warns too low, above 95% warns too high).
  - "Help Me Decide (Experimental)" button (`deck-options-fsrs-help-decide`, expands the simulator below).
  - FSRS params textarea (`deck-options-fsrs-params`, placeholder=default params; invalid numbers show a field error + block save; "Restore Default Parameters" `deck-options-fsrs-reset-params`); parameter search input (`deck-options-fsrs-param-search`, placeholder `preset:"<preset>" -is:suspended` or the entered search).
  - "Reschedule cards on change" (globe icon; shows the upstream warning when on); "Check health when optimizing (slower)" (globe icon).
  - "Optimize Current Preset" (`deck-options-fsrs-optimize`, real core `ComputeFsrsParams`: no review history/already optimal/new params/health check pass/fail copy; for an unsaved new preset without an explicit search, prompts to save first); "Evaluate" (`deck-options-fsrs-evaluate`, shown only when core returns `fsrsLegacyEvaluate`, calls `SchedulerService.EvaluateParamsLegacy` and shows log loss/RMSE; current core does not enable that flag, so the button does not appear).
  - Result notice `deck-options-fsrs-optimize-result`; if not optimized for over 30 days, prompts "It has been a while since the parameters were optimized. Consider using the 'Optimize All Presets' button.".
  - "Optimize All Presets" (`deck-options-fsrs-optimize-all`) = save and `UPDATE_DECK_CONFIGS_MODE_COMPUTE_ALL_PARAMS` (closes the whole page on success).
  - "FSRS Simulator (Experimental)" (`deck-options-sim-toggle`) expands inline simulator panel `deck-options-fsrs-simulator`: days to simulate, number of new cards added during simulation, desired retention, daily new/review limits; "Simulate Reviews" (`-sim-run`, SVG chart + summary + table), "Simulate Workload (Help Me Decide)" (`-sim-workload`), "Compute Optimal Retention" (`-sim-optimal-retention`, shows `Estimated optimal retention: xx.xx%` and a below-optimal hint), "Clear Results" (`-sim-clear`); error `-sim-error` (including localized `no cards to simulate`).
  - Historical retention and "Ignore reviews before" are placed in the **Advanced** card per 26.11 (when FSRS is on), and asynchronously call `GetIgnoredBeforeCount` to show "(about) included/total cards will be used for optimizing FSRS parameters".
- **Bury/Audio/Timer/Auto Advance**: each an independent card, fields/defaults/warnings same as the previous implementation + reference screenshots (timer limit >60 seconds warning; Auto Advance float step 0.1, keeping one-decimal format for `0.0`).
- **Easy Days**: always shown (consistent with `EasyDays.svelte`, no longer only when FSRS is on). 7 rows of sliders (0/0.5/1, step 0.5), header "Less/Reduced/Normal", row separators; hidden value text `deck-options-easy-day-value-N` (Less/Reduced/Normal, sr-only, kept for QA/screen readers); warnings for no "Normal" day and reschedule not enabled. Default `easyDaysPercentages` all 7 are 1.
- **Advanced**: maximum interval (warning if <180 days); with FSRS off, 5 SM2 multipliers (two decimals: `2.50/1.30/1.00/1.20/0.00`, matching reference 12-deck-options-4); with FSRS on changed to historical retention (50–100%) + ignore-before date (`<input type="date">`) + ignore info hint; "▶ Custom Scheduling 🌐" collapsible (`deck-options-custom-scheduling-toggle`), expands to global textarea `deck-options-card-state-customizer` + description + upstream warning; submitted with the request as `cardStateCustomizer` on save.
- **Save**: keeps the original request construction (presets sorted by name, currently selected preset last; `limits` as-is; `removedConfigIds`; `fsrsReschedule` submitted only when FSRS is on; preset name validation/param validation); on success `onSaved` (refresh home) then `onClose`.

### 2.2 Intentional differences (listed honestly)
| Item | Upstream | Current implementation | Notes |
| --- | --- | --- | --- |
| Card help | `HelpModal` (title + Carousel sections + manual link) | clicking `?` expands an in-card popover with plain-text FTL help for all fields of the card; field labels keep native `title` tooltips | manual link and sectioned carousel not implemented; copy from upstream Chinese FTL, English auto-mapped via the official FTL dictionary |
| FSRS parameter edit lock | requires 3 consecutive clicks to edit (prevent accidental edits), shows an unlock warning while editing; parameter count must be 0/17/19/21, otherwise alert | directly editable; invalid numbers show a field error and block save, empty=default; param count not restricted before save (left to core validation) | simplified interaction; core still does final validation |
| Restore defaults | `RevertButton` on the right of each field (shown only when different from default) | only FSRS params provide "Restore Default Parameters"; other fields have no per-item reset | core defaults can be restored by cloning/new preset or manual edit; kept in this report |
| Evaluate button | shown when core `legacyEvaluate` is true | `EvaluateParamsLegacy` wired, shown based on `fsrsLegacyEvaluate`; current core does not return true, so not shown in measurements | consistent with 26.11 conditional rendering |
| Simulator | `SimulatorModal` (modal with radio/charts/advanced settings/save-overwrite-preset) | in-card inline panel (not modal), can run review/workload/optimal-retention simulations and show charts and tables | covers core simulation RPCs; advanced "save overwrite preset" and smooth chart toggle not done |
| Daily Limits "applies today" explanation | none (only the value of the currently active scope) | removed the previous "Effective today: …" row and effective read-only row | aligned with 26.11 display |
| Scope override clearing | `ValueTab`: switching to a deeper tab resets previous tabs and disables later tabs (so deck new edits are lost, today override is cleared, cannot keep deck=9 and today=3 together) | three scopes independent, switching tabs does not change data; active scope with an override shows a ↺ clear button (clears only that scope); save can persist deck and today overrides together | fixed per QA feedback (upstream behavior leaks values, e2e requires coexistence persistence); verified with real core |
| Old testids | — | `deck-options-tab-*`, preset sidebar `-preset-*-` (except old input/confirm/delete-confirm names), `-new-limit-reset`/`-review-limit-reset`/`-desired-retention-reset`/`-*-effective`, `-save-to-children` footer button, `-cancel` removed/migrated | see §5 (QA updates e2e) |
| Switching presets | resets limits and card states (`onPresetChange`), desired retention etc. tabs back to initial state | keeps the current deck `limits` (deck-level overrides), the FSRS card uses `key={selected.key}` to reset its internal state/simulator/optimization messages; daily limit active scope inferred from limits on mount | switching presets should not lose edited deck overrides; other behavior equivalent |
| Keyboard/close | back button/Esc | uses `ScreenLayer` (`screen-back` / Esc), no footer cancel button anymore | per standalone full-page requirement |

---

## 3. About

Reference: `core/qt/aqt/about.py`, `forms/about.ui`, `core/ftl/qt/about.ftl`, `22-about.png`.
- Size 800×664 (measured); `about-dialog` / `about-content`; logo 234px centered; copy order: Anki® intro → AGPL explanation → **version 26.11 (3bd44804)** / Anki core version `25.06` / runtime environment: Browser / WebAssembly (pure frontend, no installation) → visit website → author lead-in → contributors → contribution hint → thanks → copyright.
  - Version line uses the 26.11 official build hash `3bd44804` (`UI_BUILD_HASH`, consistent with the reference image).
  - Core version comes from the real core (`GetDeckConfigsForUpdate`/core init version) and strips trailing empty parentheses: `25.06 ()` → `25.06`; non-empty parentheses are kept (e.g. `25.06 (abc1234)`).
  - Environment line keeps real browser/WASM info, does not fake Qt/Python versions.
- **Contributors**: `aboutData.ts` regenerated from the full `allusers` tuple in `core/qt/aqt/about.py` (143 people), sorted by Python `sorted()` (consistent with reference image: `AMBOSS MD Inc., Aaron Harsh, Abdo, Adnane Taghi, … 余时行, 叶峻峣, 学习骇客, 赵金鹏, 黃文龍, 🦙 (siid)`), ending with ", et al."; non-ASCII escaped as `\uXXXX` (including surrogate pairs).
- Bottom "Copy Debug Info" (`about-copy-debug`, debug info includes `Anki 26.11 (3bd44804) (Anki Web NG 0.1.0)`, normalized core version, UA/Language) + green check "OK" (`about-ok`); copy result status `about-copy-status`. Under headless http the clipboard API may be unavailable, showing "Copy failed. Please select the text and copy it manually." (works in real https/localhost).
- Not done: upstream About is WebView rich text (paragraph spacing/italics/link layout); we approximate with plain-text paragraphs + CSS; full fields of copy debug info (addons/profiles etc.) are not applicable to the browser version.

---

## 4. Profiles

- 423×356 (`profiles-dialog`): list/new changed to "Add"; empty list hint `Click "Add" to create a profile.`; buttons Open/Add/Delete/Close; testids kept `profile-row-*`, `profiles-open/add/delete/close`, `profile-add-*`, `profile-delete-*`. Not changed in this round.

---

## 5. testid change list (QA please sync e2e)

**Preferences**
- Removed: `preferences-save` (save button removed; click `preferences-close` to close, functional changes save immediately + flush on close).
- Changed: `pref-zoom` from `<select>` to `<input type="number">` (value 50–300, step 10; no preset steps anymore); language row hint removed.
- Added: `pref-zoom-up`, `pref-zoom-down`; `pref-reset-window-sizes` changed from disabled to enabled button (behavior: reset zoom/window local preferences to 100%); `pref-auto-sync` (automatic sync, local keys `ankiweb-ng.sync.autoOnOpen/autoOnClose`), `pref-check-updates` (local key `ankiweb-ng.checkUpdates`), `pref-check-addon-updates` (read-only disabled).
- Semantic changes: `pref-sync-media` is now persisted by sync-ui `setSyncPrefs({syncMedia})` (`ankiweb-ng.sync.syncMedia`, default on); `pref-sync-media-log` is enabled and opens `dialog-sync-media-log` (close button `sync-media-log-close`).
- Unchanged: `preferences-dialog`, `preferences-help`, `preferences-close`, `preferences-tab-{display,review,editing,sync,backups,thirdParty,experimental}`, `pref-language`, `pref-video-driver`, `pref-theme`, `pref-hide-top-bar`, `pref-hide-bottom-bar`, `pref-reduce-motion`, `pref-minimalist`, and existing review/editing/sync/backups testids.

**Deck Options**
- Added:
  - Top: `deck-options-topbar`, `deck-options-preset-select`, `deck-options-save-menu`, `deck-options-save-menu-popover`, `deck-options-error`.
  - Preset menu/modal: `deck-options-preset-add`, `-preset-clone`, `-preset-rename`, `-preset-delete`, `deck-options-save-to-children` (menu item, not footer button), `deck-options-prompter`, `deck-options-preset-name`, `-preset-confirm`, `-preset-cancel`, `-preset-delete-text`, `-preset-delete-confirm`, `-preset-delete-cancel`.
  - Cards: `deck-options-card-{daily,new,lapses,order,fsrs,bury,audio,timer,auto-advance,easy-days,advanced}`, `deck-options-help-<card>`, `deck-options-help-pop-<card>`.
  - FSRS/Advanced: `deck-options-fsrs-help-decide`, `-fsrs-evaluate`, `-fsrs-optimize-all`, `-fsrs-reset-params`, `-sim-toggle`, `-custom-scheduling-toggle`, `-fsrs-param-search` (kept), `-fsrs-params` (kept), `-fsrs-optimize`, `-fsrs-optimize-result`, `-fsrs-reschedule`, `-fsrs-health-check`, `-sim-*` all kept.
- Removed/migrated:
  - `deck-options-cancel` (use `screen-back` / Esc to exit), `deck-options-tab-{daily,new,lapses,order,fsrs,advanced}`, old preset sidebar testids (e.g. `deck-options-preset-<id>`; now selected via the preset dropdown `deck-options-preset-select` option value `id:<id>` / `new:<n>`), `deck-options-save-to-children` no longer permanently visible (inside the Save ▾ menu).
  - Effective read-only rows: `deck-options-new-limit-effective`, `-review-limit-effective`, `-desired-retention-effective` removed (effective values are no longer shown separately, only in the corresponding scope input).
  - `getByRole("tab", { name: /FSRS/ })` no longer exists (card flow); scope tabs are now `role="tab"` with `aria-selected`: `deck-options-{new,review}-limit-scope-{preset,deck,today}`, `deck-options-desired-retention-scope-{preset,deck}`.
- **Scope clear buttons (restored/added per QA feedback; conditionally rendered)**: `deck-options-new-limit-reset` (shown when the Deck/Today Only scope has an override, clears that scope override), `deck-options-review-limit-reset`, `deck-options-desired-retention-reset` (shown when the Deck scope has an override). They do not appear until clicked, so the reference layout of fresh scenarios is unchanged.
- Semantic changes (testid kept but condition/position changed):
  - `deck-options-graduating-good` / `-graduating-easy` / `-minimum-lapse` render only when **FSRS is off**; `deck-options-historical-retention` / `-ignore-before` render only when **FSRS is on** (inside the Advanced card).
  - `deck-options-easy-days` / `deck-options-easy-day-0..6` / `-easy-day-value-0..6` always render (also with FSRS off); value text changed to `sr-only` (still `toHaveText`-able).
  - `deck-options-fsrs` is still a toggle `<input type="checkbox">` (keeps `checked` semantics); `deck-options-new-ignore-review-limit`, `deck-options-apply-all-parent-limits`, and all bury/audio/timer/auto-advance/advanced field testids are kept and still attached to the actual `input/select/textarea`.
  - In-card input height 24px, dropdown/input values are `fill`-able; `deck-options-fsrs-params-text` is still a textarea (`deck-options-fsrs-params`).

**About**
- testids not removed: `about-dialog`, `about-content`, `about-core-version`, `about-contributors`, `about-copy-debug`, `about-copy-status`, `about-ok`.
- Text changes: `about-core-version` text changed from `25.06 ()` to `25.06`; version line becomes "Version 26.11 (3bd44804)"; contributors start with "AMBOSS MD Inc., Aaron Harsh, Abdo…", 143 people in total.

---

## 6. i18n

- `node scripts/i18n-extract.mjs --area options` → **missing en-US: 0**.
- Keys added and translated this round: preset count embedding `used by {0} decks` (maps to official FTL `deck-config-used-by-decks` → `used by {decks} decks`), save menu/preset modal/validation errors, card help merged copy, random insert V3 hint, evaluation result/evaluating, new search no-cards hint, preferences spinbox/reset window sizes/language close notice, interface scale and language titles, etc. (see `src/i18n/dict/en-US/options.json`).
- Contributor names continue to use `\uXXXX` escapes and are not extracted as pending copy.
- Old unused keys (if still present in options.json) do not affect extraction; missing 0.

---

## 7. Verification

- `npx tsc -p tsconfig.app.json --noEmit`: **0 errors** (whole project).
- `pnpm build`: **success** (dist generated).
- Real wasm core + real Chromium (Vite dev server temporary ports 4291+/4311+/4321+, HMR=false; test scripts deleted after execution, servers closed, no leftovers):
  - **Scope independence special test (real core + browser, QA reproduction sequence)**: initial preset scope `new-per-day=20`; deck scope=20 → fill 9; Today Only (no today override) shows effective 9 → fill 3; switch back to Deck shows 9 (not polluted by 3); Today Only shows 3; switching to Preset shows 20 without losing overrides; switching back to Deck 9 / Today Only 3 still there. Review limit same sequence: deck 200→50, today shows 50 → fill 30, back to deck=50, today=30, preset=200, no leakage across tabs. Desired retention: deck 90→85, switching to preset still 90, editing preset 92 does not change deck 85, after ↺ clear deck shows 92; switching back to preset restores 90. ↺: clearing deck override only affects deck (today still 3); clearing today override falls back to the effective value and does not create a deck override; warnings computed from the effective value (today new=3 / review today=20 → "If 3 new cards are added per day, the review limit should be at least 30."; no warning when review today=30). Save → close → reopen: initial scope=Today Only (new=3), switch to deck=9, preset=20; review today=30, deck=50; FSRS on; desired retention deck=85, preset=90 (all persisted together). After clearing the today override again, save and reopen: initial scope=Deck (9), Today Only shows effective 9 and no ↺ (today was not written as an override). Also regression: full suite (preset CRUD, save to subdecks, FSRS, simulator, help, custom scheduling, Esc) passes; no console/page errors.
- **Deck Options** (`DeckOptionsDialog` refactor): `window-deckOptions` measured 800×800; card titles and order exactly equal the 11 cards; top preset text `System Default (used by 1 deck)`; card `?` help popover opens; scope tab semantics (see special test above: deck/today independent and persisted together; ↺ clears active scope override); after save the window closes; reopen: deck overrides persisted and initial active scope determined by the innermost override; preset cloning (copy config, name "… copy", name validation empty/duplicate), rename, delete (default preset not deletable, delete saved one, after delete returns to System Default), add default config; after save to all subdecks reopen: cloned preset selected with FSRS globally on, `useCount` updated; with FSRS on params/search/optimize/simulator appear, optimize current preset (new preset save-first notice; saved with no history → "No review history found…"); simulator reviews (60 days/20 new cards → total reviews 105/new 20/time 40 min/ending 19.2 cards, SVG+table), workload (70%–99% table), optimal retention (93.67%), clear results; ignore-before date → shows "(about) 0/0 cards will be used for optimizing FSRS parameters"; historical retention/ignore-before only in the Advanced card when FSRS on; with FSRS off restores the 5 SM2 multipliers (`2.50/1.30/1.00/1.20/0.00`) and Easy Days still shows; custom scheduling expands the textarea; invalid params block save and show an error bar; Esc/back exits; no console/page errors throughout.
  - **Preferences**: footer only "Help" "Close", no `preferences-save`, no old explanation paragraph; centered notice "Some settings will take effect after restarting Anki"; `pref-zoom` is a number input initially 100%, up/down buttons 100→110→90, `fill("125")` applies 125%, "Reset Window Sizes" is an enabled white-background blue-border button and restores 100%; on the Review page, toggling `pref-show-intervals` auto-writes to core within 1 second (read back on close/reopen), and closing immediately after a change flushes first then closes; no console/page errors.
  - **About**: 800×664; version line "Version 26.11 (3bd44804)"; `about-core-version`=`25.06`; 143 contributors, starting with AMBOSS MD Inc., ending with 🦙 (siid) and ", et al."; `about-copy-status` appears normally; `about-ok` closes; no console/page errors.
  - **i18n**: options missing 0.
- Self-check screenshots (`docs/audit/shots/options/`):
  - `deck-options-top.png` (Daily Limits/New Cards/Lapses), `deck-options-fsrs.png` (FSRS on), `deck-options-fsrs-sim.png` (simulator workload+optimal retention), `deck-options-easy-days.png`, `deck-options-advanced.png` (custom scheduling expanded)—all `window-deckOptions` 800×800 element screenshots.
  - `preferences-display.png` (750×710, with spinbox and reset button), `preferences-review.png`, `preferences-sync.png`, `about.png` (800×664), `profiles.png` (423×356).
- **Full e2e not run** (per instructions, QA runs it); affected old e2e points are listed in §5: `e2e/preferences-options.spec.ts` / `e2e/i18n-theme.spec.ts` `preferences-save` clicks, `e2e/options-extra.spec.ts` `getByRole("tab",{name:/FSRS/})`, `deck-options-tab-fsrs`, `deck-options-easy-day-value-0` (still exists but sr-only, `toHaveText` still works), `deck-options-new-limit-reset`, and old `options.md` records.
---

## 8. Full viewport / multi-window / remaining detail fixes (latest phase)

### 8.1 Full-viewport responsive
- **Deck Options** (`src/features/options/options.css` end "full-viewport / wide-window responsive layout" section + `DeckOptionsDialog.tsx` two-column wrapper + topbar inner):
  - Align with upstream `core/ts/routes/deck-options/DeckOptionsPage.svelte`: `Container breakpoint="sm"` max-width breakpoints (<576 100%; ≥576 540; ≥768 720; ≥992 960; ≥1200 1140; ≥1400 1320; 4px left/right gutter) applied to both the top preset bar content (`.opts-config-topbar-inner`) and the card grid (`.opts-config-cards`).
  - `≥992px` two columns (upstream `bp.with-breakpoint("lg")`): column 1 = Daily Limits/New Cards/Lapses/Display Order/FSRS; column 2 = Bury/Audio/Timer/Auto Advance/Easy Days/Advanced; gap 20px; `<992px` single column with unchanged order (all column 1 then all column 2).
  - Card rows match upstream `Row --cols={13}` / `Col --col-size={7|6}`: `minmax(0,7fr) minmax(0,6fr)` + 12px gutter (measured control/label = 0.857); `EnumSelectorRow breakpoint="md"` "Insertion Order" and "Leech Action" stack at <768px (`.cfg-row--md`); simulator rows use the same ratio.
  - Card padding adjusted to upstream `TitledContainer` `16px 28px 14px 20px`; top bar height 40px, outer background `--win-app-bg`, bottom edge 1px `--border`.
  - Measured (real core + browser):
    - `?popup=1` standalone window: at viewport 1280×840 / 1600×1000 `window-deckOptions` = 1280×840 / 1600×1000 (from 0,0, no OS title bar/no return bar); top bar content width 1140 / 1320; column widths 560/560 and 650/650; `Daily Limits` and `Bury` share the same y/row; row label/control = 268/230 and 317/271 (0.857); 11 cards in official order; `documentElement.scrollWidth === innerWidth`, no horizontal overflow in the scroll container; cards scroll vertically inside `.opts-config-scroll` (scrollH 1581 > clientH 800/960); after FSRS on the params textarea is 510/600 wide and does not overflow the column.
    - Popup window opened via the real main-window gear: URL `/deck-options?deck=1&popup=1`, default 950×900 gives single-column container 720px (measured card 720), after test resizing to 1600×1000 immediately becomes two columns 650/650, container 1320, frame 100vw×100vh.
    - `?windows=inapp` fallback: `.screen-nav` 34px return bar + `window-deckOptions` 1280×806 filling the remaining viewport; top bar 1140, two columns 560/560; Esc returns to the main window.
  - Usability: preset modal supports Esc closing only the modal (no longer closes the whole page; measured modal disappears, screen remains) and click-overlay close; card help popover adds "Open Manual" link (`https://docs.ankiweb.net/deck-options.html`).
- **Preferences**: `Dialog width="min(1000px, 94vw)" height="min(860px, 90vh)"`; `.opts-prefs__body` flex column + `.opts-prefs`/`.opts-tabs`/`.ui-tabs__panel` flex-stretch and scroll inside the panel; tabs centered (1280/1600 measured tabs center = dialog center); row label 45% / control 1fr, controls (language/content dropdown, spinbox, reset button) stretch to 503/936px in wide dialogs (old max-width 340 removed); review page two columns are 458px each in a 1000px dialog; sync page content panel 962×622. Measured 1280×840 → 1000×756, 1600×1000 → 1000×860.
- **About**: `Dialog width="min(880px, 94vw)" height="min(760px, 90vh)"`; `.opts-about__body` flex + `.opts-about` internal scroll (1280×840 → 880×756, 1600×1000 → 880×760; content width 878px, 143 contributors wrap automatically, content 774px scrolls within the 714/718px visible area).
- **Profiles**: `width="min(423px, 94vw)" height="min(356px, 88vh)"` (natural content size, shrinks automatically on small viewports; list scrolls internally).
- **Compatibility export** `DeckOptionsDialog` (not used by App): changed to `min(960px,94vw) × min(900px,90vh)`.

### 8.2 Remaining Preferences items
- "Automatically sync on profile open/close" (`pref-auto-sync`): enabled; checked = sync-ui `autoOnOpen && autoOnClose`, toggling → `setAutoSyncPrefs({autoOnOpen:v, autoOnClose:v})`; measured writes `ankiweb-ng.sync.autoOnOpen/autoOnClose` as "0"/"1" and reads back correctly.
- "Synchronize audio and images" (`pref-sync-media`): bound to sync-ui `syncPrefs.syncMedia` (`setSyncPrefs`); "Sync Now" uses the same value; measured writes `ankiweb-ng.sync.syncMedia`.
- "Media Log" (`pref-sync-media-log`): enabled; `onClick={() => openMediaLog()}` → opens `dialog-sync-media-log` (title "Media Log", `sync-media-log` area, `sync-media-log-close`); preferences stays open underneath; measured pass.
- "Check for Program Updates" (`pref-check-updates`): local preference enabled, default on; writes `ankiweb-ng.checkUpdates` ("1"/"0"), persists off after reopen; exports `getCheckUpdatesPref/setCheckUpdatesPref/CHECK_UPDATES_STORAGE_KEY` (`@/features/options`) for startup/auto-check logic. "Check for Add-on Updates" (`pref-check-addon-updates`): read-only disabled + title explaining the browser has no add-on store/auto-update.
- "Video Driver" "Style": remain read-only + title explanation.
- Kept undone: periodic media sync / force one-way / timeout (sync-ui has no API, read-only + explanation); language switch confirm dialog (now full page reload on closing preferences, no confirm dialog); answer keys/spacebar evaluation only stored in localStorage, reviewer wiring owned by study-ui.

### 8.3 About / Profiles / others
- Copy debug info: first `navigator.clipboard.writeText`, on failure falls back to a temporary textarea + `document.execCommand("copy")`; headless Chromium measured shows "Copied to clipboard".
- About/Profiles/Deck Options other visuals and logic keep earlier fixes (version 26.11 (3bd44804), core 25.06, 143 contributors in Python sorted order, real environment line).
- Cross-module closed loop (web-shell):
  - `src/ui/Window.tsx` Dialog Escape/Tab changed to be handled only by the topmost `.ui-dialog-layer` (later-opened wins): Preferences→Sync tab→Media Log, first Esc closes Media Log, second closes Preferences (re-checked).
  - Startup auto-update check wired (see §1.2 "Check for program updates" row).
  - Deck Options: help still an in-card popover (+ manual link) instead of the official sectioned HelpModal; FSRS params have no "3 consecutive clicks to unlock"; per-field Revert button only for FSRS params; simulator is an inline panel rather than a modal; evaluate button hidden per core `fsrsLegacyEvaluate`. Kept as low-priority interaction differences.
  - (Closed) startup auto-update check wired by web-shell via `runAutoUpdateCheck()` reading `getCheckUpdatesPref()`; Dialog top-layer Esc fixed by web-shell in `src/ui/Window.tsx`.

### 8.4 Verification (this phase)
- Full flow at 1280×840 and 1600×1000 (real wasm core + Chromium, Vite dev server temporary ports 4381/4411+/separate cacheDir; scripts not committed):
  - 1280×840: 21 items PASS (standalone window 100vw×100vh, container 1140/two columns 560, row ratio 0.857, no horizontal overflow, internal scroll, FSRS expanded, modal Esc, Preferences 1000×756/panel stretch/tabs centered/controls stretch, check-updates local preference, review two columns, auto-sync+media, media log dialog, preferences persist after reopen, About 880×756/143 people/copy success, no console errors).
  - 1600×1000: 21 items PASS (container 1320/two columns 650, Preferences 1000×860, About 880×760, etc. same as above).
  - Multi-window: real popup (`950×900` → single column 720; resize 1600×1000 → two columns 650/650) and in-app fallback (34px return bar + 1280×806, two columns 560) pass; popup is standalone (no return bar), in-app Esc returns.
- `npx tsc -p tsconfig.app.json --noEmit`: 0 errors in options files (whole project had only transient errors from parallel sync-ui `__harness.tsx` editing at snapshot time, rechecked afterwards); `pnpm build` see final retest (passed on retest after the same transient failure); `i18n-extract --area options` missing 0.
- New screenshots (`docs/audit/shots/options/`): `deck-options-1280x840.png`, `deck-options-1600x1000.png`, `deck-options-1600x1000-fsrs.png`, `deck-options-popup-1600x1000.png`, `deck-options-inapp-1280x840.png`, `preferences-1280x840.png`, `preferences-1600x1000.png`, `preferences-review-1600x1000.png`, `preferences-sync-1600x1000.png`, `sync-media-log-1280x840.png`, `about-1280x840.png`, `about-1600x1000.png`; original 800×800 / 750×710 / 800×664 reference-size screenshots retained.
