# Andamento: implementation plan

Branch `andamento`, from `main` at `c6f5a3d`.

## Goal

*Andamento* is the flow of the courses (rows of tiles) in a mosaic. Classical
mosaics lay one to three courses hugging each outline of the subject (*opus
vermiculatum*), then fill the rest either with courses that echo those outlines
outward (*opus musivum*) or with straight rows (*opus tessellatum*). The tiles
turn to follow the courses, and edges in the image read as continuous lines of
grout rather than staircases.

This is a third method in `src/methods/`, beside Regular lattice and Mixed sizes.
It returns the same layout (tiles with polygon geometry, a cell each, a section,
neighbours and a visiting order), so color matching, stock limits, the BOM, the
templates and the printout need no changes, except sectioning, which assumes a
lattice today (step 7).

**Still untrimmed.** No tile is cut, so the courses cannot close up perfectly
where they converge (inside corners, between two nearby outlines). There a tile
is dropped rather than squeezed, and a small pool of grout is left: that is how
untrimmed andamento looks by hand too. Grout width becomes the MINIMUM gap between
tiles (and the spacing between courses); the stats report the actual gaps.

## The algorithm: courses as level lines of a distance field

Recommended over the alternatives (below) because it puts edges first, makes the
course spacing exact by construction, and needs only parts that already exist in
HalftoneCuttable.

1. **Guide lines.** Find the lines the courses should follow, on a work raster:
   - *Image edges* (default): gradient magnitude after a blur, thresholded
     relative to the image's 99th percentile, with non-maximum suppression, as
     HalftoneCuttable's `features.edgePoints`. Edge pieces shorter than a few
     tiles are dropped, or every speck of noise grows its own rings.
   - *Color regions*: the boundaries between areas of the posterized image (the
     palette's nearest colors after a blur). Cleaner on photos with texture.
   - *None*: straight rows only; this degenerates to a lattice and is a useful
     test.
2. **Distance field.** An exact Euclidean distance transform of the guide mask
   (copy `edt.js`), in mm, lightly smoothed so courses round the corners instead
   of kinking at the medial axis.
3. **Courses.** Course k is the level line d = (k + ½)·P, with P = tile size +
   grout. Trace the level lines with marching squares (copy `contour.js`); its
   loops close along the raster border, so split them there into open polylines.
   Then simplify, and resample by arc length. Beyond `outline courses` rings, an
   *opus tessellatum* background switches to straight horizontal rows instead.
4. **Tiles along courses.** Walk each polyline, placing a square every P along it
   (open lines), or every L/⌊L/P⌋ on a closed loop so the ring closes evenly.
   Each tile is turned to the local tangent: the gradient of d is the course's
   normal, so no structure tensor is needed.
5. **Collisions.** Tiles are accepted in priority order: the innermost courses
   first, so the outline courses stay intact, then along each course. A tile
   closer than the grout width to an accepted tile (exact polygon distance, the
   same test the harness uses) first tries sliding up to a third of a pitch along
   its course, and is dropped if that does not clear it. Tiles that would cross
   the edge gap are dropped, as in the lattices.
6. **Filling pools.** Where the gaps left by dropped tiles can hold a whole tile
   (found from a distance transform of the empty area), place one, turned to the
   local field, if it clears every neighbour by the grout width. An option,
   default on: without it, convergence zones look patchy.
7. **Cells, colors, sections.** A tile's cell is its Voronoi cell (copy
   `voronoi.js`, clipped to the piece). The image is averaged over the cell, and
   the grout fraction comes from the two areas, so grout-aware matching and the
   pools work unchanged. Neighbours come from shared Voronoi edges; the dither
   order runs along each course in turn. Sections need a version that does not
   assume a lattice: a grid over the piece in mm, each tile in the section its
   centre falls in (seams then zig-zag along the grout, never through a tile),
   with the same measured fit and evening-out as today.

**Shapes in v1:** squares (the classical tessera). Circles need no orientation
and work on the same courses; hexagons and triangles do not run in courses, so
they would be refused with a note.

### Alternatives considered

- **Hausner's oriented CVT** (SIGGRAPH 2001): Lloyd relaxation with distances
  measured in a frame turned to a direction field, so cells become squares that
  follow edges. Beautiful with trimmed tiles, but cells vary in size and
  untrimmed tiles cannot shrink to fit them, so the result needs heavy collision
  repair and grout comes out irregular. A good later refinement step: a few
  relaxation passes on the course layout, pinned at the outlines.
- **Elber & Wolberg offset curves** (2003): the same idea as the plan's courses,
  but offsetting the guide curves geometrically. The distance-field version is
  more robust: offsets of real curves self-intersect, and level lines never do.
- **Collision packing from random seeds**: no visible courses, which is the point
  of andamento.

## Parameters (the method's Layout controls)

| Param | Default | |
| --- | --- | --- |
| Guide lines | Image edges | Image edges / Color regions / None |
| Edge strength | 0.25 | Threshold, relative to the image's strongest edges |
| Smoothness | 1 tile | Blur before edges, and smoothing of the field (in tile sizes) |
| Shortest guide | 3 tiles | Drop guide pieces shorter than this |
| Outline courses | 2 | Courses hugging each outline before the background starts |
| Background | Echo outlines | Echo outlines (*musivum*) / Straight rows (*tessellatum*) |
| Fill pools | On | Place extra tiles in gaps big enough |
| Dither | 0.3 | As now; along the courses |

A **Guides** view (beside Mosaic, Numbers, Source and Difference) draws the
guide lines and the course polylines over the image, so a person can see why the
tiles went where they did. The worker returns them as part of the plan's debug
data.

## Files

New (copied from HalftoneCuttable, standalone like the rest):
- `src/core/edt.js`: the distance transform, verbatim.
- `src/core/contour.js`: marching squares, plus a split at the raster border.
- `src/core/edges.js`: guide lines, from `features.js`'s blur, gradient and edge
  points, plus short-piece removal and the color-region boundaries.
- `src/core/voronoi.js`: clipped Voronoi cells with neighbour labels.
- `src/methods/andamento.js`: steps 2–6, using the above.

Changed:
- `src/core/sections.js`: add `sectionsByPosition(tiles, S)` for free layouts.
- `src/methods/index.js`: register the method; layouts may return `debug`.
- `src/pipeline.js`: pass `debug` through; gap statistics (min, median, 90th
  percentile) in `stats`.
- `src/app.js`, `index.html`: the Guides view; gap stats in the footer.
- `docs/architecture.md`, `README.md`: a section each.

## Tests (harness)

- **Grout:** on several images, no two tiles closer than the grout width (the
  existing `tileGaps` handles turned squares) and none crossing the edge gap.
- **Courses follow edges:** on a disc image, tiles within two courses of the rim
  are turned within 10° of the rim's tangent, and their centres sit (k + ½)·P from
  it within a tenth of P.
- **No guides = a lattice:** with Guide lines None and straight rows, the tile
  count is within 2% of the regular lattice's.
- **Coverage:** on a disc and on a photo, tiles cover at least 85% of the
  lattice's tile area; pool filling never lowers coverage.
- **Collisions keep outlines:** on two nearby parallel edges, the first course of
  each is complete; drops happen in the middle.
- **Cells:** the Voronoi cells tile the piece (areas sum to W × H) and each holds
  its tile.
- **Sections by position:** every tile in exactly one section, each section
  fitting the sheet, no tile split.
- **Determinism:** two runs give identical plans.
- **Pipeline:** a flat image of a palette color is still all that color; stock
  limits and the BOM work unchanged.

## Order of work

1. Copy `edt.js`, `contour.js` and `voronoi.js` with their HalftoneCuttable tests;
   harness green.
2. `edges.js` and the distance field, with the Guides view, before any tiles:
   checking the guides by eye early is cheap.
3. Courses and tile placement, no collisions; then collision resolution; then
   pool filling, each with its tests.
4. Voronoi cells, neighbours and order; `sectionsByPosition`; wire into the
   pipeline.
5. Params and UI, a CDP drive with screenshots on the sphere, rhino and a photo,
   then docs.

## Open decisions

1. **Shapes:** squares only in v1 (recommended), or circles too?
2. **Guide source default:** image edges, or color regions?
3. **Background default:** echo outlines, or straight rows?
4. **User-drawn guide lines** (sketching the flow by hand): skip in v1
   (recommended), or include? It is the most reliable source, but it is a drawing
   tool of its own.
