# Cut tiles: implementation plan

Branch `cut-tiles`, from `main` at `cab8be3`.

**Status (2026-10-19): implemented**, steps 1-4. Measured choices are in
`docs/architecture.md`, "Cut tiles".

## Goal

Let the plan use simply cut square tiles, halves, where they help: sharper edges
in a lattice, fuller gaps between courses, and a fuller border. Everything else
(color matching, stock, BOM, sections, templates) keeps working, and the BOM
says how many tiles to cut and how.

## Decisions (2026-10-19)

- **Where:** split lattice cells; fill course gaps (Andamento, Flow lines); fill
  the piece's border.
- **Cuts:** diagonal halves (two right triangles) and straight halves (two
  rectangles, cut vertically or horizontally). Square tiles only.
- **Cut line:** a full grout width, like any joint, so the grout stays even. A
  half is therefore its half-CELL inset by grout/2, slightly smaller than a
  snapped half (a diagonal half's legs are s − 0.71·g; a straight half is
  s × (s − g)/2), and needs nipping to size. The templates show the true shape.
- **How often:** a *Cut cost* in ΔE. A cell is cut only where cutting lowers its
  color error by more than the cost. Default 1, measured in step 1 (per-tile
  gains above 2 ΔE are rare; on the rhino, cost 1 takes two thirds of the gain
  of cost 0 for half the cuts).

## Geometry

A square cell of pitch P = s + g. Whole tile: the cell inset g/2. Halves: the cell
split along a diagonal (either way) or through the middle (either way), each part
inset g/2. Every grout rule the lattice keeps (neighbours exactly g apart) holds
for halves by the same argument: each piece is its own convex cell inset by g/2,
and the cells still tile the plane.

## Step 1: split lattice cells (Regular lattice and Mixed sizes)

- `core/cuts.js`: for each square tile, compare the whole tile against the four
  splits (diagonal /, diagonal \, vertical, horizontal). Each part's target is
  the image's mean over its half-cell, matched as seen with its grout (as now).
  The error of an option is the area-weighted mean ΔE² of its parts against the
  nearest color each could take. Split when √(whole) − √(best split) > Cut cost.
  Then the split parts replace the tile in the layout, each a tile of its own
  with its cell, so the pipeline matches their colors like any other (stock
  limits and dithering included).
- **Tiles carry `cut`:** 'diag' | 'straight' (null for whole), and the plan keeps
  each piece's polygon, so the previews, number map and templates draw halves
  with no change.
- **BOM:** halves of one color and one cut come two from a tile, so tiles =
  ⌈halves / 2⌉ per color and cut; the row says "of which N cut diagonally, M
  straight". Stock limits count halves as half a tile.
- **Neighbours** for dithering: pieces whose cells share an edge.
- Tests: halves keep the grout rule (exact gaps), cells still tile the piece, a
  sharp diagonal edge gets diagonal cuts and a flat image gets none, the cost
  controls how many cuts, the BOM counts tiles right, the stock counts halves.

## Step 2: the border (square lattices)

When the leftover width (or height) is at least half a pitch, add one strip of
straight halves along one side (long side along the edge), aligned with the
lattice's columns (rows), and centre the field including it. Their colors are
matched like any tile. Corners left as they are.
- Tests: margins never exceed half a pitch plus the edge gap; the grout rule
  holds; a strip only where it fits.

## Step 3: course gaps (Andamento, Flow lines)

In `core/courses.js`'s gap filling, after whole tiles: halves, triangle or
rectangle, turned to the local direction, wherever one clears every neighbour by
the least gap. An option, *Fill gaps with halves*.
- Tests: the grout rule, more coverage than whole tiles alone, determinism.

## Step 4: UI and docs

*Cut cost* (and the halves options) in the methods' settings; the BOM's cut
column; README and architecture.
