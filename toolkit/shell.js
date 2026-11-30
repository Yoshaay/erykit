// ERYkit – Hülle: Reiter für die Werkzeuge und der Update-Knopf.
// Jedes Werkzeug läuft in einem eigenen Rahmen und bleibt im Hintergrund aktiv
// (Auto-BPM soll weiterlaufen, während man im Wall-Visualizer arbeitet).

const TOOLS = [
  { id: 'wall', name: 'Wall-Visualizer', src: 'wall/index.html' },
  { id: 'bpm', name: 'Auto-BPM', src: 'bpm/index.html' },
];
const native = window.erykit || null;
const $ = (id) => document.getElementById(id);
const frames = new Map();
const loaded = new Set(); // Rahmen, deren Seite fertig geladen ist
let active = null;

function open(id) {
  const tool = TOOLS.find((t) => t.id === id) || TOOLS[0];
  if (!frames.has(tool.id)) {
    const frame = document.createElement('iframe');
    frame.src = tool.src;
    frame.title = tool.name;
    frame.allow = 'camera; microphone; display-capture; clipboard-write';
    frame.addEventListener('load', () => {
      loaded.add(tool.id);
      tell(tool.id);
      if (tool.id === active) frame.contentWindow.focus();
    });
    $('stage').append(frame);
    frames.set(tool.id, frame);
  }
  return tool.id;
}

// Einem Werkzeug sagen, ob es gerade zu sehen ist (der Visualizer verwirft sonst NDI-Bilder).
// WICHTIG: contentWindow erst nach dem Laden anfassen. Greift man vorher auf das noch leere Fenster
// eines frisch erzeugten Rahmens zu, lädt Electron den Preload (window.erykit) für die Seite nicht.
function tell(id) {
  if (loaded.has(id)) frames.get(id).contentWindow.postMessage({ erykit: 'aktiv', value: id === active }, location.origin);
}

function show(id) {
  active = open(id);
  for (const [tid, frame] of frames) { frame.hidden = tid !== active; tell(tid); }
  for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.id === active));
  localStorage.setItem('erykit.reiter', active);
  if (loaded.has(active)) frames.get(active).contentWindow.focus();
}

for (const tool of TOOLS) {
  const b = document.createElement('button');
  b.dataset.id = tool.id;
  b.setAttribute('role', 'tab');
  b.innerHTML = `<span></span><span class="badge"></span>`;
  b.firstChild.textContent = tool.name;
  b.onclick = () => show(tool.id);
  $('tabs').append(b);
}

// Werkzeuge melden einen kurzen Status für ihren Reiter (Auto-BPM: das aktuelle Tempo)
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || !event.data || event.data.erykit !== 'status') return;
  const id = [...frames].find(([tid, f]) => loaded.has(tid) && f.contentWindow === event.source)?.[0];
  const badge = id && $('tabs').querySelector(`[data-id="${id}"] .badge`);
  if (badge) badge.textContent = String(event.data.text || '').slice(0, 12);
});

// Auto-BPM gleich mitstarten, wenn es beim letzten Mal lief
if (localStorage.getItem('erykit.bpm.autostart') === '1') open('bpm');
show(localStorage.getItem('erykit.reiter') || TOOLS[0].id);

// ---------------------------------------------------------------- Updates

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) : '');

function renderUpdate(u) {
  const btn = $('update'), a = u.app, t = u.tools;
  $('stand').textContent = `App ${u.version} · Werkzeuge ${t.commit || '–'}${t.datum ? ' vom ' + day(t.datum) : ''}`;
  let label = '', action = null, busy = false;
  // Das App-Update geht vor: Es bringt immer auch aktuelle Werkzeuge mit
  if (a.state === 'available') { label = `App-Update ${a.version} laden`; action = native.update.appDownload; }
  else if (a.state === 'downloading') { label = `App-Update lädt … ${a.percent} %`; busy = true; }
  else if (a.state === 'ready') { label = 'Neu starten und Update einspielen'; action = confirmRestart; }
  else if (t.state === 'available') { label = 'Werkzeug-Update laden'; action = native.update.toolsDownload; }
  else if (t.state === 'downloading') { label = 'Werkzeug-Update lädt …'; busy = true; }
  else if (t.state === 'ready') { label = 'Neu laden: Update bereit'; action = native.update.toolsApply; }
  btn.hidden = !label;
  btn.textContent = label;
  btn.disabled = busy;
  btn.className = busy ? '' : 'primary';
  btn.onclick = action;
  const notes = [];
  if (a.state === 'error') notes.push('App-Update: ' + a.message);
  if (t.state === 'error') notes.push('Werkzeug-Update: ' + t.message);
  if (t.state === 'needs-app') notes.push(`Neue Werkzeuge brauchen App ${t.minShell} oder neuer.`);
  if (a.state === 'checking' || t.state === 'checking') notes.push('Suche nach Updates …');
  $('stand').title = [notes.join('\n'), 'Klicken: nach Updates suchen'].filter(Boolean).join('\n');
  $('stand').style.color = notes.length && !/Suche/.test(notes[0]) ? 'var(--err)' : '';
}

function confirmRestart() {
  if (confirm('ERYkit wird beendet und mit der neuen Version neu gestartet. Auto-BPM und NDI-Empfang laufen danach wieder an.')) native.update.appInstall();
}

if (native) {
  native.update.get().then(renderUpdate);
  native.update.onChange(renderUpdate);
  $('stand').onclick = () => native.update.check();
} else {
  $('stand').textContent = 'Browser-Ansicht (ohne App-Funktionen)';
}
