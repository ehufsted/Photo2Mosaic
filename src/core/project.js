// A project file: everything needed to make the same plan again.
//
//   { app: 'Photo2Mosaic', version, savedAt,
//     image: { kind: 'sample', name } | { kind: 'file', name, dataURL },
//     units, len: {widthMm, heightMm, grout, edge, sectionMm, thickness},
//     tone: {gamma, brightness, saturation},
//     grout: {color, aware}, stock, overage,
//     tileSet: {shape, types},
//     methodId, params: {<method id>: {...}} }
//
// THE PLAN IS NOT SAVED. It is deterministic (seeded where it is random at all),
// so the same image and settings rebuild it exactly; saving it would only make
// the file larger and let it disagree with its own settings. The IMAGE is the
// original file's bytes (a data URL), not re-encoded pixels, so a lossy
// re-encode cannot shift a single tile. A sample is saved by name.
//
// Loading is untrusted input, as a tile set is (core/tiles.js): every field is
// checked, anything unusable is replaced by its default with a reason, and only
// a file that is not a project at all, or is from a newer version, is refused.

import { parseTileSet } from './tiles.js';
import { normalizeHex } from './color.js';

export const PROJECT_VERSION = 1;
export const APP = 'Photo2Mosaic';

const LEN_KEYS = ['widthMm', 'heightMm', 'grout', 'edge', 'sectionMm', 'thickness'];

/** The project as JSON text. `p` is the shape above (savedAt is filled in). */
export function projectJSON(p) {
  return JSON.stringify({ app: APP, version: PROJECT_VERSION, savedAt: new Date().toISOString(), ...p }, null, 1);
}

/**
 * @param {string|object} json
 * @param {{methods: string[], defaults: object}} known
 *   methods: the method ids this app has; defaults: {units, len, tone, grout, stock, overage}
 * @returns {{project: object, problems: string[]}}
 */
export function parseProject(json, known) {
  let o = json;
  if (typeof o === 'string') {
    try { o = JSON.parse(o); } catch (e) { throw new Error(`not JSON: ${e.message}`); }
  }
  if (!o || typeof o !== 'object' || o.app !== APP) throw new Error('not a Photo2Mosaic project');
  if (!(o.version >= 1)) throw new Error('not a Photo2Mosaic project (no version)');
  if (o.version > PROJECT_VERSION) throw new Error(`made by a newer version of the app (project version ${o.version}, this app reads up to ${PROJECT_VERSION})`);
  const problems = [];
  const d = known.defaults;
  const num = (v, def, label, ok = (x) => x >= 0) => {
    const x = Number(v);
    if (v === undefined || v === null || !isFinite(x) || !ok(x)) { if (v !== undefined) problems.push(`${label}: unusable, using ${def}`); return def; }
    return x;
  };

  let image = null;
  const im = o.image || {};
  if (im.kind === 'sample' && typeof im.name === 'string') image = { kind: 'sample', name: im.name };
  else if (im.kind === 'file' && typeof im.dataURL === 'string' && /^data:image\//.test(im.dataURL)) image = { kind: 'file', name: String(im.name || 'image'), dataURL: im.dataURL };
  else problems.push('no usable image in the project');

  const len = {};
  for (const k of LEN_KEYS) len[k] = num((o.len || {})[k], d.len[k], k, k === 'widthMm' ? (x) => x > 0 : (x) => x >= 0);

  let tileSet;
  try {
    const r = parseTileSet(o.tileSet);
    tileSet = r.set;
    problems.push(...r.problems.map((p) => `tile set: ${p}`));
  } catch (e) {
    problems.push(`tile set: ${e.message}; the current tile set is kept`);
    tileSet = null;
  }

  const methodId = known.methods.includes(o.methodId) ? o.methodId : known.methods[0];
  if (o.methodId !== methodId) problems.push(`unknown layout method "${o.methodId}", using ${methodId}`);
  const params = {};
  for (const id of known.methods) {
    const p = (o.params || {})[id];
    if (p && typeof p === 'object' && !Array.isArray(p)) params[id] = { ...p };
  }

  const project = {
    image,
    units: o.units === 'in' ? 'in' : 'mm',
    len,
    tone: {
      gamma: num((o.tone || {}).gamma, d.tone.gamma, 'gamma', (x) => x > 0),
      brightness: num((o.tone || {}).brightness, d.tone.brightness, 'brightness', (x) => x > 0),
      saturation: num((o.tone || {}).saturation, d.tone.saturation, 'saturation'),
    },
    grout: {
      color: normalizeHex((o.grout || {}).color) || d.grout.color,
      aware: typeof (o.grout || {}).aware === 'boolean' ? o.grout.aware : d.grout.aware,
    },
    stock: o.stock === 'greedy' ? 'greedy' : 'optimal',
    overage: num(o.overage, d.overage, 'overage'),
    tileSet, methodId, params,
  };
  if (o.grout && o.grout.color !== undefined && !normalizeHex(o.grout.color)) problems.push('grout color: unusable, using the default');
  return { project, problems };
}
