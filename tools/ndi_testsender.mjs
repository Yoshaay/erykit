// Sendet ein Testbild per NDI, um den Empfang in ERYkit ohne Arena zu prüfen.
//   node tools/ndi_testsender.mjs [breite] [höhe] [fps]     (Standard 2780 1024 60)
// Quelle heißt „<Rechner> (ERYkit Test)“. Links rot, Mitte grün, rechts blau, dazu ein
// weißer Balken, der einmal pro Sekunde durchs Bild läuft. Alpha ist absichtlich 0.
import grandi from 'grandi';

const [w = 2780, h = 1024, fps = 60] = process.argv.slice(2).map(Number);
grandi.initialize();
const sender = await grandi.send({ name: 'ERYkit Test', clockVideo: true });
const data = Buffer.alloc(w * h * 4);
const base = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (y * w + x) * 4, third = Math.floor(3 * x / w);
  base[i] = third === 0 ? 200 : 0; base[i + 1] = third === 1 ? 200 : 0; base[i + 2] = third === 2 ? 200 : 0; base[i + 3] = 0;
}
console.log(`Sende ${w}×${h} mit ${fps} fps als „ERYkit Test“. Beenden mit Ctrl+C.`);
let n = 0;
for (;;) {
  base.copy(data);
  const bx = Math.floor(((n % fps) / fps) * (w - 40));
  for (let y = 0; y < h; y++) data.fill(255, (y * w + bx) * 4, (y * w + bx + 40) * 4);
  await sender.video({ xres: w, yres: h, frameRateN: fps * 1000, frameRateD: 1000, pictureAspectRatio: w / h,
    fourCC: grandi.FourCC.RGBA, frameFormatType: grandi.FrameType.Progressive, lineStrideBytes: w * 4, data });
  n++;
}
