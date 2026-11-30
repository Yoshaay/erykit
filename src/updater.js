/* App-Update über updates.schmalgsicht.de/erykit (electron-updater, „generic“), wie bei Schmalogames.
 *
 * Hier passiert nichts von allein: Beim Start wird nur nachgesehen, ob es eine neuere Version gibt.
 * Laden und Neustarten löst ausschließlich der Mensch per Knopf aus, damit sich während einer Show
 * nichts von selbst ändert. Die Adresse steht in package.json (build.publish). */

const { app } = require('electron');

let state = { state: 'idle' };
let notify = () => {};
let version = '';
let autoUpdater = null;

function set(next) {
  state = next;
  notify();
}

/** Verständliche Meldung statt des rohen Fehlertexts */
function describe(err) {
  const text = err instanceof Error ? err.message : String(err);
  if (/ENOTFOUND|ENETUNREACH|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ETIMEDOUT|ECONNREFUSED/.test(text)) {
    return 'Update-Server nicht erreichbar (kein Internet?)';
  }
  if (/404|latest-mac\.yml/.test(text)) return 'Auf dem Update-Server liegt keine Version';
  return text.split('\n')[0].slice(0, 200);
}

function init(onChange) {
  notify = onChange;
  if (!app.isPackaged) { // npm start: kein App-Update möglich
    state = { state: 'dev' };
    return;
  }
  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => set({ state: 'current' }));
  autoUpdater.on('update-available', (info) => {
    version = info.version;
    set({ state: 'available', version });
  });
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => set({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => set({ state: 'error', message: describe(err) }));
}

async function check() {
  if (!autoUpdater) return;
  if (['checking', 'downloading', 'ready'].includes(state.state)) return;
  try { await autoUpdater.checkForUpdates(); } catch { /* kommt über das 'error'-Ereignis an */ }
}

async function download() {
  if (!autoUpdater || state.state !== 'available') return;
  set({ state: 'downloading', version, percent: 0 });
  try { await autoUpdater.downloadUpdate(); } catch { /* siehe oben */ }
}

/** App beenden, Update einspielen, neu starten */
function install() {
  if (autoUpdater && state.state === 'ready') autoUpdater.quitAndInstall(false, true);
}

module.exports = { init, check, download, install, info: () => state };
