import { section, check, num, flatRGBA, grayRamp, noiseRGBA, plain, tileSet, tileGaps } from './runner.js';
import { runPipeline } from '../src/pipeline.js';
import { toMm } from '../src/core/units.js';
import { hexToLinear, luminance } from '../src/core/color.js';
import { SHAPES } from '../src/core/lattice.js';

const PAL = ['#111111', '#555555', '#999999', '#dddddd', '#c03020', '#2050c0'];
const a0notes = (img) => runPipeline(img, { ...plain, tiles: tileSet(PAL, 10) }, 'lattice', { dither: 0 }).notes.join(' ');

export function run() {
  section('pipeline', 'End to end. Predictions: a flat image in one of the palette colors is laid in that color alone, whether or not matching knows the grout (when the grout is that color too); the same input gives the same plan; a plan made in inches is the plan made in the equivalent mm; a gray ramp gets lighter tiles to the right; types switched off never appear.');

  const flat = flatRGBA(60, 40, [0xc0, 0x30, 0x20]);
  for (const shape of SHAPES) {
    const p = runPipeline(flat, { ...plain, shape, tiles: tileSet(PAL, 10) }, 'lattice', { dither: 0.5 });
    check(`${shape}: a flat red image is all red tiles, ΔE ≈ 0`, p.tiles.every((t) => t.t === 4) && p.stats.maxDE < 0.05, `${p.tiles.length} tiles, max ΔE ${num(p.stats.maxDE, 4)}`);
    const gp = tileGaps(p.tiles, 3 * (10 + plain.grout));
    check(`${shape}: the plan's closest tiles are the grout apart`, Math.abs(gp.min - plain.grout) < 1e-3, `${num(gp.min, 4)} mm`);
  }
  const aware = runPipeline(flat, { ...plain, groutAware: true, groutColor: '#c03020', tiles: tileSet(PAL, 10) }, 'lattice', { dither: 0 });
  check('grout-aware with grout of the same color: still all red, ΔE ≈ 0', aware.tiles.every((t) => t.t === 4) && aware.stats.maxDE < 0.05);
  const light = runPipeline(flatRGBA(60, 40, [0x55, 0x55, 0x55]), { ...plain, groutAware: true, groutColor: '#ffffff', tiles: tileSet(PAL, 10) }, 'lattice', { dither: 0 });
  const darker = light.tiles.filter((t) => t.t === 0).length;
  check('grout-aware over white grout: a #555 image takes the darker #111 tile, the grout lightens it', darker === light.tiles.length, `${darker} of ${light.tiles.length}`);

  const black = runPipeline(flatRGBA(60, 40, [0, 0, 0]), { ...plain, groutAware: true, groutColor: '#ffffff', tiles: tileSet(PAL, 10) }, 'lattice', { dither: 0 });
  check('a black image over white grout says the grout puts it out of reach', /darker in the image than any tile can look with this grout/.test(black.notes.join(' ')), black.notes.join('; '));
  check('a reachable image raises no such note', !/out of reach|any tile can look/.test(a0notes(flat)));

  const noise = noiseRGBA(90, 60, 11);
  const s = { ...plain, tiles: tileSet(PAL, 10), sectionMm: 50 };
  const a = runPipeline(noise, s, 'lattice', { dither: 0.6 });
  const b = runPipeline(noise, s, 'lattice', { dither: 0.6 });
  check('deterministic: two runs give identical plans', JSON.stringify(a) === JSON.stringify(b), `${a.tiles.length} tiles`);
  const inch = runPipeline(noise, { ...s, widthMm: toMm(200 / 25.4, 'in'), grout: toMm(2 / 25.4, 'in'), edge: toMm(2 / 25.4, 'in'), sectionMm: toMm(50 / 25.4, 'in'),
    tiles: tileSet(PAL, toMm(10 / 25.4, 'in')) }, 'lattice', { dither: 0.6 });
  check('inches: the same piece entered in inches gives the same tiles', inch.tiles.length === a.tiles.length && inch.tiles.every((t, i) => t.t === a.tiles[i].t));

  const ramp = runPipeline(grayRamp(200, 50), { ...plain, tiles: tileSet(PAL.slice(0, 4), 10) }, 'lattice', { dither: 0 });
  const cols = new Map();
  for (const t of ramp.tiles) {
    const k = Math.round(t.cx);
    const L = luminance(...hexToLinear(ramp.types[t.t].hex));
    cols.set(k, (cols.get(k) || []).concat(L));
  }
  const means = [...cols.keys()].sort((x, y) => x - y).map((k) => cols.get(k).reduce((u, v) => u + v, 0) / cols.get(k).length);
  check('gray ramp, no dither: each column is at least as light as the one before', means.every((m, i) => i === 0 || m >= means[i - 1] - 1e-12),
    means.map((m) => num(m, 2)).join(' '));

  const off = tileSet(PAL, 10);
  off[4].use = false;
  const po = runPipeline(flat, { ...plain, tiles: off }, 'lattice', { dither: 0 });
  check('a type switched off never appears (the red image goes to its nearest other)', po.tiles.every((t) => t.t !== 4), `type used: #${po.types[po.tiles[0].t].num}`);

  const lim = tileSet(PAL, 10, [null, null, null, null, 30, null]);
  const pl = runPipeline(flat, { ...plain, tiles: lim }, 'lattice', { dither: 0 });
  const reds = pl.tiles.filter((t) => t.t === 4).length;
  check('30 red tiles in stock on an all-red image: exactly 30 red, none beyond stock', reds === 30 && pl.stats.over === 0, `${reds} red, ${pl.stats.over} beyond`);

  const big = runPipeline(noise, { ...plain, tiles: [...tileSet(PAL, 10), ...tileSet(['#999999'], 22, [4])] }, 'lattice', { dither: 0.6 });
  check('Regular lattice with a count only on an unlaid 22 mm type: still dithers, no stock note',
    !/does not dither/.test(big.notes.join(' ')) && big.stats.assignMode === 'nearest', `${big.stats.assignMode}; ${big.notes.join('; ')}`);

  const mix = runPipeline(flatRGBA(60, 40, [0x99, 0x99, 0x99]), { ...plain, tiles: [...tileSet(PAL, 10), ...tileSet(['#999999'], 22)] }, 'mixed', { flat: 6, dither: 0 });
  const bigs = mix.tiles.filter((t) => t.size === 22);
  check('mixed sizes end to end: large tiles take only the large type', bigs.length > 0 && bigs.every((t) => t.t === 6) &&
    mix.tiles.filter((t) => t.size === 10).every((t) => t.t < 6), `${bigs.length} large of ${mix.tiles.length}`);
  check('every tile is in a section listed in the plan', a.sections.reduce((u, sec) => u + sec.tiles.length, 0) === a.tiles.length);
}
