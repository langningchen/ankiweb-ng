# Editor feature (add / edit current / note types / card templates)

Scope: `src/features/editor/**` (+ this doc). All UI copy is Chinese source text wrapped by the
Vite i18n plugin; English lives in `src/i18n/dict/en-US/editor.json` (editor area 204/204,
0 missing; shared collisions `卡片 → Cards`, `卡片模板 → Card Types`, `笔记模板 → Note Types` are
overridden there). Dark theme uses `data-theme="dark"` tokens plus overrides at the end of
`editor.css`.

## Components

| Export | File | Purpose |
| --- | --- | --- |
| `AddCardsPanel`, `AddCardsDialog` | `AddCards.tsx` | Add window (`add-window` / `add-dialog`) |
| `EditCurrentDialog` | `EditCurrentDialog.tsx` | Edit current note (`edit-current-dialog`) |
| `NoteTypesDialog` | `NoteTypesDialog.tsx` | Note types manager: list + `Fields` / `Cards` / `Options` tabs |
| `FieldsEditor`, `FieldsManagerDialog` | `FieldsEditor.tsx` | Desktop-style fields dialog (`fields-dialog`) |
| `TemplatesEditor` | `TemplatesEditor.tsx` | Card template editor shared by the Cards tab and the standalone window |
| `CardTypesDialog` | `CardTypesDialog.tsx` | Standalone Card Types window (`card-types-dialog`, 960×600) |
| `NoteEditor` | `NoteEditor.tsx` | Toolbar + fields + tags editor (add / edit / preview) |
| `CardPreviewDialog` | `CardPreviewDialog.tsx` | Card Types… → Preview… dialog |

## Fields

Fields tab of the note types manager and the editor's Fields… dialog share `FieldsEditor`.
Desktop-style layout: field list on the left (`1: Front`), action column on the right
(Add / Delete / Rename / Reposition / Copy / Restore), and the per-field options form below.

Per-field options map 1:1 to `Notetype.Field.Config` (persisted by `NotetypesService.UpdateNotetype`):

| UI | proto field |
| --- | --- |
| Description (placeholder text shown when the field is empty) | `description` |
| Editor font / size (5..300) | `font_name` / `font_size` |
| Sort by this field in the browser | `Notetype.Config.sort_field_idx` |
| Reverse text direction (RTL) | `rtl` |
| Use HTML editor by default | `plain_text` |
| Collapse by default | `collapsed` |
| Exclude from unqualified searches (slower) | `exclude_from_search` |
| Sticky (pin in editor header) | `sticky` |
| required-field hint / delete guard | `prevent_deletion` |

Operations:

- **Add** — prompt with unique default `New Field`; validates empty name, first letter `#`/`^`/`/`,
  forbidden chars `: " { }`, duplicates (case-insensitive). Validation errors stay in the prompt.
- **Delete** — refused when only one field remains (`A note must have at least one field.`) or
  `prevent_deletion` is set (`This is a required field and cannot be deleted.`). Confirmation shows linked content
  templates (`fieldReferenceInfo`, detects `{{Field}}`, `{{#Field}}`, `{{^Field}}`, `{{/Field}}`,
  filters like `{{tts en_US:Field}}`, browser templates) and the note use count.
- **Rename** — same validation; notice explains that template references update on save.
- **Reposition** — prompt for 1..N; keeps `origOrd`, adjusts `sortFieldIdx`.
- **Copy** — duplicates the selected field after itself (`<name> Copy`, config copied, `id`/`tag` cleared).
- **Restore** — resets the selected field's config to defaults (`Arial`, 20, no options, empty description).
- **Note type Restore to Default** — Options tab or Cards Options▾ menu: confirmation then
  `NotetypesService.RestoreNotetypeToStock` (`{ notetypeId: { ntid } }`).

Template reference sync is handled by the **core**: `UpdateNotetype` maps renamed/removed fields
through `update_templates_for_renamed_and_removed_fields` (verified: renaming `Front` → `Question` updates
`q_format`/`a_format`, deleting a referenced field removes its replacement). The UI deliberately does
not rewrite template text before save so `RenderUncommittedCard` previews keep rendering; after a
successful save both dialogs reload the note type from the core so the templates show the updated
references immediately.

## Card templates

`TemplatesEditor` is used in the note types manager's Cards tab (`testIdPrefix="nt"`) and in the
standalone `CardTypesDialog` (`testIdPrefix="ct"`).

- Toolbar: `Card Types:` select with desktop-style labels (`1: Card 1: Front -> Back`, from
  `templateSummary`), Add / Delete, Name input, Options▾ menu (Add Card Type… / Remove Card Type… /
  Rename Card Type… / Reposition Card Type… / Restore to Default), and in the note types manager a `Card Types…` button
  that opens the standalone window (auto-saves pending edits first; validation failure aborts).
- Editor panes: Front Template (`q_format`), Back Template (`a_format`), Styling (`Notetype.Config.css`),
  Template Options:
  - Browser font (`browser_font_name`), browser font size (`browser_font_size`)
  - Front/Back browser template (`q_format_browser` / `a_format_browser`)
  - Deck override (`target_deck_id`, from `DecksService.GetDeckTree`)
  - Generated cards: N — counted with `SearchService.SearchCards` (`note:"<name>" card:<ord+1>`);
    hint `N notes using this card type will be affected` uses the note type's `use_count`.
  Proto `Template.Config` has no "generated card count" field, so the count is computed at runtime.
- Preview: `CardRenderingService.RenderUncommittedCard` with an empty synthetic note
  (`fillEmpty` toggle), draft CSS (falls back to returned CSS), Front/Back tabs, refresh, and
  Options▾ (Fill Empty Fields, Night Mode → `nightMode` body class). Local fallback
  (`localRenderTemplate`) is used only when the note type has no id yet.
  `buildCardDocument` base rules use `:where()` so notetype `.card` CSS overrides the defaults.
- Delete asks `Delete card type "X" and its N cards?` with the counted cards; last template
  cannot be removed.
- Standalone `CardTypesDialog` props: `{ open, notetypeId, initialTemplateOrd?, onClose, onSaved?, onHelp? }`.
  It loads via `GetNotetype`, saves via `UpdateNotetype`, Restore to Default uses `RestoreNotetypeToStock`, and
  shows Save/Cancel + unsaved-changes hint. It is already opened internally from
  `NoteTypesDialog` (`Card Types…`), `AddCards` and `EditCurrentDialog` (`Card Types… → Edit Card Types…`);
  **no shell change is required**. Optional extra wiring: render `<CardTypesDialog open notetypeId
  onClose onSaved/>` from any shell window if a top-level menu entry is desired later.

## Microphone recording

`NoteEditor`'s mic button (`toolbar-record`) uses `navigator.mediaDevices.getUserMedia({audio:true})`
+ `MediaRecorder`:

1. Click to start (button gets `.is-recording`, `aria-label="Stop recording"`, status
   `Recording… click the microphone button again to stop.`).
2. Click again to stop → Blob bytes → `MediaService.AddMediaFile` (name
   `anki-recording-<timestamp>.<webm|ogg|m4a|mp3|wav>` chosen from the recorder MIME type) →
   inserts `[sound:<stored name>]` at the active field's cursor → status `Recording inserted.`.
3. Failures are shown as status messages: unsupported browser, permission denied
   (NotAllowedError/SecurityError), no microphone (NotFoundError), microphone busy
   (NotReadableError), empty recording, `AddMediaFile` failure, generic `Unable to record audio: {0}`.
4. Tracks/recorder are released on stop, when the editor becomes disabled, and on unmount
   (window close). No `lame`/desktop binary is involved.

## NoteEditor field behavior

- Initial collapse state = `field.config.collapsed`; initial HTML textarea mode = `field.config.plain_text`.
  Both re-sync when the note type changes or its field defaults are saved (`fieldDefaultsKey`), without
  resetting on ordinary local edits or sticky toggles.
- Sticky pins initialize from `field.config.sticky` and persist via `GetNotetype` + `UpdateNotetype`
  (`onStickyChanged` updates the in-memory notetype, then saves).
- `field.config.description` is shown as a gray single-line overlay inside an empty rich-text field
  (`field-description-{i}`, same font/size/direction), and as the HTML textarea placeholder. Hidden
  once the field has content.
- Card Types… menu (`cards-menu`): template radio items (`cards-menu-item-{i}`), Preview… (`cards-menu-preview`),
  and Edit Card Types… (`cards-menu-card-types`, when the host provides `onOpenCardTypes`).

## RPCs used

`NotesService.DefaultsForAdding/NewNote/GetNote/AddNote/UpdateNotes/CardsOfNote`,
`NotetypesService.GetNotetypeNamesAndCounts/GetNotetype/UpdateNotetype/AddNotetype/AddNotetypeLegacy/
GetStockNotetypeLegacy/RemoveNotetype/RestoreNotetypeToStock`,
`DecksService.GetDeckTree`, `TagsService.CompleteTag`,
`CardRenderingService.RenderUncommittedCard`, `MediaService.AddMediaFile`,
`SearchService.SearchCards`.

## Test ids

- Editor: `editor-fields`, `toolbar-fields`, `toolbar-cards`, `toolbar-record`, `cards-menu`,
  `cards-menu-preview`, `cards-menu-card-types`; fields `add-field-{i}` / `edit-field-{i}`,
  `{prefix}-{i}-html`, `field-toggle-{i}`, `field-sticky-{i}`, `field-html-{i}`,
  `field-description-{i}`.
- Fields dialog (`fields-dialog`): `fields-save`, `fields-cancel`, `fields-help`, `fields-manage`,
  `fields-error`, `fields-status`; prefix `fields-dialog-field-` inside (see below).
- `FieldsEditor` (`{prefix}` = `nt-field` in the manager, `fields-dialog-field` in the dialog):
  `{prefix}-list`, `{prefix}-{i}`, `{prefix}-add`, `{prefix}-remove`, `{prefix}-rename`,
  `{prefix}-reposition`, `{prefix}-duplicate`, `{prefix}-restore`, `{prefix}-description`,
  `{prefix}-font`, `{prefix}-fontsize`, `{prefix}-sort`, `{prefix}-rtl`, `{prefix}-html`,
  `{prefix}-collapsed`, `{prefix}-exclude`, `{prefix}-required`, `{prefix}-notice`,
  `{prefix}-prompt`, `{prefix}-add-input`, `{prefix}-rename-input`, `{prefix}-reposition-input`,
  `{prefix}-confirm-delete`; prompt buttons `editor-prompt-ok/cancel/error/input`.
- Note types (`note-types-dialog`): `nt-list`, `nt-item-{id}` (+ `data-notetype-name`), `nt-add`,
  `nt-add-menu` + `nt-add-kind_basic` etc., `nt-rename`, `nt-delete`, `nt-save`, `nt-close`,
  `nt-help`, `nt-banner`, `nt-dirty-hint`, `nt-prompt`, `nt-add-input`, `nt-rename-input`,
  `nt-confirm-delete`, `nt-restore-default`, `nt-restore-confirm`; tabs carry
  `data-tab-id="fields|cards|options"`.
- Templates (`{prefix}` = `nt` or `ct`): `{prefix}-templates-editor`, `{prefix}-template-select`,
  `{prefix}-template-add`, `{prefix}-template-remove`, `{prefix}-template-name`, `{prefix}-options`,
  `{prefix}-template-options-menu`, `{prefix}-menu-{add,delete,rename,reposition,restore}`,
  `{prefix}-template-prompt`, `{prefix}-template-{rename,reposition}-input`,
  `{prefix}-template-delete-confirm`, `{prefix}-open-card-types`, `{prefix}-pane-{front,back,style,options}`,
  `{prefix}-qfmt`, `{prefix}-afmt`, `{prefix}-css`, `{prefix}-template-options`,
  `{prefix}-browser-font`, `{prefix}-browser-fontsize`, `{prefix}-qfmt-browser`,
  `{prefix}-afmt-browser`, `{prefix}-target-deck`, `{prefix}-card-count`, `{prefix}-affect-hint`,
  `{prefix}-preview-{front-tab,back-tab,refresh,options,frame,error,empty}`,
  `{prefix}-preview-options-menu`, `{prefix}-preview-{fill-empty,night-mode}`,
  `{prefix}-templates-notice`.
- Standalone `CardTypesDialog`: `card-types-dialog`, `card-types-window`, `ct-help`, `ct-save`,
  `ct-cancel`, `ct-banner`, `ct-dirty-hint`, `ct-restore-confirm`, `ct-retry`, plus all `ct-*`
  template ids above.

## Verification (real wasm core, Playwright)

- Field options: changed Description/font/size/RTL/HTML/collapse/exclude → Save → reopen + RPC shows all values
  persisted; duplicate/restore/reposition/add/rename/delete all verified; deleting a template-linked
  field shows the reference warning; renaming `Front`→`Question` and saving yields
  `q_format = "{{Question}}"` (core update) and the Cards tab label refreshes.
- Restore note type: `RestoreNotetypeToStock` resets fields/config/css/sort index.
- Templates: add/rename/reorder/delete via the Options menu, validation (duplicate name), save, custom CSS
  preview, fill-empty/night-mode preview options, card count via `note:"…" card:N`, standalone
  `Card Types…` open/edit/save/cancel and sync back to the manager; Card Types… → Edit Card Types… from the Add window
  and its preview after reload both work.
- Field defaults in the editor: collapsed field hidden, HTML textarea default with description
  placeholder, rich-field description overlay.
- Recording (Chromium fake media device): starts/stops, inserts `[sound:anki-recording-….webm]` and
  shows `Recording inserted.`; simulated permission denial shows the guidance message.
- i18n/dark: real app with `en-US` + `dark`: Add window, fields dialog, standalone card types,
  note types (cards/fields/options) contain **no Han characters**; dark contrast: dialog body
  `rgb(44,44,44)` / text `rgb(252,252,252)`, form `rgb(51,51,51)`, selected item
  `rgba(59,130,246,0.18)`; light zh-CN unchanged (existing e2e).

## Limitations / notes (phase 2 update)

> After phase 2 (full viewport / multi-window / remaining items), the authoritative list and item-by-item evidence for this module are in `docs/audit/editor.md` (especially §3 testid changes, §4 unfixed items, §7 phase 2). The component/RPC overview above is retained, but the following descriptions have been updated:

- The UI is **full-viewport / responsive**: the Add screen fills its host (the in-app screen-frame or 100vw×100vh for `?popup=1`; the fields area stretches, labels/bottom bar stick to the bottom); the card template dialog is naturally sized with an enlarged cap of `min(1240px, 95vw) × min(860px, 92vh)`, and below 600px wide the left/right panes stack vertically with internal scrolling; the preview window is `min(1000px, 92vw) × min(820px, 90vh)`; the remaining dialogs keep their natural size but cap at 95vw×92vh with internal scrolling (fields / note types / picker / options / add field / browser appearance / edit current).
- Upstream structure of card templates: top bar `Card Types:` dropdown + `Options▾` (Restore to Default / Add / Delete / Rename / Reposition / Deck override (on/off) / Copy info to clipboard / Browser appearance…); left “Content templates” (Front/Back/Styling radio + Search + affect hint + code box); right “Preview” (Front/Back + Options▾ + iframe); bottom Help | Add Field Flip | Save Cancel; a draggable splitter between the left and right panes (`ct-splitter`, drag/←→/Home/End/double-click to reset); no template options pane, no separate name input; browser appearance is a 412×241 dialog, deck override is an input dialog. `ct-*` testids are in audit §3.3.
- The Add/Edit toolbar's Card Types… opens the card template window directly (no legacy `cards-menu` / preview dropdown); the preview window `CardPreviewDialog` (640×516 natural size cap, bottom bar Replay Audio / Back Side Only / </>) is not in the Add/Edit entry points (26.11 has no such button), and can be reused by browser preview etc.
- Preview iframe: `sandbox="allow-scripts allow-same-origin"` (required by runtime-gaps, used for `/io-runtime.js`, MathJax fonts and `/collection.media/` media); the preview document uses `preparePreviewHtml` to turn `[sound:file]` into a replay icon, resolve relative media src to `/collection.media/<name>`, and inject a replay-icon click bridge (postMessage → parent window `HTMLAudioElement` playback); “Replay Audio” (R) really plays all sounds of the current side; shortcuts R/B/←/→/Enter; night mode follows the current theme (`html[data-theme]`). The MathJax / image occlusion runtime is injected by `public/io-runtime.js` ported from `core/ts` + `editor/data.ts`'s `buildCardDocument` (runtime-gaps; signatures/options unchanged).
- Relative media in rich-text fields: resolved to `/collection.media/<name>` when displaying (loaded via `/media-sw.js`), and restored to Anki's conventional relative file name when writing back (`helpers.ts` `fieldHtmlForDisplay/fieldHtmlForStorage`); HTML mode still shows raw relative paths. Attachments (images/audio/video) and recording (MediaRecorder → AddMediaFile) have been verified working.
- The fields dialog bottom bar uses local Qt-style icons (help lifebuoy / cancel red X / save floppy); card template panes are draggable; after a successful restore-to-default the note types manager shows a success banner.
- Proto `Template.Config` has no "generated cards" field; the card count in the delete confirmation is still obtained via `SearchCards` (`note:"Name" card:ord+1`); the field-level "allow/disallow HTML" is just `plain_text` (use HTML editor by default); `fieldReferenceInfo` is still based on the current draft, and on save after rename the core rewrites template references.
- New testids (phase 2): `ct-splitter`, `ct-main`, `card-preview-frame[data-side]`, `card-preview-replay[data-sound-count]`; old testids are not removed (full old→new list in audit §3). `e2e/notetypes.spec.ts` still needs QA to update per audit §3.1.
- Font name shows `Arial` (backend config value) rather than the reference screenshot's `Liberation Sans` (Qt system font resolution difference, retained and documented); no-match search keeps an inline Chinese hint + `title` tooltip (upstream uses a hard-coded English tooltip).
- The old limitations at `README.md` line ~49 may still be outdated (lead can update, out of scope for this module).
