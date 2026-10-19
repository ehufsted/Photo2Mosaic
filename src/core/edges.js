// Guide lines: where Andamento's courses should hug the image.
//
// Two sources, on the sampler's work raster (core/sample.js), returning a mask of
// guide pixels:
//
//   edges    where the image changes sharply. ENCODED values (as a screen shows
//            them), because an edge is a change a person sees, and in linear
//            light the shadows are compressed to almost nothing (as
//            HalftoneCuttable's features.js). A Gaussian blur, the gradient
//            magnitude over all three channels, non-maximum suppression across
//            the edge (so an edge is one pixel wide, and its courses are not
//            doubled), and a threshold relative to the image's own 99th
//            percentile, so "strength" means the same thing on a dim photo as on
//            a bright one.
//
//   regions  where the nearest tile color changes: each pixel of the blurred
//            image takes the in-use color it is closest to (OKLab), and a guide
//            runs between two pixels with different colors. On a textured photo
//            this ignores texture the palette cannot show anyway.
//
// Either way, pieces shorter than `minLen` pixels are dropped (8-connected:
// 4-connectivity would cut every diagonal line into single pixels), or every
// speck of noise grows its own rings of courses.

import { toEncoded, rgbToOKLab } from './color.js';
import { blurGaussian } from '../shim/image.js';

/** The sampler's linear planes, encoded and blurred by sigma pixels. */
function encodedBlurred(S, sigma) {
  const n = S.w * S.h;
  return S.data.map((plane) => {
    const im = { w: S.w, h: S.h, data: new Float32Array(n) };
    for (let i = 0; i < n; i++) im.data[i] = toEncoded(plane[i]);
    return sigma > 0.3 ? blurGaussian(im, Math.max(3, Math.round(sigma * 3)), sigma) : im;
  });
}

/**
 * @param {{w, h, data: Float32Array[3]}} S  the sampler's work raster (linear)
 * @param {{sigma:number, strength:number, minLen:number}} o  pixels; strength 0..1
 * @returns {Uint8Array} w*h, 1 on a guide
 */
export function edgeMask(S, o) {
  const { w, h } = S;
  const ch = encodedBlurred(S, o.sigma);
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      // the direction of the strongest channel's gradient; the magnitude of all three
      let m2 = 0, bx = 0, by = 0, best = -1;
      for (const c of ch) {
        const dx = (c.data[i + 1] - c.data[i - 1]) / 2, dy = (c.data[i + w] - c.data[i - w]) / 2;
        const q = dx * dx + dy * dy;
        m2 += q;
        if (q > best) { best = q; bx = dx; by = dy; }
      }
      mag[i] = Math.sqrt(m2); gx[i] = bx; gy[i] = by;
    }
  }
  const sorted = Float32Array.from(mag).sort();
  const ref = sorted[Math.floor(0.99 * (sorted.length - 1))];
  const mask = new Uint8Array(w * h);
  if (!(ref > 1e-6)) return mask;
  const thr = o.strength * ref;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, m = mag[i];
      if (m <= thr) continue;
      // non-maximum suppression: a peak along the gradient direction, by bilinear reads
      const L = Math.hypot(gx[i], gy[i]) || 1;
      const ux = gx[i] / L, uy = gy[i] / L;
      if (m < bilerp(mag, w, h, x + ux, y + uy) || m <= bilerp(mag, w, h, x - ux, y - uy)) continue;
      mask[i] = 1;
    }
  }
  return dropShort(mask, w, h, o.minLen);
}

/**
 * @param {{w, h, data}} S  the work raster (linear)
 * @param {number[][]} palette  linear rgb of the in-use colors
 * @param {{sigma:number, minLen:number}} o
 * @returns {Uint8Array} 1 where a pixel's nearest color differs from its right or lower neighbour's
 */
export function regionMask(S, palette, o) {
  const { w, h } = S;
  const n = w * h;
  const blurredLin = S.data.map((plane) => {
    const im = { w, h, data: Float32Array.from(plane) };
    return o.sigma > 0.3 ? blurGaussian(im, Math.max(3, Math.round(o.sigma * 3)), o.sigma).data : im.data;
  });
  const pal = palette.map((c) => rgbToOKLab(...c));
  const label = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const L = rgbToOKLab(blurredLin[0][i], blurredLin[1][i], blurredLin[2][i]);
    let best = 0, bd = Infinity;
    pal.forEach((p, k) => {
      const d = (p[0] - L[0]) ** 2 + (p[1] - L[1]) ** 2 + (p[2] - L[2]) ** 2;
      if (d < bd) { bd = d; best = k; }
    });
    label[i] = best;
  }
  const mask = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if ((x + 1 < w && label[i + 1] !== label[i]) || (y + 1 < h && label[i + w] !== label[i])) mask[i] = 1;
    }
  }
  return dropShort(mask, w, h, o.minLen);
}

/** Remove 8-connected pieces of fewer than minLen pixels. */
export function dropShort(mask, w, h, minLen) {
  const seen = new Uint8Array(w * h);
  const out = Uint8Array.from(mask);
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    const piece = [];
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      piece.push(i);
      const x = i % w, y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
    }
    if (piece.length < minLen) for (const i of piece) out[i] = 0;
  }
  return out;
}

function bilerp(F, w, h, x, y) {
  x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0, i = y0 * w + x0;
  return F[i] * (1 - tx) * (1 - ty) + F[i + 1] * tx * (1 - ty) + F[i + w] * (1 - tx) * ty + F[i + w + 1] * tx * ty;
}
