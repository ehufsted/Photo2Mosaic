// The worker round trip: settings from the controls, a run, and its plan.
//
// THE WORKER KEEPS THE IMAGE and the pipeline's cache (worker.js), so the image
// is sent once (sendImage) and runs name it by state.imageId. A new worker,
// after a terminate, is sent the image again.
//
// CANCELLING: state.stage is what the worker is doing NOW, whichever job that
// is (it runs one at a time, and reports each step as it starts). In one of
// the pipeline's SLOW_STAGES (an uncached tone, sampler or layout) nothing can
// interrupt it, so a new run terminates the worker, losing its cache. In any
// other stage (matching colors, or a cached layout) a new run is just sent: it
// replaces the job in the worker between layout and colors, or waits for its
// colors, and the cache is kept.

import { maskShare } from '../core/regions.js';
import { SLOW_STAGES } from '../pipeline.js';
import { sizesInUse } from '../core/tiles.js';
import { updatePieceNote } from './lengths.js';
import { renderBom, updateStats } from './panel.js';
import { $, num, save, setStatus, state } from './state.js';
import { buildHit, paint } from './view.js';

let worker = null;

/** Start the worker (once, from init). */
export function startWorker() { worker = spawnWorker(); }

function spawnWorker() {
  try {
    const w = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' });
    w.onmessage = onWorkerMessage;
    w.onerror = (e) => setStatus(`worker error: ${e.message}`, 'bad');
    if (state.rgba) w.postMessage({ type: 'image', imageId: state.imageId, rgba: state.rgba });
    return w;
  } catch (err) {
    setStatus('module workers unavailable — see console', 'bad');
    console.error(err);
    return null;
  }
}

/** A new image: the worker keeps it for every run until the next. */
export function sendImage() {
  state.imageId++;
  if (worker) worker.postMessage({ type: 'image', imageId: state.imageId, rgba: state.rgba });
}

/** Before a new run: stop the worker in a long uncached step; otherwise the new run replaces the job. */
function stopLayout() {
  if (!worker || !state.pending || !SLOW_STAGES.includes(state.stage)) return;
  worker.terminate();
  worker = spawnWorker();
  state.pending = false;
  state.stage = '';
}

function onWorkerMessage(ev) {
  const msg = ev.data;
  // the worker's own stage, from any job's messages: it ends with done or error
  state.stage = msg.type === 'progress' ? msg.stage : '';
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

export function readSettings() {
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

export function run() {
  if (!state.rgba || !worker) return;
  const settings = readSettings();
  updatePieceNote(settings);
  const problem = validate(settings);
  if (problem) { setStatus(problem, 'bad'); return; }
  save();
  stopLayout();
  if (!worker) return;
  state.jobId++;
  state.pending = true;
  setStatus('working…');
  worker.postMessage({
    type: 'run', jobId: state.jobId, imageId: state.imageId, settings,
    methodId: state.methodId, params: state.params[state.methodId],
  });
}

/** A setting changed: remember it and run again. */
export function changed() { save(); scheduleRun(); }

let runTimer = null;
export function scheduleRun(delay = 250) {
  clearTimeout(runTimer);
  runTimer = setTimeout(run, delay);
}
