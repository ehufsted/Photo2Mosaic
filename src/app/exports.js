// The Plan section's outputs: the printable page, SVG templates (as one ZIP),
// the BOM, the plan itself, a PNG of the view.

import { bomCSV } from '../core/bom.js';
import { PAPERS, pageWindows, planHTML } from '../core/printout.js';
import { downloadFile, pieceSVG, sectionSVG } from '../core/svg.js';
import { storeZip } from '../core/zip.js';
import { planJSON } from '../pipeline.js';
import { $, setStatus, state } from './state.js';
import { drawPlan } from './view.js';

const fileBase = () => `${state.imageName}-${state.tileSet.shape}`;

export function bindExports() {
  $('exportPiece').addEventListener('click', () => {
    if (!state.plan) return;
    downloadFile(pieceSVG(state.plan, { title: state.imageName }).text, `${fileBase()}-piece.svg`, 'image/svg+xml');
  });
  $('exportSections').addEventListener('click', () => {
    const plan = state.plan;
    if (!plan) return;
    const files = plan.sections.map((sec, k) => ({
      name: `${fileBase()}-${sec.label}.svg`,
      text: sectionSVG(plan, k, { title: `${state.imageName} ${sec.label}` }).text,
    }));
    // one file as itself; more as one ZIP (browsers block a burst of downloads)
    if (files.length === 1) downloadFile(files[0].text, files[0].name, 'image/svg+xml');
    else downloadFile(storeZip(files), `${fileBase()}-sections.zip`, 'application/zip');
  });
  $('exportCsv').addEventListener('click', () => {
    if (state.plan) downloadFile(bomCSV(state.plan.bom), `${fileBase()}-bom.csv`, 'text/csv');
  });
  $('exportJson').addEventListener('click', () => {
    if (state.plan) downloadFile(planJSON(state.plan), `${fileBase()}-plan.json`, 'application/json');
  });
  $('exportPng').addEventListener('click', () => {
    if (!state.plan) return;
    const url = renderPNG(state.plan, state.view, 2400);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBase()}-${state.view}.png`;
    a.click();
  });
  $('printPlan').addEventListener('click', () => {
    if (!state.plan) return;
    updatePrintNote();
    $('printDlg').showModal();
  });
  for (const id of ['paper', 'pSummary', 'pTemplates', 'pMaps']) $(id).addEventListener('change', updatePrintNote);
  $('printClose').addEventListener('click', () => $('printDlg').close());
  $('printGo').addEventListener('click', () => {
    const plan = state.plan;
    if (!plan) return;
    const html = planHTML(plan, {
      paper: $('paper').value, units: state.units, title: `${state.imageName} mosaic`,
      summary: $('pSummary').checked, maps: $('pMaps').checked, templates: $('pTemplates').checked,
      mirror: $('pMirror').checked, previewURL: renderPNG(plan, 'mosaic', 1400),
    });
    const w = window.open('', '_blank');
    if (!w) { setStatus('the browser blocked the new window: allow pop-ups for this page', 'bad'); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
    $('printDlg').close();
  });
}

function updatePrintNote() {
  const plan = state.plan;
  if (!plan) return;
  const paper = PAPERS[$('paper').value];
  let pages = $('pSummary').checked ? 1 : 0;
  if ($('pMaps').checked) pages += plan.sections.length;
  if ($('pTemplates').checked) {
    for (let k = 0; k < plan.sections.length; k++) {
      const t = sectionSVG(plan, k);
      pages += pageWindows(t.w, t.h, paper.w - 20, paper.h - 29).windows.length;
    }
  }
  $('printNote').textContent = `${pages} pages. Print at 100% (actual size): each template has a 50 mm bar to check.`;
}

function renderPNG(plan, view, maxPx) {
  const k = maxPx / Math.max(plan.piece.W, plan.piece.H);
  const c = document.createElement('canvas');
  c.width = Math.round(plan.piece.W * k);
  c.height = Math.round(plan.piece.H * k);
  const ctx = c.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawPlan(ctx, plan, view, k);
  return c.toDataURL('image/png');
}
