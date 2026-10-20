import { section, check } from './runner.js';
import { projectJSON, parseProject, PROJECT_VERSION } from '../src/core/project.js';
import { defaultTileSet } from '../src/core/tiles.js';
import { createMask, paintStroke, encodeMask } from '../src/core/regions.js';

const known = {
  methods: ['lattice', 'mixed', 'andamento', 'flowLines'],
  defaults: {
    units: 'mm', len: { widthMm: 600, heightMm: 0, grout: 3, edge: 3, sectionMm: 300, thickness: 4 },
    tone: { gamma: 1, brightness: 1, saturation: 1 }, grout: { color: '#b9b4aa', aware: true }, stock: 'optimal', overage: 10,
  },
};
const sample = {
  image: { kind: 'file', name: 'cat.png', dataURL: 'data:image/png;base64,iVBORw0KGgo=' },
  units: 'in', len: { widthMm: 457.2, heightMm: 0, grout: 3.175, edge: 3, sectionMm: 304.8, thickness: 5 },
  tone: { gamma: 1.2, brightness: 0.9, saturation: 1.1 }, grout: { color: '#2a2724', aware: false }, stock: 'greedy', overage: 15,
  tileSet: defaultTileSet('hexagon', 25), methodId: 'flowLines',
  params: { flowLines: { courses: 'compact', guideSpacing: 8 }, lattice: { dither: 0.2 } },
};

export function run() {
  section('core.project', 'A project file holds the image (original bytes) and every setting; the plan is rebuilt, not stored. Loading is untrusted: bad fields fall back with a reason; only non-projects and newer versions are refused.');

  const { project, problems } = parseProject(projectJSON(sample), known);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('round trip: every setting comes back as saved, with no problems', !problems.length && same(project.image, sample.image) && project.units === 'in' &&
    same(project.len, sample.len) && same(project.tone, sample.tone) && same(project.grout, sample.grout) && project.stock === 'greedy' && project.overage === 15 &&
    same(project.tileSet, sample.tileSet) && project.methodId === 'flowLines' && same(project.params.flowLines, sample.params.flowLines), problems.join('; '));
  check('a sample image is saved by name', parseProject(projectJSON({ ...sample, image: { kind: 'sample', name: 'rhino' } }), known).project.image.name === 'rhino');

  // the subject region: optional, the mask exact
  const m = paintStroke(createMask(400, 300), { x: 0, y: 0, w: 200, h: 150 }, [60, 50, 120, 90], 15, 1);
  const withReg = { ...sample, regions: { on: true, priority: 4, subjectMethod: 'andamento', subjectParams: { andamento: { guide: 'regions' } }, mask: encodeMask(m) } };
  const r = parseProject(projectJSON(withReg), known);
  check('the subject region round-trips: mask exact, priority, its own method and settings', !r.problems.length && r.project.regions.on && r.project.regions.priority === 4 &&
    r.project.regions.subjectMethod === 'andamento' && r.project.regions.subjectParams.andamento.guide === 'regions' &&
    r.project.regions.mask.w === m.w && r.project.regions.mask.data.every((v, i) => v === m.data[i]), r.problems.join('; '));
  check('a project without regions (saved before them) opens with none, and no problem', !project.regions.on && project.regions.mask === null && !problems.length);
  const badReg = parseProject(projectJSON({ ...sample, regions: { on: true, priority: 9, subjectMethod: 'voronoi', mask: '3,3;1,2,99' } }), known);
  check('a bad region falls back, each with a reason', badReg.project.regions.mask === null && badReg.project.regions.priority === 2 &&
    badReg.project.regions.subjectMethod === '' && badReg.problems.length === 3, badReg.problems.join('; '));

  const bad = parseProject(JSON.stringify({
    app: 'Photo2Mosaic', version: 1, image: { kind: 'file', dataURL: 'javascript:alert(1)' },
    len: { widthMm: -5, grout: 'x' }, tone: { gamma: 0 }, grout: { color: 'nope' }, methodId: 'voronoi', tileSet: { types: [] }, params: { lattice: [1, 2] },
  }), known);
  const p = bad.project;
  check('bad fields fall back to defaults, each with a reason', p.len.widthMm === 600 && p.len.grout === 3 && p.tone.gamma === 1 && p.grout.color === '#b9b4aa' &&
    p.methodId === 'lattice' && p.tileSet === null && p.image === null && !('lattice' in p.params) && bad.problems.length >= 6, bad.problems.join('; '));
  check('only an image data URL is accepted (no scripts)', p.image === null);

  let threw = '';
  try { parseProject(JSON.stringify({ app: 'Photo2Mosaic', version: PROJECT_VERSION + 1 }), known); } catch (e) { threw = e.message; }
  check('a project from a newer version is refused, saying so', /newer version/.test(threw), threw);
  threw = '';
  try { parseProject('{"types": []}', known); } catch (e) { threw = e.message; }
  check('a file that is not a project (a tile set, say) is refused', /not a Photo2Mosaic project/.test(threw), threw);
  threw = '';
  try { parseProject('{oops', known); } catch (e) { threw = e.message; }
  check('a file that is not JSON is refused', /not JSON/.test(threw), threw);
}
