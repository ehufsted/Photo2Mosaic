// Projects (.p2m.json: the image and every setting) and Reset all.

import { NO_REGIONS, parseProject, projectJSON } from '../core/project.js';
import { encodeMask } from '../core/regions.js';
import { downloadFile } from '../core/svg.js';
import { defaultTileSet } from '../core/tiles.js';
import { DEFAULTS } from '../core/units.js';
import { METHODS, defaultsFor } from '../methods/index.js';
import { run } from './compute.js';
import { loadImage, loadSample, setImage, updateToned } from './image.js';
import { showLengths } from './lengths.js';
import { buildParamUI } from './params.js';
import { clearUndo, refreshMaskCanvas, showRegions } from './regions.js';
import { $, num, save, setStatus, state } from './state.js';
import { renderTypes } from './tiles.js';
import { setView } from './view.js';

const projectDefaults = () => ({
  units: 'mm',
  len: { widthMm: DEFAULTS.widthMm, heightMm: DEFAULTS.heightMm, grout: DEFAULTS.grout, edge: DEFAULTS.edge, sectionMm: DEFAULTS.sectionMm, thickness: DEFAULTS.thickness },
  tone: { gamma: 1, brightness: 1, saturation: 1 },
  grout: { color: DEFAULTS.groutColor, aware: true }, stock: 'optimal', overage: DEFAULTS.overage,
});

function collectProject() {
  return {
    image: state.imageSrc,
    units: state.units,
    len: { ...state.len },
    tone: { gamma: num('gamma'), brightness: num('brightness'), saturation: num('saturation') },
    grout: { color: $('groutColor').value, aware: $('groutAware').checked },
    stock: $('stock').value,
    overage: num('overage') || 0,
    tileSet: state.tileSet,
    methodId: state.methodId,
    params: state.params,
    regions: {
      on: state.regions.on, priority: state.regions.priority, subjectMethod: state.regions.subjectMethod,
      subjectParams: state.regions.params, mask: state.regions.mask ? encodeMask(state.regions.mask) : null,
    },
  };
}

/** Every control from a project-shaped object (no image): opening a project, and Reset. */
function applySettings(p) {
  state.units = p.units;
  state.len = { ...p.len };
  showLengths();
  for (const k of ['gamma', 'brightness', 'saturation']) {
    $(k).value = p.tone[k];
    $(`${k}Val`).textContent = Number(p.tone[k]).toFixed(2);
  }
  $('groutColor').value = p.grout.color;
  $('groutHex').textContent = p.grout.color;
  $('groutAware').checked = p.grout.aware;
  $('stock').value = p.stock;
  $('overage').value = p.overage;
  if (p.tileSet) state.tileSet = p.tileSet;
  renderTypes();
  for (const m of METHODS) state.params[m.id] = { ...defaultsFor(m), ...(p.params[m.id] || {}) };
  state.methodId = p.methodId;
  $('method').value = p.methodId;
  const pr = p.regions || NO_REGIONS(), reg = state.regions;
  reg.on = pr.on;
  reg.priority = pr.priority;
  reg.subjectMethod = pr.subjectMethod;
  for (const m of METHODS) reg.params[m.id] = { ...defaultsFor(m), ...(pr.subjectParams[m.id] || {}) };
  buildParamUI();
  save();
}

async function applyProject(p, problems) {
  applySettings(p);
  const pr = p.regions || NO_REGIONS(), reg = state.regions;
  const note = problems.length ? ` (with problems: ${problems.join('; ')})` : '';
  if (!p.image) { reg.mask = null; clearUndo(); showRegions(); updateToned(); run(); setStatus(`project opened without an image${note}`, 'warn'); return; }
  if (p.image.kind === 'sample') await loadSample(p.image.name, pr.mask);
  else setImage(await loadImage(p.image.dataURL), p.image.name.replace(/\.[^.]+$/, '') || 'mosaic', p.image, pr.mask);
  // a mask drawn at another size cannot be this image's: ensureMask replaced it
  if (pr.mask && reg.mask !== pr.mask) problems.push('the subject region does not fit this image, so it was suggested afresh');
  const note2 = problems.length ? ` (with problems: ${problems.join('; ')})` : '';
  if (note2) setStatus(`project opened${note2}`, 'warn');
}

/** Every control back to its default; the image stays. */
function resetControls() {
  if (!window.confirm('Reset every control to its default?\n\nThe image stays. The tile set, layout settings and subject region go back to the defaults too: save a project or the tile set first to keep them.')) return;
  applySettings({ ...projectDefaults(), tileSet: defaultTileSet(), methodId: METHODS[0].id, params: {}, regions: NO_REGIONS() });
  const reg = state.regions;
  reg.mask = null;
  clearUndo();
  reg.paint = 1;
  reg.brush = 30;
  refreshMaskCanvas();
  showRegions();
  // the view bar too
  $('distM').value = 3;
  $('distCompare').checked = true;
  $('showSections').checked = false;
  $('zoom').value = '1';
  setView('mosaic');
  updateToned();
  run();
  setStatus('every control reset to its default');
}

export function bindProjects() {
  $('resetAll').addEventListener('click', resetControls);
  $('saveProject').addEventListener('click', () => {
    if (!state.imageSrc) return;
    downloadFile(projectJSON(collectProject()), `${state.imageName}.p2m.json`, 'application/json');
  });
  $('openProject').addEventListener('click', () => $('projectFile').click());
  $('projectFile').addEventListener('change', async () => {
    const f = $('projectFile').files[0];
    $('projectFile').value = '';
    if (!f) return;
    try {
      const { project, problems } = parseProject(await f.text(), { methods: METHODS.map((m) => m.id), defaults: projectDefaults() });
      await applyProject(project, problems);
    } catch (err) {
      setStatus(`could not open the project: ${err.message}`, 'bad');
    }
  });
}
