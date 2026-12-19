#!/usr/bin/env python3
"""Extract and merge Simplified Chinese FTL strings from Anki's qt and core repos.

Usage: python3 extract_zh_strings.py <core/ftl dir> <output dir>
Outputs:
  zh-CN-strings.json          flat {key: value}
  zh-CN-strings.sources.json  {key: "<repo>:<file>.ftl"}
"""
import json
import re
import sys
from pathlib import Path

ENTRY_RE = re.compile(r"^(?P<key>-?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\s*=\s?(?P<rest>.*)$")


def parse_ftl(path: Path) -> dict[str, str]:
    entries: dict[str, str] = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith("#"):
            i += 1
            continue
        m = ENTRY_RE.match(line)
        if not m:
            i += 1
            continue
        key = m.group("key")
        first = m.group("rest").rstrip()
        cont: list[str] = []
        i += 1
        while i < len(lines) and (lines[i].startswith("    ") or lines[i].startswith("\t") or not lines[i].strip()):
            # blank lines inside a multi-line value are allowed; stop if next non-blank line is not indented
            if not lines[i].strip():
                # lookahead: only continue if a following line is indented
                j = i + 1
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if j < len(lines) and (lines[j].startswith("    ") or lines[j].startswith("\t")):
                    cont.append("")
                    i += 1
                    continue
                break
            cont.append(lines[i])
            i += 1
        if first and not cont:
            value = first
        elif first and cont:
            value = "\n".join([first] + [c[4:] if c.startswith("    ") else c.lstrip("\t") for c in cont])
        else:
            # strip common indentation (FTL uses 4 spaces; be tolerant)
            stripped = [c[4:] if c.startswith("    ") else c.lstrip("\t") for c in cont]
            value = "\n".join(stripped)
        entries[key] = value.strip("\n")
    return entries


def main() -> None:
    ftl_root = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    groups = [
        ("qt", ftl_root / "qt-repo/desktop/zh-CN"),
        ("core", ftl_root / "core-repo/core/zh-CN"),
    ]
    merged: dict[str, str] = {}
    sources: dict[str, str] = {}
    per_repo = {"qt": 0, "core": 0}
    for repo, folder in groups:
        for path in sorted(folder.glob("*.ftl")):
            entries = parse_ftl(path)
            per_repo[repo] += len(entries)
            for key, value in entries.items():
                if key in merged:
                    print(f"duplicate key {key} in {path}", file=sys.stderr)
                merged[key] = value
                sources[key] = f"{repo}:{path.name}"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "zh-CN-strings.json").write_text(
        json.dumps(dict(sorted(merged.items())), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (out_dir / "zh-CN-strings.sources.json").write_text(
        json.dumps(dict(sorted(sources.items())), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    terms = [k for k in merged if k.startswith("-")]
    print(f"qt={per_repo['qt']} core={per_repo['core']} merged={len(merged)} terms={len(terms)}")
    print("terms:", terms)


if __name__ == "__main__":
    main()
