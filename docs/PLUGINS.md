# Browser JS Plugins (Plugins)

> **TL;DR**: Anki desktop add-ons are desktop programs that depend on Python + PyQt6/QtWebEngine (`.ankiaddon` archives); they **cannot run in the browser** and cannot reuse AnkiWeb's desktop add-on ecosystem. Anki Web NG provides a set of **browser JS plugins**: single-file ES modules loaded by an in-page runtime, with the same full JS privileges as the page—**only install code you trust**.

Related files:

| File | Purpose |
| --- | --- |
| `src/features/plugins/runtime.ts` | Plugin runtime: localStorage storage, validation, load/unload, API object, event bus, card injection registry, install entry points |
| `src/features/plugins/AddonsDialog.tsx` | "Tools → Plugins" dialog (`data-testid=dialog-addons`) |
| `src/features/plugins/plugins.css` | Dialog styles (reuses the `Dialog` primitive; no Windows title bar/close ×) |
| `src/features/plugins/index.ts` | Public exports (`AddonsDialog`, `initPlugins`, etc.) |
| `src/features/plugins/__tests__/plugins.test.ts` | Node unit tests (18 items) |
| `src/features/plugins/__harness.html` / `__harness.tsx` | Standalone browser verification page (no wasm core / App shell needed) |
| `src/features/plugins/catalog.ts` | Built-in plugin catalog: the 8 unofficial Anki Web NG plugins shown in the Add-ons dialog (not Anki official) |
| `src/i18n/dict/en-US/common.json` | English plugin UI (`node scripts/i18n-extract.mjs --area common` → missing 0) |

---

## 1. Why Desktop Add-ons Cannot Run in the Browser

- **Desktop add-ons are Python programs**: official `core/qt/aqt/addons.py` installs `.ankiaddon`/`.zip` as Python packages (requiring `__init__.py` and `manifest.json` in the package; see `core/qt/aqt/addons.py` around lines 14/178/218/435), and runs them in the desktop Anki Python process. Add-ons use `aqt` and Qt to manipulate windows, menus, the filesystem, and desktop APIs; `core/qt/aqt/__init__.py` line 60 alone is `from aqt.qt import *`.
- **Browsers have no Python and no Qt**: browsers only have a JavaScript engine; what runs in wasm is the official Rust core (RPC + collection logic), with no Python interpreter, PyQt6, QtWebEngine, or desktop window system. This app also does not emulate desktop filesystem/process APIs.
- **Reusing aqt via Pyodide is not feasible** (see "Conclusion on Python reuse" in `README.md` and §3 of `docs/audit/reuse.md`):
  - `core/qt/aqt` has 137 `.py` files / about 34k lines, of which 63 directly depend on Qt and almost all the rest `import aqt` (and `aqt/__init__.py` again does `from aqt.qt import *`);
  - PyQt6/QtWebEngine have no wasm wheels; Pyodide can only run pure Python and cannot provide Qt/WebEngine/desktop APIs;
  - Even to run only pure Python logic, you would need to download several MB of runtime and solve thread/main-loop issues, with benefits far below the cost.
- **Conclusion**: the desktop add-on ecosystem cannot be reused (add-ons published on AnkiWeb are all Python packages). What is feasible and already implemented is **build-time reuse** of data/copy/constants from desktop sources; runtime extensibility is instead provided by **browser JS plugins**.

---

## 2. Plugin Format

A plugin is a **single-file ES module** (`.js` / `.mjs`), no larger than **512 KB** (UTF-8 bytes).

```js
// Optional: when omitted, name falls back to the file name (without extension), and version falls back to "0.0.0"
export const manifest = {
    name: "My Plugin",
    version: "1.0.0",
    author: "Me",             // optional
    description: "What it does",     // optional
};

// Default export setup(ankiApi); you can also use a named `export function setup(ankiApi) {}`
export default async function setup(ankiApi) {
    ankiApi.notify("Plugin loaded", "success");
    const removeStyle = ankiApi.addGlobalStyle(".my-plugin { color: red; }");
    const off = ankiApi.on("main:ready", () => ankiApi.notify("UI ready"));

    // Optional: return a dispose function (or Promise). Called on disable/delete/reload.
    return () => {
        off();
        removeStyle();
    };
}
```

Conventions and validation (`installPluginSource` / `installPluginFromFile` / `installPluginFromUrl`):

- `manifest` is optional; all fields are strings; `name` falls back to the file name, `version` to `"0.0.0"`, and `author`/`description` to empty strings. A non-object `manifest` is rejected.
- `setup` supports: `export default function setup(api)`, `export function setup(api)`, `export default { manifest, setup(api) }` (lenient compatibility).
- **Returning dispose**: a function returned by `setup` (or a Promise resolving to a function) is called on disable/delete/reload; the runtime also automatically cleans up resources registered through `api.addGlobalStyle`, `api.addCardStyle`, `api.addCardScript`, and `api.on`, even if dispose does not clean them up manually.
- **Top-level code should have no side effects**: install validation dynamically `import`s once (to check syntax and exports), and enabling imports again and calls `setup`. Put work inside `setup`.
- **Single file**: no relative imports/multi-file packages; for network/storage use `api.rpc` or browser `fetch` (mind CORS).
- **Install validation** (failures are not written to storage):
  1. Code is non-empty;
  2. UTF-8 ≤ 512 KB;
  3. Reject desktop plugins: extensions `.ankiaddon` / `.zip` / `.py`, or code text containing `python` / `pyqt` / `qtwebengine` / `ankiaddon` / the standalone word `aqt` (case-insensitive)—with a clear localized error pointing to this document;
  4. Actually load once with dynamic `import(blob: URL)` (Node test environment falls back to `data: URL`), catching syntax errors/top-level throws/import failures;
  5. Must export a `setup` function; if `manifest` exists it must be an object.
- **Storage**: `localStorage["ankiweb-ng.plugins"]` is a JSON array whose elements are:

  ```ts
  {
      id: string;            // "plugin-<base36 time>-<random>"
      name: string;
      version: string;
      author: string;
      description: string;
      code: string;          // plugin source (counts toward localStorage quota)
      enabled: boolean;      // when false, not loaded on next start/refresh
      installedAt: number;   // Date.now()
  }
  ```

  Corrupted storage (invalid JSON / non-array / entries missing fields) is ignored rather than crashing; write failure (quota, private mode) throws `PluginError("storage")`.
- **Hot reload**: `reloadPlugin(id)` ("Reload" in the dialog) disposes, then re-`import`s and calls `setup`, used to retry failed plugins or apply new code (reinstalling the same id is out of scope for this version; delete and reinstall instead).

---

## 3. API Reference (the object received by `setup(ankiApi)`)

```ts
interface AnkiPluginApi {
    readonly version: string;          // plugin API version, currently "1.0.0"
    readonly pluginId: string;         // installed record id
    readonly manifest: PluginManifest; // { name, version, author, description }, all strings
    readonly anki: AnkiCoreLike | null; // window.__anki (when the real core is ready), null in mock mode
    rpc<T = unknown>(service: string, method: string, request?: unknown): Promise<T>;
    notify(text: string, tone?: "info" | "success" | "error"): void;
    openDialog(kind: string, params?: Record<string, unknown>): void;
    openWindow(kind: string, params?: Record<string, unknown>): void;
    refresh(): void;
    getProfileId(): string | null;
    getState(): unknown;
    on(event: string, handler: (payload: unknown) => void): () => void;
    emit(event: string, payload?: unknown): void;
    addGlobalStyle(css: string): () => void;
    addCardStyle(css: string): () => void;
    addCardScript(js: string): () => void;
}
```

| Member | Description |
| --- | --- |
| `version` | Plugin API version constant `PLUGIN_API_VERSION = "1.0.0"`. |
| `pluginId` | Current plugin record id. |
| `manifest` | Parsed manifest copy (name/version/author/description always have string values). |
| `anki` | getter: reads the current `window.__anki` each time; `null` when not initialized/demo mode. Can be used to read other methods of the core client. |
| `rpc(service, method, request)` | Calls an Anki core RPC. If `window.__anki` is not ready yet, it polls and waits (5 seconds by default) and rejects with `PluginError("unavailable")` if still unavailable; also rejects in demo mode (`?mock`) or when core loading fails. **Plugins should `try/catch` themselves**. |
| `notify(text, tone?)` | Shows a notification. Prefers host `window.__ankiUi.notify(text, tone)` (uses the App's ToastHost); when not wired, falls back to the runtime's own DOM toast (disappears after 3.2s), independent of the host. |
| `openDialog(kind, params?)` | Opens a host dialog (forwarded via `window.__ankiUi.openDialog`; `kind` matches those supported by the App `DialogLayer`, such as `"addons"`, `"preferences"`, `"about"`). Throws `PluginError("unavailable")` when the host provides no hook. |
| `openWindow(kind, params?)` | Opens a child window (`"add" / "browse" / "stats" / "deckOptions"`). Prefers `window.__ankiUi.openWindow`, otherwise falls back to `window.__ankiUi.navigate`; throws if neither exists. |
| `refresh()` | Requests a host refresh of collection data (`window.__ankiUi.refresh`). |
| `getProfileId()` | `window.__anki.getState()?.profileId ?? null`. |
| `getState()` | `window.__anki.getState()` (includes `initialized/profileId/busy`), or `null` when unavailable. |
| `on(event, handler)` | Subscribes to host/plugin events; returns an unsubscribe function; automatically unsubscribed when the plugin unloads. A throwing handler does not affect other listeners. |
| `emit(event, payload?)` | Broadcasts an event to all subscribers (same bus as `window.ankiWebPlugins.emit`). |
| `addGlobalStyle(css)` | Appends `<style data-anki-plugin="<pluginId>">` to `document.head`; returns a remover; automatically removed when the plugin unloads. |
| `addCardStyle(css)` | Registers card CSS in the injection registry; returns a remover; automatically removed on unload. The host reads it via `getPluginCardCss()` (see §7). |
| `addCardScript(js)` | Registers card JS in the injection registry; returns a remover; automatically removed on unload. The host reads it via `getPluginCardScripts()` (see §7). |
| `registerFieldFilter(name, handler)` | Registers a custom card-template filter (e.g. `fsrs-D` for `{{text:Field\|fsrs-D}}` or `{{fsrs-D}}`). The host collects core `Replacement` nodes' remaining filters and calls handlers in order; `handler({filter, fieldName, currentText, cardId, side})` returns replacement text (or null/undefined to keep `currentText`). Wired into review rendering (`cardHtml.ts` / `ReviewerView`) and Browse preview (`browse/data.ts`). Auto-removed on unload. |
| `registerFieldFilterPreparer(handler)` | Registers an async preparer `handler({cardId})` awaited before each card render so filters can prefetch data (e.g. FSRS memory state) into a cache for the synchronous filter handlers. Auto-removed on unload. |
| `registerBrowserSortValue(key, handler)` | Registers a client-side sort value for an extra Browser column key: `handler({key, mode, daysElapsed, row})` returns a string/number (`mode` is `cards` or `notes`; `row` is the Browse `RowModel` with `card?`, `cards`, `note`, ...). The host `sortRows` uses it when a plugin dispatches the `window` event `ankiweb-ng:browse-sort` with `{key, dir?, mode?}`; the host emits `ankiweb-ng:browse-sort-changed` `{mode, sort}` whenever sorting changes. Auto-removed on unload. |
| `registerSettingsPanel(renderer)` | Registers the plugin's settings renderer: `renderer(container, ctx)` draws **only the inner content** into the host-provided container inside the unified host settings dialog (`dialog-plugin-settings`; title/close/footer/Escape are host-owned). `ctx = {pluginId, manifest, close}`; may return a cleanup function (auto-called on close/unload). Auto-removed on unload/disable. |
| `registerToolsMenu(items)` | Registers Tools menu items; the host renders them grouped under **Tools → <plugin manifest name> → items** (submenu per plugin). Each item: `{id, label, testId?, checked?, disabled?, onSelect}`. Re-register with new items to refresh state; auto-removed on unload/disable. |
| `openSettings()` | Opens the unified host settings dialog for this plugin (same dialog as Add-ons → Config). |
| `registerSettingsOpener(opener)` | Legacy API kept for older plugin code; new plugins should use `registerSettingsPanel`. |

Additional global bridge (shared by host/debug/plugins):

```js
window.ankiWebPlugins = {
    version: "1.0.0",
    emit(event, payload),      // host calls it directly from any module, no import needed
    on(event, handler),        // returns an unsubscribe function
    getPlugins(),              // current persisted records
    getErrors(),               // [{ pluginId, name, message, at }]
};
```

> `window.ankiWebPlugins` is installed automatically when the runtime module is first imported (triggered when the App imports `@/features/plugins`), in `initPlugins()`, and when installing a plugin. Type declarations are in `runtime.ts`'s `declare global`; **do not** redeclare the same property with a different type in `vite-env.d.ts`.

Host reviewer helper (used by the unofficial Toggle front/back plugin): `window.__ankiUi.reviewerShowQuestion()` — or dispatching `new CustomEvent("ankiweb-ng:reviewer-show-question")` on `window` — asks the reviewer (when it is in the answer state, and not busy) to show the question side again.

---

## 4. Event Contract

The runtime only provides the `on` / `emit` bus and the global bridge; **events are emitted by the host at appropriate lifecycle points**. Agreed public event names (`PLUGIN_EVENTS`):

| Event | Suggested payload | Host emit location (suggested) |
| --- | --- | --- |
| `main:ready` | `{ view?: string }` | After `App.tsx` mounts and `await initPlugins()` completes: `window.ankiWebPlugins?.emit("main:ready", { view: useAppStore.getState().view })`. Currently `App.tsx` around lines 318-322 already calls `initPlugins()`; it can be made async and then emit (emit only once; dedupe with a ref under StrictMode). |
| `screen:opened` | `{ screen: string, params?: object }` | When switching screens/opening child windows: `store.setView` / `openWindow` (`src/app/store.ts`), or an `App.tsx` effect watching `view` / `activeScreen` changes. |
| `reviewer:show-question` | `{ cardId?: number }` | When `src/features/study/ReviewerView.tsx` displays the question side (at render/question change before `showAnswer`, around state transitions at lines 417-433). |
| `reviewer:show-answer` | `{ cardId?: number }` | Where `ReviewerView.tsx` successfully displays the answer in `showAnswer` / `reveal` (around lines 572-623). |
| `card:rendered` | `{ cardId?: number, side: "question" \| "answer", html?: string }` | After card HTML is injected into the DOM: `ReviewerView.tsx` (around lines 1757-1790) and `CardPreviewDialog.tsx` / editor preview. |
| `profile:changed` | `{ profileId: string \| null }` | After a successful account switch: `ProfilesDialog.tsx` at successful `openProfile` (around lines 102-115, 201); `src/app/extraDialogs.tsx` at `anki.openProfile` for account switching (around line 1138). |
| `sync:finished` | `{ ok: boolean, message?: string }` | In `src/app/store.ts` `syncNow`'s completion/failure branches (around lines 378-397). |

Additional conventions:

- The event bus is **in-memory for the current page only**: no cross-tab, no persistence. Multiple tabs each load enabled plugins and share the same localStorage plugin records.
- The host should emit `main:ready` after `initPlugins()` resolves; plugins installed later do not receive a `main:ready` that has already passed (they can initialize directly in `setup`, or the host can replay it for them after `installPlugin` succeeds).
- Plugins can communicate with each other using arbitrary custom event names via `api.emit` / `api.on`.
- Wired by host: `initPlugins()`, `window.__ankiUi.notify`/`openWindow`, events `main:ready`/`screen:opened`/`reviewer:show-question`/`reviewer:show-answer`/`card:rendered`/`sync:finished`/`profile:changed` (see §8); without a host, `api.notify` still falls back to the built-in DOM toast. Events that are not emitted simply are not received by plugins and do not affect loading.

---

## 5. Runtime Behavior and Exported Functions

```ts
import {
    // lifecycle / storage
    initPlugins, getPlugins, setPluginEnabled, deletePlugin, reloadPlugin,
    installPluginSource, installPluginFromFile, installPluginFromUrl,
    BUILTIN_PLUGINS, builtinPluginUrl, isBuiltinPluginInstalled,
    checkForPluginUpdates,
    hasPluginSettings, openPluginSettings,
    getPluginError, getPluginErrors, isPluginLoaded, isPluginsInitialized, subscribePlugins,
    // events
    emitPluginEvent, onPluginEvent, PLUGIN_EVENTS,
    // card injection
    getPluginCardCss, getPluginCardScripts,
    // types/constants/errors
    PLUGIN_API_VERSION, PLUGINS_STORAGE_KEY, MAX_PLUGIN_BYTES, PluginError,
    __setPluginModuleLoader, __setPluginRpcReadyTimeoutForTests, __resetPluginRuntimeForTests,
} from "@/features/plugins";
```

- **`initPlugins()`**: idempotent (repeated calls return the same Promise and do not run `setup` again). Reads plugins with `enabled` from localStorage and loads them one by one; **a single plugin failure does not affect others** (errors are recorded in `getPluginError(id)` / `getPluginErrors()` and shown in the dialog). **Loads even without the wasm core (`?mock`) or when not logged in**; in that case `api.anki` is `null` and `api.rpc` rejects after waiting for the timeout, which plugins must handle themselves. Also installs the `window.ankiWebPlugins` bridge.
- **`installPluginSource(code, { filename?, sourceUrl? })`**: validate → persist (default `enabled: true`) → load immediately. Returns the record; if `setup` throws, the plugin is still installed but the error is recorded (use `getPluginError(id)` with the return value to check).
- **`installPluginFromFile(file)`**: accepts `.js` / `.mjs`; explicitly rejects `.ankiaddon` / `.zip` / `.py` with the reason; rejects other extensions; read failure or validation failure throws `PluginError`.
- **`installPluginFromUrl(url)`**: http/https only; GET fetches text (`credentials: "omit", cache: "no-store"`). Rejects `.ankiaddon/.zip/.py` paths before the request; network/CORS failure (`fetch` TypeError) shows hint "may be a cross-origin CORS restriction or network error"; HTTP non-2xx reports "HTTP {status}"; an HTML page response reports "not a JavaScript plugin file".
- **`BUILTIN_PLUGINS` / `builtinPluginUrl(entry, origin, baseUrl?)` / `isBuiltinPluginInstalled(entry, installed)`** (`catalog.ts`): static catalog of the 8 unofficial Anki Web NG plugins shipped under `public/plugins/` (Auto Sync, Enhance main window, FSRS Helper, Hide Mouse Cursor, Progress Bar, Review Heatmap, SwiftAnki, Toggle front and back). `entry.name` matches the module's `manifest.name`, so the dialog detects already-installed copies; `builtinPluginUrl` resolves `plugins/<file>` under the app base URL. The old bundled sample plugins (`examples/plugins/hello.js` and `card-frame.js`) and `installSample()` were removed.
- **`setPluginEnabled(id, enabled)`**: writes storage → enable loads, disable disposes and removes styles/listeners/card injection; disabling clears that plugin's error. If `setup` fails on enable: the record remains `enabled: true` and the error stays visible (can click "Reload" to retry or disable); disabling can recover at any time.
- **`deletePlugin(id)`**: delete from storage → dispose/unload → clear errors. `setPluginEnabled` / `deletePlugin` / `reloadPlugin` throw `PluginError("not_found")` for nonexistent ids.
- **`reloadPlugin(id)`**: after dispose, if the record is still enabled, import + setup again.
- **`subscribePlugins(listener)`**: notifies on install/delete/toggle/load-result changes (the dialog refreshes with a `useState` tick); returns an unsubscribe function.
- **Error object**: `PluginError` carries `code`: `empty | too_large | desktop_plugin | unsupported | syntax | invalid | setup | not_found | network | storage | unavailable`, and `message` is already user-facing copy (via `__t`).

---

## 6. Installation Methods and Dialog

Entry: **Tools → Plugins** (menu `menu-addons`, shortcut `Ctrl+Shift+A`) opens `AddonsDialog`, laid out like the original desktop Anki **Add-ons** window: a single installed-plugin list on the left and a column of action buttons on the right. The dialog uses the existing `Dialog` primitive, **with no Windows title bar/close ×**; Esc/the footer "Close" button closes it (Esc disabled while an operation is in progress).

- **Left pane**: hint line ("Changes take effect immediately."), the installed list (`role=listbox`, `data-testid=plugin-list`) and the compact desktop-addon notice (`data-testid=plugin-desktop-notice` + `plugin-docs-link`). List rows are `data-testid=plugin-item-<id>` buttons; click to select (selected row uses the standard Anki list highlight; disabled plugins are greyed and suffixed with "(disabled)" / "（已禁用）"). Load failures render below the row (`data-testid=plugin-error-<id>`). Empty state: `data-testid=plugin-empty`. Status hint: `data-testid=plugin-status` (success/info/error).
- **Right action column**:
  - **Get Add-ons…** (`data-testid=plugin-get-addons`): opens a **separate real browser window** at `/plugin-catalog?popup=1` (`openWindow("pluginCatalog")`, forced popup even in in-page mode; falls back to in-page only if popups are blocked). The window renders `PluginCatalogPanel` (`data-testid=plugin-catalog-window`), **not** an in-app dialog. Catalog status: `data-testid=plugin-catalog-status`; list `data-testid=plugin-catalog`; entries `data-testid=plugin-catalog-item-<slug>`; install buttons `data-testid=plugin-catalog-install-<slug>` (installed entries show disabled "Installed"/"已安装"); close window with `data-testid=plugin-catalog-close`. Installing fetches `<base>/plugins/<file>` and calls `installPluginFromUrl`; other same-origin windows sync their loaded plugins via the `storage` event.
  - **Install from file…** (`data-testid=plugin-install-file`, transparently overlaid on the button; accepts `.js/.mjs`).
  - **Check for Updates** (`data-testid=plugin-check-updates`; label 检查更新): calls `checkForPluginUpdates()` — fetches the shipped `/plugins/<file>` for installed built-in plugins and the saved `sourceUrl` for URL-installed plugins, compares code, validates/updates records (preserving id/enabled/settings), reloads changed plugins and reports updated/failed counts (or "No updates available.").
  - **Install from URL…** (`data-testid=plugin-url-open`): opens the small `Install Plugin from URL` dialog (`data-testid=dialog-plugin-url`) with `data-testid=plugin-url-input`, `data-testid=plugin-install-url`, `data-testid=plugin-url-error` and `data-testid=plugin-url-cancel`; success closes the dialog and installs, errors stay in the dialog. The target server must allow cross-origin (`Access-Control-Allow-Origin`).
  - **Config** (`data-testid=plugin-settings`; label 插件设置): enabled for the selected plugin only when it registered `api.registerSettingsPanel` (or legacy opener); opens the unified host settings dialog (`dialog-plugin-settings`, title = plugin name, host close button `plugin-settings-close`, Esc/backdrop host-owned) and closes the Add-ons dialog. Plugins render only into `[data-testid="plugin-settings-content"]`; they cannot change the outer window. Plugins without settings (e.g. Toggle front and back card) keep it disabled.
  - **Reload** (`data-testid=plugin-reload`), **Toggle Enabled** (`data-testid=plugin-toggle`) and **Delete** (`data-testid=plugin-delete`): operate on the selected plugin; disabled until a row is selected. Toggle/Reload/Delete labels keep the original English names ("Toggle Enabled") with localized strings via `__t`.
  - Footer: installed count + Close (`data-testid=plugin-close`).
- Plugins are loaded immediately after installation; the list refreshes automatically via `subscribePlugins`; error messages appear in the corresponding plugin item and status bar. Plugin manifests/names/descriptions and plugin UI text are **English-first**; the Add-ons/catalog dialog chrome is localized through `__t`.

---

## 7. Card Injection Interface (`addCardStyle` / `addCardScript`)

The runtime maintains two registries (in plugin load/registration order; automatically removed on disable/delete/reload):

```ts
getPluginCardCss(): string     // concatenation of CSS registered via api.addCardStyle(css) by all loaded plugins (newline separated)
getPluginCardScripts(): string[] // JS source snippets registered via api.addCardScript(js) by all loaded plugins (one entry each)
```

**This task did not modify card rendering code (to avoid conflicts with runtime-gaps / lead), only provides data interfaces; suggested wiring points are as follows:**

1. **Review view (`src/features/study/cardHtml.ts` + `ReviewerView.tsx`)**
   - Styles: at the end of `buildCardCss()` (around lines 317-322), also scope-wrap the plugin CSS per card, e.g.
     ```ts
     const pluginCss = scopeCardCss(getPluginCardCss(), scope);
     return `${base}\n${night}\n${scopedNote}\n${pluginCss}`;
     ```
     This way `ReviewerView.tsx` line 1790 `<style>{state.rendered?.scopedCss ?? ""}</style>` naturally carries plugin styles, and `.card { ... }` is scoped to the card host so it does not pollute the shell. You can also append a separate `<style>{getPluginCardCss()}</style>` after that line in `ReviewerView` (mind scoping yourself).
   - Scripts: `<script>` in React JSX does not execute. In the `useEffect` after `ReviewerView` renders the card, use the DOM API to create a `<script>` node for each script snippet (or `new Function(js)()`), and clean up old nodes when the card changes/unmounts. Note: `getPluginCardScripts()` returns source strings; the host is responsible for execution timing (once after each render).
   - `card:rendered` event: in the same render effect, `window.ankiWebPlugins?.emit("card:rendered", { cardId, side })`.
2. **Editor/template preview (`src/features/editor/preview.ts`, `CardPreviewDialog.tsx`)**
   - The preview iframe is a sandboxed `srcdoc`: when assembling the HTML, include `<style>${getPluginCardCss()}</style>`; if scripts are needed, append `<script>${getPluginCardScripts().join("\n")}</script>` at the end of `srcdoc`, and ensure the iframe `sandbox` includes `allow-scripts` (the current preview may not enable it; styles can still be injected without scripts). Note that plugin CSS uses `.card` selectors, and the card in the preview document is usually also `.card`, so it applies directly (or use `scopeCardCss` as well).
3. **Plugins using `addCardStyle`**: before the host wiring in §7, installing one will not change card appearance, but you can verify in the dialog that enabling/disabling toggles `getPluginCardCss()` between including/excluding its CSS.

Exported: `getPluginCardCss`, `getPluginCardScripts` (import from `@/features/plugins` or `./runtime`).

---

## 8. Host Wiring (for lead)

### Wired (already present in the current repo, verified)

- `src/app/App.tsx`: imports `initPlugins` and calls it after mount (loads user plugins in each window); wires `window.__ankiUi.notify` (via ToastHost)/`openWindow`, and events `main:ready`, `screen:opened` (`App.tsx`).
- Other host events: `reviewer:show-question`/`reviewer:show-answer`, `card:rendered` (`src/features/study/ReviewerView.tsx`), `sync:finished` (`src/app/syncBridge.tsx`), `sync:media-finished` (background media task completion in `src/features/sync/controller.ts`), `profile:changed` (`src/features/options/ProfilesDialog.tsx`).
- Reviewer helper: `ReviewerView` listens for `ankiweb-ng:reviewer-show-question` and returns from answer to question; `window.__ankiUi.reviewerShowQuestion()` dispatches it (`src/app/App.tsx`).
- Sync helper: `window.__ankiUi.syncNow()` starts the normal sync flow (login overlay / SyncCollection / media sync) without needing the toolbar button; `src/app/App.tsx` wires it to `triggerSync()` (`src/app/syncBridge.tsx`).
- Card template field filters: `api.registerFieldFilter(name, handler)` + `api.registerFieldFilterPreparer(async ({cardId}) => ...)` — handled by `applyPluginFieldFilters`/`preparePluginFieldFilters` in `runtime.ts` and consumed by `flattenNodes`/`buildRenderedCardAsync` in `study/cardHtml.ts`, `ReviewerView.tsx` and `browse/data.ts`.
- Desktop-parity host capabilities added for the unofficial ports:
  - **Deck drag-and-drop reparent**: `tr.deck-row[draggable]` in `DeckBrowser.tsx` can be dropped on another deck row (becomes a child) or on the top-level drop row `tr.top-level-drag-row[data-testid="deck-top-level-drop"]` (parent 0); `DeckBrowserScreen` calls `store.reparentDeck`, the backend adapter calls `DecksService.ReparentDecks({ deckIds: [id], newParent })`, then refreshes decks.
  - **Undo/redo plugin events**: `actions.ts` and `ReviewerView.doUndo/doRedo` emit `undo:done` / `redo:done` with `{ scope: "app" | "review", direction, operation: string | null }` after a successful operation (Progress Bar uses this to mirror desktop `state_did_undo`).
  - **Plugin Browser sort keys**: `api.registerBrowserSortValue(key, handler)` plus `window` events `ankiweb-ng:browse-sort` / `ankiweb-ng:browse-sort-changed`, wired in `browse/columns.ts` and `BrowserPanel.tsx` (used by FSRS Helper's Target R column).
  - **Plugin settings window & Tools menu grouping**: `api.registerSettingsPanel(renderer)` renders plugin settings inside the host-owned `PluginSettingsDialog` (Config button / `api.openSettings()`); `api.registerToolsMenu(items)` renders Tools → <plugin name> submenus; `PluginCatalogWindow` opens the built-in catalog in a real browser window; `migrateBuiltinPluginRecords` refreshes installed built-in plugins (including legacy pre-English names/versions) from the shipped `public/plugins/*.js` on startup and after media-sync apply (preserving id/enabled/settings), and cross-window `storage` sync loads/unloads plugins changed by another window.
- Popup window reuse: `store.ts` remembers popup windows by name and forwards new parameters via `postMessage` (`ankiweb-ng:open-window`); `BrowseWindow.tsx` listens and re-runs the new `initialSearch` (e.g. Review Heatmap clicking another day while Browse is already open in popup mode).
- **Media-synced plugin registry & settings** (`src/features/plugins/mediaSync.ts`, wired in `runtime.ts`): the installed plugin list and a settings snapshot (all `ankiweb-ng.plugin.*` keys + app UI preference allow-list) are mirrored to `collection.media/_ankiweb_ng_plugins.json` and `collection.media/_ankiweb_ng_settings.json`, pulled before plugins load and again after sync (`sync:finished`/`sync:media-finished`), pushed on local changes (debounced), and flushed at the start of `syncAction()` before collection/media sync. `src/runtime/vfs.ts` bumps parent-directory mtimes on child writes/removals so the core media change tracker detects the files. See [WEB-PLUGINS.md](./WEB-PLUGINS.md) for the user-facing description.
- Card injection: `getPluginCardCss()`/`getPluginCardScripts()` are wired into review (`ReviewerView`/`study/cardHtml.ts`) and the add/browse preview documents (`editor/data.ts`, `browse/format.ts`); plugins using `addCardStyle`/`addCardScript` take effect once installed.
- Documentation link: `scripts/copy-public-docs.mjs` copies `docs/PLUGINS.md`, `docs/WEB-PLUGINS.md` and `docs/audit/reuse.md` to `public/docs/` during `pnpm build` (in-app `/docs/PLUGINS.md` works).
- `src/app/dialogs.tsx`: imports `AddonsDialog as RealAddonsDialog` (line 31); `case "addons"` renders `<RealAddonsDialog key="addons" open onClose={closeDialog} />` (around lines 467-468).
- `src/app/store.ts`: `DialogKind` includes `"addons"` (line 42).
- `src/app/menus.tsx`: Tools menu `menu-addons` → `store.openDialog("addons")` (line 109).
- `src/app/actions.ts`: `addonsAction()` → `openDialog("addons")` (lines 96-98); `src/app/hotkeys.ts` (around line 68) also points to it.

### Historical Wiring Suggestions (already implemented in the current repo)

1. **`window.__ankiUi.notify` / `openWindow`**: the `__ankiUi` effect in `src/app/App.tsx` already provides `notify(text, tone)` (via `useAppStore.getState().notify` → `ToastHost`) and `openWindow`; `src/vite-env.d.ts` has the optional types. Without a host, the runtime still has the built-in DOM toast fallback.
2. **Event emit**: `main:ready`, `screen:opened` are triggered in `App.tsx`; also wired are `reviewer:show-question`/`reviewer:show-answer`, `card:rendered`, `sync:finished`, `profile:changed` (see above). StrictMode double execution is deduped with a local flag; `initPlugins()` is idempotent.
3. **Card injection**: `cardHtml.ts` / `ReviewerView.tsx` / `editor/data.ts` / `browse/format.ts` already read `getPluginCardCss()` (and `getPluginCardScripts()` for previews); coexists with runtime-gaps' MathJax/IO injection.
4. **Documentation link**: the dialog link points to `/docs/PLUGINS.md`; `pnpm build` uses `scripts/copy-public-docs.mjs` to copy `docs/PLUGINS.md` and `docs/audit/reuse.md` to `public/docs/`, accessible in dev/preview/Worker.
5. No need to redeclare `window.ankiWebPlugins` in `vite-env.d.ts` (the type is provided by `runtime.ts`'s `declare global`).

---

## 9. Security Notes

- **Plugins = full JavaScript privileges**: plugins execute inside the app's main page (same origin) and can read/write the DOM and `localStorage`, read or modify the entire collection via `window.__anki` / `api.rpc`, and make arbitrary network requests. There is no sandbox/permission system/signature check; the size limit and format check are not security boundaries.
- **Only install code you trust**: especially from URL installs or `.js` files sent by others; review the source before installing. The runtime cannot undo malicious code that has already executed.
- **Plaintext storage**: plugin source is stored in `localStorage`, which same-origin XSS or any installed plugin can read/tamper with (including replacing other plugins' code). Clearing site data deletes plugins as well.
- **URL install** is subject to CORS but does not verify origin/integrity, and has no auto-update/version checks.
- **CSP**: the app currently sets no CSP; if a CSP is added to the page in the future, it needs to allow `script-src blob:` (the runtime dynamically imports plugins via blob URLs) and allow the network connections plugins require, or plugin loading will fail.
- **Deleting a plugin** only removes local records and runtime resources; it does not revoke data it has already sent externally; if you suspect a plugin, change/rotate relevant credentials after removing it.

---

## 10. Differences from Official Desktop Add-ons

| Dimension | Official desktop add-ons | Anki Web NG browser JS plugins |
| --- | --- | --- |
| Language/runtime | Python 3 + desktop Anki's Python process | JavaScript ES module, runs in the page |
| Packaging | `.ankiaddon`/`.zip` package (`__init__.py` + `manifest.json` + resources) | Single file `.js` / `.mjs`, ≤512 KB |
| UI capability | PyQt6/QtWebEngine arbitrary Qt windows/widgets/Web views | No Qt; interacts with the host via `notify` / `openDialog` / `openWindow` / `addGlobalStyle` / card injection; cannot create arbitrary desktop windows |
| File system | Full desktop filesystem | Browser sandbox; the core accesses the collection/media via RPC (no arbitrary disk paths) |
| Install sources | AnkiWeb add-on store/local `.ankiaddon`/URL | Local `.js/.mjs`, arbitrary http(s) URL (CORS required), built-in samples; **no plugin store** |
| Storage location | Desktop profile's `addons21/` + config files | Browser `localStorage["ankiweb-ng.plugins"]` (isolated per origin) |
| Lifecycle | `__init__.py` import, hook registration, profile toggle | `setup(api)`, return dispose, enable/disable/delete/reload; single failure isolated |
| Events/hooks | `aqt.gui_hooks` (many desktop hooks) | A small set of agreed events + `window.ankiWebPlugins` bridge (see §4; host already wired `main:ready`/`screen:opened`/`reviewer:*`/`card:rendered`/`sync:finished`/`profile:changed`, extend others per the §4 table) |
| Card styles/scripts | Modify card templates/note types or the reviewer webview | `addCardStyle` / `addCardScript` registry (`getPluginCardCss()` / `getPluginCardScripts()` already wired into review and add/browse previews; does not rewrite note templates) |
| Settings UI | Plugin-defined Qt settings dialog | No plugin settings UI/storage helper (plugins can use `localStorage` themselves or host capabilities) |
| Update mechanism | "Check for updates"/AnkiWeb download | No auto-update; manually delete and reinstall |
| Ecosystem | Can install existing AnkiWeb add-ons | **Cannot** reuse the desktop add-on ecosystem; only purpose-written browser JS plugins |
| Platforms | Windows/macOS/Linux desktop | Browser (including mobile browsers, depending on performance and localStorage quota) |

---

## 11. Built-in Plugin Catalog (Anki Web NG, not Anki official)

`public/plugins/` ships 8 **unofficial, user-made browser ports** of well-known desktop add-ons (Auto Sync, Enhance main window, FSRS Helper, Hide Mouse Cursor, Progress Bar, Review Heatmap, SwiftAnki, Toggle front and back card). They are **not** official Anki add-ons and are not affiliated with or endorsed by Anki or the original authors. The old bundled sample plugins were removed. All 8 manifest names/descriptions, plugin UI strings and code comments are **English-first**; each manifest name is the plain desktop add-on name and matches `src/features/plugins/catalog.ts`.

The built-in catalog opens in a **separate browser window** (`/plugin-catalog?popup=1`, route kind `pluginCatalog`, panel `PluginCatalogPanel`) from the Add-ons window's **Get Add-ons…** button, listing the 8 plugins with short English descriptions and one-click install buttons (`data-testid=plugin-catalog*`). Installing fetches `<base>/plugins/<file>` from the same origin and installs it as a normal browser JS plugin (the manifest name/version identifies an installed copy). Installed built-in plugins whose name/version differs from the shipped catalog (including old Chinese-named versions) are migrated automatically at startup/media-sync apply. See [WEB-PLUGINS.md](./WEB-PLUGINS.md) for the per-plugin list, disclaimers and implementation notes.

---

## 12. Limitations and Known Gaps

- **Python/desktop plugins cannot run**: no Python interpreter, Qt/PyQt6, QtWebEngine, desktop APIs, or arbitrary filesystem; `.ankiaddon/.zip/.py` and code containing Python/PyQt markers are explicitly rejected; the Pyodide approach is infeasible (§1).
- **Cannot use the AnkiWeb add-on store/desktop add-ons**: no plugin store, ratings, auto-updates, or signatures; all plugins must be single-file browser JS.
- **Single-file limitation**: no multi-file packages with relative imports; no build tools/bundling step (authors bundle into a single file themselves). Dynamic import of remote URLs is theoretically possible but unsupported (CORS/offline/security).
- **Storage limits**: localStorage is about 5 MB/origin, and plugin source counts toward it; isolated per origin (scheme+host+port), so the plugin list is not shared after changing domain/port; clearing browser data loses plugins; no plugin-list export/import (you can manually copy localStorage).
- **Events**: the host already wired `main:ready`, `screen:opened`, `reviewer:show-question`/`reviewer:show-answer`, `card:rendered`, `sync:finished`, `profile:changed`; other events if needed (such as `dialog:*`, `collection:*`, etc., per the §4 table) still need host emit per §4/§8; events not emitted cannot be received by plugins.
- **Card injection is wired**: `getPluginCardCss()/getPluginCardScripts()` are read by review (`ReviewerView`/`cardHtml.ts`) and add/browse preview documents (`editor/data.ts`, `browse/format.ts`); `card-frame.js` styles are visible in review/preview, and scripts execute in the preview iframe.
- **`window.__ankiUi.notify` is wired**: `api.notify` goes through the App's `ToastHost` (the runtime's built-in DOM toast is only a fallback without a host).
- **No cross-tab plugin events**: each tab loads plugins independently and runs `setup` separately; localStorage records are shared, but runtime events are not broadcast; installing in multiple tabs at once may overwrite each other (last-write-wins).
- **No auto-updates/version comparison**: reinstalling the same plugin gets a new id (the old record must be deleted manually).
- **Untrusted plugins have no privilege isolation**: plugins cannot be restricted from accessing the page or data like an iframe/sandbox (card scripts also need access to the card DOM); the security model relies entirely on users installing only trusted code.
- **`rpc` depends on `window.__anki`**: in mock mode/while the core is not ready, it rejects after waiting 5 seconds (plugins should catch); `api.anki` is `null`.
- **Documentation link deployment**: `/docs/PLUGINS.md` is served statically by Vite in dev; production builds use `scripts/copy-public-docs.mjs` during `pnpm build` to copy `docs/PLUGINS.md` (and `docs/audit/reuse.md`) to `public/docs/`, deployed with `dist/`.

---

## 13. Testing and Verification

### Node Unit Tests

```bash
node --experimental-strip-types --test src/features/plugins/__tests__/plugins.test.ts
```

Coverage (18 items, all pass):

- Install/persist/load + full API delegation (`version/manifest/anki/rpc/notify/openDialog/openWindow/refresh/getState/getProfileId/on/emit/addGlobalStyle/addCardStyle/addCardScript`);
- Named `setup`, `export default { setup, manifest }`, manifest omitted falling back to file name/version;
- Disable disposes/cleans up styles and card injection/unsubscribes listeners → re-enable; delete; error for nonexistent id;
- `initPlugins()` idempotent, loads only enabled, simulated restore after refresh;
- Bad plugin isolation (setup throws, syntax error, missing setup, disabled plugin not executed) and `getPluginError/getPluginErrors`;
- `reloadPlugin` re-imports + disposes; enable failure keeps enabled + records error, disable clears;
- Empty code / over 512KB / exactly 512KB boundary / syntax error / top-level throw / missing setup / non-object manifest are not written to storage;
- Desktop plugin rejection (`.ankiaddon/.zip/.py` files, `from aqt`, `import PyQt6`, code containing the `python` marker, `.js` with Python content);
- File install (`.js/.mjs`, fallback file name, extension/read/syntax errors);
- URL install success, CORS failure, HTTP 404, HTML response, empty/invalid/non-http/desktop-extension validation (mock fetch);
- `BUILTIN_PLUGINS` catalog lists 8 unique unofficial English-first plugins whose descriptions/original references are present and whose names match the `manifest.name` of the shipped `public/plugins/*.js` files (all plugin files have no CJK characters); `builtinPluginUrl` resolves under base URLs; `isBuiltinPluginInstalled` matches by manifest name;
- `registerSettingsPanel` / `mountPluginSettings` / `registerToolsMenu` / `getPluginToolsMenuGroups`: renders inner settings content into a host container (returns cleanup), registers Tools-menu items grouped by plugin, legacy opener compatibility, and cleans up on disable/delete;
- `rpc` rejects on timeout with no core, waits and succeeds when the core appears later; event bus isolates throwing handlers and supports unsubscribe;
- localStorage corruption tolerance, write failure reports storage error; DOM toast fallback when notify has no host.

### Real Browser Verification (harness, no wasm core / no App shell)

```bash
pnpm exec vite --host 127.0.0.1 --port 5199 --strictPort --bypass-lock
# Open http://127.0.0.1:5199/src/features/plugins/__harness.html in the browser
```

The harness provides `window.__ankiUi` (records notify/openDialog/openWindow/refresh), `window.__harnessLog`, `window.ankiWebPlugins`, and `window.__pluginsRuntime`; it does not load the wasm core (verifies mock/not-logged-in scenarios). Measured with Playwright (Chromium headless, 1280×840): all 13 groups pass:

1. Dialog shell, info bar (Python/Qt/ankiaddon reasons + `/docs/PLUGINS.md` link), all testids, empty state, no Windows title bar/close ×;
2. "Install sample plugins" → 2 items, load immediately, `notify` goes through host, `<style data-anki-plugin>` injected, `getPluginCardCss()` contains border CSS;
3. `window.ankiWebPlugins.emit("main:ready", ...)` triggers both the hello plugin listener and the host listener;
4. Toggle disable → card CSS cleared, hello style retained, `isPluginLoaded=false`; re-enable → re-import/setup, CSS restored;
5. Refresh page → both plugins auto-load from localStorage and execute;
6. Local `.js` file install → loads immediately, global style/card style/card script registered, name/version/author/description shown;
7. `.ankiaddon`, `.py`, `.js` containing `from aqt`, `.js` with syntax error, and `.txt` are all rejected and add no record;
8. URL install (local HTTP across ports + CORS) succeeds; no CORS header → hint mentions CORS; 404 → HTTP 404; HTML response → explicit error;
9. Delete URL plugin → record and card injection removed;
10. Plugin whose setup throws → error in the list (`plugin-error-<id>`), status bar error, other plugins stay loaded; disabling clears the error, deleting removes it;
11. Installing a plugin after mounting a fake `window.__anki` → `api.rpc("DecksService","DeckTree",{now:1})` actually calls through, `getProfileId()` returns `"harness-profile"`, notify succeeds;
12. "Close" hides the dialog and triggers `onClose`, reopening works;
13. No uncaught `pageerror` (only expected CORS/404 network console errors).

> The harness file matches the `__harness` rule and does not participate in i18n extraction or production build entries; it is only for dev/QA verification.

Additionally, a quick `?mock` verification was done on the wired real app (current dev server, `/` root route): deep link `?mock&dialog=addons` opens the dialog → install samples → 2 items appear, `plugin-status` shows success, hello's `notify` shows via the runtime's built-in DOM toast (the fallback when host `__ankiUi.notify` was not yet wired) → close the dialog → reopen via menu "Tools(T) → Plugins" → after refreshing the page, the App's `initPlugins()` auto-loads enabled plugins and shows the hello notification again; no uncaught `pageerror`. `/docs/PLUGINS.md` returns 200 under Vite dev (production builds copy it to `public/docs/` via `scripts/copy-public-docs.mjs`). Note: at the time of that verification host `__ankiUi.notify` was not yet wired, so it used the runtime fallback toast; it was later wired to use `ToastHost` (see §8).

### Types and i18n

```bash
npx tsc -p tsconfig.app.json --noEmit
node scripts/i18n-extract.mjs --area common   # → "# common — missing en-US: 0"
```

- typecheck passes; 61 new plugin-related UI/runtime strings (including 58 new English strings + reuse of existing `Plugins/Close/Delete`, etc.) all go through `__t`, `common.json` is complete, missing 0.
- No files were modified outside `src/features/plugins/**`, `docs/PLUGINS.md`, `src/i18n/dict/en-US/common.json` (App/menu/dialog wiring was done by lead in parallel).
