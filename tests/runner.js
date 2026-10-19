// Shared harness machinery: output accumulation, pass/fail lines, fixtures.
//
// NOTHING HERE TOUCHES THE DOM. tests/report.js paints the accumulated HTML in a
// browser; run-tests.mjs strips it to text under node/deno. Same test modules both
// ways. (Copied from HalftoneCuttable's, with this app's fixtures.)

import { mulberry32 } from '../src/shim/random.js';
import { polyDistance } from '../src/core/geom.js';

const html = [];
export const say = (s) => html.push(s);
export const getHtml = () => html.join('\n');
export const reset = () => { html.length = 0; };

export const num = (v, dp = 3) => (isFinite(v) ? v.toFixed(dp) : String(v));

const tally = { pass: 0, fail: 0 };
export const getTally = () => ({ ...tally });

/** One checked claim. `detail` is the measurement, so a failure says by how much. */
export function check(label, ok, detail = '') {
  if (ok) tally.pass++; else tally.fail++;
  say(`<p><span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> ${label}` +
      (detail ? ` <span class="note">— ${detail}</span>` : '') + '</p>');
  return ok;
}

export const section = (title, blurb = '') => {
  say(`<h2>${title}</h2>`);
  if (blurb) say(`<p class="note">${blurb}</p>`);
};

export const mkRand = mulberry32;

/** An RGBA fixture from fn(x, y) -> [r, g, b] in 0-255. */
export function makeRGBA(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const p = 4 * (y * w + x);
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

export const flatRGBA = (w, h, rgb) => makeRGBA(w, h, () => rgb);

/** Gray ramp, black at the left, white at the right. */
export const grayRamp = (w, h) => makeRGBA(w, h, (x) => {
  const v = Math.round((255 * x) / (w - 1));
  return [v, v, v];
});

/** Seeded per-pixel color noise. */
export function noiseRGBA(w, h, seed) {
  const rand = mulberry32(seed);
  return makeRGBA(w, h, () => [rand() * 255, rand() * 255, rand() * 255]);
}

/** A tile set of the given colors, one size, unlimited unless counts are given. */
export function tileSet(hexes, size, counts = null) {
  return hexes.map((hex, i) => ({ name: `c${i}`, hex, size, count: counts ? counts[i] : null, use: true }));
}

/**
 * The least gap between any two tiles that are near each other (centres within
 * `reach`), by exact convex-polygon or circle distance, through a spatial hash.
 * Also counts overlapping pairs. This is the harness's independent check of the
 * lattice's grout claim.
 */
export function tileGaps(tiles, reach) {
  const grid = new Map();
  const k = (i, j) => `${i},${j}`;
  tiles.forEach((t, n) => {
    const kk = k(Math.floor(t.cx / reach), Math.floor(t.cy / reach));
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(n);
  });
  let min = Infinity, pairs = 0;
  tiles.forEach((t, n) => {
    const i0 = Math.floor(t.cx / reach), j0 = Math.floor(t.cy / reach);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (const m of grid.get(k(i, j)) || []) {
          if (m <= n) continue;
          const u = tiles[m];
          if (Math.hypot(u.cx - t.cx, u.cy - t.cy) > reach) continue;
          const d = gap(t, u);
          pairs++;
          if (d < min) min = d;
        }
      }
    }
  });
  return { min, pairs };
}

export function gap(a, b) {
  if (a.kind === 'circle' && b.kind === 'circle') return Math.max(0, Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.r - b.r);
  return polyDistance(a.pts, b.pts);
}

/** Settings that make the maths easy to predict: no tone shift, grout-blind, one section. */
export const plain = {
  widthMm: 200, heightMm: 0, shape: 'square', grout: 2, edge: 2, groutColor: '#808080',
  groutAware: false, thickness: 4, overage: 0, sectionMm: 0, gamma: 1, brightness: 1, saturation: 1,
  stock: 'optimal',
};
