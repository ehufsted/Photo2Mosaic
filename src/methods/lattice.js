// Regular lattice: every tile the same size, on the shape's own lattice
// (core/lattice.js). The smallest size in use is laid; any larger sizes are left
// for the Mixed sizes method, and the note says so.

import { lattice } from '../core/lattice.js';
import { sectionGrid } from '../core/sections.js';
import { lenText } from '../core/units.js';
import { splitTiles } from '../core/cuts.js';

export const DITHER = {
  key: 'dither', label: 'Dither', type: 'range', min: 0, max: 1, step: 0.05, def: 0.5,
  hint: 'how much of each tile\'s color error passes to its neighbours: 0 = nearest color only',
};

export const BOND = {
  key: 'bond', label: 'Running bond', type: 'checkbox', def: false,
  when: (p, env) => env.shape === 'square',
};

export const CUT = {
  key: 'cuts', label: 'Cut tiles in half where it helps', type: 'checkbox', def: false,
  hint: 'split a square tile diagonally or straight across where two halves match the image better', when: (p, env) => env.shape === 'square',
};
// Cut cost defaults to 1 ΔE, measured: per-tile gains above 2 are rare. Cuts and
// mean ΔE on the rhino (600 mm, 20 mm tiles) at cost none / 0 / 1 / 2 / 3:
// 0 cuts 5.92 · 131 cuts 4.95 · 69 5.27 · 24 5.63 · 7 5.82 (the sphere and rings
// samples alike), so 1 takes about two thirds of the gain for half the cuts.
export const BORDER = {
  key: 'borderHalves', label: 'Half tiles along the border', type: 'checkbox', def: false,
  hint: 'where at least half a pitch of the piece is left over, fill it with a strip of straight halves', when: (p, env) => env.shape === 'square' && !p.bond,
};
export const CUT_COST = {
  key: 'cutCost', label: 'Cut cost', type: 'range', min: 0, max: 10, step: 0.25, def: 1, unit: 'ΔE', dp: 2,
  hint: 'a tile is cut only where cutting lowers its color error by more than this', when: (p, env) => env.shape === 'square' && p.cuts,
};

/** Split square tiles where it pays (core/cuts.js), when the method's params ask. */
export function withCuts(lay, ctx) {
  if (!ctx.params.cuts || ctx.shape !== 'square') return lay;
  const out = splitTiles(lay, ctx, { cost: ctx.params.cutCost ?? 1, weightAt: ctx.weightAt });
  out.notes = lay.notes.concat([`${out.cutCount} tiles cut in half`]);
  return out;
}

export default {
  id: 'lattice',
  label: 'Regular lattice',
  blurb: 'One tile size on the shape\'s own lattice, every grout line the same width. Colors are matched per tile; dither spreads the error to neighbours, so a small palette reads as more colors from a distance.',
  params: [BOND, CUT, CUT_COST, BORDER, DITHER],
  // cut tiles choose where to split by the nearest colors (core/cuts.js)
  usesColors: (p, shape) => !!p.cuts && shape === 'square',
  layout(ctx) {
    const { s, params, W, H, shape, sizes } = ctx;
    const size = sizes[0];
    const bond = shape === 'square' && !!params.bond;
    const lat = lattice(shape, size, s.grout, W, H, s.edge, { bond, borderHalves: !!params.borderHalves });
    const notes = [];
    if (sizes.length > 1) {
      const len = (v) => lenText(v, s.units);
      notes.push(`laid in ${len(size)} only; the larger sizes in use (${sizes.slice(1).map(len).join(', ')}) need the Mixed sizes method`);
    }
    return withCuts(fromLattice(lat, s, shape === 'square' ? bond : true, notes), ctx);
  },
};

/** A layout straight from a base lattice: one tile per cell. Shared with Mixed sizes. */
export function fromLattice(lat, s, offsetRows, notes = []) {
  const sections = sectionGrid(lat, s.sectionMm, offsetRows);
  const tiles = lat.cells.map((c, i) => ({
    ...c.tile, cell: c.cell, cx: c.cx, cy: c.cy, size: lat.size, sizeIdx: 0, ...(c.cut ? { cut: c.cut } : {}),
    row: c.row, base: [i], sec: sections.secOf[i],
  }));
  return { tiles, nbrs: lat.nbrs, order: serpentine(tiles), sections, notes, lattice: lat };
}

/** Rows top to bottom, alternating left-to-right and right-to-left. */
export function serpentine(tiles) {
  const idx = [...tiles.keys()];
  return idx.sort((a, b) => {
    const ra = tiles[a].row, rb = tiles[b].row;
    if (ra !== rb) return ra - rb;
    return ra % 2 ? tiles[b].cx - tiles[a].cx : tiles[a].cx - tiles[b].cx;
  });
}

