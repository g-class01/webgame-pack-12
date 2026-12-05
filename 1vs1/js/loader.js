// Loading screen: shows the stencil logo straight away, while three.js and
// the game are still downloading, then follows main.js through the real
// loading steps. main.js drives it through window.__loader.
import { drawBanner, rng } from './logo.js';

const $ = id => document.getElementById(id);
const el = $('loader'), fill = $('ld-fill'), label = $('ld-label'), pct = $('ld-pct'), tip = $('ld-tip');

// ---- logo, repainted once the stencil font arrives
const logo = $('ld-logo');
const paint = () => {
  const g = logo.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, logo.width, logo.height);
  drawBanner(g, logo.width, logo.height, rng(1977), '#d9d1b8', '#5a5040');
};
paint();
document.fonts?.load?.('100px "Black Ops One"').then(paint).catch(() => {});

// ---- tips
const TIPS = [
  'Hold G to cook a frag. The arc shows exactly where it will go off.',
  'Hold right-click while releasing a grenade to lob it underhand.',
  'The bot hears gunshots and footsteps. Crouch-walk to move silently.',
  'A flashbang behind you still rings your ears. Turn away before it pops.',
  'Press Esc in practice to pause. Online matches keep running.',
  'Stopping before you fire at range tightens your shots.',
  'Health regenerates after a few seconds out of the fight.',
];
let tipI = Math.floor(Math.random() * TIPS.length);
const nextTip = () => { tip.textContent = TIPS[tipI++ % TIPS.length]; };
nextTip();
const tipTimer = setInterval(nextTip, 4500);

// ---- progress: the bar eases toward the target; while waiting on the
// network it creeps forward on its own so it never looks stuck
let shown = 0, target = 0, creepTo = 30, finished = false;
const render = () => {
  if (finished) return;
  if (target < creepTo) target += (creepTo - target) * 0.004;
  shown += (target - shown) * 0.12;
  fill.style.width = shown.toFixed(2) + '%';
  pct.textContent = Math.floor(shown) + '%';
  requestAnimationFrame(render);
};
requestAnimationFrame(render);
// wait for the browser to paint; the timer keeps loading going in a background tab (no animation frames there)
const frames = n => new Promise(r => {
  let done = false;
  const fin = () => { if (!done) { done = true; r(); } };
  const f = () => (n-- <= 0 ? fin() : requestAnimationFrame(f));
  requestAnimationFrame(f);
  setTimeout(fin, 120);
});

const slow = setTimeout(() => { if (!finished && target < 31) tip.textContent = 'Still downloading the engine. A slow connection can take a little while.'; }, 20000);

// an error in the game's own scripts while loading: say so instead of hanging
addEventListener('error', e => {
  if (!finished && e.filename && e.filename.startsWith(location.origin)) window.__loader.fail(`Something went wrong while loading (${e.message}). Try refreshing the page.`);
});

window.__loader = {
  // set progress and let the browser paint before the next heavy step
  async step(p, text) {
    target = Math.max(target, p);
    creepTo = Math.max(creepTo, p);
    if (text) label.textContent = text;
    await frames(2);
  },
  // progress inside a step (e.g. a download), without waiting
  set(p, text) {
    target = Math.max(target, p);
    if (text) label.textContent = text;
  },
  // drift toward p while waiting on something with no progress events
  creep(p) { creepTo = Math.max(creepTo, p); },
  async done() {
    target = 100;
    label.textContent = 'READY';
    await new Promise(r => setTimeout(r, 350));
    finished = true;
    fill.style.width = '100%'; pct.textContent = '100%';
    clearInterval(tipTimer); clearTimeout(slow);
    el.classList.add('out');
    setTimeout(() => el.remove(), 700);
  },
  fail(msg) {
    finished = true;
    clearInterval(tipTimer); clearTimeout(slow);
    el.classList.add('failed');
    label.textContent = 'LOAD FAILED';
    tip.textContent = msg;
  },
};
