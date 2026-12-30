// All compute, off the main thread. A thin wrapper: the pipeline itself is
// src/pipeline.js, which the harness also calls directly.
//
// Messages in:  {type:'image', imageId, rgba}   sent once per image, kept here
//               {type:'run', jobId, imageId, settings, methodId, params}
// Messages out: 'progress', 'done' (with the plan), 'error' -- all carry jobId,
// and the app drops any whose jobId is stale.
//
// THE WORKER KEEPS what does not change between runs: the image (so a run does
// not copy megabytes of pixels across), and the pipeline's cache (the toned
// image, sampler and layout, pipeline.js), so a color-only change does not lay
// the tiles again. A run that arrives while another is being worked on
// replaces it: the old one is dropped between its layout and its colors.
// Before that nothing can interrupt it, so while a job reports one of the
// pipeline's SLOW_STAGES the app stops it by terminating the worker (and
// sends the image again).

import { prepareLayout, finishPlan } from './pipeline.js';

let image = null;     // {id, rgba}
const cache = {};
let latest = null;    // the newest run not yet started
let busy = false;

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === 'image') { image = { id: msg.imageId, rgba: msg.rgba }; return; }
  if (msg.type !== 'run') return;
  latest = msg;
  if (!busy) drain();
};

async function drain() {
  busy = true;
  while (latest) {
    const msg = latest;
    latest = null;
    await runJob(msg);
  }
  busy = false;
}

/** Lets the messages that came in meanwhile be handled. */
const tick = () => new Promise((r) => setTimeout(r, 0));

async function runJob(msg) {
  try {
    if (!image || image.id !== msg.imageId) throw new Error('the image did not reach the worker');
    const onProgress = (stage) => self.postMessage({ type: 'progress', jobId: msg.jobId, stage });
    const t0 = performance.now();
    const job = prepareLayout(image.rgba, msg.settings, msg.methodId, msg.params, { onProgress, cache });
    // the layout is done and cached: from here a newer run replaces this one
    onProgress('matching colors');
    await tick();
    if (latest) return;   // superseded: the newer run reuses what this one cached
    const plan = finishPlan(job);
    self.postMessage({ type: 'done', jobId: msg.jobId, plan, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({
      type: 'error', jobId: msg.jobId,
      message: String((err && err.message) || err), stack: err && err.stack, code: err && err.code,
    });
  }
}
