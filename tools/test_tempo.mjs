// Prüft die Tempo-Erkennung an künstlicher Musik mit bekanntem Tempo.
//   node tools/test_tempo.mjs            Ergebnisse als JSON
// Mit dem Python-Original vergleichen: siehe tools/test_tempo.py
import { TempoTracker } from '../toolkit/bpm/tempo.js';

// Kick (tiefer Sinus mit Abklingen) auf jeder Viertel, Hi-Hat-Klick auf den Achteln; ohne Zufall,
// damit Python und JS exakt dasselbe Signal bekommen.
export function signal(sr, bpm, seconds) {
  const n = Math.floor(sr * seconds), out = new Float32Array(n), beat = 60 / bpm;
  for (let i = 0; i < n; i++) {
    const t = i / sr, tk = t % beat, th = t % (beat / 2);
    let v = Math.sin(2 * Math.PI * 55 * tk) * Math.exp(-tk * 18) * 0.8;
    v += Math.sin(2 * Math.PI * 6000 * th) * Math.exp(-th * 90) * 0.15;
    out[i] = v;
  }
  return out;
}

const results = [];
for (const [sr, bpm, range] of [[48000, 128, []], [44100, 96, []], [48000, 174, []], [48000, 174, [85, 190, 172]], [48000, 140.5, []]]) {
  const tr = new TempoTracker(sr, ...range);
  const sig = signal(sr, bpm, 14);
  for (let i = 0; i < sig.length; i += 1024) tr.feed(sig.subarray(i, i + 1024));
  const { bpm: est, conf } = tr.estimate();
  results.push({ sr, bpm, range, est: +est.toFixed(3), conf: +conf.toFixed(3), loud: +tr.loudness().toFixed(4), phase: +tr.beatPhase(est).toFixed(4) });
}
console.log(JSON.stringify(results));
