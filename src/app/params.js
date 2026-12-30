// The controls for a layout method's params: the Layout's, and the subject
// region's own layout.

import { sizesInUse } from '../core/tiles.js';
import { METHODS, byId, paramVisible } from '../methods/index.js';
import { changed } from './compute.js';
import { $, state } from './state.js';

export function buildMethodSelect() {
  const sel = $('method');
  sel.innerHTML = METHODS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
  sel.value = state.methodId;
  sel.addEventListener('change', () => {
    state.methodId = sel.value;
    buildParamUI();
    changed();
  });
}

export function buildParamUI() {
  const m = byId(state.methodId);
  $('methodBlurb').textContent = m.blurb;
  const env = { shape: state.tileSet.shape, nSizes: sizesInUse(state.tileSet.types).length };
  renderParams($('methodParams'), m.params, state.params[m.id], env, buildParamUI, 'param');
  buildRegionParamUI();   // "same as the Layout" names the Layout method
}

/** Controls for a method's params, as in HalftoneCuttable: range, select or checkbox; `rebuild` redraws them when one gates others. */
function renderParams(host, defs, values, env, rebuild, prefix) {
  host.innerHTML = '';
  for (const p of defs) {
    if (!paramVisible(p, values, env)) continue;
    const id = `${prefix}-${p.key}`;
    let el;
    if (p.type === 'checkbox') {
      el = document.createElement('label');
      el.className = 'check';
      el.innerHTML = `<input type="checkbox" id="${id}"> ${p.label}`;
      const input = el.querySelector('input');
      input.checked = !!values[p.key];
      input.addEventListener('change', () => { values[p.key] = input.checked; rebuild(); changed(); });
    } else if (p.type === 'select') {
      el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = `<label for="${id}">${p.label}</label><select id="${id}">` +
        p.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('') + '</select>';
      const input = el.querySelector('select');
      input.value = values[p.key];
      input.addEventListener('change', () => { values[p.key] = input.value; rebuild(); changed(); });
    } else {
      el = document.createElement('div');
      el.className = 'row';
      el.innerHTML = `<label for="${id}">${p.label}</label>` +
        `<input type="range" id="${id}" min="${p.min}" max="${p.max}" step="${p.step}"><span class="val"></span>`;
      const input = el.querySelector('input'), val = el.querySelector('.val');
      const dp = p.dp ?? (p.step >= 1 ? 0 : 2);
      const show = () => { val.textContent = Number(input.value).toFixed(dp) + (p.unit ? ` ${p.unit}` : ''); };
      input.value = values[p.key];
      show();
      input.addEventListener('input', () => { values[p.key] = parseFloat(input.value); show(); changed(); });
    }
    if (p.hint) el.title = p.hint;
    host.appendChild(el);
  }
}

/** The subject layout's select ("same as the Layout" first) and its settings. */
export function buildRegionParamUI() {
  const r = state.regions, sel = $('regMethod');
  const same = byId(state.methodId);
  sel.innerHTML = `<option value="">Same as the Layout (${same.label})</option>` +
    METHODS.filter((m) => m.id !== state.methodId).map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
  const own = r.subjectMethod && r.subjectMethod !== state.methodId ? r.subjectMethod : '';
  sel.value = own;
  if (!own) { $('regMethodBlurb').textContent = 'The subject is laid like the rest; only its colors come first.'; $('regParams').innerHTML = ''; return; }
  const m = byId(own);
  $('regMethodBlurb').textContent = `${m.blurb} The background keeps the Layout's method; where the two meet, the subject's tiles win.`;
  const env = { shape: state.tileSet.shape, nSizes: sizesInUse(state.tileSet.types).length };
  renderParams($('regParams'), m.params, r.params[m.id], env, buildRegionParamUI, 'rparam');
}
