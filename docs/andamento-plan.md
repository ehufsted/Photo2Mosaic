# Andamento and Flow lines: implementation plan

Branch `andamento`, from `main` at `c6f5a3d`.

**Status (2026-10-19): implemented**, steps 1-5. What was measured on the way
(and changed from this plan) is in `docs/architecture.md`, "Courses": courses
are walked rather than slotted, d_test is 0.95 (not 0.8), and Flow lines gates
flat areas against the strongest edge with a Flat below setting.

## Goal

*Andamento* is the flow of the courses (rows of tiles) in a mosaic. Classical
mosaics lay one to three courses hugging each outline of the subject (*opus
vermiculatum*), then fill the rest with courses that echo those outlines outward
(*opus musivum*) or with straight rows (*opus tessellatum*). The tiles turn to
follow the courses, so edges in the image read as continuous lines of grout
rather than staircases.

Two new layout methods, sharing everything after "where do the courses run":

- **Andamento.** Courses are the level lines of the distance to the image's
  outlines, so they run parallel to the outlines, exactly one course apart.
- **Flow lines.** Courses are evenly spaced streamlines of the image's own
  direction field (Jobard & Lefer, 1997), adapted from HalftoneWebPAL-1's
  `methods/streamlines.js`. They follow the grain of the image everywhere, not
  only near outlines (hair, fur, water, wood), and fall back to a chosen angle
  where the image is flat.

Both return the same layout as the existing methods (tiles with polygon
geometry, a cell each, a section, neighbours and a visiting order). So color
matching, stock limits, the BOM, the templates and the printout need no changes,
except sectioning, which assumes a lattice today.

**Still untrimmed.** No tile is cut, so courses cannot close up perfectly where
they converge (inside corners, between nearby outlines, where streamlines bunch).
There a tile is dropped rather than squeezed, leaving a small pool of grout: that
is how untrimmed andamento looks by hand too. The grout width becomes the MINIMUM
gap between tiles and the spacing between courses; the stats report the actual
gaps.

## Decisions (2026-10-18)

- **Shapes:** squares and circles. Squares turn to the course; circles need no
  turning and sit on the same courses. Hexagons and triangles do not run in
  courses, so these methods refuse them with a note.
- **Guide lines (Andamento):** image edges by default; color-region boundaries
  as an option.
- **Background (Andamento):** courses echo the outlines outward by default;
  straight rows as an option.
- **Hand-drawn guide lines:** not in this round.
- **Tight curves (2026-10-19):** a *Least gap* setting on both methods, default
  75% of the grout. On a curve of radius r, a square's corners stand about s²/8r
  proud of its face, so courses exactly one pitch apart come closer than the
  grout. At the full grout, half the squares on small rings were dropped
  (measured in step 2: 48 of 107 placed; 79 at 75%; 101 at 50%; after step 3's
  walk along courses: 54, 97 and 100). Straight courses still get the exact
  width.

## Shared: from courses to tiles (`src/core/courses.js`)

A method hands over COURSES: polylines in mm, each with a priority (lower is laid
first) and a flag for closed loops. Then:

1. **Tiles along each course.** Walk the polyline, placing a tile every P = tile
   size + grout of arc length (on a closed loop, every L/⌊L/P⌋, so the ring
   closes evenly). A square is turned to the local tangent; a circle is just
   placed.
2. **Collisions.** Tiles are accepted in course priority order, then along each
   course. A tile closer than the grout width to an accepted one (exact polygon or
   circle distance, the same test the harness uses) first tries sliding up to a
   third of a pitch along its course, and is dropped if that does not clear it.
   Tiles crossing the edge gap are dropped, as in the lattices.
3. **Filling pools.** Where the gaps can hold a whole tile (found from a distance
   transform of the empty area), place one, turned to the local direction, if it
   clears every neighbour by the grout width. An option, default on: without it,
   convergence zones look patchy.
4. **Cells.** A tile's cell is its Voronoi cell, clipped to the piece (copy
   HalftoneCuttable's `voronoi.js`). The image is averaged over the cell, and the
   grout fraction comes from the two areas, so grout-aware matching works
   unchanged and a pool's grout counts against its neighbours.
5. **Neighbours and order.** Neighbours share a Voronoi edge. The dither visits
   the courses in order, along each one, so error flows along the course.

**Sections** need a version that does not assume a lattice:
`sectionsByPosition(tiles, S)` is a grid over the piece in mm, each tile in the
section its centre falls in. Seams then zig-zag along the grout, never through a
tile, with the same measured fit and evening-out as today.

## Method 1: Andamento (`src/methods/andamento.js`)

Courses as level lines of a distance field. This was chosen over Hausner's
oriented CVT and over geometric offset curves (see Alternatives) because it puts
the outlines first and makes the course spacing exact by construction.

1. **Guide lines**, on a work raster:
   - *Image edges* (default): gradient magnitude after a blur, thresholded
     relative to the image's 99th percentile, with non-maximum suppression, as
     HalftoneCuttable's `features.edgePoints`. Pieces shorter than a few tiles
     are dropped, or every speck of noise grows its own rings.
   - *Color regions* (option): the boundaries between areas of the posterized
     image (each pixel's nearest tile color after a blur). Cleaner on textured
     photos.
2. **Distance field:** an exact Euclidean distance transform of the guide mask
   (copy `edt.js`), in mm, lightly smoothed so courses round inside corners
   instead of kinking at the medial axis.
3. **Courses:** course k is the level line d = (k + ½)·P. Traced with marching
   squares (copy `contour.js`); its loops close along the raster border, so they
   are split there into open polylines, then simplified. Priority is k, so
   courses nearest the outlines are laid first. With *Straight rows* chosen,
   courses beyond `Outline courses` are replaced by horizontal rows P apart over
   the area farther than that from every outline.
4. Hand the courses to `courses.js`. The tile direction comes from the course's
   own tangent.

## Method 2: Flow lines (`src/methods/flowLines.js`)

Adapted from HalftoneWebPAL-1's `streamlines.js`, keeping its integrator and its
hard-won fixes, and changing what mosaics need changed:

- **Kept:**
  - the structure-tensor direction field (`field.js`'s
    `structureTensorField`), blended toward *Angle in flat areas* by coherence
    as its `blendedField` does, all in doubled angles, so lines never cancel or
    flip;
  - RK2 integration with the sign rule (`if (t · prev < 0) t = −t`) as the whole
    of the mod-π handling;
  - the incremental bucket index;
  - the self-approach test (a line cannot spiral into its own tail);
  - the other-half test (a closed orbit is not traced twice);
  - the rule that a candidate seed must be the full separation clear, not just
    d_test (its findings: using d_test there packed lines at half the spacing).
- **Changed:**
  - **Constant separation.** d_sep = P everywhere: tiles carry tone by color,
    not by line density, so the harmonic spacing ladder and the tone band go.
    HalftoneWebPAL-1's `dashedStreamlines` already drives the same integrator
    with a flat spacing.
  - **Seed order.** Strongest coherent edges first (then raster order), instead
    of darkest first, so the first lines run along the main contours and the
    rest space out from them. Still no randomness.
  - **d_test** (how close a growing line may run to another before stopping) is
    in tile terms. At 0.5·P (Jobard & Lefer's figure) lines run in close and
    their end tiles collide; at 1.0·P lines stop as soon as they run alongside,
    leaving gaps. It starts at 0.8 and is set by a harness sweep of coverage
    against dropped tiles, the same way that app calibrated its own.
  - **Shortest line** is in tiles: a line too short for a few tiles is not worth
    a course.
- Each streamline becomes a course (priority = seeding order), and `courses.js`
  does the rest.

The two methods differ in what they follow. Andamento outlines shapes and stays
calm in between. Flow lines show texture and direction everywhere, but on a
featureless area depend on the flat-area angle.

## Parameters

Andamento:

| Param | Default | |
| --- | --- | --- |
| Guide lines | Image edges | Image edges / Color regions |
| Edge strength | 0.25 | Threshold, relative to the image's strongest edges |
| Smoothness | 1 tile | Blur before finding edges, and smoothing of the field (in tile sizes) |
| Shortest guide | 3 tiles | Drop guide pieces shorter than this |
| Background | Echo outlines | Echo outlines (*musivum*) / Straight rows (*tessellatum*) |
| Outline courses | 2 | With Straight rows: courses kept around each outline |
| Least gap | 75% | Of the grout: how close tiles may come where courses curve tightly |
| Fill pools | On | |
| Dither | 0.3 | |

Flow lines:

| Param | Default | |
| --- | --- | --- |
| Field smoothing | 2 tiles | Scale of the direction field: larger follows only the main forms |
| Angle in flat areas | 0° | Row direction where the image has no direction of its own |
| Shortest line | 3 tiles | |
| Least gap | 75% | As for Andamento |
| Fill pools | On | |
| Dither | 0.3 | |

A **Guides** view (beside Mosaic, Numbers, Source and Difference) draws the guide
lines (Andamento) and every course polyline over the image, so a person can see
why the tiles went where they did. Layouts return these as `debug`, which the
pipeline passes through.

## Files

New, copied in as before (standalone, no cross-folder imports):
- `src/core/edt.js`: distance transform (HalftoneCuttable, verbatim).
- `src/core/contour.js`: marching squares (HalftoneCuttable), plus the split at
  the raster border.
- `src/core/voronoi.js`: clipped Voronoi cells with neighbour labels
  (HalftoneCuttable).
- `src/core/field.js`: `structureTensorField` (HalftoneWebPAL-1).
- `src/core/edges.js`: guide lines, from HalftoneCuttable's `features.js` blur,
  gradient and edge points, plus short-piece removal and color-region
  boundaries.
- `src/core/streamlines.js`: the adapted Jobard & Lefer tracer.
- `src/core/courses.js`: courses → tiles, collisions, pools, cells, order.
- `src/methods/andamento.js`, `src/methods/flowLines.js`.

Changed:
- `src/core/sections.js`: `sectionsByPosition(tiles, S)`.
- `src/methods/index.js`: register both methods; layouts may return `debug`.
- `src/pipeline.js`: pass `debug` through; gap statistics (min, median, 90th
  percentile) in `stats`.
- `src/app.js`, `index.html`: the Guides view; gap stats in the footer.
- `docs/architecture.md`, `README.md`: a section on each method.

## Tests (harness)

Shared (`core.courses`):
- **Grout:** on several images, both methods, squares and circles: no two tiles
  closer than the grout width (the existing `tileGaps` handles turned squares),
  none crossing the edge gap.
- **Straight courses = a lattice:** parallel straight courses P apart give the
  regular lattice's tile count within 2%.
- **Collisions keep priority:** on two converging courses, every tile of the
  higher-priority one survives.
- **Pools:** filling never lowers the tile count and never breaks the grout rule.
- **Cells:** the Voronoi cells tile the piece (areas sum to W × H) and each holds
  its tile.

Andamento:
- **Courses follow outlines:** on a disc image, tiles within two courses of the
  rim are turned within 10° of the rim's tangent, and their centres sit
  (k + ½)·P from it within a tenth of P.
- **Coverage:** on a disc and on a photo, tiles cover at least 85% of the
  lattice's tile area.
- **Color regions** find the boundary of a two-color image within one pixel.

Flow lines:
- **Follows the field:** on a radial ramp (circular streamlines), squares are
  turned within 10° of the tangent.
- **Even spacing:** the median distance from a tile centre to the nearest tile
  on another streamline is within 10% of P.
- **Flat image:** at a flat angle of 0°, the lines are horizontal rows and the
  count is within 2% of the lattice's.
- **No double orbit:** on the radial ramp no circle is traced twice (no two
  courses closer than half a pitch along their length), the bug HalftoneWebPAL-1
  measured.
- **d_test sweep:** coverage and dropped tiles across 0.5–1.0·P, reported, with
  the default checked to sit at the chosen trade-off.

Sections and pipeline:
- **Sections by position:** every tile in exactly one section, each fitting the
  sheet, none split.
- **Determinism:** two runs give identical plans, for both methods.
- **Pipeline:** a flat image of a palette color is still all that color; stock
  limits and the BOM work unchanged; hexagons and triangles are refused with a
  note.

## Order of work

1. Copy `edt.js`, `contour.js`, `voronoi.js` and `field.js` with their own tests
   from the source apps; harness green.
2. `courses.js` with synthetic courses (straight, circular, converging), its
   tests, and `sectionsByPosition`, then wired into the pipeline behind a
   test-only method. This proves the shared half before either source of courses
   exists.
3. Andamento: `edges.js` and the distance field first, with the Guides view, to
   check the guide lines by eye; then the courses; then its tests.
4. Flow lines: port the tracer, its tests, and the d_test sweep.
5. Params and UI, a CDP drive with screenshots of both methods on the sphere, the
   rhino and a photo, then docs.

## Alternatives considered

- **Hausner's oriented CVT** (SIGGRAPH 2001): Lloyd relaxation in a frame turned
  to the direction field, so cells become squares that follow edges. Beautiful
  with trimmed tiles, but its cells vary in size and untrimmed tiles cannot
  shrink to fit them, so it needs heavy collision repair and the grout comes out
  irregular. A possible later refinement: a few relaxation passes on either
  method's layout, outline courses pinned.
- **Elber & Wolberg offset curves** (2003): the same idea as Andamento's courses,
  but offsetting the guide curves geometrically. The distance-field version is
  more robust: offsets of real curves self-intersect, and level lines never do.
- **Collision packing from random seeds:** no visible courses, which is the point
  of andamento.
