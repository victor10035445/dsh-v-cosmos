/** Cache pigment, never a final frame. A destination owns the current sky
 * and (for scenic skins) two translucent depth slices. No camera in cache keys. */
import { TAU, hashRand, hexA } from '../skin-kit.mjs';

const plates = new WeakMap();
const MAX_EDGE = 1536;

export function plateSize(W, H) {
  const k = Math.min(1, MAX_EDGE / Math.max(W, H), Math.sqrt(1200000 / (W * H)));
  // Bucket live split-pane drags; keep very narrow panes proportional.
  const bucket = n => n < 256 ? Math.max(1, Math.round(n)) : Math.round(n / 32) * 32;
  return [bucket(W * k), bucket(H * k)];
}

// Extra coverage on each side always exceeds the maximum displacement.
// Different rates for each plane, with only a few pixels of idle drift.
export function skyPlane(out, sky, W, H, layer) {
  const k = layer === 0 ? .33 : layer === 1 ? .66 : 1;
  const drift = sky.time * (.039 + .01 * layer);
  const scale = 1 + k * (.238 + .235 * sky.inward);
  out.w = W * scale; out.h = H * scale;
  out.x = (W - out.w) * .5 + W * k * (.105 * sky.x + .008 * Math.sin(drift));
  out.y = (H - out.h) * .5 + H * k * (.074 * sky.y + .009 * Math.sin(1.3 * drift));
  return out;
}

function surface(opaque) {
  const c = document.createElement('canvas');
  return { c, g: c.getContext('2d', { alpha: !opaque }), rect: {} };
}

function bake(plane, id, w, h, finish, layer) {
  const { c, g } = plane;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  if (layer > 0) g.clearRect(0, 0, w, h);
  paint(g, id, w, h, finish, layer);
}

// Bake complete round objects around their own axes. A cropped viewport
// texture would expose a straight edge on rotation, especially in a dock.
function bakeWheel(plane, id, w, h, layer) {
  const { c, g } = plane;
  const extent = 1.29;
  const diameter = Math.min(1056, Math.ceil(Math.min(w, h) * extent));
  if (c.width !== diameter) c.width = diameter;
  if (c.height !== diameter) c.height = diameter;
  g.clearRect(0, 0, diameter, diameter);
  const s = diameter / extent;
  g.save();
  g.translate(diameter / 2 - s * .84, diameter / 2 - s * .18);
  murals[id](g, s, s, s, layer);
  g.restore(); plane.extent = extent;
}

export function drawPlate(ctx, view, id, finish) {
  const { W, H } = view;
  if (!(W > 0 && H > 0)) return;
  if (view.preview || typeof document === 'undefined') return paint(ctx, id, W, H, finish);
  const sky = view.sky;
  const split = !!sky && (id === 'celadon' || id === 'garnet');
  let slot = plates.get(ctx);
  if (!slot) {
    slot = { far: surface(true) };
    plates.set(ctx, slot);
  }
  if (!slot.far.g) return paint(ctx, id, W, H, finish);
  if (slot.id !== id || slot.W !== W || slot.H !== H || slot.split !== split) {
    const [w, h] = plateSize(W, H);
    if (slot.id !== id || slot.w !== w || slot.h !== h || slot.split !== split) {
      if (split) {
        slot.mid ??= surface(false); slot.front ??= surface(false);
      } else slot.mid = slot.front = null;
      slot.multi = !!(split && slot.mid.g && slot.front.g);
      if (slot.multi) {
        // Defocused sky only needs half res. Save the pixels for sharp tracery.
        bake(slot.far, id, Math.ceil(w / 2), Math.ceil(h / 2), null, 0);
        if (id === 'garnet') {
          bakeWheel(slot.mid, id, w, h, 1);
          bakeWheel(slot.front, id, w, h, 2);
        } else {
          bake(slot.mid, id, w, h, null, 1);
          bake(slot.front, id, w, h, null, 2);
        }
      } else bake(slot.far, id, w, h, finish, -1);
      slot.w = w; slot.h = h;
    }
    slot.id = id; slot.W = W; slot.H = H; slot.split = split;
  }
  if (!sky) { ctx.drawImage(slot.far.c, 0, 0, W, H); return; }
  const rect = skyPlane(slot.far.rect, sky, W, H, 0);
  ctx.drawImage(slot.far.c, rect.x, rect.y, rect.w, rect.h);
  if (slot.multi) {
    for (let layer = 1; layer <= 2; layer++) {
      const plane = layer === 1 ? slot.mid : slot.front;
      const r = skyPlane(plane.rect, sky, W, H, layer);
      // Rotate around a shared hub. Keep the eccentricity small so the two
      // rings stay nested, even at the extremes of a narrow dock.
      if (id === 'garnet') {
        const u = .84, v = .18;
        const x = rect.x + rect.w * u, y = rect.y + rect.h * v;
        const short = Math.min(W, H);
        const shift = (layer === 1 ? .036 : .054) * short;
        const size = short * plane.extent * (1 + sky.inward * .18);
        ctx.save(); ctx.translate(x + sky.x * shift, y + sky.y * shift);
        ctx.rotate((layer === 1 ? -.12 : .19) * sky.roll + Math.sin(sky.time * .048) * (layer === 1 ? .018 : -.035));
        ctx.scale(1, 1 - Math.abs(sky.y) * .18);
        ctx.drawImage(plane.c, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else ctx.drawImage(plane.c, r.x, r.y, r.w, r.h);
    }
  }
  return rect;
}

/** A perspective lattice for the lab skins. One stroke regardless of size. */
export function labGrid(ctx, view, step) {
  const { sky, W, H } = view;
  const x = W * (.5 + (sky?.x || 0) * .15);
  const top = H * (.12 + (sky?.y || 0) * .08);
  const spacing = step * (1 + (sky?.inward || 0) * .55);
  const offset = spacing * ((sky?.x || 0) * 1.5);
  ctx.lineWidth = 1; ctx.beginPath();
  const n = Math.ceil(W / spacing * 1.8) + 3;
  for (let i = -n; i <= n; i++) {
    const dx = i * spacing + offset;
    ctx.moveTo(x + dx * .42, top); ctx.lineTo(x + dx, H);
  }
  const rows = Math.max(5, Math.ceil(H / spacing));
  for (let i = 0; i < rows; i++) {
    const u = i / rows;
    const y = top + (H - top) * u * (.48 + .52 * u);
    ctx.moveTo(0, y); ctx.lineTo(W, y);
  }
  ctx.stroke();
}

function ground(g, w, h, ...colors) {
  const ramp = g.createLinearGradient(0, 0, 0, h);
  colors.forEach((c, i) => ramp.addColorStop(i / (colors.length - 1), c));
  g.fillStyle = ramp; g.fillRect(0, 0, w, h);
}

function wash(g, x, y, r, color, opacity) {
  const ramp = g.createRadialGradient(x, y, 0, x, y, r);
  ramp.addColorStop(0, hexA(color, opacity));
  ramp.addColorStop(.48, hexA(color, opacity * .43));
  ramp.addColorStop(1, hexA(color, 0));
  g.fillStyle = ramp; g.fillRect(x - r, y - r, r * 2, r * 2);
}

function circle(g, x, y, r, color) {
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = color; g.fill();
}

// For the two kinetic skies only the underlying air is static. The moving
// material is composed after the distant stars, before interactive bodies.
function aurora(g, w, h, s) {
  ground(g, w, h, '#090e26', '#061726', '#050b19');
  wash(g, w * .78, h * .12, s * .83, '#5042a1', .34);
  wash(g, w * .13, h * .26, s * .59, '#0c847f', .2);
}

function orrery(g, w, h, s) {
  ground(g, w, h, '#110e11', '#0c0b10', '#06080e');
  wash(g, w * .32, h * .34, s * .81, '#aa4e1c', .25);
  wash(g, w * .87, h * .84, s * .64, '#334477', .13);
}

// Cobalt underglaze, reserved porcelain white and a single vermilion seal.
function celadon(g, w, h, s, plane) {
  if (plane <= 0) {
    ground(g, w, h, '#c8dedb', '#edf3ec', '#e7efe6', '#c6dcd6');
    wash(g, w * .66, h * .22, .58 * s, '#fff9df', .85);
    circle(g, w * .74, h * .235, .069 * s, '#cd7058aa');
    if (plane === 0) return;
  }
  for (let k = 0; k < 5; k++) {
    if (plane > 0 && plane !== (k < 2 ? 1 : 2)) continue;
    g.beginPath(); g.moveTo(0, h);
    for (let j = 0; j <= 190; j++) {
      const u = j / 190, b = u * 9 + k * 2;
      const shoulder = Math.pow(Math.abs(2 * u - 1), 1.6);
      const crag = .64 + .22 * Math.sin(b) + .09 * Math.sin(b * 3.7) + .05 * Math.sin(b * 9) + hashRand(j + k * 99) * .045;
      g.lineTo(u * w, h * (.76 + .058 * k - (.60 - k * .075) * crag * (.21 + shoulder)));
    }
    g.lineTo(w, h); g.closePath();
    const glaze = g.createLinearGradient(0, .38 * h, 0, h);
    glaze.addColorStop(0, '#35788370'); glaze.addColorStop(1, '#31708016');
    g.fillStyle = glaze; g.fill(); g.strokeStyle = '#19586435'; g.lineWidth = .8; g.stroke();
  }
  if (plane === 1) return;
  for (let i = 0; i < 95; i++) {
    g.fillStyle = i % 3 ? '#fffdf089' : '#34676c32';
    g.fillRect(w * hashRand(i * 7), h * (.825 + .17 * hashRand(i + 3)), w * .07 * hashRand(i * 5), .8);
  }
}

// A cropped rose window. Lead cames stay darker than the orbit lines.
function garnet(g, w, h, s, plane) {
  const x = w * .84, y = h * .18, r = s * .45;
  if (plane <= 0) {
    ground(g, w, h, '#281028', '#160e20', '#100e1c');
    wash(g, x, y, r * 1.55, '#be325a', .23);
    wash(g, w * .04, h, s * .58, '#6432a1', .22);
    if (plane === 0) return;
  }
  const glass = ['#ea466f', '#b94a9b', '#7057b9', '#ff955e', '#841b58'];
  g.save(); g.translate(x, y);
  for (let i = 0; i < 16; i++) {
    g.rotate(TAU / 16);
    for (let k = 0; k < 3; k++) {
      if (plane > 0 && plane !== (k === 2 ? 2 : 1)) continue;
      const a = r * [.08, .45, .84][k], b = r * [.45, .84, 1.36][k];
      const t = (a + b) / 2;
      g.beginPath(); g.moveTo(a, 0); g.quadraticCurveTo(t, -.34 * t, b, 0);
      g.quadraticCurveTo(t, .34 * t, a, 0); g.closePath();
      g.fillStyle = hexA(glass[(i * 3 + k) % 5], .105 + .125 * hashRand(i + 17 * k)); g.fill();
      g.strokeStyle = '#f7b57332'; g.lineWidth = .9; g.stroke();
      g.beginPath(); g.moveTo(a, 0); g.lineTo(t, -.165 * t); g.lineTo(b, 0); g.closePath();
      g.fillStyle = '#130d2859'; g.fill();
    }
  }
  for (const k of [.085, .45, .83, .85, 1.36, 1.39]) {
    if (plane > 0 && plane !== (k > .84 ? 2 : 1)) continue;
    g.beginPath(); g.arc(0, 0, k * r, 0, TAU); g.strokeStyle = '#edb67950'; g.stroke();
  }
  g.restore();
}

const murals = { aurora, orrery, celadon, garnet };
// Base, upper light, reflected light, key pigment, counter pigment.
const studios = {
  deepspace: ['#070812','#0d1123','#050610','#4771b9','#9062ac'],
  rosepine: ['#191724','#241d33','#141523','#9a617f','#377f94'],
  linear: ['#0b0c16','#111329','#070809','#555dc7','#323987'],
  obsidian: ['#191822','#211e2b','#101016','#705496','#435786'],
  reagent: ['#080a0f','#101820','#08090d','#17827f','#4a5591'],
  chamber: ['#0a0d12','#131820','#090c10','#405d76','#466880'],
  fluoro: ['#030304','#05080c','#030305','#125357','#4a1752'],
  circuit: ['#0d1410','#152018','#09120e','#a86530','#3f8065'],
  fermata: ['#0b0a09','#19140e','#090809','#926833','#66342d'],
  lotus: ['#0a1418','#12252a','#071012','#246b67','#304066'],
  migration: ['#34203c','#191333','#904733','#74385d','#bd513b'],
  fidenza: ['#f4efe4','#efe8da','#f3ead8','#558483','#be7053']
};

function paint(g, id, w, h, finish, layer = -1) {
  g.save();
  const s = Math.min(w, h), length = Math.max(w, h);
  if (Object.hasOwn(murals, id)) murals[id](g, w, h, s, layer);
  else {
    const [base, top, foot, key, bounce] = Object.hasOwn(studios, id) ? studios[id] : studios.deepspace;
    ground(g, w, h, top, base, foot);
    wash(g, .19 * w, .11 * h, .46 * length, key, .16);
    wash(g, .87 * w, .79 * h, .54 * length, bounce, .14);
    if (id === 'rosepine' || id === 'deepspace') {
      for (let j = 0; j < 36; j++) {
        const u = hashRand(j * 2.4), t = .81 - .69 * u + .22 * (hashRand(j * 5.1) - .5);
        wash(g, u * w, t * h, s * (.055 + .18 * hashRand(j + 3)), j % 3 ? key : bounce, .067);
      }
    } else if (id === 'lotus') {
      wash(g, w * .78, h * .16, length * .38, '#d8ecdc', .13);
      for (let i = 0; i < 110; i++) {
        const u = hashRand(i * 7);
        g.fillStyle = '#b5f5df16'; g.fillRect(w * .78 + s * (hashRand(i) - .5) * u * .22, h * (.21 + .7 * u), s * .04 * hashRand(i + 7), 1);
      }
    } else if (id === 'migration') {
      wash(g, w * .4, h, .58 * length, '#ff9642', .42);
      circle(g, w * .4, h * .84, s * .065, '#ffbf7659');
    } else if (id === 'fermata') wash(g, w / 2, 0, s * .8, '#e8c874', .08);
  }
  // Low contrast tooth, sampled only at bake time. No noisy animation over text.
  const n = layer > 0 ? 0 : Math.min(4200, Math.floor(w * h / 150));
  g.fillStyle = id === 'celadon' || id === 'fidenza' ? '#21433b17' : '#ffffff0d';
  for (let i = 0; i < n; i++) g.fillRect(w * hashRand(i * 11), h * hashRand(i + 17), 1.2, .8);
  if (finish) finish(g, w, h);
  g.restore();
}
