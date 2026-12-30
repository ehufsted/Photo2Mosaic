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
import { hexToLinear, linearToHex, rgbToOKLab, mixLinear, deltaE } from './core/color.js';
import { sizesInUse, sizeIndex, hasLimits } from './core/tiles.js';
import { area } from './core/geom.js';
import { bom } from './core/bom.js';
import { byId, usesColors } from './methods/index.js';
import { tileGap } from './core/courses.js';
import { inMask } from './core/regions.js';
import { compositeLayout } from './composite.js';

/**
 * @param {{width,height,data}} rgba
 * @param {object} settings   units.DEFAULTS
 * @param {string|object} methodId  a registered method's id, or a method object
 *   itself (the harness drives core/courses.js through one before any real
 *   method uses it)
 * @param {object} params     the method's own
 * @param {{onProgress?:(stage:string)=>void, cache?:object}} opts
 *   cache: an object kept between runs (the worker's); see prepareLayout
 */
export function runPipeline(rgba, settings, methodId, params, opts = {}) {
  return finishPlan(prepareLayout(rgba, settings, methodId, params, opts), opts);
}

/**
 * The first half: tone, the sampler and the layout, everything before colors.
 *
 * THE CACHE (opts.cache, kept by the caller between runs) holds the last toned
 * image, sampler and layout, each with the inputs it was made from, so a run
 * that changes only colors (the grout's, a tile's, stock, overage) reuses the
 * layout and only matches colors again. A layout's key is what it reads: the
 * method and its params (not Dither, which only the assignment reads), the
 * settings less the color-only ones, the sizes in use, the subject region when
 * it has its own layout, and the tile and grout colors only when the method
 * says its layout reads them (methods/index.js, usesColors). The image is
 * compared by identity, so the caller must keep passing the same object.
 * A cached and an uncached run give identical plans (tested). Each step that
 * is not cached reports its stage before it starts (SLOW_STAGES), so the
 * caller can tell a long step from a cached one.
 */
/** The stages prepareLayout reports, each only when its step is not cached. */
export const SLOW_STAGES = ['reading the image', 'sampling the image', 'laying tiles'];

export function prepareLayout(rgba, settings, methodId, params, opts = {}) {
  const s = { ...DEFAULTS, ...settings };
  const progress = opts.onProgress || (() => {});
  const cache = opts.cache || null;
  const method = typeof methodId === 'object' ? methodId : byId(methodId);
  const types = (s.tiles || []).map((t, i) => ({ ...t, num: i + 1 }));
  const sizes = sizesInUse(types);
  if (!sizes.length) throw new Error('no tile types in use');
  if (!(s.grout >= 0)) throw new Error('grout width cannot be negative');
  if (!(s.edge >= 0)) throw new Error('edge gap cannot be negative');

  const toned = memo(cache, 'toned', [rgba, s.gamma, s.brightness, s.saturation], () => {
    progress('reading the image');
    return applyTone(rgba, s.gamma, s.brightness, s.saturation);
  });
  const geo = pieceGeometry(toned, s);
  // the smallest cell's width sets the sampling resolution
  const minPitch = s.shape === 'triangle' ? (sizes[0] + Math.sqrt(3) * s.grout) / 2 : sizes[0] + s.grout;
  const sampler = memo(cache, 'sampler', [toned, geo.W, geo.H, minPitch], () => {
    progress('sampling the image');
    return makeSampler(toned, geo, minPitch);
  });

  // the subject region (core/regions.js): its weight, and perhaps its own method
  const reg = s.regions && s.regions.on && s.regions.mask ? s.regions : null;
  const inSubj = reg ? (x, y) => inMask(reg.mask, geo.imageRect, x, y) : null;
  const priority = reg ? Math.max(1, reg.priority ?? 2) : 1;
  const weightAt = inSubj ? (x, y) => (inSubj(x, y) ? priority : 1) : null;

  const ctx = { s, params, W: geo.W, H: geo.H, shape: s.shape, sizes, sampler, weightAt };
  const subj = reg && reg.subjectMethod && reg.subjectMethod !== method.id ? byId(reg.subjectMethod) : null;
  const subjParams = subj ? { ...(reg.subjectParams || {}) } : null;
  const lay = memo(cache, 'layout', [sampler, layoutKey(s, method, params, sizes, reg, subj, subjParams)], () => {
    progress('laying tiles');
    return subj ? compositeLayout(ctx, method, subj, subjParams, inSubj) : method.layout(ctx);
  });
  return { s, method, params, types, sizes, geo, sampler, inSubj, weightAt, lay };
}

/** The settings no layout reads (or reads only through usesColors, below). */
const NOT_LAYOUT = new Set(['groutColor', 'groutAware', 'stock', 'overage', 'thickness', 'tiles', 'regions', 'gamma', 'brightness', 'saturation']);

function layoutKey(s, method, params, sizes, reg, subj, subjParams) {
  const colors = usesColors(method, params, s.shape) || (subj && usesColors(subj, subjParams, s.shape));
  const own = {};
  for (const k of Object.keys(s).sort()) if (!NOT_LAYOUT.has(k)) own[k] = s[k];
  const noDither = (p) => { const o = { ...p }; delete o.dither; return o; };
  return JSON.stringify({
    method: method.id, params: noDither(params), sizes, s: own,
    // the region reaches the layout through a subject layout, or through the cut cost's weight
    region: reg && (subj || colors) ? { mask: maskHash(reg.mask), subj: subj && subj.id, subjParams: subj && noDither(subjParams), priority: colors ? reg.priority : null } : null,
    colors: colors ? { tiles: s.tiles, grout: s.groutColor, aware: s.groutAware, stock: s.stock } : null,
  });
}

/** FNV-1a over the mask: its pixels arrive as a fresh copy every run. */
function maskHash(m) {
  let h = 0x811c9dc5;
  for (let i = 0; i < m.data.length; i++) h = Math.imul(h ^ m.data[i], 16777619);
  return `${m.w}x${m.h}:${h >>> 0}`;
}

/** cache[slot] when every item of its key is === this key's, else compute() stored under this key. */
function memo(cache, slot, key, compute) {
  if (!cache) return compute();
  const hit = cache[slot];
  if (hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i])) return hit.value;
  const value = compute();
  cache[slot] = { key, value };
  return value;
}

/** The second half: colors, stats, sections and the BOM, from prepareLayout's result. */
export function finishPlan(job, opts = {}) {
  const { s, method, params, types, sizes, geo, sampler, inSubj, weightAt, lay } = job;
  const progress = opts.onProgress || (() => {});
  const N = lay.tiles.length;

  progress('matching colors');
  const cells = lay.tiles.map((t) => {
    const cellA = area(t.cell);
    const tileA = t.kind === 'circle' ? Math.PI * t.r * t.r : area(t.pts);
    return { target: sampler.mean(t.cell), groutFrac: Math.max(0, 1 - tileA / cellA), sizeIdx: t.sizeIdx, area: cellA, tileA, units: t.cut ? 0.5 : 1,
      weight: weightAt ? weightAt(t.cx, t.cy) : 1 };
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

  let tiles = lay.tiles.map((t, i) => {
    const out = t.kind === 'circle'
      ? { kind: 'circle', cx: t.cx, cy: t.cy, r: t.r }
      : { kind: 'poly', pts: t.pts.map(round4), cx: t.cx, cy: t.cy };
    out.size = t.size;
    out.cut = t.cut || null;
    if (t.parent !== undefined) out.parent = t.parent;   // the halves of one cut tile share it
    out.t = res.type[i] >= 0 ? live[res.type[i]].k : -1;
    out.over = res.over[i];
    out.dE = res.dE[i];
    out.sec = t.sec;
    out.target = linearToHex(cells[i].target);
    return out;
  });

  // cut tiles whose halves came out one color are put back whole (core/cuts.js)
  const rj = rejoin(tiles, lay.tiles, cells, live, res, s);
  tiles = rj.tiles;

  const sections = lay.sections.sections.map((sec) => ({ ...sec, tiles: [] }));
  tiles.forEach((t, i) => sections[t.sec].tiles.push(i));

  // stats: ΔE of each cell as seen (tile + grout) against the image there
  const dE = tiles.map((t) => t.dE).filter((v) => isFinite(v)).sort((a, b) => a - b);
  const q = (p) => (dE.length ? dE[Math.min(dE.length - 1, Math.floor(p * dE.length))] : NaN);
  const overCount = tiles.reduce((a, t) => a + (t.over ? 1 : 0), 0);
  const tileArea = tiles.reduce((a, t) => a + (t.kind === 'circle' ? Math.PI * t.r * t.r : area(t.pts)), 0);
  const notes = lay.notes.slice();
  if (rj.rejoined) notes.push(`${rj.rejoined} of those put back whole: dithering gave both halves one color`);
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
      tiles: tiles.length,
      meanDE: dE.reduce((a, v) => a + v, 0) / (dE.length || 1),
      p95DE: q(0.95),
      maxDE: dE.length ? dE[dE.length - 1] : NaN,
      over: overCount,
      coverage: tileArea / (geo.W * geo.H),
      assignMode: res.mode,
      margins: lay.margins || lay.lattice.margins,
      subjectTiles: inSubj ? tiles.filter((t) => inSubj(t.cx, t.cy)).length : 0,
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

/**
 * Put back whole the cut tiles whose halves were given one color: two halves of
 * one color are just a whole tile with an extra grout line and a cut to make.
 * The whole tile's target is the area-weighted mean of its halves' (linear), and
 * its ΔE is measured on the whole tile as seen with its own grout.
 */
function rejoin(tiles, layTiles, cells, live, res, s) {
  const groups = new Map();
  layTiles.forEach((t, i) => {
    if (t.parent === undefined) return;
    if (!groups.has(t.parent)) groups.set(t.parent, []);
    groups.get(t.parent).push(i);
  });
  const drop = new Set(), add = [];
  const grout = hexToLinear(s.groutColor);
  for (const idx of groups.values()) {
    const ty = res.type[idx[0]];
    if (ty < 0 || !idx.every((i) => res.type[i] === ty)) continue;
    const w = layTiles[idx[0]].whole;
    const cA = idx.reduce((u, i) => u + cells[i].area, 0);
    const mean = [0, 1, 2].map((c) => idx.reduce((u, i) => u + cells[i].target[c] * cells[i].area, 0) / cA);
    const gf = s.groutAware !== false ? Math.max(0, 1 - area(w.pts) / area(w.cell)) : 0;
    const look = rgbToOKLab(...mixLinear(live[ty].rgb, grout, gf)), want = rgbToOKLab(...mean);
    const t0 = tiles[idx[0]];
    for (const i of idx) drop.add(i);
    add.push({
      kind: 'poly', pts: w.pts.map(round4), cx: idx.reduce((u, i) => u + tiles[i].cx, 0) / idx.length, cy: idx.reduce((u, i) => u + tiles[i].cy, 0) / idx.length,
      size: t0.size, cut: null, t: t0.t, over: idx.some((i) => tiles[i].over) ? 1 : 0, dE: deltaE(look, want), sec: t0.sec, target: linearToHex(mean),
      at: idx[0],
    });
  }
  if (!drop.size) return { tiles, rejoined: 0 };
  // keep the order: a rejoined tile takes its first half's place
  const byFirst = new Map(add.map((t) => [t.at, t]));
  const out = [];
  tiles.forEach((t, i) => {
    if (byFirst.has(i)) { const m = byFirst.get(i); delete m.at; out.push(m); } else if (!drop.has(i)) out.push(t);
  });
  return { tiles: out, rejoined: add.length };
}

export const PLAN_FORMAT = 'Photo2Mosaic plan';
export const PLAN_VERSION = 1;

/** The plan as a file for other tools (Plan JSON): versioned, without `debug`, which only the Guides view draws. */
export function planJSON(plan) {
  const { debug, ...rest } = plan;
  return JSON.stringify({ format: PLAN_FORMAT, version: PLAN_VERSION, ...rest });
}
