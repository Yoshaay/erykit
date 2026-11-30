#!/usr/bin/env python3
"""Wall-Visualizer – kleiner lokaler Server.

Liefert die Web-App aus, liest Arena-Advanced-Output-Presets (XML) und speichert
Bühnen-Setups. Läuft komplett offline, nur auf 127.0.0.1.

Start:  ./Visualizer.command   (oder: python3 server.py --help)
"""
import argparse
import json
import os
import re
import subprocess
import threading
import urllib.parse
import xml.etree.ElementTree as ET
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
SETUPS = os.path.join(HERE, "setups")
LOCAL_PRESETS = os.path.join(HERE, "presets")  # z. B. Presets von Kolleg*innen
PRESETS = os.path.expanduser("~/Documents/Resolume Arena/Presets/Advanced Output")


def preset_files():
    """Name -> Pfad aller lesbaren Presets; die aus Arena gewinnen bei gleichem Namen."""
    found = {}
    for folder in (LOCAL_PRESETS, PRESETS):
        try:
            for f in os.listdir(folder):
                if f.lower().endswith(".xml"):
                    found[f[:-4]] = os.path.join(folder, f)
        except OSError:
            pass
    return found


def safe_name(name):
    """Dateiname ohne Pfadteile, damit nur im eigenen Ordner gelesen/geschrieben wird."""
    name = os.path.basename(name or "").strip()
    if not name or name.startswith(".") or not re.fullmatch(r"[\w äöüÄÖÜß.\-()]+", name):
        raise ValueError("ungültiger Name")
    return name


def parse_preset(path):
    """Advanced-Output-Preset -> Composition-Größe, Screens und Slices mit Bildausschnitt."""
    root = ET.parse(path).getroot()
    size = root.find(".//CurrentCompositionTextureSize")
    comp = {"w": int(size.get("width")), "h": int(size.get("height"))} if size is not None else None
    screens = []
    for screen in root.iter("Screen"):
        name = screen.find("./Params/Param[@name='Name']")
        dev = screen.find("./OutputDevice/*")
        slices = []
        for sl in screen.iter("Slice"):
            sname = sl.find("./Params[@name='Common']/Param[@name='Name']")
            enabled = sl.find("./Params[@name='Common']/Param[@name='Enabled']")
            rect = sl.find("InputRect")
            if rect is None:
                continue
            pts = [(float(v.get("x")), float(v.get("y"))) for v in rect.findall("v")]
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            slices.append({
                "id": sl.get("uniqueId"),
                "name": sname.get("value") if sname is not None else "Slice",
                "enabled": enabled is None or enabled.get("value") == "1",
                "x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys),
            })
        screens.append({
            "name": name.get("value") if name is not None else "Screen",
            "device": dev.get("name") if dev is not None else None,
            "slices": slices,
        })
    return {"name": root.get("name"), "comp": comp, "screens": screens}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, data, code=200):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        try:
            if url.path == "/api/presets":
                return self._json({"folder": PRESETS, "presets": sorted(preset_files())})
            if url.path == "/api/preset":
                path = preset_files().get(safe_name(q.get("name")))
                if not path:
                    raise ValueError("Preset nicht gefunden")
                return self._json(parse_preset(path))
            if url.path == "/api/setups":
                # "_aktuell" ist die automatische Sicherung, nicht in der Liste
                files = sorted(f[:-4] for f in os.listdir(SETUPS) if f.endswith(".txt") and not f.startswith("_"))
                return self._json({"setups": files})
            if url.path == "/api/setup":
                with open(os.path.join(SETUPS, safe_name(q.get("name")) + ".txt"), encoding="utf-8") as f:
                    return self._json({"script": f.read()})
        except (OSError, ValueError, ET.ParseError) as e:
            return self._json({"error": str(e)}, 400)
        super().do_GET()

    def do_POST(self):
        url = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        if url.path != "/api/setup":
            return self._json({"error": "unbekannt"}, 404)
        try:
            text = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8")
            with open(os.path.join(SETUPS, safe_name(q.get("name")) + ".txt"), "w", encoding="utf-8") as f:
                f.write(text)
            return self._json({"ok": True})
        except (OSError, ValueError) as e:
            return self._json({"error": str(e)}, 400)


def main():
    global PRESETS
    p = argparse.ArgumentParser(description="Wall-Visualizer für Resolume Arena")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--presets", default=PRESETS, help="Ordner mit Advanced-Output-Presets")
    p.add_argument("--no-browser", action="store_true")
    args = p.parse_args()
    PRESETS = os.path.expanduser(args.presets)
    os.makedirs(SETUPS, exist_ok=True)
    os.makedirs(LOCAL_PRESETS, exist_ok=True)

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"Wall-Visualizer läuft: {url}")
    print(f"Presets aus: {PRESETS}\n         und: {LOCAL_PRESETS}")
    print("Beenden mit Ctrl+C oder Fenster schließen.\n")
    if not args.no_browser:
        # Chrome bevorzugt (Fenster-Aufnahme läuft dort am besten), sonst Standardbrowser
        threading.Timer(0.5, lambda: subprocess.call(
            f'open -a "Google Chrome" "{url}" 2>/dev/null || open "{url}"', shell=True)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBeendet.")


if __name__ == "__main__":
    main()
