// Regular lattices of untrimmed tiles, one shape and size.
//
// CELLS TILE THE PLANE; A TILE IS ITS CELL INSET BY GROUT/2. That one rule gives
// every shape its grout: two tiles whose cells share an edge are exactly one
// grout width apart along it, and no two tiles can be closer than that. Per shape:
//
//   square    cell side s + g. Aligned grid, or running bond (odd rows shifted by
//             half a pitch, the row ends left short rather than cut).
//   hexagon   s is the flat-to-flat width. Pointy-top cells, flat-to-flat s + g,
//             on the hex lattice: the six neighbour directions are the cell's
//             own six edge normals, so every neighbour is exactly g away.
//   circle    s is the diameter. The same hex lattice at pitch s + g; the cell
//             is the hexagon the circle is inscribed in, so neighbours touch the
//             grout at one point each, g wide (the gaps between three pennies
//             are grout too, and the cell's area counts them).
//   triangle  s is the side. Equilateral cells of side s + √3·g, alternating up
//             and down along each row; insetting a triangle by g/2 shortens its
//             side by √3·g.
//
// UNTRIMMED: a tile that would cross the piece's edge gap is left out, never cut.
// The kept tiles are then centred in the piece, so the margins come out even.
//
// Coordinates are mm from the piece's top-left corner, y down.

import { inset, regular, rect, translate, area, centroid } from './geom.js';
import { MAX_TILES } from './units.js';

const SQ3 = Math.sqrt(3);

export const SHAPES = ['square', 'hexagon', 'circle', 'triangle'];

/** What `size` measures for each shape, for labels. */
export const SIZE_MEANS = {
  square: 'side', hexagon: 'flat to flat', circle: 'diameter', triangle: 'side',
};

/** Area of one tile of this shape and size, mm². */
export function tileArea(shape, s) {
  if (shape === 'square') return s * s;
  if (shape === 'circle') return (Math.PI * s * s) / 4;
  if (shape === 'hexagon') return (SQ3 / 2) * s * s;
  return (SQ3 / 4) * s * s;   // triangle
}

/** Area of the cell a tile of this size sits in: the tile plus its share of grout. */
export function cellArea(shape, s, g) {
  if (shape === 'square') return (s + g) ** 2;
  if (shape === 'circle' || shape === 'hexagon') return (SQ3 / 2) * (s + g) ** 2;
  return (SQ3 / 4) * (s + SQ3 * g) ** 2;
}

/**
 * @param {string} shape
 * @param {number} s      tile size, mm (see SIZE_MEANS)
 * @param {number} g      grout width, mm
 * @param {number} W, H   piece size, mm
 * @param {number} edge   least gap from any tile to the piece's edge, mm
 * @param {{bond?:boolean}} opts
 * @returns {{cells: Cell[], nbrs: number[][], pitchX, pitchY, shape, size, grout,
 *            key: Map<string, number>, margins: {x, y}}}
 *   Cell = {row, col, cx, cy, cell: polygon, tile: {kind:'poly', pts} | {kind:'circle', cx, cy, r},
 *           up?: boolean (triangles)}
 */
export function lattice(shape, s, g, W, H, edge, opts = {}) {
  if (!(s > 0)) throw new Error('tile size must be positive');
  if (!(g >= 0)) throw new Error('grout width cannot be negative');
  const Wi = W - 2 * edge, Hi = H - 2 * edge;
  if (!(Wi >= s && Hi >= s)) throw new Error('the piece is smaller than one tile and its edge gap');
  // a loose early guard (the area estimate runs a little high), so a typo'd
  // width never generates a hundred million tiles; the exact count is below
  const est = (Wi * Hi) / cellArea(shape, s, g);
  if (est > 1.5 * MAX_TILES) throw tooMany(Math.round(est), true);

  const raw = shape === 'square' ? squares(s, g, Wi, Hi, !!opts.bond, !!opts.borderHalves && !opts.bond)
    : shape === 'triangle' ? triangles(s, g, Wi, Hi)
    : hexes(shape, s, g, Wi, Hi);

  // keep the tiles that fit untrimmed, then centre them
  const eps = 1e-9;
  const kept = raw.cells.filter((c) => {
    const b = tileBox(c.tile);
    return b.x0 >= -eps && b.y0 >= -eps && b.x1 <= Wi + eps && b.y1 <= Hi + eps;
  });
  if (!kept.length) throw new Error('no whole tile fits inside the edge gap');
  if (kept.length > MAX_TILES) throw tooMany(kept.length, false);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of kept) {
    const b = tileBox(c.tile);
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  const dx = edge + (Wi - (x1 - x0)) / 2 - x0;
  const dy = edge + (Hi - (y1 - y0)) / 2 - y0;
  const cells = kept.map((c) => moveCell(c, dx, dy));
  const key = new Map(cells.map((c, i) => [`${c.row},${c.col}`, i]));
  return {
    cells, key, shape, size: s, grout: g,
    pitchX: raw.pitchX, pitchY: raw.pitchY,
    origin: [raw.ox + dx, raw.oy + dy],
    nbrs: neighbours(cells, raw.nbrDist),
    margins: { x: edge + (Wi - (x1 - x0)) / 2, y: edge + (Hi - (y1 - y0)) / 2 },
  };
}

/**
 * BORDER HALVES (aligned grid only): untrimmed tiles leave up to a pitch of the
 * width unused, split between the two sides. Where at least half a pitch is
 * left, a column of straight halves (cut tiles, core/cuts.js's shape: a
 * half-width cell inset by grout/2, so (s − g)/2 × s) goes along the right, and
 * likewise a row along the bottom; the whole field is centred as before, so the
 * margin is at most the edge gap plus a quarter pitch instead of a half. The
 * corner, which would need a quarter tile, stays empty.
 */
function squares(s, g, Wi, Hi, bond, borderHalves = false) {
  const p = s + g;
  const rows = Math.floor((Hi + g) / p);
  const cols = Math.floor((Wi + g) / p);
  const cells = [];
  const extraCol = borderHalves && Wi + g - cols * p >= p / 2 - 1e-9;
  const extraRow = borderHalves && Hi + g - rows * p >= p / 2 - 1e-9;
  const halfCell = (row, col, x0, y0, x1, y1) => {
    const cell = rect(x0, y0, x1, y1);
    return { row, col, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cell, cut: 'straight', tile: { kind: 'poly', pts: inset(cell, g / 2) } };
  };
  if (extraCol) for (let r = 0; r < rows; r++) cells.push(halfCell(r, cols, cols * p - g / 2, r * p - g / 2, cols * p - g / 2 + p / 2, r * p - g / 2 + p));
  if (extraRow) for (let c = 0; c < cols; c++) cells.push(halfCell(rows, c, c * p - g / 2, rows * p - g / 2, c * p - g / 2 + p, rows * p - g / 2 + p / 2));
  for (let r = 0; r < rows; r++) {
    const off = bond && r % 2 ? p / 2 : 0;
    for (let c = 0; c < cols; c++) {
      const x = off + c * p, y = r * p;
      cells.push({
        row: r, col: c, cx: x + s / 2, cy: y + s / 2,
        cell: rect(x - g / 2, y - g / 2, x + s + g / 2, y + s + g / 2),
        tile: { kind: 'poly', pts: rect(x, y, x + s, y + s) },
      });
    }
  }
  // the cell grid's origin (top-left of cell (0, 0)) and pitch, for sections
  return { cells, pitchX: p, pitchY: p, ox: -g / 2, oy: -g / 2, nbrDist: 1.2 * p };
}

function hexes(shape, s, g, Wi, Hi) {
  const P = s + g, rowH = (P * SQ3) / 2;
  // a pointy-top hexagon of flat-to-flat s is 2s/√3 tall; a circle is s tall
  const half = shape === 'hexagon' ? s / SQ3 : s / 2;
  const rows = Math.floor((Hi - 2 * half) / rowH) + 1;
  const cols = Math.floor((Wi - s) / P) + 1;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = s / 2 + c * P + (r % 2 ? P / 2 : 0), cy = half + r * rowH;
      const tile = shape === 'circle'
        ? { kind: 'circle', cx, cy, r: s / 2 }
        : { kind: 'poly', pts: regular(cx, cy, s / SQ3, 6, -Math.PI / 2) };
      cells.push({ row: r, col: c, cx, cy, cell: regular(cx, cy, P / SQ3, 6, -Math.PI / 2), tile });
    }
  }
  return { cells, pitchX: P, pitchY: rowH, ox: s / 2 - P / 2, oy: half - P / SQ3, nbrDist: 1.2 * P };
}

function triangles(s, g, Wi, Hi) {
  const A = s + SQ3 * g, hR = (A * SQ3) / 2;
  const rows = Math.floor(Hi / hR) + 1;
  const cols = Math.floor((2 * Wi) / A) + 1;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    const yT = r * hR, yB = yT + hR;
    for (let k = 0; k < cols; k++) {
      const xa = (k * A) / 2 + A / 2;
      const up = (r + k) % 2 === 0;
      const cell = up
        ? [xa, yT, xa + A / 2, yB, xa - A / 2, yB]
        : [xa - A / 2, yT, xa + A / 2, yT, xa, yB];
      const P = area(cell) >= 0 ? cell : [cell[0], cell[1], cell[4], cell[5], cell[2], cell[3]];
      const [cx, cy] = centroid(P);
      cells.push({ row: r, col: k, cx, cy, up, cell: P, tile: { kind: 'poly', pts: inset(P, g / 2) } });
    }
  }
  return { cells, pitchX: A / 2, pitchY: hR, ox: 0, oy: 0, nbrDist: 0.7 * A };
}

/** The tile-cap error; `code` lets the app tell it from other errors (it alerts). */
function tooMany(n, about) {
  const err = new Error(`${about ? 'about ' : ''}${n.toLocaleString('en-US')} tiles is more than the ${MAX_TILES.toLocaleString('en-US')} limit — use larger tiles or a smaller piece`);
  err.code = 'TOO_MANY_TILES';
  return err;
}

export function tileBox(t) {
  if (t.kind === 'circle') return { x0: t.cx - t.r, y0: t.cy - t.r, x1: t.cx + t.r, y1: t.cy + t.r };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < t.pts.length; i += 2) {
    x0 = Math.min(x0, t.pts[i]); x1 = Math.max(x1, t.pts[i]);
    y0 = Math.min(y0, t.pts[i + 1]); y1 = Math.max(y1, t.pts[i + 1]);
  }
  return { x0, y0, x1, y1 };
}

export const moveTile = (t, dx, dy) => (t.kind === 'circle'
  ? { kind: 'circle', cx: t.cx + dx, cy: t.cy + dy, r: t.r }
  : { kind: 'poly', pts: translate(t.pts, dx, dy) });

function moveCell(c, dx, dy) {
  return { ...c, cx: c.cx + dx, cy: c.cy + dy, cell: translate(c.cell, dx, dy), tile: moveTile(c.tile, dx, dy) };
}

/** Neighbours by centre distance, through a spatial hash (each list ascending). */
export function neighbours(cells, dist) {
  const grid = new Map();
  const k = (i, j) => `${i},${j}`;
  cells.forEach((c, n) => {
    const kk = k(Math.floor(c.cx / dist), Math.floor(c.cy / dist));
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(n);
  });
  return cells.map((c, n) => {
    const i0 = Math.floor(c.cx / dist), j0 = Math.floor(c.cy / dist);
    const out = [];
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (const m of grid.get(k(i, j)) || []) {
          if (m !== n && Math.hypot(cells[m].cx - c.cx, cells[m].cy - c.cy) <= dist) out.push(m);
        }
      }
    }
    return out.sort((a, b) => a - b);
  });
}
