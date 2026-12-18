/** Two continuous sky phenomena. Only light profiles and material detail
 * are baked. The engine owns time, pause, camera and reduced motion. */
import { TAU, clamp, hashRand, hexA } from '../skin-kit.mjs';

function texture(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  paint(g, w, h);
  return c;
}

// Gradient along a single magnetic field line. Soft sides overlap, avoiding
// visible columns when a curtain zooms or the window crosses a size bucket.
function filament(top, body, foot) {
  return texture(32, 256, (g, w, h) => {
    const glow = g.createLinearGradient(0, 0, 0, h);
    glow.addColorStop(0, hexA(top, 0));
    glow.addColorStop(.29, hexA(top, .13));
    glow.addColorStop(.62, hexA(body, .32));
    glow.addColorStop(.78, hexA(body, .54));
    glow.addColorStop(.84, hexA(foot, .89));
    glow.addColorStop(.87, hexA(body, .21));
    glow.addColorStop(1, hexA(body, 0));
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    const soft = g.createLinearGradient(0, 0, w, 0);
    soft.addColorStop(0, '#fff0'); soft.addColorStop(.5, '#fff'); soft.addColorStop(1, '#fff0');
    g.fillStyle = soft; g.fillRect(0, 0, w, h);
  });
}

// The travelling fold displaces the filament's foot in both axes. A shorter
// wave travels in the opposite direction; the result never moves as one sheet.
export function auroraSample(out, u, t, layer) {
  const v = u * TAU, phase = layer * 1.67;
  const wind = v * 1.12 - t * (.33 + .085 * layer) + phase;
  const eddy = v * 2.48 + t * .38 + phase + .65 * Math.sin(wind);
  const fold = v * 4.1 - t * .64 + .9 * Math.sin(eddy);
  const current = .5 + .5 * Math.sin(1.65 * v - t * .83 + .75 * Math.sin(fold) + phase);
  out.x = u + .029 * Math.sin(eddy) + .012 * Math.sin(fold);
  out.y = .211 + .088 * layer + .094 * Math.sin(wind) + .045 * Math.sin(eddy)
    + .023 * Math.sin(fold) + .009 * Math.sin(v * 8 + t * .75 + Math.sin(eddy));
  out.height = .225 + .135 * current + .054 * Math.cos(eddy + t * .29) + .027 * Math.sin(v * 13 - t * .71);
  out.brightness = (.16 + .29 * current) * (.83 + .17 * Math.cos(v * 31 - t * 1.14 + 2 * Math.sin(fold)));
  return out;
}

function drawCurtains(ctx, view, kit) {
  const { W, H, sky } = view;
  const t = sky?.time ?? view.t ?? 0;
  const depth = sky?.inward ?? 0;
  const n = Math.min(328, Math.max(90, Math.ceil(W / 4.4)));
  const detail = sky?.detail ?? 1;
  const fine = clamp((detail - .71) / .29, 0, 1);
  const h = Math.min(H, W * 1.12);
  const p = kit.sample;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let layer = 0; layer < 2; layer++) {
    const silk = kit.rays[layer];
    if (!silk) continue;
    const span = W * (1 + depth * (.06 + layer * .13));
    const left = (W - span) / 2 + W * (sky?.x ?? 0) * (.048 + .056 * layer);
    const top = H * .03 + h * (sky?.y ?? 0) * (.05 + .042 * layer);
    const lean = -.14 + .088 * Math.sin(.21 * t + layer) + .08 * (sky?.roll ?? 0);
    const step = span / n;
    const pad = 2 * Math.ceil(n * .15);
    ctx.save(); ctx.transform(1, 0, lean, 1, 0, 0);
    for (let j = -pad; j <= n + pad; j += fine ? 1 : 2) {
      // Even strands keep their exact phase as the fine ones fade away.
      const odd = j & 1;
      auroraSample(p, j / n, t, layer);
      const x = left + p.x * span;
      const y = top + p.y * h * (1 + depth * .22);
      const length = p.height * h;
      if (x < -length * .32 - step * 3 || x > W + length * .32 + step * 3) continue;
      const width = step * (odd ? 2.65 : 4.75);
      ctx.globalAlpha = p.brightness * (layer ? .76 : .59) * detail * (odd ? fine : 1);
      ctx.drawImage(silk, x - lean * y - width / 2, y - length * .84, width, length);
    }
    ctx.restore();
  }
  ctx.restore();
}

// Flat gas annuli in local disc coordinates. Each curved streak follows a
// slightly eccentric streamline and tapers into the next one. Separate maps
// let the inner flow overtake the outer flow without rebuilding any paths.
const BANDS = [
  [1.04, 1.59, '#ffe8ab', '#ff9a3c', .46],
  [1.42, 2.18, '#ffc273', '#d86527', .253],
  [1.98, 3.18, '#e78c47', '#9e411c', .128]
];

function gasBand(index, preview) {
  const [inner, outer, hot, cold] = BANDS[index];
  const size = preview ? 192 : [448, 576, 768][index];
  return texture(size, size, (g, w) => {
    const scale = w / (2 * (outer + .15));
    g.translate(w / 2, w / 2); g.scale(scale, scale);
    const base = g.createRadialGradient(0, 0, inner - .09, 0, 0, outer + .06);
    base.addColorStop(0, hexA(cold, 0)); base.addColorStop(.28, hexA(hot, .42));
    base.addColorStop(.65, hexA(cold, .22)); base.addColorStop(1, hexA(cold, 0));
    g.fillStyle = base; g.fillRect(-4, -4, 8, 8);
    g.lineCap = 'round';
    for (let i = 0; i < (preview ? 92 : 360); i++) {
      const k = 493 * index + i + 11;
      const radial = hashRand(k * 8.31);
      const radius = inner + radial * (outer - inner);
      const start = TAU * hashRand(k * 7.72);
      const arc = .05 + .94 * hashRand(k * 3.44);
      const gleam = .5 + .5 * Math.sin(start * 3 + radius * 12 + .5 * Math.cos(5 * start));
      g.strokeStyle = i % 4 ? hot : cold;
      g.globalAlpha = (.032 + .26 * gleam * gleam) * (1 - .7 * radial);
      g.lineWidth = .004 + .022 * hashRand(k * 12.3);
      g.beginPath();
      for (let j = 0; j <= 14; j++) {
        const a = start + j * arc / 14;
        const r = radius - .043 * j / 14 + .024 * Math.sin(4 * a + radius * 8) + .011 * Math.cos(13 * a - radius * 6);
        g.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
      g.stroke();
    }
  });
}

function solarHalo(g, w) {
  g.translate(w / 2, w / 2); g.scale(w / 5, w / 5);
  const glow = g.createRadialGradient(0, 0, .91, 0, 0, 2.5);
  glow.addColorStop(0, '#fff1bb'); glow.addColorStop(.058, '#ffca74');
  glow.addColorStop(.078, '#ff9c40aa'); glow.addColorStop(.16, '#ff7c244a');
  glow.addColorStop(.36, '#ed691923'); glow.addColorStop(1, '#b64f1200');
  g.fillStyle = glow; g.fillRect(-2.5, -2.5, 5, 5);
  const count = w < 256 ? 160 : 740;
  for (let i = 0; i < count; i++) {
    const a = TAU * i / count;
    const tail = 1.04 + (.09 + .28 * hashRand(i * 8.7)) * (.57 + .43 * Math.sin(a * 9 + Math.sin(a * 14)));
    g.lineWidth = .004 + .016 * hashRand(i * 4.21);
    g.strokeStyle = '#ffba59'; g.globalAlpha = .028 + .079 * hashRand(i + 87);
    g.beginPath(); g.moveTo(.99 * Math.cos(a), .99 * Math.sin(a));
    g.quadraticCurveTo(1.09 * Math.cos(a + .016), 1.09 * Math.sin(a + .016), tail * Math.cos(a + .06), tail * Math.sin(a + .06)); g.stroke();
  }
}

// Brighter knots on top of the broad, slower gas maps. Material shears into
// thin tails because angular velocity rises as the streamline falls inward.
function currents(ctx, t, front, detail, fine) {
  ctx.lineCap = 'round';
  for (let i = 0; i < 54; i++) {
    if (i % 2 && !fine) continue;
    const seed = hashRand(13.37 * i + 2);
    const radius = 1.13 + 1.68 * seed * seed;
    const speed = .81 / (radius * Math.sqrt(radius));
    const phase = (TAU * hashRand(i * 5.73 + 9) + t * speed) % TAU;
    // Retain arcs straddling either clip edge, including the 2π wrap.
    if (front ? phase > Math.PI + .73 : phase > .73 && phase < Math.PI) continue;
    const span = .19 + .49 * hashRand(i + 85);
    const light = .56 + .44 * Math.cos(phase + .2);
    ctx.strokeStyle = i % 3 ? '#ffd589' : '#fff3ca';
    ctx.globalAlpha = (.11 + .4 * light) * (1 - .64 * seed) * detail * (i % 2 ? fine : 1);
    ctx.lineWidth = .006 + .015 * hashRand(i * 17.3);
    ctx.beginPath();
    for (let j = 0; j <= 10; j++) {
      const k = j * .1, a = phase - k * span;
      const r = radius + .093 * k + .039 * Math.sin(a * 4 - t * .56 + radius * 5)
        + .016 * Math.sin(a * 9 - t * 1.04 + radius * 3);
      ctx.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    ctx.stroke();
  }
}

// Draw a half-disc, not a clipped rotating half-texture: the same gas crosses
// both nodes continuously. Foreground material occludes the shadow at the end.
function disk(ctx, kit, t, tilt, front, detail) {
  const fine = clamp((detail - .71) / .29, 0, 1);
  ctx.save(); ctx.scale(1, tilt);
  ctx.beginPath(); ctx.rect(-3.5, front ? 0 : -3.5, 7, 3.5); ctx.clip();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 2; i >= 0; i--) {
    const gas = kit.bands[i];
    if (!gas || (i === 2 && !fine)) continue;
    const band = BANDS[i], half = band[1] + .15;
    ctx.save(); ctx.rotate(t * band[4] + i * 1.6);
    // Same radiance at both nodes; the opaque horizon supplies the occlusion.
    ctx.globalAlpha = .71 * (1 - .24 * i) * detail * (i === 2 ? fine : 1);
    ctx.drawImage(gas, -half, -half, 2 * half, 2 * half); ctx.restore();
  }
  currents(ctx, t, front, detail, fine);
  ctx.restore();
}

// A lensed image of the far disc: light bends over the upper limb and returns
// in a thinner secondary arc below. Narrow currents travel along the caustic.
const LENS_WIDTHS = [.19, .085, .032, .009];
function lensArc(g, t, lower, detail) {
  g.save();
  if (lower) g.scale(1, -1);
  g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
  const height = lower ? .989 : 1.06;
  for (let i = 0; i < 4; i++) {
    g.globalAlpha = (lower ? .048 : .13) * (1 + i * .66) * detail;
    g.lineWidth = LENS_WIDTHS[i]; g.strokeStyle = i < 2 ? '#ff842f' : '#ffe8ac';
    g.beginPath(); g.moveTo(-2.43, -.09);
    g.bezierCurveTo(-1.04, -.083, -1.18, -height, 0, -height);
    g.bezierCurveTo(1.18, -height, 1.04, -.083, 2.43, -.09); g.stroke();
  }
  const count = lower ? 11 : 27;
  for (let i = 0; i < count; i++) {
    const u = hashRand(i * 8.3 + 31);
    const cycle = (t * (.085 + .065 * u) + hashRand(i + 38)) % 1;
    const a = Math.PI + cycle * Math.PI;
    const r = height + .016 + .115 * u * u + .013 * Math.sin(6 * a + t * .76);
    g.strokeStyle = i % 3 ? '#ffae50' : '#fff2bf';
    g.globalAlpha = Math.sin(cycle * Math.PI) * (lower ? .12 : .29) * detail;
    g.lineWidth = .005 + .009 * u;
    g.beginPath(); g.ellipse(0, 0, r * 1.126, r, 0, a, a + .08 + .35 * u); g.stroke();
  }
  g.restore();
}

function drawEclipse(ctx, view, kit) {
  const { W, H, sky } = view;
  const t = sky?.time ?? view.t ?? 0, detail = sky?.detail ?? 1;
  const short = Math.min(W, H), u = clamp((1.32 - W / H) / .60, 0, 1);
  const portrait = u * u * (3 - 2 * u);
  const x = W * (.326 + portrait * .144) + short * (sky?.x ?? 0) * .078;
  const y = H * (.344 - portrait * .064) + short * (sky?.y ?? 0) * .063;
  const r = short * (.182 + portrait * .035) * (1 + .14 * (sky?.inward ?? 0));
  const tilt = .207 + .039 * (sky?.y ?? 0) + .013 * Math.sin(.17 * t);
  ctx.save(); ctx.translate(x, y); ctx.rotate(-.172 + .088 * (sky?.roll ?? 0)); ctx.scale(r, r);
  if (kit.halo) {
    ctx.save(); ctx.rotate(.052 * t); ctx.globalAlpha = .73 * detail;
    ctx.drawImage(kit.halo, -2.5, -2.5, 5, 5); ctx.restore();
  }
  disk(ctx, kit, t, tilt, false, detail);
  lensArc(ctx, t, false, detail); lensArc(ctx, t, true, detail);
  // Opaque silhouette must cover both the rear annulus and the far starfield.
  ctx.fillStyle = '#050409'; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#ffe1a6'; ctx.lineWidth = .009; ctx.stroke();
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 19; i++) {
    const k = hashRand(i * 17.1), phase = TAU * hashRand(i + 48) + t * (.27 + .19 * k);
    ctx.lineWidth = .004 + .014 * k;
    ctx.strokeStyle = i % 3 ? '#ffa337' : '#fff4d6';
    ctx.globalAlpha = (.14 + .24 * Math.sin(phase) ** 2) * detail;
    ctx.beginPath(); ctx.arc(0, 0, 1.009 + .029 * k, phase, phase + .23 + k * .39); ctx.stroke();
  }
  ctx.restore();
  disk(ctx, kit, t, tilt, true, detail);
  ctx.restore();
}

// One lazy, bounded kit per active drawing destination. No new rAF or timers.
const kits = new WeakMap();
export function drawPhenomenon(ctx, view, id) {
  if ((id !== 'aurora' && id !== 'orrery') || !(view.W > 0 && view.H > 0)) return;
  let kit = kits.get(ctx);
  if (!kit || kit.id !== id) {
    kit = id === 'aurora' ? { id, sample: {}, rays: [
      filament('#df77f9', '#8678ff', '#c4a5ff'), filament('#4c8aff', '#17cdad', '#8bffcc')
    ] } : { id, halo: texture(view.preview ? 192 : 512, view.preview ? 192 : 512, solarHalo),
      bands: BANDS.map((_, i) => gasBand(i, view.preview)) };
    kits.set(ctx, kit);
  }
  if (id === 'aurora') drawCurtains(ctx, view, kit);
  else drawEclipse(ctx, view, kit);
}
