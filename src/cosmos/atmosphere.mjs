/** The sky has its own fixed seed, not the workspace RNG. All directions and
 * dust lanes live in world space. Only projected, visible samples are drawn. */
import { TAU, clamp, hashRand, hexA } from './skin-kit.mjs';

const FAR = 1536, MOTES = 280, CLOUDS = 72;

function shell(count, near, far, seed) {
  const field = [];
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996323 + hashRand(i + seed) * .22;
    const u = (i + .5) * 2 / count - 1;
    const radius = near + (far - near) * hashRand(i * 3.1 + seed);
    const r = Math.sqrt(1 - u * u) * radius;
    field.push({ x: r * Math.cos(a), y: u * radius, z: r * Math.sin(a),
      m: hashRand(i * 9.7 + seed), phase: TAU * hashRand(i * 1.7 + seed) });
  }
  return field;
}

// Tilt the dust disc by the same two angles as the engine's Milky Way.
function lanes() {
  const clouds = [];
  const c = Math.cos(.45), s = Math.sin(.45), a = Math.cos(.35), b = Math.sin(.35);
  for (let i = 0; i < CLOUDS; i++) {
    const u = i / CLOUDS, angle = u * TAU * 2.4 + (i % 2) * Math.PI;
    const radius = 1250 + u * 7200, width = 310 + 680 * u;
    const x = radius * Math.cos(angle), z = radius * Math.sin(angle);
    const y = (hashRand(i + 93) - .5) * width * 2;
    const tilt = y * c - z * s;
    clouds.push({ x: a * x - b * tilt, y: b * x + a * tilt, z: y * s + z * c,
      radius: width * (1.12 + hashRand(i) * .9), phase: TAU * hashRand(i + 133), hue: i % 3 });
  }
  return clouds;
}

// Three small reusable brushes: two luminous filaments and a dark absorption
// lane. The falloff is baked, so no gradients or shadowBlur in the frame loop.
function brush(color, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  if (!g) return null;
  if (!seed) {
    const gr = g.createRadialGradient(80, 80, 0, 80, 80, 80);
    gr.addColorStop(0, hexA(color, .84));
    gr.addColorStop(.25, hexA(color, .42));
    gr.addColorStop(.72, hexA(color, .09));
    gr.addColorStop(1, hexA(color, 0));
    g.fillStyle = gr; g.fillRect(0, 0, 160, 160);
    return c;
  }
  for (let i = 0; i < 145; i++) {
    const k = seed * 151 + i;
    const u = hashRand(k * 1.21) * 2 - 1;
    const envelope = 1 - u * u;
    const x = 80 + 63 * u;
    const y = 80 + Math.sin(5 * u + seed) * 11 + (hashRand(k + 25) - .5) * 43 * envelope;
    const r = (4 + 30 * Math.pow(hashRand(k + 301), 3)) * (.45 + .55 * envelope);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, hexA(color, .19 * envelope));
    gr.addColorStop(1, hexA(color, 0));
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  return c;
}

/** Scalar camera snapshot for the artistic sky layers. The bounded framing
 * keeps the horizon in view even after orbiting a full turn or panning far
 * from the origin. Stars, clouds and motes instead use exact projection. */
export function frameSky(out, cam, t) {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const p = cam.target;
  const right = p[0] * cy - p[2] * sy;
  const up = p[1] * cp + (p[0] * sy + p[2] * cy) * sp;
  const yaw = cam.yaw + .7;
  out.time = t;
  out.x = Math.tanh(-.96 * Math.sin(yaw) - right / 1500);
  out.y = Math.tanh(-.85 * (cam.pitch - .5) + up / 1500);
  out.roll = Math.sin(yaw) * cp;
  out.inward = clamp(Math.log(4200 / cam.dist) / Math.log(4200 / 24), 0, 1);
  out.light = -.65 + .52 * out.roll + .32 * out.y;
  return out;
}

let firmament, clouds, motes;
export function createAtmosphere(project) {
  const point = { x: 0, y: 0, z: 0, s: 0 };
  const sky = {};
  const motion = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
  let lastSkin, brushes, light, ink, accent, strength;
  let lens = 1, lastTime = 0;
  function prepare(cam, dt, busy) {
    if (!motion?.matches) lastTime += dt;
    lens += ((busy ? .28 : 1) - lens) * (1 - Math.exp(-dt * 5));
    sky.detail = .54 + .46 * lens;
    return frameSky(sky, cam, lastTime);
  }
  function draw(ctx, view, cam, style, isLight) {
    if (!style.dustColors || !style.palette?.prop || !view.W || !view.H) return;
    const { W, H } = view;
    if (lastSkin !== style || light !== isLight) {
      lastSkin = style; light = isLight;
      ink = light ? '#264554' : style.palette.prop.reviewed;
      accent = style.palette.accent || style.gold;
      strength = light ? .12 : style.useBand ? .28 : .18;
      brushes = [brush(style.dustColors[0], 1), brush(style.dustColors[1], 2),
        brush(light ? '#fffbee' : '#030414', 3), brush(accent, 0)];
    }
    firmament ??= shell(FAR, 9500, 26000, 721);
    clouds ??= lanes();
    motes ??= shell(MOTES, 420, 4900, 364);
    const t = sky.time, p = point;
    const narrow = W < 560 || H < 400;
    const dxSky = 56 * Math.sin(.075 * t), dySky = 35 * Math.sin(.057 * t);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = ink;
    for (let i = 0; i < FAR; i++) {
      const q = firmament[i];
      if (!project(cam, q.x + dxSky, q.y + dySky, q.z, W, H, p) || p.x < -2 || p.x > W + 2 || p.y < -2 || p.y > H + 2) continue;
      const d = .62 + .78 * q.m;
      ctx.globalAlpha = (.16 + .45 * q.m * q.m) * (light ? .44 : .82) * (.9 + .1 * Math.sin(q.phase + t * .63)) * Math.min(1, p.z / 2000);
      ctx.fillRect(p.x - d * .5, p.y - d * .5, d, d);
    }
    // Project a second point along each filament's tangent. This makes the
    // ribbon turn edge-on and change orientation with the camera, not the HUD.
    const maxR = Math.min(W, H) * (narrow ? .30 : .355);
    for (let i = CLOUDS - 1; i >= 0; i--) {
      const q = clouds[i];
      const x = q.x + dxSky + Math.sin(t * .029 + q.phase) * 38;
      const y = q.y + dySky + Math.sin(t * .046 + q.phase) * 26;
      if (!project(cam, x, y, q.z, W, H, p)) continue;
      const r = Math.min(q.radius * p.s, maxR), px = p.x, py = p.y;
      if (px < -r || px > W + r || py < -r || py > H + r || r < 4) continue;
      const a = strength * Math.min(1, p.z / (q.radius * .82))
        * (i % 4 === 0 ? 1 : Math.max(0, (lens - .3) / .7));
      const image = brushes[q.hue];
      if (!image || a < .008) continue;
      const tx = .86 * q.z + .43 * y, ty = .31 * q.z - .46 * x;
      if (!project(cam, x + tx * .012, y + ty * .012, q.z - x * .0108, W, H, p)) continue;
      const dx = p.x - px, dy = p.y - py, len = Math.sqrt(dx * dx + dy * dy);
      if (len < .001) continue;
      ctx.save();
      ctx.globalAlpha = a * Math.min(1, len * 1.5);
      ctx.transform(dx / len, dy / len, -dy / len, dx / len, px, py);
      ctx.drawImage(image, -r, -r * .81, r * 2, r * 1.62);
      ctx.restore();
    }
    // Sparse near dust: grows out of focus and dissolves before clipping.
    ctx.fillStyle = accent;
    for (let i = 0; i < MOTES; i++) {
      const q = motes[i];
      if (!project(cam, q.x + dxSky + 12 * Math.sin(q.phase + .09 * t), q.y + dySky + 9 * Math.cos(q.phase + .07 * t), q.z, W, H, p)) continue;
      if (p.z > 4600 || p.x < -16 || p.x > W + 16 || p.y < -16 || p.y > H + 16) continue;
      const r = clamp((1.7 + q.m * 2.9) * p.s, .6, 8);
      const fade = Math.min(1, p.z / 460, (4600 - p.z) / 2100);
      ctx.globalAlpha = (light ? .27 : .46) * fade * lens * (.52 + .48 * q.m);
      if (brushes[3]) ctx.drawImage(brushes[3], p.x - r * 2, p.y - r * 2, r * 4, r * 4);
    }
    ctx.restore();
  }
  return { prepare, draw };
}
