// Mixed sizes: larger tiles where the image is flat, the smallest where it is
// detailed, all of one shape, with the grout lines still continuous.
//
// GROUT ONLY LINES UP WHEN THE SIZES DO. The base lattice is laid in the
// smallest size, and a larger tile replaces a block of n × n base cells. Its
// cell is the block's outline, so the grout around it is the same width as
// everywhere else exactly when the block's span equals the large tile:
//
//   square    L = n·s + (n − 1)·g             (n × n cells)
//   triangle  L = n·s + (n − 1)·√3·g          (n² cells: an up or down triangle of side n)
//
// A size within ALIGN_TOL of that is used, centred in its block (the grout
// around it widens or narrows by half the mismatch, and the stats report the
// thinnest gap). Any other size is refused, and the note gives the grout width
// that WOULD make it fit. Hexagons and circles do not subdivide into smaller
// copies of themselves, so for them this lays the smallest size only.
//
// THE MERGE IS GREEDY AND DETERMINISTIC. Largest size first, every candidate
// block is scored by its FLATNESS: the largest ΔE between any of its cells'
// image means and the block's mean. Blocks are taken flattest first while they
// stay under the tolerance, do not overlap a block already taken, do not cross a
// section seam, and (when every type of that size has a count) there is stock.
// Ties go to the topmost, then leftmost block, so the result never depends on
// sort stability.
//
// A FLAT BLOCK STILL NEEDS A COLOR. A block is only merged if the best large
// type matches its mean (as seen, with the grout when matching is grout-aware)
// within Color slack of the best small type. Without this, a set with one large
// color (say, sky blue for a background) laid big blue tiles over every flat
// area of the image, white ones included.

import { lattice } from '../core/lattice.js';
import { sectionGrid } from '../core/sections.js';
import { inset, rect, orient, area } from '../core/geom.js';
import { rgbToOKLab, deltaE, hexToLinear, mixLinear } from '../core/color.js';
import { fromLattice, serpentine, DITHER, CUT, CUT_COST, BORDER, withCuts } from './lattice.js';
import { sizeIndex } from '../core/tiles.js';
import { lenText } from '../core/units.js';

const SQ3 = Math.sqrt(3);

/** Allowed |span − L|, mm: a tenth of the grout plus 0.05 mm of tile tolerance. */
export const alignTol = (g) => 0.1 * g + 0.05;

/**
 * How a large size fits a base size: {n, span, mismatch, ok, suggestGrout}.
 * `suggestGrout` is the grout width at which L would fit exactly (null if none).
 */
export function alignment(shape, s, L, g) {
  const k = shape === 'triangle' ? SQ3 : 1;   // grout per extra base cell along a side
  const n = Math.max(2, Math.round((L + k * g) / (s + k * g)));
  const span = n * s + (n - 1) * k * g;
  const mismatch = span - L;
  const gs = (L - n * s) / ((n - 1) * k);
  return { n, span, mismatch, ok: Math.abs(mismatch) <= alignTol(g), suggestGrout: gs > 0 ? gs : null };
}

export default {
  id: 'mixed',
  label: 'Mixed sizes',
  blurb: 'Larger tiles where the image is flat, the smallest size where it is detailed. Squares and triangles only, and only sizes whose grout lines up with the smallest (the note says which grout would make a size fit).',
  params: [
    {
      key: 'flat', label: 'Flatness', type: 'range', min: 0.5, max: 25, step: 0.5, def: 6, unit: 'ΔE', dp: 1,
      hint: 'a larger tile is used where no part of its area differs from its mean by more than this',
    },
    {
      key: 'slack', label: 'Color slack', type: 'range', min: 0, max: 20, step: 0.5, def: 3, unit: 'ΔE', dp: 1,
      hint: 'how much worse the best large color may match a flat area than the best small color would',
    },
    CUT, CUT_COST, BORDER, DITHER,
  ],
  // a large tile goes only where a large color matches (and within its stock)
  usesColors: () => true,
  layout(ctx) {
    const { s, params, W, H, shape, sizes, sampler } = ctx;
    const g = s.grout;
    const s0 = sizes[0];
    const len = (v) => lenText(v, s.units);
    const lat = lattice(shape, s0, g, W, H, s.edge, { borderHalves: !!params.borderHalves });
    const notes = [];
    if (shape !== 'square' && shape !== 'triangle') {
      if (sizes.length > 1) notes.push(`${shape}s do not subdivide, so only ${len(s0)} is laid; mixed sizes are for squares and triangles`);
      return fromLattice(lat, s, true, notes);
    }
    if (sizes.length < 2) {
      notes.push('only one size in use, so this is a regular lattice');
      return withCuts(fromLattice(lat, s, false, notes), ctx);
    }
    const sections = sectionGrid(lat, s.sectionMm, false);
    const cells = lat.cells;
    const N = cells.length;
    const lin = cells.map((c) => sampler.mean(c.cell));
    const used = new Int32Array(N).fill(-1);
    const merged = [];   // {L, sizeIdx, cells, cell, tile}
    // how well a size's colors can match a mean, as seen at a grout fraction
    const grout = hexToLinear(s.groutColor || '#808080');
    const aware = s.groutAware !== false;
    const colorsOf = (size) => (s.tiles || []).filter((t) => t.use && Math.abs(t.size - size) < 1e-3).map((t) => hexToLinear(t.hex));
    const bestFit = (rgbs, gf, lab) => Math.min(...rgbs.map((c) => deltaE(rgbToOKLab(...mixLinear(c, grout, aware ? gf : 0)), lab)));
    const c0 = cells[0];
    const gfSmall = 1 - (c0.tile.kind === 'circle' ? Math.PI * c0.tile.r ** 2 : area(c0.tile.pts)) / area(c0.cell);
    const small = colorsOf(s0);
    const slack = params.slack ?? 3;

    const larger = sizes.slice(1).sort((a, b) => b - a);
    for (const L of larger) {
      const al = alignment(shape, s0, L, g);
      if (!al.ok) {
        notes.push(`${len(L)} does not line up with ${len(s0)} at ${len(g)} grout` +
          (al.suggestGrout ? ` (it would at ${len(al.suggestGrout)} grout)` : '') + ', so it is not used');
        continue;
      }
      const limit = stockFor(s.tiles, L);
      const large = colorsOf(L);
      const cands = shape === 'square' ? squareBlocks(lat, al.n) : triangleBlocks(lat, al.n);
      const scored = [];
      for (const b of cands) {
        if (!b.cells.every((i) => sections.secOf[i] === sections.secOf[b.cells[0]])) continue;
        const f = flatness(b.cells, lin);
        if (f.worst > params.flat) continue;
        scored.push({ ...b, flat: f.worst, lab: f.lab });
      }
      scored.sort((a, b) => a.flat - b.flat || a.row - b.row || a.cx - b.cx);
      let taken = 0, noColor = 0;
      const d = (b) => (shape === 'square' ? (b.side - L) / 2 : (b.side - L) / (2 * SQ3));
      for (const b of scored) {
        if (taken >= limit) break;
        if (b.cells.some((i) => used[i] >= 0)) continue;
        const pts = inset(b.cell, d(b));
        const gfBig = 1 - area(pts) / area(b.cell);
        if (bestFit(large, gfBig, b.lab) > bestFit(small, gfSmall, b.lab) + slack) { noColor++; continue; }
        for (const i of b.cells) used[i] = merged.length;
        merged.push({ L, sizeIdx: sizeIndex(sizes, L), cells: b.cells, cell: b.cell, pts, row: b.row });
        taken++;
      }
      if (taken) notes.push(`${taken} × ${len(L)}`);
      else notes.push(noColor ? `no flat area matches a ${len(L)} color` : `no area flat enough for ${len(L)} tiles`);
    }

    // the tiles: merged blocks, then every base cell no block took
    const tiles = [];
    const tileOf = new Int32Array(N);
    for (const m of merged) {
      const [cx, cy] = centre(m.pts);
      for (const i of m.cells) tileOf[i] = tiles.length;
      tiles.push({ kind: 'poly', pts: m.pts, cell: m.cell, cx, cy, size: m.L, sizeIdx: m.sizeIdx,
        row: m.row, base: m.cells, sec: sections.secOf[m.cells[0]] });
    }
    cells.forEach((c, i) => {
      if (used[i] >= 0) return;
      tileOf[i] = tiles.length;
      tiles.push({ ...c.tile, cell: c.cell, cx: c.cx, cy: c.cy, size: s0, sizeIdx: 0, row: c.row, base: [i], sec: sections.secOf[i], ...(c.cut ? { cut: c.cut } : {}) });
    });
    const nbrs = tiles.map((t, k) => {
      const set = new Set();
      for (const i of t.base) for (const j of lat.nbrs[i]) if (tileOf[j] !== k) set.add(tileOf[j]);
      return [...set].sort((a, b) => a - b);
    });
    return withCuts({ tiles, nbrs, order: serpentine(tiles), sections, notes, lattice: lat }, ctx);
  },
};

/** Every n × n block of present cells, with its outline. */
function squareBlocks(lat, n) {
  const out = [];
  for (const c of lat.cells) {
    const ids = [];
    for (let i = 0; i < n && ids.length === i * n; i++) {
      for (let j = 0; j < n; j++) {
        const k = lat.key.get(`${c.row + i},${c.col + j}`);
        if (k === undefined || lat.cells[k].cut) break;
        ids.push(k);
      }
    }
    if (ids.length !== n * n) continue;
    const a = lat.cells[ids[0]].cell, b = lat.cells[ids[ids.length - 1]].cell;
    // rect(): top-left corner first, bottom-right third
    const cell = rect(a[0], a[1], b[4], b[5]);
    out.push({ cells: ids, cell, side: b[4] - a[0], row: c.row, cx: c.cx });
  }
  return out;
}

/** Every up triangle of side n (apex cell at the top) and down triangle (apex at the bottom). */
function triangleBlocks(lat, n) {
  const out = [];
  const A = lat.pitchX * 2, hR = lat.pitchY;
  for (const c of lat.cells) {
    const ids = [];
    const dir = c.up ? 1 : -1;            // up blocks grow downward, down blocks upward
    for (let i = 0; i < n; i++) {
      for (let j = -i; j <= i; j++) {
        const k = lat.key.get(`${c.row + dir * i},${c.col + j}`);
        if (k !== undefined) ids.push(k);
      }
    }
    if (ids.length !== n * n) continue;
    let cell;
    if (c.up) {
      const ax = c.cx, ay = c.cy - (2 * hR) / 3;
      cell = orient([ax, ay, ax + (n * A) / 2, ay + n * hR, ax - (n * A) / 2, ay + n * hR]);
    } else {
      const bx = c.cx, by = c.cy + (2 * hR) / 3;
      cell = orient([bx - (n * A) / 2, by - n * hR, bx + (n * A) / 2, by - n * hR, bx, by]);
    }
    out.push({ cells: ids, cell, side: n * A, row: c.up ? c.row : c.row - (n - 1), cx: c.cx });
  }
  return out;
}

/** The largest ΔE from any cell's mean to the block's (equal-area cells: a plain mean), and that mean in OKLab. */
function flatness(ids, lin) {
  const m = [0, 0, 0];
  for (const i of ids) for (let c = 0; c < 3; c++) m[c] += lin[i][c] / ids.length;
  const ml = rgbToOKLab(...m);
  let worst = 0;
  for (const i of ids) worst = Math.max(worst, deltaE(rgbToOKLab(...lin[i]), ml));
  return { worst, lab: ml };
}

/** How many tiles of size L are on hand: Infinity unless every type of that size has a count. */
function stockFor(types, L) {
  const of = (types || []).filter((t) => t.use && Math.abs(t.size - L) < 1e-3);
  if (!of.length || of.some((t) => t.count === null)) return Infinity;
  return of.reduce((a, t) => a + t.count, 0);
}

function centre(P) {
  let x = 0, y = 0;
  for (let i = 0; i < P.length; i += 2) { x += P[i]; y += P[i + 1]; }
  return [(2 * x) / P.length, (2 * y) / P.length];
}

