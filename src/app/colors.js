// Tile colors from elsewhere: sampled from a photo of the real tiles, or a
// palette extracted from the image (with a grout to suit it).

import { LINEAR_LUT, hexToLinear, linearToHex } from '../core/color.js';
import { cellArea, tileArea } from '../core/lattice.js';
import { extractPalette, paletteClusters, suggestGrout } from '../core/palette.js';
import { applyTone, toMm } from '../core/units.js';
import { changed } from './compute.js';
import { loadFile } from './image.js';
import { $, L, escapeHtml, num, setStatus, state } from './state.js';
import { addType, renderTypes } from './tiles.js';

// ------------------------------------------------------- sample from a photo
const photo = { data: null, w: 0, h: 0, target: -1, picked: null };

export function openPhoto(target = -1) {
  photo.target = target;
  renderPhotoTargets();
  $('photoDlg').showModal();
  if (!photo.data) $('photoFile').click();
}

function renderPhotoTargets() {
  const sel = $('photoTarget');
  sel.innerHTML = state.tileSet.types.map((t, i) => `<option value="${i}">#${i + 1} ${escapeHtml(t.name)}</option>`).join('');
  if (photo.target >= 0) sel.value = String(photo.target);
}

export function bindPhoto() {
  $('samplePhoto').addEventListener('click', () => openPhoto());
  $('photoLoad').addEventListener('click', () => $('photoFile').click());
  $('photoFile').addEventListener('change', async () => {
    const f = $('photoFile').files[0];
    $('photoFile').value = '';
    if (!f) return;
    let img;
    try {
      img = await loadFile(f, 2000);
    } catch (err) {
      $('photoHex').textContent = `${err.message} (${f.name})`;
      return;
    }
    $('photoHex').textContent = 'click a tile';
    const c = $('photoCanvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    photo.data = img.data; photo.w = img.width; photo.h = img.height;
  });
  const showR = () => { $('photoRadiusVal').textContent = $('photoRadius').value; };
  $('photoRadius').addEventListener('input', showR);
  showR();
  $('photoCanvas').addEventListener('click', (e) => {
    if (!photo.data) return;
    const c = $('photoCanvas'), r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width, y = ((e.clientY - r.top) / r.height) * c.height;
    const R = parseInt($('photoRadius').value, 10);
    const sum = [0, 0, 0];
    let n = 0;
    for (let yy = Math.max(0, Math.round(y - R)); yy <= Math.min(photo.h - 1, Math.round(y + R)); yy++) {
      for (let xx = Math.max(0, Math.round(x - R)); xx <= Math.min(photo.w - 1, Math.round(x + R)); xx++) {
        if ((xx - x) ** 2 + (yy - y) ** 2 > R * R) continue;
        const q = 4 * (yy * photo.w + xx);
        for (let k = 0; k < 3; k++) sum[k] += LINEAR_LUT[photo.data[q + k]];
        n++;
      }
    }
    if (!n) return;
    photo.picked = linearToHex(sum.map((v) => v / n));
    $('photoSwatch').style.background = photo.picked;
    $('photoHex').textContent = photo.picked;
    $('photoApply').disabled = false;
    $('photoAdd').disabled = false;
  });
  $('photoApply').addEventListener('click', () => {
    const i = parseInt($('photoTarget').value, 10);
    const t = state.tileSet.types[i];
    if (!t || !photo.picked) return;
    t.hex = photo.picked;
    renderTypes();
    changed();
  });
  $('photoAdd').addEventListener('click', () => {
    if (!photo.picked) return;
    addType(photo.picked, `Sampled ${photo.picked}`);
    photo.target = state.tileSet.types.length - 1;
    renderPhotoTargets();
  });
  $('photoClose').addEventListener('click', () => $('photoDlg').close());
}

// ---------------------------------------------------------- palette from image
/** The share of a cell the grout takes, for the set's shape at size s (mm). */
const groutShare = (shape, s) => Math.max(0, 1 - tileArea(shape, s) / cellArea(shape, s, state.len.grout));

/** The palette, and the suggested grout when asked for (null otherwise); the palette allows for that grout. */
function paletteFromImage() {
  if (!state.rgba) return { pal: [], sug: null };
  const n = Math.max(2, Math.min(40, parseInt($('palN').value, 10) || 12));
  const size = toMm(parseFloat($('palSize').value) || 20, state.units);
  const toned = applyTone(state.rgba, num('gamma'), num('brightness'), num('saturation'));
  const allow = $('palGrout').checked, groutFrac = groutShare(state.tileSet.shape, size);
  const clusters = paletteClusters(toned, n);
  const sug = $('palSuggest').checked
    ? suggestGrout(toned, n, { groutFrac, allow, neutral: $('palNeutral').checked, current: hexToLinear($('groutColor').value), clusters })
    : null;
  const grout = sug ? sug.rgb : hexToLinear($('groutColor').value);
  return { pal: extractPalette(toned, n, allow ? { grout, groutFrac, clusters } : { clusters }), sug };
}

function renderPalette() {
  const { pal, sug } = paletteFromImage();
  $('palGroutRow').hidden = !sug;
  if (sug) {
    const cur = $('groutColor').value;
    $('palGroutSw').style.background = sug.hex;
    $('palGroutText').textContent = `grout ${sug.hex}: these tiles over it miss the image by ΔE ${sug.miss.toFixed(1)} on average ` +
      `(${sug.current.miss.toFixed(1)} over your ${cur}); grid contrast ${sug.contrast.toFixed(0)} (${sug.current.contrast.toFixed(0)})`;
  }
  $('palSwatches').innerHTML = pal.map((q) =>
    `<div class="palswatch" title="tile ${q.hex}; with its grout it looks like ${q.seen}${q.clipped ? ` (out of reach: the nearest tile still misses by ΔE ${q.miss.toFixed(1)} with this grout)` : ''}">` +
    `<span class="chip" style="background:${q.hex}"></span><span class="seen" style="background:${q.seen}"></span>` +
    `<span>${(100 * q.share).toFixed(1)}%${q.clipped ? ' ⚠' : ''}</span></div>`).join('');
  const clipped = pal.filter((q) => q.clipped).length;
  $('palNote').textContent = `${pal.length} colors, largest share first: each tile, and beside it the image color it stands for.` +
    (clipped ? ` ${clipped} marked ⚠ cannot be reached with this grout: even the nearest tile misses by more than 2 ΔE (a darker or lighter grout, or narrower joints, would help).` : '');
  return { pal, sug };
}

export function bindPalette() {
  $('fromImage').addEventListener('click', () => {
    if (!state.rgba) return;
    const first = state.tileSet.types[0];
    $('palSize').value = L(first ? first.size : 20, state.units === 'in' ? 4 : 2);
    $('palGrout').checked = $('groutAware').checked;
    renderPalette();
    $('paletteDlg').showModal();
  });
  let timer = null;
  for (const id of ['palN', 'palSize', 'palGrout', 'palSuggest', 'palNeutral']) {
    $(id).addEventListener($(id).type === 'checkbox' ? 'change' : 'input', () => { clearTimeout(timer); timer = setTimeout(renderPalette, 150); });
  }
  $('palApply').addEventListener('click', () => {
    clearTimeout(timer);
    const { pal, sug } = renderPalette();
    if (!pal.length) return;
    if (sug) {
      $('groutColor').value = sug.hex;
      $('groutHex').textContent = sug.hex;
    }
    const size = toMm(parseFloat($('palSize').value) || 20, state.units);
    const types = pal.map((q, i) => ({ name: `Image ${i + 1} (${Math.round(100 * q.share)}%)`, hex: q.hex, size, count: null, use: true }));
    if ($('palMode').value === 'add') state.tileSet.types.push(...types);
    else state.tileSet.types = types;
    $('paletteDlg').close();
    renderTypes();
    changed();
    setStatus(`${types.length} tile colors from the image${sug ? `, grout ${sug.hex}` : ''}`);
  });
  $('palClose').addEventListener('click', () => $('paletteDlg').close());
}
