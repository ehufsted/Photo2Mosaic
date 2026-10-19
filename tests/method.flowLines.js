import { section, check, num, makeRGBA, flatRGBA, plain, tileSet, tileGaps } from './runner.js';
import flowLines, { D_TEST } from '../src/methods/flowLines.js';
import { defaultsFor } from '../src/methods/index.js';
import { makeSampler } from '../src/core/sample.js';
import { pieceGeometry } from '../src/core/units.js';
import { lattice } from '../src/core/lattice.js';
import { pointSeg } from '../src/core/geom.js';
import { blendedField } from '../src/core/streamlines.js';
import { generateSample } from '../src/app/samples.js';
import { runPipeline } from '../src/pipeline.js';

const PAL = ['#222222', '#eeeeee', '#c03020', '#2050c0'];
const P = 12, CX = 100, CY = 75;

function ctx(img, shape, params = {}, extra = {}) {
  const s = { ...plain, shape, tiles: tileSet(PAL, 10), grout: 2, edge: 2, ...extra };
  const geo = pieceGeometry(img, s);
  return { s, params: { ...defaultsFor(flowLines), ...params }, W: geo.W, H: geo.H, shape, sizes: [10], sampler: makeSampler(img, geo, 12) };
}

// brightness rising with the distance from the centre: the field's lines are circles
const radial = makeRGBA(400, 300, (x, y) => { const v = Math.min(255, Math.hypot((x + 0.5) / 2 - CX, (y + 0.5) / 2 - CY) * 2.2); return [v, v, v]; });
// wavy stripes: lines that bend
const wavy = makeRGBA(400, 300, (x, y) => { const v = 127 + 120 * Math.sin((y / 2 + 12 * Math.sin(x / 40)) / 4); return [v, v, v]; });
const squareAngle = (t) => (((Math.atan2(t.pts[3] - t.pts[1], t.pts[2] - t.pts[0]) * 180) / Math.PI) % 90 + 90) % 90;
const diff90 = (a, b) => { const d = Math.abs(a - b) % 90; return Math.min(d, 90 - d); };

/** Distance from a point to a flat polyline. */
function toLine(pts, x, y) {
  let d = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) d = Math.min(d, pointSeg(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
  return d;
}

export function run() {
  section('method.flowLines', 'Evenly spaced streamlines of the image\'s direction field, a pitch apart, with tiles along them. Predictions on concentric circles: squares are turned with the circles; each tile sits about a pitch from the nearest other line; no orbit is traced twice. A flat image gives straight rows at the flat-area angle. No gap is below the least gap. The d_test sweep reports coverage against how close lines may run.');

  const L = flowLines.layout(ctx(radial, 'square'));
  // (a) every course tile is turned with its own line, measured on the line's
  // nearest segment
  let worstLine = 0, n = 0;
  for (const t of L.tiles) {
    if (t.row < 0) continue;
    const c = L.debug.courses[t.row].pts;
    let best = Infinity, dir = 0;
    for (let i = 0; i + 3 < c.length; i += 2) {
      const d = pointSeg(t.cx, t.cy, c[i], c[i + 1], c[i + 2], c[i + 3]);
      if (d < best) { best = d; dir = (Math.atan2(c[i + 3] - c[i + 1], c[i + 2] - c[i]) * 180) / Math.PI; }
    }
    n++;
    worstLine = Math.max(worstLine, diff90(squareAngle(t), ((dir % 90) + 90) % 90));
  }
  check('every course tile is turned with its own line (within 3°)', n > 80 && worstLine < 3, `${n} tiles, worst ${num(worstLine, 2)}°`);
  // (b) the lines are the circles where the field is clean: beyond 4 pitches of
  // the cone's tip (nearer, the 2-tile field smoothing averages gradients from
  // every side and the field fades to the flat angle) and inside 90 mm (beyond,
  // the image is clipped to white)
  let worst = 0, m = 0;
  for (const t of L.tiles) {
    const r = Math.hypot(t.cx - CX, t.cy - CY);
    if (t.row < 0 || r < 4 * P || r > 90) continue;
    m++;
    const tangent = ((Math.atan2(t.cy - CY, t.cx - CX) * 180) / Math.PI + 90 + 360) % 90;
    worst = Math.max(worst, diff90(squareAngle(t), tangent));
  }
  check('circles: where the field is clean, squares are turned with the circles (within 6°)', m > 30 && worst < 6, `${m} tiles, worst ${num(worst, 1)}°`);

  const courses = L.debug.courses;
  const near = [];
  for (const t of L.tiles) {
    if (t.row < 0) continue;
    let d = Infinity;
    courses.forEach((c, j) => { if (j !== t.row) d = Math.min(d, toLine(c.pts, t.cx, t.cy)); });
    if (isFinite(d)) near.push(d);
  }
  near.sort((a, b) => a - b);
  const med = near[near.length >> 1];
  check('circles: the median distance from a tile to the nearest other line is a pitch (within 10%)', Math.abs(med - P) < 0.1 * P, `median ${num(med, 2)} mm, P ${P}`);

  // no orbit traced twice: along each line, points far apart along the line are not close in space
  let doubled = 0;
  const dT = D_TEST * P;
  for (const c of courses) {
    const p = c.pts, cum = [0];
    for (let i = 2; i < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    for (let i = 0; i < cum.length; i += 3) {
      for (let j = i + 3; j < cum.length; j += 3) {
        if (cum[j] - cum[i] > 4 * dT && Math.hypot(p[2 * i] - p[2 * j], p[2 * i + 1] - p[2 * j + 1]) < 0.5 * dT) doubled++;
      }
    }
  }
  check('circles: no line runs back over itself (no orbit traced twice)', doubled === 0, `${doubled} close returns over ${courses.length} lines`);
  const gp = tileGaps(L.tiles, 3 * P);
  check('circles: no gap below the least gap (75% of the grout)', gp.min >= 1.5 - 1e-7, `least ${num(gp.min, 3)} mm`);

  const lat = lattice('square', 10, 2, 200, 150, 2).cells.length;
  const flat = flowLines.layout(ctx(flatRGBA(400, 300, [120, 120, 120]), 'square', { flatAngle: 0 }));
  check('flat image, angle 0: straight horizontal rows, within 2% of the lattice\'s count', Math.abs(flat.tiles.length - lat) <= 0.02 * lat &&
    flat.tiles.every((t) => diff90(squareAngle(t), 0) < 1e-6), `${flat.tiles.length} vs ${lat}`);
  const flat30 = flowLines.layout(ctx(flatRGBA(400, 300, [120, 120, 120]), 'square', { flatAngle: 30 }));
  const on30 = flat30.tiles.filter((t) => t.row >= 0);
  check('flat image, angle 30°: every course tile is turned 30°', on30.length > 100 && on30.every((t) => diff90(squareAngle(t), 30) < 0.5), `${on30.length} tiles`);

  const Lc = flowLines.layout(ctx(wavy, 'circle'));
  check('wavy stripes, circles: no gap below the least gap', tileGaps(Lc.tiles, 3 * P).min >= 1.5 - 1e-7, `${Lc.tiles.length} circles`);

  // a small subject on a plain backdrop with a gentle, clean vignette
  // (light falling off by 25 levels toward the corners). Noise alone is
  // harmless: smoothed, it has no direction, so coherence fades it to the flat
  // angle. A vignette is faint but coherent, and with a subject this small the
  // image's 90th-percentile energy IS the vignette, so it once steered the lines
  // into its contours. Measured against the strongest edge, it is flat.
  // 600 × 450 mm, a 15 mm dot: small next to the piece and the field smoothing
  const logo = makeRGBA(600, 450, (x, y) => {
    const mx = x + 0.5, my = y + 0.5;
    const vig = 245 - 25 * (((mx - 300) / 300) ** 2 + ((my - 225) / 225) ** 2) / 2;
    const v = Math.hypot(mx - 90, my - 90) < 15 ? 30 : vig;
    return [v, v, v];
  });
  const offShare = (flatPct) => {
    const Ll = flowLines.layout(ctx(logo, 'square', { flatAngle: 0, flat: flatPct }, { widthMm: 600 }));
    let lenAll = 0, lenOff = 0;
    for (const c of Ll.debug.courses) {
      for (let q = 0; q + 3 < c.pts.length; q += 2) {
        const mx = (c.pts[q] + c.pts[q + 2]) / 2, my = (c.pts[q + 1] + c.pts[q + 3]) / 2;
        if (Math.hypot(mx - 90, my - 90) < 15 + 4 * P) continue;
        const dx = c.pts[q + 2] - c.pts[q], dy = c.pts[q + 3] - c.pts[q + 1], L = Math.hypot(dx, dy);
        const a = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI) % 180;
        lenAll += L;
        if (Math.min(a, 180 - a) > 5) lenOff += L;
      }
    }
    return { lenAll, share: lenOff / lenAll };
  };
  // (the LINES' directions, mod 180°: squares look the same turned 90°, so their
  // angles cannot tell a horizontal row from a vertical contour)
  const atDefault = offShare(1);
  check('small subject on a softly shaded backdrop: lines on the backdrop are flat-angle rows (95% of their length within 5°)', atDefault.lenAll > 5000 && atDefault.share <= 0.05,
    `${num(100 * atDefault.share, 1)}% of ${num(atDefault.lenAll, 0)} mm more than 5° off horizontal at Flat below 1%`);
  // Flat below is in control: soft stripes (25 levels, period 25 mm) beside the
  // dot are middling structure, about a tenth of the dot's edge energy. At 0.1%
  // they count as image; at 10% they are flat.
  const stripes = makeRGBA(600, 450, (x, y) => {
    const v = Math.hypot(x + 0.5 - 90, y + 0.5 - 90) < 15 ? 30 : 200 + 25 * Math.sin((y + 0.5) / 4);
    return [v, v, v];
  });
  const share = (flatPct) => {
    const c = ctx(stripes, 'square', {}, { widthMm: 600 }), S = c.sampler, k = S.pxPerMm;
    const F = blendedField(S, { rGradient: 5 * k, rTensor: 20 * k, flatAngle: 0, flat: flatPct / 100 });
    let n = 0, on = 0;
    for (let y = 0; y < F.h; y++) {
      for (let x = 0; x < F.w; x++) {
        if (Math.hypot((x + 0.5) / k - 90, (y + 0.5) / k - 90) < 80) continue;
        n++; if (F.strength[y * F.w + x] > 0.5) on++;
      }
    }
    return on / n;
  };
  const at01 = share(0.1), at10 = share(10);
  check('Flat below is in control: soft stripes count as image at 0.1% and as flat at 10%', at01 > 0.9 && at10 < 0.1,
    `stripes following the image: ${num(100 * at01, 0)}% at 0.1%, ${num(100 * at10, 0)}% at 10%`);

  // compact courses: main flow lines and courses parallel to them
  const sphere = generateSample('sphere').color;
  const follow = flowLines.layout(ctx(sphere, 'square'));
  const compact = flowLines.layout(ctx(sphere, 'square', { courses: 'compact' }));
  check('compact courses: the sphere holds at least 10 points more of a full lattice than following the field', compact.tiles.length >= follow.tiles.length + 0.1 * 256,
    `${compact.tiles.length} against ${follow.tiles.length} (lattice 256; measured 216 against 167 when written)`);
  check('compact courses: no gap below the least gap, and the main lines are shown as guides', tileGaps(compact.tiles, 3 * P).min >= 1.5 - 1e-7 &&
    compact.debug.guide && compact.debug.guide.length > 20 && /main lines/.test(compact.notes.join(' ')), compact.notes.find((t) => /main lines/.test(t)));
  const cf = flowLines.layout(ctx(flatRGBA(400, 300, [120, 120, 120]), 'square', { courses: 'compact' }));
  check('compact courses on a flat image: horizontal rows (within 3°; the field bends a little at the border), within 3% of the lattice count', Math.abs(cf.tiles.length - lat) <= 0.03 * lat &&
    cf.tiles.filter((t) => t.row >= 0).every((t) => diff90(squareAngle(t), 0) < 3), `${cf.tiles.length} vs ${lat}; off: ${cf.tiles.filter((t) => t.row >= 0 && diff90(squareAngle(t), 0) >= 3).map((t) => `(${num(t.cx, 0)},${num(t.cy, 0)}) row ${t.row} ${num(diff90(squareAngle(t), 0), 1)}°`).join(" ")}`);
  check('compact courses: deterministic', JSON.stringify(flowLines.layout(ctx(sphere, 'square', { courses: 'compact' })).tiles) === JSON.stringify(compact.tiles));

  // the sweep
  for (const img of [['circles', radial], ['wavy', wavy]]) {
    const rows = [];
    let best = 0, atDefault = 0;
    for (const f of [0.5, 0.7, 0.85, 0.9, 0.95, 1.0]) {
      const Ls = flowLines.layout(ctx(img[1], 'square', { dTest: f }));
      const cover = Ls.tiles.length / lat;
      best = Math.max(best, cover);
      if (Math.abs(f - D_TEST) < 1e-9) atDefault = cover;
      rows.push(`${f}: ${num(100 * cover, 0)}% (${Ls.counts.dropped} open, ${Ls.counts.pooled} in gaps)`);
    }
    check(`d_test sweep, ${img[0]}: the default (${D_TEST}) is within 3 points of the best coverage`, atDefault >= best - 0.03, rows.join(' · '));
  }

  let threw = '';
  try { flowLines.layout(ctx(radial, 'triangle')); } catch (e) { threw = e.message; }
  check('triangles are refused with a reason', /squares and circles/.test(threw), threw);

  const set = { ...plain, tiles: tileSet(PAL, 10) };
  const a = runPipeline(radial, set, 'flowLines', defaultsFor(flowLines));
  const b = runPipeline(radial, set, 'flowLines', defaultsFor(flowLines));
  check('pipeline: deterministic', JSON.stringify(a) === JSON.stringify(b), `${a.tiles.length} tiles`);
  const red = runPipeline(flatRGBA(400, 300, [0xc0, 0x30, 0x20]), set, 'flowLines', defaultsFor(flowLines));
  check('pipeline: a flat red image is all red', red.tiles.every((t) => t.t === 2) && red.stats.maxDE < 0.05);
}
