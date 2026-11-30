/* Die Werkzeuge (Ordner toolkit/) sind die zweite Schicht der App.
 *
 * Die App bringt einen Stand mit. Auf dem Update-Server liegt der jeweils neueste Stand aus GitHub
 * (dort gebaut von erykit-tools.timer). Gibt es einen neueren, zeigt die App einen Knopf; erst der
 * Klick lädt ihn nach userData/tools/<commit>/. Ohne Internet läuft die App mit dem letzten Stand.
 *
 * Geladen wird ein tar.gz, dessen SHA-256 in tools.json steht. Entpackt wird mit /usr/bin/tar. */

const { app, net } = require('electron');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FEED = 'https://updates.schmalgsicht.de/erykit/tools';
const BUNDLED = app.isPackaged ? path.join(process.resourcesPath, 'toolkit') : path.join(__dirname, '..', 'toolkit');
const STORE = () => path.join(app.getPath('userData'), 'tools');

let active = { dir: BUNDLED, version: null, source: 'app' };
let state = { state: 'idle' };
let offer = null; // tools.json vom Server, wenn neuer als der aktive Stand
let notify = () => {};

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const readVersion = (dir) => readJson(path.join(dir, 'version.json'));

/** 1 wenn a > b, -1 wenn a < b (Versionen wie 0.3.1) */
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}
const fitsShell = (v) => !v?.minShell || compareVersions(app.getVersion(), v.minShell) >= 0;
const newer = (a, b) => !!a?.datum && (!b?.datum || Date.parse(a.datum) > Date.parse(b.datum));

function set(next) {
  state = next;
  notify();
}

/** Beim Start: nachgeladenen Stand nehmen, wenn er neuer ist als der mitgelieferte und zur App passt. */
function init(onChange) {
  notify = onChange;
  const bundled = readVersion(BUNDLED);
  active = { dir: BUNDLED, version: bundled, source: 'app' };
  // Beim Entwickeln (npm start) immer den Ordner toolkit/ aus dem Projekt zeigen
  if (!app.isPackaged && process.env.ERYKIT_TOOLS !== 'server') return;
  const current = readJson(path.join(STORE(), 'current.json'));
  if (!current?.commit) return;
  const dir = path.join(STORE(), current.commit);
  const version = readVersion(dir);
  if (version && fs.existsSync(path.join(dir, 'index.html')) && newer(version, bundled) && fitsShell(version)) {
    active = { dir, version, source: 'server' };
  }
}

const root = () => active.dir;
const info = () => ({ ...state, commit: active.version?.commit || '', datum: active.version?.datum || '', source: active.source });

async function check() {
  if (state.state === 'checking' || state.state === 'downloading' || state.state === 'ready') return;
  set({ state: 'checking' });
  try {
    const r = await net.fetch(`${FEED}/tools.json`, { cache: 'no-store' });
    if (r.status === 404) return set({ state: 'current' });
    if (!r.ok) throw new Error(`Server antwortet mit ${r.status}`);
    const remote = await r.json();
    if (!remote.commit || !remote.file || !/^[0-9a-f]{64}$/.test(remote.sha256 || '')) throw new Error('tools.json unvollständig');
    if (!newer(remote, active.version)) return set({ state: 'current' });
    // Braucht der neue Stand eine neuere App, hilft nur das App-Update
    if (!fitsShell(remote)) return set({ state: 'needs-app', commit: remote.commit, minShell: remote.minShell });
    offer = remote;
    set({ state: 'available', next: remote.commit });
  } catch (err) {
    set({ state: 'error', message: describe(err) });
  }
}

function describe(err) {
  const text = err instanceof Error ? err.message : String(err);
  if (/ENOTFOUND|ENETUNREACH|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ETIMEDOUT|ECONNREFUSED/.test(text)) {
    return 'Update-Server nicht erreichbar (kein Internet?)';
  }
  return text.split('\n')[0].slice(0, 200);
}

const tar = (args) => new Promise((resolve, reject) => {
  execFile('/usr/bin/tar', args, (err) => (err ? reject(err) : resolve()));
});

async function download() {
  if (state.state !== 'available' || !offer) return;
  const remote = offer;
  set({ state: 'downloading', next: remote.commit });
  const store = STORE();
  const commit = String(remote.commit).replace(/[^0-9a-zA-Z]/g, '');
  const archive = path.join(store, `${commit}.tar.gz`);
  const target = path.join(store, commit);
  try {
    if (!commit || !/^[\w.-]+\.tar\.gz$/.test(remote.file)) throw new Error('ungültige Angaben in tools.json');
    fs.mkdirSync(store, { recursive: true });
    const r = await net.fetch(`${FEED}/${remote.file}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Download fehlgeschlagen (${r.status})`);
    const data = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash('sha256').update(data).digest('hex') !== remote.sha256) throw new Error('Prüfsumme stimmt nicht, Download verworfen');
    fs.writeFileSync(archive, data);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target);
    await tar(['-xzf', archive, '-C', target]);
    const version = readVersion(target);
    if (!version || version.commit !== remote.commit || !fs.existsSync(path.join(target, 'index.html'))) throw new Error('Archiv enthält nicht den erwarteten Stand');
    fs.writeFileSync(path.join(store, 'current.json'), JSON.stringify({ commit }));
    active = { dir: target, version, source: 'server' };
    offer = null;
    // ältere nachgeladene Stände wegräumen
    for (const name of fs.readdirSync(store)) {
      if (name !== commit && name !== 'current.json') fs.rmSync(path.join(store, name), { recursive: true, force: true });
    }
    set({ state: 'ready', next: commit });
  } catch (err) {
    fs.rmSync(target, { recursive: true, force: true });
    set({ state: 'error', message: describe(err) });
  } finally {
    fs.rmSync(archive, { force: true });
  }
}

/** Nach dem Neuladen des Fensters ist der neue Stand aktiv. */
function applied() {
  if (state.state === 'ready') set({ state: 'current' });
}

module.exports = { init, root, info, check, download, applied, BUNDLED };
