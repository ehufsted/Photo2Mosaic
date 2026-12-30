// The ordered section list. Order is part of the contract: the transcript is
// diffed between runs, so a reordering reads as a change.

import { reset, say, getTally } from './runner.js';
import * as geom from './core.geom.js';
import * as polygon from './core.polygon.js';
import * as edt from './core.edt.js';
import * as contour from './core.contour.js';
import * as voronoi from './core.voronoi.js';
import * as courses from './core.courses.js';
import * as field from './core.field.js';
import * as color from './core.color.js';
import * as lattice from './core.lattice.js';
import * as sample from './core.sample.js';
import * as assign from './core.assign.js';
import * as tiles from './core.tiles.js';
import * as palette from './core.palette.js';
import * as project from './core.project.js';
import * as distance from './core.distance.js';
import * as regions from './core.regions.js';
import * as composite from './regions.composite.js';
import * as mixed from './method.mixed.js';
import * as cutsT from './core.cuts.js';
import * as andamentoT from './method.andamento.js';
import * as flowT from './method.flowLines.js';
import * as flowReport from './report.flowPacking.js';
import * as sections from './core.sections.js';
import * as bom from './core.bom.js';
import * as svg from './core.svg.js';
import * as zip from './core.zip.js';
import * as pipeline from './pipeline.js';
import * as pipelineCache from './pipeline.cache.js';

export const SECTIONS = [
  ['core.geom', geom],
  ['core.polygon', polygon],
  ['core.edt', edt],
  ['core.contour', contour],
  ['core.voronoi', voronoi],
  ['core.field', field],
  ['core.courses', courses],
  ['core.color', color],
  ['core.lattice', lattice],
  ['core.sample', sample],
  ['core.assign', assign],
  ['core.tiles', tiles],
  ['core.palette', palette],
  ['core.project', project],
  ['core.distance', distance],
  ['core.regions', regions],
  ['regions.composite', composite],
  ['method.mixed', mixed],
  ['core.cuts', cutsT],
  ['method.andamento', andamentoT],
  ['method.flowLines', flowT],
  ['report.flowPacking', flowReport],
  ['core.sections', sections],
  ['core.bom', bom],
  ['core.svg', svg],
  ['core.zip', zip],
  ['pipeline', pipeline],
  ['pipeline.cache', pipelineCache],
];

/** Headless: run every section (or those named) synchronously. */
export function runAll(only = null) {
  reset();
  for (const [name, mod] of SECTIONS) {
    if (only && !only.includes(name)) continue;
    mod.run();
  }
  summary();
}

export function summary() {
  const t = getTally();
  say(`<h2>Summary</h2><p class="${t.fail ? 'fail' : 'pass'}">${t.pass} passed, ${t.fail} failed</p>`);
}
