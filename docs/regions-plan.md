# Regions: implementation plan

Branch `projects-preview-regions`.

## Decisions (2026-10-20)

- **Defining:** painted, with an automatic starting suggestion to correct.
- **Effects:** color priority, and a layout method per region.
- **Count:** one subject region and the background (the rest).

## The mask (`core/regions.js`)

- A 0/1 raster in IMAGE coordinates (the longest side up to 1024 px), so it
  stays put when the piece is resized or cropped differently. A point of the
  piece is in the subject when the image pixel under it is.
- Painting: discs along a stroke (brush size in mm, converted through the
  image's place on the piece), paint or erase.
- **Suggest:** the image's most detailed area (gradient energy blurred at a few
  tiles' size, the top share kept, small specks dropped, holes closed), a
  start to correct, not an answer.
- Saved in projects as run-length text, so a project reopens with its regions.

## Color priority

- Each cell gets a weight: Subject priority (×1 to ×5, default ×2) in the
  subject, 1 elsewhere. The assignment's cost is weighted, so with limited
  stock the optimal assignment spends the scarce colors where they matter; the
  greedy one visits the subject first. Dithering is per cell and unchanged.
- Cutting (core/cuts.js) is cheaper in the subject: its Cut cost divided by
  the weight.

## A layout method per region (composite)

- The subject gets its own method and settings (in the Regions section), the
  background keeps the Layout section's. When they differ:
  1. Lay both over the whole piece; keep the subject method's tiles whose
     centres are in the subject, the background's that reach outside it
     (centre or any corner). (Built first by centres alone, which left a bare
     band at the boundary: see docs/architecture.md.)
  2. At the boundary, the subject wins: a background tile closer than the least
     gap to a subject tile is dropped.
  3. The gaps left along the boundary are filled (the course methods' gap
     filler, turned to the nearest tile).
  4. Cells, neighbours and sections are rebuilt for the whole set (Voronoi
     cells, sections by position), so colors, BOM and templates are unchanged.
- The two methods must both handle the shape (Andamento and Flow lines lay
  squares and circles).

## UI

- A **Regions** section: use a subject region; Paint / Erase, brush size,
  Suggest, Clear; the subject's method and its settings; Subject priority.
- A **Regions** view: the image with the subject tinted, where painting
  happens.

## Tests

- Mask: painting and erasing land where asked; membership through a crop; the
  suggestion finds a detailed patch on a flat field; save/load is exact.
- Priority: with scarce stock, the subject gets it; weight 1 changes nothing.
- Composite: tiles of each method only on their side; no gap below the least
  gap anywhere; the boundary filled; deterministic; the pipeline's outputs
  (BOM, sections) cover every tile.
