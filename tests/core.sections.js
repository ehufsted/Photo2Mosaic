import { section, check, num } from './runner.js';
import { lattice, tileBox, SHAPES } from '../src/core/lattice.js';
import { sectionGrid, rowLetter } from '../src/core/sections.js';
import { overlaps } from '../src/core/geom.js';

export function run() {
  section('core.sections', 'Sections (mesh sheets) never cut a tile: each cell joins the section its centre is in. Predictions: every tile is in exactly one section; on an aligned square grid the seams run down the middle of a grout line (neighbouring sections\' tiles are exactly a grout apart); every section fits in the sheet size.');

  const S = 100, g = 3;
  for (const shape of SHAPES) {
    for (const bond of shape === 'square' ? [false, true] : [false]) {
      const name = shape + (bond ? ' (running bond)' : '');
      const L = lattice(shape, 20, g, 400, 300, 5, { bond });
      const G = sectionGrid(L, S, shape !== 'square' && shape !== 'triangle' ? true : bond);
      const counts = new Array(G.sections.length).fill(0);
      for (const v of G.secOf) counts[v]++;
      check(`${name}: every tile in exactly one section, none empty`, counts.reduce((a, v) => a + v, 0) === L.cells.length && counts.every((v) => v > 0),
        `${G.sections.length} sections (${G.cols} × ${G.rows})`);
      const { w, h } = G.largest();
      check(`${name}: every section fits in ${S} × ${S} mm`, w <= S + 1e-6 && h <= S + 1e-6, `largest ${num(w, 1)} × ${num(h, 1)} mm`);
      // section bounding boxes of tiles never overlap a tile of another section
      let clash = 0;
      for (let i = 0; i < L.cells.length; i += 3) {
        for (const j of L.nbrs[i]) {
          if (G.secOf[i] === G.secOf[j]) continue;
          const a = L.cells[i].tile, b = L.cells[j].tile;
          if (a.kind === 'poly' && overlaps(a.pts, b.pts)) clash++;
        }
      }
      check(`${name}: neighbouring tiles across a seam are separate tiles (no tile split)`, clash === 0);
    }
  }

  // aligned squares: seams down the grout
  const L = lattice('square', 20, g, 400, 300, 5);
  const G = sectionGrid(L, S, false);
  const boxes = G.sections.map(() => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
  L.cells.forEach((c, i) => {
    const b = tileBox(c.tile), s = boxes[G.secOf[i]];
    s.x0 = Math.min(s.x0, b.x0); s.x1 = Math.max(s.x1, b.x1); s.y0 = Math.min(s.y0, b.y0); s.y1 = Math.max(s.y1, b.y1);
  });
  const a1 = G.sections.findIndex((s) => s.label === 'A1'), a2 = G.sections.findIndex((s) => s.label === 'A2'), b1 = G.sections.findIndex((s) => s.label === 'B1');
  check('aligned grid: A1 and A2 are exactly one grout apart (a seam down a grout line)', Math.abs(boxes[a2].x0 - boxes[a1].x1 - g) < 1e-9, `${num(boxes[a2].x0 - boxes[a1].x1, 6)} mm`);
  check('A1 and B1 likewise, vertically', Math.abs(boxes[b1].y0 - boxes[a1].y1 - g) < 1e-9);
  // a 100 mm sheet holds 4 columns of 20 mm + 3 mm grout: 4·20 + 3·3 = 89 (5 would be 112)
  check('a 100 mm sheet holds 4 × 4 tiles of 20 mm at 3 mm grout', G.nx === 4 && G.ny === 4, `${G.nx} × ${G.ny}`);
  // evened out: 21 columns of 20 mm at 3 mm grout, at most 4 to a 100 mm sheet -> 6 sheets of 4 or 3, not 5 × 4 + 1
  const L21 = lattice('square', 20, g, 21 * 23 - 3 + 10, 100, 5);
  const G21 = sectionGrid(L21, S, false);
  const per = new Map();
  G21.secOf.forEach((v) => per.set(v, (per.get(v) || 0) + 1));
  const sizes = [...per.values()];
  check('sections are evened out: no sliver at the end', Math.max(...sizes) - Math.min(...sizes) <= 4 && Math.min(...sizes) >= 3 * 4,
    `${L21.cells.length} tiles in ${G21.sections.length} sections of ${[...new Set(sizes)].join('/')} tiles`);
  const one = sectionGrid(L, 0, false);
  check('section size 0: one section, A1', one.sections.length === 1 && one.sections[0].label === 'A1');
  check('row letters: 0 A, 25 Z, 26 AA, 27 AB', rowLetter(0) === 'A' && rowLetter(25) === 'Z' && rowLetter(26) === 'AA' && rowLetter(27) === 'AB');
}
