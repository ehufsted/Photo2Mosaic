# Photo2Mosaic

Turn an image and the tiles you have (or can buy) into a plan for a real mosaic:
which tile goes where, how many of each to have, the order to lay it in, and 1:1
templates to lay it on.

- **Tiles:** squares, hexagons, circles (penny rounds) or triangles, one shape per
  mosaic, in as many colors and sizes as you like. Enter colors by hex, or sample
  them from a photo of your actual tiles. Give a count to any type you are limited
  to; leave it blank for "as many as needed".
- **Untrimmed:** no tile is ever cut. Tiles sit on the shape's own lattice with one
  grout width between neighbours, and any that would cross the edge gap are left
  out.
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

With stock counts, **Optimal** finds the assignment with the least total color error
that never uses more of a type than you have (exactly: a min-cost flow), and places
as few tiles beyond your stock as possible. **Greedy** respects the counts too and
dithers, but is order-dependent.

## Outputs

| Button | What |
| --- | --- |
| Print / PDF… | Summary, BOM and build order; optional number map per section; 1:1 templates split across pages (they overlap 10 mm). Print at 100%: every template has a 50 mm bar to check the scale. |
| Section SVGs | One true-size template per section: outlines, numbers, registration crosses. |
| Piece SVG | The whole piece in color at true size. |
| BOM CSV | Counts per type: placed, with overage, stock, to buy. |
| Plan JSON | Every tile's position, shape and type, for other tools. |
| PNG | The current view. |

## Verify

```
powershell -ExecutionPolicy Bypass -File run-tests.ps1
```

runs the harness (`verify.html`) in headless Chrome or Edge and prints every check;
`-Only core.lattice,pipeline` runs a subset. Or open
<http://localhost:8080/verify.html>. With node or deno available, `node run-tests.mjs`
does the same.

The structure (layers, the method registry, the DOM-free harness) follows
HalftoneCuttable; `docs/architecture.md` has the invariants.
