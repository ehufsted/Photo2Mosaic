// Andamento: courses that run parallel to the outlines in the image.
//
// 1. GUIDE LINES from the image (core/edges.js): its edges, or the boundaries
//    between areas of different tile colors.
// 2. DISTANCE from the nearest guide, in mm, from an exact distance transform
//    (core/edt.js), lightly blurred so courses round inside corners instead of
//    kinking where the distances from two outlines meet.
// 3. COURSES are the level lines d = (k + ½)·P, P = tile + grout, traced by
//    marching squares (core/contour.js): course k is k + ½ pitches from the
//    outline, so the first one's tiles sit with their inner face half a grout
//    from it, and every course is a pitch from the next. They are laid
//    innermost first, so outlines are hugged and convergences give way.
//    Echo (the default, *opus musivum*) keeps echoing to the farthest point;
//    Straight rows (*opus tessellatum*) keeps `outline` courses round each
//    guide and lays horizontal rows a pitch apart over the rest.
// 4. TILES from courses (core/courses.js), with Least gap as its minGap.
//
// With no guide anywhere (a flat image) every course would be empty, so the
// whole piece gets straight rows.
//
// Squares and circles only: hexagons and triangles do not run in courses.

import { edgeMask, regionMask } from '../core/edges.js';
import { distanceLevels } from '../core/levels.js';
import { tilesFromCourses } from '../core/courses.js';
import { hexToLinear } from '../core/color.js';
import { lenText } from '../core/units.js';
import { DITHER } from './lattice.js';

export const LEAST_GAP = {
  key: 'leastGap', label: 'Least gap', type: 'range', min: 0.3, max: 1, step: 0.05, def: 0.75, unit: '× grout', dp: 2,
  hint: 'how close tiles may come where courses curve tightly, as a share of the grout width; straight courses always get the full width',
};
export const FILL = { key: 'fill', label: 'Fill gaps where courses meet', type: 'checkbox', def: true };
export const HALVES = {
  key: 'halves', label: 'Fill gaps with half tiles', type: 'checkbox', def: false,
  hint: 'then fill what is left with cut halves: in line with the courses first, then in the gaps between them', when: (p, env) => env.shape === 'square',
};
export const DIAG_HALVES = {
  key: 'diagHalves', label: 'Diagonal halves in gaps', type: 'checkbox', def: true,
  hint: 'free halves may also be diagonal (tried after straight ones)', when: (p, env) => env.shape === 'square' && p.halves,
};

export default {
  id: 'andamento',
  label: 'Andamento (follow outlines)',
  blurb: 'Courses of tiles that run parallel to the outlines in the image, turned to follow them, as in classical mosaics. Squares and circles. The Guides view shows the outlines found and the courses laid.',
  params: [
    { key: 'guide', label: 'Guide lines', type: 'select', def: 'edges', options: [['edges', 'Image edges'], ['regions', 'Color regions']] },
    {
      key: 'strength', label: 'Edge strength', type: 'range', min: 0.05, max: 0.9, step: 0.05, def: 0.25, dp: 2,
      hint: 'the faintest edge to follow, relative to the image\'s strongest', when: (p) => p.guide === 'edges',
    },
    { key: 'smooth', label: 'Smoothness', type: 'range', min: 0, max: 4, step: 0.25, def: 1, unit: 'tiles', dp: 2, hint: 'blur before finding guides' },
    { key: 'shortest', label: 'Shortest guide', type: 'range', min: 0, max: 20, step: 1, def: 3, unit: 'tiles', hint: 'guides shorter than this are ignored' },
    { key: 'background', label: 'Background', type: 'select', def: 'echo', options: [['echo', 'Echo outlines'], ['rows', 'Straight rows']] },
    { key: 'outline', label: 'Outline courses', type: 'range', min: 1, max: 6, step: 1, def: 2, when: (p) => p.background === 'rows', hint: 'courses round each outline before the rows start' },
    LEAST_GAP, FILL, HALVES, DIAG_HALVES, { ...DITHER, def: 0.3 },
  ],
  // color-region guides are the boundaries between areas of different tile colors
  usesColors: (p) => p.guide === 'regions',
  layout(ctx) {
    const { s, params, W, H, shape, sizes, sampler } = ctx;
    if (shape !== 'square' && shape !== 'circle') throw new Error(`Andamento lays squares and circles; ${shape}s do not run in courses`);
    const size = sizes[0], g = s.grout, P = size + g;
    const notes = [];
    if (sizes.length > 1) notes.push(`laid in ${lenText(size, s.units)} only; Andamento uses one size`);
    const k = sampler.pxPerMm, w = sampler.w, h = sampler.h;

    // 1. guides
    const sigma = (params.smooth ?? 1) * size * k * 0.5;
    const minLen = (params.shortest ?? 3) * size * k;
    const mask = params.guide === 'regions'
      ? regionMask(sampler, (s.tiles || []).filter((t) => t.use && Math.abs(t.size - size) < 1e-3).map((t) => hexToLinear(t.hex)), { sigma, minLen })
      : edgeMask(sampler, { sigma, strength: params.strength ?? 0.25, minLen });
    let nGuide = 0;
    for (const v of mask) nGuide += v;

    // 2-3. distance from the guides, and courses as its level lines (core/levels.js)
    const L = distanceLevels(mask, w, h, k, P);
    const sm = L.field;
    const courses = [];
    const rows = params.background === 'rows' || !nGuide;
    const K = !nGuide ? 0 : rows ? Math.max(1, Math.round(params.outline ?? 2)) : Math.ceil(L.maxD / P) + 1;
    for (let c = 0; c < K; c++) {
      for (const pts of L.levels((c + 0.5) * P)) courses.push({ pts, closed: true, priority: c });
    }
    if (rows) {
      // horizontal rows over the area farther than K courses from every guide
      const far = K * P;
      for (let y = s.edge + size / 2, r = 0; y <= H - s.edge - size / 2 + 1e-9; y += P, r++) {
        const py = Math.min(h - 1, Math.floor(y * k));
        let run = null;
        for (let px = 0; px <= w; px++) {
          const ok = px < w && sm.data[py * w + px] >= far;
          if (ok && run === null) run = px;
          if (!ok && run !== null) {
            courses.push({ pts: [run / k, y, px / k, y], closed: false, priority: K + r });
            run = null;
          }
        }
      }
    }
    if (!nGuide) notes.push('no guide lines found, so straight rows');

    const dirAt = L.dirAt;   // the level lines' tangent, for tiles added in gaps

    const lay = tilesFromCourses({
      courses, shape, size, grout: g, W, H, edge: s.edge, sectionMm: s.sectionMm,
      minGap: (params.leastGap ?? 0.75) * g, fillPools: params.fill !== false, halves: !!params.halves, diagHalves: params.diagHalves !== false, dirAt,
    });
    lay.notes = notes.concat(lay.notes);
    // the guide pixels, as points in mm, for the Guides view
    const guide = [];
    for (let i = 0; i < w * h; i++) if (mask[i]) guide.push(Math.round(((i % w) + 0.5) / k * 100) / 100, Math.round((Math.floor(i / w) + 0.5) / k * 100) / 100);
    lay.debug.guide = guide;
    lay.debug.guidePx = 1 / k;
    return lay;
  },
};
