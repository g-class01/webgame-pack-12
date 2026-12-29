// The ZRNGE stencil logo and the spray-paint helpers behind it. No
// dependencies, so the loading screen can paint the logo before three.js
// has finished downloading; murals.js uses the same code for the walls.

export const DEV = { name: 'ZRNGE', site: 'ZRNGE.COM', url: 'ZRNGE.COM/1VS1' };
export const FONT = '"Black Ops One", "Stencil", "Stencil Std", Impact, "Arial Black", sans-serif';

export function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// fit a line of text into a width, return the font size used
export function fitText(g, text, maxW, size) {
  g.font = `${size}px ${FONT}`;
  const w = g.measureText(text).width;
  if (w > maxW) { size = Math.floor(size * maxW / w); g.font = `${size}px ${FONT}`; }
  return size;
}

// spray it: soft overspray halo, then the crisp stencil
export function spray(g, text, x, y, color, rnd) {
  g.save();
  g.fillStyle = color;
  g.globalAlpha = 0.28;
  g.filter = 'blur(5px)';
  g.fillText(text, x + (rnd() - 0.5) * 3, y + (rnd() - 0.5) * 3);
  g.filter = 'none';
  g.globalAlpha = 0.92;
  g.fillText(text, x, y);
  g.restore();
}

// paint runs from the bottom edge of the letters
export function drips(g, W, top, bottom, color, rnd, count) {
  const img = g.getImageData(0, bottom - 3, W, 1).data;
  g.save();
  g.strokeStyle = color;
  g.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rnd() * W);
    if (img[x * 4 + 3] < 120) continue;
    const len = 8 + Math.pow(rnd(), 2) * (bottom - top) * 0.7;
    const gr = g.createLinearGradient(0, bottom, 0, bottom + len);
    gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.strokeStyle = gr;
    g.globalAlpha = 0.5 + rnd() * 0.4;
    g.lineWidth = 1.5 + rnd() * 2.5;
    g.beginPath(); g.moveTo(x, bottom - 4); g.lineTo(x + (rnd() - 0.5) * 2, bottom + len); g.stroke();
    g.beginPath(); g.arc(x, bottom + len - 2, g.lineWidth * 0.8, 0, 7); g.fillStyle = color; g.globalAlpha *= 0.6; g.fill();
  }
  g.restore();
}

// years of sun, grit and boots: chip, fade, scratch and dust the paint
export function weather(g, W, H, rnd, dust = '#a8956f', wear = 1) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  // chips and pits
  for (let i = 0; i < (W * H) / 700; i++) {
    g.globalAlpha = 0.25 + rnd() * 0.75;
    g.beginPath(); g.arc(rnd() * W, rnd() * H, 0.5 + Math.pow(rnd(), 4) * 9, 0, 7); g.fill();
  }
  // sun-faded patches
  for (let i = 0; i < 16; i++) {
    const x = rnd() * W, y = rnd() * H, r = 40 + rnd() * Math.min(H, 400) * 0.8;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(0,0,0,${(0.15 + rnd() * 0.45) * wear})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // scrapes
  for (let i = 0; i < 50; i++) {
    g.globalAlpha = rnd() * 0.6;
    g.save(); g.translate(rnd() * W, rnd() * H); g.rotate((rnd() - 0.5) * 0.3);
    g.fillRect(0, 0, 20 + rnd() * W * 0.15, 0.8 + rnd() * 2.2);
    g.restore();
  }
  // the bottom is worn by dirt kicked up from the ground
  const low = g.createLinearGradient(0, H, 0, H * 0.45);
  low.addColorStop(0, 'rgba(0,0,0,0.3)'); low.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha = 1; g.fillStyle = low; g.fillRect(0, 0, W, H);
  // dust settled into what's left of the paint
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 60; i++) {
    const x = rnd() * W, y = H * (0.3 + rnd() * 0.8), r = 30 + rnd() * 160;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, dust); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.12 + rnd() * 0.25; g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.restore();
}

export function star(g, cx, cy, r, color) {
  g.save();
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.4 : r;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
  g.restore();
}

// The banner: ringed star, ZRNGE.COM/1VS1, credit line and hazard chevrons.
export function drawBanner(g, W, H, rnd, ink = '#1c1d19', dust = '#a8956f') {
  g.textBaseline = 'alphabetic';
  // emblem: ringed star
  g.save();
  g.strokeStyle = ink; g.lineWidth = 16; g.globalAlpha = 0.9;
  g.beginPath(); g.arc(230, H * 0.5, 170, 0, 7); g.stroke();
  g.restore();
  star(g, 230, H * 0.52, 128, ink);
  g.textAlign = 'left';
  const s1 = fitText(g, DEV.url, W - 520, 250);
  spray(g, DEV.url, 450, H * 0.6, ink, rnd);
  drips(g, W, H * 0.6 - s1 * 0.72, H * 0.6, ink, rnd, 26);
  fitText(g, `DEVELOPED BY ${DEV.name}  //  SECTOR 1V1`, W - 520, 88);
  spray(g, `DEVELOPED BY ${DEV.name}  //  SECTOR 1V1`, 456, H * 0.87, ink, rnd);
  // hazard chevrons along the top
  g.save(); g.fillStyle = '#c99a1f'; g.globalAlpha = 0.75;
  for (let x = 450; x < W - 40; x += 70) { g.beginPath(); g.moveTo(x, 34); g.lineTo(x + 34, 34); g.lineTo(x + 58, 66); g.lineTo(x + 24, 66); g.closePath(); g.fill(); }
  g.restore();
  weather(g, W, H, rnd, dust);
}
