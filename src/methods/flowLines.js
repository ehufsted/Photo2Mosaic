// Flow lines: courses along the image's own grain.
//
// The image's direction field (core/streamlines.js's blendedField: the structure
// tensor, falling back to a chosen angle where the image is flat), then evenly
// spaced streamlines of it a pitch apart (traceStreamlines), then tiles along
// them (core/courses.js). Where Andamento follows outlines and stays calm in
// between, this shows direction everywhere: hair, fur, water, wood grain.
//
// D_TEST, how close a growing line may run to another before it stops, is in
// pitches. Jobard & Lefer's 0.5 suits pen lines, which may run close; tiles
// cannot, so a stretch of line nearer than a pitch to its neighbour holds no
// tile, and its tiles collide and leave gaps. It cannot reach 1 either: new
// lines are seeded exactly a pitch from their neighbours, and would stop at
// once. Set from the harness's sweep (tests/method.flowLines.js), tiles placed
// as a share of a lattice's, on concentric circles / wavy stripes:
//   0.5: 64 / 71%   0.7: 62 / 71%   0.85: 66 / 71%   0.9: 66 / 71%
//   0.95: 74 / 80%  1.0: 70 / 77%
//
// FLAT BELOW defaults to 1% of the strongest edge (core/streamlines.js has why
// it is the strongest edge). Chosen as the value that keeps a real photo where
// the old 90th-percentile gate had it: the share of the image whose lines
// follow the image (weight over 0.5) was, at 0.2 / 0.5 / 1 / 2 / 5%:
//   rhino photo 49 / 41 / 31 / 26 / 13% (the old gate: 29%)
//   wavy stripes and circles 100% and 92% at all of them (old: the same)
//   vignette backdrop, 15 mm dot on 600 mm: 1% or less (old: 96%)

import { blendedField, traceStreamlines } from '../core/streamlines.js';
import { tilesFromCourses } from '../core/courses.js';
import { distanceLevels } from '../core/levels.js';
import { lenText } from '../core/units.js';
import { DITHER } from './lattice.js';
import { LEAST_GAP, FILL, HALVES, DIAG_HALVES } from './andamento.js';

export const D_TEST = 0.95;

export default {
  id: 'flowLines',
  label: 'Flow lines (follow the grain)',
  blurb: 'Evenly spaced courses that follow the direction the image runs everywhere (hair, fur, water, wood), with tiles turned along them. Where the image is flat, rows run at the chosen angle. Squares and circles. The Guides view shows the lines.',
  params: [
    { key: 'smooth', label: 'Field smoothing', type: 'range', min: 0.5, max: 8, step: 0.25, def: 2, unit: 'tiles', dp: 2, hint: 'larger follows only the main forms; smaller follows fine detail' },
    {
      key: 'flat', label: 'Flat below', type: 'range', min: 0.1, max: 10, step: 0.1, def: 1, unit: '%', dp: 1,
      hint: 'where the image changes less than this share of its strongest edge, it counts as flat and rows run at the flat-area angle (fading in up to ten times this)',
    },
    { key: 'flatAngle', label: 'Angle in flat areas', type: 'range', min: 0, max: 180, step: 5, def: 0, unit: '°', hint: 'row direction where the image has no direction of its own: 0 is horizontal' },
    { key: 'shortest', label: 'Shortest line', type: 'range', min: 1, max: 20, step: 1, def: 3, unit: 'tiles' },
    {
      key: 'courses', label: 'Courses', type: 'select', def: 'flow', options: [['flow', 'Follow the field'], ['compact', 'Parallel to main lines']],
      hint: 'Follow the field: every course is a flow line. Parallel to main lines: a few main flow lines, and courses laid parallel to them a pitch apart (denser; follows the grain less closely between main lines)',
    },
    {
      key: 'guideSpacing', label: 'Main lines every', type: 'range', min: 2, max: 20, step: 1, def: 6, unit: 'pitches',
      hint: 'how far apart the main flow lines are; courses between them are laid parallel to the nearest', when: (p) => p.courses === 'compact',
    },
    LEAST_GAP, FILL, HALVES, DIAG_HALVES, { ...DITHER, def: 0.3 },
  ],
  layout(ctx) {
    const { s, params, W, H, shape, sizes, sampler } = ctx;
    if (shape !== 'square' && shape !== 'circle') throw new Error(`Flow lines lays squares and circles; ${shape}s do not run in courses`);
    const size = sizes[0], g = s.grout, P = size + g;
    const notes = [];
    if (sizes.length > 1) notes.push(`laid in ${lenText(size, s.units)} only; Flow lines uses one size`);
    const k = sampler.pxPerMm;
    const F = blendedField(sampler, {
      rGradient: 0.5 * size * k,
      rTensor: (params.smooth ?? 2) * size * k,
      flatAngle: ((params.flatAngle ?? 0) * Math.PI) / 180,
      flat: (params.flat ?? 1) / 100,
    });
    const inR = size / 2;
    const box = [s.edge + inR, s.edge + inR, W - s.edge - inR, H - s.edge - inR];
    const dTest = (params.dTest ?? D_TEST) * P;
    const traced = traceStreamlines(F, { k, dSep: P, dTest, minLen: (params.shortest ?? 3) * P, box });
    const { premature, lines } = traced;
    let courses = lines.map((pts, i) => ({ pts, closed: false, priority: i }));
    let guide = null, guideNote = [];
    if (params.courses === 'compact' && lines.length) {
      const c = compactCourses(lines, F, { k, P, spacing: (params.guideSpacing ?? 6) * P });
      courses = c.courses;
      guide = c.guide;
      guideNote = [`${c.nGuides} main lines, courses parallel to them`];
    }
    const dirAt = (x, y) => {
      const i = Math.min(F.h - 1, Math.max(0, Math.floor(y * k))) * F.w + Math.min(F.w - 1, Math.max(0, Math.floor(x * k)));
      return 0.5 * Math.atan2(F.cy[i], F.cx[i]);
    };
    const lay = tilesFromCourses({
      courses, shape, size, grout: g, W, H, edge: s.edge, sectionMm: s.sectionMm,
      minGap: (params.leastGap ?? 0.75) * g, fillPools: params.fill !== false, halves: !!params.halves, diagHalves: params.diagHalves !== false, dirAt,
    });
    if (guide) { lay.debug.guide = guide; lay.debug.guidePx = 1 / k; }
    lay.notes = notes.concat(guideNote, [`${lines.length} flow lines (${premature} ends stopped at a neighbour)`], lay.notes);
    return lay;
  },
};

/**
 * COMPACT COURSES: the main flow lines, and courses laid parallel to them a
 * pitch apart. Streamlines at constant spacing leave wedge-shaped holes wherever
 * a line drifts within d_test of its neighbour and stops
 * (tests/report.flowPacking.js: 19-25% of the area); courses offset from a few
 * guides are a pitch apart by construction, as Andamento's are from outlines.
 *
 * Guides are chosen greedily from the traced lines, strongest first (the sum of
 * the field's strength along each, so long lines on strong grain win), and a
 * line is taken only if at least 70% of it lies `spacing` or more from every
 * guide so far. The guides are course 0; the level lines of the distance from
 * them at 1, 2, 3 ... pitches are courses 1, 2, 3 ... (core/levels.js).
 */
function compactCourses(lines, F, { k, P, spacing }) {
  const strengthAt = (x, y) => F.strength[Math.min(F.h - 1, Math.max(0, Math.floor(y * k))) * F.w + Math.min(F.w - 1, Math.max(0, Math.floor(x * k)))];
  const samples = lines.map((f) => {
    const out = [];
    let acc = P;
    for (let i = 0; i < f.length; i += 2) {
      if (i) acc += Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
      if (acc >= P) { out.push([f[i], f[i + 1]]); acc = 0; }
    }
    return out;
  });
  const score = samples.map((pts) => pts.reduce((a, [x, y]) => a + strengthAt(x, y) + 0.05, 0));
  const order = lines.map((_, i) => i).sort((a, b) => score[b] - score[a] || a - b);
  const grid = new Map(), key = (i, j) => `${i},${j}`;
  const nearGuide = (x, y) => {
    const i0 = Math.floor(x / spacing), j0 = Math.floor(y / spacing);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const [gx, gy] of grid.get(key(i, j)) || []) if (Math.hypot(gx - x, gy - y) < spacing) return true;
    }
    return false;
  };
  const guides = [];
  for (const i of order) {
    const pts = samples[i];
    if (!pts.length) continue;
    const far = pts.filter(([x, y]) => !nearGuide(x, y)).length;
    if (far < 0.7 * pts.length) continue;
    guides.push(i);
    for (const [x, y] of pts) {
      const kk = key(Math.floor(x / spacing), Math.floor(y / spacing));
      if (!grid.has(kk)) grid.set(kk, []);
      grid.get(kk).push([x, y]);
    }
  }
  // the guides on the field's raster, then courses at whole pitches from them
  const mask = new Uint8Array(F.w * F.h);
  for (const gi of guides) {
    const f = lines[gi];
    for (let i = 0; i + 3 < f.length; i += 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(f[i + 2] - f[i], f[i + 3] - f[i + 1]) * k * 2));
      for (let t = 0; t <= n; t++) {
        const x = f[i] + ((f[i + 2] - f[i]) * t) / n, y = f[i + 1] + ((f[i + 3] - f[i + 1]) * t) / n;
        const px = Math.floor(x * k), py = Math.floor(y * k);
        if (px >= 0 && py >= 0 && px < F.w && py < F.h) mask[py * F.w + px] = 1;
      }
    }
  }
  const L = distanceLevels(mask, F.w, F.h, k, P);
  const courses = guides.map((gi) => ({ pts: lines[gi], closed: false, priority: 0 }));
  for (let j = 1; j <= Math.ceil(L.maxD / P) + 1; j++) {
    for (const pts of L.levels(j * P)) courses.push({ pts, closed: true, priority: j });
  }
  const guide = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) guide.push(Math.round((((i % F.w) + 0.5) / k) * 100) / 100, Math.round(((Math.floor(i / F.w) + 0.5) / k) * 100) / 100);
  return { courses, guide, nGuides: guides.length };
}
