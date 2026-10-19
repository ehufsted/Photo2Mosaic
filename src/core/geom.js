// Plane geometry for convex polygons, in mm.
//
// A polygon is a flat array [x0, y0, x1, y1, ...], counter-clockwise IN SCREEN
// COORDINATES (y down) -- i.e. its shoelace area is positive. Every cell and
// every polygonal tile in the app is convex, which keeps everything here exact
// and simple: insetting is moving each edge in and re-intersecting neighbours,
// and a point is inside when it is on the inner side of every edge.

/** Signed shoelace area; positive for the app's orientation. */
export function area(P) {
  let a = 0;
  const n = P.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += P[2 * i] * P[2 * j + 1] - P[2 * j] * P[2 * i + 1];
  }
  return a / 2;
}

export function centroid(P) {
  let a = 0, cx = 0, cy = 0;
  const n = P.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = P[2 * i], y0 = P[2 * i + 1], x1 = P[2 * j], y1 = P[2 * j + 1];
    const c = x0 * y1 - x1 * y0;
    a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function bbox(P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < P.length; i += 2) {
    if (P[i] < x0) x0 = P[i];
    if (P[i] > x1) x1 = P[i];
    if (P[i + 1] < y0) y0 = P[i + 1];
    if (P[i + 1] > y1) y1 = P[i + 1];
  }
  return { x0, y0, x1, y1 };
}

export const translate = (P, dx, dy) => P.map((v, i) => v + (i % 2 ? dy : dx));

/** Make a polygon positive (the app's orientation) whichever way it was built. */
export const orient = (P) => (area(P) >= 0 ? P : reverse(P));

function reverse(P) {
  const out = [];
  for (let i = P.length - 2; i >= 0; i -= 2) out.push(P[i], P[i + 1]);
  return out;
}

/**
 * A convex polygon with every edge moved inward by d (d < 0 grows it). Exact for
 * convex polygons whose inset keeps every edge: each vertex is where the two
 * moved edges beside it meet. This is what turns a CELL into its TILE: a tile is
 * its cell inset by grout/2, so two tiles whose cells share an edge are exactly
 * one grout width apart along it.
 */
export function inset(P, d) {
  const n = P.length / 2;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = P[2 * i], y0 = P[2 * i + 1];
    const ex = P[2 * j] - x0, ey = P[2 * j + 1] - y0;
    const L = Math.hypot(ex, ey);
    // inward normal of a positive (y-down CCW-on-screen) polygon: (-ey, ex)/L
    const nx = -ey / L, ny = ex / L;
    lines.push([x0 + nx * d, y0 + ny * d, ex, ey]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = lines[(i + n - 1) % n], b = lines[i];
    // a.p + s a.e = b.p + t b.e
    const den = a[2] * b[3] - a[3] * b[2];
    const s = ((b[0] - a[0]) * b[3] - (b[1] - a[1]) * b[2]) / den;
    out.push(a[0] + s * a[2], a[1] + s * a[3]);
  }
  return out;
}

/** Is (x, y) inside the convex polygon (boundary counts)? */
export function inside(P, x, y, eps = 1e-9) {
  const n = P.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ex = P[2 * j] - P[2 * i], ey = P[2 * j + 1] - P[2 * i + 1];
    const cross = ex * (y - P[2 * i + 1]) - ey * (x - P[2 * i]);
    if (cross < -eps * Math.hypot(ex, ey)) return false;
  }
  return true;
}

/**
 * The x-interval of a convex polygon along the horizontal line y, or null.
 * The sampler's scanline: a convex polygon meets a line in one interval.
 */
export function spanAt(P, y) {
  const n = P.length / 2;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = P[2 * i], y0 = P[2 * i + 1], x1 = P[2 * j], y1 = P[2 * j + 1];
    if ((y0 <= y && y < y1) || (y1 <= y && y < y0)) {
      const x = x0 + ((y - y0) / (y1 - y0)) * (x1 - x0);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Distance from a point to a segment. */
export function pointSeg(px, py, x0, y0, x1, y1) {
  const ex = x1 - x0, ey = y1 - y0;
  const L2 = ex * ex + ey * ey;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * ex + (py - y0) * ey) / L2)) : 0;
  return Math.hypot(px - (x0 + t * ex), py - (y0 + t * ey));
}

/** Do two convex polygons overlap (separating-axis test; touching counts as not)? */
export function overlaps(P, Q, eps = 1e-9) {
  for (const [A, B] of [[P, Q], [Q, P]]) {
    const n = A.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const nx = -(A[2 * j + 1] - A[2 * i + 1]), ny = A[2 * j] - A[2 * i];
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (let k = 0; k < A.length; k += 2) { const v = A[k] * nx + A[k + 1] * ny; aMin = Math.min(aMin, v); aMax = Math.max(aMax, v); }
      for (let k = 0; k < B.length; k += 2) { const v = B[k] * nx + B[k + 1] * ny; bMin = Math.min(bMin, v); bMax = Math.max(bMax, v); }
      const L = Math.hypot(nx, ny);
      if (aMax <= bMin + eps * L || bMax <= aMin + eps * L) return false;
    }
  }
  return true;
}

/**
 * The gap between two convex polygons: 0 if they overlap, else the least
 * vertex-to-edge distance either way (exact for disjoint convex polygons).
 */
export function polyDistance(P, Q) {
  if (overlaps(P, Q)) return 0;
  let d = Infinity;
  for (const [A, B] of [[P, Q], [Q, P]]) {
    const n = B.length / 2;
    for (let k = 0; k < A.length; k += 2) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        d = Math.min(d, pointSeg(A[k], A[k + 1], B[2 * i], B[2 * i + 1], B[2 * j], B[2 * j + 1]));
      }
    }
  }
  return d;
}

/** A regular polygon: n corners on radius R about (cx, cy), the first at angle a0 (radians, y down). */
export function regular(cx, cy, R, n, a0) {
  const P = [];
  for (let k = 0; k < n; k++) {
    const a = a0 + (2 * Math.PI * k) / n;
    P.push(cx + R * Math.cos(a), cy + R * Math.sin(a));
  }
  return orient(P);
}

export const rect = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
