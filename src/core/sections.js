// Splitting the piece into sections: mesh sheets, or paper templates, laid one
// at a time.
//
// A SEAM NEVER CUTS A TILE. Sections are a grid over the base lattice, and each
// cell joins the section its CENTRE falls in, so a seam runs along the grout
// between cells -- straight on an aligned square grid (the boundary sits halfway
// between two columns of centres, i.e. down the middle of a grout line), a
// zigzag on a hex lattice, running bond or triangles. On lattices whose rows are
// offset by half a pitch, the boundaries are shifted a quarter pitch so no
// centre ever lies exactly on one.
//
// A SECTION FITS ITS SHEET. The column and row counts start from the sheet size
// and shrink until every section's tiles fit within it, measured, so a 300 mm
// mesh sheet holds every section whatever the lattice's offsets do. Then they
// are evened out: 25 columns into sheets of at most 13 become 13 + 12, and 31
// rows into at most 13 become 11 + 10 + 10, not 13 + 13 + 5.
//
// Labels are a row letter and a column number, A1 at the top left; the build
// order is row by row from there.

import { tileBox } from './lattice.js';

/**
 * @param {object} lat   core/lattice.js's result (the BASE lattice: before any merging)
 * @param {number} S     section size, mm; 0 or less = one section
 * @param {boolean} offsetRows  rows shifted by half a pitch (hex, circle, running bond)
 * @returns {{secOf: Int32Array, sections: Array<{label, row, col}>, nx, ny, cols, rows, largest()}}
 *   nx × ny: the most lattice columns × rows in any one section
 */
export function sectionGrid(lat, S, offsetRows) {
  const cells = lat.cells;
  const N = cells.length;
  let minCx = Infinity, minRow = Infinity;
  for (const c of cells) { minCx = Math.min(minCx, c.cx); minRow = Math.min(minRow, c.row); }
  const px = lat.pitchX;
  const B0 = minCx - px / 2 + (offsetRows ? px / 4 : 0);
  if (!(S > 0)) return build(1e9, 1e9);

  let nx = Math.max(1, Math.floor(S / px) + 1);
  let ny = Math.max(1, Math.floor(S / lat.pitchY) + 1);
  let g = build(nx, ny);
  for (let guard = 0; guard < 400; guard++) {
    const { w, h } = g.largest();
    if (w <= S + 1e-6 && h <= S + 1e-6) break;
    if (w > S + 1e-6 && nx > 1) nx--;
    if (h > S + 1e-6 && ny > 1) ny--;
    if (nx === 1 && ny === 1) { g = build(1, 1); break; }
    g = build(nx, ny);
  }
  // Even them out: as many sections as the largest that fit need, the lattice's
  // columns and rows shared out among them so no two differ by more than one,
  // rather than full ones and a sliver at the end.
  const e = build(g.nx, g.ny, true);
  const { w, h } = e.largest();
  return w <= S + 1e-6 && h <= S + 1e-6 && e.sections.length <= g.sections.length ? e : g;

  /**
   * Sections of nx columns (lattice x units) by ny rows. `even` shares the
   * units out instead: the same number of sections, sizes within one.
   */
  function build(nx, ny, even = false) {
    const unit = new Int32Array(N);
    let unitsX = 0, unitsY = 0;
    for (let i = 0; i < N; i++) {
      unit[i] = Math.floor((cells[i].cx - B0) / px);
      unitsX = Math.max(unitsX, unit[i] + 1);
      unitsY = Math.max(unitsY, cells[i].row - minRow + 1);
    }
    const nSx = Math.ceil(unitsX / nx), nSy = Math.ceil(unitsY / ny);
    const secCol = new Int32Array(N), secRow = new Int32Array(N);
    let C = 0, R = 0;
    for (let i = 0; i < N; i++) {
      const r = cells[i].row - minRow;
      secCol[i] = even ? Math.floor((unit[i] * nSx) / unitsX) : Math.floor(unit[i] / nx);
      secRow[i] = even ? Math.floor((r * nSy) / unitsY) : Math.floor(r / ny);
      C = Math.max(C, secCol[i] + 1); R = Math.max(R, secRow[i] + 1);
    }
    const ids = new Map();
    const sections = [];
    const secOf = new Int32Array(N);
    // label every non-empty section, row-major
    const order = [...Array(N).keys()].sort((a, b) => secRow[a] - secRow[b] || secCol[a] - secCol[b]);
    for (const i of order) {
      const k = secRow[i] * C + secCol[i];
      if (!ids.has(k)) {
        ids.set(k, sections.length);
        sections.push({ label: rowLetter(secRow[i]) + (secCol[i] + 1), row: secRow[i], col: secCol[i] });
      }
      secOf[i] = ids.get(k);
    }
    const largest = () => {
      const bx = sections.map(() => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
      for (let i = 0; i < N; i++) {
        const b = tileBox(cells[i].tile), s = bx[secOf[i]];
        s.x0 = Math.min(s.x0, b.x0); s.y0 = Math.min(s.y0, b.y0);
        s.x1 = Math.max(s.x1, b.x1); s.y1 = Math.max(s.y1, b.y1);
      }
      let w = 0, h = 0;
      for (const s of bx) { w = Math.max(w, s.x1 - s.x0); h = Math.max(h, s.y1 - s.y0); }
      return { w, h };
    };
    return {
      secOf, sections, cols: C, rows: R, largest,
      // the most columns / rows any section has
      nx: even ? Math.ceil(unitsX / nSx) : nx, ny: even ? Math.ceil(unitsY / nSy) : ny,
    };
  }
}

/**
 * Sections for tiles placed freely (Andamento, Flow lines): no lattice to count
 * in, so a grid over the tile centres in mm. Each tile joins the section its
 * centre falls in, so a seam still never cuts a tile; it zig-zags along the
 * grout. A FIT BY CONSTRUCTION: a tile reaches at most its own widest extent
 * beyond its centre, so bands of S − that extent always fit a sheet of S, and
 * the bands are shared evenly over the spread of centres (no sliver at the end).
 * @param {Array<{cx, cy, kind, r?, pts?}>} tiles
 * @param {number} S  section size, mm; 0 or less = one section
 * @returns as sectionGrid, with nx = ny = null (no lattice columns to count)
 */
export function sectionsByPosition(tiles, S) {
  const N = tiles.length;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, reach = 0;
  const boxes = tiles.map((t) => tileBox(t));
  tiles.forEach((t, i) => {
    x0 = Math.min(x0, t.cx); x1 = Math.max(x1, t.cx); y0 = Math.min(y0, t.cy); y1 = Math.max(y1, t.cy);
    const b = boxes[i];
    reach = Math.max(reach, b.x1 - b.x0, b.y1 - b.y0);
  });
  const bands = (span) => {
    if (!(S > 0)) return 1;
    const band = Math.max(S - reach, reach / 2);
    return Math.max(1, Math.ceil(span / band - 1e-9));
  };
  const C = N ? bands(x1 - x0) : 1, R = N ? bands(y1 - y0) : 1;
  const cw = (x1 - x0) / C || 1, rh = (y1 - y0) / R || 1;
  const col = (x) => Math.min(C - 1, Math.max(0, Math.floor((x - x0) / cw)));
  const row = (y) => Math.min(R - 1, Math.max(0, Math.floor((y - y0) / rh)));
  const ids = new Map();
  const sections = [];
  const secOf = new Int32Array(N);
  const order = [...Array(N).keys()].sort((a, b) => row(tiles[a].cy) - row(tiles[b].cy) || col(tiles[a].cx) - col(tiles[b].cx) || a - b);
  for (const i of order) {
    const r = row(tiles[i].cy), c = col(tiles[i].cx), k = r * C + c;
    if (!ids.has(k)) {
      ids.set(k, sections.length);
      sections.push({ label: rowLetter(r) + (c + 1), row: r, col: c });
    }
    secOf[i] = ids.get(k);
  }
  const largest = () => {
    const bx = sections.map(() => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }));
    for (let i = 0; i < N; i++) {
      const b = boxes[i], s = bx[secOf[i]];
      s.x0 = Math.min(s.x0, b.x0); s.y0 = Math.min(s.y0, b.y0); s.x1 = Math.max(s.x1, b.x1); s.y1 = Math.max(s.y1, b.y1);
    }
    let w = 0, h = 0;
    for (const s of bx) { w = Math.max(w, s.x1 - s.x0); h = Math.max(h, s.y1 - s.y0); }
    return { w, h };
  };
  return { secOf, sections, nx: null, ny: null, cols: C, rows: R, largest };
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function rowLetter(i) {
  let s = '';
  i += 1;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}
