# UI model: full viewport + standalone browser windows (new) + no Windows simulation

Date: 2026-12-18 (phase 2 additions: maximized layout / multi-window / layout wrap-up). Owner: web-shell.

## 1. Background and user requirements

- Do not simulate Windows windows (no title bar/minimize/maximize/close/drag/stacking/window shadow); reproduce the Anki **client-area content** 1:1 only.
- **New phase requirements**: the reference client-area size is no longer strictly fixed; lay out maximized to the browser window; Add/Browse/Stats/Deck Options open in **standalone new browser windows** by default (more usable); continue fixing remaining layout deviations.

## 2. New model overview

| Mode | Trigger | Root component | Back bar | Size | Close behavior |
| --- | --- | --- | --- | --- | --- |
| Main window | `/` (default) | `MainWindow` | — | fills viewport (1280×840 is the reference baseline; layout centered/adaptive) | — |
| Standalone window (popup) | UI click (toolbar/menu/hotkey/gear/stats chart/more copies, etc. go through `openWindow`) → `window.open("/add?popup=1"…)`; or directly visiting a `?popup=1` deep link | `ScreenLayer` only (`.screen-layer.is-standalone`) | **None** (the browser window has its own close) | `.screen-frame` = 100vw×100vh | `store.closeWindow` calls `window.close()` when closing the last screen; on failure falls back to `location.replace("/")` after 150ms |
| In-page screen (in-app) | Deep links `/add /browse /stats /deck-options` (not popup); `window.__ankiUi.navigate`; automatic fallback when popup is blocked; forced modes like `?windows=inapp` | `ScreenLayer` (`.screen-layer` + `.screen-nav`) | Top slim back bar **34px** (`data-testid="screen-back"`) | `.screen-frame` = 100vw × (100vh−34px) | Returns to main window on close; Esc closes; browser Back/Forward route sync |

Key points:
- `ScreenLayer` still uses `windowRegistry` (`src/shell/windows/registry.tsx`), but **fixed width/height has been removed** (`WindowDefinition` only has `component` and `title(params)`); `.screen-frame` uses `display:flex; flex-direction:column; width/height:100%; min-width/min-height:0`, direct children `flex:1 1 auto; min-width/min-height:0; height:100%`, and each feature panel (Add/Browse/Stats/DeckOptions) scrolls/stretches internally.
- `src/shell/windows/windows.css` keeps only `.screen-layer/.screen-nav/.screen-stage/.screen-frame` styles (88 lines); old Windows window content styles (.add-window*/.browse-toolbar*/.stats-window*/.stats-card--wide/.stats-today/.stats-kv/.stats-legend/.deck-options* etc., about 560 lines) are all deleted (feature modules use their own CSS).
- `src/ui/Window.tsx`'s `ChildWindow/WindowTitleBar` components are exported only for legacy references from `features/browse/BrowserWindow.tsx`; the App no longer uses them; `ui/window.css` and `windows.css` have no window title bar/drag styles; `--win-*` tokens removed (see `docs/audit/shell.md` §12.3).
- `src/styles/tokens.css` aligned to `src/generated/original-tokens.json` (91/91 hex match + 9 color.scale conversions + 42 official tokens added, including `--flag-1..7`, `--state-suspended/marked`, etc.).

## 3. New browser windows (`src/app/screenRoutes.ts` + `store.openWindow`)

### 3.1 URL routes and parameters
- `/add`: `?deck=<id>&copyNote=<id>&popup=1` → params `{ deckId?, copyNoteId? }`
- `/browse`: `?search=<query>&popup=1` → params `{ initialSearch }`
- `/stats`: `?search=<query>&days=<n>&popup=1` → params `{ search?, days? }`
- `/deck-options`: `?deck=<id>&popup=1` → params `{ deckId }` (defaults to current deck; popup URLs always include `deck`)
- Extra parameters other than browse/stats (e.g. browse's `params.search`) normalize to `search` when serialized; `copyNoteId` serializes as `copyNote`.
- Session flag: when the current page has `?mock`, new popup window URLs also append `mock` (demo/test only); in-page URL sync preserves `mock` and `windows` parameters (valueless `?mock` stays without `=`).

### 3.2 Window names and sizes (`screenRoutes.ts`)
- Window names: `anki-add` / `anki-browse` / `anki-stats` / `anki-deck-options-<deckId>` (`window.open` reuses and focuses the same target; different decks get different windows).
- Target sizes: add 900×750, browse 1300×900, stats 950×900, deckOptions 950×900; clamped to `screen.availWidth/Height` minus 24px margins (min 320×240), centered using `availLeft/availTop`; features string `popup=yes,resizable=yes,scrollbars=yes,width,height,left,top`.
- If `window.open` returns `null` (popup blocked/unsupported) → automatically fall back to the in-page `ScreenLayer` stack (no feature loss; URL syncs to the route path).

### 3.3 `openWindow(kind, params?, options?)` semantics (`store.ts`)
- Default: standalone browser window (URL/name/features above); the main window keeps its current screen and does not change URL; return id unchanged (`"add"|"browse"|"stats"|"deckOptions:<deckId>"`).
- Conditions forcing in-page (any): `options.inApp === true` (used by deep-link boot, `window.__ankiUi.navigate`, popstate), URL `?windows=inapp`, `localStorage["ankiweb-ng.windows"] === "inapp"`, `window.__ankiForceInAppWindows === true`.
- Calling `openWindow` **inside a popup** (e.g. stats popup clicking a chart→browse, add→edit note→browse) likewise opens a new browser window (allowed by user gesture); if blocked, opens in the in-page stack within that popup. `standalone` boot/deep links use `inApp` to stay single-screen.
- `state.standalone`: the store reads `?popup=1` on creation and pre-populates the window (renders `ScreenLayer` on the first frame); in standalone mode `App` does not render `MainWindow`, does not sync URL/popstate, does not intercept Esc (left to the content component), and sets the document title to `<screen name> - Anki`.
- `closeWindow`: in standalone mode closing the last screen closes the browser window (`window.close()`; if still alive after 150ms, `location.replace("/")`); non-standalone behavior unchanged.
- Old paths like `setView("deckOptions")`: go through `openWindow` defaulting to popup; `DialogKind` and `__ankiUi` contracts unchanged.

### 3.4 Multi-window data sync (not relying on SharedWorker events)
- In every window (main and popup), listen to `window focus`, `document visibilitychange(visible)`, and `storage` (key `ankiweb-ng.data-changed`): after a 450ms throttle, call `store.refreshAll()` (deck table/counts/sync status; in overview view also increment `studyRefreshKey` to reload overview data); **never touch** Add/Browse local input fields or interrupt an in-progress review.
- Popups write a `localStorage` broadcast signal on `pagehide`; when a popup closes or the user switches back to the main window, focus/visibility triggers a main-window refresh (measured: after adding a note in a popup and closing it, main-window `deck-count-new-1` goes 0 → 1).
- Multiple windows share one core through core-runtime's SharedWorker (enabled by default); popups attach directly to the same profile (measured `window.__anki.getState().profileId === "default"`, shared collection). Without SharedWorker, falls back to a dedicated worker + the existing lock screen.

### 3.5 Escape/test parameters summary
| Parameter | Effect |
| --- | --- |
| `?popup=1` | Current page as a standalone window (renders only that screen, no back bar, closing closes the window) |
| `?windows=inapp` | All UI-opened screens are forced to the in-page ScreenLayer (old e2e / embedding/regression) |
| `localStorage["ankiweb-ng.windows"]="inapp"` | Same, persistent force |
| `window.__ankiForceInAppWindows = true` | Same, runtime switch |
| Deep links `/add /browse /stats /deck-options` (no popup) | Launches directly as an in-page screen (inApp default), back bar/URL/Back work normally |
| `window.__ankiUi.navigate(screen, params)` | Always an in-page screen (same as old behavior) |
| `window.__ankiUi.openDialog / refresh`, `?dialog=...`, `?view=...`, `?window=...` | Kept compatible (`window=...` deep links open via the in-page stack) |

## 4. Other phase wiring

- **Sync (sync-ui)**: `AppToolbar`'s sync button and the `Y` hotkey now call `syncAction()` (no longer opening the old sync dialog directly); the App root mounts `<SyncOverlay/>`; `subscribeSyncEvents(ev.type==="synced")` → `refreshAll()`; the main window (not popup) calls `autoSyncOnOpen()` once after mount and `autoSyncOnClose()` on `pagehide` (popups do not trigger it); the main-window deck-browser bottom bar mounts `<SyncStatusIndicator/>` (hidden per reference 01/03 when idle and no phase; shows progress + abort while syncing/completed/error). `DialogKind "sync"` deep-link compatibility kept.
- **Plugins**: `DialogKind "addons"` + `DialogLayer` renders `<AddonsDialog open onClose={closeDialog}/>`; Tools→Plugins menu, `Ctrl+Shift+A`, and `actions.addonsAction` now call `openDialog("addons")`; after mount the App calls `initPlugins()` once per window.
- **Restore Backup (extraDialogs)**: main entry changed to a hidden `<input type="file" accept=".colpkg,.apkg" data-testid="restore-backup-file">` + "Choose Backup File…" button → after selection shows a confirmation prompt (`restore-backup-confirm`) → clicking "Restore" writes to `/anki/backups/restore-upload-*.colpkg` and replaces the collection via `ImportCollectionPackage` (on failure keeps the dialog showing the error); the existing "Saved backups" list remains as a second entry (`restore-backup-ok`/`restore-backup-refresh`). With multiple windows, `closeProfile` yields a profile locked prompt (safe, data unchanged).
- **Check Database (extraDialogs)**: first `CollectionService.CreateBackup({backupFolder:"/anki/backups", force:true, waitForCompletion:true})` (failure does not block), then `CheckDatabase`, aligning with `dbcheck.py`'s backup-first order; result message box 460 wide, only a default "Close"; message "Database checked, no problems found.".
- **Empty Cards**: with no empty cards the dialog still shows (e2e depends on `empty-cards-none`; original 25.06 only shows a tooltip); with empty cards, note checkboxes/delete logic kept, see `docs/audit/shell.md`.
- **Automatic update check (options localPrefs)**: Preferences "Check for updates" (`ankiweb-ng.checkUpdates`, default on) is read at main-window startup: after `App` mounts (non-popup) it calls `runAutoUpdateCheck()` (`CheckUpdatesDialog.tsx` extracts shared `requestLatestRelease`) — 24h throttle (`ankiweb-ng.checkUpdates.last`), on a new version `notify("Found new version Anki {version}.", "info")`, failures silent; skipped when offline, popup, or automated (`navigator.webdriver`); manual Help→Check for Updates remains unconditional and unchanged.
- **Plugin events/API (plugins)**: `window.__ankiUi` adds `notify(text, tone?)` (via ToastHost) and `openWindow(kind, params?)` (types synced to `src/vite-env.d.ts`); `initPlugins()` emits `main:ready {view}` once after resolving; opening a main-window screen/in-page screen/popup emits `screen:opened {screen, params}` (`window.ankiWebPlugins?.emit`).
- **Multi-layer dialog Esc (`src/ui/Window.tsx`)**: the Dialog's document keydown handles Escape/Tab only when its own layer is the last `.ui-dialog-layer` in the DOM — the most recently opened top layer goes first (measured: media log layered over preferences; first Esc closes media log, second closes preferences).
- **Shared menu (`src/ui/Menu.tsx`/`menu.css`)**: submenus get viewport flipping — when the natural right-side position overflows the viewport's right edge it flips to the left of the parent menu (`right:100%`); when overflowing the bottom edge it moves up and keeps `top≥4` (any nesting depth, covering More→Flag, Browse right-click Flag, etc.); top-level/right-click menus keep viewport clamping; overly tall menus without submenus get `max-height:calc(100vh-8px); overflow-y:auto` (panels with submenus do not clip them). Measured 1280×840: More menu [1059..1271], flag submenu flips to [879..1059]; at 640×380 the submenu stays in the viewport.

## 5. Layout wrap-up (1280×840 measured vs reference 03/04/05)

| Item | Reference (measured pixels) | Current implementation | Conclusion |
| --- | --- | --- | --- |
| Menu bar text | File 14..49, Edit 66..104, View 121..160, Tools 181..215, Help 232..272 | 15..49, 67..105, 123..161, 184..216, 235..273 | +1~+3px per item (Linux Chromium vs Windows Qt fonts/metrics); no further adjustment (source padding already matches main.ui/reference) |
| Deck table | Border x=381..898 (left/right), top 86, header divider 129, bottom 200; i.e. width 518 | border 381..898, 86 / 129 / 200 | **Pixel-identical** (changed 517→518 this round) |
| Table column text | Deck 400..428, New 665..701, Learn 730..773, To Review 795..833 | 399..427, 663..699, 729..751/759..773, 795..823 | ≤2px (font metrics) |
| Today row | text center y≈255 | 250..260 | Consistent (font height difference) |
| Bottom buttons (deck browser) | top/bottom 787/823 (height 36), inner 528..593 / 616..681 / 704..769, group center x≈648 | 787..823, inner 528..593 / 615..680 / 702..767 (group center 648) | Top/bottom/first button exact; latter two buttons ±1–2px (font metrics); button height 36 (lead's earlier "34px/y=791" was a visual estimate error; measured reference 03/04 is 36px/787, bottom-bar left inner padding corrected to 32px per measurement so group center is 648) |
| Bottom buttons (review) | Edit x=9..90, y=791..827; More right-aligned; Show Answer centered | Edit [9,791,82,36] ✓; More [1189,791,82,36]; Show Answer [599,793,82,36] | Aligned (top pill, white background from y=20, bottom bar 68px — see `docs/audit/shell.md` §5) |
| Dialogs | natural size; small prompt 400/~96 etc. | global `.ui-dialog` `max-width:95vw; max-height:92vh` + body internal scroll; large windows keep natural width centered (measured 1600×1000 create-deck still 400×94); 360-wide viewport clamps to 336 (95vw) | Aligned |
| Main window adaptive | fills any viewport (reference baseline 1280×840) | measured 1600×1000 `main=[1600,1000]`, deck table center 800, width 518 | Aligned |

Remaining unavoidable differences: Linux Chromium vs Windows Qt font rendering/glyph-width metrics cause 1–3px jitter in text start positions and button widths; ClearType colored subpixel edges in the reference screenshots cannot be reproduced in environments without subpixel rendering. Full e2e not run (unified by QA).

## 6. Test impact (for QA / API changes)

1. **UI clicks open new browser windows by default**: `toolbar-add/browse/stats`, menu/hotkey `A/B/T/O`, deck gear→Options, stats chart/count table→Browse, `openWindow(...)`, etc. now default to `window.open` new windows; the main window no longer shows the in-page ScreenLayer. Playwright needs `page.waitForEvent("popup")` / `context.pages()` to operate on the new page.
2. **Old regression (in-page)**: add `?windows=inapp` to navigation URLs (e.g. `gotoApp(page, "/?windows=inapp")`) or set `localStorage['ankiweb-ng.windows']='inapp'` / `window.__ankiForceInAppWindows=true`; then `toolbar-*` clicks still open in-page (`.screen-layer` + `screen-back` + `window-<kind>`, size = viewport − 34px back bar), old in-page assertions mostly work (except layout size changes and removed title bar).
3. **Deep links and API**: directly visiting `/add?deck=1`, `/browse?search=...`, `/stats`, `/deck-options?deck=1` still gives an in-page screen; `window.__ankiUi.navigate("browse")` is still in-page; `window.__ankiUi.openDialog/refresh` unchanged.
4. **Popup deep links**: `/add?popup=1&deck=1&copyNote=2`, `/browse?popup=1&search=...`, `/stats?popup=1`, `/deck-options?popup=1&deck=1` open directly as standalone windows (no back bar, no main window, 100vw×100vh).
5. **Close**: Add close / Stats close / DeckOptions cancel/save in a popup → closes the browser window (`window.close()`, fallback navigates to `/`); Browse has no close button, use the browser window close. Esc inside a popup does not close the window (handled by components); in-page Esc still goes back.
6. **sync-status duplication**: when both main-window bottom bar `[data-testid="sync-status"]` and the old sync dialog's `[data-testid="sync-status"]` exist (`?dialog=sync` / old flow), e2e should scope the query (e.g. `dialog.getByTestId("sync-status")`); the new `syncAction` background sync flow does not open the full sync dialog, only the main-window indicator exists. The toolbar sync button now opens the login dialog (`dialog-sync`, 250×203) when not logged in, and syncs in the background directly when logged in (no dialog).
7. **New testids**: `screen-nav`, `restore-backup-file`/`restore-backup-choose-file`/`restore-backup-confirm`/`restore-backup-refresh`, `dialog-addons`/`plugin-close`; `app-root`/`screen-layer` gain `data-standalone="1"`. Kept: `screen-layer`, `screen-back`, `window-<kind>`, `main-window`, etc. — all old testids.
8. **e2e plugins**: `Menu→Plugins` / `Ctrl+Shift+A` now opens `dialog-addons` (no longer a toast).
9. **Restore/Check database**: `Check Database` now writes a backup to `/anki/backups` on first open (the list gains a file); the `Restore Backup` dialog's main entry is file selection (`restore-backup-file`), with the saved list still below.

## 7. Verification record (temporary scripts this round, not committed)

- Self-check scripts (Playwright, Chromium, 1280×840):
  - mock mode 27/27: toolbar opens popup (`/add?popup=1&mock`), popup has no nav/no main window/frame=viewport, resize adaptive, Esc does not close popup, add-close closes window, same target reuses window, blocked popup falls back in-page (nav 34px, frame=viewport−34), URL keeps flags, back restores `/?mock`, Esc closes in-page, `__ankiUi.navigate` in-page, `__ankiForceInAppWindows`/localStorage force in-page, deep link `/stats` in-page, popup deep links browse/deck-options/add (with search/deck/copyNote params), main window 1600×1000 fills & table centered 518, dialog large window 400×94 / 360-wide clamps 336, plugin menu/hotkey, no page errors.
  - Real wasm core + SharedWorker 36/36: popup attaches to same profile (`initialized=true, profileId=default`), add note in popup→close→main window `deck-count-new-1` refreshes to 1, Check Database backs up first and returns "No problems found", restore backup list includes the new backup and selecting a file shows the two-step confirmation prompt, stats popup clicks "Unlearned" chart→opens a new Browse popup (`/browse?search=...&popup=1`) while the stats popup stays open, plugins dialog, toolbar sync→login dialog (`syncAction`), rest same as mock.
  - Submenu flipping 4/4: More→Flag submenu flips left when overflowing right, submenu/no-submenu panel stays in viewport at 640×380, deck gear right-click menu stays in viewport at 520×360.
- Build: `pnpm build` passed; `node scripts/i18n-extract.mjs` 0 missing per area (including 7 new en translations added to `shell.json`).
- Screenshots (`docs/audit/shots/shell/`): `popup-add.png`, `popup-browse.png`, `popup-browse-deeplink.png`, `popup-deck-options.png`, `inpage-stats.png`, `main-1600x1000.png`, `main-after-popup-add.png`, `layout-decks.png`, `dialog-check-database.png`, `dialog-restore-backup.png`, `dialog-restore-backup-confirm.png`, `submenu-flip-left.png`, `submenu-small-viewport.png`, etc.
- Final wiring self-check 15/15 (real core + mock): multi-layer dialog Esc order (media log first, then preferences); automatic update check — automated (webdriver) skips with 0 requests, with webdriver=false makes 1 request and toasts "Found new version Anki 26.12." + writes the throttle timestamp, second load 0 new requests, preference off 0 requests; plugins — `__ankiUi.notify/openWindow` exist, sample plugin setup toast goes through ToastHost, after reload `main:ready` fires "Plugin ready: Hello is running.", `screen:opened` fires on startup (main) and screen open (add).
- Full e2e not run (QA handles later); temporary scripts `scripts/.audit-popup.mjs`, `scripts/.audit-submenu.mjs`, `scripts/.audit-final.mjs` deleted.
