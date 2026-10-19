import { section, check, num, mkRand } from './runner.js';
import { assign } from '../src/core/assign.js';
import { rgbToOKLab, mixLinear, hexToLinear } from '../src/core/color.js';

/** A w × h grid of cells with 4-neighbours and serpentine order. */
function grid(w, h, target, extra = {}) {
  const cells = [], nbrs = [], order = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      cells.push({ target: typeof target === 'function' ? target(x, y) : target, groutFrac: 0, sizeIdx: 0, area: 1, ...extra });
      const n = [];
      if (x > 0) n.push(y * w + x - 1);
      if (x < w - 1) n.push(y * w + x + 1);
      if (y > 0) n.push((y - 1) * w + x);
      if (y < h - 1) n.push((y + 1) * w + x);
      nbrs.push(n);
    }
    const row = [...Array(w).keys()].map((x) => y * w + x);
    order.push(...(y % 2 ? row.reverse() : row));
  }
  return { cells, nbrs, order };
}

const cost = (cell, type, grout, aware) => {
  const a = rgbToOKLab(...mixLinear(type.rgb, grout, aware ? cell.groutFrac : 0));
  const b = rgbToOKLab(...cell.target);
  return 1e4 * ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
};

/** Brute force: every assignment, overflow allowed at +BIG per tile. Returns [overflow count, cost]. */
function brute(cells, types, grout) {
  const N = cells.length, T = types.length;
  let best = [Infinity, Infinity];
  const pick = new Array(N);
  const rec = (i, used) => {
    if (i === N) {
      let over = 0, c = 0;
      const load = new Array(T).fill(0);
      for (let k = 0; k < N; k++) {
        const t = pick[k] % T;
        c += cost(cells[k], types[t], grout, true);
        if (pick[k] >= T) over++; else load[t]++;
      }
      if (load.some((l, t) => l > types[t].count)) return;
      if (over < best[0] || (over === best[0] && c < best[1] - 1e-9)) best = [over, c];
      return;
    }
    for (let t = 0; t < 2 * T; t++) { pick[i] = t; rec(i + 1, used); }
  };
  rec(0, 0);
  return best;
}

export function run() {
  section('core.assign', 'Cost = ΔE² between the image over a cell and the cell as seen. Predictions: grout-aware matching finds a tile exactly when the image is that tile mixed with the grout; nearest with no dither is the plain argmin; the optimal assignment equals brute force, never exceeds a count, and when stock is short places as few tiles beyond it as possible; dithering black and white on a flat gray gives the gray\'s share of white.');

  const pal = ['#111111', '#eeeeee', '#c03020', '#2050c0', '#30a040', '#e0c040'].map(hexToLinear);
  const types = pal.map((rgb) => ({ rgb, sizeIdx: 0, count: Infinity }));
  const grout = hexToLinear('#d8d4cc');

  // grout-aware: the image is exactly blue tile + 30% grout
  const seen = mixLinear(pal[3], grout, 0.3);
  const cellsA = [{ target: seen, groutFrac: 0.3, sizeIdx: 0, area: 1 }];
  const ra = assign(cellsA, types, { grout, groutAware: true, mode: 'nearest', dither: 0 });
  check('grout-aware: image = blue + 30% grout picks blue with ΔE ≈ 0', ra.type[0] === 3 && ra.dE[0] < 1e-6, `type ${ra.type[0]}, ΔE ${num(ra.dE[0], 6)}`);
  const rb = assign(cellsA, types, { grout, groutAware: false, mode: 'nearest', dither: 0 });
  check('grout-blind matching sees the same cell as a lighter color (ΔE > 5)', rb.dE[0] > 5, `type ${rb.type[0]}, ΔE ${num(rb.dE[0], 2)}`);

  // nearest = argmin, cell by cell
  const rand = mkRand(7);
  const g = grid(12, 9, () => [rand(), rand(), rand()], { groutFrac: 0.2 });
  const rn = assign(g.cells, types, { grout, groutAware: true, mode: 'nearest', dither: 0 });
  let argminOk = true;
  g.cells.forEach((c, i) => {
    let best = -1, bc = Infinity;
    types.forEach((t, k) => { const v = cost(c, t, grout, true); if (v < bc) { bc = v; best = k; } });
    if (best !== rn.type[i]) argminOk = false;
  });
  check('unlimited, no dither: every cell takes its own cheapest type', argminOk && rn.mode === 'nearest');

  // optimal vs brute force on small random cases
  let agree = 0, cases = 0, worstGap = 0, capsOk = true;
  for (let seed = 1; seed <= 24; seed++) {
    const r = mkRand(seed);
    const N = 6, T = 3;
    const cells = [...Array(N)].map(() => ({ target: [r(), r(), r()], groutFrac: r() * 0.3, sizeIdx: 0, area: 1 }));
    const ty = [...Array(T)].map(() => ({ rgb: [r(), r(), r()], sizeIdx: 0, count: Math.floor(r() * 4) }));
    const res = assign(cells, ty, { grout, groutAware: true, mode: 'optimal' });
    const load = new Array(T).fill(0);
    let over = 0, c = 0;
    for (let i = 0; i < N; i++) {
      c += cost(cells[i], ty[res.type[i]], grout, true);
      if (res.over[i]) over++; else load[res.type[i]]++;
    }
    if (load.some((l, t) => l > ty[t].count)) capsOk = false;
    const [bo, bc] = brute(cells, ty, grout);
    cases++;
    if (bo === over && Math.abs(bc - c) < 1e-6 * Math.max(1, bc)) agree++;
    else worstGap = Math.max(worstGap, Math.abs(bc - c));
  }
  check('optimal assignment equals brute force (overflow count, then total cost) on 24 random cases', agree === cases, `${agree}/${cases}, worst cost gap ${num(worstGap, 6)}`);
  check('and never places more of a type than its count', capsOk);

  // a larger case: counts bind, overflow exactly the shortfall
  const big = grid(30, 20, () => [rand(), rand(), rand()], { groutFrac: 0.15 });
  const counts = [100, 100, 100, 50, 50, 40];       // 440 for 600 cells
  const tyc = pal.map((rgb, k) => ({ rgb, sizeIdx: 0, count: counts[k] }));
  const ro = assign(big.cells, tyc, { grout, groutAware: true, mode: 'optimal' });
  const load = new Array(6).fill(0);
  let over = 0;
  for (let i = 0; i < 600; i++) { if (ro.over[i]) over++; else load[ro.type[i]]++; }
  check('600 cells, 440 in stock: exactly 160 beyond stock, every type used up', over === 160 && load.every((l, k) => l === counts[k]), `over ${over}, loads ${load.join(' ')}`);
  // optimality spot check: no single swap between two cells improves the cost
  let swapGain = 0;
  for (let i = 0; i < 600; i += 7) {
    for (let j = i + 1; j < 600; j += 13) {
      const a = ro.type[i], b = ro.type[j];
      if (a === b || ro.over[i] || ro.over[j]) continue;
      const now = cost(big.cells[i], tyc[a], grout, true) + cost(big.cells[j], tyc[b], grout, true);
      const sw = cost(big.cells[i], tyc[b], grout, true) + cost(big.cells[j], tyc[a], grout, true);
      swapGain = Math.max(swapGain, now - sw);
    }
  }
  check('no swap of two placed tiles lowers the total', swapGain < 1e-6, `best gain ${num(swapGain, 6)}`);

  // sizes: a type only goes in a cell of its size
  const two = [{ target: pal[2], groutFrac: 0, sizeIdx: 0, area: 1 }, { target: pal[2], groutFrac: 0, sizeIdx: 1, area: 4 }];
  const tys = [{ rgb: pal[2], sizeIdx: 0, count: Infinity }, { rgb: pal[0], sizeIdx: 1, count: Infinity }];
  const rs = assign(two, tys, { grout, groutAware: true, mode: 'nearest' });
  check('a type only goes in a cell of its own size', rs.type[0] === 0 && rs.type[1] === 1);

  // a count on a size no cell has does not make the assignment stock-limited
  const unlaid = [...types, { rgb: pal[2], sizeIdx: 1, count: 5 }];
  const ru = assign(g.cells, unlaid, { grout, groutAware: true, mode: 'optimal', dither: 0.5, order: g.order, nbrs: g.nbrs });
  check('a count on a size no cell has leaves the assignment unlimited (so it dithers)', ru.mode === 'nearest', `mode ${ru.mode}`);

  // greedy: respects stock, and dithers
  const gr = assign(big.cells, tyc, { grout, groutAware: true, mode: 'greedy', dither: 0.8, order: big.order, nbrs: big.nbrs });
  const gl = new Array(6).fill(0);
  let gover = 0;
  for (let i = 0; i < 600; i++) { if (gr.over[i]) gover++; else gl[gr.type[i]]++; }
  check('greedy never exceeds a count; the rest are marked beyond stock', gl.every((l, k) => l <= counts[k]) && gover === 160, `loads ${gl.join(' ')}, over ${gover}`);

  // dithering black and white over a flat gray
  const bw = [{ rgb: [0, 0, 0], sizeIdx: 0, count: Infinity }, { rgb: [1, 1, 1], sizeIdx: 0, count: Infinity }];
  const Lt = 0.6;   // OKLab lightness of the target
  const grayLin = (() => { let lo = 0, hi = 1; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (rgbToOKLab(m, m, m)[0] < Lt) lo = m; else hi = m; } return lo; })();
  const flat = grid(40, 40, [grayLin, grayLin, grayLin]);
  const d0 = assign(flat.cells, bw, { grout, groutAware: false, mode: 'nearest', dither: 0, order: flat.order, nbrs: flat.nbrs });
  const d1 = assign(flat.cells, bw, { grout, groutAware: false, mode: 'nearest', dither: 1, order: flat.order, nbrs: flat.nbrs });
  const share = (r) => r.type.reduce((a, t) => a + t, 0) / r.type.length;
  check('no dither: a flat gray is all one tile', share(d0) === 0 || share(d0) === 1, `white share ${num(share(d0), 3)}`);
  check('full dither: the white share is the gray\'s OKLab lightness (0.6 ± 0.05)', Math.abs(share(d1) - Lt) < 0.05, `white share ${num(share(d1), 3)}`);
  const d1b = assign(flat.cells, bw, { grout, groutAware: false, mode: 'nearest', dither: 1, order: flat.order, nbrs: flat.nbrs });
  check('deterministic: the same input gives the same tiles', d1.type.every((t, i) => t === d1b.type[i]));
}
