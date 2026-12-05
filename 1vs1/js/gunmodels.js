// Detailed procedural firearm models built from extruded side profiles.
// Coordinates are authored as (u = forward from the trigger, v = up), x = right.
// In 3D the barrel points down -Z. Shared by the first-person viewmodel and
// the third-person rifle carried by the opponent.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// ------------------------------------------------------------------ micro-detail textures
function detailMaps(kind) {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    let v;
    if (kind === 'stipple') v = Math.random() < 0.35 ? 255 : 90 + Math.random() * 40;
    else if (kind === 'wood') { const y = Math.floor(i / S), x = i % S; v = 128 + Math.sin(y * 0.35 + Math.sin(x * 0.05) * 3) * 40 + Math.random() * 30; }
    else v = 128 + (Math.random() - 0.5) * 70;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (kind !== 'stipple') { g.filter = 'blur(0.6px)'; g.drawImage(c, 0, 0); g.filter = 'none'; }
  // normal map from the height field
  const src = g.getImageData(0, 0, S, S).data;
  const n = document.createElement('canvas');
  n.width = n.height = S;
  const ng = n.getContext('2d'), out = ng.createImageData(S, S);
  const h = (x, y) => src[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  const k = kind === 'stipple' ? 2.5 : 1.2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * k, dy = (h(x, y + 1) - h(x, y - 1)) * k;
    const l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    out.data[i] = (-dx / l * 0.5 + 0.5) * 255; out.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; out.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; out.data[i + 3] = 255;
  }
  ng.putImageData(out, 0, 0);
  const rough = new THREE.CanvasTexture(c), normal = new THREE.CanvasTexture(n);
  for (const t of [rough, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(30, 30); }
  return { rough, normal };
}

function woodTexture() {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const w = Math.sin((y + Math.sin(x * 0.04) * 10) * 0.25) * 0.5 + 0.5;
      g.fillStyle = `rgb(${90 + w * 40 | 0},${45 + w * 22 | 0},${22 + w * 10 | 0})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  // checkering
  g.strokeStyle = 'rgba(20,8,2,0.45)';
  for (let i = -S; i < S * 2; i += 6) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.moveTo(i, S); g.lineTo(i + S, 0); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(25, 25);
  return t;
}

function reticleTexture() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(255,235,225,1)');
  gr.addColorStop(0.12, 'rgba(255,60,40,1)');
  gr.addColorStop(0.3, 'rgba(255,30,20,0.35)');
  gr.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function camoTexture() {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#6b6a52'; g.fillRect(0, 0, S, S);
  const cols = ['#4b4c3a', '#86805f', '#3a3a2c', '#9a9271', '#5d5a44'];
  for (let i = 0; i < 160; i++) {
    g.fillStyle = cols[i % cols.length];
    g.beginPath();
    g.ellipse(Math.random() * S, Math.random() * S, 6 + Math.random() * 22, 4 + Math.random() * 10, Math.random() * 3, 0, 7);
    g.fill();
  }
  // fabric weave
  g.globalAlpha = 0.12;
  for (let y = 0; y < S; y += 2) { g.fillStyle = y % 4 ? '#000' : '#fff'; g.fillRect(0, y, S, 1); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

let M = null;
export function gunMaterials() {
  if (M) return M;
  const fine = detailMaps('fine'), stip = detailMaps('stipple');
  const std = (o) => new THREE.MeshStandardMaterial(o);
  M = {
    metal: std({ color: 0x303236, roughness: 0.48, metalness: 0.65, roughnessMap: fine.rough, normalMap: fine.normal, normalScale: new THREE.Vector2(0.3, 0.3) }),
    steel: std({ color: 0x25272a, roughness: 0.32, metalness: 0.85, roughnessMap: fine.rough, normalMap: fine.normal, normalScale: new THREE.Vector2(0.2, 0.2) }),
    polymer: std({ color: 0x232427, roughness: 0.72, metalness: 0.05, normalMap: stip.normal, normalScale: new THREE.Vector2(0.25, 0.25) }),
    fde: std({ color: 0x8a7656, roughness: 0.8, metalness: 0.0, normalMap: stip.normal, normalScale: new THREE.Vector2(0.3, 0.3) }),
    rubber: std({ color: 0x121212, roughness: 0.95 }),
    tube: std({ color: 0x1f2124, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide, roughnessMap: fine.rough }),
    dark: std({ color: 0x0a0a0a, roughness: 0.9 }),
    brass: std({ color: 0xc9a04e, roughness: 0.28, metalness: 1 }),
    wood: std({ map: woodTexture(), roughness: 0.6, metalness: 0 }),
    glass: std({ color: 0xc8a070, roughness: 0.02, metalness: 1, transparent: true, opacity: 0.14, depthWrite: false, envMapIntensity: 1.5 }),
    reticle: new THREE.MeshBasicMaterial({ map: reticleTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    glove: std({ color: 0x2a2826, roughness: 0.85, normalMap: stip.normal, normalScale: new THREE.Vector2(0.4, 0.4) }),
    gloveLeather: std({ color: 0x5a4a3a, roughness: 0.7 }),
    sleeve: std({ map: camoTexture(), roughness: 1, normalMap: fine.normal, normalScale: new THREE.Vector2(0.5, 0.5) }),
    dot: new THREE.MeshBasicMaterial({ color: 0x40ff60, toneMapped: false }),
  };
  return M;
}

// ------------------------------------------------------------------ builder
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();

class Builder {
  constructor() { this.parts = new Map(); }
  // place geometry at (u, v, x) with optional rotation (rx, ry, rz)
  add(mat, geo, u = 0, v = 0, x = 0, rx = 0, ry = 0, rz = 0) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    _m.compose(_p.set(x, v, -u), _q.setFromEuler(_e.set(rx, ry, rz)), _s);
    g.applyMatrix4(_m);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
    return g;
  }
  build(group, shadows = false) {
    for (const [mat, list] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(list), mat);
      m.castShadow = shadows;
      group.add(m);
    }
    this.parts.clear();
  }
}

// side-profile extrusion: pts = [[u, v], ...], width along x
function profile(pts, width, bevel = 0.0015, curve) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 4) s.quadraticCurveTo(p[2], p[3], p[0], p[1]); else s.lineTo(p[0], p[1]);
  }
  s.closePath();
  const depth = Math.max(0.0005, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: curve || 8 });
  g.translate(0, 0, -depth / 2);
  // shape x (u) -> -Z, extrusion -> X
  g.rotateY(Math.PI / 2); // (u, v, w) -> (x = w, y = v, z = -u)
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d); // w=x, h=v, d=u
const rbox = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 2, r);
const cylU = (r, len, seg = 16, r2 = r) => new THREE.CylinderGeometry(r2, r, len, seg).rotateX(-Math.PI / 2); // along u
const cylX = (r, len, seg = 12) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2);
const P = (u, v, x = 0) => new THREE.Vector3(x, v, -u);

// ------------------------------------------------------------------ M4A1
export function buildRifle({ shadows = false } = {}) {
  const T = gunMaterials(), B = new Builder(), group = new THREE.Group();
  const bore = 0.024;

  // lower receiver with integrated magwell
  B.add(T.metal, profile([[-0.118, 0.0], [0.108, 0.0], [0.108, -0.058], [0.098, -0.064], [0.034, -0.064], [0.03, -0.034], [-0.07, -0.034], [-0.084, -0.02], [-0.118, -0.016]], 0.034, 0.002));
  // upper receiver
  B.add(T.metal, profile([[-0.122, 0.0], [0.122, 0.0], [0.122, 0.046], [-0.112, 0.046], [-0.122, 0.04]], 0.03, 0.002));
  // ejection port + dust cover, forward assist, brass deflector
  B.add(T.dark, box(0.004, 0.018, 0.055), 0.01, 0.022, 0.0152);
  B.add(T.metal, box(0.003, 0.004, 0.06), 0.01, 0.034, 0.0158);
  B.add(T.metal, cylU(0.007, 0.03, 10), -0.075, 0.03, 0.017, 0, 0.25, 0);
  B.add(T.metal, profile([[-0.04, 0.03], [-0.02, 0.03], [-0.03, 0.05]], 0.012, 0.001), 0, 0, 0.018);
  // receiver details: pins, mag release, bolt catch, selector
  for (const [u, v] of [[0.085, -0.008], [-0.065, -0.008], [-0.01, -0.024], [0.02, -0.024]]) B.add(T.steel, cylX(0.0035, 0.037, 8), u, v, 0);
  B.add(T.steel, cylX(0.005, 0.006, 10), 0.03, -0.022, 0.019);
  B.add(T.metal, box(0.006, 0.02, 0.008), 0.06, -0.022, -0.019);
  B.add(T.steel, box(0.004, 0.006, 0.016), -0.045, -0.016, -0.019, 0, 0, 0);
  // charging handle
  B.add(T.metal, box(0.03, 0.008, 0.02), -0.13, 0.04, 0);
  B.add(T.metal, box(0.05, 0.006, 0.012), -0.138, 0.04, 0);

  // picatinny top rail (receiver + handguard)
  B.add(T.metal, box(0.022, 0.008, 0.49), 0.12, 0.05, 0);
  for (let i = 0; i < 46; i++) B.add(T.metal, box(0.022, 0.004, 0.0055), -0.118 + i * 0.0105, 0.056, 0);

  // free-float M-LOK handguard (octagonal)
  const hg = new THREE.CylinderGeometry(0.028, 0.028, 0.255, 8).rotateX(-Math.PI / 2).rotateZ(Math.PI / 8);
  B.add(T.metal, hg, 0.252, bore, 0);
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1]) B.add(T.dark, rbox(0.004, 0.009, 0.03, 0.002), 0.16 + i * 0.045, bore - 0.004, side * 0.026);
    B.add(T.dark, rbox(0.009, 0.004, 0.03, 0.002), 0.16 + i * 0.045, bore - 0.027, 0);
  }
  B.add(T.metal, cylU(0.03, 0.012, 16), 0.13, bore, 0); // barrel nut
  // barrel, gas block, muzzle device (birdcage)
  B.add(T.steel, cylU(0.0095, 0.12, 14), 0.42, bore, 0);
  B.add(T.steel, box(0.024, 0.026, 0.022), 0.395, bore + 0.003, 0);
  B.add(T.steel, cylU(0.012, 0.055, 14), 0.508, bore, 0);
  for (let i = 0; i < 3; i++) B.add(T.dark, box(0.026, 0.004, 0.016), 0.51, bore + 0.006 - i * 0.006, 0, 0, 0, i * 1.05);
  // flip-up sights (folded)
  B.add(T.metal, box(0.018, 0.012, 0.03), 0.36, 0.06, 0);
  B.add(T.metal, box(0.018, 0.01, 0.025), -0.09, 0.059, 0);

  // pistol grip with finger groove and beavertail
  B.add(T.polymer, profile([[-0.03, -0.03], [-0.008, -0.03], [-0.014, -0.06], [-0.02, -0.07], [-0.022, -0.085], [-0.03, -0.128], [-0.068, -0.128], [-0.07, -0.118], [-0.05, -0.034], [-0.06, -0.022]], 0.03, 0.0035));
  // trigger guard + trigger
  B.add(T.metal, box(0.008, 0.004, 0.072), -0.004, -0.058, 0);
  B.add(T.metal, box(0.008, 0.026, 0.004), 0.03, -0.046, 0);
  B.add(T.steel, profile([[-0.008, -0.03], [-0.002, -0.03], [-0.006, -0.05, -0.0, -0.042], [-0.012, -0.05]], 0.005, 0.0005));

  // buffer tube and CTR stock
  B.add(T.metal, cylU(0.0155, 0.17, 16), -0.2, 0.026, 0);
  B.add(T.polymer, profile([[-0.17, 0.05], [-0.315, 0.05], [-0.34, 0.044], [-0.343, -0.072], [-0.318, -0.078], [-0.285, -0.03], [-0.25, -0.008], [-0.17, 0.0]], 0.042, 0.004));
  B.add(T.rubber, box(0.044, 0.118, 0.012), -0.344, -0.012, 0);
  B.add(T.dark, box(0.03, 0.02, 0.08), -0.24, 0.0, 0); // lightening cut shadow
  B.add(T.steel, cylX(0.004, 0.05, 8), -0.31, -0.06, 0); // sling swivel

  // red dot sight (Aimpoint Micro style) on a riser mount
  const so = 0.03, sv = 0.093, su = so + 0.035; // sight centre
  B.add(T.metal, rbox(0.03, 0.012, 0.05, 0.003), su, 0.0615, 0);          // rail clamp
  B.add(T.metal, rbox(0.012, 0.004, 0.05, 0.0015), su, 0.06, 0.017);       // clamp lever plate
  B.add(T.steel, cylX(0.0045, 0.008, 10), su - 0.012, 0.06, 0.022);        // clamp knob
  B.add(T.metal, rbox(0.02, 0.018, 0.034, 0.003), su, 0.0745, 0);          // riser
  B.add(T.tube, new THREE.CylinderGeometry(0.0165, 0.0165, 0.052, 24, 1, true).rotateX(-Math.PI / 2), su, sv, 0);
  B.add(T.tube, new THREE.CylinderGeometry(0.019, 0.019, 0.008, 24, 1, true).rotateX(-Math.PI / 2), su + 0.024, sv, 0); // objective ring
  B.add(T.tube, new THREE.CylinderGeometry(0.0185, 0.0185, 0.007, 24, 1, true).rotateX(-Math.PI / 2), su - 0.024, sv, 0); // ocular ring
  B.add(T.metal, cylU(0.0085, 0.01, 14).rotateX(Math.PI / 2), su, sv + 0.019, 0);   // elevation turret
  B.add(T.metal, cylX(0.0085, 0.01, 14), su, sv, 0.019);                             // windage turret
  B.add(T.metal, cylX(0.0075, 0.008, 14), su + 0.006, sv, -0.0185);                  // brightness dial
  B.build(group, shadows);

  const sightCenter = P(su, sv, 0);
  const glassF = new THREE.Mesh(new THREE.CircleGeometry(0.0162, 24), T.glass);
  glassF.position.copy(P(su + 0.025, sv));
  const glassR = glassF.clone();
  glassR.position.copy(P(su - 0.025, sv));
  glassF.renderOrder = glassR.renderOrder = 3;
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(0.0045, 0.0045), T.reticle);
  reticle.position.copy(P(su + 0.022, sv));
  reticle.renderOrder = 4;
  group.add(glassF, glassR, reticle);

  // magazine (curved PMAG) as its own mesh for reload animation
  const mb = new Builder(), mag = new THREE.Group();
  mb.add(T.fde, profile([[0.036, -0.002], [0.1, -0.002], [0.104, -0.06], [0.136, -0.196, 0.112, -0.13], [0.074, -0.208], [0.04, -0.06, 0.05, -0.13]], 0.026, 0.002, 12));
  for (let i = 0; i < 4; i++) mb.add(T.fde, box(0.028, 0.004, 0.05), 0.072 + i * 0.006, -0.08 - i * 0.03, 0, -0.25 - i * 0.05);
  mb.add(T.polymer, profile([[0.072, -0.2], [0.14, -0.19], [0.142, -0.206], [0.07, -0.218]], 0.03, 0.002));
  mb.build(mag, shadows);
  group.add(mag);

  return {
    group, mag, magBase: mag.position.clone(), reticle,
    muzzle: P(0.54, bore), eject: P(0.01, 0.022, 0.018), sightCenter,
    grip: P(-0.045, -0.075, 0), fore: P(0.27, bore - 0.01, 0),
  };
}

// ------------------------------------------------------------------ M1911
export function buildPistol({ shadows = false } = {}) {
  const T = gunMaterials(), B = new Builder(), group = new THREE.Group();
  // frame (dust cover + receiver)
  B.add(T.steel, profile([[-0.062, 0.0], [0.105, 0.0], [0.105, 0.012], [-0.062, 0.012]], 0.022, 0.0015));
  // grip frame with beavertail
  B.add(T.steel, profile([[-0.062, 0.002], [-0.018, 0.002], [-0.02, -0.02], [-0.03, -0.112], [-0.072, -0.106], [-0.064, -0.01], [-0.082, 0.004], [-0.08, 0.012]], 0.024, 0.0025));
  // walnut grip panels
  for (const s of [-1, 1]) B.add(T.wood, profile([[-0.06, -0.012], [-0.026, -0.012], [-0.034, -0.1], [-0.066, -0.095]], 0.004, 0.0012), 0, 0, s * 0.0135);
  for (const s of [-1, 1]) B.add(T.steel, cylX(0.0028, 0.004, 8), -0.045, -0.025, s * 0.016);
  // trigger guard + trigger
  B.add(T.steel, box(0.007, 0.004, 0.05), -0.005, -0.032, 0);
  B.add(T.steel, box(0.007, 0.032, 0.004), 0.02, -0.016, 0);
  B.add(T.steel, box(0.005, 0.016, 0.006), -0.01, -0.014, 0);
  // hammer, slide stop, thumb safety, mag release
  B.add(T.steel, profile([[-0.07, 0.022], [-0.064, 0.022], [-0.072, 0.04], [-0.08, 0.036]], 0.008, 0.0008));
  B.add(T.steel, box(0.003, 0.006, 0.03), 0.01, 0.006, 0.0125);
  B.add(T.steel, box(0.003, 0.006, 0.016), -0.05, 0.012, 0.0125);
  B.add(T.steel, cylX(0.004, 0.004, 10), -0.012, -0.006, -0.0125);
  B.build(group, shadows);

  // slide (own mesh for recoil animation)
  const sb = new Builder(), slide = new THREE.Group();
  sb.add(T.steel, profile([[-0.066, 0.012], [0.152, 0.012], [0.152, 0.036], [0.145, 0.04], [-0.06, 0.04], [-0.066, 0.034]], 0.023, 0.0015));
  for (let i = 0; i < 8; i++) sb.add(T.dark, box(0.024, 0.02, 0.0015), -0.055 + i * 0.004, 0.027, 0);
  sb.add(T.dark, box(0.004, 0.012, 0.04), 0.03, 0.03, 0.0118); // ejection port
  sb.add(T.steel, cylU(0.009, 0.006, 14), 0.152, 0.024, 0);    // bushing
  sb.add(T.dark, cylU(0.0055, 0.008, 12), 0.153, 0.024, 0);    // bore
  sb.add(T.steel, box(0.004, 0.008, 0.008), 0.138, 0.044, 0);  // front sight
  sb.add(T.steel, box(0.018, 0.008, 0.008), -0.05, 0.044, 0);  // rear sight
  sb.add(T.dark, box(0.004, 0.009, 0.009), -0.05, 0.045, 0);   // notch
  sb.build(slide, shadows);
  const dots = [P(0.138, 0.0465, 0.0001), P(-0.05, 0.046, 0.005), P(-0.05, 0.046, -0.005)];
  for (const d of dots) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 6, 4), T.dot); m.position.copy(d); slide.add(m); }
  group.add(slide);

  const mb = new Builder(), mag = new THREE.Group();
  mb.add(T.steel, box(0.022, 0.006, 0.034), -0.05, -0.111, 0, -0.18);
  mb.build(mag, shadows);
  group.add(mag);

  return {
    group, mag, magBase: mag.position.clone(), slide, slideBase: slide.position.z,
    muzzle: P(0.16, 0.024), eject: P(0.03, 0.03, 0.014), sightCenter: P(0.04, 0.046, 0),
    grip: P(-0.045, -0.05, 0), fore: P(-0.04, -0.06, -0.01),
  };
}

// ------------------------------------------------------------------ first-person hands
const _z = new THREE.Vector3(0, 1, 0);
function capsule(B, mat, a, b, r) {
  const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
  const len = A.distanceTo(Bv);
  const g = new THREE.CapsuleGeometry(r, len, 3, 10);
  const q = new THREE.Quaternion().setFromUnitVectors(_z, Bv.clone().sub(A).normalize());
  g.applyQuaternion(q);
  const mid = A.add(Bv).multiplyScalar(0.5);
  // Builder takes (u, v, x); points here are already 3D (x, y, z)
  B.add(mat, g, -mid.z, mid.y, mid.x);
}

// arms holding the rifle; all coordinates are 3D (x, y, z) in gun space
export function rifleArms(group) {
  const T = gunMaterials(), B = new Builder();
  // right hand on pistol grip (grip leans back ~0.3 rad)
  B.add(T.glove, rbox(0.03, 0.085, 0.062, 0.012), -0.06, -0.075, 0.02, 0.3, 0, 0);          // palm (right side)
  B.add(T.glove, rbox(0.034, 0.03, 0.05, 0.012), -0.07, -0.035, 0.005, 0.3, 0, 0);          // web of hand / thumb base
  for (let i = 0; i < 3; i++) {
    const v = -0.064 - i * 0.02, uf = -0.008 + (v + 0.03) * 0.224; // front edge of the grip at this height
    capsule(B, T.glove, [0.017, v, -(uf + 0.003)], [-0.017, v - 0.002, -(uf + 0.003)], 0.0088); // fingers wrapping front
  }
  capsule(B, T.glove, [0.016, -0.042, 0.03], [0.005, -0.044, 0.002], 0.0085);               // index on trigger
  capsule(B, T.glove, [-0.018, -0.03, 0.06], [-0.019, -0.012, 0.02], 0.009);                // thumb over
  B.add(T.gloveLeather, cylU(0.036, 0.03, 14), -0.1, -0.128, 0.035, 0.45, 0.35, 0);          // cuff
  capsule(B, T.sleeve, [0.035, -0.135, 0.1], [0.19, -0.34, 0.45], 0.042);                   // forearm
  // left hand under the handguard
  B.add(T.glove, rbox(0.058, 0.024, 0.085, 0.01), 0.27, -0.01, -0.006);                     // palm beneath
  for (let i = 0; i < 4; i++) {
    const z = -0.24 - i * 0.02;
    capsule(B, T.glove, [-0.03, -0.004, z], [-0.026, 0.034, z - 0.004], 0.0085);           // fingers up the left side
  }
  capsule(B, T.glove, [0.03, 0.0, -0.235], [0.028, 0.03, -0.285], 0.009);                   // thumb on right side
  B.add(T.gloveLeather, cylU(0.036, 0.03, 14), 0.205, -0.03, -0.035, 0.6, -0.45, 0);        // cuff
  capsule(B, T.sleeve, [-0.04, -0.045, -0.19], [-0.3, -0.36, 0.0], 0.04);                 // forearm
  B.build(group);
}

export function pistolArms(group) {
  const T = gunMaterials(), B = new Builder();
  B.add(T.glove, rbox(0.03, 0.08, 0.06, 0.012), -0.048, -0.05, 0.02, 0.18, 0, 0);
  B.add(T.glove, rbox(0.03, 0.08, 0.058, 0.012), -0.044, -0.056, -0.02, 0.18, 0, 0);
  for (let i = 0; i < 3; i++) {
    const v = -0.042 - i * 0.022;
    capsule(B, T.glove, [0.022, v, 0.005], [-0.024, v - 0.002, -0.0], 0.0085);
  }
  capsule(B, T.glove, [0.016, -0.012, 0.03], [0.014, -0.014, 0.005], 0.008);
  capsule(B, T.glove, [-0.02, -0.005, 0.03], [-0.016, -0.004, -0.02], 0.009);
  capsule(B, T.sleeve, [0.03, -0.1, 0.06], [0.16, -0.3, 0.42], 0.045);
  capsule(B, T.sleeve, [-0.03, -0.1, 0.06], [-0.17, -0.31, 0.4], 0.044);
  B.build(group);
}
