# Bar layout

A bar layout is a layout (`docs/layout.md`) drawn by the player bar. The theme settings `barMain`, `barNp` and `barMini` each name one by id; defaults `rows`, `centre`, `rows`. An unknown id draws `rows`. Built in: `rows` `centre` `strip` `ministrip`; `rows` is listed as Modern Classic.

To edit a slot's layout, right-click the player bar › **Edit appearance** (or press Ctrl+Shift+A), then click **Layout** on the rail.

Edits stay unsaved (Custom) until **Save** or **Save as**. Keep an edited built-in with **Save as**.

```json
{
  "height": 77, "dir": "across", "gap": 12, "padLeft": 12, "padRight": 12,
  "items": [
    { "type": "panel", "dir": "down", "gap": 2, "width": "fill", "look": "panel", "shape": "round", "pad": 6,
      "items": [
        { "type": "title", "lines": 1, "artist": "none", "width": "fill" },
        { "type": "artist" },
        { "type": "scrub", "width": "fill", "h": 12, "track": 3 } ] },
    { "type": "panel", "dir": "across", "gap": 8,
      "items": [
        { "type": "prev", "size": 24 },
        { "type": "play", "size": 28 },
        { "type": "next", "size": 24 } ] },
    { "type": "volume", "w": 90 },
    { "type": "button", "id": "vis", "mini": true }
  ]
}
```

## Document

The document is the root container (`docs/layout.md`), with these keys of its own:

| key | value | default |
|---|---|---|

| `height` | px, min 24 | 77 |
| `variants` | as `docs/layout.md`; a variant's `height` is the bar's height while it is drawn | — |
| `centreScrub` | `auto`: `variants` by width in the main window, none in the mini player · `under`: none · `edge`: the first variant at every width | unset: `variants` by width; `auto` in `centre` |

The bar is `height` tall, and at least its root's fit. In a `down` root, except while editing the layout, each child container with no `items` and no `look` gives up its `maxH` (else its px `height`) and the gap before it.

A variant's `maxWidth` may be `"narrow"`: 820.

## Child keys of the bar

Every key in *Child* of `docs/layout.md`, plus:

| key | value | default |
|---|---|---|
| `mini` | bool, shown in `barMini` only | false |
| `edge` | 0, 1 or 2: the leaf's width is the theme's `edgeColumns` entry less one `gridRule`, the button centred in it; unset or no such column, its own width | none |
| `edgeUnder` | px: under that bar width an `edge` leaf takes its own width | none |

A `reach: "bottom"` child takes no part in the bar's height, unless its `height` is `fit`: then the bar is at least that tall. Its mask is the bar's window corner radius.

## Runtime padding

The root's padding is the document's plus these:

| side | added |
|---|---|
| left, right | the theme's `insets.player` side (`insets.miniPlayer` in the mini player) + a floating card's inset + the window shape's cut |
| top, bottom | a floating card's inset + the window shape's cut |
| top, bottom, kept | the theme's `insets.player` top and bottom (`insets.miniPlayer` in the mini player), as `keepTop` and `keepBottom` |

`reach: "sides"` and `reach: "bottom"` children ignore the root's side padding, these terms included.

## Cell types

The bar's registry: `src/qml/components/BarLeaf.qml` builds every `type` here; any other `type` draws a `spacer`. A leaf's box is its `width` and `height` (`docs/layout.md`); unset, it is the element's own size, below.

| type | keys | own size · defaults |
|---|---|---|
| `thumb` | `corners` | 48 × 28 · 2 |
| `title` | `lines` 1 or 2 · `artist` `none` to hide · `size` · `skeleton` bool, placeholder bars with no track · `hug` bool: as wide as its words (one line, or the wider of title and artist on two, falling back to 120 with no track), at most 480 | 200 wide · 2 · shown · 13 (2 lines), 12 (1 line) · true · — |
| `artist` | `size`. Takes its container's `text` | as wide as the name · 11 |
| `prev` `play` `next` | `size` · `glyph` · `disc` bool · `face` the disc · `faceHover` on hover · `facePress` held where the theme presses · `glyphInk` the glyph's ink on a disc · `discW` `discH` a disc's pill, or a framed key's width and height (`discW` alone keeps `size` high). `face` `faceHover` `facePress` `glyphInk`: a palette key, or inline as a container's `look` | `size` square · 28 · round(0.62 × size) · false · `accent` · `<face>Hover`; without one, the face's colours 12% lighter on a dark window, 12% darker on a light one · `<face>Press` (`accentPress` for `accent`), else the hover · `textOnAccent` · square |
| `playdisc` | as `play`, with `disc: true` | |
| `scrub` | `fitMax` `fitMargin` (width = min(bar − 2 × fitMargin, fitMax)) · `track` · `hover` · `corners` (ignored under a square-scrubber theme) · `bubble` · `edge` bool, track on the cell's bottom edge · `glide` · `trackRole` · `knob` 0–48, 0 none, −1 the theme's `scrubberKnobSize`; its rest is half of it | 200 × 24 · — / 0 · 6 · track + 2 · round, 0 with `edge` · true · false · false · `scrubberTrack` · −1 |
| `elapsed` `total` `countdown` | `size` | its text · 11 |
| `time` | `sep` · `second` `total` or `countdown` · `size` | its text · `" / "` · `total` · 11 |
| `source` | `size`. The playing copy's source and quality (`YouTube · Opus ~130 kbps`), the source alone when the quality is unknown, nothing while a copy loads. In no built-in layout | its text · 11 |
| `button` | `id` (required; a copy given `<id>#<n>` is the same button): `library` `radio` `eq` `queue` `vis` `shuffle` `repeat` (off → all → one; glyph `repeat`, `repeatOne` while one) `lyrics` `mini` `download` `link` `like` `dislike` `channel` `subscribe` `volume` (opens the volume slider above it; middle click mutes and gives the level back) `plugin:<pluginId>.<id>` · `size` | `size` square · — · 22 |
| `prev` `play` `playdisc` `next` `button` | `show`: `glyph` · `word` | `glyph` |
| `spacer` | — | 0 × 0 |
| `volume` | `show`: `slider` · `word` (`vol 72`: drag across to change it, click to mute and back, Left and Right step 5) · `size` of the word | 90 × 20 · `slider` · 12 |
| `panel` | a container: `docs/layout.md` | |

| unit | keys |
|---|---|
| px × the bar scale | every length of `docs/layout.md` but a leaf's own `width` `height` below; a spacer's `width` `height`; `corners` `track` `hover` `fitMax` `fitMargin`; the own size of `scrub` |
| px × the control scale | `size` and `glyph` of a key or `button`; `discW` `discH`; the `width` `height` and own size of a key, a `button` and `volume`; a `scrub`'s `knob` |
| px × the font scale | `size` of `title`, `artist`, `source` and the times |
| a size step | `size` of `title` `artist` the times, a key and a `button`: `caption` 10 · `small` 11 · `body` 12 · `bodyLarge` 14 · `subtitle` 16 · `title` 20 · `display` 32, moved by the theme's `typeRamp` |
| px × the art scale | a `thumb`'s `width` `height` and own size |
| px, unscaled | `hideUnder` `maxWidth` |
| a number | `dropOrder` `replaces` |

`show: word` draws the key's word in its glyph's ink, with no face.

`play` shows `pause` while playing.

`repeat` shows `repeat 1` while it repeats one track.

`mini` shows `main` in the mini player.

A plugin's button keeps its icon.

A cell's `size` wins over `typeRamp.barTitle.size`, `typeRamp.barArtist.size` and `typeRamp.barTime.size`; the ramp's size steps still move it.

The title's weight is `typeRamp.barTitle.weight` (`docs/theme-format.md`):

```json
"typeRamp": { "barTitle": { "weight": 600 } }
```

An artist line of its own size is a `title` without its artist, over an `artist` cell with a `size`:

```json
{ "type": "panel", "dir": "down", "gap": 2, "width": "fill",
  "items": [ { "type": "title", "lines": 1, "artist": "none", "width": "fill" },
             { "type": "artist", "size": 14 } ] }
```

A container's `text` reaches `title`, `artist`, `source` and the times unless the theme sets their ink for that cell's scope (`textDim@bar.artist`).

## Files

| | written (format 13) | read (older) |
|---|---|---|
| saved layout | `~/.config/melo/presets/bar/<id>.json`: `{ "id", "name", "kind": "bar", "format": 13, "doc": <document> }`; pictures in `presets/bar/<id>/` | `"kind": "layout"`; `presets/layout/<id>.json` with `body`, while no `presets/bar/` file has its id |
| unsaved edit | `ui.barEdits[<slot>]` in `settings.v2.json`; each write sets `ui.layoutOverrides[<slot>]` to `{}` | `ui.layoutOverrides[<slot>]`, while `ui.barEdits` has no entry for the slot |
| theme file | `version` 13; in a built-in or an export, its custom layouts under `bars`: `{ "<id>": { "name", "doc": <document> } }` | a `bars` entry that is the document; `layouts` |
| export | `.json`, or `.melolayout` (the file as `theme.json` plus its pictures) when the layout names a picture: `format` 13 and `doc` | `body` |

A file with a higher `format` loads and draws; Save keeps that `format` and every key this build does not read. Import takes it.

`$MELO_CONFIG_DIR` replaces `~/.config/melo` when set. A file with an empty `id` is skipped. An `id` equal to a built-in's draws the built-in. Restart melo to load a file copied in by hand. A file names its pictures relative to its folder (`pictures/p.png`).

Delete removes the `presets/bar/` file, the `presets/layout/` file and both picture folders.

**Import** takes a `.json` with `"kind": "bar"` (or `"layout"`) and a `doc` or a `body`, or a `.melolayout`, and gives it a new id. A file's relative pictures are read from beside it. An archive passes the checks a `.melotheme` passes.

Once `presets/bar/<id>.json` exists, an older build's edits to `presets/layout/<id>.json` are ignored. Once `ui.barEdits` has a slot, an older build's edits to `ui.layoutOverrides[<slot>]` are ignored. Alpha 4.3 draws its default bar for a slot that names a format-13 layout, and refuses to import a format-13 file without a message.

## Editing the layout

Drag an element from the shelf at the bottom of the editor's Layout panel onto the bar, or into the Layers tree, to add it. Drag an item off the bar onto the editor window to remove it. Click an item to pick it; click the bar's bare ground to pick the bar. A `fill` item dropped into a `fit` container makes each enclosing container on that axis `fill` too. Under a narrow window the editor edits the variant in force, given a copy of the document's `items` when it has none; Save writes both.

The bar keeps its height while a drag is in flight and takes its new height on the drop. Over the place of a new row it grows to hold that row. An empty stack is 48 × 24 while editing the layout and 64 × 28 while a drag is in flight.

Drop within 8 px (times the interface size) of a stack's edge to put the item beside that stack.

Drop on the top or bottom edge of an element in an `across` stack, or in the room above or below it, to put the item above or below it: the element goes into a new `panel` at its place, as Wrap makes it, holding both. In a `down` stack the left and right edges do the same, beside it. The edge band is 8 px (times the interface size), at most a quarter of the element. Drop above or below a stack that runs the other way to put the item at its start or end. A `panel` left holding one element, exactly as Wrap would make it, turns back into that element; a row of a `down` bar stays.

Drop at the top or bottom edge of an `across` bar to put the item in a new row there. Drop anywhere above or below the bar to put it in a new row at the top or bottom of the bar's rows. On KDE, releasing a dragged part outside melo's windows adds it in a new row and Esc puts it back. An `across` bar becomes `dir: "down"` with `justify: "centre"`, holding its items in one `panel` (with the bar's `gap` `align` `justify` `offset`) and the new row. A bar whose only child is one `bottom` `panel` (Hi-Fi) gets its rows in that child: the child, unchanged, goes into a `{ "type": "panel", "dir": "down", "reach": "bottom" }` in its place, holding it and the new row. A `bottom` child with `height: "fill"` takes no row. Drop an item from a row into a `down` bar, or into that `bottom` stack, to put it in a new `panel` of its own; a spacer or a stack goes in as it is. A row that a drag, Delete or an arrow leaves empty is removed; one with a `look` stays. A bar left holding the one row it was given turns back into that row; a `bottom` stack left holding the child it was made round turns back into that child. Where stacks share that edge, the band nearest the edge reaches the outermost stack. A container whose inner area a `bottom` child covers takes no drop. A stack dropped on itself or on anything inside it stays where it was.

The keys work on the bar with **Layout** open, and in the **Layers** tree. Rebind them in **Settings › Shortcuts › Layout editor**; the table names the defaults.

| control | panel | shown | writes |
|---|---|---|---|
| Slot `Main` `Now playing` `Mini player` | Layout | the bar picked, or nothing | — |
| Reset | Layout | the bar picked, or nothing; the slot differs from the theme's own | — |
| Undo · Redo | header | always | — |
| Layout menu | Layout | the bar picked, or nothing: Theme's own, the saved layouts, Export…, Import… | — |
| Bar height 24–160 | Layout | the bar picked, or nothing | `height`; the variant's under a narrow window |
| Centre scrub `Auto` `Under` `Window edge` | Layout | the bar picked, or nothing; the document has `variants` | `centreScrub` |
| Narrow layout `Add` / `Remove` · Narrow width 200–1200 | Layout | the bar picked, or nothing | `variants` · `variants[0].maxWidth` |
| Shelf | Layout, at the bottom | always: every cell type, each button, Stack, Spacer | Stack adds `{ "type": "panel", "items": [] }`, `dir` across the container it lands in; an element whose `id` is on the bar moves it |
| Direction `Across` `Down` | Layout | a container picked, the bar included | `dir` |
| Gap 0–32 | Layout | a container | `gap` |
| Padding 0–32 | Layout | a container | `pad`; clears the four sides |
| Align `Start` `Centre` `End` `Stretch` | Layout | a container | `align` |
| Justify `Start` `Centre` `End` | Layout | a container | `justify` |
| Offset −16–16 | Layout | a container with Justify `Centre` | `offset` |
| Fold `Squeeze` `Clip` | Layout | a container, the bar included | `fold`; `Squeeze` clears it |
| Size `Fit` `Fill` `Fixed`, Fixed 0–400 | Layout | any item but the bar | `width` in an `across` container, `height` in a `down` one; Fixed starts at the length drawn |
| Look | Look | a container but the bar: a key, `Own` (inline) or `None`; opens the colour picker | `look` |
| Shape `Box` `Rounded` `Pill` `Circles` | Look | a container but the bar | `shape`: `rect` `round` `stadium` `circles` |
| Corners 0–24 | Look | a `Rounded` container | `corners` |
| Inset −24–24 | Look | a container but the bar | `inset`; clears the four sides |
| Text | Look | a container but the bar: an ink, as Look | `text` |
| Art 16–96 · Art height 12–96 · Corners 0–48 | Layout | a `thumb` | `width` (and `height` = width × 28 / 48) · `height` · `corners` |
| Text size 9–18 · Artist `Below` `Inline` `None` | Layout | a `title` | `size` · `lines` 2, `lines` 1, `artist: "none"` |
| Max width 0–800 · Max height 0–240 | Layout / Layout › More | `maxW` at top for `title`/`artist`, in More for other items; `maxH` in More | `maxW` · `maxH`; 0 clears it |
| Key size 9–40 (18–40 for glyphs) · Glyph size 8–32 · Show `Glyph` `Word` · Disc `On` `Off` | Layout | a `prev` `play` `playdisc` `next`; Disc not on `playdisc` | `size` · `glyph` · `show` · `disc` |
| Face · Hover · Press · Glyph | Look | a `prev` `play` `playdisc` `next` | `face` · `faceHover` · `facePress` · `glyphInk`, as Look |
| Track | Look | a `scrub` | `trackRole`, as Look |
| Disc width 0–96 · Disc height 0–64 | Layout | a key with a disc or framed transport button | `discW` · `discH` |
| Track 2–16 · Height 4–40 · Hover 0–24 · Corners 0–12 · Bubble · Own width 80–600 · Knob −1–48 | Layout | a `scrub` | `track` · `height` · `hover` · `corners` · `bubble` · `width` · `knob`; −1 clears it |
| Glide · Bottom edge · Fit max 0–800 · Fit margin 0–200 | Layout › More | a `scrub` | `glide` · `edge` · `fitMax` · `fitMargin` |
| After the elapsed `Total` `Countdown` · Separator | Layout | a `time` | `second` · `sep` |
| Button size 9–32 (16–32 for glyphs) · Show `Glyph` `Word` | Layout | a `button` | `size` · `show` |
| Text size 9–16 | Layout | `elapsed` `total` `countdown` `time` `artist` `source` (and word `volume`) | `size` |
| Size step `None` `Caption` `Small` `Body` `Body large` `Subtitle` `Title` `Display` | Layout | a `title` `artist`, a time, `source`, a key, a `button`, or word `volume` | `size`; `None` clears it |
| Spacer 0–240 | Layout | a `spacer` | `width` |
| Show `Glyph` `Word` · Length 40–240 | Layout | a `volume` | `show` · `width` |
| More | Layout | something picked | — |
| Pad top/right/bottom/left 0–32 | Layout › More | a container | `padTop` `padRight` `padBottom` `padLeft` |
| Cross `Fit` `Fill` `Fixed` | Layout › More | any item but the bar | `height` in an `across` container, `width` in a `down` one |
| Fill weight | Layout › More | a `fill` item | `weight` |
| Shrink `On` `Off` · Shrink order 0–9 | Layout › More | any item but the bar, not `fill` along its container | `shrink` · `shrinkOrder` |
| Min width 0–400 · Min height 0–400 | Layout › More | a `fit` or `fill` item, in an `across` · `down` container | `minW` · `minH`; 0 clears it |
| Edge `Off` `Sides` `On` | Layout › More | a child of the bar; `Sides` only under a `down` bar | `reach`: none, `"sides"`, `"bottom"` |
| Centre `On` `Off` | Layout › More | a child of an `across` container | `centre`; clears its siblings' |
| Gap before −16–40 · Gap after −16–40 | Layout | any item but the bar | `gapBefore` · `gapAfter` |
| Hide under 0–1200 | Layout | any item but the bar | `hideUnder`; 0 clears it |
| Drop order 0–9 | Layout | any item but the bar | `dropOrder`; 0 clears it |
| Replaces order 0–9 | Layout | any item but the bar | `replaces`; 0 clears it |
| Mini only `On` `Off` · Edge column `Off` `1` `2` `3` · Edge under 0–1200 | Layout › More | any item but the bar | `mini` · `edge` · `edgeUnder` |
| Vertical offset −12–12 | Layout › More | any item but the bar | `dy` |
| Skeleton `On` `Off` | Layout › More | a `title` | `skeleton` |
| Hug text `On` `Off` | Layout › More | a `title` | `hug` |
| Inset top/right/bottom/left −24–24 | Layout › More | a container but the bar | `insetTop` `insetRight` `insetBottom` `insetLeft` |
| Neck 0–240 · Drop −16–32 · Tail 0–96 | Look | a `Circles` container | `neck` · `drop` · `tail` |
| Tab / Shift+Tab | — | the items under the pointer, innermost first, out to the bar, with "N of M"; off the bar, every item in order | — |
| Wrap · Shift+A | Layout | an item but the bar picked | the pick in a new `panel` at its place, `dir` across its container, holding the pick's `gapBefore` `gapAfter` `centre` `hideUnder` `dropOrder` `replaces` `reach` `dy` `weight` and a `fill` |
| Unwrap · Alt+Shift+A | Layout | a container but the bar | its children in its place, the first taking its `gapBefore`, the last its `gapAfter`; a container's only child gives it its `dir` `gap` `align` `justify` `offset`; an empty one is removed |
| Delete · Backspace | — | an item but the bar picked | removes it, one Undo step |
| Esc | — | a drag in flight | ends it, nothing moved |
| Enter · Shift+Enter | — | a container with children · an item but the bar | picks its first child · picks its container |
| ← → in an `across` stack · ↑ ↓ in a `down` stack | — | something picked | moves it one place, one Undo step each; past either end, beside its stack in the container around it |

## Adding a cell type

1. Add `src/qml/components/barcells/<Name>Cell.qml` with `required property var host` (the `BarLeaf`; read keys from `host.doc`), setting `implicitWidth` and `implicitHeight`.
2. In `src/qml/components/BarLeaf.qml`, add a `Component` for it and a case in the `sourceComponent` ternary.
3. Add it to `elements` in `src/qml/components/BarArrange.qml`, and a case in `defaultCell` if a new cell needs keys set.
4. Add a row to the cell-type table above.
5. Add a test in `tests/qml/tst_barlayout.qml` if it lays out differently from a spacer.

## Older layouts

A document with `"rows"` (format 12 and older) converts to a stacked document on load, in memory. The file changes only when it is saved. A document with `items` and no `"rows"` loads unchanged. The renames below apply to a document with `"rows"` and to one read from an older source: `presets/layout/`, `ui.layoutOverrides`, a theme's `layouts`, a `bars` entry that is the document, an import with `body`.

| older | converts to |
|---|---|
| a document with `id` `centre` and no `centreScrub` | `centreScrub: "auto"` |
| a document's `id` and `name` | dropped; the file's `id` and `name` name it |
| `reach: "edges"` | `reach: "bottom"` |
| `minWidth` | `hideUnder` |
| `w` on a `spacer` `volume` `artist` `scrub` `thumb`; `h` on a `scrub` `thumb` | `width`; `height`; dropped when the child has its own |
| `w` `h` on a `prev` `play` `playdisc` `next` | `discW` `discH` |
| `r` on a `thumb`, `radius` on a `scrub` | `corners` |
| theme setting `centreScrub` `under` or `edge` | a saved copy of `centre` with that `centreScrub`, named by each of the theme's slots that named `centre`; the file is rewritten without the setting |
| theme setting `centreScrub` `auto` | dropped |
| `ui.centreScrub` `under` or `edge` | `centreScrub` on the edit (`ui.barEdits`) of each slot drawing `centre`, then dropped |
| `centreScrub` in a `player` preset | kept; applying the preset sets it on the document of each slot drawing `centre` |

A bar document's items may carry `hidden` and `name` (`docs/layout.md`); an older build draws a `hidden` item and ignores `name`.

Rows' looks first become containers:

| older | converts to |
|---|---|
| a run of cells with the same `backing` | a `panel` round them: `look` = `backing`; `shape` = `backingShape` when `rect` `round` `stadium`, else `circles`; `corners` = `backingRadius`; `inset` = −`backingPad`; on a box shape `insetRight` = −(`backingPad` + `backingTail`), `insetBottom` = −(`backingPad` + `backingDrop`); on `circles` `neck` `drop` `tail` = `backingNeck` `backingDrop` `backingTail` |
| a row with `role` or `ink` | a `panel` with `flex: 1` round its cells: `look` = `role`, `text` = `ink`, `shape: "round"` and `corners` = `radius` (`radius` 0 or unset: `rect`), `insetTop`… = `roleTop`…; on an edge row the panel is `h: "fill"` |

Then, at each level (the document, each variant, each panel); px in document units. A length or weight written as a string (`"30"`) reads as its number.

1. **Cells:** `flex: n` → `width: "fill"` (`weight: n` when n ≠ 1); `gap` → `gapBefore` (a negative `gap` is dropped); a panel's `w: n` → `width: n`, `h: "fill"` → `height: "fill"`, `h: n` → `height: n`.
2. **A stacked row** → `{ "type": "panel", "dir": "across", "gap": <gap, 8>, "maxH": <height, 24>, "padTop", "padBottom", "items" }`; a negative `padTop` or `padBottom` is 0. A row whose cells are all `h: "fill"` panels gets `height` instead of `maxH`. At the root, a row with its own `pad`, `padLeft` or `padRight` gets `reach: "sides"` and both `padLeft` and `padRight` (a side it does not set takes the document's). In a panel, a row keeps the side pads it sets.
3. **The document:** `rowGap` (4) → `gap`; `padLeft` `padRight` (`pad`, 12) written out; `top` → `padTop`; `vcenter` → `justify: "centre"`; `vOffset` → `offset`; `height` kept. One stacked row with `vcenter`, no `vOffset`, no edge row and no row pads → `dir: "across"` holding that row's cells with the row's `gap`. Otherwise `dir: "down"` holding rule-2 children.
4. **Edge rows** (`at: "bottom"`) of a level → one `down` group after the stacked rows. At the root the group is `reach: "bottom"`, `height: "fill"`, `justify: "end"`. In a panel, the panel is `dir: "down"`: `justify: "end"` with edge rows only, else its stacked rows, a `{ "type": "spacer", "height": "fill" }`, then the group.
   - A row's line sits `d = (height − padTop + padBottom) / 2` above the level's bottom.
   - Each row is a band `{ "type": "panel", "dir": "across", "gap": <gap, 8>, "padLeft", "padRight", "height": h, "items" }`; the side pads are the row's own, else the level's (the document's at the root, 0 in a panel).
   - `h` is the smaller distance to a neighbouring line; one band, and the lowest band at most, `2d`.
   - `h` is trimmed to put the band's top and bottom on whole pixels: even when `d` is whole, odd when `d` is a half; at least 2 (even) or 1 (odd).
   - Bands run top to bottom by their top edge. Each band's `gapBefore` = the band above's bottom − its own top; the group's `padBottom` = the lowest band's bottom.
   - A band whose bottom falls below the level's bottom stands on it; the group's `padBottom` is at least 0.
   - A row with `padTop + padBottom < height` → a band `height: "fit"`, `maxH: height − padTop − padBottom`, standing on `padBottom`; with cells all `h: "fill"` panels, `height: height − padTop − padBottom`.
5. **A full-height panel** (`h: "fill"`, every row of it an edge row) as each cell of a root edge row: its rows' lines join the level's, raised by the panel's `padBottom`.
   - The panel becomes one `down` container (`width: "fill"`, its look keys kept) holding its own bands, inside an across band with the outer row's side pads.
   - Its look gets `insetTop` = its `insetTop` − (document `height` − its bands' top) and `insetBottom` = its `insetBottom` − its bands' bottom.
   - An outer band whose line falls inside the panel's span and whose side pads equal the panel row's moves into the panel, its side pads less the row's and the panel's. An outer band with other side pads stays outside with a negative `gapBefore`.
   - Several in one row share one across band, the height of their spans together, and no outer band moves into them. Each keeps its own `width`, is `height: "fill"`, `justify: "end"`, `padBottom` = its bands' bottom − the shared band's bottom, its insets taken against the shared band.
6. **A root edge row with a full-height panel** (`h: "fill"`) that is not rule 5 → a band the document's `height` tall, first in the group, left out of rule 4's neighbour distances.
7. **Panels** (format 12 `rows` in a cell): one stacked row → `dir: "across"`, the row's `gap`, the row's pads added to the panel's, `maxH` = row `height` + the panel's `padTop` + `padBottom` (none when the panel has its own height; `height` when the row's cells are all `h: "fill"` panels). Several rows, or an edge row → `dir: "down"`, `gap` = `rowGap` (4), the rows by rules 2 and 4. Look keys unchanged.
8. **Variants:** converted as the document, with their own `height` and `top` (else the document's) and the document's `pad`, `rowGap`, `vcenter` and `vOffset`; `maxWidth` kept. A root `justify`, `offset` or `padTop` the document has and the variant lacks is written into the variant as `"start"`, 0, 0, also into a variant written with `items`.

Not exact (each draws differently from format 12):

- An edge row without its own side pads loses the theme inset, card inset and window-cut terms on its sides; so does the unset side of a root row with one side pad.
- A rule-4 `fit` band that is not its group's only band.
- Rule 5's look reach holds while the bar is its document's `height`.
- Rule 6: the band's other cells centre in the whole bar, not on the row's line.
- `vcenter` with `top`: the stack centres with `padTop` inside the room.
- An `across` root centres each cell in the room, not the row; this differs when the tallest cell does not fit.
- A `fill` cell's own height counts toward its row's height when the row has other cells.
