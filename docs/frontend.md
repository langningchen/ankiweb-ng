# Anki Web NG — Frontend Shell (web-shell) Guide

This document records the frontend project structure, design system, main-window shell, data access (backend contract / Store), how windows and dialogs are registered and replaced, and the startup, build, and test commands. The UI is based on the official Anki 26.11 Simplified Chinese desktop client (reference screenshots and specs in `docs/reference/`).

## 1. Startup and Build

```bash
pnpm install
pnpm dev            # Vite dev server (default http://localhost:5173; /wasi-smoke.html is the core smoke page)
pnpm build          # tsc -p tsconfig.app.json --noEmit && vite build → dist/
pnpm preview        # Preview dist/ (default http://localhost:4173)
pnpm test:e2e       # Playwright: e2e/shell.spec.ts (18 shell tests) + e2e/smoke.spec.ts (real wasm startup)
pnpm visual         # e2e/scenarios.mjs: batch screenshots to e2e/screenshots/ (requires preview running first)
pnpm test:core      # Node unit tests for core-runtime
pnpm smoke:browser  # Browser smoke test for core-runtime (starts Vite dev + Chromium)
pnpm smoke:wasm     # Core wasm smoke script
```

- Minimal dependencies: runtime only uses `react`, `react-dom`, `zustand`, `protobufjs`; dev dependencies are `vite`, `@vitejs/plugin-react`, `typescript`, `@playwright/test`, `@types/*`. No UI component library is used.
- Playwright preferentially reuses Chromium downloaded under `~/.cache/ms-playwright` (`playwright.config.ts` auto-detects `chromium-*/chrome-linux64/chrome`, overridable with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`); if not found it uses Playwright's default browser.
- Three tsconfigs: `tsconfig.json` (base config + `@/*`→`src/*` alias, for editors and core tests); `tsconfig.app.json` (`pnpm build` type-check scope: app/ui/shell/features/locales/styles); `tsconfig.node.json` (vite/playwright config). All enable `allowImportingTsExtensions` + `noEmit`, so `src/core`, `src/runtime`, and `src/workers` can use `.ts`-suffixed relative imports.
- **Worker handling in production builds**: `src/core/client.ts` stores the worker URL in a variable before `new Worker(url, ...)`, which Vite's worker static analysis cannot recognize, so it copies `anki.worker.ts` as a static asset (module worker loading .ts fails in the browser → "Anki worker crashed"). `ankiWorkerUrlPlugin` in `vite.config.ts` (enforce: "pre") rewrites that `new URL('../workers/anki.worker.ts', import.meta.url)` into a `?worker&url` import, so both dev and production bundle it correctly as `assets/anki.worker-*.js`. Keep this plugin in mind when changing worker creation in `client.ts`.
- Static assets: `public/anki.png` (app icon, from official `core/qt/aqt/data/qt/icons/anki.png`), `public/gears.svg`, `public/refresh.svg`, `public/favicon.ico`, `public/anki-logo-thin.png`; `public/anki_core.wasm` is provided by core-wasm and is not overwritten by web-shell. `src/assets/` holds copies of logos and icons for bundling.

## 2. Directory Structure (web-shell scope)

```
index.html
src/main.tsx                 Entry: render App first, then call install() from src/core/bootstrap.ts in the background (?mock can skip it)
src/app/
  App.tsx                    Composition root: MainWindow / ScreenLayer (full viewport) + DialogLayer + SyncOverlay + ToastHost + ExitScreen + cross-window focus/visibility/storage refresh + ?view/?window/?dialog deep links + plugin initPlugins()
  backend.ts                 CollectionBackend contract, setBackend/onBackendChange, default mock factory
  mockBackend.ts             In-memory demo data (nested decks, non-zero counts, filtered decks, today's study stats, create/rename/delete/sync delays)
  store.ts                   zustand store: view/decks/overview/sync/windows/dialog/toast + all actions
  actions.ts                 Commands shared by menus and shortcuts (zoom, fullscreen, exit, undo/redo hints, help links, Install App/PWA prompt fallback)
  pwa.ts                     Captures beforeinstallprompt; Help → Install App replays it or shows browser/iOS add-to-home-screen instructions
  menus.tsx                  useAppMenus(): real menu items for File/Edit/View/Tools/Help, Chinese copy, shortcuts, separators, and minimum width
  hotkeys.ts                 Global shortcuts (D/A/B/T/Y, /, F, F1, F11, Ctrl+P/E/Shift+I/Shift+P/Shift+N/Shift+A, Ctrl+Z/Y, Ctrl+0, Ctrl+Q)
  dialogs.tsx                DialogLayer: DialogKind → dialog component; ToastHost
  extraDialogs.tsx / dialogs.css
  screenRoutes.ts            URL routes and param serialization/parsing, popup window names and sizes, getWindowsMode/setWindowsMode preference, ?windows=inapp/localStorage/__ankiForceInAppWindows escape checks, cross-window change broadcast
  syncBridge.tsx             Sync module wiring: triggerSync() (syncAction), <SyncOverlay/>, sync events→refreshAll, main-window autoSyncOnOpen/OnClose
  app.css / hotkeys.ts etc.
src/shell/
  MainWindow.tsx             Menu bar (20px; hidden in fullscreen) + top navigation pill + routed content (deck browser / StudyScreen) + centred SyncStatusIndicator (menu/toolbar/content become inert while syncing)
  AppToolbar.tsx             Centered white pill: Decks Add Browse Stats Sync (with tooltip "Shortcut: X", sync spinner icon and status color)
  DeckBrowser.tsx            Pure presentational component (props-driven): deck table, New/Learn/Due headers, current-row pill, gear, today's study row, bottom buttons
  DeckBrowserScreen.tsx      Connection layer: connects store + deck right-click/gear menu (rename/options/export/delete)
  StatusBar.tsx              SyncStatusIndicator: centred application-modal progress while foreground syncing (backdrop, progress bar, Abort; blocks the main window; suppressed under login/full-sync dialogs); success hides immediately, only errors stay as a centred notice; hidden when idle. Background media sync has no modal (toolbar spinner + media log)
  windows/
    registry.tsx             windowRegistry: WindowKind → { component, title(params) } (no fixed width/height anymore; content fills window/viewport)
    types.ts                 WindowContentProps { window, params } / WindowDefinition
    AddWindow.tsx / BrowseWindow.tsx / StatsWindow.tsx / DeckOptionsWindow.tsx  Screen content (wired to features/*; onClose goes through closeWindow)
    windows.css              Only .screen-layer/.screen-nav(34px)/.screen-stage/.screen-frame full-viewport styles (old window content styles removed)
  shell.css                  Main window, deck table, overview, review, bottom bar, status text styles (dimensions measured from reference screenshots)
src/ui/                      Generic UI primitives (see §4), re-exported from index.ts
src/styles/tokens.css        Design tokens (aligned with official color tokens in src/generated/original-tokens.json, light/dark + sizes/radii/shadows; --win-* removed)
src/styles/base.css          Reset, fonts, scrollbars, animations
src/locales/zh-CN.ts         Simplified Chinese copy from official FTL (menus, buttons, today formatting, sync, dialogs)
src/assets/                  anki.png, anki-logo-thin.png
e2e/shell.spec.ts            Shell Playwright tests (mock data, ?mock)
e2e/smoke.spec.ts            Real wasm startup test (maintained by core-runtime / lead)
e2e/scenarios.mjs            Batch screenshot script; e2e/visual.mjs takes single-page screenshots
docs/frontend.md             This file
```

Other directory ownership: `src/core/**`, `src/runtime/**`, `src/workers/**`, `tests/core/**`, `scripts/**` are owned by core-runtime; `src/features/**` and its wiring in registry/dialogs are owned by lead / each feature module; `core/` is the official reference source and is read-only.

## 3. Data Access and Store

### 3.1 CollectionBackend (`src/app/backend.ts`)

The shell only depends on this narrow interface; all real data is injected through an adapter:

```ts
interface CollectionBackend {
  readonly id: string;
  getDeckBrowser(): Promise<{ decks: DeckTreeNode[]; currentDeckId: number; studiedToday: string }>;
  getOverview(deckId: number): Promise<OverviewData>;
  selectDeck(deckId: number): Promise<void>;
  createDeck(name: string): Promise<number>;
  renameDeck(deckId: number, name: string): Promise<void>;
  deleteDeck(deckId: number): Promise<void>;
  setDeckCollapsed?(deckId: number, collapsed: boolean): Promise<void>;
  getSyncState(): Promise<{ status: "idle"|"normal"|"full"|"syncing"|"error"; message?: string; account?: string }>;
  sync(): Promise<{ status: ... }>;
}
```

- Uses `mockBackend` by default (`?mock` forces mock only; without `?mock`, mock renders first, then the real core attaches and replaces it automatically).
- `setBackend(real)` notifies `onBackendChange` listeners; the store registers a listener when created and calls `attachBackend(real)` (clears old data and refreshes everything). `install()` in `src/core/bootstrap.ts` already calls both `setBackend(real)` and `attachBackend(real)`, handles `window.__ankiBackend` injection and failure fallback (mock + `anki-install-error` event → toast). After `install()`, `main.tsx` checks `getBackend()` once more as a fallback.
- `DeckTreeNode` in the contract: `{ id, name (includes parent path "::"), level (starts at 1), collapsed, filtered, children, counts:{new,learn,review} }`; the `DeckBrowser` component only receives this data + callbacks and never reads the store directly, making it easy to swap data sources or unit test.

### 3.2 Store Interface (`src/app/store.ts`, `useAppStore`)

| State | Description |
| --- | --- |
| `view: "decks" \| "overview" \| "review"` | Current screen of the main window |
| `activeDeckId / currentDeckId` | Deck currently viewed/studied; current deck in the collection |
| `decks / studiedToday / deckDataLoaded / loadingDecks` | Deck browser data |
| `overview / loadingOverview` | Overview data for the current deck (the new StudyView uses real RPC and no longer depends on this) |
| `sync: {status,message?,account?}` | Sync state (toolbar color/spinner, bottom status text) |
| `windows: WindowInstance[] / activeWindowId` | Modeless child-window stack (`{id, kind, params, x, y, z}`) |
| `dialog: {kind, params} \| null` | Modal dialog |
| `toast / fullscreen / exited` | Notifications, fullscreen, exit screen |

Main actions (all callable via `useAppStore.getState().xxx()`):

- Routing: `setView(target)` (`"decks"|"overview"|"review"` switches the main view; passing `"add"|"browse"|"stats"|"deckOptions"` opens the corresponding child window), `setActiveDeck(id)`, `openDeck(id)` (select and enter overview), `backToDecks()`, `startReview()`.
- Data: `refreshDecks()`, `refreshOverview(deckId?)`, `refreshSync()`, `refreshAll()`, `toggleDeckCollapsed(id)`, `createDeck(name)`, `renameDeck(id,name)`, `deleteDeck(id)`, `syncNow()`, `attachBackend(backend)`.
- Windows/dialogs: `openWindow(kind, params?, options?)` — by default opens an independent browser window via `window.open` (`/add?popup=1`, `/browse?popup=1&search=…`, `/stats?popup=1`, `/deck-options?deck=N&popup=1`; window names `anki-add`/`anki-browse`/`anki-stats`/`anki-deck-options-<deckId>`, same target reuses and focuses); when blocked/unsupported it falls back to the in-page ScreenLayer stack. `options.inApp`, `?windows=inapp`, `localStorage['ankiweb-ng.windows']='inapp'`, or `window.__ankiForceInAppWindows=true` force in-page mode. The returned id is still `"add"|"browse"|"stats"|"deckOptions:<deckId>"`. `closeWindow(id)` (in popup mode, closing the last screen closes the browser window, falling back to `/` on failure; in in-page mode returns to the main window), `focusWindow(id)`, `openDialog(kind, params?)`, `closeDialog()`.
  - Speed/caching: popups share the already-running wasm core through the SharedWorker (no wasm init/reload per window), hashed `/assets/*` are `immutable` cached by the browser, and popup windows do not block first paint waiting for `navigator.serviceWorker.ready`. An independent browser window still loads its own document/JS shell; Preferences → Display → “打开新窗口的方式 / How new windows open” (`pref-windows-mode`) can switch Add/Browse/Stats/Deck Options to in-page windows, which open instantly without reloading the page (but stay in the current window).
- `standalone: boolean`: with `?popup=1` the store pre-populates that screen on the first frame and App renders only ScreenLayer (no main window/no back bar/Esc not intercepted); `closeWindow` closes the window; `?popup=1` deep links work directly.
  By default `openWindow` opens an independent browser window with `window.open` (`/add?popup=1`, `/browse?popup=1`, `/stats?popup=1`, `/deck-options?popup=1`
  etc., where `?popup=1` means an independent window; `?windows=inapp`, `localStorage['ankiweb-ng.windows']='inapp'`, or `window.__ankiForceInAppWindows=true` force the in-page child-window stack;
  when `window.open` is blocked it automatically falls back to an in-page window).
- **Multi-window shared core**: the main window and these popups share the same origin and by default share one Anki core / one currently open collection through a SharedWorker (`src/workers/anki.shared.worker.ts`,
  the default `AnkiClient` transport; popups also run `install()` on startup and attach to the current profile with an idempotent `openProfile`, with no lock screen). All windows share the same current profile:
  while other live windows exist, switching/closing/deleting the current profile is rejected with "Please close other Anki windows first"; closing a single window only backs up/flushes.
  When `SharedWorker` is unavailable or `useSharedWorker:false` is explicit, it falls back to a per-window Dedicated Worker + Web Locks exclusion (the lock page/takeover in `main.tsx` appears only in that fallback mode).
  See "Multi-window shared core" and "Testing and Debugging" in [CORE-CLIENT.md](./CORE-CLIENT.md).
- Others: `notify(text, tone?)`, `dismissToast()`, `setFullscreen(bool)`, `exitApp()`, `relaunch()`.
- Selectors: `selectActiveDeckName(state)`, `selectDeckById(state, id)`.
- `window.__ankiUi = { navigate(screen, params?), openDialog(kind, params?), refresh() }` for core/tests: `navigate` always uses the in-page ScreenLayer (legacy behavior/tests); UI clicks open a new browser window by default.
- Deep links (for screenshots and e2e): `?mock` (do not load wasm), `?view=overview|review`, `?window=add,browse`, `?dialog=preferences`.

## 4. UI Primitives (`src/ui/`)

| Component | File | Description |
| --- | --- | --- |
| `Button` | Button.tsx | Qt-style button; `variant: default \| primary \| danger \| ghost \| link`, `size: sm \| md \| lg`, `icon/iconRight`; `className="is-default"` for the dialog default button (blue focus border) |
| `Input` / `Textarea` / `Field` | Input.tsx | Text input, multiline input, label + control + hint/error combo; `useFieldId` |
| `Select` | Select.tsx | Native select + custom-drawn arrow, `options` or children |
| `Checkbox` / `Radio` | Checkbox.tsx | Real input overlaid on a custom-drawn box (keyboard-accessible, clickable, matchable by `getByRole`); `useIndeterminate` |
| `Tabs` | Tabs.tsx | Tab bar (left/right arrow switching, `fill` to take full height); can render only the tab bar or with a content panel |
| `Tooltip` / `ShortcutTooltip` | Tooltip.tsx | Delayed display, portal positioning, hides on scroll/pointer down; `ShortcutTooltip` generates "Shortcut: X" |
| `DataTable<T>` | Table.tsx | Column definitions (render/sortable/sortValue/width/align), client-side sorting, single selection, row double-click/right-click, empty state |
| `GroupBox` / `Separator` | GroupBox.tsx | Qt group box, separator line |
| `MenuBar` | MenuBar.tsx + Menu.tsx + menu.css | Top menu bar (click, Alt+mnemonic, F10, hover switching, left/right menu switching); `MenuPanel` handles arrows/Home/End/Enter/Space/left/right/submenu/Esc/Tab and auto-clamping within the viewport; `ContextMenu` (closes on outside click/Esc/resize/blur); `FloatingMenu` |
| `Dialog` | Window.tsx + window.css | Modal dialog: draggable title bar, close button, Esc to close, backdrop, Tab focus trap, focus on open (`data-autofocus` > first focusable in body > footer button), returns focus to the trigger element on close (captured before commit to avoid being preempted by autoFocus) |
| `ChildWindow` | Window.tsx | Modeless floating child window: title-bar drag, click to raise/focus, Esc to close (when focus is inside the window), `WindowTitleBar` reusable standalone |
| Icons | icons.tsx | Inline SVG (window buttons, arrows, gear using the official gears.svg path, refresh, various feature icons) + `IconProps{size}` |

Menu model: `MenuEntry = MenuItemDef | { type: "separator" }`; `MenuItemDef` supports `label/accel/shortcut/icon/checked/disabled/danger/onSelect/submenu/testId`. `label + accel` renders as "Export(E)"; mnemonic letters are underlined while holding Alt or while the menu is open.

Design tokens (`src/styles/tokens.css`): taken from official `core/ts/lib/sass/_color-palette.scss`, `_vars.scss` and `core/qt/aqt/stylesheets.py`—`--fg #020202`, `--fg-subtle #737373`, `--fg-disabled #858585`, `--fg-link #1d4ed8`, `--canvas #f5f5f5`, `--border-subtle #e4e4e4`, `--border #c4c4c4`, `--state-new #3b82f6`, `--state-learn #dc2626`, `--state-review #16a34a`, primary button `#306bec` (hover gradient `#3b82f6→#306bec`), menu highlight `rgba(37,99,235,.5)`, etc.; radii 5/12/15px; font sizes: UI/menu 12px, web content 15px; dark variables are reserved under `:root[data-theme="dark"]` (try with `document.documentElement.dataset.theme = "dark"`).

## 5. Main Window and Visual Specs (measured at 1280×840 against Anki 26.11 reference screenshots)

- Menu bar: 20px high, background `#f5f5f5`, 1px `#e4e4e4` bottom border; items `padding 0 5px; margin 0 3px`, light-gray pill on hover, white pill when expanded (matches reference). Fullscreen (F11 or View → Full Screen, `.app-root.is-fullscreen`) hides the menu bar like `aqt/main.py` `hide_menubar()`; the navigation pill stays at the top.
- Top navigation: white pill right below the menu bar, 12px bottom radius, 32px high, `padding 5px 14px` (18px at ends), 15px bold; links in order Decks/Add/Browse/Stats/Sync, tooltip shortcuts D/A/B/T/Y; shows a spinner while syncing, green when sync is needed, red when full sync is required/failed. In the review view it switches to a full-row white flat toolbar (`[data-view="review"]` styles).
- Deck browser: `padding-top 34px` centered table, 517px wide (content 485px: deck column 254 + three count columns 66 each + options 33), `background rgba(255,255,255,.4)` (over #f5f5f5 this is #f9f9f9), 1px `#e4e4e4` border, 12px radius, elevation shadow (deepens on hover); header 43px high (including bottom border), columns: Deck (left-aligned)/New/Learn/Due (centered bold); 25px spacer row below header; data rows 30px high (padding 4px 12px etc.); 15px expand/collapse marker (`+` / `−`) before names, 22px/level indentation, filtered deck names in link blue; current and hovered rows show a full-row `#e4e4e4` 12px-radius pill; non-zero counts use the three colors, zero is `#afafaf`; the 15px gear is visible only on the current row/hover/focus, and clicking opens a context menu (Rename/Options/Export/Delete, no separators), also accessible via row right-click; below the table (`margin-top 44px`) is a 15px today's study stat row (`27 cards studied in 12 minutes today (26.7 seconds per card on average)`).
- Bottom action bar: 56px high, 17px bottom margin, centered 36px-high pill buttons (`padding 0 13px`, 15px radius, `#fcfcfc`, 1px `#e4e4e4` border + `#c4c4c4` bottom, elevation shadow, 11px gap): Get Decks / Create Deck / Import File (tooltip "Shortcut: Ctrl+Shift+I").
- Sync progress: while the collection/full sync runs, a centred modal card (`sync-status-layer.is-blocking`, `.sync-indicator.is-modal`) sits over a 16% backdrop; the menu bar, toolbar and content are `inert`, global hotkeys are ignored, focus moves into the modal and returns afterwards; it shows the phase label, indeterminate bar and Abort button. The modal is suppressed while a sync overlay dialog (login/full-sync choice/confirm/server message/media log) is open and during `phase=login`/`full-choice`, so the login window never overlaps a progress card. A successful sync disappears immediately (`phase=done` is still observable via `data-phase`, no centred completion notice); only the failure notice stays centred (`.is-notice`). Download byte/percentage progress is not available while the blocking wasm sync RPC runs (indeterminate bar + phase text only). `data-testid="sync-status"` keeps `data-status`, `data-phase` and `data-media-syncing`, and stays mounted in idle (visually hidden).
- Background media sync (desktop MediaSyncer flow): after collection parity/sync completes, `phase="done"`, `syncing=false`, `mediaSyncing=true`; the modal closes, the main window becomes interactive, the toolbar sync spinner keeps spinning, `data-media-syncing="1"` stays on `sync-status`, and clicking 同步 opens `dialog-sync-media-log` (progress/Abort). `SyncMedia` still blocks the single-threaded wasm core worker until it finishes, so core RPCs queue; the page UI and modal are no longer blocked. On completion the spinner stops and `lastResult.media`/media log are updated; media failure shows a non-blocking error toast.
- Fullscreen/keyboard lock: when JavaScript `requestFullscreen()` (F11 / View → Fullscreen) is active, `fullscreenchange` calls `navigator.keyboard.lock()` (and `unlock()` on exit) so browser shortcuts such as Ctrl+Shift+N reach the app. Chrome then requires holding Esc for about 2 seconds to exit fullscreen (a single Esc is handled by the page; a confirmation toast explains the long-press). Keyboard Lock is unsupported in Firefox/Safari, where Esc exits fullscreen normally. While fullscreen is active, Add/Browse/Stats/Deck options open in the in-page `ScreenLayer` instead of a browser popup (`store.openWindow` checks fullscreen state), because Chrome exits fullscreen when a fullscreen page opens another window; closing the in-page screen returns to the main window still fullscreen. In fullscreen the in-page screen's title bar is a distinct Windows-titlebar-colored strip (`--screen-titlebar-bg`: `#e9e9e9` light / `#202020` dark, versus canvas `#f5f5f5` / `#2c2c2c`) with the Anki icon + localized screen name on the left (`[data-testid="screen-title"]`: 浏览/Browse, 添加/Add, 统计/Stats, deck-options name) and a Windows-caption-style close button in the top-right corner (46×34, thin `WinCloseIcon` ×, transparent background, red `#c42b1c` hover with white glyph; `.screen-nav--fullscreen` / `.screen-nav__close`, `data-testid="screen-back"`), replacing the “← 返回” pill used outside fullscreen.
- Sync server settings dialog: 560px wide; connection-mode radios and the direct-mode CORS/AnkiWeb/mixed warnings are laid out on single rows (short copy, `white-space: nowrap` on desktop, wrapping only under 640px); `.sync-servers` has a fixed `min-height: 200px` so switching relay/direct never resizes or shifts the dialog. The direct-test result is plain coloured text (no background/padding box) shown inline to the right of the Test button, so it does not add a row/height either.
- Custom server view copy: the login dialog's “服务器…” view (relay/direct modes, hints, warnings and direct-test results) uses only very short one-line descriptions; the long CORS/Expose-Headers/mixed-content paragraphs were removed from the UI (they remain in docs/error details for failures).
- PWA/install: `public/manifest.webmanifest` (standalone, 192/512/maskable icons under `public/icons/`), `index.html` links the manifest/theme-color/apple-touch-icon, and Help → Install App… (`menu-install-app`) replays the captured `beforeinstallprompt` or tells iOS/other browsers how to add to home screen. The existing root-scope media service worker satisfies the installability service-worker requirement.
- Notifications/toasts: original Anki `tooltip()` style at the bottom-left (x=0, 52px above the bottom edge, 2px frame, 13px 18px padding, pale yellow `#feffc4` with black text in light mode / dark tooltip tokens in night mode) instead of the old top-centre dark pill; 2.6s timeout, click to dismiss.
- Overview / Review: `OverviewScreen`, `ReviewScreen` implemented against the 04-overview / 05-review-front references (overview: 20px title, three colored counts on the left, blue "Study Now" pill on the right, Options/Custom Study/Description at the bottom; review: flat white toolbar, pure white card area, bottom "Edit / count + Show Answer / More▾"); the current MainWindow uses the lead-wired `StudyScreen` (features/study, real SchedulerService) to render overview/review.
- Dialogs/child windows: Windows 11-style title bar 32px (`#f3f3f3`, icon + title + 44px close button, red background with white X on hover), dialog radius 7px + inner/outer strokes + drop shadow; modal dialogs have a 16% dark backdrop, child windows are backdrop-free floating layers (`window-layer` pointer-events pass-through).
- Chinese typography: menus/buttons 12px, content 15px; font stack `"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Droid Sans Fallback", sans-serif`; Chinese punctuation follows the official FTL source (「」, ：, …, ——).

## 6. Window and Dialog Registration / Replacement

### 6.1 Standalone Screens / Browser Windows (`src/shell/windows/registry.tsx` + `src/app/screenRoutes.ts`)

```tsx
export const windowRegistry: Record<WindowKind, WindowDefinition> = {
  add: { component: AddWindow, title: () => "Add", width: 760, height: 520, minWidth: 600, minHeight: 420 },
  browse: { component: BrowseWindow, title: () => "Browse", width: 1200, height: 760, ... },
  stats: { component: StatsWindow, title: () => "Stats", ... },
  deckOptions: { component: DeckOptionsWindow, title: (params) => "{deck name} Options", ... },
};
```

- `WindowLayer` in `App.tsx` only reads this mapping: for each `store.windows` entry it renders `<ChildWindow title=... icon=... width/height ...><Component window={w} params={w.params} /></ChildWindow>`. Title bar, dragging, raising, Esc, close button, and stacking position (`x/y/z` in the store) are all provided by the shell.
- **Replacement**: swap `windowRegistry[kind].component` for any `ComponentType<WindowContentProps>` (props: `{ window, params }`), adjusting `title/width/height/minWidth/minHeight` as needed; to add a window type, extend the `WindowKind` union in `store.ts` and `isWindowKind()`, then add an entry to the registry. The current `AddWindow/BrowseWindow/StatsWindow/DeckOptionsWindow` are already thin wrappers around features components wired by lead; replace/add components of the same shape directly without touching App.
- Opening: `openWindow(kind, params?)` or `setView(kind)` (toolbar, menus, shortcuts, and `window.__ankiUi.navigate` all go here); closing: `closeWindow(id)`.

### 6.2 Modal Dialogs (`src/app/dialogs.tsx`)

- `DialogKind` (`store.ts`) → `DialogLayer`'s `switch` returns a component rendering `<Dialog open title icon onClose ... footer ...>`; `openDialog(kind, params?)` sets `store.dialog`, `closeDialog()` closes it. The `Dialog` primitive handles backdrop, dragging, Esc, focus trap, and focus return; put buttons in `Dialog`'s `footer`, and `className="is-default"` + `<OkGlyph/>` / `<CancelGlyph/>` produces the reference's "✓ OK / ✕ Cancel". `InfoDialog` is a helper for simple alert dialogs (title + text + OK).
- **Replacement/addition**: in the matching `switch (kind)` branch, replace the placeholder with the feature component (e.g. `<RealPreferencesDialog open onClose={closeDialog} />`); the component only needs to accept `{ open, onClose, ...params }` and use `Dialog` internally (or the shell's `Dialog` primitive directly); adding a kind requires extending the `DialogKind` union, the `switch` branch, and (optionally) `MenuItemDef.onSelect`. Parameters are passed via `openDialog(kind, params)` and forwarded by `DialogLayer`.
- As of delivery: all DialogKinds are wired to real components: createDeck/renameDeck/deleteDeck/studyDeck/customStudy/deckDescription/checkDatabase/emptyCards/restoreBackup/checkUpdates (app layer), preferences/about/switchProfile (options), import/export/createBackup/checkMedia (transfer), noteTypes/editCurrent (editor), sync (sync module, deep-link compatible), addons (plugins). `syncAction` is the unified sync entry for toolbar/hotkeys (opens the login dialog when not logged in, syncs in the background when logged in), and the main-window bottom bar shows progress/abort.

## 7. Keyboard Shortcuts

- Menus: `Alt+F/E/V/T/H` open the corresponding menu (then mnemonics/arrows/Enter to select), `F10` focuses the menu bar, inside menus ↑↓/Home/End/←→/Enter/Esc.
- Global (when not in an input and no menu/dialog/in-page screen is active): `D` decks, `A` add (new window), `B` browse (new window), `T` stats (new window), `Y` sync (syncAction), `/` select deck to study, `F` create filtered deck, `F1` help docs, `F11` fullscreen, `Esc` return from overview/review to the deck list; `Ctrl+P` preferences, `Ctrl+E` export, `Ctrl+Shift+I` import, `Ctrl+Shift+P` switch profile, `Ctrl+Shift+N` manage note types, `Ctrl+Shift+A` plugins dialog (dialog-addons), `Ctrl+Z` / `Ctrl+Shift+Z` (hint when no history), `Ctrl+0` reset zoom, `Ctrl+Q` exit (shows the exit screen, can relaunch).
- Inside dialogs: `Esc` closes, `Tab` cycles, Enter submits forms (create/rename deck, study deck filter box). In-page screens (ScreenLayer non-popup): `Esc` returns to the main window; independent browser windows (popup): `Esc` goes to the content component and does not close the window; main window overview/review: `Esc` returns to the deck list.
- Deck browser: deck names are real links (Tab-reachable, Enter opens), the expand button has `aria-expanded`, and the gear has `aria-label`.

## 8. Testing and Self-Checks

- `e2e/shell.spec.ts` (20 tests, `?mock`): main window structure/counts/today study row/bottom buttons/sync status; fullscreen hides/restores the menu bar; collapse/expand; File menu items and shortcuts; Alt+T keyboard navigation and focus return on close; ←→ switching top-level menus; create deck (Enter submit, duplicate-name error); gear menu and deck options window; rename/delete; clicking a deck enters overview and Esc returns; `__ankiUi.navigate`; toolbar opens Add/Browse/Stats and closes with Esc/close button; shortcuts D/A/B/T; child-window title and drag; study deck dialog filter/select; Ctrl+P opens preferences, Esc closes and returns focus; sync spinner→centred error notice; notifications render as the bottom-left original-style tooltip with larger padding; File→Exit and relaunch.
- `e2e/smoke.spec.ts` (real wasm, no `?mock`): after startup shows the real "Default" deck and real "0 cards studied in 0 seconds today…", with no console/page errors.
- Most recent verification: `pnpm build` ✓; `pnpm exec playwright test` → 64 passed (shell 20 + real-core smoke + sync/merged-server/other files; see `docs/QA-REPORT.md`).
- Screenshots: `e2e/scenarios.mjs` supports running a single scenario by name (`node e2e/scenarios.mjs overview`), outputting to `e2e/screenshots/`; `e2e/visual.mjs <name> <url>` takes single-page screenshots. Existing images in `e2e/screenshots/` are shell-phase (mock) screenshots for reference.

## 9. Known Placeholders / Platform Differences (2026-12-18 full-viewport + multi-window phase)

- Multi-window: the shared core relies on SharedWorker (enabled by default in core-runtime; multiple windows attach to the same profile); when unsupported by the browser it falls back to a dedicated worker/lock screen. In multi-window mode, switching/deleting the current profile, importing, or restoring a backup while other windows still hold the profile produces a profile locked message (safe, data unchanged); single-window works normally.
- When a popup is blocked by the browser, it automatically falls back to the in-page ScreenLayer (34px back bar); `?windows=inapp`, `localStorage['ankiweb-ng.windows']='inapp'`, and `window.__ankiForceInAppWindows=true` force in-page mode; deep links and `window.__ankiUi.navigate` default to in-page.
- Opening another screen from within an independent window (e.g. stats popup→browse, add→browse) opens a new browser window by default (if blocked, it opens in an in-page stack within the current popup, with no back bar).
- Restore backup: browsers cannot access local paths, so the main entry is a native file picker (`.colpkg/.apkg`) + two-step confirmation before import; the saved backup list is the browser alternative entry. Check Database creates a backup first (`/anki/backups`) and then checks; Empty Cards still shows the dialog when there are no empty cards (the upstream 25.06 shows only a tooltip; e2e empty-cards-none depends on this).
- Upstream system file dialogs are unavailable (import/export/restore backup/switch-account backup, etc. all use web dialogs instead).
- Font rendering differences (Linux Chromium vs Windows Qt) cause 1–3px jitter in text start positions/button widths; the `?mock` deep link is for demo only, and dialogs inherit the `mock` flag but do not share mock data.
- The dark theme is complete with official tokens and has an entry point; UI languages are split into zh-CN + en-US slices (i18n-extract missing 0 for each area).
- UI language: an explicit choice in Preferences is stored in `localStorage['ankiweb-ng.lang']` and always wins. With no valid stored choice the UI follows the browser/system language list (`navigator.languages`, then `navigator.language`): exact locale → base-language fallback (`ja-JP`→`ja`, `en-AU`→`en-US`) → Chinese mapping (`zh-Hans`/CN/SG→`zh-CN`, `zh-Hant`/TW/HK/MO→`zh-TW`), skipping unsupported entries and falling back to `en-US`. The resolved locale is also passed to the Anki core via `corePreferredLangs()`; auto-detection does not write to localStorage.
- Browser-reserved shortcuts (Ctrl+T/Ctrl+N, etc.) cannot be intercepted; `Ctrl+Shift+N` and `Ctrl+Q` may be handled by the browser first.
- Full e2e has not been run (QA adapts uniformly per `docs/audit/screen-refactor.md` §6: UI clicks default to new windows, and old in-page tests add `?windows=inapp`).
