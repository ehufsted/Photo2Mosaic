import { section, check, num, makeRGBA, flatRGBA, plain, tileSet, tileGaps } from './runner.js';
import andamento from '../src/methods/andamento.js';
import { defaultsFor } from '../src/methods/index.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry } from '../src/core/units.js';
import { lattice, tileArea } from '../src/core/lattice.js';
import { runPipeline } from '../src/pipeline.js';

const PAL = ['#222222', '#eeeeee', '#c03020', '#2050c0'];

function ctx(img, shape, params = {}, extra = {}) {
  const s = { ...plain, shape, tiles: tileSet(PAL, 10), grout: 2, edge: 2, ...extra };
  const geo = pieceGeometry(img, s);
  return {
    s, params: { ...defaultsFor(andamento), ...params }, W: geo.W, H: geo.H, shape, sizes: [10],
    sampler: makeSampler(img, geo, 10 + s.grout),
  };
}

// a dark disc of radius 50 mm on light, centred in a 200 × 150 mm piece (2 px/mm)
const R0 = 50, CX = 100, CY = 75;
const disc = makeRGBA(400, 300, (x, y) => (Math.hypot((x + 0.5) / 2 - CX, (y + 0.5) / 2 - CY) < R0 ? [30, 30, 30] : [235, 235, 235]));
const squareAngle = (t) => (((Math.atan2(t.pts[3] - t.pts[1], t.pts[2] - t.pts[0]) * 180) / Math.PI) % 90 + 90) % 90;
const diff90 = (a, b) => { const d = Math.abs(a - b) % 90; return Math.min(d, 90 - d); };

export function run() {
  section('method.andamento', 'Courses are level lines of the distance from the image\'s outlines, (k + ½) pitches out. Predictions on a disc: the guide is found on the rim; tiles near it are turned with it and sit (k + ½)·P from it; tiles cover most of what a lattice would; no gap is below the least gap. Color regions find a two-color boundary. A flat image gets straight rows. Hexagons are refused.');

  const P = 12;
  const L = andamento.layout(ctx(disc, 'square'));
  const g = L.debug.guide;
  const radii = [];
  for (let i = 0; i < g.length; i += 2) radii.push(Math.hypot(g[i] - CX, g[i + 1] - CY));
  radii.sort((a, b) => a - b);
  const med = radii[radii.length >> 1];
  check('disc: the guide is found on the rim', radii.length > 50 && Math.abs(med - R0) < 1.5, `${radii.length / 1} guide px, median radius ${num(med, 2)} mm`);

  let worstA = 0, worstD = 0, n = 0;
  for (const t of L.tiles) {
    if (t.row < 0 || t.row > 1) continue;      // the first two courses, not pool tiles
    const r = Math.hypot(t.cx - CX, t.cy - CY);
    const off = Math.abs(r - R0);
    const k = Math.round(off / P - 0.5);
    if (k > 1) continue;
    n++;
    const tangent = ((Math.atan2(t.cy - CY, t.cx - CX) * 180) / Math.PI + 90 + 360) % 90;
    worstA = Math.max(worstA, diff90(squareAngle(t), tangent));
    worstD = Math.max(worstD, Math.abs(off - (k + 0.5) * P));
  }
  check('disc: tiles in the first two courses are turned with the rim (within 10°)', n > 30 && worstA < 10, `${n} tiles, worst ${num(worstA, 1)}°`);
  check('disc: and sit (k + ½)·P from it (within P/6)', worstD < P / 6, `worst ${num(worstD, 2)} mm off`);

  const lat = lattice('square', 10, 2, L.tiles.length ? 200 : 0, 150, 2).cells.length;
  const cover = L.tiles.length / lat;
  // a deliberately tight disc (radius 5 tiles): every course curves hard, so
  // squares pack looser than a lattice's; measured 83% when this was written
  check('disc: tiles cover at least 80% of what a lattice would', cover >= 0.8, `${L.tiles.length} tiles against ${lat} (${num(100 * cover, 1)}%), ${JSON.stringify(L.counts)}`);
  const gp = tileGaps(L.tiles, 3 * P);
  check('disc: no gap below the least gap (75% of the grout)', gp.min >= 0.75 * 2 - 1e-7, `least ${num(gp.min, 3)} mm`);

  // circles on the same disc
  const Lc = andamento.layout(ctx(disc, 'circle'));
  check('disc, circles: no gap below the least gap, coverage at least 85%', tileGaps(Lc.tiles, 3 * P).min >= 1.5 - 1e-7 && Lc.tiles.length / lat >= 0.85,
    `${Lc.tiles.length} circles (${num((100 * Lc.tiles.length) / lat, 1)}%)`);

  // least gap 1: the full grout everywhere
  const strict = andamento.layout(ctx(disc, 'square', { leastGap: 1 }));
  check('least gap 1: no gap below the full grout', tileGaps(strict.tiles, 3 * P).min >= 2 - 1e-7, `${strict.tiles.length} tiles`);

  // color regions: a red/blue split at x = 100 mm
  const split = makeRGBA(400, 300, (x) => (x < 200 ? [0xc0, 0x30, 0x20] : [0x20, 0x50, 0xc0]));
  const Ls = andamento.layout(ctx(split, 'square', { guide: 'regions' }));
  const xs = [];
  for (let i = 0; i < Ls.debug.guide.length; i += 2) xs.push(Ls.debug.guide[i]);
  xs.sort((a, b) => a - b);
  const mx = xs[xs.length >> 1];
  check('color regions: the guide is the red/blue boundary (within a pixel)', xs.length > 20 && Math.abs(mx - 100) <= Ls.debug.guidePx, `${xs.length} px, median x ${num(mx, 2)} mm, pixel ${num(Ls.debug.guidePx, 2)} mm`);
  const vertical = Ls.tiles.filter((t) => t.row === 0);
  check('color regions: the first courses run along it, vertically', vertical.length > 10 && vertical.every((t) => diff90(squareAngle(t), 0) < 5 && Math.abs(Math.abs(t.cx - 100) - P / 2) < 1.5),
    `${vertical.length} tiles in course 0`);

  // a flat image: straight rows, the lattice's count
  const flat = andamento.layout(ctx(flatRGBA(400, 300, [120, 120, 120]), 'square'));
  check('flat image: straight rows, within 2% of the lattice\'s count', Math.abs(flat.tiles.length - lat) <= 0.02 * lat && /no guide lines/.test(flat.notes.join(' ')),
    `${flat.tiles.length} vs ${lat}`);

  // straight-rows background
  const Lr = andamento.layout(ctx(disc, 'square', { background: 'rows', outline: 2 }));
  const farTiles = Lr.tiles.filter((t) => t.row >= 2 && Math.abs(Math.hypot(t.cx - CX, t.cy - CY) - R0) > 3 * P);
  check('straight rows: tiles beyond the outline courses are unturned', farTiles.length > 20 && farTiles.every((t) => diff90(squareAngle(t), 0) < 1e-6), `${farTiles.length} tiles in rows`);
  check('straight rows: no gap below the least gap', tileGaps(Lr.tiles, 3 * P).min >= 1.5 - 1e-7);

  // dense edges (stripes 4 mm apart): no room for a course, yet the piece is still tiled
  const stripes = makeRGBA(400, 300, (x, y) => { const v = 127 + 120 * Math.sin((y / 2 + 12 * Math.sin(x / 40)) / 4); return [v, v, v]; });
  const Lw = andamento.layout(ctx(stripes, 'square'));
  check('edges too dense for a course: gap filling still tiles the piece (at least half a lattice)', Lw.tiles.length >= 0.5 * lat && tileGaps(Lw.tiles, 3 * P).min >= 1.5 - 1e-7,
    `${Lw.tiles.length} tiles against ${lat}; ${Lw.notes.join('; ')}`);

  let threw = '';
  try { andamento.layout(ctx(disc, 'hexagon')); } catch (e) { threw = e.message; }
  check('hexagons are refused with a reason', /squares and circles/.test(threw), threw);

  // through the pipeline
  const set = { ...plain, tiles: tileSet(PAL, 10), groutAware: false };
  const a = runPipeline(disc, set, 'andamento', defaultsFor(andamento));
  const b = runPipeline(disc, set, 'andamento', defaultsFor(andamento));
  check('pipeline: deterministic', JSON.stringify(a) === JSON.stringify(b), `${a.tiles.length} tiles`);
  const gs = a.stats.gaps;
  check('pipeline: gap stats for a course layout; the smallest is at least the least gap, the median about the grout', gs && gs.min >= 1.5 - 1e-6 && gs.median >= 2 - 1e-6 && gs.median < 2 * 2,
    gs ? `min ${num(gs.min, 2)}, median ${num(gs.median, 2)}, 90% ${num(gs.p90, 2)} mm` : 'none');
  const inside = a.tiles.filter((t) => Math.hypot(t.cx - CX, t.cy - CY) < R0 - P);
  check('pipeline: tiles inside the disc are the dark color', inside.length > 10 && inside.every((t) => t.t === 0), `${inside.length} inside`);
  const latShare = lattice('square', 10, 2, 200, 150, 2).cells.length * 100 / (200 * 150);
  const areaShare = a.tiles.reduce((u, t) => u + tileArea('square', t.size), 0) / (200 * 150);
  check('pipeline: tiles cover at least 80% of the area a lattice\'s would', areaShare >= 0.8 * latShare, `${num(100 * areaShare, 1)}% of the piece, lattice ${num(100 * latShare, 1)}%`);
}
