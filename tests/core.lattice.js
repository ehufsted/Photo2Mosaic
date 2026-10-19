import { section, check, num, tileGaps } from './runner.js';
import { lattice, tileArea, cellArea, tileBox, SHAPES } from '../src/core/lattice.js';
import { MAX_TILES } from '../src/core/units.js';
import { area, overlaps, polyDistance } from '../src/core/geom.js';

export function run() {
  section('core.lattice', 'Every tile is its cell inset by grout/2. Predictions, for every shape: the closest two tiles are exactly the grout width apart and none overlap; neighbouring cells touch without overlapping; every tile lies whole inside the edge gap, with the margins left and right equal.');

  const W = 200, H = 150, s = 10, g = 2, e = 3;
  for (const shape of SHAPES) {
    for (const bond of shape === 'square' ? [false, true] : [false]) {
      const name = shape + (bond ? ' (running bond)' : '');
      const L = lattice(shape, s, g, W, H, e, { bond });
      const tiles = L.cells.map((c) => ({ ...c.tile, cx: c.cx, cy: c.cy }));
      const reach = 1.5 * Math.max(L.pitchX, L.pitchY) * (shape === 'triangle' ? 2 : 1);
      const gp = tileGaps(tiles, reach);
      check(`${name}: closest tiles are exactly the grout apart (${g} mm)`, Math.abs(gp.min - g) < 1e-6, `${num(gp.min, 6)} mm over ${gp.pairs} pairs`);
      let inside = true;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const t of tiles) {
        const b = tileBox(t);
        x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); y0 = Math.min(y0, b.y0); y1 = Math.max(y1, b.y1);
        if (b.x0 < e - 1e-9 || b.y0 < e - 1e-9 || b.x1 > W - e + 1e-9 || b.y1 > H - e + 1e-9) inside = false;
      }
      check(`${name}: every tile whole inside the ${e} mm edge gap`, inside, `x ${num(x0, 2)}–${num(x1, 2)}, y ${num(y0, 2)}–${num(y1, 2)}`);
      check(`${name}: centred (left margin = right, top = bottom)`, Math.abs(x0 - (W - x1)) < 1e-9 && Math.abs(y0 - (H - y1)) < 1e-9);
      // neighbouring cells touch and do not overlap; grout fraction from geometry matches the formula
      let touch = true;
      L.nbrs.forEach((ns, i) => ns.forEach((j) => {
        if (j < i) return;
        if (polyDistance(L.cells[i].cell, L.cells[j].cell) > 1e-6 || overlaps(L.cells[i].cell, L.cells[j].cell, 1e-6)) touch = false;
      }));
      check(`${name}: neighbouring cells touch without overlapping`, touch);
      const c0 = L.cells[0];
      const tA = c0.tile.kind === 'circle' ? Math.PI * c0.tile.r ** 2 : area(c0.tile.pts);
      check(`${name}: tile and cell areas match the closed forms`,
        Math.abs(tA - tileArea(shape, s)) < 1e-9 && Math.abs(area(c0.cell) - cellArea(shape, s, g)) < 1e-9,
        `tile ${num(tA, 3)}, cell ${num(area(c0.cell), 3)} mm²`);
      const deg = Math.max(...L.nbrs.map((n) => n.length));
      const want = shape === 'square' ? (bond ? 6 : 4) : shape === 'triangle' ? 3 : 6;
      check(`${name}: an interior cell has ${want} neighbours`, deg === want, `max ${deg}`);
    }
  }

  // closed-form counts
  const p = s + g, Wi = W - 2 * e, Hi = H - 2 * e;
  const cols = Math.floor((Wi + g) / p), rows = Math.floor((Hi + g) / p);
  const sq = lattice('square', s, g, W, H, e);
  check('square grid count is floor((W−2e+g)/p) × floor((H−2e+g)/p)', sq.cells.length === cols * rows, `${sq.cells.length} = ${cols} × ${rows}`);
  const bd = lattice('square', s, g, W, H, e, { bond: true });
  const oddCols = Math.floor((Wi + g - p / 2) / p);
  const want = Math.ceil(rows / 2) * cols + Math.floor(rows / 2) * oddCols;
  check('running bond: odd rows one short where the half-shift does not fit', bd.cells.length === want, `${bd.cells.length}, predicted ${want}`);
  const hx = lattice('hexagon', s, g, W, H, e);
  const P = s + g, rowH = (P * Math.sqrt(3)) / 2, half = s / Math.sqrt(3);
  const hr = Math.floor((Hi - 2 * half) / rowH) + 1;
  const ev = Math.floor((Wi - s) / P) + 1, od = Math.floor((Wi - s - P / 2) / P) + 1;
  const hw = Math.ceil(hr / 2) * ev + Math.floor(hr / 2) * od;
  check('hexagon count from rows and the odd-row offset', hx.cells.length === hw, `${hx.cells.length}, predicted ${hw}`);

  // zero grout: tiles touch
  const z = lattice('square', 10, 0, 100, 100, 0);
  const zt = z.cells.map((c) => ({ ...c.tile, cx: c.cx, cy: c.cy }));
  check('zero grout: tiles touch (gap 0) and fill the piece exactly', tileGaps(zt, 15).min === 0 && z.cells.length === 100);

  let threw = '';
  try { lattice('square', 1, 0, 10000, 10000, 0); } catch (err) { threw = err.message; }
  check('a lattice of 100 million tiles is refused early, with a reason', /more than the 100,000 limit/.test(threw), threw);
  // the cap is on the exact count: 400 × 250 one-mm tiles is exactly 100 000
  const atCap = lattice('square', 1, 0, 400, 250, 0);
  check(`exactly ${MAX_TILES.toLocaleString('en-US')} tiles is allowed`, atCap.cells.length === MAX_TILES, `${atCap.cells.length}`);
  let code = '';
  threw = '';
  try { lattice('square', 1, 0, 401, 250, 0); } catch (err) { threw = err.message; code = err.code; }
  check('100 250 tiles is refused, with the code the app alerts on', code === 'TOO_MANY_TILES' && /100,250 tiles is more than the 100,000 limit/.test(threw), threw);
  threw = '';
  try { lattice('square', 50, 2, 40, 40, 2); } catch (err) { threw = err.message; }
  check('a piece smaller than one tile is refused', /smaller than one tile/.test(threw), threw);
}
