import { TAU, hexA, shadeOrb } from '../skin-kit.mjs';
import { createGalaxySkin } from './galaxy-factory.mjs';
import { drawPhenomenon } from './kinetic-sky.mjs';

// Glyphs inherit lifecycle/session pigment and birth opacity. Keep the ink
// inside the optical radius and leave the outer seal and attention rings free.
function lens(g, x, y, r, c) {
  g.beginPath(); g.moveTo(x, y - 1.32 * r);
  g.quadraticCurveTo(x + .12 * r, y - .2 * r, x + r, y);
  g.quadraticCurveTo(x + .12 * r, y + .2 * r, x, y + 1.32 * r);
  g.quadraticCurveTo(x - .12 * r, y + .2 * r, x - r, y);
  g.quadraticCurveTo(x - .12 * r, y - .2 * r, x, y - 1.32 * r);
  g.fill(); g.fillStyle = '#ffffffd9'; g.beginPath(); g.arc(x, y, .2 * r, 0, TAU); g.fill();
}

function pearl(g, x, y, r, c, sun) {
  g.beginPath(); g.arc(x, y, .66 * r, 0, TAU); g.fill();
  shadeOrb(g, x, y, .66 * r, sun);
}

function compass(g, x, y, r, c) {
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16, d = r * (i % 2 ? .34 : i % 4 ? .74 : 1.18);
    g.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
  }
  g.closePath(); g.fill(); g.fillStyle = '#23191a';
  g.beginPath(); g.arc(x, y, r * .24, 0, TAU); g.fill();
  g.strokeStyle = hexA(c, .52); g.lineWidth = .85;
  g.beginPath(); g.arc(x, y, r * .83, 0, TAU); g.stroke();
}

function saturn(g, x, y, r, c, sun) {
  g.lineWidth = 1; g.strokeStyle = hexA(c, .55);
  g.beginPath(); g.ellipse(x, y, r * 1.24, r * .34, -.42, Math.PI, TAU); g.stroke();
  g.beginPath(); g.arc(x, y, r * .58, 0, TAU); g.fill();
  shadeOrb(g, x, y, r * .58, sun);
  g.strokeStyle = c;
  g.beginPath(); g.ellipse(x, y, r * 1.24, r * .34, -.42, 0, Math.PI); g.stroke();
}

function plum(g, x, y, r, c) {
  g.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = i * TAU / 5 - Math.PI / 2;
    const u = x + r * .54 * Math.cos(a), v = y + r * .54 * Math.sin(a);
    g.moveTo(u + r * .44, v); g.arc(u, v, r * .44, 0, TAU);
  }
  g.fill(); g.fillStyle = '#f8f4da'; g.beginPath(); g.arc(x, y, .26 * r, 0, TAU); g.fill();
}

function facet(g, x, y, r, c) {
  const a = .78 * r, b = r * 1.1;
  g.beginPath(); g.moveTo(x, y - b); g.lineTo(x + a, y); g.lineTo(x, y + b); g.lineTo(x - a, y);
  g.closePath(); g.fill(); g.strokeStyle = hexA(c, .78); g.lineWidth = .8; g.stroke();
  g.fillStyle = '#330c3c88'; g.beginPath(); g.moveTo(x - a, y); g.lineTo(x + a, y); g.lineTo(x, y + b); g.fill();
  g.fillStyle = '#ffffff91'; g.beginPath(); g.moveTo(x, y - b); g.lineTo(x, y); g.lineTo(x - a, y); g.fill();
}

function edition(id, name, ref, bg, accent, progressShape, details) {
  const mode = details.light ? 'light' : 'dark';
  const config = {
    id, ...details, selection: accent, gold: details.prop.executed,
    line: { color: accent, alpha: .32, dash: details.dash },
    orbit: { alpha: .205, dash: details.orbitDash },
    meteor: { trail: details.sess.free, head: details.prop.reviewed },
    bgStars: { dim: details.prop.proto, mid: details.sess.free, bright: accent }
  };
  Object.freeze(config.prop); Object.freeze(config.sess);
  return { id, name, ref, base: { bg, accent, mode }, mode, progressShape,
    collection: true, create() {
      const skin = createGalaxySkin(config);
      if (id === 'aurora' || id === 'orrery') skin.horizon = (ctx, view) => drawPhenomenon(ctx, view, id);
      return skin;
    } };
}

export const COLLECTION = [
  edition('aurora', '极光织幕', '流光帷幕 · 冰晶星芒', '#081927', '#76ead9', 'bar', {
    star: lens, planet: pearl, glowK: .91, flare: 'halo', hover: 'ring',
    prop: { proto: '#91a9c7', created: '#80e4ff', reviewed: '#dbf9ff', executed: '#ffda87' },
    sess: { idle: '#95a9c3', busy: '#9aaaff', waiting: '#ff9a74', 'done-unread': '#76f4ba', free: '#c6c1ff' },
    dust: ['#3cacb4', '#938ad8'], dash: [], orbitDash: [2, 5]
  }),
  edition('orrery', '日蚀黄铜仪', '暗日视界 · 熔金吸积盘', '#0c0b10', '#e7c383', 'ring', {
    star: compass, planet: saturn, glowK: .51, flare: 'halo', hover: 'brackets',
    prop: { proto: '#9babc0', created: '#82becf', reviewed: '#d3efec', executed: '#ffcc68' },
    sess: { idle: '#afa895', busy: '#82bded', waiting: '#ff9364', 'done-unread': '#7eddad', free: '#e3dac6' },
    dust: ['#b08553', '#528983'], dash: [6, 3, 1, 3], orbitDash: []
  }),
  edition('celadon', '青瓷远山', '青釉叠嶂 · 釉下梅花', '#e7efe6', '#205960', 'bar', {
    light: true, star: plum, planet: pearl, glowK: .48, flare: 'rays', hover: 'ring', waiting: 'pulse',
    prop: { proto: '#576771', created: '#1b5477', reviewed: '#187077', executed: '#95591b' },
    sess: { idle: '#566c6c', busy: '#25548c', waiting: '#ac3326', 'done-unread': '#156545', free: '#356574' },
    dust: ['#317074', '#a47445'], dash: [2, 3], orbitDash: [8, 4]
  }),
  edition('garnet', '石榴花窗', '玫瑰花窗 · 切面宝石', '#160e20', '#ffa6ae', 'segment', {
    star: facet, planet: facet, glowK: .68, flare: 'cross', hover: 'brackets',
    prop: { proto: '#ae9bb9', created: '#a9bdff', reviewed: '#f3dbff', executed: '#ffd27c' },
    sess: { idle: '#aa96af', busy: '#cc92ff', waiting: '#ffa068', 'done-unread': '#7de9ba', free: '#fdd2d9' },
    dust: ['#c35479', '#8054b3'], dash: [], orbitDash: [1, 4]
  })
];
