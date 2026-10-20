// The printable plan: one self-contained HTML page, opened in its own window
// and saved as PDF through the browser's print dialog (so no PDF library).
//
//   summary     the piece, a preview, the legend and bill of materials, grout,
//               and the build order: sections in order, each with its counts
//   maps        one page per section, its numbered tiles scaled to fit
//   templates   each section at 1:1 (core/svg.js's sectionSVG). A template
//               larger than the paper is split into a grid of pages that
//               overlap by OVERLAP mm, each captioned with its place in the grid
//
// PAGES ARE SIZED IN mm, and the 1:1 pages only stay 1:1 when printed at 100%
// ("actual size", not "fit to page"); every template carries a 50 mm bar to
// check that with a ruler. DOM-free: the app adds only the preview image's
// data URL.

import { sectionSVG, tilesBox, tileElement, labelSize, fmt, escapeXml } from './svg.js';
import { fromMm } from './units.js';
import { inkOn, hexToLinear } from './color.js';
import { SIZE_MEANS } from './lattice.js';

export const PAPERS = {
  letter: { w: 215.9, h: 279.4, label: 'Letter' },
  a4: { w: 210, h: 297, label: 'A4' },
};
const MARGIN = 10;      // mm, all round
const CAPTION = 9;      // mm reserved at the top of a page for its caption
export const OVERLAP = 10;

/**
 * How a w × h template splits onto pages of printable pw × ph: {cols, rows, windows}.
 * Windows overlap by OVERLAP mm and together cover the template exactly.
 */
export function pageWindows(w, h, pw, ph) {
  const split = (len, room) => {
    if (len <= room + 1e-6) return [[0, len]];
    const n = Math.ceil((len - OVERLAP) / (room - OVERLAP));
    const step = (len - room) / (n - 1);
    return [...Array(n).keys()].map((i) => [i * step, i * step + room]);
  };
  const xs = split(w, pw), ys = split(h, ph);
  const windows = [];
  ys.forEach((y, r) => xs.forEach((x, c) => windows.push({ r, c, x0: x[0], x1: x[1], y0: y[0], y1: y[1] })));
  return { cols: xs.length, rows: ys.length, windows };
}

/**
 * @param {object} plan
 * @param {{paper?:'letter'|'a4', units?:'mm'|'in', summary?:boolean, maps?:boolean,
 *          templates?:boolean, mirror?:boolean, previewURL?:string, title?:string}} opts
 */
export function planHTML(plan, opts = {}) {
  const paper = PAPERS[opts.paper] || PAPERS.letter;
  const units = opts.units === 'in' ? 'in' : 'mm';
  const L = (mm, dp) => fmtLen(mm, units, dp);
  const pw = paper.w - 2 * MARGIN, ph = paper.h - 2 * MARGIN - CAPTION;
  const title = opts.title || 'Mosaic plan';
  const pages = [];
  const page = (caption, body) => pages.push(
    `<section class="page"><div class="cap">${escapeXml(caption)}</div><div class="body">${body}</div></section>`);

  if (opts.summary !== false) {
    const b = plan.bom;
    const sizes = [...new Set(plan.tiles.map((t) => t.size))].sort((a, c) => a - c);
    const cuts = b.cutDiag + b.cutStraight > 0;
    const legend = b.rows.map((r) => `<tr><td class="num">${r.num}</td>` +
      `<td><span class="sw" style="background:${r.hex}"></span></td><td>${escapeXml(r.name)}</td>` +
      `<td>${L(r.size)}</td><td class="n">${r.placed}</td>` +
      (cuts ? `<td class="n">${r.cutDiag ? `${r.cutDiag} diag.` : ''}${r.cutDiag && r.cutStraight ? ', ' : ''}${r.cutStraight ? `${r.cutStraight} str.` : ''}</td>` : '') +
      `<td class="n">${r.withOverage}</td>` +
      `<td class="n">${r.stock ?? '—'}</td><td class="n${r.toBuy && r.stock !== null ? ' warn' : ''}">${r.toBuy}</td></tr>`).join('');
    const order = b.sections.map((s) => `<li><b>${s.label}</b> — ${s.total} tiles: ` +
      s.counts.map(([t, n]) => `#${plan.types[t].num}&times;${n}`).join(', ') + '</li>').join('');
    page(`${title} — summary`, [
      `<h1>${escapeXml(title)}</h1>`,
      `<p>${L(plan.piece.W, 1)} &times; ${L(plan.piece.H, 1)} ${units} · ${b.total.toLocaleString()} ${plan.shape} tiles` +
        (b.pieces !== b.total ? ` (${b.pieces.toLocaleString()} pieces, halves included)` : '') + ' ' +
        `(${sizes.map((v) => L(v)).join(', ')} ${units} ${SIZE_MEANS[plan.shape]}) · grout ${L(plan.grout.width, 2)} ${units} ` +
        `<span class="sw" style="background:${plan.grout.hex}"></span> ${plan.grout.hex}</p>`,
      opts.previewURL ? `<img class="preview" src="${opts.previewURL}" alt="preview">` : '',
      `<table class="bom"><thead><tr><th>#</th><th></th><th>Tile</th><th>Size (${units})</th><th>Tiles</th>${cuts ? '<th>To cut</th>' : ''}` +
        '<th>+ overage</th><th>Stock</th><th>To buy</th></tr></thead>' +
        `<tbody>${legend}</tbody><tfoot><tr><td></td><td></td><td>Total</td><td></td><td class="n">${b.total}</td>${cuts ? `<td class="n">${b.cutDiag + b.cutStraight}</td>` : ''}` +
        `<td class="n">${b.totalWithOverage}</td><td></td><td class="n">${b.totalToBuy}</td></tr></tfoot></table>`,
      cuts ? `<p><b>Cut tiles:</b> ${b.cutDiag} diagonally, ${b.cutStraight} straight across, two halves from each. Every cut line is a grout joint, so nip each half to size: a diagonal half's legs are ${L(sizes[0] - (Math.SQRT2 / 2) * plan.grout.width, 1)} ${units}, a straight half ${L(sizes[0], 1)} × ${L((sizes[0] - plan.grout.width) / 2, 1)} ${units} (for ${L(sizes[0], 1)} ${units} tiles). The templates show every piece at its true size.</p>` : '',
      `<p>Grout: about ${areaText(b.groutArea, units)}, ${volumeText(b.groutVolume, units)} at the tile thickness (mix extra).</p>`,
      `<h2>Build order</h2>${sectionOverview(plan)}<ol class="order">${order}</ol>`,
    ].join(''));
  }

  if (opts.maps) {
    plan.sections.forEach((sec, k) => {
      page(`${title} — section ${sec.label} number map (not to scale)`, numberMap(plan, k, pw, ph, opts.mirror));
    });
  }

  if (opts.templates !== false) {
    plan.sections.forEach((sec, k) => {
      const t = sectionSVG(plan, k, { mirror: opts.mirror, title: `${title} ${sec.label}` });
      const { cols, rows, windows } = pageWindows(t.w, t.h, pw, ph);
      for (const wdw of windows) {
        const where = windows.length > 1
          ? ` · page ${wdw.r * cols + wdw.c + 1} of ${windows.length} (row ${wdw.r + 1}, column ${wdw.c + 1}; pages overlap ${OVERLAP} mm)`
          : '';
        const ww = wdw.x1 - wdw.x0, wh = wdw.y1 - wdw.y0;
        const svg = t.text.replace(/^<svg [^>]*>/,
          `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(ww)}mm" height="${fmt(wh)}mm" ` +
          `viewBox="${fmt(wdw.x0)} ${fmt(wdw.y0)} ${fmt(ww)} ${fmt(wh)}">`);
        page(`${title} — section ${sec.label} at 1:1${opts.mirror ? ', mirrored' : ''}${where} — print at 100%`, svg);
      }
    });
  }

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeXml(title)}</title>
<style>
  @page { size: ${paper.w}mm ${paper.h}mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #888; font: 10pt/1.35 Arial, Helvetica, sans-serif; color: #000; }
  .bar { position: sticky; top: 0; padding: 8px 12px; background: #222; color: #eee; font-size: 13px; z-index: 1; }
  .bar button { font: inherit; padding: 4px 12px; margin-right: 10px; cursor: pointer; }
  .page { width: ${paper.w}mm; height: ${paper.h}mm; padding: ${MARGIN}mm; margin: 12px auto; background: #fff;
          overflow: hidden; page-break-after: always; break-after: page; position: relative; }
  .cap { height: ${CAPTION}mm; font-size: 8pt; color: #333; }
  .body svg { display: block; }
  h1 { font-size: 16pt; margin: 0 0 4px; } h2 { font-size: 12pt; margin: 10px 0 4px; }
  p { margin: 4px 0; }
  .preview { display: block; max-width: 100%; max-height: 70mm; margin: 6px 0; border: 1px solid #999; }
  table.bom { border-collapse: collapse; width: 100%; font-size: 9pt; }
  table.bom th, table.bom td { border-bottom: 1px solid #ccc; padding: 2px 4px; text-align: left; }
  table.bom td.n, table.bom th:nth-child(n+5) { text-align: right; }
  td.num { font-weight: bold; } .warn { color: #b00; font-weight: bold; }
  .sw { display: inline-block; width: 12px; height: 12px; border: 1px solid #555; vertical-align: middle; }
  ol.order { columns: 2; font-size: 8.5pt; margin: 4px 0; padding-left: 18px; }
  @media print { html, body { background: #fff; } .bar { display: none; } .page { margin: 0; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">Print / Save as PDF</button>Print at 100% (actual size), ${paper.label}, no margins added by the browser: the 1:1 pages carry a 50 mm bar to check.</div>
${pages.join('\n')}
</body></html>`;
}

/** The piece with each section outlined and labelled, for the build order. */
function sectionOverview(plan) {
  const { W, H } = plan.piece;
  const scale = Math.min(180 / W, 60 / H);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W * scale)}mm" height="${fmt(H * scale)}mm" viewBox="0 0 ${fmt(W)} ${fmt(H)}">`,
    `<rect width="${fmt(W)}" height="${fmt(H)}" fill="#f4f4f4" stroke="#000" stroke-width="${fmt(0.3 / scale)}"/>`];
  const id = (x, y) => [x, y];
  // every tile in color, unless there are so many the page would be megabytes
  if (plan.tiles.length <= 20000) {
    for (const t of plan.tiles) parts.push(tileElement(t, id, ` fill="${t.t >= 0 ? plan.types[t.t].hex : '#f0f'}" stroke="none"`));
  }
  plan.sections.forEach((sec) => {
    const b = tilesBox(plan.tiles, sec.tiles);
    const fs = Math.min(b.x1 - b.x0, b.y1 - b.y0) * 0.35;
    parts.push(`<rect x="${fmt(b.x0)}" y="${fmt(b.y0)}" width="${fmt(b.x1 - b.x0)}" height="${fmt(b.y1 - b.y0)}" fill="#ffffff88" stroke="#000" stroke-width="${fmt(0.4 / scale)}"/>`,
      `<text x="${fmt((b.x0 + b.x1) / 2)}" y="${fmt((b.y0 + b.y1) / 2)}" font-size="${fmt(fs)}" text-anchor="middle" dominant-baseline="central" font-weight="bold">${sec.label}</text>`);
  });
  parts.push('</svg>');
  return parts.join('');
}

/** One section's numbered tiles, in their colors, scaled to the printable area. */
function numberMap(plan, k, pw, ph, mirror) {
  const sec = plan.sections[k];
  const b = tilesBox(plan.tiles, sec.tiles);
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const scale = Math.min(pw / w, ph / h);
  const map = mirror ? (x, y) => [b.x1 - x, y - b.y0] : (x, y) => [x - b.x0, y - b.y0];
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(w * scale)}mm" height="${fmt(h * scale)}mm" viewBox="0 0 ${fmt(w)} ${fmt(h)}">`,
    `<rect width="${fmt(w)}" height="${fmt(h)}" fill="${plan.grout.hex}"/>`];
  for (const i of sec.tiles) {
    const t = plan.tiles[i];
    parts.push(tileElement(t, map, ` fill="${t.t >= 0 ? plan.types[t.t].hex : '#f0f'}"`));
  }
  parts.push('<g font-family="Arial, Helvetica, sans-serif" text-anchor="middle" dominant-baseline="central">');
  for (const i of sec.tiles) {
    const t = plan.tiles[i];
    if (t.t < 0) continue;
    const [x, y] = map(t.cx, t.cy);
    parts.push(`<text x="${fmt(x)}" y="${fmt(y)}" font-size="${fmt(labelSize(plan, t), 2)}" fill="${inkOn(hexToLinear(plan.types[t.t].hex))}">${plan.types[t.t].num}</text>`);
  }
  parts.push('</g></svg>');
  return parts.join('');
}

export function fmtLen(mm, units, dp) {
  const v = fromMm(mm, units);
  const d = dp ?? (units === 'in' ? 3 : 1);
  return String(Math.round(v * 10 ** d) / 10 ** d);
}

export function areaText(mm2, units) {
  return units === 'in' ? `${(mm2 / 92903.04).toFixed(2)} ft²` : `${(mm2 / 1e6).toFixed(3)} m²`;
}

export function volumeText(mm3, units) {
  return units === 'in' ? `${(mm3 / 16387.064).toFixed(1)} in³` : `${(mm3 / 1000).toFixed(0)} mL`;
}
