# Architecture

These are the invariants that no single file is the right home for. A module's own
header explains its reasoning; this page is what holds across modules.

## Layers

```
shim/      image resize, mulberry32 (copied verbatim from HalftoneCuttable)
core/      units, color, geom (convex polygons), lattice, sample (image means),
           tiles (the tile-set model), assign (colors), sections, bom, svg,
           printout (the printable plan); for the course methods: courses
           (courses -> tiles), edges (guide lines), streamlines (the flow
           tracer), and, copied verbatim, edt, contour, voronoi and polygon
           (HalftoneCuttable) and field (HalftoneWebPAL-1)
methods/   one module per layout (lattice, mixed, andamento, flowLines);
           imports core/ only
pipeline.js  the whole chain; imports methods/ and core/
composite.js two methods in one piece (the subject region's and the
           background's); beside pipeline.js because it uses methods/
worker.js  wraps pipeline.js; keeps the image and the pipeline's cache
app.js     UI start-up; the UI itself is app/ (state.js: the shared state
           and helpers; compute.js: the worker round trip; view.js: the
           preview; one module per panel or dialog besides). The only DOM
           users (plus svg.downloadFile)
```

Dependencies run downward only. Nothing under `core/` imports `methods/`.
The app/ modules import one another freely (the imports are cycles, which ES
modules allow); nothing in them runs at import time but declarations, so
app.js's init() is the first code to call across them.

## The worker and its cache

The worker is sent each image once and keeps it; runs name it by id. Its
cache (pipeline.js, prepareLayout) holds the last toned image, sampler and
layout with what each was made from, so a run that changes only colors
(grout or tile colors, stock, overage, Dither) reuses the layout and matches
colors again: on a 4000 × 3000 image at 1200 mm in 8 mm tiles, a grout color
took Andamento 1.5 s and now takes 0.1 s. A method whose LAYOUT reads colors
says so (`usesColors`: Mixed sizes, cut tiles, color-region guides), and then
colors are part of its layout's key. A cached plan is the plan made from
scratch, for every method (tested). Each uncached step reports its stage as it
starts; a run sent while the worker is in one (nothing can interrupt it)
terminates the worker, and a run sent at any other time replaces the job in
the worker, between its layout and its colors, keeping the cache.

## The plan model

A method returns a LAYOUT: tiles with their geometry, the CELL each stands for (the
tile plus its share of grout), the base-lattice cells it covers, its section, a
neighbour graph and a visiting order (`methods/index.js`). The pipeline does the
rest the same way for every method: each tile's target, colors, stats, sections and
BOM. The PLAN it returns holds no pixels, only geometry in mm and type numbers, so
the preview, the number map, the templates and every export draw the same thing at
any scale. A new layout (andamento, packing) is a new method and needs no changes
downstream.

## Courses: Andamento and Flow lines

Both methods only decide where COURSES run (polylines in mm, with a priority);
`core/courses.js` turns courses into tiles the same way for both, so they share
every rule below. A course method's layout carries `debug` (its courses, and
Andamento's guide pixels) for the Guides view, and the pipeline measures the gaps
actually laid, since courses do not fix them the way a lattice does.

- **Courses are clipped first** to where a tile's centre can go (the piece less
  the edge gap, less half a tile). Otherwise a course running to the border puts
  its end tiles across the edge gap, and moving them shifts the whole course.
- **Courses are walked, not slotted.** A tile goes a pitch on from the last one;
  if it would collide it creeps forward a sixteenth of a pitch at a time. Fixed
  slots a pitch apart failed on every curve: squares a pitch apart along a ring
  bring their inner corners together (0.6 mm apart on a 44 mm ring of 10 mm
  squares), so they collided with their own neighbours, and coverage on a disc
  was 68% of a lattice's against 83% walked.
- **Spacing along a course was tried and left as the walk.** Two alternatives,
  measured as tiles placed (Mona Lisa / Starry Night at 600 mm, 10 mm tiles,
  Andamento and Flow lines): justifying each free stretch with uniform spacing
  lost 4-21% (a stretch's spacing must suit its tightest curve, so one bend
  spreads the whole stretch, where the walk creeps only where it must);
  walking at tile + least gap instead of tile + grout changed counts by -11 to
  +12 (within 1%). The walk's joints along courses already average 1.8-2.0 mm at
  a 2 mm grout: courses are nearly full, and what is lost is where courses
  converge, not along them.
- **Priority decides convergences.** Courses are walked in priority order (for
  Andamento the innermost first; for Flow lines the order the lines were traced,
  strongest edges first), so an outline is hugged and the course that meets it
  gives way.
- **Least gap is the grout's floor on curves.** On a course of radius r, a
  square's corners stand about s²/8r proud of its face, so courses exactly a
  pitch apart come closer than the grout wherever corners meet faces, and
  sliding cannot help a radial squeeze. Measured on rings of radius 1.8-6.6 tiles
  (room for about 107): 54 squares at the full grout, 97 at 75% (the default),
  100 at 50%; circles barely notice. Straight courses still get the full grout.
- **Pools are filled from a distance transform** of the free space (taken: within
  the least gap of a tile, or outside the edge gap), most room first, each new
  tile placed only if it passes the same exact test, turned to the method's
  direction there.
- **Cells are Voronoi cells of the tile centres,** clipped to the piece. They tile
  it, so every bit of grout, pools included, counts against some tile's color
  match. A square turned 45° to its neighbour can reach past their bisector, so a
  cell holds its tile's centre and almost all of it, not always every corner.
- **Sections by position:** a grid over the tile centres in mm, bands of S less
  the widest tile, so each section fits its sheet by construction; seams zig-zag
  along the grout.

**Andamento** courses are the level lines d = (k + ½)·P of the distance from the
guide lines (an exact distance transform, lightly blurred so courses round inside
corners). Guide lines are edges (blur, gradient over all three channels in
encoded values, non-maximum suppression, a threshold relative to the 99th
percentile) or color-region boundaries, with pieces shorter than a few tiles
dropped (8-connected, or every diagonal line falls apart into pixels).

**Flow lines** courses are evenly spaced streamlines (Jobard & Lefer) of the
structure-tensor field, adapted from HalftoneWebPAL-1 with its fixes kept (doubled
angles, the sign rule, the full-spacing seed test, no self-approach, no tracing
an orbit twice) and constant spacing. Two constants were set by measurement:
- *d_test* (how close a growing line may run to another) is 0.95 of a pitch. Tiles
  cannot use a stretch of line nearer than a pitch to its neighbour, and at 1.0
  lines seeded a pitch away stop at once. Coverage on circles / wavy stripes:
  64-71% at 0.5, 74 / 80% at 0.95, 70 / 77% at 1.0.
- *Seeding* stays Jobard & Lefer's: each new line is offered a spacing beside an
  accepted one, so lines pack a pitch apart as courses are laid by hand.
  Farthest-point seeding (Mebarki et al., new lines in the largest empty region)
  was tried and removed: tiles as a share of a lattice's fell on circles 74 ->
  62%, wavy 80 -> 71%, rings 76 -> 66% (sphere 65 -> 67%), because a line
  started mid-gap needs two spacings and strands gaps of one to two. Where Flow
  lines loses density is measured by tests/report.flowPacking.js: not divergence
  (spacing 12.1-12.8 mm at a 12 mm pitch) but holes (19-25%), the wedges where a
  line stops against a neighbour it meets at an angle.
- *Relaxing the lines* (Turk & Banks) was tried and removed. A coverage score
  (area within half a pitch of exactly one line, double cover weighted 10x,
  ranking layouts like their tile counts at 0.90) rose under insert / refit /
  shift moves, circles 0.736 -> 0.790, but tiles rose by 0-2 per image: the moves
  filled corners already gap-filled and the border strip, while the wedges
  stayed, since any line through one runs alongside its neighbours.
- *Closing loops* (a line that comes round to its own start becomes a ring) was
  tried and removed: on an exactly circular field it closed rings a pitch apart,
  but on every test image no line ever got back to its start. A line seeded a
  pitch from its neighbour has only 0.05 pitch of slack before d_test stops it,
  so any drift against that neighbour over a revolution ends it first; the same
  stop makes the wedges.
- *Compact courses* ("Parallel to main lines") are the packing fix that worked.
  Main lines are picked from the traced lines, strongest first (the field's
  strength summed along each), taking a line only if 70% of it is a guide
  spacing from every main line so far; courses are then the level lines of the
  distance from them at whole pitches (core/levels.js, shared with Andamento),
  so they are a pitch apart by construction and the wedges go. Tiles as a share
  of a lattice's, follow / compact (main lines every 6): circles 74 / 81%, wavy
  80 / 79% (85% at 10), sphere 65 / 84%, rings 76 / 80% (82% at 10); the cost,
  the strength-weighted mean angle off the field, 0.3-0.4° / 4.7-8.4° (10° on
  rings at 10). Main lines every 3 pitches gave the density back (75-77%): main
  lines that close bring back the streamlines' own wedges. A main line's ends
  leave a seam where the courses from each end meet, as outlines do in
  Andamento. Not the default: following the field is what Flow lines is for.
- *Flat below* gates the field by energy against the STRONGEST edge, default 1%.
  Gated against the 90th percentile (as HalftoneCuttable's steer.js does), a small
  subject on a plain backdrop left the percentile on the backdrop's faint
  shading, and a clean vignette steered 93% of the backdrop's lines into its
  contours. Noise alone never did: smoothed, it has no direction.

## A palette from the image

core/palette.js clusters sampled pixels with HalftoneCuttable's seeded k-means++
(copied, 20,000 samples, 25 iterations), in OKLab, and does NOT push centres
outward as that app does for halftone primaries: a tile should look like the
area it stands for. Allowing for the grout inverts the cell mix: the tile is
c = (centre − f·grout) / (1 − f), f the grout's share of a cell at the chosen
size, clipped to [0, 1]. Saturated and very dark colors often clip a little
with no visible effect, so a color is flagged only when the clipped tile, mixed
with the grout, still misses its cluster by more than 2 ΔE. On the sphere
sample with the default grey grout, 6 of 12 colors are out of reach that way
(pure white, deep shadow, saturated oranges); flagging any clip at all marked 10.
Eight colors from the sphere laid it at mean ΔE 5.8 against 7.8 with the 18
starter colors.

Suggesting a grout scores each candidate on the palette it would be used with:
the tiles re-chosen for that grout, every sampled pixel matched to the nearest
tile + grout mix (as the assignment would), the mean ΔE of that the "miss".
Of grouts within 0.5 ΔE of the best miss, the one with the least share-weighted
ΔE to the tiles wins (the quietest grid). Scoring by miss alone would pick
among many near-equal mid grouts arbitrarily; the tie-break is what turns a
flat image's suggestion into its own color. Measured: rhino, 12 colors,
#f5f1e9 at miss 3.5 against 4.2 for the default grey, and the plan's mean ΔE
went from 5.9 (starter tiles, default grout) to 2.7; Starry Night #1e4c6c at
4.2 against 18.4 over near-white. A coarse 9³ grid then local refinement costs
0.14 s for 12 colors, 0.4 s for 40.

## The subject region

- **The mask is in image pixels** (core/regions.js, the longest side up to 1024),
  not in piece mm: resizing or recropping the piece keeps it on the subject.
  Membership goes through the plan's imageRect, the same transform the sampler
  uses; outside the image is never subject.
- **Priority is a cell weight**, not a separate pass: the optimal assignment's
  cost is weight × ΔE², the greedy one visits heavier cells first when stock is
  limited, and the cut cost is divided by the weight. With weight 1 everywhere
  the plan is identical to having no region (tested).
- **Two methods in one piece** (composite.js): both lay the whole piece; the
  subject method's tiles are kept by their centre, the background's wherever
  they reach outside the subject (centre or any corner) and clear every kept
  subject tile by the least gap. Keeping background tiles by centre alone left
  a bare band half a pitch wide on each side, too narrow for any fill. The kept
  set goes to core/courses.js as laid tiles (`existing`), which fills the gaps
  and rebuilds cells, neighbours and sections, so colors, BOM and templates need
  nothing new. A cut tile's halves are kept or dropped together.
- What is left at the boundary is gaps narrower than a tile plus its grout; with
  halves on in either method, they take half tiles.

## Cut tiles

- **A half is its half-cell inset by grout/2**, the same rule as a whole tile,
  so a cut is a full grout joint and every grout argument (and the harness's
  exact-gap checks) holds unchanged. Diagonal half: legs s − 0.71·g; straight
  half: s × (s − g)/2.
- **Splitting decides geometry, not colors.** core/cuts.js compares the whole
  tile with its four splits using each part's nearest color as seen with its
  grout; the parts then go through the pipeline like any tiles. A split counts
  only if its halves' nearest colors differ: a cut adds a grout line, which over
  light grout alone made pale areas match better and cut tiles into two halves
  of one color. If dithering still gives both halves one color, the pipeline
  puts the whole tile back (pieces carry `parent` and `whole`).
- **Cut cost defaults to 1 ΔE**, measured: per-tile gains above 2 are rare; on
  the rhino, costs none / 0 / 1 / 2 / 3 gave 0 / 131 / 69 / 24 / 7 cuts and mean
  ΔE 5.92 / 4.95 / 5.27 / 5.63 / 5.82.
- **Stock:** greedy assignment counts a half as half a tile; the optimal flow
  counts each piece as a tile (pieces of two sizes break the transportation
  problem), so with halves it never exceeds the stock but may leave some unused.
  The BOM counts tiles as whole pieces + ⌈halves / 2⌉ per color and cut.
- **Border halves** fit only on one side: untrimmed tiles leave under a pitch,
  and a strip needs half of one, so with at least half a pitch left one strip
  goes on (the field, strip included, is centred) and the margin stays within a
  quarter pitch of the edge gap; the corner would need a quarter tile and stays
  empty.
- **Halves in course gaps** come after whole tiles, and stay aligned with the
  courses: first IN LINE (each course walked again; a straight half, long side
  across the course, wherever one fits on the course line), then FREE in what
  is left, turned to the nearest course tile rather than the method's field
  (which differs near convergences and with compact courses), straight before
  diagonal (diagonals can be switched off). Most open stretches along a course
  are where it converges on its neighbour, so the band narrows and few halves
  fit in line there (Mona Lisa: 61 in line, 375 free). The gap test's quick
  bounds use each piece's own inscribed and circumscribed radii (a half holds a
  smaller disc than a tile).

## Grout is by construction (the lattice methods)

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

Several sections' SVGs download as one ZIP (core/zip.js, stored, not
compressed: a few hundred kB of SVG does not need it, and stored entries are
easy to check). Browsers block or ask about a burst of separate downloads.

The template frame is the section's tiles' box grown by half a grout: on an aligned
grid that is the seam, so neighbouring templates' registration crosses coincide.
Mirroring (face-down method) mirrors positions only; the numbers stay readable.
The printable page is self-contained HTML with pages sized in mm; a template larger
than the paper is split into windows that overlap by at least 10 mm and cover it
edge to edge. It is only 1:1 when printed at 100%, which the 50 mm bar checks.

## Traps

- **A square's angle cannot tell rows from columns.** Squares look the same
  turned 90°, so a test that checks squares' angles cannot see a course that
  should be horizontal running vertically. Check the courses' own directions
  (mod 180°), as the Flow lines backdrop test does.
- **Fixtures must be the right scale for the smoothing.** The field smoothing
  (two tiles) spreads a small subject's edge over a ring several tiles wide, so
  on a 200 mm test piece even a 4 mm dot held the 90th percentile and hid the
  backdrop bug; it took a 15 mm dot on a 600 mm piece, the realistic case.
- **Test fixtures alias.** Per-pixel noise averages out flat over a 12 mm cell, and
  a regular checker aliases against the lattice (a cell centred on a checker corner
  reads exactly 50% gray), so both legitimately merge in Mixed sizes. The harness
  uses random 8 mm color blocks for "detailed".
- **A big photo is binned, not decoded whole.** Three float planes of a 24-megapixel
  image are about 300 MB; `sample.js` bins the bytes straight into the work raster
  when it shrinks.
- **All randomness is seeded** (mulberry32), and the v1 methods use none: two runs
  give byte-identical plans, which the harness checks.
