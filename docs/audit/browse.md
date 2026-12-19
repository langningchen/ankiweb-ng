# Browser (Browse) upstream-alignment audit — audit-browse

Scope: `src/features/browse/**`, `src/shell/windows/BrowseWindow.tsx`, `src/i18n/dict/en-US/browse.json`, and the
"Create Filtered Deck" dialog assigned separately by lead (`src/app/extraDialogs.tsx` + `src/app/dialogs.css`). Baseline is the 26.11 reference screenshots
(`docs/reference/screenshots/09-browser.png` 1200×780, `24-preview.png` 640×516, `17-create-filtered-deck.png` 526×587,
`browser-menu-*.png`, `23-card-info.png`, etc.), `docs/reference/ui-inventory.md` §7, and the in-repo 26.11 source
(`core/qt/aqt/browser/*`, `core/ts/routes/editor/*`, `core/qt/aqt/forms/*.ui`, `core/ftl/core-repo/core/zh-CN/*.ftl`).

Conclusion: the main UI (menu bar / sidebar / result table / editor / preview) has been rearranged per the reference screenshots and checked item by item; menu items, shortcuts, sidebar tree,
field editor, tags, preview window and dialog sizes are broadly aligned; build, typecheck and EN+dark checks pass. Deep features that are not fully replicated
(rich-text editor, attachments/recording, card info review history, etc.) are listed under "Unfinished / Known Differences".

---

## 1. Main window geometry (1200×780 frame)

Reference `09-browser.png` measured pixel by pixel (`convert … txt:-`) compared with the implementation screenshot (`/tmp/audit-after-frame.png`, saved as
`docs/audit/browse-main-1200x780.png`):

| Area | Upstream (reference image pixels) | Implementation (after fix) | Status |
| --- | --- | --- | --- |
| Menu bar | y 0–20, height 20, background #f5f5f5, bottom edge #e4e4e4; first item `Edit(E)` text x≈8, item spacing≈48 | height 20, #f5f5f5/#e4e4e4, first item x≈8–9 | ✅ |
| Sidebar | x 0–263 (including 12px scrollbar), background #f5f5f5; 16px splitter to its right (264–279) | 264px + 16px splitter, table starts at x=280 | ✅ |
| Center table | x 280–537 (258px viewport), header y 57–77 (21px, #fcfcfc), rows 22px apart, first row selected #dcdcdc, row/column separators #e4e4e4 | header 21px, rows 22px, #dcdcdc, #e4e4e4, viewport x=280–540 | ✅ |
| Default table columns | sort field 100, card template 100, due 76 (about 57 visible, centered, overflow produces a horizontal scrollbar) | `columns.ts` defaults 100/100/76, centered; sort field ascending shows ▲ by default | ✅ |
| Editor | x≈556–1200 (644px), background #f5f5f5; toolbar y 20–56; attachment row y 57–88; field blocks from y=88; tag row at the bottom | editor x=556–1200, toolbar 36px, attachment row 32px, fields from y=88, tags y≈720–758 (reference 721–757) | ✅ |
| Preview overlay | `24-preview.png` 640×516: white content area + 44px bottom bar (#f5f5f5), right side Replay Audio / Back Side Only / ◀ / ▶ (▶ blue outline) | 640×516 overlay, 44px bottom bar, control order and style match | ✅ |

> In upstream, the top row is a continuous 36px band: left segment (above the sidebar) = sidebar filter box + two tool buttons; middle segment (above the table) = Cards/Notes switch + search box;
> right segment (above the editor) = editor toolbar. The implementation uses three 36px top bars, one per column, aligned to the same horizontal line; pixel positions match the reference.

## 2. Sidebar

Evidence: `core/qt/aqt/browser/sidebar/toolbar.py`, `searchbar.py`, `tree.py`, `browser.py setupSidebar` (`grid.addWidget(searchBar,0,0)` +
`toolbar,0,1`), and the top-left crop of the reference screenshot (`Sidebar Filter` input box + magnifier button (selected, grey background) + dashed-box selection button).

| Item | Upstream | Before fix | After fix |
| --- | --- | --- | --- |
| Top filter bar | Input box (placeholder `Sidebar Filter`, 600ms debounce) + 2 checkable tools: magnifier (search mode, selected by default), `selection-drag` (select mode), shortcuts Alt+1/Alt+2 | Filter box hidden inside the sidebar scroll area, no tool buttons; a main search box was also squeezed in at the top of the sidebar | 36px top bar: input box (1:1 task-required testids `browse-sidebar-filter` / `-clear` kept) + `browse-sidebar-tool-search` (selected, grey background), `browse-sidebar-tool-select` |
| Row height/indent | Row height 22px; groups: arrow x≈15, icon x≈31, title x≈48; child icons x≈29–33, title x≈48; expandable child arrow x≈29 | Group title x≈36, not aligned with child title x≈50; row height 22 | Group padding-left 10, gap 6, 12px arrow → icon ≈28, title ≈48; children depth×10; empty "Saved Searches" keeps the icon slot per reference (padding-left 34) |
| Group icons | heart/clock/flag/hollow circle/deck/note type/tag; no-flag=flag with slash, no-tag=tag with slash | no-tag used the normal tag icon; groups had `+` and "None yet…" placeholders | Added `NoTagIcon`; removed `+` (moved to the saved-group right-click "Save Current Search…", testid `sidebar-save-search` moved into the context menu) and the empty placeholder hint; saved items no longer show a hover delete button (delete remains in the context menu) |
| Scrollbar | Permanent 12px classic scrollbar on the right of the sidebar (#d6d6d6 level) | No explicit styling | CSS 12px classic scrollbar (track same as background, thumb #c9c9c9); headless Chromium uses overlay scrollbars, so they do not show in screenshots; real browsers render per CSS |
| Selection tool | Switches the tree to multi-select mode (used with search/context actions) | None | Visually toggles the selected state (`browse-sidebar-tool-*`); tree multi-select binding is not implemented (see §10) |

## 3. Menu bar and menu items

Evidence: item-by-item check against `browser-menu-*.png` + `core/qt/aqt/browser/browser.py setupMenus` + `ui-inventory.md` §7.2/§7.5.

Fixes:
- Menu bar height 20px; `ui-menubar` item padding/margins tightened to match the reference (first item x≈8, item width≈44, spacing≈48).
- **Edit**: keep only Undo (Ctrl+Z), Redo (Ctrl+Shift+Z) (as in upstream 26.11). Removed the previously extra "Create Filtered Deck… Ctrl+G" menu item
  (`menu-create-filtered` removed from the browser menu; Ctrl+G shortcut and related row context-menu functions still work; Create Filtered Deck in the main window "Tools" menu is unchanged).
- **View**: removed the extra separator; kept Full Screen (F11)/Zoom In (I)/Zoom Out (O)/Reset Zoom (R) Ctrl+0. Enabled `.screen-frame:has(.bp.is-maximized)` to fill the viewport (F11 under the new ScreenLayer).
- **Notes**: fixed Add Note… (removed mnemonic A, kept Ctrl+E), Export Notes (E) disabled with no selection; completed the 5 reference separator groups
  (after Add/Remove Tags, before Find Duplicates, after Manage Note Types…); order: Add Note…/Create Copy…/Export Notes (E) | Add Tags…/Remove Tags…/Remove Unused Tags/Add/Remove Tags |
  Change Note Type… | Find Duplicates (D)/Find and Replace (P) | Manage Note Types… | Delete (Ctrl+Del).
- **Cards**: moved mnemonics before the ellipsis for `Set Due Date (D)…`, `Reset (E)…`; `Suspend/Unsuspend`, `Bury/Unbury` use fixed labels (checkboxes reflect state);
  order matches the reference, the menu ends at "Card Info (I)". The previously extra "Export Cards… / Remove Cards" moved into the row context menu (functionality kept, see §8 testid table).
- **Go / Help**: verified to match the reference (Find (F) Ctrl+F, Filter (T) Ctrl+Shift+F, Sidebar Ctrl+Shift+R, Notes (O) Ctrl+Shift+N, Card List Ctrl+Shift+L |
  First Card Home, Previous Card (P) Ctrl+P, Next Card (N) Ctrl+N, Last Card End; Help Docs (G) F1, Support Anki (S), About Anki).
- `Flag` submenu: No Flag (flag with slash) + 7 colored flags + shortcuts Ctrl+1..7, matching the reference.
- Menu widths: set `minWidth` (Edit/View 230, Notes 260, Cards 253, Go 250, Help 220), close to the reference (Cards menu measured x=176–429 → 253px).
- Added checkboxes for browser menu checkable items (Add/Remove Tags, Suspend/Unsuspend, Bury/Unbury) (scoped to `.ui-menu[data-testid^="browse-menu-"]`,
  so other module menus are unaffected); `browse-menu-edit/view/notes/cards/goto/help` are new menu/panel testids.
- Not changed: the global menu hover highlight color (the reference is white on blue, the current shared component uses light grey) belongs to the shared `src/ui/menu.css` component and is out of scope for this task.

## 4. Center area: Cards/Notes switch + search box + result table

- **Switch**: reference is a blue pill (#60a5fa, white dot on the left + white "Cards" text on the right); Notes mode is a grey pill, dot on the right, "Notes" on the left. Implemented as
  `button[role=switch].bp-switch` (added `browse-mode-switch`, removed the old `browse-mode-cards` / `browse-mode-notes`).
- **Search box**: removed the in-box magnifier icon and the extra history clock button (upstream only has a ▾ dropdown); height 22, border #c4c4c4, radius 3, placeholder text and testid
  `browse-search` unchanged; history/saved/save-current-search still open from ▾ (`browse-history-toggle`, `browse-history`, `browse-history-item-*`, `browse-save-search`).
- **Counts**: the reference "N cards, M selected" appears in the window title on desktop (not in the client area); the new screen model has no title bar, so the visible counter was removed from the toolbar
  and replaced with a visually hidden aria-live region (`data-testid="browse-status"`, text still "N cards total · M selected", with "Demo data · " prefixed in mock mode;
  same for busy/searching via `browse-busy`). This avoids adding UI not present in the reference while keeping existing e2e assertions on `browse-status` text (`toContainText` works on hidden elements).
- **Table**: header 21px, rows 22px, header #fcfcfc, rows white, selection #dcdcdc, hover #f5f5f5, separators #e4e4e4; removed the colored strip on the left of the first cell in selected rows (not in the reference);
  sort arrows: ascending ▲, descending ▼ (fixed the reversed direction of the old implementation); default column widths/alignment in §1. Header right-click column selection, row context menu, empty/error states, loading bar kept.
- Minor difference (kept): `formatDue` outputs `New #N` for unseen cards (consistent with repo core `browser_table.rs::card_due_str` →
  `statistics-due-for-new-card = New #{ $number }`); the 26.11 reference screenshot only shows "New" in the 76px centered column; with matching column width/alignment this implementation
  reveals the extra `#`, which is a core copy difference and core semantics were not changed privately.
- Horizontal scrollbar: total column width 276 > viewport 258, so a horizontal scrollbar appears; headless screenshots do not show overlay scrollbars, CSS defines a 12px classic scrollbar (#d6d6d6 thumb).

## 5. Editor toolbar / fields / tags

Evidence: `core/ts/routes/editor/editor-toolbar/*` (`NotetypeButtons` = Fields…/Cards…, `TemplateButtons` = Attach/Record/…), reference crops:
"Fields… / Cards… / Preview" joined white buttons + gear button + format group (B I U | x² x₂ | A▾ | Highlight▾ | Eraser▾ | list×3), second row below
"📎 🎙 fx" small group, no save button on the right.

- Toolbar reordered to the reference order: `Fields…`, `Cards…`, `Preview` (joined white buttons, testids `browse-tab-fields/card/preview` kept), gear (`browse-editor-options`,
  dropdown with three options: Shrink Images / MathJax Preview / Auto-complete HTML tags, written to localStorage; limited by the plain-text editor to storing preferences), grouped format buttons.
- All format buttons work: B/I/U (Ctrl+B/I/U), superscript/subscript, text color A (6 colors), highlight (6 colors), clear format (strip tags), bullet/numbered list, alignment (left/center/right cycle);
  new testids `fmt-color`, `fmt-highlight`, `fmt-clear`, `fmt-ul`, `fmt-ol`, `fmt-align` (old `fmt-sup/sub/bold/italic/underline` kept).
- **Removed the Save button and "modified" marker** (upstream auto-saves): added 700ms debounced auto-save + save on blur (existing) + save before actions + Ctrl+Enter immediate save.
  Self-check script confirmed: edit a field → switch rows and back, the value is persisted (no button click needed). Testids `browse-save`, `browse-dirty` removed (see §8).
- Attachment row: `📎 / 🎙 / fx` joined 22px small buttons; fx wraps the selection in `\(\)` (MathJax inline); clicking Attach/Record shows
  "Add attachment/recording is not available in this version." (via the existing `browse-notice`); real media insertion is not implemented.
- **Field blocks**: reference has the whole field group in a #c4c4c4 border, 30px header (#f5f5f5, ▾ + name + right `‹›` handle), white input (1px #c4c4c4, min 42px,
  15–16px text). Implementation matches (`bp-field` border, 30px header, white input/16px/min 42px, right `‹›` placeholder handle with no function); clicking the header collapses.
- **Tags area**: pinned to the bottom of the editor; header "▾ N tags"; white rounded box (#c4c4c4 border) with a left tag icon + white outlined chips (black text + trash icon,
  matching the reference trash delete icon, replacing the old ×) + input area; removed the self-invented "Type a tag and press Enter…" hint line; with no tags the input shows placeholder "Add tags…",
  with tags it is left empty; error row kept. Testids `browse-tags`, `browse-tag-<name>`, `browse-tag-input` unchanged.
- Editor background unified to #f5f5f5 (was #f0f0f0), 22px bottom padding under the tags area (reference bottom margin≈23px).
- **Preview**: previously a "Preview" tab inside the editor (front/back iframes + zoom info); now a floating preview window (640×516, centered on the browser frame,
  shadow border), white content area shows the current side (question/answer), bottom bar "Replay Audio / ☐ Back Side Only / ◀ / ▶"; behavior matches `previewer.py`:
  default front → ▶ shows back → ▶ next card / ◀ back to front / ◀ previous card; `Back Side Only`=show back only; shortcuts ←/→/B/Esc/Ctrl+Shift+P;
  Esc closes only the preview, not the window. Testids: `browse-preview`, `browse-preview-overlay` (panel 640×516), `browse-card-frame` (iframe),
  `browse-preview-prev/next/only-back/replay`, `browse-preview-loading/error`.
  "Replay Audio" is not wired to audio playback (the current preview has no audio pipeline); clicking it has no effect.

## 6. Create Filtered Deck dialog (assigned by lead)

Evidence: `docs/reference/screenshots/17-create-filtered-deck.png` (526×587), `core/qt/aqt/forms/filtered_deck.ui`
(geometry 526×587; QGroupBox Deck/Filter/Second Filter/Options; Name/Search/Limit/Order; resched / secondFilter / allow_empty;
`decks-build = Create Filtered Deck`), `core/qt/aqt/filtered_deck.py` (`DEFAULT_ORDER = RANDOM`, `limit_2` default 20, `order_labels` from
`DecksService.FilteredDeckOrderLabels`, rebuild button text `actions_rebuild`).

- Both implementations were rewritten to the same structure and the same `.cfd-*` styles:
  - Application-level `CreateFilteredDeckDialog` in `src/app/extraDialogs.tsx` (main window Tools → Create Filtered Deck; lead measured it as 480×347 before) →
    now 526×587; default name comes from `Filtered Deck HH:MM` returned by `GetOrCreateFilteredDeck` (the Chinese UI reference also shows the English name);
  - Browser-side same-named dialog in `src/features/browse/extraDialogs.tsx` (Ctrl+G, previously 480×347 class) → also 526×587, testids kept:
    `filtered-dialog/filtered-name/filtered-search/filtered-limit/filtered-order/filtered-cancel/filtered-submit/filtered-error`.
- Layout: `Deck` (Name:), `Filter` (Search / Limit + "cards, order" + order dropdown, default "Random"), after checking "Enable Second Filter" the
  `Second Filter` group appears (Search / Limit 20 / Random), `Options` ("Reschedule cards based on my answers in this deck.", "Enable Second Filter",
  "Create/update this deck even if empty."), bottom-right grey text "Show all excluded cards" (disabled in the reference, kept disabled), bottom bar left "Help" right "Cancel" + "Create Filtered Deck".
- Submit logic: first/second filter conditions written to `config.searchTerms`, `allowEmpty` now controlled by the checkbox (previously always true), `reschedule` maps to its checkbox.
  Application-level testids kept: `dialog-create-filtered/filtered-name/filtered-search/create-filtered-ok` (used by e2e/tools.spec.ts); the removed
  `filtered-limit/filtered-order` were renamed/kept in the new structure: `filtered-limit`, `filtered-order` still exist; new interactions add `filtered-search2/filtered-limit2/filtered-order2`.
- Self-check: application-level panel 526×587, title groups `Deck/Filter/Options`, name `Filtered Deck 19:34`; browser-side 526×587; no console/page errors.

## 7. Other dialogs (size/copy compared with `forms/*.ui`)

| Dialog | Upstream size (.ui) | Before fix | After change | Notes |
| --- | --- | --- | --- | --- |
| Export Notes/Cards (CSV) | 26.11 export dialog `exporting.ui` 550×200 (format/scope/options groups) | 460 wide, radio scope + checkbox options, height 311 | width 550 (self-check 550×311) | This implementation is CSV export (`browse-extra` e2e asserts CSV download), not 26.11 `ExportDialog`; width aligned, height/content are a reduced version (see §10) |
| Find Duplicates | `finddupes.ui` 531×345 | 560 wide, height varies with results | width 531 (initial 531×182, grows after results appear) | Field/optional filter/Search button kept; the reference fixed result-list area is not always present |
| Find and Replace | `findreplace.ui` 479×247 | 460 | 479 | Content items (field/regex/ignore case/selected notes only) kept |
| Reset Cards | `forget.ui` 235×118 | 440 wide with description | 300 wide (135 high) | Only two checkboxes + Cancel/OK; this implementation keeps one description line |
| Reposition | `reposition.ui` 299×229 | 440 | 320 (191 high) | Starting position/step/random/move existing cards |
| Change Note Type | `changemodel.ui` 362×391 (25.06 Qt) / Svelte page in 26.11 | 600 | 600 (147 high, grows after result list loads) | 26.11 uses a standalone route, width kept at 600 |
| Card Info | `23-card-info.png` 800×800 (with review history) | 446×356 | unchanged (446×356) | See §10: field set differs from reference, no review history, listed as unfinished |
| Add Note | Desktop has a 750×493 Add window | 560 modal | unchanged | Kept as an approximate modal (see §10) |
| Grade Now / Choose Deck | — | 420 / 400 | unchanged | Consistent with reference interaction |

## 8. testid changes (old → new)

Added:
- Sidebar: `browse-sidebar-tool-search`, `browse-sidebar-tool-select`, `browse-sidebar-filter` moved to the sidebar top bar (same id).
- Menus: `browse-menu-edit/view/notes/cards/goto/help` (menu button and panel `*-menu`), `menu-add-note`, `menu-card-info`.
- Editor: `browse-mode-switch`, `browse-editor-options`, `fmt-color`, `fmt-highlight`, `fmt-clear`, `fmt-ul`, `fmt-ol`, `fmt-align`.
- Preview: `browse-preview-overlay`, `browse-preview-prev`, `browse-preview-next`, `browse-preview-only-back`, `browse-preview-replay` (`browse-preview`, `browse-card-frame` unchanged).
- Row context menu: `row-export-cards`, `row-remove-cards` (old `menu-export-cards` and "Remove Cards" in the Cards menu moved into the context menu).
- Filtered deck: `filtered-enable-second`, `filtered-search2`, `filtered-limit2`, `filtered-order2`, `filtered-allow-empty`, `filtered-reschedule`, `filtered-help`,
  `filtered-excluded` (application-level also has `filtered-cancel`, `filtered-help`; e2e-dependent `dialog-create-filtered/filtered-name/filtered-search/create-filtered-ok` unchanged).

Removed/semantic changes:
| Old testid | Status | Replacement |
| --- | --- | --- |
| `browse-save`, `browse-dirty` | Removed (upstream auto-saves, no save button) | Auto-save (700ms debounce + blur + before action + Ctrl+Enter) |
| `browse-mode-cards`, `browse-mode-notes` | Removed (old segmented buttons) | `browse-mode-switch` (role=switch, aria-checked=notes mode) |
| `browse-tab-fields` / `browse-tab-card` / `browse-tab-preview` | IDs kept, but button semantics changed to upstream: Fields…/Cards… open the note type manager (old "Cards…" embedded card-info view removed), Preview toggles the overlay | Card info now via the "Cards" menu → Card Info (`menu-card-info` / old `openCardInfo`) |
| `browse-card-tab` | Removed (old "Cards…" tab embedded card info) | `menu-card-info` → CardInfoDialog |
| `menu-create-filtered` (in the browser Edit menu) | Removed (26.11 Edit menu only has Undo/Redo) | Ctrl+G still opens Create Filtered Deck; main window Tools menu unchanged |
| `menu-export-cards` | Removed (26.11 Cards menu has no such item) | Row context menu `row-export-cards` |
| `sidebar-save-search` | Moved from the "+" button to the "Saved Searches" group context menu | Right-click group → Save Current Search… (same id) |
| `sidebar-saved-delete-<name>` | Removed (row-end delete button) | Right-click saved item → Delete Saved Search (existing `sidebar-menu-delete` etc.) |
| `browse-history-btn` | Removed (history clock button outside the search box) | ▾ inside the search box (`browse-history-toggle`) |
| `browse-status` / `browse-busy` | testids kept, changed to visually hidden aria-live (upstream has no visible count bar) | Text content unchanged (e2e `toContainText` still passes) |

Impact on existing e2e (full suite not run): `browse-status` (text), `browse-fields`, `browse-search`, `browse-sidebar-filter(-clear)`, `browse-notice`, `browse-error-banner`,
`browse-row-*`, `menu-export-notes/find-duplicates/change-notetype/set-due-date/reposition` used by `add-browse/csv-import/browse-extra/i18n-theme` are all kept; in `browse-extra.spec.ts` the
script uses `.ui-window__close` to close `window-browse` (a pre-ScreenLayer-refactor pattern, already part of the shell scope, not changed here).
`browse-sidebar-filter` is still shown by default (see §2 and "Notes to lead").

## 9. Verification record

- `pnpm typecheck`: pass (0 errors repo-wide, including concurrent changes such as stats).
- `pnpm build`: pass (failed once because another agent held the Vite lock, passed on retry; dist updated).
- `node scripts/i18n-extract.mjs`: 1712/1712, missing 0 for all areas; `browse` gained en-US translations for 20+5 new Chinese keys.
- Playwright self-check (real core + RPC seeded 3 notes, 1200×780 frame screenshot):
  - Main UI screenshot → `docs/audit/browse-main-1200x780.png`;
  - Item-by-item menu text: Edit [Undo Add Note Ctrl+Z, Redo Ctrl+Shift+Z]; View/Notes/Cards/Go/Help consistent with §3;
  - Preview: 640×516 overlay, front→▶ back→▶ next card, Back Side Only, Esc closes only preview and the window remains → `docs/audit/browse-preview-640x516.png`;
  - All dialogs open/close without errors: Export 550×311, Find Duplicates 531×182, Reset 300×135, Reposition 320×191, Change Note Type 600×147, Card Info 446×356;
  - Application-level filtered deck 526×587 (`docs/audit/browse-filtered-dialog.png`), second filter group OK; browser Ctrl+G 526×587;
  - EN + dark: `html lang=en-US`, `data-theme=dark`, CJK character count in the browse frame 0 (screenshot `docs/audit/browse-en-dark.png`), no console/page errors;
  - `?mock`: 15 rows of demo data, no errors (screenshot `docs/audit/browse-mock.png` not saved separately);
  - Functional self-check: auto-save (edit field → switch row → switch back, value kept; no `browse-save` button), Cards/Notes switch (data-mode cards↔notes, label switch),
    sidebar tool toggle, preview keys, `browse-status` text "3 cards total · 1 selected" → all pass, no page errors.

## 10. Unfinished / known differences

1. **Rich-text editor**: upstream fields are contenteditable rich-text editors (`core/ts/routes/editor`); this implementation is still a plain-text textarea + HTML tag insertion;
   format buttons (B/I/U/sup/sub/color/highlight/lists/alignment/clear) work by wrapping HTML tags; WYSIWYG, undo stack, IME/paste cleanup, MathJax preview, image scaling are not replicated;
   the three gear options only store preferences (localStorage) and do not affect rendering.
2. **Attachments/recording**: only the 📎 🎙 fx buttons from the reference are rendered; attachment/recording are not implemented (notice says temporarily unavailable); fx wraps in `\(\)`.
3. **Preview audio**: the "Replay Audio" button is not wired to audio playback (the preview iframe has no audio pipeline); preview zoom uses the View menu zoom in/out (Ctrl+/-).
4. **Sidebar selection tool**: only toggles the button selection state; upstream ExtendedSelection multi-select tree nodes + batch context search are not implemented.
5. **Card info**: still a simplified dialog (id/template/deck/state/due/interval/ease/reps/flag/tags/date), missing upstream "Position", "Preset",
   review history table (`Revlog`), flag/mark icon header, 800×800 window shape; revlog RPC is not introduced.
6. **Export**: browser "Export Notes/Export Cards" is CSV export (550×311), not the 26.11 550×200 `ExportDialog` (with format selection/deck scope/multimedia, etc.);
   the application-level export dialog is in the transfer module and not part of this scope.
7. **Add Note**: still a 560-wide modal, whereas desktop uses a 750×493 standalone Add window (the new ScreenLayer already supports the add screen in windowRegistry and can be switched later).
8. **New card due column copy**: `New #N` comes from repo core; the 26.11 reference screenshot only shows "New".
9. **Scrollbars**: CSS implements a 12px classic scrollbar per reference, but Playwright headless Chromium uses overlay scrollbars, so they are invisible in screenshots; visual confirmation in a real browser is needed.
10. **F11 full screen**: approximated by `.screen-frame:has(.bp.is-maximized)` filling the viewport; the browser Fullscreen API is not called.
11. **Menu hover/selected style**: shared `src/ui/menu.css` uses a light-grey highlight, reference is white on blue; the shared component was not modified to avoid affecting other windows.
12. **Fixed heights of dialogs such as Card Info / Find Duplicates**: upstream .ui files have fixed geometry (e.g. finddupes 531×345), while the implementation adapts to content;
     the Find Duplicates result area appears only after submit.
13. **Notes to lead (sidebar filter box)**: the top-left pixel crop of `docs/reference/screenshots/09-browser.png` clearly shows an input box (placeholder "Sidebar Filter",
    x≈8–203, y≈28–49) + magnifier button (selected, grey background) + dashed-box button; `browser.py setupSidebar` is also a permanent `searchBar` + two tool buttons
    (`toolbar.py`: SEARCH=magnifier / SELECT=selection-drag, Alt+1/Alt+2), not a collapsed input that expands on search click, and the second button is not expand/collapse all.
    Therefore the permanent input box and two tool buttons are kept (consistent with the screenshot); `browse-sidebar-filter` exists by default, and `Ctrl+Shift+F` / Go > Filter focuses it.
    If a collapsible design is still preferred, adding a toggle in the `.bp__sidebar-top` row of `BrowserPanel` would suffice, but it would diverge from the 09-browser screenshot and `browser.py`.

## 11. Modified files

- `src/features/browse/BrowserPanel.tsx`: three-column top bar refactor, sidebar filter/tools, mode switch, hidden live status, menu items/widths/shortcuts,
  auto-save timer, preview overlay and keys, Fields/Cards open the template manager, row context menu adds export/remove cards, init width defaults (sidebar 264, editor 644),
  column width limits.
- `src/features/browse/EditorPane.tsx`: toolbar/format toolbar rewrite, attachment row, field/tag style structure, preview overlay component
  `PreviewOverlay` + `CardFrame` fill, removed Save button and embedded card-info page, tags collapse, removed hint line, trash delete icon.
- `src/features/browse/Sidebar.tsx`: removed internal filter box / "+" / empty placeholder / delete button; empty saved group has no arrow; no-tag slash icon; indent adjustments; group context menu.
- `src/features/browse/ResultTable.tsx`: fixed ascending arrow direction.
- `src/features/browse/columns.ts`: default column widths 100/100/76.
- `src/features/browse/icons.tsx`: `NoTagIcon`, `SelectIcon`, `PaperclipIcon`, `MicIcon`, `BulletListIcon`, `NumberListIcon`, `AlignIcon`, `HighlighterIcon`, `EraserIcon`, etc.
- `src/features/browse/browse.css`: added 26.11 alignment override section (tokens, menu bar, three-column top bar, sidebar tree, switch/search box, table, editor toolbar/fields/tags,
  preview overlay, scrollbars, a11y hidden, menu checkboxes, F11).
- `src/features/browse/extraDialogs.tsx`: widths for export/find duplicates/create filtered deck/reset/reposition and filtered deck dialog rewrite; `data.ts`/`types.ts` extended
  `FilteredDeckOptions` (second filter, allowEmpty).
- `src/shell/windows/BrowseWindow.tsx`: comments updated to the ScreenLayer model (no ChildWindow chrome).
- `src/i18n/dict/en-US/browse.json`: added English translations for new Chinese keys.
- Outside the declared write scope (assigned by lead): `src/app/extraDialogs.tsx` (application-level Create Filtered Deck dialog rewrite), `src/app/dialogs.css` (`.cfd-*` style additions).
  If the app audit agent also edited these two files, verify against the final merged result.

## 12. Evidence files

- `docs/audit/browse-main-1200x780.png` (main UI after fixes)
- `docs/audit/browse-preview-640x516.png` (preview overlay, front)
- `docs/audit/browse-filtered-dialog.png` (application-level Create Filtered Deck 526×587)
- `docs/audit/browse-en-dark.png` (EN + dark)

Reference screenshots: `docs/reference/screenshots/09-browser.png`, `24-preview.png`, `17-create-filtered-deck.png`, `browser-menu-*.png`, `23-card-info.png`.

---

## 13. Phase 2: full viewport, multi-window, and remaining audit items (2026-12-18 evening)

### 13.1 Full-viewport responsive layout (three columns/table/editor/preview/dialogs)

web-shell has changed `.screen-frame` to fill the viewport (standalone popup `?popup=1` = 100vw×100vh; in-app fallback = viewport minus the 34px return bar). Browse-side changes:

- **Three-column proportions**: sidebar fixed pixels (default 264, draggable 180–460), table/editor share the remaining width proportionally (default `editorShare = 0.712`, corresponding to 260:644 in the 1200px reference).
  State persistence changed to `ankiweb-ng.browse.widths.v2` (`{sidebar, editorShare}`; old v1 values are no longer read). Splitters remain draggable: the left splitter changes sidebar pixel width; the right splitter converts to `editorShare` based on current container width, constrained to 0.30–0.88 / editor ≥300 / table ≥220.
- **Result table**: `ResultTable` uses ResizeObserver to measure the scroll container width; when total column width is less than the viewport, columns stretch proportionally to fill it (no large empty space on the right in wide screens, no horizontal scrollbar); otherwise default widths (100/100/76) are kept and a horizontal scrollbar appears; header/row height/selection color unchanged.
- **Editor**: field/tag areas stretch with height, tags remain pinned to the bottom (`margin-top:auto`), field inputs stretch horizontally (918/928 at 1600), attachment row/toolbar hug the edges; tags/fields are not clipped.
- **Preview overlay**: changed from fixed 640×516 to `width: min(1200px, 88%)`, `height: min(860px, 88%)` (overlay 24px padding, content iframe fills, bottom bar fixed 44px). Measured 1600×1000 in-app = 1200×808, 1280×840 = 1084×667, popup 1600×1000 = 1200×838.
- **Dialogs**: the global `Dialog` already has `max-width: calc(100vw - 24px)`, `max-height: calc(100vh - 24px)` and `.ui-window__body{overflow:auto}` (stricter than 95vw/92vh); each dialog keeps its natural width; Create Filtered Deck 526×587 / Find Duplicates 531×345 / CardInfo 800×800 are constrained by max on narrow screens and scroll internally. Shared Dialog component not changed.
- **F11**: in standalone popup, `View > Full Screen` / F11 now calls the native browser Fullscreen API (`document.documentElement.requestFullscreen`, menu check follows `fullscreenchange`); the in-app fallback still fills with `.bp.is-maximized` (CSS rule restricted to `.screen-layer:not(.is-standalone)` so it does not shrink in popup).
- **Standalone window title**: when `store.standalone`, BrowsePanel sets `document.title` to the FTL browse window title (`Browse (X cards selected, N total)` / `… notes …`), matching desktop window title bar semantics; in-app fallback does not change the title (App keeps `Anki`/screen title).

In-app duplicate navigation fix (feedback from stats-ui/lead): `BrowserPanel` added an effect watching the `initialSearch` prop—when the same BrowsePanel is `openWindow("browse", {search})` again, if the new `search` differs from the applied value, sync the search box and re-run the search (without writing history). Measured: `navigate("browse",{search:'deck:"日语"'})` → input box becomes that value; then `navigate(...,{search:'deck:"日语::JLPT N2"'})` → row count 3→2, `browse-status` syncs to "2 cards total". Popup reload works naturally.

### 13.2 Remaining audit item fixes

| Original §10 item | Handling |
| --- | --- |
| Attachments/recording (placeholder buttons only) | **Implemented**. 📎 opens a hidden file input → `MediaService.AddMediaFile` (reusing `features/editor/data` `addMediaFile/readFileBytes`) → images insert `<img src="stored">`, others insert `[sound:stored]`, inserted at the cursor with notice "Media file added." 🎙 records with `MediaRecorder` (probing opus/webm/ogg/mp4 in order) → on stop uploads and inserts `[sound:anki-recording-<ts>.<ext>]`, button highlights red while recording, click again to stop, localized messages for permission/no device/in use/unsupported, releases microphone and tracks on unmount. Self-check: upload `pixel.png` → field shows `<img src="pixel.png">` + success notice; headless has no microphone → notice "Cannot record: microphone permission denied. Allow microphone access in the browser address bar and try again." (real recording requires microphone permission, retest by QA/manually). |
| Preview audio | **Implemented**. Preview converts `[sound:name]` into a play icon via `cardHtml.normalizeCardHtml` and normalizes media src to `/collection.media/…`; `extractSounds` extracts audio for the current side and plays it in a queue via `new Audio(resolveMediaUrl(name))`: auto-plays on side/card switch, bottom bar "Replay Audio" and R replay, clicking the play icon inside the card posts a message back to the previewer to play. Self-check verified all three trigger `/collection.media/beep.wav` (auto-play on showing side, replay button, iframe icon click). Browser autoplay policies may block autoplay without a gesture (button/R can replay). |
| Rich-text editor | **Not changed to contenteditable** (existing e2e and field testid contracts depend on `textarea[data-field-ord]`, and runtime-gaps MathJax/IO takes HTML strings as input). Kept textarea + HTML tag editing; B/I/U/sup/sub/color/highlight/clear/lists/alignment all generate HTML, preview rendered via cardHtml normalization + card CSS, editing↔preview consistent. Limitations in 13.3. |
| Sidebar selection tool | **Multi-select implemented**: in select mode, clicking tree items toggles selection (`.bp-side-row.is-selected` highlight, does not trigger search); right-clicking the selected set shows a "Search" submenu: `All Selected` (AND with parentheses) / `Any Selected` (OR); after execution it switches back to the search tool, clears the selection and updates the search box and results; single selection keeps the "Search" item in that type menu; switching tools/executing a search clears selection; added Alt+1 (search tool)/Alt+2 (select tool, does not trigger browser tab switch). Self-check: select "Current Deck" + "Japanese" → context submenu two items → click "Any Selected" → search box `((deck:current) or (deck:"日语"))`, selection cleared, tool back to search. |
| Find Duplicates limit/hint | Dialog fixed at 531×345 (auto-shrinks and scrolls on narrow screens); removed the filter hint not present upstream; result summary keeps FTL semantics "Found M groups in N notes."; when hits exceed 2000, summary appends "(X search hits, only the first 2000 notes checked)". Client-side 2000 limit kept (item-by-item RPC reads to avoid freezing on large collections). |
| Card Info (if owned by study) | **Owned by study, reused directly**: browser menu/context "Card Info" now renders `@/features/study/dialogs` `CardInfoDialog` (800×800, with Added/Position/Review count/Lapse count/Card template/Note type/Deck/Preset/Card ID/Note ID + review history table when review records exist + "Close" button); removed the old simplified `CardInfoDialog` in browse (dead code removed from `dialogs.tsx`). Self-check matches reference `23-card-info.png` (review history empty/hidden without revlog). Testids changed to study `dialog-card-info` / `card-info-close` (old `card-info-dialog` removed). study.css is statically imported by MainWindow→StudyScreen→StudyView and loads in popup too; if web-shell later lazy-loads study, add `import "@/features/study/study.css"` on the BrowseWindow side. |
| Column width/sorting | Adaptive per 13.1; defaults 100/100/76, ascending ▲/descending ▼ keep earlier fixes. |
| MathJax / IO coordination | runtime-gaps injects image-occlusion layout CSS + MathJax config/scripts/auto-typeset into `browse/format.ts` `buildCardDocument` (signature unchanged); browse only changes `CardFrame` sandbox to `allow-same-origin allow-scripts` and keeps calling `buildCardDocument`. Self-check with a note containing \(x^2+1\): `mjx-container` count in preview iframe = 1, body typeset, no errors; IO runtime and image-occlusion layout take effect through the same entry (IO details verified by runtime-gaps). |
| Preview/editor keyboard | Keys inside the preview iframe are bridged via postMessage: Esc (close preview only)/←/→/B (back side only)/R (replay), still working when mouse focus is inside the card. |

### 13.3 Still unfinished / known limitations

1. **Rich-text contenteditable**: still "textarea source + HTML tag buttons"; no true WYSIWYG editing (live rendering at the cursor, paste cleanup, undo stack, IME composition, live formula/occlusion preview in the edit area). Preview and saved result are consistent; e2e continues to use `textarea[data-field-ord]`. This is the largest unfinished item of this round; fully matching desktop would require rewriting the field editing component and updating the e2e/QA contract.
2. **Gear three options**: MathJax Preview is enabled automatically by runtime-gaps; "Shrink Images" and "Auto-complete HTML tags" only persist preferences and do not change rendering/input behavior.
3. **Recording/attachments**: real recording depends on microphone permission and device (headless only verified the denial branch and the upload/insert code path); no drag-and-drop attachment upload/recording duration limit/waveform; insertion is at the cursor of the currently focused field, otherwise appended to the end of the last field.
4. **Sidebar multi-select**: desktop drag-and-drop (dragging onto saved searches/decks/tag rename/merge, etc.) and Ctrl/Shift/Alt search modifiers on click (upstream update_search supports AND/OR/negation) are not implemented.
5. **Preview audio**: replay only (no progress bar/pause, same as upstream preview); autoplay without a gesture is restricted by browser policy.
6. **Find Duplicates**: no server-side `FindDuplicates` RPC, still reads item by item on the client (limit 2000 + explicit notice); no per-field sorting/grouping interaction.
7. **Multi-window**: direct link `/browse?popup=1` (1600×1000 full viewport + title count) self-tested; "click in main window opens a real popup + SharedWorker shared core" is retested by lead/QA after web-shell/core-runtime completes (no extra wiring needed on the browse side; the standalone window title is already maintained by BrowsePanel—if shell later also writes title, the later BrowsePanel effect overwrites it with the counted title).
8. **F11**: standalone windows rely on the browser Fullscreen API (requires a user gesture; may be rejected in headless/iframe scenarios); the in-app fallback fills via CSS.
9. **Dialogs**: use global max 100vw-24/100vh-24 + body scroll; a few fixed desktop-size dialogs (e.g. CardInfo 800×800) only shrink the outer frame and scroll on very small screens without reflowing internal layout. Find Duplicates result list and summary share the scrollable body.
10. **i18n**: new keys have en-US translations (`--area browse missing 0`); the `Browse (selected…)` template reuses an existing translation key.

### 13.4 Phase 2 verification record

- Typecheck: `pnpm typecheck` 0 errors (repo-wide); `pnpm build` passed (briefly blocked at wrap-up by sync module WIP `__harness.tsx`, re-ran and passed after sync fix).
- i18n: `node scripts/i18n-extract.mjs --area browse` → missing 0.
- Real-core Playwright (temporary scripts `/tmp/browse_vp_test*.mjs`, `/tmp/browse_final.mjs`, not committed; `?windows=inapp` in-app and `/browse?popup=1` direct link):
  - 1600×1000 in-app: frame 1600×966 (34px return bar), sidebar 264, table 376 (columns 136/136/104, scrollWidth=clientWidth=376), editor 928; no body overflow, no errors;
  - 1280×840 in-app: frame 1280×806, sidebar 264, table 283 (columns 102/102/79), editor 701; no clipping/overflow;
  - popup 1600×1000: frame exactly 1600×1000 (no return bar), three columns 264/376/928, `document.title` = "Browse (1 card selected, 4 total)";
  - Drag: editor splitter drag → editorShare/width change; sidebar splitter drag → sidebar 324, table/editor reflow proportionally; v2 preferences persisted after reload;
  - Preview: 1200×808 (1600 in-app)/1084×667 (1280)/1200×838 (popup 1600); Esc (including focus inside the card) closes only the preview; audio/attachment/sidebar multi-select/Find Duplicates/CardInfo/MathJax results in 13.2;
  - EN+dark / mock still pass (older script conclusions hold, no regression).
- Screenshot evidence (docs/audit/):
  - `browse-1600x1000.png` (in-app 1600×1000, overlay not open)
  - `browse-1280x840.png` (in-app 1280×840)
  - `browse-popup-1600x1000.png` (`/browse?popup=1` full viewport)
  - `browse-preview-wide-1600x1000.png` (responsive preview overlay at 1600)
  - `browse-preview-1280x840.png` (preview overlay at 1280)

### 13.5 Phase 2 modified files

- `src/features/browse/BrowserPanel.tsx`: three-column flex share + drag + v2 width persistence; re-search on `initialSearch` change; sidebar multi-select tool/context "Search" submenu/Alt+1/2; title (standalone); F11 native fullscreen; preview R replay tick; `CardInfoDialog` switched to study implementation; row context menu/card info wiring; removed `onUnavailable` and added `onStatus`.
- `src/features/browse/EditorPane.tsx`: CardFrame normalizes `[sound:]/media`, injects replay icon style and postMessage bridge (click/keyboard), sandbox `allow-same-origin allow-scripts`; PreviewOverlay audio queue/auto-play/replay/iframe messages; attachment selection and MediaRecorder recording (hidden file input, recording state, cleanup); `browse-attach-file/input`, `browse-record-audio`.
- `src/features/browse/Sidebar.tsx`: `tool`/`selectedSearches`, selected row `is-selected`.
- `src/features/browse/ResultTable.tsx`: ResizeObserver adaptive column widths.
- `src/features/browse/extraDialogs.tsx`: Find Duplicates 531×345, candidate total notice, removed extra hint.
- `src/features/browse/dialogs.tsx`: removed old simplified CardInfoDialog and unused imports.
- `src/features/browse/browse.css`: full-viewport flex/min-width, responsive preview overlay, selected row/recording/attachment styles, F11 rule scoped to in-app, responsive notes.
- `src/i18n/dict/en-US/browse.json`: added 3 translations (recording/Find Duplicates notices).
- `docs/audit/browse.md` + the screenshots above.
- Not changed: `src/app/App.tsx`/`store.ts`/`hotkeys.ts`/`src/shell/**`/`src/workers/**`/`src/core/client.ts`; MathJax/IO injection in `browse/format.ts` was done by runtime-gaps (this module only calls it and relaxes the iframe sandbox).

### 13.6 Additional fixes (user feedback: row background color / context-menu checkboxes / row context menu)

- **Row background color**: upstream `core/qt/aqt/browser/table/table.py` `StatusDelegate.paint` uses `QBrush(theme_manager.qcolor(row_color))` to **fill the whole row background** (`color` via `adjusted_bg_color`: light=`light.lighter(150)`, dark=`dark.darker(150)`); upstream `browser_table.rs::get_row_color` priority is flag 1-7 > marked > suspended > buried (notes mode: marked only). Previously this implementation only used `--bp-row-flag*/suspended/buried/marked` as **text color** and did not implement row backgrounds. Now `browse.css` uses the upstream `_aqt.colors` values (FLAG_1..7 `#ef4444/#fb923c/#4ade80/#3b82f6/#e879f9/#2dd4bf/#a855f7`, STATE_MARKED `#6366f1`, SUSPENDED `#facc15`, BURIED `#f59e0b`; dark counterparts `#f87171/...`, `#a855f7/#fef9c3/#92400e`) to compute light/dark backgrounds by HSV value×1.5 / ÷1.5 (light: `#ff4949/#ff943d/#55ff93/#3d87ff/#ee7cff/#36ffe6/#ad58ff`, marked `#696cff`, suspended `#ffd015`, buried `#ffa40b`; dark: `#a54b4b/#a97c4d/#599f73/#406ea7/#a072a8/#3f9c8d/#8058a8`, marked `#7039a5`, suspended `#a9a682`, buried `#612b09`), applied to `.bp-table__row.is-*` background; text returns to normal cell color. Measured after suspend: row `background-color: rgb(255, 208, 21)`.
- **Checkboxes**: upstream Qt checkable menu items (`setCheckable(True)`) show checkboxes in menus; previously `ui/Menu.tsx` only showed a ✓ icon when checked and left unchecked items blank, and `browse.css` only added boxes to top-level `browse-menu-*` menus; context menus (`browse-row-menu` / `browse-column-menu` / `browse-sidebar-menu`) and other menus had no boxes for checkable items. Now `src/ui/menu.css` renders 14×14 checkboxes for all `role=menuitemcheckbox` rows (unchecked empty box, checked box with ✓, 11px icon), applying to all menus/context menus. The header right-click column selector shows checkboxes for all 17 columns (measured `[role=menuitemcheckbox]`=17); the row context cards menu shows 2 checkboxes (Suspend/Unsuspend, Bury/Unbury).
- **Row context menu structure**: upstream `table.py::_on_context_menu` = current-mode main menu (cards mode=cards menu; notes mode=notes menu) all actions + separator + the other menu as a submenu (`qt_accel_notes()` / `qt_accel_cards()`). Previously it was a custom mixed list (edit fields/preview/add tags/remove tags/mark/change deck/suspend/bury/flag/card info/export cards/remove cards/delete note), inconsistent with upstream. Now `BrowserPanel.buildRowContextEntries` reuses `buildMenus()` directly: main menu items + separator + the other menu submenu (with accel), matching reference `browser-menu-cards.png` item by item (Change Deck/Set Due Date/Grade Now/Reset/Reposition/Suspend/Unsuspend/Bury/Unbury/Flag/Card Info + Notes (N) submenu); notes mode is the notes menu + Cards (C) submenu.
- **Removed old testids/capabilities**: custom row menu items `row-export-cards`, `row-remove-cards`, edit fields/preview shortcuts were removed following the upstream structure (not used by e2e; `docs/QA-REPORT.md` item 13 is from the previous phase and now outdated); Export Notes remains in the Notes menu, Delete Note remains in the Notes menu.
- **Verification**: `pnpm typecheck` 0 errors; real wasm + preview measurement (1280×840, `?windows=inapp`): row context menu text "Change Deck…|Set Due Date (D)…|Grade Now…|Reset (E)…|Reposition…|Suspend/Unsuspend|Bury/Unbury|Flag|Card Info (I)|Notes (N)", 2 checkbox boxes 14×14; row background after suspend `rgb(255, 208, 21)`; header right-click 17 checkboxes; no pageerror. Screenshots `/tmp/lead-ui-rowmenu.png`, `/tmp/lead-ui-colmenu.png` (temporary verification, not archived).

### 13.7 Performance: browsing 1000 cards (2026-12-18 evening)

- **Symptom**: the measured collection has about 10k cards; loading the 1000-row cap in browser search takes several seconds ("database reads are slow").
- **Diagnosis** (real wasm + browser + measured collection copy, headless Chromium): core RPC itself is fast (1000 `GetCard` ≈84ms, `GetNote` 82ms, `HtmlToTextLine` 37ms @ concurrency 100; direct Node call ≈0.2s/1000 rows); the bottleneck is the old load loop: one chunk per **8 rows**, each chunk calls `setRows(partial)` triggering React to re-render the whole growing table (1000 rows need 125 commits, each rendering hundreds to 1000 DOM rows), plus per-row serial `GetCard → GetNote → Notetype → HtmlToTextLine` and duplicate `GetNote`.
- **Optimization** (`src/features/browse/BrowserPanel.tsx`):
  - `CHUNK` 8 → **100** (1000 rows in about 10 concurrent batches); `setRows(partial)` throttled to at least **120ms** since the last refresh (or first/last batch) to avoid re-render storms;
  - caches within a search: `noteCache` (notes shared by cards), `cardCache`, `noteCardsCache` (`CardsOfNote` for notes mode); `notetypeCacheRef` continues to be reused;
  - kept the `htmlToText` text cache and per-row error isolation; still does one final full sort/selection cleanup.
- **Measured** (`/tmp` measured collection copy 10,026 cards, headless Chromium 1400×900, `?windows=inapp`, click Browse in the toolbar, waiting for 1000 rows): before **4087ms** (cold) / 2082ms (warm), after **716ms** (warm); RPC wall ≈0.2s; no page errors; `GetCard/GetNote/HtmlToTextLine` still 1000 calls each (batched concurrency).
- **Incidental**: `/anki_core.wasm` responds with `Cache-Control: max-age=3600`, so after deploying a new core the browser may still reuse the old wasm (manifesting as old-version errors/behavior); now `vite define __ANKI_BUILD_ID__` (first 12 chars of `public/anki_core.wasm` sha256, currently `9651b4bdfe93`, changes only when wasm changes) + `client.defaultWasmUrl()` appends `?v=` to the wasm URL (worker script hash unchanged, no duplicate SharedWorker; page rebuild for the same wasm can reuse the browser cache). After updating the deployment, if an old SharedWorker is still alive (other windows not closed), close all Anki Web NG windows and reopen.

### 13.8 Official default columns/collection config, removing the 1000-row cap, and virtual scrolling (2026-12-18 evening)

- **Official default columns confirmed**: upstream `pylib/anki/browser.py` `BrowserDefaults` has `CARD_COLUMNS = ["noteFld", "template", "cardDue", "deck"]`, `NOTE_COLUMNS = ["noteFld", "note", "template", "noteTags"]`; and `Collection.load_browser_card_columns/load_browser_note_columns` read `activeCols`/`activeNoteCols` from collection config (`set_browser_*_columns` writes back), along with `sortType`/`noteSortType`/`sortBackwards`/`browserNoteSortBackwards`/`browserTableShowNotesMode`. Previously this implementation hard-coded 3 columns (cards missing `deck`; notes mode missing `note`/`tags` and having an extra `due`), and did not read collection config—so when desktop had 14 columns the web version showed only 3.
- **Redesign**: `columns.ts` defaults changed to the official 4 columns; added `originalPosition` ("Position", official `card_stats_new_card_position`) and `retrievability` ("Retrievability", `fsrs::current_retrievability` formula, requires card `memoryState`/`decay`/`lastReviewTimeSecs`, `data.ts` adds `decay` mapping; not sortable in notes mode, same as upstream); mapping between official column keys ↔ app ColumnKey; `BrowserPanel` asynchronously reads collection config before the first search (`ConfigService.GetConfigJson`, byte decoding compatible with base64/Uint8Array) and applies columns, sorting and card/notes mode; switching columns (appended to the end), sorting, or mode writes back to the collection with `ConfigService.SetConfigJsonNoUndo` (localStorage fallback/cache also kept); `getBrowserState`/`setBrowserConfig` implemented only for the core data source (mock keeps local defaults).
- **Measured (measured collection copy 10,026 cards, 6,450 notes; `activeCols` 14 columns, `activeNoteCols` 14 columns, `browserTableShowNotesMode=true`)**: opening Browse starts in notes mode, column order exactly `Sort Field/Note Template/Cards/Tags/Added/Difficulty/Position/Retrievability/Stability/Forgetting/Avg Ease/Avg Interval/Deck/Due`, status "6450 notes total"; switching to cards mode gives order `Sort Field/Card Template/Due/Deck/Stability/Reviews/Difficulty/Ease/Added/Interval/Forgetting/Position/Retrievability/Tags`, "10026 cards total"; `GetConfigJson` verifies `browserTableShowNotesMode=false` was written back to the collection (`activeCols` stays 14 columns).
- **Removed the 1000-row cap**: deleted `MAX_ROWS=1000`, the truncation banner (`browse-truncated`), and the truncated condition in `wholeCollectionAllowed`; `executeSearch` loads all ids; CHUNK adapts to size (100 rows for ≤3000, 500 for >3000); still 120ms throttled refresh + note/card/cardsOfNote caches.
- **Virtual scrolling** (`ResultTable.tsx`): row height 22px, header 22px, overscan 12; content area renders only rows `[windowStart, windowEnd)` (about 62 rows), using `<tr class="bp-table__spacer">` above and below to preserve scrollbar/total height; tbody row height matches measurement (`rowH=22`); scroll listener on `scrollRef`; `scrollIndexIntoView` changed to scroll by index (old DOM queries do not work for unrendered rows).
- **Measured**: full load of the measured collection: 6,450 notes **3263ms** (first notes mode; domRows 62, scrollHeight 141,922), switch to cards 10,026 **2164ms** (domRows 62); scrolling to bottom shows the last row correctly (`scrollTop=141112`); no pageerror. The earlier 1000-row optimization 4087ms→716ms is retained.

### 13.9 Row color explanation and faster browse loading (2026-12-18 22:55, Version 3c114409)

**"Row colors are gone" is not a regression; it is official notes-mode behavior**:
- Upstream `core/rslib/src/browser_table.rs::get_row_color`: cards mode returns color by `flags` 1..7 → marked → suspended → buried; **notes mode returns marked only (tag exactly `marked`)**, because flag/suspend/bury/buried are card-level states and the cards of one note may differ.
- Measured collection 10,026 cards / 6,450 notes: 2,007 suspended, 1,340 purple flag (7), 1 buried; notes with exact `marked` tag: **0** (the 21 rows matching `tags like '%marked%'` in SQL are actually `deck::marked`/`deck::leech` tags, not equal to `marked`). With collection config `browserTableShowNotesMode=true`, Browse opens in **notes mode** by default (official behavior), so flag/suspend backgrounds are not visible; switch to cards mode to see them (measured `is-suspended` row background `rgb(255, 208, 21)`, `is-flag7` row background `rgb(173, 88, 255)`; e2e "row state colours…" passes).
- Previously "there were colors" because the old version ignored collection sync config and always opened cards mode; after fixing config reading the default mode follows desktop (notes mode). To default to cards mode, click the switch (it writes back `browserTableShowNotesMode=false` and syncs to desktop).
**Root cause of slow loading and fix**:
- The old path used 3–4 RPCs per row (cards mode `GetCard`+`GetNote`+`GetNotetype`+`HtmlToTextLine`; notes mode plus `CardsOfNote`): 10,026 cards ≈40k RPCs, 6,450 notes ≈36k RPCs, taking 2.2s/3.3s (headless warm), mostly spent on RPC round trips and per-item core reads.
- Core added a batch method `NotesService.GetNotesAndCards(GetNotesAndCardsRequest { nids, cids }) -> { notes, cards }` (`core/proto/anki/notes.proto` + `core/rslib/src/notes/service.rs`; non-empty `cids`=cards mode: read cards and their notes; empty `cids`=notes mode: read notes and all their cards); `build-wasm.sh` rebuilt wasm (**37,103,725 bytes, sha256 `1d9c0aede85f355608804b8101ffc0370014aad4fe317135eb6c41d1a34b0de1`**, buildId `1d9c0aede85f`); `core/rpc-services.json` and `src/core/proto/{services,bundle}.generated.ts` regenerated by `scripts/gen-core.mjs`.
- Frontend `data.ts` adds `getNotesAndCards`; `executeSearch` sends one batch RPC per chunk (100 rows for ≤1000, 500 for >1000); `noteCacheRef`/`cardCacheRef`/`noteCardsCacheRef` are reused across searches and modes (only missing rows requested); `notetypeInFlightRef` coalesces concurrent GetNotetype; sort-field text uses local `stripHtmlLocally` (removes per-row HtmlToTextLine RPC); caches cleared after change/save and on window refocus (after main-window study/sync). `ResultTable` rows changed to `memo(RowView)`, scroll state throttled with rAF.
- **Measured (same measured collection copy, fresh profile, headless)**: first notes mode 6,450 notes **1188ms** (old 3263ms), first cards mode 10,026 **555ms** (old 2164ms), switching back to notes cache hit **508ms**; batch RPC 1,000 cards+notes 19ms; scrolling 120 steps 2,222ms (≈18.5ms/frame, maxFrame 29ms; before optimization 2,480ms/maxFrame 39ms); DOM 62 rows; no pageerror. `pnpm test:core` 61 pass; targeted e2e (browse-extra/add-browse/i18n-theme) 7 passed.
- Note: 0 colored rows in notes mode matches upstream; cards-mode color regression verified. `stripHtmlLocally` and upstream `html_to_text_line` may display slightly differently for a few strings such as image fields (table sort-field column), not affecting search/editing.
