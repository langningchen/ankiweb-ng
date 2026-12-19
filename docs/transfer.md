# Transfer dialogs (import / export / media check / backup)

Everything lives in `src/features/transfer/` and is wired into the app through
`ImportDialog`, `ExportDialog`, `CheckMediaDialog` and `CreateBackupDialog`
(exported from `index.ts`). All collection work goes through the official Rust
core (wasm) RPCs; files are staged in the WASI VFS under `/anki/imports`,
`/anki/backups` or `/anki/exports`.

## Import dialog

Supported files (by extension):

- `.apkg` and `.zip` deck packages → `ImportExportService.ImportAnkiPackage`
- `.colpkg`, `collection.apkg` and `backup-*.apkg` collection packages →
  `ImportExportService.ImportCollectionPackage` (an inline warning replaces the
  collection; a backup is created first when possible, then the profile is
  closed, the collection is replaced, and the profile is reopened)
- `.csv`, `.tsv`, `.txt` text/CSV files → `ImportExportService.GetCsvMetadata`
  + `ImportExportService.ImportCsv`

The option pages are page-style dialogs that use the browser window: width
`min(1200px, 94vw)`, height `min(940px, 92vh)`; the cards, rows, preview
table and result table stretch to the page width, and the content area scrolls
internally. Smaller dialogs (empty/collection-package import) stay at their
natural width with a `95vw` / `92vh` cap. The CSS lives in
`transfer.css` (`.transfer-page-dialog`, `.transfer-export-dialog`,
`.transfer-media-dialog`, `.transfer-backup-dialog`).

Existing test ids are preserved: `dialog-import`, `import-dropzone`,
`import-file-input`, `import-choose-file`, `import-file-name`, `import-ok`,
`import-cancel`, `import-close`, `import-result`, `import-error`, plus the
package option ids (`import-scheduling`, `import-deck-configs`,
`import-merge-notetypes`, `import-update-notes`, `import-update-notetypes`).

### CSV/text import pipeline

1. The browser reads the selected `File` and `decodeCsvBytes` (`csv.ts`)
   normalizes it to UTF-8:
   - UTF-8, optional BOM stripped;
   - UTF-16 LE/BE with BOM;
   - otherwise a GB18030 fallback (covers GBK/GB2312 files);
   - whitespace-only or empty input is rejected with a friendly message.
2. The UTF-8 text is written to `/anki/imports/<safeName>`.
3. `GetCsvMetadata` returns the wire metadata used by the UI: preview rows,
   detected `delimiter` / `isHtml`, column count/labels, default notetype,
   field columns, tags/GUID columns, deck/notetype column settings,
   `dupeResolution`, `matchScope`, and `forceDelimiter` / `forceIsHtml` flags.
   Notetype names, deck names and field names are fetched in parallel with
   `GetNotetypeNames`, `GetDeckNames` and `GetFieldNames`.
4. `ImportCsv` is called with the current metadata payload (`buildImportCsvPayload`).
5. The result log (`ImportResponse.log`) is summarized by `ImportResult`
   (`summarizeImport` / `ImportResultView`) and shown as the official
   ImportLogPage layout: an “Overview” card (queue summaries) and a “Details” card
   (scrollable table with `#`, `Status`, `Fields` columns; 40px rows).

### Options exposed in the CSV panel

Test ids: `csv-panel`, `csv-delimiter`, `csv-header`, `csv-html`,
`csv-preview`, `csv-encoding`, `csv-notetype`, `csv-deck`, `csv-dupe`,
`csv-match-scope`, `csv-global-tags`, `csv-updated-tags`,
`csv-field-0..n`, `csv-tags-column`, `csv-retry`.

- **Field separator**: Tab / Pipe / Semicolon / Colon / Comma / Space, with
  core auto-detection as the initial value. Disabled when the file header
  forces the delimiter (`forceDelimiter`, shown as a hint).
- **First row is a header** (`csv-header`, client-side, default off): the core
  has no "header row" option, so when enabled the client parses the first CSV
  record (quotes and commas inside quoted labels handled by
  `splitHeaderRecord`), writes the body without that row to
  `/anki/imports/csv-body-<safeName>`, uses the labels for the preview table
  and mapping selects (`columnLabels`), and auto-maps fields by name when
  possible. The header row is never imported as a note. If no header record is
  found (e.g. wrong delimiter) the UI shows “No header row found. Please check the field separator.”.
- **Allow HTML in fields** (`csv-html`): toggles `isHtml`; disabled when the
  file header forces it (`forceIsHtml`). Preview HTML is stripped by the core
  when `isHtml` is true and shown raw when false; at import time HTML is
  escaped/preserved accordingly.
- **Note type** (`csv-notetype`): switches `globalNotetype.id`; field rows are
  re-fetched. If the file header supplies per-row note types
  (`notetypeColumn`), the global select is hidden/disabled and a hint is shown.
- **Deck** (`csv-deck`): chooses an existing deck (`deckId`). If the file header
  supplies a deck column (`deckColumn`) the select is disabled with a hint.
  `#deck column:` style headers are also reflected by the core metadata.
- **Existing notes** (`csv-dupe`): Update / Preserve / Duplicate →
  `dupeResolution` `UPDATE` / `PRESERVE` / `DUPLICATE`.
- **Match scope** (`csv-match-scope`): Note (NOTETYPE) / Note and deck
  (NOTETYPE_AND_DECK).
- **Tags**: `globalTags` (“Tag all notes”) and `updatedTags` (“Tag updated notes”),
  space-separated. `updatedTags` only applies to notes updated by the import,
  not to newly added notes.
- **Field mapping** (`csv-field-N`): maps notetype fields to columns; "(none)"
  is allowed for all fields except the first, which must map to a column.
  The tags column select (`csv-tags-column`) is auto-detected by the core
  (first column after the highest field column) and can be changed or set to
  "(none)". Notetype/deck/GUID columns are disabled because the file header
  controls them.
- **Preview**: table with column headers (`N` or `N: label`) and rows from
  `GetCsvMetadata`; the table stretches to the card width and scrolls
  vertically when tall. The encoding used is shown in the page header next to
  the filename.
- Changing option toggles updates the UI optimistically; the metadata is
  refreshed from `GetCsvMetadata` right away and rolled back if the RPC fails.

### Result summary semantics

The core text-import log reports first-field duplicates under `firstFieldMatch`,
not under `new`/`updated`/`duplicate`; the meaning depends on the duplicate
resolution (see `core/rslib/src/import_export/text/import.rs`). The CSV result
view maps it accordingly:

- `UPDATE`: `firstFieldMatch` counts as updated notes;
- `PRESERVE`: `firstFieldMatch` counts as skipped ("already in your collection");
- `DUPLICATE`: `firstFieldMatch` counts as newly added notes.

`conflicting`, `missingNotetype`, `missingDeck` and `emptyFirstField` are
grouped into the "failed" summary (“N notes could not be imported.”) as in
`core/ts/routes/import-page/lib.ts`; the “Details” (`import-log`) card is a
table of every affected note with its status (`Added` / `Skipped` / `Updated`)
and all fields joined by commas, with the queue reason as the status tooltip.
The official “Show” and per-row search buttons are not wired yet (they need an
app-level browser-open hook).

Note: the core persists `dupeResolution` and `matchScope` in the collection
config after an import, so a later import defaults to the previous choice until
changed.

### Known limitations

- The core only accepts UTF-8 files; non-UTF-8 text is normalized in the
  browser, and binary/invalid files may decode via GB18030 instead of raising
  an error.
- Only the core's delimiter enum is exposed (no arbitrary custom delimiter).
- Header detection is a single CSV record; a header label containing a literal
  newline is not supported (the core would still parse body rows).
- There is no UI to create a brand-new deck directly from the CSV dialog;
  importing into a deck column that names a new deck is handled by the core /
  metadata `deckName` and preserved across refreshes.
- No UI to override the GUID column or to force per-row notetype/deck columns;
  the core detects them from `#...` file headers.

## Other dialogs

- **Export** (`.apkg`, `.colpkg`, `.txt` notes/cards) and **Create Backup**
  write into the VFS and download the result through `readFile`. Export
  filenames follow the desktop convention: deck-list formats use the deck name
  (or `All Decks`) without a timestamp, collection packages use
  `collection-YYYY-MM-DD@HH-MM-SS.colpkg`.
- **Check Media** runs the core check and reports missing/unused files;
  deleting unused files only moves them to the trash (`TrashMediaFiles`) and
  the trash can then be emptied or restored; “Tag Missing” adds the localized
  FTL tag (`缺失媒体文件` / `missing-media`) to notes with missing media.
- All dialogs use the shared `ui` primitives and design tokens, with dark
  theme rules in `transfer.css` for banners, report panels, preview tables
  and confirm boxes. Export uses a natural width of 550px (min-height 200px),
  Check Media uses up to 900×840, and all of them cap at `95vw` / `92vh`
  with internal scrolling.
