# Architecture

These are the invariants that no single file is the right home for. A module's own
header explains its reasoning; this page is what holds across modules.

## Layers

```
shim/      image resize, mulberry32 (copied verbatim from HalftoneCuttable)
core/      units, color, geom (convex polygons), lattice, sample (image means),
           tiles (the tile-set model), assign (colors), sections, bom, svg,
           printout (the printable plan)
methods/   one module per layout (lattice, mixed); imports core/ only
pipeline.js  the whole chain; imports methods/ and core/
worker.js  wraps pipeline.js
app.js     UI; the only DOM user (plus svg.downloadFile)
```

Dependencies run downward only. Nothing under `core/` imports `methods/`.

## The plan model

A method returns a LAYOUT: tiles with their geometry, the CELL each stands for (the
tile plus its share of grout), the base-lattice cells it covers, its section, a
neighbour graph and a visiting order (`methods/index.js`). The pipeline does the
rest the same way for every method: each tile's target, colors, stats, sections and
BOM. The PLAN it returns holds no pixels, only geometry in mm and type numbers, so
the preview, the number map, the templates and every export draw the same thing at
any scale. A new layout (andamento, packing) is a new method and needs no changes
downstream.

## Grout is by construction

**A tile is its cell inset by grout/2, and cells tile the plane.** Two tiles whose
cells share an edge are then exactly one grout width apart along it, and no two
tiles can be closer. This holds for every lattice (square, running bond, hex,
circle-in-hex, triangle) and for Mixed sizes, whose large cells are unions of base
cells. The harness checks it independently: the exact convex-polygon (or circle)
distance between every pair of nearby tiles, per shape, through the pipeline.

**Untrimmed means filtered, not cut.** A lattice is generated over the inner box
(the piece less the edge gap), tiles that do not fit whole are dropped, and the
rest are centred, so margins come out equal on opposite sides.

**Mixed sizes must line up.** A large tile replaces an n × n block (n² for
triangles) only when its size is the block's span, `n·s + (n − 1)·g` (`√3·g` for
triangles), within a tenth of the grout plus 0.05 mm. Any other size would make
the grout around it uneven or overlap, so it is refused, with the grout width that
would make it fit.

## Color

- **Mix in linear light, compare in OKLab.** A cell seen from a distance is the
  area mix of its tile and its grout; the cost of a type in a cell is ΔE² (OKLab ×
  100) between that mix and the image's mean over the cell (`core/assign.js`).
- **The target is the image's mean over the CELL,** not the tile: the cell is what
  the eye averages. Cells tile the piece, so the sampler reads each pixel about
  once (`core/sample.js`).
- **Optimal stock assignment is exact.** It is a transportation problem solved by
  successive shortest paths over the types, with an overflow twin per type at a
  huge surcharge, so the solution minimises tiles beyond stock first and error
  second. The harness checks it against brute force on random cases.
- **Dither clamps where it reads, not what it passes.** The error passed on is
  measured from the dithered target clamped to the range of looks the cell can
  have, so unreachable colors pass on nothing; the CHOICE reads the unclamped
  target, so Dither 0 is exactly nearest. A fixed clamp on the error was tried
  first and capped black/white dithering at 50/50 whatever the gray.
- **Mixed sizes needs a color, not just flatness.** A flat block merges only if the
  best large color matches it within Color slack of the best small one; without
  that, a set whose one large color was sky blue covered every flat area in blue.

## Sections

A section is a grid over the base lattice in its own units (columns of pitch,
rows), and a cell belongs to the section its centre is in, so a seam always runs
along grout. On lattices with offset rows the boundaries are shifted a quarter
pitch, so no centre is ever on one. Counts start from the sheet size and shrink
until every section's tiles fit, MEASURED, then are shared out evenly (sizes within
one column or row of each other: 13 + 13 + 5 rows became 11 + 10 + 10). Mixed
sizes never merges across a seam.

## Templates and printing

The template frame is the section's tiles' box grown by half a grout: on an aligned
grid that is the seam, so neighbouring templates' registration crosses coincide.
Mirroring (face-down method) mirrors positions only; the numbers stay readable.
The printable page is self-contained HTML with pages sized in mm; a template larger
than the paper is split into windows that overlap by at least 10 mm and cover it
edge to edge. It is only 1:1 when printed at 100%, which the 50 mm bar checks.

## Traps

- **Test fixtures alias.** Per-pixel noise averages out flat over a 12 mm cell, and
  a regular checker aliases against the lattice (a cell centred on a checker corner
  reads exactly 50% gray), so both legitimately merge in Mixed sizes. The harness
  uses random 8 mm color blocks for "detailed".
- **A big photo is binned, not decoded whole.** Three float planes of a 24-megapixel
  image are about 300 MB; `sample.js` bins the bytes straight into the work raster
  when it shrinks.
- **All randomness is seeded** (mulberry32), and the v1 methods use none: two runs
  give byte-identical plans, which the harness checks.
