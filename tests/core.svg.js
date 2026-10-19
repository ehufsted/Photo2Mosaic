import { section, check, num, noiseRGBA, plain, tileSet } from './runner.js';
import { runPipeline } from '../src/pipeline.js';
import { sectionSVG, pieceSVG, tilesBox } from '../src/core/svg.js';
import { planHTML, pageWindows, OVERLAP, PAPERS } from '../src/core/printout.js';

const attr = (text, name) => { const m = new RegExp(`<svg[^>]* ${name}="([^"]+)"`).exec(text); return m && m[1]; };

export function run() {
  section('core.svg', 'Templates are true size: width and height in mm, a viewBox to match. Predictions: one outline and one number per tile; coordinates read back to the plan\'s, shifted to the frame (mirrored, for face-down, about the frame); a template too big for the paper splits into pages that overlap by exactly the overlap and cover it.');

  for (const shape of ['square', 'circle', 'triangle']) {
    const s = { ...plain, shape, tiles: tileSet(['#111111', '#eeeeee', '#c03020'], 10), sectionMm: 80 };
    const plan = runPipeline(noiseRGBA(60, 40, 2), s, 'lattice', { dither: 0 });
    const k = 0, sec = plan.sections[k];
    const t = sectionSVG(plan, k, { margin: 12 });
    const box = tilesBox(plan.tiles, sec.tiles);
    const fw = box.x1 - box.x0 + plain.grout;
    check(`${shape}: width is the frame + 2 margins, in mm, with a matching viewBox`,
      Math.abs(parseFloat(attr(t.text, 'width')) - (fw + 24)) < 1e-3 && attr(t.text, 'width').endsWith('mm') &&
      attr(t.text, 'viewBox').split(' ')[2] === attr(t.text, 'width').replace('mm', ''), `${attr(t.text, 'width')}`);
    const tilesPart = t.text.split('<g id="tiles"')[1].split('</g>')[0];
    const shapes = (tilesPart.match(/<(path|circle) /g) || []).length;
    const numbers = (t.text.split('<g id="numbers"')[1].split('</g>')[0].match(/<text /g) || []).length;
    check(`${shape}: one outline and one number per tile of the section`, shapes === sec.tiles.length && numbers === sec.tiles.length, `${shapes} outlines, ${numbers} numbers, ${sec.tiles.length} tiles`);
    const first = plan.tiles[sec.tiles[0]];
    const fx = first.kind === 'circle' ? first.cx : first.pts[0];
    const read = first.kind === 'circle'
      ? parseFloat(/<circle cx="([-\d.]+)"/.exec(tilesPart)[1])
      : parseFloat(/<path d="M([-\d.]+) /.exec(tilesPart)[1]);
    check(`${shape}: the first tile reads back at its plan position, shifted to the frame`, Math.abs(read - (fx - t.frame.x0 + 12)) < 2e-3, `${num(read, 3)} vs ${num(fx - t.frame.x0 + 12, 3)}`);
    const tm = sectionSVG(plan, k, { margin: 12, mirror: true });
    const tmPart = tm.text.split('<g id="tiles"')[1].split('</g>')[0];
    const readM = first.kind === 'circle'
      ? parseFloat(/<circle cx="([-\d.]+)"/.exec(tmPart)[1])
      : parseFloat(/<path d="M([-\d.]+) /.exec(tmPart)[1]);
    check(`${shape}: mirrored, it reads back at the mirror image`, Math.abs(readM - (12 + t.frame.x1 - fx)) < 2e-3 && /MIRRORED/.test(tm.text));
  }

  const s = { ...plain, tiles: tileSet(['#111111', '#eeeeee'], 10), sectionMm: 0 };
  const plan = runPipeline(noiseRGBA(60, 40, 2), s, 'lattice', { dither: 0 });
  const p = pieceSVG(plan, { numbers: true });
  check('the whole-piece SVG is the piece\'s size', attr(p.text, 'width') === `${plan.piece.W}mm` && (p.text.match(/<text /g) || []).length === plan.tiles.length);

  // page splitting
  const pw = 195.9, ph = 250.4;
  const one = pageWindows(150, 200, pw, ph);
  check('a template smaller than the page is one page', one.windows.length === 1);
  const sp = pageWindows(420, 300, pw, ph);
  const xs = [...new Set(sp.windows.map((w) => w.x0))].sort((a, b) => a - b);
  const ov = sp.windows.find((w) => w.c === 0).x1 - sp.windows.find((w) => w.c === 1 && w.r === 0).x0;
  check('420 × 300 on Letter splits 3 × 2, every page within the printable area', sp.cols === 3 && sp.rows === 2 &&
    sp.windows.every((w) => w.x1 - w.x0 <= pw + 1e-9 && w.y1 - w.y0 <= ph + 1e-9), `${sp.cols} × ${sp.rows}`);
  check('pages cover the template edge to edge and overlap by at least the overlap', xs[0] === 0 && Math.abs(sp.windows[sp.windows.length - 1].x1 - 420) < 1e-9 && ov >= OVERLAP - 1e-9,
    `overlap ${num(ov, 2)} mm`);

  const html = planHTML(plan, { paper: 'a4', maps: true });
  const pages = (html.match(/<section class="page">/g) || []).length;
  // the one section's template is 224 mm wide with its margins: two A4 pages across
  const tw = sectionSVG(plan, 0);
  const want = 1 + plan.sections.length + pageWindows(tw.w, tw.h, PAPERS.a4.w - 20, PAPERS.a4.h - 29).windows.length;
  check('the printout: a summary, a map per section, and each template\'s pages', pages === want && want === 4, `${pages} pages, predicted ${want}`);
  check('pages are sized to the paper', html.includes(`size: ${PAPERS.a4.w}mm ${PAPERS.a4.h}mm`));
  check('the BOM is in it, one row per type placed', (html.match(/<td class="num">/g) || []).length === plan.bom.rows.length);
}
