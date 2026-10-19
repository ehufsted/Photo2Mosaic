// Settings, units, and where the image lies on the piece.
//
// EVERYTHING INSIDE IS MILLIMETERS. Inches exist only at the app's edges: the
// fields a person types into and the numbers shown back. `toMm` / `fromMm` are
// the only conversions, so a plan made in inches is the same plan as one made in
// the equivalent millimeters (the harness checks it).
//
// THE IMAGE ON THE PIECE. The piece is widthMm wide. Its height is the image's
// aspect at that width, unless heightMm is given, in which case the image is
// scaled to COVER the piece and centred (the parts outside are cropped, never
// stretched). `imageRect` says where the whole image lies, in mm, and may reach
// past the piece on two sides.

import { toLinear, toEncoded, luminance } from './color.js';

export const MM_PER_IN = 25.4;
export const toMm = (v, units) => (units === 'in' ? v * MM_PER_IN : v);
export const fromMm = (v, units) => (units === 'in' ? v / MM_PER_IN : v);

/** A length for a note: '20 mm' or '0.787 in'. */
export const lenText = (mm, units) => (units === 'in'
  ? `${Math.round((mm / MM_PER_IN) * 1000) / 1000} in`
  : `${Math.round(mm * 100) / 100} mm`);

export const DEFAULTS = {
  widthMm: 600,
  heightMm: 0,          // 0 = from the image's aspect
  shape: 'square',      // 'square' | 'circle' | 'hexagon' | 'triangle'
  grout: 3,             // mm, the gap between neighbouring tiles
  edge: 3,              // mm, the gap from the outermost tiles to the piece's edge
  groutColor: '#b9b4aa',
  groutAware: true,     // match each cell's tile+grout mix, not the tile alone
  thickness: 4,         // mm, tile thickness: only for the grout volume estimate
  overage: 10,          // %, extra tiles to buy for breakage
  sectionMm: 300,       // mm, mesh sheet / section size; 0 = one section
  gamma: 1,
  brightness: 1,
  saturation: 1,
  tiles: [],            // the tile set: see core/tiles.js
  stock: 'optimal',     // with counts: 'optimal' (min-cost flow) | 'greedy' (dithers)
  units: 'mm',          // only for the lengths in notes; every number here is mm
};

/**
 * The most tiles a plan may have. Beyond about 125 k the app's spread-argument
 * calls (Math.max(...tiles)) overflowed Chrome's stack and the plan never drew;
 * those are loops now, but 100 k is already a 3 m wall of 10 mm tiles, and the
 * SVGs and the person laying them suffer long before the code does.
 */
export const MAX_TILES = 100000;

/**
 * The piece's size and the image's place on it.
 * @param {{width:number, height:number}} img
 * @returns {{W:number, H:number, imageRect:{x,y,w,h}}}
 */
export function pieceGeometry(img, s) {
  const W = s.widthMm;
  const auto = !(s.heightMm > 0);
  const H = auto ? (W * img.height) / img.width : s.heightMm;
  const scale = Math.max(W / img.width, H / img.height);
  const w = img.width * scale, h = img.height * scale;
  return { W, H, imageRect: { x: (W - w) / 2, y: (H - h) / 2, w, h } };
}

/**
 * Gamma, brightness and saturation, applied to the RAW pixels before anything
 * else, so every method and the Source view see the result. Copied from
 * HalftoneCuttable: gamma is a darkness curve on the encoded value, brightness a
 * multiplier in linear light, saturation a move toward or away from the pixel's
 * own luminance. Returns `rgba` itself at the defaults.
 */
export function applyTone(rgba, gamma = 1, brightness = 1, saturation = 1) {
  if (gamma === 1 && brightness === 1 && saturation === 1) return rgba;
  const { width: w, height: h, data } = rgba;
  const n = w * h;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = toLinear(1 - Math.pow(1 - i / 255, gamma));
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, q = 0; i < n; i++, q += 4) {
    let r = lut[data[q]], g = lut[data[q + 1]], b = lut[data[q + 2]];
    if (saturation !== 1) {
      const y = luminance(r, g, b);
      r = y + saturation * (r - y); g = y + saturation * (g - y); b = y + saturation * (b - y);
    }
    out[q] = 255 * toEncoded(clamp(r * brightness));
    out[q + 1] = 255 * toEncoded(clamp(g * brightness));
    out[q + 2] = 255 * toEncoded(clamp(b * brightness));
    out[q + 3] = data[q + 3];
  }
  return { width: w, height: h, data: out };
}
