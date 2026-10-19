// Where Flow lines loses density: a report, not a pass/fail gate.
//
// Tiles placed ≈ (box area / P²) × LINE COVER × ALONG.
//   line cover  Σ line length × P / box area: how much of the piece the lines
//               reach at one pitch each side. Below 1 when neighbouring lines are
//               further apart than a pitch (divergence) or a region has no line
//               at all (holes).
//   spacing     the local distance to the nearest OTHER line, sampled every
//               pitch along every line (capped at 3 P): how far divergence spreads
//               the lines. P / mean spacing is the cover that spacing alone
//               would allow; what line cover falls short of that is holes.
//   along       tiles on courses × P / Σ line length: losses on the lines
//               themselves (curves, collisions where lines meet, short ends).
// The report prints each factor per image and seeding mode, then the tile
// count against the regular lattice's.

import { section, check, num, makeRGBA, plain, tileSet } from './runner.js';
import flowLines from '../src/methods/flowLines.js';
import { defaultsFor } from '../src/methods/index.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry } from '../src/core/units.js';
import { lattice } from '../src/core/lattice.js';
import { pointSeg } from '../src/core/geom.js';
import { generateSample } from '../src/app/samples.js';
import { blendedField } from '../src/core/streamlines.js';

const P = 12;

export function images() {
  return [
    ['circles', makeRGBA(400, 300, (x, y) => { const v = Math.min(255, Math.hypot((x + 0.5) / 2 - 100, (y + 0.5) / 2 - 75) * 2.2); return [v, v, v]; })],
    ['wavy', makeRGBA(400, 300, (x, y) => { const v = 127 + 120 * Math.sin((y / 2 + 12 * Math.sin(x / 40)) / 4); return [v, v, v]; })],
    ['sphere', generateSample('sphere').color],
    ['rings', generateSample('rings').color],
  ];
}

export function layoutOf(img, params = {}) {
  const s = { ...plain, shape: 'square', tiles: tileSet(['#222222', '#eeeeee'], 10), grout: 2, edge: 2 };
  const geo = pieceGeometry(img, s);
  const ctx = { s, params: { ...defaultsFor(flowLines), ...params }, W: geo.W, H: geo.H, shape: 'square', sizes: [10], sampler: makeSampler(img, geo, 12) };
  return { lay: flowLines.layout(ctx), W: geo.W, H: geo.H, sampler: ctx.sampler, params: ctx.params };
}

/**
 * How well tiles follow the grain: the mean angle (mod 90°, squares being
 * square) between each course tile and the field's direction where it sits,
 * weighted by the field's strength there, so flat areas (where any direction
 * is right) do not count.
 */
export function alignment({ lay, sampler, params }) {
  const k = sampler.pxPerMm;
  const F = blendedField(sampler, { rGradient: 5 * k, rTensor: (params.smooth ?? 2) * 10 * k, flatAngle: 0, flat: (params.flat ?? 1) / 100 });
  let sum = 0, wsum = 0;
  for (const t of lay.tiles) {
    if (t.row < 0) continue;
    const i = Math.min(F.h - 1, Math.floor(t.cy * k)) * F.w + Math.min(F.w - 1, Math.floor(t.cx * k));
    const wgt = F.strength[i];
    if (!(wgt > 0)) continue;
    const field = (0.5 * Math.atan2(F.cy[i], F.cx[i]) * 180) / Math.PI;
    const tile = (Math.atan2(t.pts[3] - t.pts[1], t.pts[2] - t.pts[0]) * 180) / Math.PI;
    let d = Math.abs(tile - field) % 90;
    d = Math.min(d, 90 - d);
    sum += wgt * d; wsum += wgt;
  }
  return wsum ? sum / wsum : 0;
}

/** The three factors, for one layout. */
export function breakdown({ lay, W, H }) {
  const box = (W - 2 * 2 - 10 + P) * (H - 2 * 2 - 10 + P);   // centre box grown by half a pitch each side
  const lines = lay.debug.courses.map((c) => c.pts);
  let total = 0;
  for (const p of lines) for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  // local spacing: from points a pitch apart along each line to the nearest other line
  const grid = new Map(), key = (i, j) => `${i},${j}`;
  lines.forEach((p, li) => {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const k = key(Math.floor(p[i] / P), Math.floor(p[i + 1] / P));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([li, i]);
    }
  });
  const spacings = [];
  lines.forEach((p, li) => {
    let acc = P;
    for (let i = 2; i < p.length; i += 2) {
      acc += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
      if (acc < P) continue;
      acc = 0;
      const x = p[i], y = p[i + 1];
      let best = 3 * P;
      const gi = Math.floor(x / P), gj = Math.floor(y / P);
      for (let a = gi - 3; a <= gi + 3; a++) {
        for (let b = gj - 3; b <= gj + 3; b++) {
          for (const [lj, s] of grid.get(key(a, b)) || []) {
            if (lj === li) continue;
            const q = lines[lj];
            best = Math.min(best, pointSeg(x, y, q[s], q[s + 1], q[s + 2], q[s + 3]));
          }
        }
      }
      spacings.push(best);
    }
  });
  const meanS = spacings.reduce((a, v) => a + v, 0) / (spacings.length || 1);
  return {
    lines: lines.length,
    cover: (total * P) / box,
    spacing: meanS,
    spacingCover: P / meanS,
    along: (lay.counts.onCourse * P) / total,
    tiles: lay.tiles.length,
    pooled: lay.counts.pooled,
  };
}

/** The variants compared, as [label, params]. */
export const VARIANTS = [['follow the field', {}], ['parallel to main lines', { courses: 'compact' }]];

export function run() {
  section('report.flowPacking', 'Where Flow lines loses density (a report). Tiles ≈ (area / P²) × line cover × along; spacing is the mean distance to the neighbouring line, and P / spacing the cover it alone would allow, so line cover below that is holes.');
  for (const [name, img] of images()) for (const [label, params] of VARIANTS) {
    const r = layoutOf(img, params);
    const b = breakdown(r);
    const lat = lattice('square', 10, 2, r.W, r.H, 2).cells.length;
    check(`${name}, ${label}: ${b.tiles} tiles = ${num((100 * b.tiles) / lat, 0)}% of the lattice's ${lat}, off the grain by ${num(alignment(r), 1)}°`, true,
      `line cover ${num(b.cover, 2)} (spacing ${num(b.spacing, 1)} mm → ${num(b.spacingCover, 2)} from spacing, ${num(b.cover / b.spacingCover, 2)} from holes) · along ${num(b.along, 2)} · ${b.lines} lines, ${b.pooled} tiles in gaps`);
  }
}
