// Cut tiles: square tiles split into halves where that sharpens the picture.
//
// A HALF IS ITS HALF-CELL INSET BY GROUT/2, the same rule as a whole tile (its
// cell inset by grout/2), so the cut line is a full grout joint and every grout
// rule the lattice keeps still holds: the pieces' cells still tile the plane. A
// diagonal half's legs are s − 0.71·g and a straight half is s × (s − g)/2: a
// little smaller than a tile snapped in two, so each is nipped to size.
//
// NOT FOR ONE COLOR. A split counts only if its halves' nearest colors differ: a
// cut adds a grout line, and over light grout that alone can make a pale area
// match better, so without this the rule cut tiles into two halves of the same
// color (seen on the rhino). And if dithering later gives both halves one color
// anyway, the pipeline puts the whole tile back (pieces carry `parent` and
// `whole` for that).
//
// THE DECISION, per square tile: the whole tile against its four splits
// (diagonal /, diagonal \, vertical, horizontal). Each part is matched to the
// nearest color it could take, as seen with its own share of grout (the same
// look as core/assign.js), and an option's error is the area-weighted mean ΔE²
// of its parts. A tile is split, the best way, when that lowers its RMS error
// by more than `cost` (ΔE). The split only decides the GEOMETRY: the parts then
// enter the layout as tiles of their own, and the pipeline matches their colors
// like any others (dithering and stock limits included).

import { rgbToOKLab, mixLinear, hexToLinear } from './color.js';
import { area, inset, orient, bbox, centroid, polyDistance } from './geom.js';

export const CUTS = ['diag', 'straight'];

/**
 * @param {object} lay   a lattice layout (methods/index.js): its square tiles may be split
 * @param {object} ctx   the method's ctx: {s, sampler}
 * @param {{cost:number, weightAt?:(x, y) => number}} o  ΔE a cut must earn, divided
 *   by the priority weight where the tile is
 * @returns the layout with split tiles replaced by their halves, and `cutCount`
 */
export function splitTiles(lay, ctx, o) {
  const { s, sampler } = ctx;
  const g = s.grout;
  const grout = hexToLinear(s.groutColor || '#808080');
  const aware = s.groutAware !== false;
  const bySize = new Map();
  for (const t of s.tiles || []) {
    if (!t.use) continue;
    const key = Math.round(t.size * 1000);
    if (!bySize.has(key)) bySize.set(key, []);
    bySize.get(key).push(hexToLinear(t.hex));
  }
  /** The least ΔE² (× 100²) any color of this size can give a part, and which color. */
  const bestErr = (size, target, gf) => {
    const L = rgbToOKLab(...target);
    let best = Infinity, which = -1;
    (bySize.get(Math.round(size * 1000)) || []).forEach((c, k) => {
      const m = rgbToOKLab(...mixLinear(c, grout, aware ? gf : 0));
      const e = 1e4 * ((m[0] - L[0]) ** 2 + (m[1] - L[1]) ** 2 + (m[2] - L[2]) ** 2);
      if (e < best) { best = e; which = k; }
    });
    return [best, which];
  };
  /** A part of a cell: its cell polygon, its tile, its target and its error. */
  const part = (cellPoly, size) => {
    const cell = orient(cellPoly);
    const pts = inset(cell, g / 2);
    const cA = area(cell), tA = area(pts);
    const target = sampler.mean(cell);
    const [err, color] = bestErr(size, target, Math.max(0, 1 - tA / cA));
    return { cell, pts, cA, err, color };
  };

  const out = [];
  let cutCount = 0;
  for (const t of lay.tiles) {
    if (t.kind !== 'poly' || t.pts.length !== 8 || !isAxisSquare(t.pts)) { out.push(t); continue; }
    const b = bbox(t.cell);
    const { x0, y0, x1, y1 } = b, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    const whole = part(t.cell, t.size);
    const options = [
      ['diag', [[x0, y0, x1, y0, x0, y1], [x1, y0, x1, y1, x0, y1]]],
      ['diag', [[x0, y0, x1, y0, x1, y1], [x0, y0, x1, y1, x0, y1]]],
      ['straight', [[x0, y0, xm, y0, xm, y1, x0, y1], [xm, y0, x1, y0, x1, y1, xm, y1]]],
      ['straight', [[x0, y0, x1, y0, x1, ym, x0, ym], [x0, ym, x1, ym, x1, y1, x0, y1]]],
    ];
    let best = null, bestRms = Math.sqrt(whole.err);
    for (const [cut, polys] of options) {
      const parts = polys.map((p) => part(p, t.size));
      if (parts[0].color === parts[1].color) continue;
      const tot = parts.reduce((u, p) => u + p.cA, 0);
      const rms = Math.sqrt(parts.reduce((u, p) => u + (p.err * p.cA) / tot, 0));
      if (rms < bestRms - 1e-9) { bestRms = rms; best = { cut, parts }; }
    }
    // a cut is cheaper where the subject's priority is higher
    const cost = o.cost / (o.weightAt ? o.weightAt(t.cx, t.cy) : 1);
    if (!best || Math.sqrt(whole.err) - bestRms <= cost) { out.push(t); continue; }
    const parent = cutCount++;
    for (const p of best.parts) {
      const [cx, cy] = centroid(p.pts);
      out.push({ ...t, kind: 'poly', pts: p.pts, cell: p.cell, cx, cy, cut: best.cut, parent, whole: { pts: t.pts, cell: t.cell } });
    }
  }
  return { ...lay, tiles: out, nbrs: cellNeighbours(out), order: serpentine(out), cutCount };
}

/** Rows top to bottom, alternating direction: the dither's visiting order (as methods/lattice.js's). */
function serpentine(tiles) {
  return [...tiles.keys()].sort((a, b) => {
    const ra = tiles[a].row, rb = tiles[b].row;
    if (ra !== rb) return ra - rb;
    return ra % 2 ? tiles[b].cx - tiles[a].cx : tiles[a].cx - tiles[b].cx;
  });
}

/** An axis-aligned square (a lattice's or Mixed sizes' tile, not a turned one). */
function isAxisSquare(P) {
  const b = bbox(P);
  return Math.abs(area(P) - (b.x1 - b.x0) * (b.y1 - b.y0)) < 1e-6 * (b.x1 - b.x0) ** 2 && Math.abs((b.x1 - b.x0) - (b.y1 - b.y0)) < 1e-6 * (b.x1 - b.x0);
}

/**
 * Neighbours by cell contact: pieces whose cells touch, found through a spatial
 * hash, and close enough that the contact is an edge rather than a corner of
 * whole cells (centres within 1.2 of the largest cell's width).
 */
export function cellNeighbours(tiles) {
  let wmax = 0;
  for (const t of tiles) { const b = bbox(t.cell); wmax = Math.max(wmax, b.x1 - b.x0, b.y1 - b.y0); }
  const R = 1.2 * wmax;
  const grid = new Map(), key = (i, j) => `${i},${j}`;
  tiles.forEach((t, n) => {
    const kk = key(Math.floor(t.cx / R), Math.floor(t.cy / R));
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(n);
  });
  return tiles.map((t, n) => {
    const out = [];
    const i0 = Math.floor(t.cx / R), j0 = Math.floor(t.cy / R);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (const m of grid.get(key(i, j)) || []) {
          if (m === n) continue;
          const u = tiles[m];
          if (Math.hypot(u.cx - t.cx, u.cy - t.cy) > R) continue;
          if (polyDistance(t.cell, u.cell) < 1e-6) out.push(m);
        }
      }
    }
    return out.sort((a, b) => a - b);
  });
}
