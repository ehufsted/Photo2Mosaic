import { section, check } from './runner.js';
import { parseTileSet, tileSetJSON, defaultTileSet, sizesInUse, hasLimits, sizeIndex } from '../src/core/tiles.js';

export function run() {
  section('core.tiles', 'A tile set loaded from a file is untrusted: bad entries are dropped with a reason, never thrown on. Save and load round-trip.');

  const d = defaultTileSet();
  const back = parseTileSet(tileSetJSON(d));
  check('the default set round-trips through JSON', JSON.stringify(back.set) === JSON.stringify(d) && !back.problems.length, `${d.types.length} types`);

  const messy = {
    shape: 'blob',
    types: [
      { name: 'ok', hex: 'ABC', size: 20, count: '12' },
      { name: 'no color', hex: 'nope', size: 20 },
      { name: 'no size', hex: '#123456', size: -1 },
      { name: 'unlimited', hex: '#ffffff', size: '10', count: '' },
      { name: 'off', hex: '#000000', size: 10, count: -5, use: false },
    ],
  };
  const r = parseTileSet(messy);
  check('bad entries are dropped, good ones kept', r.set.types.length === 3 && r.problems.length === 3, r.problems.join('; '));
  check('an unknown shape falls back to square', r.set.shape === 'square');
  check('counts: "12" -> 12, "" -> unlimited, negative -> unlimited',
    r.set.types[0].count === 12 && r.set.types[1].count === null && r.set.types[2].count === null);
  check('short hex is expanded', r.set.types[0].hex === '#aabbcc');
  let threw = '';
  try { parseTileSet('{"types": []}'); } catch (e) { threw = e.message; }
  check('a set with nothing usable is refused', /no usable/.test(threw), threw);
  threw = '';
  try { parseTileSet('{oops'); } catch (e) { threw = e.message; }
  check('a file that is not JSON is refused', /not JSON/.test(threw), threw);

  const sz = sizesInUse(r.set.types);
  check('sizes in use: ascending, unused types ignored', sz.join() === '10,20', sz.join());
  check('sizeIndex finds a size within 1 µm', sizeIndex(sz, 20.0004) === 1 && sizeIndex(sz, 15) === -1);
  check('limits apply when any type in use has a count', hasLimits(r.set.types) && !hasLimits(d.types));
}
