import { section, check, num, flatRGBA, makeRGBA, mkRand, tileGaps, plain, tileSet } from './runner.js';
import mixed, { alignment, alignTol } from '../src/methods/mixed.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry } from '../src/core/units.js';
import { area } from '../src/core/geom.js';

function ctx(img, shape, sizes, extra = {}, params = { flat: 6, dither: 0 }) {
  const s = { ...plain, shape, tiles: sizes.map((sz) => ({ name: 'x', hex: '#808080', size: sz, count: null, use: true })), ...extra };
  const geo = pieceGeometry(img, s);
  return { s, params, W: geo.W, H: geo.H, shape, sizes, sampler: makeSampler(img, geo, sizes[0] + s.grout) };
}

/** Each base cell is covered by exactly one tile. */
function coverOk(lay) {
  const seen = new Uint8Array(lay.lattice.cells.length);
  for (const t of lay.tiles) for (const i of t.base) seen[i]++;
  return seen.every((v) => v === 1);
}

export function run() {
  section('method.mixed', 'A larger tile replaces a block of base cells only when its size lines up with the grout: L = n·s + (n − 1)·g for squares, n·s + (n − 1)·√3·g for triangles. Predictions: on a flat image every block that fits is merged; every base cell is still covered exactly once; the closest tiles are still a grout apart; a detailed image merges nothing; a block never crosses a section seam; the stock of large tiles is respected.');

  const a = alignment('square', 10, 22, 2);
  check('22 mm squares line up with 10 mm at 2 mm grout (n = 2)', a.ok && a.n === 2 && Math.abs(a.mismatch) < 1e-12);
  const b = alignment('square', 10, 21, 2);
  check('21 mm does not, and the note can say 1 mm grout would fit', !b.ok && Math.abs(b.suggestGrout - 1) < 1e-12, `mismatch ${num(b.mismatch)}, suggest ${num(b.suggestGrout)}`);
  check('tolerance is a tenth of the grout plus 0.05 mm', Math.abs(alignTol(2) - 0.25) < 1e-12);
  const tri = alignment('triangle', 10, 20 + Math.sqrt(3), 1);
  check('triangles: 20 + √3 mm lines up with 10 mm at 1 mm grout', tri.ok && tri.n === 2);

  // flat image, 10 and 22 mm squares
  const flat = flatRGBA(200, 150, [120, 160, 90]);
  const L1 = mixed.layout(ctx(flat, 'square', [10, 22]));
  const big = L1.tiles.filter((t) => t.sizeIdx === 1);
  check('flat image: large tiles placed', big.length > 0, `${big.length} × 22 mm of ${L1.tiles.length} tiles`);
  check('every base cell covered exactly once', coverOk(L1));
  check('a large tile has its true size (22 mm square)', big.every((t) => Math.abs(area(t.pts) - 484) < 1e-6));
  const gp = tileGaps(L1.tiles, 40);
  check('the closest tiles are still exactly the grout apart', Math.abs(gp.min - plain.grout) < 1e-6, `${num(gp.min, 6)} mm`);
  // a 2 × 2 block of 10 mm cells (12 mm pitch) is 24 mm; most of the piece should be large tiles
  const share = big.length * 4 / L1.lattice.cells.length;
  check('on a flat image most of the area goes to large tiles', share > 0.85, `${num(100 * share, 1)}% of base cells`);

  // detailed image: nothing is flat enough. Noise in 8 mm blocks -- per-pixel
  // noise would average out to flat over a 12 mm cell, and merging it is right.
  const r = mkRand(3);
  const blocks = [...Array(26 * 20)].map(() => [r() * 255, r() * 255, r() * 255]);
  const noisy = makeRGBA(200, 150, (x, y) => blocks[(y >> 3) * 26 + (x >> 3)]);
  const L2 = mixed.layout(ctx(noisy, 'square', [10, 22], {}, { flat: 2, dither: 0 }));
  check('noise with a tight flatness: no large tiles', L2.tiles.every((t) => t.sizeIdx === 0) && coverOk(L2), L2.notes.join('; '));

  // half flat, half detailed: random 8 mm color blocks on the right. (A regular
  // checker aliases against the 12 mm cells: a cell centred on a checker corner
  // reads exactly 50% gray, so some blocks there really are flat and merge.)
  const half = makeRGBA(400, 300, (x, y) => (x < 200 ? [90, 90, 200] : blocks[((y >> 4) * 26 + (x >> 4)) % blocks.length]));
  const L3 = mixed.layout(ctx(half, 'square', [10, 22], {}, { flat: 4, dither: 0 }));
  const bigs = L3.tiles.filter((t) => t.sizeIdx === 1);
  check('half flat, half detailed: every large tile is on the flat half', bigs.length > 0 && bigs.every((t) => t.cx < 100), `${bigs.length} large, rightmost centre x ${num(Math.max(...bigs.map((t) => t.cx)), 1)} mm`);

  // misaligned size refused
  const L4 = mixed.layout(ctx(flat, 'square', [10, 21]));
  check('a size that does not line up is not used, and the note says why', L4.tiles.every((t) => t.sizeIdx === 0) && /1 mm grout/.test(L4.notes.join(' ')), L4.notes.join('; '));

  // sections: no block crosses a seam
  const L5 = mixed.layout(ctx(flat, 'square', [10, 22], { sectionMm: 60 }));
  const crossing = L5.tiles.filter((t) => t.base.some((i) => L5.sections.secOf[i] !== L5.sections.secOf[t.base[0]])).length;
  check('with 60 mm sections, no large tile crosses a seam', crossing === 0 && L5.sections.sections.length > 4, `${L5.sections.sections.length} sections`);

  // stock of large tiles
  const c6 = ctx(flat, 'square', [10, 22]);
  c6.s.tiles = [...tileSet(['#808080'], 10), ...tileSet(['#808080', '#909090'], 22, [3, 2])];
  const L6 = mixed.layout(c6);
  check('5 large tiles in stock: at most 5 placed', L6.tiles.filter((t) => t.sizeIdx === 1).length === 5);

  // triangles
  const L7 = mixed.layout(ctx(flat, 'triangle', [10, 20 + Math.sqrt(3) * plain.grout]));
  const tb = L7.tiles.filter((t) => t.sizeIdx === 1);
  const side = 20 + Math.sqrt(3) * plain.grout;
  check('triangles: large triangles placed, each of its true size', tb.length > 0 && tb.every((t) => Math.abs(area(t.pts) - (Math.sqrt(3) / 4) * side * side) < 1e-6), `${tb.length} large`);
  check('triangles: every base cell covered once, closest tiles a grout apart', coverOk(L7) && Math.abs(tileGaps(L7.tiles, 40).min - plain.grout) < 1e-6,
    `gap ${num(tileGaps(L7.tiles, 40).min, 6)} mm`);

  // a flat area still needs a large color that suits it
  const white = flatRGBA(200, 150, [242, 240, 234]);
  const c9 = ctx(white, 'square', [10, 22]);
  c9.s.tiles = [...tileSet(['#f2f0ea', '#151515'], 10), ...tileSet(['#6ea7d4'], 22)];
  const L9 = mixed.layout(c9);
  check('a flat white image and only blue large tiles: no large tiles, and the note says why',
    L9.tiles.every((t) => t.sizeIdx === 0) && /no flat area matches/.test(L9.notes.join(' ')), L9.notes.join('; '));
  c9.s.tiles.push(...tileSet(['#f2f0ea'], 22));
  check('add a white large tile and it merges', mixed.layout(c9).tiles.some((t) => t.sizeIdx === 1));

  // hexagons do not subdivide
  const L8 = mixed.layout(ctx(flat, 'hexagon', [10, 22]));
  check('hexagons: only the smallest size, with a note', L8.tiles.every((t) => t.sizeIdx === 0) && /do not subdivide/.test(L8.notes.join(' ')));
}
