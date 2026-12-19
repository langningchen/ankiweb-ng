# Original-reuse evaluation and rollout (reuse)

> Timeline: `reuse-original`; owner: `ui-reference`. Data collection: 2026-12-18 19:20–19:35 (Asia/Shanghai).
> Original references: `core/` (25.06 source snapshot) + `.reference-anki/` (official Anki 26.11 Linux package) + `docs/reference/` (1763 zh-CN 26.11 strings, 52 screenshots, UI inventory).
> Note: during this period, agents such as web-shell / editor / browse / stats / options / transfer were still modifying source and `src/i18n/dict/en-US/*.json`, so "current values" fluctuate slightly with concurrent changes; the scripts are repeatable, and the final artifacts and backups are kept in the repo.
> **Final phase (docs-final) update**: after full-viewport/multi-window (new browser windows + SharedWorker) / browser JS plugins / MathJax / image occlusion runtime / new sync flow landed, the translation-reuse numbers, constant adoption status, and verification results in this report were updated from measurements; paragraphs marked "final phase" hold the latest values.

## 0. Summary of findings

| Area | Conclusion | Artifacts |
|---|---|---|
| Translation reuse (en-US) | **Feasible and landed**: official FTL + 26.11 zh-CN strings auto-generate **203** English overlay entries by zh key (exact 171 / adapt 32); hand-written shards dropped from 1294 keys to 1096 (first prune) and converged to **1308 keys** with concurrent additions (measured by final-phase `i18n:reuse:check`); scripts can repeatedly learn/prune/verify | `scripts/gen-i18n-reuse.mjs`, `scripts/i18n-reuse-map.json`, `src/i18n/generated/en-US-reuse.json`, `scripts/i18n-ftl-lib.mjs` |
| Constant reuse | **4 high-value categories generated and wired** (final phase): tokens 91/91 aligned with official + official tokens completed, flags read `--flag-*`, Tools ellipsis/About/transfer labels match the original, deck options defaults verified; also about authors, import/export options, and stats chart colors as regression baselines | `scripts/gen-original-constants.py` → `src/generated/original-*.json` (7 files); comparison report `docs/audit/reuse-constants-report.json`; wiring record in `docs/audit/shell.md` §12 |
| Python reuse (Pyodide / build-time extraction) | **Running aqt under Pyodide is not feasible** (Qt/PyQt6/QtWebEngine + native extensions, no wasm wheels); **build-time extraction is feasible and used**; core-logic reuse goes through the integrated Rust core wasm RPC; the image occlusion review/preview runtime was ported to `public/io-runtime.js`, and MathJax is bundled offline (`public/mathjax/`) | §3 of this file; `scripts/gen-original-constants.py`; `docs/RUNTIME-GAPS.md` |
| core/ts (Svelte) | Do not directly reuse Svelte components; reuse their data/algorithms/CSS: `src/features/stats/official.ts` ports graphs' tick/color helpers 1:1, and `public/io-runtime.js` ports the image-occlusion review runtime (editor not ported) | §3.3 of this file; `docs/RUNTIME-GAPS.md` |
| core/rslib (Rust) | All 22 RPC services / 236 methods are compiled into wasm; 121 are referenced, and 7 services have 0 references; most unwired ones are advanced FSRS / browser columns / media / TTS / Image Occlusion | §3.4 of this file |

---

## 1. Translation reuse (en-US auto-produced from official FTL)

### 1.1 Before/after comparison

| Metric | Before reuse (start of turn 2) | After first reuse pass | Final phase (docs-final, measured 20:5x) |
|---|---|---|---|
| Hand-written en-US shard files | 9 (browse/common/editor/options/shell/stats/study/sync/transfer) | 9 | 9 |
| Hand-written en-US keys (unique) | 1271 (first analysis) → 1294 (at prune time) | **1096** | **1308** (9 shards) |
| Auto-generated official English overlay | 0 | **198** | **203** |
| Map entries (zh key → FTL id) | 0 | 198 | **203** (exact 171 + adapt 32; same-zh 91, different-zh 112) |
| Duplicate keys with same value / conflicting keys | 13 / 1 (`立即同步`: `Sync now` vs `Sync Now`) | **0 / 0** | 0 / 0 |
| Chinese left in shards | 1 (`简体中文`, native language name, reasonable) | 1 | **1** (only `简体中文`; transfer's "missing media file" is localized per FTL, see §1.5) |
| `i18n-extract` coverage | 1821/1822 (1 missing, shell), 1822 source strings | — | **1830/1830** (9 areas 0 missing; source strings changed with refactors) |
| English entries not maintained twice | 0 | 198 + 14 duplicate copies | **203** (+ 14 copies cleaned up) |

> First prune: backup `docs/audit/i18n-shards-backup/2026-12-18T11-14-49-800Z` (UTC, 116K); removed 212 entries from 1308 occurrences across the 9 shards (198 mapped + 14 duplicate/conflicting copies in earlier files), unique keys 1294 → 1096.
> Two later passes (`11-22-27-320Z`, `11-26-42-245Z`) learned and pruned 3 reusable keys added by concurrent agents (198→201: `201 = 169 exact + 32 adapt`, `same-zh 89`, `different-zh 112`); a later pass learned/pruned 2 more (`201→203`: `203 = 171 exact + 32 adapt`, `same-zh 91`, `different-zh 112`; both new entries are same-zh exact mappings). Among these, 13 entries (current snapshot) keep derived English that differs from canonical public FTL (because an official alt id that fits the context better was chosen, e.g. `卡片→Cards` uses `browsing-cards` instead of canonical `C`). `--prune` backs up to `docs/audit/i18n-shards-backup/<UTC timestamp>/` before pruning.

### 1.2 Scripts and workflow

```bash
# Learn new reusable keys + generate overlay + write report (does not prune shards)
pnpm i18n:reuse              # node scripts/gen-i18n-reuse.mjs
# Learn + generate + prune keys already covered officially from shards (backs up first to docs/audit/i18n-shards-backup/<UTC timestamp>/)
node scripts/gen-i18n-reuse.mjs --prune
# Read-only check (CI / pre-commit): is the overlay up to date, is the map complete, are there duplicate/conflicting keys
pnpm i18n:reuse:check        # node scripts/gen-i18n-reuse.mjs --check
# Build-time fast path (recompute overlay from the map only; no learning, no report)
node scripts/gen-i18n-reuse.mjs --ensure --quiet   # already hooked as the first step of pnpm build
```

Artifacts and wiring:
- Map source (hand-editable / stable): `scripts/i18n-reuse-map.json` (`key → {id, mode, suffix?, quotes?}`).
- Generated file: `src/i18n/generated/en-US-reuse.json` (203 entries, about 12K).
- `src/i18n/index.ts`: en-US merge order changed to `public/i18n/en-US.json` (FTL) → `generated/en-US-reuse.json` → `dict/en-US/*.json` (hand-written shards have highest priority); non-en languages only use it as the English layer in the fallback chain. **So pruning shards does not change behavior, and hand-written shards remain the escape hatch**.
- `scripts/i18n-extract.mjs`: `enMerged = {...enAuto, ...enReuse, ...enShards}`, coverage stats consistent with runtime.
- `package.json`: added `i18n:reuse`, `i18n:reuse:check`, `constants:gen`; the first build step changed to `node scripts/gen-i18n-reuse.mjs --ensure --quiet`, then `node scripts/copy-public-docs.mjs` (copies `docs/PLUGINS.md` and `docs/audit/reuse.md` to `public/docs/` for in-app `/docs/...` links and static deployment), then `tsc ... && vite build`.
- `scripts/i18n-ftl-lib.mjs`: FTL parse/normalize library extracted from `scripts/i18n-ftl.mjs` (`i18n-ftl.mjs --quiet` output has identical sha256 to the 71 files before extraction).
- **Short-word protection (final phase)**: `gen-i18n-reuse.mjs` adds `BLOCKED_KEYS = {牌组, 全部, 集合, 笔记}`; these keys are not auto-mapped even when identical to official FTL zh (homonymous words have different English in different contexts in official FTL, e.g. `statistics-range-deck` = "deck"); when context-specific English is needed, use `__tEn(translated, english)` at the call site (`src/i18n/runtime.ts`; e.g. toolbar `Decks`, deck table `Deck`, stats `deck`).

### 1.3 Automatic reuse rules (conservative policy)

1. **Same zh key**: the shard key is identical to the zh-CN value of some official FTL id; English is taken directly from that id (if placeholder names differ, they are renamed by position and the result must exactly match the shard English, otherwise it is not auto-adopted).
2. **Different zh wording but safely borrowable**: requires "same-origin evidence" in Chinese — equal after normalization (strip mnemonics `(&F)`, punctuation/ellipsis/full-half width/whitespace/placeholder names), one contains the other (≥2 Chinese characters), or shared ≥2-character Chinese bigram; and English must be exactly equal (or differ only in punctuation/quotes). **Single-character/coincidental matches are always excluded** (e.g. `一`≠`Mon`, `多`≠`More`, `新建`≠`New`, `外观`≠`Appearance`, `返回`≠`Back(back side)`, `重做`≠`恢复`, etc. — 22 excluded; better none than wrong).
3. **Punctuation/typography adaptation (`adapt`, 32 entries)**: only when the English stem is identical, records `suffix` (`...`/`…`/`.`/`:`/`""`) and `quotes: "curly"`; when the official English stem updates it still follows automatically, while punctuation style keeps our 26.11 alignment. Examples: `保存当前搜索条件…` ← `Save Current Search` + `…`; `编辑「{0}」` ← `Edit "{0}"` with straight quotes turned into curly quotes; `加载中…` ← `Loading...` changed to `…`.
4. Candidates per key are chosen by `(zh relation tightness, FTL canonical order)`; once written to `i18n-reuse-map.json` the mapping stays stable and does not drift with shard changes.
5. **Never auto-change Chinese**: shard Chinese (zh source keys) is unchanged; only English is handed to official FTL; `--prune` removes an entry only when "current shard English === overlay English".
6. **Short-word blocklist `BLOCKED_KEYS`**: `牌组`, `全部`, `集合`, `笔记` are never auto-learned (not written to map/overlay); they are context-dependent short words in English (Deck/All/Collection/Note), and the English of official FTL homonyms may not fit the UI context. When needed, use `__tEn` at the call site to disambiguate (see §1.2).

### 1.4 Parts still kept hand-written (and why)

- Total hand-written (final phase): **1308 keys** (86.3% of the 1308+203=1478 custom key set; most are Web/NG-only UI copy not present in the original, such as sync relay/preflight/media log, Cloudflare, plugins, MathJax/IO, multi-window, etc., which must remain).
- **11 with the same zh but different English (final phase)** (not auto-overwritten, keeping our 26.11 alignment or more accurate context; `全部`/`集合`/`牌组`/`笔记` belong to `BLOCKED_KEYS` short-word protection, with the first two also in this table for English/context differences, and `牌组`/`笔记` distinguished by context via `__tEn`): see `docs/audit/reuse-i18n-report.json` → `suggestions.exactZhDiffering`:

| zh key | Our English | canonical FTL English | Note |
|---|---|---|---|
| 卡片模板 | Card Types | Card | Chose `card-stats-card-template`/`browsing-card` context conflict; plural is more accurate |
| 删除笔记模板 | Delete Note Type | Remove Note Type | Our verb fits the 26.11 dialog better |
| 删除卡片模板… | Delete Card Type... | Remove Card Type... | Same as above |
| 保存至所有子牌组 | Save to all subdecks | Save to All Subdecks | Capitalization style |
| 退出 | Exit | Quit | 26.11 menus/dialogs use Exit |
| 恢复备份 | Revert to Backup | Revert to backup | Title capitalization |
| 全部 | All | all history | Official only in stats range context |
| 集合 | Collection | collection | Official only in lowercase/stats range context |
| 账户 | Account | Profiles | Our menu/sync context fits better |
| 创建/更新此牌组，即使其为空。 | Create/update this deck even if it is empty. | (no corresponding English in public FTL) | 26.11 deck options scope-override copy; kept hand-written |
| 保留无有效卡片的笔记 | Preserve notes with no valid cards | Keep notes with no valid cards | 26.11 Empty Cards/dedupe dialog wording; kept hand-written |

- **Different Chinese wording and different English (64 `suggestions.normZh`)**: the official side has similar keys, but the English meaning or tone may differ (e.g. `笔记模板：` Note type: vs official `笔记模板` Note; `重做` Redo vs `恢复`; `导出笔记` Export Notes vs `&Export Notes...`; `排序字段：` Sort field: vs `排序字段` Sort Field; `{0} 个标签` involves plural select). Reference list for manual review only, **not auto-replaced**.
- **Containment candidates 1038 (`suggestions.contain`, final phase; report JSON includes only the first 200)**: many merely share a bigram like "card/deck/note" inside longer sentences (e.g. `已添加` and `已添加 {0} 条笔记`, `删除卡片模板` and `删除卡片模板…`), with different semantic granularity; kept only as manual search clues.
- Note: `无数据` (No data), listed as hand-written in an earlier snapshot (19:26), was auto-mapped to official `NO DATA` (`statistics-no-data`, exact mapping) in the final phase (old shard entries pruned), so it is no longer listed above.
- Differences locked by 26.11 tests: `快捷键：{val}` must be `Shortcut: {val}` in English (`i18n-verify` asserts `Shortcut: D`), while FTL `actions-shortcut-key` is `Shortcut key: {val}`; so this key stays hand-written in the `study/shell` shards and does not use the overlay.
- `BLOCKED_KEYS` (牌组/全部/集合/笔记) do not enter the map by design; `全部`/`集合` still appear in report suggestions as "same zh, different English"; `牌组`/`笔记` use `__tEn` to show Decks/Deck/deck and Notes/Note etc. in the toolbar/deck table/stats contexts (see `docs/audit/shell.md` §12 and README).

### 1.5 Quality checks (fixed / findings)

- **Duplicate/conflicting keys**: 13 groups of same-value duplicates + 1 conflict `立即同步` (`options.json`=`Sync now`, `sync.json`=`Sync Now`; runtime shards are loaded in filename lexicographic order so the latter overrides the former). `--prune` keeps the last-loaded copy and deletes earlier copies; behavior unchanged; backups allow rollback. Current `--check` is 0 duplicates/0 conflicts.
- **Runtime `{{...}}` template-brace bug (fixed)**: shards translated `{{正面}}` as `{{Front}}` and `{{FrontSide}}…{{背面}}` as `{{FrontSide}}…{{Back}}` (`editor.json`, used in new-note template preview). The old `PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g` would strip `{Front}` inside `{{Front}}` as a placeholder, turning the English template into `{}`. The placeholder regex in `src/i18n/runtime.ts` was changed to `/(?<!\{)\{([A-Za-z0-9_]+)\}(?!\})/g` (only single braces are placeholders; double braces are kept verbatim); existing assertions such as `noVarsStrip` still pass (re-verified by `i18n-verify`).
- **Chinese leftovers (1 in the final phase)**: only `shell.json`'s `简体中文` (native language name, reasonably kept for the language selector). The earlier transfer "missing media file" was localized by transfer-ui per FTL: `已为 {0} 条笔记添加「缺失媒体文件」标签。` ⇒ `Tagged {0} notes with “missing-media”.`, and `CheckMediaDialog.tsx` uses `__t("缺失媒体文件")` (en `missing-media`), no Chinese leftovers remain.
- **Plural/singular limitation (10 plural suspects, recorded, not changed)**: English avoids singular/plural with `card(s)` / `file(s)` (`{0} card(s) deleted.`, `{0} card(s) reset.`, `Set due date of {0} card(s).`, `Buried {0} card(s).`, `Will move {0} unused file(s) …`); `1 张卡片`/`1 条笔记` auto-generate `1 cards`, `1 notes` from FTL (`i18n-verify` existing assertions accept this, and the runtime dictionary is a flat key→string with no plural selection; singular special cases could be added to `__t` if needed, cost outweighs benefit, listed as a known limitation). `已添加 1 条笔记。`, `1 个月`, `1 年` are hard-coded singulars and not errors.
- **Placeholder audit**: 0 "target placeholder not in Chinese key" (after excluding `{{...}}` template syntax); runtime `compatible()` re-validates during generation.
- **Final-phase `i18n-extract`**: 1830/1830; 9 areas 0 missing (added translation for `没有打开的账户`). After adding source strings, run `pnpm i18n:reuse` to learn reusable keys.

### 1.6 Maintenance cost and suggestions

- Routine: after feature agents add/change shards, run `pnpm i18n:reuse` to learn new reusable keys; periodically run `node scripts/gen-i18n-reuse.mjs --prune` to converge shards; add `pnpm i18n:reuse:check` to CI (fails on stale overlay/missing map entries/duplicate conflicts). `--ensure` is hooked into build, so a stale overlay does not fail the build.
- When official FTL upgrades: rerun `pnpm i18n:reuse`; ids that no longer exist go to `staleMapEntries` and make `--check` fail; fix the id in `scripts/i18n-reuse-map.json` or delete the entry (falling back to hand-written for that key).
- Suggestion for lead: assign the 64 `normZh` entries to feature agents for item-by-item confirmation (unify where possible; otherwise add an explicit alias to the map); `i18n-extract`'s `enMerged` already includes the overlay — do not bypass the scripts to hand-write English into `public/i18n/en-US.json`.
- `BLOCKED_KEYS` is for homonymous short words: if a 5+ word short phrase is mis-mapped later, prefer adding it to `BLOCKED_KEYS` in `gen-i18n-reuse.mjs` or using `__tEn` at the call site rather than hand-editing the overlay.
- `scripts/copy-public-docs.mjs` copies `docs/audit/reuse.md` to `public/docs/audit/reuse.md` during `pnpm build` (in-app links `/docs/audit/reuse.md` and `docs/PLUGINS.md` are served from `public/docs/`); rebuild/redeploy after editing this file to update the online docs copy.
- The current overlay only covers en-US; if "other languages reusing official FTL custom keys" is needed later, the same map can be extended to generate per language (existing `src/i18n/index.ts` already loads the official public dictionary for all languages; only custom keys still have en-US shards; this is an optional next step, out of scope this round).

---

## 2. Constant reuse (original → generated)

### 2.1 Scripts and artifacts

```bash
pnpm constants:gen     # python3 scripts/gen-original-constants.py (~0.3s, idempotent; --quiet silences)
```

All inputs are read-only: `core/qt/aqt/forms/{main,browser,exporting}.ui`, `core/qt/aqt/{main,flags,about,reviewer}.py`, `core/qt/aqt/import_export/exporting.py`, `core/ts/lib/sass/{_color-palette,_vars,buttons}.scss`, `core/ts/routes/graphs/*`, `core/ftl/**`, `docs/reference/zh-CN-strings-26.11.json`.

| Generated file | Size | Content |
|---|---|---|
| `src/generated/original-menus.json` | 48K | Main window 5 menus / 33 items (with zh/en copy, mnemonics, shortcuts, handlers), browser.ui 6 menus, `main.py` 8 global shortcuts, `reviewer.py` 26 shortcuts |
| `src/generated/original-tokens.json` | 14K | 101 official color tokens (light/dark/raw, with palette resolution), props (15px font size, 5/12/15px radii, 180/500/1000ms transitions, 20px blur), button sizes/weights |
| `src/generated/original-flags.json` | 2.5K | FTL labels (zh/en), light/dark colors, and actions for 7 flags |
| `src/generated/original-deck-config.json` | 3.8K | Rust `DEFAULT_DECK_CONFIG_INNER` + `Default` 44 defaults + comparison with our defaults |
| `src/generated/original-about.json` | 4.5K | 143 contributors (`about.py`), `core/.version`, about FTL copy |
| `src/generated/original-stats.json` | 1K | `card-counts.ts` 7 bar colors (d3 scheme refs + hex), 5 graph files' hex colors |
| `src/generated/original-export.json` | 5.5K | exporter order and `show_include_*` visibility, default checks, exporting.ui controls and FTL copy |

Comparison report: `docs/audit/reuse-constants-report.json` (with item-by-item diffs and suggestion list).

### 2.2 Verified results (4 high-value categories)

**A. Menus / shortcuts (`src/app/menus.tsx` + `src/locales/zh-CN.ts` + `src/app/hotkeys.ts`)**

- Main menu copy: file 7 items, view 6 items, help 4 items **exactly match** official 26.11 zh; shortcuts match item by item (File: `Ctrl+Shift+P / Ctrl+Shift+I / Ctrl+E / Ctrl+Q`; Edit: `Ctrl+Z / Ctrl+Shift+Z`; View: `F11 / Ctrl+0`; Tools: `/`, `F`, `Ctrl+Shift+A`; Help: `F1`).
- The 2 **ellipsis differences in Tools are fixed (final phase)**: `src/locales/zh-CN.ts` `studyDeck` → `选择牌组学习…`, `createFiltered` → `创建筛选牌组…` (single character U+2026, matching 26.11 FTL `actions-study-deck`/`actions-create-filtered-deck`); `emptyCards` is already `清理空卡片…`; other items have no ellipsis officially. FTL-generated English is `Study Deck...` / `Create Filtered Deck...` / `Empty Cards...` (`docs/audit/shell.md` §12.1).
- Edit menu: 25.06 `main.ui` has `撤销(&U)`/`重做(&R)`; in 26.11 runtime it is set dynamically by `AnkiQt.update_undo_actions()` (Undo / Redo, with Redo hidden when there is no undo history). Current `menus.tsx` already shows dynamically per 26.11 (Undo/Redo; fresh profile shows only disabled Undo); the report marks this an intentional difference; `i18n-verify`'s fresh menu expectation was updated to `["Undo"]` (the old `["Undo","Redo"]` did not match 26.11).
- Original data not in the UI: the complete action/shortcut tree of `browser.ui`'s 6 menus is generated into `original-menus.json` for later browse alignment/verification; `reviewer.py` 26 shortcuts and `main.py` 8 global shortcuts are extracted (`hotkeys.ts` implements main paths D/A/B/T/Y/S, `/`, `F`, `F11`, `F1`, etc.; reviewer's `e/m/r/F5/Ctrl+1..7/Shift+A/...` and configurable answer keys are wired in the study module, verified per `docs/audit/study.md`).

**B. Design tokens / colors (`src/styles/tokens.css`)**

- Official `_vars.scss` has 101 color tokens. **19:24 snapshot of this report** (`docs/audit/reuse-constants-report.json`): `tokens.css` matched 37 item by item, 15 diffs, 39 official-only (per theme), 162 ours-only (mainly Win11 window chrome `--win-*` and supplementary tokens), 9 official values are Sass `color.scale(...)` expressions.
- **Aligned in the final phase (done by web-shell, see `docs/audit/shell.md` §12.2)**: **91/91 directly comparable hex/rgba tokens exactly match (diff 0, only-official 0)**; 9 `color.scale(...)` values were converted to equivalent hex per Sass semantics (HSL lightness/saturation scaling; e.g. dark `--button-primary-bg` `#2652cf`, light/dark `--button-primary-gradient-start` `#3b82f6`/`#2f67e1`); official tokens added (light/dark 21 each + `--shadow-focus`, including `--flag-1..7`, `--state-suspended/marked`, `--accent-*`, `--scrollbar-*`, `--shadow-inset/subtle`, `--button-disabled`, `--button-primary-gradient-start/end`, etc.); 15 `--win-*` deleted (Windows chrome removed with window simulation); dark tokens measured normal. The 15 historical diff rows below are kept for regression comparison (all fixed):
- **15 value differences (recommended to align)**:

| token | theme | official | our current |
|---|---|---|---|
| `--fg-subtle` | dark | `#858585` | `#d6d6d6` |
| `--fg-link` | dark | `#bfdbfe` | `#93c5fd` |
| `--border-strong` | dark | `#020202` | `#e4e4e4` |
| `--state-new` | dark | `#93c5fd` | `#60a5fa` |
| `--state-review` | dark | `#22c55e` | `#4ade80` |
| `--state-buried` | light | `#f59e0b` | `#6b7280` |
| `--state-buried` | dark | `#92400e` | `#9ca3af` |
| `--highlight-bg` | dark | `rgba(147, 197, 253, 0.5)` | `rgba(59, 130, 246, 0.5)` |
| `--selected-bg` | dark | `rgba(147, 197, 253, 0.5)` | `rgba(59, 130, 246, 0.5)` |
| `--shadow` | light | `#c4c4c4` | `#999999` |
| `--shadow` | dark | `#141414` | `#202020` |
| `--button-hover-border` | light | `#999999` | `#b8b8b8` |
| `--button-hover-border` | dark | `#141414` | `#454545` |
| `--button-gradient-end` | light | `#fcfcfc` | `#f7f7f7` |
| `--button-primary-disabled` | light | `#93c5fd` | `#a8c4f3` |

- **Official-only (39 in the 19:24 snapshot → all added in the final phase)**: `--flag-1..7` (14 light/dark), `--state-suspended`, `--state-marked`, `--accent-card/note/danger`, `--scrollbar-*`, `--button-disabled`, `--button-primary-gradient-start`, `--shadow-inset`, `--shadow-subtle`, `--selected-fg`, `--shadow-focus`, etc. (details in `docs/audit/shell.md` §12.2).
- Conclusion: `tokens.css` semantic naming is almost isomorphic to official (can be auto-compared directly). This report phase only generated comparison data and did not modify `tokens.css`; **web-shell completed the alignment per the table above in the final phase**, keeping `--shadow-focus` etc.; `reuse-constants-report.json` is kept as the pre-wiring baseline snapshot, and final verification is in `docs/audit/shell.md` §12.2.

**C. Flags (`src/features/study/common.tsx` + `strings.ts`)**

- Labels 7/7 match official FTL (red/orange/green/blue/pink/turquoise/purple), no diff.
- Colors 7/7 **do not match** official (ours used 600-level dark shades; official light uses 400/500 levels, with a separate dark set):
  - Official light: `#ef4444, #fb923c, #4ade80, #3b82f6, #e879f9, #2dd4bf, #a855f7`
  - Official dark: `#f87171, #fdba74, #86efac, #60a5fa, #f0abfc, #5eead4, #c084fc`
  - Ours (single light set only): `#e11d48, #ea580c, #16a34a, #2563eb, #db2777, #0891b2, #7c3aed`
  - **Wired in the final phase**: `src/styles/tokens.css` adds `--flag-1..7` for light/dark (values exactly match `src/generated/original-flags.json`); `FlagGlyph` in `src/features/study/common.tsx` changed to `style={{ fill: "var(--flag-<n>, <official light fallback>)" }}` (SVG presentation attributes are unreliable for `var()`), dark switches automatically; comment points to `original-flags.json`. The 7 flag menu labels still match FTL. If the browse sidebar hard-codes flag colors elsewhere, recommend switching to `--flag-N` uniformly (browse-ui's responsibility).

**D. Deck options defaults (`src/features/options/data.ts`)**

- Extracted 44 fields from Rust `DEFAULT_DECK_CONFIG_INNER` + `impl Default`, normalized and compared with our `DEFAULT_DECK_CONFIG`: **43/44 values match** (including `learnSteps [1,10]`, `relearnSteps [10]`, `newPerDay 20`, `reviewsPerDay 200`, `initialEase 2.5`, `easyMultiplier 1.3`, `hardMultiplier 1.2`, `maximumReviewInterval 36500`, `leechThreshold 8`, `capAnswerTimeToSecs 60`, `desiredRetention 0.9`, `historicalRetention 0.9`, `easyDaysPercentages [1×7]`, etc.; enum defaults match proto names: `NEW_CARD_INSERT_ORDER_DUE`, `NEW_CARD_GATHER_PRIORITY_DECK`, `NEW_CARD_SORT_ORDER_TEMPLATE`, `REVIEW_CARD_ORDER_DAY`, `REVIEW_MIX_MIX_WITH_REVIEWS`, `LEECH_ACTION_TAG_ONLY`, `QUESTION_ACTION_SHOW_ANSWER`, `ANSWER_ACTION_BURY_CARD`).
- Only uncompared item: `other` (Rust internal extension field, empty Vec by default, no counterpart in src, ignorable).
- Note: the source snapshot is 25.06; `DEFAULT_DECK_CONFIG` currently matches it; recommend later using the generated JSON as a CI check or importing the generated constant directly (lead wiring), to avoid silent drift on upgrade.

### 2.3 Other generated / to be wired

- **About authors**: 143 people, **order and content exactly match** `src/features/options/aboutData.ts` (already generated by options-ui); included in this script's verification (still matching in the final phase); `core/.version` = `25.06`, UI version constant remains 26.11 (for display use `UI_VERSION = "26.11"`, do not override with core/.version). README records that "About version/contributor order is generated from `about.py`".
- **Export**: exporter order `[ColpkgExporter, ApkgExporter, NoteCsvExporter, CardCsvExporter]`; visibility flags match source (Colpkg: media; Apkg: scheduling/deck_configs/media; NoteCsv: html/tags/deck/notetype/guid; CardCsv: html); default `includeHTML=true`, File menu defaults to colpkg, deck menu defaults to apkg; form copy extracted. Consistent with the existing `src/features/transfer/ExportDialog.tsx` implementation (4 formats, default colpkg/apkg, copy); in the final phase the missing-media tag was localized per FTL (en `missing-media`); see `docs/audit/transfer.md` for export/import/media-check audit; generated files remain a regression baseline (not forcibly replacing runtime hand-written labels).
- **Stats**: the 7 bar colors in `card-counts.ts` are d3 scheme references (`schemeBlues[5][2]` etc.; only suspended `#FFDC41` and buried `grey` are literals), and 5 graph files contain hex literals (e.g. calendar `#333/#ddd`, TrueRetention `#64c476/#31a354`, etc.). Our `charts.tsx` was changed to CSS variables (0 hex literals); `src/features/stats/official.ts` (274 lines) notes the 1:1 port of `graph-helpers.ts / percentageRange.ts / buttons.ts / ease.ts / ...`, showing stats-ui reuses official algorithms. Generated files serve as color/tick comparison baselines.
- **Untouched constants**: deck options label mapping, preferences defaults, import options, browser column definitions/sort defaults, etc. — suggested priority: browser columns/sort (`browser.ui` + `core/ts/routes` already have data) > preferences defaults > deck options labels; scope not expanded this round, suggestions recorded.

---

## 3. Python reuse evaluation

### 3.1 Pyodide / Python-in-wasm running aqt pure logic: **not feasible** (with evidence)

- `core/qt/aqt` has **137 .py files / 33,874 lines**: 63 files directly depend on Qt (`PyQt6` / `aqt.qt` / `QWidget/QDialog/QApplication`, etc.); 3 directly import `PyQt6`, 3 involve `QtWebEngine`; among the 74 files with "no direct Qt import", except 5 minimal utilities/empty `__init__` (`_macos_helper.py`, `log.py`, `winpaths.py`, `forms/__init__.py`, `import_export/__init__.py`), all import `aqt` or `anki`: `aqt/__init__.py:60` is `from aqt.qt import *`, `aqt/qt/__init__.py` then `from .qt6 import *` (PyQt6); `forms/*.py`, `colors.py`, `gui_hooks.py`, `props.py` depend on the compiled extension `_aqt`.
- Official Linux 26.11 package (`.reference-anki/`, 909M extracted) measured: `app_packages/PyQt6` **504M**, `app_packages/anki` **30M** (includes native `_rsbridge` extension), `app_packages/aqt` 2.1M; `core/qt/pyproject.toml` hard-depends on `pyqt6>=6.2`, `pyqt6-webengine>=6.2`, `anki` (workspace native build). QtWebEngine needs Chromium/Qt graphics stack and separate processes; Pyodide has no PyQt6/QtWebEngine wasm wheels and cannot load `_aqt`/`_rsbridge` native extensions; `aqt` startup also needs a `QApplication` event loop and platform plugins.
- Even typical "seemingly pure logic" modules cannot be moved alone: `reviewer.py` depends on the `aqt` global `mw` + `anki` collection wrapper + Qt signals; `stats.py` depends on `aqt` and WebEngine; `profiles.py`/`sync.py` depend on `aqt` + `anki` native core. The business logic they wrap is actually already in the **Rust core** (`anki`/`rslib`), and this project already runs the same Rust core via `public/anki_core.wasm` (`src/runtime/ankiCore.ts` C ABI `anki_rpc(service, method, …)`).
- **Conclusion**: do not invest in the Pyodide route; the only low-cost reuse on the Python side is "**build-time static extraction**" (FTL, `.ui`, constants, defaults, menus/shortcuts/authors, etc.); runtime logic continues via TS + Rust core RPC. If Python vs Rust/TS behavior differences are found, first check whether the corresponding Rust RPC method exists (see §3.4) rather than porting aqt.

### 3.2 Build-time extraction: landed and extensible

- Landed: see §2 (FTL/zh strings → en-US overlay; forms main/browser → menus and shortcuts; exporting.ui/py → export options; _vars.scss/_color-palette.scss/buttons.scss → tokens; flags.py → flags; deckconfig/mod.rs → deck defaults; about.py → contributors; graphs → colors; reviewer.py → shortcuts).
- Extensible (low cost, clear benefit):
  1. Full parsing of `core/qt/aqt/forms/*.ui`: dialog default sizes/control copy/shortcuts (preferences, deck options, import, preview, changemodel, etc.); the script's `parse_ui` can already be reused for any `.ui`.
  2. Include `core/ts/routes/deck-options` FTL key ↔ option field mapping and `preferences` defaults (`preferences.py` / Svelte defaults) in `original-*.json`.
  3. CI checks for menus/shortcuts: use `original-menus.json` against `menus.tsx` / `hotkeys.ts` to produce a fixed diff (a comparison report was produced this time, not yet a blocking check).
  4. `core/ftl` plural/select structures can be extracted as a "needs plural handling" key list (current flat dictionary limitation, see §1.5).

### 3.3 core/ts (Svelte) status and reuse suggestions

- The snapshot's `core/ts` has no `package.json` / build config (pure source reference); `core/ts/routes` has 11 real pages with about **179 `.svelte`** files: editor 65, deck-options 33, graphs 31, image-occlusion 12, change-notetype 8, import-csv 8, import-page 8, card-info 7, import-anki-package 3, congrats 2, preferences 2; `core/ts/lib` has **69 `.svelte`** files (52 in `lib/components`) and 121 `.ts` files.
- Conclusion: **do not introduce Svelte components as runtime dependencies** (this project is React + Vite, with no Svelte toolchain/package manifest; mixing in Svelte requires a compiler and runtime, and 26.11-aligned interactions are already handled by React components). **Reuse their data, algorithms, and Sass/CSS**, porting whole blocks of logic when needed.
- Reuse that has occurred: `src/features/stats/official.ts` (274 lines, comments state a 1:1 port of graphs' tick/color/range algorithms); semantic values in `src/styles/tokens.css` from `_color-palette/_vars`; chart colors in `src/features/stats` switched to tokens; **`public/io-runtime.js` (32KB IIFE) ports the official `core/ts/routes/image-occlusion/` review runtime** (review.ts, canvas-scale.ts, shapes/{base,rectangle,ellipse,polygon,text,position,lib,from-cloze}.ts, tools/lib.ts constants); **MathJax 3.2.2 offline assets** (35 files, about 4.1MB, from the official 26.11 package) and `src/runtime/mathjax.ts` aligned to `core/ts/mathjax/index.ts` config.
- Uncovered features (possible roadmap, not this round's task):
  - `image-occlusion`: **review/preview runtime ported** (`public/io-runtime.js` + `src/runtime/imageOcclusion.ts`, see `docs/RUNTIME-GAPS.md` §3); but the **IO mask editor is not implemented** (official 12 svelte + 40 ts editor, fabric dependency, and 6 `ImageOcclusionService` RPCs are not wired; Add/Browse cannot create/edit masks), the largest remaining piece;
  - full import wizard for `import-page` / `import-csv` (current transfer only has 0/2 files hitting `import-page`, 2 files for import-csv; existing custom CsvImportSections);
  - `card-info`, `congrats`, `change-notetype` (mentioned in 3 / 7 / 7 src files respectively, partially implemented, need item-by-item comparison with official pages);
  - `editor`'s `image-occlusion`/advanced template editing can reference the TS logic in `core/ts/routes/editor`.

### 3.4 core/rslib (Rust core) service usage

- Based on `src/core/proto/services.generated.ts` (from `core/rpc-services.json`): **22 services / 236 methods** are compiled into wasm RPC; searching PascalCase method names in `src`, `scripts`, `tests`, `e2e`, `server` (excluding generated files), **121/236 methods are referenced**. Name search is heuristic: it may miss dynamic concatenation and may overestimate due to string coincidences; used for prioritization, not as an API-availability conclusion (all 22 services are available in wasm).
- **7 services with 0 references**: `AnkidroidService` (13 legacy/debug RPCs, AnkiDroid-only, ignorable), `AnkiHubService` (2, AnkiHub not integrated), `AnkiwebService` (2, addon info/update checks unwired, possibly replaced by custom Web/`/CheckUpdatesDialog`), `LinksService` (1, help links), `GithubService` (2, release download/update), `I18nService` (3, `TranslateString/FormatTimespan/I18nResources`; this project's i18n is custom, but **localization of core error messages may already go through `preferredLangs`**, needs checking against `i18n-extract`/core error paths), `ImageOcclusionService` (6, still 0 references: IO mask editor unwired; review/preview runtime is implemented by `public/io-runtime.js` and does not depend on these RPCs).
- **High-value unwired methods in partially used services** (full list in script output or alongside `docs/audit/reuse-constants-report.json`; highlights here):
  - `SchedulerService` 25/39: unused `ComputeFsrsParamsFromItems`, `FsrsBenchmark`, `GetSchedulingStates`, `EvaluateParams`, `ComputeMemoryState`, `ExtendLimits`, `SortDeck`, `UpgradeScheduler`, `GetOptimalRetentionParameters`, `FuzzDelta`, `UpdateStats`, `StateIsLeech`, `ExportDataset`, `StudiedTodayMessage` — for FSRS simulation/parameter optimization/extended-limit features aligned with official, prefer wiring these RPCs rather than recomputing in TS.
  - `SearchService` 3/9: `AllBrowserColumns`, `BrowserRowForId`, `SetActiveBrowserColumns`, `BuildSearchString`, etc. unused — browser column definitions/row rendering are currently custom; core can provide the official column set (together with `original-menus.json`'s browser menu, useful for browse alignment checks).
  - `CardRenderingService` 7/16: `StripHtml`, `AllTtsVoices`, `WriteTtsStream`, `ExtractAvTags`, `ExtractLatex`, `StripAvTags`, `EncodeIriPaths/DecodeIriPaths`, etc. unused — can be wired if TTS/LaTeX/AV rendering logic needs full alignment.
  - `MediaService` 5/10: `AddMediaFromUrl/AddMediaFromPath/ExtractMediaFiles/ExtractStaticMediaFiles/GetAbsoluteMediaPath` unused — media adding/checking/export media extraction can use core directly, reducing duplicate TS implementations.
  - Unused items in `NotetypesService` 12/19, `NotesService` 8/14, `CardsService` 4/5, `CollectionService` 7/14, `ConfigService` 3/11, `DecksService` 15/24, `DeckConfigService` 4/10, `ImportExportService` 9/11, `StatsService` 4/5, `TagsService` 7/11 are mostly legacy (`*Legacy`) or batch/maintenance operations (`AddNotes`, `UpdateCards`, `RemoveDeckConfig`, `ReparentDecks`, `RemoveConfig`, `FindAndReplaceTag`, `GetReviewLogs`, `ImportJsonFile/String`, `GetRetentionWorkload`, etc.); `SyncService` 8/9 — only `SetCustomCertificate` unused.
- Suggestion: **do not rewrite algorithms core already has**. Before starting a new feature, check this list to pick RPCs; the RPC usage stats in `scripts/gen-original-constants.py` (optionally add a `scripts/rpc-usage.mjs`) can serve as a routine health check.
- **Final-phase changes (note)**: the table is a coarse-grained stat from the 19:2x code snapshot; after later changes (plugins/new windows/new sync flow/MathJax/IO/answer keys/auto update), the RPC set is still 22 services/236 methods (no new services added to wasm), with new calls concentrated in existing services (collection/decks/scheduling/sync/config, etc.); `ImageOcclusionService`, `I18nService`, etc. still have 0 references; MathJax and IO runtimes are pure frontend ports and add no RPCs. For the latest per-method list, rerun the stat logic in the script.

---

## 4. Verification record

| Check | Command | Result |
|---|---|---|
| TypeScript / build | `pnpm typecheck`, `pnpm build` | ✅ Passed (`tsc -p tsconfig.app.json --noEmit`; build = `--ensure` overlay + `copy-public-docs` + `tsc` + `vite build`; re-verified 20:5x final phase) |
| Extraction/coverage | `node scripts/i18n-extract.mjs` | 🟡 **1830/1830** (final phase); 9 areas 0 missing; `enMerged` includes overlay |
| Reuse consistency | `node scripts/gen-i18n-reuse.mjs --check` | ✅ `map=203 overlay=203 shardKeys=1308 prunable=0 missedReusable=0`, no duplicate/conflicting keys (final phase) |
| FTL generator | `node scripts/i18n-ftl.mjs --quiet` | ✅ Identical sha256 to the 71 files before refactoring; 70 files / zh keys 1616 / English rows 1615 / skipped 1 / incompatible 0 |
| Constant generator | `python3 scripts/gen-original-constants.py` | ✅ Idempotent, produces 7 `src/generated/original-*.json` + `docs/audit/reuse-constants-report.json` |
| i18n/theme E2E | `node scripts/i18n-verify.mjs` | ✅ **40/40 passed** (final phase `?windows=inapp` in-page mode, output `/tmp/i18n-verify-final2.out`; see §4.1) |
| Update-check E2E | `node scripts/i18n-updates-verify.mjs` | ✅ **11/11 passed** (output `/tmp/i18n-updates-final.out`; zh-CN title assertion changed to also match the dialog `aria-label`) |
| Unit tests | `pnpm test:core` / `pnpm test:relay` / sync controller / plugins | ✅ core **61/61**, relay **26/26**, sync controller **66/66**, plugins **15/15** (final-phase rerun) |
| End-to-end e2e | `pnpm test:e2e` | See [docs/QA-REPORT.md](../../docs/QA-REPORT.md) for the two final e2e runs this round (maintained by QA) |

### 4.1 `i18n-verify` notes

- Starting point this round: 24/25 passing; the only failure was `locator.click ... getByTestId("menubar-tools")` (menu click timed out after opening deckOptions). Root cause is **not i18n**: during this period web-shell changed add/browse/stats/deck-options to real URL route pages (`src/app/App.tsx` `.screen-layer` / `data-testid="window-<kind>"` / `data-testid="screen-back"`), and the old `closeChildWindow()` only looked for `.ui-window__close`, finding no close button on route screens, so the deckOptions page was not exited and menubar was not in the DOM. `closeChildWindow()` was changed to support both models (use the close button if `.ui-window__close` exists, otherwise click `screen-back` and wait for `main-window` visible); window title prefers `aria-label`.
- Second failure `en-US fresh: all menus translated, no CJK — menubar-edit: missing=["Redo"]`: 26.11 fresh profile's Edit menu only has disabled `Undo`; `Redo` appears only when undo history is non-empty; `menuExpect["menubar-edit"]` was changed to `["Undo"]` (consistent with `menus.tsx`'s current 26.11-aligned behavior).
- 19:33 rerun: **40/40 passed**, `VERIFY_EXIT=0` (output `/tmp/i18n-verify2.out`); this run used its own `/tmp/i18n-verify-dist` build + port 4311 preview, closed afterwards; did not touch others' preview processes.
- **Final-phase (docs-final) adaptation**: the full-viewport + multi-window phase changed Add/Browse/Stats/Deck Options to **default new browser windows** (`window.open`), so route screens like `window-deckOptions` no longer appear in the same page, causing `i18n-verify` to time out again (24/25). The script's `newPage()` now injects `localStorage["ankiweb-ng.windows"] = "inapp"` per test context to force in-page mode (the officially supported equivalent of `?windows=inapp`), with all other assertions unchanged; rerun **40/40**. Also `scripts/i18n-updates-verify.mjs`'s zh-CN real case previously found the title "Check for Updates" in the dialog `innerText`, but after removing the Windows title bar `Dialog`'s title is only an `aria-label` (no visible title text); the assertion now matches both `innerText` and `aria-label`, rerun **11/11**.

### 4.2 Final-phase verification results (20:5x)

- `node scripts/i18n-verify.mjs`: `=== i18n/theme verification: 40/40 passed ===`, `VERIFY_EXIT=0` (`/tmp/i18n-verify-final2.out`).
- `node scripts/i18n-updates-verify.mjs`: `=== check-updates verification: 11/11 passed ===` (`/tmp/i18n-updates-final.out`; includes real GitHub, version comparison, rate-limit/failure/mock).
- Key passing items: zh-CN default/theme/language switch; en-US (same collection + fresh) menus/toolbar/no Chinese leftovers/plural select/English error messages; in-page route screens (Deck Options, Add, Browse, Stats) title and return to main window; ja/zh-TW/ar (RTL) FTL and fallback; mock mode; preference language/theme persistence; `runtime.ts` double-brace fix (`{{Front}}/{{Back}}`) and `Shortcut: D`/`Shortcut key: D` assertions all pass.
- Note: `preferences-dialog`'s `cjk=11` comes from native names in the language dropdown (`简体中文`, etc.) and is expected; Deck Options/Add/Browse/Stats have 0 CJK (titles `Default Options`/`Add`/`Browse`/`Stats`; en-US Browse/Stats labels are all English: `Edit | View | Notes | Cards | Go | Help`, `deck | collection | last 12 months | all history`).
- Known limitation: the `en-US real dictionary` assertion still accepts `1 cards` / `1 notes` (FTL flat dictionary has no plural selection), see §1.5.
- Final-phase `i18n-extract`: 1830/1830 (9 areas 0 missing); `i18n:reuse:check` OK (map 203 / overlay 203 / shards 1308 / 0 duplicates / 0 conflicts).
- The 19:33 rerun output recorded in this report phase is in `/tmp/i18n-verify2.out`; the final phase uses `/tmp/i18n-verify-final2.out` (own `/tmp/i18n-verify-dist` build + 4311 preview, closed afterwards, no lingering processes).

---

## 5. Change list (added/modified this round)

**Added**
- `scripts/i18n-ftl-lib.mjs` (FTL parse/normalize library extracted from i18n-ftl.mjs)
- `scripts/gen-i18n-reuse.mjs`, `scripts/i18n-reuse-map.json` (203 mappings), `src/i18n/generated/en-US-reuse.json` (203 entries)
- `scripts/gen-original-constants.py`, `src/generated/original-{menus,tokens,flags,deck-config,about,stats,export}.json`
- `docs/audit/reuse.md`, `docs/audit/reuse-i18n-report.json`, `docs/audit/reuse-constants-report.json`
- `docs/audit/i18n-shards-backup/2026-12-18T11-{14-49-800Z,22-27-320Z,26-42-245Z}/` (pre-prune shard backups; later passes back up to the same directory)

**Modified**
- `scripts/i18n-ftl.mjs` (now uses the lib; output unchanged)
- `scripts/i18n-extract.mjs` (enMerged includes overlay)
- `src/i18n/index.ts` (en-US and fallback load overlay; order FTL → overlay → shards)
- `src/i18n/runtime.ts` (placeholder regex excludes `{{...}}`, fixing stripped card-template braces)
- `src/i18n/dict/en-US/*.json` (pruned 203 reusable keys + removed 14 duplicate/conflicting copies; final phase 1308 keys including concurrent additions)
- `scripts/i18n-verify.mjs` (26.11 Edit menu expectation; route screen close/title compatibility; final phase `?windows=inapp` in-page mode)
- `scripts/i18n-updates-verify.mjs` (final phase: zh-CN title assertion compatible with `aria-label` when no visible title bar)
- `package.json` (`build` prepends `--ensure`; added `i18n:reuse`, `i18n:reuse:check`, `constants:gen`)

**Wiring completed by lead/other agents in later phases (after this report phase)**:
- web-shell: `src/styles/tokens.css` aligned 91/91 + 9 `color.scale` conversions + official tokens added (including `--flag-1..7`), `--win-*` deleted; `Tools` ellipsis changed to U+2026; recorded in `docs/audit/shell.md` §12.
- study-ui: `FlagGlyph` reads `var(--flag-<n>)`; answer keys/spacebar rating wired into reviewer.
- options-ui/transfer-ui: About version/contributors from `about.py`; transfer missing-media tag per FTL (en `missing-media`).
- i18n: `scripts/gen-i18n-reuse.mjs` adds `BLOCKED_KEYS` (牌组/全部/集合/笔记); `src/i18n/runtime.ts` adds `__tEn` exported in `src/i18n/index.ts` (contextual English such as toolbar Decks / deck table Deck / stats deck); overlay learned up to 203 entries.
- This report phase did not modify feature components/styles (only generated comparisons and suggestions); the above further wiring was done by each owner and recorded in the corresponding docs.

---

## 6. Risks and unfinished items

1. Concurrent agents were still changing `src/i18n/dict/en-US/*.json` and source; `--check` may briefly fail due to new reusable keys; one run of `pnpm i18n:reuse` (or `--prune`) converges it. Final-phase `--check` OK (map=203 / overlay=203 / shardKeys=1308 / 0 duplicates / 0 conflicts); `i18n-extract` 1830/1830 fully translated.
2. In the final phase, `i18n-verify` relies on `?windows=inapp` (the script's `newPage()` injects `localStorage["ankiweb-ng.windows"]="inapp"`) to avoid new browser windows; `i18n-updates-verify`'s title assertion is compatible with `Dialog`'s `aria-label`. If the window model/dialog implementation changes again, these two scripts need matching updates (`closeChildWindow` / `windowTitle` / `aria-label`).
3. Resolved (final phase): 15 `tokens.css` diffs and official token completion (91/91, 9 conversions, light/dark 21 each + `--shadow-focus`); flags read `--flag-*` (including dark); Tools' two ellipses changed to U+2026; transfer missing-media tag localized per FTL; About contributors/version per `about.py`; `BLOCKED_KEYS` + `__tEn` short-word protection. Remaining suggestions: 64 `suggestions.normZh` and 1038 `suggestions.contain` are manual reference only; 11 `exactZhDiffering` stay hand-written.
4. `i18n-verify`'s `en-US real dictionary` still expects `1 cards` / `1 notes` (FTL-generated plural forms), a known flat-dictionary limitation; truly fixing singular/plural needs runtime plural-rule support, with separate cost estimate.
5. `src/generated/*` is still not directly `import`ed by runtime: `tokens.css`/`FlagGlyph` stay consistent with generated data via `--flag-*`/`--*` tokens (file comments reference `src/generated/original-*.json`), `aboutData.ts` is verified against `about.py` by script, and `reuse-constants-report.json` serves as regression baseline; if direct import is wanted later, `src/generated` can be added to `tsconfig.app.json`'s `include` (`resolveJsonModule` is already on, and TS follows imports anyway).
6. `scripts/copy-public-docs.mjs` copies `docs/PLUGINS.md` and `docs/audit/reuse.md` to `public/docs/`; after editing these two docs, rebuild (`pnpm build`) or redeploy the online docs copy.
7. Python/core: this report modified no `core/` files; processes inside `.reference-anki` were stopped in turn 1 and not started since. `docs/QA-REPORT.md` is maintained by QA; the final two e2e run numbers are per that file.
