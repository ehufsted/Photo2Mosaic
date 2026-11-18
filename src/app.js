// UI wiring. Compute happens in worker.js; this module gathers settings, paints
// the plan and exports it. The only file that knows what a DOM is (plus
// svg.js's download helper).
//
// LENGTHS ARE HELD IN mm. Every length field (class "len", and the tile sizes)
// shows its value in the chosen units, and `state.len` / the tile set keep the
// millimeters; switching units only rewrites what the fields display.
//
// THE PREVIEW IS DRAWN FROM THE PLAN, not from pixels the worker made: the plan
// is geometry in mm, so every view is crisp at any zoom, and what is on screen is
// exactly what the templates will print.

import { METHODS, byId, defaultsFor, paramVisible } from './methods/index.js';
import { defaultTileSet, parseTileSet, tileSetJSON, hasLimits, sizesInUse } from './core/tiles.js';
import { SIZE_MEANS } from './core/lattice.js';
import { toMm, fromMm, applyTone, pieceGeometry } from './core/units.js';
import { hexToLinear, linearToHex, inkOn, LINEAR_LUT, normalizeHex } from './core/color.js';
import { inside } from './core/geom.js';
import { sectionSVG, pieceSVG, tilesBox, labelSize, downloadFile } from './core/svg.js';
import { planHTML, PAPERS, pageWindows, fmtLen, areaText, volumeText } from './core/printout.js';
import { bomCSV } from './core/bom.js';
import { generateSample } from './app/samples.js';
import { extractPalette, paletteClusters, suggestGrout } from './core/palette.js';
import { projectJSON, parseProject, NO_REGIONS } from './core/project.js';
import { createMask, paintStroke, suggestMask, encodeMask, maskShare } from './core/regions.js';
import { shrinkLinear, meanDeltaE, apparentPx, mergeDistance, SCREEN_M } from './core/distance.js';
import { DEFAULTS } from './core/units.js';
import { tileArea, cellArea } from './core/lattice.js';

const $ = (id) => document.getElementById(id);
const STORE = 'photo2mosaic.v1';

const LEN_IDS = ['widthMm', 'heightMm', 'grout', 'edge', 'sectionMm', 'thickness'];

const state = {
  rgba: null,           // {width, height, data} as loaded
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
};
window.photo2Mosaic = state;   // for driving the app from DevTools / the CDP harness

// ------------------------------------------------------------------ persistence
// Only conveniences live in localStorage (the tile set and settings a person
// typed): a private window or blocked storage just starts from the defaults.
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({
      units: state.units, len: state.len, tileSet: state.tileSet, methodId: state.methodId, params: state.params,
      groutColor: $('groutColor').value, groutAware: $('groutAware').checked, stock: $('stock').value,
      overage: $('overage').value,
      // the region's settings, not its mask: that belongs to one image (a project keeps it)
      regions: { on: state.regions.on, priority: state.regions.priority, subjectMethod: state.regions.subjectMethod, params: state.regions.params, brush: state.regions.brush },
    }));
  } catch { /* storage unavailable */ }
}

function restore() {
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

// ------------------------------------------------------------------ worker
let worker = null;

function spawnWorker() {
  try {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = onWorkerMessage;
    w.onerror = (e) => setStatus(`worker error: ${e.message}`, 'bad');
    return w;
  } catch (err) {
    setStatus('module workers unavailable — see console', 'bad');
    console.error(err);
    return null;
  }
}
worker = spawnWorker();

/** A busy worker cannot see a stop message; terminating it is the only cancel. */
function cancelInFlight() {
  if (!worker || !state.pending) return;
  worker.terminate();
  worker = spawnWorker();
  state.pending = false;
}

function onWorkerMessage(ev) {
  const msg = ev.data;
  if (msg.jobId !== state.jobId) return;
  if (msg.type === 'progress') { setStatus(msg.stage + '…'); return; }
  if (msg.type === 'error') {
    state.pending = false;
    setStatus(`error: ${msg.message}`, 'bad');
    console.error(msg.stack || msg.message);
    // the tile cap gets an alert, but only once until a run succeeds again:
    // typing a width digit by digit must not raise one per keystroke
    if (msg.code === 'TOO_MANY_TILES' && !state.alerted) {
      state.alerted = true;
      window.alert(`Too many tiles for one plan.

${msg.message}.`);
    }
    return;
  }
  if (msg.type === 'done') {
    state.pending = false;
    state.alerted = false;
    state.plan = msg.plan;
    state.hit = buildHit(msg.plan);
    setStatus(`ready · ${(msg.ms / 1000).toFixed(1)} s`);
    paint();
    updateStats();
    renderBom();
  }
}

// ----------------------------------------------------------------- settings
const num = (id) => parseFloat($(id).value);

function readSettings() {
  return {
    ...state.len,
    units: state.units,
    shape: state.tileSet.shape,
    tiles: state.tileSet.types,
    groutColor: $('groutColor').value,
    groutAware: $('groutAware').checked,
    stock: $('stock').value,
    overage: num('overage') || 0,
    gamma: num('gamma'), brightness: num('brightness'), saturation: num('saturation'),
    regions: regionSettings(),
  };
}

/** The region as the pipeline takes it (s.regions), or null when there is none to use. */
function regionSettings() {
  const r = state.regions;
  if (!r.on || !r.mask || !maskShare(r.mask)) return null;
  const subjectMethod = r.subjectMethod && r.subjectMethod !== state.methodId ? r.subjectMethod : null;
  return { on: true, mask: r.mask, priority: r.priority, subjectMethod, subjectParams: subjectMethod ? r.params[subjectMethod] : undefined };
}

/** Catch settings the pipeline would reject, and say why here rather than as an error. */
function validate(s) {
  if (!(s.widthMm > 0)) return 'enter a width';
  if (!(s.heightMm >= 0)) return 'height must be 0 (from the image) or more';
  if (!(s.grout >= 0) || !(s.edge >= 0)) return 'grout and edge gap cannot be negative';
  const sizes = sizesInUse(s.tiles);
  if (!sizes.length) return 'tick at least one tile type';
  if (s.tiles.some((t) => t.use && !(t.size > 0))) return 'every tile type in use needs a size';
  return '';
}

function run() {
  if (!state.rgba || !worker) return;
  const settings = readSettings();
  updatePieceNote(settings);
  const problem = validate(settings);
  if (problem) { setStatus(problem, 'bad'); return; }
  save();
  cancelInFlight();
  if (!worker) return;
  state.jobId++;
  state.pending = true;
  setStatus('working…');
  worker.postMessage({
    type: 'run', jobId: state.jobId, rgba: state.rgba, settings,
    methodId: state.methodId, params: state.params[state.methodId],
  });
}

let runTimer = null;
function scheduleRun(delay = 250) {
  clearTimeout(runTimer);
  runTimer = setTimeout(run, delay);
}

// ------------------------------------------------------------------- units
const L = (mm, dp) => fmtLen(mm, state.units, dp);
const unitLabel = () => (state.units === 'in' ? 'in' : 'mm');

function showLengths() {
  for (const id of LEN_IDS) $(id).value = L(state.len[id], state.units === 'in' ? 4 : 2);
  for (const el of document.querySelectorAll('.u')) el.textContent = unitLabel();
  for (const b of document.querySelectorAll('#unitSeg button')) b.setAttribute('aria-pressed', String(b.dataset.units === state.units));
}

function bindLengths() {
  for (const id of LEN_IDS) {
    $(id).addEventListener('input', () => {
      const v = parseFloat($(id).value);
      if (isFinite(v)) { state.len[id] = toMm(v, state.units); scheduleRun(); }
    });
  }
  for (const b of document.querySelectorAll('#unitSeg button')) {
    b.addEventListener('click', () => {
      state.units = b.dataset.units;
      showLengths();
      renderTypes();
      showRegions();
      updatePieceNote(readSettings());
      updateStats();
      renderBom();
      save();
    });
  }
}

function updatePieceNote(s) {
  if (!state.rgba) return;
  const geo = pieceGeometry(state.rgba, s);
  const other = state.units === 'in' ? 'mm' : 'in';
  $('pieceNote').innerHTML = `piece <b>${L(geo.W)} × ${L(geo.H)} ${unitLabel()}</b> ` +
    `(${fmtLen(geo.W, other)} × ${fmtLen(geo.H, other)} ${other})` +
    (s.heightMm > 0 ? ' · image cropped to cover' : '');
}

// --------------------------------------------------------------- tile set
function renderTypes() {
  const set = state.tileSet;
  $('shape').value = set.shape;
  $('sizeMeans').textContent = `Size is the tile's ${SIZE_MEANS[set.shape]}, in ${state.units === 'in' ? 'inches' : 'mm'}.`;
  const host = $('typeRows');
  host.innerHTML = '';
  set.types.forEach((t, i) => {
    const tr = document.createElement('tr');
    if (!t.use) tr.className = 'off';
    tr.innerHTML =
      `<td><input type="checkbox" class="use"${t.use ? ' checked' : ''}></td>` +
      `<td class="num">${i + 1}</td>` +
      `<td><input type="color" class="hex" value="${t.hex}"></td>` +
      `<td><input type="text" class="name" maxlength="60"></td>` +
      `<td><input type="number" class="size" min="0" step="any" value="${L(t.size, state.units === 'in' ? 4 : 2)}"></td>` +
      `<td><input type="number" class="count" min="0" step="1" placeholder="∞" value="${t.count ?? ''}"></td>` +
      '<td><button class="pick" title="sample this color from a photo">◎</button>' +
      `<button class="del" title="remove this type">✕</button></td>`;
    tr.querySelector('.name').value = t.name;
    const on = (sel, ev, fn) => tr.querySelector(sel).addEventListener(ev, fn);
    on('.use', 'change', (e) => { t.use = e.target.checked; tr.className = t.use ? '' : 'off'; changed(); });
    on('.hex', 'input', (e) => { t.hex = e.target.value; changed(); });
    on('.name', 'input', (e) => { t.name = e.target.value; changed(); });
    on('.size', 'input', (e) => { const v = parseFloat(e.target.value); if (v > 0) { t.size = toMm(v, state.units); changed(); } });
    on('.count', 'input', (e) => {
      const v = e.target.value.trim();
      t.count = v === '' ? null : Math.max(0, Math.floor(Number(v)) || 0);
      $('stockRow').hidden = !hasLimits(set.types);
      changed();
    });
    on('.pick', 'click', () => openPhoto(i));
    on('.del', 'click', () => {
      if (set.types.length <= 1) return;
      set.types.splice(i, 1);
      renderTypes();
      changed();
    });
    host.appendChild(tr);
  });
  $('stockRow').hidden = !hasLimits(set.types);
}

function changed() { save(); scheduleRun(); }

function addType(hex = '#808080', name = '') {
  const set = state.tileSet;
  const last = set.types[set.types.length - 1];
  set.types.push({ name: name || `Tile ${set.types.length + 1}`, hex, size: last ? last.size : 20, count: null, use: true });
  renderTypes();
  changed();
}

function bindTileSet() {
  $('shape').addEventListener('change', () => { state.tileSet.shape = $('shape').value; renderTypes(); buildParamUI(); changed(); });
  $('addType').addEventListener('click', () => addType());
  $('saveSet').addEventListener('click', () => downloadFile(tileSetJSON(state.tileSet), `tiles-${state.tileSet.shape}.json`, 'application/json'));
  $('loadSet').addEventListener('click', () => $('setFile').click());
  $('setFile').addEventListener('change', async () => {
    const f = $('setFile').files[0];
    $('setFile').value = '';
    if (!f) return;
    try {
      const { set, problems } = parseTileSet(await f.text());
      state.tileSet = set;
      renderTypes();
      buildParamUI();
      changed();
      setStatus(problems.length ? `loaded, with problems: ${problems.join('; ')}` : `loaded ${set.types.length} tile types`, problems.length ? 'warn' : '');
    } catch (err) {
      setStatus(`could not load the tile set: ${err.message}`, 'bad');
    }
  });
  $('stock').addEventListener('change', changed);
  $('overage').addEventListener('input', changed);
}

// ------------------------------------------------------- sample from a photo
const photo = { data: null, w: 0, h: 0, target: -1, picked: null };

function openPhoto(target = -1) {
  photo.target = target;
  renderPhotoTargets();
  $('photoDlg').showModal();
  if (!photo.data) $('photoFile').click();
}

function renderPhotoTargets() {
  const sel = $('photoTarget');
  sel.innerHTML = state.tileSet.types.map((t, i) => `<option value="${i}">#${i + 1} ${escapeHtml(t.name)}</option>`).join('');
  if (photo.target >= 0) sel.value = String(photo.target);
}

function bindPhoto() {
  $('samplePhoto').addEventListener('click', () => openPhoto());
  $('photoLoad').addEventListener('click', () => $('photoFile').click());
  $('photoFile').addEventListener('change', async () => {
    const f = $('photoFile').files[0];
    $('photoFile').value = '';
    if (!f) return;
    let img;
    try {
      img = await loadFile(f, 2000);
    } catch (err) {
      $('photoHex').textContent = `${err.message} (${f.name})`;
      return;
    }
    $('photoHex').textContent = 'click a tile';
    const c = $('photoCanvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    photo.data = img.data; photo.w = img.width; photo.h = img.height;
  });
  const showR = () => { $('photoRadiusVal').textContent = $('photoRadius').value; };
  $('photoRadius').addEventListener('input', showR);
  showR();
  $('photoCanvas').addEventListener('click', (e) => {
    if (!photo.data) return;
    const c = $('photoCanvas'), r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width, y = ((e.clientY - r.top) / r.height) * c.height;
    const R = parseInt($('photoRadius').value, 10);
    const sum = [0, 0, 0];
    let n = 0;
    for (let yy = Math.max(0, Math.round(y - R)); yy <= Math.min(photo.h - 1, Math.round(y + R)); yy++) {
      for (let xx = Math.max(0, Math.round(x - R)); xx <= Math.min(photo.w - 1, Math.round(x + R)); xx++) {
        if ((xx - x) ** 2 + (yy - y) ** 2 > R * R) continue;
        const q = 4 * (yy * photo.w + xx);
        for (let k = 0; k < 3; k++) sum[k] += LINEAR_LUT[photo.data[q + k]];
        n++;
      }
    }
    if (!n) return;
    photo.picked = linearToHex(sum.map((v) => v / n));
    $('photoSwatch').style.background = photo.picked;
    $('photoHex').textContent = photo.picked;
    $('photoApply').disabled = false;
    $('photoAdd').disabled = false;
  });
  $('photoApply').addEventListener('click', () => {
    const i = parseInt($('photoTarget').value, 10);
    const t = state.tileSet.types[i];
    if (!t || !photo.picked) return;
    t.hex = photo.picked;
    renderTypes();
    changed();
  });
  $('photoAdd').addEventListener('click', () => {
    if (!photo.picked) return;
    addType(photo.picked, `Sampled ${photo.picked}`);
    photo.target = state.tileSet.types.length - 1;
    renderPhotoTargets();
  });
  $('photoClose').addEventListener('click', () => $('photoDlg').close());
}

// ---------------------------------------------------------- palette from image
/** The share of a cell the grout takes, for the set's shape at size s (mm). */
const groutShare = (shape, s) => Math.max(0, 1 - tileArea(shape, s) / cellArea(shape, s, state.len.grout));

/** The palette, and the suggested grout when asked for (null otherwise); the palette allows for that grout. */
function paletteFromImage() {
  if (!state.rgba) return { pal: [], sug: null };
  const n = Math.max(2, Math.min(40, parseInt($('palN').value, 10) || 12));
  const size = toMm(parseFloat($('palSize').value) || 20, state.units);
  const toned = applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation'));
  const allow = $('palGrout').checked, groutFrac = groutShare(state.tileSet.shape, size);
  const clusters = paletteClusters(toned, n);
  const sug = $('palSuggest').checked
    ? suggestGrout(toned, n, { groutFrac, allow, neutral: $('palNeutral').checked, current: hexToLinear($('groutColor').value), clusters })
    : null;
  const grout = sug ? sug.rgb : hexToLinear($('groutColor').value);
  return { pal: extractPalette(toned, n, allow ? { grout, groutFrac, clusters } : { clusters }), sug };
}

function renderPalette() {
  const { pal, sug } = paletteFromImage();
  $('palGroutRow').hidden = !sug;
  if (sug) {
    const cur = $('groutColor').value;
    $('palGroutSw').style.background = sug.hex;
    $('palGroutText').textContent = `grout ${sug.hex}: these tiles over it miss the image by ΔE ${sug.miss.toFixed(1)} on average ` +
      `(${sug.current.miss.toFixed(1)} over your ${cur}); grid contrast ${sug.contrast.toFixed(0)} (${sug.current.contrast.toFixed(0)})`;
  }
  $('palSwatches').innerHTML = pal.map((q) =>
    `<div class="palswatch" title="tile ${q.hex}; with its grout it looks like ${q.seen}${q.clipped ? ` (out of reach: the nearest tile still misses by ΔE ${q.miss.toFixed(1)} with this grout)` : ''}">` +
    `<span class="chip" style="background:${q.hex}"></span><span class="seen" style="background:${q.seen}"></span>` +
    `<span>${(100 * q.share).toFixed(1)}%${q.clipped ? ' ⚠' : ''}</span></div>`).join('');
  const clipped = pal.filter((q) => q.clipped).length;
  $('palNote').textContent = `${pal.length} colors, largest share first: each tile, and beside it the image color it stands for.` +
    (clipped ? ` ${clipped} marked ⚠ cannot be reached with this grout: even the nearest tile misses by more than 2 ΔE (a darker or lighter grout, or narrower joints, would help).` : '');
  return { pal, sug };
}

function bindPalette() {
  $('fromImage').addEventListener('click', () => {
    if (!state.rgba) return;
    const first = state.tileSet.types[0];
    $('palSize').value = L(first ? first.size : 20, state.units === 'in' ? 4 : 2);
    $('palGrout').checked = $('groutAware').checked;
    renderPalette();
    $('paletteDlg').showModal();
  });
  let timer = null;
  for (const id of ['palN', 'palSize', 'palGrout', 'palSuggest', 'palNeutral']) {
    $(id).addEventListener($(id).type === 'checkbox' ? 'change' : 'input', () => { clearTimeout(timer); timer = setTimeout(renderPalette, 150); });
  }
  $('palApply').addEventListener('click', () => {
    clearTimeout(timer);
    const { pal, sug } = renderPalette();
    if (!pal.length) return;
    if (sug) {
      $('groutColor').value = sug.hex;
      $('groutHex').textContent = sug.hex;
    }
    const size = toMm(parseFloat($('palSize').value) || 20, state.units);
    const types = pal.map((q, i) => ({ name: `Image ${i + 1} (${Math.round(100 * q.share)}%)`, hex: q.hex, size, count: null, use: true }));
    if ($('palMode').value === 'add') state.tileSet.types.push(...types);
    else state.tileSet.types = types;
    $('paletteDlg').close();
    renderTypes();
    changed();
    setStatus(`${types.length} tile colors from the image${sug ? `, grout ${sug.hex}` : ''}`);
  });
  $('palClose').addEventListener('click', () => $('paletteDlg').close());
}

// ------------------------------------------------------------- method params
function buildMethodSelect() {
  const sel = $('method');
  sel.innerHTML = METHODS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
  sel.value = state.methodId;
  sel.addEventListener('change', () => {
    state.methodId = sel.value;
    buildParamUI();
    changed();
  });
}

function buildParamUI() {
  const m = byId(state.methodId);
  $('methodBlurb').textContent = m.blurb;
  const env = { shape: state.tileSet.shape, nSizes: sizesInUse(state.tileSet.types).length };
  renderParams($('methodParams'), m.params, state.params[m.id], env, buildParamUI, 'param');
  buildRegionParamUI();   // "same as the Layout" names the Layout method
}

/** Controls for a method's params, as in HalftoneCuttable: range, select or checkbox; `rebuild` redraws them when one gates others. */
function renderParams(host, defs, values, env, rebuild, prefix) {
  host.innerHTML = '';
  for (const p of defs) {
    if (!paramVisible(p, values, env)) continue;
    const id = `${prefix}-${p.key}`;
    let el;
    if (p.type === 'checkbox') {
      el = document.createElement('label');
      el.className = 'check';
      el.innerHTML = `<input type="checkbox" id="${id}"> ${p.label}`;
      const input = el.querySelector('input');
      input.checked = !!values[p.key];
      input.addEventListener('change', () => { values[p.key] = input.checked; rebuild(); changed(); });
    } else if (p.type === 'select') {
      el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = `<label for="${id}">${p.label}</label><select id="${id}">` +
        p.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('') + '</select>';
      const input = el.querySelector('select');
      input.value = values[p.key];
      input.addEventListener('change', () => { values[p.key] = input.value; rebuild(); changed(); });
    } else {
      el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = `<label for="${id}">${p.label}</label>` +
        `<input type="range" id="${id}" min="${p.min}" max="${p.max}" step="${p.step}"><span class="val"></span>`;
      const input = el.querySelector('input'), val = el.querySelector('.val');
      const dp = p.dp ?? (p.step >= 1 ? 0 : 2);
      const show = () => { val.textContent = Number(input.value).toFixed(dp) + (p.unit ? ` ${p.unit}` : ''); };
      input.value = values[p.key];
      show();
      input.addEventListener('input', () => { values[p.key] = parseFloat(input.value); show(); changed(); });
    }
    if (p.hint) el.title = p.hint;
    host.appendChild(el);
  }
}

// --------------------------------------------------------- subject region
// The mask is painted in the Regions view (the image, the subject tinted) and
// starts from Suggest the first time it is used on an image. Ticking it off
// keeps the mask, so ticking it back on brings the same region back.

/** The subject layout's select ("same as the Layout" first) and its settings. */
function buildRegionParamUI() {
  const r = state.regions, sel = $('regMethod');
  const same = byId(state.methodId);
  sel.innerHTML = `<option value="">Same as the Layout (${same.label})</option>` +
    METHODS.filter((m) => m.id !== state.methodId).map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
  const own = r.subjectMethod && r.subjectMethod !== state.methodId ? r.subjectMethod : '';
  sel.value = own;
  if (!own) { $('regMethodBlurb').textContent = 'The subject is laid like the rest; only its colors come first.'; $('regParams').innerHTML = ''; return; }
  const m = byId(own);
  $('regMethodBlurb').textContent = `${m.blurb} The background keeps the Layout's method; where the two meet, the subject's tiles win.`;
  const env = { shape: state.tileSet.shape, nSizes: sizesInUse(state.tileSet.types).length };
  renderParams($('regParams'), m.params, r.params[m.id], env, buildRegionParamUI, 'rparam');
}

/** A mask for this image: the suggestion, unless one of the right size is already there. */
function ensureMask() {
  const r = state.regions;
  if (!state.rgba) return;
  const fresh = createMask(state.rgba.width, state.rgba.height);
  if (r.mask && r.mask.w === fresh.w && r.mask.h === fresh.h) return;
  r.mask = suggestRegion();
  refreshMaskCanvas();
}

const suggestRegion = () => suggestMask(applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation')));

/** The mask as a canvas: the subject tinted, the rest clear. */
function refreshMaskCanvas() {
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

function showRegions() {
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

function setView(v) {
  state.view = v;
  for (const o of document.querySelectorAll('#viewSeg button')) o.setAttribute('aria-pressed', String(o.dataset.view === v));
  paint();
}

function bindRegions() {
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
    r.mask = suggestRegion();
    refreshMaskCanvas();
    updateRegionNote();
    setView('regions');
    changed();
  });
  $('regClear').addEventListener('click', () => {
    if (!r.mask) return;
    r.mask.data.fill(0);
    refreshMaskCanvas();
    updateRegionNote();
    setView('regions');
    changed();
  });
  $('regView').addEventListener('click', () => setView('regions'));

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

// ------------------------------------------------------------------- paint
const MAX_BACKING = 8192;

/** Canvas sized for the view; returns the px-per-mm transform. */
function sizeCanvas(plan) {
  const canvas = $('view');
  const stage = $('stage');
  const { W, H } = plan.piece;
  const fit = Math.min((stage.clientWidth - 28) / W, (stage.clientHeight - 28) / H);
  const zoom = parseFloat($('zoom').value) || 1;
  let cssPerMm = Math.max(0.05, fit * zoom);
  const dpr = window.devicePixelRatio || 1;
  let k = cssPerMm * dpr;
  if (Math.max(W, H) * k > MAX_BACKING) { k = MAX_BACKING / Math.max(W, H); cssPerMm = k / dpr; }
  canvas.width = Math.max(1, Math.round(W * k));
  canvas.height = Math.max(1, Math.round(H * k));
  canvas.style.width = `${Math.round(W * cssPerMm)}px`;
  canvas.style.height = `${Math.round(H * cssPerMm)}px`;
  return { k, cssPerMm };
}

function tilePath(t, path = new Path2D()) {
  if (t.kind === 'circle') {
    path.moveTo(t.cx + t.r, t.cy);
    path.arc(t.cx, t.cy, t.r, 0, 2 * Math.PI);
  } else {
    path.moveTo(t.pts[0], t.pts[1]);
    for (let i = 2; i < t.pts.length; i += 2) path.lineTo(t.pts[i], t.pts[i + 1]);
    path.closePath();
  }
  return path;
}

/** Draw the plan in a view onto a 2D context already scaled to mm. */
function drawPlan(ctx, plan, view, pxPerMm) {
  const { W, H } = plan.piece;
  if (view === 'source' || view === 'guides') {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (state.toned) {
      const R = plan.imageRect;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      ctx.imageSmoothingQuality = 'high';
      if (view === 'guides') ctx.globalAlpha = 0.35;
      ctx.drawImage(state.toned, R.x, R.y, R.w, R.h);
      ctx.restore();
    }
    if (view === 'guides') return drawGuides(ctx, plan, pxPerMm);
    return;
  }
  ctx.fillStyle = view === 'diff' ? '#3a3a3a' : plan.grout.hex;
  ctx.fillRect(0, 0, W, H);
  if (view === 'diff') {
    // ΔE as a sequential ramp: white (0) through amber to dark red (20+)
    const bins = new Map();
    for (const t of plan.tiles) {
      const b = Math.min(20, Math.round(t.dE));
      if (!bins.has(b)) bins.set(b, new Path2D());
      tilePath(t, bins.get(b));
    }
    for (const [b, p] of bins) { ctx.fillStyle = diffColor(b / 20); ctx.fill(p); }
    return;
  }
  const byType = new Map();
  for (const t of plan.tiles) {
    if (!byType.has(t.t)) byType.set(t.t, new Path2D());
    tilePath(t, byType.get(t.t));
  }
  for (const [ti, p] of byType) {
    ctx.fillStyle = ti >= 0 ? plan.types[ti].hex : '#ff00ff';
    ctx.fill(p);
  }
  if (view === 'numbers') {
    const over = new Path2D();
    let anyOver = false;
    for (const t of plan.tiles) if (t.over) { tilePath(t, over); anyOver = true; }
    if (anyOver) {
      ctx.strokeStyle = '#ff00ff';
      ctx.lineWidth = Math.max(0.6, 2 / pxPerMm);
      ctx.stroke(over);
    }
    // readable when the SMALLEST tile's number is (with mixed sizes the first
    // tile can be a large one)
    let smallest = Infinity;
    for (const t of plan.tiles) if (t.size < smallest) smallest = t.size;
    const small = labelSize(plan, { size: isFinite(smallest) ? smallest : 10 }) * pxPerMm;
    if (small < 7) return 'zoom in to read the numbers';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const inks = plan.types.map((ty) => inkOn(hexToLinear(ty.hex)));
    let lastFont = '';
    for (const t of plan.tiles) {
      if (t.t < 0) continue;
      const f = `${labelSize(plan, t).toFixed(2)}px Arial, Helvetica, sans-serif`;
      if (f !== lastFont) { ctx.font = f; lastFont = f; }
      ctx.fillStyle = inks[t.t];
      ctx.fillText(String(plan.types[t.t].num), t.cx, t.cy);
    }
  }
  return '';
}

/** The lines a course method followed: guide pixels (magenta) and courses (cyan). */
function drawGuides(ctx, plan, pxPerMm) {
  const d = plan.debug;
  if (!d) return 'this method lays tiles on a lattice: there are no guides to show';
  if (d.guide) {
    ctx.fillStyle = '#ff3df5';
    const r = Math.max(d.guidePx || 1, 1.5 / pxPerMm);
    for (let i = 0; i < d.guide.length; i += 2) ctx.fillRect(d.guide[i] - r / 2, d.guide[i + 1] - r / 2, r, r);
  }
  ctx.strokeStyle = '#3df2ff';
  ctx.lineWidth = Math.max(0.4, 1.2 / pxPerMm);
  for (const c of d.courses || []) {
    if (c.pts.length < 4) continue;
    ctx.beginPath();
    ctx.moveTo(c.pts[0], c.pts[1]);
    for (let i = 2; i < c.pts.length; i += 2) ctx.lineTo(c.pts[i], c.pts[i + 1]);
    if (c.closed) ctx.closePath();
    ctx.stroke();
  }
  return '';
}

function diffColor(u) {
  // white -> amber -> dark red
  const a = [255, 255, 255], b = [240, 170, 40], c = [140, 20, 20];
  const [p, q, s] = u < 0.5 ? [a, b, u / 0.5] : [b, c, (u - 0.5) / 0.5];
  return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * s)).join(',')})`;
}

function drawSections(ctx, plan, pxPerMm) {
  ctx.save();
  ctx.lineWidth = Math.max(0.5, 2 / pxPerMm);
  ctx.strokeStyle = '#ffffff';
  ctx.setLineDash([6 / pxPerMm, 4 / pxPerMm]);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  // the label is a chip in the section's top-left corner, about 14 px tall
  // on screen, so it never hides the numbers it labels
  const fs = Math.max(14 / pxPerMm * (window.devicePixelRatio || 1), 1);
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  for (const sec of plan.sections) {
    const b = tilesBox(plan.tiles, sec.tiles);
    ctx.setLineDash([6 / pxPerMm, 4 / pxPerMm]);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    const w = ctx.measureText(sec.label).width + fs * 0.6;
    ctx.fillStyle = '#000000b0';
    ctx.fillRect(b.x0, b.y0, w, fs * 1.3);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sec.label, b.x0 + fs * 0.3, b.y0 + fs * 0.15);
  }
  ctx.restore();
}

const HINTS = {
  mosaic: 'tiles in their colors, on the grout',
  numbers: 'each tile\'s type number, as on the templates (magenta outline: beyond stock)',
  source: 'the image, where it lies on the piece',
  diff: 'ΔE per tile: white = on target, amber ≈ 10, dark red = 20 or more',
  guides: 'magenta: the outlines (Andamento) or main lines (Flow lines) the courses follow; cyan: the courses the tiles were laid along',
};

function paint() {
  const plan = state.plan;
  if (!plan) return;
  $('distControls').hidden = state.view !== 'distance';
  if (state.view === 'distance') { paintDistance(plan); return; }
  const canvas = $('view');
  const { k } = sizeCanvas(plan);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (state.view === 'regions') { drawRegions(ctx, plan, k); return; }
  const msg = drawPlan(ctx, plan, state.view, k);
  if ($('showSections').checked && plan.sections.length > 1) drawSections(ctx, plan, k);
  $('hint').textContent = msg || HINTS[state.view] || '';
}

/** The Regions view: the image, the subject tinted over it, and the brush. */
function drawRegions(ctx, plan, pxPerMm) {
  const r = state.regions;
  drawPlan(ctx, plan, 'source', pxPerMm);
  const R = plan.imageRect;
  if (r.on && state.maskCanvas) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, plan.piece.W, plan.piece.H); ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(state.maskCanvas, R.x, R.y, R.w, R.h);
    ctx.restore();
  }
  if (r.on && state.brushAt) {
    ctx.save();
    ctx.lineWidth = 1.5 / pxPerMm;
    ctx.strokeStyle = r.paint ? '#ff3df5' : '#ffffff';
    ctx.setLineDash(r.paint ? [] : [4 / pxPerMm, 3 / pxPerMm]);
    ctx.beginPath();
    ctx.arc(state.brushAt[0], state.brushAt[1], r.brush / 2, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }
  $('hint').textContent = !r.on ? 'tick Use a subject region (Subject region section) to paint one'
    : `${r.paint ? 'paint' : 'erase'} with the mouse (brush ${L(r.brush)} ${unitLabel()}); magenta = the subject`;
}

/**
 * The Distance view (core/distance.js): the mosaic at the size it subtends from
 * D meters, averaged into CSS pixels in linear light, beside the image shrunk
 * the same way, with the mean ΔE between them as seen from there.
 */
function paintDistance(plan) {
  const D = num('distM');
  $('distVal').textContent = `${D} m`;
  const { W, H } = plan.piece;
  const tw = Math.max(8, Math.min(3000, Math.round(apparentPx(W, D))));
  const th = Math.max(8, Math.round((tw * H) / W));
  // render at about 4 samples per target pixel, then average them down
  const k = Math.min(8, (4 * tw) / W, Math.sqrt(12e6 / (W * H)));
  const hw = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
  const render = (view) => {
    const c = document.createElement('canvas');
    c.width = hw; c.height = hh;
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    drawPlan(g, plan, view, k);
    return shrinkLinear(g.getImageData(0, 0, hw, hh).data, hw, hh, tw, th);
  };
  const mosaic = render('mosaic');
  const compare = $('distCompare').checked;
  const image = render('source');
  const gap = compare ? 16 : 0;
  const canvas = $('view');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round((compare ? 2 * tw + gap : tw) * dpr);
  canvas.height = Math.round(th * dpr);
  canvas.style.width = `${compare ? 2 * tw + gap : tw}px`;
  canvas.style.height = `${th}px`;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1d1f26';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  const put = (px, x) => {
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    c.getContext('2d').putImageData(new ImageData(px, tw, th), 0, 0);
    ctx.drawImage(c, 0, 0, tw, th, x * dpr, 0, tw * dpr, th * dpr);
  };
  put(mosaic, 0);
  if (compare) put(image, tw + gap);
  let smallest = Infinity;
  for (const t of plan.tiles) smallest = Math.min(smallest, t.size);
  const merge = mergeDistance(smallest + plan.grout.width);
  $('hint').textContent = `as seen from ${D} m, if you sit ${SCREEN_M} m from a 96 dpi screen${compare ? ' (the image on the right)' : ''}: ` +
    `ΔE ${meanDeltaE(mosaic, image).toFixed(1)} pixel for pixel; ` +
    (D < merge ? `the tiles still show as tiles (they merge into color from about ${Math.round(merge)} m)` : 'the tiles have merged into color');
}

// --------------------------------------------------------------- hover
function buildHit(plan) {
  // a loop, not Math.max(...): a spread of 125 k+ values overflows the stack
  let biggest = 1;
  for (const t of plan.tiles) if (t.size > biggest) biggest = t.size;
  const cell = biggest * 1.5;
  const grid = new Map();
  plan.tiles.forEach((t, i) => {
    const kk = `${Math.floor(t.cx / cell)},${Math.floor(t.cy / cell)}`;
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(i);
  });
  return { cell, grid };
}

function tileAt(x, y) {
  const plan = state.plan, hit = state.hit;
  if (!plan || !hit) return -1;
  const i0 = Math.floor(x / hit.cell), j0 = Math.floor(y / hit.cell);
  for (let i = i0 - 1; i <= i0 + 1; i++) {
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const n of hit.grid.get(`${i},${j}`) || []) {
        const t = plan.tiles[n];
        if (t.kind === 'circle' ? Math.hypot(x - t.cx, y - t.cy) <= t.r : inside(t.pts, x, y)) return n;
      }
    }
  }
  return -1;
}

function bindHover() {
  const canvas = $('view');
  canvas.addEventListener('mousemove', (e) => {
    const plan = state.plan;
    // the distance view is not drawn to the piece's scale; the regions view's hint is the brush's
    if (!plan || state.view === 'distance' || state.view === 'regions') return;
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * plan.piece.W, y = ((e.clientY - r.top) / r.height) * plan.piece.H;
    const n = tileAt(x, y);
    if (n < 0) { $('hint').textContent = `${L(x)}, ${L(y)} ${unitLabel()}`; return; }
    const t = plan.tiles[n], ty = plan.types[t.t];
    $('hint').textContent = `#${ty ? ty.num : '?'} ${ty ? ty.name : ''} · ${L(t.size)} ${unitLabel()} · section ${plan.sections[t.sec].label}` +
      ` · ΔE ${t.dE.toFixed(1)} · image ${t.target}${t.over ? ' · beyond stock' : ''}`;
  });
  canvas.addEventListener('mouseleave', () => { if (state.view !== 'regions') $('hint').textContent = HINTS[state.view] || ''; });
}

// ------------------------------------------------------------------- stats
function setStat(id, text, cls = '') {
  const el = $(id);
  el.textContent = text;
  el.className = cls;
}

function updateStats() {
  const plan = state.plan;
  if (!plan) return;
  const st = plan.stats;
  setStat('statTiles', st.tiles.toLocaleString());
  setStat('statPiece', `${L(plan.piece.W)} × ${L(plan.piece.H)} ${unitLabel()}`);
  const g = plan.sectionGrid;
  setStat('statSections', plan.sections.length > 1 && g.nx ? `${plan.sections.length} (${g.nx}×${g.ny} tiles each)` : String(plan.sections.length));
  setStat('statMean', st.meanDE.toFixed(1), st.meanDE > 10 ? 'warn' : '');
  setStat('statP95', st.p95DE.toFixed(1), st.p95DE > 20 ? 'warn' : '');
  setStat('statOver', st.over.toLocaleString(), st.over ? 'bad' : '');
  $('gapWrap').hidden = !st.gaps;
  if (st.gaps) setStat('statGaps', `${L(st.gaps.min, 2)} / ${L(st.gaps.median, 2)} / ${L(st.gaps.p90, 2)} ${unitLabel()}`);
  const notes = plan.notes.slice();
  if (st.subjectTiles) notes.unshift(`subject ${st.subjectTiles.toLocaleString()} tiles at ×${state.regions.priority}`);
  notes.push(`margins ${L(st.margins.x)} × ${L(st.margins.y)} ${unitLabel()}`);
  $('methodNote').textContent = notes.join(' · ');
}

function renderBom() {
  const plan = state.plan;
  if (!plan) return;
  const b = plan.bom;
  // names from the plan itself: its type indices may not match the tile set
  // being edited (a type deleted since, a rerun still pending or failed)
  const cuts = b.cutDiag + b.cutStraight > 0;
  const cutCell = (r) => (cuts ? `<td title="tiles to cut: diagonally / straight across">${r.cutDiag || r.cutStraight ? `${r.cutDiag}◩ ${r.cutStraight}◫` : ''}</td>` : '');
  const rows = b.rows.map((r) => {
    const name = r.name;
    return `<tr><td>${r.num}</td><td><span class="sw" style="background:${r.hex}"></span></td><td>${escapeHtml(name)}</td>` +
      `<td>${r.placed}</td>${cutCell(r)}<td>${r.withOverage}</td><td>${r.stock ?? '—'}</td>` +
      `<td class="${r.stock !== null && r.toBuy ? 'bad' : ''}">${r.toBuy}</td></tr>`;
  }).join('');
  $('bom').innerHTML = `<thead><tr><th>#</th><th></th><th>Tile</th><th>Tiles</th>${cuts ? '<th title="tiles to cut: diagonally / straight across">Cut</th>' : ''}<th>+ over</th><th>Stock</th><th>To buy</th></tr></thead>` +
    `<tbody>${rows}</tbody><tfoot><tr><td></td><td></td><td>Total</td><td>${b.total}</td>${cuts ? `<td>${b.cutDiag}◩ ${b.cutStraight}◫</td>` : ''}<td>${b.totalWithOverage}</td><td></td><td>${b.totalToBuy}</td></tr></tfoot>`;
  $('groutNote').textContent = `Grout: about ${areaText(b.groutArea, state.units)}, ${volumeText(b.groutVolume, state.units)} at the tile thickness. ` +
    `Tiles cover ${(100 * plan.stats.coverage).toFixed(0)}% of the piece.`;
}

// ------------------------------------------------------------------ export
const fileBase = () => `${state.imageName}-${state.tileSet.shape}`;

function bindExports() {
  $('exportPiece').addEventListener('click', () => {
    if (!state.plan) return;
    downloadFile(pieceSVG(state.plan, { title: state.imageName }).text, `${fileBase()}-piece.svg`, 'image/svg+xml');
  });
  $('exportSections').addEventListener('click', async () => {
    const plan = state.plan;
    if (!plan) return;
    for (let k = 0; k < plan.sections.length; k++) {
      const t = sectionSVG(plan, k, { title: `${state.imageName} ${plan.sections[k].label}` });
      downloadFile(t.text, `${fileBase()}-${plan.sections[k].label}.svg`, 'image/svg+xml');
      // browsers drop downloads fired in one burst
      await new Promise((r) => setTimeout(r, 250));
    }
  });
  $('exportCsv').addEventListener('click', () => {
    if (state.plan) downloadFile(bomCSV(state.plan.bom), `${fileBase()}-bom.csv`, 'text/csv');
  });
  $('exportJson').addEventListener('click', () => {
    if (state.plan) downloadFile(JSON.stringify(state.plan), `${fileBase()}-plan.json`, 'application/json');
  });
  $('exportPng').addEventListener('click', () => {
    if (!state.plan) return;
    const url = renderPNG(state.plan, state.view, 2400);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBase()}-${state.view}.png`;
    a.click();
  });
  $('printPlan').addEventListener('click', () => {
    if (!state.plan) return;
    updatePrintNote();
    $('printDlg').showModal();
  });
  for (const id of ['paper', 'pSummary', 'pTemplates', 'pMaps']) $(id).addEventListener('change', updatePrintNote);
  $('printClose').addEventListener('click', () => $('printDlg').close());
  $('printGo').addEventListener('click', () => {
    const plan = state.plan;
    if (!plan) return;
    const html = planHTML(plan, {
      paper: $('paper').value, units: state.units, title: `${state.imageName} mosaic`,
      summary: $('pSummary').checked, maps: $('pMaps').checked, templates: $('pTemplates').checked,
      mirror: $('pMirror').checked, previewURL: renderPNG(plan, 'mosaic', 1400),
    });
    const w = window.open('', '_blank');
    if (!w) { setStatus('the browser blocked the new window: allow pop-ups for this page', 'bad'); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
    $('printDlg').close();
  });
}

function updatePrintNote() {
  const plan = state.plan;
  if (!plan) return;
  const paper = PAPERS[$('paper').value];
  let pages = $('pSummary').checked ? 1 : 0;
  if ($('pMaps').checked) pages += plan.sections.length;
  if ($('pTemplates').checked) {
    for (let k = 0; k < plan.sections.length; k++) {
      const t = sectionSVG(plan, k);
      pages += pageWindows(t.w, t.h, paper.w - 20, paper.h - 29).windows.length;
    }
  }
  $('printNote').textContent = `${pages} pages. Print at 100% (actual size): each template has a 50 mm bar to check.`;
}

function renderPNG(plan, view, maxPx) {
  const k = maxPx / Math.max(plan.piece.W, plan.piece.H);
  const c = document.createElement('canvas');
  c.width = Math.round(plan.piece.W * k);
  c.height = Math.round(plan.piece.H * k);
  const ctx = c.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawPlan(ctx, plan, view, k);
  return c.toDataURL('image/png');
}

// ------------------------------------------------------------------- image
/** Pixels from a URL, the longest side capped at maxDim. */
function loadImage(url, maxDim = 4000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h);
      resolve({ width: w, height: h, data: d.data });
    };
    img.onerror = () => reject(new Error('could not read that image'));
    img.src = url;
  });
}

/** `mask`: the subject region drawn for this image (a project's); otherwise a new image starts without one. */
function setImage(rgba, name, src, mask = null) {
  state.rgba = rgba;
  state.imageName = name;
  state.imageSrc = src;
  state.regions.mask = mask;
  if (state.regions.on) ensureMask();
  refreshMaskCanvas();
  showRegions();
  updateToned();
  run();
}

/** The toned image as a canvas, for the Source view. */
function updateToned() {
  if (!state.rgba) return;
  const t = applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation'));
  const c = document.createElement('canvas');
  c.width = t.width; c.height = t.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0);
  state.toned = c;
}

async function loadSample(kind, mask = null) {
  if (kind === 'rhino') {
    try { setImage(await loadImage('assets/rhino.jpg'), 'rhino', { kind: 'sample', name: 'rhino' }, mask); return; } catch { kind = 'sphere'; }
  }
  setImage(generateSample(kind).color, kind, { kind: 'sample', name: kind }, mask);
}

function bindImage() {
  const drop = $('drop');
  drop.addEventListener('click', () => $('file').click());
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) openFile(f);
  });
  $('file').addEventListener('change', () => { const f = $('file').files[0]; if (f) openFile(f); $('file').value = ''; });
  for (const b of document.querySelectorAll('[data-sample]')) b.addEventListener('click', () => loadSample(b.dataset.sample));
}

/** loadImage on a File, releasing its object URL afterwards, read or not. */
async function loadFile(f, maxDim) {
  const url = URL.createObjectURL(f);
  try { return await loadImage(url, maxDim); } finally { URL.revokeObjectURL(url); }
}

async function openFile(f) {
  try {
    // the original bytes, kept for projects: a re-encode could shift tiles
    const dataURL = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(new Error('could not read that file'));
      r.readAsDataURL(f);
    });
    setImage(await loadImage(dataURL), f.name.replace(/\.[^.]+$/, '') || 'mosaic', { kind: 'file', name: f.name, dataURL });
  } catch (err) {
    setStatus(err.message, 'bad');
  }
}

// ----------------------------------------------------------------- projects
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
  if (!p.image) { reg.mask = null; showRegions(); updateToned(); run(); setStatus(`project opened without an image${note}`, 'warn'); return; }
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

function bindProjects() {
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

// ------------------------------------------------------------------- misc
function setStatus(text, cls = '') {
  const el = $('status');
  el.textContent = text;
  el.className = cls;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function bindRange(id, fmt) {
  const input = $(id), val = $(`${id}Val`);
  const show = () => { val.textContent = fmt(parseFloat(input.value)); };
  show();
  input.addEventListener('input', () => { show(); updateToned(); scheduleRun(); });
}

function bindViews() {
  for (const b of document.querySelectorAll('#viewSeg button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('showSections').addEventListener('change', paint);
  let distTimer = null;
  $('distM').addEventListener('input', () => { $('distVal').textContent = `${num('distM')} m`; clearTimeout(distTimer); distTimer = setTimeout(paint, 80); });
  $('distCompare').addEventListener('change', paint);
  $('zoom').addEventListener('change', paint);
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(paint, 120); });
}

function init() {
  restore();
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
