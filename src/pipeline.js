// The whole chain, DOM-free: pixels + settings -> a mosaic plan.
// worker.js wraps it; the harness calls it directly.
//
//   tone -> piece geometry -> the method's layout -> each tile's target (the
//   image's mean over its cell) -> colors (core/assign.js) -> stats, sections,
//   bill of materials
//
// THE PLAN is what everything downstream reads (preview, number map, printouts,
// SVG): it holds no pixels, only geometry in mm and type numbers, so it can be
// rendered at any scale and exported as-is.
//
//   { piece: {W, H}, imageRect, shape, grout: {width, hex}, edge,
//     types: [{num, name, hex, size, count, use}]   the WHOLE set, numbered 1..
//     tiles: [{kind, pts | cx,cy,r, cx, cy, size, t, over, dE, sec, target}]
//            t: index into types; target: the image's mean over the cell, hex
//     sections: [{label, row, col, tiles: [indices]}],
//     bom, stats, notes, method }

import { DEFAULTS, applyTone, pieceGeometry } from './core/units.js';
import { makeSampler } from './core/sample.js';
import { assign } from './core/assign.js';
import { hexToLinear, linearToHex } from './core/color.js';
import { sizesInUse, sizeIndex, hasLimits } from './core/tiles.js';
import { area } from './core/geom.js';
import { bom } from './core/bom.js';
import { byId } from './methods/index.js';
import { tileGap } from './core/courses.js';

/**
 * @param {{width,height,data}} rgba
 * @param {object} settings   units.DEFAULTS
 * @param {string|object} methodId  a registered method's id, or a method object
 *   itself (the harness drives core/courses.js through one before any real
 *   method uses it)
 * @param {object} params     the method's own
 * @param {{onProgress?:(stage:string)=>void}} opts
 */
export function runPipeline(rgba, settings, methodId, params, opts = {}) {
  const s = { ...DEFAULTS, ...settings };
  const progress = opts.onProgress || (() => {});
  const method = typeof methodId === 'object' ? methodId : byId(methodId);
  const types = (s.tiles || []).map((t, i) => ({ ...t, num: i + 1 }));
  const sizes = sizesInUse(types);
  if (!sizes.length) throw new Error('no tile types in use');
  if (!(s.grout >= 0)) throw new Error('grout width cannot be negative');
  if (!(s.edge >= 0)) throw new Error('edge gap cannot be negative');

  progress('reading the image');
  const toned = applyTone(rgba, s.gamma, s.brightness, s.saturation);
  const geo = pieceGeometry(toned, s);
  // the smallest cell's width sets the sampling resolution
  const minPitch = s.shape === 'triangle' ? (sizes[0] + Math.sqrt(3) * s.grout) / 2 : sizes[0] + s.grout;
  const sampler = makeSampler(toned, geo, minPitch);

  progress('laying tiles');
  const lay = method.layout({ s, params, W: geo.W, H: geo.H, shape: s.shape, sizes, sampler });
  const N = lay.tiles.length;

  progress('matching colors');
  const cells = lay.tiles.map((t) => {
    const cellA = area(t.cell);
    const tileA = t.kind === 'circle' ? Math.PI * t.r * t.r : area(t.pts);
    return { target: sampler.mean(t.cell), groutFrac: Math.max(0, 1 - tileA / cellA), sizeIdx: t.sizeIdx, area: cellA, tileA };
  });
  // the types the assignment may use: in use, and of a size the layout laid
  const live = [];
  types.forEach((t, k) => {
    if (!t.use) return;
    const si = sizeIndex(sizes, t.size);
    live.push({ k, rgb: hexToLinear(t.hex), sizeIdx: si, count: t.count === null ? Infinity : t.count });
  });
  const res = assign(cells, live, {
    grout: hexToLinear(s.groutColor), groutAware: s.groutAware !== false,
    mode: s.stock, dither: params.dither ?? 0, order: lay.order, nbrs: lay.nbrs,
  });

  const tiles = lay.tiles.map((t, i) => {
    const out = t.kind === 'circle'
      ? { kind: 'circle', cx: t.cx, cy: t.cy, r: t.r }
      : { kind: 'poly', pts: t.pts.map(round4), cx: t.cx, cy: t.cy };
    out.size = t.size;
    out.t = res.type[i] >= 0 ? live[res.type[i]].k : -1;
    out.over = res.over[i];
    out.dE = res.dE[i];
    out.sec = t.sec;
    out.target = linearToHex(cells[i].target);
    return out;
  });

  const sections = lay.sections.sections.map((sec) => ({ ...sec, tiles: [] }));
  tiles.forEach((t, i) => sections[t.sec].tiles.push(i));

  // stats: ΔE of each cell as seen (tile + grout) against the image there
  const dE = Array.from(res.dE).filter((v) => isFinite(v)).sort((a, b) => a - b);
  const q = (p) => (dE.length ? dE[Math.min(dE.length - 1, Math.floor(p * dE.length))] : NaN);
  const overCount = res.over.reduce((a, v) => a + v, 0);
  const tileArea = cells.reduce((a, c) => a + c.tileA, 0);
  const notes = lay.notes.slice();
  if (overCount) notes.push(`${overCount} tiles beyond the stock on hand (marked in the BOM as to buy)`);
  const reachNote = (n, what, fix) => n > 0.03 * N &&
    notes.push(`${Math.round((100 * n) / N)}% of tiles are ${what} than any tile can look${s.groutAware !== false ? ' with this grout' : ''} — ${fix}`);
  reachNote(res.tooDark, 'darker in the image', s.groutAware !== false ? 'a darker grout, narrower grout or darker tiles would help' : 'darker tiles would help');
  reachNote(res.tooLight, 'lighter in the image', s.groutAware !== false ? 'a lighter grout or lighter tiles would help' : 'lighter tiles would help');
  if (hasLimits(types) && params.dither > 0 && res.mode === 'optimal') {
    notes.push('stock limits use the optimal assignment, which does not dither; choose Greedy to dither');
  }
  const plan = {
    method: method.id,
    piece: { W: geo.W, H: geo.H },
    imageRect: geo.imageRect,
    shape: s.shape,
    grout: { width: s.grout, hex: s.groutColor },
    edge: s.edge,
    types,
    tiles,
    sections,
    sectionGrid: { nx: lay.sections.nx, ny: lay.sections.ny, cols: lay.sections.cols, rows: lay.sections.rows },
    notes,
    stats: {
      tiles: N,
      meanDE: dE.reduce((a, v) => a + v, 0) / (dE.length || 1),
      p95DE: q(0.95),
      maxDE: dE.length ? dE[dE.length - 1] : NaN,
      over: overCount,
      coverage: tileArea / (geo.W * geo.H),
      assignMode: res.mode,
      margins: lay.margins || lay.lattice.margins,
    },
  };
  if (lay.debug) {
    plan.debug = lay.debug;
    // courses do not fix the grout as a lattice does, so measure it: the exact
    // gap to every neighbour (tiles whose cells share an edge)
    const gaps = [];
    lay.nbrs.forEach((ns, i) => { for (const j of ns) if (j > i) gaps.push(tileGap(lay.tiles[i], lay.tiles[j])); });
    gaps.sort((a, b) => a - b);
    const at = (p) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))] : NaN);
    plan.stats.gaps = { min: at(0), median: at(0.5), p90: at(0.9) };
  }
  plan.bom = bom(plan, s);
  return plan;
}

const round4 = (v) => Math.round(v * 1e4) / 1e4;
