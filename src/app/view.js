// The preview: every view drawn from the plan, the view bar, and hover.
//
// THE PREVIEW IS DRAWN FROM THE PLAN, not from pixels the worker made: the plan
// is geometry in mm, so every view is crisp at any zoom, and what is on screen is
// exactly what the templates will print.

import { hexToLinear, inkOn } from '../core/color.js';
import { SCREEN_M, apparentPx, meanDeltaE, mergeDistance, shrinkLinear } from '../core/distance.js';
import { inside } from '../core/geom.js';
import { labelSize, tilesBox } from '../core/svg.js';
import { $, L, num, state, unitLabel } from './state.js';

export function setView(v) {
  state.view = v;
  // the brush paints on touch screens: no scrolling or zooming under it there
  $('view').classList.toggle('painting', v === 'regions');
  for (const o of document.querySelectorAll('#viewSeg button')) o.setAttribute('aria-pressed', String(o.dataset.view === v));
  paint();
}

// ------------------------------------------------------------------- paint
const MAX_BACKING = 8192;

/** Canvas sized for the view; returns the px-per-mm transform. */
function sizeCanvas(plan) {
  const canvas = $('view');
  const stage = $('stage');
  const { W, H } = plan.piece;
  const fit = Math.min((stage.clientWidth - 28) / W, (stage.clientHeight - 28) / H);
  const zoom = parseFloat($('zoom').value) || 1;
  let cssPerMm = Math.max(0.05, fit * zoom);
  const dpr = window.devicePixelRatio || 1;
  let k = cssPerMm * dpr;
  if (Math.max(W, H) * k > MAX_BACKING) { k = MAX_BACKING / Math.max(W, H); cssPerMm = k / dpr; }
  canvas.width = Math.max(1, Math.round(W * k));
  canvas.height = Math.max(1, Math.round(H * k));
  canvas.style.width = `${Math.round(W * cssPerMm)}px`;
  canvas.style.height = `${Math.round(H * cssPerMm)}px`;
  return { k, cssPerMm };
}

function tilePath(t, path = new Path2D()) {
  if (t.kind === 'circle') {
    path.moveTo(t.cx + t.r, t.cy);
    path.arc(t.cx, t.cy, t.r, 0, 2 * Math.PI);
  } else {
    path.moveTo(t.pts[0], t.pts[1]);
    for (let i = 2; i < t.pts.length; i += 2) path.lineTo(t.pts[i], t.pts[i + 1]);
    path.closePath();
  }
  return path;
}

/** Draw the plan in a view onto a 2D context already scaled to mm. */
export function drawPlan(ctx, plan, view, pxPerMm) {
  const { W, H } = plan.piece;
  if (view === 'source' || view === 'guides') {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (state.toned) {
      const R = plan.imageRect;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      ctx.imageSmoothingQuality = 'high';
      if (view === 'guides') ctx.globalAlpha = 0.35;
      ctx.drawImage(state.toned, R.x, R.y, R.w, R.h);
      ctx.restore();
    }
    if (view === 'guides') return drawGuides(ctx, plan, pxPerMm);
    return;
  }
  ctx.fillStyle = view === 'diff' ? '#3a3a3a' : plan.grout.hex;
  ctx.fillRect(0, 0, W, H);
  if (view === 'diff') {
    // ΔE as a sequential ramp: white (0) through amber to dark red (20+)
    const bins = new Map();
    for (const t of plan.tiles) {
      const b = Math.min(20, Math.round(t.dE));
      if (!bins.has(b)) bins.set(b, new Path2D());
      tilePath(t, bins.get(b));
    }
    for (const [b, p] of bins) { ctx.fillStyle = diffColor(b / 20); ctx.fill(p); }
    return;
  }
  const byType = new Map();
  for (const t of plan.tiles) {
    if (!byType.has(t.t)) byType.set(t.t, new Path2D());
    tilePath(t, byType.get(t.t));
  }
  for (const [ti, p] of byType) {
    ctx.fillStyle = ti >= 0 ? plan.types[ti].hex : '#ff00ff';
    ctx.fill(p);
  }
  if (view === 'numbers') {
    const over = new Path2D();
    let anyOver = false;
    for (const t of plan.tiles) if (t.over) { tilePath(t, over); anyOver = true; }
    if (anyOver) {
      ctx.strokeStyle = '#ff00ff';
      ctx.lineWidth = Math.max(0.6, 2 / pxPerMm);
      ctx.stroke(over);
    }
    // readable when the SMALLEST tile's number is (with mixed sizes the first
    // tile can be a large one)
    let smallest = Infinity;
    for (const t of plan.tiles) if (t.size < smallest) smallest = t.size;
    const small = labelSize(plan, { size: isFinite(smallest) ? smallest : 10 }) * pxPerMm;
    if (small < 7) return 'zoom in to read the numbers';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const inks = plan.types.map((ty) => inkOn(hexToLinear(ty.hex)));
    let lastFont = '';
    for (const t of plan.tiles) {
      if (t.t < 0) continue;
      const f = `${labelSize(plan, t).toFixed(2)}px Arial, Helvetica, sans-serif`;
      if (f !== lastFont) { ctx.font = f; lastFont = f; }
      ctx.fillStyle = inks[t.t];
      ctx.fillText(String(plan.types[t.t].num), t.cx, t.cy);
    }
  }
  return '';
}

/** The lines a course method followed: guide pixels (magenta) and courses (cyan). */
function drawGuides(ctx, plan, pxPerMm) {
  const d = plan.debug;
  if (!d) return 'this method lays tiles on a lattice: there are no guides to show';
  if (d.guide) {
    ctx.fillStyle = '#ff3df5';
    const r = Math.max(d.guidePx || 1, 1.5 / pxPerMm);
    for (let i = 0; i < d.guide.length; i += 2) ctx.fillRect(d.guide[i] - r / 2, d.guide[i + 1] - r / 2, r, r);
  }
  ctx.strokeStyle = '#3df2ff';
  ctx.lineWidth = Math.max(0.4, 1.2 / pxPerMm);
  for (const c of d.courses || []) {
    if (c.pts.length < 4) continue;
    ctx.beginPath();
    ctx.moveTo(c.pts[0], c.pts[1]);
    for (let i = 2; i < c.pts.length; i += 2) ctx.lineTo(c.pts[i], c.pts[i + 1]);
    if (c.closed) ctx.closePath();
    ctx.stroke();
  }
  return '';
}

function diffColor(u) {
  // white -> amber -> dark red
  const a = [255, 255, 255], b = [240, 170, 40], c = [140, 20, 20];
  const [p, q, s] = u < 0.5 ? [a, b, u / 0.5] : [b, c, (u - 0.5) / 0.5];
  return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * s)).join(',')})`;
}

function drawSections(ctx, plan, pxPerMm) {
  ctx.save();
  ctx.lineWidth = Math.max(0.5, 2 / pxPerMm);
  ctx.strokeStyle = '#ffffff';
  ctx.setLineDash([6 / pxPerMm, 4 / pxPerMm]);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  // the label is a chip in the section's top-left corner, about 14 px tall
  // on screen, so it never hides the numbers it labels
  const fs = Math.max(14 / pxPerMm * (window.devicePixelRatio || 1), 1);
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  for (const sec of plan.sections) {
    const b = tilesBox(plan.tiles, sec.tiles);
    ctx.setLineDash([6 / pxPerMm, 4 / pxPerMm]);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    const w = ctx.measureText(sec.label).width + fs * 0.6;
    ctx.fillStyle = '#000000b0';
    ctx.fillRect(b.x0, b.y0, w, fs * 1.3);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sec.label, b.x0 + fs * 0.3, b.y0 + fs * 0.15);
  }
  ctx.restore();
}

const HINTS = {
  mosaic: 'tiles in their colors, on the grout',
  numbers: 'each tile\'s type number, as on the templates (magenta outline: beyond stock)',
  source: 'the image, where it lies on the piece',
  diff: 'ΔE per tile: white = on target, amber ≈ 10, dark red = 20 or more',
  guides: 'magenta: the outlines (Andamento) or main lines (Flow lines) the courses follow; cyan: the courses the tiles were laid along',
};

export function paint() {
  const plan = state.plan;
  if (!plan) return;
  $('distControls').hidden = state.view !== 'distance';
  if (state.view === 'distance') { paintDistance(plan); return; }
  const canvas = $('view');
  const { k } = sizeCanvas(plan);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (state.view === 'regions') { drawRegions(ctx, plan, k); return; }
  const msg = drawPlan(ctx, plan, state.view, k);
  if ($('showSections').checked && plan.sections.length > 1) drawSections(ctx, plan, k);
  $('hint').textContent = msg || HINTS[state.view] || '';
}

/** The Regions view: the image, the subject tinted over it, and the brush. */
function drawRegions(ctx, plan, pxPerMm) {
  const r = state.regions;
  drawPlan(ctx, plan, 'source', pxPerMm);
  const R = plan.imageRect;
  if (r.on && state.maskCanvas) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, plan.piece.W, plan.piece.H); ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(state.maskCanvas, R.x, R.y, R.w, R.h);
    ctx.restore();
  }
  if (r.on && state.brushAt) {
    ctx.save();
    ctx.lineWidth = 1.5 / pxPerMm;
    ctx.strokeStyle = r.paint ? '#ff3df5' : '#ffffff';
    ctx.setLineDash(r.paint ? [] : [4 / pxPerMm, 3 / pxPerMm]);
    ctx.beginPath();
    ctx.arc(state.brushAt[0], state.brushAt[1], r.brush / 2, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }
  $('hint').textContent = !r.on ? 'tick Use a subject region (Subject region section) to paint one'
    : `${r.paint ? 'paint' : 'erase'} with the mouse (brush ${L(r.brush)} ${unitLabel()}); magenta = the subject`;
}

/**
 * The Distance view (core/distance.js): the mosaic at the size it subtends from
 * D meters, averaged into CSS pixels in linear light, beside the image shrunk
 * the same way, with the mean ΔE between them as seen from there.
 */
function paintDistance(plan) {
  const D = num('distM');
  $('distVal').textContent = `${D} m`;
  const { W, H } = plan.piece;
  const tw = Math.max(8, Math.min(3000, Math.round(apparentPx(W, D))));
  const th = Math.max(8, Math.round((tw * H) / W));
  // render at about 4 samples per target pixel, then average them down
  const k = Math.min(8, (4 * tw) / W, Math.sqrt(12e6 / (W * H)));
  const hw = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
  const render = (view) => {
    const c = document.createElement('canvas');
    c.width = hw; c.height = hh;
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    drawPlan(g, plan, view, k);
    return shrinkLinear(g.getImageData(0, 0, hw, hh).data, hw, hh, tw, th);
  };
  const mosaic = render('mosaic');
  const compare = $('distCompare').checked;
  const image = render('source');
  const gap = compare ? 16 : 0;
  const canvas = $('view');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round((compare ? 2 * tw + gap : tw) * dpr);
  canvas.height = Math.round(th * dpr);
  canvas.style.width = `${compare ? 2 * tw + gap : tw}px`;
  canvas.style.height = `${th}px`;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1d1f26';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  const put = (px, x) => {
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    c.getContext('2d').putImageData(new ImageData(px, tw, th), 0, 0);
    ctx.drawImage(c, 0, 0, tw, th, x * dpr, 0, tw * dpr, th * dpr);
  };
  put(mosaic, 0);
  if (compare) put(image, tw + gap);
  let smallest = Infinity;
  for (const t of plan.tiles) smallest = Math.min(smallest, t.size);
  const merge = mergeDistance(smallest + plan.grout.width);
  $('hint').textContent = `as seen from ${D} m, if you sit ${SCREEN_M} m from a 96 dpi screen${compare ? ' (the image on the right)' : ''}: ` +
    `ΔE ${meanDeltaE(mosaic, image).toFixed(1)} pixel for pixel; ` +
    (D < merge ? `the tiles still show as tiles (they merge into color from about ${Math.round(merge)} m)` : 'the tiles have merged into color');
}

// --------------------------------------------------------------- hover
export function buildHit(plan) {
  // a loop, not Math.max(...): a spread of 125 k+ values overflows the stack
  let biggest = 1;
  for (const t of plan.tiles) if (t.size > biggest) biggest = t.size;
  const cell = biggest * 1.5;
  const grid = new Map();
  plan.tiles.forEach((t, i) => {
    const kk = `${Math.floor(t.cx / cell)},${Math.floor(t.cy / cell)}`;
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(i);
  });
  return { cell, grid };
}

function tileAt(x, y) {
  const plan = state.plan, hit = state.hit;
  if (!plan || !hit) return -1;
  const i0 = Math.floor(x / hit.cell), j0 = Math.floor(y / hit.cell);
  for (let i = i0 - 1; i <= i0 + 1; i++) {
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const n of hit.grid.get(`${i},${j}`) || []) {
        const t = plan.tiles[n];
        if (t.kind === 'circle' ? Math.hypot(x - t.cx, y - t.cy) <= t.r : inside(t.pts, x, y)) return n;
      }
    }
  }
  return -1;
}

export function bindHover() {
  const canvas = $('view');
  canvas.addEventListener('mousemove', (e) => {
    const plan = state.plan;
    // the distance view is not drawn to the piece's scale; the regions view's hint is the brush's
    if (!plan || state.view === 'distance' || state.view === 'regions') return;
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * plan.piece.W, y = ((e.clientY - r.top) / r.height) * plan.piece.H;
    const n = tileAt(x, y);
    if (n < 0) { $('hint').textContent = `${L(x)}, ${L(y)} ${unitLabel()}`; return; }
    const t = plan.tiles[n], ty = plan.types[t.t];
    $('hint').textContent = `#${ty ? ty.num : '?'} ${ty ? ty.name : ''} · ${L(t.size)} ${unitLabel()} · section ${plan.sections[t.sec].label}` +
      ` · ΔE ${t.dE.toFixed(1)} · image ${t.target}${t.over ? ' · beyond stock' : ''}`;
  });
  canvas.addEventListener('mouseleave', () => { if (state.view !== 'regions') $('hint').textContent = HINTS[state.view] || ''; });
}

export function bindViews() {
  for (const b of document.querySelectorAll('#viewSeg button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('showSections').addEventListener('change', paint);
  let distTimer = null;
  $('distM').addEventListener('input', () => { $('distVal').textContent = `${num('distM')} m`; clearTimeout(distTimer); distTimer = setTimeout(paint, 80); });
  $('distCompare').addEventListener('change', paint);
  $('zoom').addEventListener('change', paint);
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(paint, 120); });
}
