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

/** The image's N clusters in OKLab, shared by extractPalette and suggestGrout (pass as o.clusters). */
export const paletteClusters = (rgba, n, seed = 1) => kmeansPoints(rgba, Math.max(1, Math.round(n)), seed, (r, g, b) => rgbToOKLab(r, g, b));

/**
 * @param {{width, height, data}} rgba  encoded pixels (after Tone)
 * @param {number} n  how many colors (fewer come back if the image has fewer)
 * @param {{seed?:number, grout?:number[], groutFrac?:number, clusters?:object}} o
 *   grout (linear rgb) and groutFrac (0..1) to allow for the grout
 * @returns {Array<{hex:string, share:number, seen:string, miss:number, clipped:boolean}>}
 *   largest share first; `seen` is the cluster's own color (what the tile plus
 *   grout should look like), `hex` the tile to use
 */
export function extractPalette(rgba, n, o = {}) {
  const { centers, mass } = o.clusters || paletteClusters(rgba, n, o.seed);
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

// SUGGESTING A GROUT. The grout is a share f of every cell, so it bounds what any
// tile can look like: over grout g a cell can only show f·g + (1 − f)·t for t a
// tile color in [0, 1]. A grout is scored on the palette it would be used with:
// each cluster's tile is chosen for that grout (as above, or the cluster's own
// color when not allowing for it), and each sampled pixel is matched to the
// nearest tile + grout mix, as the assignment would. Two numbers result:
//   miss      the mean ΔE of those matches: what this grout costs in color;
//   contrast  the mean ΔE between the grout and the tiles (by share): how
//             strongly the grid of joints shows from close up.
// REACH FIRST, THEN THE QUIETEST GRID: of the grouts whose miss is within TIE
// of the best, the one with the least contrast. Searched over a coarse grid of
// colors (or greys only), then refined around the choice in finer steps.

const TIE = 0.5;   // ΔE of miss treated as equal, to choose by contrast instead

/**
 * @param {{width, height, data}} rgba  encoded pixels (after Tone)
 * @param {number} n  palette size
 * @param {{groutFrac:number, allow?:boolean, neutral?:boolean, current?:number[],
 *          seed?:number, clusters?:object, budget?:number}} o
 *   allow: tiles chosen allowing for the grout (default true); neutral: greys
 *   only; current: the grout in use (linear rgb), scored for comparison
 * @returns {{hex:string, rgb:number[], miss:number, contrast:number, current:null|{miss, contrast}}}
 */
export function suggestGrout(rgba, n, o) {
  const f = Math.max(0, Math.min(0.95, o.groutFrac ?? 0));
  const allow = o.allow !== false;
  const { centers, mass } = o.clusters || paletteClusters(rgba, n, o.seed);
  const seen = centers.map((c) => oklabToRgb(c).map((v) => Math.max(0, Math.min(1, v))));
  // pixels to score on, in OKLab
  const total = rgba.width * rgba.height;
  const stride = Math.max(1, Math.floor(total / (o.budget ?? 4000)));
  const px = [];
  for (let i = 0; i < total; i += stride) {
    const q = 4 * i;
    px.push(rgbToOKLab(LINEAR_LUT[rgba.data[q]], LINEAR_LUT[rgba.data[q + 1]], LINEAR_LUT[rgba.data[q + 2]]));
  }
  const score = (g) => {
    const tiles = seen.map((s) => (allow && f > 0 ? s.map((v, d) => Math.max(0, Math.min(1, (v - f * g[d]) / (1 - f)))) : s));
    const mixes = tiles.map((t) => rgbToOKLab(...mixLinear(t, g, f)));
    let miss = 0;
    for (const p of px) {
      let best = Infinity;
      for (const m of mixes) {
        const d = (p[0] - m[0]) ** 2 + (p[1] - m[1]) ** 2 + (p[2] - m[2]) ** 2;
        if (d < best) best = d;
      }
      miss += 100 * Math.sqrt(best);
    }
    const gl = rgbToOKLab(...g);
    let contrast = 0;
    tiles.forEach((t, k) => { contrast += mass[k] * deltaE(rgbToOKLab(...t), gl); });
    return { miss: miss / px.length, contrast };
  };

  // candidates as encoded 0-255 triples; every score kept, keyed by color
  const seenC = new Map();
  const visit = (r, g, b) => {
    const c = [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))));
    const key = c.join(',');
    if (!seenC.has(key)) seenC.set(key, { c, ...score(c.map((v) => LINEAR_LUT[v])) });
  };
  const choose = () => {
    let best = Infinity;
    for (const e of seenC.values()) best = Math.min(best, e.miss);
    let pick = null;
    for (const e of seenC.values()) if (e.miss <= best + TIE && (!pick || e.contrast < pick.contrast)) pick = e;
    return pick;
  };
  const coarse = [0, 32, 64, 96, 128, 160, 192, 224, 255];
  if (o.neutral) for (let v = 0; v <= 255; v += 8) visit(v, v, v);
  else for (const r of coarse) for (const g of coarse) for (const b of coarse) visit(r, g, b);
  for (const step of o.neutral ? [4, 2, 1] : [16, 8, 4, 2]) {
    for (let moved = true, guard = 0; moved && guard < 20; guard++) {
      const at = choose().c;
      if (o.neutral) for (const d of [-step, step]) visit(at[0] + d, at[0] + d, at[0] + d);
      else for (const dr of [-step, 0, step]) for (const dg of [-step, 0, step]) for (const db of [-step, 0, step]) visit(at[0] + dr, at[1] + dg, at[2] + db);
      moved = choose().c !== at;
    }
  }
  const pick = choose();
  const rgb = pick.c.map((v) => LINEAR_LUT[v]);
  return { hex: linearToHex(rgb), rgb, miss: pick.miss, contrast: pick.contrast, current: o.current ? score(o.current) : null };
}
