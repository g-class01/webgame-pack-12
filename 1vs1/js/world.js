// Map construction: a point-symmetric industrial compound so both spawns are fair.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { buildTextures } from './textures.js';

export const ARENA = { minX: -46, maxX: 46, minZ: -34, maxZ: 34 };

// Box geometry whose UVs are scaled to world size so textures tile at `tile` metres.
function boxGeo(w, h, d, tile) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (tile) {
    const uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) {
      for (let i = 0; i < 4; i++) {
        const k = f * 4 + i;
        uv.setXY(k, uv.getX(k) * dims[f][0] / tile, uv.getY(k) * dims[f][1] / tile);
      }
    }
  }
  return g;
}

export class World {
  constructor(scene, renderer, quality) {
    this.scene = scene;
    this.colliders = [];   // THREE.Box3[]
    this.meshes = [];      // raycast targets (solid geometry)
    this.footprints = [];  // for minimap {x0,z0,x1,z1,h}
    this.spawns = [];      // {x,z,yaw}
    this.quality = quality;

    const T = buildTextures(renderer);
    const std = (tex, opts = {}) => new THREE.MeshStandardMaterial({
      map: tex.map, normalMap: tex.normalMap, normalScale: new THREE.Vector2(1, 1), roughness: 0.9, metalness: 0, ...opts,
    });
    this.mat = {
      ground: std(T.ground, { roughness: 1 }),
      concrete: std(T.concrete, { roughness: 0.92 }),
      brick: std(T.brick, { roughness: 0.95 }),
      crate: std(T.crate, { roughness: 0.85 }),
      sandbag: std(T.sandbag, { roughness: 1 }),
      metal: std(T.metal, { roughness: 0.45, metalness: 0.75, color: 0x6a6f74 }),
      plaster: std(T.plaster, { roughness: 0.95 }),
      container: Object.fromEntries(Object.entries(T.container).map(([k, t]) => [k, std(t, { roughness: 0.6, metalness: 0.35 })])),
    };

    this.mat.crate.userData.surface = 'wood';
    this.mat.metal.userData.surface = 'metal';
    this.mat.ground.userData.surface = 'ground';
    this.mat.sandbag.userData.surface = 'ground';
    for (const m of Object.values(this.mat.container)) m.userData.surface = 'metal';

    this._lights(renderer);
    this._ground();
    this._layout();
    this._skyline();
  }

  // ---------------------------------------------------------------- lighting
  _lights(renderer) {
    const scene = this.scene;
    const sky = new Sky();
    sky.scale.setScalar(4000);
    const u = sky.material.uniforms;
    u.turbidity.value = 6;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 32), THREE.MathUtils.degToRad(135));
    u.sunPosition.value.copy(sun);
    scene.add(sky);

    // Image based lighting from the sky
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(100);
    envSky.material.uniforms.sunPosition.value.copy(sun);
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = u[k].value;
    envScene.add(envSky);
    scene.environment = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
    scene.environmentIntensity = 0.55;

    scene.fog = new THREE.FogExp2(0xb8c4cc, 0.0065);

    const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x5a4a38, 0.55);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff1dc, 3.2);
    dir.position.copy(sun).multiplyScalar(80);
    dir.target.position.set(0, 0, 0);
    if (this.quality === 'high') {
      dir.castShadow = true;
      dir.shadow.mapSize.set(4096, 4096);
      const s = dir.shadow.camera;
      s.left = -58; s.right = 58; s.top = 58; s.bottom = -58; s.near = 10; s.far = 200;
      dir.shadow.bias = -0.0004;
      dir.shadow.normalBias = 0.03;
    }
    scene.add(dir, dir.target);
    this.sunDir = sun.clone();
    this.lights = { hemi, dir };
  }

  _ground() {
    const size = 400;
    const g = new THREE.PlaneGeometry(size, size);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size / 5, uv.getY(i) * size / 5);
    const m = new THREE.Mesh(g, this.mat.ground);
    m.rotation.x = -Math.PI / 2;
    m.receiveShadow = true;
    m.userData.surface = 'ground';
    this.scene.add(m);
    this.meshes.push(m);
    this.groundMesh = m;
  }

  // Adds a solid box. (x, z) centre, y = bottom.
  box(x, y, z, w, h, d, mat, tile = 2, opts = {}) {
    const m = new THREE.Mesh(boxGeo(w, h, d, tile), mat);
    m.position.set(x, y + h / 2, z);
    m.userData.surface = mat.userData.surface || 'concrete';
    const sh = this.quality === 'high';
    m.castShadow = sh && opts.cast !== false;
    m.receiveShadow = sh;
    this.scene.add(m);
    if (opts.solid !== false) {
      this.meshes.push(m);
      this.colliders.push(new THREE.Box3(new THREE.Vector3(x - w / 2, y, z - d / 2), new THREE.Vector3(x + w / 2, y + h, z + d / 2)));
      if (!opts.noMap) this.footprints.push({ x0: x - w / 2, z0: z - d / 2, x1: x + w / 2, z1: z + d / 2, h: y + h });
    }
    return m;
  }

  // ---------------------------------------------------------------- layout
  _layout() {
    const M = this.mat;
    const H = 5.5;
    const { minX, maxX, minZ, maxZ } = ARENA;

    // perimeter walls
    this.box(0, 0, minZ - 0.5, maxX - minX + 2, H, 1, M.concrete, 4);
    this.box(0, 0, maxZ + 0.5, maxX - minX + 2, H, 1, M.concrete, 4);
    this.box(minX - 0.5, 0, 0, 1, H, maxZ - minZ, M.concrete, 4);
    this.box(maxX + 0.5, 0, 0, 1, H, maxZ - minZ, M.concrete, 4);
    // wall top caps
    for (const [x, z, w, d] of [[0, minZ - 0.5, maxX - minX + 2.4, 1.4], [0, maxZ + 0.5, maxX - minX + 2.4, 1.4], [minX - 0.5, 0, 1.4, maxZ - minZ], [maxX + 0.5, 0, 1.4, maxZ - minZ]])
      this.box(x, H, z, w, 0.25, d, M.concrete, 2, { noMap: true });

    // central building (symmetric by itself)
    this._building();

    // everything below is placed on the A side and mirrored through the origin
    const C = M.container;
    const mirror = (fn) => { fn(1); fn(-1); };
    mirror(s => {
      const X = v => v * s, Z = v => v * s;
      // shipping containers (6.1 x 2.6 x 2.45)
      this._container(X(-28), 0, Z(9), 'z', C.blue);
      this._container(X(-23), 0, Z(-7), 'x', C.red);
      this._container(X(-23), 2.6, Z(-7), 'x', C.green);
      this._container(X(-11), 0, Z(19), 'x', C.orange);
      this._container(X(-14), 0, Z(-17), 'z', C.green);
      this._container(X(-35), 0, Z(-22), 'x', C.blue);
      this._container(X(-35), 0, Z(-24.5), 'x', C.gray);
      this._container(X(-40), 0, Z(28), 'x', C.red);

      // watchtower platform with stairs
      this._tower(X(-21), Z(-24), s);

      // crates
      this._crate(X(-17), 0, Z(4), 1.4); this._crate(X(-17), 0, Z(5.5), 1.4); this._crate(X(-17), 1.4, Z(4.7), 1.2);
      this._crate(X(-6), 0, Z(13), 1.2); this._crate(X(-4.6), 0, Z(13.2), 1.2);
      this._crate(X(-31), 0, Z(24), 1.4); this._crate(X(-29.5), 0, Z(23.5), 1);
      this._crate(X(-40), 0, Z(-9), 1.4); this._crate(X(-40), 0, Z(-10.5), 1.4); this._crate(X(-40), 1.4, Z(-9.8), 1.2);
      this._crate(X(-8), 0, Z(-26), 1.4); this._crate(X(-9.5), 0, Z(-26.3), 1.2);
      this._crate(X(-26), 0, Z(1), 1.2);

      // sandbag cover
      this._sandbags(X(-34), Z(7), 0.8, 4.5);
      this._sandbags(X(-34), Z(-7), 0.8, 4.5);
      this._sandbags(X(-11), Z(-11), 4, 0.8);
      this._sandbags(X(-20), Z(17), 0.8, 3.5);
      this._sandbags(X(-2), Z(-30), 4, 0.8);

      // concrete jersey barriers
      this.box(X(-20), 0, Z(12), 3.2, 0.95, 0.6, M.concrete, 2);
      this.box(X(0), 0, Z(-20), 3.2, 0.95, 0.6, M.concrete, 2);
      this.box(X(-4), 0, Z(-20), 3.2, 0.95, 0.6, M.concrete, 2);
      this.box(X(-30), 0, Z(-12), 0.6, 0.95, 3.2, M.concrete, 2);

      // low brick walls
      this.box(X(-15), 0, Z(-28), 6, 1.5, 0.5, M.brick, 1.2);
      this.box(X(-42), 0, Z(15), 0.5, 1.8, 5, M.brick, 1.2);
      this.box(X(-27), 0, Z(19), 4, 2.4, 0.5, M.brick, 1.2);
      this.box(X(-25.3), 0, Z(20.75), 0.5, 2.4, 3, M.brick, 1.2);

      // barrels
      for (const [bx, bz] of [[-19, -12], [-18.4, -12.7], [-30, 15], [-5, 26], [-5.7, 26.6], [-37, 18]]) this._barrel(X(bx), Z(bz));

      // spawns on this half
      for (const [x, z] of [[-42, 0], [-41, -16], [-41, 22], [-31, -29], [-30, 30], [-24, 3], [-12, 27], [-14, -22]]) {
        const sx = X(x), sz = Z(z);
        this.spawns.push({ x: sx, z: sz, yaw: Math.atan2(sx, sz), side: s > 0 ? 'A' : 'B' }); // face towards centre
      }
    });
  }

  _container(x, y, z, axis, mat) {
    const L = 6.06, Hc = 2.6, W = 2.44;
    const [w, d] = axis === 'x' ? [L, W] : [W, L];
    this.box(x, y, z, w, Hc, d, mat, 2.4);
    // dark corner castings / frame rails for realism
    const fm = this.mat.metal;
    for (const sy of [y, y + Hc - 0.12]) {
      if (axis === 'x') {
        this.box(x, sy, z - W / 2 - 0.01, L + 0.02, 0.12, 0.06, fm, 1, { solid: false, cast: false });
        this.box(x, sy, z + W / 2 + 0.01, L + 0.02, 0.12, 0.06, fm, 1, { solid: false, cast: false });
      } else {
        this.box(x - W / 2 - 0.01, sy, z, 0.06, 0.12, L + 0.02, fm, 1, { solid: false, cast: false });
        this.box(x + W / 2 + 0.01, sy, z, 0.06, 0.12, L + 0.02, fm, 1, { solid: false, cast: false });
      }
    }
  }

  _crate(x, y, z, s) {
    const m = this.box(x, y, z, s, s, s, this.mat.crate, 0);
    m.rotation.y = 0;
  }

  _sandbags(x, z, w, d) {
    this.box(x, 0, z, w, 1.05, d, this.mat.sandbag, 1.2);
  }

  _barrel(x, z) {
    const colors = [0x2d4a6b, 0x7a2b20, 0x3d5a32, 0x8a6a1e];
    const mat = this.mat.metal.clone();
    mat.color.setHex(colors[Math.floor(Math.abs(x * 7 + z * 3)) % colors.length]);
    mat.metalness = 0.5; mat.roughness = 0.55;
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 20);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, 0.45, z);
    m.userData.surface = 'metal';
    m.castShadow = m.receiveShadow = this.quality === 'high';
    this.scene.add(m);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.018, 6, 20), mat);
    rim.rotation.x = Math.PI / 2;
    for (const y of [0.3, 0.6]) { const r = rim.clone(); r.position.set(x, y, z); this.scene.add(r); }
    this.meshes.push(m);
    this.colliders.push(new THREE.Box3(new THREE.Vector3(x - 0.3, 0, z - 0.3), new THREE.Vector3(x + 0.3, 0.9, z + 0.3)));
    this.footprints.push({ x0: x - 0.3, z0: z - 0.3, x1: x + 0.3, z1: z + 0.3, h: 0.9 });
  }

  _tower(x, z, s) {
    const M = this.mat;
    const P = 5, top = 2.6, th = 0.25;
    // posts
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.box(x + dx * (P / 2 - 0.15), 0, z + dz * (P / 2 - 0.15), 0.3, top - th, 0.3, M.metal, 1);
    // deck
    this.box(x, top - th, z, P, th, P, M.concrete, 2);
    // railings (low walls) on three sides, stairs side open
    const rh = 1.05;
    this.box(x, top, z - s * (P / 2 - 0.1), P, rh, 0.2, M.plaster, 2);
    this.box(x - s * (P / 2 - 0.1), top, z, 0.2, rh, P, M.plaster, 2);
    this.box(x + s * (P / 2 - 0.1), top, z - s * 0.9, 0.2, rh, P - 1.8, M.plaster, 2);
    // stairs leading off the open side towards +z (for s=1)
    const steps = 11, rise = top / steps, run = 0.36;
    for (let i = 0; i < steps; i++) {
      const sz = z + s * (P / 2 + (steps - i) * run - run / 2);
      this.box(x + s * 1.6, 0, sz, 1.5, rise * (i + 1), run, M.concrete, 2);
    }
  }

  _building() {
    const M = this.mat;
    const h = 3.6, t = 0.4;
    const W = 16, D = 10;
    // wall along X at given z, spanning x0..x1, with openings [{a,b,lo,hi}]
    const wallX = (z, x0, x1, openings, mat) => {
      let cur = x0;
      for (const o of [...openings].sort((p, q) => p.a - q.a)) {
        if (o.a > cur) this.box((cur + o.a) / 2, 0, z, o.a - cur, h, t, mat, 2);
        if (o.lo > 0) this.box((o.a + o.b) / 2, 0, z, o.b - o.a, o.lo, t, mat, 2);
        this.box((o.a + o.b) / 2, o.hi, z, o.b - o.a, h - o.hi, t, mat, 2, { noMap: true });
        cur = o.b;
      }
      if (x1 > cur) this.box((cur + x1) / 2, 0, z, x1 - cur, h, t, mat, 2);
    };
    const wallZ = (x, z0, z1, openings, mat) => {
      let cur = z0;
      for (const o of [...openings].sort((p, q) => p.a - q.a)) {
        if (o.a > cur) this.box(x, 0, (cur + o.a) / 2, t, h, o.a - cur, mat, 2);
        if (o.lo > 0) this.box(x, 0, (o.a + o.b) / 2, t, o.lo, o.b - o.a, mat, 2);
        this.box(x, o.hi, (o.a + o.b) / 2, t, h - o.hi, o.b - o.a, mat, 2, { noMap: true });
        cur = o.b;
      }
      if (z1 > cur) this.box(x, 0, (cur + z1) / 2, t, h, z1 - cur, mat, 2);
    };
    const door = (a, b) => ({ a, b, lo: 0, hi: 2.3 });
    const win = (a, b) => ({ a, b, lo: 1.05, hi: 2.2 });
    const hw = W / 2, hd = D / 2;
    wallX(-hd, -hw - t / 2, hw + t / 2, [door(-5.4, -3.8), win(1.8, 4.6)], M.plaster);
    wallX(hd, -hw - t / 2, hw + t / 2, [door(3.8, 5.4), win(-4.6, -1.8)], M.plaster);
    wallZ(-hw, -hd + t / 2, hd - t / 2, [door(-0.8, 0.8)], M.brick);
    wallZ(hw, -hd + t / 2, hd - t / 2, [door(-0.8, 0.8)], M.brick);
    // interior divider with a central gap
    this.box(0, 0, -3.1, 0.3, h, 3.8 - t / 2, M.plaster, 2);
    this.box(0, 0, 3.1, 0.3, h, 3.8 - t / 2, M.plaster, 2);
    // partial collapsed roof slabs (one on each half, point-symmetric)
    this.box(-4, h, -2.5, 8.4, 0.3, 5.4, M.concrete, 3, { noMap: true });
    this.box(4, h, 2.5, 8.4, 0.3, 5.4, M.concrete, 3, { noMap: true });
    // rubble / cover inside
    this._crate(-6.5, 0, 3.3, 1.2);
    this._crate(6.5, 0, -3.3, 1.2);
    this.box(-3, 0, 3.6, 2.2, 0.9, 0.9, M.concrete, 2);
    this.box(3, 0, -3.6, 2.2, 0.9, 0.9, M.concrete, 2);
  }

  // distant city silhouette (no collision)
  _skyline() {
    const mats = [this.mat.concrete, this.mat.brick, this.mat.concrete];
    let k = 0;
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + (i % 3) * 0.05;
      const r = 85 + ((i * 37) % 60);
      const w = 12 + (i * 13) % 20, d = 12 + (i * 7) % 16, h = 10 + (i * 23) % 38;
      const m = new THREE.Mesh(boxGeo(w, h, d, 6), mats[k++ % 3]);
      m.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r * 0.85);
      m.rotation.y = a;
      this.scene.add(m);
    }
  }

  // ---------------------------------------------------------------- queries
  // returns true if segment a->b is unobstructed by world geometry
  lineOfSight(a, b) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    dir.divideScalar(len);
    const ray = new THREE.Ray(a, dir);
    const hit = new THREE.Vector3();
    for (const box of this.colliders) {
      if (ray.intersectBox(box, hit) && hit.distanceTo(a) < len) return false;
    }
    return true;
  }

  pickSpawn(enemyPos, preferSide) {
    let candidates = this.spawns;
    if (!enemyPos) {
      candidates = this.spawns.filter(s => s.side === preferSide);
      return candidates[0];
    }
    const eye = new THREE.Vector3(enemyPos.x, enemyPos.y + 1.6, enemyPos.z);
    const scored = candidates.map(s => {
      const d = Math.hypot(s.x - enemyPos.x, s.z - enemyPos.z);
      const hidden = !this.lineOfSight(eye, new THREE.Vector3(s.x, 1.6, s.z));
      return { s, score: d + (hidden ? 25 : 0) + Math.random() * 8 };
    }).sort((p, q) => q.score - p.score);
    return scored[0].s;
  }
}
