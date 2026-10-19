// The tile set: what a person has (or can buy) to make the mosaic from.
//
//   { shape: 'square' | 'hexagon' | 'circle' | 'triangle',
//     types: [{ name, hex, size, count, use }] }
//
// ONE SHAPE PER SET. Mixing shapes in one mosaic needs trimming to fit, which v1
// does not do; a person with squares and hexagons keeps two sets (each saves as
// its own JSON file). Within a set, SIZES MAY DIFFER: the Mixed sizes method
// puts larger tiles where the image is flat.
//
// A type is one color in one size. `size` is in mm (what it measures depends on
// the shape: lattice.SIZE_MEANS). `count` is how many are on hand, or null for
// "as many as the plan needs". `use: false` keeps a type in the set but out of
// the plan, to try a palette without it.

import { normalizeHex } from './color.js';
import { SHAPES } from './lattice.js';

/** A starter palette: common glass-mosaic colors, 20 mm squares, no limits. */
const STARTER = [
  ['White', '#f2f0ea'], ['Pale grey', '#cfcdc8'], ['Grey', '#8e8d89'], ['Charcoal', '#3d3c3a'],
  ['Black', '#151515'], ['Cream', '#e8dab4'], ['Sand', '#c9a676'], ['Brown', '#7a4b2c'],
  ['Brick', '#a83a2c'], ['Orange', '#e07a2a'], ['Yellow', '#e9c64b'], ['Olive', '#7c873a'],
  ['Green', '#3c7b48'], ['Teal', '#2a7c7e'], ['Sky', '#6ea7d4'], ['Navy', '#22385a'],
  ['Purple', '#5d3d7b'], ['Pink', '#d98fa6'],
];

export function defaultTileSet(shape = 'square', size = 20) {
  return { shape, types: STARTER.map(([name, hex]) => ({ name, hex, size, count: null, use: true })) };
}

/**
 * A tile set from untrusted JSON (a file a person loads): every field checked,
 * anything unusable dropped with a reason. Never throws on content; throws only
 * when there is nothing usable at all.
 * @returns {{set, problems: string[]}}
 */
export function parseTileSet(json) {
  const problems = [];
  let o = json;
  if (typeof o === 'string') {
    try { o = JSON.parse(o); } catch (e) { throw new Error(`not JSON: ${e.message}`); }
  }
  if (!o || typeof o !== 'object') throw new Error('not a tile set');
  const shape = SHAPES.includes(o.shape) ? o.shape : 'square';
  if (o.shape !== shape) problems.push(`unknown shape "${o.shape}", using square`);
  const types = [];
  (Array.isArray(o.types) ? o.types : []).forEach((t, i) => {
    const hex = normalizeHex(t && t.hex);
    const size = Number(t && t.size);
    if (!hex) { problems.push(`type ${i + 1}: no usable color`); return; }
    if (!(size > 0)) { problems.push(`type ${i + 1}: no usable size`); return; }
    const c = t.count === null || t.count === undefined || t.count === '' ? null : Math.floor(Number(t.count));
    types.push({
      name: String(t.name || hex).slice(0, 60),
      hex, size,
      count: c === null || !isFinite(c) || c < 0 ? null : c,
      use: t.use !== false,
    });
  });
  if (!types.length) throw new Error('the file has no usable tile types');
  return { set: { shape, types }, problems };
}

export const tileSetJSON = (set) => JSON.stringify({ shape: set.shape, types: set.types }, null, 2);

/** The distinct sizes of the types in use, ascending (mm). Equal within 1 µm. */
export function sizesInUse(types) {
  const out = [];
  for (const t of types) {
    if (!t.use) continue;
    if (!out.some((s) => Math.abs(s - t.size) < 1e-3)) out.push(t.size);
  }
  return out.sort((a, b) => a - b);
}

/** Index of `size` in `sizes`, by the same 1 µm tolerance, or -1. */
export const sizeIndex = (sizes, size) => sizes.findIndex((s) => Math.abs(s - size) < 1e-3);

/** True when any type in use has a count, i.e. stock limits apply. */
export const hasLimits = (types) => types.some((t) => t.use && t.count !== null);
