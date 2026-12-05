// Procedural, tileable PBR-ish textures generated on canvas at load time.
// Every texture also gets a normal map derived from its luminance.
import * as THREE from 'three';

// mulberry32: small, fast, well distributed seeded PRNG
let seed = 1337;
function rand() {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Tileable value noise
function makeNoise(period) {
  const v = new Float32Array(period * period);
  for (let i = 0; i < v.length; i++) v[i] = rand();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = v[y0 * period + x0], b = v[y0 * period + x1], c = v[y1 * period + x0], d = v[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function makeFbm(basePeriod, octaves) {
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push({ n: makeNoise(basePeriod << o), p: basePeriod << o, a: Math.pow(0.5, o) });
  const norm = layers.reduce((s, l) => s + l.a, 0);
  // u,v in [0,1)
  return (u, v) => {
    let s = 0;
    for (const l of layers) s += l.n(u * l.p, v * l.p) * l.a;
    return s / norm;
  };
}

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function pixels(c, fn) {
  const g = c.getContext('2d');
  const S = c.width;
  const img = g.createImageData(S, S);
  const out = [0, 0, 0];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      fn(x / S, y / S, out, x, y);
      const i = (y * S + x) * 4;
      img.data[i] = out[0]; img.data[i + 1] = out[1]; img.data[i + 2] = out[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return g;
}

function normalFromCanvas(c, strength) {
  const S = c.width;
  const src = c.getContext('2d').getImageData(0, 0, S, S).data;
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = (src[i * 4] * 0.3 + src[i * 4 + 1] * 0.59 + src[i * 4 + 2] * 0.11) / 255;
  const n = canvas(S);
  const g = n.getContext('2d');
  const img = g.createImageData(S, S);
  const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      img.data[i] = (-dx / len * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy / len * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return n;
}

function finish(c, normalStrength, maxAniso) {
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(normalFromCanvas(c, normalStrength));
  for (const t of [map, normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
  }
  return { map, normalMap };
}

const clamp = v => v < 0 ? 0 : v > 255 ? 255 : v;

export function buildTextures(renderer) {
  const A = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const T = {};

  // ---------- ground: packed dirt / gravel ----------
  {
    const c = canvas(512);
    const f = makeFbm(4, 6), f2 = makeFbm(16, 3);
    const g = pixels(c, (u, v, o) => {
      const n = f(u, v), m = f2(u, v), grain = rand();
      const k = n * 0.75 + m * 0.25;
      o[0] = clamp(70 + k * 70 + grain * 18);
      o[1] = clamp(64 + k * 62 + grain * 16);
      o[2] = clamp(52 + k * 48 + grain * 14);
    });
    for (let i = 0; i < 900; i++) {
      const x = rand() * 512, y = rand() * 512, r = 0.6 + rand() * 2.4, l = 60 + rand() * 110;
      g.fillStyle = `rgb(${l},${l * 0.95},${l * 0.88})`;
      g.beginPath(); g.ellipse(x, y, r, r * (0.6 + rand() * 0.4), rand() * 3, 0, 7); g.fill();
    }
    T.ground = finish(c, 3, A);
  }

  // ---------- concrete with form-panel seams ----------
  {
    const c = canvas(512);
    const f = makeFbm(4, 6), st = makeFbm(2, 4);
    const g = pixels(c, (u, v, o) => {
      const n = f(u, v), s = st(u, v), grain = rand();
      let l = 128 + (n - 0.5) * 60 + grain * 14;
      if (s > 0.55) l -= (s - 0.55) * 120;
      o[0] = clamp(l + 4); o[1] = clamp(l + 2); o[2] = clamp(l - 2);
    });
    g.strokeStyle = 'rgba(40,40,40,0.55)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 256); g.lineTo(512, 256); g.moveTo(256, 0); g.lineTo(256, 512); g.stroke();
    g.beginPath(); g.moveTo(0, 1); g.lineTo(512, 1); g.moveTo(1, 0); g.lineTo(1, 512); g.stroke();
    g.fillStyle = 'rgba(30,30,30,0.8)';
    for (let x = 64; x < 512; x += 128) for (let y = 64; y < 512; y += 128) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(30,30,30,0.5)'; g.lineWidth = 1;
    for (let k = 0; k < 6; k++) {
      let x = rand() * 512, y = rand() * 512, a = rand() * 6.28;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 40; s++) { a += (rand() - 0.5) * 0.9; x += Math.cos(a) * 4; y += Math.sin(a) * 4; g.lineTo(x, y); }
      g.stroke();
    }
    T.concrete = finish(c, 2.5, A);
  }

  // ---------- brick ----------
  {
    const c = canvas(512);
    const f = makeFbm(8, 4);
    const g = pixels(c, (u, v, o) => { const l = 150 + f(u, v) * 40 + rand() * 20; o[0] = clamp(l); o[1] = clamp(l * 0.96); o[2] = clamp(l * 0.9); });
    const rows = 16, cols = 5, bh = 512 / rows, bw = 512 / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw / 2;
      for (let k = -1; k < cols + 1; k++) {
        const x = k * bw + off, y = r * bh;
        const base = 0.75 + rand() * 0.35;
        const rr = 120 * base, gg = 58 * base, bb = 42 * base;
        g.fillStyle = `rgb(${rr | 0},${gg | 0},${bb | 0})`;
        g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
        for (let s = 0; s < 40; s++) {
          const d = rand() * 30 - 15;
          g.fillStyle = `rgba(${clamp(rr + d) | 0},${clamp(gg + d) | 0},${clamp(bb + d) | 0},0.6)`;
          g.fillRect(x + 3 + rand() * (bw - 10), y + 3 + rand() * (bh - 10), 2 + rand() * 6, 1 + rand() * 3);
        }
      }
    }
    T.brick = finish(c, 4, A);
  }

  // ---------- wooden crate (one per face, not tiled) ----------
  {
    const c = canvas(512);
    const grain = makeFbm(4, 4);
    const g = pixels(c, (u, v, o) => {
      const plank = Math.floor(v * 5);
      const n = grain(u * 0.5 + plank * 0.37, v * 0.05 + plank * 0.21);
      const lines = Math.sin((v * 5 * 30 + n * 18) * Math.PI) * 0.5 + 0.5;
      const tone = 0.85 + ((plank * 7919) % 13) / 60;
      const l = (120 + lines * 30 + n * 40) * tone;
      o[0] = clamp(l * 1.05); o[1] = clamp(l * 0.78); o[2] = clamp(l * 0.48);
    });
    g.fillStyle = 'rgba(25,15,8,0.85)';
    for (let i = 1; i < 5; i++) g.fillRect(0, i * 102.4 - 2, 512, 4);
    const frame = (x, y, w, h) => {
      g.fillStyle = 'rgb(120,88,52)'; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, y + h - 3, w, 3); g.fillRect(x + w - 3, y, 3, h);
      g.fillStyle = 'rgba(255,230,190,0.18)'; g.fillRect(x, y, w, 2); g.fillRect(x, y, 2, h);
    };
    frame(0, 0, 512, 44); frame(0, 468, 512, 44); frame(0, 0, 44, 512); frame(468, 0, 44, 512);
    g.save(); g.translate(256, 256); g.rotate(Math.atan2(424, 424)); frame(-300, -22, 600, 44); g.restore();
    g.fillStyle = 'rgb(50,50,52)';
    for (const [x, y] of [[22, 22], [490, 22], [22, 490], [490, 490]]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(20,20,20,0.6)'; g.font = 'bold 40px monospace'; g.textAlign = 'center';
    g.fillText('AMMO 5.56', 256, 140);
    T.crate = finish(c, 3, A);
  }

  // ---------- corrugated shipping container metal ----------
  T.container = {};
  for (const [name, col] of Object.entries({ blue: [38, 72, 118], red: [128, 36, 28], green: [52, 86, 54], orange: [176, 92, 30], gray: [110, 112, 110] })) {
    const c = canvas(512);
    const rust = makeFbm(4, 5), streak = makeFbm(8, 3);
    pixels(c, (u, v, o) => {
      const p = (u * 8) % 1;
      // trapezoid corrugation profile
      const prof = p < 0.1 ? p / 0.1 : p < 0.45 ? 1 : p < 0.55 ? 1 - (p - 0.45) / 0.1 : 0;
      const shade = 0.72 + prof * 0.38 + (p > 0.45 && p < 0.55 ? -0.12 : 0);
      const r = rust(u, v), s = streak(u * 4, v * 0.25);
      let k = Math.max(0, (r - 0.58) * 3) + Math.max(0, (s - 0.6) * 1.5) * (1 - v * 0.5);
      k = Math.min(1, k);
      const dirt = v > 0.85 ? (v - 0.85) * 2 : 0;
      for (let i = 0; i < 3; i++) {
        const rc = [110, 62, 34][i];
        o[i] = clamp((col[i] * (1 - k) + rc * k) * shade * (1 - dirt) + rand() * 8);
      }
    });
    T.container[name] = finish(c, 6, A);
  }

  // ---------- sandbags ----------
  {
    const c = canvas(512);
    const f = makeFbm(16, 3);
    const g = pixels(c, (u, v, o) => { const l = 60 + f(u, v) * 30; o[0] = clamp(l); o[1] = clamp(l * 0.92); o[2] = clamp(l * 0.75); });
    const rows = 5, bh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 128;
      for (let k = -1; k < 3; k++) {
        const x = k * 256 + off + 128, y = r * bh + bh / 2;
        const gr = g.createRadialGradient(x - 30, y - 20, 10, x, y, 140);
        const t = 0.9 + rand() * 0.2;
        gr.addColorStop(0, `rgb(${196 * t | 0},${178 * t | 0},${134 * t | 0})`);
        gr.addColorStop(0.7, `rgb(${150 * t | 0},${134 * t | 0},${98 * t | 0})`);
        gr.addColorStop(1, `rgb(${70 * t | 0},${62 * t | 0},${45 * t | 0})`);
        g.fillStyle = gr;
        g.beginPath(); g.ellipse(x, y, 124, bh / 2 - 3, 0, 0, 7); g.fill();
        g.strokeStyle = 'rgba(60,50,35,0.35)'; g.lineWidth = 1;
        for (let s = 0; s < 14; s++) { const yy = y - bh / 2 + 8 + s * (bh - 16) / 14; g.beginPath(); g.moveTo(x - 100, yy); g.lineTo(x + 100, yy); g.stroke(); }
      }
    }
    T.sandbag = finish(c, 5, A);
  }

  // ---------- painted / scuffed metal ----------
  {
    const c = canvas(256);
    const f = makeFbm(8, 4);
    const g = pixels(c, (u, v, o) => { const l = 150 + (f(u, v) - 0.5) * 50 + rand() * 10; o[0] = o[1] = o[2] = clamp(l); });
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    for (let i = 0; i < 60; i++) { const x = rand() * 256, y = rand() * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand() * 30 - 15, y + rand() * 6 - 3); g.stroke(); }
    T.metal = finish(c, 1.5, A);
  }

  // ---------- plaster ----------
  {
    const c = canvas(512);
    const f = makeFbm(8, 6), d = makeFbm(6, 4);
    pixels(c, (u, v, o) => {
      const n = f(u, v), dd = d(u, v);
      let l = 175 + (n - 0.5) * 40 + rand() * 8;
      if (dd > 0.7) { const e = Math.min(1, (dd - 0.7) * 25); o[0] = clamp(l - e * 45); o[1] = clamp(l * 0.95 - e * 55); o[2] = clamp(l * 0.84 - e * 60); return; }
      l -= Math.max(0, v - 0.8) * 120;
      o[0] = clamp(l * 1.0); o[1] = clamp(l * 0.95); o[2] = clamp(l * 0.84);
    });
    T.plaster = finish(c, 3, A);
  }

  return T;
}
