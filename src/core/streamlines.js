// Evenly spaced streamlines of a direction field (Jobard & Lefer, 1997), as
// courses for Flow lines.
//
// Adapted from HalftoneWebPAL-1's methods/streamlines.js. KEPT, with the
// reasons that app found for each:
//   - the field is a DOUBLED-angle vector (cos 2θ, sin 2θ), interpolated as a
//     vector, so a line (which has no front or back) never cancels its opposite;
//   - the sign rule `if (t · prev < 0) t = −t` is the whole of the mod-π handling;
//   - RK2 integration;
//   - a growing line stops within dTest of an accepted one, but a candidate seed
//     must be the full dSep clear (using dTest for seeds too packed its lines at
//     half the spacing);
//   - a line may not approach its own past (or it spirals into its tail), nor
//     the other half of itself (or a closed orbit is traced twice, both halves
//     running all the way round);
//   - seeds are offered ±dSep either side of each accepted line, a queue, and a
//     fallback list when the queue runs dry; no randomness.
// CHANGED for tiles:
//   - CONSTANT spacing dSep = P (tile + grout): tiles carry tone by color, not by
//     how dense the lines are, so the harmonic spacing ladder is gone;
//   - fallback seeds are ordered by EDGE STRENGTH (coherence × energy, strongest
//     first) rather than darkness, so the first lines run along the main forms
//     and the rest space out from them;
//   - millimeters, on the sampler's work raster.
//
// FLAT AREAS. Coherence (λ1 − λ2)/(λ1 + λ2) is scale-free, so a nearly flat
// patch with a faint bias reads as fully coherent. The field is therefore
// blended toward the flat angle by coherence × an energy gate: zero below
// `flat` × the image's STRONGEST (smoothed) tensor energy, rising to full at ten
// times that. Measured against the strongest edge, not a percentile:
// HalftoneCuttable's steer.js gates on the 90th percentile, and here that
// failed exactly where it matters. A small subject on a plain backdrop leaves
// most of the image backdrop, so the 90th percentile lands on whatever faint
// shading the backdrop has, and a clean vignette (25 levels toward the corners)
// then steered 93% of the backdrop's line length into its contours (15 mm dot
// on a 600 mm piece, tests/method.flowLines.js). Noise alone never did: smoothed,
// it has no direction, and coherence fades it to the flat angle.

import { structureTensorField } from './field.js';
import { toEncoded, luminance } from './color.js';

/**
 * The blended direction field on the sampler's raster.
 * @param {{w, h, data: Float32Array[3]}} S  the sampler's linear planes
 * @param {{rGradient:number, rTensor:number, flatAngle:number, flat:number}} o
 *   px, px, radians; flat = the share of the strongest energy below which the
 *   image counts as flat (default 0.01)
 * @returns {{w, h, cx: Float32Array, cy: Float32Array, strength: Float32Array}}
 *   cx, cy the unit doubled-angle TANGENT; strength the gate × coherence (0..1)
 */
export function blendedField(S, o) {
  const { w, h } = S;
  const n = w * h;
  const im = { w, h, data: new Float32Array(n) };
  for (let i = 0; i < n; i++) im.data[i] = toEncoded(luminance(S.data[0][i], S.data[1][i], S.data[2][i]));
  const f = structureTensorField(im, Math.max(0.5, o.rGradient), Math.max(1, o.rTensor));
  const energy = new Float32Array(n);
  for (let i = 0; i < n; i++) energy[i] = f.t11[i] + f.t22[i];
  let eMax = 0;
  for (let i = 0; i < n; i++) if (energy[i] > eMax) eMax = energy[i];
  const lo = (o.flat ?? 0.01) * eMax, hi = Math.min(eMax, 10 * lo);
  const fx = Math.cos(2 * o.flatAngle), fy = Math.sin(2 * o.flatAngle);
  const cx = new Float32Array(n), cy = new Float32Array(n), strength = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = f.t11[i], b = f.t12[i], d = f.t22[i];
    const spread = Math.hypot(a - d, 2 * b), trace = a + d;
    const coh = trace > 0 ? spread / trace : 0;
    const gate = eMax > 0 ? Math.max(0, Math.min(1, (energy[i] - lo) / Math.max(1e-30, hi - lo))) : 0;
    const wgt = coh * gate;
    // the tensor's doubled vector points along the GRADIENT; the tangent is a
    // quarter turn from it, which doubles to a half turn: negate
    const inv = spread > 0 ? 1 / spread : 0;
    let bx = wgt * (-(a - d) * inv) + (1 - wgt) * fx;
    let by = wgt * (-(2 * b) * inv) + (1 - wgt) * fy;
    const m = Math.hypot(bx, by);
    if (m > 0) { bx /= m; by /= m; } else { bx = fx; by = fy; }
    cx[i] = bx; cy[i] = by; strength[i] = wgt;
  }
  return { w, h, cx, cy, strength };
}

/**
 * @param {object} F   blendedField's result
 * @param {object} o
 * @param {number} o.k        px per mm of F
 * @param {number} o.dSep     line spacing, mm
 * @param {number} o.dTest    how close a growing line may come to another, mm
 * @param {number} o.minLen   shortest line kept, mm
 * @param {[number, number, number, number]} o.box  where lines may run, mm
 * @param {'neighbour'|'farthest'} [o.seeding='neighbour']  where new lines start:
 *   beside accepted lines (Jobard & Lefer), or in the largest empty region
 * @returns {{lines: number[][], premature: number}}  lines as flat [x0, y0, ...] in mm,
 *   in the order they were accepted
 */
export function traceStreamlines(F, o) {
  const { w, h, cx, cy } = F;
  const { k, dSep, dTest, minLen, box } = o;
  const step = dSep / 10;
  const maxLen = 2 * Math.hypot(box[2] - box[0], box[3] - box[1]);

  const tangentAt = (x, y) => {
    const fx = Math.min(w - 1, Math.max(0, x * k - 0.5)), fy = Math.min(h - 1, Math.max(0, y * k - 0.5));
    const ix = Math.min(w - 2, Math.floor(fx)), iy = Math.min(h - 2, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const i00 = Math.max(0, iy) * w + Math.max(0, ix), i10 = i00 + (w > 1 ? 1 : 0), i01 = i00 + (h > 1 ? w : 0), i11 = i01 + (w > 1 ? 1 : 0);
    const dx = cx[i00] * (1 - tx) * (1 - ty) + cx[i10] * tx * (1 - ty) + cx[i01] * (1 - tx) * ty + cx[i11] * tx * ty;
    const dy = cy[i00] * (1 - tx) * (1 - ty) + cy[i10] * tx * (1 - ty) + cy[i01] * (1 - tx) * ty + cy[i11] * tx * ty;
    const th = 0.5 * Math.atan2(dy, dx);
    return [Math.cos(th), Math.sin(th)];
  };
  const insideAt = (x, y) => x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3];
  const index = makeIndex(box, Math.max(dTest, dSep / 4));

  const halfLine = (x0, y0, dir, other = null) => {
    let why = 'length';
    const pts = [];
    let x = x0, y = y0, px = null, py = null, len = 0;
    const skip = Math.ceil((2 * dTest) / step);
    const stride = Math.max(1, Math.floor(dTest / (2 * step)));
    for (;;) {
      let [ux, uy] = tangentAt(x, y);
      if (px !== null && ux * px + uy * py < 0) { ux = -ux; uy = -uy; }
      if (px === null) { ux *= dir; uy *= dir; }
      const hx = x + ux * step * 0.5, hy = y + uy * step * 0.5;
      let [mx, my] = tangentAt(hx, hy);
      if (mx * ux + my * uy < 0) { mx = -mx; my = -my; }
      const nx = x + mx * step, ny = y + my * step;
      if (!insideAt(nx, ny)) { why = 'boundary'; break; }
      if (index.within(nx, ny, dTest)) { why = 'proximity'; break; }
      let hit = false;
      for (let i = 0; i < pts.length - skip; i += stride) {
        if ((pts[i][0] - nx) ** 2 + (pts[i][1] - ny) ** 2 < dTest * dTest) { hit = true; break; }
      }
      if (!hit && other) {
        for (let i = skip; i < other.length; i += stride) {
          if ((other[i][0] - nx) ** 2 + (other[i][1] - ny) ** 2 < dTest * dTest) { hit = true; break; }
        }
      }
      if (hit) { why = 'self'; break; }
      pts.push([nx, ny]);
      px = mx; py = my; x = nx; y = ny;
      len += step;
      if (len > maxLen) break;
    }
    return { pts, why };
  };

  const lines = [];
  const queue = [];
  let qHead = 0, premature = 0;
  const indexStep = Math.max(step, dTest / 4);

  const neighbourSeeds = o.seeding !== 'farthest';
  /** Trace a line from (sx, sy); the accepted line's points, or null. */
  const grow = (sx, sy) => {
    if (!insideAt(sx, sy) || index.within(sx, sy, dSep * (1 - 1e-6))) return null;
    const back = halfLine(sx, sy, -1);
    const fwd = halfLine(sx, sy, +1, back.pts);
    back.pts.reverse();
    const pts = back.pts.concat([[sx, sy]], fwd.pts);
    if (pts.length < 2) return null;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (len < minLen) return null;
    lines.push(pts);
    if (back.why !== 'boundary') premature++;
    if (fwd.why !== 'boundary') premature++;
    let acc = 0, accSeed = 0;
    index.add(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1], bx = pts[i][0], by = pts[i][1];
      const seg = Math.hypot(bx - ax, by - ay);
      acc += seg; accSeed += seg;
      if (acc >= indexStep) { index.add(bx, by); acc = 0; }
      if (neighbourSeeds && accSeed >= dSep) {
        accSeed = 0;
        const tx = seg > 0 ? (bx - ax) / seg : 1, ty = seg > 0 ? (by - ay) / seg : 0;
        queue.push([bx - ty * dSep, by + tx * dSep], [bx + ty * dSep, by - tx * dSep]);
      }
    }
    index.add(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    return pts;
  };

  if (!neighbourSeeds) return farthest();

  // fallback seeds on a half-spacing grid inside the box, strongest edges first
  const seeds = [];
  for (let y = box[1]; y <= box[3]; y += dSep / 2) {
    for (let x = box[0]; x <= box[2]; x += dSep / 2) {
      const i = Math.min(h - 1, Math.max(0, Math.floor(y * k))) * w + Math.min(w - 1, Math.max(0, Math.floor(x * k)));
      seeds.push([F.strength[i], seeds.length, x, y]);
    }
  }
  seeds.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let sp = 0;
  for (;;) {
    if (qHead < queue.length) { const [x, y] = queue[qHead++]; grow(x, y); continue; }
    if (sp >= seeds.length) break;
    const [, , x, y] = seeds[sp++];
    grow(x, y);
  }
  return done();

  function done() {
    return {
      lines: lines.map((pts) => { const f = []; for (const [x, y] of pts) f.push(x, y); return f; }),
      premature,
    };
  }

  /**
   * Farthest-point seeding (after Mebarki, Alliez & Devillers, 2005): each new
   * line starts at the candidate farthest from every line so far, so lines start
   * in the middle of the largest empty region rather than beside the last line.
   * Candidates sit on a third-of-a-spacing grid; each keeps its distance to the
   * nearest line, capped at CAP = 3·dSep and updated only within CAP of each new
   * line (beyond that it stays "far"). Ties go to the strongest edge, so the
   * first line still runs along the main form. A candidate whose line is
   * rejected (too short, or too close after all) is dropped. Stops when no
   * candidate is a full spacing from every line.
   *
   * MEASURED WORSE FOR PACKING (tests/report.flowPacking.js), so not the default:
   * tiles placed as a share of a lattice's, neighbour / farthest, on circles
   * 74 / 62%, wavy stripes 80 / 71%, sphere 65 / 67%, rings 76 / 66%. A line
   * started mid-gap needs a gap of two spacings and leaves gaps of one to two
   * that never take a line; neighbour seeding packs each line a spacing from
   * the last, as courses are laid by hand. It does give longer, calmer lines
   * (cleaner rings on circles), so it is kept as a possible style. Offering
   * neighbour seeds three times as often, or a fallback grid twice as fine,
   * moved the counts by ±3% either way and was dropped.
   */
  function farthest() {
    const CAP = 3 * dSep, gstep = dSep / 3;
    const cx = [], cy = [], cs = [];
    for (let y = box[1]; y <= box[3] + 1e-9; y += gstep) {
      for (let x = box[0]; x <= box[2] + 1e-9; x += gstep) {
        const i = Math.min(h - 1, Math.max(0, Math.floor(y * k))) * w + Math.min(w - 1, Math.max(0, Math.floor(x * k)));
        cx.push(x); cy.push(y); cs.push(F.strength[i]);
      }
    }
    const n = cx.length;
    const dist = new Float32Array(n).fill(CAP);
    const cell = new Map(), key = (i, j) => `${i},${j}`;
    for (let c = 0; c < n; c++) {
      const kk = key(Math.floor(cx[c] / CAP), Math.floor(cy[c] / CAP));
      if (!cell.has(kk)) cell.set(kk, []);
      cell.get(kk).push(c);
    }
    const lower = (pts) => {
      let acc = Infinity;
      for (let q = 0; q < pts.length; q++) {
        if (q > 0) acc += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]);
        if (acc < dSep / 4 && q < pts.length - 1) continue;
        acc = 0;
        const [x, y] = pts[q], i0 = Math.floor(x / CAP), j0 = Math.floor(y / CAP);
        for (let i = i0 - 1; i <= i0 + 1; i++) {
          for (let j = j0 - 1; j <= j0 + 1; j++) {
            for (const c of cell.get(key(i, j)) || []) {
              const d = Math.hypot(cx[c] - x, cy[c] - y);
              if (d < dist[c]) dist[c] = d;
            }
          }
        }
      }
    };
    for (;;) {
      let best = -1;
      for (let c = 0; c < n; c++) {
        if (best < 0 || dist[c] > dist[best] || (dist[c] === dist[best] && cs[c] > cs[best])) best = c;
      }
      if (best < 0 || dist[best] < dSep * (1 - 1e-6)) break;
      const pts = grow(cx[best], cy[best]);
      if (pts) lower(pts);
      else dist[best] = 0;
    }
    return done();
  }
}

/** Incremental bucket grid of points, as HalftoneWebPAL-1's makeIndex, in mm. */
function makeIndex(box, cell) {
  const gw = Math.max(1, Math.ceil((box[2] - box[0]) / cell) + 1);
  const gh = Math.max(1, Math.ceil((box[3] - box[1]) / cell) + 1);
  const bins = new Array(gw * gh).fill(null);
  const at = (x, y) => [
    Math.min(gw - 1, Math.max(0, Math.floor((x - box[0]) / cell))),
    Math.min(gh - 1, Math.max(0, Math.floor((y - box[1]) / cell))),
  ];
  return {
    add(x, y) {
      const [i, j] = at(x, y), b = j * gw + i;
      if (bins[b]) bins[b].push(x, y); else bins[b] = [x, y];
    },
    within(qx, qy, r) {
      const r2 = r * r, [ci, cj] = at(qx, qy), R = Math.ceil(r / cell);
      for (let j = Math.max(0, cj - R); j <= Math.min(gh - 1, cj + R); j++) {
        for (let i = Math.max(0, ci - R); i <= Math.min(gw - 1, ci + R); i++) {
          const bin = bins[j * gw + i];
          if (!bin) continue;
          for (let q = 0; q < bin.length; q += 2) if ((bin[q] - qx) ** 2 + (bin[q + 1] - qy) ** 2 < r2) return true;
        }
      }
      return false;
    },
  };
}
