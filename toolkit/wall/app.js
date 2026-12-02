// Wall-Visualizer: Bühne in 3D, Walls aus dem Arena-Advanced-Output-Preset, Live-Bild auf den Walls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { TransformControls } from 'three/addons/TransformControls.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;

// ---------------------------------------------------------------- Zustand

const DEFAULTS = () => ({
  preset: null,
  umgebung: 'stadt',
  buehne: { breite: 16, tiefe: 10, hoehe: 1.5, dachhoehe: 9, ueberstand: 1, dach: true, seiten: true, rueckwand: true, pa: true, licht: true },
  publikum: { anzahl: 5000, dichte: 2 },
  foh: { an: true, abstand: null }, // abstand null = automatisch aus der Eventgröße
  pitch: 3.9,
  zeit: 21.5,
  look: 'nacht', // nacht (Modell tagsüber, Nachtblau abends) oder klassisch
  stil: 'zeichnung', // zeichnung (flach mit Verläufen) oder licht (beleuchtet mit Schatten)
  linien: true,  // Umrisslinien wie bei einer technischen Zeichnung
  richtung: 0,   // Himmelsrichtung, in die die Bühne blickt (0 = Norden, 90 = Osten …)
  walls: {},     // Slice-Name -> { x, y, z, dreh, pitch?, breite? }
  boxes: [],     // { name, x, y, z, breite, hoehe, tiefe }
  ansichten: [], // { name, pos: [x,y,z], ziel: [x,y,z] }
  vorschau: false, // Vorschau-Ausgänge (PVW) als Walls zeigen
});

let state = DEFAULTS();
let comp = { w: 1920, h: 1080 };
let slices = []; // aus dem Preset: { name, x, y, w, h }, links nach rechts

// Publikumsfläche: vorne etwas breiter als die Bühne, nach hinten 1 m pro m breiter (Fächer)
function layout() {
  const B = state.buehne, P = state.publikum;
  const front = 3; // Graben zwischen Bühnenkante und erster Reihe
  const wf = B.breite + 2 * B.ueberstand + 8;
  const area = Math.max(P.anzahl, 1) / Math.max(P.dichte, 0.1);
  const depth = -wf + Math.sqrt(wf * wf + 2 * area);
  const wb = wf + depth;
  const foh = state.foh.abstand ?? clamp(front + depth * 0.45, 16, 70);
  const radius = Math.max(wb / 2, front + depth, B.tiefe, foh + 6) + 20;
  return { front, wf, depth, wb, foh, radius };
}

// ---------------------------------------------------------------- Renderer & Szene

const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x000000, 150, 500);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 3000);
camera.position.set(0, 4, 28);

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 4, -5);
controls.enableDamping = true;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
controls.maxPolarAngle = 89 * DEG;

const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
const moon = new THREE.DirectionalLight(0x8899ff, 0);
moon.position.set(-40, 60, 30);
scene.add(hemi, sun, sun.target, moon);

const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { horizon: { value: new THREE.Color() }, zenith: { value: new THREE.Color() } },
  vertexShader: `varying vec3 vDir;
    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 horizon; uniform vec3 zenith; varying vec3 vDir;
    void main() { float t = pow(clamp(vDir.y, 0.0, 1.0), 0.55); gl_FragColor = vec4(mix(horizon, zenith, t), 1.0);
    #include <colorspace_fragment>
    }`,
}));
skyDome.renderOrder = -1;
scene.add(skyDome);

// Umrisslinien wie in einer technischen Zeichnung: Silhouetten (Tiefensprünge) kräftig, Kanten (Normalen) fein,
// in der Ferne ausgeblendet. Berechnet aus einem zweiten Bild mit Normalen und Tiefe.
const post = (() => {
  const beauty = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
  const normal = new THREE.WebGLRenderTarget(1, 1);
  normal.depthTexture = new THREE.DepthTexture(1, 1);
  const line = new THREE.Color();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: beauty.texture }, tNormal: { value: normal.texture }, tDepth: { value: normal.depthTexture },
      texel: { value: new THREE.Vector2() }, lineColor: { value: line }, near: { value: 0.1 }, far: { value: 3000 },
      fadeNear: { value: 60 }, fadeFar: { value: 300 }, strength: { value: 1 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tColor, tNormal, tDepth; uniform vec2 texel; uniform vec3 lineColor;
      uniform float near, far, fadeNear, fadeFar, strength; varying vec2 vUv;
      float invDepth(vec2 uv) { // 1/Abstand ist auf ebenen Flächen linear – so entstehen auf dem Boden keine falschen Linien
        float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
        return (far + near - z * (far - near)) / (2.0 * near * far);
      }
      vec3 nrm(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
      void main() {
        vec4 col = texture2D(tColor, vUv);
        float c = invDepth(vUv);
        vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
        float lap = abs(invDepth(vUv + dx) + invDepth(vUv - dx) - 2.0 * c) + abs(invDepth(vUv + dy) + invDepth(vUv - dy) - 2.0 * c);
        vec3 n = nrm(vUv);
        float creaseRaw = max(max(1.0 - dot(n, nrm(vUv + dx)), 1.0 - dot(n, nrm(vUv - dx))),
                              max(1.0 - dot(n, nrm(vUv + dy)), 1.0 - dot(n, nrm(vUv - dy))));
        // Tiefenkante nur bei echtem Sprung oder wenn sich auch die Fläche abknickt (sonst verschwindet der Fuß im Boden)
        float sil = smoothstep(0.04, 0.12, lap / c) * max(step(0.05, creaseRaw), smoothstep(0.3, 0.6, lap / c));
        float crease = smoothstep(0.12, 0.45, creaseRaw) * 0.5;
        float fade = 1.0 - smoothstep(fadeNear, fadeFar, 1.0 / c);
        float line = max(sil * 0.85, crease) * fade * strength;
        gl_FragColor = vec4(mix(col.rgb, lineColor, line), 1.0);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  return { beauty, normal, material, quadScene, quadCam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    normalMat: new THREE.MeshNormalMaterial(), line, size: new THREE.Vector2() };
})();

// Für Häuser und Bäume: im Normalen-Bild unten in die Bodennormale übergehen, damit am Fuß keine Linie entsteht
const GROUND_NORMALS = {};
function groundNormalMat(h) {
  if (GROUND_NORMALS[h]) return GROUND_NORMALS[h];
  const m = new THREE.MeshNormalMaterial();
  m.onBeforeCompile = (shader) => {
    shader.uniforms.blendH = { value: h };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGroundY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 gbPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          gbPos = instanceMatrix * gbPos;
        #endif
        vGroundY = (modelMatrix * gbPos).y;`);
    shader.fragmentShader = shader.fragmentShader
      // der Normalen-Shader bindet im Fragment-Teil kein <common> ein, deshalb vor <packing> deklarieren
      .replace('#include <packing>', 'uniform float blendH; varying float vGroundY;\n#include <packing>')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), normal, smoothstep(0.0, blendH, vGroundY)));`);
  };
  m.customProgramCacheKey = () => 'bodennormale' + h;
  return (GROUND_NORMALS[h] = m);
}

const envGroup = new THREE.Group();
const wallGroup = new THREE.Group();
scene.add(envGroup, wallGroup);

const tc = new TransformControls(camera, canvas);
tc.translationSnap = 0.05;
tc.rotationSnap = 5 * DEG;
scene.add(tc.getHelper());
tc.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value && !fly.active; });
tc.addEventListener('objectChange', onWallDragged);

function renderFrame() {
  if (!state.linien) { renderer.render(scene, camera); return; }
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (!size.equals(post.size)) {
    post.size.copy(size);
    post.beauty.setSize(size.x, size.y);
    post.normal.setSize(size.x, size.y);
    const px = Math.max(1, renderer.getPixelRatio()); // Linienstärke in Bildschirmpunkten, nicht in Gerätepixeln
    post.material.uniforms.texel.value.set(px / size.x, px / size.y);
  }
  post.material.uniforms.near.value = camera.near;
  post.material.uniforms.far.value = camera.far;
  post.material.uniforms.fadeNear.value = scene.fog.near * 0.6;
  post.material.uniforms.fadeFar.value = scene.fog.far * 0.8;
  renderer.setRenderTarget(post.beauty);
  renderer.render(scene, camera);
  // Normalen-Bild: ohne Himmel, Nebel, Gizmo und Schatten-Neuberechnung
  const bg = scene.background, fog = scene.fog, sky = skyDome.visible, gizmo = tc.getHelper().visible;
  scene.background = null; scene.fog = null; skyDome.visible = false; tc.getHelper().visible = false;
  const swapped = [];
  try {
    // nur Umgebung und Walls tauschen – der Gizmo verwaltet seine Materialien selbst und ist hier ohnehin ausgeblendet
    for (const group of [envGroup, wallGroup]) group.traverse((o) => {
      if (!o.isMesh) return;
      swapped.push([o, o.material]);
      o.material = (isFlat() && o.userData.groundNormal) || post.normalMat;
    });
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(post.normal);
    renderer.setClearColor(0x8080ff, 1);
    renderer.clear();
    renderer.render(scene, camera);
  } finally { // Szene in jedem Fall wiederherstellen
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.autoUpdate = true;
    for (const [o, mat] of swapped) o.material = mat;
    scene.background = bg; scene.fog = fog; skyDome.visible = sky; tc.getHelper().visible = gizmo;
  }
  renderer.setRenderTarget(null);
  renderer.render(post.quadScene, post.quadCam);
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

// ---------------------------------------------------------------- Materialien

// Zwei Looks: „nacht“ = tagsüber heller, leicht warmer Modell-Look, abends Nachtblau im Stil des Zeitbär-Entwurfs;
// „klassisch“ mit natürlichen Farben. Farben von Licht und Himmel hängen zusätzlich an der Tageszeit.
const LOOKS = {
  nacht: {
    mats: {
      wiese: 0x34557A, asphalt: 0x1B253E, platz: 0x25325A, beton: 0x222D4C, buehne: 0x0C111D, molton: 0x0A0E18,
      dach: 0x141C30, truss: 0x9AA6E8, pa: 0x161E34, gitter: 0x6F7991, zelt: 0xBEC7F9, holz: 0x3D3B8B,
      baum: 0x2E587E, box: 0x1C2640, ledback: 0x0A0E18, hallwand: 0x1B253E, halldecke: 0x0F1628, kopf: 0xBEC7F9,
      deck: 0x1C2640, pult: 0x141C30, lampe: 0x141C30,
    },
    facades: [0x2A3658, 0x33416A, 0x3D4C7A, 0x2E3A60, 0x46558A, 0x283252],
    glass: '#5a6378', lit: ['#F9A870', '#BEC7F9', '#EA9BC7'],
    // Publikum in Grautönen, den Farbton gibt die Tönung (nachts Lavendel, tags ein staubiges Lavendelgrau)
    crowd: [0xb8b8b8, 0xc8c8c8, 0xd6d6d6, 0xe6e6e6, 0xf2f2f2],
    tint: 0x8D9EF0,
    // Tagsüber: heller Modell-Look mit warmem Hauch, damit die Wall-Farben unverfälscht wirken
    day: {
      mats: {
        wiese: 0xD6D4CF, asphalt: 0xCAC8C3, platz: 0xDEDCD8, beton: 0xCFCDC8, buehne: 0x26252B, molton: 0x1B1A1F,
        dach: 0x34323A, truss: 0xEEEDEA, pa: 0x26252B, gitter: 0xB6B4AF, zelt: 0xFAFAF8, holz: 0xA5A29D,
        baum: 0xB3B9AA, box: 0x9A9893, ledback: 0x1B1A1F, hallwand: 0xCFCDC8, halldecke: 0xC5C3BE, kopf: 0xECEBE8,
        deck: 0x8A8883, pult: 0x3A383F, lampe: 0x2E2D33,
      },
      facades: [0xF4F3F1, 0xEAE9E6, 0xE0DFDB, 0xF8F7F5, 0xD8D6D2, 0xEDECE9],
      tint: 0xA7A1BF, groundLight: 0xA3A19C,
    },
    select: 0xF0894A, selectMain: 0xF9A870, hallBg: 0x0C111D, groundLight: 0x1C2640,
    line: [0x454C78, 0x24232A], // Umrisslinien [Nacht, Tag]: nachts gedämpftes Lavendel, tags fast schwarzes Grau
    // [Sonnenhöhe in Grad, Horizont, Zenit]
    sky: [[-90, 0x1B2440, 0x080C16], [-12, 0x1E2A4C, 0x0C111D], [-5, 0x3B3F7A, 0x111A33], [0, 0xE9937A, 0x3D3B8B],
      [5, 0xF5C2A0, 0x8A90D0], [14, 0xF2F1EF, 0xC2CCE2], [90, 0xF5F4F2, 0xB4C1DE]],
  },
  klassisch: {
    mats: {
      wiese: 0x6f8f5a, asphalt: 0x5c5f63, platz: 0x77797c, beton: 0x6a6c6f, buehne: 0x1d2025, molton: 0x111214,
      dach: 0x24272c, truss: 0xb8bcc2, pa: 0x232529, gitter: 0x9aa0a8, zelt: 0xeeeeea, holz: 0x6b4f37,
      baum: 0x48734a, box: 0x33373e, ledback: 0x111214, hallwand: 0x3a3d42, halldecke: 0x202226, kopf: 0xc9b29c,
      deck: 0x4a4d52, pult: 0x26282c, lampe: 0x222326,
    },
    facades: [0xd8d2c4, 0xc9c2b8, 0xa8b0b8, 0xb9a58f, 0x8d9399, 0xe3ddd3],
    glass: '#2b3440', lit: ['#ffd59a', '#ffd59a', '#cfe3ff'],
    crowd: [0x3c4048, 0x50555e, 0x6b6f78, 0x2f3a4a, 0x5a4f48, 0x7a7f88, 0x40464f],
    select: 0x94c01c, selectMain: 0xd8ff5a, hallBg: 0x0b0c0e, groundLight: 0x3a3a30,
    line: [0x66666c, 0x34363a],
    sky: [[-90, 0x141a2c, 0x04060c], [-12, 0x1c2440, 0x070b18], [-5, 0x3a4470, 0x111a35], [0, 0xf0a77e, 0x4a5a8a],
      [6, 0xf7cfa8, 0x7aa3d6], [15, 0xdfeaf5, 0x6fa8e0], [90, 0xe6eef7, 0x5f9be0]],
  },
};
const look = () => LOOKS[state.look] || LOOKS.nacht;
const isFlat = () => state.stil === 'zeichnung';

// Stil „Zeichnung“: unbeleuchtete Flächen. Häuser und Bäume haben unten die Bodenfarbe und gehen nach oben
// in ihre eigene Farbe über; nachts leuchten Fenster als Textur. Funktioniert nur ohne Licht sauber.
const GROUND = { color: { value: new THREE.Color() }, on: { value: 0 } };
const LIT = { map: { value: null }, amount: { value: 0 } };
function flatExtras(material, blend, windows = false) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      groundColor: GROUND.color, groundBlendOn: GROUND.on, groundBlendH: { value: blend }, litMap: LIT.map, litAmount: LIT.amount,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGroundY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 gbPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          gbPos = instanceMatrix * gbPos;
        #endif
        vGroundY = (modelMatrix * gbPos).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 groundColor; uniform float groundBlendOn; uniform float groundBlendH;
        uniform sampler2D litMap; uniform float litAmount; varying float vGroundY;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (groundBlendOn > 0.0) diffuseColor.rgb = mix(groundColor, diffuseColor.rgb, smoothstep(0.0, groundBlendH, vGroundY));
        ${windows ? 'diffuseColor.rgb += texture2D(litMap, vMapUv).rgb * litAmount;' : ''}`);
  };
  material.customProgramCacheKey = () => `flat${blend}${windows}`;
  return material;
}

// Materialien je nach Stil (beleuchtet oder flach); Farben setzt danach applyLook()
const MATS = {}, FACADES = [];
function makeMaterials() {
  const flat = isFlat();
  const m = (color, o = {}) => (flat
    ? new THREE.MeshBasicMaterial({ color, map: o.map ?? null, side: o.side ?? THREE.FrontSide, vertexColors: !!o.vertexColors })
    : new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...o }));
  const blend = (mat, h) => (flat ? flatExtras(mat, h) : mat);
  for (const old of [...Object.values(MATS), ...FACADES]) old.dispose();
  Object.assign(MATS, {
    wiese: m(0), asphalt: m(0), platz: m(0), beton: m(0), buehne: m(0), molton: m(0), dach: m(0),
    truss: m(0, { metalness: 0.6, roughness: 0.4 }), pa: m(0, { roughness: 0.6 }),
    gitter: m(0, { metalness: 0.5, roughness: 0.5 }), zelt: m(0), holz: blend(m(0), 4),
    baum: blend(m(0), 7), box: m(0), ledback: m(0), hallwand: m(0), halldecke: m(0), deck: m(0), pult: m(0),
    lampe: m(0, { roughness: 0.5 }),
    auswahl: new THREE.MeshBasicMaterial(), haupt: new THREE.MeshBasicMaterial(),
    koerper: m(0xffffff), kopf: m(0),
    masse: m(0xffffff, { vertexColors: true, roughness: 1 }),
  });
  FACADES.length = 0;
  for (let i = 0; i < 6; i++) {
    FACADES.push(flat ? flatExtras(new THREE.MeshBasicMaterial({ color: 0xffffff }), 16, true)
      : m(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.85 }));
  }
}

// Fassaden: ein Raster aus Fenstern, nachts leuchtet ein Teil davon
const FACADE_CELL = { w: 3.2, h: 3.4 }, FACADE_N = 8;
function facadeTextures(lk) {
  const S = 64, size = S * FACADE_N, r = rng(3);
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const day = mk(), lit = mk(), d = day.getContext('2d'), l = lit.getContext('2d');
  d.fillStyle = '#ffffff'; d.fillRect(0, 0, size, size);
  l.fillStyle = '#000000'; l.fillRect(0, 0, size, size);
  for (let y = 0; y < FACADE_N; y++) for (let x = 0; x < FACADE_N; x++) {
    const wx = x * S + 16, wy = y * S + 10, ww = 32, wh = 40;
    d.fillStyle = lk.glass; d.fillRect(wx, wy, ww, wh);
    if (r() < 0.38) { l.fillStyle = lk.lit[Math.floor(r() * lk.lit.length)]; l.fillRect(wx, wy, ww, wh); }
  }
  return [day, lit].map((c) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
}
let CROWD_COLORS = [];

function applyLook() {
  const lk = look();
  for (const [k, c] of Object.entries(lk.mats)) {
    MATS[k].color.setHex(c);
    MATS[k].userData.night = new THREE.Color(c); // Tag/Nacht-Paar zum Überblenden in applyTime
    MATS[k].userData.day = new THREE.Color(lk.day?.mats[k] ?? c);
  }
  for (const m of [MATS.koerper, MATS.masse]) {
    m.userData.night = new THREE.Color(lk.tint ?? 0xffffff);
    m.userData.day = new THREE.Color(lk.day?.tint ?? lk.tint ?? 0xffffff);
    m.color.copy(m.userData.night);
  }
  MATS.auswahl.color.setHex(lk.select);
  MATS.haupt.color.setHex(lk.selectMain);
  const [day, lit] = facadeTextures(lk);
  LIT.map.value?.dispose();
  LIT.map.value = lit;
  FACADES.forEach((m, i) => {
    m.map?.dispose();
    m.map = day;
    if (!isFlat()) m.emissiveMap = lit;
    m.color.setHex(lk.facades[i % lk.facades.length]);
    m.userData.night = m.color.clone();
    m.userData.day = new THREE.Color(lk.day?.facades[i % lk.day.facades.length] ?? lk.facades[i % lk.facades.length]);
    m.needsUpdate = true;
  });
  CROWD_COLORS = lk.crowd.map((c) => new THREE.Color(c));
}

function rng(seed) { // reproduzierbarer Zufall, damit die Szene bei jedem Neuaufbau gleich aussieht
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- Umgebung

function box(w, h, d, material, x, y, z, shadow = true) { // y = Unterkante
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  m.castShadow = m.receiveShadow = shadow;
  envGroup.add(m);
  return m;
}

function disposeGroup(g) {
  g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  g.clear();
}

function buildEnvironment() {
  disposeGroup(envGroup);
  const L = layout();
  ({ stadt: buildCity, halle: buildHall, wiese: buildMeadow })[state.umgebung](L);
  buildStage(L);
  buildCrowd(L);
  if (state.foh.an) buildFoh(L.foh);
  for (const b of state.boxes) box(b.breite, b.hoehe, b.tiefe, MATS.box, b.x, b.y, b.z);
  // Schatten und Nebel wachsen mit der Eventgröße
  const r = L.radius + 30;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 4 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.userData.dist = r * 1.6;
  scene.fog.near = r * 0.8;
  scene.fog.far = r * 2.6;
}

function ground(size, material, y = 0) {
  const g = new THREE.PlaneGeometry(size.w ?? size, size.d ?? size);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, material);
  m.position.y = y;
  m.receiveShadow = true;
  envGroup.add(m);
  return m;
}

function trees(points) {
  const n = points.length;
  if (!n) return;
  const r = rng(21);
  // Krone aus drei weichen Kugeln (Haupt + zwei Nebenkugeln), Stamm nach oben schlanker
  const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 4), MATS.baum, n * 4);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.28, 1, 10), MATS.holz, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  const parts = [[0, 0, 0, 1.6], [0.95, 0.35, 0.3, 1.2], [-0.85, 0.2, -0.45, 1.25], [0.1, 1.15, -0.1, 1.05]];
  points.forEach(([x, y, z, s], i) => {
    const h = 3.2 * s, rot = r() * Math.PI * 2, cs = Math.cos(rot), sn = Math.sin(rot);
    const shade = 0.86 + r() * 0.18;
    parts.forEach(([ox, oy, oz, rad], k) => {
      v.set(x + (ox * cs - oz * sn) * s, y + h + 1.1 * s + oy * s, z + (ox * sn + oz * cs) * s);
      sc.setScalar(rad * s);
      crown.setMatrixAt(i * 4 + k, m4.compose(v, q, sc));
      crown.setColorAt(i * 4 + k, c.setScalar(shade * (k === 3 ? 1.06 : k ? 0.95 : 1)));
    });
    trunk.setMatrixAt(i, m4.compose(v.set(x, y + h / 2 + 0.5 * s, z), q, sc.set(s, h + 1.0 * s, s)));
  });
  crown.castShadow = trunk.castShadow = crown.receiveShadow = true;
  crown.userData.groundNormal = groundNormalMat(7);
  trunk.userData.groundNormal = groundNormalMat(4);
  envGroup.add(crown, trunk);
}

function buildMeadow(L) {
  const r = rng(7), size = L.radius * 2 + 900;
  const hill = (x, z) => {
    const t = clamp((Math.hypot(x, z - L.depth / 3) - L.radius) / 50, 0, 1);
    return t * t * (6 + 4 * Math.sin(x * 0.045) + 4 * Math.cos(z * 0.04 + x * 0.015));
  };
  const geo = new THREE.PlaneGeometry(size, size, 140, 140);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, hill(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, MATS.wiese);
  m.receiveShadow = true;
  envGroup.add(m);
  const pts = [];
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2, d = L.radius + 6 + r() * 70;
    const x = Math.cos(a) * d, z = Math.sin(a) * d + L.depth / 3;
    pts.push([x, hill(x, z), z, 0.8 + r() * 0.7]);
  }
  trees(pts);
}

// Quader mit Fenstertextur, Fenstergröße unabhängig von der Hausgröße
function buildingGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const sx = [d, d, 0, 0, w, w];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    if (!sx[f]) { uv.setXY(i, 0.01, 0.01); continue; } // Dach: Wandfarbe
    uv.setXY(i, uv.getX(i) * sx[f] / (FACADE_CELL.w * FACADE_N), uv.getY(i) * h / (FACADE_CELL.h * FACADE_N));
  }
  return g;
}

function buildCity(L) {
  const r = rng(5), B = state.buehne;
  ground(L.radius * 2 + 900, MATS.asphalt);
  const xMax = Math.max(L.wb / 2, B.breite / 2 + B.ueberstand + 6) + 12;
  const zMin = -B.tiefe - 16, zMax = Math.max(L.front + L.depth, L.foh + 4) + 14;
  ground({ w: xMax * 2, d: zMax - zMin }, MATS.platz, 0.02).position.z = (zMin + zMax) / 2;

  // Häuserblöcke an allen vier Seiten des Platzes, mit Straßen dazwischen
  const row = (from, to, place) => {
    for (let a = from; a < to;) {
      const w = 10 + r() * 16, d = 12 + r() * 10, h = 10 + r() * 28;
      const m = new THREE.Mesh(buildingGeometry(w, h, d), FACADES[Math.floor(r() * FACADES.length)]);
      place(m, a + w / 2, d, h);
      m.castShadow = m.receiveShadow = true;
      m.userData.groundNormal = groundNormalMat(16);
      envGroup.add(m);
      a += w + (r() < 0.25 ? 10 : 0.4);
    }
  };
  row(-xMax - 26, xMax + 26, (m, a, d, h) => m.position.set(a, h / 2, zMin - d / 2));
  row(-xMax - 26, xMax + 26, (m, a, d, h) => m.position.set(a, h / 2, zMax + d / 2));
  row(zMin, zMax, (m, a, d, h) => { m.rotation.y = Math.PI / 2; m.position.set(-xMax - d / 2, h / 2, a); });
  row(zMin, zMax, (m, a, d, h) => { m.rotation.y = Math.PI / 2; m.position.set(xMax + d / 2, h / 2, a); });

  const pts = [];
  for (let z = zMin + 8; z < zMax - 4; z += 9) for (const sx of [-1, 1]) pts.push([sx * (xMax - 4), 0, z, 0.7 + r() * 0.3]);
  trees(pts);
}

function buildHall(L) {
  const B = state.buehne;
  const halfW = Math.max(L.wb / 2, B.breite / 2 + B.ueberstand + 8) + 6;
  const zBack = -B.tiefe - 6, zFront = Math.max(L.front + L.depth, L.foh + 4) + 8;
  const h = Math.max(B.dachhoehe + 5, 14), len = zFront - zBack, zMid = (zBack + zFront) / 2;
  ground({ w: halfW * 2, d: len }, MATS.beton).position.z = zMid;
  // Wände und Decke zeigen nur nach innen: von außen (Drohne) schaut man hinein
  const plane = (w, hh, x, y, z, ry, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hh), rx ? MATS.halldecke : MATS.hallwand);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    m.receiveShadow = true;
    envGroup.add(m);
  };
  plane(halfW * 2, h, 0, h / 2, zBack, 0);
  plane(halfW * 2, h, 0, h / 2, zFront, Math.PI);
  plane(len, h, -halfW, h / 2, zMid, Math.PI / 2);
  plane(len, h, halfW, h / 2, zMid, -Math.PI / 2);
  plane(halfW * 2, len, 0, h, zMid, 0, Math.PI / 2);
  for (let z = zBack + 6; z < zFront; z += 8) box(halfW * 2, 0.6, 0.4, MATS.truss, 0, h - 1.2, z, false);
}

function buildStage(L) {
  const B = state.buehne, W = B.breite, D = B.tiefe, H = B.hoehe, u = B.ueberstand, R = Math.max(B.dachhoehe, H + 2);
  const X = W / 2 + u, zF = u * 0.5, zB = -D - u * 0.5;
  box(W, H, D, MATS.buehne, 0, 0, -D / 2);
  box(W, 0.06, 0.06, MATS.truss, 0, H - 0.06, 0.03, false); // Bühnenkante
  if (B.rueckwand) box(2 * X, R, 0.15, MATS.molton, 0, 0, zB - 0.1);
  if (B.seiten) for (const sx of [-1, 1]) box(0.15, R, D + u, MATS.molton, sx * X, 0, -D / 2);
  if (B.dach) {
    for (const sx of [-1, 1]) for (const z of [zF, zB]) box(0.45, R, 0.45, MATS.truss, sx * X, 0, z);
    if (state.umgebung === 'halle') {
      for (const z of [zF, zB, -D / 2]) box(2 * X, 0.45, 0.45, MATS.truss, 0, R - 0.45, z);
      for (const sx of [-1, 1]) box(0.45, 0.45, D + u, MATS.truss, sx * X, R - 0.45, -D / 2);
    } else {
      box(2 * X + 0.8, 0.8, D + u + 0.8, MATS.dach, 0, R, -D / 2);
      box(2 * X + 0.8, 1.4, 0.2, MATS.molton, 0, R - 0.6, zF + 0.5);
    }
  }
  if (B.pa) {
    for (const sx of [-1, 1]) {
      const x = sx * (X + 1.4);
      let y = R - 1.4, z = zF + 0.9;
      box(1.3, 0.12, 0.7, MATS.truss, x, y, z, false);
      for (let i = 0; i < 10; i++) { // Line-Array, unten immer stärker angewinkelt
        const a = i * 2.2 * DEG, h = 0.34;
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.15, h, 0.6), MATS.pa);
        m.rotation.x = a;
        m.position.set(x, y - Math.cos(a) * h / 2, z - Math.sin(a) * h / 2);
        m.castShadow = true;
        envGroup.add(m);
        y -= Math.cos(a) * h;
        z -= Math.sin(a) * h;
      }
      // Aufhängung: zwei Stangen vom Bumper hoch zum Dach
      for (const dx of [-0.45, 0.45]) cyl(0.025, R - (R - 1.28), MATS.truss, x + dx, R - 1.28, zF + 0.9);
      // Bodenstack: zwei Subs, darauf Stange mit Topteil als Frontfill
      box(1.2, 0.9, 1.0, MATS.pa, x, 0, zF + 0.9);
      box(1.2, 0.9, 1.0, MATS.pa, x, 0.9, zF + 0.9);
      cyl(0.035, 1.1, MATS.truss, x, 1.8, zF + 0.9);
      tilted(0.55, 0.8, 0.45, MATS.pa, x, 3.2, zF + 0.95, 0.12);
    }
  }
  if (B.licht) stageLights(B, X, zF, H, R);
  box(L.wf, 1.1, 0.1, MATS.gitter, 0, 0, L.front - 0.9); // Wellenbrecher vor dem Graben
}

function cyl(r, h, material, x, y, z, rx = 0, rz = 0) { // y = Unterkante (bei rx/rz = 0)
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), material);
  m.position.set(x, y + h / 2, z);
  m.rotation.set(rx, 0, rz);
  m.castShadow = true;
  envGroup.add(m);
  return m;
}

// Moving Head: Sockel, Bügel, Kopf. hang = an der Traverse (Kopf unten), sonst auf dem Boden stehend
function movingHead(x, y, z, hang, tilt = 0.5, turn = 0) {
  const g = new THREE.Group();
  const add = (geo, px, py, pz, rx = 0) => {
    const m = new THREE.Mesh(geo, MATS.lampe);
    m.position.set(px, py, pz);
    m.rotation.x = rx;
    m.castShadow = true;
    g.add(m);
  };
  const s = hang ? -1 : 1;
  add(new THREE.BoxGeometry(0.38, 0.14, 0.32), 0, s * 0.07, 0);
  for (const dx of [-0.17, 0.17]) add(new THREE.BoxGeometry(0.04, 0.32, 0.08), dx, s * 0.3, 0);
  add(new THREE.CylinderGeometry(0.13, 0.1, 0.34, 14), 0, s * 0.42, 0, tilt);
  g.position.set(x, y, z);
  g.rotation.y = turn;
  envGroup.add(g);
}

function stageLights(B, X, zF, H, R) {
  const W = B.breite, D = B.tiefe;
  if (B.dach) {
    // Fronttraverse und Mitteltraverse, an Ketten vom Dach, mit hängenden Moving Heads
    for (const [tz, n] of [[zF - 0.5, 8], [-D * 0.45, 6]]) {
      const ty = R - 2;
      box(2 * X - 0.6, 0.32, 0.32, MATS.truss, 0, ty, tz, false);
      for (const sx of [-0.4, 0, 0.4]) cyl(0.015, 1.7, MATS.gitter, sx * W, ty + 0.32, tz);
      for (let i = 0; i < n; i++) movingHead(-W / 2 + 1 + i * (W - 2) / (n - 1), ty, tz, true, tz > -1 ? -0.5 : 0.3);
    }
  }
  // Seitliche Lichtstangen (Booms) mit drei Scheinwerfern zur Bühnenmitte
  for (const sx of [-1, 1]) {
    const bx = sx * (W / 2 - 0.5);
    cyl(0.04, 3.2, MATS.truss, bx, H, -1);
    box(0.5, 0.06, 0.5, MATS.truss, bx, H, -1, false);
    for (let k = 0; k < 3; k++) movingHead(bx - sx * 0.25, H + 1.2 + k * 0.9, -1, false, Math.PI / 2, -sx * Math.PI / 2);
  }
  // Floorspots vorne und Monitorboxen (Wedges) an der Bühnenkante
  for (const fx of [-0.42, -0.14, 0.14, 0.42]) movingHead(fx * W, H, -0.7, false, -0.2);
  for (const mx of [-0.3, -0.08, 0.08, 0.3]) tilted(0.7, 0.35, 0.5, MATS.pa, mx * W, H + 0.18, -0.35, -0.5);
  // Treppe hinten rechts
  for (let i = 0; i < 5; i++) box(1.2, H * (i + 1) / 5, 0.3, MATS.deck, W / 2 - 1, 0, -D - 0.15 - (4 - i) * 0.3);
}


// Publikum in ruhigen Blau-Lila-Tönen (Farben aus dem Look), damit es nicht von den Walls ablenkt

// Form der Publikumsfläche: Fächer mit welligem Rand. Liefert den Abstand zum Rand (innen > 0, außen < 0)
function crowdShape(L) {
  return (x, z) => {
    const dz = z - L.front;
    const half = (L.wf + dz) / 2 * (1 + 0.06 * Math.sin(dz * 0.21) + 0.05 * Math.sin(dz * 0.07 + 1));
    const back = L.depth * (1 - 0.18 * (x / (L.wb / 2)) ** 2) * (1 + 0.04 * Math.sin(x * 0.17));
    let d = Math.min(half - Math.abs(x), back - dz, dz - 0.4);
    if (state.foh.an) d = Math.min(d, Math.max(Math.abs(x) - 4.5, Math.abs(z - L.foh) - 4)); // Loch fürs FOH
    return d;
  };
}

// Eine Figur aus einem Stück: Körper mit Schultern, Hals und Kopf (gedrehtes Profil, wie eine Spielfigur)
function personGeometry() {
  const p = [[0, 0], [0.15, 0], [0.17, 0.4], [0.2, 0.85], [0.22, 1.12], [0.19, 1.22], [0.07, 1.3], [0.1, 1.36],
    [0.12, 1.44], [0.11, 1.52], [0.07, 1.58], [0, 1.6]];
  return new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 9);
}

function buildCrowd(L) {
  if (state.publikum.anzahl <= 0) return;
  const r = rng(11), shape = crowdShape(L);
  const c = new THREE.Color(), m4 = new THREE.Matrix4();
  const shade = (z) => 1 - 0.18 * clamp((z - L.front) / L.depth, 0, 1); // nach hinten etwas dunkler
  const grey = () => CROWD_COLORS[Math.floor(r() * CROWD_COLORS.length)];
  const avg = CROWD_COLORS.reduce((a, b) => a.add(b), new THREE.Color(0, 0, 0)).multiplyScalar(1 / CROWD_COLORS.length);

  // 1) Die Masse: Fläche auf Schulterhöhe, am Rand kurz und rund abfallend
  const x0 = -L.wb / 2 - 4, x1 = L.wb / 2 + 4, z0 = L.front, z1 = L.front + L.depth + 4;
  const step = Math.max(0.3, Math.sqrt((x1 - x0) * (z1 - z0)) / 360);
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.ceil((x1 - x0) / step), Math.ceil((z1 - z0) / step));
  geo.rotateX(-Math.PI / 2);
  geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), t = THREE.MathUtils.smoothstep(shape(x, z) - 1.5, -0.15, 0.9);
    const wave = 0.05 * Math.sin(x * 0.9 + z * 0.5) * Math.sin(z * 0.8 - x * 0.35);
    pos.setY(i, t > 0 ? Math.sqrt(t) * (1.22 + wave) : -0.2);
    c.copy(avg).multiplyScalar(shade(z));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mass = new THREE.Mesh(geo, MATS.masse);
  mass.receiveShadow = !isFlat();
  envGroup.add(mass);

  // 2) Köpfe auf der Masse (günstige Kugeln)
  const nHeads = Math.min(Math.round(state.publikum.anzahl * 0.6), 16000);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 10, 7), MATS.koerper, nHeads);
  let k = 0;
  for (let tries = 0; k < nHeads && tries < nHeads * 30; tries++) {
    const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
    if (shape(x, z) < 2.6) continue;
    heads.setMatrixAt(k, m4.makeTranslation(x, 1.34 + r() * 0.12, z));
    heads.setColorAt(k, c.copy(grey()).multiplyScalar(shade(z)));
    k++;
  }
  heads.count = k;

  // 3) Figuren nur dort, wo man sie einzeln sieht: am Rand der Masse und lose drumherum
  const people = [];
  const want = Math.min(4000, 200 + (L.wb + L.depth) * 10);
  for (let n = 0; n < want * 40 && people.length < want; n++) {
    const x = x0 - 12 + r() * (x1 - x0 + 24), z = z0 + r() * (z1 - z0 + 12), d = shape(x, z);
    if (d > 2.8 || r() > Math.exp(Math.min(0, d - 1) / 2.2)) continue; // dicht am Rand, nach außen lockerer
    if (state.foh.an && Math.abs(x) < 4.6 && Math.abs(z - L.foh) < 4.2) continue;
    people.push([x, z]);
  }
  const figures = new THREE.InstancedMesh(personGeometry(), MATS.koerper, people.length);
  people.forEach(([x, z], i) => {
    const s = 0.9 + r() * 0.2;
    figures.setMatrixAt(i, m4.makeScale(s, s, s).setPosition(x, 0, z));
    figures.setColorAt(i, c.copy(grey()).multiplyScalar(shade(z)));
  });
  heads.castShadow = figures.castShadow = !isFlat();
  figures.receiveShadow = !isFlat();
  envGroup.add(heads, figures);
}

function tilted(w, h, d, material, x, y, z, rx) { // Quader mit Neigung um die X-Achse (Pultflächen, Bildschirme)
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.castShadow = m.receiveShadow = true;
  envGroup.add(m);
  return m;
}

// FOH: Podest mit Geländer, Pagodenzelt, Ton- und Lichtpult, Absperrung rundherum (hinten offen)
function buildFoh(z) {
  const W = 6, D = 5, H = 0.4;
  box(W, H, D, MATS.deck, 0, 0, z);
  for (const sx of [-1, 1]) {
    for (let k = 0; k <= 5; k++) box(0.05, 1, 0.05, MATS.gitter, sx * (W / 2 - 0.05), H, z - D / 2 + k * (D / 5));
    box(0.06, 0.06, D, MATS.gitter, sx * (W / 2 - 0.05), H + 1, z);
  }
  for (let k = 0; k <= 6; k++) box(0.05, 1, 0.05, MATS.gitter, -W / 2 + k * (W / 6), H, z + D / 2 - 0.05);
  box(W, 0.06, 0.06, MATS.gitter, 0, H + 1, z + D / 2 - 0.05);
  // Pagodenzelt
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.09, 2.7, 0.09, MATS.truss, sx * 2.75, H, z + sz * 2.25);
  for (const sz of [-1, 1]) box(5.7, 0.35, 0.05, MATS.zelt, 0, H + 2.7, z + sz * 2.28);
  for (const sx of [-1, 1]) box(0.05, 0.35, 4.6, MATS.zelt, sx * 2.78, H + 2.7, z);
  // Drehen und Strecken direkt an der Geometrie, sonst verzerrt die Streckung das gedrehte Dach zur Raute
  const roofGeo = new THREE.ConeGeometry(4.05, 1.9, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.82);
  const roof = new THREE.Mesh(roofGeo, MATS.zelt);
  roof.position.set(0, H + 3.05 + 0.95, z);
  roof.castShadow = true;
  envGroup.add(roof);
  // Pulte: Unterbau, schräge Arbeitsfläche, zwei Bildschirme
  const desk = (x, w) => {
    box(w, 0.75, 0.8, MATS.pult, x, H, z - 0.6);
    tilted(w, 0.07, 0.9, MATS.box, x, H + 0.8, z - 0.55, 0.22);
    for (const sx of [-0.25, 0.25]) tilted(0.5, 0.34, 0.04, MATS.ledback, x + sx * w, H + 1.2, z - 1.0, -0.25);
  };
  desk(-1.1, 2.3);
  desk(1.5, 1.5);
  // Absperrung rundherum, hinten Durchgang
  const fx = 4.4, fz = 3.9, gh = 1.1;
  box(fx * 2, gh, 0.05, MATS.gitter, 0, 0, z - fz);
  for (const sx of [-1, 1]) {
    box(0.05, gh, fz * 2, MATS.gitter, sx * fx, 0, z);
    box(fx - 1.2, gh, 0.05, MATS.gitter, sx * (fx + 1.2) / 2, 0, z + fz);
  }
}

// ---------------------------------------------------------------- Videoquelle

const testCanvas = document.createElement('canvas');
const testCtx = testCanvas.getContext('2d');
const source = { kind: 'test', el: testCanvas, texture: null, w: 0, h: 0, stream: null };
const ledMaterial = new THREE.MeshBasicMaterial({ toneMapped: false });

function setTexture(tex, el, w, h) {
  if (source.texture) source.texture.dispose();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  Object.assign(source, { texture: tex, el, w, h });
  ledMaterial.map = tex;
  ledMaterial.needsUpdate = true;
  updateUVs();
  updateSrcInfo();
}

const SLICE_COLORS = ['#94C01C', '#1f6fd1', '#e0a31a', '#c0392b', '#8e44ad', '#16a085', '#d35400', '#2c3e50'];

function drawTestPattern(t) {
  const W = comp.w, H = comp.h;
  if (testCanvas.width !== W || testCanvas.height !== H) { testCanvas.width = W; testCanvas.height = H; }
  const c = testCtx;
  c.fillStyle = '#000';
  c.fillRect(0, 0, W, H);
  slices.forEach((s, i) => {
    c.fillStyle = SLICE_COLORS[i % SLICE_COLORS.length];
    c.fillRect(s.x, s.y, s.w, s.h);
    c.strokeStyle = 'rgba(0,0,0,.35)';
    c.lineWidth = 2;
    for (let x = s.x; x <= s.x + s.w; x += 64) { c.beginPath(); c.moveTo(x, s.y); c.lineTo(x, s.y + s.h); c.stroke(); }
    for (let y = s.y; y <= s.y + s.h; y += 64) { c.beginPath(); c.moveTo(s.x, y); c.lineTo(s.x + s.w, y); c.stroke(); }
    c.strokeStyle = '#fff';
    c.lineWidth = 4;
    c.strokeRect(s.x + 2, s.y + 2, s.w - 4, s.h - 4);
    c.save();
    c.translate(s.x + s.w / 2, s.y + s.h / 2);
    if (s.h > s.w * 1.8) c.rotate(-Math.PI / 2);
    const len = Math.max(s.w, s.h), short = Math.min(s.w, s.h);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `bold ${Math.min(short * 0.32, len / 8)}px Helvetica, Arial, sans-serif`;
    c.fillText(s.name, 0, -short * 0.08);
    c.font = `${Math.min(short * 0.16, len / 16)}px Helvetica, Arial, sans-serif`;
    c.fillText(`${s.w}×${s.h}`, 0, short * 0.22);
    c.restore();
  });
  // weißer Balken wandert über die ganze Composition: zeigt, ob die Walls zusammenhängend gemappt sind
  const bx = ((t * 0.25) % 1) * (W + 80) - 40;
  c.fillStyle = 'rgba(255,255,255,.9)';
  c.fillRect(bx, 0, 40, H);
}

function useTestPattern() {
  stopStream();
  source.kind = 'test';
  drawTestPattern(0);
  setTexture(new THREE.CanvasTexture(testCanvas), testCanvas, comp.w, comp.h);
  markSource('srcTest');
}

function stopStream() {
  if (source.stream) source.stream.getTracks().forEach((t) => t.stop());
  source.stream = null;
  if (source.kind === 'ndi') native.ndi.stop();
}

// NDI (nur in der ERYkit-App): Arenas Composition kommt direkt und in voller Größe an.
// Die App zeichnet jedes Bild in #ndiCanvas und meldet es mit dem Ereignis „ndiframe“.
const NDI_KEY = 'wallviz.ndi';
async function useNdi(name) {
  try {
    const list = await native.ndi.sources();
    if (!list.length) throw new Error('Keine NDI-Quelle gefunden. In Arena: Output → NDI einschalten.');
    const saved = localStorage.getItem(NDI_KEY);
    const pick = list.includes(name) ? name : list.includes(saved) ? saved : list.find((n) => /arena/i.test(n)) || list[0];
    stopStream();
    const el = $('ndiCanvas');
    await native.ndi.start(pick, 'ndiCanvas');
    source.kind = 'ndi';
    source.label = pick;
    setTexture(new THREE.CanvasTexture(el), el, el.width, el.height);
    resetCrop(); // das NDI-Bild ist die ganze Composition
    localStorage.setItem(NDI_KEY, pick);
    $('ndiSel').replaceChildren(...list.map((n) => new Option(n, n)));
    $('ndiSel').value = pick;
    markSource('srcNdi');
  } catch (e) {
    alert('NDI nicht möglich: ' + e.message);
  }
}
$('ndiCanvas').addEventListener('ndiframe', () => {
  if (source.kind !== 'ndi') return;
  const el = $('ndiCanvas');
  if (el.width !== source.w || el.height !== source.h) { // erstes Bild oder neue Composition-Größe
    setTexture(new THREE.CanvasTexture(el), el, el.width, el.height);
    resetCrop();
  }
  source.texture.needsUpdate = true;
});

async function useCapture() {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    stopStream();
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    source.stream = stream;
    source.kind = 'capture';
    stream.getVideoTracks()[0].addEventListener('ended', useTestPattern);
    setTexture(new THREE.VideoTexture(video), video, video.videoWidth, video.videoHeight);
    video.addEventListener('resize', () => { source.w = video.videoWidth; source.h = video.videoHeight; updateUVs(); updateSrcInfo(); });
    markSource('srcCapture');
    if (isFullCrop()) openCrop(); // neue Aufnahme: gleich den Ausschnitt wählen lassen
  } catch (e) {
    if (e.name !== 'NotAllowedError') alert('Aufnahme nicht möglich: ' + e.message);
  }
}

// Kamera-Eingang: NDI Virtual Input (oder die virtuelle Kamera von OBS) liefert Arenas Composition
// als Webcam, pixelgenau und ohne Ausschnitt. Die zuletzt gewählte Kamera wird gemerkt.
const CAM_KEY = 'wallviz.kamera';
async function listCams() {
  const cams = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  let devs = await cams();
  if (devs.length && !devs[0].label) { // Namen gibt es erst nach der Kamera-Erlaubnis
    (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop());
    devs = await cams();
  }
  return devs;
}

function fillCams(devs, activeId) {
  const sel = $('camSel');
  sel.replaceChildren(...devs.map((d) => new Option(d.label || 'Kamera', d.deviceId)));
  sel.value = activeId;
}

async function useCamera(deviceId) {
  try {
    const devs = await listCams();
    if (!devs.length) throw new Error('Keine Kamera gefunden. Läuft NDI Virtual Input bzw. die virtuelle Kamera von OBS?');
    const saved = localStorage.getItem(CAM_KEY);
    const pick = devs.find((d) => d.deviceId === deviceId) || devs.find((d) => d.label === saved)
      || devs.find((d) => /ndi/i.test(d.label)) || devs.find((d) => /obs|virtual|syphon/i.test(d.label)) || devs[0];
    const stream = await navigator.mediaDevices.getUserMedia({
      // resizeMode 'none': das Format der Kamera unverändert nehmen. Sonst rechnet Chrome jedes Bild
      // auf die Wunschgröße um (z. B. 1920×1080 -> 1920×1024), das kostet Leistung und verzerrt.
      video: { deviceId: { exact: pick.deviceId }, resizeMode: 'none', width: { ideal: comp.w || 1920 }, height: { ideal: comp.h || 1080 }, frameRate: { ideal: 60 } },
      audio: false,
    });
    stopStream();
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    source.stream = stream;
    source.kind = 'camera';
    source.label = pick.label || 'Kamera';
    stream.getVideoTracks()[0].addEventListener('ended', useTestPattern);
    setTexture(new THREE.VideoTexture(video), video, video.videoWidth, video.videoHeight);
    fitCameraCrop();
    video.addEventListener('resize', () => { source.w = video.videoWidth; source.h = video.videoHeight; fitCameraCrop(); });
    localStorage.setItem(CAM_KEY, pick.label);
    fillCams(devs, pick.deviceId);
    markSource('srcCam');
  } catch (e) {
    alert(e.name === 'NotAllowedError'
      ? 'Chrome darf nicht auf die Kamera zugreifen. Erlauben: Schloss-Symbol in der Adressleiste, und Systemeinstellungen → Datenschutz & Sicherheit → Kamera.'
      : 'Kamera nicht möglich: ' + e.message);
  }
}

function useFile(file) {
  stopStream();
  const url = URL.createObjectURL(file);
  if (file.type.startsWith('image/')) {
    const img = new Image();
    img.onload = () => { source.kind = 'file'; setTexture(new THREE.Texture(img), img, img.width, img.height); source.texture.needsUpdate = true; markSource(); };
    img.src = url;
  } else {
    const video = document.createElement('video');
    Object.assign(video, { src: url, loop: true, muted: true, playsInline: true });
    video.addEventListener('loadedmetadata', () => {
      video.play();
      source.kind = 'file';
      setTexture(new THREE.VideoTexture(video), video, video.videoWidth, video.videoHeight);
      markSource();
    }, { once: true });
  }
}

function markSource(id) {
  for (const b of ['srcTest', 'srcNdi', 'srcCam', 'srcCapture']) $(b).classList.toggle('on', b === id);
  $('camRow').hidden = id !== 'srcCam';
  $('ndiRow').hidden = id !== 'srcNdi';
}

// Ausschnitt der Quelle in Quellpixeln (z. B. nur Arenas Output-Monitor aus dem ganzen Fenster)
const cropRect = { x: 0, y: 0, w: 0, h: 0 };
const isFullCrop = () => !cropRect.w || (cropRect.x === 0 && cropRect.y === 0 && cropRect.w === source.w && cropRect.h === source.h);
function crop() {
  if (!cropRect.w) return { x: 0, y: 0, w: source.w, h: source.h };
  return cropRect;
}
function setCrop(x, y, w, h) {
  Object.assign(cropRect, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  updateUVs();
  updateSrcInfo();
}
function resetCrop() { setCrop(0, 0, source.w, source.h); }

// Das Kamerabild ist die ganze Composition. Virtuelle Kameras (NDI Virtual Input, OBS) liefern aber
// meist 16:9 und passen eine anders geformte Composition mit schwarzen Balken ein. Die Balken
// schneiden wir weg: mittiger Ausschnitt im Seitenverhältnis der Composition.
function fitCameraCrop() {
  const a = comp.w / comp.h, sa = source.w / source.h;
  if (!source.w || !source.h || Math.abs(a - sa) < 0.01) return resetCrop();
  if (a > sa) { const h = source.w / a; setCrop(0, (source.h - h) / 2, source.w, h); }
  else { const w = source.h * a; setCrop((source.w - w) / 2, 0, w, source.h); }
}

function updateSrcInfo() {
  const k = { test: 'Testbild', capture: 'Fenster-Aufnahme', file: 'Datei', camera: source.label, ndi: 'NDI' }[source.kind];
  const c = crop();
  const warn = c.h && Math.abs(c.w / c.h - comp.w / comp.h) > 0.01 ? ` – Seitenverhältnis weicht von der Composition (${comp.w}×${comp.h}) ab` : '';
  $('srcInfo').textContent = `${k}: ${source.w}×${source.h} px, genutzt ${c.w}×${c.h}${warn}`;
}

// Kleine Vorschau der Quelle mit Ausschnitt und Slices
const pv = $('srcPreview').getContext('2d');
function drawSourceWithSlices(ctx, ox, oy, s) {
  try { ctx.drawImage(source.el, ox, oy, source.w * s, source.h * s); } catch { return; }
  const c = crop();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#94C01C';
  for (const sl of slices) {
    ctx.strokeRect(ox + (c.x + sl.x / comp.w * c.w) * s, oy + (c.y + sl.y / comp.h * c.h) * s, sl.w / comp.w * c.w * s, sl.h / comp.h * c.h * s);
  }
}
function drawPreview() {
  const cw = pv.canvas.width, ch = pv.canvas.height;
  pv.fillStyle = '#000';
  pv.fillRect(0, 0, cw, ch);
  if (!source.w) return;
  const s = Math.min(cw / source.w, ch / source.h);
  drawSourceWithSlices(pv, (cw - source.w * s) / 2, (ch - source.h * s) / 2, s);
}

// ---------------------------------------------------------------- Großer Ausschnitt-Editor

const cm = { open: false, zoom: 1, px: 0, py: 0, drag: null };
const cc = $('cropCanvas'), cctx = cc.getContext('2d');

function openCrop() {
  if (!source.w) return;
  if (!cropRect.w) resetCrop();
  cm.open = true;
  $('cropModal').hidden = false;
  requestAnimationFrame(() => { // erst nach dem Einblenden hat das Canvas seine Größe
    fitCropCanvas();
    const W = cc.width, H = cc.height;
    cm.zoom = Math.min(W / source.w, H / source.h) * 0.94;
    cm.px = (W - source.w * cm.zoom) / 2;
    cm.py = (H - source.h * cm.zoom) / 2;
  });
}
function closeCrop() { cm.open = false; cm.drag = null; $('cropModal').hidden = true; }

function fitCropCanvas() {
  const dpr = devicePixelRatio || 1, w = Math.round(cc.clientWidth * dpr), h = Math.round(cc.clientHeight * dpr);
  if (cc.width !== w || cc.height !== h) { cc.width = w; cc.height = h; }
}

function drawCrop() {
  fitCropCanvas();
  const W = cc.width, H = cc.height, z = cm.zoom, c = crop();
  cctx.fillStyle = '#0b0c0e';
  cctx.fillRect(0, 0, W, H);
  cctx.imageSmoothingEnabled = z < 2; // beim Reinzoomen echte Pixel zeigen
  drawSourceWithSlices(cctx, cm.px, cm.py, z);
  const x = cm.px + c.x * z, y = cm.py + c.y * z, w = c.w * z, h = c.h * z;
  cctx.fillStyle = 'rgba(0,0,0,.62)'; // alles außerhalb abdunkeln
  cctx.fillRect(0, 0, W, y);
  cctx.fillRect(0, y + h, W, H - y - h);
  cctx.fillRect(0, y, x, h);
  cctx.fillRect(x + w, y, W - x - w, h);
  cctx.strokeStyle = '#94C01C';
  cctx.lineWidth = 2 * devicePixelRatio;
  cctx.strokeRect(x, y, w, h);
  const hs = 5 * devicePixelRatio;
  cctx.fillStyle = '#94C01C';
  for (const [hx, hy] of [[x, y], [x + w / 2, y], [x + w, y], [x, y + h / 2], [x + w, y + h / 2], [x, y + h], [x + w / 2, y + h], [x + w, y + h]]) {
    cctx.fillRect(hx - hs, hy - hs, hs * 2, hs * 2);
  }
  $('cropNums').textContent = `x ${c.x} · y ${c.y} · ${c.w}×${c.h} px`;
}

const toSrc = (e) => {
  const r = cc.getBoundingClientRect(), k = cc.width / r.width;
  return [((e.clientX - r.left) * k - cm.px) / cm.zoom, ((e.clientY - r.top) * k - cm.py) / cm.zoom];
};

cc.addEventListener('contextmenu', (e) => e.preventDefault());
cc.addEventListener('pointerdown', (e) => {
  cc.setPointerCapture(e.pointerId);
  if (e.button === 2 || e.button === 1) { cm.drag = { pan: true, sx: e.clientX, sy: e.clientY, px: cm.px, py: cm.py }; return; }
  const [sx, sy] = toSrc(e), c = { ...crop() }, tol = 9 * devicePixelRatio / cm.zoom;
  const near = (a, b) => Math.abs(a - b) < tol;
  const inY = sy > c.y - tol && sy < c.y + c.h + tol, inX = sx > c.x - tol && sx < c.x + c.w + tol;
  const edges = {
    l: inY && near(sx, c.x), r: inY && near(sx, c.x + c.w),
    t: inX && near(sy, c.y), b: inX && near(sy, c.y + c.h),
  };
  if (edges.l || edges.r || edges.t || edges.b) cm.drag = { edges, start: c };
  else if (sx > c.x && sx < c.x + c.w && sy > c.y && sy < c.y + c.h) cm.drag = { move: true, sx, sy, start: c };
  else cm.drag = { create: true, ax: sx, ay: sy };
});
cc.addEventListener('pointermove', (e) => {
  const d = cm.drag;
  if (!d) return;
  if (d.pan) { const k = cc.width / cc.getBoundingClientRect().width; cm.px = d.px + (e.clientX - d.sx) * k; cm.py = d.py + (e.clientY - d.sy) * k; return; }
  let [sx, sy] = toSrc(e);
  sx = clamp(sx, 0, source.w); sy = clamp(sy, 0, source.h);
  const aspect = $('cropAspect').checked ? comp.w / comp.h : null;
  if (d.move) {
    const s = d.start;
    setCrop(clamp(s.x + sx - d.sx, 0, source.w - s.w), clamp(s.y + sy - d.sy, 0, source.h - s.h), s.w, s.h);
  } else if (d.create) {
    let w = sx - d.ax, h = sy - d.ay;
    if (aspect) h = Math.sign(h || 1) * Math.abs(w) / aspect;
    setCrop(Math.min(d.ax, d.ax + w), Math.min(d.ay, d.ay + h), Math.abs(w), Math.abs(h));
  } else {
    const s = d.start, E = d.edges;
    let l = s.x, t = s.y, r = s.x + s.w, b = s.y + s.h;
    if (E.l) l = Math.min(sx, r - 4);
    if (E.r) r = Math.max(sx, l + 4);
    if (E.t) t = Math.min(sy, b - 4);
    if (E.b) b = Math.max(sy, t + 4);
    if (aspect) {
      if (E.l || E.r) { const h = (r - l) / aspect; if (E.t) t = b - h; else b = t + h; }
      else { const w = (b - t) * aspect; if (E.l) l = r - w; else r = l + w; }
    }
    setCrop(l, t, r - l, b - t);
  }
});
cc.addEventListener('pointerup', () => { cm.drag = null; });
cc.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = cc.getBoundingClientRect(), k = cc.width / r.width;
  const mx = (e.clientX - r.left) * k, my = (e.clientY - r.top) * k;
  const f = Math.exp(-e.deltaY * 0.0015), z = clamp(cm.zoom * f, 0.05, 40);
  cm.px = mx - (mx - cm.px) * z / cm.zoom;
  cm.py = my - (my - cm.py) * z / cm.zoom;
  cm.zoom = z;
}, { passive: false });

function cropKey(e) {
  if (e.key === 'Escape' || e.key === 'Enter') { closeCrop(); return true; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return false;
  e.preventDefault();
  const step = e.shiftKey ? 10 : 1, c = { ...crop() };
  if (e.altKey) setCrop(c.x, c.y, Math.max(4, c.w + dir[0] * step), Math.max(4, c.h + dir[1] * step));
  else setCrop(clamp(c.x + dir[0] * step, 0, source.w - c.w), clamp(c.y + dir[1] * step, 0, source.h - c.h), c.w, c.h);
  return true;
}

// ---------------------------------------------------------------- Walls

const wallMeshes = new Map(); // Name -> Group(back, screen, frame)

function wallSize(s) {
  const w = state.walls[s.name] || {};
  if (w.breite) return { w: w.breite, h: w.breite * s.h / s.w };
  if (w.hoehe) return { w: w.hoehe * s.w / s.h, h: w.hoehe };
  const p = (w.pitch || state.pitch) / 1000;
  return { w: s.w * p, h: s.h * p };
}

function autoPlace() {
  const missing = slices.filter((s) => !state.walls[s.name]);
  if (!missing.length) return;
  const gap = 0.5, sizes = missing.map(wallSize);
  const total = sizes.reduce((a, s) => a + s.w, 0) + gap * (missing.length - 1);
  let x = -total / 2;
  missing.forEach((s, i) => {
    state.walls[s.name] = { x: round(x + sizes[i].w / 2), y: round(state.buehne.hoehe + 0.5), z: round(-state.buehne.tiefe + 0.6), dreh: 0 };
    x += sizes[i].w + gap;
  });
}

function buildWalls() {
  tc.detach();
  disposeGroup(wallGroup);
  wallMeshes.clear();
  autoPlace();
  for (const s of slices) {
    const { w, h } = wallSize(s);
    const p = state.walls[s.name];
    const g = new THREE.Group();
    g.name = s.name;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.08), MATS.ledback);
    back.position.set(0, h / 2, 0);
    back.castShadow = back.receiveShadow = true;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), ledMaterial);
    screen.position.set(0, h / 2, 0.045);
    screen.userData.slice = s;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, h + 0.3, 0.02), MATS.auswahl);
    frame.position.set(0, h / 2, -0.06);
    frame.visible = false;
    g.add(back, screen, frame);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = (p.dreh || 0) * DEG;
    wallGroup.add(g);
    wallMeshes.set(s.name, g);
  }
  updateUVs();
  for (const n of [...sel]) if (!wallMeshes.has(n)) sel.delete(n);
  if (!wallMeshes.has(primary)) primary = [...sel].pop() ?? null;
  refreshSelection();
}

// Jede Wall zeigt ihren Ausschnitt der Composition (InputRect aus dem Preset), umgerechnet auf die Quelle mit Crop
function updateUVs() {
  if (!source.w) return;
  const c = crop();
  const U = (x) => (c.x + x / comp.w * c.w) / source.w;
  const V = (y) => 1 - (c.y + y / comp.h * c.h) / source.h;
  for (const g of wallMeshes.values()) {
    const screen = g.children[1], s = screen.userData.slice;
    const u0 = U(s.x), u1 = U(s.x + s.w), v0 = V(s.y), v1 = V(s.y + s.h);
    const uv = screen.geometry.attributes.uv;
    uv.setXY(0, u0, v0); uv.setXY(1, u1, v0); uv.setXY(2, u0, v1); uv.setXY(3, u1, v1);
    uv.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- Auswahl, Transform & Ausrichten

const sel = new Set();
let primary = null; // zuletzt geklickte Wall: an ihr hängt der Gizmo, an ihr richten sich die anderen aus
const last = { pos: new THREE.Vector3(), rot: 0 };

function select(name, add = false) {
  if (!add) sel.clear();
  if (name && add && sel.has(name)) {
    sel.delete(name);
    if (primary === name) primary = [...sel].pop() ?? null;
  } else if (name) {
    sel.add(name);
    primary = name;
  } else if (!add) primary = null;
  refreshSelection();
}

function refreshSelection() {
  for (const [n, g] of wallMeshes) {
    g.children[2].visible = sel.has(n);
    g.children[2].material = n === primary ? MATS.haupt : MATS.auswahl;
  }
  const g = primary && wallMeshes.get(primary);
  if (g) { tc.attach(g); last.pos.copy(g.position); last.rot = g.rotation.y; } else tc.detach();
  $('selNone').hidden = sel.size > 0;
  $('alignBox').hidden = sel.size === 0;
  $('selForm').hidden = !g;
  $('selCount').textContent = sel.size > 1 ? `${sel.size} Walls ausgewählt, ausgerichtet wird an „${primary}“ (hell umrandet).` : '1 Wall ausgewählt.';
  for (const b of document.querySelectorAll('[data-align]')) b.disabled = sel.size < 2 && b.dataset.align !== 'zentrieren';
  if (g) fillSelForm();
}

function fillSelForm() {
  const s = slices.find((x) => x.name === primary), w = state.walls[primary], sz = wallSize(s);
  const pitch = sz.w * 1000 / s.w;
  $('selName').textContent = primary;
  $('selSize').textContent = `${s.w}×${s.h} px · ${fmt(sz.w)} × ${fmt(sz.h)} m · Pitch ${fmt(pitch)} mm`;
  for (const inp of document.querySelectorAll('#selForm input[data-k]')) {
    if (document.activeElement === inp) continue;
    const v = w[inp.dataset.k];
    inp.value = v === undefined ? '' : v;
  }
}

function storeWall(name) {
  const g = wallMeshes.get(name);
  let dreh = round(g.rotation.y / DEG) % 360;
  if (dreh > 180) dreh -= 360;
  if (dreh <= -180) dreh += 360;
  Object.assign(state.walls[name], { x: round(g.position.x), y: round(g.position.y), z: round(g.position.z), dreh });
}

function onWallDragged() {
  const g = tc.object;
  if (!g) return;
  g.position.y = Math.max(0, g.position.y);
  const dp = g.position.clone().sub(last.pos), dr = g.rotation.y - last.rot;
  for (const n of sel) {
    if (n === g.name) continue;
    const o = wallMeshes.get(n);
    o.position.add(dp);
    o.position.y = Math.max(0, o.position.y);
    o.rotation.y += dr;
  }
  last.pos.copy(g.position);
  last.rot = g.rotation.y;
  for (const n of sel) storeWall(n);
  fillSelForm();
  scriptChanged();
}

function align(kind) {
  const ws = [...sel].map((n) => ({ n, g: wallMeshes.get(n), size: wallSize(slices.find((s) => s.name === n)) }));
  if (!ws.length) return;
  const ref = wallMeshes.get(primary) || ws[0].g, th = ref.rotation.y, origin = ref.position.clone();
  const ax = new THREE.Vector3(Math.cos(th), 0, -Math.sin(th)); // Richtung der Linie = Breite der Hauptwall
  const along = (g) => g.position.clone().sub(origin).dot(ax);
  const putOnLine = (w, t) => { const y = w.g.position.y; w.g.position.copy(origin).addScaledVector(ax, t); w.g.position.y = y; w.g.rotation.y = th; };
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

  if (kind === 'oben') { const top = Math.max(...ws.map((w) => w.g.position.y + w.size.h)); ws.forEach((w) => { w.g.position.y = Math.max(0, top - w.size.h); }); }
  if (kind === 'unten') { const bot = Math.min(...ws.map((w) => w.g.position.y)); ws.forEach((w) => { w.g.position.y = bot; }); }
  if (kind === 'mitte') { const m = avg(ws.map((w) => w.g.position.y + w.size.h / 2)); ws.forEach((w) => { w.g.position.y = Math.max(0, m - w.size.h / 2); }); }
  if (kind === 'linie') ws.forEach((w) => putOnLine(w, along(w.g)));
  if (kind === 'verteilen' || kind === 'abstand') {
    const sorted = ws.map((w) => ({ ...w, t: along(w.g) })).sort((a, b) => a.t - b.t);
    const widths = sorted.map((w) => w.size.w), sum = widths.reduce((a, b) => a + b, 0);
    const left = sorted[0].t - widths[0] / 2, right = sorted.at(-1).t + widths.at(-1) / 2;
    let gap, cur;
    if (kind === 'verteilen') { gap = (right - left - sum) / (sorted.length - 1); cur = left; }
    else { gap = Math.max(0, parseFloat($('gap').value) || 0); cur = (left + right) / 2 - (sum + gap * (sorted.length - 1)) / 2; }
    sorted.forEach((w, i) => { putOnLine(w, cur + widths[i] / 2); cur += widths[i] + gap; });
  }
  if (kind === 'zentrieren') {
    const xs = ws.flatMap((w) => { const half = Math.abs(w.size.w / 2 * Math.cos(w.g.rotation.y)); return [w.g.position.x - half, w.g.position.x + half]; });
    const dx = -(Math.min(...xs) + Math.max(...xs)) / 2;
    ws.forEach((w) => { w.g.position.x += dx; });
  }
  ws.forEach((w) => storeWall(w.n));
  refreshSelection();
  scriptChanged();
}

function setMode(m) {
  tc.setMode(m);
  tc.showX = tc.showZ = m === 'translate';
  $('modeMove').classList.toggle('on', m === 'translate');
  $('modeRot').classList.toggle('on', m === 'rotate');
}
setMode('translate');

for (const inp of document.querySelectorAll('#selForm input[data-k]')) {
  inp.addEventListener('change', () => {
    const w = state.walls[primary], k = inp.dataset.k, v = inp.value === '' ? undefined : parseFloat(inp.value);
    if (v === undefined || isNaN(v)) delete w[k]; else w[k] = v;
    if (['pitch', 'breite', 'hoehe'].includes(k) && w[k]) for (const o of ['pitch', 'breite', 'hoehe']) if (o !== k) delete w[o];
    for (const a of ['x', 'y', 'z', 'dreh']) w[a] ??= 0;
    buildWalls();
    scriptChanged();
  });
}

const ray = new THREE.Raycaster();
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { if (e.button === 0) downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !downAt || fly.active) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > 4 || tc.dragging) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const hit = ray.intersectObjects(wallGroup.children, true)[0];
  const add = e.shiftKey || e.metaKey || e.ctrlKey;
  if (hit) select(hit.object.parent.name, add);
  else if (!add && !tc.axis) select(null);
});

// ---------------------------------------------------------------- Kamera: Ansichten & Flug

function defaultViews() {
  const { tiefe: D, hoehe: H, breite: W } = state.buehne, mid = -D / 2, L = layout();
  return [
    { name: 'FOH', pos: [0, 2.7, L.foh - 2.6], ziel: [0, H + 3, mid] },
    { name: 'Erste Reihe', pos: [0, 1.7, L.front + 1], ziel: [0, H + 3.5, mid] },
    { name: 'Hinten', pos: [L.wb * 0.2, 1.8, L.front + L.depth + 3], ziel: [0, H + 4, mid] },
    { name: 'Seitlich', pos: [W * 1.3 + 4, 5, 6], ziel: [0, H + 2.5, mid] },
    { name: 'Drohne', pos: [0, Math.max(38, L.depth * 0.55), L.front + L.depth * 0.7 + 25], ziel: [0, 0, mid + 6] },
    { name: 'Bühne', pos: [0, H + 1.7, -D * 0.25], ziel: [0, 2, 25] },
  ];
}

let tween = null;
function goTo(v) {
  if (fly.active) stopFly();
  tween = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: new THREE.Vector3(...v.pos), t1: new THREE.Vector3(...v.ziel) };
}

function renderViews() {
  const boxEl = $('views');
  boxEl.innerHTML = '';
  for (const v of [...defaultViews(), ...state.ansichten]) {
    const b = document.createElement('button');
    b.textContent = v.name;
    b.onclick = () => goTo(v);
    boxEl.append(b);
  }
}

const fly = { active: false, sticky: false, yaw: 0, pitch: 0, keys: new Set() };

function startFly(sticky) {
  tween = null;
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  Object.assign(fly, { active: true, sticky, yaw: e.y, pitch: e.x });
  controls.enabled = false;
  canvas.requestPointerLock();
  $('flyhint').hidden = !sticky;
  $('hint').hidden = sticky;
}

function stopFly() {
  if (!fly.active) return;
  fly.active = false;
  if (document.pointerLockElement) document.exitPointerLock();
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  controls.target.copy(camera.position).addScaledVector(dir, 12);
  controls.enabled = true;
  $('flyhint').hidden = true;
  $('hint').hidden = false;
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2 && !fly.active) startFly(false);
  else if (e.button === 0 && fly.sticky && !document.pointerLockElement) canvas.requestPointerLock();
});
document.addEventListener('mouseup', (e) => { if (e.button === 2 && fly.active && !fly.sticky) stopFly(); });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && fly.active) stopFly(); });
document.addEventListener('mousemove', (e) => {
  if (!fly.active || !document.pointerLockElement) return;
  fly.yaw -= e.movementX * 0.0022;
  fly.pitch = clamp(fly.pitch - e.movementY * 0.0022, -1.5, 1.5);
  camera.quaternion.setFromEuler(new THREE.Euler(fly.pitch, fly.yaw, 0, 'YXZ'));
});

const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) &&
  !['range', 'checkbox'].includes(document.activeElement.type);
document.addEventListener('keydown', (e) => {
  if (cm.open) { cropKey(e); return; }
  if (typing()) return;
  const key = e.key.toLowerCase(); // e.key statt e.code: auf deutschen Tastaturen liegt Z dort, wo US-Tastaturen Y haben
  if ((e.metaKey || e.ctrlKey) && (key === 'z' || key === 'y')) {
    e.preventDefault();
    undo(key === 'y' || e.shiftKey ? 1 : -1);
    return;
  }
  fly.keys.add(e.code);
  if (fly.active) return;
  if (e.code === 'KeyF') startFly(true);
  else if (e.code === 'KeyT') setMode('translate');
  else if (e.code === 'KeyR') setMode('rotate');
  else if (e.code === 'Escape') select(null);
});
document.addEventListener('keyup', (e) => fly.keys.delete(e.code));
window.addEventListener('blur', () => fly.keys.clear());

function updateFly(dt) {
  const k = fly.keys, v = new THREE.Vector3();
  if (k.has('KeyW')) v.z -= 1;
  if (k.has('KeyS')) v.z += 1;
  if (k.has('KeyA')) v.x -= 1;
  if (k.has('KeyD')) v.x += 1;
  const up = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
  const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 20 : 6) * dt;
  v.applyQuaternion(camera.quaternion).multiplyScalar(speed);
  camera.position.add(v);
  camera.position.y = Math.max(0.3, camera.position.y + up * speed);
}

// ---------------------------------------------------------------- Tageszeit

const RISE = 5.5, SET = 21.25;

function sunElevation(h) {
  if (h >= RISE && h <= SET) return 62 * Math.sin(Math.PI * (h - RISE) / (SET - RISE));
  const night = 24 - (SET - RISE), n = ((h - SET + 24) % 24) / night;
  return -40 * Math.sin(Math.PI * n);
}

function skyColors(el) { // → [Horizont, Zenit]
  const SKY = look().sky;
  for (let i = 1; i < SKY.length; i++) {
    if (el <= SKY[i][0]) {
      const a = SKY[i - 1], b = SKY[i], t = (el - a[0]) / (b[0] - a[0]);
      return [1, 2].map((k) => new THREE.Color(a[k]).lerp(new THREE.Color(b[k]), t));
    }
  }
  const last = SKY[SKY.length - 1];
  return [new THREE.Color(last[1]), new THREE.Color(last[2])];
}

const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

function applyTime() {
  const hall = state.umgebung === 'halle';
  $('time').disabled = $('richtung').disabled = hall;
  $('dirVal').textContent = `${COMPASS[Math.round(state.richtung / 45) % 8]} (${state.richtung}°)`;
  $('timeVal').textContent = hall ? 'Halle' : clockText(state.zeit);
  const dist = sun.userData.dist || 150;
  if (hall) {
    const bg = new THREE.Color(look().hallBg);
    skyDome.visible = false;
    scene.background = bg;
    scene.fog.color.copy(bg);
    hemi.intensity = 0.55;
    hemi.color.setHex(0xdde4ff);
    hemi.groundColor.setHex(0x303030);
    sun.position.set(10, dist, 20);
    sun.intensity = 0.5;
    sun.color.setHex(0xffffff);
    moon.intensity = 0;
    FACADES.forEach((m) => { m.emissiveIntensity = 0; });
    for (const m of Object.values(MATS)) if (m.userData.night) m.color.copy(m.userData.night); // Halle: dunkle Variante
    if (isFlat()) for (const m of Object.values(MATS)) if (m.userData.night) m.color.multiplyScalar(0.7);
    GROUND.on.value = 0;
    LIT.amount.value = 0;
    post.line.copy(new THREE.Color(look().line[0]));
    post.material.uniforms.strength.value = 0.7;
    return;
  }
  const h = state.zeit, el = sunElevation(h);
  // Sonne im Kompass: Aufgang Nordost (60°), mittags Süden (180°), Untergang Nordwest (300°) – Sommer
  const az = (THREE.MathUtils.lerp(60, 300, clamp((h - RISE) / (SET - RISE), 0, 1)) - state.richtung) * DEG;
  const [sky, zenith] = skyColors(el);
  skyDome.visible = true;
  skyDome.material.uniforms.horizon.value.copy(sky);
  skyDome.material.uniforms.zenith.value.copy(zenith);
  scene.background = sky;
  scene.fog.color.copy(sky);
  const day = clamp((el + 6) / 20, 0, 1);
  hemi.intensity = 0.32 + 0.65 * day;
  hemi.color.copy(sky).lerp(new THREE.Color(0xffffff), 0.5);
  // Nachtblau → Modell-Look: alle Materialfarben mit dem Tageslicht überblenden
  const mix = THREE.MathUtils.smoothstep(el, -4, 10);
  for (const m of [...Object.values(MATS), ...FACADES]) if (m.userData.day) m.color.lerpColors(m.userData.night, m.userData.day, mix);
  hemi.groundColor.setHex(look().groundLight).lerp(new THREE.Color(look().day?.groundLight ?? look().groundLight), mix).multiplyScalar(0.3 + day);
  const e = Math.max(el, 0.5) * DEG;
  // Kompassrichtung relativ zur Bühne: +Z = Blickrichtung der Bühne, im Uhrzeigersinn (von oben) zu −X
  sun.position.set(-Math.sin(az) * Math.cos(e) * dist, Math.sin(e) * dist, Math.cos(az) * Math.cos(e) * dist);
  sun.intensity = el > 0 ? 3.2 * Math.min(1, el / 12) : 0;
  sun.color.setHex(0xffd2a0).lerp(new THREE.Color(0xffffff), Math.min(1, el / 25));
  moon.intensity = 0.6 * (1 - day);
  const glow = 1.1 * (1 - clamp((el + 2) / 8, 0, 1));
  FACADES.forEach((m) => { m.emissiveIntensity = glow; });
  LIT.amount.value = glow;
  // Flache Flächen reagieren nicht auf Licht: Helligkeit folgt hier der Tageszeit
  if (isFlat()) {
    const k = 0.24 + 0.76 * day;
    for (const m of [...Object.values(MATS), ...FACADES]) if (m.userData.day) m.color.multiplyScalar(k);
  }
  GROUND.color.value.copy(state.umgebung === 'wiese' ? MATS.wiese.color : MATS.asphalt.color);
  GROUND.on.value = isFlat() ? 1 : 0;
  // Linien bleiben bis 21 Uhr dunkel und werden dann in einer halben Stunde hell und etwas zurückhaltender
  const nl = h >= 21.5 || h < 5 ? 1 : h >= 21 ? (h - 21) / 0.5 : h < 5.5 ? 1 - (h - 5) / 0.5 : 0;
  const [ln, ld] = look().line;
  post.line.setHex(ld).lerp(new THREE.Color(ln), nl);
  post.material.uniforms.strength.value = 1 - 0.4 * nl;
}

// ---------------------------------------------------------------- Bühnen-Formular & Besucher-Regler

const CROWD_MIN = 200, CROWD_MAX = 40000;
const crowdToSlider = (n) => Math.log(n / CROWD_MIN) / Math.log(CROWD_MAX / CROWD_MIN);
function sliderToCrowd(v) {
  const n = CROWD_MIN * Math.pow(CROWD_MAX / CROWD_MIN, v);
  const step = n < 1000 ? 50 : n < 5000 ? 100 : 500;
  return Math.round(n / step) * step;
}

function syncForms() {
  for (const inp of document.querySelectorAll('[data-s]')) {
    const [a, b] = inp.dataset.s.split('.'), v = state[a][b];
    if (inp.type === 'checkbox') inp.checked = !!v; else if (document.activeElement !== inp) inp.value = v;
  }
  $('umgebung').value = state.umgebung;
  $('vorschau').checked = state.vorschau;
  $('look').value = state.look;
  $('stil').value = state.stil;
  $('linien').checked = state.linien;
  sun.castShadow = !isFlat();
  $('crowd').value = crowdToSlider(state.publikum.anzahl);
  $('crowdVal').textContent = state.publikum.anzahl.toLocaleString('de-DE');
  $('time').value = state.zeit;
  $('richtung').value = state.richtung;
  if (document.activeElement !== $('pitch')) $('pitch').value = state.pitch;
}

let rebuildPending = false;
function rebuildSoon() { // Regler feuern oft – höchstens einmal pro Frame neu bauen
  if (rebuildPending) return;
  rebuildPending = true;
  requestAnimationFrame(() => {
    rebuildPending = false;
    buildEnvironment();
    applyTime();
    renderViews();
    scriptChanged();
  });
}

for (const inp of document.querySelectorAll('[data-s]')) {
  inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
    const [a, b] = inp.dataset.s.split('.');
    if (inp.type === 'checkbox') state[a][b] = inp.checked;
    else { const v = parseFloat(inp.value); if (isNaN(v)) return; state[a][b] = v; }
    rebuildSoon();
  });
}
$('umgebung').onchange = (e) => { state.umgebung = e.target.value; rebuildSoon(); };
$('look').onchange = (e) => { state.look = e.target.value; applyLook(); rebuildSoon(); };
$('stil').onchange = (e) => {
  state.stil = e.target.value;
  sun.castShadow = !isFlat();
  makeMaterials();
  applyLook();
  buildWalls();
  rebuildSoon();
};
$('linien').onchange = (e) => { state.linien = e.target.checked; scriptChanged(); };
$('crowd').oninput = (e) => {
  state.publikum.anzahl = sliderToCrowd(+e.target.value);
  $('crowdVal').textContent = state.publikum.anzahl.toLocaleString('de-DE');
  rebuildSoon();
};

// ---------------------------------------------------------------- Aufbau-Skript

const norm = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const round = (v) => Math.round(v * 100) / 100;
const fmt = (v) => String(round(v)).replace('.', ',');
function clockText(h) {
  const m = Math.round(h * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function num(v, line) {
  const n = parseFloat(String(v).replace(/^(-?\d+),(\d+)$/, '$1.$2'));
  if (isNaN(n)) throw new Error(`Zeile ${line}: „${v}“ ist keine Zahl`);
  return n;
}
function bool(v, line) {
  const b = { an: true, ja: true, 1: true, true: true, aus: false, nein: false, 0: false, false: false }[norm(String(v))];
  if (b === undefined) throw new Error(`Zeile ${line}: „${v}“ – bitte an oder aus`);
  return b;
}
const vec = (v, line) => {
  const p = String(v).split(',').map((x) => num(x, line));
  if (p.length !== 3) throw new Error(`Zeile ${line}: „${v}“ braucht drei Werte x,y,z`);
  return p;
};
function time(v, line) {
  const m = String(v).match(/^(\d{1,2})[:.](\d{2})$/);
  return m ? +m[1] + +m[2] / 60 : num(v, line);
}

function parseScript(text) {
  const s = DEFAULTS(), errors = [];
  text.split('\n').forEach((raw, i) => {
    const line = i + 1, src = raw.replace(/#.*$/, '').trim();
    if (!src) return;
    const words = [], kv = {};
    let name = null;
    for (const m of src.matchAll(/"([^"]*)"|(\S+)/g)) {
      if (m[1] !== undefined) name = m[1];
      else if (m[2].includes('=')) { const [k, ...v] = m[2].split('='); kv[norm(k)] = v.join('='); }
      else words.push(m[2]);
    }
    const cmd = norm(words[0] || ''), w1 = norm(words[1] || '');
    try {
      const set = (obj, keys) => { for (const k of keys) if (k in kv) obj[k] = num(kv[k], line); };
      const flags = (obj, keys) => { for (const k of keys) if (k in kv) obj[k] = bool(kv[k], line); };
      switch (cmd) {
        case 'preset': s.preset = name ?? words[1]; break;
        case 'vorschau': s.vorschau = bool(words[1] ?? 'an', line); break;
        case 'umgebung':
          if (!['stadt', 'halle', 'wiese'].includes(w1)) throw new Error(`Zeile ${line}: umgebung stadt, halle oder wiese`);
          s.umgebung = w1;
          break;
        case 'buehne':
          set(s.buehne, ['breite', 'tiefe', 'hoehe', 'dachhoehe', 'ueberstand']);
          flags(s.buehne, ['dach', 'seiten', 'rueckwand', 'pa', 'licht']);
          break;
        case 'dach': // Kurzform: dach hoehe=9 ueberstand=1 / dach aus
          s.buehne.dach = w1 !== 'aus';
          if ('hoehe' in kv) s.buehne.dachhoehe = num(kv.hoehe, line);
          set(s.buehne, ['ueberstand']);
          break;
        case 'publikum': set(s.publikum, ['anzahl', 'dichte']); s.publikum.anzahl = Math.round(s.publikum.anzahl); break;
        case 'foh':
          s.foh.an = w1 !== 'aus';
          s.foh.abstand = 'abstand' in kv ? num(kv.abstand, line) : null;
          break;
        case 'pitch': s.pitch = num(words[1] ?? kv.mm, line); break;
        case 'zeit': s.zeit = time(words[1], line) % 24; break;
        case 'look':
          if (w1 === 'orange') { s.look = 'nacht'; break; } // früherer Test
          if (!LOOKS[w1]) throw new Error(`Zeile ${line}: look nacht oder klassisch`);
          s.look = w1;
          break;
        case 'stil':
          if (!['zeichnung', 'licht'].includes(w1)) throw new Error(`Zeile ${line}: stil zeichnung oder licht`);
          s.stil = w1;
          break;
        case 'linien': s.linien = bool(words[1] ?? 'an', line); break;
        case 'cel': break; // früherer Test, wird ignoriert
        case 'himmelsrichtung': s.richtung = ((num(words[1] ?? kv.grad, line) % 360) + 360) % 360; break;
        case 'wall': {
          if (!name) throw new Error(`Zeile ${line}: Wall-Name in Anführungszeichen fehlt`);
          const w = { x: 0, y: 0, z: 0, dreh: 0 };
          set(w, ['x', 'y', 'z', 'dreh', 'pitch', 'breite', 'hoehe']);
          s.walls[name] = w;
          break;
        }
        case 'box': {
          const b = { name: name || 'Box', x: 0, y: 0, z: 0, breite: 1, hoehe: 1, tiefe: 1 };
          set(b, ['x', 'y', 'z', 'breite', 'hoehe', 'tiefe']);
          s.boxes.push(b);
          break;
        }
        case 'ansicht':
          if (!kv.pos || !kv.ziel) throw new Error(`Zeile ${line}: ansicht braucht pos=x,y,z und ziel=x,y,z`);
          s.ansichten.push({ name: name || 'Ansicht', pos: vec(kv.pos, line), ziel: vec(kv.ziel, line) });
          break;
        default: throw new Error(`Zeile ${line}: unbekannter Befehl „${words[0] || src}“`);
      }
    } catch (e) { errors.push(e.message); }
  });
  return { state: s, errors };
}

function serialize() {
  const s = state, L = [], kv = (o, keys) => keys.map((k) => `${k}=${round(o[k])}`).join(' ');
  const onoff = (o, keys) => keys.map((k) => `${k}=${o[k] ? 'an' : 'aus'}`).join(' ');
  L.push('# Wall-Visualizer – Aufbau-Skript (Befehle: Knopf „Befehle“)');
  if (s.preset) L.push(`preset "${s.preset}"`);
  if (s.vorschau) L.push('vorschau an   # Vorschau-Ausgänge (PVW) als Walls zeigen');
  L.push('', '# Bühne & Umgebung');
  L.push(`umgebung ${s.umgebung}`);
  L.push(`look ${s.look}`);
  L.push(`stil ${s.stil}`);
  L.push(`linien ${s.linien ? 'an' : 'aus'}`);
  L.push(`buehne ${kv(s.buehne, ['breite', 'tiefe', 'hoehe', 'dachhoehe', 'ueberstand'])} ${onoff(s.buehne, ['dach', 'seiten', 'rueckwand', 'pa', 'licht'])}`);
  L.push(`publikum ${kv(s.publikum, ['anzahl', 'dichte'])}`);
  L.push(!s.foh.an ? 'foh aus' : s.foh.abstand == null ? 'foh auto' : `foh abstand=${round(s.foh.abstand)}`);
  L.push(`zeit ${clockText(s.zeit)}`);
  L.push(`himmelsrichtung ${round(s.richtung)}   # Bühne blickt nach ${COMPASS[Math.round(s.richtung / 45) % 8]}`);
  L.push('', '# Walls (y = Unterkante über Boden, dreh in Grad)');
  L.push(`pitch ${round(s.pitch)}`);
  for (const sl of slices) {
    const w = s.walls[sl.name];
    if (!w) continue;
    let line = `wall "${sl.name}" ${kv(w, ['x', 'y', 'z', 'dreh'])}`;
    if (w.pitch) line += ` pitch=${round(w.pitch)}`;
    if (w.breite) line += ` breite=${round(w.breite)}`;
    if (w.hoehe) line += ` hoehe=${round(w.hoehe)}`;
    L.push(line);
  }
  // Walls aus dem Skript, die das aktuelle Preset nicht kennt, bleiben erhalten
  for (const [n, w] of Object.entries(s.walls)) {
    if (!slices.some((sl) => sl.name === n)) L.push(`wall "${n}" ${kv(w, ['x', 'y', 'z', 'dreh'])}   # nicht im Preset`);
  }
  if (s.boxes.length) {
    L.push('', '# Objekte');
    for (const b of s.boxes) L.push(`box "${b.name}" ${kv(b, ['x', 'y', 'z', 'breite', 'hoehe', 'tiefe'])}`);
  }
  if (s.ansichten.length) {
    L.push('', '# Ansichten');
    for (const v of s.ansichten) L.push(`ansicht "${v.name}" pos=${v.pos.map(round)} ziel=${v.ziel.map(round)}`);
  }
  return L.join('\n') + '\n';
}

function scriptChanged() {
  commit();
  if (document.activeElement === $('script')) return; // nicht überschreiben, während jemand tippt
  $('script').value = serialize();
}

// Verlauf für ⌘Z / ⇧⌘Z: jeder Zwischenstand ist einfach das Skript. Der letzte Stand landet
// außerdem in setups/_aktuell.txt, so kann man ihn auch außerhalb des Browsers lesen.
const hist = { stack: [], pos: -1, timer: 0, restoring: false };
function commit() {
  if (hist.restoring) return;
  clearTimeout(hist.timer);
  hist.timer = setTimeout(commitNow, 400);
}
function commitNow() {
  clearTimeout(hist.timer);
  hist.timer = 0;
  const s = serialize();
  if (hist.stack[hist.pos] === s) return;
  hist.stack.length = hist.pos + 1;
  hist.stack.push(s);
  if (hist.stack.length > 200) hist.stack.shift();
  hist.pos = hist.stack.length - 1;
  autosave(s);
}
async function undo(dir) {
  if (hist.timer) commitNow();
  const p = hist.pos + dir;
  if (p < 0 || p >= hist.stack.length) return;
  hist.pos = p;
  hist.restoring = true;
  try { await applyScript(hist.stack[p]); } finally { hist.restoring = false; }
  autosave(hist.stack[p]);
}

async function applyScript(text) {
  const { state: s, errors } = parseScript(text);
  $('errors').textContent = errors.join('\n');
  if (errors.length) return false;
  const presetChanged = s.preset !== state.preset;
  state = s;
  if (presetChanged && s.preset) await loadPreset(s.preset, false);
  syncForms();
  makeMaterials();
  applyLook();
  buildEnvironment();
  buildWalls();
  applyTime();
  renderViews();
  $('script').value = serialize();
  commit();
  return true;
}

// ---------------------------------------------------------------- Preset & Setups
// Zwei Betriebsarten:
//  - in der ERYkit-App (window.erykit): liest Arenas Advanced Output direkt von der Platte,
//    Projekte liegen als Textdateien in Dokumente/ERYkit/setups
//  - im Browser (nur zum Entwickeln): Outputs aus einem freigegebenen Ordner oder einer geladenen
//    XML-Datei, Projekte im Browser-Speicher

const native = window.erykit || null;
const LS = { setup: 'wv.setup.', preset: 'wv.preset.', aktuell: 'wv.aktuell' };
let presetDir = null;                         // Browser: freigegebener Arena-Ordner (FileSystemDirectoryHandle)
let pendingRestore = null;                    // letzter Stand, dessen Preset erst nach „Ordner verbinden“ lesbar ist

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lsKeys = (prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));

// Advanced-Output-Preset (XML) -> Composition-Größe, Screens und Slices mit Bildausschnitt.
// Gleiche Logik wie parse_preset in server.py.
function parsePresetXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('keine gültige XML-Datei');
  const root = doc.documentElement;
  const size = root.querySelector('CurrentCompositionTextureSize');
  const comp = size ? { w: parseInt(size.getAttribute('width')), h: parseInt(size.getAttribute('height')) } : null;
  const screens = [...root.querySelectorAll('Screen')].map((screen) => {
    const name = screen.querySelector(':scope > Params > Param[name="Name"]');
    const dev = screen.querySelector(':scope > OutputDevice > *');
    const slices = [];
    for (const sl of screen.querySelectorAll('Slice')) {
      const sname = sl.querySelector(':scope > Params[name="Common"] > Param[name="Name"]');
      const enabled = sl.querySelector(':scope > Params[name="Common"] > Param[name="Enabled"]');
      const rect = sl.querySelector(':scope > InputRect');
      if (!rect) continue;
      const pts = [...rect.querySelectorAll(':scope > v')].map((v) => [parseFloat(v.getAttribute('x')), parseFloat(v.getAttribute('y'))]);
      if (!pts.length) continue;
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      slices.push({
        id: sl.getAttribute('uniqueId'),
        name: sname ? sname.getAttribute('value') : 'Slice',
        enabled: !enabled || enabled.getAttribute('value') === '1',
        x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y,
      });
    }
    const size = dev && dev.getAttribute('width') ? { w: parseInt(dev.getAttribute('width')), h: parseInt(dev.getAttribute('height')) } : null;
    return { name: name ? name.getAttribute('value') : 'Screen', device: dev ? dev.getAttribute('name') : null,
      virtual: !!dev && /Virtual/.test(dev.tagName), size, slices };
  });
  if (!screens.length) throw new Error('kein Advanced-Output-Preset (keine Screens gefunden)');
  return { name: root.getAttribute('name'), comp, screens };
}

// Der Ordner-Zugriff wird in IndexedDB gemerkt, damit man ihn nicht jedes Mal neu suchen muss.
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const open = indexedDB.open('wall-visualizer', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const rq = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { open.result.close(); res(rq.result); };
      tx.onerror = () => rej(tx.error);
    };
  });
}

async function dirPermission() {
  if (!presetDir) return 'none';
  try { return await presetDir.queryPermission({ mode: 'read' }); } catch { return 'none'; }
}

// Arena merkt sich den Output, der gerade eingestellt ist, in Preferences/AdvancedOutput.xml
// (gleiches Format wie ein Preset). Den bieten wir direkt an, ohne dass man ein Preset speichern muss.
const LIVE = 'Aktueller Arena-Output';

// Ist ein gespeichertes Preset geladen, schreibt Arena dort oft nur einen Verweis hinein:
// <ScreenSetup presetFile="PopUp26"> ohne Screens. Dann gilt das genannte Preset.
function presetRef(text) {
  if (/<Screen[\s>]/.test(text)) return null;
  const m = text.match(/<ScreenSetup\b[^>]*\bpresetFile="([^"]+)"/);
  if (!m) return null;
  const ent = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return m[1].replace(/&(amp|quot|apos|lt|gt);/g, (_, e) => ent[e]);
}

async function subHandle(dir, path, file) {
  try {
    let d = dir;
    for (const part of path) d = await d.getDirectoryHandle(part);
    return file ? await d.getFileHandle(file) : d;
  } catch { return null; }
}

// Name -> FileHandle. Der freigegebene Ordner darf „Resolume Arena“ sein (empfohlen),
// dessen Elternordner oder direkt „Advanced Output“.
async function dirPresets() {
  const out = new Map();
  if (await dirPermission() !== 'granted') return out;
  for (const base of [[], ['Resolume Arena']]) {
    const live = await subHandle(presetDir, [...base, 'Preferences'], 'AdvancedOutput.xml');
    if (live) { out.set(LIVE, live); break; }
  }
  let folder = presetDir;
  for (const path of [['Resolume Arena', 'Presets', 'Advanced Output'], ['Presets', 'Advanced Output'], ['Advanced Output']]) {
    const d = await subHandle(presetDir, path);
    if (d) { folder = d; break; }
  }
  const names = [];
  for await (const [name, h] of folder.entries()) {
    if (h.kind === 'file' && /\.xml$/i.test(name)) names.push([name.slice(0, -4), h]);
  }
  for (const [n, h] of names.sort((a, b) => a[0].localeCompare(b[0]))) out.set(n, h);
  return out;
}

async function updateDirButton() {
  const perm = await dirPermission();
  $('presetDir').textContent = perm === 'granted' ? `Ordner: ${presetDir.name} ✓` : perm === 'prompt' ? `Ordner „${presetDir.name}“ wieder verbinden` : 'Arena-Ordner verbinden';
  $('presetDir').classList.toggle('on', perm === 'granted');
}

// Klick auf „Arena-Ordner verbinden“: gemerkten Ordner wieder freigeben oder einen neuen wählen.
async function connectPresetDir() {
  try {
    if (await dirPermission() === 'prompt' && await presetDir.requestPermission({ mode: 'read' }) === 'granted') {
      // wieder verbunden
    } else {
      const dir = await window.showDirectoryPicker({ id: 'arena-presets', startIn: 'documents', mode: 'read' });
      presetDir = dir;
      await idb('readwrite', (st) => st.put(dir, 'presetDir')).catch(() => {});
    }
  } catch (e) {
    if (e.name !== 'AbortError') $('presetInfo').textContent = 'Ordner nicht lesbar: ' + e.message;
    return;
  }
  await updateDirButton();
  const mine = [...(await dirPresets()).keys()]; // der aktuelle Arena-Output steht vorn
  await loadPresetList();
  if (!mine.length) $('presetInfo').textContent = `Nichts von Arena in „${presetDir.name}“ gefunden. Richtig ist der Ordner Dokumente → Resolume Arena.`;
  else if (pendingRestore && mine.includes(parseScript(pendingRestore).state.preset)) {
    const text = pendingRestore;
    pendingRestore = null;
    state.preset = null; // erzwingt Neuladen des Presets
    await applyScript(text);
  } else await loadPreset(mine.includes(state.preset) ? state.preset : mine[0]);
}

// Einzelne XML-Datei laden (z. B. von Kolleg*innen): bleibt im Browser gespeichert.
async function importPresetFile(file) {
  try {
    const text = await file.text();
    parsePresetXml(text); // prüft, ob es ein Preset ist
    const name = file.name.replace(/\.xml$/i, '');
    if (native) await native.outputs.import(name, text); // landet in Dokumente/ERYkit/presets
    else localStorage.setItem(LS.preset + name, text);
    await loadPresetList();
    await loadPreset(name);
  } catch (e) { $('presetInfo').textContent = 'Preset nicht lesbar: ' + e.message; }
}

const stamp = (ms) => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function getPreset(name) {
  if (native) {
    let r = await native.outputs.read(name), via = null;
    if (r.origin === 'live' && (via = presetRef(r.xml))) {
      const ref = await native.outputs.read(via).catch(() => {
        throw new Error(`Arena verweist auf das Preset „${via}“, das nicht gefunden wurde`);
      });
      r = { ...ref, origin: 'live' };
    }
    const origin = {
      live: via ? `aus Arena, Preset „${via}“, gespeichert ${stamp(r.mtime)}` : `aus Arena, gespeichert ${stamp(r.mtime)}`,
      preset: `Preset aus Arena, gespeichert ${stamp(r.mtime)}`,
      eigen: 'aus Dokumente/ERYkit/presets',
      beispiel: 'Beispiel, nicht dein Arena-Output',
    }[r.origin];
    return { ...parsePresetXml(r.xml), origin };
  }
  const handles = await dirPresets();
  let handle = handles.get(name), text, origin, via = null;
  if (handle) {
    let file = await handle.getFile();
    text = await file.text();
    if (name === LIVE && (via = presetRef(text))) {
      handle = handles.get(via);
      if (!handle) throw new Error(`Arena verweist auf das Preset „${via}“, das nicht gefunden wurde`);
      file = await handle.getFile();
      text = await file.text();
    }
    origin = `${name === LIVE ? 'aus Arena' : 'Preset aus Arena'}${via ? `, Preset „${via}“` : ''}, gespeichert ${stamp(file.lastModified)}`;
  } else {
    text = localStorage.getItem(LS.preset + name);
    origin = 'geladene Datei';
  }
  if (text == null) throw new Error(`„${name}“ nicht gefunden. Arena-Ordner verbinden oder XML laden.`);
  return { ...parsePresetXml(text), origin };
}

async function getSetup(name) {
  if (native) return native.setups.read(name);
  const own = localStorage.getItem(LS.setup + name);
  if (own == null) throw new Error('nicht gefunden');
  return own;
}

async function putSetup(name, text) {
  if (native) return native.setups.write(name, text);
  localStorage.setItem(LS.setup + name, text);
}

// Der aktuelle Stand wird laufend gemerkt, damit man nach einem Neustart dort weitermacht
function autosave(text) {
  // Wartet der letzte Stand noch auf seinen Ordner, nicht mit dem Startzustand überschreiben
  if (pendingRestore && hist.stack.length <= 1) return;
  pendingRestore = null;
  try { localStorage.setItem(LS.aktuell, text); } catch { /* Speicher voll oder gesperrt */ }
}

async function loadPresetList() {
  let presets, empty;
  const examples = new Set(); // liefert ERYkit mit, kommen nicht vom eigenen Rechner
  if (native) {
    const list = await native.outputs.list();
    presets = list.map((o) => o.name);
    for (const o of list) if (o.origin === 'beispiel') examples.add(o.name);
    empty = 'Kein Advanced Output gefunden. Läuft Resolume Arena auf diesem Rechner?';
  } else {
    presets = [...new Set([...(await dirPresets()).keys(), ...lsKeys(LS.preset)])];
    empty = 'Noch keine Presets: Arena-Ordner verbinden oder XML laden.';
  }
  presets.sort((a, b) => (b === LIVE) - (a === LIVE) || examples.has(a) - examples.has(b) || a.localeCompare(b));
  const keep = $('presetSel').value;
  $('presetSel').innerHTML = presets.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}${examples.has(p) ? ' (Beispiel)' : ''}</option>`).join('');
  if (presets.includes(keep)) $('presetSel').value = keep;
  if (!presets.length) $('presetInfo').textContent = empty;
  return presets;
}

// Ausgänge für Vorschau-Monitore (PVW, Multiview …) zeigen nichts auf den Walls
const isPreviewScreen = (sc) => /\b(pvw|preview|vorschau|multiview|monitor)\b/i.test(sc.name || '');

// Liste der Ausgänge (ein Screen = ein Ausgang, z. B. ein SDI-Anschluss) mit ihren Walls
function showOutputs(screens) {
  $('outputList').innerHTML = screens.map((sc) => {
    const pvw = isPreviewScreen(sc), walls = sc.slices.filter((sl) => sl.enabled).map((sl) => escapeHtml(sl.name));
    const size = sc.size ? `${sc.size.w}×${sc.size.h}` : '';
    const what = pvw ? (state.vorschau ? 'Vorschau, wird gezeigt' : 'Vorschau-Monitor, nicht auf den Walls') : walls.join(', ') || 'keine Slices';
    const dev = sc.virtual ? 'virtuell – vor Ort Ausgang wählen' : escapeHtml(sc.device || '');
    return `<div class="output${pvw ? ' pvw' : ''}"><b>${escapeHtml(sc.name)}</b><span>${[size, dev].filter(Boolean).join(' · ')}</span><em>${what}</em></div>`;
  }).join('');
  $('vorschauRow').hidden = !screens.some(isPreviewScreen);
}

async function loadPreset(name, rebuild = true) {
  try {
    const p = await getPreset(name);
    if (p.comp) comp = p.comp;
    slices = [];
    const seen = new Set();
    for (const sc of p.screens) for (const sl of sc.slices) {
      if (!sl.enabled || (isPreviewScreen(sc) && !state.vorschau)) continue;
      let n = sl.name;
      if (seen.has(n)) n = `${sl.name} (${sc.name})`;
      seen.add(n);
      slices.push({ ...sl, name: n });
    }
    slices.sort((a, b) => a.x - b.x || a.y - b.y); // Reihenfolge wie in der Composition, links nach rechts
    state.preset = name;
    $('presetSel').value = name;
    $('presetInfo').textContent = `Composition ${comp.w}×${comp.h} · ${slices.length} Walls · ${p.screens.length} Ausgänge` + (p.origin ? ` · ${p.origin}` : '');
    showOutputs(p.screens);
    if (source.kind === 'test') useTestPattern(); // neue Canvas-Größe braucht eine neue Textur
    if (source.kind === 'camera') fitCameraCrop(); // andere Composition-Form, andere Balken
    if (rebuild) { buildWalls(); scriptChanged(); }
    updateSrcInfo();
  } catch (e) {
    $('presetInfo').textContent = 'Preset nicht lesbar: ' + e.message;
  }
}

async function loadSetupList() {
  const setups = native ? await native.setups.list() : lsKeys(LS.setup).sort().map((name) => ({ name, example: false }));
  $('setupSel').innerHTML = setups.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}${p.example ? ' (Beispiel)' : ''}</option>`).join('')
    || '<option value="">– noch keine –</option>';
}

// ---------------------------------------------------------------- UI-Verdrahtung

$('presetSel').onchange = (e) => loadPreset(e.target.value);
$('presetReload').onclick = () => state.preset && loadPreset(state.preset);
$('vorschau').onchange = async (e) => { state.vorschau = e.target.checked; if (state.preset) await loadPreset(state.preset); scriptChanged(); };
$('presetDir').onclick = connectPresetDir;
$('presetFile').onchange = (e) => { if (e.target.files[0]) importPresetFile(e.target.files[0]); e.target.value = ''; };
$('srcTest').onclick = useTestPattern;
$('srcCapture').onclick = useCapture;
$('srcCam').onclick = () => useCamera();
$('srcNdi').onclick = () => useNdi();
$('ndiSel').onchange = (e) => useNdi(e.target.value);
$('openFolder').onclick = () => native.openFolder();
$('camSel').onchange = (e) => useCamera(e.target.value);
navigator.mediaDevices.addEventListener('devicechange', async () => {
  if (source.kind === 'camera') fillCams(await listCams(), source.stream.getVideoTracks()[0].getSettings().deviceId);
});
$('srcFile').onchange = (e) => e.target.files[0] && useFile(e.target.files[0]);
$('srcPreview').onclick = openCrop;
$('cropOpen').onclick = openCrop;
$('cropReset').onclick = resetCrop;
$('cropFull').onclick = resetCrop;
$('cropDone').onclick = closeCrop;
$('time').oninput = (e) => { state.zeit = +e.target.value; applyTime(); scriptChanged(); };
$('richtung').oninput = (e) => { state.richtung = +e.target.value; applyTime(); scriptChanged(); };
$('pitch').onchange = (e) => {
  const v = parseFloat(e.target.value);
  if (!(v > 0)) return syncForms();
  state.pitch = v;
  buildWalls();
  scriptChanged();
};
$('led').oninput = (e) => { ledMaterial.color.setScalar(+e.target.value); $('ledVal').textContent = Math.round(e.target.value * 100) + ' %'; };
$('led').oninput({ target: $('led') });
$('modeMove').onclick = () => setMode('translate');
$('modeRot').onclick = () => setMode('rotate');
$('selAll').onclick = () => { for (const n of wallMeshes.keys()) sel.add(n); primary ??= [...sel][0] ?? null; refreshSelection(); };
$('selClear').onclick = () => select(null);
for (const b of document.querySelectorAll('[data-align]')) b.onclick = () => align(b.dataset.align);
$('apply').onclick = () => applyScript($('script').value);
$('copyScript').onclick = async () => {
  $('script').select();
  try { await navigator.clipboard.writeText($('script').value); } catch { document.execCommand('copy'); }
};
$('script').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); applyScript($('script').value); }
});
$('help').onclick = () => { $('helpText').hidden = !$('helpText').hidden; };
$('saveView').onclick = async () => {
  const name = await ask('Name der Ansicht', `Ansicht ${state.ansichten.length + 1}`);
  if (!name) return;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const ziel = fly.active ? camera.position.clone().addScaledVector(dir, 12) : controls.target;
  state.ansichten.push({ name, pos: camera.position.toArray().map(round), ziel: ziel.toArray().map(round) });
  renderViews();
  scriptChanged();
};
$('shot').onclick = () => {
  renderFrame();
  const a = document.createElement('a');
  a.download = `${state.preset || 'Visualizer'} ${clockText(state.zeit).replace(':', '-')}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
};
// Kleine Namensabfrage (window.prompt gibt es in der App nicht). Liefert den Text oder null.
function ask(title, value = '') {
  return new Promise((resolve) => {
    const dlg = $('askDialog'), input = $('askInput');
    $('askTitle').textContent = title;
    input.value = value;
    dlg.onclose = () => resolve(dlg.returnValue === 'ok' ? input.value.trim() || null : null);
    dlg.showModal();
    input.select();
  });
}

// Projekt (Setup) speichern und laden: über das Zahnrad neben der Überschrift
let project = null; // Name des aktuellen Setups
function showProject() { $('projectName').textContent = project ? `Projekt: ${project}` : 'Neues Projekt (nicht gespeichert)'; }
async function saveProject(name) {
  name = (name || '').trim();
  if (!name) return;
  try {
    await putSetup(name, serialize());
    project = name;
    showProject();
    $('setupMsg').textContent = native ? `Gespeichert: Dokumente/ERYkit/setups/${name}.txt` : `Gespeichert in diesem Browser: ${name}`;
    await loadSetupList();
    $('setupSel').value = name;
  } catch (e) { $('setupMsg').textContent = 'Fehler: ' + e.message; }
}
$('gear').onclick = () => { $('settings').hidden = !$('settings').hidden; $('setupMsg').textContent = ''; };
$('setupSave').onclick = async () => saveProject(project || await ask('Name des Projekts', state.preset || 'Neues Projekt'));
$('setupSaveAs').onclick = async () => saveProject(await ask('Speichern unter', project || state.preset || 'Neues Projekt'));
$('setupLoad').onclick = async () => {
  const name = $('setupSel').value;
  if (!name) return;
  try {
    const script = await getSetup(name);
    state.preset = null; // erzwingt Neuladen des Presets aus dem Setup
    if (await applyScript(script)) {
      project = name;
      showProject();
      $('setupMsg').textContent = `Geladen: ${name}`;
    }
  } catch (e) { $('setupMsg').textContent = 'Fehler: ' + e.message; }
};
// Export/Import als Textdatei: so wandert ein Projekt auf einen anderen Rechner oder Browser
$('setupExport').onclick = () => {
  const a = document.createElement('a');
  a.download = `${project || state.preset || 'Setup'}.txt`;
  a.href = URL.createObjectURL(new Blob([serialize()], { type: 'text/plain' }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('setupImport').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    state.preset = null; // erzwingt Neuladen des Presets aus dem Setup
    if (await applyScript(await file.text())) await saveProject(file.name.replace(/\.txt$/i, ''));
    else $('setupMsg').textContent = 'Datei enthält Fehler, siehe Aufbau-Skript.';
  } catch (err) { $('setupMsg').textContent = 'Fehler: ' + err.message; }
};
// ⌘S speichert das aktuelle Projekt
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); $('setupSave').click(); }
});
showProject();

// ---------------------------------------------------------------- Start & Renderloop

async function init() {
  resize();
  $('webPresetRow').hidden = false;
  if (native) {
    $('presetDir').hidden = true; // die App liest Arenas Ordner direkt
    $('srcNdi').hidden = false;
    $('srcCam').textContent = 'Kamera';
    $('openFolder').hidden = false;
    // Arena hat den Advanced Output neu gespeichert: Liste auffrischen, laufenden Output neu einlesen
    native.outputs.onChange(async () => {
      await loadPresetList().catch(() => {});
      if (state.preset === LIVE) loadPreset(LIVE);
    });
  } else if (window.showDirectoryPicker) {
    presetDir = await idb('readonly', (st) => st.get('presetDir')).catch(() => null) || null;
    await updateDirButton();
  } else $('presetDir').hidden = true;
  const presets = await loadPresetList().catch(() => []);
  await loadSetupList().catch(() => {});
  // nach dem Neustart dort weitermachen, wo man aufgehört hat
  let first = presets[0], waiting = null;
  const saved = localStorage.getItem(LS.aktuell);
  if (saved) {
    const r = parseScript(saved);
    if (!r.errors.length && r.state.preset) {
      if (presets.includes(r.state.preset)) { state = r.state; first = state.preset; }
      else { pendingRestore = saved; waiting = r.state.preset; }
    }
  }
  if (first) await loadPreset(first, false);
  if (waiting && !native) $('presetInfo').textContent = `Letzter Stand nutzt das Preset „${waiting}“. Arena-Ordner wieder verbinden, dann geht es dort weiter.`;
  useTestPattern();
  syncForms();
  makeMaterials();
  applyLook();
  buildEnvironment();
  buildWalls();
  applyTime();
  renderViews();
  $('script').value = serialize();
  commitNow();
  goTo(defaultViews()[0]);
}

const clock = new THREE.Clock();
let frame = 0;
function loop() {
  requestAnimationFrame(loop);
  if (!canvas.clientWidth || !canvas.clientHeight) return; // in ERYkit gerade nicht der sichtbare Reiter
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  if (source.kind === 'test' && frame % 2 === 0) { drawTestPattern(t); if (source.texture) source.texture.needsUpdate = true; }
  if (cm.open) drawCrop(); else if (frame % 6 === 0) drawPreview();
  if (tween) {
    tween.t = Math.min(1, tween.t + dt / 0.9);
    const k = 1 - Math.pow(1 - tween.t, 3);
    camera.position.lerpVectors(tween.p0, tween.p1, k);
    controls.target.lerpVectors(tween.t0, tween.t1, k);
    if (tween.t >= 1) tween = null;
  }
  if (fly.active) updateFly(dt); else controls.update();
  skyDome.position.copy(camera.position);
  renderFrame();
  frame++;
}

init();
loop();
