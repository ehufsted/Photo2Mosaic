// Bill of materials: what to have on the bench before starting.
//
// Per type: how many the plan places, how many to have with the breakage
// overage (rounded up), the stock on hand, and how many to buy. Tiles placed
// beyond the stock (core/assign.js's overflow) are already in "placed", so
// "to buy" covers them too. Area is the tiles' own face area.
//
// Grout: the piece's area less the tiles', and that times the tile thickness as
// a volume estimate (it ignores the bevel of real tiles and the cushion under
// them, so mix a little more than this says). Per section: counts per type, for
// laying one sheet at a time.

import { tileArea } from './lattice.js';

/**
 * @param {object} plan   pipeline's plan (tiles, types, sections, piece)
 * @param {{overage:number, thickness:number}} s
 */
export function bom(plan, s) {
  const T = plan.types.length;
  const placed = new Array(T).fill(0);
  const beyond = new Array(T).fill(0);
  const faceArea = new Array(T).fill(0);
  for (const t of plan.tiles) {
    if (t.t < 0) continue;
    placed[t.t]++;
    if (t.over) beyond[t.t]++;
    faceArea[t.t] += tileArea(plan.shape, t.size);
  }
  const k = 1 + Math.max(0, s.overage || 0) / 100;
  const rows = [];
  plan.types.forEach((ty, i) => {
    if (!placed[i]) return;
    const withOverage = Math.ceil(placed[i] * k - 1e-9);
    const stock = ty.count === null ? null : ty.count;
    rows.push({
      t: i, num: ty.num, name: ty.name, hex: ty.hex, size: ty.size,
      placed: placed[i], withOverage, stock,
      beyond: beyond[i],
      toBuy: stock === null ? withOverage : Math.max(0, withOverage - stock),
      area: faceArea[i],
    });
  });
  const tilesArea = faceArea.reduce((a, v) => a + v, 0);
  const groutArea = plan.piece.W * plan.piece.H - tilesArea;
  const sections = plan.sections.map((sec) => {
    const counts = new Map();
    for (const i of sec.tiles) {
      const t = plan.tiles[i].t;
      if (t >= 0) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return { label: sec.label, total: sec.tiles.length, counts: [...counts].sort((a, b) => a[0] - b[0]) };
  });
  return {
    rows,
    total: rows.reduce((a, r) => a + r.placed, 0),
    totalWithOverage: rows.reduce((a, r) => a + r.withOverage, 0),
    totalToBuy: rows.reduce((a, r) => a + r.toBuy, 0),
    tilesArea, groutArea,
    groutVolume: groutArea * (s.thickness || 0),   // mm³
    sections,
  };
}

/** The BOM as CSV text (sizes in mm, areas in mm²; one header row). */
export function bomCSV(b) {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = ['number,name,color,size_mm,placed,with_overage,stock,to_buy,area_mm2'];
  for (const r of b.rows) {
    lines.push([r.num, q(r.name), r.hex, r.size, r.placed, r.withOverage, r.stock ?? '', r.toBuy, Math.round(r.area)].join(','));
  }
  return lines.join('\n') + '\n';
}
