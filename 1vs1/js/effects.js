// Pooled visual effects: tracers, bullet holes, sparks, dust, blood.
import * as THREE from 'three';

function radialTexture(stops, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function flashTexture() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) {
    g.rotate((Math.PI * 2) / 7 + Math.random() * 0.3);
    const len = S * (0.3 + Math.random() * 0.2);
    const gr = g.createLinearGradient(0, 0, len, 0);
    gr.addColorStop(0, 'rgba(255,240,200,1)');
    gr.addColorStop(0.4, 'rgba(255,170,60,0.8)');
    gr.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, -S * 0.04); g.lineTo(len, 0); g.lineTo(0, S * 0.04); g.fill();
  }
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, S * 0.25);
  gr.addColorStop(0, 'rgba(255,255,240,1)');
  gr.addColorStop(0.5, 'rgba(255,190,90,0.7)');
  gr.addColorStop(1, 'rgba(255,120,30,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, S * 0.25, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function holeTexture() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(5,5,5,1)');
  gr.addColorStop(0.18, 'rgba(15,12,10,1)');
  gr.addColorStop(0.3, 'rgba(60,55,50,0.8)');
  gr.addColorStop(0.55, 'rgba(40,38,35,0.35)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(20,20,20,0.6)';
  for (let i = 0; i < 6; i++) {
    const a = Math.random() * 6.28;
    g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 + Math.cos(a) * S * 0.35, S / 2 + Math.sin(a) * S * 0.35); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _z = new THREE.Vector3(0, 0, 1);

export class Effects {
  constructor(scene) {
    this.scene = scene;

    // ---- tracers: short glowing streaks travelling along the bullet path
    this.tracers = [];
    const tg = new THREE.CylinderGeometry(0.012, 0.012, 1, 5, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    const tm = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(tg, tm.clone());
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ m, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 0, active: false });
    }

    // ---- bullet hole decals
    this.holes = [];
    this.holeIdx = 0;
    const hg = new THREE.PlaneGeometry(0.09, 0.09);
    const hm = new THREE.MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    for (let i = 0; i < 90; i++) {
      const m = new THREE.Mesh(hg, hm);
      m.visible = false;
      scene.add(m);
      this.holes.push(m);
    }

    // ---- blast scorch marks
    this.scorches = [];
    this.scorchIdx = 0;
    const scTex = radialTexture([[0, 'rgba(8,7,6,0.95)'], [0.35, 'rgba(20,17,14,0.8)'], [0.7, 'rgba(30,26,22,0.35)'], [1, 'rgba(0,0,0,0)']], 128);
    const scm = new THREE.MeshStandardMaterial({ map: scTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), scm);
      m.visible = false;
      scene.add(m);
      this.scorches.push(m);
    }

    // ---- sprites for dust / blood / smoke puffs
    this.puffs = [];
    const dustTex = radialTexture([[0, 'rgba(255,255,255,0.9)'], [0.4, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]);
    for (let i = 0; i < 90; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dustTex, transparent: true, depthWrite: false }));
      s.visible = false;
      scene.add(s);
      this.puffs.push({ s, vel: new THREE.Vector3(), life: 0, max: 1, grow: 1, active: false, alpha: 1 });
    }

    // ---- sparks (points)
    this.sparkMax = 200;
    this.sparkPos = new Float32Array(this.sparkMax * 3);
    this.sparkVel = new Float32Array(this.sparkMax * 3);
    this.sparkLife = new Float32Array(this.sparkMax);
    this.sparkIdx = 0;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    const sparkTex = radialTexture([[0, 'rgba(255,240,200,1)'], [0.3, 'rgba(255,170,60,0.9)'], [1, 'rgba(255,80,0,0)']], 32);
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.07, map: sparkTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
    for (let i = 0; i < this.sparkMax; i++) this.sparkPos[i * 3 + 1] = -1000;
  }

  tracer(from, to, speed = 450) {
    const t = this.tracers.find(x => !x.active);
    if (!t) return;
    t.from.copy(from);
    t.dir.subVectors(to, from);
    t.len = t.dir.length();
    if (t.len < 2) return;
    t.dir.divideScalar(t.len);
    t.t = 0;
    t.speed = speed;
    t.active = true;
    t.m.visible = true;
    t.m.quaternion.setFromUnitVectors(_z, t.dir); // local -Z (the streak) trails behind the head
  }

  hole(point, normal) {
    const m = this.holes[this.holeIdx++ % this.holes.length];
    m.position.copy(point).addScaledVector(normal, 0.005);
    m.quaternion.setFromUnitVectors(_z, normal);
    m.rotateZ(Math.random() * 6.28);
    const s = 0.7 + Math.random() * 0.6;
    m.scale.set(s, s, s);
    m.visible = true;
  }

  scorch(point, size = 2.6) {
    const m = this.scorches[this.scorchIdx++ % this.scorches.length];
    m.position.copy(point).setY(0.01);
    m.rotation.set(-Math.PI / 2, 0, Math.random() * 6.28);
    m.scale.setScalar(size);
    m.visible = true;
  }

  puff(pos, color, size, life, vel, alpha = 0.8) {
    const p = this.puffs.find(x => !x.active) || this.puffs[Math.floor(Math.random() * this.puffs.length)];
    p.active = true;
    p.life = 0; p.max = life; p.grow = size; p.alpha = alpha;
    p.s.position.copy(pos);
    p.s.material.color.set(color);
    p.s.material.opacity = alpha;
    p.s.scale.setScalar(size * 0.3);
    p.vel.copy(vel);
    p.s.visible = true;
  }

  sparkBurst(pos, normal, n = 10) {
    for (let i = 0; i < n; i++) {
      const k = this.sparkIdx++ % this.sparkMax;
      this.sparkPos[k * 3] = pos.x; this.sparkPos[k * 3 + 1] = pos.y; this.sparkPos[k * 3 + 2] = pos.z;
      _a.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(4).addScaledVector(normal, 3 + Math.random() * 3);
      this.sparkVel[k * 3] = _a.x; this.sparkVel[k * 3 + 1] = _a.y; this.sparkVel[k * 3 + 2] = _a.z;
      this.sparkLife[k] = 0.25 + Math.random() * 0.3;
    }
  }

  impact(point, normal, surface) {
    if (surface === 'flesh') {
      for (let i = 0; i < 3; i++)
        this.puff(point, 0x7a0a06, 0.5 + Math.random() * 0.3, 0.35, _b.set(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5).addScaledVector(normal, 0.8), 0.85);
      return;
    }
    this.hole(point, normal);
    if (surface === 'metal') { this.sparkBurst(point, normal, 12); this.puff(point, 0x9a9a9a, 0.4, 0.4, _b.copy(normal).multiplyScalar(0.4), 0.4); }
    else {
      const col = surface === 'wood' ? 0x8a6a45 : surface === 'ground' ? 0x8a7a62 : 0xb0aaa0;
      this.puff(point, col, 0.9, 0.9, _b.copy(normal).multiplyScalar(0.9).add(_a.set(0, 0.25, 0)), 0.7);
      this.puff(point, col, 0.5, 0.5, _b.copy(normal).multiplyScalar(1.8), 0.6);
      this.sparkBurst(point, normal, 3);
    }
  }

  update(dt) {
    for (const t of this.tracers) {
      if (!t.active) continue;
      t.t += dt * t.speed;
      const head = Math.min(t.t, t.len);
      const streak = Math.min(head, 6);
      if (t.t - 6 > t.len) { t.active = false; t.m.visible = false; continue; }
      t.m.position.copy(t.from).addScaledVector(t.dir, head);
      t.m.scale.set(1, 1, Math.max(0.01, streak - Math.max(0, t.t - t.len)));
    }
    for (const p of this.puffs) {
      if (!p.active) continue;
      p.life += dt;
      const k = p.life / p.max;
      if (k >= 1) { p.active = false; p.s.visible = false; continue; }
      p.s.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.pow(0.1, dt));
      p.s.scale.setScalar(p.grow * (0.3 + k * 0.9));
      p.s.material.opacity = p.alpha * (1 - k) * (1 - k);
    }
    const P = this.sparkPos, V = this.sparkVel, L = this.sparkLife;
    for (let i = 0; i < this.sparkMax; i++) {
      if (L[i] <= 0) continue;
      L[i] -= dt;
      if (L[i] <= 0) { P[i * 3 + 1] = -1000; continue; }
      V[i * 3 + 1] -= 9.8 * dt;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;
  }

  clearHoles() { for (const h of this.holes) h.visible = false; for (const m of this.scorches) m.visible = false; }
}
