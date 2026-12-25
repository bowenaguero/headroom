#!/usr/bin/env python3
"""Validate the extension's metadata, settings schema and packaging rules.

    scripts/ci/validate.py                 check the source tree
    scripts/ci/validate.py --tag v1.2.3    also check the tag matches version-name
    scripts/ci/validate.py --matrix        print the GNOME test matrix as JSON
    scripts/ci/validate.py --zip FILE      check a packed extension zip

Exits non-zero with GitHub annotations on the first class of problem found.
"""

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UUID = "headroom@bowenaguero.github.io"
SRC = ROOT / UUID
VERSIONS_FILE = ROOT / ".github" / "gnome-versions.json"

# GNOME 45 moved extensions to ES modules; older shells cannot load this code.
MIN_SHELL = 45
# extensions.gnome.org rejects packages larger than this.
MAX_ZIP_BYTES = 5 * 1024 * 1024
# Files a packed zip may contain, as path patterns.
ALLOWED_IN_ZIP = [
    r"metadata\.json",
    r"extension\.js",
    r"prefs\.js",
    r"stylesheet\.css",
    r"lib/[\w-]+\.js",
    r"hooks/[\w-]+\.sh",
    r"schemas/[\w.-]+\.gschema\.xml",
    r"icons/.+\.(svg|png)",
    r"fonts/[\w-]+\.ttf",
    r"fonts/OFL\.txt",
    r"LICENSE",
]

errors = []


def error(msg, file=None):
    errors.append(msg)
    where = f" file={file}" if file else ""
    print(f"::error{where}::{msg}")


def load_metadata():
    path = SRC / "metadata.json"
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError) as e:
        error(f"metadata.json is not valid JSON: {e}", "metadata.json")
        finish()


def check_metadata(meta):
    rel = f"{UUID}/metadata.json"
    for key in ("uuid", "name", "description", "shell-version", "url"):
        if key not in meta:
            error(f"metadata.json is missing '{key}'", rel)

    uuid = meta.get("uuid", "")
    if uuid != SRC.name:
        error(f"uuid '{uuid}' must match the folder name '{SRC.name}'", rel)
    if not re.fullmatch(r"[-a-zA-Z0-9@._]+", uuid) or "@" not in uuid:
        error(f"uuid '{uuid}' must look like name@domain and use only letters, digits, - . _ @", rel)
    if uuid.endswith("gnome.org"):
        error("uuid must not use the gnome.org namespace", rel)

    versions = meta.get("shell-version", [])
    if not isinstance(versions, list) or not versions:
        error("shell-version must be a non-empty list", rel)
        versions = []
    for v in versions:
        if not isinstance(v, str) or not re.fullmatch(r"\d+", v):
            error(f"shell-version entry {v!r} must be a major version string such as \"47\"", rel)
        elif int(v) < MIN_SHELL:
            error(f"shell-version {v} is older than GNOME {MIN_SHELL}, which this ES-module code needs", rel)
    if len(set(versions)) != len(versions):
        error("shell-version has duplicates", rel)
    if versions != sorted(versions, key=lambda v: int(v) if str(v).isdigit() else 0):
        error("shell-version should be sorted oldest to newest", rel)

    name = meta.get("version-name")
    if name is not None and not re.fullmatch(r"(?!^[. ]+$)[a-zA-Z0-9 .]{1,16}", str(name)):
        error(f"version-name '{name}' is not accepted by extensions.gnome.org (1-16 letters, digits, dots, spaces)", rel)
    if name is not None and not re.fullmatch(r"\d+\.\d+\.\d+", str(name)):
        error(f"version-name '{name}' should be semantic, like 1.2.3", rel)
    if "version" in meta and not isinstance(meta["version"], int):
        error("version must be an integer", rel)

    if not str(meta.get("url", "")).startswith("https://"):
        error("url should be an https:// link to the project", rel)

    return versions


def check_schema(meta):
    schema_id = meta.get("settings-schema")
    files = sorted((SRC / "schemas").glob("*.gschema.xml"))
    if not schema_id:
        if files:
            error("schemas/ has a schema but metadata.json has no settings-schema")
        return
    expected = SRC / "schemas" / f"{schema_id}.gschema.xml"
    if not expected.exists():
        error(f"settings-schema '{schema_id}' needs schemas/{schema_id}.gschema.xml")
        return
    rel = expected.relative_to(ROOT)
    try:
        tree = ET.parse(expected)
    except ET.ParseError as e:
        error(f"schema XML does not parse: {e}", rel)
        return
    ids = [s.get("id") for s in tree.getroot().iter("schema")]
    if schema_id not in ids:
        error(f"schema file does not define id '{schema_id}' (found {ids})", rel)
    if not schema_id.startswith("org.gnome.shell.extensions."):
        error("settings-schema should be under org.gnome.shell.extensions.", rel)
    for s in tree.getroot().iter("schema"):
        path = s.get("path")
        if path and not path.startswith("/org/gnome/shell/extensions/"):
            error(f"schema path {path} should be under /org/gnome/shell/extensions/", rel)


def check_stylesheet():
    """St turns a negative margin into a huge width, which hides the actor."""
    path = SRC / "stylesheet.css"
    # Blank out comments but keep their newlines, so line numbers hold.
    css = re.sub(r"/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), path.read_text(), flags=re.S)
    for n, line in enumerate(css.splitlines(), 1):
        if re.search(r"\bmargin(-\w+)?\s*:[^;]*-[\d.]", line):
            error(f"stylesheet.css line {n} sets a negative margin, which GNOME Shell can't lay out",
                  path.relative_to(ROOT))


def check_tag(meta, tag):
    want = tag.removeprefix("refs/tags/").removeprefix("v")
    have = meta.get("version-name")
    if want != have:
        error(f"Tag {tag} does not match version-name {have} in metadata.json")


def matrix(versions):
    images = json.loads(VERSIONS_FILE.read_text())
    include = []
    for v in versions:
        if v not in images:
            error(f"GNOME {v} is declared in shell-version but has no test image in "
                  f".github/gnome-versions.json", ".github/gnome-versions.json")
            continue
        include.append({"gnome": v, "image": images[v]})
    return {"include": include}


def local_imports(js_text):
    return re.findall(r"""(?:from|import)\s+['"](\.{1,2}/[^'"]+)['"]""", js_text)


def check_zip(path):
    path = Path(path)
    if path.stat().st_size > MAX_ZIP_BYTES:
        error(f"{path.name} is {path.stat().st_size} bytes, over the extensions.gnome.org limit")
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if not n.endswith("/")]
        for required in ("metadata.json", "extension.js"):
            if required not in names:
                error(f"{path.name} has no {required} at its root")
        for n in names:
            if not any(re.fullmatch(p, n) for p in ALLOWED_IN_ZIP):
                error(f"{path.name} contains an unexpected file: {n}")
        if any(n.endswith("gschemas.compiled") for n in names):
            error("Do not ship gschemas.compiled; GNOME 45+ packages ship only the XML")
        meta = json.loads(z.read("metadata.json"))
        if meta.get("uuid") != UUID:
            error(f"zip metadata uuid is {meta.get('uuid')}")
        if meta.get("settings-schema") and \
                f"schemas/{meta['settings-schema']}.gschema.xml" not in names:
            error("zip is missing the settings schema XML")
        # Every relative import must resolve to a file inside the zip.
        for n in names:
            if not n.endswith(".js"):
                continue
            base = Path(n).parent
            for spec in local_imports(z.read(n).decode()):
                target = (base / spec).as_posix()
                parts = []
                for p in target.split("/"):
                    if p == "..":
                        parts and parts.pop()
                    elif p not in (".", ""):
                        parts.append(p)
                target = "/".join(parts)
                if target not in names:
                    error(f"{n} imports {spec}, which is not in the zip")
    if not errors:
        print(f"{path.name}: {len(names)} files, {path.stat().st_size} bytes, OK")


def finish():
    if errors:
        print(f"{len(errors)} problem(s) found", file=sys.stderr)
        sys.exit(1)
    sys.exit(0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag")
    ap.add_argument("--matrix", action="store_true")
    ap.add_argument("--zip")
    args = ap.parse_args()

    if args.zip:
        check_zip(args.zip)
        finish()

    meta = load_metadata()
    versions = check_metadata(meta)
    if args.matrix:
        m = matrix(versions)
        if errors:
            finish()
        print(json.dumps(m))
        return
    check_schema(meta)
    check_stylesheet()
    if args.tag:
        check_tag(meta, args.tag)
    if not errors:
        print(f"metadata.json and schema OK: {meta['name']} {meta.get('version-name')}, "
              f"GNOME {', '.join(versions)}")
    finish()


if __name__ == "__main__":
    main()
