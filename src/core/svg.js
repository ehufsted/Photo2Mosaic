// SVG writers: a 1:1 template per section, and the whole piece in color.
//
// MILLIMETERS WITH A MATCHING viewBox, so a file prints and imports at its true
// size. A template's FRAME is its tiles' bounding box grown by half a grout
// width: on an aligned grid that is exactly the seam to the next section, so the
// registration crosses of neighbouring templates coincide when the sheets are
// laid edge to edge. A 50 mm scale bar on every template checks the print scale.
//
// MIRRORED for the indirect (face-down) method: tiles are glued face-down onto
// the template, so the layout must be the mirror image of the finished piece.
// Only positions mirror; the numbers stay readable.

import { inkOn, hexToLinear } from './color.js';

const NS = 'http://www.w3.org/2000/svg';

export const fmt = (v, dp = 3) => {
  if (!isFinite(v)) return '0';
  const s = v.toFixed(dp);
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') || '0' : s;
  return t === '-0' ? '0' : t;
};

export function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** One tile as an SVG element, through a point map (x, y) -> [x', y']. */
export function tileElement(t, map, attrs = '') {
  if (t.kind === 'circle') {
    const [x, y] = map(t.cx, t.cy);
    return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(t.r)}"${attrs}/>`;
  }
  let d = '';
  for (let i = 0; i < t.pts.length; i += 2) {
    const [x, y] = map(t.pts[i], t.pts[i + 1]);
    d += `${i ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
  }
  return `<path d="${d}Z"${attrs}/>`;
}

/** Bounding box of some tiles. */
export function tilesBox(tiles, idx) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of idx) {
    const t = tiles[i];
    if (t.kind === 'circle') {
      x0 = Math.min(x0, t.cx - t.r); x1 = Math.max(x1, t.cx + t.r);
      y0 = Math.min(y0, t.cy - t.r); y1 = Math.max(y1, t.cy + t.r);
    } else {
      for (let k = 0; k < t.pts.length; k += 2) {
        x0 = Math.min(x0, t.pts[k]); x1 = Math.max(x1, t.pts[k]);
        y0 = Math.min(y0, t.pts[k + 1]); y1 = Math.max(y1, t.pts[k + 1]);
      }
    }
  }
  return { x0, y0, x1, y1 };
}

/** Font size for a tile's number, mm: about half its height, for up to 3 digits. */
export function labelSize(plan, t) {
  const k = plan.shape === 'triangle' ? 0.3 : 0.42;
  return Math.max(1.2, Math.min(12, k * t.size));
}

/** Where a tile's number sits: its centroid (vertex mean for the app's regular shapes). */
export const labelAt = (t) => [t.cx, t.cy];

/**
 * A section's 1:1 template.
 * @param {object} plan
 * @param {number} k        section index
 * @param {{mirror?:boolean, color?:boolean, margin?:number, title?:string}} opts
 *   color: fill tiles in their colors (for checking); off (the default) leaves them
 *   white with the number, which is what prints and reads best
 * @returns {{text, w, h, frame, count}}
 */
export function sectionSVG(plan, k, opts = {}) {
  const sec = plan.sections[k];
  const m = opts.margin ?? 12;
  const g = plan.grout.width;
  const b = tilesBox(plan.tiles, sec.tiles);
  const frame = { x0: b.x0 - g / 2, y0: b.y0 - g / 2, x1: b.x1 + g / 2, y1: b.y1 + g / 2 };
  const fw = frame.x1 - frame.x0, fh = frame.y1 - frame.y0;
  const W = fw + 2 * m, H = fh + 2 * m + 8;   // 8 mm below for the scale bar and caption
  const map = opts.mirror
    ? (x, y) => [m + (frame.x1 - x), m + (y - frame.y0)]
    : (x, y) => [m + (x - frame.x0), m + (y - frame.y0)];
  const parts = [
    `<svg xmlns="${NS}" version="1.1" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}">`,
    `<title>${escapeXml(opts.title || `Section ${sec.label}`)}</title>`,
    `<rect x="0" y="0" width="${fmt(W)}" height="${fmt(H)}" fill="#ffffff"/>`,
    `<g id="tiles" stroke="#333333" stroke-width="0.2">`,
  ];
  for (const i of sec.tiles) {
    const t = plan.tiles[i];
    const fill = opts.color && t.t >= 0 ? plan.types[t.t].hex : '#ffffff';
    parts.push(tileElement(t, map, ` fill="${fill}"`));
  }
  parts.push('</g>', `<g id="numbers" font-family="Arial, Helvetica, sans-serif" text-anchor="middle" dominant-baseline="central">`);
  for (const i of sec.tiles) {
    const t = plan.tiles[i];
    if (t.t < 0) continue;
    const [x, y] = map(...labelAt(t));
    const ink = opts.color ? inkOn(hexToLinear(plan.types[t.t].hex)) : '#000000';
    parts.push(`<text x="${fmt(x)}" y="${fmt(y)}" font-size="${fmt(labelSize(plan, t), 2)}" fill="${ink}">${plan.types[t.t].num}</text>`);
  }
  parts.push('</g>');
  // registration crosses at the frame's corners
  parts.push(`<g id="marks" stroke="#000000" stroke-width="0.25" fill="none">`);
  for (const [x, y] of [[m, m], [m + fw, m], [m, m + fh], [m + fw, m + fh]]) {
    parts.push(`<path d="M${fmt(x - 5)} ${fmt(y)}H${fmt(x + 5)}M${fmt(x)} ${fmt(y - 5)}V${fmt(y + 5)}"/>`,
      `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="2"/>`);
  }
  // the 50 mm scale bar
  const sy = H - 7;
  parts.push(`<path d="M${fmt(m)} ${fmt(sy)}h50M${fmt(m)} ${fmt(sy - 1.5)}v3M${fmt(m + 50)} ${fmt(sy - 1.5)}v3"/>`, '</g>');
  const caption = `${sec.label}${opts.mirror ? ' · MIRRORED (face-down)' : ''} · top ↑ · bar = 50 mm`;
  parts.push(`<text x="${fmt(m + 54)}" y="${fmt(sy + 1)}" font-family="Arial, Helvetica, sans-serif" font-size="3" fill="#000000">${escapeXml(caption)}</text>`);
  parts.push('</svg>');
  return { text: parts.join('\n'), w: W, h: H, frame, count: sec.tiles.length };
}

/** The whole piece in its colors, on the grout, with optional numbers. */
export function pieceSVG(plan, opts = {}) {
  const { W, H } = plan.piece;
  const id = (x, y) => [x, y];
  const parts = [
    `<svg xmlns="${NS}" version="1.1" width="${fmt(W)}mm" height="${fmt(H)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}">`,
    `<title>${escapeXml(opts.title || 'mosaic')}</title>`,
    `<rect x="0" y="0" width="${fmt(W)}" height="${fmt(H)}" fill="${plan.grout.hex}"/>`,
    '<g id="tiles" stroke="none">',
  ];
  for (const t of plan.tiles) {
    parts.push(tileElement(t, id, ` fill="${t.t >= 0 ? plan.types[t.t].hex : '#ff00ff'}"`));
  }
  parts.push('</g>');
  if (opts.numbers) {
    parts.push('<g id="numbers" font-family="Arial, Helvetica, sans-serif" text-anchor="middle" dominant-baseline="central">');
    for (const t of plan.tiles) {
      if (t.t < 0) continue;
      const ink = inkOn(hexToLinear(plan.types[t.t].hex));
      parts.push(`<text x="${fmt(t.cx)}" y="${fmt(t.cy)}" font-size="${fmt(labelSize(plan, t), 2)}" fill="${ink}">${plan.types[t.t].num}</text>`);
    }
    parts.push('</g>');
  }
  parts.push('</svg>');
  return { text: parts.join('\n') };
}

/** Trigger a download of text or bytes (a Uint8Array). The only DOM-touching function in core/. */
export function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
