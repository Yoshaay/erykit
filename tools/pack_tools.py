#!/usr/bin/env python3
"""Packt die Werkzeuge (Ordner toolkit/) für den Update-Server.

Läuft auf dem Server, sobald es auf GitHub einen neuen Commit gibt (erykit-tools.timer).
Legt im Zielordner ab:
    tools-<commit>.tar.gz   Inhalt von toolkit/ samt version.json
    tools.json              welcher Stand der neueste ist, mit Prüfsumme (wird zuletzt getauscht)
Die App fragt tools.json ab und bietet den Stand per Knopf an.

Aufruf:  python3 tools/pack_tools.py <Zielordner>
"""
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "toolkit")
KEEP = 3  # so viele Archive bleiben liegen


def git(*args):
    return subprocess.check_output(("git", "-C", ROOT) + args, text=True).strip()


def main():
    out = os.path.abspath(sys.argv[1])
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(SRC, "toolkit.json"), encoding="utf-8") as fh:
        min_shell = json.load(fh).get("minShell", "0.0.0")
    version = {"commit": git("rev-parse", "--short", "HEAD"), "datum": git("log", "-1", "--format=%cI"), "minShell": min_shell}

    name = f"tools-{version['commit']}.tar.gz"
    target = os.path.join(out, name)
    with tarfile.open(target + ".tmp", "w:gz") as tar:
        for folder, dirs, files in os.walk(SRC):
            dirs.sort()
            for f in sorted(files):
                if f.startswith(".") or f == "version.json":
                    continue
                full = os.path.join(folder, f)
                tar.add(full, arcname=os.path.relpath(full, SRC))
        data = (json.dumps(version) + "\n").encode()
        info = tarfile.TarInfo("version.json")
        info.size = len(data)
        info.mode = 0o644
        tar.addfile(info, io.BytesIO(data))
    os.replace(target + ".tmp", target)
    os.chmod(target, 0o644)

    with open(target, "rb") as fh:
        digest = hashlib.sha256(fh.read()).hexdigest()
    manifest = {**version, "file": name, "sha256": digest, "size": os.path.getsize(target)}
    with open(os.path.join(out, "tools.json.next"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh)
    os.chmod(os.path.join(out, "tools.json.next"), 0o644)
    os.replace(os.path.join(out, "tools.json.next"), os.path.join(out, "tools.json"))

    archives = sorted((f for f in os.listdir(out) if f.startswith("tools-") and f.endswith(".tar.gz")),
                      key=lambda f: os.path.getmtime(os.path.join(out, f)), reverse=True)
    for old in archives[KEEP:]:
        os.remove(os.path.join(out, old))
    print(f"Werkzeuge {version['commit']} gepackt: {name} ({manifest['size']} Bytes)")


if __name__ == "__main__":
    main()
