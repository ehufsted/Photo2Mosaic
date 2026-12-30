// The app's state and the helpers every UI module shares: the DOM lookup,
// lengths in the chosen units, the status line, and the settings kept in
// localStorage.

import { normalizeHex } from '../core/color.js';
import { fmtLen } from '../core/printout.js';
import { defaultTileSet, parseTileSet } from '../core/tiles.js';
import { METHODS, defaultsFor } from '../methods/index.js';

export const $ = (id) => document.getElementById(id);
export const num = (id) => parseFloat($(id).value);
const STORE = 'photo2mosaic.v1';

export const LEN_IDS = ['widthMm', 'heightMm', 'grout', 'edge', 'sectionMm', 'thickness'];

export const state = {
  rgba: null,           // {width, height, data} as loaded
  imageId: 0,           // which image the worker holds (it keeps one, compute.js)
  imageName: 'mosaic',
  imageSrc: null,       // where the image came from, for projects: {kind:'sample', name} | {kind:'file', name, dataURL}
  toned: null,          // canvas of the toned image, for the Source view
  units: 'mm',
  len: { widthMm: 600, heightMm: 0, grout: 3, edge: 3, sectionMm: 300, thickness: 4 },
  tileSet: defaultTileSet(),
  methodId: METHODS[0].id,
  params: Object.fromEntries(METHODS.map((m) => [m.id, defaultsFor(m)])),
  // the subject region (core/regions.js): the mask is per image, in image pixels;
  // params holds the subject layout's settings per method, apart from the Layout's
  regions: { on: false, mask: null, priority: 2, subjectMethod: '', params: Object.fromEntries(METHODS.map((m) => [m.id, defaultsFor(m)])), paint: 1, brush: 30 },
  maskCanvas: null,     // the mask as a tinted canvas, for the Regions view
  brushAt: null,        // the brush under the mouse in the Regions view, mm
  view: 'mosaic',
  plan: null,
  hit: null,            // spatial hash over the plan's tiles, for hover
  alerted: false,       // the too-many-tiles alert has been shown since the last good run
  jobId: 0,
  pending: false,
  stage: '',            // what the worker is doing now (compute.js)
};
window.photo2Mosaic = state;   // for driving the app from DevTools / the CDP harness

// ------------------------------------------------------------------ persistence
// Only conveniences live in localStorage (the tile set and settings a person
// typed, the tone included): a private window or blocked storage just starts from the defaults.
export function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({
      units: state.units, len: state.len, tileSet: state.tileSet, methodId: state.methodId, params: state.params,
      groutColor: $('groutColor').value, groutAware: $('groutAware').checked, stock: $('stock').value,
      overage: $('overage').value,
      tone: { gamma: num('gamma'), brightness: num('brightness'), saturation: num('saturation') },
      // the region's settings, not its mask: that belongs to one image (a project keeps it)
      regions: { on: state.regions.on, priority: state.regions.priority, subjectMethod: state.regions.subjectMethod, params: state.regions.params, brush: state.regions.brush },
    }));
  } catch { /* storage unavailable */ }
}

export function restore() {
  let o = null;
  try { o = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { o = null; }
  if (!o) return;
  if (o.units === 'in' || o.units === 'mm') state.units = o.units;
  if (o.len) for (const k of LEN_IDS) if (isFinite(o.len[k])) state.len[k] = o.len[k];
  if (o.tileSet) { try { state.tileSet = parseTileSet(o.tileSet).set; } catch { /* keep default */ } }
  if (o.methodId && METHODS.some((m) => m.id === o.methodId)) state.methodId = o.methodId;
  if (o.params) for (const m of METHODS) state.params[m.id] = { ...defaultsFor(m), ...(o.params[m.id] || {}) };
  if (normalizeHex(o.groutColor)) $('groutColor').value = normalizeHex(o.groutColor);
  if (typeof o.groutAware === 'boolean') $('groutAware').checked = o.groutAware;
  if (o.stock === 'greedy' || o.stock === 'optimal') $('stock').value = o.stock;
  if (isFinite(o.overage)) $('overage').value = o.overage;
  if (o.tone) for (const k of ['gamma', 'brightness', 'saturation']) if (o.tone[k] > 0) $(k).value = o.tone[k];
  const r = o.regions;
  if (r && typeof r === 'object') {
    const reg = state.regions;
    reg.on = r.on === true;
    if (Number.isInteger(r.priority) && r.priority >= 1 && r.priority <= 5) reg.priority = r.priority;
    if (METHODS.some((m) => m.id === r.subjectMethod)) reg.subjectMethod = r.subjectMethod;
    if (r.params) for (const m of METHODS) reg.params[m.id] = { ...defaultsFor(m), ...(r.params[m.id] || {}) };
    if (r.brush >= 2 && r.brush <= 200) reg.brush = r.brush;
  }
}

// ------------------------------------------------------------------- units
export const L = (mm, dp) => fmtLen(mm, state.units, dp);
export const unitLabel = () => (state.units === 'in' ? 'in' : 'mm');

// ------------------------------------------------------------------- misc
export function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = cls;
}

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
