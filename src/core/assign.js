// Which tile type goes in each cell.
//
// THE COST of putting type t in cell i is ΔE² (core/color.js, OKLab × 100)
// between the image's mean over the cell and what the cell will look like:
// with grout-aware matching, the tile mixed with the grout by area in linear
// light (color.mixLinear); without it, the tile alone. A type can only go in a
// cell of its own size.
//
// PRIORITY (a cell's `weight`, default 1: the subject region's weight there).
// Only choices that trade one cell against another are weighted: the optimal
// assignment's cost is weight × ΔE², so scarce stock goes where it matters, and
// the greedy one visits the heaviest cells first. Unlimited matching is per
// cell and so unchanged, and the ΔE reported is never weighted.
//
// THREE WAYS TO CHOOSE, all deterministic:
//
//   nearest   unlimited stock: each cell takes its cheapest type. With Dither
//             above 0 the cells are visited in the method's order (serpentine
//             rows) and each passes that share of its error, in OKLab, to the
//             neighbours not yet visited, weighted by their area: error
//             diffusion over the lattice's own neighbour graph. The error passed
//             on is measured from the dithered target clamped, per OKLab
//             channel, to the range the cell's possible looks span, so a color
//             no mix can reach (a black area over light grout) passes on no
//             error and cannot run away across the piece. The choice itself
//             reads the unclamped target, so Dither 0 is exactly nearest. (A
//             fixed clamp on the error was tried first: it capped black/white
//             dithering at 50/50 whatever the gray.)
//
//   optimal   counts set: the exact minimum total cost that uses no more of each
//             type than is on hand -- a transportation problem, solved by
//             successive shortest paths. Cells join one at a time; a cell whose
//             cheapest type still has room takes it (provably optimal: any other
//             augmenting path to a type with room would be a negative cycle in
//             an optimal assignment). Otherwise a shortest path over the TYPES
//             (Bellman-Ford; there are few) moves already-placed cells along a
//             chain to make room, where the edge a -> b costs the cheapest move
//             of one cell from a to b, kept in a lazy heap per pair. Each
//             augmentation along a shortest path keeps the assignment optimal, so
//             the last one is. No dithering: it would change the costs as it
//             went. When the stock is short, every type gets an OVERFLOW twin
//             of unlimited count and a huge extra cost, so the solution first
//             minimises the number of tiles beyond stock, then the error; the
//             overflow cells are flagged, and the BOM lists them as to buy.
//
//   greedy    counts set, dithered: as nearest, but a type that has run out is
//             no longer offered. A half tile (core/cuts.js) uses half a tile of
//             stock, exactly. (The optimal assignment counts each piece as one
//             tile against the stock: a flow with pieces of two sizes is no
//             longer a plain transportation problem. So with halves it never
//             exceeds the stock but may leave some unused.) Order-dependent (the last cells get what is
//             left) but it dithers, which suits a palette that cannot reach the
//             image directly.

import { rgbToOKLab, mixLinear } from './color.js';

const BIG = 1e7;        // the overflow surcharge: more than any real ΔE² sum can be
const ERR_CLAMP = 1;    // OKLab units per channel: a backstop only (the gamut clamp does the work)
const REACH = 0.05;     // OKLab L beyond the palette's range before a cell counts as out of reach

/**
 * @param {Array<{target:number[], groutFrac:number, sizeIdx:number, area:number}>} cells
 *   target: linear rgb mean over the cell
 * @param {Array<{rgb:number[], sizeIdx:number, count:number}>} types  count = Infinity if unlimited
 * @param {{grout:number[], groutAware:boolean, mode:'nearest'|'optimal'|'greedy',
 *          dither:number, order:number[], nbrs:number[][]}} opts
 * @returns {{type: Int32Array, over: Uint8Array, dE: Float32Array, lab: Float32Array, targetLab: Float32Array}}
 */
export function assign(cells, types, opts) {
  const N = cells.length, T = types.length;
  const grout = opts.grout || [0.5, 0.5, 0.5];
  // what each type looks like at each distinct grout fraction
  const gfKeys = new Map();
  const gfIdx = new Int32Array(N);
  const mixes = [];
  for (let i = 0; i < N; i++) {
    const gf = opts.groutAware ? cells[i].groutFrac : 0;
    const key = gf.toFixed(6);
    if (!gfKeys.has(key)) {
      gfKeys.set(key, mixes.length);
      mixes.push(types.map((t) => rgbToOKLab(...mixLinear(t.rgb, grout, gf))));
    }
    gfIdx[i] = gfKeys.get(key);
  }
  const targetLab = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) targetLab.set(rgbToOKLab(...cells[i].target), 3 * i);
  // allowed types per cell's size
  const bySize = new Map();
  types.forEach((t, k) => {
    if (!bySize.has(t.sizeIdx)) bySize.set(t.sizeIdx, []);
    bySize.get(t.sizeIdx).push(k);
  });
  const allowed = (i) => bySize.get(cells[i].sizeIdx) || [];
  const cost = (i, t, L = targetLab, o = 3 * i) => {
    const m = mixes[gfIdx[i]][t];
    const a = (m[0] - L[o]) * 100, b = (m[1] - L[o + 1]) * 100, c = (m[2] - L[o + 2]) * 100;
    return a * a + b * b + c * c;
  };

  const type = new Int32Array(N).fill(-1);
  const over = new Uint8Array(N);
  // limits apply only through types some cell can take: a count on a size the
  // layout never laid (a large size under Regular lattice) must not switch
  // every cell to the non-dithering optimal mode
  const laid = new Set();
  for (const c of cells) laid.add(c.sizeIdx);
  const limited = types.some((t) => isFinite(t.count) && laid.has(t.sizeIdx));
  const mode = !limited ? 'nearest' : opts.mode === 'greedy' ? 'greedy' : 'optimal';

  const look = (i, t) => mixes[gfIdx[i]][t];
  if (mode === 'optimal') optimal(N, T, types, allowed, cost, type, over, cells);
  else diffuse(cells, types, allowed, cost, look, type, over, targetLab, opts, mode === 'greedy');

  const dE = new Float32Array(N), lab = new Float32Array(3 * N);
  // cells whose image is darker (lighter) than the darkest (lightest) any type
  // can look there by more than REACH in OKLab L: what the grout costs, said plainly
  let tooDark = 0, tooLight = 0;
  for (let i = 0; i < N; i++) {
    if (type[i] < 0) { dE[i] = NaN; continue; }
    dE[i] = Math.sqrt(cost(i, type[i]));
    lab.set(mixes[gfIdx[i]][type[i]], 3 * i);
    let lo = Infinity, hi = -Infinity;
    for (const t of allowed(i)) { const Lm = look(i, t)[0]; lo = Math.min(lo, Lm); hi = Math.max(hi, Lm); }
    if (targetLab[3 * i] < lo - REACH) tooDark++;
    else if (targetLab[3 * i] > hi + REACH) tooLight++;
  }
  return { type, over, dE, lab, targetLab, mode, tooDark, tooLight };
}

function diffuse(cells, types, allowed, cost, look, type, over, targetLab, opts, stocked) {
  const N = cells.length;
  let order = opts.order || [...Array(N).keys()];
  // with stock, the heaviest cells first (stable: the given order within a weight)
  if (stocked && cells.some((c) => (c.weight ?? 1) !== 1)) {
    const rank = new Map(order.map((i, k) => [i, k]));
    order = [...order].sort((a, b) => (cells[b].weight ?? 1) - (cells[a].weight ?? 1) || rank.get(a) - rank.get(b));
  }
  const strength = Math.max(0, Math.min(1, opts.dither || 0));
  const nbrs = opts.nbrs || [];
  const err = new Float32Array(3 * N);
  const seen = new Uint8Array(N);
  const left = types.map((t) => t.count);
  const adj = new Float32Array(3);
  for (const i of order) {
    seen[i] = 1;
    for (let c = 0; c < 3; c++) adj[c] = targetLab[3 * i + c] + err[3 * i + c];
    let best = -1, bestC = Infinity, any = -1, anyC = Infinity;
    for (const t of allowed(i)) {
      const c = cost(i, t, adj, 0);
      if (c < anyC) { anyC = c; any = t; }
      if ((!stocked || left[t] >= (cells[i].units ?? 1) - 1e-9) && c < bestC) { bestC = c; best = t; }
    }
    if (best < 0) { best = any; over[i] = any >= 0 ? 1 : 0; }
    if (best < 0) continue;            // no type of this size at all
    type[i] = best;
    if (stocked && left[best] >= (cells[i].units ?? 1) - 1e-9) left[best] -= cells[i].units ?? 1;
    if (!strength) continue;
    const ns = (nbrs[i] || []).filter((j) => !seen[j]);
    if (!ns.length) continue;
    // the error passed on: from the dithered target clamped to the box the
    // cell's possible looks span (past the darkest tile there is nothing to
    // trade error against) to the chosen type's look, shared by area
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of allowed(i)) {
      const q = look(i, t);
      for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); }
    }
    for (let c = 0; c < 3; c++) adj[c] = Math.max(lo[c], Math.min(hi[c], adj[c]));
    const m = look(i, best);
    let wsum = 0;
    for (const j of ns) wsum += cells[j].area;
    for (const j of ns) {
      const w = (strength * cells[j].area) / wsum;
      for (let c = 0; c < 3; c++) {
        const e = err[3 * j + c] + w * (adj[c] - m[c]);
        err[3 * j + c] = Math.max(-ERR_CLAMP, Math.min(ERR_CLAMP, e));
      }
    }
  }
}

// ------------------------------------------------------------- the exact flow

/** A growable binary min-heap of (key, cell, version). */
class Heap {
  constructor() { this.k = []; this.c = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, cell, ver) {
    const { k, c, v } = this;
    let i = k.length;
    k.push(key); c.push(cell); v.push(ver);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; c[i] = c[p]; v[i] = v[p];
      i = p;
    }
    k[i] = key; c[i] = cell; v[i] = ver;
  }
  pop() {
    const { k, c, v } = this;
    const lk = k.pop(), lc = c.pop(), lv = v.pop();
    if (!k.length) return;
    let i = 0;
    const n = k.length;
    for (;;) {
      let m = 2 * i + 1;
      if (m >= n) break;
      if (m + 1 < n && k[m + 1] < k[m]) m++;
      if (k[m] >= lk) break;
      k[i] = k[m]; c[i] = c[m]; v[i] = v[m];
      i = m;
    }
    k[i] = lk; c[i] = lc; v[i] = lv;
  }
}

function optimal(N, T, types, allowed, cost, type, over, cells) {
  // nodes 0..T-1 are the types, T..2T-1 their overflow twins
  const M = 2 * T;
  const cap = new Float64Array(M);
  for (let t = 0; t < T; t++) { cap[t] = types[t].count; cap[T + t] = Infinity; }
  const load = new Float64Array(M);
  const real = (t) => (t < T ? t : t - T);
  const costN = (i, t) => (cells[i].weight ?? 1) * cost(i, real(t)) + (t >= T ? BIG : 0);
  const nodesFor = (i) => { const a = allowed(i); return a.concat(a.map((t) => t + T)); };
  const heaps = new Map();       // a * M + b -> Heap of cells in a, keyed by the cost of moving to b
  const ver = new Int32Array(N);
  const at = new Int32Array(N).fill(-1);

  const enter = (c, a) => {
    at[c] = a;
    ver[c]++;
    const ca = costN(c, a);
    for (const b of nodesFor(c)) {
      if (b === a) continue;
      const key = a * M + b;
      let h = heaps.get(key);
      if (!h) { h = new Heap(); heaps.set(key, h); }
      h.push(costN(c, b) - ca, c, ver[c]);
    }
  };
  /** The cheapest valid move a -> b: [cost, cell] or null. Drops stale entries. */
  const top = (a, b) => {
    const h = heaps.get(a * M + b);
    if (!h) return null;
    while (h.size) {
      const c = h.c[0];
      if (h.v[0] === ver[c] && at[c] === a) return [h.k[0], c];
      h.pop();
    }
    return null;
  };

  const dist = new Float64Array(M), pred = new Int32Array(M), predCell = new Int32Array(M);
  const inQ = new Uint8Array(M);
  for (let i = 0; i < N; i++) {
    const nodes = nodesFor(i);
    if (!nodes.length) continue;
    // the shortcut: the cheapest real type has room
    let best = -1, bc = Infinity;
    for (const t of nodes) { const c = costN(i, t); if (c < bc) { bc = c; best = t; } }
    if (load[best] < cap[best]) { load[best]++; enter(i, best); continue; }

    dist.fill(Infinity); pred.fill(-1); predCell.fill(-1);
    const queue = [];
    for (const t of nodes) { dist[t] = costN(i, t); queue.push(t); inQ[t] = 1; }
    let relaxations = 0;
    while (queue.length) {
      const a = queue.shift();
      inQ[a] = 0;
      if (load[a] === 0) continue;   // nothing to move out of a
      for (let b = 0; b < M; b++) {
        if (b === a) continue;
        const e = top(a, b);
        if (!e) continue;
        const d = dist[a] + e[0];
        if (d < dist[b] - 1e-9) {
          dist[b] = d; pred[b] = a; predCell[b] = e[1];
          if (!inQ[b]) { queue.push(b); inQ[b] = 1; }
        }
      }
      if (++relaxations > M * M * 4) throw new Error('assignment did not converge (negative cycle?)');
    }
    let end = -1, de = Infinity;
    for (let t = 0; t < M; t++) if (load[t] < cap[t] && dist[t] < de) { de = dist[t]; end = t; }
    // walk back: each edge moves one cell one step along the chain
    let b = end;
    const moves = [];
    while (pred[b] !== -1) { moves.push([predCell[b], b]); b = pred[b]; }
    for (const [c, to] of moves) enter(c, to);
    load[end]++;
    enter(i, b);
  }
  for (let i = 0; i < N; i++) {
    if (at[i] < 0) continue;
    type[i] = real(at[i]);
    over[i] = at[i] >= T ? 1 : 0;
  }
}
