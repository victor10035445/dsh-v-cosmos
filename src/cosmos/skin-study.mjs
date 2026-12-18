import { hashRand, TAU } from './skin-kit.mjs';

// One shared composition makes differences in scale and pigment comparable.
// Reuse the composition while hovering a kinetic sample. No live scene data.
export function createStudy(canvas, entry) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const skin = entry.create(); // don't touch the active scene's frame guards
  const W = 240, H = 88;
  const bgStars = Array.from({ length: 105 }, (_, i) => ({
    x: W * hashRand(i), y: H * hashRand(i + 317), m: hashRand(i + 207), a: .15 + .46 * hashRand(i + 126)
  }));
  const band = skin.useBand ? bgStars.map(p => ({ ...p, y: H * .82 - .25 * p.x + (p.y - H / 2) * .28 })) : null;
  const view = { W, H, t: 2.7, bgStars, band, preview: true };
  const stars = [{ x: 40, y: 56, r: 6 }, { x: 108, y: 36, r: 10 }, { x: 185, y: 53, r: 8 }];
  const draw = (kind, item) => skin.drawBody(ctx, { kind, alpha: 1, ...item }, view);
  const orbitPts = Array.from({ length: 49 }, (_, i) => {
    const a = i * TAU / 48;
    return { x: 108 + Math.cos(a) * 43, y: 36 + Math.sin(a) * 18 - Math.cos(a) * 8 };
  });
  return (time = 2.7) => {
    view.t = time;
    ctx.save();
    try {
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      skin.background(ctx, view);
      skin.horizon?.(ctx, view);
      draw('constline', { segs: [{ a: stars[0], b: stars[1] }, { a: stars[1], b: stars[2] }] });
      draw('orbit', { orbitPts, data: {} });
      stars.forEach((p, i) => draw('star', { ...p, data: { id: 'study' + i, starIndex: i, lifecycle: ['created', 'executed', 'reviewed'][i] } }));
      draw('planet', { ...orbitPts[8], r: 5, trail: orbitPts.slice(4, 9), data: { id: 'satellite', state: 'busy' } });
    } finally { ctx.restore(); }
  };
}

export function paintStudy(canvas, entry) {
  createStudy(canvas, entry)?.();
}
