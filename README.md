# Photo2Mosaic

Turn an image and the tiles you have (or can buy) into a plan for a real mosaic:
which tile goes where, how many of each to have, the order to lay it in, and 1:1
templates to lay it on.

- **Tiles:** squares, hexagons, circles (penny rounds) or triangles, one shape per
  mosaic, in as many colors and sizes as you like. Enter colors by hex, or sample
  them from a photo of your actual tiles. Give a count to any type you are limited
  to; leave it blank for "as many as needed".
- **Tiles from the image:** *From image…* in Tiles extracts N colors from the
  picture (k-means in OKLab, repeatable) and makes a tile type of each, replacing
  the set or adding to it: a starting palette, or a shopping list to match real
  tiles against. *Allow for the grout* picks each tile so that, mixed with its
  grout as the eye sees it, it looks like the image's color; colors no tile can
  show over that grout are marked. *Suggest a grout color too* picks the grout
  that lets those tiles come closest to the image, and of grouts about as good
  (within 0.5 ΔE), the one closest to the tiles, so the grid of joints shows
  least; *Greys only* keeps to neutral grouts. The dialog compares it with your
  current grout, and *Use these colors* sets both.
- **Untrimmed by default:** no tile is cut unless you ask for halves (*Cut
  tiles*, below). Tiles sit on the shape's own lattice with one grout width
  between neighbours, and any that would cross the edge gap are left out.
- **Grout counts:** from a distance the eye mixes each tile with the grout around
  it, so colors are matched on that mix, not on the tile alone. The app tells you
  when the grout puts part of the image out of reach (a black area over light
  grout, say).
- **Plan:** a bill of materials with breakage overage and what to buy; sections
  (mesh sheets) that never split a tile, each with its own counts; a number map;
  and true-size templates, mirrored if you work face-down. Print them, or save
  them as a PDF, from one printable page.

## Run it

No install. From this folder:

```
powershell -ExecutionPolicy Bypass -File serve.ps1
```

then open <http://localhost:8080/>. (Any static server works; the page only has to
be served over HTTP, not opened as a file.)

## Methods

- **Regular lattice:** one size, every grout line the same width. *Dither* passes
  each tile's color error on to its neighbours, so a small palette reads as more
  colors from a distance. *Running bond* offsets alternate rows of squares.
- **Mixed sizes:** larger tiles where the image is flat, the smallest where it is
  detailed. A larger size is only used if its grout lines up with the smallest
  (L = n·s + (n − 1)·g for squares), and the note says which grout width would make
  a size fit. *Flatness* is how uniform an area must be; *Color slack* is how much
  worse a large tile's color may match than a small one's. Squares and triangles
  only.
- **Andamento (follow outlines):** courses of tiles that run parallel to the
  outlines in the image, as in classical mosaics. The outlines are its edges, or
  the boundaries between areas of different tile colors (*Guide lines*). The first
  course hugs each outline and the rest echo it outward, or switch to straight
  rows after *Outline courses* (*Background*). *Edge strength*, *Smoothness* and
  *Shortest guide* decide which outlines count.
- **Flow lines (follow the grain):** evenly spaced courses along the direction
  the image runs everywhere: hair, fur, water, wood, brushstrokes. Where the image
  changes less than *Flat below* (a share of its strongest edge), rows run at
  *Angle in flat areas*. *Field smoothing* chooses between following fine detail
  and only the main forms. *Courses*: **Follow the field** makes every course a
  flow line; **Parallel to main lines** keeps a few main flow lines (*Main lines
  every*, default 6 pitches) and lays the courses parallel to them a pitch apart,
  which packs more tiles (on the test images 81-85% of a lattice's, against
  65-80%) but follows the grain less closely between main lines (5-10° off it
  on average, against under 1°) and leaves a seam where courses from the two
  ends of a main line meet.

Andamento and Flow lines lay squares or circles, turned to their courses, and
still never cut a tile. Where courses converge or curve tightly, a tile that does
not fit is moved along its course or left out, and gaps big enough for a tile are
filled (*Fill gaps*). *Least gap* (default 75% of the grout) is how close tiles
may come on tight curves, where a square's corners bulge toward the next course;
straight courses get the full grout. The footer shows the gaps actually laid
(smallest / median / 90%), and the **Guides** view shows the outlines found and
the courses followed. Both read best when a feature is several tiles across: use
smaller tiles or a larger piece for a busy image. On a dark image, a dark grout
matters as much as the layout: at 10 mm tiles and 3 mm grout, the grout is 40% of
what the eye sees.

**Cut tiles** (squares; off unless asked for). Simple cuts only: a square cut
in half diagonally (two right triangles) or straight across (two rectangles).
Every cut line is a full grout joint, so each half is nipped a little smaller
than a tile snapped in two (the printout gives the sizes, and the templates show
every piece true to size); the BOM counts two halves per tile and says how many
to cut each way.
- *Cut tiles in half where it helps* (Regular lattice, Mixed sizes): a tile is
  split where two halves of different colors match the image better than one
  tile by more than *Cut cost* (default 1 ΔE). Cuts gather along edges.
- *Half tiles along the border* (aligned square lattices): where at least half
  a pitch of the piece is left over, a strip of halves fills it, so the margin
  is never more than a quarter pitch beyond the edge gap.
- *Fill gaps with half tiles* (Andamento, Flow lines): after whole tiles, halves
  fill what is left, aligned with the courses: first in line with a course (a
  short tile in the row), then in the gaps between, turned to the nearest
  course. *Diagonal halves in gaps* allows triangles too, after straight halves.

With stock counts, **Optimal** finds the assignment with the least total color error
that never uses more of a type than you have (exactly: a min-cost flow), and places
as few tiles beyond your stock as possible. **Greedy** respects the counts too and
dithers, but is order-dependent.

## Views

Mosaic, Numbers (each tile's type number, as on the templates), Source,
Difference (ΔE per tile), Guides (the outlines and courses the course methods
followed) and **Distance**: the mosaic at the size it would look from across
the room (0.5-20 m), beside the image shrunk the same way. It assumes you sit
0.6 m from a 96 dpi screen, so that one screen pixel is about what the eye
resolves; the hint says from how far the tiles merge into color.

**Regions** shows the subject region over the image; paint it there.

**Projects**: *Save project* writes the image (its original file) and every
setting, the subject region included, to a `.p2m.json` file; *Open project*
restores them and rebuilds the same plan.

## Subject region

Mark the part of the image that matters most (*Use a subject region*). It
starts from a suggestion, the image's most detailed area, which you correct
with the Paint and Erase brush in the Regions view (a finger works too);
*Suggest* starts over and *Clear* empties it. *Undo* (or Ctrl+Z in the Regions
view) takes back the last 20 strokes, Suggests and Clears. The region is held in image pixels, so it stays on the
subject when you resize or recrop the piece.

- **Subject priority** (×1-×5): a color miss in the subject costs that many
  times one outside. It matters with limited stock: the scarce colors go to the
  subject first. Cut tiles are cheaper there too.
- **Subject layout**: the subject can be laid by another method than the rest,
  for example Andamento around a figure on a plain lattice background. Where
  the two meet, the subject's tiles win, background tiles that clear them stay,
  and the gaps left are filled where a tile fits.

## Outputs

| Button | What |
| --- | --- |
| Print / PDF… | Summary, BOM and build order; optional number map per section; 1:1 templates split across pages (they overlap 10 mm). Print at 100%: every template has a 50 mm bar to check the scale. |
| Section SVGs | One true-size template per section: outlines, numbers, registration crosses. Several sections come as one ZIP. |
| Piece SVG | The whole piece in color at true size. |
| BOM CSV | Counts per type: placed, with overage, stock, to buy. |
| Plan JSON | Every tile's position, shape and type, for other tools (`format`, `version` 1). |
| PNG | The current view. |

## Verify

```
powershell -ExecutionPolicy Bypass -File run-tests.ps1
```

runs the harness (`verify.html`) in headless Chrome or Edge and prints every check;
`-Only core.lattice,pipeline` runs a subset. Or open
<http://localhost:8080/verify.html>. With node or deno available, `node run-tests.mjs`
does the same.

```
powershell -ExecutionPolicy Bypass -File run-ui-tests.ps1
```

drives the app itself (with its worker) in headless Chrome: every method and
view, the region brush and Undo, the downloads, a project round trip, Reset,
and the timings of a large job (`tests/ui.js`).

`build-zip.ps1` rebuilds `photo2mosaic.zip` (the app as one download) from the
last commit.

The structure (layers, the method registry, the DOM-free harness) follows
HalftoneCuttable; `docs/architecture.md` has the invariants.
