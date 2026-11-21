# Bar layout

A bar layout is a JSON document of rows of cells. The theme settings `barMain`, `barNp` and `barMini` each name one by id; defaults `rows`, `centre`, `rows`. An unknown id draws `rows`. Built in: `rows` `centre` `strip` `ministrip`.

`centre`'s narrow variant follows **Centre scrub bar**: **Window edge** always uses it, **Under the controls** never does, **Auto** uses it by width in the main window and never in the mini player.

To edit a slot's layout, use one of:

- **Settings › Appearance** (Mode: **Full**) **› Player › Arrange**, then **Main**, **Now playing** or **Mini player**.
- Right-click the player bar › **Edit layout**. This edits the slot the bar is showing.

Edits stay unsaved (Custom) until **Save** or **Save as**. Keep an edited built-in with **Save as**.

```json
{
  "id": "my-strip", "name": "My strip", "height": 56, "pad": 12, "vcenter": true,
  "rows": [
    { "height": 24, "gap": 6, "cells": [
      { "type": "thumb", "w": 40, "h": 24, "gap": 8 },
      { "type": "title", "flex": 1, "lines": 1, "gap": 8 },
      { "type": "prev", "size": 24, "glyph": 15, "gap": 16 },
      { "type": "play", "size": 24, "glyph": 15, "centre": true, "gap": 8 },
      { "type": "next", "size": 24, "glyph": 15, "gap": 8 },
      { "type": "scrub", "flex": 1, "h": 20, "track": 3, "hover": 6, "gap": 14 },
      { "type": "time", "minWidth": 500, "gap": 8 },
      { "type": "button", "id": "eq", "gap": 14 },
      { "type": "button", "id": "queue" },
      { "type": "button", "id": "vis", "mini": true } ] } ]
}
```

## Document

| key | value | default |
|---|---|---|
| `height` | px, min 24 | 77 |
| `pad` | px, left and right, plus the theme's player inset | 12 |
| `padLeft` `padRight` | px, one side; overrides `pad` | `pad` |
| `top` | px above the first row, plus the theme's player top inset | 0 |
| `vcenter` | bool, centre the rows vertically | false |
| `vOffset` | px, with `vcenter` | 0 |
| `rowGap` | px between rows | 4 |
| `rows` | list of rows | — |
| `variants` | list of `{ "maxWidth", "height", "top", "rows" }`; the first whose `maxWidth` is wider than the bar replaces `rows`, `height` and `top` | — |

`maxWidth`: px, or `"narrow"` (820).

## Row

| key | value | default |
|---|---|---|
| `height` | px, the most the row grows to; a row whose cells have no height (only spacers) is this tall | 24 |
| `gap` | px between cells | 8 |
| `pad` | px, left and right, this row; the theme's inset is not added | the document's |
| `padLeft` `padRight` | px, one side; overrides `pad` | `pad` |
| `padTop` `padBottom` | px above / below the cells, counted inside `height` | 0 |
| `at` | `bottom`: row sits on the bar's bottom edge, full bar height; its cells are centred `(height − padTop + padBottom) / 2` above the bar's bottom edge when the tallest cell + `padTop` + `padBottom` ≥ `height` | — |
| `cells` | list of cells, left to right | — |

A file's row `role`/`ink` and cell `backing*` load as panels.

## Cell: any type

| key | value | default |
|---|---|---|
| `type` | see below | `spacer` |
| `flex` | share of the row's leftover width | 0 |
| `maxW` | px, widest the cell is drawn | none |
| `centre` | bool, one per row; the cell sits at the row's middle and the cells on each side pack against it; a side with a `flex` cell fills its half | false |
| `gap` | px before the cell | the row's `gap` (0 at a row edge) |
| `gapAfter` | px after the cell | 0 |
| `minWidth` | px; a bar narrower than this hides the cell | — |
| `dy` | px, vertical nudge | 0 |
| `mini` | bool, shown in `barMini` only | false |

## Cell types

| type | keys | defaults |
|---|---|---|
| `thumb` | `w` `h` `r` | 48 · 28 · 2 |
| `title` | `lines` 1 or 2 · `artist` `none` to hide · `size` · `skeleton` bool, placeholder bars with no track | 2 · shown · 13 (2 lines), 12 (1 line) · true |
| `artist` | `size` · `w`, px; unset, as wide as the name. Takes the panel's `text` | 11 · — |
| `prev` `play` `next` | `size` · `glyph` · `disc` bool · `face` the disc · `faceHover` on hover · `facePress` held where the theme presses · `glyphInk` the glyph's ink on a disc · `w` `h` a disc's pill, or a framed key's width and height (`w` alone keeps `size` high). `face` `faceHover` `facePress` `glyphInk`: a palette key, or inline as a panel's `look` | 28 · round(0.62 × size) · false · `accent` · `<face>Hover`; without one, the face's colours 12% lighter on a dark window, 12% darker on a light one · `<face>Press` (`accentPress` for `accent`), else the hover · `textOnAccent` · square |
| `playdisc` | as `play`, with `disc: true` | |
| `scrub` | `w` · `fitMax` `fitMargin` (width = min(bar − 2 × fitMargin, fitMax)) · `h` · `track` · `hover` · `radius` (ignored under a square-scrubber theme) · `bubble` · `edge` bool, track on the cell's bottom edge · `glide` · `trackRole` | 200 · — / 0 · 24 · 6 · track + 2 · round, 0 with `edge` · true · false · false · `scrubberTrack` |
| `elapsed` `total` `countdown` | `size` | 11 |
| `time` | `sep` · `second` `total` or `countdown` · `size` | `" / "` · `total` · 11 |
| `button` | `id` (required): `library` `radio` `eq` `queue` `vis` `shuffle` `lyrics` `mini` `download` `link` `like` `dislike` (signed in only) `channel` `subscribe` `plugin:<pluginId>.<id>` · `size` | — · 22 |
| `spacer` | `w` | 0 |
| `volume` | `w` | 90 |
| `panel` | see *Panel* | |

## Panel

| key | value | default |
|---|---|---|
| `type` | `"panel"` | |
| `look` | a palette key, or inline: `"#rrggbb[aa]"`, an entry object (`colour`+`tint`, `layers`, `source`, `params`, `effect`) | none: draws nothing |
| `shape` | `rect` · `round` · `stadium` · `circles` | `rect` |
| `corners` | px, with `round` | the theme's control radius |
| `inset` · `insetTop` `insetRight` `insetBottom` `insetLeft` | px the look stands in from the panel's edges; negative reaches past them; with `circles`, `inset` only: negative grows each circle | 0 |
| `neck` `drop` `tail` | px, with `circles`: radius of the join between two circles · how far the look extends below the cells, negative raises it · how far it extends right of the last cell | 1.5 × larger radius · 0 · 0 |
| `pad` · `padTop` `padRight` `padBottom` `padLeft` | px between the panel's edge and its rows | 0 |
| `text` | an ink: a palette key, or inline as `look` | the enclosing panel's |
| `rows` | rows as the document's (`height` `gap` `pad*` `at` `cells`); `at: "bottom"` sits on the panel's bottom edge, the panel's height inside its padding | `[]` |
| `rowGap` | px between rows | 4 |
| `w` | px, the panel's width when not `flex` | its rows' |
| `h` | px, or `"fill"`: as tall as its row (an edge row: the bar), no say in the row's height | its rows' |

Plus every key in *Cell: any type*. A string starting `#` is inline; any other string is a palette key. An inline `tint` the theme lacks draws the value's `colour`. A panel takes no room while none of its cells is shown; one with no cells and a `look` takes its size. `text` reaches `title`, `artist` and the times unless the theme sets their ink for that cell's scope (`textDim@bar.artist`).

A place in a document is `{ "p": [[r, c], …], "r", "c" }`: `p` the panels from the top by row and cell index, then the row and cell inside the last one; `"p": []` for a top-level cell.

## Files

`~/.config/melo/presets/layout/<id>.json` (`$MELO_CONFIG_DIR/presets/layout/` when set): `{ "id", "name", "kind": "layout", "body": <document> }`. A file with an empty `id` is skipped. An `id` equal to a built-in's draws the built-in. Restart melo to load a file copied in by hand.

`presets/layout/<id>/` holds the layout's pictures; the file names them relative to it (`pictures/p.png`).

**Import** takes a file with `"kind": "layout"` and a non-empty `body`, or an archive of that file as `theme.json` with its pictures, and gives it a new id. A file's relative pictures are read from beside it. **Export** writes the file, or an archive when the layout names a picture. An archive passes the checks a `.melotheme` passes.

| arranger control | shown |
|---|---|
| Reset | slot differs from the theme's own |
| Export…, Import… | layout menu |
| Bar height, Pad, Row gap, Top, Centre rows | always; Bar height and Top are the narrow variant's under a narrow window. Bar height keeps edge rows' distance from the bar's bottom |
| Look | a panel picked: its key, `Own` (inline) or `None`; opens the colour picker |
| Shape | a panel picked: `Box` `Rounded` `Pill` `Circles` (`rect` `round` `stadium` `circles`) |
| Corners | a `Rounded` panel picked: 0–24 |
| Inset | a panel picked: −24–24, writes `inset` and clears the four sides |
| Padding | a panel picked: 0–32, writes `pad` and clears the four sides |
| Text | a panel picked: an ink, as Look |
| Height | a panel picked, under More: `Fit` (no `h`), `Fill` (`h: "fill"`) |
| Inset top/right/bottom/left, Pad top/right/bottom/left | a panel picked, under More |
| Neck, Drop, Tail | a `Circles` panel picked, under More |
| Row N, Add row, Remove row | a panel picked, under More: each inner row's knobs; Remove row on an empty inner row |
| Face, Hover, Press, Glyph | a `prev` `play` `playdisc` `next` cell picked: `face` `faceHover` `facePress` `glyphInk`, as Look |
| Tab / Shift+Tab | next / previous element under the pointer, or in order |

## Adding a cell type

1. Add `src/qml/components/barcells/<Name>Cell.qml` with `required property var host` (the `BarCell`; read keys from `host.doc`), setting `implicitWidth` and `implicitHeight`.
2. In `src/qml/components/BarCell.qml`, add a `Component` for it and a case in the `sourceComponent` ternary.
3. Add it to `elements` in `src/qml/components/BarArrange.qml`, and a case in `defaultCell` if a new cell needs keys set.
4. Add a row to the cell-type table above.
5. Add a test in `tests/qml/tst_barlayout.qml` if it lays out differently from a spacer. A cell that builds rows of its own (`PanelCell`) sets `ready` until they are laid and has `finish()`; `BarCell` waits for the one and calls the other.
