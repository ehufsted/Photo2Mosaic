import { section, check, makeRGBA, plain, tileSet } from './runner.js';
import { runPipeline, planJSON, PLAN_VERSION } from '../src/pipeline.js';
import { defaultsFor, byId } from '../src/methods/index.js';
import { createMask, paintStroke } from '../src/core/regions.js';
import { pieceGeometry } from '../src/core/units.js';

// shapes with edges (for the course methods) and areas of flat color (for Mixed sizes)
const img = makeRGBA(300, 200, (x, y) => {
  if (Math.hypot(x - 110, y - 100) < 55) return [40, 50, 160];
  if (x > 200 && y > 40 && y < 160) return [200, 60, 40];
  return [220, 215, 200];
});
const PAL = ['#283296', '#c83c28', '#dcd7c8', '#202020', '#808080'];
const base = { ...plain, widthMm: 300, tiles: tileSet(PAL, 10), groutColor: '#b9b4aa', groutAware: true };
const withBig = { ...base, tiles: [...tileSet(PAL, 10), ...tileSet(['#dcd7c8', '#283296'], 22)] };
const params = (id, extra = {}) => ({ ...defaultsFor(byId(id)), ...extra });
const recolor = (s) => ({ ...s, groutColor: '#303030', tiles: s.tiles.map((t, i) => (i === 1 ? { ...t, hex: '#e0a040' } : t)) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function run() {
  section('pipeline.cache', 'The worker keeps the toned image, sampler and layout between runs (pipeline.js, prepareLayout). Predictions: every cached plan is the plan made from scratch; a color-only change (grout color, a tile color) keeps the layout unless the layout reads colors (Mixed sizes, cut tiles, color-region guides); Dither keeps it; a grout width, a tone or a new image object does not; a subject region reaches the layout only with its own layout method (or cut costs).');

  const cases = [
    ['lattice', base, params('lattice'), true],
    ['lattice, cut tiles', base, params('lattice', { cuts: true }), false],
    ['mixed', withBig, params('mixed'), false],
    ['andamento, edges', base, params('andamento'), true],
    ['andamento, color regions', base, params('andamento', { guide: 'regions' }), false],
    ['flowLines', base, params('flowLines'), true],
  ];
  for (const [label, s, p, keeps] of cases) {
    const id = label.split(',')[0];
    const cache = {};
    runPipeline(img, s, id, p, { cache });
    const lay = cache.layout.value;
    const got = runPipeline(img, recolor(s), id, p, { cache });
    const fresh = runPipeline(img, recolor(s), id, p);
    check(`${label}: after a color change, the cached plan is the plan made from scratch`, same(got, fresh), `${got.tiles.length} tiles`);
    check(`${label}: a color change ${keeps ? 'keeps the layout' : 'lays the tiles again'}`, (cache.layout.value === lay) === keeps);
  }

  const cache = {};
  const p0 = params('lattice', { dither: 0 });
  runPipeline(img, base, 'lattice', p0, { cache });
  const lay = cache.layout.value, sampler = cache.sampler.value;
  const dith = runPipeline(img, base, 'lattice', { ...p0, dither: 0.8 }, { cache });
  check('Dither keeps the layout, and gives the plan made from scratch', cache.layout.value === lay && same(dith, runPipeline(img, base, 'lattice', { ...p0, dither: 0.8 })));
  runPipeline(img, { ...base, grout: 3 }, 'lattice', p0, { cache });
  check('a grout width lays again', cache.layout.value !== lay);
  const lay2 = cache.layout.value;
  runPipeline(img, { ...base, grout: 3, gamma: 1.4 }, 'lattice', p0, { cache });
  check('a tone makes a new sampler and lays again', cache.sampler.value !== sampler && cache.layout.value !== lay2);
  const lay3 = cache.layout.value;
  runPipeline({ ...img, data: img.data.slice() }, { ...base, grout: 3, gamma: 1.4 }, 'lattice', p0, { cache });
  check('a new image object starts again (the image is compared by identity)', cache.layout.value !== lay3);

  // the subject region
  const R = pieceGeometry(img, base).imageRect;
  const m1 = paintStroke(createMask(300, 200), R, [110, 100], 60, 1);
  const m2 = paintStroke(createMask(300, 200), R, [110, 100], 40, 1);
  const reg = (mask, subjectMethod = null) => ({ ...base, regions: { on: true, mask, priority: 3, subjectMethod, subjectParams: params('andamento') } });
  const rc = {};
  runPipeline(img, reg(m1), 'lattice', p0, { cache: rc });
  let l = rc.layout.value;
  runPipeline(img, reg(m2), 'lattice', p0, { cache: rc });
  check('a repainted region with no layout of its own keeps the layout', rc.layout.value === l);
  runPipeline(img, reg(m1, 'andamento'), 'lattice', p0, { cache: rc });
  l = rc.layout.value;
  const got = runPipeline(img, reg(m2, 'andamento'), 'lattice', p0, { cache: rc });
  check('with its own layout, a repainted region lays again, as from scratch', rc.layout.value !== l && same(got, runPipeline(img, reg(m2, 'andamento'), 'lattice', p0)));
  const l2 = rc.layout.value;
  runPipeline(img, reg({ ...m2, data: m2.data.slice() }, 'andamento'), 'lattice', p0, { cache: rc });
  check('...but the same region in a fresh copy (as every run sends it) keeps it', rc.layout.value === l2);

  // Plan JSON
  const plan = runPipeline(img, base, 'andamento', params('andamento'));
  const o = JSON.parse(planJSON(plan));
  check('Plan JSON: versioned, every tile, without the Guides view\'s data', o.version === PLAN_VERSION && o.format === 'Photo2Mosaic plan' && o.tiles.length === plan.tiles.length && !('debug' in o) && 'debug' in plan,
    `${Object.keys(o).length} keys`);
}
