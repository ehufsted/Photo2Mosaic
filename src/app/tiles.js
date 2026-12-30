// The tile set: shape, and one row per type (color, name, size, count).

import { SIZE_MEANS } from '../core/lattice.js';
import { downloadFile } from '../core/svg.js';
import { hasLimits, parseTileSet, tileSetJSON } from '../core/tiles.js';
import { toMm } from '../core/units.js';
import { openPhoto } from './colors.js';
import { changed } from './compute.js';
import { buildParamUI } from './params.js';
import { $, L, setStatus, state } from './state.js';

export function renderTypes() {
  const set = state.tileSet;
  $('shape').value = set.shape;
  $('sizeMeans').textContent = `Size is the tile's ${SIZE_MEANS[set.shape]}, in ${state.units === 'in' ? 'inches' : 'mm'}.`;
  const host = $('typeRows');
  host.innerHTML = '';
  set.types.forEach((t, i) => {
    const tr = document.createElement('tr');
    if (!t.use) tr.className = 'off';
    tr.innerHTML =
      `<td><input type="checkbox" class="use"${t.use ? ' checked' : ''}></td>` +
      `<td class="num">${i + 1}</td>` +
      `<td><input type="color" class="hex" value="${t.hex}"></td>` +
      `<td><input type="text" class="name" maxlength="60"></td>` +
      `<td><input type="number" class="size" min="0" step="any" value="${L(t.size, state.units === 'in' ? 4 : 2)}"></td>` +
      `<td><input type="number" class="count" min="0" step="1" placeholder="∞" value="${t.count ?? ''}"></td>` +
      '<td><button class="pick" title="sample this color from a photo">◎</button>' +
      `<button class="del" title="remove this type">✕</button></td>`;
    tr.querySelector('.name').value = t.name;
    const on = (sel, ev, fn) => tr.querySelector(sel).addEventListener(ev, fn);
    on('.use', 'change', (e) => { t.use = e.target.checked; tr.className = t.use ? '' : 'off'; changed(); });
    on('.hex', 'input', (e) => { t.hex = e.target.value; changed(); });
    on('.name', 'input', (e) => { t.name = e.target.value; changed(); });
    on('.size', 'input', (e) => { const v = parseFloat(e.target.value); if (v > 0) { t.size = toMm(v, state.units); changed(); } });
    on('.count', 'input', (e) => {
      const v = e.target.value.trim();
      t.count = v === '' ? null : Math.max(0, Math.floor(Number(v)) || 0);
      $('stockRow').hidden = !hasLimits(set.types);
      changed();
    });
    on('.pick', 'click', () => openPhoto(i));
    on('.del', 'click', () => {
      if (set.types.length <= 1) return;
      set.types.splice(i, 1);
      renderTypes();
      changed();
    });
    host.appendChild(tr);
  });
  $('stockRow').hidden = !hasLimits(set.types);
}

export function addType(hex = '#808080', name = '') {
  const set = state.tileSet;
  const last = set.types[set.types.length - 1];
  set.types.push({ name: name || `Tile ${set.types.length + 1}`, hex, size: last ? last.size : 20, count: null, use: true });
  renderTypes();
  changed();
}

export function bindTileSet() {
  $('shape').addEventListener('change', () => { state.tileSet.shape = $('shape').value; renderTypes(); buildParamUI(); changed(); });
  $('addType').addEventListener('click', () => addType());
  $('saveSet').addEventListener('click', () => downloadFile(tileSetJSON(state.tileSet), `tiles-${state.tileSet.shape}.json`, 'application/json'));
  $('loadSet').addEventListener('click', () => $('setFile').click());
  $('setFile').addEventListener('change', async () => {
    const f = $('setFile').files[0];
    $('setFile').value = '';
    if (!f) return;
    try {
      const { set, problems } = parseTileSet(await f.text());
      state.tileSet = set;
      renderTypes();
      buildParamUI();
      changed();
      setStatus(problems.length ? `loaded, with problems: ${problems.join('; ')}` : `loaded ${set.types.length} tile types`, problems.length ? 'warn' : '');
    } catch (err) {
      setStatus(`could not load the tile set: ${err.message}`, 'bad');
    }
  });
  $('stock').addEventListener('change', changed);
  $('overage').addEventListener('input', changed);
}
