#!/bin/bash
# Doppelklick startet den Wall-Visualizer im Browser. Fenster schließen oder Ctrl+C beendet.
# Braucht nur das Python, das auf jedem Mac dabei ist – keine Installation, kein Internet.
cd "$(dirname "$0")"
for PY in /usr/bin/python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    [ -x "$PY" ] && exec "$PY" server.py "$@"
done
echo "Kein Python gefunden."
read -n 1 -p "Taste drücken zum Schließen …"
