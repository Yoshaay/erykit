# ERYkit

Das **E**lli-**R**obert-**Y**oshy-Tool**kit**: eine Mac-App mit Werkzeugen für LED-Walls und Resolume Arena.

| Werkzeug | Wofür |
|---|---|
| **Wall-Visualizer** | Zeigt die Bühne in 3D mit den Walls aus Arenas Advanced Output. Auf den Walls läuft live das Bild aus Arena (NDI), ein Testbild oder ein Video. |
| **Auto-BPM** | Hört die Musik mit, erkennt das Tempo und stellt es in Arena ein. |

Die Werkzeuge stehen oben als Reiter nebeneinander. Auto-BPM läuft weiter, während man im Visualizer arbeitet.

## Installieren und aktualisieren
- **Installieren:** `ERYkit-…-arm64-mac.zip` entpacken und **ERYkit** in den Ordner *Programme* legen (Apple Silicon).
- **Beim ersten Start** fragt macOS je nach Werkzeug nach Zugriff auf *Dokumente* (Arenas Advanced Output),
  *Lokales Netzwerk* (NDI), *Mikrofon* (Auto-BPM), *Kamera* und *Bildschirmaufnahme*. Jeweils erlauben.
- **Updates:** Die App sieht beim Start nach und zeigt oben rechts einen Knopf, wenn es etwas gibt. Von allein passiert nichts,
  damit sich während einer Show nichts ändert.
  - **Werkzeug-Update laden → Neu laden:** neue Fassung der Werkzeuge, geht in Sekunden.
  - **App-Update laden → Neu starten:** neue Fassung der App selbst.
  - Ein Klick auf die Versionszeile oben rechts sucht sofort nach Updates.
- Ohne Internet läuft alles mit dem letzten Stand weiter.

## Wall-Visualizer

### Woher kommen die Walls?
Die App liest Arenas Dateien direkt, es muss nichts freigegeben oder exportiert werden.
- **Aktueller Arena-Output:** das, was gerade im Advanced Output eingestellt ist (`Dokumente/Resolume Arena/Preferences/AdvancedOutput.xml`).
  Arena schreibt die Datei, wenn man das Advanced-Output-Fenster schließt. ERYkit übernimmt den neuen Stand dann von selbst.
- **Gespeicherte Presets** aus `Dokumente/Resolume Arena/Presets/Advanced Output/`.
- **XML von Kolleg*innen:** über **XML laden…** oder direkt in `Dokumente/ERYkit/presets/` legen.
- Einträge mit **(Beispiel)** liefert ERYkit mit, sie kommen nicht vom eigenen Rechner.
- **Vorlagen** (mit „Beispiel“ markiert) für typische Aufbauten, solange Server und Walls noch nicht feststehen:
  *Breite Wall* (2 Ausgänge), *Links Mitte Rechts* (3 Ausgänge), *Hochkant und Mitte* (3 Ausgänge).
  Jeder Ausgang ist ein 1920×1080-Screen „SDI n“ (ein 3G-SDI-Anschluss), dazu ein Screen „PVW“ für den Vorschau-Monitor.
  Das passende Projekt mit Bühne und Wall-Positionen öffnet man über das **Zahnrad**. Neu erzeugen: `python3 tools/vorlagen.py`.
- Unter dem Preset stehen die **Ausgänge** mit ihren Walls. Ausgänge namens PVW, Preview, Vorschau, Multiview oder Monitor
  sind Vorschau-Monitore und werden nicht als Wall gezeigt (abschaltbar, im Skript `vorschau an`).
- Jeder **Slice** wird eine Wall, sein Ausschnitt in der Composition (Input Selection) wird das Bild der Wall.
  Position auf dem Ausgang, Warping und Masken werden nicht gelesen. Wo die Walls auf der Bühne stehen, stellt man im Visualizer ein.

### Videoquelle
- **Testbild:** Jede Wall bekommt ihre Farbe und ihren Namen. Ein weißer Balken läuft über die ganze Composition.
  Daran sieht man, ob die Reihenfolge stimmt.
- **NDI:** Das Live-Bild kommt direkt aus Arena, in voller Größe der Composition. In Arena **Output → NDI** einschalten
  (unter „Composition output sharing“), im Visualizer auf **NDI** klicken. Die Arena-Quelle wird automatisch gewählt,
  sonst im Auswahlfeld darunter umstellen. Arena darf auch auf einem anderen Rechner im selben Netz laufen.
  NDI Tools braucht es dafür nicht.
- **Datei:** ein Video oder Bild in Composition-Größe, z. B. eine Aufnahme aus Arena.
- **Kamera:** ein Kamera-Eingang, z. B. die virtuelle Kamera von OBS. Liefert die Kamera 16:9 und die Composition hat eine
  andere Form, schneidet der Visualizer die schwarzen Balken von selbst weg.
- **Fenster aufnehmen:** Das Bild kommt per Bildschirmaufnahme aus einem Fenster. Danach geht der **Ausschnitt-Editor** auf.
  Dort zieht man einen Rahmen um das Bild. Mit dem Mausrad zoomt man, Pfeiltasten verschieben pixelgenau.
  Später erneut öffnen: Klick auf die Vorschau oder „Ausschnitt einstellen…“.

### Größe der Walls: Pitch
Die echte Größe ergibt sich aus Pixeln × Pitch (Abstand der LEDs). Beispiel: 640 px × 3,9 mm = 2,50 m.
- Standard-Pitch: Feld „Standard-Pitch“ unter „Walls“ (im Skript `pitch 3.9`).
- Pro Wall geht es auch anders: ein eigener Pitch, oder direkt die echte **Breite** bzw. **Höhe** in Metern.
  Die jeweils andere Seite rechnet sich aus dem Seitenverhältnis.
- **Pitch herausfinden:** Er steht im Datenblatt der LED-Firma. Notfalls rechnen:
  ein LED-Kabinett ist meist 50 × 50 cm groß. Hat es 128 Pixel pro Seite, ergibt sich
  500 mm ÷ 128 px = **3,9 mm**. Die Kabinette kann man oft auf Fotos abzählen.
- Übliche Werte: 2,6 / 2,9 / 3,9 / 4,8 / 5,9 mm (je größer, desto eher Outdoor bzw. Abstand).

### Bedienung
| Was | Wie |
|---|---|
| Drehen / Zoomen / Verschieben | linke Maus / Mausrad / Shift + linke Maus |
| Fliegen wie in Unreal | rechte Maus **halten** + WASD, Q/E runter/hoch, Shift schnell |
| Dauerhafter Flugmodus | Taste **F**, beenden mit Esc |
| Wall auswählen | anklicken, dann **T** verschieben, **R** drehen, **Esc** abwählen; Zahlen rechts unter „Walls“ |
| Mehrere Walls | **Shift/⌘ + Klick** oder „Alle auswählen“. Ausrichten: oben/unten bündig, mittig, in eine Linie, gleich verteilen, fester Abstand, zentrieren. Maßstab ist die zuletzt geklickte Wall (hell umrandet) |
| Bühne | Maße, Dach, Seitenwände, Rückwand, PA, Scheinwerfer |
| Umgebung | Stadt, Halle oder Wiese; Look (Modell & Nachtblau oder Klassisch); Stil (Zeichnung oder Licht & Schatten); Umrisslinien; Besucher-Regler (200–40.000, die Fläche wächst mit); FOH-Zelt |
| Ansichten | Knöpfe FOH, Erste Reihe, Hinten, Seitlich, Drohne, Bühne; „Ansicht merken“ speichert eigene |
| Tageszeit | Schieberegler für die Uhrzeit, dazu „Bühne blickt nach“ für die Himmelsrichtung (Sonnenstand); LED-Helligkeit separat |
| Rückgängig | **⌘Z**, wiederholen **⇧⌘Z** |
| Screenshot | Knopf „Screenshot“ (PNG-Download) |

### Aufbau-Skript und Projekte
Rechts im Textfeld steht die ganze Szene als einfache Befehle. Die Liste aller Befehle zeigt der Knopf „Befehle“.
Man kann es von Hand ändern und dann **Anwenden** (⌘↵) klicken. Mausänderungen landen automatisch im Skript.
Bekommt ihr Bühnenmaße, gebt sie Claude, der schreibt das Skript zum Einfügen.

**Projekt speichern/öffnen** geht über das **Zahnrad** neben der Überschrift (oder **⌘S**).
Projekte liegen als Textdateien in `Dokumente/ERYkit/setups/` (Knopf **Ordner zeigen**) und lassen sich so auch weitergeben.
Den letzten Stand merkt sich die App von selbst und macht beim nächsten Start dort weiter.

## Auto-BPM
Erkennt das Tempo der Musik auf einem Audio-Eingang und stellt es in Arena ein.

### Einmalig einrichten
1. **BlackHole 2ch** installieren (virtuelles Audiokabel, kostenlos).
2. **Audio-MIDI-Setup** → + → „Gerät mit mehreren Ausgängen“: Lautsprecher und BlackHole 2ch anhaken
   (Hauptgerät = Lautsprecher, Drift-Korrektur bei BlackHole an).
3. **Systemeinstellungen → Ton → Ausgabe** = dieses Gerät. Die Musik läuft dann auf den Lautsprechern und auf BlackHole.
4. In Arena **Preferences → Webserver** einschalten (Port 8080).

### Benutzen
Im Reiter **Auto-BPM** auf **Starten** klicken. Der Eingang „BlackHole“ wird automatisch gewählt.
- Etwa jede Sekunde gibt es eine neue Schätzung aus den letzten 10 Sekunden Musik.
- Erst wenn 4 Schätzungen übereinstimmen, geht das Tempo an Arena.
- Bei einem Tempowechsel über 2 BPM (neuer Song) wird zusätzlich **Resync** auf den Beat gedrückt.
- Bei Stille passiert nichts, Arena behält das letzte Tempo.
- Der **Pegel**-Balken zeigt, ob überhaupt Musik ankommt. Bleibt er leer, stimmt die Audio-Verkabelung nicht.
- Standard-Tempobereich ist 75–165 BPM. Liegt ein Song außerhalb (z. B. Drum'n'Bass mit 174), wird halbes Tempo gemeldet.
  Für Drum'n'Bass: 85 / 190 / 172.
- Mit **Beim Öffnen von ERYkit automatisch starten** läuft Auto-BPM ab dem App-Start mit.
- Arena auf einem anderen Rechner: dessen Adresse statt `127.0.0.1` eintragen.

## Für Entwickler*innen

```
src/        App-Hülle (Electron): main.js, preload.js (Schnittstelle window.erykit, NDI-Empfang),
            content.js (Werkzeug-Updates), updater.js (App-Updates)
toolkit/    die Werkzeuge als Web-Dateien ohne Build-Schritt: index.html + shell.js (Reiter),
            wall/ (Visualizer), bpm/ (Auto-BPM), beispiele/
tools/      stamp.mjs, pack_tools.py (Server), release.mjs, Tests
```

```bash
npm install
npm start          # App aus dem Projektordner starten
npm run dev        # dasselbe mit offenen DevTools
npm test           # Tempo-Erkennung an Testsignalen
npm run dist       # fertige App: release/mac-arm64/ERYkit.app
```

### Zwei Arten von Updates
- **Werkzeuge (`toolkit/`):** einfach auf `main` pushen. Der Server holt sich den Stand jede Minute von GitHub
  (`Yoshaay/erykit`), packt ihn mit `tools/pack_tools.py` und legt ihn unter `updates.schmalgsicht.de/erykit/tools/` ab.
  Die App bietet ihn beim nächsten Start (oder nach Klick auf die Versionszeile) per Knopf an.
  Auf dem Server: `erykit-tools.timer`, `/usr/local/bin/erykit-tools.sh`, Protokoll mit `journalctl -u erykit-tools.service -n 20`.
- **App (`src/`, Electron, NDI-Modul):** Version in `package.json` hochzählen, committen, dann `npm run release`.
  Das baut, signiert, notarisiert und lädt nach `updates.schmalgsicht.de/erykit/` (wie bei Schmalogames, dieselben
  Notarisierungs-Zugangsdaten im Schlüsselbund, Profil `schmalogames`).
- Brauchen neue Werkzeuge eine neuere App, `minShell` in `toolkit/toolkit.json` erhöhen. Ältere Apps zeigen dann einen Hinweis
  statt des Werkzeug-Updates.

### Gut zu wissen
- Die Werkzeuge laufen in Rahmen (`<iframe>`) innerhalb der Hülle. Das native NDI-Modul arbeitet nur im Hauptrahmen,
  deshalb empfängt die Hülle und zeichnet direkt in das Canvas des Visualizers (siehe Kommentar in `src/preload.js`).
- Auf `contentWindow` eines frisch erzeugten Rahmens erst nach dessen `load` zugreifen, sonst bekommt die Seite kein `window.erykit`.
- Selbsttest ohne Klicken: `ERYKIT_SELFTEST=/pfad/skript.js npm start` führt ein Skript im Fenster aus (siehe `src/selftest.js`).
- `node tools/ndi_testsender.mjs` sendet ein NDI-Testbild, falls gerade kein Arena läuft.
- `tools/test_tempo.py` schickt dieselben Testsignale durch das Python-Original von Auto-BPM zum Vergleich.
- Die Werkzeuge lassen sich zum Entwickeln auch im Browser öffnen (beliebiger statischer Webserver auf `toolkit/`),
  dann ohne NDI und ohne direkten Zugriff auf Arenas Dateien.
