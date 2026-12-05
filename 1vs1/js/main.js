import * as THREE from 'three';
import { World } from './world.js';
import { Effects } from './effects.js';
import { Sound } from './audio.js';
import { HUD } from './hud.js';
import { Input } from './input.js';
import { Player } from './player.js';
import { Weapons } from './weapon.js';
import { RemotePlayer } from './remote.js';
import { Net } from './net.js';
import { BotPeer } from './bot.js';
import { NavGrid } from './nav.js';
import { paintMurals } from './murals.js';
import { NadeSim, NadeView, NadeAim, NADE, THROW_SPEED, LOB_SPEED, RELEASE_DELAY, fragDamage, flashAmount, blindTime } from './grenades.js';

const $ = id => document.getElementById(id);
// loading screen (js/loader.js); a no-op stand-in if it isn't there
const L = window.__loader || { step: async () => {}, set() {}, creep() {}, done: async () => {}, fail() {} };
// Game clock. Practice vs the bot pauses while the mouse is released; time spent
// paused is subtracted so every timer (match, respawn, regen, bot) freezes too.
// Online matches never pause: the other player keeps playing.
let pausedTotal = 0;
const now = () => performance.now() / 1000 - pausedTotal;

// ------------------------------------------------------------------ settings
const settings = Object.assign({ name: '', sens: 1, adsSens: 0.55, fov: 80, vol: 0.7, gfx: 'high' }, (() => {
  try { return JSON.parse(localStorage.getItem('1v1-settings') || '{}'); } catch { return {}; }
})());
const saveSettings = () => { try { localStorage.setItem('1v1-settings', JSON.stringify(settings)); } catch {} };

const SCORE_LIMIT = 15;
const MATCH_TIME = 600;
const RESPAWN_TIME = 3;
const SEND_RATE = 1 / 30;

// ------------------------------------------------------------------ engine setup
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
if (!['high', 'low'].includes(settings.gfx)) settings.gfx = 'high';
renderer.setPixelRatio(Math.min(devicePixelRatio, settings.gfx === 'high' ? 1.5 : 1));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.shadowMap.enabled = settings.gfx === 'high';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.autoClear = false;
$('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.05, 5000);
camera.rotation.order = 'YXZ';

await L.step(32, 'BUILDING THE COMPOUND');
const world = new World(scene, renderer, settings.gfx);
await L.step(46, 'PAINTING THE WALLS');
// give the stencil font a moment so the walls are painted with it from the start
await Promise.race([document.fonts?.load('100px "Black Ops One"'), new Promise(r => setTimeout(r, 2500))]).catch(() => {});
paintMurals(scene, renderer);
const effects = new Effects(scene);
await L.step(56, 'RIGGING WEAPONS');
const sound = new Sound();
sound.setVolume(settings.vol);
const hud = new HUD(world);
const input = new Input(renderer.domElement);
const player = new Player(world, camera, sound);
player.sens = settings.sens;
const weapons = new Weapons({ camera, scene, sound, effects, sunDir: world.sunDir });
weapons.vScene.environment = scene.environment;
weapons.vScene.environmentIntensity = 0.3;
await L.step(64, 'DEPLOYING OPPONENT');
const remote = new RemotePlayer(scene, settings.gfx === 'high'); // starts the soldier model download
const nadeSim = new NadeSim(world);
const nadeView = new NadeView(scene, nadeSim, effects);
nadeSim.onBounce = (g, speed) => sound.nadeBounce(g.pos, g.kind, speed);
nadeSim.onExplode = g => onNadeExplode(g);
const nadeAim = new NadeAim(scene);

// ------------------------------------------------------------------ game state
let mode = 'menu';            // menu | lobby | countdown | playing | ended
let peer = null;              // Net or BotPeer
let net = null;
let match = null;
let sendT = 0;
let lastFrame = now();
let fps = 60;
let lowHpBeat = 0;
let wantRematch = false, remoteWantsRematch = false;
const nades = { frag: 1, flash: 1, held: null, pinAt: 0, minThrowAt: 0, release: null }; // one of each per life
let pendingFlash = 0; // flashbang amount to apply right after this frame renders (for the afterimage)

function newMatch() {
  return { you: 0, enemy: 0, start: now() + 3, limit: SCORE_LIMIT, duration: MATCH_TIME, countdownBeep: 3 };
}

// ------------------------------------------------------------------ menu UI
const steps = ['home', 'host', 'join', 'lobby'];
function showStep(s) { for (const k of steps) $('step-' + k).classList.toggle('hidden', k !== s); }
function status(msg, err = false) { const el = $('status'); el.textContent = msg; el.classList.toggle('err', err); }

$('name').value = settings.name;
$('name').addEventListener('input', e => { settings.name = e.target.value.trim(); saveSettings(); });
// the same setting can appear in several places (main menu, pause screen): keep them in sync
const bindRange = (id, key, fmt, apply) => {
  const pairs = [id, 'p-' + id].filter(i => $(i)).map(i => [$(i), $(i + '-v')]);
  const show = () => { for (const [el, out] of pairs) { el.value = settings[key]; out.textContent = fmt(settings[key]); } };
  show();
  for (const [el] of pairs) el.addEventListener('input', () => { settings[key] = parseFloat(el.value); show(); apply(settings[key]); saveSettings(); });
};
bindRange('sens', 'sens', v => v.toFixed(2), v => (player.sens = v));
bindRange('adssens', 'adsSens', v => Math.round(v * 100) + '%', v => (player.adsSens = v));
player.adsSens = settings.adsSens;
bindRange('fov', 'fov', v => String(v), v => { player.fovBase = v; });
bindRange('vol', 'vol', v => Math.round(v * 100) + '%', v => sound.setVolume(v));
player.fovBase = settings.fov;
$('gfx').value = settings.gfx;
$('gfx').addEventListener('change', e => { settings.gfx = e.target.value; saveSettings(); location.reload(); });

const myName = () => (settings.name || 'Soldier').toUpperCase().slice(0, 14);

document.querySelectorAll('.back').forEach(b => b.addEventListener('click', () => { disconnect(); showStep('home'); status(''); }));

$('btn-host').addEventListener('click', async () => {
  sound.init();
  showStep('host');
  $('host-offer').value = '';
  $('host-answer').value = '';
  status('Gathering network candidates…');
  setupNet();
  try {
    $('host-offer').value = await net.createOffer();
    status('Send the code to your opponent, then paste their reply.');
  } catch (e) { status('Could not create offer: ' + e.message, true); }
});

$('btn-join').addEventListener('click', () => {
  sound.init();
  showStep('join');
  $('join-offer').value = '';
  $('join-answer').value = '';
  status('Paste the host code and press Generate Reply.');
});

$('btn-gen-answer').addEventListener('click', async () => {
  setupNet();
  status('Generating reply…');
  try {
    $('join-answer').value = await net.acceptOffer($('join-offer').value);
    status('Send the reply code to the host. Waiting for connection…');
  } catch (e) { status(e.message || 'Invalid code', true); }
});

$('btn-connect').addEventListener('click', async () => {
  try {
    await net.acceptAnswer($('host-answer').value);
    status('Connecting…');
  } catch (e) { status(e.message || 'Invalid reply code', true); }
});

const copy = async (id, btn) => {
  const t = $(id);
  if (!t.value) return;
  try { await navigator.clipboard.writeText(t.value); }
  catch { t.select(); document.execCommand('copy'); }
  const old = btn.textContent; btn.textContent = 'COPIED ✓'; setTimeout(() => (btn.textContent = old), 1200);
};
$('copy-offer').addEventListener('click', e => copy('host-offer', e.target));
$('copy-answer').addEventListener('click', e => copy('join-answer', e.target));

$('btn-practice').addEventListener('click', () => {
  sound.init();
  disconnect();
  const bot = new BotPeer(world, () => ({ pos: player.pos, alive: player.alive, crouching: player.crouching, speed: player.speed, yaw: player.yaw, sprinting: player.sprinting, sliding: player.sliding, grounded: player.body.onGround || player.mantling }), now);
  peer = bot;
  bot.onMessage = onPeerMessage;
  remote.name = 'BOT';
  startMatch(true);
  bot.send({ t: 'start' });
  bot.spawn(world.pickSpawn(null, 'B'));
});

$('btn-start').addEventListener('click', () => {
  if (!peer || !peer.isHost) return;
  peer.send({ t: 'start', limit: SCORE_LIMIT, duration: MATCH_TIME });
  startMatch(true);
});

$('btn-resume').addEventListener('click', e => { e.stopPropagation(); input.lock(); });
$('pause').addEventListener('click', () => input.lock());
// adjusting settings on the pause screen must not resume the game
for (const ev of ['click', 'mousedown', 'pointerdown']) $('pause-settings').addEventListener(ev, e => e.stopPropagation());
$('click-start').addEventListener('click', () => input.lock());
renderer.domElement.addEventListener('click', () => { if (mode === 'playing' || mode === 'countdown') input.lock(); });
$('btn-quit').addEventListener('click', e => { e.stopPropagation(); leaveToMenu('You left the match.'); });
$('btn-menu').addEventListener('click', () => leaveToMenu(''));
$('btn-rematch').addEventListener('click', () => {
  if (peer instanceof BotPeer) { $('btn-practice').click(); return; }
  wantRematch = true;
  peer?.send({ t: 'rematch' });
  $('end-wait').textContent = remoteWantsRematch ? '' : 'Waiting for opponent…';
  tryRematch();
});

function tryRematch() {
  if (wantRematch && remoteWantsRematch && peer?.isHost) {
    peer.send({ t: 'start', limit: SCORE_LIMIT, duration: MATCH_TIME });
    startMatch(true);
  }
}

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (mode === 'playing' || mode === 'countdown') {
    $('pause').classList.toggle('hidden', locked);
    $('pause-note').textContent = peer instanceof BotPeer ? 'Practice is paused. Click to resume.' : 'The match keeps running. Click to resume.';
    $('click-start').classList.add('hidden');
  }
});

// ------------------------------------------------------------------ networking
function setupNet() {
  disconnect();
  net = new Net();
  peer = net;
  net.onMessage = onPeerMessage;
  net.onOpen = () => {
    net.send({ t: 'hello', name: myName() });
    showStep('lobby');
    $('btn-start').classList.toggle('hidden', !net.isHost);
    $('lobby-wait').classList.toggle('hidden', net.isHost);
    $('lobby-info').textContent = 'Peer-to-peer link established.';
    status('');
    mode = 'lobby';
  };
  net.onClose = () => {
    if (mode === 'menu') return;
    leaveToMenu('Opponent disconnected.');
  };
}

function disconnect() {
  if (net) { try { net.send({ t: 'bye' }); } catch {} net.close(); }
  if (peer && peer !== net) peer.close();
  net = null; peer = null;
}

function onPeerMessage(msg) {
  switch (msg.t) {
    case 'hello':
      remote.name = String(msg.name || 'ENEMY').toUpperCase().slice(0, 14);
      if (mode === 'lobby') $('lobby-info').textContent = `Connected to ${remote.name}. ${net?.isHost ? 'Start when ready.' : ''}`;
      break;
    case 'start':
      if (!peer?.isHost) startMatch(false);
      break;
    case 's':
      remote.push(msg, now());
      break;
    case 'shot':
      onRemoteShot(msg);
      break;
    case 'hit':
      onHit(msg);
      break;
    case 'nade':
      nadeSim.spawn(msg.k, msg.o, msg.v, msg.f, 'enemy');
      sound.spoon(new THREE.Vector3().fromArray(msg.o));
      break;
    case 'die':
      onEnemyDied(msg);
      break;
    case 'rematch':
      remoteWantsRematch = true;
      if (mode === 'ended') $('end-wait').textContent = wantRematch ? '' : `${remote.name} wants a rematch!`;
      tryRematch();
      break;
    case 'bye':
      leaveToMenu('Opponent left the match.');
      break;
  }
}

// ------------------------------------------------------------------ match flow
function startMatch(isHostSide) {
  match = newMatch();
  mode = 'countdown';
  wantRematch = remoteWantsRematch = false;
  effects.clearHoles();
  remote.reset();
  weapons.reset();
  nadeSim.clear(); nadeView.clear();
  resetNades();
  const side = peer?.isHost ? 'A' : 'B';
  player.spawn(world.pickSpawn(null, side));
  $('menu').classList.add('hidden');
  $('end').classList.add('hidden');
  $('pause').classList.add('hidden');
  hud.show(true);
  hud.setDead(false);
  hud.score(0, 0, remote.name, match.limit);
  hud.message('GET READY', `First to ${match.limit} kills`, 3);
  if (document.pointerLockElement !== renderer.domElement) $('click-start').classList.remove('hidden');
  input.lock();
}

function leaveToMenu(msg) {
  disconnect();
  mode = 'menu';
  match = null;
  if (document.pointerLockElement) document.exitPointerLock();
  hud.show(false);
  for (const id of ['pause', 'end', 'click-start']) $(id).classList.add('hidden');
  $('menu').classList.remove('hidden');
  remote.alive = false;
  remote.soldier.root.visible = false;
  showStep('home');
  status(msg, !!msg && msg.includes('disconnect'));
}

function endMatch(reason) {
  if (mode === 'ended') return;
  mode = 'ended';
  if (document.pointerLockElement) document.exitPointerLock();
  const won = match.you > match.enemy, draw = match.you === match.enemy;
  $('end-title').textContent = draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
  $('end-title').style.color = draw ? '#fff' : won ? '#7fd36b' : '#ff5d4d';
  $('end-score').textContent = `${myName()} ${match.you} — ${match.enemy} ${remote.name}`;
  $('end-wait').textContent = reason || '';
  $('end').classList.remove('hidden');
  $('pause').classList.add('hidden');
}

function checkEnd() {
  if (!match) return;
  if (match.you >= match.limit || match.enemy >= match.limit) endMatch();
}

function onHit(msg) {
  if (mode !== 'playing' || !player.alive) return;
  const t = now();
  const died = player.damage(msg.dmg, t);
  sound.hurt();
  if (msg.from) hud.damageFrom(Math.atan2(-(msg.from[0] - player.pos.x), -(msg.from[1] - player.pos.z)));
  if (died) localDeath(msg.w || 'M4A1', msg.part === 'head', false);
}

function localDeath(w, head, selfKill) {
  if (nades.release) launchNade(now()); // already leaving the hand
  if (nades.held) releaseNade(now(), true); // a cooked grenade drops from your hand
  if (selfKill) {
    peer.send({ t: 'die', self: true, w });
    hud.killfeed(true, myName(), myName(), w, false);
    hud.message('YOU KILLED YOURSELF', '', RESPAWN_TIME);
  } else {
    match.enemy++;
    peer.send({ t: 'die', head, w });
    hud.killfeed(false, remote.name, myName(), w, head);
    hud.message('KILLED BY ' + remote.name, head ? 'HEADSHOT' : w === 'FRAG' ? 'GRENADE' : '', RESPAWN_TIME);
  }
  hud.setDead(true);
  hud.score(match.you, match.enemy, remote.name, match.limit);
  checkEnd();
}

// ------------------------------------------------------------------ grenades
function resetNades() {
  nades.frag = 1; nades.flash = 1; nades.held = null; nades.release = null;
  weapons.dropNade();
  nadeAim.hide();
  hud.clearFlash();
}

function updateNades(t) {
  if (!player.alive) { nadeAim.hide(); return; }
  if (nades.release && t >= nades.release.at) launchNade(t);
  if (!nades.held) {
    nadeAim.hide();
    if (weapons.throwT > 0 || nades.release) return; // still following through on the last throw
    if (input.hit('KeyG') && nades.frag > 0) startHold('frag', t);
    else if (input.hit('KeyF') && nades.flash > 0) startHold('flash', t);
    return;
  }
  // a frag held past its fuse goes off in your hand
  if (nades.held === 'frag' && t - nades.pinAt >= NADE.frag.fuse) { releaseNade(t, true); return; }
  const under = input.rmb;
  weapons.underhand = under;
  // preview where it will go if released now
  const a = throwAim(under);
  const fuse = nades.held === 'frag' ? NADE.frag.fuse - (t + RELEASE_DELAY - nades.pinAt) : NADE.flash.fuse;
  nadeAim.show(world, nades.held, a.o, a.v, fuse, world.nav ? (x, z) => world.nav._near(x, z) : null);
  if (!input.down(nades.held === 'frag' ? 'KeyG' : 'KeyF') && t >= nades.minThrowAt) releaseNade(t, false, under);
}

// Where a throw starts and how fast, from the current view. Overhand is a
// full throw; underhand is a short lob from lower down.
const _nd = new THREE.Vector3(), _nr = new THREE.Vector3();
function throwAim(under) {
  camera.getWorldDirection(_nd);
  _nr.setFromMatrixColumn(camera.matrixWorld, 0);
  const o = camera.position.clone().addScaledVector(_nd, 0.3).addScaledVector(_nr, 0.12);
  if (under) o.y -= 0.55;
  if (!world.lineOfSight(camera.position, o)) o.copy(camera.position);
  const v = _nd.clone().multiplyScalar(under ? LOB_SPEED : THROW_SPEED);
  v.y += under ? 1.6 : 2.2;
  v.x += player.body.vel.x * 0.6; v.z += player.body.vel.z * 0.6;
  return { o, v };
}

function startHold(kind, t) {
  nades[kind]--;
  nades.held = kind;
  nades.pinAt = t;
  nades.minThrowAt = t + 0.35; // pull the pin and wind up before it can leave the hand
  weapons.holdNade(kind);
  sound.pin();
}

function releaseNade(t, dropped, under = false) {
  const kind = nades.held;
  nades.held = null;
  nadeAim.hide();
  if (dropped) {
    // the frag's fuse started when the pin came out (cooking); the flash's when it leaves the hand
    const fuse = kind === 'frag' ? Math.max(0.02, NADE.frag.fuse - (t - nades.pinAt)) : NADE.flash.fuse;
    weapons.dropNade();
    spawnNade(kind, player.pos.clone().setY(player.pos.y + 0.9), new THREE.Vector3(player.body.vel.x * 0.3, 0.5, player.body.vel.z * 0.3), fuse);
    return;
  }
  // start the swing; the grenade actually leaves the hand a moment later
  weapons.throwNade(under);
  nades.release = { kind, under, at: t + RELEASE_DELAY, pinAt: nades.pinAt };
}

function launchNade(t) {
  const r = nades.release;
  nades.release = null;
  const { o, v } = throwAim(r.under);
  const fuse = r.kind === 'frag' ? Math.max(0.02, NADE.frag.fuse - (t - r.pinAt)) : NADE.flash.fuse;
  sound.spoon();
  spawnNade(r.kind, o, v, fuse);
}

function spawnNade(kind, o, v, fuse) {
  // round first so both ends simulate exactly the same throw
  const r = a => a.toArray().map(n => +n.toFixed(3));
  const msg = { t: 'nade', k: kind, o: r(o), v: r(v), f: +fuse.toFixed(3) };
  nadeSim.spawn(kind, msg.o, msg.v, msg.f, 'me');
  peer?.send(msg);
}

const _fwd = new THREE.Vector3();
function onNadeExplode(g) {
  nadeView.explode(g);
  const t = now();
  const dist = camera.position.distanceTo(g.pos);
  if (g.kind === 'frag') {
    sound.explosion(g.pos);
    player.shake = Math.min(1.6, player.shake + Math.max(0, 1 - dist / 25) * 1.3);
    if (dist < 7) sound.deafen(0.65 * (1 - dist / 7), 2.5);
    if (mode === 'playing' && player.alive) {
      const dmg = fragDamage(world, g.pos, player.pos, player.crouching);
      if (dmg > 0) {
        const died = player.damage(dmg, t);
        sound.hurt();
        hud.damageFrom(Math.atan2(-(g.pos.x - player.pos.x), -(g.pos.z - player.pos.z)));
        if (died) localDeath('FRAG', false, g.owner === 'me');
      }
    }
  } else {
    sound.flashbang(g.pos);
    if ((mode === 'playing' || mode === 'countdown') && player.alive) {
      camera.getWorldDirection(_fwd);
      const a = flashAmount(world, g.pos, camera.position, _fwd);
      if (a > 0) pendingFlash = Math.max(pendingFlash, a);
      // the bang alone rings your ears up close, even facing away
      const deaf = Math.max(a, dist < 9 ? 0.6 * (1 - dist / 9) : 0);
      if (deaf > 0) sound.deafen(Math.min(1, deaf), blindTime(deaf) + 0.6);
    }
  }
}

function onEnemyDied(msg) {
  if (!match || mode === 'ended') return;
  if (msg.self) {
    hud.killfeed(false, remote.name, remote.name, msg.w || 'FRAG', false);
    hud.message(remote.name + ' BLEW THEMSELVES UP', '', 2);
    return;
  }
  match.you++;
  sound.hitmarker(true);
  hud.hitmarker(true);
  hud.killfeed(true, myName(), remote.name, msg.w || 'M4A1', msg.head);
  hud.message(msg.head ? 'HEADSHOT' : 'ENEMY KILLED', '+100', 2);
  hud.score(match.you, match.enemy, remote.name, match.limit);
  checkEnd();
}

const _o = new THREE.Vector3(), _e = new THREE.Vector3(), _h = new THREE.Vector3(), _c = new THREE.Vector3();
function onRemoteShot(msg) {
  _o.fromArray(msg.o); _e.fromArray(msg.e);
  remote.fireFx(now());
  // use the rendered model's muzzle for the visible tracer
  const muzzle = remote.soldier.root.visible ? remote.muzzleWorld(new THREE.Vector3()) : _o.clone();
  sound.gunshot(msg.w, muzzle);
  effects.tracer(muzzle, _e, 420);
  if (msg.n) {
    _h.fromArray(msg.n);
    effects.impact(_e, _h, msg.s);
    if (_e.distanceTo(camera.position) < 30) sound.impact(_e, msg.s);
  }
  // bullet whiz if the round passed close to my head
  if (player.alive) {
    camera.getWorldPosition(_h);
    const seg = _e.clone().sub(_o), len = seg.length();
    seg.divideScalar(len);
    const t = Math.max(0, Math.min(len, _h.clone().sub(_o).dot(seg)));
    _c.copy(_o).addScaledVector(seg, t);
    const d = _c.distanceTo(_h);
    if (d < 2.5 && d > 0.15 && t < len - 0.5) sound.whiz(_c);
  }
}

// ------------------------------------------------------------------ frame
const _ray = new THREE.Raycaster();
function frame() {
  requestAnimationFrame(frame);
  const t = now();
  const rawDt = t - lastFrame;
  let dt = Math.min(0.05, rawDt);
  lastFrame = t;
  fps += (1 / Math.max(dt, 0.001) - fps) * 0.05;

  if (mode === 'menu' || mode === 'lobby') {
    // slow cinematic orbit over the map
    const a = t * 0.05;
    camera.position.set(Math.cos(a) * 42, 16, Math.sin(a) * 30);
    camera.lookAt(0, 2, 0);
    camera.fov = 60; camera.updateProjectionMatrix();
    effects.update(dt);
    render(false);
    input.endFrame();
    return;
  }

  const inGame = mode === 'playing' || mode === 'countdown';

  // practice is paused while the mouse is released: freeze the whole simulation
  if (peer instanceof BotPeer && inGame && !input.locked) {
    pausedTotal += rawDt;
    lastFrame = now();
    // show FOV changes made on the pause screen right away
    const fov = (player.fovBase + player.fovKick * (1 - weapons.adsT)) * (1 - (1 - weapons.def.adsZoom) * weapons.adsT);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    render(player.alive);
    input.endFrame();
    return;
  }

  if (mode === 'countdown') {
    const left = match.start - t;
    if (Math.ceil(left) < match.countdownBeep && left > 0) { match.countdownBeep = Math.ceil(left); sound.beep(660, 0.12); hud.message(String(match.countdownBeep), '', 1); }
    if (left <= 0) { mode = 'playing'; sound.beep(1100, 0.3); hud.message('FIGHT', '', 1); }
  }

  // bot simulation
  if (peer instanceof BotPeer && inGame) peer.update(dt, t);

  // local player
  if (mode !== 'ended') {
    const blockSprint = input.lmb && weapons.cur.mag > 0;
    player.update(dt, input, t, blockSprint, mode === 'countdown' || !input.locked);
  }

  // respawn
  if (mode === 'playing' && !player.alive) {
    const left = RESPAWN_TIME - (t - player.deathTime);
    if (left <= 0) {
      player.spawn(world.pickSpawn(remote.pos, peer?.isHost ? 'A' : 'B'));
      weapons.reset();
      resetNades();
      hud.setDead(false);
    } else {
      hud.message(hud.center.textContent || 'YOU DIED', `Respawning in ${Math.ceil(left)}…`, 0.2);
    }
  }

  // weapons
  if (mode === 'playing' && input.locked) {
    updateNades(t);
    const shots = weapons.update(dt, input, player, t, remote.hitMeshes, world.meshes);
    for (const s of shots) {
      peer.send({ t: 'shot', o: s.origin.toArray(), e: s.end.toArray(), n: s.normal || null, s: s.surface || null, w: s.weapon });
      if (s.hit) {
        peer.send({ t: 'hit', dmg: s.hit.dmg, part: s.hit.part, from: [player.pos.x, player.pos.z], w: weapons.def.name });
        sound.hitmarker(false);
        hud.hitmarker(false);
        remote.soldier.flinch?.(s.hit.part);
      }
    }
  } else {
    weapons.update(dt, { ...input, lmb: false, rmb: false, lmbPressed: false, wheel: 0, hit: () => false, dx: input.dx, dy: input.dy }, player, t, [], world.meshes);
  }

  // camera FOV with ADS zoom
  const targetFov = (player.fovBase + player.fovKick * (1 - weapons.adsT)) * (1 - (1 - weapons.def.adsZoom) * weapons.adsT);
  if (Math.abs(camera.fov - targetFov) > 0.01) { camera.fov = targetFov; camera.updateProjectionMatrix(); }

  // remote
  remote.update(dt, t, sound);

  // grenades in flight (both players')
  nadeSim.update(dt);
  nadeView.update(dt);

  // network send
  sendT += dt;
  if (sendT >= SEND_RATE && peer) {
    sendT = 0;
    const p = player.pos;
    peer.sendFast({ t: 's', ts: t, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), yaw: +player.yaw.toFixed(3), pitch: +player.pitch.toFixed(3), c: +player.crouchT.toFixed(2), a: player.alive ? 1 : 0, sp: player.sprinting ? 1 : 0, sl: player.sliding ? 1 : 0, g: player.body.onGround || player.mantling ? 1 : 0 });
  }

  effects.update(dt);
  sound.updateListener(camera);

  // HUD
  if (match) {
    const timeLeft = match.duration - Math.max(0, t - match.start);
    hud.timer(mode === 'countdown' ? match.duration : timeLeft);
    if (mode === 'playing' && timeLeft <= 0) endMatch('Time limit reached');
  }
  hud.ammo(weapons.ammo);
  hud.nades(nades.frag, nades.flash, nades.held, nades.held === 'frag' ? NADE.frag.fuse - (t - nades.pinAt) : 0, input.rmb);
  hud.health(player.hp, t - player.lastDamage);
  const spread = weapons.spreadDeg(player) * Math.PI / 180;
  const spreadPx = Math.tan(spread / 2) / Math.tan(camera.fov * Math.PI / 360) * innerHeight / 2;
  hud.crosshair(spreadPx, weapons.adsT < 0.5 && !player.sprinting && player.alive);
  hud.update(dt, player.yaw);
  const fireAge = t - remote.lastFireT;
  hud.minimap(player.pos.x, player.pos.z, player.yaw, remote.alive && fireAge < 3 ? { x: remote.pos.x, z: remote.pos.z, alpha: 1 - fireAge / 3 } : null);
  hud.net(`${net ? `PING ${Math.round(net.rtt)}ms · ` : peer ? 'PRACTICE · ' : ''}${Math.round(fps)} FPS`);

  // enemy name tag under crosshair
  let tagVisible = false;
  if (remote.alive && player.alive) {
    _ray.setFromCamera({ x: 0, y: 0 }, camera);
    _ray.far = 70;
    const hits = _ray.intersectObjects(remote.hitMeshes.concat(world.meshes), false);
    tagVisible = !!(hits[0] && hits[0].object.userData.part);
  }
  hud.enemyTag(remote.name, tagVisible);

  // low health heartbeat
  if (player.alive && player.hp < 40 && t - lowHpBeat > 0.9) { lowHpBeat = t; sound.heartbeat(); }

  render(inGame && player.alive);
  if (pendingFlash) { hud.flash(pendingFlash, blindTime(pendingFlash), renderer.domElement); pendingFlash = 0; }
  input.endFrame();
}

function render(withViewmodel) {
  renderer.clear();
  renderer.render(scene, camera);
  if (withViewmodel) {
    renderer.clearDepth();
    renderer.render(weapons.vScene, weapons.vCam);
  }
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  weapons.vCam.aspect = innerWidth / innerHeight;
  weapons.vCam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

addEventListener('beforeunload', () => { if (net) net.send({ t: 'bye' }); });

if (!window.RTCPeerConnection) status('Your browser does not support WebRTC.', true);

// ------------------------------------------------------------------ finish loading
// the bot's navigation grid (built now so PRACTICE starts instantly) while the model downloads
await L.step(70, 'MAPPING BOT ROUTES');
world.nav = new NavGrid(world);
await L.step(78, 'DEPLOYING OPPONENT');
remote.onLoadProgress = f => L.set(78 + 12 * f);
L.creep(89);
await Promise.race([remote.ready, new Promise(r => setTimeout(r, 20000))]); // slow CDN: carry on with the fallback soldier
remote.onLoadProgress = null;
// compile every shader up front so the first frames and first effects don't stutter
await L.step(92, 'COMPILING SHADERS');
try {
  if (renderer.compileAsync) { await renderer.compileAsync(scene, camera); await renderer.compileAsync(weapons.vScene, weapons.vCam); }
  else { renderer.compile(scene, camera); renderer.compile(weapons.vScene, weapons.vCam); }
} catch (e) { console.warn('Shader warm-up skipped', e); }
frame();
L.done();

// handy for debugging from the devtools console
window.__game = { player, weapons, remote, world, input, camera, get peer() { return peer; }, get match() { return match; } };
