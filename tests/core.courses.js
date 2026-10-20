import { section, check, num, tileGaps, flatRGBA, plain, tileSet } from './runner.js';
import { tilesFromCourses, clipCourse, makeTile } from '../src/core/courses.js';
import { lattice } from '../src/core/lattice.js';
import { area, inside } from '../src/core/geom.js';
import { runPipeline } from '../src/pipeline.js';

const W = 200, H = 150, s = 10, g = 2, e = 2, P = s + g;
const base = { size: s, grout: g, W, H, edge: e, sectionMm: 0 };

/** Horizontal courses at the lattice's row heights, edge to edge. */
const rows = () => {
  const out = [];
  for (let y = e + s / 2; y + s / 2 <= H - e + 1e-9; y += P) out.push({ pts: [0, y, W, y] });
  return out;
};

/** Concentric closed courses about the piece's centre. */
const rings = (k0, k1) => {
  const out = [];
  for (let k = k0; k <= k1; k++) {
    const r = (k + 0.5) * P, pts = [];
    for (let i = 0; i < 180; i++) pts.push(W / 2 + r * Math.cos((2 * Math.PI * i) / 180), H / 2 + r * Math.sin((2 * Math.PI * i) / 180));
    out.push({ pts, closed: true, priority: k });
  }
  return out;
};

/** A square's orientation, mod 90°, in degrees. */
const squareAngle = (t) => (((Math.atan2(t.pts[3] - t.pts[1], t.pts[2] - t.pts[0]) * 180) / Math.PI) % 90 + 90) % 90;
const diff90 = (a, b) => { const d = Math.abs(a - b) % 90; return Math.min(d, 90 - d); };

export function run() {
  section('core.courses', 'Courses to tiles, shared by Andamento and Flow lines. Predictions: straight rows give the regular lattice\'s count; tiles on ring courses are turned with the ring; no two tiles are ever closer than the grout, for squares and circles; a higher-priority course keeps every tile where courses cross; pools are filled without breaking the grout rule; the cells tile the piece.');

  const clipped = clipCourse([0, 10, 100, 10], false, [5, 0, 95, 20]);
  check('clipping: a line through a box keeps the inside piece', clipped.length === 1 && clipped[0].pts.join() === '5,10,95,10', JSON.stringify(clipped));
  const ring = rings(3, 3)[0].pts;
  check('clipping: a closed ring inside the box stays closed', clipCourse(ring, true, [0, 0, W, H])[0].closed === true);
  const cut = clipCourse(ring, true, [0, 0, W / 2, H]);
  check('clipping: a ring cut by the box becomes one open arc', cut.length === 1 && !cut[0].closed, `${cut.length} pieces`);

  for (const shape of ['square', 'circle']) {
    const L = tilesFromCourses({ ...base, shape, courses: rows(), fillPools: false });
    const lat = lattice(shape === 'circle' ? 'square' : shape, s, g, W, H, e).cells.length;
    check(`${shape}: straight rows give the regular lattice's count`, L.tiles.length === lat, `${L.tiles.length} vs ${lat}`);
    const gp = tileGaps(L.tiles, 3 * P);
    check(`${shape}: closest tiles exactly the grout apart`, Math.abs(gp.min - g) < 1e-6, `${num(gp.min, 6)} mm`);
  }

  // rings
  const R = tilesFromCourses({ ...base, shape: 'square', courses: rings(1, 4), fillPools: false });
  let worst = 0;
  for (const t of R.tiles) {
    const tangent = ((Math.atan2(t.cy - H / 2, t.cx - W / 2) * 180) / Math.PI + 90 + 360) % 90;
    worst = Math.max(worst, diff90(squareAngle(t), tangent));
  }
  check('rings: every square is turned with its ring (within 3°)', worst < 3, `worst ${num(worst, 2)}°, ${R.tiles.length} tiles`);
  const gR = tileGaps(R.tiles, 3 * P);
  check('rings: no two tiles closer than the grout', gR.min >= g - 1e-7, `${num(gR.min, 4)} mm`);
  for (const shape of ['square', 'circle']) {
    const Rc = tilesFromCourses({ ...base, shape, courses: rings(0, 5), fillPools: true });
    check(`${shape}: rings with pools filled still keep the grout`, tileGaps(Rc.tiles, 3 * P).min >= g - 1e-7, `${Rc.tiles.length} tiles, ${JSON.stringify(Rc.counts)}`);
  }

  // a smaller least gap: tight curves keep more squares, and the gap never goes below it
  const tight = tilesFromCourses({ ...base, shape: 'square', courses: rings(1, 4), fillPools: false, minGap: g / 2 });
  check('least gap of half the grout: more squares stay on tight rings, none closer than that', tight.counts.onCourse > R.counts.onCourse &&
    tileGaps(tight.tiles, 3 * P).min >= g / 2 - 1e-7, `${tight.counts.onCourse} placed against ${R.counts.onCourse} at the full grout`);

  // crossing courses: the first keeps every tile
  const first = { pts: [0, 75, W, 75], priority: 0 };
  const second = { pts: [0, 40, W, 110], priority: 1 };
  const alone = tilesFromCourses({ ...base, shape: 'square', courses: [first], fillPools: false }).tiles.length;
  const X = tilesFromCourses({ ...base, shape: 'square', courses: [second, first], fillPools: false });
  const kept = X.tiles.filter((t) => t.row === 1).length;
  check('crossing courses: the higher-priority one keeps every tile', kept === alone && X.counts.dropped > 0,
    `${kept} of ${alone}; about ${X.counts.dropped} tile-lengths of the other left open, ${X.counts.nudged} moved along`);
  check('crossing courses: still no two tiles closer than the grout', tileGaps(X.tiles, 3 * P).min >= g - 1e-7);

  // pools
  const left = rows().map((c) => ({ pts: [0, c.pts[1], W / 2, c.pts[1]] }));
  const noFill = tilesFromCourses({ ...base, shape: 'square', courses: left, fillPools: false });
  const fill = tilesFromCourses({ ...base, shape: 'square', courses: left, fillPools: true, dirAt: () => 0.3 });
  const right = fill.tiles.filter((t) => t.cx > W / 2 + P);
  check('pools: courses on the left half only, and the right half is filled', noFill.tiles.every((t) => t.cx < W / 2 + P / 2) && right.length > 40,
    `${right.length} tiles added on the right (${fill.counts.pooled} in all)`);
  check('pools: added tiles are turned to dirAt', right.every((t) => diff90(squareAngle(t), (0.3 * 180) / Math.PI) < 1e-6));
  check('pools: no two tiles closer than the grout', tileGaps(fill.tiles, 3 * P).min >= g - 1e-7);

  // halves in the gaps left
  const ringsWhole = tilesFromCourses({ ...base, shape: 'square', courses: rings(0, 5), fillPools: true, minGap: 1.5 });
  const ringsHalf = tilesFromCourses({ ...base, shape: 'square', courses: rings(0, 5), fillPools: true, minGap: 1.5, halves: true });
  const areaOf = (L) => L.tiles.reduce((u, t) => u + area(t.pts), 0);
  const hs = ringsHalf.tiles.filter((t) => t.cut);
  check('halves fill gaps whole tiles cannot: more tile area, none closer than the least gap', hs.length > 0 && areaOf(ringsHalf) > areaOf(ringsWhole) &&
    tileGaps(ringsHalf.tiles, 3 * P).min >= 1.5 - 1e-7, `${hs.length} halves; tile area ${num(areaOf(ringsWhole), 0)} → ${num(areaOf(ringsHalf), 0)} mm²`);
  const legs = s - (Math.SQRT2 / 2) * g;
  check('the halves are the cut shapes: (s − g)/2 × s rectangles and right triangles with legs s − 0.71·g', hs.every((t) =>
    t.cut === 'straight' ? Math.abs(area(t.pts) - (s * (s - g)) / 2) < 1e-6 : Math.abs(area(t.pts) - (legs * legs) / 2) < 1e-6));
  check('every whole tile from before is still there (halves only fill what is left)', ringsWhole.tiles.every((t, i) => ringsHalf.tiles[i].cx === t.cx && ringsHalf.tiles[i].cy === t.cy));
  // in line with the courses: halves on a ring sit on it, turned with it
  const inl = ringsHalf.tiles.filter((t) => t.cut && t.row >= 0);
  let offR = 0, offA = 0;
  for (const t of inl) {
    const r = (t.row + 0.5) * P;
    offR = Math.max(offR, Math.abs(Math.hypot(t.cx - W / 2, t.cy - H / 2) - r));
    const tangent = ((Math.atan2(t.cy - H / 2, t.cx - W / 2) * 180) / Math.PI + 90 + 360) % 90;
    offA = Math.max(offA, diff90(squareAngle(t), tangent));
  }
  check('in-line halves sit on their ring (centre within 1.5 mm of it) and turn with it (within 5°)', inl.length > 0 && offR < 1.5 && offA < 5,
    `${inl.length} in line of ${hs.length} halves; worst ${num(offR, 2)} mm off the ring, ${num(offA, 1)}° off its tangent`);
  // free halves: turned to the nearest course tile
  const course = ringsHalf.tiles.filter((t) => t.row >= 0);   // any piece on a course, in-line halves included
  let freeOff = 0;
  const free = ringsHalf.tiles.filter((t) => t.cut && t.row < 0);
  for (const t of free) {
    let best = null, bd = Infinity;
    for (const u of course) { const d = Math.hypot(u.cx - t.cx, u.cy - t.cy); if (d < bd) { bd = d; best = u; } }
    if (best && bd < 3 * P) freeOff = Math.max(freeOff, diff90(squareAngle(t), squareAngle(best)));
  }
  check('free halves are turned to the nearest course tile (within 0.5°, mod 90)', freeOff < 0.5, `${free.length} free halves, worst ${num(freeOff, 2)}°`);
  const noDiag = tilesFromCourses({ ...base, shape: 'square', courses: rings(0, 5), fillPools: true, minGap: 1.5, halves: true, diagHalves: false });
  check('diagonal halves switched off: none placed, and straight ones still fill', noDiag.tiles.every((t) => t.cut !== 'diag') && noDiag.tiles.some((t) => t.cut === 'straight'),
    `${noDiag.tiles.filter((t) => t.cut).length} straight halves`);
  check('halves: no gap below the least gap, with diagonals off too', tileGaps(noDiag.tiles, 3 * P).min >= 1.5 - 1e-7);
  const ringsC = tilesFromCourses({ ...base, shape: 'circle', courses: rings(0, 5), halves: true });
  check('circles do not take halves', ringsC.tiles.every((t) => !t.cut));

  // cells
  const sumA = R.tiles.reduce((a, t) => a + area(t.cell), 0);
  check('cells tile the piece (areas sum to W × H)', Math.abs(sumA - W * H) < 1e-6 * W * H, `${num(sumA, 3)} of ${W * H}`);
  check('every cell holds its tile\'s centre', R.tiles.every((t) => inside(t.cell, t.cx, t.cy)));
  let least = 1;
  for (const t of R.tiles) {
    let n = 0, inn = 0;
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 10; j++) {
        const x = t.pts[0] + ((i + 0.5) / 10) * (t.pts[2] - t.pts[0]) + ((j + 0.5) / 10) * (t.pts[6] - t.pts[0]);
        const y = t.pts[1] + ((i + 0.5) / 10) * (t.pts[3] - t.pts[1]) + ((j + 0.5) / 10) * (t.pts[7] - t.pts[1]);
        n++; if (inside(t.cell, x, y)) inn++;
      }
    }
    least = Math.min(least, inn / n);
  }
  check('every cell holds at least 90% of its tile (a corner may reach past a bisector)', least >= 0.9, `least ${num(100 * least, 1)}%`);
  check('neighbours are mutual', R.nbrs.every((ns, i) => ns.every((j) => R.nbrs[j].includes(i))));

  // sections by position
  const S = tilesFromCourses({ ...base, shape: 'square', courses: rings(0, 5), sectionMm: 60 });
  const { w, h } = S.sections.largest();
  check('sections by position: every tile in one, each within the 60 mm sheet', S.tiles.every((t) => t.sec >= 0 && t.sec < S.sections.sections.length) && w <= 60 && h <= 60 && S.sections.sections.length > 1,
    `${S.sections.sections.length} sections, largest ${num(w, 1)} × ${num(h, 1)} mm`);

  // through the pipeline, as a method object
  const ringsMethod = { id: 'test-rings', params: [], layout: (ctx) => tilesFromCourses({ shape: ctx.shape, size: ctx.sizes[0], grout: ctx.s.grout, W: ctx.W, H: ctx.H, edge: ctx.s.edge, sectionMm: ctx.s.sectionMm, courses: rings(0, 5) }) };
  const flat = flatRGBA(200, 150, [0xc0, 0x30, 0x20]);
  const sets = { ...plain, tiles: tileSet(['#111111', '#eeeeee', '#c03020'], 10), sectionMm: 80 };
  const a = runPipeline(flat, sets, ringsMethod, { dither: 0.5 });
  const b = runPipeline(flat, sets, ringsMethod, { dither: 0.5 });
  check('pipeline: a flat red image on ring courses is all red', a.tiles.every((t) => t.t === 2) && a.stats.maxDE < 0.05, `${a.tiles.length} tiles`);
  check('pipeline: deterministic, and the courses come through as debug', JSON.stringify(a) === JSON.stringify(b) && a.debug && a.debug.courses.length === 6);
  check('pipeline: sections cover every tile', a.sections.reduce((u, sec) => u + sec.tiles.length, 0) === a.tiles.length && a.sections.length > 1);
  check('makeTile: a square of side 10 has area 100, a circle diameter 10', Math.abs(area(makeTile('square', 0, 0, 10, 0.7).pts) - 100) < 1e-9 && makeTile('circle', 0, 0, 10).r === 5);
}
