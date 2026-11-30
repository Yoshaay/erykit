# Wall-Visualizer

Zeigt die Bühne in 3D mit den Videowalls aus einem Resolume-Arena-Advanced-Output-Preset,
standardmäßig im Stil einer technischen Zeichnung.
Auf den Walls läuft ein Testbild, ein Video oder live das Bild aus Arena.
Es gibt zwei Wege, die App zu benutzen: als **Web-App** unter **https://wall.schmalgsicht.de**
oder **offline** auf dem eigenen Mac.

## Web-App: wall.schmalgsicht.de
Einfach die Adresse in **Google Chrome** öffnen, es muss nichts installiert werden.
Die Seite zeigt immer den aktuellen Stand aus GitHub (`Yoshaay/wall`): Der Server holt sich jede Minute
den Stand von `main`, ein Push ist also nach spätestens ein bis zwei Minuten live. Bild und Presets bleiben dabei auf dem eigenen Rechner, es wird nichts hochgeladen.
- **Output aus Arena:** unter „Input“ auf **Arena-Ordner verbinden** klicken und einmal den Ordner
  `Dokumente → Resolume Arena` freigeben. Danach gibt es in der Auswahl
  - **Aktueller Arena-Output:** das, was gerade im Advanced Output eingestellt ist. Es muss kein Preset gespeichert werden.
    Arena schreibt den Stand beim Schließen des Advanced-Output-Fensters („Save & Close“), danach auf **↻** klicken.
  - alle gespeicherten Advanced-Output-Presets.
  - Einträge mit **(Beispiel)** kommen aus dem Visualizer, nicht vom eigenen Rechner.

  Chrome merkt sich den Ordner. Nach einem Neustart fragt der Knopf eventuell noch einmal nach der Erlaubnis.
- **Einzelnes Preset:** **XML laden…** nimmt eine Preset-Datei, z. B. von Kolleg*innen. Sie bleibt im Browser gespeichert.
- **Live-Bild aus Arena:** wie unten bei „Videoquelle“ beschrieben über **Kamera/NDI** oder **Fenster aufnehmen**.
  Chrome fragt beim ersten Mal nach der Erlaubnis für Kamera bzw. Bildschirmaufnahme.
- **Weitermachen nach dem Neuladen:** Die Web-App merkt sich den letzten Stand im Browser und stellt ihn beim
  nächsten Öffnen wieder her. Kommt das Preset aus dem Arena-Ordner, vorher den Ordner wieder verbinden.
- **Version:** Ganz unten im Panel steht der veröffentlichte Stand. Gibt es einen neueren, erscheint dort „Neu laden“.
- **Projekte** speichert die Web-App **in diesem Browser**, nicht auf dem Server. Für einen anderen Rechner oder
  Browser: Zahnrad → **Exportieren**, dort **Importieren…**.
- Presets in `presets/` und Projekte in `setups/` aus dem Repo sehen alle Nutzer*innen (nur lesbar).
- Safari und Firefox können den Arena-Ordner nicht verbinden, dort bleibt „XML laden…“.

### Hosting (für Entwickler*innen)
Die Seite liegt auf dem eigenen Server (Apache), nicht bei GitHub.
- `/var/www/wall.schmalgsicht.de/repo` ist ein Klon von `Yoshaay/wall`, `/var/www/wall.schmalgsicht.de/site` die gebaute Seite.
- `wall-update.timer` startet jede Minute `/usr/local/bin/wall-update.sh` (als Benutzer `wall`). Gibt es einen neuen
  Commit auf `main`, baut das Skript mit `tools/build_site.py` die Seite neu und tauscht sie aus.
- Nachsehen: `journalctl -u wall-update.service -n 20`, sofort auslösen: `systemctl start wall-update.service`.
- Apache: `/etc/apache2/sites-available/wall.schmalgsicht.de.conf`, Zertifikat von Let's Encrypt (certbot).
- Lokal ausprobieren: `python3 tools/build_site.py && python3 -m http.server -d _site 8800`.

## Offline auf dem Mac starten
Doppelklick auf **Visualizer.command**. Danach öffnet sich der Browser mit der App (am besten **Google Chrome**).
Es muss nichts installiert werden, das Python von macOS reicht.
- **Beim allerersten Mal** blockiert macOS die Datei eventuell, weil sie aus einer Zip-Datei bzw. aus dem Internet kommt.
  Dann: **Rechtsklick auf Visualizer.command → Öffnen → Öffnen**. Danach geht der Doppelklick normal.
- Fragt macOS, ob das Terminal auf „Dokumente“ zugreifen darf, mit **Erlauben** bestätigen. Dort liegen die Arena-Presets.
- Für „Fenster aufnehmen“ braucht Chrome einmalig die Erlaubnis unter **Systemeinstellungen → Datenschutz & Sicherheit →
  Bildschirm- & Systemaudioaufnahme**. Danach Chrome neu starten.
- Zum Beenden das Terminal-Fenster schließen.

## Zum Ausprobieren dabei
- Preset **PopUp26** (in `presets/`): 2 Hochkant-Walls und 5 Stripes.
- Setup **PopUp26_Test**: über das **Zahnrad** oben rechts öffnen.

## Woher kommen die Walls?
- Aus den Presets in `~/Documents/Resolume Arena/Presets/Advanced Output/`.
- Zusätzlich aus dem Ordner `presets/` hier im Visualizer, z. B. für Presets von Kolleg*innen.
- Jeder **Slice** wird eine Wall, sein Ausschnitt in der Composition (Input Selection) wird das Bild der Wall.
- Ändert man in Arena etwas und speichert das Preset neu, auf **↻** klicken.

## Größe der Walls: Pitch
Die echte Größe ergibt sich aus Pixeln × Pitch (Abstand der LEDs). Beispiel: 640 px × 3,9 mm = 2,50 m.
- Standard-Pitch: Feld „Standard-Pitch“ unter „Walls“ (im Skript `pitch 3.9`).
- Pro Wall geht es auch anders: ein eigener Pitch, oder direkt die echte **Breite** bzw. **Höhe** in Metern.
  Die jeweils andere Seite rechnet sich aus dem Seitenverhältnis.
- **Pitch herausfinden:** Er steht im Datenblatt der LED-Firma. Notfalls rechnen:
  ein LED-Kabinett ist meist 50 × 50 cm groß. Hat es 128 Pixel pro Seite, ergibt sich
  500 mm ÷ 128 px = **3,9 mm**. Die Kabinette kann man oft auf Fotos abzählen.
- Übliche Werte: 2,6 / 2,9 / 3,9 / 4,8 / 5,9 mm (je größer, desto eher Outdoor bzw. Abstand).

## Bedienung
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

## Aufbau-Skript
Rechts im Textfeld steht die ganze Szene als einfache Befehle. Die Liste aller Befehle zeigt der Knopf „Befehle“.
Man kann es von Hand ändern und dann **Anwenden** (⌘↵) klicken.
Bekommt ihr Bühnenmaße, gebt sie Claude, der schreibt das Skript zum Einfügen.
Mausänderungen landen automatisch im Skript.
**Projekt speichern/öffnen** geht über das **Zahnrad** neben der Überschrift (oder **⌘S**).
Das Projekt landet als Textdatei in `setups/`, mit Preset-Name, Wall-Positionen, Bühne, Ansichten und Uhrzeit.
Der aktuelle Projektname steht unter der Überschrift.
Zusätzlich sichert die App den aktuellen Stand laufend in `setups/_aktuell.txt`. So kann Claude nachlesen, was gerade eingestellt ist.

## Videoquelle
- **Testbild:** Jede Wall bekommt ihre Farbe und ihren Namen. Ein weißer Balken läuft über die ganze Composition.
  Daran sieht man, ob die Reihenfolge stimmt.
- **Datei:** ein Video oder Bild in Composition-Größe, z. B. eine Aufnahme aus Arena.
- **Kamera/NDI:** Das Live-Bild kommt direkt aus Arena. Liefert die Kamera 16:9 und die Composition hat eine andere Form, schneidet der Visualizer die schwarzen Balken von selbst weg. Einmalig einrichten:
  1. Die kostenlosen **NDI Tools** installieren (ndi.video/tools) und **NDI Virtual Input** starten.
  2. In Arena **Output → Composition Output Sharing → NDI** einschalten.
  3. In NDI Virtual Input (Symbol in der Menüleiste) die Arena-Quelle wählen.
  4. Im Visualizer auf **Kamera/NDI** klicken und die Kamera-Erlaubnis bestätigen. Die NDI-Kamera wird automatisch gewählt,
     sonst im Auswahlfeld darunter umstellen.

  Arena darf dabei auch auf einem anderen Rechner im selben Netz laufen.
  Ohne NDI Tools geht es auch mit **OBS**: Quelle „Syphon Client“ (in Arena dann Syphon statt NDI einschalten),
  Leinwand auf Composition-Größe, „Virtuelle Kamera starten“.
- **Fenster aufnehmen:** Das Live-Bild kommt per Bildschirmaufnahme aus einem Fenster (z. B. Arena).
  Danach geht der **Ausschnitt-Editor** im Vollbild auf. Dort zieht man einen Rahmen um Arenas Output-Monitor.
  Mit dem Mausrad zoomt man, Pfeiltasten verschieben pixelgenau. Das Seitenverhältnis der Composition ist fest eingestellt.
  Grüne Rahmen zeigen, wo die Slices landen.
  Später erneut öffnen: Klick auf die Vorschau oder „Ausschnitt einstellen…“.
