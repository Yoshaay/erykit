/* ERYkit – Brücke zwischen den Werkzeug-Seiten und dem Rechner.
 *
 * Läuft in jedem Rahmen (Hülle, Wall-Visualizer, Auto-BPM) und stellt window.erykit bereit.
 *
 * Der NDI-Empfang sitzt hier und nicht im Hauptprozess: Der Preload teilt sich das DOM mit der
 * Seite und zeichnet jedes Bild direkt in ein <canvas>. So wandert kein Bild (bei 2780×1024 rund
 * 11 MB) über die Prozessgrenze.
 *
 * WICHTIG: Das native NDI-Modul arbeitet nur im Hauptrahmen (der Hülle). In einem Unterrahmen
 * kommen seine Antworten nie zurück. Deshalb empfängt immer die Hülle und zeichnet in das Canvas
 * des Werkzeugs; die Werkzeuge erreichen sie über den Hauptprozess ('ndi:call' -> 'ndi:req'). */

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => {
  const listener = (event, payload) => fn(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// ---------------------------------------------------------------- NDI-Empfang

const ndi = {
  lib: null, finder: null, receiver: null, run: 0,
  stats: { status: 'aus', source: '', w: 0, h: 0, fps: 0 },
};

function lib() {
  if (!ndi.lib) {
    const mod = require('grandi'); // natives Modul, bringt die NDI-Bibliothek mit
    ndi.lib = mod.default ?? mod;
    if (!ndi.lib.isSupportedCPU()) throw new Error('NDI läuft auf diesem Prozessor nicht');
  }
  return ndi.lib;
}

async function ndiSources() {
  const g = lib();
  if (!ndi.finder) {
    ndi.finder = await g.find({ showLocalSources: true });
    await ndi.finder.wait(1500); // erste Suche im Netz braucht einen Moment
  } else {
    await ndi.finder.wait(200);
  }
  return ndi.finder.sources().map((s) => s.name).sort((a, b) => a.localeCompare(b));
}

function ndiStop() {
  ndi.run++;
  if (ndi.receiver) { try { ndi.receiver.destroy(); } catch { /* schon weg */ } }
  ndi.receiver = null;
  ndi.stats = { status: 'aus', source: '', w: 0, h: 0, fps: 0 };
}

/** Das Canvas mit dieser ID in der Hülle oder in einem der Werkzeug-Rahmen */
function findCanvas(id) {
  for (const doc of [document, ...[...document.querySelectorAll('iframe')].map((f) => f.contentDocument)]) {
    const el = doc && doc.getElementById(id);
    if (el && el.tagName === 'CANVAS') return el;
  }
  return null;
}

async function ndiStart(name, canvasId) {
  const g = lib();
  const canvas = findCanvas(String(canvasId));
  if (!canvas) throw new Error('Zeichenfläche fehlt');
  const view = canvas.ownerDocument.defaultView; // Fenster des Werkzeugs
  await ndiSources();
  const source = ndi.finder.sources().find((s) => s.name === name);
  if (!source) throw new Error(`NDI-Quelle „${name}“ nicht gefunden`);
  ndiStop();
  const receiver = await g.receive({ source, colorFormat: g.ColorFormat.RGBX_RGBA, bandwidth: g.Bandwidth.Highest, allowVideoFields: false, name: 'ERYkit' });
  ndi.receiver = receiver;
  ndi.stats = { status: 'verbinde', source: name, w: 0, h: 0, fps: 0 };
  const id = ++ndi.run;
  const ctx = canvas.getContext('2d', { alpha: false });
  const swap = [g.FourCC.BGRA, g.FourCC.BGRX];
  let count = 0, since = performance.now(), latest = null;

  // Empfangen: immer nur das neueste Bild merken. Nach jedem Bild ausdrücklich Luft lassen
  // (setImmediate): Liegen schon Bilder bereit, kommt video() sofort zurück, und ohne Pause
  // käme die Seite nie mehr zum Zeichnen oder zu ihren Timern.
  (async () => {
    while (id === ndi.run) {
      let frame;
      try {
        frame = await receiver.video(1000);
      } catch {
        if (id !== ndi.run) break;
        ndi.stats.status = 'wartet auf Bild';
        ndi.stats.fps = 0;
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      if (id !== ndi.run) break;
      if (!canvas.isConnected || view.closed) { ndiStop(); break; } // Werkzeug wurde neu geladen
      if (frame && frame.data && frame.xres) {
        count++;
        const now = performance.now();
        if (now - since >= 1000) { ndi.stats.fps = Math.round(count * 1000 / (now - since)); count = 0; since = now; }
        ndi.stats.status = 'läuft';
        latest = frame;
      }
      await new Promise((r) => setImmediate(r));
    }
  })();

  // Zeichnen: höchstens einmal pro Bildschirm-Bild, im Takt des Werkzeug-Rahmens.
  // Ist das Werkzeug nicht zu sehen, ruht dessen requestAnimationFrame und damit das Zeichnen.
  const paint = () => {
    if (id !== ndi.run) return;
    if (latest && !view.frameElement?.hidden) { // nur zeichnen, wenn der Reiter des Werkzeugs offen ist
      const frame = latest;
      latest = null;
      try { draw(frame, canvas, ctx, swap.includes(frame.fourCC), view); } catch { /* Rahmen gerade weg */ }
    }
    view.requestAnimationFrame(paint);
  };
  view.requestAnimationFrame(paint);
}

function draw(frame, canvas, ctx, bgr, view) {
  const w = frame.xres, h = frame.yres, stride = frame.lineStrideBytes || w * 4, data = frame.data;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ndi.stats.w = w; ndi.stats.h = h;
  let bytes;
  if (stride === w * 4) {
    bytes = new Uint8ClampedArray(data.buffer, data.byteOffset, w * h * 4);
  } else { // Zeilen mit Füllbytes: dicht zusammenkopieren
    bytes = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) bytes.set(data.subarray(y * stride, y * stride + w * 4), y * w * 4);
  }
  // NDI liefert vormultipliziertes Alpha bzw. ein unbenutztes X-Byte. Auf der LED-Wall zählt nur
  // die Farbe, also alles deckend machen (sonst würde das Canvas die Farbe mit Alpha verrechnen).
  if (bytes.byteOffset % 4 === 0 && !bgr) {
    const px = new Uint32Array(bytes.buffer, bytes.byteOffset, w * h);
    for (let i = 0; i < px.length; i++) px[i] |= 0xff000000;
  } else {
    for (let i = 0; i < bytes.length; i += 4) {
      if (bgr) { const b = bytes[i]; bytes[i] = bytes[i + 2]; bytes[i + 2] = b; }
      bytes[i + 3] = 255;
    }
  }
  ctx.putImageData(new ImageData(bytes, w, h), 0, 0);
  canvas.dispatchEvent(new view.Event('ndiframe'));
}

const ndiOps = { sources: ndiSources, start: ndiStart, stop: async () => ndiStop(), stats: async () => ({ ...ndi.stats }) };

if (process.isMainFrame) {
  // Aufträge der Werkzeuge, vom Hauptprozess weitergereicht
  ipcRenderer.on('ndi:req', async (event, { id, op, args }) => {
    try {
      if (!ndiOps[op]) throw new Error('unbekannter Auftrag');
      ipcRenderer.send('ndi:res', { id, result: await ndiOps[op](...(args || [])) });
    } catch (err) {
      ipcRenderer.send('ndi:res', { id, error: String((err && err.message) || err) });
    }
  });
  window.addEventListener('pagehide', ndiStop);
}
const ndiCall = (op) => (...args) => ipcRenderer.invoke('ndi:call', op, args);

// ---------------------------------------------------------------- window.erykit

contextBridge.exposeInMainWorld('erykit', {
  outputs: {
    list: call('outputs:list'),
    read: call('outputs:read'),
    import: call('outputs:import'),
    onChange: on('outputs:changed'),
  },
  setups: { list: call('setups:list'), read: call('setups:read'), write: call('setups:write') },
  openFolder: call('folder:open'),
  arena: call('arena:api'),
  askMedia: call('media:ask'),
  ndi: { sources: ndiCall('sources'), start: ndiCall('start'), stop: ndiCall('stop'), stats: ndiCall('stats') },
  update: {
    get: call('update:get'),
    check: call('update:check'),
    appDownload: call('update:app-download'),
    appInstall: call('update:app-install'),
    toolsDownload: call('update:tools-download'),
    toolsApply: call('update:tools-apply'),
    onChange: on('update:changed'),
  },
});
