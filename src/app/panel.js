// The footer's stats and the Plan section's bill of materials.

import { areaText, volumeText } from '../core/printout.js';
import { $, L, escapeHtml, state, unitLabel } from './state.js';

function setStat(id, text, cls = '') {
  const el = $(id);
  el.textContent = text;
  el.className = cls;
}

export function updateStats() {
  const plan = state.plan;
  if (!plan) return;
  const st = plan.stats;
  setStat('statTiles', st.tiles.toLocaleString());
  setStat('statPiece', `${L(plan.piece.W)} × ${L(plan.piece.H)} ${unitLabel()}`);
  const g = plan.sectionGrid;
  setStat('statSections', plan.sections.length > 1 && g.nx ? `${plan.sections.length} (${g.nx}×${g.ny} tiles each)` : String(plan.sections.length));
  setStat('statMean', st.meanDE.toFixed(1), st.meanDE > 10 ? 'warn' : '');
  setStat('statP95', st.p95DE.toFixed(1), st.p95DE > 20 ? 'warn' : '');
  setStat('statOver', st.over.toLocaleString(), st.over ? 'bad' : '');
  $('gapWrap').hidden = !st.gaps;
  if (st.gaps) setStat('statGaps', `${L(st.gaps.min, 2)} / ${L(st.gaps.median, 2)} / ${L(st.gaps.p90, 2)} ${unitLabel()}`);
  const notes = plan.notes.slice();
  if (st.subjectTiles) notes.unshift(`subject ${st.subjectTiles.toLocaleString()} tiles at ×${state.regions.priority}`);
  notes.push(`margins ${L(st.margins.x)} × ${L(st.margins.y)} ${unitLabel()}`);
  $('methodNote').textContent = notes.join(' · ');
}

export function renderBom() {
  const plan = state.plan;
  if (!plan) return;
  const b = plan.bom;
  // names from the plan itself: its type indices may not match the tile set
  // being edited (a type deleted since, a rerun still pending or failed)
  const cuts = b.cutDiag + b.cutStraight > 0;
  const cutCell = (r) => (cuts ? `<td title="tiles to cut: diagonally / straight across">${r.cutDiag || r.cutStraight ? `${r.cutDiag}◩ ${r.cutStraight}◫` : ''}</td>` : '');
  const rows = b.rows.map((r) => {
    const name = r.name;
    return `<tr><td>${r.num}</td><td><span class="sw" style="background:${r.hex}"></span></td><td>${escapeHtml(name)}</td>` +
      `<td>${r.placed}</td>${cutCell(r)}<td>${r.withOverage}</td><td>${r.stock ?? '—'}</td>` +
      `<td class="${r.stock !== null && r.toBuy ? 'bad' : ''}">${r.toBuy}</td></tr>`;
  }).join('');
  $('bom').innerHTML = `<thead><tr><th>#</th><th></th><th>Tile</th><th>Tiles</th>${cuts ? '<th title="tiles to cut: diagonally / straight across">Cut</th>' : ''}<th>+ over</th><th>Stock</th><th>To buy</th></tr></thead>` +
    `<tbody>${rows}</tbody><tfoot><tr><td></td><td></td><td>Total</td><td>${b.total}</td>${cuts ? `<td>${b.cutDiag}◩ ${b.cutStraight}◫</td>` : ''}<td>${b.totalWithOverage}</td><td></td><td>${b.totalToBuy}</td></tr></tfoot>`;
  $('groutNote').textContent = `Grout: about ${areaText(b.groutArea, state.units)}, ${volumeText(b.groutVolume, state.units)} at the tile thickness. ` +
    `Tiles cover ${(100 * plan.stats.coverage).toFixed(0)}% of the piece.`;
}
