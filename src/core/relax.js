// Relaxing Flow lines' courses toward denser packing (after Turk & Banks, 1996).
//
// THE SCORE is a raster proxy for how many tiles the lines will hold: the share
// of the region lying within half a pitch of EXACTLY ONE line. Uncovered area
// is a hole (no tile there); area covered twice is where two lines run closer
// than a pitch (their tiles collide and some are dropped); both lose tiles.
// It is cheap to update: adding or removing a line only touches the pixels of
// its own band, so a trial move costs a line's length, not a re-layout.

import { edt } from './edt.js';
import { fieldTangent, freeLine } from './streamlines.js';

/**
 * A coverage counter over a box, in mm.
 * @param {[number, number, number, number]} box
 * @param {number} P      pitch, mm (bands are P/2 either side of a line)
 * @param {number} pxPerPitch  raster resolution
 */
export function makeCover(box, P, pxPerPitch = 6) {
  const k = pxPerPitch / P;
  const x0 = box[0] - P / 2, y0 = box[1] - P / 2;
  const w = Math.max(1, Math.ceil((box[2] - box[0] + P) * k)), h = Math.max(1, Math.ceil((box[3] - box[1] + P) * k));
  const count = new Uint8Array(w * h);
  let ones = 0, zeros = w * h, over = 0;
  const R = P / 2;

  /** The raster pixels within R of a flat polyline, each once. */
  function band(pts) {
    const seen = new Set();
    const out = [];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
      const px0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - x0) * k)), px1 = Math.min(w - 1, Math.ceil((Math.max(ax, bx) + R - x0) * k));
      const py0 = Math.max(0, Math.floor((Math.min(ay, by) - R - y0) * k)), py1 = Math.min(h - 1, Math.ceil((Math.max(ay, by) + R - y0) * k));
      const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey;
      for (let py = py0; py <= py1; py++) {
        const my = y0 + (py + 0.5) / k;
        for (let px = px0; px <= px1; px++) {
          const q = py * w + px;
          if (seen.has(q)) continue;
          const mx = x0 + (px + 0.5) / k;
          const t = L2 > 0 ? Math.max(0, Math.min(1, ((mx - ax) * ex + (my - ay) * ey) / L2)) : 0;
          if ((mx - ax - t * ex) ** 2 + (my - ay - t * ey) ** 2 <= R * R) { seen.add(q); out.push(q); }
        }
      }
    }
    return out;
  }

  const bump = (q, d) => {
    const c = count[q];
    if (c === 0) zeros--; else if (c === 1) ones--; else over--;
    const n = c + d;
    count[q] = n;
    if (n === 0) zeros++; else if (n === 1) ones++; else over++;
  };

  return {
    band,
    add(pixels) { for (const q of pixels) bump(q, 1); },
    remove(pixels) { for (const q of pixels) bump(q, -1); },
    /** The change in single-covered pixels if `pixels` were added (+1) or removed (-1). */
    delta(pixels, d) {
      let ch = 0;
      for (const q of pixels) {
        const c = count[q], n = c + d;
        ch += (n === 1 ? 1 : 0) - (c === 1 ? 1 : 0);
      }
      return ch;
    },
    stats: () => ({ ones: ones / (w * h), zeros: zeros / (w * h), over: over / (w * h) }),
    w, h, k, x0, y0, count,
  };
}

/** The single-cover share for a set of lines, from scratch. */
export function coverOf(lines, box, P) {
  const C = makeCover(box, P);
  for (const pts of lines) C.add(C.band(pts));
  return C.stats();
}

// ------------------------------------------------------------------ relaxation

/** How much double cover costs against single cover: fitted by the packing
 *  report's rank check (within-image agreement with tiles placed: 0.70 at 2,
 *  0.86 at 5, 0.90 at 10, 0.89 at 20). Double cover is a thin area, but two
 *  lines under a pitch apart lose a whole run of tiles. */
export const LAMBDA = 10;

/**
 * Relax Flow lines toward denser packing. Three passes over the lines, each
 * built on one primitive, BEST STRETCH: trace a free streamline through a point
 * (no proximity stops) and keep the contiguous stretch of it whose added cover
 * scores best (+1 per pixel it makes single-covered, −(1 + LAMBDA) per pixel it
 * makes double; a maximum-subarray scan over half-pitch segments).
 *   insert  start lines at the centres of holes, kept if worth half a tile
 *   refit   re-trace each line through its middle and keep its best stretch,
 *           which lengthens lines into wedges and trims them where they clash
 *   shift   the same, from a quarter pitch either side of the line's middle
 * A change is kept only if it raises the score. No randomness: candidates are
 * visited in a fixed order.
 *
 * @param {number[][]} lines  flat [x0, y0, ...] polylines, mm
 * @param {object} F  blendedField's result
 * @param {{k:number, P:number, dTest:number, box:number[], passes?:number}} o
 * @returns {{lines: number[][], before, after, inserted, refit, shifted}}
 */
export function relaxLines(lines, F, o) {
  const { k, P, box } = o;
  const tangentAt = fieldTangent(F, k);
  const C = makeCover(box, P);
  const px2 = C.k * C.k;                                   // raster pixels per mm²
  const trace = { step: P / 10, box, maxLen: 2 * Math.hypot(box[2] - box[0], box[3] - box[1]), selfR: o.dTest };
  const minGain = 0.5 * P * P * px2;                       // half a tile cell
  const toPts = (f) => { const a = []; for (let i = 0; i < f.length; i += 2) a.push([f[i], f[i + 1]]); return a; };
  const toFlat = (a) => { const f = []; for (const [x, y] of a) f.push(x, y); return f; };

  let cur = lines.map((f) => ({ pts: toPts(f), band: null }));
  for (const L of cur) { L.band = C.band(toFlat(L.pts)); C.add(L.band); }
  const score = () => { const s = C.stats(); return s.ones - LAMBDA * s.over; };
  const before = score();

  /** The best-scoring stretch of a free line through (x, y): {pts, gain} or null. */
  function bestStretch(x, y) {
    const pts = freeLine(tangentAt, x, y, trace);
    if (pts.length < 2) return null;
    const segPts = 5;                                        // half a pitch at P/10 steps
    const seen = new Set();
    const gains = [], starts = [];
    for (let i = 0; i < pts.length - 1; i += segPts) {
      const j = Math.min(pts.length - 1, i + segPts);
      let g = 0;
      for (const q of C.band(toFlat(pts.slice(i, j + 1)))) {
        if (seen.has(q)) continue;
        seen.add(q);
        const c = C.count[q];
        g += c === 0 ? 1 : c === 1 ? -(1 + LAMBDA) : 0;
      }
      gains.push(g); starts.push(i);
    }
    let best = 0, bi = -1, bj = -1, run = 0, ri = 0;
    for (let t = 0; t < gains.length; t++) {
      if (run <= 0) { run = gains[t]; ri = t; } else run += gains[t];
      if (run > best) { best = run; bi = ri; bj = t; }
    }
    if (bi < 0) return null;
    const a = starts[bi], b = Math.min(pts.length - 1, starts[bj] + segPts);
    // the segment sums choose the stretch; its gain is then measured exactly on
    // its own band (a pixel credited above to a segment outside the stretch
    // would otherwise go uncharged, and the score could fall)
    const sp = pts.slice(a, b + 1);
    const band = C.band(toFlat(sp));
    return { pts: sp, band, gain: gainOf(band) };
  }

  /** The exact score change, in pixels, if `band` were added now. */
  function gainOf(band) {
    let g = 0;
    for (const q of band) { const c = C.count[q]; g += c === 0 ? 1 : c === 1 ? -(1 + LAMBDA) : 0; }
    return g;
  }

  let inserted = 0, refit = 0, shifted = 0;
  const passes = o.passes ?? 3;
  for (let pass = 0; pass < passes; pass++) {
    const s0 = score();

    // insert: hole centres, most room first
    const filled = new Uint8Array(C.w * C.h);
    for (let q = 0; q < filled.length; q++) filled[q] = C.count[q] ? 1 : 0;
    const room = edt(filled, C.w, C.h);
    const cands = [];
    for (let q = 0; q < room.length; q++) if (room[q] >= (P / 4) * C.k) cands.push(q);
    cands.sort((a, b) => room[b] - room[a] || a - b);
    for (const q of cands) {
      if (C.count[q]) continue;
      const x = C.x0 + ((q % C.w) + 0.5) / C.k, y = C.y0 + (Math.floor(q / C.w) + 0.5) / C.k;
      const s = bestStretch(x, y);
      if (!s || s.gain < minGain) continue;
      C.add(s.band);
      cur.push({ pts: s.pts, band: s.band });
      inserted++;
    }

    // refit and shift: each line re-traced through its middle, and a quarter pitch either side
    for (const L of cur) {
      if (!L.pts.length) continue;
      C.remove(L.band);
      const keep = gainOf(L.band);
      const m = L.pts[L.pts.length >> 1];
      const m2 = L.pts[Math.min(L.pts.length - 1, (L.pts.length >> 1) + 1)];
      const tx = m2[0] - m[0], ty = m2[1] - m[1], tl = Math.hypot(tx, ty) || 1;
      let best = null, bestGain = keep, which = 0;
      for (const [off, kind] of [[0, 1], [P / 4, 2], [-P / 4, 2]]) {
        const s = bestStretch(m[0] - (ty / tl) * off, m[1] + (tx / tl) * off);
        if (s && s.gain > bestGain + 1) { best = s; bestGain = s.gain; which = kind; }
      }
      if (best) {
        L.pts = best.pts;
        L.band = best.band;
        if (which === 1) refit++; else shifted++;
      }
      C.add(L.band);
    }
    if (score() - s0 < 0.002) break;
  }

  return {
    lines: cur.filter((L) => L.pts.length > 1).map((L) => toFlat(L.pts)),
    before, after: score(), inserted, refit, shifted,
  };
}
