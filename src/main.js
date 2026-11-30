/* ERYkit – Hauptprozess.
 *
 * Die App ist eine dünne Hülle: Sie zeigt die Werkzeuge aus toolkit/ (über das eigene Schema
 * erykit://app/…) und gibt ihnen über preload.js genau die Dinge, die ein Browser nicht darf:
 * Arenas Advanced Output lesen, Projekte in Dokumente/ERYkit ablegen, NDI empfangen,
 * Arenas Webserver ansprechen, Updates laden. */

const { app, BrowserWindow, protocol, ipcMain, session, shell, systemPreferences, desktopCapturer, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const content = require('./content');
const updater = require('./updater');

const DEV = process.argv.includes('--dev');
const ORIGIN = 'erykit://app';
const LIVE = 'Aktueller Arena-Output';

protocol.registerSchemesAsPrivileged([
  { scheme: 'erykit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

let win = null;

// ---------------------------------------------------------------- Ordner

const docs = () => path.join(app.getPath('documents'), 'ERYkit');
const arenaDir = () => path.join(app.getPath('documents'), 'Resolume Arena');
const liveFile = () => path.join(arenaDir(), 'Preferences', 'AdvancedOutput.xml');
const folders = () => ({
  arenaPresets: path.join(arenaDir(), 'Presets', 'Advanced Output'),
  presets: path.join(docs(), 'presets'),   // XML von Kolleg*innen
  setups: path.join(docs(), 'setups'),     // gespeicherte Projekte
  examplePresets: path.join(content.root(), 'beispiele', 'presets'),
  exampleSetups: path.join(content.root(), 'beispiele', 'setups'),
});

/** Dateiname ohne Pfadteile, damit nur in den eigenen Ordnern gelesen und geschrieben wird. */
function safeName(name) {
  name = path.basename(String(name || '')).trim();
  if (!name || name.startsWith('.') || !/^[\w äöüÄÖÜß.\-()]+$/.test(name)) throw new Error('ungültiger Name');
  return name;
}

function listFiles(dir, ext) {
  try {
    return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(ext) && !f.startsWith('.') && !f.startsWith('_'))
      .map((f) => f.slice(0, -ext.length)).sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

// ---------------------------------------------------------------- Arena-Output (Advanced Output als XML)

/** Alle lesbaren Outputs; bei gleichem Namen gewinnt der erste: Arena, eigener Ordner, Beispiel. */
function outputs() {
  const f = folders(), found = new Map();
  if (fs.existsSync(liveFile())) found.set(LIVE, { file: liveFile(), origin: 'live' });
  for (const [dir, origin] of [[f.arenaPresets, 'preset'], [f.presets, 'eigen'], [f.examplePresets, 'beispiel']]) {
    for (const name of listFiles(dir, '.xml')) {
      if (!found.has(name)) found.set(name, { file: path.join(dir, name + '.xml'), origin });
    }
  }
  return found;
}

// Arena schreibt AdvancedOutput.xml neu, wenn man das Advanced-Output-Fenster schließt:
// dann sollen die Werkzeuge den neuen Stand von selbst bekommen.
let watcher = null, watchTimer = null;
function watchLive() {
  const dir = path.dirname(liveFile());
  if (watcher || !fs.existsSync(dir)) return;
  try {
    watcher = fs.watch(dir, (event, file) => {
      if (file && file !== 'AdvancedOutput.xml') return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => broadcast('outputs:changed'), 400);
    });
    watcher.on('error', () => { watcher = null; });
  } catch { watcher = null; }
}

/** Nachricht an das Fenster und alle Werkzeug-Rahmen darin */
function broadcast(channel, payload) {
  if (!win || win.isDestroyed()) return;
  for (const frame of win.webContents.mainFrame.framesInSubtree) {
    try { frame.send(channel, payload); } catch { /* Rahmen gerade geschlossen */ }
  }
}

// ---------------------------------------------------------------- Updates (App + Werkzeuge)

const updateInfo = () => ({ version: app.getVersion(), app: updater.info(), tools: content.info() });
const updateChanged = () => broadcast('update:changed', updateInfo());

async function checkUpdates() {
  await Promise.allSettled([updater.check(), content.check()]);
}

// ---------------------------------------------------------------- Schnittstelle für die Werkzeuge

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    // nur unsere eigenen Seiten dürfen die Schnittstelle benutzen
    if (!String(event.senderFrame?.url || '').startsWith(ORIGIN + '/')) throw new Error('nicht erlaubt');
    return fn(...args);
  });
}

function registerIpc() {
  handle('outputs:list', () => [...outputs()].map(([name, o]) => ({ name, origin: o.origin })));
  handle('outputs:read', (name) => {
    const o = outputs().get(String(name));
    if (!o) throw new Error(`„${name}“ nicht gefunden`);
    return { xml: fs.readFileSync(o.file, 'utf8'), origin: o.origin, mtime: fs.statSync(o.file).mtimeMs };
  });
  handle('outputs:import', (name, xml) => {
    const dir = folders().presets;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safeName(name) + '.xml'), String(xml), 'utf8');
  });

  handle('setups:list', () => {
    const f = folders(), own = listFiles(f.setups, '.txt');
    return [...own.map((name) => ({ name, example: false })),
      ...listFiles(f.exampleSetups, '.txt').filter((n) => !own.includes(n)).map((name) => ({ name, example: true }))];
  });
  handle('setups:read', (name) => {
    const f = folders(), file = safeName(name) + '.txt';
    const own = path.join(f.setups, file);
    return fs.readFileSync(fs.existsSync(own) ? own : path.join(f.exampleSetups, file), 'utf8');
  });
  handle('setups:write', (name, text) => {
    const dir = folders().setups;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safeName(name) + '.txt'), String(text), 'utf8');
  });
  handle('folder:open', () => {
    fs.mkdirSync(docs(), { recursive: true });
    return shell.openPath(docs());
  });

  // Arenas Webserver (Preferences → Webserver). Nur die REST-Schnittstelle, mit kurzer Wartezeit.
  handle('arena:api', async ({ host = '127.0.0.1', port = 8080, method = 'GET', path: apiPath = '', body } = {}) => {
    if (!/^[\w.-]{1,253}$/.test(host)) throw new Error('ungültiger Host');
    port = Number(port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ungültiger Port');
    if (!['GET', 'PUT', 'POST'].includes(method) || !/^\/api\/v1\/[\w\-/]*$/.test(apiPath)) throw new Error('ungültige Anfrage');
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await net.fetch(`http://${host}:${port}${apiPath}`, {
        method, signal: ctrl.signal,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Antworten können sehr groß sein (ganze Composition): nur kleine zurückgeben
      const text = Number(r.headers.get('content-length') || 0) < 20000 && method === 'GET' ? await r.text() : '';
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* kein JSON */ }
      return { ok: r.ok, status: r.status, json };
    } catch {
      return { ok: false, status: 0, json: null };
    } finally {
      clearTimeout(timer);
    }
  });

  // macOS fragt beim ersten Mal nach Mikrofon bzw. Kamera
  handle('media:ask', async (kind) => {
    if (process.platform !== 'darwin' || !['microphone', 'camera'].includes(kind)) return true;
    return systemPreferences.askForMediaAccess(kind);
  });

  // NDI empfängt die Hülle (Hauptrahmen, siehe preload.js); Aufträge der Werkzeuge reichen wir dorthin durch
  const waiting = new Map();
  let seq = 0;
  handle('ndi:call', (op, args) => new Promise((resolve, reject) => {
    if (!win || win.isDestroyed()) return reject(new Error('Fenster geschlossen'));
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('NDI antwortet nicht')); }, 15000);
    waiting.set(id, { resolve, reject, timer });
    win.webContents.mainFrame.send('ndi:req', { id, op: String(op), args });
  }));
  ipcMain.on('ndi:res', (event, { id, result, error }) => {
    if (event.senderFrame !== win?.webContents.mainFrame) return;
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    clearTimeout(w.timer);
    if (error) w.reject(new Error(error)); else w.resolve(result);
  });

  handle('update:get', () => updateInfo());
  handle('update:check', () => checkUpdates());
  handle('update:app-download', () => updater.download());
  handle('update:app-install', () => updater.install());
  handle('update:tools-download', () => content.download());
  handle('update:tools-apply', () => {
    win?.webContents.reloadIgnoringCache();
  });
}

// ---------------------------------------------------------------- Werkzeuge ausliefern (erykit://app/…)

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

function serve(request) {
  const url = new URL(request.url);
  if (url.host !== 'app') return new Response('nicht gefunden', { status: 404 });
  const root = content.root();
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(root, rel));
  if (file !== root && !file.startsWith(root + path.sep)) return new Response('nicht erlaubt', { status: 403 });
  try {
    const data = fs.readFileSync(file);
    return new Response(data, { headers: { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('nicht gefunden', { status: 404 });
  }
}

// ---------------------------------------------------------------- Fenster

function createWindow() {
  win = new BrowserWindow({
    width: 1560, height: 940, minWidth: 980, minHeight: 620,
    title: 'ERYkit', backgroundColor: '#0F1628', show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // sandbox aus: der Preload lädt das native NDI-Modul und zeichnet die Bilder direkt in die Seite
      // (spart pro Bild die Kopie über den Hauptprozess). Jedes Werkzeug läuft in einem eigenen Rahmen.
      sandbox: false,
      nodeIntegrationInSubFrames: true,
      // Auto-BPM muss weiterlaufen, auch wenn das Fenster im Hintergrund liegt
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  // Die App zeigt nur ihre eigenen Seiten; Links nach außen gehen in den Browser
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN + '/')) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-finish-load', () => {
    content.applied();
    updateChanged();
  });
  win.loadURL(ORIGIN + '/index.html');
  if (DEV) win.webContents.openDevTools({ mode: 'detach' });
}

function setupSession() {
  const ses = session.defaultSession;
  ses.protocol.handle('erykit', serve);
  const ours = (url) => String(url || '').startsWith(ORIGIN + '/');
  // Kamera, Mikrofon und Bildschirmaufnahme nur für unsere Seiten
  const allowed = ['media', 'clipboard-sanitized-write'];
  ses.setPermissionRequestHandler((wc, permission, done, details) => done(allowed.includes(permission) && ours(details.requestingUrl)));
  ses.setPermissionCheckHandler((wc, permission, origin) => allowed.includes(permission) && String(origin || '').startsWith('erykit://'));
  // „Fenster aufnehmen“: macOS zeigt seine eigene Auswahl (useSystemPicker)
  ses.setDisplayMediaRequestHandler(async (request, done) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['window', 'screen'] });
      done(sources.length ? { video: sources[0] } : {});
    } catch { done({}); }
  }, { useSystemPicker: true });
}

// ---------------------------------------------------------------- Start

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(async () => {
    content.init(updateChanged);
    updater.init(updateChanged);
    setupSession();
    registerIpc();
    createWindow();
    watchLive();
    checkUpdates();
    if (!app.isPackaged && process.env.ERYKIT_SELFTEST) require('./selftest').run(win, process.env.ERYKIT_SELFTEST);
  });
  app.on('window-all-closed', () => app.quit());
}
