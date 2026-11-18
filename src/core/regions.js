// The subject region: a mask painted over the image.
//
// IN IMAGE COORDINATES, not the piece's: a 0/1 raster over the image (its longest
// side up to MAX_SIDE px), so it stays on the subject when the piece is resized
// or the image is cropped differently to cover it. A point of the piece is in the
// subject when the mask pixel under it is set; outside the image, it is not.
//
// SUGGEST is a starting point to correct, not an answer: the image's most
// detailed area (gradient energy of the encoded luminance, blurred over a few
// tiles), the top `share` of it kept, specks dropped and holes closed.
//
// Saved as run-length text ("w,h;r0,r1,...", runs alternating 0 and 1 from 0),
// so a project reopens with its region exactly.

import { LINEAR_LUT, toEncoded } from './color.js';
import { blurGaussian } from '../shim/image.js';
import { dilate, erode, components } from './edt.js';

export const MAX_SIDE = 1024;

export function createMask(imgW, imgH) {
  const sc = Math.min(1, MAX_SIDE / Math.max(imgW, imgH));
  const w = Math.max(1, Math.round(imgW * sc)), h = Math.max(1, Math.round(imgH * sc));
  return { w, h, data: new Uint8Array(w * h) };
}

/** Mask pixel coordinates of a point of the piece (mm), through the image's place on it. */
const toMask = (mask, R, x, y) => [((x - R.x) / R.w) * mask.w, ((y - R.y) / R.h) * mask.h];

/** Is the piece point (x, y) mm in the subject? */
export function inMask(mask, R, x, y) {
  if (!mask) return false;
  const [u, v] = toMask(mask, R, x, y);
  const i = Math.floor(u), j = Math.floor(v);
  return i >= 0 && j >= 0 && i < mask.w && j < mask.h && mask.data[j * mask.w + i] === 1;
}

/**
 * Paint (value 1) or erase (0) discs of radius `radiusMm` along a stroke of piece
 * points [x0, y0, x1, y1, ...] mm. Returns the mask (changed in place).
 */
export function paintStroke(mask, R, pts, radiusMm, value) {
  const rx = (radiusMm / R.w) * mask.w, ry = (radiusMm / R.h) * mask.h;
  const stamp = (u, v) => {
    for (let j = Math.max(0, Math.floor(v - ry)); j <= Math.min(mask.h - 1, Math.ceil(v + ry)); j++) {
      for (let i = Math.max(0, Math.floor(u - rx)); i <= Math.min(mask.w - 1, Math.ceil(u + rx)); i++) {
        if (((i + 0.5 - u) / rx) ** 2 + ((j + 0.5 - v) / ry) ** 2 <= 1) mask.data[j * mask.w + i] = value;
      }
    }
  };
  for (let k = 0; k < pts.length; k += 2) {
    const [u, v] = toMask(mask, R, pts[k], pts[k + 1]);
    if (k === 0) { stamp(u, v); continue; }
    const [pu, pv] = toMask(mask, R, pts[k - 2], pts[k - 1]);
    const n = Math.max(1, Math.ceil(Math.hypot(u - pu, v - pv) / Math.max(0.5, Math.min(rx, ry) / 3)));
    for (let t = 1; t <= n; t++) stamp(pu + ((u - pu) * t) / n, pv + ((v - pv) * t) / n);
  }
  return mask;
}

/**
 * The most detailed area of the image, as a mask to start from.
 * @param {{width, height, data}} rgba  encoded pixels
 * @param {{sigmaFrac?:number, share?:number}} o  blur as a share of the mask's
 *   width (default 0.02), and the share of the image to keep (default 0.3)
 */
export function suggestMask(rgba, o = {}) {
  const mask = createMask(rgba.width, rgba.height);
  const { w, h } = mask;
  // encoded luminance, box-averaged to the mask's size
  const lum = new Float32Array(w * h), cnt = new Float32Array(w * h);
  for (let y = 0; y < rgba.height; y++) {
    const j = Math.min(h - 1, Math.floor(((y + 0.5) * h) / rgba.height));
    for (let x = 0; x < rgba.width; x++) {
      const i = Math.min(w - 1, Math.floor(((x + 0.5) * w) / rgba.width)), q = 4 * (y * rgba.width + x);
      lum[j * w + i] += toEncoded(0.2126 * LINEAR_LUT[rgba.data[q]] + 0.7152 * LINEAR_LUT[rgba.data[q + 1]] + 0.0722 * LINEAR_LUT[rgba.data[q + 2]]);
      cnt[j * w + i]++;
    }
  }
  for (let i = 0; i < w * h; i++) lum[i] /= cnt[i] || 1;
  // gradient energy, blurred over a few tiles
  const e = { w, h, data: new Float32Array(w * h) };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx = lum[y * w + x + 1] - lum[y * w + x - 1], gy = lum[(y + 1) * w + x] - lum[(y - 1) * w + x];
      e.data[y * w + x] = gx * gx + gy * gy;
    }
  }
  const sigma = Math.max(1, (o.sigmaFrac ?? 0.02) * w);
  const b = blurGaussian(e, Math.max(3, Math.round(3 * sigma)), sigma);
  const sorted = Float32Array.from(b.data).sort();
  const thr = sorted[Math.floor((1 - (o.share ?? 0.3)) * (sorted.length - 1))];
  if (!(sorted[sorted.length - 1] > 0)) return mask;     // a flat image: nothing stands out
  for (let i = 0; i < w * h; i++) mask.data[i] = b.data[i] > thr ? 1 : 0;
  // close small holes, open small specks, then keep only sizeable pieces
  const r = Math.max(1, Math.round(sigma));
  let m = erode(dilate(mask.data, w, h, r), w, h, r);
  m = dilate(erode(m, w, h, r), w, h, r);
  const comp = components(m, w, h);
  const minSize = 0.02 * w * h;
  for (let i = 0; i < w * h; i++) mask.data[i] = m[i] && comp.sizes[comp.id[i]] >= minSize ? 1 : 0;
  return mask;
}

/** The share of the mask that is subject. */
export const maskShare = (mask) => (mask ? mask.data.reduce((a, v) => a + v, 0) / mask.data.length : 0);

/** Run-length text: "w,h;r0,r1,..." with runs alternating 0 and 1, from 0. */
export function encodeMask(mask) {
  const runs = [];
  let cur = 0, run = 0;
  for (const v of mask.data) {
    if (v === cur) run++;
    else { runs.push(run); cur = v; run = 1; }
  }
  runs.push(run);
  return `${mask.w},${mask.h};${runs.join(',')}`;
}

/** The inverse of encodeMask; throws on anything malformed. */
export function decodeMask(s) {
  const m = /^(\d+),(\d+);([\d,]*)$/.exec(String(s || ''));
  if (!m) throw new Error('not a region mask');
  const w = +m[1], h = +m[2];
  if (!(w > 0 && h > 0 && w <= MAX_SIDE && h <= MAX_SIDE)) throw new Error('region mask has an impossible size');
  const data = new Uint8Array(w * h);
  let at = 0, v = 0;
  for (const r of m[3] ? m[3].split(',') : []) {
    const n = +r;
    if (!(n >= 0) || at + n > data.length) throw new Error('region mask runs do not fit its size');
    if (v) data.fill(1, at, at + n);
    at += n; v ^= 1;
  }
  if (at !== data.length) throw new Error('region mask runs do not fill its size');
  return { w, h, data };
}
