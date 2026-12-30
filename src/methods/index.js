// The method registry. A method module exports
//
//   id, label, blurb, params,
//   layout(ctx) -> {tiles, nbrs, order, sections, notes}
//   usesColors?(params, shape) -> whether the layout reads tile colors (below)
//
// ctx: {s (settings, mm), params, W, H (piece, mm), shape, sizes (ascending mm,
//       the sizes in use), sampler (core/sample.js; methods that need the image
//       before colors are chosen, like Mixed sizes, read it)}
//
// A LAYOUT TILE is
//   {kind:'poly', pts} | {kind:'circle', cx, cy, r}      the tile itself
//   + {cell, cx, cy, size, sizeIdx, row, base}
// where `cell` is the convex region the tile stands for (the tile plus its share
// of grout: what the image is averaged over, and what the grout fraction is
// measured on), `base` the base-lattice cells it covers, `row` the base row it
// starts in (the dither's serpentine order reads it).
// `sections` is core/sections.js's grid over the base lattice, and every tile
// lies in one section (a method must not merge across a seam).
//
// The pipeline does the rest the same way for every method -- targets, colors,
// stats, BOM -- so a new layout (andamento, packing) needs no changes downstream.
//
// Params are {key, label, type: 'range'|'select'|'checkbox', def, ...}, as in
// HalftoneCuttable; `when(params, env)` hides a control that does not apply, env
// = {shape, nSizes}.

import latticeMethod from './lattice.js';
import mixed from './mixed.js';
import andamento from './andamento.js';
import flowLines from './flowLines.js';

export const METHODS = [latticeMethod, mixed, andamento, flowLines];

export const byId = (id) => METHODS.find((m) => m.id === id) || METHODS[0];

export function defaultsFor(method) {
  const out = {};
  for (const p of method.params) out[p.key] = p.def;
  return out;
}

export const paramVisible = (p, params, env = {}) => !p.when || p.when(params, env);

/**
 * Whether a method's LAYOUT (not just its colors) reads the tile and grout
 * colors with these params: the pipeline then lays it again when a color
 * changes, and otherwise keeps the layout. A method that reads them must say so
 * with `usesColors(params, shape)`; without one, it is taken not to.
 */
export const usesColors = (method, params, shape) => !!(method.usesColors && method.usesColors(params || {}, shape));
