// Stenciled military markings painted on the map: the developer's name and
// where the game lives. Drawn into canvas textures with spray-paint overspray,
// drips, chipped paint and dust, then laid on the walls as decals (they aren't
// collision or bullet targets). A seeded random keeps the weathering identical
// for both players.
import * as THREE from 'three';
import { ARENA } from './world.js';
import { DEV, rng, fitText, spray, drips, weather, star, drawBanner } from './logo.js';

export { DEV };

// ------------------------------------------------------------------ artwork
const ART = {
  // long perimeter walls: the big "where to play" marking
  banner(g, W, H, rnd) { drawBanner(g, W, H, rnd); },
  // over the brick doorways of the central building
  lintel(g, W, H, rnd) {
    const ink = '#efe9d6';
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    fitText(g, DEV.name, W * 0.8, 300);
    spray(g, DEV.name, W / 2, H * 0.78, ink, rnd);
    drips(g, W, H * 0.25, H * 0.78, ink, rnd, 16);
    star(g, W * 0.06, H * 0.5, 60, ink);
    star(g, W * 0.94, H * 0.5, 60, ink);
    weather(g, W, H, rnd, '#8c7b5c', 0.45);
  },
  // big unit marking on the plaster walls
  block(g, W, H, rnd) {
    const ink = '#2f3725';
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    fitText(g, '1VS1', W * 0.9, 420);
    spray(g, '1VS1', W / 2, H * 0.56, ink, rnd);
    drips(g, W, H * 0.15, H * 0.56, ink, rnd, 18);
    g.save(); g.fillStyle = ink; g.globalAlpha = 0.85; g.fillRect(W * 0.08, H * 0.63, W * 0.84, 12); g.restore();
    fitText(g, DEV.site, W * 0.82, 150);
    spray(g, DEV.site, W / 2, H * 0.84, ink, rnd);
    fitText(g, `DEV: ${DEV.name}`, W * 0.5, 64);
    spray(g, `DEV: ${DEV.name}`, W / 2, H * 0.96, ink, rnd);
    weather(g, W, H, rnd);
  },
};

function paintTexture(kind, W, H, seed, renderer) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  const draw = () => {
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, W, H);
    ART[kind](g, W, H, rng(seed));
    tex.needsUpdate = true;
  };
  draw();
  // repaint once the stencil web font has arrived
  document.fonts?.load?.(`100px "Black Ops One"`).then(draw).catch(() => {});
  return tex;
}

function decal(scene, tex, w, h, x, y, z, rotY) {
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, depthWrite: false, roughness: 0.95, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(x, y, z);
  m.rotation.y = rotY;
  m.receiveShadow = true;
  m.renderOrder = -1; // under bullet holes
  scene.add(m);
  return m;
}

export function paintMurals(scene, renderer) {
  const banner = paintTexture('banner', 2048, 512, 1977, renderer);
  const lintel = paintTexture('lintel', 1024, 288, 42, renderer);
  const block = paintTexture('block', 1024, 640, 7, renderer);
  const eps = 0.012;
  // perimeter walls (inner faces), one on each team's side
  decal(scene, banner, 18, 4.5, 0, 2.6, ARENA.minZ + eps, 0);
  decal(scene, banner, 18, 4.5, 0, 2.6, ARENA.maxZ - eps, Math.PI);
  // central building: above both brick doorways (outer faces at x = +-8.2)
  decal(scene, lintel, 3.6, 1.02, 8.2 + eps, 2.95, 0, Math.PI / 2);
  decal(scene, lintel, 3.6, 1.02, -8.2 - eps, 2.95, 0, -Math.PI / 2);
  // central building: plaster walls between the door and the window (outer faces at z = +-5.2)
  decal(scene, block, 4.4, 2.75, -1.0, 1.75, -5.2 - eps, Math.PI);
  decal(scene, block, 4.4, 2.75, 1.0, 1.75, 5.2 + eps, 0);
}
