// Tempo-Erkennung über Spectral Flux + Autokorrelation.
// Aus dem Python-Werkzeug „Auto-BPM“ (auto_bpm.py, Klasse TempoTracker) übertragen. Eine Abweichung:
// estimate() wertet zusätzlich den Bass allein aus (LOW_WEIGHT), siehe dort. Mit LOW_WEIGHT = 0 liefert
// tools/test_tempo.mjs dieselben Zahlen wie das Original (Gegenprobe: tools/test_tempo.py).

export const HOP = 256;        // Samples pro Analyse-Schritt
export const WIN = 1024;       // FFT-Fenster
export const HISTORY_S = 10.0; // so viele Sekunden Musik fließen in jede Schätzung
const LOW_WEIGHT = 3;          // wie stark der Bass allein bei der Tempo-Wahl mitzählt

// FFT (Radix 2, in-place). re/im: Float64Array gleicher Länge (Zweierpotenz).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export class TempoTracker {
  constructor(sr, bpmMin = 75, bpmMax = 165, center = 125) {
    this.sr = sr;
    this.fps = sr / HOP;
    this.bpmMin = bpmMin; this.bpmMax = bpmMax; this.center = center;
    this.window = new Float64Array(WIN);
    for (let i = 0; i < WIN; i++) this.window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1)); // np.hanning
    this.buf = new Float32Array(WIN);
    this.prevSpec = null;
    this.n = Math.floor(HISTORY_S * this.fps);
    // Ringpuffer; pos zeigt auf den ältesten Wert
    this.env = new Float32Array(this.n);
    this.lowEnv = new Float32Array(this.n); // nur Bass, für die Beat-Phase
    this.rms = new Float32Array(this.n);
    this.pos = 0;
    const bins = WIN / 2 + 1;
    this.weight = new Float32Array(bins); // Bass (Kick) etwas stärker gewichten
    this.lowBins = 0;
    for (let k = 0; k < bins; k++) {
      const f = k * sr / WIN;
      this.weight[k] = f < 150 ? 3 : f < 4000 ? 1 : 0.5;
      if (f < 150) this.lowBins = k + 1;
    }
    this.pending = new Float32Array(0);
    this.re = new Float64Array(WIN);
    this.im = new Float64Array(WIN);
    this.spec = new Float64Array(bins);
  }

  /** Neue Samples (mono, Float32Array beliebiger Länge) verarbeiten. */
  feed(mono) {
    let data = mono;
    if (this.pending.length) {
      data = new Float32Array(this.pending.length + mono.length);
      data.set(this.pending); data.set(mono, this.pending.length);
    }
    let i = 0;
    for (; i + HOP <= data.length; i += HOP) this.step(data.subarray(i, i + HOP));
    this.pending = data.slice(i);
  }

  step(hop) {
    this.buf.copyWithin(0, HOP);
    this.buf.set(hop, WIN - HOP);
    const { re, im, spec } = this;
    for (let k = 0; k < WIN; k++) { re[k] = this.buf[k] * this.window[k]; im[k] = 0; }
    fft(re, im);
    const bins = spec.length;
    let flux = 0, lowFlux = 0, sq = 0;
    const prev = this.prevSpec;
    if (!prev) this.prevSpec = new Float64Array(bins);
    for (let k = 0; k < bins; k++) {
      const v = Math.log1p(100 * Math.hypot(re[k], im[k]));
      if (prev) {
        const d = v - prev[k];
        if (d > 0) { flux += this.weight[k] * d; if (k < this.lowBins) lowFlux += d; }
      }
      this.prevSpec[k] = v;
    }
    for (let k = 0; k < HOP; k++) sq += hop[k] * hop[k];
    this.env[this.pos] = flux;
    this.lowEnv[this.pos] = lowFlux;
    this.rms[this.pos] = Math.sqrt(sq / HOP);
    this.pos = (this.pos + 1) % this.n;
  }

  /** Ringpuffer in zeitlicher Reihenfolge (ältester Wert zuerst). */
  ordered(ring) {
    const out = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = ring[(this.pos + i) % this.n];
    return out;
  }

  loudness() {
    const k = Math.floor(2 * this.fps), r = this.ordered(this.rms);
    let s = 0;
    for (let i = this.n - k; i < this.n; i++) s += r[i];
    return s / k;
  }

  /** Hüllkurve minus gleitender Mittelwert (0,5 s), nur positive Anteile. */
  onsets(ring) {
    const e = this.ordered(ring), n = this.n, k = Math.floor(this.fps * 0.5);
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + e[i];
    const out = new Float64Array(n), shift = (k - 1) >> 1;
    for (let i = 0; i < n; i++) { // wie np.convolve(e, ones(k)/k, mode="same")
      const hi = Math.min(n - 1, i + shift), lo = Math.max(0, i + shift - k + 1);
      const local = hi >= lo ? (prefix[hi + 1] - prefix[lo]) / k : 0;
      out[i] = Math.max(e[i] - local, 0);
    }
    return out;
  }

  /** Autokorrelation einer Hüllkurve (auf 1 bei Versatz 0 normiert) als Funktion des Versatzes in Schritten. */
  autocorr(o, mean) {
    const n = this.n;
    let m = 1;
    while (m < 2 * n) m <<= 1; // Nullen anhängen, damit nichts umläuft
    const re = new Float64Array(m), im = new Float64Array(m);
    for (let i = 0; i < n; i++) re[i] = o[i] - mean;
    fft(re, im);
    for (let i = 0; i < m; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
    fft(re, im); // Leistungsspektrum ist reell und symmetrisch: Hin- und Rücktransformation sind bis auf 1/m gleich
    const acf0 = re[0] / m + 1e-12;
    const acf = new Float64Array(n);
    for (let i = 0; i < n; i++) acf[i] = re[i] / m / acf0;
    return (lag) => {
      const i = Math.floor(lag);
      if (i + 1 >= n) return 0;
      const f = lag - i;
      return acf[i] * (1 - f) + acf[i + 1] * f;
    };
  }

  /** Gibt { bpm, conf } zurück; bpm ist null, wenn nichts erkennbar ist. */
  estimate() {
    const o = this.onsets(this.env), n = this.n;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += o[i];
    mean /= n;
    let varSum = 0;
    for (let i = 0; i < n; i++) varSum += (o[i] - mean) ** 2;
    if (Math.sqrt(varSum / n) < 1e-6) return { bpm: null, conf: 0 };

    const acfAt = this.autocorr(o, mean);
    // Dasselbe nur für den Bass (weicht hier bewusst vom Python-Original ab): Laufen Hi-Hats auf Achteln
    // oder Sechzehnteln, passen auch schiefe Raster gut (drei Achtel = zwei Drittel des Tempos, z. B. 116
    // statt 174). Die Kick liegt aber nur auf dem echten Schlag, im Bass fallen die schiefen Raster durch.
    const low = this.onsets(this.lowEnv);
    let lowMean = 0, lowVar = 0;
    for (let i = 0; i < n; i++) lowMean += low[i];
    lowMean /= n;
    for (let i = 0; i < n; i++) lowVar += (low[i] - lowMean) ** 2;
    const lowAt = Math.sqrt(lowVar / n) < 1e-6 ? () => 0 : this.autocorr(low, lowMean);

    const count = Math.ceil((220 - 50) / 0.05 - 1e-9);
    const scores = new Float64Array(count);
    let j = 0;
    for (let c = 0; c < count; c++) {
      const b = 50 + c * 0.05, lag = 60 * this.fps / b;
      const s = acfAt(lag) + 0.5 * acfAt(2 * lag) + 0.25 * acfAt(4 * lag)
        + LOW_WEIGHT * (lowAt(lag) + 0.5 * lowAt(2 * lag) + 0.25 * lowAt(4 * lag));
      // Vorliebe für Tempi um "center" gegen Halb-/Doppeltempo-Fehler
      const prior = Math.exp(-0.5 * (Math.log2(b / this.center) / 0.6) ** 2);
      scores[c] = s * prior;
      if (scores[c] > scores[j]) j = c;
    }
    const peak = 50 + j * 0.05;
    let best = peak;
    if (j > 0 && j < count - 1) {
      const a = scores[j - 1], b = scores[j], c = scores[j + 1], den = a - 2 * b + c;
      if (den !== 0) best += 0.5 * (a - c) / den * 0.05;
    }
    while (best < this.bpmMin) best *= 2;
    while (best >= this.bpmMax) best /= 2;
    // Sicherheit: wie periodisch ist das Signal beim gefundenen Tempo
    const conf = Math.min(1, Math.max(0, acfAt(60 * this.fps / peak)));
    return { bpm: best, conf };
  }

  /** Sekunden seit dem letzten erkannten Schlag (bezogen aufs Pufferende). */
  beatPhase(bpm) {
    const all = this.onsets(this.lowEnv), len = Math.floor(4 * this.fps);
    const o = all.subarray(this.n - len);
    const period = 60 * this.fps / bpm;
    let bestOff = 0, best = -1;
    for (let off = 0; off < period; off += 0.5) {
      let s = 0;
      for (let x = len - 1 - off; x > 0; x -= period) s += o[Math.trunc(x)];
      if (s > best) { best = s; bestOff = off; }
    }
    return bestOff / this.fps;
  }
}
