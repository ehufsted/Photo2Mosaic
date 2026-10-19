import { section, check, num, noiseRGBA, plain, tileSet } from './runner.js';
import { runPipeline } from '../src/pipeline.js';
import { bom, bomCSV } from '../src/core/bom.js';

export function run() {
  section('core.bom', 'Predictions: placed counts sum to the tile count and to every section\'s counts; the overage rounds up; "to buy" is what the stock lacks; tile area + grout area = the piece.');

  const types = tileSet(['#111111', '#eeeeee', '#c03020', '#2050c0'], 10, [null, 50, null, 20]);
  const s = { ...plain, tiles: types, sectionMm: 60, overage: 10, thickness: 4 };
  const plan = runPipeline(noiseRGBA(80, 60, 5), s, 'lattice', { dither: 0 });
  const b = plan.bom;
  check('placed counts sum to the tile count', b.total === plan.tiles.length, `${b.total} of ${plan.tiles.length}`);
  const secSum = b.sections.reduce((a, sec) => a + sec.counts.reduce((x, [, n]) => x + n, 0), 0);
  check('the sections\' counts sum to the same', secSum === b.total && b.sections.length > 1, `${b.sections.length} sections`);
  const r = b.rows[0];
  check('overage rounds up: 10% on top, never down', b.rows.every((x) => x.withOverage === Math.ceil(x.placed * 1.1 - 1e-9)), `${r.placed} -> ${r.withOverage}`);
  const lim = b.rows.find((x) => x.stock === 20);
  check('to buy = with overage − stock, never negative', b.rows.every((x) => x.toBuy === (x.stock === null ? x.withOverage : Math.max(0, x.withOverage - x.stock))) && lim,
    lim ? `stock 20: placed ${lim.placed}, buy ${lim.toBuy}` : '');
  check('tile area + grout area = the piece', Math.abs(b.tilesArea + b.groutArea - plan.piece.W * plan.piece.H) < 1e-6, `${num(b.groutArea / 100, 1)} cm² of grout`);
  check('grout volume = grout area × thickness', Math.abs(b.groutVolume - b.groutArea * 4) < 1e-6);
  const csv = bomCSV(b).trim().split('\n');
  check('CSV: a header and one row per type placed', csv.length === b.rows.length + 1 && /^number,name/.test(csv[0]), csv[1]);
  const b0 = bom(plan, { overage: 0, thickness: 0 });
  check('no overage: with-overage equals placed', b0.rows.every((x) => x.withOverage === x.placed));
}
