#!/usr/bin/env python3
"""Print the CHANGELOG.md section for a version, or nothing if there is none.

    scripts/ci/release-notes.py 1.2.3

Matches headings like "## 1.2.3", "## v1.2.3", "## [1.2.3] - 2026-12-20" or
release-please's "## [1.2.3](https://github.com/.../compare/...) (2026-12-20)".
"""

import re
import sys
from pathlib import Path

version = sys.argv[1].removeprefix("v")
path = Path(__file__).resolve().parents[2] / "CHANGELOG.md"
if not path.exists():
    sys.exit(0)

heading = re.compile(rf"^##\s+\[?v?{re.escape(version)}\]?(\s|\(|$)")
lines, keep = [], False
for line in path.read_text().splitlines():
    if line.startswith("## "):
        if keep:
            break
        keep = bool(heading.match(line))
        continue
    if keep:
        lines.append(line)

print("\n".join(lines).strip())
