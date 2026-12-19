#!/usr/bin/env python3
"""Best-effort dump of Anki 26.11's bundled zh_CN translations via the official Linux bundle.

Run with the bundled Python inside the extracted Anki tarball:
  cd .reference-anki/anki/anki-26.11-linux-x86_64.tar
  PYTHONPATH=app_packages ./python/bin/python3.13 ../../../../docs/reference/extract_26_11_strings.py out.json

Zero-argument entries are exact. Entries that require Fluent variables are invoked with
dummy values; resulting placeholders are normalised to {argname}. Entries using Fluent
select/plural constructs may therefore be lossy; treat this file as supplementary to the
FTL-derived zh-CN-strings.json.
"""
import inspect
import json
import re
import sys

import anki.lang as L

L.set_lang("zh_CN")
import aqt.toolbar as tb  # noqa: E402

tr = tb.tr
ISOLATE = re.compile("[\u2068\u2069\u2066\u2067]")


def dummy(name: str, ann: str):
    if "int" in ann:
        return 1
    if "FluentVariable" in ann:
        return "{" + name + "}"
    return "{" + name + "}"


out: dict[str, str] = {}
lossy: list[str] = []
for attr in dir(tr):
    if attr.startswith("_"):
        continue
    fn = getattr(tr, attr)
    if not callable(fn):
        continue
    key = attr.replace("_", "-")
    try:
        sig = inspect.signature(fn)
    except Exception:
        continue
    args = {}
    for p in sig.parameters.values():
        if p.kind in (p.VAR_POSITIONAL, p.VAR_KEYWORD):
            continue
        if p.default is p.empty:
            args[p.name] = dummy(p.name, str(p.annotation))
    try:
        value = fn(**args)
    except Exception as exc:  # noqa: BLE001
        lossy.append(f"{key}: {type(exc).__name__}: {exc}")
        continue
    if isinstance(value, str):
        out[key] = ISOLATE.sub("", value)

with open(sys.argv[1], "w", encoding="utf-8") as fh:
    json.dump(dict(sorted(out.items())), fh, ensure_ascii=False, indent=2)
    fh.write("\n")
print(f"wrote {len(out)} entries; failed {len(lossy)}")
for line in lossy[:10]:
    print("  fail:", line)
