#!/usr/bin/env python3
"""Extract original Anki constants from core/ into src/generated/ and compare them
with our hand-maintained constants.

Sources (all read-only):
  core/qt/aqt/forms/main.ui, browser.ui, exporting.ui
  core/qt/aqt/main.py, flags.py, about.py, import_export/exporting.py, reviewer.py
  core/ts/lib/sass/_color-palette.scss, _vars.scss, buttons.scss
  core/ts/routes/graphs/*.ts, *.svelte
  core/ftl/... (English + zh-CN)
  docs/reference/zh-CN-strings-26.11.json
Outputs:
  src/generated/original-menus.json
  src/generated/original-tokens.json
  src/generated/original-flags.json
  src/generated/original-deck-config.json
  src/generated/original-about.json
  src/generated/original-stats.json
  src/generated/original-export.json
  docs/audit/reuse-constants-report.json

Usage: python3 scripts/gen-original-constants.py [--quiet]
"""
from __future__ import annotations
import ast, json, re, sys
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "core"
OUT = ROOT / "src" / "generated"
AUDIT = ROOT / "docs" / "audit"
QUIET = "--quiet" in sys.argv
OUT.mkdir(parents=True, exist_ok=True)
AUDIT.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------- FTL -------
MSG_RE = re.compile(r"^(-?[A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$")

def parse_ftl(text: str) -> dict[str, str]:
    lines = text.replace("\r\n", "\n").split("\n")
    out: dict[str, str] = {}
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith("#"):
            i += 1
            continue
        m = MSG_RE.match(line)
        if not m:
            i += 1
            continue
        key, first = m.group(1), m.group(2).rstrip()
        cont: list[str] = []
        i += 1
        while i < len(lines) and (lines[i].startswith((" ", "\t")) or not lines[i].strip()):
            if not lines[i].strip():
                j = i
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if j < len(lines) and lines[j].startswith((" ", "\t")):
                    cont.append("")
                    i += 1
                    continue
                break
            cont.append(lines[i])
            i += 1
        if first and not cont:
            val = first
        else:
            parts = [first] + [c[4:] if c.startswith("    ") else c.lstrip("\t") for c in cont]
            while parts and parts[0].strip() == "":
                parts.pop(0)
            while parts and parts[-1].strip() == "":
                parts.pop()
            val = "\n".join(parts)
        out[key] = val.strip("\n")
    return out

def load_ftl_dirs(dirs: list[Path]) -> dict[str, str]:
    out: dict[str, str] = {}
    for d in dirs:
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.ftl")):
            out.update(parse_ftl(f.read_text(encoding="utf-8")))
    return out

EN_FTL = load_ftl_dirs([CORE / "ftl" / "core", CORE / "ftl" / "qt"])
ZH_FTL = load_ftl_dirs([
    CORE / "ftl" / "core-repo" / "core" / "zh-CN",
    CORE / "ftl" / "qt-repo" / "desktop" / "zh-CN",
])
ZH_JSON = json.loads((ROOT / "docs" / "reference" / "zh-CN-strings-26.11.json").read_text(encoding="utf-8"))
ZH_OVERRIDES = {"qt-accel-about-mac": "关于 Anki"}

def zh_of(key: str) -> str:
    if key in ZH_OVERRIDES:
        return ZH_OVERRIDES[key]
    return ZH_JSON.get(key) or ZH_FTL.get(key) or ""

def en_of(key: str) -> str:
    return EN_FTL.get(key, "")

ACCEL_RE = re.compile(r"[（(]&([A-Za-z])[）)]")

def display_zh(raw: str) -> tuple[str, str | None]:
    m = ACCEL_RE.search(raw)
    return (ACCEL_RE.sub("", raw).strip() if m else raw.strip(), m.group(1) if m else None)

def display_en(raw: str) -> tuple[str, str | None]:
    m = re.search(r"&([A-Za-z])", raw)
    accel = m.group(1) if m else None
    return (re.sub(r"&([A-Za-z])", r"\1", raw).strip() if m else raw.strip(), accel)

# ---------------------------------------------------------------- UI XML ----
def parse_ui(path: Path):
    root = ET.parse(path).getroot()
    actions: dict[str, dict] = {}
    for a in root.iter("action"):
        props = {p.get("name"): (p.find("string").text if p.find("string") is not None else None) for p in a.findall("property")}
        actions[a.get("name")] = {
            "textKey": props.get("text"),
            "shortcut": props.get("shortcut"),
            "checkable": "checkable" in props,
            "enabled": props.get("enabled"),
            "statusTipKey": props.get("statusTip"),
        }
    def menu_widget(w):
        props = {p.get("name"): (p.find("string").text if p.find("string") is not None else None) for p in w.findall("property")}
        items = []
        for ch in list(w):
            if ch.tag == "addaction":
                name = ch.get("name")
                if name == "separator":
                    items.append({"type": "separator"})
                elif name in actions:
                    a = actions[name]
                    tk = a["textKey"] or ""
                    fk = tk.replace("_", "-") if tk else ""
                    zraw, zacc = display_zh(zh_of(fk))
                    eraw, eacc = display_en(en_of(fk))
                    items.append({
                        "type": "action", "action": name, "ftlKey": fk,
                        "textZh": zraw, "accelZh": zacc, "textZhRaw": zh_of(fk),
                        "textEn": eraw, "accelEn": eacc, "textEnRaw": en_of(fk),
                        "shortcut": a["shortcut"], "checkable": a["checkable"],
                    })
                else:
                    items.append({"type": "unknown", "name": name})
            elif ch.tag == "widget" and ch.get("class") == "QMenu":
                items.append({"type": "submenu", **menu_widget(ch)})
        return {"id": w.get("name"), "titleKey": props.get("title"), "items": items}
    menubar = None
    for w in root.iter("widget"):
        if w.get("class") == "QMenuBar":
            menus = [menu_widget(c) for c in w if c.tag == "widget" and c.get("class") == "QMenu"]
            menubar = {"id": w.get("name"), "menus": menus}
            break
    return menubar, actions

def apply_actions(menubar: dict | None, overrides: dict[str, dict] | None = None):
    if not menubar:
        return menubar
    for menu in menubar["menus"]:
        tk = menu["titleKey"] or ""
        fk = tk.replace("_", "-")
        zraw, zacc = display_zh(zh_of(fk))
        eraw, eacc = display_en(en_of(fk))
        menu.update({"ftlKey": fk, "titleZh": zraw, "accelZh": zacc, "titleZhRaw": zh_of(fk), "titleEn": eraw, "accelEn": eacc, "titleEnRaw": en_of(fk)})
        for it in menu["items"]:
            if it.get("type") == "submenu":
                apply_actions({"menus": [it]})
            if it.get("type") == "action" and overrides:
                ov = overrides.get(it["action"])
                if ov:
                    it.update(ov)
    return menubar

# ---------------------------------------------------------------- main.py ---
main_py = (CORE / "qt" / "aqt" / "main.py").read_text(encoding="utf-8")
connects = {}
for m in re.finditer(r"qconnect\(\s*m\.(action\w+)\.triggered,\s*(.+?)\)\s*\n", main_py):
    connects[m.group(1)] = " ".join(m.group(2).split())
global_shortcuts = []
gs = re.search(r"globalShortcuts\s*=\s*\[(.*?)\n\s*\]", main_py, re.S)
if gs:
    for line in gs.group(1).splitlines():
        m = re.match(r'\s*\("([^"]+)",\s*(.+)\),\s*$', line)
        if m:
            global_shortcuts.append({"keys": m.group(1), "handler": m.group(2).strip()})

MAIN_OVERRIDES = {
    "actionAbout": {"textZh": "关于 Anki", "textEn": "About Anki", "accelZh": None, "accelEn": None, "textZhRaw": "关于 Anki", "ftlKey": "qt-accel-about-mac"},
    "actionFullScreen": {"shortcut": "F11", "shortcutNote": "F11 on Windows/Linux; macOS uses the standard Full Screen shortcut (set in main.py setupMenus)"},
    "actionRedo": {"hiddenWhenUnavailable": True, "note": "26.11 hides Redo in the main Edit menu when there is nothing to redo"},
}
main_bar, main_actions = parse_ui(CORE / "qt" / "aqt" / "forms" / "main.ui")
apply_actions(main_bar, MAIN_OVERRIDES)
for menu in main_bar["menus"]:
    for it in menu["items"]:
        if it.get("type") == "action":
            it["handler"] = connects.get(it["action"])

browser_bar, browser_actions = parse_ui(CORE / "qt" / "aqt" / "forms" / "browser.ui")
apply_actions(browser_bar)
for menu in browser_bar["menus"]:
    for it in menu["items"]:
        if it.get("type") == "action":
            it["handler"] = connects.get(it["action"])

# reviewer shortcuts (regex over the list in reviewer.py)
reviewer_py = (CORE / "qt" / "aqt" / "reviewer.py").read_text(encoding="utf-8")
rev_block = reviewer_py.split("def _shortcutKeys(", 1)[1].split("def on_pause_audio(", 1)[0]
reviewer_shortcuts = []
for m in re.finditer(r'\("([^"]+)",\s*(self\.[\w.]+|self\.\w+)\)', rev_block):
    reviewer_shortcuts.append({"key": m.group(1), "handler": m.group(2)})
for m in re.finditer(r"\(Qt\.Key\.(\w+),\s*(self\.[\w.]+)\)", rev_block):
    reviewer_shortcuts.append({"key": "Qt.Key." + m.group(1), "handler": m.group(2)})
if "generate_default_answer_keys" in rev_block:
    reviewer_shortcuts.append({"key": "1/2/3/4 (configurable answer keys)", "handler": "self._answerCard(ease)"})

menus_doc = {
    "source": "core/qt/aqt/forms/main.ui + main.py + browser.ui + reviewer.py + FTL en/zh-CN",
    "note": "Generated from Anki 25.06 Qt sources with 26.11 zh-CN runtime strings; displayZh/displayEn strip mnemonic markers.",
    "main": {"menubar": main_bar, "globalShortcuts": global_shortcuts},
    "browser": {"menubar": browser_bar},
    "reviewerShortcuts": reviewer_shortcuts,
    "actionHandlers": connects,
}
(OUT / "original-menus.json").write_text(json.dumps(menus_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- tokens ----
def parse_palette(text: str) -> dict[str, dict[int, str]]:
    pal: dict[str, dict[int, str]] = {}
    cur = None
    for line in text.splitlines():
        m = re.match(r"^    ([a-z]+): \(", line)
        if m:
            cur = m.group(1); pal[cur] = {}; continue
        m = re.match(r"^        (\d+): (#[0-9a-fA-F]{3,8}),", line)
        if m and cur:
            pal[cur][int(m.group(1))] = m.group(2)
    return pal

palette = parse_palette((CORE / "ts" / "lib" / "sass" / "_color-palette.scss").read_text(encoding="utf-8"))
vars_scss = (CORE / "ts" / "lib" / "sass" / "_vars.scss").read_text(encoding="utf-8")

def resolve_value(raw: str) -> dict:
    raw = raw.strip().rstrip(",")
    out = {"raw": raw, "value": raw, "resolved": False}
    m = re.match(r"^palette\((\w+), (\d+)\)$", raw)
    if m:
        out["value"] = palette.get(m.group(1), {}).get(int(m.group(2)), raw); out["resolved"] = True; return out
    if raw in ("white", "black"):
        out["value"] = "#ffffff" if raw == "white" else "#000000"; out["resolved"] = True; return out
    if re.match(r"^#[0-9a-fA-F]{3,8}$", raw):
        out["value"] = raw.lower(); out["resolved"] = True; return out
    m = re.match(r"^color\.scale\((white|black|palette\([^)]*\)),\s*\$alpha: -(\d+)%\)$", raw)
    if m:
        base = resolve_value(m.group(1))["value"]
        if base.startswith("#") and len(base) == 7:
            r, g, b = int(base[1:3], 16), int(base[3:5], 16), int(base[5:7], 16)
            a = round(1 - int(m.group(2)) / 100, 2)
            out["value"] = f"rgba({r}, {g}, {b}, {a})"; out["resolved"] = True; return out
    return out

def parse_vars(text: str) -> dict:
    lines = text.splitlines()
    res: dict[str, dict[str, str]] = {"props": {}, "colors": {}}
    for section in ("props", "colors"):
        start = None
        for i, l in enumerate(lines):
            if re.match(r"^    " + section + r": \($", l):
                start = i + 1; break
        if start is None:
            continue
        stack: list[tuple[int, str]] = []
        for l in lines[start:]:
            if l.startswith("    ),"):
                break
            st = l.strip()
            if not st or st.startswith('"'):
                continue
            m = re.match(r"^(\s*)([a-z0-9_-]+): \(\s*$", l)
            if m:
                stack.append((len(m.group(1)), m.group(2))); continue
            m = re.match(r"^(\s*)(light|dark|default): (.+?),?\s*$", l)
            if m:
                ind = len(m.group(1))
                while stack and stack[-1][0] >= ind:
                    stack.pop()
                if not stack:
                    continue
                path = [k for _, k in stack]
                leaf = m.group(2)
                if leaf != "default" or len(stack) == 0:
                    path = path + [leaf]
                key = ".".join(p for p in path if p != "default")
                res[section][key] = m.group(3).strip()
                continue
            # pop stale entries when a closing paren appears
            ind = len(l) - len(l.lstrip())
            if st.startswith(")"):
                while stack and stack[-1][0] >= ind:
                    stack.pop()
    return res

parsed_vars = parse_vars(vars_scss)
tokens = {"props": {}, "colors": {}}
for k, raw in parsed_vars["props"].items():
    tokens["props"][k] = resolve_value(raw)
for k, raw in parsed_vars["colors"].items():
    tokens["colors"][k] = resolve_value(raw)

buttons_scss = (CORE / "ts" / "lib" / "sass" / "buttons.scss").read_text(encoding="utf-8")
component_metrics = {}
for name, pat in {
    "button.padding": r"button\s*\{[^}]*?padding:\s*([^;]+);",
    "button.margin": r"button\s*\{[^}]*?margin:\s*([^;]+);",
    "button.fontWeight": r"button\s*\{[^}]*?font-weight:\s*([^;]+);",
    "button.borderRadius": r"button\s*\{[^}]*?border-radius:\s*([^;]+);",
    "button.winFontSize": r"\.isWin\s*\{\s*button\s*\{\s*font-size:\s*([^;]+);",
    "button.macFontSize": r"\.isMac\s*\{\s*button\s*\{\s*font-size:\s*([^;]+);",
}.items():
    m = re.search(pat, buttons_scss, re.S)
    if m:
        component_metrics[name] = m.group(1).strip()

tokens_doc = {
    "source": "core/ts/lib/sass/_color-palette.scss + _vars.scss + buttons.scss",
    "props": tokens["props"],
    "colors": tokens["colors"],
    "componentMetrics": component_metrics,
}
(OUT / "original-tokens.json").write_text(json.dumps(tokens_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# compare tokens.css
def parse_css_vars(css: str) -> tuple[dict[str, str], dict[str, str]]:
    def block(selector_re: str) -> dict[str, str]:
        m = re.search(selector_re + r"\s*\{(.*?)\n\}", css, re.S)
        if not m:
            return {}
        return {k: v.strip() for k, v in re.findall(r"--([\w-]+):\s*([^;]+);", m.group(1))}
    light = block(r":root")
    dark = block(r':root\[data-theme="dark"\]')
    return light, dark

tokens_css = (ROOT / "src" / "styles" / "tokens.css").read_text(encoding="utf-8")
css_light, css_dark = parse_css_vars(tokens_css)
def norm_color(v: str) -> str:
    v = v.lower().strip()
    v = re.sub(r"\s+", " ", v)
    v = re.sub(r"rgba?\(([^)]*)\)", lambda m: "rgba(" + ",".join(x.strip() for x in m.group(1).split(",")) + ")", v)
    return v
token_diffs, token_matches, token_only_official, token_only_css = [], [], [], []
def compare_token(var_name: str, official: dict, css_val: str | None, theme: str):
    if css_val is None:
        token_only_official.append({"theme": theme, "var": "--" + var_name, "official": official["value"], "raw": official["raw"]}); return
    if norm_color(css_val) == norm_color(official["value"]):
        token_matches.append({"theme": theme, "var": "--" + var_name, "value": official["value"]}); return
    token_diffs.append({"theme": theme, "var": "--" + var_name, "official": official["value"], "officialRaw": official["raw"], "css": css_val})
colors_nested = {}
for key, val in tokens["colors"].items():
    if key.endswith(".light") or key.endswith(".dark"):
        base, theme = key.rsplit(".", 1)
        colors_nested.setdefault(base, {})[theme] = val
    else:
        colors_nested.setdefault(key, {})["value"] = val
tokens["nested"] = colors_nested
unresolved_tokens = []
for path, off in colors_nested.items():
    name = path.replace(".", "-")
    for theme in ("light", "dark"):
        if theme not in off:
            continue
        entry = off[theme]
        if not entry.get("resolved"):
            unresolved_tokens.append({"theme": theme, "var": "--" + name, "raw": entry["raw"]}); continue
        compare_token(name, entry, (css_light if theme == "light" else css_dark).get(name), theme)
official_var_names = {p.replace(".", "-") for p in colors_nested}
token_only_css = sorted(k for k in css_light if k not in official_var_names)

# ---------------------------------------------------------------- flags -----
flags_py = (CORE / "qt" / "aqt" / "flags.py").read_text(encoding="utf-8")
flags = []
for m in re.finditer(r'Flag\(\s*(\d+),\s*labels\["\d+"\] if "\d+" in labels else tr\.(actions_flag_\w+)\(\),\s*icon\.with_color\(colors\.FLAG_(\d+)\)', flags_py):
    idx = int(m.group(1)); key = m.group(2).replace("_", "-")
    col = colors_nested.get(f"flag.{idx}", {})
    cl = col.get("light", {}); cd = col.get("dark", {})
    flags.append({
        "index": idx, "labelKey": key, "labelZh": display_zh(zh_of(key))[0], "labelEn": display_en(en_of(key))[0],
        "colorLight": cl.get("value"), "colorDark": cd.get("value"), "colorLightRaw": cl.get("raw"), "colorDarkRaw": cd.get("raw"),
        "action": None, "searchFlag": None,
    })
for m in re.finditer(r'Flag\(\s*(\d+),.*?"(action\w+)"', flags_py, re.S):
    idx = int(m.group(1))
    for f in flags:
        if f["index"] == idx:
            f["action"] = m.group(2)
# official flags FTL + helper state (from flags.py):
flags_doc = {"source": "core/qt/aqt/flags.py + _vars.scss flag tokens + FTL actions-flag-*", "flags": flags,
             "note": "flags index 1-7 (red/orange/green/blue/pink/turquoise/purple); names can be overridden by collection config flagLabels"}
(OUT / "original-flags.json").write_text(json.dumps(flags_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# compare src flags
def read_src_flags():
    p = ROOT / "src" / "features" / "study" / "common.tsx"
    colors = {}
    if p.exists():
        txt = p.read_text(encoding="utf-8")
        seg = txt.split("export function FlagGlyph", 1)[1][:800]
        m = re.search(r"const colors = \[([^\]]*)\]", seg, re.S)
        if m:
            vals = re.findall(r'"(#[0-9a-fA-F]{3,8})"', m.group(1))
            for i, c in enumerate(vals):
                colors[i + 1] = c
    labels = []
    p2 = ROOT / "src" / "features" / "study" / "strings.ts"
    if p2.exists():
        m = re.search(r"flagLabels:\s*\[([^\]]*)\]", p2.read_text(encoding="utf-8"))
        if m:
            labels = re.findall(r'"([^"]+)"', m.group(1))
    return colors, labels
src_flag_colors, src_flag_labels = read_src_flags()
flags_compare = {
    "srcColors": src_flag_colors, "srcLabels": src_flag_labels,
    "officialLabelsZh": [f["labelZh"] for f in flags], "officialColorsLight": [f["colorLight"] for f in flags],
    "labelDiff": [{"index": i + 1, "official": f["labelZh"], "ours": src_flag_labels[i] if i < len(src_flag_labels) else None} for i, f in enumerate(flags) if i >= len(src_flag_labels) or src_flag_labels[i] != f["labelZh"]],
    "colorDiff": [{"index": i + 1, "official": f["colorLight"], "ours": src_flag_colors.get(i + 1)} for i, f in enumerate(flags) if (f["colorLight"] or "").lower() != (src_flag_colors.get(i + 1) or "").lower()],
}

# ---------------------------------------------------------------- deck config
rust_dc = (CORE / "rslib" / "src" / "deckconfig" / "mod.rs").read_text(encoding="utf-8")
block = re.search(r"const DEFAULT_DECK_CONFIG_INNER: DeckConfigInner = DeckConfigInner \{(.*?)\n\};", rust_dc, re.S).group(1)
def camel(snake: str) -> str:
    parts = snake.split("_")
    return parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:])
def rust_val(v: str):
    v = v.strip().rstrip(",")
    if v == "Vec::new()":
        return []
    if v == "String::new()":
        return ""
    if v.startswith("vec!["):
        inner = v[5:-1].strip()
        rep = re.match(r"^([0-9.]+)\s*;\s*(\d+)$", inner)
        if rep:
            val = float(rep.group(1)) if "." in rep.group(1) else int(rep.group(1))
            return [val] * int(rep.group(2))
        return [float(x) if "." in x else int(x) for x in inner.split(",") if x.strip()]
    if v in ("true", "false"):
        return v == "true"
    if v.startswith('"'):
        return v.strip('"')
    em = re.match(r"^(NewCardInsertOrder|NewCardGatherPriority|NewCardSortOrder|ReviewCardOrder|ReviewMix|LeechAction|QuestionAction|AnswerAction)::(\w+)(?: as \w+)?$", v)
    if em:
        prefix = re.sub(r"(?<!^)(?=[A-Z])", "_", em.group(1)).upper()
        variant = re.sub(r"(?<!^)(?=[A-Z])", "_", em.group(2)).upper()
        return prefix + "_" + variant
    try:
        return float(v) if "." in v else int(v)
    except ValueError:
        return v
defaults = {}
for line in block.splitlines():
    m = re.match(r"\s*([a-z0-9_]+):\s*(.+?),\s*$", line)
    if m:
        defaults[camel(m.group(1))] = rust_val(m.group(2))
# Default impl adds the default steps / easy days
imp = re.search(r"impl Default for DeckConfig \{(.*?)\n\}", rust_dc, re.S)
if imp:
    for m in re.finditer(r"(learn_steps|relearn_steps|easy_days_percentages):\s*(vec!\[[^\]]*\])", imp.group(1)):
        defaults[camel(m.group(1))] = rust_val(m.group(2))
# explicit enum numeric values are represented by their variant names here.

src_data = (ROOT / "src" / "features" / "options" / "data.ts").read_text(encoding="utf-8")
m = re.search(r"export const DEFAULT_DECK_CONFIG: DeckConfigInner = \{(.*?)\n\};", src_data, re.S)
src_defaults = {}
if m:
    for line in m.group(1).splitlines():
        mm = re.match(r"\s*([A-Za-z0-9_]+):\s*(.+?),\s*$", line)
        if mm:
            k, v = mm.group(1), mm.group(2).strip()
            if v.startswith("["):
                inner = v[1:-1].strip()
                src_defaults[k] = [float(x) if "." in x else int(x) for x in inner.split(",") if x.strip()]
            elif v in ("true", "false"):
                src_defaults[k] = v == "true"
            elif v.startswith('"'):
                src_defaults[k] = v.strip('"')
            elif re.match(r"^-?\d+(\.\d+)?$", v):
                src_defaults[k] = float(v) if "." in v else int(v)
            else:
                src_defaults[k] = v
# src enum fields: compare only numeric/array/bool fields present in official defaults
src_defaults_norm = {k.replace("_", ""): v for k, v in src_defaults.items()}
dc_compare = []
for k, v in defaults.items():
    if k not in src_defaults_norm:
        dc_compare.append({"field": k, "official": v, "ours": None, "status": "missing-in-src"})
    else:
        ov = src_defaults_norm[k]
        same = (ov == v) or (isinstance(ov, (int, float)) and isinstance(v, (int, float)) and float(ov) == float(v))
        if not same:
            dc_compare.append({"field": k, "official": v, "ours": ov, "status": "different"})
deck_config_doc = {
    "source": "core/rslib/src/deckconfig/mod.rs DEFAULT_DECK_CONFIG_INNER + impl Default for DeckConfig",
    "defaults": defaults,
    "note": "Steps are minutes; enum defaults are variant names (e.g. NewCardInsertOrder::Due, ReviewMix::MixWithReviews) and need mapping to your numeric enum values.",
    "ours": {"source": "src/features/options/data.ts DEFAULT_DECK_CONFIG", "defaults": src_defaults},
    "comparison": dc_compare,
}
(OUT / "original-deck-config.json").write_text(json.dumps(deck_config_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- about -----
about_src = (CORE / "qt" / "aqt" / "about.py").read_text(encoding="utf-8")
tree = ast.parse(about_src)
authors: list[str] = []
for node in ast.walk(tree):
    if isinstance(node, (ast.Tuple, ast.List)) and len(node.elts) > 10 and all(isinstance(e, ast.Constant) and isinstance(e.value, str) for e in node.elts):
        authors = [e.value for e in node.elts]
        break
about_data = (ROOT / "src" / "features" / "options" / "aboutData.ts").read_text(encoding="utf-8")
ours_authors = re.findall(r'"((?:[^"\\]|\\.)*)"', about_data.split("ABOUT_AUTHORS", 1)[1].split("= [", 1)[1].split("];", 1)[0])
ours_authors = [json.loads('"' + a + '"') for a in ours_authors]
about_doc = {
    "source": "core/qt/aqt/about.py",
    "version": (CORE / ".version").read_text(encoding="utf-8").strip() if (CORE / ".version").exists() else None,
    "authors": authors,
    "authorCount": len(authors),
    "ours": {"source": "src/features/options/aboutData.ts", "count": len(ours_authors)},
    "comparison": {
        "sameOrder": authors == ours_authors,
        "missingInOurs": [a for a in authors if a not in ours_authors],
        "extraInOurs": [a for a in ours_authors if a not in authors],
        "firstDiff": next(({"index": i, "official": authors[i], "ours": ours_authors[i]} for i in range(min(len(authors), len(ours_authors))) if authors[i] != ours_authors[i]), None),
    },
    "ftlKeys": {
        "lede": {"zh": zh_of("about-anki-is-a-friendly-intelligent-spaced"), "en": en_of("about-anki-is-a-friendly-intelligent-spaced")},
        "license": {"zh": zh_of("about-anki-is-licensed-under-the-agpl3"), "en": en_of("about-anki-is-licensed-under-the-agpl3")},
        "version": {"zh": zh_of("about-version"), "en": en_of("about-version")},
        "writtenBy": {"zh": zh_of("about-written-by-damien-elmes-with-patches"), "en": en_of("about-written-by-damien-elmes-with-patches")},
        "andOthers": {"zh": zh_of("about-and-others"), "en": en_of("about-and-others")},
        "thanks": {"zh": zh_of("about-a-big-thanks-to-all-the"), "en": en_of("about-a-big-thanks-to-all-the")},
        "copyright": {"zh": zh_of("about-copyright"), "en": en_of("about-copyright")},
    },
}
(OUT / "original-about.json").write_text(json.dumps(about_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- stats -----
graphs = CORE / "ts" / "routes" / "graphs"
cc = (graphs / "card-counts.ts").read_text(encoding="utf-8")
m = re.search(r"const barColours = \[(.*?)\];", cc, re.S)
bar_colours_raw = m.group(1) if m else ""
stats_colors = {
    "cardCounts.barColours": [x.strip() for x in bar_colours_raw.split("\n") if x.strip() and not x.strip().startswith("//") and not x.strip().startswith("/*") and not x.strip().startswith("*")],
    "graphFiles": {},
}
for f in sorted(graphs.glob("*")):
    if f.suffix in (".ts", ".svelte", ".scss", ".css"):
        txt = f.read_text(encoding="utf-8", errors="ignore")
        cols = sorted(set(re.findall(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b", txt)))
        if cols:
            stats_colors["graphFiles"][f.name] = cols
src_stats = (ROOT / "src" / "features" / "stats" / "charts.tsx").read_text(encoding="utf-8")
src_stats_cols = sorted(set(re.findall(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b", src_stats)))
stats_official_ts = (ROOT / "src" / "features" / "stats" / "official.ts")
stats_doc = {
    "source": "core/ts/routes/graphs/card-counts.ts + graph files",
    "colors": stats_colors,
    "ours": {"source": "src/features/stats/charts.tsx", "hexColors": src_stats_cols, "hasOfficialTs": stats_official_ts.exists()},
    "note": "d3 scheme colors (schemeBlues[5][2] etc.) are not hex literals; resolve via d3-scale-chromatic if exact values are needed.",
}
(OUT / "original-stats.json").write_text(json.dumps(stats_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- export ----
exp_py = (CORE / "qt" / "aqt" / "import_export" / "exporting.py").read_text(encoding="utf-8")
exporter_classes = re.findall(r"^class (\w+Exporter)\(Exporter\):", exp_py, re.M)
exporter_flags = {}
for cls in exporter_classes:
    m = re.search(r"class " + cls + r"\(Exporter\):(.*?)(?=\nclass |\n@|\Z)", exp_py, re.S)
    flags_on = []
    if m:
        for fm in re.finditer(r"^\s+show_include_(\w+) = True", m.group(1), re.M):
            flags_on.append(fm.group(1))
        for fm in re.finditer(r"^\s+show_include_(\w+) = False", m.group(1), re.M):
            pass
    exporter_flags[cls] = flags_on
export_ui_actions, export_ui_actions_map = parse_ui(CORE / "qt" / "aqt" / "forms" / "exporting.ui")
exp_ui_root = ET.parse(CORE / "qt" / "aqt" / "forms" / "exporting.ui").getroot()
export_ui_controls = []
for w in exp_ui_root.iter("widget"):
    cls = w.get("class")
    if cls in ("QCheckBox", "QComboBox", "QLabel", "QPushButton"):
        props = {p.get("name"): (p.find("string").text if p.find("string") is not None else None) for p in w.findall("property")}
        tk = props.get("text")
        fk = tk.replace("_", "-") if tk else ""
        export_ui_controls.append({"class": cls, "name": w.get("name"), "textKey": tk, "textZh": display_zh(zh_of(fk))[0] if fk else "", "textEn": display_en(en_of(fk))[0] if fk else "", "checked": props.get("checked")})
exp_doc = {
    "source": "core/qt/aqt/import_export/exporting.py + forms/exporting.ui + FTL",
    "exporterOrder": exporter_classes,
    "exporterFlags": exporter_flags,
    "defaults": {"includeHTML": True, "fileMenuDefaultFormat": "ColpkgExporter (index 1)", "deckMenuDefaultFormat": "ApkgExporter (index 0)"},
    "uiControls": export_ui_controls,
    "ftl": {
        "exportFormat": {"zh": zh_of("exporting-export-format"), "en": en_of("exporting-export-format")},
        "include": {"zh": zh_of("exporting-include"), "en": en_of("exporting-include")},
        "formats": {k: {"zh": zh_of(k), "en": en_of(k)} for k in ["exporting-anki-deck-package", "exporting-anki-collection-package", "exporting-notes-in-plain-text", "exporting-cards-in-plain-text", "exporting-anki-20-deck"]},
        "options": {k: {"zh": zh_of(k), "en": en_of(k)} for k in ["exporting-include-media", "exporting-support-older-anki-versions", "exporting-include-scheduling-information", "exporting-include-deck-configs", "exporting-include-html-and-media-references", "exporting-include-tags", "exporting-include-deck", "exporting-include-notetype", "exporting-include-guid"]},
    },
}
(OUT / "original-export.json").write_text(json.dumps(exp_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# ---------------------------------------------------------------- compare menus
zhcn_ts = (ROOT / "src" / "locales" / "zh-CN.ts").read_text(encoding="utf-8")
menu_items_src = {}
for m in re.finditer(r"(\w+):\s*\{\s*label:\s*\"([^\"]+)\",\s*accel:\s*\"([A-Za-z])\"\s*\}", zhcn_ts):
    menu_items_src[m.group(1)] = {"label": m.group(2), "accel": m.group(3)}
for m in re.finditer(r"(\w+):\s*\{\s*label:\s*\"([^\"]+)\"\s*\}", zhcn_ts):
    menu_items_src.setdefault(m.group(1), {"label": m.group(2), "accel": None})
menus_tsx = (ROOT / "src" / "app" / "menus.tsx").read_text(encoding="utf-8")
src_menus = {}
for block_name, menu_id in [("fileItems", "file"), ("editItems", "edit"), ("viewItems", "view"), ("toolsItems", "tools"), ("helpItems", "help")]:
    m = re.search(r"const " + block_name + r": MenuEntry\[\] = \[(.*?)\n    \];", menus_tsx, re.S)
    items = []
    if m:
        for line in m.group(1).splitlines():
            if "label:" not in line:
                continue
            lm = re.search(r"label:\s*m\.(\w+)\.label", line)
            sm = re.search(r'shortcut:\s*"([^"]+)"', line)
            tim = re.search(r'testId:\s*"([^"]+)"', line)
            key = lm.group(1) if lm else None
            lab = menu_items_src.get(key, {}).get("label", "")
            items.append({"key": key, "label": lab, "accel": menu_items_src.get(key, {}).get("accel"), "shortcut": sm.group(1) if sm else None, "testId": tim.group(1) if tim else None})
    src_menus[menu_id] = items

menu_ids = {"menuCol": "file", "menuEdit": "edit", "menuqt_accel_view": "view", "menuTools": "tools", "menuHelp": "help"}
menu_compare = {}
undo_label = re.search(r'undoLabel: "([^"]+)"', menus_tsx).group(1)
redo_label = re.search(r'redoLabel: "([^"]+)"', menus_tsx).group(1)
for menu in main_bar["menus"]:
    mid = menu_ids.get(menu["id"], menu["id"])
    official_items = []
    for it in menu["items"]:
        if it.get("type") != "action":
            continue
        official_items.append({"action": it["action"], "label": it["textZh"], "accel": it["accelZh"], "shortcut": it["shortcut"], "en": it["textEn"]})
    ours = src_menus.get(mid, [])
    if mid == "edit":
        ours = [{"key": "undo", "label": undo_label, "shortcut": "Ctrl+Z"}, {"key": "redo", "label": redo_label, "shortcut": "Ctrl+Shift+Z"}]
        menu_compare[mid] = {
            "titleZh": menu["titleZh"], "titleEn": menu["titleEn"],
            "official": official_items, "ours": ours, "labelsEqual": False,
            "note": "25.06 main.ui has 撤销(&U)/重做(&R); Anki 26.11 sets dynamic labels at runtime (undo-undo=撤销, undo-redo=恢复; Redo hidden when there is nothing to redo). ours = dynamic 26.11 wording, intentional",
            "missingInOurs": [], "extraInOurs": [], "shortcutDiffs": [],
        }
        continue
    o_labels = [x["label"] for x in official_items]
    s_labels = [x["label"] for x in ours]
    sc_diffs = []
    for a, b in zip(official_items, ours):
        if a["shortcut"] != (b["shortcut"] or None):
            sc_diffs.append({"label": a["label"], "official": a["shortcut"], "ours": b["shortcut"]})
    menu_compare[mid] = {
        "titleZh": menu["titleZh"], "titleEn": menu["titleEn"],
        "official": official_items, "ours": ours,
        "labelsEqual": o_labels == s_labels,
        "missingInOurs": [x for x in o_labels if x not in s_labels],
        "extraInOurs": [x for x in s_labels if x not in o_labels],
        "shortcutDiffs": sc_diffs,
        "labelDiffs": [{"official": a["label"], "ours": b["label"], "onlyEllipsis": a["label"].replace("…", "...") == b["label"].replace("…", "...")} for a, b in zip(official_items, ours) if a["label"] != b["label"]],
    }
hotkeys_ts = (ROOT / "src" / "app" / "hotkeys.ts").read_text(encoding="utf-8")
toolbar_tsx = ROOT / "src" / "shell" / "AppToolbar.tsx"
menus_report = {
    "source": "src/generated/original-menus.json",
    "menus": menu_compare,
    "globalShortcutsOfficial": global_shortcuts,
    "hotkeysFile": "src/app/hotkeys.ts",
    "hotkeysMentions": {s["keys"]: ("key" if re.search(r'"' + re.escape(s["keys"].lower()) + r'"', hotkeys_ts, re.I) else "manual-check") for s in global_shortcuts},
    "browserMenusNote": "browser.ui menu structure is in original-menus.json (not centralised in our src; compare with src/features/browse/*)",
    "reviewerShortcutsOfficialCount": len(reviewer_shortcuts),
}

# ---------------------------------------------------------------- report ----
report = {
    "generatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
    "generatedFiles": ["src/generated/original-menus.json", "src/generated/original-tokens.json", "src/generated/original-flags.json", "src/generated/original-deck-config.json", "src/generated/original-about.json", "src/generated/original-stats.json", "src/generated/original-export.json"],
    "menus": menus_report,
    "tokens": {
        "officialTokenCount": len(tokens["colors"]), "matches": len(token_matches), "differences": len(token_diffs),
        "onlyOfficial": token_only_official[:80], "onlyOurs": token_only_css[:80],
        "diffList": token_diffs,
        "unresolvedExpressions": unresolved_tokens,
        "propsOfficial": {k: v["value"] for k, v in tokens["props"].items()},
        "componentMetrics": component_metrics,
    },
    "flags": flags_compare,
    "deckConfig": {"officialDefaults": defaults, "comparison": dc_compare, "srcDefaults": src_defaults},
    "about": about_doc["comparison"],
    "stats": stats_doc,
    "export": exp_doc,
}
(AUDIT / "reuse-constants-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
if not QUIET:
    print("original constants written to src/generated/:")
    print("  menus: main items", sum(len(m["items"]) for m in main_bar["menus"]), "| browser menus", len(browser_bar["menus"]), "| global shortcuts", len(global_shortcuts), "| reviewer shortcuts", len(reviewer_shortcuts))
    for mid, c in menu_compare.items():
        print(f"  menu {mid}: labelsEqual={c['labelsEqual']} missing={c['missingInOurs']} extra={c['extraInOurs']} shortcutDiffs={c['shortcutDiffs']} labelDiffs={c.get('labelDiffs')}")
    print("  tokens: official", len(tokens["colors"]), "| matches", len(token_matches), "| diffs", len(token_diffs), "| onlyOfficial", len(token_only_official), "| onlyOurs", len(token_only_css))
    print("  flags: labelDiff", flags_compare["labelDiff"], "colorDiff", flags_compare["colorDiff"])
    print("  deck-config: compared fields", len(defaults), "| diffs", [(d["field"], d["status"], d["ours"]) for d in dc_compare])
    print("  about: official authors", len(authors), "| ours", len(ours_authors), "| sameOrder", about_doc["comparison"]["sameOrder"], "| missing", len(about_doc["comparison"]["missingInOurs"]), "extra", len(about_doc["comparison"]["extraInOurs"]), "firstDiff", about_doc["comparison"]["firstDiff"])
    print("  stats: graph files with colors", len(stats_colors["graphFiles"]), "| ours hex colors", len(src_stats_cols))
    print("  export: exporters", exporter_classes, "| flags", exporter_flags)
