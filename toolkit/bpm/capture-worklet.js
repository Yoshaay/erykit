// Läuft im Audio-Thread: mischt den Eingang auf mono und gibt ihn blockweise an die Seite weiter.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(1024);
    this.fill = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const n = input[0].length, channels = input.length;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < channels; c++) s += input[c][i];
      this.block[this.fill++] = s / channels;
      if (this.fill === this.block.length) {
        this.port.postMessage(this.block.slice());
        this.fill = 0;
      }
    }
    return true;
  }
}
registerProcessor('erykit-capture', Capture);
