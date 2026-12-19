# Runtime Gap Filling: MathJax and Image Occlusion Review Runtime

> Module: runtime-gaps (2026-12). Write scope: `public/mathjax/**`, `public/io-runtime.js`,
> `src/runtime/mathjax.ts`, `src/runtime/imageOcclusion.ts`, plus minimal wiring in `ReviewerView.tsx` / `cardHtml.ts` /
> `editor/data.ts` / `browse/format.ts` / `main.tsx` (sandbox attributes adjusted in coordination with editor-ui / browse-ui).

## 1. Summary

| Item | Status | Description |
| --- | --- | --- |
| MathJax review rendering (`\(...\)`, `\[...\]`) | ✅ Done | Offline CHTML assets + lazy loading + typeset after each card render/flip; no external requests |
| MathJax preview documents (shared builder for TemplatesEditor / browse preview / CardPreviewDialog) | ✅ Done | Injects config + script into the iframe head when math is present, auto-typesets at the end of body |
| Image Occlusion review runtime (default "Image Occlusion" note type) | ✅ Done | Masks, answer-side highlight, `Toggle masks` button / `M` key, inactive masks, 4 shapes (rect/ellipse/polygon/text) |
| Image Occlusion preview (shared builder for TemplatesEditor / browse preview / CardPreviewDialog) | ✅ Done | Loads `/io-runtime.js` synchronously in the iframe; inline template `anki.imageOcclusion.setup()` runs natively; browse preview verified with real image + mask |
| Image Occlusion editor (create/edit masks, `ImageOcclusionService` wiring) | ❌ Still not implemented | Out of scope for this task; see `5 |
| Live MathJax preview inside editor fields (WYSIWYG field rendering) | ❌ Not implemented | The existing `MathJax preview` option is only editor option state; the field itself is plain text/HTML; card preview already renders math correctly; see `5 |

## 2. MathJax

### 2.1 Assets and License

- Source: official Anki 26.11 reference package `.reference-anki/anki/anki-26.11-linux-x86_64.tar/app_packages/_aqt/data/web/js/vendor/mathjax/`,
  copied wholesale to `public/mathjax/` (35 files, about 4.1 MB):
  - `tex-chtml-full.js` (1.33 MB, combined build)
  - `output/chtml/fonts/woff-v2/*.woff` (22 CHTML fonts)
  - `a11y/`, `sre/` (accessibility/SRE assets, kept as-is)
  - `LICENSE` (full Apache License 2.0 text) and `NOTICE` (source, version 3.2.2, license)
- Upstream: MathJax 3.2.2 (`core/ts/licenses.json` records `mathjax@3.2.2`, Apache-2.0; Anki's `NOTICE` also lists MathJax: Apache 2).
- No CDN dependency; paths are fixed absolute `/mathjax/...` (served directly by both Vite dev and the `dist/` static service).

### 2.2 Configuration (aligned with `core/ts/mathjax/index.ts`)

```js
{
  tex: {
    displayMath: [["\\[", "\\]"]],
    processEscapes: false, processEnvironments: false, processRefs: false,
    packages: { "[+]": ["noerrors", "mathtools"], "[-]": ["textmacros"] },
  },
  loader: { load: ["[tex]/noerrors", "[tex]/mathtools"], paths: { mathjax: "/mathjax" } },
  startup: { typeset: false },
}
```

Inline `\(...\)` uses MathJax's default inlineMath; block math only recognizes `\[...\]` (consistent with desktop 26.11; `$$` is not handled).

### 2.3 `src/runtime/mathjax.ts`

- `containsMathJax(input)`: detects `\(...\)` / `\[...\]` in a string or DOM subtree, or already-rendered `mjx-container` / `.MathJax` / `math/tex` scripts.
- `ensureMathJax()`: lazily injects `/mathjax/tex-chtml-full.js` into `<head>` once; concurrent calls share the same Promise;
  reuses `window.MathJax` if already loaded; waits for `startup.promise`; load/startup failures reject and reset the cache for retries.
- `typesetMathJax(root)`: skips when there is no math, the node is detached, or there is no browser environment; otherwise queues serially (to avoid concurrent MathJax entry on rapid flips/card switches),
  running `ensureMathJax()` → `typesetClear()` → `typesetPromise([root])` in order; errors only `console.warn`, never throw, and never affect card display.
- `mathJaxDocumentHead(html)` / `mathJaxDocumentAutoTypesetScript()`: used to generate HTML for preview iframes.
  Only when content contains math, the head injects the config script + `<script src="/mathjax/tex-chtml-full.js">`;
  the end-of-document script waits for `MathJax.startup.promise` after `DOMContentLoaded`, then calls `typesetClear()` + `typesetPromise([document.body])`.
  Non-math previews do not download the 1.3 MB script.

### 2.4 Wiring Points

1. **Review**: `src/features/study/ReviewerView.tsx` adds `ref={cardHostRef}` to the card host div;
   a new effect (depending on `state.phase` / `state.card` / `state.rendered` / `state.answerHtml`) calls
   `containsMathJax(host)` → `void typesetMathJax(host)` after render/flip. The existing `dangerouslySetInnerHTML`, scrolling, and delay logic are unchanged.
2. **Preview documents**:
   - `src/features/editor/data.ts` `buildCardDocument(html, options)` (used by CardPreviewDialog and TemplatesEditor; signature and options unchanged)
   - `src/features/browse/format.ts` `buildCardDocument(content, css, zoom)` (used by browse preview)
   Both inject `mathJaxDocumentHead(content)` into head and the auto-typeset script at the end of body.
3. **iframe sandbox**: MathJax fonts `/mathjax/output/chtml/fonts/woff-v2/*.woff` are subject to CORS restrictions in opaque-origin iframes,
   and inline IO scripts in cards need to execute; therefore preview iframes use `sandbox="allow-scripts allow-same-origin"`:
   - `CardPreviewDialog.tsx`, `TemplatesEditor.tsx` (editor-ui changes)
   - `EditorPane.tsx` `CardFrame` (browse-ui change)
   Card content comes from the user's own collection (the main review page already executes without a sandbox), and with both flags combined fonts, media Service Worker, and template scripts all work.

### 2.5 Verification

- Real wasm core + Basic card (front `What is \(x^2\)?`, back `The answer is \[\frac{1}{2}\]`):
  on review front, 1 `mjx-container` appears; after flip, 2 appear (`x^2` and the fraction), `MathJax.version === "3.2.2"`, no console/page error.
- Browse preview (`browse-card-frame` iframe): `mjx-container` appears; text and math render correctly.
- TemplatesEditor preview (temporarily adding `\(a^2+b^2\)` to qfmt): `mjx-container` appears inside the iframe.
- `editor/data.ts` `buildCardDocument` builds an iframe directly from real `RenderExistingCard` HTML (the builder used by CardPreviewDialog):
  front/back have 1/2 `mjx-container` respectively.
- Offline: Playwright routes abort all non-`127.0.0.1`/`localhost` requests; throughout, `external requests = []`.
- Screenshots: `docs/audit/runtime-gaps/01-review-math-question.png`, `02-review-math-answer.png`,
  `06-browse-math-preview.png`, `09-templates-math-preview.png`.
- Known harmless warning: under the combined build MathJax outputs `No version information available for component [tex]/noerrors|mathtools` (`console.warn`;
  official 26.11 uses the same configuration; not an error, does not affect rendering).

## 3. Image Occlusion Review Runtime

### 3.1 Runtime `public/io-runtime.js`

Ported from the official `core/ts/routes/image-occlusion/` (`review.ts`, `canvas-scale.ts`, `shapes/{base,rectangle,ellipse,polygon,text,position,lib,from-cloze}.ts`,
`tools/lib.ts` constants), as a self-contained IIFE (no fabric / Svelte / generated FTL / i18n dependencies), runnable directly in a `<script>` on the main page or inside preview iframes:

- Sets `window.anki = window.anki || {}` (preserving other properties); `window.anki.imageOcclusion = { setup, drawShape, Ellipse, Polygon, Rectangle, Shape, Text }`;
  compatibility alias `window.anki.setupImageCloze = setup`.
- The `Shape` / `Rectangle` / `Ellipse` / `Polygon` / `Text` classes preserve `toNormal` / `toAbsolute` / `normalPosition` / `absolutePosition` / `toDataForCloze` semantics;
  only the fabric-dependent `toFabric` was removed (not needed for review rendering).
- `setup()`: waits for `#image-occlusion-container img` to load → sets the container's `aspect-ratio` from the image aspect ratio (falls back to computed dimensions when unsupported) →
  sets the canvas pixel size by DPR / container size (4096×4096 cap) → binds `#toggle` and the `M` key, redraws on resize (150ms debounce).
- `drawShapes()`: reads rendered `.cloze` (active masks on the question side), `.cloze-inactive` (other numbered masks, drawn only when `data-occludeinactive="1"`),
  `.cloze-highlight` (answer-side highlight), taking colors/strokes from CSS variables (such as `--active-shape-color` in the note-type CSS) with official defaults as fallback;
  supports `onWillDrawShapes` / `onDidDrawShapes` callbacks.
- `drawShape()`: rect (including rotation), ellipse, polygon (including point offsets), text (white-on-background text, scale/fontSize);
  text/shapes are absolutized on the canvas against the canvas dimensions.
- `toggleMasks()`: `#toggle` or `M` hides all shape masks (except `Text`) and toggles them back; the button is shown only when `data-occludeinactive="1"` is present (same as upstream).
- Errors never escape to the template: `setup()` catches internally and `console.warn`s; when the image is missing, the container shows `No image to show` (the fallback wording for the original FTL error).

### 3.2 Official Card Data Format (confirmed real core behavior)

Default "Image Occlusion" note type (`core/rslib/src/image_occlusion/notetype.rs`) field order:

1. `Occlusions` (cloze field, `ImageOcclusionField::Occlusions`): e.g.
   `{{c1::image-occlusion:rect:left=.2:top=.25:width=.3:height=.25:oi=1}} {{c2::image-occlusion:ellipse:left=.55:top=.4:rx=.15:ry=.2}}`
   (`oi=1` serializes as `data-occludeInactive="1"`; coordinates/dimensions are 0–1 normalized values; `text` supports `text:left=..:text=..:scale=..:fs=..`; `polygon:left=..:top=..:points="x,y x,y ..."`)
2. `Image`: `<img src="filename">` (normalized to `/collection.media/filename` in review/preview)
3. `Header`, 4. `Back Extra`, 5. `Comments`

Question/answer templates are rendered by core:
- Question side: current numbered cloze → `<div class="cloze" data-shape=... data-left=...>`; other numbers → `.cloze-inactive` (or with `data-occludeinactive="1"` when `oi=1`)
- Answer side: current number → `.cloze-highlight`; other numbers → `.cloze-inactive`
- The template inlines `<script>try { anki.imageOcclusion.setup(); } catch ...` (does not execute when injected via `dangerouslySetInnerHTML` on the main page, so `ReviewerView` calls it explicitly;
  preview iframes' `srcDoc` does execute scripts normally, so `/io-runtime.js` must be loaded synchronously in head)

The official `ImageOcclusionService` (`GetImageForOcclusion` / `GetImageOcclusionNote` / `GetImageOcclusionFields` /
`AddImageOcclusionNotetype` / `AddImageOcclusionNote` / `UpdateImageOcclusionNote`) is not wired; IO cards can be created directly with `NotesService.AddNote` + the fields above manually/via RPC
(as done in this verification: `MediaService.AddMediaFile` adds a real PNG, `NotesService.NewNote/AddNote` writes the image and cloze fields).

### 3.3 Main Page Wiring

- `src/runtime/imageOcclusion.ts`:
  - `ensureImageOcclusionRuntime()`: lazily loads `/io-runtime.js` (deduplicates concurrent calls, resets on failure); verifies the API has a real `Rectangle` (avoiding treating a placeholder object as loaded).
  - `installImageOcclusionRuntime()`: called at the start of `start()` in `main.tsx`; creates `window.anki = window.anki || {}`, sets placeholder `imageOcclusion` /
    `setupImageCloze` (waiting for the script to load), and loads `/io-runtime.js` in the background; once loaded, replaces them with the real API (preserving other `window.anki` properties).
  - `setupImageOcclusionFor(root)`: waits for the runtime, then calls `api.setup()`; on failure writes to `#err` (if present) and `console.warn`s.
  - `isImageOcclusionCard(input)`: detects by HTML string (`image-occlusion` / `anki.imageOcclusion`) or DOM (`#image-occlusion-container` / `#image-occlusion-canvas`).
  - `imageOcclusionDocumentHead(html)`: for preview documents; emits `<script src="/io-runtime.js"></script>` only when content contains IO markers.
- `src/features/study/ReviewerView.tsx`: in the same post-render effect, if `isImageOcclusionCard(html) || isImageOcclusionCard(host)` then `void setupImageOcclusionFor(host)`;
  re-runs setup after DOM rebuild on card switch/flip (canvas size and shapes recomputed for the new DOM).
- `src/features/study/cardHtml.ts`: `REVIEWER_BASE_CSS` gains the container layout rules from `core/ts/routes/image-occlusion/review.scss`
  (`#image-occlusion-container` / `img` / `canvas` absolute positioning and `95vh-40px` height constraint), scoped via `scopeCardCss`.
- `src/main.tsx`: adds the `installImageOcclusionRuntime()` call (the only change).

### 3.4 Preview iframe Wiring

- `src/features/editor/data.ts` `buildCardDocument` and `src/features/browse/format.ts` `buildCardDocument`:
  output `imageOcclusionDocumentHead(content)` synchronously in `<head>` before the card HTML;
  both builders' baseCss also append IO container layout rules (`#image-occlusion-container`, etc.).
- The iframe `sandbox` for TemplatesEditor / CardPreviewDialog / browse preview is `allow-scripts allow-same-origin` (see `2.4).
- `editor/preview.ts` `preparePreviewHtml` appends the `[sound:]` bridge and media URL normalization; MathJax/IO detection runs on its result, with no conflicts.

### 3.5 Verification

- Real core creates an "Image Occlusion" note (real 320×200 PNG added via `MediaService.AddMediaFile`):
  - Review question side: `#image-occlusion-container` image `naturalWidth=320`, canvas 1212×758, rectangle mask area has 70272 non-transparent pixels; no `#err`;
  - Flip: `.cloze-highlight` highlight border drawn (2216 non-transparent pixels), `#toggle` shows "Toggle masks", clicking clears the canvas (masks hidden only);
  - Second card (ellipse) and a synthetic test cover drawing all four shapes: ellipse / polygon / text / rect.
- Browse preview iframe: `window.anki.imageOcclusion` exists, `#image-occlusion-container img` loads at 320×200, canvas 960×600 draws 44080 pixels;
  checking "Back only" switches to the answer side (highlight drawn, `#toggle` present, no `#err`).
- TemplatesEditor preview (IO template, empty fields): inside the iframe `window.anki.imageOcclusion` exists, no `#err`, container shows `No image to show` (expected fallback for an empty image field).
- `editor/data.ts` `buildCardDocument` + real `RenderExistingCard` rendered HTML builds an iframe directly (the same path as CardPreviewDialog):
  IO question-side canvas 612×382 draws 18228 pixels, answer side 1120 pixels, image loaded, `#err` empty, toggle present.
- All tests intercept all non-local requests in Playwright (`external requests = []`), working offline; no console/page error.
- Screenshots: `docs/audit/runtime-gaps/03-review-io-question.png`, `04-review-io-answer.png`, `05-review-io-masks-hidden.png`,
  `07-browse-io-preview.png`, `08-browse-io-answer.png`, `10-templates-io-preview.png`.

### 3.6 Still Not Implemented / Limitations (explicitly recorded)

1. **IO mask editor not implemented**: the 6 RPCs of `ImageOcclusionService` (`GetImageForOcclusion`, `GetImageOcclusionNote`,
   `GetImageOcclusionFields`, `AddImageOcclusionNotetype`, `AddImageOcclusionNote`, `UpdateImageOcclusionNote`) are not yet wired to the UI;
   there is no interface for creating/editing masks from an image (rectangle/ellipse/polygon/text, zoom, undo, alignment, etc.).
   Therefore the "Add" window cannot create new Image Occlusion notes, and browse/editor cannot modify masks; existing IO cards (imported or created via RPC/test scripts) can be reviewed and previewed normally.
   This task introduced no Svelte mask editor / fabric dependency.
2. **CardPreviewDialog entry point**: the component and `buildCardDocument` injection are complete, but currently "Add / Edit current" has no preview entry point matching the 26.11 desktop app (see `docs/audit/editor.md` E9),
   `CardPreviewDialog` is currently only exported for reuse; its document-building path has been verified via `TemplatesEditor` and direct `buildCardDocument` calls.
3. **Live MathJax in fields**: the edited field itself remains plain text/HTML editing (the `MathJax preview` option in `NoteEditor` is only state and does not change field editing); card preview/review already render math.
4. **MathJax combined-build warning**: see `2.5; not an error.
5. **LaTeX inside Text shapes**: consistent with the original review, the IO runtime draws Text shapes directly with canvas `fillText`, without MathJax.

## 4. Changed Files

- Added: `public/io-runtime.js`, `public/mathjax/**` (35 asset files + `LICENSE` + `NOTICE`),
  `src/runtime/mathjax.ts`, `src/runtime/imageOcclusion.ts`, `docs/RUNTIME-GAPS.md`, `docs/audit/runtime-gaps/*.png`.
- Minimal integration: `src/features/study/ReviewerView.tsx` (imports, `cardHostRef`, post-render effect, host `ref`),
  `src/features/study/cardHtml.ts` (REVIEWER_BASE_CSS gains IO layout rules),
  `src/features/editor/data.ts` (imports, baseCss IO rules, head/body injection),
  `src/features/browse/format.ts` (imports, baseCss IO rules, head/body injection), `src/main.tsx` (`installImageOcclusionRuntime()`).
- Collaborative changes (not directly edited by this module): `src/features/editor/CardPreviewDialog.tsx`, `src/features/editor/TemplatesEditor.tsx` (sandbox changed to `allow-scripts allow-same-origin`, editor-ui);
  `src/features/browse/EditorPane.tsx` (`CardFrame` sandbox changed to `allow-same-origin allow-scripts`, browse-ui).
- Docs: `docs/RUNTIME-GAPS.md` (this file), `docs/audit/editor.md` (E10 status update), `docs/study.md` (runtime notes).

## 5. Verification and Build

- `pnpm typecheck` (`tsc -p tsconfig.app.json --noEmit`): passed.
- `pnpm exec vite build`: passed (`dist/` contains `io-runtime.js`, `mathjax/**`; verified 200 via `server/app.mjs` static serving).
- Playwright (Chromium, real wasm core, `?windows=inapp` and `?popup` independent paths):
  - Review MathJax front/back, IO front/back, mask toggling;
  - Browse preview MathJax / IO front/back;
  - TemplatesEditor preview MathJax (temporarily modifying qfmt, not saved) / IO template;
  - `editor/data.ts` `buildCardDocument` directly building MathJax/IO documents (same path as CardPreviewDialog);
  - Fully offline (all non-local requests blocked, 0 external requests), no console/page error; only harmless warnings (sandbox notice, MathJax component version notice, `willReadFrequently`).
- Did not run the full e2e suite (per division of labor, run uniformly by QA/lead).

## 6. Wiring Notes for Lead

- The main page's `window.anki` is initialized by `main.tsx` (`installImageOcclusionRuntime`); `ReviewerView` does not depend on inline card scripts executing.
- Browser new-window mode (popup / `web-shell` multi-window): each window runs `main.tsx`'s `installImageOcclusionRuntime` and loads `/io-runtime.js`;
  review (`StudyScreen`) and preview iframes work independently per window.
- If `ReviewerView`'s card host is later changed away from `dangerouslySetInnerHTML` or rendered via SSR/iframe, IO `setup()` must still be called after DOM insertion and MathJax typeset triggered after content changes.
- If MathJax/IO assets are deployed under a subpath in the future, update the hardcoded paths in sync: `/mathjax` in `src/runtime/mathjax.ts`, `/io-runtime.js` in `public/io-runtime.js`, and the absolute paths injected by both builders.
- The IO editor is the largest remaining gap: it requires wiring the 6 `ImageOcclusionService` RPCs and implementing the Svelte mask editor (the fabric editor part of the original `core/ts/routes/image-occlusion/`).
