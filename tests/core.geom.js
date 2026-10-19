import { section, check, num } from './runner.js';
import { area, inset, inside, spanAt, polyDistance, overlaps, regular, rect, centroid, orient } from '../src/core/geom.js';

export function run() {
  section('core.geom', 'Convex polygons, positive shoelace area in screen coordinates. Insetting by d moves every edge in by exactly d; the gap between two convex polygons is exact.');

  const R = rect(0, 0, 10, 4);
  check('a rectangle has positive area 40', Math.abs(area(R) - 40) < 1e-12, num(area(R)));
  const Ri = inset(R, 1);
  check('inset by 1 is the 8 × 2 rectangle inside it', Math.abs(area(Ri) - 16) < 1e-9 &&
    Ri.every((v, i) => Math.abs(v - [1, 1, 9, 1, 9, 3, 1, 3][i]) < 1e-9), Ri.map((v) => num(v, 2)).join(' '));
  const Rg = inset(R, -1);
  check('a negative inset grows it (12 × 6)', Math.abs(area(Rg) - 72) < 1e-9, num(area(Rg)));

  // regular hexagon: flat-to-flat f has area (√3/2) f²; inset by d -> flat-to-flat f - 2d
  const f = 10, H = regular(0, 0, f / Math.sqrt(3), 6, -Math.PI / 2);
  check('regular hexagon of flat-to-flat 10 has area (√3/2)·100', Math.abs(area(H) - (Math.sqrt(3) / 2) * 100) < 1e-9, num(area(H)));
  const Hi = inset(H, 1);
  check('inset hexagon by 1 has flat-to-flat 8', Math.abs(area(Hi) - (Math.sqrt(3) / 2) * 64) < 1e-9, num(area(Hi)));
  const T = orient([0, 0, 10, 0, 5, -5 * Math.sqrt(3)]);
  const Ti = inset(T, 0.5);
  const side = 10 - Math.sqrt(3);   // inset by d shortens an equilateral side by 2√3·d
  check('inset equilateral triangle by 0.5 has side 10 − √3', Math.abs(area(Ti) - (Math.sqrt(3) / 4) * side * side) < 1e-9, num(area(Ti)));
  const [cx, cy] = centroid(T), [ix, iy] = centroid(Ti);
  check('and keeps its centroid (homothety about the incentre)', Math.hypot(cx - ix, cy - iy) < 1e-9);

  check('inside: centre in, far point out, edge counts', inside(R, 5, 2) && !inside(R, 11, 2) && inside(R, 10, 2));
  const sp = spanAt(H, 0);
  check('the hexagon\'s span through its centre is its flat-to-flat width', sp && Math.abs(sp[1] - sp[0] - 10) < 1e-9, sp && num(sp[1] - sp[0]));
  check('no span above it', spanAt(H, 100) === null);

  const A = rect(0, 0, 4, 4), B = rect(7, 0, 11, 4), C = rect(7, 7, 11, 11);
  check('side-by-side squares 3 apart: distance 3', Math.abs(polyDistance(A, B) - 3) < 1e-12, num(polyDistance(A, B)));
  check('diagonal squares: corner to corner 3√2', Math.abs(polyDistance(A, C) - 3 * Math.SQRT2) < 1e-12, num(polyDistance(A, C)));
  check('overlapping squares: 0, and overlaps() agrees', polyDistance(A, rect(3, 3, 6, 6)) === 0 && overlaps(A, rect(3, 3, 6, 6)));
  check('touching squares do not overlap (distance 0)', !overlaps(A, rect(4, 0, 8, 4)) && polyDistance(A, rect(4, 0, 8, 4)) === 0);
}
