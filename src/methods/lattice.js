// Regular lattice: every tile the same size, on the shape's own lattice
// (core/lattice.js). The smallest size in use is laid; any larger sizes are left
// for the Mixed sizes method, and the note says so.

import { lattice } from '../core/lattice.js';
import { sectionGrid } from '../core/sections.js';
import { lenText } from '../core/units.js';

export const DITHER = {
  key: 'dither', label: 'Dither', type: 'range', min: 0, max: 1, step: 0.05, def: 0.5,
  hint: 'how much of each tile\'s color error passes to its neighbours: 0 = nearest color only',
};

export const BOND = {
  key: 'bond', label: 'Running bond', type: 'checkbox', def: false,
  when: (p, env) => env.shape === 'square',
};

export default {
  id: 'lattice',
  label: 'Regular lattice',
  blurb: 'One tile size on the shape\'s own lattice, every grout line the same width. Colors are matched per tile; dither spreads the error to neighbours, so a small palette reads as more colors from a distance.',
  params: [BOND, DITHER],
  layout(ctx) {
    const { s, params, W, H, shape, sizes } = ctx;
    const size = sizes[0];
    const bond = shape === 'square' && !!params.bond;
    const lat = lattice(shape, size, s.grout, W, H, s.edge, { bond });
    const notes = [];
    if (sizes.length > 1) {
      const len = (v) => lenText(v, s.units);
      notes.push(`laid in ${len(size)} only; the larger sizes in use (${sizes.slice(1).map(len).join(', ')}) need the Mixed sizes method`);
    }
    return fromLattice(lat, s, shape === 'square' ? bond : true, notes);
  },
};

/** A layout straight from a base lattice: one tile per cell. Shared with Mixed sizes. */
export function fromLattice(lat, s, offsetRows, notes = []) {
  const sections = sectionGrid(lat, s.sectionMm, offsetRows);
  const tiles = lat.cells.map((c, i) => ({
    ...c.tile, cell: c.cell, cx: c.cx, cy: c.cy, size: lat.size, sizeIdx: 0,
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

