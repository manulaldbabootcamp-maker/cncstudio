# Change Log

Running record of what was added, changed, or removed. Newest first.
Each entry names the commit so anything here can be found in `git log`.

---

## The default profile was a test fixture  (5b4a839)

### Fixed
- **A fresh install posted for the 2023 sample machine, not for the router.**
  `PO.DEFAULT_MACHINE` exists to reproduce `Sides_manav.tap` byte for byte and
  is a test fixture; `PO.ENROUTE_CURRENT` is the machine as the driver is set up
  now. The app defaulted to the fixture, so a posted job rapided to an absolute
  safe Z of 1.1875 and plunged the whole way to full depth at F20 with no
  lead-in, then went straight to F217 with the cutter fully buried - a burnt
  entry mark and a bit that walks for the first half inch. Comparing a shop file
  against EnRoute's own output for the same parts showed both symptoms, and both
  come from that one setting: EnRoute lifts 0.35 (Z Lift 0.1 above 1/4 stock)
  and ramps on for 1 in. The default is now `ENROUTE_CURRENT`.
  - Changing the default alone would have fixed nothing already installed:
    `loadSettings()` merges saved settings OVER the defaults, and every machine
    has the old profile sitting in `localStorage`. Settings now carry
    `settingsV` and `migrate()` moves them once, on load. It replaces the
    profile ONLY where it is still the old default untouched - `zLift` blank,
    no ramp, `safeZ` 1.1875, both format boxes off - so a machine somebody has
    deliberately set up keeps what it has. Bed size and line ending are never
    taken from the preset. A log line records it when it fires.
  - `DEFAULT_MACHINE` stays, and stays reachable from the **Legacy** preset.
    The byte-identical goal needs something to be identical to.

---

## Moving a cut grid about, and a drop on the bed  (cc85e46)

### Added, same round
- **A polygon snaps shut on its first point.** Closing meant clicking within 4
  device pixels of it - and zoomed in, which is when anyone draws carefully,
  that is a smaller target than the snap radius itself. Miss and you got
  another point, with nothing on screen saying which had happened. The first
  point is now fed to the snapper as an endpoint, so the cursor grabs it from
  the usual distance and the close test matches exactly; a green ring marks it
  once the outline could close, filled in while the cursor is on it. Only the
  FIRST point is offered - the previous one would pull a new point back onto
  the last and lay down a zero-length side. With object snap off, the old pixel
  test still stands.
- **The nine points.** A 3x3 picker in the properties panel, numbered the way
  they sit on a numpad to match the Ctrl+numpad corner keys: 1 is the
  bottom-left corner, 5 the centre, 9 the top-right, the even numbers the
  middles of the four edges. X and Y are the coordinates OF the chosen point,
  so a part is placed by the corner or edge it has to line up with - pick 6,
  type X, and the right edge goes there. The choice is remembered. A small
  amber crosshair on the drawing shows which point is being read.
  - X and Y also now move the **whole selection** together. They used to set
    every selected part's own `x`, which stacked twenty parts on top of each
    other, and "x" meant the bottom-left of a rectangle but the centre of a
    circle - the same number, two different places.


### Fixed
- **Rotate turned each part on its own axis, not the selection.** Select a
  24 x 18 cut grid, hit 90 degrees, and it came out a 42 x 42 cross of lines:
  every row line pivoted about its own middle, so a 24 in line lying across the
  grid became 24 in tall. `rotateSel` now turns the whole selection about the
  selection's centre, and does it with the exact transform - `worldLoop` is
  `R(rot)*p + (x,y)`, so turning by d about C gives `rot+d` and
  `(x,y) -> R(d)*((x,y)-C)+C`. The old code re-centred each part on its new
  bounding box, which drifts: the bbox of a rotated shape is not the rotated
  bbox. One part on its own still spins where it stands.
- **Merge kept one cell of a cut grid and threw the rest away.** 23 lines in,
  one 6 x 6 square out. Merge divides material with cut lines and keeps the
  biggest piece - but a grid is *all* cut lines, so there is no material to
  divide and no piece to pick. When nothing in the selection is closed, the
  lines now chain instead; every inch of cut line survives and the grid stays
  24 x 18. The old "these do not all meet" message went with it: a grid's lines
  do meet, at crossings where four ends share a point and no single line can
  take them all.
- **`keys` was never deep-merged from saved settings**, so a new key setting
  read back `undefined` for anyone who had used the app before. Merged like
  `machine`, `tabs` and `laser` already were. Found by the new test, not by
  reading the code.

### Changed
- **A typed shortcut waits 250 ms, not 600.** R for a rectangle felt like the
  app had missed the key. 250 still finishes RO or REC at speed, and
  Settings > Keyboard tunes it per operator (floor 60 ms - any lower and C runs
  before CHA can be typed at all).
- `R` and `RECT` are aliases for Rectangle. The toolbar button advertises the
  shortest alias it has, so it now reads **Rectangle (R)**.

### Added
- **The drop.** The left panel takes the size and position of the offcut
  actually clamped to the bed, drawn in amber over the bed grid, with a Fit
  button that takes it from the selection. It changes no program: the machine
  still works in bed coordinates. It is there because parts laid out on an
  empty bed and then cut on a drop is how a sheet gets ruined.
- **Ctrl + numpad 1 3 7 9 puts the selection in that corner** of the drop, or
  of the bed when there is no drop - the pad's own corners, where the corners
  are. The whole selection moves as a block, so the parts keep their spacing.
  Read from `e.code`, because with Num Lock off the pad sends End and PageDown.

### Tested
- 16 suites green, and 16 new headless assertions: the grid's size and total
  cut length across a quarter turn, four quarter turns back to where it
  started, the same across a merge, the corner keys against both the bed and a
  drop, a drop refused until it is ticked and given two sides, and a project
  saved before drops existed still opening.

---

## Holding bridges are a square step  (c7c7ba3)

### Fixed
- **The bridge shape was wrong.** EnRoute steps straight up at the contour
  feed, runs across the bridge at that height, and plunges straight back down -
  four lines, nothing interpolated. Ours ramped up to a flat top and back down,
  with the Z riding on the cutting moves. Measured from a fresh export and now
  reproduced byte for byte (`test/bridge_test.js`).
- **The bridge was the wrong length.** The raised span is the bridge length
  plus the tool diameter, so the material left standing is the length asked
  for. A 0.5 bridge with a 0.25 cutter keeps the tool up for 0.75.
- **A bridge as tall as the stock was posted anyway.** The tool would ride over
  the material for the whole span and the part would come out still attached.
  Refused now, with the reason.

### Added
- **Bridges can be placed by hand.** `at` takes a list of distances along the
  path to the centre of each bridge; with none given they are spread evenly and
  kept off the seam. EnRoute's are wherever the operator put them - the
  reference file has four a quarter of the path apart, but 8.239 in along it
  from the seam rather than half an interval. **There is no UI for this yet:
  the post accepts the list, the screen cannot set it.**
- The bridge marks on the canvas are planned with the real tool and stock now,
  so what is drawn is what gets cut.

### Note
`tapfiles/LIBRARY.md` claimed bridges were a cubic smoothstep, fitted to
0.00006 in across 180 of them. True - of the pre-2025 archive, which is the old
spindle configuration. Corrected there, with the old shape kept on record for
reading old programs.

---

## EnRoute's real pass depths, date stamp and seam  (acdb889, 2eaf0ee)

Found by reading the shop's whole TAP archive - 5598 programs copied off the
EnRoute PC - and diffing a fresh EnRoute export of a 24x36 plate against ours.

### Fixed
- **Pass depths were unequal.** The cut-depth field is a *maximum*, not the
  step. EnRoute divides the stock into equal bites - `N = ceil(total/field)`,
  `step = total/N` - so 0.22 stock at 0.125 is two bites of 0.11 landing
  exactly on Z0, not 0.125 and a 0.095 scrape. We stepped by the field
  literally, leaving a short last bite on any thickness that does not divide
  evenly and an extra pass through bare bed when cut-through was on. Proved on
  77,159 ladders in the archive: 98.2% equal steps, 87.6% ending on Z0.
- **The date stamp padded the hour.** `3:50:15 PM`, never `03:50:15 PM` - this
  alone broke byte-identity on every job posted before 10am.
- **The seam sat wherever we decided.** It was the midpoint of the longest
  straight edge, a rule with no basis. EnRoute has no rule: the start point is
  set by hand, part-way along a straight edge, because plunging and retracting
  at a corner marks the part. Now an explicit start point is honoured exactly
  wherever it lands, and failing that the seam goes to the middle of the
  longest straight run - never to a vertex. Honouring an explicit start needed
  `G.startLoopAt` to find the nearest point *on* an arc and split it.
- **Overlapping lines on DXF export** (d57a012). Two parts sharing an edge each
  carried it and RDWorks cut both - double time, melted kerf on acrylic.
  `G.dedupeOverlaps` drops whatever an earlier segment already covers. On by
  default, with a toggle in the laser settings; the export says how much it
  removed.

### Added
- `test/zdepth_test.js` - sixteen ladders copied from real programs with their
  source file named, plus the invariants.
- `test/seam_test.js` - the 24x36 reference, byte-identical, plus the seam rule
  itself. Both older golden tests pass the seam in by hand from the reference
  file, which is exactly how the bug survived a green suite.
- `tapfiles/LIBRARY.md` - the archive written up: dialect, the real tool table,
  bed extents, the bridge profile. The archive itself is gitignored (72 MB of
  customer-named files); the findings are not.

### Still open
Bridges are still a trapezoid of my own invention - EnRoute's is a cubic
smoothstep. Waiting on programs 2 and 3 from `tapfiles/ENROUTE-REQUESTS.md`.

---

## Array spacing edge to edge, and automatic dimensions

### Added
- **Auto dimensions** (Measure tab). One click puts each part's overall width
  and height, every arc radius (equal ones said once, "8X R .275"), and each
  hole's diameter and centre position from the left and bottom edges on the
  drawing - selected parts, or all. Ordinary dimensions: they ride with the
  part, follow a resize and the mm switch, print in the PDF, are never cut.
  A second click replaces the set; **Clear auto dimensions** removes only these.
- **Array: edge-to-edge gap beside centre to centre.** Type either; the other
  follows from the selection's width or height.

### Fixed
- Array spacing read the fields as inches even in mm mode.
- An array whose copies would overlap is refused instead of made.

---

## A part inside another part can be picked

### Fixed
- **Clicking a small part inside a bigger one picked the bigger one.** The click
  took the topmost part in the list, so a plate drawn after the part sitting in
  it covered that part: every click inside moved the plate. Now a line within
  reach wins (the nearest), and otherwise the smallest part the point is inside.

---

## Copy and paste parts between design tabs

### Added
- **Ctrl+C / Ctrl+V for parts, across tabs.** The clipboard belongs to the app,
  so parts copied in one design paste into any other. Pasted into a different
  design they land at the same spot; pasted back into the same design each
  paste steps 1 in up and right, as Duplicate does. Dimensions tied to the
  copied parts come along; groups get fresh names so they do not merge with the
  other design's groups. One undo takes a paste back.

---

## Dimensions stay with their part; no blue text on multi-select

### Fixed
- **Placed dimensions follow their part.** They were bare points on the bed, so
  moving a part left its dimension measuring empty space. Each end is now tied
  to the part it was placed on (as a fraction of the part's size, in its own
  frame): it follows moves, turns and resizes. Dimensions placed earlier are
  tied to whatever they sit on when the drawing is next shown.
- **Dimensions can be deleted.** Click one with the select tool (it turns
  white), press Delete or the Delete button. Deleting a part deletes its
  dimensions. Before, Delete only worked with the mouse hovering exactly on the
  line and nothing else selected.
- **No blue highlight when selecting several parts.** Shift/Ctrl-click in the
  parts list was also the browser's text selection. The app no longer
  highlights text; typing and copying in boxes still work. Ctrl-click now adds
  to the selection as Shift-click does.

---

## Picture tracing: centre lines, noise, uneven light, gaps; SVG import

### Added
- **Trace as lines.** A drawing made of lines traced as two outlines per line
  (one each side of the pen stroke) and was cut twice. "Lines" mode thins each
  stroke to one pixel (Zhang-Suen, then the corner pixels it leaves) and cuts
  once down the middle, on the line. Junctions stay junctions; spurs are
  trimmed; drawn circles come back closed, with arcs.
- **Close gaps up to** - a broken or faint line is bridged end to end.
- **Smooth out noise** (light blur) and **Uneven lighting / shadows** (each
  pixel compared with the paper around it instead of one level for the page).
- **Set size from two points** - click two points on the picture, type the real
  distance; the picture is scaled about the first point.
- **Duplicates dropped** - the same outline twice (fill and stroke, a pasted
  copy) is cut once.
- The preview shows exactly what will be traced (red = the cut line in Lines
  mode). Trace settings are remembered for the next picture.
- **SVG import** (`src/svg.js`): paths (all commands, relative, run-together arc
  flags), rect (rounded), circle, ellipse, line, polyline, polygon, group
  transforms. Real size from the page's width/height/viewBox (in, mm, cm, pt;
  plain numbers 96 to the inch), turned right way up. Circles come in as true
  circles; other curves within 0.0005 in, with arcs fitted back. Text, <use>
  and embedded pictures are named and left out.

---

## Pictures (PNG / JPG): place to draw over, or trace into parts

### Added
- **Open / Import takes .png, .jpg, .jpeg.** The picture dialog sets its real
  size (height follows width), position and fade. Place it to draw over by
  hand - it sits under the drawing and is never cut - or **Trace outlines**.
- **Tracing** (`src/trace.js`): ink from brightness (clear PNG pixels count as
  paper), automatic threshold with a slider and live black/white preview,
  "light shapes on dark", specks under a size ignored. Edges are followed
  between pixels, simplified, and round runs fitted as arcs. Outlines come in
  cut outside, holes cut inside, islands in holes outside again.
- The picture is saved inside the .cncjob. Command `PIC` reopens the dialog to
  resize, hide or remove it.

---

## DXF files from other CAD programs import

### Fixed
- **Old-style POLYLINEs are read.** POLYLINE + VERTEX + SEQEND (older AutoCAD
  and many converters) was skipped entirely, so a panel sent from another shop
  came in with no outlines and a message to re-export it. Bulges, closed flag
  and the drawn-from-below plane are handled as for LWPOLYLINE; 3D meshes are
  named and left out.
- **SPLINEs follow the true curve.** They were joined control point to control
  point - the frame the curve is pulled towards, not the curve. Now evaluated
  as NURBS (knots and weights) and split until every chord is within 0.0005 in.
  Fit-point-only splines pass through their fit points.
- **ELLIPSE is read** (full or partial), within 0.0005 in.
- **Text, dimensions, hatches** are counted as notes: mentioned in the import
  message, no longer listed as missing geometry. Block references (INSERT) are
  still named; the message no longer says to re-export - Import anyway brings
  in the rest.

---

## Size several parts at once

### Added
- **Same-kind fields for a multi-selection.** Select several rectangles and
  Width, Height and All corners R set every one of them; circles get Radius
  and Diameter, ellipses Radius X/Y, closed polygons All corners R. Values the
  parts disagree on show as "mixed". Each part keeps its own position.
- **Size: Each part on its own.** With the box ticked, Width / Height / Scale
  resize every selected part about its own corner instead of the selection as
  one block - the way to resize a sheet of DXF paths. Off by default.
- Fillet and Chamfer already applied to every selected rectangle and polygon.

---

## A box round a multi-part selection

### Added
- **Selection box.** With two or more parts selected, a dashed blue box is
  drawn round all of them, with its overall width (top) and height (right).
  Dragging from anywhere inside it - the gaps between parts included - moves
  them all together. Ctrl+drag still starts a new selection box. Display only;
  nothing posted changes.

---

## Typed shortcuts run without Enter

### Changed
- **No Enter after a shortcut.** A typed alias runs the moment nothing longer
  starts with it (EL, UNI, SC), and after a 0.6 s pause when something could
  (C waits for CO / CHA). Enter or Space still run it at once; coordinates
  (12,5) still wait for Enter. Settings > Keyboard has a checkbox to turn it
  off. On by default - the operator asked for it.

---

## Several designs open at once

### Added
- **Design tabs** under the toolbar: one tab per open design, `+` for a new
  one, `×` to close (asks first if it has parts). Each keeps its own parts,
  undo history and zoom. **New design** opens a tab instead of clearing the
  job; **Open** puts a project or DXF in a new tab, or in this one if it is
  still empty. **Import into this design** (File) adds a DXF to the design
  showing, as Open used to.
- **Simulate asks which design**: a Design picker beside the Simulate button.
  Any open design can be simulated without switching to it.

---

## Toolbar in tabs, with names and shortcuts

### Changed
- **The top bar is grouped into tabs**: File, Draw, Modify, Combine, Measure,
  Snap, Output. One group shows at a time, in a second row. A row of 37 bare
  icons was hard to read; each button now says what it does, with its shortcut
  in brackets - read from the live alias table (or the single key in direct
  mode), so a changed alias shows on the button. The last tab used is
  remembered. Export TAP stays on the top row. New **Merge into one part**
  button in Combine (was only on J). Element ids unchanged.

---

## A big DXF lagged on every mouse move

### Fixed
- **Half a second per mouse move with a 688-part DXF** (jannelle1 export.dxf,
  3600 lines and arcs). Profiled: every redraw ran `holeParents`, which
  recomputed each plate's bounding box once per hole - holes x plates box
  computations a frame. Boxes are now worked out once. The redraw also rebuilt
  every part's toolpath each frame; `toolpathOf` now caches per part, keyed on
  the part and its tool, so an edit rebuilds only what changed.
  Mouse move 420 ms -> 55 ms (headless, software rendering); redraw 533 -> 149.

---

## Playful fonts for kids' stencils

### Added
- **Round, chunky fonts in `fonts/`**: Comic Sans Bold, Cooper Black, Kristen, Snap, Showcard Gothic, Gill Sans Ultra Bold, Berlin Sans Bold, Jokerman, Ravie, Curlz, Tempus Sans, Eras Bold, Segoe UI Black. Each loads with nothing
  missing and, with Bridges ticked, leaves no loose middle in A-Z, a-z, 0-9.
  Bauhaus 93 was tried and dropped - its bridges fail.

---

## Stencil bridges for text

### Added
- **Bridges** in the Text box (off by default, width 0.05 in). Cut a letter
  out and the middle of an A, O or R drops. `REGION.bridgeGaps` puts a gap
  straight up and straight down from every hole, through the stroke;
  `fillOutline` takes the gaps out of the ink. Grid-checked exact; no hole
  left in any shipped font except Mistral, which fails and falls back with a
  toast. Stencil needs none - it is bridged already.

---

## Cursive joins are not cut through

### Fixed
- **Overlapping letters are fused into one outline** (`REGION.fillOutline`).
  Split at every crossing, keep pieces with ink on one side only (nonzero
  rule), chain them. Checked on a grid against the font fill: 0 mismatches.
  Block fonts have no crossings and are left exactly as before.
- Still open: Mistral and Script MT Bold fall back unfused (two letters share
  an exact collinear edge; parallel edges are not split yet).

---

## Cursive fonts

### Added
- **Cursive fonts in `fonts/`**: Brush Script, Freestyle Script, French Script, Edwardian Script, Kunstler Script, Vivaldi, Vladimir Script, Palace Script, Mistral, Monotype Corsiva, Lucida Handwriting, Lucida Calligraphy, Bradley Hand, Segoe Script (and Bold), Segoe Print (and Bold), Script MT Bold, Pristina, Rage Italic, Matura Script, Gabriola, Ink Free. Each loads and outlines A-Z, a-z,
  0-9 with nothing missing. In most of them joined letters overlap (Brush
  Script: 7 overlapping pairs in "Hello world"), and the text is not unioned,
  so an outline cut also cuts across each join. Monotype Corsiva does not
  overlap.

---

## Bold English fonts

### Added
- **Bold English fonts in `fonts/`** for the Text box (Load .ttf): Arial Bold,
  Arial Black, Calibri, Segoe UI, Verdana, Tahoma, Trebuchet, Times New Roman,
  Georgia and Consolas Bold, Impact, and Stencil, whose bridged letters keep the
  centres of A, O and R attached when cut out. Copied from Windows; each
  checked to load and outline A-Z, a-z, 0-9 with nothing missing.

---

## Box select over a part

### Added
- **Ctrl+drag always draws a selection box**, even starting on top of a
  part. A plain drag that starts inside a closed part grabs and moves it, so a
  box could never begin inside a plate to pick the circles on it. Parts fully
  inside the box are selected; plain drag and Shift behave as before.

---

## A plate and its holes are one part

### Changed
- **Merge makes one part that carries its holes.** Grouping a plate with its
  circles (the previous fix) still left three parts: three lines in the list,
  and rotating the plate turned each shape about its own centre, so the
  circles stayed where they were. A part now has `holes` - ordinary shapes (a
  circle stays a circle) placed in the part's own frame. Merge welds what
  touches as before; whatever lies inside the result becomes its holes. With
  nothing touching, the outermost closed shape takes the ones inside it. A
  closed hole drawn as an outside cut is switched to inside. Holes a welded
  part already carried are carried over. A shape outside every part is left
  alone. One Undo reverts the whole merge.
- The holes move, rotate, copy, array, scale, mirror and nest with the part;
  they draw, snap, and go to the TAP, DXF and PDF like any other cut.
  `worldLoop` is still the outline alone, so the edit tools are unchanged;
  output goes through `expandShapes()`.
- **Ungroup (Ctrl+Shift+G) on a part with holes** lets them go as parts of
  their own, where they are, for editing one by one. The Properties panel
  shows how many holes a part carries.
- Replaces the grouping added in the two entries below.

### Tests
- Smoke (325): four loose sides and two circles merge into one part, one line
  in the list, holes where drawn; a closed plate takes the circles inside it
  and leaves one outside alone; rotating turns the holes with it; the TAP cuts
  all three; Ungroup gives them back; welding a part with a hole keeps it, and
  one Undo restores both.

---

## Merging a plate deleted its holes

### Fixed
- **"Merge into one part" removed the circles inside a plate.** Merge welds
  the selection into one solid, and a hole sitting inside the plate is inside
  that solid - the union swallowed it, and the plate came out with no holes.
  A shape that touches nothing else in the selection now has nothing to weld
  to and is left exactly as drawn (still a circle, still cut inside); the
  shapes that do touch are merged as before, and everything comes out in one
  group so the plate and its holes move together.
- **A closed plate and its holes would not merge at all** ("do not touch -
  nothing to merge"). With nothing touching there is nothing to weld, but the
  operator still wants one part; here that is a group. Merge now groups them,
  each shape kept as drawn, and says so.

### Tests
- Smoke (316): four loose sides and two holes merge into one closed 10 x 6
  plate, both holes kept as inside-cut circles, all three in one group.

---

## The laser cut the same edge again

### Fixed
- **Duplicate edges in a DXF were imported, and cut, every time they
  appeared.** A lid exported after importing a 3D file had each hole three
  times and an outline built from polylines that ran along an edge and straight
  back - the laser retraced all of it. The importer now keeps the first of
  every identical edge (either direction; an arc is told from the other half of
  its circle by its midpoint): an identical loop is dropped, a polyline that
  retraces itself goes back to the open pile and is rechained without its
  copies, and an open path that runs over an edge already drawn keeps the rest
  of itself. That file now comes in as one closed outline and two holes, 35
  duplicates removed. Two parts drawn sharing an edge are left as they are -
  that is a design, not a duplicate. The count goes in the import message and
  the Activity log. A file with no duplicates imports exactly as before.

### Tests
- `test/dxf_test.js` (27): a circle three times is one, stacked outlines in
  either direction close as one with the right area, an arc and its copy stay
  one open arc, two halves of a circle are both kept, a self-retracing polyline
  becomes one open path, squares sharing an edge stay two squares.

---

## A 3D DXF said nothing and came in wrong

### Fixed
- **Arcs and circles drawn "from below" landed mirrored across X = 0.** CAD
  stores an arc in its own plane; a normal of 0,0,-1 - common after a mirror -
  is the same flat drawing seen from underneath, so x runs the other way. The
  importer ignored it: a bypass-valve lid's hole at X 2.25 came in at X -2.25,
  and its corner arcs sat 8 in off the part, so the outline never closed.
  Circles, arcs and LWPOLYLINEs now take the normal into account (an arc's
  angles become 180-t and it runs clockwise; a polyline's bulges turn over).
  The same lid now comes in as 15 closed outlines instead of 14 plus 17 loose
  pieces.
- **Vertical edges came in as zero-length lines.** A 3D model's edges that
  run straight up in Z have the same X and Y at both ends. They are left out.

### Added
- **The importer says what it could not use.** A 3D file (geometry at more
  than one height, vertical or sloping edges, arcs on a tilted plane) or
  entities it cannot read (ELLIPSE, INSERT, ...) now stop the import with a
  dialog naming each one and the fix - export a flat 2D view with curves as
  arcs. Import anyway or Cancel; Cancel changes nothing. All of it goes to the
  Activity log. An ordinary 2D drawing imports with no question, exactly as
  before.

### Tests
- `test/dxf_test.js` (19, in `npm test`): flat files report nothing (the
  30-part sample included), a flipped circle, arc and bulged polyline land
  right, a rounded rectangle with one flipped corner closes with the right
  area, 3D content is counted, skipped entities are named, mm still converts.

---

## A grid the laser cuts once

### Added
- **Cut grid** (toolbar, beside Array; command `GR`). A grid drawn as
  rectangles side by side puts two edges on every shared line, and a laser
  cutting on the line goes over it twice and burns the film. The grid is laid
  out instead as full-length lines - one per row boundary, one per column
  boundary - each an open path cut **on the line**, no tool offset. Each line
  is cut exactly once.
  Column widths and row heights are typed as a list: `4x6` for four of 6,
  `6, 6, 4` for sizes one by one, or both mixed. Start X/Y place the bottom-left
  corner; the lines come in as one group. A span that is not a number is
  refused with the reason - `parseFloat` would have read a half-typed `4x` as 4.
  Nothing existing changes: drawings without a grid post exactly as before.
- One pass per line also needs the tool's pass depth to be at least the
  material thickness; otherwise the cut is split into depth passes as usual.

### Tests
- Smoke covers the grid (313): line count, one segment per line, no two lines
  on top of each other, on-the-line open paths, one group, mixed spans sized
  right, TAP generates, and a bad span draws nothing.

---

## A size you can type, and tabs that hold the part in the sheet

### Added
- **Holding tabs (bridges).** A part cut right through comes loose before the
  program ends, lifts on the cutter and in acrylic it breaks. On the passes that
  go deeper than the tab, the tool now **ramps up** to leave a set thickness of
  material standing for a set length, then ramps back down — a 1:3 slope either
  side, never a vertical hop at feed rate. Tabs are spread evenly **by arc
  length** and offset half an interval from the start of the path, so none lands
  on the seam where the cut begins and ends.
  Settings carries the job defaults (off, 4 tabs, 0.3 in long, 0.03 in thick);
  any part can say yes or no for itself in its Cut panel; a part cut *on* the
  line never gets one. A path too short for the tabs asked for is **reported in
  the job panel and cut free**, not chewed up. Tabs draw on the toolpath in blue
  and are counted in the job stats.
  **With tabs off, not one byte of the posted program changes** — which is what
  the EnRoute reproduction depends on.
- **A Size box on every selection.** Width, height, a scale factor and ×2 / ÷2,
  scaling the whole selection about its lower-left corner.

### Fixed
- **Text could not be made bigger.** A rectangle had Width and Height fields; a
  path had none — and letters from a font, traced regions and boolean results
  are all paths, so the only size shown was a read-only line of text. A 1 in cap
  height could never be changed to 6 in.
- **"Edit text…" vanished once the text existed.** It was offered only for a
  single selected shape, but clicking a letter selects the whole group. Any
  selection that is one text group now gets it.
- **Cap height and letter gap ignored the unit setting**, as did **Cut-through**:
  all three were labelled "in" and read with `parseFloat`, so a millimetre value
  was taken as inches.
- **An empty text result said nothing useful.** It now names the characters that
  were not in the font and says a `.ttf` can be loaded, and logs it — a character
  pasted from Character Map used to toast five words and leave no trace.

### Tests
- `test/tabs_test.js` — 22 assertions: tabs off change nothing, a tab ramps
  rather than hops, every pass deeper than the tab gets one, on-the-line and
  per-part overrides, refusal with a reason, and the plan's own geometry.
- Smoke covers the Size box and the tab rules (305).

---

## Everything in the repo, so a clone is the whole job

### Added
- `tapfiles/` **moved into the repo** from the directory above it, where it was
  never tracked: EnRoute's output beside ours for the same part, the DXFs, and
  the screenshots behind past investigations.
- `fonts/` — the six Nirmala UI weights and the `.ttc` they came from, for
  Devanagari and the Om symbol.
- `tools/extract_ttc.js` — splits a `.ttc` collection into loadable `.ttf`
  files. The parser stops at the first font in a collection, so without this only
  one weight of Nirmala is reachable; the script had existed only in scratch.
- `CLAUDE.md` — the working agreements, the north star, and what is still open,
  for a session that starts on another machine with no history.
- README gains **Moving to another PC**, including the one thing the repo cannot
  hold: the settings, which live in local storage and travel by Export/Import.

### Changed
- `.gitignore` now keeps out only what is rebuilt — `node_modules`, the generated
  bundle, installer output. Reference material, fonts and screenshots are
  tracked on purpose.


## A circle that met a line came back pointy

### Fixed
- **Drawing a line across a circle and merging the two deformed the circle.**
  Half a 6 in disc must measure 12 x 6 in; what came back measured
  **16.124 x 7.07**, a squashed dome with corners strung along its baseline, and
  one of those corners sat **8.14 in** from the centre of a circle whose radius
  is 6. Its area read 78.52 where half a disc is 56.55.
- The cause was the last step of a merge, which turns the result into an
  editable polygon. **A polygon holds a curved side as a bulge off its chord.**
  That describes an arc of less than half a turn exactly, and an arc of half a
  turn or more badly - the chord is then a diameter or shorter, so the bulge no
  longer picks out one particular arc and the rebuilt side lands somewhere else.
  A chord across a circle produces exactly that arc, every time.
- The conversion now **checks itself**: the area and the bounding box have to
  survive it. When they do not, the shape is put back as it was and kept as a
  path, which stores true arcs. This guards every route into the conversion -
  merging, clicking a side, selecting an edge - not merely the one that was
  reported.
- The trade, stated plainly: a shape whose curves a polygon cannot hold is no
  longer editable point by point. Not deforming it is worth more than that.

### Now
Merging a disc with a chord gives a true half disc: **56.56 sq in**, the rim
still a real arc, no corner outside the circle. Trimming a circle already
behaved, and still does.

### Tests
- 5 assertions, smoke now 296: the merged half disc has the right area, keeps a
  true arc, and flings no corner outside the circle; and a half-turn arc with
  its chord survives being clicked on, staying a path rather than being
  flattened into a polygon.

---

## Regions: name the area, not the curves

The approach here was wrong, and this replaces it rather than patching it again.
Merge asked you to select curves and then guessed which region you meant.
AutoCAD never asks that: you click a point inside the area you want and it works
the loop out from every curve on the drawing. One question, one answer.

### Added
- **`BO` - click inside an area, get a part.** Whatever drew the curves, however
  they overlap. Anything enclosed inside it that your point is not in becomes an
  island, cut inside, the way HATCH treats islands.
- **`DIV` - divide into regions.** A circle with eight lines across it becomes
  eight slices, each its own part, each selectable and deletable. The curves that
  defined them are **consumed**: cut a circle with a line and you have two
  semicircles, so the circle and the line are gone, not left switched off.
  Ctrl+Z brings them back.
- **`src/region.js`** - a planar arrangement: every curve split at every real
  crossing, arc-on-arc included, ends welded, faces traced. Built from **copies**,
  which is the whole point: it cuts a circle into arcs to reason about area while
  the circle on your drawing stays a circle. Protecting the circle and needing to
  split it were in direct conflict before, and every bug in this corner came from
  that.
- **Merge now runs on the arrangement too**, so it no longer depends on the
  incidental split that happens when a line is drawn. It used to work on fresh
  geometry and fall apart on anything edited, imported, or made by a boolean.

## Cutting a line to one side

### Added
- An open path gets **left / right / on / none** instead of inside/outside, with
  a **Flip side** button. The dashed toolpath shows which side the cutter takes.
  Cutting on the line takes half a cutter off each side of it, which is exactly
  how an inner dimension ends up a radius out; naming the side makes the drawn
  line the finished edge.
- **Left is left regardless of which way you drew the line.** The path is turned
  to a fixed direction before a side is taken.
- **Corners stay sharp.** The offset miters out to the corner point instead of
  curving round it, so a square drawn as lines comes out square. Closed profiles
  are untouched: EnRoute puts a tool-radius arc on an outside corner (G3 with
  I0. J0.125 on a 1/4 in cutter), and a round cutter cannot leave a sharp outside
  corner anyway.
- **The ends run a radius past** the line, so the cut edge reaches the point you
  drew rather than stopping short of it.

### Fixed
- **A curve tighter than the cutter used to be cut down the middle of the line,
  silently.** The offset collapsed and the unoffset path was returned as if
  nothing were wrong - the precise failure this option exists to prevent. Now
  refused, with the reason given.
- **selfIntersects could not see a fold on parallel geometry.** It sampled each
  segment and skipped any pair whose determinant was near zero, which on an
  offset path throws away exactly the pairs that fold. Measured on a comb with
  legs 0.4 in apart cut with a 0.5 in tool: real crossings between sides 0-3,
  3-6 and 4-7, and it reported none. It now uses the exact intersection maths,
  counting a crossing unless the point ends **both** segments - a point ending
  only one is a T, which is what a fold looks like once the joints are mitred.
  That guard protects inside cuts on closed outlines too, not only the new ones.

## Circles stay circles

### Fixed
- **Nothing converts a shape to a polygon on its own any more.** Three places
  did: dragging a selection box that merely crossed a shape, merging, and
  selecting an edge from code. That is how a circle became "a polygon with 4
  points" - two half-arcs halved again so a polygon could hold at least three
  points - without anybody asking for it. Picking and deleting a side never
  needed the shape reshaped: the indices come from its geometry either way.
- Conversion is now one button, **Edit points...**, pressed deliberately.
- **Subtracting a shape wholly inside another rebuilds nothing.** That is
  already how a plate with a hole is modelled - outer cut outside, inner cut
  inside - so both parts keep exactly what they are. Rebuilding them as paths is
  what turned a pair of circles into polygons the moment one was clicked.
- A merged part keeps its **true arcs** rather than being flattened into bulges.

## A comma is enough for a coordinate

### Fixed
- `10,5` now works on its own. While a shape is being drawn the number keys
  belong to the box at the cursor, so the digits landed there and the comma never
  reached the command line - an absolute point needed a `#` in front of it, which
  was my design and a poor one. A comma can only mean a coordinate, so on a comma
  whatever was typed in that box is handed to the command line and the rest of
  the point is typed there. `#10,5` still does the same thing if you prefer it.

### Tests
- New suite `test/side_test.js`, 30 assertions, wired into `npm test`: the side
  does not depend on draw direction, corners stay square, the cut edge reaches
  the ends, a cutter that does not fit is refused on both sides, a collapsed
  offset is reported, a circle with eight radii gives eight equal slices keeping
  true arcs, and picking a point inside finds the region with its islands.
- Smoke 296, node suites 229 across 8 files, EnRoute byte-identical output
  unchanged throughout.

---

## Coordinates typed at the command line

### Added
- **Type a point instead of clicking one**, in AutoCAD's three forms:
  - `12,5` — an absolute point on the bed
  - `@5,3` — measured from the last point placed
  - `@5<45` — the same, given as a distance and an angle
- It drives every drawing tool. `REC` then `10,5` then `20,12` gives a
  rectangle at exactly those corners; `L` then `0,0`, `@5,0`, `@5<90` draws two
  sides of a square without touching the mouse.
- **The numbers follow the unit that is showing.** In millimetre mode
  `254,127` is a 10 x 5 in part, because that is what 254 x 127 mm is.
- While a shape is being drawn the number keys still belong to the box at the
  cursor, which is where they were most useful. An absolute point typed
  mid-draw therefore takes a `#` in front of it - the same thing AutoCAD does
  when its dynamic input is on. `@` and `#` are not digits, so they reach the
  command line untouched.
- **`X` and `Y` are commands again**, jumping to the X or Y field of the
  selection. Typed-command mode had taken those single keys away.

### How it is built
Finishing a rectangle or circle from a typed coordinate runs the **same code**
as releasing the mouse does - the finish step was lifted out of the mouse
handler rather than copied - so the two routes cannot drift apart.

### Tests
- 8 assertions: two typed corners give the right rectangle at the right place,
  `@5,0` and `@5<90` step correctly from the previous point, `254,127` in
  millimetre mode stores 10 x 5 in, the coordinate shows in the status bar as it
  is typed, and `X` jumps to the X field. Smoke now 291.

---

## Typed commands, the way AutoCAD works

### Added
- **Type a command, press Enter.** `L` for a line, `REC` for a rectangle, `C`
  for a circle, `TR` to trim, `J` to merge, `Z` to zoom to the bed. Space runs
  the command too, `Esc` clears it, and what you have typed shows in the status
  bar. Space still pans while nothing is being typed and Enter still finishes a
  polyline, so neither is taken away.
- Aliases are AutoCAD's own wherever a command matches: L, PL, REC, C, A, EL,
  TR, EX, J, E, M, CO, RO, SC, MI, O, AR, F, CHA, UNI, SU, G, Z, U, DI.
- **Every one is editable** in Settings → Keyboard, and a command can answer to
  several aliases at once - type them comma separated. "Restore defaults" puts
  the AutoCAD set back.
- **Single-key mode is still there** for anyone who prefers one press and no
  Enter: Settings → Keyboard → Style. Note that in typed-command mode the old
  single-letter shortcuts (X, Y, A to jump to a field, F to fit the bed) are
  read as commands instead - switch to single-key mode to get them back.

### Tests
- 8 assertions: REC/C/A + Enter and L + Space pick the right tool, the status
  bar shows what is being typed, Esc clears it, a rebound alias works, and
  single-key mode still selects a tool with one press.

---

## Millimetres

### Added
- **Settings → Machine → Units** switches the whole app between inches and
  millimetres: the property panel, the dimensions and size labels drawn on the
  part, the rulers, the status bar, the snap steps, the tool table, the material
  thickness and the job summary.
- The grid and rulers **step in whole units of whichever system is showing** -
  12 in majors, or 100 mm majors. Relabelling inch lines would have put them at
  3.937 mm intervals, which is no use to anyone reading a drawing in mm.
- Snap steps change to the sizes you actually think in: 0.01, 0.05, 0.1, 0.5, 1,
  2, 5, 10 mm. The values stay inches underneath, so nothing downstream had to
  learn about units.
- Feeds read **mm/min** in mm mode, and tool diameters and pass depths convert
  with everything else.

### What does not change
**The drawing is stored in inches and the post writes inches.** Millimetres are
a display skin: numbers convert on the way to the screen and back on the way in
from the keyboard. Switching units cannot move a part, and the TAP your machine
runs is byte-for-byte what it was - the EnRoute reproduction test still passes.

### Tests
- 4 assertions: a 10 in plate reads 254 mm, typing 100 mm stores 3.937 in,
  the posted program is still in inches, and switching back leaves the drawing
  untouched.

---

## Merge works out which region you drew

### Fixed
- **Merging a slot into a disc produced a butterfly.** Merge chained segments
  end to end, which cannot answer the question a junction asks: where three ends
  meet, it took whatever came next in the list, and when nothing continued the
  run it spliced on a disconnected piece. That splice drew - and would have cut -
  as a phantom edge straight across the part.
- Merge now reads the segments as a **planar arrangement** and traces its
  bounded faces. A slot drawn inside a disc encloses two regions, the slot and
  the disc minus the slot, and the part wanted is the larger. The arc across the
  mouth of the slot bounds the slot, not the part, so it is dropped.
- **Parts that merely touch are welded.** Two squares sharing an edge dissolve
  that edge and come back as one outline, 8 x 4, area 32.
- **Spurs are kept**, which is the whole point of merge: a tie line landing
  partway along a side, or a tail hanging off a square, encloses nothing but
  still becomes a numbered side of the part, selectable and deletable.
- The outline is a cycle, so it can start anywhere; it now starts **where the
  spur joins it**. Started anywhere else the two ends did not meet and the
  polygon lost a side to a duplicated point.

### Tests
- Smoke test now 271 assertions. New: a slot merged into a disc gives one closed
  part of 6 sides, 4 of them arcs, area 97.75 (the disc's 113.10 less the slot)
  and 12 x 11.81 - the height is short by the mouth arc, exactly as it should be.
  Two butted squares weld into one 8 x 4 part of area 32.
- The existing T-junction contracts still hold: C + tie line = 5 sides, closed
  square + tail = 5 sides, two open halves = one closed 100 sq in part.

---

## Dragging a part snaps its own centre, not the spot you grabbed

### Fixed
- **Circles dropped onto a construction point landed a hair off.** A dragged
  part snapped the exact spot under the cursor onto the target. Grab a circle
  one pixel from its centre mark and drop it on a line end, and the grab spot
  lands on the line end - so the centre lands one pixel away. Found from a real
  job: four R2 circles dragged onto the ends of 3.5 in arms of an R7 circle
  measured 1.4747 / 4 / 1.5253 instead of 1.5 / 4 / 1.5. The error was 0.025 in,
  invisible on screen and silently carried into the cut.
- A drag now picks the part's **own** feature under the cursor first - centre,
  endpoint, quadrant or midpoint, within the snap radius - and it is that
  feature which snaps onto the other geometry, the way CAD base-point moves
  work. Grabbing away from any feature still moves the part freely.

### Tests
- Smoke test now 264 assertions: a circle grabbed 0.06 in off its centre and
  dropped near a line end must land with its centre exactly on it. Before the
  fix it landed 0.037 in off.

---

## Snaps follow a part you drag

### Fixed
- **Dragging a part left its snap points behind.** Draw a circle, drag it
  somewhere else, and hovering where it *used* to be still snapped to its old
  centre and quadrants, while its new centre offered nothing. Snap geometry is
  cached for speed and cleared on every edit, but a drag-move updated the part's
  position without clearing it. The cache is now cleared when any drag ends.

### Tests
- Smoke test now 263 assertions: drag a circle with real mouse events, then
  check the old centre no longer snaps and the new one does.

---

## One-click nesting that follows the real outline

### Added
- **Nest now packs the shapes themselves, not their bounding boxes.** Each part
  is rasterised at a resolution chosen from the job's size, grown by half the
  gap plus its own tool radius, and dropped in at the lowest, then leftmost,
  place it will actually go. An L-bracket no longer reserves the rectangle it
  sits in, and a disc no longer reserves its corners. On a 30 x 30 sheet the old
  packer fitted **4** L-brackets; this fits **12**.
- **Holes are usable space.** All of a part's loops are filled in one even-odd
  pass, so the waste inside a ring is left open in the mask and a smaller part
  will nest into it.
- **A group stays a group.** Everything that must travel together - a group, or
  a plate with the holes cut inside it - is nested as one unit and rotated about
  its own centre, so the relationship between the pieces survives. This closes
  audit item 4.
- **Nothing is silently dropped.** Parts that will not fit are parked clear of
  the sheet in a tidy row, where they already draw red, and the count is said
  out loud: *"Placed 120 of 160 - 78% of the sheet used. 40 would not fit and
  are parked off the bed in red."* The rest still arrange.
- **Rotation is now a choice** in Settings: keep orientation, 180 only, 90
  steps, or 15 steps. Grain-sensitive stock and one-way patterns need the first;
  the last packs tightest and costs the most time.
- A hole that sits inside several identical outlines - what copying a plate in
  place leaves behind - is given to the one nearest it in creation order, so a
  pasted plate keeps its own hole instead of every hole following the first.

### Performance
Measured on this machine, 5 x 10 ft bed:

| job | placed | sheet used | time |
| --- | --- | --- | --- |
| 60 panels | 60 / 60 | 39% | 226 ms |
| 200 panels (overflow) | 120 / 200 | 78% | 447 ms |
| 12 L-brackets, 30x30 | 12 / 12 | 64% | 28 ms |
| 40 discs, 30x30 | 40 / 40 | 62% | 49 ms |

### Tests
- New suite `test/nest_test.js`, 22 assertions, wired into `npm test`: nothing
  overlaps, nothing crosses the margin, the gap between outlines is real, every
  part is either placed or reported (none lost), turning parts fits more, a part
  larger than the bed is reported while the rest still nest, and a small disc
  nests inside a ring's hole.
- Two real defects were caught by those tests before shipping: clearance was
  applied on one side only, so parts stood off by half the gap asked for; and a
  placement carried the part's **old** position, which would have put every part
  in the wrong place on any job not drawn at the origin.
- Verified in the app end to end: groups stay rigid, holes stay inside their own
  plate, 120 of 160 panels placed with no overlap and a real 0.8 in gap, the
  nested job still posts (437 lines, 160 arcs, no issues), and Ctrl+Z puts the
  job back.

### Fixed in the tests
- The hole-fill pixel check sampled a single point that, at some zoom levels,
  sat on a **grid line** - reading the grid rather than the surface. It now
  takes the darkest of several samples, since anything drawn on top only ever
  lightens a pixel.

---

## Holes show the bed through them

### Fixed
- **A circle cut inside a plate looked like more material.** Every closed shape
  was filled on its own, so an inside-cut sitting in a plate painted a second
  layer of blue on top instead of punching through. A plate is now filled
  together with the holes cut inside it in a single even-odd fill, so the bed
  shows through each hole and the plate reads the way the finished part will.
- A hole is paired with the **smallest** closed, non-inside part that contains
  it, so nested plates and islands resolve correctly. An inside-cut with no
  plate around it (a lone pocket) keeps its own fill.
- World loops are now built once per frame and shared across the fill, stroke
  and toolpath passes.

### Tests
- Smoke test now 260 assertions. The check is done on **pixels**: after
  rendering, a pixel inside the hole must match bare bed while a pixel inside
  the plate must be tinted. Plus pairing: a hole finds its plate, a lone pocket
  finds none, and a hole inside nested plates pairs with the smaller.

---

## Circles stay circles

### Fixed
- **A circle crossed by a line was being cut into arc pieces and demoted from a
  `circle` to a polygon.** From that moment it was fragile: grips appeared on
  the rim, its `R` label became W x H, and any nudge - a grabbed rim grip, a
  retyped width - moved a chord while the arc kept its radius. That is the
  "circle turns into an ellipse with intersecting corners" report.
  The segmentation rule was only ever meant for lines and their intersection
  points, so circles and ellipses are now **left whole**. Lines still split
  where they cross a circle; the circle itself is never cut by a crossing.
  Trim (`K`) still cuts a circle when that is what is asked for explicitly.
- **Retyping the width or height of a part that contains arcs is refused**,
  with a pointer to the Scale dialog. Changing one axis alone is a non-uniform
  scale, which turns arcs into ellipses the post cannot cut.
- **Part ids can no longer collide.** A job file that predates `nextId`, or has
  one behind its own shapes, could hand a new part an id already in use - and a
  duplicate id makes selection and splitting silently skip a part. `makeShape`
  now always issues an id above every existing one.

### Tests
- Smoke test now 255 assertions. The reported case is driven with real mouse
  events: three spokes drawn from a circle's centre leave it kind `circle`,
  still 12 x 12, still enclosing pi*36, with no draggable grips - while the
  spokes themselves still split where they cross the rim. Plus the refused
  one-axis resize on a bowed part, and that a new part never reuses an id.
- The harness now only counts errors raised during its own run. The activity
  log persists across restarts by design, and every headless run shares one
  userData folder, so a broken probe from earlier was leaking into later runs.

---

## Circle snap points, and PDF options matching the design view

### Fixed
- **Snapping to a circle's circumference or centre often did not work.** Snap
  priority was applied globally, so a higher-ranked type won on rank alone no
  matter how far away it was. Clicking 0.1 in from a circle's edge would jump to
  the arc's seam **3.1 in away**, because an endpoint outranks an on-edge snap.
  Zoomed out the tolerance is inches wide, which made this constant.
  Ranking now only applies among candidates that are *actually close to each
  other* — within a band of the nearest hit. A distant endpoint can no longer
  beat the edge under the cursor, while an endpoint you are genuinely on still
  wins over the edge it sits on.
- **Grid snap was swallowing every object snap** once that band existed. At a
  0.001 in step there is always a grid point within half a step of the cursor,
  so it was always the nearest candidate and always won the band. Grid is not an
  object snap: it is now a fallback used only when nothing on the drawing is in
  range. This is what made snapping feel dead while drawing a polyline.

### Added — PDF
- The export dialog now carries **the same toggles as the design view**, and
  **starts from whatever is currently ticked there**, so the print matches what
  is on screen: Toolpaths, **Kerf**, **Centre marks**, Sizes, Part names,
  **Dimensions**, Bed outline.
- **Kerf** draws the removed material at true tool width, scaled with the
  drawing.
- **Dimensions** placed with the D tool are drawn with witness lines in the same
  violet as on screen; **size labels print in green**, matching the canvas.

### Tests
- Smoke test now 247 assertions. The circle case is covered directly: the centre
  snaps, a point near the circumference snaps *to the circumference* and lands
  genuinely on the circle, sitting on the seam still gives the endpoint, and all
  of it still works mid-polyline rather than only with the select tool. Plus the
  PDF dialog offering all seven toggles, kerf defaulting off to match the view,
  and a PDF with the extras on being larger than the outline alone.

---

## Circle size box takes radius or diameter

### Changed
- The circle's entry box now has **two fields like the rectangle**: `R` and
  `dia`. It previously showed only a radius and hid the second field.
- The two track each other as you type — enter `2.5` in R and `5` appears in
  dia, enter `9` in dia and `4.5` appears in R. They are the same number twice
  over, so showing one changing without the other would be misleading.
- **Enter uses whichever field was typed into last**, so a diameter can be
  entered directly without halving it by hand. Stock and cutters are usually
  quoted by diameter while the geometry stores a radius, and that conversion is
  a pointless place to make an arithmetic slip.

### Tests
- Smoke test now 236 assertions: both labels are present and visible, the
  prefilled diameter is exactly twice the radius, typing either field updates
  the other, entering a diameter of 9 gives a radius of 4.5, entering a radius
  still sets the radius, and the resulting circle is 3.5 in across on the
  centre it was drawn from.

---

## The size box stays after the drag

### Fixed
- **The entry box beside the cursor vanished on mouse-up.** It appeared while
  the button was held and disappeared the moment it was released, so there was
  never a point at which it could be typed into. That was the actual complaint;
  the previous attempt added editable labels on the drawing, which is useful but
  was not the thing being asked for.

### Changed
- After drawing a rectangle, circle or ellipse, **the box stays open next to the
  cursor**, prefilled with the size just drawn. Type the real numbers and press
  Enter and the part is resized — it does not create a second one. Tab moves
  between width and height (or the two radii); a circle shows a single `R`.
- It follows the cursor while open, so it never ends up somewhere awkward, and
  closes on Enter, Escape, a click elsewhere, or switching tools.
- Typing a digit focuses it, so the flow is: drag a rough shape, type the exact
  size, Enter. No reaching for the panel.

Both routes now exist and neither is wasted: the box for the part you just
drew, and clicking a dimension on the bed for a part drawn earlier.

### Tests
- Smoke test now 224 assertions, driven as a real drag: the box is still on
  screen after mouse-up, bound to the drawn part and prefilled; typing 6.5 and 7
  resizes that part rather than adding another; a circle asks for `R` and
  retypes to 2.375; and Escape dismisses the box while leaving the part as drawn.

---

## Resize by clicking the dimension on the drawing

### Fixed
- **The typed size box only existed during the drag.** It appeared on mouse-down
  and vanished on release, so there was no moment in which it could actually be
  typed into. Drawing a rectangle roughly and then correcting the numbers is the
  real workflow, and it had no home.

### Added
- **Click a dimension on the bed and retype it.** With a part selected, its size
  labels are live: click the width, type `14.25`, press Enter, and the part is
  14.25 in wide. Escape cancels. The cursor turns into a text caret over a label
  so it reads as editable.
  - A **rectangle** grows from the corner it was placed at, not its centre
  - A **circle** keeps its centre and takes a radius
  - An **ellipse** takes each axis
  - Anything else — a traced template, a boolean result — is scaled to the typed
    width or height about its lower-left bound, so it stays where it was nested
- Dimension labels on features too small to draw arrows into now **keep the
  label and drop the arrows**, instead of disappearing. A small circle's radius
  line is barely any length on screen, and hiding the label left no way to click
  and retype it.

### Tests
- Smoke test now 208 assertions, driving it as a click: the label is hit-tested
  (and a click 200 px away correctly misses), a real mouse-down opens the editor,
  Enter resizes the geometry to 14.25 in *and* leaves the placed corner where it
  was, Escape cancels without resizing, a circle keeps its centre, and a polygon
  scales on one axis without stretching the other.

---

## Typed sizes, PDF drawings, part renaming

### Added
- **Type the size instead of dragging it.** The entry box that already served
  the polyline tools now serves the drag tools, relabelled per tool:
  - **Rectangle** — `w` then Tab then `h`, Enter. "6.5 x 7" is typed, not dragged.
  - **Circle** — `R` and Enter. The second box hides itself.
  - **Ellipse** — `rX` and `rY`.
  Click once to set the corner (or centre), start typing, press Enter. The
  boxes still track the cursor until you type, so they double as a live readout.
- **Export the drawing as a PDF** (`src/pdf.js`, new). Written by hand rather
  than pulled from a library — the app is dependency-free and offline, and a
  drawing needs only lines, Beziers and Helvetica.
  Vector, not a screenshot: it prints to a true scale and stays sharp at any
  size, which matters when someone measures off the print at the machine.
  - Letter / Legal / Tabloid / A4 / A3, portrait or landscape
  - Fit to page, or a fixed 1:1, 1:2 or 1:4
  - Optional part names, sizes, bed outline and toolpaths
  - A title block giving job name, part count, material, the scale actually
    used, overall size, tools, cut length and estimated time
  - A fixed scale that will not fit **says so and stops**, rather than silently
    shrinking the drawing — a print that claims 1:1 but is not is worse than
    no print at all.
- **Rename a part by double-clicking its name** in the parts list. Enter
  commits, Escape cancels, and the rename is one undo step.

### Changed
- Circles now label the **radius** on the drawing, measured from the centre
  out, instead of the diameter across.

### Tests
- `test/pdf_test.js`, 22 assertions on the things a PDF reader actually needs:
  the header and `%%EOF`, a catalog and page object, the correct MediaBox, and
  crucially **that seeking to `startxref` lands on the xref table and every
  xref offset lands exactly on its object header** — a file that downloads but
  will not open is worse than no feature. Also checks the declared stream
  `/Length` matches reality, parentheses and backslashes in text are escaped
  (unescaped ones corrupt the file), and that 1:1 with a 1 in margin puts x=0
  at exactly 72 pt.
- Smoke test now 191 assertions: the size box relabels itself per tool, a typed
  6.5 x 7 rectangle really is 6.5 x 7, a typed R 2.75 circle really is 2.75,
  renaming works through a real double-click, the PDF export writes a file and
  logs its scale, and an oversized job at a fixed 1:1 is refused.

---

## Size labels and sliders for rectangles and circles

### Added
- **Size shows on the drawing, not just in the panel.** Select a part and its
  dimensions are drawn with proper dimension lines — witness lines, arrow ticks
  and a boxed value, the same style as a placed dimension:
  - **Rectangle** — width along the bottom, height up the left side, plus the
    corner radius when there is a uniform one
  - **Circle** — the diameter across the centre as `Ø n"`, with `R n"` beneath it
  - **Ellipse** — both axes
  - **Anything else** — overall width and height across its bounds
  Toggled by **Size labels** in the left panel. Labels are suppressed when the
  part is too small on screen to read, and when more than three parts are
  selected, since a crowd of overlapping numbers helps nobody.
- **Width, height and radius get sliders**, matching the selected-edge editor:
  type an exact value or drag and watch the part change, with one undo step per
  drag. The diameter field tracks the radius slider as it moves.

### Changed
- The dimension-line drawing was pulled out of `drawDims` into a shared
  `drawDimLine`, so placed dimensions and automatic size labels are drawn by
  the same code and cannot drift apart in appearance.

### Tests
- Smoke test now 177 assertions: the toggle exists and defaults on, labels draw
  for both a rectangle and a circle without error, the Width slider genuinely
  resizes the geometry to 15 in, and the diameter field follows the radius
  slider.
- Worth noting one thing the tests caught: selecting a part through
  `setSelEdge` **converts a rectangle into a polygon**, so the rectangle panel
  disappears. A plain `selectShape` was added for selecting without converting.

---

## Fix TAP export, and square-lock the measure tool

### Fixed
- **Export TAP did nothing.** It asked for a filename with `window.prompt()`,
  which Electron's renderer does not implement — it throws *"prompt() is not
  supported"*, so the export died before writing anything. Save project hit the
  same wall. Both now use the app's own dialog.
  `confirm()` (New job, Reset settings, the non-uniform scale warning) is
  replaced too: it works in Electron but blocks the renderer and looks nothing
  like the rest of the app.
- Export now reports failures instead of failing silently: an empty post says
  so and logs a warning, and a write error is caught, logged and shown.
- Exports and saves are recorded in the activity log with the filename, line
  count and part count.
- Saved projects now carry the machine config and tool table alongside the
  material, so a job reopened later posts the same way it did originally.

### Added
- **The measure tool locks square.** Within **10°** of 0/90/180/270 the second
  point is projected onto that axis, so a couple of degrees of mouse drift no
  longer quietly reports the hypotenuse instead of the run. The readout is
  tagged `[90° locked]` when it happens, so a locked reading can never be
  mistaken for a raw one, and **Alt** measures a true diagonal.

### Tests
- Smoke test now 168 assertions. `window.prompt`/`confirm`/`alert` are trapped
  and the export, save and new-job buttons driven — if any of them ever reaches
  for a browser dialog again the test fails. The export is then run end to end
  with a typed filename and the produced `.tap` checked, along with the lock at
  5°, 95°, 180°, a real 31° diagonal, and the Alt bypass.

---

## Trace a paper template from measured offsets

For the job where a customer brings in a paper cut-out — a car window with
curves that differ car to car — and it has to be reproduced exactly.

### Added
- **Trace from measurements** (`T`, or the ruler icon next to Dims…). The shop
  method, made native: lay the cut-out with one square corner on 0,0 and the
  second square corner along the baseline, step along at a fixed interval and
  measure straight up to the curved edge at each station. Type or paste those
  numbers in and the curve is rebuilt through every one of them.
  - Station step is adjustable (1 in default); lines can also be entered as
    `station,offset` pairs where the spacing is not uniform — useful for
    tightening up stations only where the curve bends hard.
  - Baseline can run along X or Y.
  - Ends either close square onto the baseline into a cut-out part, or stay
    open to cut on the line.
  - The curve passes **through** every measured point (Catmull-Rom), which is
    what an operator expects from measured data — a B-spline would not.
  - Optional arc fitting with a tolerance box, so the cut runs G2/G3 rather
    than thousands of tiny moves; same refit used for boolean results.

### Accuracy, measured
Reconstructing a known 30 in-radius arc over a 24 in baseline, measurements
rounded to 0.001 in as a ruler would give:

| Station step | Worst error |
|---|---|
| 0.5 in | 0.0006 in |
| **1 in** | **0.0028 in** |
| 2 in | 0.0107 in |
| 3 in | 0.0239 in |

So 1 in stations land about **five times inside 1/64 in**, and 3 in stations
fall outside it — worth knowing where a curve tightens.

### Tests
- Smoke test now 158 assertions, including the full workflow against that known
  arc: the part spans the baseline, sits on y = 0, closes square, stays within
  0.010 in of the true curve everywhere, and posts to a real program.

---

## Match the machine's real EnRoute configuration

Driven by three production jobs (`17K_*.tap` + their `.rou` sources) and the
Wincnc15 driver dialogs supplied by the operator. **The generator now reproduces
a real EnRoute program byte for byte.**

### What the reference material showed
- **Z Lift is 0.100 in** — safe Z is a height *above the material*, not an
  absolute Z. 0.375 stock gives 0.475, 0.25 stock gives 0.35. The old absolute
  1.1875 was simply that job's thickness + a 1.0 Z Lift.
- **Every lead-in is a 1.000 in ramp**, run backwards along the toolpath: rapid
  to a point 1 in back along the path, feed down to the material surface, then
  ramp to full depth over that inch. All 120 lead-ins across the three files are
  exactly 1.000 in. We were plunging straight down, which is hard on a bit in
  acrylic.
- **Header carries M5**; the tool block is `[name] / T## / S##### / M3` with the
  spindle speed *inside* it, not emitted at the first plunge.
- **A `[Creation Date: 9/2/2026 - 10:48:38 AM]` line** leads the file.
- Machine resolution **1000 steps/in** (0.001 in), **arc tolerance 0.0004 in**,
  arcs enabled, **drill cycles disabled**, feed default 300 / max 1200, plunge
  default 50 / max 400.
- The real turret: 1 = 3/8" Upspiral, 2 = 1/4" Upspiral, 3 = 1/2" Straight,
  4 = 3/16" straight, 5 = 1/8" straight cutter, 7 = 1/16" Straight Cutter
  (6 and 8 empty).

### Added
- Machine options: `zLift`, `leadIn`, `creationDate`, `spindleInToolChange`,
  and an **ENROUTE_CURRENT preset** matching the shop's present setup — now the
  default for new jobs. The legacy preset is kept for the older configuration.
  Both are selectable in Settings, with Z Lift, ramp length and the two format
  switches editable directly.
- Ramp-on lead-in in the post-processor. It walks backwards along the closed
  path, splitting a segment where needed, and interpolates Z across the ramp.
  Skipped automatically on open paths and on paths too short to ramp on.
- Default tool table replaced with the actual turret, with slot 2's real
  feeds and speeds (S17000, F217 cut, F20 plunge) taken from the files.

### Tests
- **`test/enroute_test.js`, 16 assertions** against `17K_3-8in pcs_drop.tap`.
  The part geometry is recovered from the file itself (two 22 x 8 rectangles,
  since the 0.775..23.025 toolpath is a 22 x 8 offset outward by the 0.125 tool
  radius). It checks the frame, safe Z, ramp distances, feed placement and pass
  depths — and finishes with the strongest available assertion: **the generated
  program is byte-identical to the EnRoute reference, all 113 lines.**
- `verify.js` now pins the legacy config explicitly instead of reading the live
  defaults. It was silently coupled to them, so correcting the defaults to match
  the shop broke a golden file that should never have depended on them.
- `npm test` runs both golden files plus the three unit suites.

---

## The segmentation rule, locked down

No behaviour change — the rule was already implemented. These tests state it
explicitly so it cannot regress unnoticed:

> A single continuous line is one line. Wherever another line crosses or joins
> it, it becomes two — or more, one piece per contact point. The same rule
> applies to arcs, and inside a closed loop as well as outside one.

### Tests
- Smoke test now 149 assertions covering every configuration:
  - **X** — two lines crossing: each becomes two
  - **T** — a line ending on another: the crossed line becomes two, the stem
    stays one
  - **L** — endpoints already meeting: nothing splits, since the contact point
    is already there
  - **three contacts on one line**: four pieces
  - **a line through a closed square**: the square goes 4 sides to 6, the line
    becomes three, the square stays closed and still encloses 100 sq in
  - **deleting one side of that closed square**: leaves 5 segments, part intact

---

## Auto-split at crossings, and an inverted arc bug

### Added
- **Points are added automatically where a new line meets existing geometry.**
  Draw a line across a circle and you now get the four quadrant arcs and the
  four radii, each selectable and deletable on its own — instead of two
  semicircles and two full diameters. Draw a line onto the side of a shape and
  that side splits at the contact point, so the leftover can simply be clicked
  and deleted.
  Only the shapes the new one actually touches are examined, so drawing in
  empty space costs nothing, and the split keeps a closed part closed.
  Toggle with **Split at crossings when drawing** in the snap menu.
- Split shapes keep their original id, so selection, grouping and undo stay
  attached to them.

### Fixed
- **Arcs were being built mirrored about their own chord.** `bulgeArc` treats a
  positive bulge as curving to the *right* of travel, while `sagitta()` is
  positive to the *left*; the conversion between them was missing its negation.
  The radius was always right, which is exactly why every existing test passed —
  they only ever checked magnitude. Consequences:
  - the **arc tool** drew the arc on the wrong side of the chord;
  - converting a shape to editable per-edge bulges mirrored every curve, so a
    circle split into quadrants enclosed **30.9 sq in instead of 113.1**.
  The sign conversion now lives in one named place, `arcRFromGeometry`, with
  the reason written down.
- **A circle collapsed to zero area when made editable.** It is stored as two
  semicircles, and a closed shape needs at least three points to survive as a
  polygon, so it became a 2-point degenerate. Segments are now halved first.

### Tests
- Smoke test now 139 assertions. The gap that hid the arc bug is closed: there
  are now assertions on arc **direction**, not just radius — an arc drawn
  through a point above its chord must still bow upward, and a circle's area
  must survive conversion to editable bulges. Plus the full case from the
  screenshot: two diameters split a circle into 4 quadrant arcs and 4 radii,
  the circle still encloses pi*r^2, stays closed, and a single quadrant arc can
  be selected on its own.

---

## Click a line to select it

### Changed
- **One click on a line now selects that line.** Reaching for a leftover
  segment and pressing Delete is the first instinct; it should not need a tool
  change or a second click to drill in. Previously the first click took the
  whole part and only a second click picked a side.
  - Click a **line** → that line is selected (Delete removes just it)
  - **Double-click** anywhere on a part → the whole part
  - **Alt+click** → ignore lines and take the whole part directly
  - Shift+click still adds or removes a line from the selection
  - Dragging from a line still moves the part, so nothing is lost
- **The line under the cursor is previewed** in faint orange before you click,
  so the click target is never a guess.
- The select tool now carries a hint line explaining all of this, since the
  behaviour is not guessable.

### Tests
- Smoke test now 129 assertions, driven through **real mouse events**: a single
  click on an overhang selects exactly that segment, Delete leaves the other
  three, double-click clears back to the whole part, and hovering reports the
  line for the highlight.

---

## Merge leftovers into one closed part

### Fixed
- **Merge silently refused to touch closed parts.** It filtered the selection
  down to open paths only, so a leftover closed outline sitting beside an open
  piece — the usual state after trimming — could never be welded into one part,
  and the command appeared to do nothing. It now accepts any parts, open or
  closed: a closed shape simply contributes its ring of segments, and the
  junction split then puts a vertex wherever the other path meets it.
- **Merged ends are now welded exactly together**, so an outline that comes
  within tolerance of closing is genuinely closed rather than nearly closed —
  which matters, because only a truly closed loop can be offset for tool
  diameter.

### Changed
- A merge that closes the outline now switches it to **cut outside**, so it
  profiles as a part instead of staying an on-the-line path, and the toast says
  which happened: *"Merged into one closed part — 4 sides, cutting outside"* or
  *"…one open part … (ends do not meet, so it cuts on the line)"*.
- **`J`** merges the selection, next to `K` for the trim/erase tool.

### Tests
- Smoke test now 121 assertions: two open halves merge into one **closed**
  4-sided part cutting outside and enclosing the correct area, and a closed
  part plus an open one merges into a single 5-sided part instead of being
  refused.

---

## Box-select across parts, split at intersections, and a bbox bug

### Fixed
- **`bbox()` was wrong for every open path.** `loopPts` skipped each segment's
  end point (correct for a closed loop, where the next segment repeats it) but
  never added the final one back for an open path — so a single-segment open
  path measured as a **zero-size box at its start point**. That is why a box
  selection spanning two parts appeared to ignore one of them: a line looked
  like a dot that fell entirely inside the box, so it was treated as wholly
  selected instead of having its side picked.
  This had been quietly wrong for anything measuring an open path — nesting,
  bed-limit warnings, scale, group bounds and the distance tool.
- **The segment/box test missed lines crossing straight through.** It sampled
  points, and a straight segment samples to just its two endpoints, so a line
  passing through a box with both ends outside was never detected. It now tests
  the endpoints and then the segment against the four sides of the box, which
  is exact for both lines and arcs.
- **Box-select now genuinely spans parts** — a box crossing two objects selects
  sides on both, which is what these two bugs had been preventing.

### Added
- **Split at intersections** (Trim dialog). Turns every crossing into a real
  vertex, so each piece becomes its own selectable side: a line crossed by
  another becomes two lines that can be picked and deleted separately. Handles
  both true crossings and an endpoint that merely touches partway along.
  Runs on the selection, or on the whole job if nothing is selected.

### Tests
- Smoke test now 114 assertions: an open path reports its real bounding box
  while closed shapes and areas are unchanged; a line crossing a box with both
  ends outside is detected; a box crossing two objects selects sides on both;
  and two crossing lines split into four pieces cut exactly at the crossing.

---

## Box-select sides, and merging a line that lands partway along another

### Fixed
- **Box-select ignored sides.** Dragging a selection box only ever selected
  parts that fell *entirely* inside it, so dragging from the top-left corner of
  a square to its centre selected nothing at all. A box that only crosses a
  part now picks the individual **sides** it passes through — that drag selects
  the top and left sides, as expected. A part fully inside the box is still
  selected whole.
- **Only one side could be selected at a time.** Selection is now a set:
  box-select can pick several at once, shift-click adds or removes one, and
  Delete removes all of them. Removing several sides can split a part into more
  than one piece, so the survivors are regrouped into continuous runs and each
  becomes its own path.

### Added
- **Merge into one part** (Trim dialog). Draw a line from a corner to a point
  **partway along** another side and the two are touching but still two
  separate objects, with the touched side still one long segment. Merge splits
  that side at the contact point and combines everything into a single part —
  so a C plus a tie line becomes one 5-sided part, and that 5th side can be
  selected and deleted like any other.
  This is the case ordinary *Join* cannot handle: Join chains matching **ends**,
  while this handles a **T-junction** in the middle of a side.

### Tests
- Smoke test now 103 assertions, driving both cases exactly as described: a box
  from the top-left corner to the centre of a square picks precisely sides 2
  and 3 (top and left) and deleting both leaves 2 segments; and a C plus a line
  landing partway along its top side merges into one 5-side part whose 5th side
  can then be deleted, leaving 4.

---

## Select and edit one side of a shape

### Added
- **Edge sub-selection.** Click a part to select it, then click one of its
  sides to select just that side — so one side of a triangle can be worked on
  by itself. The chosen side is highlighted in orange, and its row in the
  points table is highlighted to match. Clicking a row in that table selects
  the side too. Escape steps back out to the whole part.
- **Delete removes only that side.** With a side selected, Delete (or the
  *Delete this side* button) removes it and leaves the rest — a triangle minus
  one side becomes a two-segment open path.
- **Length, angle and bulge for the selected side**, on the right, each with a
  number field *and* a slider. Type an exact value, or drag the slider to feel
  the shape out with the drawing updating live. Changing length or angle moves
  the far point and the rest of the part follows.
- **Point numbers on the canvas** (P1, P2, …) matching the points table, so the
  rows on the right map onto what is on screen. Toggle with *Point numbers* in
  the left panel.
- **Rectangles and `path` shapes become editable on demand.** Clicking a side
  of a boolean result, imported outline or text converts it to a polygon,
  carrying its arcs across as per-edge bulges so no curve is lost. Logged when
  it happens.

### Changed
- The points table no longer scrolls inside its own 320 px window; the whole
  right-hand panel scrolls as one column, so parts with many points are usable.

### Tests
- Smoke test now 94 assertions: clicking the bottom of a triangle picks side 0,
  the right-hand side picks side 1, clicking the middle picks none; typing 20
  makes the side exactly 20 in and 30 sets exactly 30°; all three sliders are
  present; deleting the side leaves a 2-segment open path; and a `path` shape
  converts to a 4-point polygon.

---

## Snap reach is a real distance, not a screen distance

### Fixed
- **Dragging an endpoint onto another line did not snap.** The snap radius was
  measured in **screen pixels** (11 px). Zoomed in, that is a few thousandths
  of an inch of real distance, so coming at a line from 1/8 in away snapped to
  nothing — the reach shrank exactly when the work got precise.
  Reach is now the **larger of** the screen radius and a real-world radius
  (default **0.125 in**, editable in the snap menu). Screen-only failed zoomed
  in; world-only would fail zoomed out, where 1/8 in is sub-pixel and
  unpickable. Taking the max keeps it usable at every zoom.
- **The snap marker was hidden during a drag** — the one moment confirmation
  matters most. It now stays visible while dragging a grip or a part, so you
  can see what the point has locked onto before letting go.

### Added
- **Dragging a whole part now snaps too.** Grab a part by one of its corners
  and that corner lands exactly on another part's geometry, instead of only
  landing on the grid.
- **Snap within ‹n› in** in the snap menu, so the reach can be tuned.

### Tests
- Smoke test now 81 assertions. Zoomed to 600 px/in, an endpoint 0.1 in from a
  wall lands exactly on x=10 and reports an on-edge snap; a point 0.3 in away is
  left alone; near the wall's end the endpoint wins so shapes close cleanly;
  zoomed out the screen radius takes over again; and a custom radius is honoured.

---

## Precision: 0.001 in snap, zoom limits, healing loose ends

### Fixed
- **The cursor appeared to freeze when zoomed in, and only ever reported
  multiples of 0.125.** Same cause: grid snap was quantising every cursor
  position to 1/8 in, so zoomed in the point jumped in large steps and looked
  stuck between them. Snap now offers **0.001, 0.005, 0.01, 1/64 and 1/32**
  alongside the old fractions, and **0.001 is the default**. Coordinates read
  to 4 decimals, matching what the post-processor actually emits.
- **Zoom is now clamped.** Maximum zoom puts 0.001 in at roughly one screen
  pixel — as fine as the machine output can express, since the TAP is written
  to 4 decimals. Going deeper only lost precision in the view transform without
  buying accuracy. Minimum zoom keeps the whole bed in view. Hitting either
  limit says so instead of silently doing nothing.

### Added
- **Loose ends are healed onto the line they should meet.** A path drawn or
  imported a few thousandths short of another edge is not geometrically a
  crossing, so trim had nothing to cut back to and joins refused to chain.
  - **Trim now heals first**: if the clicked path nearly touches something
    within the tolerance, the loose end is pulled exactly onto that edge and
    the trim proceeds, saying so rather than doing it invisibly.
  - **Snap loose ends to edges** in the Trim dialog does it on demand, for the
    selection or the whole job.
  - Default tolerance **0.125 in**, editable and now saved with settings.
  - A gap wider than the tolerance is deliberately left alone — near misses get
    healed, real gaps do not get silently stretched shut.

### Tests
- Smoke test now 73 assertions: a point resolves to 0.001 rather than 0.125,
  the 0.001 option exists and is the default, a line stopping 0.02 in short
  genuinely reports no crossing, healing pulls its end to exactly x=10, and a
  1 in gap is left untouched.

---

## Delete an edge

### Added
- **Delete a single edge** from any shape — press `K`, or Trim → *Delete an
  edge*, then click the side you want gone.
  - A **closed** part becomes an open path that stops short of the gap: drop
    one side of a rectangle and you get a C, without rebuilding it as a
    three-sided polyline and re-entering every length and angle.
  - An **open** path splits into two at that edge.
  - Deleting a part's last remaining edge removes the part.
  - Fillet arcs are their own segments, so clicking a straight side of a
    rounded rectangle removes only that side and leaves the corners.
  - The result switches to cutting **on** the line, since an open path has no
    inside or outside, and that is stated in a toast rather than left to be
    discovered at the machine.

### Changed
- The Trim tool used to refuse anything but an open path that crossed other
  geometry. It now falls back to deleting the clicked edge when there is
  nothing to trim back to, which is what "remove this line" usually means.
  Where crossings do exist, the old span-trimming behaviour is unchanged.

### Tests
- Smoke test now 64 assertions: a rectangle really does become a continuous
  3-segment open path with its ends where the deleted edge was and a total
  length of 22 in, an open path splits in two, and a single-segment part
  disappears.

---

## Centre marks on all shapes, tool hints, typed length/angle

### Fixed
- **Centre marks only appeared on circles.** A rectangle or polygon showed
  none, because centres were collected from arc geometry only. Every closed
  part now also reports its own centre, drawn as a dashed cross so it reads
  apart from the solid crosses on true arc centres.
- **A part's centre could not be snapped to.** The Centre snap only ever found
  arc centres, so there was no way to put a hole in the middle of a plate.
  Part centres are now fed to the snap engine as well.
- **The Line tool looked broken.** It needs a second action to finish — Enter
  or a double-click — and with no prompt on screen, two clicks produced nothing
  visible and the tool appeared not to work. It was behaving correctly; nothing
  said so.

### Added
- **Tool hints.** A line at the top of the canvas says what the current tool
  expects and, crucially, what finishes it. Shown for every tool that needs
  more than a single drag.
- **Right-click finishes a path**, matching the convention in every other CAD
  package. Middle-drag and space-drag still pan.
- **Typed length and angle while drawing.** With a path started, type a number
  and a small box appears at the anchor: enter the length, press Tab, enter the
  angle, press Enter, and the point lands exactly there. This is how a corner
  at a known angle gets drawn without arithmetic — two legs at 10 in and 6 in
  with a 60° corner between them come out exact to floating-point precision.
  The boxes track the cursor live until you start typing, so they double as a
  readout.

### Tests
- Smoke test now 54 assertions. It draws a two-leg corner through the typed
  entry path and checks both leg lengths, both absolute angles, and the
  included angle are exact; confirms a rectangle centre is both reported and
  snappable; and confirms the Line tool's hint actually mentions Enter.
- A throwaway probe drove real synthetic mouse events through the canvas to
  confirm the Line tool was working before any of this was changed, rather
  than assuming a bug from the report.

---

## Centre marks and the distance tool

### Added
- **Permanent centre marks.** Circles, ellipses and any arc now draw a green
  centre cross all the time, sized to the feature and clamped so it stays
  readable at any zoom. Toggle with **Centre marks** in the left panel.
  Previously a centre was only visible as a *snap marker*, which appears only
  while the cursor is within about 11 px of it and only when the Centre snap is
  enabled — fine as a hover hint, useless as a drawing aid.
- **Distance between two parts.** Select two parts (the first stays put, the
  second moves) and set the spacing directly, instead of working out
  `X2 = X1 + r1 + gap + r2` by hand:
  - centre to centre
  - **gap between edges** (0 means touching)
  - first centre to second edge
  - first edge to second centre
  - far edge to far edge (overall size across both)

  Direction can be horizontal, vertical, the current line between the parts, or
  a typed angle, with an option to line the centres up across that direction.
  The dialog shows the equivalent centre-to-centre distance live, so the number
  is visible before it is applied.
  Edge distances use the **real silhouette** sampled from the outline, not a
  bounding box, so they are exact for circles and correct for arbitrary shapes.
  If the moved part is grouped, the whole group moves with it.

### Tests
- Smoke test now 42 assertions. Beyond checking the arithmetic, it measures the
  **actual closest distance between the two outlines** after applying a 0.25 in
  edge gap and confirms it really is 0.25 in.

---

## Push 3 — Text, groups, ellipse and spline

### Added
- **Text and engraving** (`src/font.js`, new), covering the two genuinely
  different jobs:
  - **Engrave (single line).** A built-in stroke font whose glyphs are *open*
    polylines, so the tool follows the centreline of each letter. This is what
    a V-bit or small endmill needs to put a part number on a piece. A normal
    font cannot do this — its letters are closed outlines, and following one
    traces *around* the letter instead of drawing it. Covers A–Z, a–z, 0–9 and
    common punctuation.
  - **Cut / pocket (outline).** A real TrueType parser: `head`, `maxp`, `hhea`,
    `hmtx`, `cmap` (formats 0/4/6/12), `loca`, `glyf`, including composite
    glyphs and quadratic curve flattening. Load any `.ttf` you own from the
    text dialog; nothing is bundled and nothing is sent anywhere.
    Contours nested an odd number of deep are detected as counters (the hole in
    an "A"), so they are cut as holes rather than as separate islands.
  - Cap height is exact — set 0.5 in and the letters measure 0.5 in, because
    engraving usually has to fit a labelled area.
  - The dialog disables "pocket" and "cut free" for the single-line font and
    explains why, rather than silently producing a traced outline.
  - Characters the chosen font does not contain are reported in a toast and
    the activity log instead of being silently dropped.
  - A text block is one group and keeps its spec, so it can be re-opened and
    edited (change the wording, height or font) rather than deleted and redone.
- **Groups** (`Ctrl+G` / `Ctrl+Shift+G`). Selecting any member selects the
  whole group, so a plate and its holes move together — the gap called out in
  the original list, where nesting handled this implicitly but dragging did not.
- **Ellipse** (`E`) — drag from the centre. Emitted as a fine polyline: a true
  ellipse is not a circular arc, and the machine only understands lines and
  circular arcs, so it has to be approximated. The point count is derived from
  the sagitta tolerance at the tightest end of the curve, and a perfectly round
  ellipse falls back to real arcs.
- **Spline** — Catmull-Rom through the points you click, so the curve passes
  *through* every control point (a B-spline would not, which surprises
  operators). Click the first point again to close it.

### Tests
- `test/font_test.js` — 48 assertions. The TrueType half runs against a real
  font from the Windows font folder and checks the things that reveal a broken
  parse: "A" comes back as an outer contour plus its counter, "O" as two
  concentric rings, contours enclose real area, curves are finely flattened,
  and every outline contour is closed while every stroke path is open.
- The Electron smoke test grew to 36 assertions, adding text, groups, ellipse
  and spline, and confirming engraved text still generates real G-code.
- `npm test` now runs all four Node suites; `npm run smoke` runs the Electron
  one.

### Fixed
- Text was offset twice — the glyph outlines were translated to the anchor and
  the first shape also had its `x`/`y` set, so `worldLoop` applied the anchor a
  second time. The anchor is now stored separately from the shape position.

---

## Push 2 — Construction tools and booleans

### Added
- **Boolean union / subtract** (`src/bool.js`, new). Select two closed parts;
  the first is the one kept. Merge two overlapping rectangles into one outline,
  or subtract a shape to make a notch.
  The app carries **true arcs** (G2/G3 in the TAP), but polygon clipping cannot
  work on arcs, so this flattens, clips with Greiner-Hormann, then **re-fits
  circular arcs on the result** — a curve that was an arc before the boolean
  comes back as an arc, instead of a few hundred tiny G1 moves that cut slowly
  and leave a visibly faceted edge on acrylic.
  Three safeguards, because a wrong outline here gets cut into real material:
  - near-vertex crossings are treated as degenerate (a crossing a millionth of
    the way along an edge is a shared corner in disguise, and feeding it to the
    traversal is how this algorithm returns confident garbage);
  - the result's **area is checked against bounds that must hold** for each
    operation, and an implausible result is refused rather than returned;
  - the arc refit is **verified against the polygon's area** and discarded in
    favour of plain lines if it disagrees. It also only runs when the input
    actually contained arcs, so a boolean of two rectangles can never sprout a
    curve.
  Shared edges (two parts butted exactly together) are resolved by nudging one
  outline 2e-6 in — about 50x below the 1e-4 the post rounds to, so the cut
  geometry is unchanged.
- **Offset** — parallel outline at a distance, inward or outward, keeping or
  replacing the original, with the new outline's cut type selectable (e.g. a
  0.5" inward border to pocket or score). An offset that would turn the outline
  inside out is refused instead of producing a self-crossing path.
- **Array** — rows and columns with centre-to-centre spacing, or a bolt circle
  by count and diameter, with an option to rotate each copy to face outward.
  Copies are independent parts, so each can still be edited or re-nested.
- **Chamfer** and **Fillet** on corners, applied to all corners or only the
  square-ish ones (60–120°). A chamfer replaces the corner with two points, so
  it becomes part of the outline and stays editable point by point; the
  setbacks are measured against the original geometry so one corner's cut does
  not shift the next one's.
- **Trim / extend / join**, aimed at cleaning up imported DXFs:
  - *Join* chains open paths that meet end to end, with an adjustable tolerance
    for ends that nearly meet but do not — the usual DXF problem — and closes
    the result automatically if the ends come together.
  - *Force close* connects the two ends of one open path.
  - *Trim* splits a path at every crossing with other geometry and removes the
    span you click.
  - *Extend* runs the nearer end of a path along its own tangent until it meets
    the next shape.
- **On-canvas dimensions** (`D`) — click two points, then a third to place the
  dimension line. Drawn with witness lines and arrow ticks. They are annotation
  only: stored on the job, saved with the project, and **never posted to the
  TAP**. Delete removes the one under the cursor when nothing is selected.

### Tests
- `test/bool_test.js` — 21 assertions checking booleans by **area**, which is
  what catches a plausible-looking but wrong outline. Covers overlap, notching,
  disjoint and fully-contained cases, arc survival and refit accuracy, the
  guarantee that a square never gains a phantom arc, and the shared-edge case.
- The Electron smoke test grew to 25 assertions, adding booleans, offset and
  dimensions, and confirming a dimension never reaches the generated TAP.

---

## Push 1 — Object snaps, grips, and the activity log (`fe088ee`)

### Added
- **Object snaps** (`src/snap.js`, new). Endpoint, midpoint, centre, quadrant,
  intersection and nearest-on-edge, with a priority order so an endpoint under
  the cursor always beats the edge it sits on. Each type draws its own CAD
  marker (square / triangle / circle / diamond / cross / tramlines) and the
  status bar names what you are locked to. Toggle the whole thing with **F3**;
  pick which types are active from the snap button in the toolbar.
  Intersections are computed *bounded* — segments are never extended to
  manufacture a crossing that is not really there.
- **Ortho / polar lock.** **F8** to latch, or hold **Shift** for a temporary
  lock while drawing or moving; **Alt** switches to 45° polar. Ortho resolves
  before object snaps, and a snap is only accepted if it stays on the locked
  axis, so the lock cannot be silently broken by a nearby point.
- **Edge and corner grips.** A selected part shows a square grip at every
  vertex and a round grip at the middle of every edge. Drag a vertex to move
  it; drag an edge grip to bow that edge into an arc. This is the workflow
  asked for: the **bulge distance is shown live at the cursor** and is typeable
  in the new *bulge* column of the points table, so a known bow can be entered
  directly instead of being converted into a radius by hand. *Arc R* stays
  available for when the radius is the number you already have.
  Dragging a grip on a rectangle promotes it to a polygon so its points become
  editable — logged when it happens, so the change is never silent.
- **Arc tool** (`A`) — three clicks: start, end, then a point the arc passes
  through. Collinear picks are rejected with a warning instead of producing a
  degenerate arc.
- **Measure tool** (`M`) — click two points for distance, angle and ΔX/ΔY.
- **Move by an exact distance** (`G`) — ΔX/ΔY, or distance + direction.
- **Scale** — by factor or to a target width/height, proportions locked by
  default. Warns before a non-uniform scale on parts containing arcs or
  fillets, because that turns true arcs into ellipses the post cannot cut.
- **Activity log** (`src/log.js`, new) in Settings. Captures actions, warnings
  and errors, including `window.onerror`, unhandled promise rejections, and
  anything routed to `console.warn` / `console.error` — so a failure that would
  otherwise only surface in devtools is visible inside the app. Survives
  restarts, filters by level, and copies or saves as a `.log` file to paste
  back into a conversation.
- **Icon toolbar** (`src/icons.js`, new). CAD-conventional glyphs: the
  primitive itself for draw tools, dashed construction lines for modify tools.
- **`test/snap_test.js`** (28 assertions) and **`test/smoke_main.js`**, a
  headless Electron smoke test (19 assertions) that loads the real bundle,
  fails on any console error, and drives the new tools through `window.CNC`.
  Run with `npm test` and `npm run smoke` from `electron/`.

### Changed
- `polyOpen` now honours `arcR`, so **open polylines can carry arcs**. It
  previously emitted straight lines only, which would have made the arc tool
  draw nothing at all.
- Snap geometry is cached and invalidated on edit. It is queried on every
  mousemove, and rebuilding every part's loop at cursor rate made dragging
  visibly sticky with a full sheet of parts.
- Settings loading merges the new `snap` block over the defaults, so an
  existing saved settings object does not come back missing the new keys.

---

## Push 0 — Reconcile source with shipped app, fix the build (`365cc9c`)

### Fixed
- **`src/` had drifted behind the shipped app.** `electron/app/CNCStudio.html`
  contained working features that existed nowhere in source. Any rebuild from
  `src/` would have silently deleted them. Recovered by decomposing the bundle
  back into source; the round-trip was verified byte-exact before installing.
- **The build had two disconnected targets.** `node build.js` wrote `dist/`,
  while Electron loaded and packaged `electron/app/`. Nothing copied between
  them, so `build.js` output was never what actually ran. `build.js` now writes
  `electron/app/CNCStudio.html` only — the file `main.js` loads and the file
  `electron-builder` packages.
- **`test/verify.js` always exited 0**, even on total failure, which made it
  useless as a regression guard. It now exits non-zero.

### Added
- Git repository + private GitHub remote as the single source of truth.
- `.gitattributes` marking `*.tap` / `*.dxf` as binary-ish (`-text`) so Git
  cannot rewrite their line endings. `Sides_manav.tap` is the golden reference
  and the post-processor emits exact CRLF; normalization would corrupt the test.
- `npm start` / `npm run dev` now bundle before launching, so the build step
  cannot be forgotten. `npm test` runs the regression gate.
- Pass/fail gate in `verify.js`: **61/61 pass-blocks within 3e-4 and a
  byte-exact header/footer**. Deliberately *not* line-by-line identity — the
  nearest-neighbour path ordering differs from EnRoute's by design, so ~1185
  lines differ on a perfectly correct build. Confirmed the gate fails on an
  injected 1/16" safe-Z change and passes on the reconciled tree.

### Recovered into source (was Electron-only)
- `geom.js`: per-edge arc bulge via `pts[].arcR` in `polyLoop` (+ bulges out,
  − bulges in); fillet radius clamped to half the adjacent edge lengths;
  degenerate-angle guard for straight or doubled-back corners; per-corner rect
  radii (`rectLoop(..., rc[])`); `normalizePolyPts` exported.
- `app.js`: polygon builder dialog (sides by length + absolute or turn angle,
  with the closing side computed automatically); polygon point/edge table with
  live editing of X, Y, fillet R, edge length, edge direction and arc R;
  `rotateSel` about the bounding-box centre; `X`/`Y`/`A` keys to jump to
  fields; `[` and `]` to rotate.
- `index.html`: `Dims…` toolbar button, overlay/dialog styles, wider properties
  column.

### Removed
- `dist/CNCStudio.html` and the standalone-HTML build target. The Electron app
  is now the only target.
- The generated bundle is no longer tracked in Git — it is rebuilt by every
  `npm start`, and tracking it put a 100 KB generated file into every diff.

---

## Baseline (`b2af4e1`)

Project imported as received, before any modification, so the Electron-only
features have a recoverable commit.
