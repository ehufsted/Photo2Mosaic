// A palette from the image: N tile colors to start a tile set from (or to shop
// for), by k-means in OKLab.
//
// The clustering is HalftoneCuttable's kmeansPoints (core/separate.js), copied:
// seeded k-means++ on a fixed budget of sampled pixels, 25 Lloyd iterations, so
// the same image gives the same palette. It runs in OKLab, so a cluster groups
// colors the way the eye does. Unlike that app's suggester, the centres are NOT
// pushed outward: a halftone needs strong primaries to mix from, but a tile
// should look like the part of the image it stands for.
//
// ALLOWING FOR THE GROUT. A tile is seen mixed with the grout around it (by
// area, in linear light: core/color.js's mixLinear), so a tile the exact color
// of a cluster reads lighter over light grout and darker over dark. With
// `grout` and `groutFrac` given, each tile color is the one whose mix with the
// grout IS the cluster: c = (centre − f·grout) / (1 − f), clipped to what a
// tile can be. Saturated or very dark colors often need a little clipping that
// changes nothing visible, so `clipped` is set only when the clipped tile, mixed
// with the grout, still misses the cluster by more than REACH ΔE (`miss`
// says by how much): colors no tile can show over that grout.

import { mulberry32 } from '../shim/random.js';
import { LINEAR_LUT, rgbToOKLab, oklabToRgb, linearToHex, mixLinear, deltaE } from './color.js';

const REACH = 2;   // ΔE a tile + grout may miss its cluster by before it is flagged

/**
 * Seeded k-means++ over sampled pixels, in the point space `toPoint` maps a
 * linear pixel into (copied from HalftoneCuttable's kmeansPoints, which takes
 * encoded values; this takes linear ones). Empty clusters are dropped.
 * @returns {{centers:number[][], mass:number[]}}
 */
export function kmeansPoints(rgba, n, seed, toPoint, budget = 20000) {
  const total = rgba.width * rgba.height;
  const stride = Math.max(1, Math.floor(total / budget));
  const pts = [];
  for (let i = 0; i < total; i += stride) {
    const q = 4 * i;
    pts.push(toPoint(LINEAR_LUT[rgba.data[q]], LINEAR_LUT[rgba.data[q + 1]], LINEAR_LUT[rgba.data[q + 2]]));
  }
  const N = pts.length, D = pts[0].length;
  const rand = mulberry32(seed);
  const d2 = (a, b) => { let s = 0; for (let d = 0; d < D; d++) s += (a[d] - b[d]) ** 2; return s; };

  // k-means++ seeding (stops early when every point is already a centre)
  const centers = [pts[Math.floor(rand() * N)].slice()];
  const dist = new Float64Array(N).fill(Infinity);
  while (centers.length < n) {
    const c = centers[centers.length - 1];
    let sum = 0;
    for (let i = 0; i < N; i++) { dist[i] = Math.min(dist[i], d2(pts[i], c)); sum += dist[i]; }
    if (!(sum > 0)) break;
    let t = rand() * sum, pick = N - 1;
    for (let i = 0; i < N; i++) { t -= dist[i]; if (t <= 0) { pick = i; break; } }
    centers.push(pts[pick].slice());
  }

  const K = centers.length;
  const mass = new Float64Array(K);
  for (let it = 0; it < 25; it++) {
    const acc = centers.map(() => new Array(D).fill(0));
    mass.fill(0);
    for (let i = 0; i < N; i++) {
      let bi = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const dd = d2(pts[i], centers[k]); if (dd < bd) { bd = dd; bi = k; } }
      mass[bi]++;
      for (let d = 0; d < D; d++) acc[bi][d] += pts[i][d];
    }
    for (let k = 0; k < K; k++) if (mass[k] > 0) centers[k] = acc[k].map((v) => v / mass[k]);
  }
  const keep = [...centers.keys()].filter((k) => mass[k] > 0);
  return { centers: keep.map((k) => centers[k]), mass: keep.map((k) => mass[k] / N) };
}

/**
 * @param {{width, height, data}} rgba  encoded pixels (after Tone)
 * @param {number} n  how many colors (fewer come back if the image has fewer)
 * @param {{seed?:number, grout?:number[], groutFrac?:number}} o
 *   grout (linear rgb) and groutFrac (0..1) to allow for the grout
 * @returns {Array<{hex:string, share:number, seen:string, miss:number, clipped:boolean}>}
 *   largest share first; `seen` is the cluster's own color (what the tile plus
 *   grout should look like), `hex` the tile to use
 */
export function extractPalette(rgba, n, o = {}) {
  const { centers, mass } = kmeansPoints(rgba, Math.max(1, Math.round(n)), o.seed ?? 1, (r, g, b) => rgbToOKLab(r, g, b));
  const f = o.grout ? Math.max(0, Math.min(0.95, o.groutFrac ?? 0)) : 0;
  const out = centers.map((c, k) => {
    const seen = oklabToRgb(c).map((v) => Math.max(0, Math.min(1, v)));
    let tile = seen, miss = 0;
    if (f > 0) {
      tile = seen.map((v, d) => Math.max(0, Math.min(1, (v - f * o.grout[d]) / (1 - f))));
      miss = deltaE(rgbToOKLab(...mixLinear(tile, o.grout, f)), c);
    }
    return { hex: linearToHex(tile), seen: linearToHex(seen), share: mass[k], miss, clipped: miss > REACH };
  });
  return out.sort((a, b) => b.share - a.share);
}
