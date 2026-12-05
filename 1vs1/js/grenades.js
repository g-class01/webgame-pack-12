// Hand grenades: an M67-style frag and an M84-style flashbang.
//
// The flight is simulated with a fixed time step, so every client (and the
// bot) gets the same bounces from the same throw message. Whoever is caught
// in a blast works out their own damage or blindness, the same trust model as
// gunfire. NadeSim is pure simulation; NadeView draws it.
import * as THREE from 'three';
import { gunMaterials } from './gunmodels.js';

export const NADE = {
  frag: { fuse: 3.2, radius: 7.5, dmg: 170, rest: 0.36, name: 'M67 FRAG' },
  flash: { fuse: 1.6, range: 32, rest: 0.28, name: 'M84 FLASH' },
};
export const THROW_SPEED = 15.5;     // overhand
export const LOB_SPEED = 7.5;        // underhand toss
export const RELEASE_DELAY = 0.12;   // the grenade leaves the hand partway through the swing
const R = 0.055;           // collision radius
const G = 15;              // a little stronger than real gravity, matching the game's feel
const STEP = 1 / 120;

const _v = new THREE.Vector3(), _w = new THREE.Vector3();

// one fixed step of grenade physics: gravity, bounces off boxes and the ground
function step(g, h, colliders, rest, onBounce) {
  const p = g.pos, v = g.vel;
  v.y -= G * h;
  let nx = p.x + v.x * h, ny = p.y + v.y * h, nz = p.z + v.z * h;
  let impact = 0;
  const list = typeof colliders === 'function' ? colliders(nx, nz) : colliders;
  for (const b of list) {
    if (nx <= b.min.x - R || nx >= b.max.x + R || ny <= b.min.y - R || ny >= b.max.y + R || nz <= b.min.z - R || nz >= b.max.z + R) continue;
    // the face we came through is the axis we were outside on last step
    const outY = p.y <= b.min.y - R || p.y >= b.max.y + R;
    const outX = p.x <= b.min.x - R || p.x >= b.max.x + R;
    const outZ = p.z <= b.min.z - R || p.z >= b.max.z + R;
    let ax = outY ? 'y' : outX ? 'x' : outZ ? 'z' : null;
    if (!ax) { // already inside (spawned in a wall): push out along the shallowest axis
      const pen = { x: Math.min(nx - b.min.x, b.max.x - nx), y: Math.min(ny - b.min.y, b.max.y - ny), z: Math.min(nz - b.min.z, b.max.z - nz) };
      ax = pen.x < pen.y ? (pen.x < pen.z ? 'x' : 'z') : (pen.y < pen.z ? 'y' : 'z');
    }
    const cur = { x: p.x, y: p.y, z: p.z }[ax];
    const side = cur < (b.min[ax] + b.max[ax]) / 2 ? b.min[ax] - R - 1e-4 : b.max[ax] + R + 1e-4;
    impact = Math.max(impact, Math.abs(v[ax]));
    v[ax] = -v[ax] * rest;
    for (const o of ['x', 'y', 'z']) if (o !== ax) v[o] *= 0.72;
    if (ax === 'x') nx = side; else if (ax === 'y') ny = side; else nz = side;
  }
  if (ny < R) {
    impact = Math.max(impact, -v.y);
    ny = R;
    v.y = -v.y * rest;
    v.x *= 0.72; v.z *= 0.72;
  }
  // settled on a surface: roll to a stop instead of micro-bouncing
  if (impact > 0 && Math.abs(v.y) < 0.7) {
    v.y = 0;
    const k = Math.max(0, 1 - 5 * h);
    v.x *= k; v.z *= k;
  }
  p.set(nx, ny, nz);
  if (impact > 1.2 && onBounce) onBounce(g, impact);
  g.spin += Math.hypot(v.x, v.z) * h * 8;
}

export class NadeSim {
  constructor(world) {
    this.world = world;
    this.list = [];
    this.onBounce = null;   // (g, speed)
    this.onExplode = null;  // (g)
  }

  spawn(kind, o, v, fuse, owner) {
    const g = { kind, pos: new THREE.Vector3().fromArray(o), vel: new THREE.Vector3().fromArray(v), fuse, t: 0, acc: 0, owner, spin: 0 };
    this.list.push(g);
    return g;
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const g = this.list[i];
      g.acc += dt;
      let boom = false;
      while (g.acc >= STEP) {
        g.acc -= STEP;
        step(g, STEP, this.world.colliders, NADE[g.kind].rest, this.onBounce);
        g.t += STEP;
        if (g.t >= g.fuse) { boom = true; break; }
      }
      if (boom) { this.list.splice(i, 1); this.onExplode?.(g); }
    }
  }

  clear() { this.list.length = 0; }
}

// Where a throw ends up when the fuse runs out (used by the bot to aim).
// `near(x, z)` may return just the colliders around a point, for speed.
export function predict(world, kind, o, v, fuse, near = null) {
  const g = { pos: o.clone(), vel: v.clone(), spin: 0 };
  for (let t = 0; t < fuse; t += STEP) step(g, STEP, near || world.colliders, NADE[kind].rest, null);
  return g.pos;
}

// Sampled flight path for the aim preview. Writes positions every `every`
// physics steps into `out` (an array of Vector3) and returns how many were
// written; the last one is where the fuse runs out.
export function tracePath(world, kind, o, v, fuse, out, every = 4, near = null) {
  const g = { pos: o.clone(), vel: v.clone(), spin: 0 };
  let n = 0, i = 0;
  out[n++].copy(o);
  for (let t = 0; t < fuse && n < out.length - 1; t += STEP) {
    step(g, STEP, near || world.colliders, NADE[kind].rest, null);
    if (++i % every === 0) out[n++].copy(g.pos);
  }
  out[n++].copy(g.pos);
  return n;
}
export const PATH_DT = STEP * 4; // seconds between preview points

// Throw from an eye position along yaw/pitch (same facing convention as the camera).
export function throwVelocity(yaw, pitch, speed, carry, out = new THREE.Vector3()) {
  out.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(speed);
  out.y += 2.2;
  if (carry) { out.x += carry.x * 0.6; out.z += carry.z * 0.6; }
  return out;
}

// Frag damage to someone standing at `feet`: falls off with distance, and
// cover between them and the blast soaks up most of it.
export function fragDamage(world, center, feet, crouching) {
  const c = _v.copy(center).setY(center.y + 0.15);
  const pts = [0.3, crouching ? 0.7 : 1.0, crouching ? 1.0 : 1.6];
  const d = c.distanceTo(_w.set(feet.x, feet.y + pts[1], feet.z));
  const def = NADE.frag;
  if (d >= def.radius) return 0;
  let seen = 0;
  for (const y of pts) if (world.lineOfSight(c, _w.set(feet.x, feet.y + y, feet.z))) seen++;
  if (!seen) return d < 1.5 ? 25 : 0; // blast still wraps round thin cover at point blank
  const k = Math.pow(1 - d / def.radius, 1.5);
  return Math.round(def.dmg * k * (0.4 + 0.6 * seen / 3));
}

// How badly a flashbang blinds an eye looking along `fwd` (0..1).
export function flashAmount(world, center, eye, fwd) {
  const d = center.distanceTo(eye);
  if (d > NADE.flash.range) return 0;
  const c = _v.copy(center).setY(center.y + 0.1);
  if (!world.lineOfSight(c, eye)) return 0;
  _w.subVectors(c, eye).normalize();
  const facing = _w.dot(fwd);
  const angle = facing > 0.5 ? 1 : facing > 0 ? 0.75 : facing > -0.5 ? 0.35 : 0.15; // even behind you it whites out the edges
  const dist = Math.min(1, Math.max(0, 1 - (d - 4) / (NADE.flash.range - 4)));
  return angle * dist;
}

// Blindness duration in seconds for a flash amount.
export const blindTime = a => 0.4 + 4.6 * a;

// ------------------------------------------------------------------ rendering
function fragMesh() {
  const M = gunMaterials();
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), new THREE.MeshStandardMaterial({ color: 0x3d4630, roughness: 0.7, metalness: 0.2 }));
  body.scale.set(1, 1.15, 1);
  const fuze = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.022, 8), M.metal);
  fuze.position.y = 0.04;
  const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.07, 0.012), M.steel);
  spoon.position.set(0.026, 0.01, 0); spoon.rotation.z = -0.25;
  g.add(body, fuze, spoon);
  g.userData.spoon = spoon;
  return g;
}

function flashMesh() {
  const M = gunMaterials();
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.11, 14), new THREE.MeshStandardMaterial({ color: 0x8a8f86, roughness: 0.5, metalness: 0.55 }));
  // two dark bands of vent holes
  const holes = new THREE.Mesh(new THREE.CylinderGeometry(0.0225, 0.0225, 0.012, 14, 1, true), M.dark);
  holes.position.y = 0.022;
  const holes2 = holes.clone(); holes2.position.y = -0.022;
  const fuze = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.02, 8), M.metal);
  fuze.position.y = 0.065;
  const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.08, 0.012), M.steel);
  spoon.position.set(0.026, 0.02, 0); spoon.rotation.z = -0.15;
  g.add(body, holes, holes2, fuze, spoon);
  g.userData.spoon = spoon;
  return g;
}

export function nadeModel(kind) { return kind === 'frag' ? fragMesh() : flashMesh(); }

export class NadeView {
  constructor(scene, sim, effects) {
    this.scene = scene;
    this.sim = sim;
    this.effects = effects;
    this.meshes = new Map();
    this.spoons = [];
    this.light = new THREE.PointLight(0xffc27a, 0, 30, 2);
    scene.add(this.light);
    this.lightT = 0; this.lightMax = 0; this.lightDur = 0.1;
  }

  update(dt) {
    const seen = new Set();
    for (const g of this.sim.list) {
      let m = this.meshes.get(g);
      if (!m) {
        m = nadeModel(g.kind); m.scale.setScalar(1.6); m.userData.spoon.visible = false;
        m.userData.axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        this.scene.add(m); this.meshes.set(g, m);
        this._spoon(g);
      }
      m.position.copy(g.pos);
      // tumbles in the air, rolls along the ground
      m.rotation.set(g.spin * (0.7 + m.userData.axis.x * 0.3), g.spin * m.userData.axis.y, (g.kind === 'flash' ? Math.PI / 2 : 0) + g.spin * m.userData.axis.z * 0.5);
      seen.add(g);
    }
    for (const [g, m] of this.meshes) if (!seen.has(g)) { this.scene.remove(m); this.meshes.delete(g); }
    for (let i = this.spoons.length - 1; i >= 0; i--) {
      const s = this.spoons[i];
      s.life -= dt;
      if (s.life <= 0) { this.scene.remove(s.m); this.spoons.splice(i, 1); continue; }
      if (s.m.position.y > 0.01) {
        s.vel.y -= 12 * dt;
        s.m.position.addScaledVector(s.vel, dt);
        s.m.rotation.x += s.spin.x * dt; s.m.rotation.y += s.spin.y * dt; s.m.rotation.z += s.spin.z * dt;
        if (s.m.position.y <= 0.01) { s.m.position.y = 0.01; s.m.rotation.set(Math.PI / 2, Math.random() * 6, 0); }
      }
    }
    if (this.lightT > 0) {
      this.lightT = Math.max(0, this.lightT - dt);
      this.light.intensity = this.lightMax * Math.pow(this.lightT / this.lightDur, 2);
    }
  }

  // the safety lever springs off as the grenade leaves the hand
  _spoon(g) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.1, 0.004), gunMaterials().steel);
    m.position.copy(g.pos);
    const vel = g.vel.clone().multiplyScalar(0.25).add(new THREE.Vector3(rand(-1.5, 1.5), rand(1.5, 3), rand(-1.5, 1.5)));
    this.scene.add(m);
    this.spoons.push({ m, vel, spin: new THREE.Vector3(rand(-30, 30), rand(-30, 30), rand(-30, 30)), life: 8 });
  }

  explode(g) {
    const p = g.pos, fx = this.effects;
    this.light.position.copy(p).setY(p.y + 0.6);
    const up = _v.set(0, 1, 0);
    if (g.kind === 'frag') {
      this.light.color.setHex(0xffb060);
      this.lightMax = 900; this.lightDur = this.lightT = 0.18;
      // fireball, then a dirty smoke column and kicked-up dust
      for (let i = 0; i < 7; i++) fx.puff(_w.copy(p).add(new THREE.Vector3(rand(-0.5, 0.5), rand(0.1, 0.8), rand(-0.5, 0.5))), 0xffa040, rand(1.2, 2), rand(0.12, 0.22), new THREE.Vector3(rand(-2, 2), rand(1, 3), rand(-2, 2)), 1);
      for (let i = 0; i < 12; i++) fx.puff(_w.copy(p).add(new THREE.Vector3(rand(-1, 1), rand(0.2, 1.2), rand(-1, 1))), i % 3 ? 0x4a4743 : 0x6b6257, rand(1.6, 3), rand(2.5, 4.5), new THREE.Vector3(rand(-1.2, 1.2), rand(0.6, 1.8), rand(-1.2, 1.2)), 0.85);
      for (let i = 0; i < 8; i++) fx.puff(_w.copy(p).setY(0.2), 0x8a7a62, rand(1, 2), rand(1, 2), new THREE.Vector3(rand(-5, 5), rand(0.2, 1), rand(-5, 5)), 0.6);
      fx.sparkBurst(p, up, 40);
      if (p.y < 0.4) fx.scorch(p);
    } else {
      this.light.color.setHex(0xf4f8ff);
      this.lightMax = 2500; this.lightDur = this.lightT = 0.12;
      for (let i = 0; i < 6; i++) fx.puff(_w.copy(p).add(new THREE.Vector3(rand(-0.3, 0.3), rand(0, 0.4), rand(-0.3, 0.3))), 0xd8d8d4, rand(0.8, 1.4), rand(1.5, 2.5), new THREE.Vector3(rand(-0.6, 0.6), rand(0.3, 0.9), rand(-0.6, 0.6)), 0.7);
      fx.sparkBurst(p, up, 25);
    }
  }

  clear() {
    for (const m of this.meshes.values()) this.scene.remove(m);
    this.meshes.clear();
    for (const s of this.spoons) this.scene.remove(s.m);
    this.spoons.length = 0;
  }
}

// ------------------------------------------------------------------ aim preview
// Dotted arc of where the held grenade will go. It is drawn up to the moment
// the fuse runs out, so its length is the time left: bigger dots mark every
// half second, and a ring marks where it will be when it goes off.
function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class NadeAim {
  constructor(scene, max = 110) {
    this.pts = Array.from({ length: max }, () => new THREE.Vector3());
    const tex = dotTexture();
    const mk = (size) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }));
      pts.frustumCulled = false;
      pts.renderOrder = 5;
      scene.add(pts);
      return pts;
    };
    this.dots = mk(0.055);
    this.ticks = mk(0.13);
    const ringMat = (op) => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32).rotateX(-Math.PI / 2), ringMat(0.9));
    this.danger = new THREE.Mesh(new THREE.RingGeometry(1.95, 2.05, 48).rotateX(-Math.PI / 2), ringMat(0.35));
    this.ring.renderOrder = this.danger.renderOrder = 5;
    scene.add(this.ring, this.danger);
    this.hide();
  }

  hide() { this.dots.visible = this.ticks.visible = this.ring.visible = this.danger.visible = false; }

  show(world, kind, o, v, fuse, near) {
    const n = tracePath(world, kind, o, v, Math.max(0.02, fuse), this.pts, 4, near);
    const col = kind === 'frag' ? [1, 0.55, 0.2] : [0.75, 0.88, 1];
    const tickEvery = Math.round(0.5 / PATH_DT);
    const dp = this.dots.geometry.attributes.position, dc = this.dots.geometry.attributes.color;
    const tp = this.ticks.geometry.attributes.position, tc = this.ticks.geometry.attributes.color;
    let nt = 0;
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      // skip the first few dots right at the hand; fade a little with distance
      const f = i < 3 ? 0 : 0.55 + 0.45 * (1 - i / n);
      dp.setXYZ(i, p.x, p.y, p.z);
      dc.setXYZ(i, col[0] * f, col[1] * f, col[2] * f);
      if (i > 0 && i % tickEvery === 0) { tp.setXYZ(nt, p.x, p.y, p.z); tc.setXYZ(nt, col[0], col[1], col[2]); nt++; }
    }
    dp.needsUpdate = dc.needsUpdate = tp.needsUpdate = tc.needsUpdate = true;
    this.dots.geometry.setDrawRange(0, n);
    this.ticks.geometry.setDrawRange(0, nt);
    const end = this.pts[n - 1];
    this.ring.position.set(end.x, end.y - 0.05 + 0.02, end.z);
    this.ring.material.color.setRGB(col[0], col[1], col[2]);
    this.danger.position.copy(this.ring.position);
    this.danger.material.color.setRGB(1, 0.25, 0.15);
    this.dots.visible = this.ticks.visible = this.ring.visible = true;
    this.danger.visible = kind === 'frag';
  }
}

function rand(a, b) { return a + Math.random() * (b - a); }
