import { section, check, num, makeRGBA, flatRGBA, plain, tileSet, tileGaps } from './runner.js';
import latticeMethod from '../src/methods/lattice.js';
import mixed from '../src/methods/mixed.js';
import { defaultsFor } from '../src/methods/index.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry } from '../src/core/units.js';
import { area, inside, bbox } from '../src/core/geom.js';
import { lattice } from '../src/core/lattice.js';
import { runPipeline } from '../src/pipeline.js';
import { assign } from '../src/core/assign.js';
import { sectionSVG } from '../src/core/svg.js';

const BW = ['#151515', '#f0f0f0'];
const g = 2, s10 = 10;

function ctx(img, params = {}, tiles = tileSet(BW, s10), method = latticeMethod) {
  const s = { ...plain, shape: 'square', tiles, grout: g, edge: 2, groutAware: false };
  const geo = pieceGeometry(img, s);
  return { s, params: { ...defaultsFor(method), cuts: true, ...params }, W: geo.W, H: geo.H, shape: 'square', sizes: [...new Set(tiles.map((t) => t.size))].sort((a, b) => a - b), sampler: makeSampler(img, geo, s10 + g) };
}

// black above the line x + y = 175 mm, white below (2 px per mm)
const diag = makeRGBA(400, 300, (x, y) => ((x + 0.5) / 2 + (y + 0.5) / 2 < 175 ? [21, 21, 21] : [240, 240, 240]));

export function run() {
  section('core.cuts', 'Square tiles split into halves (diagonal or straight) where two halves match the image better than one tile by more than the cut cost. A half is its half-cell inset by grout/2, so the grout rule holds. Predictions: a sharp diagonal edge gets diagonal cuts along it, a vertical edge through a column of cells straight cuts, a flat image none; the closest pieces stay a grout apart; the cells still tile the same area; the BOM counts two halves per tile.');

  const base = latticeMethod.layout(ctx(diag, { cuts: false }));
  const L = latticeMethod.layout(ctx(diag));
  const cut = L.tiles.filter((t) => t.cut);
  check('diagonal edge: tiles along it are cut diagonally, and only there', L.cutCount > 5 && cut.every((t) => t.cut === 'diag') &&
    cut.every((t) => Math.abs(t.cx + t.cy - 175) < 15), `${L.cutCount} tiles cut into ${cut.length} halves`);
  const gp = tileGaps(L.tiles, 30);
  check('the closest pieces are still exactly the grout apart', Math.abs(gp.min - g) < 1e-6, `${num(gp.min, 6)} mm`);
  const aBase = base.tiles.reduce((u, t) => u + area(t.cell), 0), aCut = L.tiles.reduce((u, t) => u + area(t.cell), 0);
  check('the cells still cover the same area (halves split their cell)', Math.abs(aBase - aCut) < 1e-6 * aBase, `${num(aCut, 2)} of ${num(aBase, 2)} mm²`);
  const half = cut[0];
  const legs = Math.sqrt(2 * area(half.pts));
  check('a diagonal half is a right triangle with legs s − 0.71·g', half.pts.length === 6 && Math.abs(legs - (s10 - (Math.SQRT2 / 2) * g)) < 1e-6, `legs ${num(legs, 4)} mm`);
  check('every piece lies inside its own cell', L.tiles.every((t) => {
    for (let i = 0; i < t.pts.length; i += 2) if (!inside(t.cell, t.pts[i], t.pts[i + 1], 1e-6)) return false;
    return true;
  }));

  // a vertical edge through the middle of a column of cells
  const col = base.tiles[3], xm = col.cx;
  const vert = makeRGBA(400, 300, (x) => ((x + 0.5) / 2 < xm ? [21, 21, 21] : [240, 240, 240]));
  const V = latticeMethod.layout(ctx(vert));
  const vc = V.tiles.filter((t) => t.cut);
  check('vertical edge through a column of cells: that column is cut straight, into left and right halves', vc.length > 10 && vc.every((t) => t.cut === 'straight') &&
    vc.every((t) => { const b = bbox(t.pts); return Math.abs((b.x1 - b.x0) - (s10 - g) / 2) < 1e-6 && Math.abs((b.y1 - b.y0) - s10) < 1e-6; }), `${vc.length} halves`);

  const flat = latticeMethod.layout(ctx(flatRGBA(400, 300, [120, 120, 120])));
  check('a flat image: no cuts', flat.cutCount === 0 && flat.tiles.length === base.tiles.length);

  const counts = [0, 4, 10, 20].map((c) => latticeMethod.layout(ctx(diag, { cutCost: c })).cutCount);
  check('the cut cost controls how many: more cost, no more cuts', counts.every((c, i) => i === 0 || c <= counts[i - 1]) && counts[0] > counts[3],
    `cuts at cost 0 / 4 / 10 / 20: ${counts.join(' / ')}`);

  // Mixed sizes: large tiles can be cut too
  const M = mixed.layout(ctx(diag, {}, [...tileSet(BW, 10), ...tileSet(BW, 22)], mixed));
  check('Mixed sizes: cuts apply to its tiles, and the grout rule still holds', M.cutCount > 0 && Math.abs(tileGaps(M.tiles, 40).min - g) < 1e-6, `${M.cutCount} cut`);

  // pipeline and BOM
  const set = { ...plain, tiles: tileSet(BW, 10), groutAware: false };
  const plan = runPipeline(diag, set, 'lattice', { ...defaultsFor(latticeMethod), cuts: true, dither: 0 });
  const pieces = plan.tiles.length, halves = plan.tiles.filter((t) => t.cut).length;
  const b = plan.bom;
  const want = b.rows.every((r) => {
    const ts = plan.tiles.filter((t) => t.t === r.t);
    const hd = ts.filter((t) => t.cut === 'diag').length, hs = ts.filter((t) => t.cut === 'straight').length;
    return r.placed === ts.length - hd - hs + Math.ceil(hd / 2) + Math.ceil(hs / 2) && r.cutDiag === Math.ceil(hd / 2);
  });
  check('BOM: tiles = whole pieces + ⌈halves / 2⌉ per color and cut', want && b.pieces === pieces && halves > 0,
    `${pieces} pieces (${halves} halves) from ${b.total} tiles; ${b.cutDiag} cut diagonally`);
  check('the plan keeps each piece\'s cut, and black halves fall above the line', plan.tiles.filter((t) => t.cut && t.cx + t.cy < 170).every((t) => t.t === 0));
  const svg = sectionSVG(plan, 0);
  check('templates draw every piece, halves included', (svg.text.split('<g id="tiles"')[1].split('</g>')[0].match(/<path /g) || []).length === plan.sections[0].tiles.length);

  // no cut tile ends up with two halves of one color, dithered or not
  const dith = runPipeline(makeRGBA(400, 300, (x, y) => { const v = ((x + 0.5) / 2 + (y + 0.5) / 2 < 175 ? 60 : 200) + 30 * Math.sin(x / 9); return [v, v, v]; }),
    { ...plain, tiles: tileSet(['#151515', '#555555', '#999999', '#f0f0f0'], 10), groutAware: true, groutColor: '#d0d0d0' }, 'lattice',
    { ...defaultsFor(latticeMethod), cuts: true, cutCost: 0, dither: 1 });
  const byCell = new Map();
  for (const t of dith.tiles) {
    if (!t.cut) continue;
    byCell.set(t.parent, (byCell.get(t.parent) || []).concat(t.t));
  }
  check('dithered, with cuts free: no cut tile has two halves of one color (they are put back whole)', [...byCell.values()].every((ts) => ts.length !== 2 || ts[0] !== ts[1]) &&
    dith.tiles.some((t) => t.cut), `${dith.tiles.filter((t) => t.cut).length} halves; ${dith.notes.find((n) => /put back whole/.test(n)) || 'none put back'}`);

  // border halves: a strip of straight halves where half a pitch is left over
  const P = s10 + g, e = 2;
  let worstMargin = 0, stripOk = true, gapsOk = true, sizesOk = true;
  for (let W = 100; W <= 112.01; W += 0.5) {
    const Lb = lattice('square', s10, g, W, 80, e, { borderHalves: true });
    const leftover = W - 2 * e + g - Math.floor((W - 2 * e + g) / P) * P;
    const strip = Lb.cells.some((c) => c.cut && c.col === Math.floor((W - 2 * e + g) / P));
    if (strip !== leftover >= P / 2 - 1e-9) stripOk = false;
    worstMargin = Math.max(worstMargin, Lb.margins.x - e);
    const ts = Lb.cells.map((c) => ({ ...c.tile, cx: c.cx, cy: c.cy }));
    if (Math.abs(tileGaps(ts, 3 * P).min - g) > 1e-6) gapsOk = false;
    for (const c of Lb.cells.filter((q) => q.cut)) {
      const b = bbox(c.tile.pts), w = b.x1 - b.x0, h = b.y1 - b.y0;
      if (Math.abs(Math.min(w, h) - (s10 - g) / 2) > 1e-6 || Math.abs(Math.max(w, h) - s10) > 1e-6) sizesOk = false;
    }
  }
  check('border halves: a strip exactly where half a pitch or more is left over', stripOk);
  check('border halves: the margin is never more than a quarter pitch beyond the edge gap', worstMargin <= P / 4 + 1e-9, `worst ${num(worstMargin, 3)} mm beyond the edge gap (P/4 = ${P / 4})`);
  check('border halves: the closest pieces are still the grout apart, and each half is (s − g)/2 × s', gapsOk && sizesOk);
  const Lm = lattice('square', s10, g, 106, 106, e, { borderHalves: true });
  check('border halves on both sides of a corner: the corner stays empty (no quarter tiles)', Lm.cells.filter((c) => c.cut).length === 2 * Math.floor((106 - 2 * e + g) / P) &&
    !Lm.cells.some((c) => c.cut && c.row === Math.floor((106 - 2 * e + g) / P) && c.col === Math.floor((106 - 2 * e + g) / P)));
  const pb = runPipeline(flatRGBA(212, 160, [21, 21, 21]), { ...plain, widthMm: 106, tiles: tileSet(BW, 10), groutAware: false }, 'lattice', { ...defaultsFor(latticeMethod), borderHalves: true, dither: 0 });
  const strips = pb.tiles.filter((t) => t.cut === 'straight').length;
  check('border halves through the pipeline: the BOM cuts one tile per two halves', strips > 0 && pb.bom.cutStraight === Math.ceil(strips / 2), `${strips} halves, ${pb.bom.cutStraight} tiles cut`);

  // stock: greedy counts a half as half a tile
  const cells = [0, 1, 2, 3].map(() => ({ target: [0, 0, 0], groutFrac: 0, sizeIdx: 0, area: 1, units: 0.5 }));
  const ty = [{ rgb: [0, 0, 0], sizeIdx: 0, count: 1 }, { rgb: [1, 1, 1], sizeIdx: 0, count: Infinity }];
  const r = assign(cells, ty, { grout: [0.5, 0.5, 0.5], groutAware: false, mode: 'greedy', dither: 0 });
  check('stock (greedy): one black tile in stock gives two black halves, no more', r.type.filter((t) => t === 0).length === 2, `black halves: ${r.type.filter((t) => t === 0).length}`);
}
