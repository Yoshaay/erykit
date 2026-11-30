#!/usr/bin/env python3
"""Baut die Web-App für das Hosting (wall.schmalgsicht.de) nach _site/.

Kopiert web/ und legt die Presets und Setups aus dem Repo samt Inhaltsverzeichnis
(index.json) dazu. So kann die App sie ohne server.py finden.

Aufruf:  python3 tools/build_site.py [Zielordner]
"""
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "_site")


def copy_folder(name, ext):
    """Dateien mit der Endung kopieren, Namen ohne Endung als index.json ablegen."""
    src, dst = os.path.join(ROOT, name), os.path.join(OUT, name)
    os.makedirs(dst, exist_ok=True)
    names = []
    if os.path.isdir(src):
        for f in sorted(os.listdir(src)):
            # "_aktuell" und Ähnliches sind automatische Sicherungen, nicht für alle gedacht
            if f.lower().endswith(ext) and not f.startswith(("_", ".")):
                shutil.copy2(os.path.join(src, f), os.path.join(dst, f))
                names.append(f[: -len(ext)])
    with open(os.path.join(dst, "index.json"), "w", encoding="utf-8") as fh:
        json.dump(names, fh, ensure_ascii=False)
    return names


def main():
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    shutil.copytree(os.path.join(ROOT, "web"), OUT, ignore=shutil.ignore_patterns(".DS_Store"))
    presets = copy_folder("presets", ".xml")
    setups = copy_folder("setups", ".txt")
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    print(f"Fertig: {OUT}\n  Presets: {presets}\n  Setups:  {setups}")


if __name__ == "__main__":
    main()
