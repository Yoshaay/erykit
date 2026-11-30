// Auto-BPM: hört auf einem Audio-Eingang mit (üblich: BlackHole 2ch), erkennt das Tempo und stellt es
// in Resolume Arena über dessen Webserver ein. Ablauf wie im Python-Vorgänger auto_bpm.py:
//  - etwa jede Sekunde eine neue Schätzung aus den letzten 10 s Musik
//  - erst wenn 4 Schätzungen übereinstimmen, geht das Tempo an Arena
//  - bei einem Sprung von mehr als 2 BPM (neuer Song) zusätzlich Resync auf den Beat
//  - bei Stille passiert nichts, Arena behält das letzte Tempo
import { TempoTracker } from './tempo.js';

const native = window.erykit || null;
const $ = (id) => document.getElementById(id);
const KEY = 'erykit.bpm.';

const DEFAULTS = { host: '127.0.0.1', port: 8080, min: 75, max: 165, center: 125, snap: true, resync: true, latency: 40, device: '', autostart: false };
const cfg = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY + 'einstellungen') || '{}') };
const save = () => {
  localStorage.setItem(KEY + 'einstellungen', JSON.stringify(cfg));
  localStorage.setItem(KEY + 'autostart', cfg.autostart ? '1' : '0'); // liest die Hülle beim Start
};

// ---------------------------------------------------------------- Arena (REST über den Webserver)

async function arenaCall(method, path, body) {
  if (native) return native.arena({ host: cfg.host, port: cfg.port, method, path, body });
  try { // Browser-Ansicht beim Entwickeln
    const r = await fetch(`http://${cfg.host}:${cfg.port}${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { ok: r.ok, status: r.status, json: null };
  } catch { return { ok: false, status: 0, json: null }; }
}
const putComposition = (payload) => arenaCall('PUT', '/api/v1/composition', payload);
const setTempo = (bpm) => putComposition({ tempocontroller: { tempo: { value: Math.round(bpm * 100) / 100 } } });
const resync = () => putComposition({ tempocontroller: { resync: { value: true } } });

let arenaOk = null;
function showArena(ok, detail = '') {
  arenaOk = ok;
  $('arena').className = ok ? 'ok' : 'err';
  $('arena').textContent = ok ? `verbunden${detail ? ' · ' + detail : ''}` : `nicht erreichbar (Webserver an? Port ${cfg.port})`;
}
async function probeArena() {
  const r = await arenaCall('GET', '/api/v1/product');
  const p = r.json;
  showArena(r.status > 0, p && p.name ? `${p.name} ${[p.major, p.minor, p.micro].filter((v) => v !== undefined).join('.')}` : '');
}

// ---------------------------------------------------------------- Audio

let audio = null; // { ctx, stream, node }
let tracker = null, recent = [], sent = null, started = 0, timer = 0, resyncTimer = 0;

// ask = false: nur nachsehen, ohne die Mikrofon-Frage auszulösen (die kommt erst beim Starten)
async function listDevices(ask) {
  let devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  if (ask && devs.length && !devs[0].label) { // Namen gibt es erst nach der Mikrofon-Erlaubnis
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
    devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  }
  return devs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications');
}

function pickDevice(devs) {
  return devs.find((d) => d.label === cfg.device) || devs.find((d) => /blackhole/i.test(d.label)) || null;
}

async function fillDevices(ask = false) {
  const devs = (await listDevices(ask)).filter((d) => d.label);
  const pick = pickDevice(devs);
  $('device').replaceChildren(
    ...(pick ? [] : [new Option(devs.length ? '– Eingang wählen –' : '– Liste erscheint nach dem Starten –', '')]),
    ...devs.map((d) => new Option(d.label, d.deviceId)));
  if (pick) $('device').value = pick.deviceId;
  return { devs, pick };
}

function status(text, err = false) {
  $('status').textContent = text;
  $('status').classList.toggle('err', err);
}
function badge(text) { parent.postMessage({ erykit: 'status', text }, location.origin); }

async function start() {
  try {
    if (native && !(await native.askMedia('microphone'))) throw new Error('macOS erlaubt ERYkit kein Mikrofon: Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon');
    const { devs, pick } = await fillDevices(true);
    const dev = devs.find((d) => d.deviceId === $('device').value) || pick;
    if (!dev) throw new Error(devs.length ? 'Kein „BlackHole“-Eingang gefunden. Bitte oben einen Eingang wählen.' : 'Kein Audio-Eingang gefunden.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: dev.deviceId }, channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('capture-worklet.js');
    const node = new AudioWorkletNode(ctx, 'erykit-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCountMode: 'max' });
    const mute = new GainNode(ctx, { gain: 0 }); // der Knoten muss am Ausgang hängen, damit er läuft; zu hören ist nichts
    ctx.createMediaStreamSource(stream).connect(node).connect(mute).connect(ctx.destination);
    tracker = new TempoTracker(ctx.sampleRate, cfg.min, cfg.max, cfg.center);
    node.port.onmessage = (e) => tracker && tracker.feed(e.data);
    stream.getAudioTracks()[0].addEventListener('ended', () => stop('Audio-Eingang wurde getrennt', true));
    audio = { ctx, stream, node };
    cfg.device = dev.label;
    save();
    recent = []; sent = null; started = performance.now();
    timer = setInterval(tick, 1000);
    $('toggle').textContent = 'Stoppen';
    $('toggle').className = 'big on';
    status(`höre zu … (${dev.label}, ${ctx.sampleRate} Hz)`);
    badge('…');
    probeArena();
  } catch (e) {
    stop(e.name === 'NotAllowedError' ? 'Kein Zugriff auf das Mikrofon erlaubt.' : e.message, true);
  }
}

function stop(message = 'Aus', err = false) {
  clearInterval(timer);
  clearTimeout(resyncTimer);
  if (audio) {
    audio.stream.getTracks().forEach((t) => t.stop());
    audio.ctx.close().catch(() => {});
  }
  audio = null; tracker = null;
  $('toggle').textContent = 'Starten';
  $('toggle').className = 'primary big';
  $('bpm').textContent = '–';
  $('level').style.width = $('conf').style.width = '0';
  status(message, err);
  badge('');
}

// Einmal pro Sekunde: schätzen, entscheiden, an Arena schicken
async function tick() {
  if (!tracker) return;
  const loud = tracker.loudness();
  $('level').style.width = Math.min(100, Math.sqrt(loud) * 220) + '%';
  let bpm = null, conf = 0, note = '';
  if (loud < 0.003) {
    recent = [];
    note = 'Stille – warte auf Musik';
  } else if (performance.now() - started < 5000) {
    note = 'höre zu …';
  } else {
    ({ bpm, conf } = tracker.estimate());
    if (bpm && conf > 0.15) recent = [...recent, bpm].slice(-5);
  }
  $('conf').style.width = Math.round(conf * 100) + '%';
  $('bpm').textContent = bpm ? bpm.toFixed(1) : '–';

  let stable = null;
  if (recent.length >= 4) {
    const last = recent.slice(-4), mean = last.reduce((a, b) => a + b) / 4;
    const std = Math.sqrt(last.reduce((a, b) => a + (b - mean) ** 2, 0) / 4);
    if (std < 0.6) {
      const sorted = [...last].sort((a, b) => a - b);
      stable = (sorted[1] + sorted[2]) / 2; // Median
      if (cfg.snap && Math.abs(stable - Math.round(stable)) < 0.3) stable = Math.round(stable);
    }
  }

  if (stable !== null && (sent === null || Math.abs(stable - sent) >= 0.3)) {
    const bigChange = sent === null || Math.abs(stable - sent) > 2.0;
    const phase = bigChange && cfg.resync ? tracker.beatPhase(stable) : 0;
    const asked = performance.now();
    const r = await setTempo(stable);
    if (!tracker) return;
    if (r.status > 0) {
      sent = stable;
      if (arenaOk !== true) showArena(true);
      $('sent').textContent = `${sent} BPM`;
      if (bigChange && cfg.resync) { // auf den nächsten Schlag warten, dann Resync drücken
        const beat = 60 / stable, since = phase + cfg.latency / 1000 + (performance.now() - asked) / 1000;
        const wait = ((beat - since) % beat + beat) % beat;
        clearTimeout(resyncTimer);
        resyncTimer = setTimeout(() => resync(), wait * 1000);
      }
    } else showArena(false);
  }
  if (!note) note = sent ? `Arena läuft mit ${sent} BPM` : 'suche stabiles Tempo …';
  status(note);
  badge(sent ? String(sent) : bpm ? '~' + bpm.toFixed(0) : '…');
}

// ---------------------------------------------------------------- Bedienung

$('toggle').onclick = () => (audio ? stop() : start());
for (const k of ['host', 'port', 'min', 'max', 'center', 'latency']) {
  $(k).value = cfg[k];
  $(k).onchange = () => {
    const v = k === 'host' ? $(k).value.trim() : parseFloat($(k).value);
    if (k === 'host' ? !/^[\w.-]+$/.test(v) : !Number.isFinite(v)) return void ($(k).value = cfg[k]);
    cfg[k] = v;
    if (cfg.max <= cfg.min) { cfg.max = cfg.min + 10; $('max').value = cfg.max; }
    save();
    if (tracker) { tracker.bpmMin = cfg.min; tracker.bpmMax = cfg.max; tracker.center = cfg.center; }
    if (k === 'host' || k === 'port') probeArena();
  };
}
for (const k of ['snap', 'resync', 'autostart']) {
  $(k).checked = cfg[k];
  $(k).onchange = () => { cfg[k] = $(k).checked; save(); };
}
$('device').onchange = () => {
  cfg.device = $('device').selectedOptions[0]?.textContent || '';
  save();
  if (audio) { stop(); start(); }
};
navigator.mediaDevices.addEventListener('devicechange', () => { if (!audio) fillDevices().catch(() => {}); });

save();
probeArena();
if (cfg.autostart) start();
else fillDevices().catch(() => {});
