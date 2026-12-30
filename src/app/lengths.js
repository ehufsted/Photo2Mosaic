// The length fields and the mm / inch toggle.
//
// LENGTHS ARE HELD IN mm. Every length field (class "len", and the tile sizes)
// shows its value in the chosen units, and `state.len` / the tile set keep the
// millimeters; switching units only rewrites what the fields display.

import { fmtLen } from '../core/printout.js';
import { pieceGeometry, toMm } from '../core/units.js';
import { readSettings, scheduleRun } from './compute.js';
import { renderBom, updateStats } from './panel.js';
import { showRegions } from './regions.js';
import { $, L, LEN_IDS, save, state, unitLabel } from './state.js';
import { renderTypes } from './tiles.js';

export function showLengths() {
  for (const id of LEN_IDS) $(id).value = L(state.len[id], state.units === 'in' ? 4 : 2);
  for (const el of document.querySelectorAll('.u')) el.textContent = unitLabel();
  for (const b of document.querySelectorAll('#unitSeg button')) b.setAttribute('aria-pressed', String(b.dataset.units === state.units));
}

export function bindLengths() {
  for (const id of LEN_IDS) {
    $(id).addEventListener('input', () => {
      const v = parseFloat($(id).value);
      if (isFinite(v)) { state.len[id] = toMm(v, state.units); scheduleRun(); }
    });
  }
  for (const b of document.querySelectorAll('#unitSeg button')) {
    b.addEventListener('click', () => {
      state.units = b.dataset.units;
      showLengths();
      renderTypes();
      showRegions();
      updatePieceNote(readSettings());
      updateStats();
      renderBom();
      save();
    });
  }
}

export function updatePieceNote(s) {
  if (!state.rgba) return;
  const geo = pieceGeometry(state.rgba, s);
  const other = state.units === 'in' ? 'mm' : 'in';
  $('pieceNote').innerHTML = `piece <b>${L(geo.W)} × ${L(geo.H)} ${unitLabel()}</b> ` +
    `(${fmtLen(geo.W, other)} × ${fmtLen(geo.H, other)} ${other})` +
    (s.heightMm > 0 ? ' · image cropped to cover' : '');
}
