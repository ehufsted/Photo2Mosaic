import { section, check, num, makeRGBA, plain } from './runner.js';
import { extractPalette } from '../src/core/palette.js';
import { hexToLinear, rgbToOKLab, deltaE, mixLinear } from '../src/core/color.js';
import { runPipeline } from '../src/pipeline.js';
import { defaultsFor, byId } from '../src/methods/index.js';
import { tileArea, cellArea } from '../src/core/lattice.js';

const dE = (a, b) => deltaE(rgbToOKLab(...hexToLinear(a)), rgbToOKLab(...hexToLinear(b)));

// three flat regions: 50% red, 30% blue, 20% cream
const three = makeRGBA(200, 100, (x) => (x < 100 ? [192, 48, 32] : x < 160 ? [32, 80, 192] : [232, 218, 180]));
const HEX = ['#c03020', '#2050c0', '#e8dab4'];

export function run() {
  section('core.palette', 'N colors from the image by k-means in OKLab (seeded, so repeatable). Predictions: three flat regions give their three colors and their shares; asking for more colors than the image has gives only those; allowing for the grout makes tile + grout look like the cluster.');

  const p = extractPalette(three, 3);
  check('three flat regions: their colors, largest share first', p.length === 3 && p.every((q, i) => dE(q.hex, HEX[i]) < 1),
    p.map((q) => `${q.hex} ${num(100 * q.share, 0)}%`).join(', '));
  check('and their shares (50 / 30 / 20%, within 2 points)', Math.abs(p[0].share - 0.5) < 0.02 && Math.abs(p[1].share - 0.3) < 0.02 && Math.abs(p[2].share - 0.2) < 0.02);
  const more = extractPalette(three, 6);
  check('asking for 6 from an image of 3 colors gives no duplicates', new Set(more.map((q) => q.hex)).size === more.length && more.length <= 3, `${more.length} colors`);
  check('repeatable: the same image gives the same palette', JSON.stringify(extractPalette(three, 3)) === JSON.stringify(p));

  // allowing for the grout
  const grout = hexToLinear('#ffffff'), f = 0.25;
  const g = extractPalette(three, 3, { grout, groutFrac: f });
  check('allowing for white grout at 25%: each tile, mixed with the grout, looks like its cluster within 2 ΔE, or is flagged out of reach', g.every((q, i) => q.clipped ||
    deltaE(rgbToOKLab(...mixLinear(hexToLinear(q.hex), grout, f)), rgbToOKLab(...hexToLinear(p[i].hex))) <= 2.01),
    `${g.filter((q) => q.clipped).length} clipped; tiles ${g.map((q) => q.hex).join(', ')}`);
  check('and the tiles come out darker than the clusters (white grout lightens them)', g.every((q, i) => rgbToOKLab(...hexToLinear(q.hex))[0] <= rgbToOKLab(...hexToLinear(p[i].hex))[0] + 1e-9));

  // end to end: a palette from the image lays the image with ΔE ≈ 0
  const tiles = p.map((q, i) => ({ name: `Image ${i + 1}`, hex: q.hex, size: 10, count: null, use: true }));
  const plan = runPipeline(three, { ...plain, tiles, groutAware: false }, 'lattice', { ...defaultsFor(byId('lattice')), dither: 0 });
  check('a tile set from the palette lays a flat-region image with mean ΔE under 1', plan.stats.meanDE < 1, `mean ΔE ${num(plan.stats.meanDE, 2)}`);
  // allowing for the grout, end to end: the default grey grout, at the share of
  // the cell it really takes (10 mm tiles, 2 mm grout: 1 − 100/144)
  const gHex = '#b9b4aa', share = 1 - tileArea('square', 10) / cellArea('square', 10, 2);
  const allow = extractPalette(three, 3, { grout: hexToLinear(gHex), groutFrac: share });
  const set = (pal) => ({ ...plain, tiles: pal.map((q, i) => ({ name: `T${i}`, hex: q.hex, size: 10, count: null, use: true })), groutAware: true, groutColor: gHex });
  const lat0 = { ...defaultsFor(byId('lattice')), dither: 0 };
  const withAllow = runPipeline(three, set(allow), 'lattice', lat0).stats.meanDE;
  const without = runPipeline(three, set(p), 'lattice', lat0).stats.meanDE;
  check('allowing for the grout, end to end (grey grout, grout-aware matching): closer than the plain palette', withAllow < without,
    `mean ΔE ${num(withAllow, 2)} allowing for it, ${num(without, 2)} without; ${allow.filter((q) => q.clipped).length} of 3 clipped`);
}
