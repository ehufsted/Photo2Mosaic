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
import { relaxLines } from '../core/relax.js';
import { tilesFromCourses } from '../core/courses.js';
import { lenText } from '../core/units.js';
import { DITHER } from './lattice.js';
import { LEAST_GAP, FILL } from './andamento.js';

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
    LEAST_GAP, FILL, { ...DITHER, def: 0.3 },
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
    const { premature } = traced;
    let lines = traced.lines;
    const relaxNote = [];
    if (params.relax) {
      const r = relaxLines(lines, F, { k, P, dTest, box });
      lines = r.lines;
      relaxNote.push(`relaxed: ${r.inserted} lines added, ${r.refit} refitted, ${r.shifted} shifted (cover score ${r.before.toFixed(3)} → ${r.after.toFixed(3)})`);
    }
    const courses = lines.map((pts, i) => ({ pts, closed: false, priority: i }));
    const dirAt = (x, y) => {
      const i = Math.min(F.h - 1, Math.max(0, Math.floor(y * k))) * F.w + Math.min(F.w - 1, Math.max(0, Math.floor(x * k)));
      return 0.5 * Math.atan2(F.cy[i], F.cx[i]);
    };
    const lay = tilesFromCourses({
      courses, shape, size, grout: g, W, H, edge: s.edge, sectionMm: s.sectionMm,
      minGap: (params.leastGap ?? 0.75) * g, fillPools: params.fill !== false, dirAt,
    });
    lay.notes = notes.concat([`${lines.length} flow lines (${premature} ends stopped at a neighbour)`], relaxNote, lay.notes);
    return lay;
  },
};
