/* Nur beim Entwickeln: ERYKIT_SELFTEST=/pfad/skript.js npm start
 * Führt das Skript im Fenster aus (als async-Funktionsrumpf), schreibt das Ergebnis als
 * JSON-Zeile „SELFTEST …“ auf die Konsole und beendet die App. ERYKIT_SHOT=/pfad/bild.png speichert
 * vorher ein Bildschirmfoto des Fensters. */
const { app } = require('electron');
const fs = require('node:fs');

exports.run = (win, file) => {
  win.webContents.on('console-message', (event, level, message) => {
    if (level >= 2) console.log('KONSOLE', message.slice(0, 500));
  });
  win.webContents.once('did-finish-load', async () => {
    let result;
    try {
      result = await win.webContents.executeJavaScript(`(async () => { ${fs.readFileSync(file, 'utf8')} })()`, true);
    } catch (err) {
      result = { fehler: String(err && err.message || err) };
    }
    if (process.env.ERYKIT_SHOT) fs.writeFileSync(process.env.ERYKIT_SHOT, (await win.webContents.capturePage()).toPNG());
    console.log('SELFTEST ' + JSON.stringify(result));
    app.quit();
  });
};
