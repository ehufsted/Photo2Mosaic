// The image: from a file, a dropped file, a sample or a project, to the
// worker (once) and the Source view.

import { applyTone } from '../core/units.js';
import { run, sendImage } from './compute.js';
import { clearUndo, ensureMask, refreshMaskCanvas, showRegions } from './regions.js';
import { generateSample } from './samples.js';
import { $, num, setStatus, state } from './state.js';

/** Pixels from a URL, the longest side capped at maxDim. */
export function loadImage(url, maxDim = 4000) {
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
export function setImage(rgba, name, src, mask = null) {
  state.rgba = rgba;
  state.imageName = name;
  state.imageSrc = src;
  sendImage();
  state.regions.mask = mask;
  clearUndo();
  if (state.regions.on) ensureMask();
  refreshMaskCanvas();
  showRegions();
  updateToned();
  run();
}

/** The toned image as a canvas, for the Source view. */
export function updateToned() {
  if (!state.rgba) return;
  const t = applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation'));
  const c = document.createElement('canvas');
  c.width = t.width; c.height = t.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0);
  state.toned = c;
}

export async function loadSample(kind, mask = null) {
  if (kind === 'rhino') {
    try { setImage(await loadImage('assets/rhino.jpg'), 'rhino', { kind: 'sample', name: 'rhino' }, mask); return; } catch { kind = 'sphere'; }
  }
  setImage(generateSample(kind).color, kind, { kind: 'sample', name: kind }, mask);
}

export function bindImage() {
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
export async function loadFile(f, maxDim) {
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
