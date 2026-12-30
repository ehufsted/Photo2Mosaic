// The subject region: the mask is painted in the Regions view (the image, the
// subject tinted) and starts from Suggest the first time it is used on an
// image. Ticking it off keeps the mask, so ticking it back on brings the same
// region back.
//
// UNDO takes back a stroke, a Suggest or a Clear, up to UNDO_DEPTH of them: each
// pushes a copy of the mask before it. A new image (or Reset) empties the stack.

import { createMask, maskShare, paintStroke, suggestMask } from '../core/regions.js';
import { applyTone } from '../core/units.js';
import { changed } from './compute.js';
import { buildRegionParamUI } from './params.js';
import { $, L, num, save, state, unitLabel } from './state.js';
import { paint, setView } from './view.js';

/** A mask for this image: the suggestion, unless one of the right size is already there. */
export function ensureMask() {
  const r = state.regions;
  if (!state.rgba) return;
  const fresh = createMask(state.rgba.width, state.rgba.height);
  if (r.mask && r.mask.w === fresh.w && r.mask.h === fresh.h) return;
  r.mask = suggestRegion();
  refreshMaskCanvas();
}

const UNDO_DEPTH = 20;
const undoStack = [];

/** Before an edit to the mask: remember it as it is. */
function pushUndo() {
  const m = state.regions.mask;
  if (!m) return;
  undoStack.push({ w: m.w, h: m.h, data: m.data.slice() });
  if (undoStack.length > UNDO_DEPTH) undoStack.shift();
  $('regUndo').disabled = false;
}

export function clearUndo() {
  undoStack.length = 0;
  $('regUndo').disabled = true;
}

function undo() {
  const r = state.regions, m = undoStack.pop();
  $('regUndo').disabled = !undoStack.length;
  if (!m || !r.on) return;
  r.mask = m;
  refreshMaskCanvas();
  updateRegionNote();
  setView('regions');
  changed();
}

const suggestRegion = () => suggestMask(applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation')));

/** The mask as a canvas: the subject tinted, the rest clear. */
export function refreshMaskCanvas() {
  const m = state.regions.mask;
  if (!m) { state.maskCanvas = null; return; }
  const c = state.maskCanvas && state.maskCanvas.width === m.w && state.maskCanvas.height === m.h ? state.maskCanvas : document.createElement('canvas');
  c.width = m.w; c.height = m.h;
  const img = new ImageData(m.w, m.h);
  for (let i = 0; i < m.data.length; i++) {
    if (!m.data[i]) continue;
    img.data[4 * i] = 255; img.data[4 * i + 1] = 61; img.data[4 * i + 2] = 245; img.data[4 * i + 3] = 115;
  }
  c.getContext('2d').putImageData(img, 0, 0);
  state.maskCanvas = c;
}

export function showRegions() {
  const r = state.regions;
  $('regOn').checked = r.on;
  $('regBody').hidden = !r.on;
  // the Regions view only while there is a region to paint
  document.querySelector('#viewSeg [data-view=regions]').hidden = !r.on;
  if (!r.on && state.view === 'regions') setView('mosaic');
  for (const b of document.querySelectorAll('#regMode button')) b.setAttribute('aria-pressed', String(+b.dataset.paint === r.paint));
  $('regBrush').value = r.brush;
  $('regBrushVal').textContent = `${L(r.brush)} ${unitLabel()}`;
  $('regPriority').value = r.priority;
  $('regPriorityVal').textContent = `×${r.priority}`;
  updateRegionNote();
  buildRegionParamUI();
}

function updateRegionNote() {
  const r = state.regions;
  const share = maskShare(r.mask);
  $('regNote').textContent = !r.mask ? '' : share
    ? `The subject is ${(100 * share).toFixed(0)}% of the image. Paint or erase it in the Regions view.`
    : 'The subject is empty: paint it in the Regions view, or Suggest.';
}

export function bindRegions() {
  const r = state.regions;
  $('regOn').addEventListener('change', () => {
    r.on = $('regOn').checked;
    if (r.on) { ensureMask(); setView('regions'); }
    else if (state.view === 'regions') setView('mosaic');
    showRegions();
    changed();
  });
  for (const b of document.querySelectorAll('#regMode button')) {
    b.addEventListener('click', () => { r.paint = +b.dataset.paint; showRegions(); });
  }
  $('regBrush').addEventListener('input', () => { r.brush = parseFloat($('regBrush').value); $('regBrushVal').textContent = `${L(r.brush)} ${unitLabel()}`; save(); });
  $('regPriority').addEventListener('input', () => { r.priority = parseInt($('regPriority').value, 10); $('regPriorityVal').textContent = `×${r.priority}`; changed(); });
  $('regMethod').addEventListener('change', () => { r.subjectMethod = $('regMethod').value; buildRegionParamUI(); changed(); });
  $('regSuggest').addEventListener('click', () => {
    if (!state.rgba) return;
    pushUndo();
    r.mask = suggestRegion();
    refreshMaskCanvas();
    updateRegionNote();
    setView('regions');
    changed();
  });
  $('regClear').addEventListener('click', () => {
    if (!r.mask) return;
    pushUndo();
    r.mask.data.fill(0);
    refreshMaskCanvas();
    updateRegionNote();
    setView('regions');
    changed();
  });
  $('regView').addEventListener('click', () => setView('regions'));
  $('regUndo').addEventListener('click', undo);
  // Ctrl+Z (Cmd+Z) while painting; a text field keeps its own
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (state.view !== 'regions' || e.target.closest?.('input, select, textarea')) return;
    e.preventDefault();
    undo();
  });

  // painting: pointer strokes on the Regions view, in the plan's mm
  const canvas = $('view');
  let stroke = null;
  const at = (e) => {
    const plan = state.plan, rc = canvas.getBoundingClientRect();
    return [((e.clientX - rc.left) / rc.width) * plan.piece.W, ((e.clientY - rc.top) / rc.height) * plan.piece.H];
  };
  const dab = (pts) => {
    paintStroke(r.mask, state.plan.imageRect, pts, r.brush / 2, r.paint);
    refreshMaskCanvas();
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (state.view !== 'regions' || !state.plan || !r.on || !r.mask || e.button !== 0) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer already gone: the stroke still works */ }
    pushUndo();
    stroke = at(e);
    dab(stroke);
    paint();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.view !== 'regions' || !state.plan) return;
    const p = at(e);
    state.brushAt = p;
    if (stroke) { dab([stroke[0], stroke[1], p[0], p[1]]); stroke = p; }
    paint();
  });
  const end = () => {
    if (!stroke) return;
    stroke = null;
    updateRegionNote();
    changed();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (state.view === 'regions') { state.brushAt = null; paint(); } });
}
