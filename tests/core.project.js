import { section, check } from './runner.js';
import { projectJSON, parseProject, PROJECT_VERSION } from '../src/core/project.js';
import { defaultTileSet } from '../src/core/tiles.js';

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
