// The UI smoke test: drives the real app (index.html, with its worker) in the
// page, through the DOM and synthetic pointer events, and returns the
// transcript as text. run-ui-tests.ps1 loads the app in headless Chrome and
// calls run() over the DevTools protocol. It covers what the core harness
// cannot: the worker round trip, every method and view, the region brush and
// its undo, downloads (caught at the link's click), a project round trip, Reset.
//
// It reads the app through window.photo2Mosaic (its state) and the DOM only.

const out = [];
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++; else fail++;
  out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = () => window.photo2Mosaic;

/** Until a plan newer than `old` is in and the status says ready; the run's seconds, or -1. */
async function nextPlan(old, timeout = 120000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeout) {
    const m = /^ready · ([\d.]+) s/.exec($('status').textContent);
    if (state().plan && state().plan !== old && m) return parseFloat(m[1]);
    await sleep(40);
  }
  return -1;
}

/** Set a field and fire the event the app listens for, then wait for the plan it makes. */
async function setAndRun(id, value, ev = 'input') {
  const old = state().plan;
  const el = $(id);
  if (el.type === 'checkbox') el.checked = value; else el.value = value;
  el.dispatchEvent(new Event(ev, { bubbles: true }));
  return nextPlan(old);
}

// downloads: every link click is caught and its blob read, instead of saved
const downloads = [];
const realClick = HTMLAnchorElement.prototype.click;
function catchDownloads() {
  HTMLAnchorElement.prototype.click = function () {
    // read at once: the app revokes the blob's URL soon after
    if (this.download) downloads.push({ name: this.download, href: this.href, bytes: fetch(this.href).then((r) => r.arrayBuffer()) });
    else realClick.call(this);
  };
}
const releaseDownloads = () => { HTMLAnchorElement.prototype.click = realClick; };
async function blobOf(d) { return new Uint8Array(await d.bytes); }
const text = (bytes) => new TextDecoder().decode(bytes);

/** A paint stroke on the view canvas between two points given as fractions of it. */
function stroke(a, b) {
  const c = $('view'), r = c.getBoundingClientRect();
  const at = ([u, v]) => ({ clientX: r.left + u * r.width, clientY: r.top + v * r.height, pointerId: 7, button: 0, bubbles: true });
  c.dispatchEvent(new PointerEvent('pointerdown', at(a)));
  for (let s = 1; s <= 8; s++) c.dispatchEvent(new PointerEvent('pointermove', at([a[0] + (b[0] - a[0]) * s / 8, a[1] + (b[1] - a[1]) * s / 8])));
  c.dispatchEvent(new PointerEvent('pointerup', at(b)));
}
const share = (m) => { let n = 0; for (const v of m.data) n += v ? 1 : 0; return n / m.data.length; };

/** Read a store-only ZIP: [{name, bytes}], checking each CRC. */
function unzip(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const files = [];
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no end of central directory');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central header');
    const crc = dv.getUint32(p + 16, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = text(b.subarray(p + 46, p + 46 + nl));
    if (dv.getUint32(off, true) !== 0x04034b50) throw new Error('bad local header');
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const bytes = b.subarray(start, start + size);
    files.push({ name, bytes, crcOk: crc32(bytes) === crc });
    p += 46 + nl + xl + cl;
  }
  return files;
}
function crc32(b) {
  let c = ~0;
  for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}

export async function run() {
  const errors = [];
  const onErr = (e) => errors.push(e.message || String(e.reason));
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onErr);
  window.confirm = () => true;   // Reset all asks first
  catchDownloads();
  try {
    await body();
  } catch (e) {
    check('the UI test ran to the end', false, e && e.stack || String(e));
  } finally {
    releaseDownloads();
  }
  check('no uncaught errors in the page', !errors.length, errors.join('; '));
  out.push(`${pass} passed, ${fail} failed`);
  return out.join('\n');
}

async function body() {
  // a known start: every control at its default, on the rhino photo
  let old = state().plan;
  $('resetAll').click();
  check('Reset all gives a plan', (await nextPlan(old)) >= 0);
  old = state().plan;
  document.querySelector('[data-sample=rhino]').click();
  const tRhino = await nextPlan(old);
  check('the rhino sample gives a plan', tRhino >= 0, `${state().plan.tiles.length} tiles in ${tRhino} s`);

  // every method, timed
  const times = {};
  for (const id of [...$('method').options].map((o) => o.value)) {
    times[id] = await setAndRun('method', id, 'change');
    check(`method ${id} gives a plan`, times[id] >= 0, `${state().plan.tiles.length} tiles in ${times[id]} s`);
  }
  await setAndRun('method', 'lattice', 'change');

  // a color-only change (grout color) gives the same tiles in the new grout
  const before = state().plan;
  const tGrout = await setAndRun('groutColor', '#202020');
  const p = state().plan;
  check('a new grout color reaches the plan', p.grout.hex === '#202020', p.grout.hex);
  check('a new grout color keeps every tile where it was', p.tiles.length === before.tiles.length &&
    p.tiles.every((t, i) => t.cx === before.tiles[i].cx && t.cy === before.tiles[i].cy), `${p.tiles.length} tiles`);
  check('...and changes some colors', p.tiles.some((t, i) => t.t !== before.tiles[i].t), `${tGrout} s`);
  // a change that moves tiles still does
  await setAndRun('grout', '5');
  check('a new grout width moves the tiles', state().plan.tiles.length !== p.tiles.length || state().plan.tiles[0].cx !== p.tiles[0].cx);

  // the same settings twice give the same plan (whatever is cached)
  await setAndRun('grout', '3');
  const a = state().plan;
  await setAndRun('groutColor', '#b9b4aa');
  await setAndRun('groutColor', '#202020');
  const b = state().plan;
  check('back to the same settings, the same plan', JSON.stringify(a.tiles) === JSON.stringify(b.tiles));

  // every view paints
  for (const btn of document.querySelectorAll('#viewSeg button')) {
    if (btn.hidden) continue;
    btn.click();
    await sleep(30);
    check(`the ${btn.dataset.view} view paints`, $('view').width > 1 && state().view === btn.dataset.view);
  }
  document.querySelector('#viewSeg [data-view=mosaic]').click();

  // units
  document.querySelector('#unitSeg [data-units=in]').click();
  check('inches: the width shows in inches', Math.abs(parseFloat($('widthMm').value) - 600 / 25.4) < 0.01, $('widthMm').value);
  document.querySelector('#unitSeg [data-units=mm]').click();

  // the subject region, its brush, and undo
  old = state().plan;
  $('regOn').checked = true;
  $('regOn').dispatchEvent(new Event('change'));
  await nextPlan(old);
  const reg = state().regions;
  check('a subject region starts from a suggestion', reg.mask && share(reg.mask) > 0, `${(100 * share(reg.mask)).toFixed(1)}%`);
  check('the Regions view opens to paint it', state().view === 'regions');
  check('the canvas does not scroll under the brush', getComputedStyle($('view')).touchAction === 'none', getComputedStyle($('view')).touchAction);
  const s0 = share(reg.mask);
  document.querySelector('#regMode [data-paint="0"]').click();
  stroke([0.05, 0.5], [0.95, 0.5]);
  const s1 = share(reg.mask);
  document.querySelector('#regMode [data-paint="1"]').click();
  stroke([0.1, 0.1], [0.9, 0.9]);
  const s2 = share(reg.mask);
  check('erase then paint change the region', s1 < s0 && s2 > s1, `${(100 * s0).toFixed(1)} -> ${(100 * s1).toFixed(1)} -> ${(100 * s2).toFixed(1)}%`);
  const undo = $('regUndo');
  check('there is an Undo', !!undo && !undo.disabled);
  if (undo) {
    undo.click();
    check('Undo takes back the last stroke', Math.abs(share(state().regions.mask) - s1) < 1e-9, `${(100 * share(state().regions.mask)).toFixed(1)}%`);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('Ctrl+Z takes back the one before', Math.abs(share(state().regions.mask) - s0) < 1e-9, `${(100 * share(state().regions.mask)).toFixed(1)}%`);
    $('regClear').click();
    check('Clear empties it', share(state().regions.mask) === 0);
    undo.click();
    check('...and Undo brings it back', Math.abs(share(state().regions.mask) - s0) < 1e-9);
    undo.click();
    check('Undo past the start does nothing', Math.abs(share(state().regions.mask) - s0) < 1e-9 && undo.disabled);
  }
  old = state().plan;
  await sleep(400);
  document.querySelector('#viewSeg [data-view=mosaic]').click();
  check('the canvas scrolls again outside the Regions view', getComputedStyle($('view')).touchAction !== 'none');

  // downloads
  await nextPlan(old, 3000);   // whatever the strokes started
  downloads.length = 0;
  $('exportJson').click();
  const pj = downloads.find((d) => /-plan\.json$/.test(d.name));
  check('Plan JSON downloads', !!pj);
  if (pj) {
    const o = JSON.parse(text(await blobOf(pj)));
    check('Plan JSON has its tiles and a version, not the Guides view\'s data', o.tiles.length === state().plan.tiles.length && o.version >= 1 && !('debug' in o),
      `version ${o.version}, keys ${Object.keys(o).length}`);
  }
  downloads.length = 0;
  old = state().plan;
  await setAndRun('sectionMm', '200');
  const nSec = state().plan.sections.length;
  $('exportSections').click();
  await sleep(nSec * 300 + 300);
  const zips = downloads.filter((d) => /\.zip$/.test(d.name));
  check('Section SVGs come as one ZIP', zips.length === 1 && downloads.length === 1, downloads.map((d) => d.name).join(', '));
  if (zips.length) {
    const files = unzip(await blobOf(zips[0]));
    check('the ZIP holds one SVG per section, each intact', files.length === nSec && files.every((f) => f.crcOk && /\.svg$/.test(f.name) && /^(<\?xml|<svg)/.test(text(f.bytes))),
      `${files.length} files for ${nSec} sections: ${files.slice(0, 3).map((f) => f.name).join(', ')}…`);
  }

  // a project round trip
  downloads.length = 0;
  $('saveProject').click();
  const pf = downloads.find((d) => /\.p2m\.json$/.test(d.name));
  check('Save project downloads', !!pf);
  if (pf) {
    const json = text(await blobOf(pf));
    const want = JSON.stringify(state().plan.tiles);
    old = state().plan;
    $('resetAll').click();
    await nextPlan(old);
    old = state().plan;
    const dt = new DataTransfer();
    dt.items.add(new File([json], 'x.p2m.json', { type: 'application/json' }));
    $('projectFile').files = dt.files;
    $('projectFile').dispatchEvent(new Event('change'));
    await nextPlan(old);
    check('opening the project rebuilds the same plan', JSON.stringify(state().plan.tiles) === want, `${state().plan.tiles.length} tiles`);
  }

  // tone is remembered
  $('gamma').value = '1.3';
  $('gamma').dispatchEvent(new Event('input'));
  old = state().plan;
  await nextPlan(old);
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('photo2mosaic.v1')); } catch { /* none */ }
  check('the tone is remembered with the other settings', stored && stored.tone && stored.tone.gamma === 1.3, JSON.stringify(stored && stored.tone));

  await heavy();

  // back to the defaults for whoever opens the app next
  old = state().plan;
  $('resetAll').click();
  await nextPlan(old);
}

/**
 * A big job, timed: a 4000 × 3000 photo-like image on a 1200 mm piece in 8 mm
 * tiles, each method laid, then a color-only change (grout color) and a tile
 * color, which need no new layout. Timings are reported, not checked.
 */
async function heavy() {
  const w = 4000, h = 3000, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#2a4d8f'); grad.addColorStop(0.5, '#e8c070'); grad.addColorStop(1, '#5a1f2e');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `hsl(${(i * 47) % 360} 60% ${30 + (i * 13) % 50}%)`;
    g.beginPath(); g.arc((i * 733) % w, (i * 491) % h, 80 + (i * 37) % 400, 0, 2 * Math.PI); g.fill();
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  let old = state().plan;
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'big.jpg', { type: 'image/jpeg' }));
  $('file').files = dt.files;
  $('file').dispatchEvent(new Event('change'));
  await nextPlan(old);
  await setAndRun('widthMm', '1200');
  old = state().plan;
  for (const el of document.querySelectorAll('#typeRows .size')) { el.value = '8'; el.dispatchEvent(new Event('input')); }
  await nextPlan(old);
  const t = [];
  for (const id of ['lattice', 'andamento', 'flowLines']) {
    const tl = await setAndRun('method', id, 'change');
    const tg = await setAndRun('groutColor', '#404040');
    old = state().plan;
    const hex = document.querySelector('#typeRows .hex');
    hex.value = '#ff0000'; hex.dispatchEvent(new Event('input'));
    const tc = await nextPlan(old);
    await setAndRun('groutColor', '#b9b4aa');
    t.push(`${id} ${state().plan.tiles.length} tiles: layout ${tl}, grout color ${tg}, a tile color ${tc}`);
  }
  check('the big job ran', t.length === 3);

  // cancelling, on Andamento (a layout of over a second)
  await setAndRun('method', 'andamento', 'change');
  const tLay = await setAndRun('grout', '2.5');
  const stages = new Set();
  let watching = true;
  (async () => { while (watching) { stages.add(state().stage); await sleep(5); } })();
  // a layout change during a slow layout: the worker stops it, so the plan comes in about one layout
  old = state().plan;
  let t0 = performance.now();
  $('grout').value = '3.5'; $('grout').dispatchEvent(new Event('input'));
  while (state().stage !== 'laying tiles' && performance.now() - t0 < 10000) await sleep(5);
  const t1 = performance.now();
  stages.clear();
  $('grout').value = '3'; $('grout').dispatchEvent(new Event('input'));
  await nextPlan(old);
  const took = (performance.now() - t1) / 1000;
  // a new worker has no cache, so it reads the image again (the tone did not change)
  check('a layout change during a slow layout stops it (a new worker reads the image again)', state().plan.grout.width === 3 && stages.has('reading the image'),
    `${took.toFixed(1)} s against ${tLay} s for one layout; stages: ${[...stages].filter(Boolean).join(', ')}`);
  // color changes in quick succession (a color picker dragged) never lay the tiles again
  await sleep(300);
  stages.clear();
  old = state().plan;
  t0 = performance.now();
  for (let i = 0; i < 8; i++) {
    $('groutColor').value = `#${(0x30 + 16 * i).toString(16)}3030`;
    $('groutColor').dispatchEvent(new Event('input'));
    await sleep(120 + 60 * (i % 3));
  }
  await nextPlan(old);
  watching = false;
  const dragged = (performance.now() - t0) / 1000;
  check('color changes in quick succession keep the layout (no slow stage at all)', ![...stages].some((s) => /laying|reading|sampling/.test(s)) && state().plan.grout.hex === '#a03030',
    `${dragged.toFixed(1)} s for 8 changes; stages seen: ${[...stages].filter(Boolean).join(', ') || 'none'}`);
  await setAndRun('groutColor', '#b9b4aa');
  out.push(`timings (s), 4000×3000 image, 1200 mm, 8 mm tiles: ${t.join('; ')}`);
}
