// Two layouts in one piece: the subject region in one method, the background in
// another (docs/regions-plan.md). Beside pipeline.js because it uses methods/.
//
//   1. Both methods lay the whole piece. The subject method's tiles whose
//      centres fall in the subject are kept (a cut tile by the centre of the
//      whole, so its halves go together), and the background's that reach
//      outside it (centre or any corner): a background tile straddling the line
//      stays unless it clashes. Keeping only background tiles whose centres were
//      out gave up half a pitch on each side, a band of bare grout round the
//      subject that was too narrow for the gap filler (measured: 0 tiles added).
//   2. THE SUBJECT WINS at the boundary: a background tile closer than the least
//      gap to a subject tile is dropped (exact gaps, core/courses.js's tileGap).
//      A cut tile's halves go together: if one is dropped, so is its sibling, or
//      the pipeline would put the whole tile back over the subject.
//   3. core/courses.js takes the kept tiles as laid ones and fills the gaps left
//      along the boundary (whole tiles, then halves if either side asks for
//      them), each turned to its nearest tile; then it rebuilds cells (Voronoi),
//      neighbours and sections for the whole set, so colors, BOM and templates
//      need nothing new.

import { tilesFromCourses, tileGap } from './core/courses.js';

export function compositeLayout(ctx, bg, subj, subjParams, inSubj) {
  const { s, W, H, shape, sizes } = ctx;
  const B = bg.layout(ctx);
  const S = subj.layout({ ...ctx, params: subjParams });
  // a cut tile is judged by the centre of the whole tile, so its halves go together
  const groups = new Map();
  for (const t of S.tiles) {
    if (t.parent === undefined) continue;
    const c = groups.get(t.parent) || { x: 0, y: 0, n: 0 };
    c.x += t.cx; c.y += t.cy; c.n++;
    groups.set(t.parent, c);
  }
  const keepS = S.tiles.filter((t) => {
    if (t.parent === undefined) return inSubj(t.cx, t.cy);
    const c = groups.get(t.parent);
    return inSubj(c.x / c.n, c.y / c.n);
  });
  if (!keepS.length) return { ...B, notes: B.notes.concat(['the subject region holds no tile of its method, so the background method lays everything']) };

  const g = s.grout;
  const gMin = g * Math.min(subjParams.leastGap ?? 1, ctx.params.leastGap ?? 1);
  // a hash of the subject's tiles, for the boundary test
  const R = 2 * Math.max(...sizes) + 2 * g;
  const grid = new Map(), key = (i, j) => `${i},${j}`;
  for (const t of keepS) {
    const k = key(Math.floor(t.cx / R), Math.floor(t.cy / R));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(t);
  }
  const clashes = (t) => {
    const i0 = Math.floor(t.cx / R), j0 = Math.floor(t.cy / R);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (const u of grid.get(key(i, j)) || []) if (tileGap(t, u) < gMin - 1e-7) return true;
      }
    }
    return false;
  };
  const reachesOut = (t) => {
    if (!inSubj(t.cx, t.cy)) return true;
    const pts = t.kind === 'circle' ? [t.cx + t.r, t.cy, t.cx - t.r, t.cy, t.cx, t.cy + t.r, t.cx, t.cy - t.r] : t.pts;
    for (let i = 0; i < pts.length; i += 2) if (!inSubj(pts[i], pts[i + 1])) return true;
    return false;
  };
  let keepB = B.tiles.filter((t) => reachesOut(t) && !clashes(t));
  // halves of one cut tile stay or go together
  const kept = new Map();
  for (const t of keepB) if (t.parent !== undefined) kept.set(t.parent, (kept.get(t.parent) || 0) + 1);
  const whole = new Map();
  for (const t of B.tiles) if (t.parent !== undefined) whole.set(t.parent, (whole.get(t.parent) || 0) + 1);
  keepB = keepB.filter((t) => t.parent === undefined || kept.get(t.parent) === whole.get(t.parent));
  const dropped = B.tiles.filter(reachesOut).length - keepB.length;
  // both methods number their cut tiles from 0: move the background's past the subject's
  const shift = groups.size ? Math.max(...groups.keys()) + 1 : 0;
  if (shift) keepB = keepB.map((t) => (t.parent === undefined ? t : { ...t, parent: t.parent + shift }));

  const halves = shape === 'square' && !!(subjParams.halves || ctx.params.halves);
  const lay = tilesFromCourses({
    courses: [], existing: keepS.concat(keepB),
    shape, size: sizes[0], grout: g, W, H, edge: s.edge, sectionMm: s.sectionMm,
    minGap: gMin, fillPools: true, halves, diagHalves: subjParams.diagHalves !== false && ctx.params.diagHalves !== false,
  });
  const share = Math.round((100 * keepS.length) / (keepS.length + keepB.length));
  lay.notes = [`subject (${share}% of the tiles): ${subj.label}; background: ${bg.label}; ${dropped} background tiles gave way at the boundary, ${lay.counts.pooled + lay.counts.halves} added in its gaps`]
    .concat(S.notes.map((n) => `subject: ${n}`), B.notes.map((n) => `background: ${n}`));
  // the Guides view shows whatever either method followed
  lay.debug = {
    ...(S.debug || {}), ...(B.debug && !S.debug ? B.debug : {}),
    courses: ((S.debug && S.debug.courses) || []).concat((B.debug && B.debug.courses) || []),
  };
  return lay;
}
