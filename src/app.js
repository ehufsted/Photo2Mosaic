// UI wiring: binds every control and starts the app. Compute happens in
// worker.js; the UI modules are in app/ (state.js first: the shared state and
// helpers). They and svg.js's download helper are the only code that knows
// what a DOM is.

import { bindPalette, bindPhoto } from './app/colors.js';
import { changed, scheduleRun, startWorker } from './app/compute.js';
import { bindExports } from './app/exports.js';
import { bindImage, loadSample, updateToned } from './app/image.js';
import { bindLengths, showLengths } from './app/lengths.js';
import { buildMethodSelect, buildParamUI } from './app/params.js';
import { bindProjects } from './app/projects.js';
import { bindRegions, showRegions } from './app/regions.js';
import { $, restore } from './app/state.js';
import { bindTileSet, renderTypes } from './app/tiles.js';
import { bindHover, bindViews } from './app/view.js';

function bindRange(id, fmt) {
  const input = $(id), val = $(`${id}Val`);
  const show = () => { val.textContent = fmt(parseFloat(input.value)); };
  show();
  input.addEventListener('input', () => { show(); updateToned(); scheduleRun(); });
}

function init() {
  restore();
  startWorker();
  showLengths();
  bindLengths();
  renderTypes();
  bindTileSet();
  bindPhoto();
  bindPalette();
  bindProjects();
  bindRegions();
  buildMethodSelect();
  buildParamUI();
  bindViews();
  bindHover();
  bindExports();
  bindImage();
  for (const id of ['gamma', 'brightness', 'saturation']) bindRange(id, (v) => v.toFixed(2));
  const showGrout = () => { $('groutHex').textContent = $('groutColor').value; };
  showGrout();
  $('groutColor').addEventListener('input', () => { showGrout(); changed(); });
  $('groutAware').addEventListener('change', changed);
  showRegions();
  loadSample('sphere');
}

init();
