// The image's average color over a region of the piece, in linear light.
//
// A WORK RASTER OVER THE PIECE. The source is resized (area-averaged where it
// shrinks, bilinear where it grows: shim/image.js's resize) so the smallest cell
// is about PX_PER_CELL pixels across, and laid over the piece where
// units.pieceGeometry puts it. The raster is capped at MAX_PX pixels; past the
// cap a cell gets fewer pixels, never a wrong mean.
//
// A CELL'S MEAN IS A SCANLINE SUM. Every cell is convex, so each pixel row meets
// it in one interval; the mean is over the pixels whose centres fall inside. The
// cells tile the piece, so the whole lattice reads each pixel about once. A cell
// too small to hold a pixel centre is read at its centroid instead (bilinear).

import { makeImage, resize } from '../shim/image.js';
import { LINEAR_LUT } from './color.js';
import { bbox, spanAt, centroid } from './geom.js';

export const PX_PER_CELL = 10;
const MAX_PX = 4e6;

/**
 * @param {{width,height,data}} rgba   encoded pixels (after Tone)
 * @param {{W, H, imageRect}} geo      units.pieceGeometry
 * @param {number} minPitch            the smallest cell's width, mm
 */
export function makeSampler(rgba, geo, minPitch) {
  const { W, H, imageRect: R } = geo;
  let k = PX_PER_CELL / minPitch;                      // px per mm
  if (W * H * k * k > MAX_PX) k = Math.sqrt(MAX_PX / (W * H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const kx = w / W, ky = h / H;

  // linear planes of the source, resized to the image rect at this resolution
  const iw = Math.max(1, Math.round(R.w * kx)), ih = Math.max(1, Math.round(R.h * ky));
  const big = linearAt(rgba, iw, ih);
  // crop to the piece: pixel (x, y) of the raster is pixel (x + ox, y + oy) of `big`
  const ox = Math.round(-R.x * kx), oy = Math.round(-R.y * ky);
  const data = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 0; y < h; y++) {
    const sy = Math.min(ih - 1, Math.max(0, y + oy));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(iw - 1, Math.max(0, x + ox));
      for (let c = 0; c < 3; c++) data[c][y * w + x] = big[c].data[sy * iw + sx];
    }
  }

  /** Bilinear read at (xmm, ymm). */
  function at(xmm, ymm) {
    const fx = Math.min(w - 1, Math.max(0, xmm * kx - 0.5));
    const fy = Math.min(h - 1, Math.max(0, ymm * ky - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    return data.map((d) =>
      d[y0 * w + x0] * (1 - tx) * (1 - ty) + d[y0 * w + x1] * tx * (1 - ty) +
      d[y1 * w + x0] * (1 - tx) * ty + d[y1 * w + x1] * tx * ty);
  }

  /** Mean linear [r, g, b] over a convex polygon (mm). */
  function mean(P) {
    const b = bbox(P);
    const py0 = Math.max(0, Math.floor(b.y0 * ky)), py1 = Math.min(h - 1, Math.ceil(b.y1 * ky));
    let r = 0, g = 0, bl = 0, cnt = 0;
    for (let py = py0; py <= py1; py++) {
      const s = spanAt(P, (py + 0.5) / ky);
      if (!s) continue;
      // pixel centres (px + 0.5)/kx within [s0, s1]
      const px0 = Math.max(0, Math.ceil(s[0] * kx - 0.5)), px1 = Math.min(w - 1, Math.floor(s[1] * kx - 0.5));
      for (let px = px0, q = py * w + px0; px <= px1; px++, q++) {
        r += data[0][q]; g += data[1][q]; bl += data[2][q]; cnt++;
      }
    }
    if (cnt) return [r / cnt, g / cnt, bl / cnt];
    const [cx, cy] = centroid(P);
    return at(cx, cy);
  }

  return { mean, at, w, h, pxPerMm: kx, data };
}

/**
 * The source as three linear planes of iw × ih. Shrinking bins the encoded
 * bytes straight into the output (each source pixel, decoded, into the output
 * pixel its centre falls in), so a 24-megapixel photo never becomes three
 * full-size float planes. Growing (a small image on a big piece) decodes the
 * small source and resizes it bilinearly.
 */
function linearAt(rgba, iw, ih) {
  const { width: sw, height: sh, data: src } = rgba;
  if (iw < sw && ih < sh) {
    const out = [0, 1, 2].map(() => makeImage(iw, ih));
    const cnt = new Float32Array(iw * ih);
    for (let y = 0; y < sh; y++) {
      const dy = Math.min(ih - 1, Math.floor(((y + 0.5) * ih) / sh));
      for (let x = 0; x < sw; x++) {
        const dx = Math.min(iw - 1, Math.floor(((x + 0.5) * iw) / sw));
        const q = 4 * (y * sw + x), d = dy * iw + dx;
        out[0].data[d] += LINEAR_LUT[src[q]];
        out[1].data[d] += LINEAR_LUT[src[q + 1]];
        out[2].data[d] += LINEAR_LUT[src[q + 2]];
        cnt[d]++;
      }
    }
    for (const p of out) for (let i = 0; i < cnt.length; i++) p.data[i] /= cnt[i] || 1;
    return out;
  }
  const n = sw * sh;
  const planes = [0, 1, 2].map(() => makeImage(sw, sh));
  for (let i = 0, q = 0; i < n; i++, q += 4) {
    planes[0].data[i] = LINEAR_LUT[src[q]];
    planes[1].data[i] = LINEAR_LUT[src[q + 1]];
    planes[2].data[i] = LINEAR_LUT[src[q + 2]];
  }
  return planes.map((p) => resize(p, iw, ih));
}
