import { section, check, num, makeRGBA, flatRGBA, plain, tileSet, tileGaps } from './runner.js';
import { runPipeline } from '../src/pipeline.js';
import { defaultsFor, byId } from '../src/methods/index.js';
import { createMask, paintStroke, inMask } from '../src/core/regions.js';
import { pieceGeometry } from '../src/core/units.js';
import { bbox, area } from '../src/core/geom.js';

const P = 12;
const disc = makeRGBA(400, 300, (x, y) => (Math.hypot((x + 0.5) / 2 - 100, (y + 0.5) / 2 - 75) < 40 ? [40, 40, 40] : [235, 235, 235]));
const geo = pieceGeometry(disc, { widthMm: 200 });
const R = geo.imageRect;
const discMask = () => paintStroke(createMask(400, 300), R, [100, 75], 45, 1);   // a 45 mm disc round the 40 mm one
const isAxis = (t) => t.kind === 'poly' && Math.abs(area(t.pts) - (() => { const b = bbox(t.pts); return (b.x1 - b.x0) * (b.y1 - b.y0); })()) < 1e-6;

export function run() {
  section('regions.composite', 'A subject region with its own priority and layout method. Predictions: with scarce stock the subject gets it; priority 1 with one method changes nothing; with Andamento in the subject and a Regular lattice outside, each method lays only its own side, no gap is below the least gap anywhere, the boundary gaps are filled, and no cut tile loses a half.');

  const BWR = ['#262626', '#eeeeee', '#c03020'];
  const set = (extra = {}) => ({ ...plain, tiles: tileSet(BWR, 10), groutAware: false, ...extra });
  const lat = { ...defaultsFor(byId('lattice')), dither: 0 };

  // priority with scarce stock: an all-red image, red enough for half the cells, the subject on the left half
  const red = flatRGBA(400, 300, [0xc0, 0x30, 0x20]);
  const half = paintStroke(createMask(400, 300), R, [0, 75, 100, 75], 0.1, 0);
  for (let j = 0; j < half.h; j++) for (let i = 0; i < half.w / 2; i++) half.data[j * half.w + i] = 1;
  const base = runPipeline(red, set(), 'lattice', lat);
  const N = base.tiles.length, stock = Math.round(N / 2);
  const limited = { tiles: tileSet(BWR, 10, [null, null, stock]) };
  const pr = runPipeline(red, set({ ...limited, regions: { on: true, mask: half, priority: 3 } }), 'lattice', lat);
  const inS = (t) => inMask(half, R, t.cx, t.cy);
  const subjCells = pr.tiles.filter(inS).length;
  const redIn = pr.tiles.filter((t) => inS(t) && t.t === 2).length, redOut = pr.tiles.filter((t) => !inS(t) && t.t === 2).length;
  check('scarce stock (red for half the cells): with priority ×3 the subject gets it', redIn >= Math.min(subjCells, stock) - 1 && redIn + redOut <= stock,
    `${redIn} of ${subjCells} subject cells red, ${redOut} outside; stock ${stock}`);
  const same = runPipeline(disc, set({ regions: { on: true, mask: discMask(), priority: 1 } }), 'lattice', lat);
  const none = runPipeline(disc, set(), 'lattice', lat);
  check('priority ×1 with one method: the same plan as no region', JSON.stringify(same.tiles) === JSON.stringify(none.tiles));

  // composite: Andamento in the subject, Regular lattice outside
  const mask = discMask();
  const reg = { on: true, mask, priority: 2, subjectMethod: 'andamento', subjectParams: { ...defaultsFor(byId('andamento')) } };
  const c = runPipeline(disc, set({ regions: reg }), 'lattice', lat);
  const dist = (t) => Math.hypot(t.cx - 100, t.cy - 75);
  const deepIn = c.tiles.filter((t) => dist(t) < 45 - P), farOut = c.tiles.filter((t) => dist(t) > 45 + P);
  const turnedIn = deepIn.filter((t) => !isAxis(t)).length;
  check('inside the subject, the tiles are Andamento\'s (turned to the courses)', deepIn.length > 10 && turnedIn >= 0.8 * deepIn.length, `${turnedIn} of ${deepIn.length} turned`);
  check('outside, they are the lattice\'s (axis-aligned)', farOut.length > 50 && farOut.every(isAxis), `${farOut.length} tiles`);
  const gp = tileGaps(c.tiles, 3 * P);
  check('no gap below the least gap anywhere, the boundary included', gp.min >= 1.5 - 1e-6, `least ${num(gp.min, 3)} mm`);
  // the boundary: background tiles reach right up to the subject's (none far off with a hole between)
  const subjT = c.tiles.filter((t) => !isAxis(t));
  const ringOut = farOut.length ? c.tiles.filter((t) => isAxis(t) && Math.abs(dist(t) - 45) < P) : [];
  check('background tiles straddling the boundary stay where they clear the subject tiles',ringOut.length > 10 && subjT.length > 10, `${ringOut.length} lattice tiles within a pitch of the boundary`);
  check('the note says how the two met', /gave way at the boundary/.test(c.notes.join(' ')) && /subject \(\d+% of the tiles\): Andamento/.test(c.notes.join(' ')), c.notes[0]);
  // whole tiles do not fit what is left at the boundary; halves do
  const ch = runPipeline(disc, set({ regions: { ...reg, subjectParams: { ...reg.subjectParams, halves: true } } }), 'lattice', lat);
  const added = (n) => +(/(\d+) added in its gaps/.exec(n.join(' ')) || [0, 0])[1];
  check('with halves on, the boundary gaps take half tiles, still clear of the least gap', added(ch.notes) > added(c.notes) && tileGaps(ch.tiles, 3 * P).min >= 1.5 - 1e-6,
    `${added(c.notes)} added without halves, ${added(ch.notes)} with`);
  const c2 = runPipeline(disc, set({ regions: reg }), 'lattice', lat);
  check('deterministic', JSON.stringify(c2.tiles) === JSON.stringify(c.tiles));
  check('every tile in a section, and the BOM counts every one', c.sections.reduce((u, sec) => u + sec.tiles.length, 0) === c.tiles.length && c.bom.pieces === c.tiles.length);

  // with cut tiles in the background (a dark diagonal band out there to cut along): no orphan halves
  const banded = makeRGBA(400, 300, (x, y) => (Math.hypot((x + 0.5) / 2 - 100, (y + 0.5) / 2 - 75) < 40 || Math.abs((x + 0.5) / 2 - (y + 0.5) / 2 - 120) < 8 ? [40, 40, 40] : [235, 235, 235]));
  const cc = runPipeline(banded, set({ regions: reg }), 'lattice', { ...lat, cuts: true, cutCost: 0 });
  const groups = new Map();
  for (const t of cc.tiles) if (t.parent !== undefined) groups.set(t.parent, (groups.get(t.parent) || 0) + 1);
  check('with cut tiles in the background, every cut tile keeps both halves', [...groups.values()].every((n) => n === 2) && groups.size > 0, `${groups.size} cut tiles`);
  check('and still no gap below the least gap', tileGaps(cc.tiles, 3 * P).min >= 1.5 - 1e-6);
}
