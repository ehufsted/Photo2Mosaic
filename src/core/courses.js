// From courses to tiles: the half that Andamento and Flow lines share.
//
// A COURSE is a polyline in mm the tiles should run along: {pts: [x0, y0, ...],
// closed, priority}. A method decides where the courses run (level lines of a
// distance field, streamlines of a direction field); everything after that is
// here, the same for both:
//
// 0. CLIPPING. Each course is first cut to where a tile's centre can go: the
//    piece less the edge gap, less half a tile. Otherwise the tiles at the ends
//    of a course that runs to the border cross the edge gap and creep inward,
//    shifting every tile after them along the course. A closed course that leaves that box becomes open pieces.
//
// 1. TILES ALONG EACH COURSE, walked: each a pitch P = size + grout on from the
//    last, and if that one would collide, crept forward a sixteenth of a pitch at
//    a time until it clears. Fixed slots a pitch apart failed on curves: on a
//    44 mm ring, 10 mm squares a pitch apart along the ring bring their inner
//    corners 0.6 mm together, so most collided with their own neighbour (13 of
//    about 23 placed on the disc test's first course). Walking packs a course as
//    tight as its curve allows, and the same creep carries a tile past where
//    another course crosses. Open courses start centred. A square is turned to the course's direction there, measured as the
//    chord from half a pitch behind to half a pitch ahead, which smooths over a
//    traced line's pixel steps. A circle has no direction.
//
// 2. COLLISIONS. Courses are walked in priority order, so a higher one keeps
//    every tile and a lower one creeps past it. Untrimmed tiles cannot be
//    squeezed, so where courses converge a lower course leaves a gap, and a pool
//    of grout is left, as when laying by hand.
//
//    TIGHT CURVES COST SQUARES. On a course of radius r a square's outer corners
//    stand about s²/8r proud of its face, so two courses exactly a pitch apart
//    come closer than the grout wherever a corner meets the next course's face
//    (1.46 mm instead of 2 at r = 18 mm, s = 10). Sliding cannot help a radial
//    squeeze. Measured on rings of radius 1.8-6.6 tile widths (room for about
//    107 at a pitch each): 54 squares placed at the full grout, 87 at 90% of
//    it, 97 at 75%, 100 at 50%; circles 100 at the full grout, 107 at 90%. `minGap` (default: the grout) is the
//    least gap allowed, for a method that trades exact grout for coverage.
//
//    The gap test is exact (convex polygons or circles, core/geom.js) behind two
//    bounds that settle most pairs at once. Any shape here holds a disc of
//    diameter `size` (its inscribed disc), so two tiles at least g apart have
//    centres at least size + g apart: closer is a collision. And none reaches
//    further than its circumradius, so centres further apart than
//    2·circumradius + g are clear.
//
// 3. POOLS. Where the space left can hold another tile, one is added, turned to
//    the method's direction there (`dirAt`). Then, if asked, halves: first IN
//    LINE, walking each course again for stretches a straight half fits (long
//    side across the course, a short tile in the row), then FREE in what is
//    left, turned to the nearest course tile rather than the field (which can
//    differ near a convergence, and with compact courses), straight halves
//    before diagonal ones. Candidates come from a distance
//    transform of the free space on a raster (pixels within a grout of a tile, or
//    outside the edge gap, are taken), most room first, and each is placed only
//    if it passes the same exact test.
//
// 4. CELLS AND NEIGHBOURS. A tile's cell is its centre's Voronoi cell, clipped to
//    the piece: what the image is averaged over and what the grout fraction is
//    measured on. Cells tile the piece, so every bit of grout, pools included,
//    counts against some tile. A cell holds its tile's centre and almost all of
//    the tile, but not always every corner: a square turned 45° to its
//    neighbour can reach past their bisector (the harness measures how much).
//    Neighbours are tiles whose cells share an edge.
//
// Tiles come out in the order they were accepted (courses by priority, along
// each course, then pools), which is the order the dither visits them: error
// flows along the course. No randomness anywhere.

import { regular, orient, polyDistance, inside, rect, pointSeg } from './geom.js';
import { edt } from './edt.js';
import { SeedHash, voronoiCells } from './voronoi.js';
import { sectionsByPosition } from './sections.js';

const CREEP = 1 / 16;   // of a pitch: how far a blocked tile moves on along its course per try
const EPS = 1e-9;

/**
 * A tile: a square of side s turned to angle a, or a circle of diameter s. Each
 * carries its inscribed and circumscribed radii (inR, outR), which bound the gap
 * test quickly.
 */
export function makeTile(shape, cx, cy, s, a = 0) {
  if (shape === 'circle') return { kind: 'circle', cx, cy, r: s / 2, inR: s / 2, outR: s / 2 };
  return { kind: 'poly', pts: orient(regular(cx, cy, s / Math.SQRT2, 4, a + Math.PI / 4)), cx, cy, inR: s / 2, outR: s / Math.SQRT2 };
}

/**
 * A half tile (core/cuts.js's shapes), centred on (cx, cy) by its centroid and
 * turned to angle a: 'straight', (s − g)/2 × s with its long side along a, or
 * 'diag', a right isosceles triangle with legs s − 0.71·g, its right angle
 * toward a + 225° (turn a by quarter turns for the other three).
 */
export function makeHalf(cut, cx, cy, s, g, a = 0) {
  const c = Math.cos(a), sn = Math.sin(a);
  const at = (u, v) => [cx + u * c - v * sn, cy + u * sn + v * c];
  let local, inR, outR;
  if (cut === 'straight') {
    const L = s / 2, Wd = (s - g) / 4;
    local = [[-L, -Wd], [L, -Wd], [L, Wd], [-L, Wd]];
    inR = Wd; outR = Math.hypot(L, Wd);
  } else {
    const leg = s - (Math.SQRT2 / 2) * g;
    local = [[-leg / 3, -leg / 3], [(2 * leg) / 3, -leg / 3], [-leg / 3, (2 * leg) / 3]];
    inR = (leg * (2 - Math.SQRT2)) / 2; outR = (Math.SQRT2 * 2 * leg) / 3;
  }
  const pts = [];
  for (const [u, v] of local) pts.push(...at(u, v));
  return { kind: 'poly', pts: orient(pts), cx, cy, inR, outR, cut };
}

/** Exact gap between two tiles (0 when they overlap). */
export function tileGap(a, b) {
  if (a.kind === 'circle' && b.kind === 'circle') return Math.max(0, Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.r - b.r);
  return polyDistance(polyOf(a), polyOf(b));
}

/** A circle as a 32-gon, only for the rare circle–square pair (never in one plan). */
const polyOf = (t) => (t.kind === 'circle' ? regular(t.cx, t.cy, t.r, 32, 0) : t.pts);

/** A polyline with arc-length lookup: point and direction at any arc position. */
function arc(pts, closed) {
  const xs = [], ys = [];
  for (let i = 0; i < pts.length; i += 2) { xs.push(pts[i]); ys.push(pts[i + 1]); }
  if (closed) { xs.push(xs[0]); ys.push(ys[0]); }
  const cum = [0];
  for (let i = 1; i < xs.length; i++) cum.push(cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  const L = cum[cum.length - 1];
  const at = (s) => {
    if (closed) s = ((s % L) + L) % L; else s = Math.max(0, Math.min(L, s));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const seg = cum[hi] - cum[lo], t = seg > 0 ? (s - cum[lo]) / seg : 0;
    return [xs[lo] + t * (xs[hi] - xs[lo]), ys[lo] + t * (ys[hi] - ys[lo])];
  };
  return { L, at };
}

/**
 * @param {object} o
 * @param {Array<{pts:number[], closed?:boolean, priority?:number}>} o.courses
 * @param {'square'|'circle'} o.shape
 * @param {number} o.size, o.grout, o.W, o.H, o.edge   mm
 * @param {number} [o.sectionMm]
 * @param {number} [o.minGap=grout]  the least gap allowed between tiles, mm
 * @param {boolean} [o.fillPools=true]
 * @param {object[]} [o.existing]  tiles already laid (a composite), taken as they are
 * @param {boolean} [o.halves=false]  then fill what is left with cut halves (squares):
 *   in line with the courses first, then free, turned to the nearest course
 * @param {boolean} [o.diagHalves=true]  free halves may be diagonal (tried last)
 * @param {(x:number, y:number) => number} [o.dirAt]  a pool tile's angle, radians
 * @returns the layout methods/index.js describes, plus `counts` and `debug`
 */
export function tilesFromCourses(o) {
  const { shape, size: s, grout: g, W, H, edge } = o;
  const P = s + g;
  const gMin = o.minGap ?? g;                                   // the least gap allowed
  const inR = s / 2;                                             // inscribed radius
  const outR = shape === 'circle' ? s / 2 : s / Math.SQRT2;      // circumradius
  const accepted = [];
  const courseOf = [];
  const grid = new Map();
  const key = (i, j) => `${i},${j}`;
  let maxOut = outR;   // the largest circumscribed radius laid (a composite may hold large tiles)
  const add = (t, course) => {
    if ((t.outR ?? 0) > maxOut) maxOut = t.outR;
    const k = key(Math.floor(t.cx / P), Math.floor(t.cy / P));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(accepted.length);
    accepted.push(t);
    courseOf.push(course);
  };
  const inPiece = (t) => {
    const r = t.kind === 'circle' ? t.r : 0;
    if (t.kind === 'circle') return t.cx - r >= edge - EPS && t.cy - r >= edge - EPS && t.cx + r <= W - edge + EPS && t.cy + r <= H - edge + EPS;
    for (let i = 0; i < t.pts.length; i += 2) {
      const x = t.pts[i], y = t.pts[i + 1];
      if (x < edge - EPS || y < edge - EPS || x > W - edge + EPS || y > H - edge + EPS) return false;
    }
    return true;
  };
  const clear = (t) => {
    if (!inPiece(t)) return false;
    const i0 = Math.floor(t.cx / P), j0 = Math.floor(t.cy / P), reach = Math.ceil(((t.outR ?? outR) + maxOut + g) / P);
    for (let i = i0 - reach; i <= i0 + reach; i++) {
      for (let j = j0 - reach; j <= j0 + reach; j++) {
        for (const n of grid.get(key(i, j)) || []) {
          const u = accepted[n];
          const d = Math.hypot(u.cx - t.cx, u.cy - t.cy);
          // each holds its inscribed disc, and reaches no further than its circumscribed one
          if (d < t.inR + u.inR + gMin - EPS) return false;
          if (d >= t.outR + u.outR + gMin) continue;
          if (tileGap(t, u) < gMin - 1e-7) return false;
        }
      }
    }
    return true;
  };

  // 0: tiles laid already (a composite of two layouts, src/composite.js): taken
  // as they are, with their own size, row and cut, before any course
  for (const t of o.existing || []) {
    const r = radii(t);
    add({ ...t, inR: t.inR ?? r.inR, outR: t.outR ?? r.outR }, t.row ?? 0);
  }

  // 1-2: along the courses, by priority (stable on the given order)
  const box = [edge + inR, edge + inR, W - edge - inR, H - edge - inR];
  const pieces = [];
  o.courses.forEach((c, ci) => {
    for (const p of clipCourse(c.pts || [], !!c.closed, box)) pieces.push({ ...p, priority: c.priority ?? 0, ci });
  });
  const order = pieces.map((c, i) => i).sort((a, b) => pieces[a].priority - pieces[b].priority || a - b);
  let onCourse = 0, nudged = 0, skipped = 0;   // skipped: pitches crept past, in all
  const walked = [];                            // each course's arc, for the in-line halves
  for (const pi of order) {
    const c = pieces[pi], ci = c.ci;
    if (!c.pts || c.pts.length < 4) continue;
    const A = arc(c.pts, !!c.closed);
    if (!(A.L > 0)) continue;
    // open courses start centred (the leftover split between the two ends)
    const start = c.closed ? 0 : (A.L - Math.floor(A.L / P) * P) / 2;
    const end = c.closed ? A.L - EPS : A.L + EPS;
    const tileAt = (pos) => {
      const [x, y] = A.at(pos);
      if (shape === 'circle') return makeTile(shape, x, y, s);
      const [ax, ay] = A.at(pos - P / 2), [bx, by] = A.at(pos + P / 2);
      return makeTile(shape, x, y, s, Math.atan2(by - ay, bx - ax));
    };
    walked.push({ A, ci, end });
    // walk: a pitch on from the last tile, creeping forward until clear
    let pos = start, crept = 0;
    while (pos <= end) {
      const t = tileAt(pos);
      if (clear(t)) {
        add(t, ci); onCourse++;
        if (crept) nudged++;
        skipped += crept;
        crept = 0;
        pos += P;
      } else {
        pos += CREEP * P;
        crept += CREEP;
      }
    }
    skipped += crept;
  }

  // 3: pools with whole tiles; then (squares, if asked) halves: first in line with
  // the courses, then free in what is left
  let pooled = 0, halves = 0, inline = 0;
  // (gap filling needs only a direction, so it runs even when no course had room:
  // Andamento on stripes a few mm apart traces no course at all, and laid nothing)
  if (o.fillPools !== false) pooled = fillPools(false);
  if (o.halves && shape === 'square') {
    inline = inlineHalves();
    halves = fillPools(true);
  }

  /**
   * IN-LINE HALVES: walk each course again, in priority order, and wherever a
   * straight half fits on the course line (long side across the course, so it
   * fills the row's band like a whole tile, only shorter along it), put one
   * there: a short tile in the row, where a tiler would cut the last tile of a
   * row to fit, rather than a piece floating in a pool.
   */
  function inlineHalves() {
    let n = 0;
    const along = (s - g) / 2 + gMin;            // a placed half and its joint, along the course
    for (const { A, ci, end } of walked) {
      let pos = 0;
      while (pos <= end) {
        const [x, y] = A.at(pos);
        const [ax, ay] = A.at(pos - P / 2), [bx, by] = A.at(pos + P / 2);
        const t = makeHalf('straight', x, y, s, g, Math.atan2(by - ay, bx - ax) + Math.PI / 2);
        if (clear(t)) { add(t, ci); n++; pos += along; } else pos += CREEP * P;
      }
    }
    return n;
  }

  /** The angle of the nearest tile laid on a course (within 3 pitches), or null. */
  function courseAngleNear(x, y) {
    const i0 = Math.floor(x / P), j0 = Math.floor(y / P);
    let best = null, bd = 3 * P;
    for (let i = i0 - 3; i <= i0 + 3; i++) {
      for (let j = j0 - 3; j <= j0 + 3; j++) {
        for (const n of grid.get(key(i, j)) || []) {
          if (courseOf[n] < 0) continue;
          const u = accepted[n], d = Math.hypot(u.cx - x, u.cy - y);
          if (d < bd && u.kind === 'poly') { bd = d; best = Math.atan2(u.pts[3] - u.pts[1], u.pts[2] - u.pts[0]); }
        }
      }
    }
    return best;
  }

  /** Fill the free space: whole tiles, or (halves) cut halves where no whole fits. */
  function fillPools(withHalves) {
    const k = 8 / P;                                   // px per mm: a pitch is 8 px
    const w = Math.max(1, Math.ceil(W * k)), h = Math.max(1, Math.ceil(H * k));
    const taken = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mx = (x + 0.5) / k, my = (y + 0.5) / k;
        if (mx < edge || my < edge || mx > W - edge || my > H - edge) taken[y * w + x] = 1;
      }
    }
    const mark = (t) => {
      const R = outR + gMin;
      for (let y = Math.max(0, Math.floor((t.cy - R) * k)); y <= Math.min(h - 1, Math.ceil((t.cy + R) * k)); y++) {
        for (let x = Math.max(0, Math.floor((t.cx - R) * k)); x <= Math.min(w - 1, Math.ceil((t.cx + R) * k)); x++) {
          const mx = (x + 0.5) / k, my = (y + 0.5) / k;
          const d = t.kind === 'circle' ? Math.hypot(mx - t.cx, my - t.cy) - t.r : pointToPoly(t.pts, mx, my);
          if (d < gMin) taken[y * w + x] = 1;
        }
      }
    };
    for (const t of accepted) mark(t);
    const free = edt(taken, w, h);
    // candidates on a quarter-pitch grid, with room for at least the inscribed disc
    const cands = [];
    // halves need less room: the smallest inscribed radius of the two shapes
    const need = withHalves ? Math.min((s - g) / 4, ((s - (Math.SQRT2 / 2) * g) * (2 - Math.SQRT2)) / 2) : inR;
    const stepPx = Math.max(1, Math.round(k * P / (withHalves ? 8 : 4)));
    for (let y = 0; y < h; y += stepPx) {
      for (let x = 0; x < w; x += stepPx) {
        const room = free[y * w + x] / k;
        if (room >= need) cands.push([room, y * w + x]);
      }
    }
    cands.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    let added = 0;
    for (const [, i] of cands) {
      const cx = ((i % w) + 0.5) / k, cy = (Math.floor(i / w) + 0.5) / k;
      // free halves take the angle of the nearest course tile, so they line up
      // with the row beside them; straight halves first, diagonals last (if allowed)
      const near = withHalves || o.existing ? courseAngleNear(cx, cy) : null;
      const a = near ?? (o.dirAt ? o.dirAt(cx, cy) : 0);
      const tries = withHalves
        ? [makeHalf('straight', cx, cy, s, g, a), makeHalf('straight', cx, cy, s, g, a + Math.PI / 2),
          ...(o.diagHalves === false ? [] : [0, 1, 2, 3].map((q) => makeHalf('diag', cx, cy, s, g, a + (q * Math.PI) / 2)))]
        : [makeTile(shape, cx, cy, s, a)];
      for (const t of tries) if (clear(t)) { add(t, -1); added++; break; }
    }
    return added;
  }

  // 4: cells and neighbours
  const N = accepted.length;
  const xs = accepted.map((t) => t.cx), ys = accepted.map((t) => t.cy);
  const hash = new SeedHash(xs, ys, 0, 0, W, H, P);
  const vc = N ? voronoiCells(xs, ys, [0, 0, W, H], hash) : [];
  const cells = vc.map((c, i) => (c ? flat(c) : rect(xs[i] - P / 2, ys[i] - P / 2, xs[i] + P / 2, ys[i] + P / 2)));
  const nbrs = vc.map((c) => (c ? [...new Set(c.lab.filter((l) => l >= 0))].sort((a, b) => a - b) : []));

  const tiles = accepted.map((t, i) => ({
    ...t, cell: cells[i], size: t.size ?? s, sizeIdx: t.sizeIdx ?? 0, row: courseOf[i], base: [i],
  }));
  const sections = sectionsByPosition(tiles, o.sectionMm);
  tiles.forEach((t, i) => { t.sec = sections.secOf[i]; });

  let mx = Infinity, my = Infinity;
  for (const t of tiles) {
    const r = t.kind === 'circle' ? [t.cx - t.r, t.cx + t.r, t.cy - t.r, t.cy + t.r] : boxOf(t.pts);
    mx = Math.min(mx, r[0], W - r[1]); my = Math.min(my, r[2], H - r[3]);
  }
  return {
    tiles, nbrs, order: [...tiles.keys()], sections,
    margins: { x: isFinite(mx) ? mx : 0, y: isFinite(my) ? my : 0 },
    counts: { onCourse, nudged, dropped: Math.round(skipped), pooled, halves: inline + halves, inline, freeHalves: halves },
    notes: [`${onCourse} tiles on courses (${nudged} moved along), about ${Math.round(skipped)} tile-lengths left open where courses converge or curve, ${pooled} added in gaps` +
      (inline + halves ? `, ${inline + halves} half tiles (${inline} in line with courses, ${halves} in the gaps left)` : '')],
    debug: { courses: o.courses.map((c) => ({ pts: c.pts, closed: !!c.closed })) },
  };
}

/**
 * A polyline cut to an axis-aligned box (Liang-Barsky per segment): the pieces
 * inside, each {pts, closed}. A closed line wholly inside stays closed.
 */
export function clipCourse(pts, closed, [bx0, by0, bx1, by1]) {
  const n = pts.length / 2;
  if (n < 2) return [];
  const ins = (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1;
  let all = true;
  for (let i = 0; i < n; i++) if (!ins(pts[2 * i], pts[2 * i + 1])) { all = false; break; }
  if (all) return [{ pts, closed }];
  const P = closed ? pts.concat([pts[0], pts[1]]) : pts;
  const m = P.length / 2;
  const out = [];
  let cur = null;
  for (let i = 0; i + 1 < m; i++) {
    const x0 = P[2 * i], y0 = P[2 * i + 1], x1 = P[2 * i + 2], y1 = P[2 * i + 3];
    const dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, x0 - bx0], [dx, bx1 - x0], [-dy, y0 - by0], [dy, by1 - y0]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { if (cur) { out.push(cur); cur = null; } continue; }
    const ax = x0 + t0 * dx, ay = y0 + t0 * dy, bx = x0 + t1 * dx, by = y0 + t1 * dy;
    if (!cur || t0 > 0) { if (cur) out.push(cur); cur = [ax, ay]; }
    cur.push(bx, by);
    if (t1 < 1) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  // on a closed line, the piece through the start joins the piece before it
  if (closed && out.length > 1) {
    const f = out[0], l = out[out.length - 1];
    if (f[0] === l[l.length - 2] && f[1] === l[l.length - 1] && ins(pts[0], pts[1])) {
      out[0] = l.slice(0, -2).concat(f);
      out.pop();
    }
  }
  return out.filter((p) => p.length >= 4).map((p) => ({ pts: p, closed: false }));
}

function flat(c) {
  const P = [];
  for (let i = 0; i < c.xs.length; i++) P.push(c.xs[i], c.ys[i]);
  return P;
}

function boxOf(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  return [x0, x1, y0, y1];
}

/** A tile's inscribed and circumscribed radii about its centre, for the quick gap bounds. */
function radii(t) {
  if (t.kind === 'circle') return { inR: t.r, outR: t.r };
  let inR = Infinity, outR = 0;
  const n = t.pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    outR = Math.max(outR, Math.hypot(t.pts[2 * i] - t.cx, t.pts[2 * i + 1] - t.cy));
    inR = Math.min(inR, pointSeg(t.cx, t.cy, t.pts[2 * i], t.pts[2 * i + 1], t.pts[2 * j], t.pts[2 * j + 1]));
  }
  return { inR: inside(t.pts, t.cx, t.cy) ? inR : 0, outR };
}

/** Distance from a point to a convex polygon (0 inside). */
function pointToPoly(P, x, y) {
  if (inside(P, x, y)) return 0;
  let d = Infinity;
  const n = P.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    d = Math.min(d, pointSeg(x, y, P[2 * i], P[2 * i + 1], P[2 * j], P[2 * j + 1]));
  }
  return d;
}
