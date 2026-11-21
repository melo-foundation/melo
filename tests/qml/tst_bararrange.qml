import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/bararrange.js" as B
import "../../src/qml/components/barkeys.js" as K

// The arranger's geometry on real laid-out rows: drops land in the gaps
// between cells, a pointer over overlapping rows (Hi-Fi's) means the row
// whose cells are under it, only the panel removes, a document back to the
// layout's is no edit, and an edge row's knobs move its cells, not the bar.
Item {
    id: scene
    width: 400; height: 100

    TestCase {
        name: "BarArrange"
        when: windowShown
        function settle() { wait(60) }
        function rectsOf(lay, p, r) {
            const row = lay.rowAtPlace(p, r), out = []
            for (let c = 0; c < row.cellCount(); ++c) {
                const x = lay.cellRectAt({ p: p, r: r, c: c }, lay)
                out.push(x && x.width > 0 ? x : null)
            }
            return out
        }
        function rowRectOf(lay, p, r) { return lay.rowRectAt(p, r, lay) }
        // the drag's targets over every row, panels' rows included
        function targetsOf(lay, doc, from) {
            const flat = B.flatRows(doc.rows)
            return B.dragTargets(flat, flat.map(e => rowRectOf(lay, e.p, e.r)), flat.map(e => rectsOf(lay, e.p, e.r)), from, 1)
        }
        function bandsOf(lay, doc) { return targetsOf(lay, doc, null).bands }
        function mid(lay, place) { const x = lay.cellRectAt(place, lay); return { x: x.x + x.width / 2, y: x.y + x.height / 2 } }

        // a stacked row: buttons, a wide flex cell (a scrub), more buttons
        readonly property var stacked: ({ height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
            { type: "thumb", w: 20, h: 16 }, { type: "thumb", w: 20, h: 16, r: 1 },
            { type: "thumb", flex: 1, h: 8 }, { type: "thumb", w: 30, h: 16, r: 3 } ] } ] })
        // Hi-Fi's shape: every row on the bottom edge, the bar's full height;
        // a screen panel with no cells, a title line, the transport, a big knob at the right
        readonly property var hifi: ({ height: 100, pad: 0, rowGap: 0, rows: [
            { height: 100, at: "bottom", cells: [ { type: "panel", flex: 1, h: "fill", look: "vfd", rows: [] } ] },
            { height: 100, at: "bottom", padLeft: 20, padRight: 120, padTop: 51, padBottom: 109,
              cells: [ { type: "thumb", flex: 1, h: 14 }, { type: "thumb", w: 50, h: 12 } ] },
            { height: 100, at: "bottom", padLeft: 10, padRight: 120, padTop: 107, padBottom: 53, gap: 6,
              cells: [ { type: "thumb", w: 40, h: 26 }, { type: "thumb", w: 54, h: 30, r: 1 }, { type: "thumb", w: 40, h: 26, r: 2 },
                       { type: "spacer", w: 24 }, { type: "thumb", w: 28, h: 28, r: 3 }, { type: "spacer", flex: 1 } ] },
            { height: 100, at: "bottom", padLeft: 0, padRight: 0, padTop: 80, padBottom: 80,
              cells: [ { type: "spacer", flex: 1 }, { type: "thumb", w: 60, h: 60 } ] } ] })

        function test_drops_land_in_the_gaps_between_cells() {
            const lay = layC.createObject(scene, { width: 400, doc: stacked })
            settle()
            const cs = rectsOf(lay, [], 0), rr = rowRectOf(lay, [], 0)
            const gaps = B.dropGaps(rr, cs, -1)
            compare(gaps.length, 5, "both ends and the three gaps")
            // the gap between the second button and the scrub is midway between them
            compare(gaps[2].i, 2)
            compare(gaps[2].x, (cs[1].x + cs[1].width + cs[2].x) / 2)
            // inside the scrub: the nearer edge, never its middle
            const scrub = cs[2]
            compare(B.nearestGap(gaps, scrub.x + scrub.width * 0.3).i, 2, "the left third goes before it")
            compare(B.nearestGap(gaps, scrub.x + scrub.width * 0.7).i, 3, "the right third goes after it")
            // every drop spot is within half a gap of a cell edge
            for (const g of gaps.slice(1, -1)) verify(cs.some(c => c && Math.abs(c.x - g.x) <= 5.01 || c && Math.abs(c.x + c.width - g.x) <= 5.01))
            lay.destroy()
        }

        function test_the_cell_in_flight_is_left_out_of_the_gaps() {
            const lay = layC.createObject(scene, { width: 400, doc: stacked })
            settle()
            const cs = rectsOf(lay, [], 0)
            const gaps = B.dropGaps(rowRectOf(lay, [], 0), cs, 1)
            compare(gaps.length, 4)
            compare(gaps.map(g => g.i), [0, 1, 2, 3], "indexes count the row without it")
            compare(gaps[1].x, (cs[0].x + cs[0].width + cs[2].x) / 2, "its two neighbours close up")
            lay.destroy()
        }

        function test_overlapping_rows_resolve_to_the_cells_under_the_pointer() {
            const lay = layC.createObject(scene, { width: 400, doc: hifi })
            settle()
            const bands = bandsOf(lay, hifi)
            compare(bands[0], null, "the screen is no target")
            verify(bands[1] && bands[2] && bands[3])
            const title = mid(lay, { p: [], r: 1, c: 0 }), play = mid(lay, { p: [], r: 2, c: 1 }), knob = mid(lay, { p: [], r: 3, c: 1 })
            compare(B.targetRow(bands, title.x, title.y), 1, "the title line, not the plate under it")
            compare(B.targetRow(bands, play.x, play.y), 2, "the transport, whose band holds the key")
            compare(B.targetRow(bands, knob.x, knob.y), 3, "the knob's row at the knob")
            // an edge row reaches across its own cells only: just under the
            // title line is still the title's row, not the knob's
            compare(B.targetRow(bands, title.x, bands[1].y + bands[1].height + 2), 1)
            compare(bands[3].x, lay.cellRect(3, 1, lay).x, "the knob row's band starts at the knob")
            // past the transport's last button, over its trailing spacer, is still the transport
            const eq = lay.cellRect(2, 4, lay)
            compare(B.targetRow(bands, eq.x + eq.width + 30, play.y), 2)
            lay.destroy()
        }

        // An edge row with no tall cell (emptied, or only spacers) is a target
        // at its pads: centred padTop + (height - padTop - padBottom) / 2 down
        // the row's own height, measured from the bar's bottom.
        function test_an_edge_row_with_no_tall_cell_is_a_target_at_its_pads() {
            const row = { at: "bottom", height: 100, padTop: 80, padBottom: 80, cells: [ { type: "spacer", flex: 1 } ] }
            const rr = { x: 0, y: 0, width: 400, height: 100 }
            const b = B.rowBand(row, rr, [ { x: 0, y: 50, width: 400, height: 0 } ], 1)
            verify(b !== null)
            fuzzyCompare(b.y + b.height / 2, 50, 0.01, "Hi-Fi's volume row, emptied, still means its middle")
            compare(b.x, 0); compare(b.width, 400)
            // a short row sits on the bar's bottom edge
            const low = B.rowBand({ at: "bottom", height: 24, cells: [] }, { x: 10, y: 0, width: 300, height: 100 }, [], 1)
            fuzzyCompare(low.y + low.height / 2, 88, 0.01)
            // scaled with the bar
            const big = B.rowBand(row, { x: 0, y: 0, width: 400, height: 200 }, [], 2)
            fuzzyCompare(big.y + big.height / 2, 100, 0.01)
            // a screen (a fill panel with nothing in it) is still no target
            compare(B.rowBand({ at: "bottom", cells: [ { type: "panel", h: "fill", look: "vfd", rows: [] } ] }, rr, [], 1), null)
            // a stacked one is its own rect: room to drop into
            compare(B.rowBand({ cells: [] }, { x: 0, y: 10, width: 100, height: 24 }, [], 1).height, 24)
        }

        // Between two bands that both hold the pointer, the shorter wins.
        function test_the_shorter_band_wins_a_tie() {
            const tall = { x: 0, y: 0, width: 100, height: 60 }, short = { x: 0, y: 20, width: 100, height: 10 }
            compare(B.targetRow([tall, short], 50, 25), 1)
            compare(B.targetRow([short, tall], 50, 25), 0)
            compare(B.targetRow([tall, short], 50, 50), 0, "only the tall one holds it")
        }

        // The drag's targets: the origin row's band keeps the dragged cell (a
        // single-cell row stays a target), its gaps leave it out.
        function test_the_drag_keeps_its_own_row_a_target() {
            const lay = layC.createObject(scene, { width: 400, doc: hifi })
            settle()
            const t = targetsOf(lay, hifi, { p: [], r: 3, c: 1 })
            verify(t.bands[3] !== null, "the knob's own row")
            const knob = lay.cellRect(3, 1, lay)
            compare(B.targetRow(t.bands, knob.x + knob.width / 2, knob.y + knob.height / 2), 3)
            compare(t.gaps[3].map(g => g.i), [0, 1], "its gaps skip it: before and after the spacer")
            const none = targetsOf(lay, hifi, null)
            compare(none.gaps[2].length, 7, "from the shelf every cell bounds a gap")
            lay.destroy()
        }

        // An edge row's Position reads the band's middle in document units.
        function test_position_reads_through_the_bar_scale() {
            // bar 200 px drawn at 2x a 100 px document; band middle 80 px down
            compare(B.edgePosition({ y: 70, height: 20 }, 200, 100, 2), 40)
            // bar taller than the document scaled: measured from where the document starts
            compare(B.edgePosition({ y: 70, height: 20 }, 220, 100, 2), 30)
            compare(B.edgePosition(null, 200, 100, 2), 50, "no band: the middle")
        }

        // A commit back to the layout clears the override; otherwise it is written.
        function test_a_commit_back_to_the_layout_clears() {
            const base = { id: "x", height: 77, rows: [ { cells: [ { type: "play" } ] } ] }
            compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, true), "clear")
            compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, false), "none")
            const edited = JSON.parse(JSON.stringify(base)); edited.height = 80
            compare(B.commitAction(edited, base, false), "set")
        }

        // The cell in flight leaves its centre with the row: one centred cell after the drop.
        function test_a_lifted_cell_leaves_its_centre() {
            const cells = [ { type: "prev" }, { type: "play", centre: true }, { type: "next" } ]
            const c = B.lift(cells[1])
            verify(c.centre === undefined)
            compare(cells[1].centre, true, "the row's copy is untouched")
        }

        // Centre stays with a cell moved within its row; it passes to the
        // neighbour only when the cell leaves the row.
        function test_a_centred_cell_keeps_the_centre_in_its_row() {
            const row = () => [ { cells: [ { type: "prev" }, { type: "play", centre: true }, { type: "next" } ] }, { cells: [ { type: "time" } ] } ]
            const same = row(); B.moveCell(same, { p: [], r: 0, c: 1 }, { p: [], r: 0, i: 1 }, B.lift(same[0].cells[1]))
            verify(B.sameDoc(same, row()), "dropped where it started: the row unchanged")
            const along = row(); B.moveCell(along, { p: [], r: 0, c: 1 }, { p: [], r: 0, i: 2 }, B.lift(along[0].cells[1]))
            compare(along[0].cells.map(c => c.type), ["prev", "next", "play"])
            compare(along[0].cells.filter(c => c.centre === true).map(c => c.type), ["play"], "one slot along: Play still centred")
            const away = row(); B.moveCell(away, { p: [], r: 0, c: 1 }, { p: [], r: 1, i: 1 }, B.lift(away[0].cells[1]))
            compare(away[0].cells.filter(c => c.centre === true).map(c => c.type), ["next"], "to another row: the neighbour takes it")
            verify(away[1].cells[1].centre === undefined)
            const off = row(); B.moveCell(off, { p: [], r: 0, c: 1 }, null, B.lift(off[0].cells[1]))
            compare(off[0].cells.filter(c => c.centre === true).map(c => c.type), ["next"], "removed: the neighbour takes it")
        }

        // An emptied edge row spans its pads as BarRow does, and gives way to
        // a cell band within a few px: under Hi-Fi's scrub is the scrub row.
        function test_an_emptied_edge_row_spans_its_pads_and_gives_way() {
            const d = JSON.parse(JSON.stringify(hifi))
            d.rows[3].cells = [ { type: "spacer", flex: 1 } ]        // the knob moved out
            d.rows[1].cells = []                                     // and the title line emptied
            const scrubRow = { height: 100, at: "bottom", padLeft: 20, padRight: 120, padTop: 74, padBottom: 86,
                               cells: [ { type: "thumb", flex: 1, h: 6 } ] }
            d.rows.push(scrubRow)
            const lay = layC.createObject(scene, { width: 400, doc: d })
            settle()
            const bands = bandsOf(lay, d)
            compare(bands[1].x, 20, "from padLeft"); compare(bands[1].width, 400 - 20 - 120, "to width - padRight")
            const scrub = lay.cellRect(4, 0, lay)
            compare(B.targetRow(bands, scrub.x + 100, scrub.y + scrub.height + 2), 4, "just under the scrub: the scrub row")
            compare(B.targetRow(bands, 390, 50), 3, "where the knob was: its emptied row")
            lay.destroy()
        }

        function test_only_the_panel_removes() {
            const at = { p: [], r: 0, i: 2 }
            compare(B.releaseAction(false, true, at), "place", "inside the bar: a drop")
            compare(B.releaseAction(false, true, null), "cancel", "nowhere shown: nothing")
            compare(B.releaseAction(true, true, null), "remove", "over the panel: off the bar")
            compare(B.releaseAction(true, false, null), "cancel", "a shelf drag back to the shelf: nothing")
        }

        function test_a_document_back_to_the_layout_is_no_edit() {
            const a = { id: "x", height: 100, rows: [ { height: 24, cells: [ { type: "play", size: 24 } ] } ] }
            const b = JSON.parse(JSON.stringify(a))
            verify(B.sameDoc(a, b))
            b.rows[0].cells[0].size = 24.0
            verify(B.sameDoc(a, b), "100 and 100.0 are one number")
            b.rows[0].extra = undefined
            verify(B.sameDoc(a, b), "an unset key is no key")
            b.rows[0].cells[0].size = 25
            verify(!B.sameDoc(a, b))
            verify(!B.sameDoc(a, { id: "x", height: 100, rows: [] }))
        }

        function test_a_slider_range_holds_the_value() {
            compare(B.range(16, 64, 100), { from: 16, to: 100 })
            compare(B.range(0, 32, -4), { from: -4, to: 32 })
            compare(B.range(16, 64, 24), { from: 16, to: 64 })
        }

        // an unset knob opens the picker on what is drawn in its place
        function test_an_unset_knob_opens_on_what_is_drawn() {
            const all = k => true, none = k => false
            compare(B.drawnKey("face", { type: "play" }, "accent", all), "accent")
            compare(B.drawnKey("faceHover", { type: "play" }, "accent", all), "accentHover")
            compare(B.drawnKey("faceHover", { type: "play" }, "accent", none), "accent")
            compare(B.drawnKey("facePress", { type: "play" }, "accent", k => k === "accentHover"), "accentHover")
            compare(B.drawnKey("faceHover", { type: "play", face: "trKey" }, "trKey", all), "trKey")
            compare(B.drawnKey("glyphInk", { type: "play", disc: true }, "accent", all), "textOnAccent")
            compare(B.drawnKey("glyphInk", { type: "playdisc" }, "accent", all), "textOnAccent")
            compare(B.drawnKey("glyphInk", { type: "next" }, "accent", all), "control")
            compare(B.drawnKey("look", { type: "panel" }, "accent", all), "")
        }

        function test_an_edge_row_height_leaves_the_bar() {
            const d = JSON.parse(JSON.stringify(hifi))
            B.withRowHeight(d, d, 2, 37)
            compare(d.height, 100, "an edge row is not stacked: the bar stays")
            const s = JSON.parse(JSON.stringify(stacked))
            B.withRowHeight(s, s, 0, 30)
            compare(s.height, 50, "a stacked row's growth is the bar's")
        }

        function test_an_edge_row_is_placed_where_asked() {
            const d = JSON.parse(JSON.stringify(hifi))
            B.placeEdgeRow(d.rows[2], 100, 30)
            const lay = layC.createObject(scene, { width: 400, doc: d })
            settle()
            const play = lay.cellRect(2, 1, lay)
            fuzzyCompare(play.y + play.height / 2, 30, 1, "the transport's middle 30 px below the top")
            compare(lay.height, 100)
            lay.destroy()
        }

        // the bar's own height: stacked rows stay, edge rows keep their cells' distance from the bottom
        function test_the_bar_height_keeps_edge_rows_on_the_bottom() {
            const s = JSON.parse(JSON.stringify(stacked))
            B.withBarHeight(s, s, 60)
            compare(s.height, 60); compare(s.rows[0].height, 20, "a stacked row keeps its height")
            const d = JSON.parse(JSON.stringify(hifi))
            const before = d.rows.map(r => r.at === "bottom" && (r.cells || []).length ? 100 - (r.height - r.padTop + r.padBottom) / 2 : undefined)
            B.withBarHeight(d, d, 130)
            compare(d.height, 130)
            for (let r = 1; r < d.rows.length; ++r) {
                const row = d.rows[r]
                compare(row.height, 130, "an edge row is the bar's height")
                compare(row.padTop + row.padBottom, 130)
                compare(row.padTop, 130 - (100 - before[r]), "as far above the bottom as before")
            }
            B.withBarHeight(d, d, 10)
            compare(d.height, 24, "24 at least")
            for (let r = 1; r < d.rows.length; ++r) verify(d.rows[r].padTop >= 0 && d.rows[r].padTop <= 24, "Position within the bar")
            const lay = layC.createObject(scene, { width: 400, height: 130, doc: (function () { const e = JSON.parse(JSON.stringify(hifi)); B.withBarHeight(e, e, 130); return e })() })
            settle()
            const play = lay.cellRect(2, 1, lay)
            // the test deck's transport sits 23 px above the bottom of its 100 px bar
            fuzzyCompare(130 - (play.y + play.height / 2), 23, 1, "the transport stays 23 px above the bottom")
            lay.destroy()
        }
        // the shown Position wins over the pads when the arranger passes it
        function test_the_bar_height_takes_the_shown_position() {
            const d = { height: 100, rows: [ { at: "bottom", height: 24, cells: [ { type: "play" } ] } ] }
            B.withBarHeight(d, d, 80, [88])
            compare([d.rows[0].height, d.rows[0].padTop, d.rows[0].padBottom], [80, 68, 12])
        }

        // ---- panels ----
        // a stacked row: a thumb, a panel holding two thumbs as tall as the panel, a thumb
        readonly property var withPanel: ({ height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
            { type: "thumb", w: 20, h: 16 },
            { type: "panel", rows: [ { height: 20, gap: 4, cells: [ { type: "thumb", w: 20, h: 20, r: 1 }, { type: "thumb", w: 20, h: 20, r: 2 } ] } ] },
            { type: "thumb", w: 20, h: 16, r: 3 } ] } ] })
        // Hi-Fi's deck: the display a fill panel holding the title and scrub lines,
        // the transport and the knob over it
        readonly property var deck: ({ height: 100, pad: 0, rowGap: 0, rows: [
            { height: 100, at: "bottom", padLeft: 13, padRight: 136, cells: [ { type: "panel", flex: 1, h: "fill", look: "vfd", rows: [
                { at: "bottom", height: 100, padLeft: 12, padRight: 12, padTop: 51, padBottom: 109, cells: [ { type: "thumb", flex: 1, h: 14 } ] },
                { at: "bottom", height: 100, padLeft: 12, padRight: 12, padTop: 76, padBottom: 84, cells: [ { type: "thumb", flex: 1, h: 6, r: 1 } ] } ] } ] },
            { height: 100, at: "bottom", padLeft: 13, padRight: 136, padTop: 107, padBottom: 53, gap: 6,
              cells: [ { type: "thumb", w: 40, h: 26, r: 2 }, { type: "thumb", w: 54, h: 30, r: 3 }, { type: "thumb", w: 40, h: 26, r: 4 }, { type: "spacer", flex: 1 } ] },
            { height: 100, at: "bottom", padTop: 80, padBottom: 80, cells: [ { type: "spacer", flex: 1 }, { type: "thumb", w: 60, h: 60, r: 5 } ] } ] })

        function test_the_rows_flatten_depth_first() {
            const rows = [ { cells: [ { type: "panel", rows: [ { cells: [ { type: "panel", rows: [ { cells: [] } ] } ] }, { cells: [] } ] } ] },
                           { cells: [ { type: "play" } ] } ]
            compare(B.flatRows(rows).map(e => JSON.stringify([e.p, e.r])),
                    ["[[],0]", "[[[0,0]],0]", "[[[0,0],[0,0]],0]", "[[[0,0]],1]", "[[],1]"])
            verify(B.flatRows(rows)[3].row === rows[0].cells[0].rows[1])
            verify(B.rowsAt(rows, [[0, 0], [0, 0]]) === rows[0].cells[0].rows[0].cells[0].rows)
            compare(B.rowsAt(rows, [[1, 0]]), null, "a play key holds no rows")
            compare(B.cellAt(rows, { p: [], r: 1, c: 0 }).type, "play")
            compare(B.cellAt(rows, { p: [[0, 0]], r: 0, c: 0 }).type, "panel")
            compare(B.cellAt(rows, { p: [[0, 0]], r: 1, c: 0 }), null)
            verify(B.within([[0, 0], [0, 0]], { p: [], r: 0, c: 0 }))
            verify(B.within([[0, 0], [0, 0]], { p: [[0, 0]], r: 0, c: 0 }))
            verify(!B.within([[0, 0]], { p: [[0, 0]], r: 0, c: 0 }), "the panel's own row is outside it")
            verify(!B.within([[1, 0]], { p: [], r: 0, c: 0 }))
        }

        function test_a_cell_moves_into_a_panel() {
            const rows = [ { cells: [ { type: "play" }, { type: "next" }, { type: "panel", rows: [ { cells: [ { type: "thumb" } ] } ] } ] } ]
            B.moveCell(rows, { p: [], r: 0, c: 0 }, { p: [[0, 2]], r: 0, i: 0 }, B.lift(rows[0].cells[0]))
            compare(rows[0].cells.map(c => c.type), ["next", "panel"])
            compare(rows[0].cells[1].rows[0].cells.map(c => c.type), ["play", "thumb"], "the panel now at c 1 holds it")
        }

        function test_a_cell_moves_out_of_a_panel() {
            const rows = [ { cells: [ { type: "next" }, { type: "panel", rows: [ { cells: [ { type: "thumb" }, { type: "play", centre: true }, { type: "title" } ] } ] } ] } ]
            B.moveCell(rows, { p: [[0, 1]], r: 0, c: 1 }, { p: [], r: 0, i: 0 }, B.lift(rows[0].cells[1].rows[0].cells[1]), true)
            compare(rows[0].cells.map(c => c.type), ["play", "next", "panel"])
            verify(rows[0].cells[0]._drag === true)
            compare(rows[0].cells[2].rows[0].cells.map(c => c.type), ["thumb", "title"])
            compare(rows[0].cells[2].rows[0].cells.filter(c => c.centre === true).map(c => c.type), ["title"], "leaving its row, the neighbour takes the centre")
            // within the panel's row the centre stays with it
            const within = [ { cells: [ { type: "panel", rows: [ { cells: [ { type: "prev" }, { type: "play", centre: true }, { type: "next" } ] } ] } ] } ]
            B.moveCell(within, { p: [[0, 0]], r: 0, c: 1 }, { p: [[0, 0]], r: 0, i: 2 }, B.lift(within[0].cells[0].rows[0].cells[1]))
            compare(within[0].cells[0].rows[0].cells.filter(c => c.centre === true).map(c => c.type), ["play"])
            // a panel is never put inside itself
            const self = [ { cells: [ { type: "panel", rows: [ { cells: [] } ] } ] } ]
            B.moveCell(self, { p: [], r: 0, c: 0 }, { p: [[0, 0]], r: 0, i: 0 }, B.lift(self[0].cells[0]))
            compare(self[0].cells.length, 1); compare(self[0].cells[0].rows[0].cells.length, 0)
            // a target row that is gone, or an origin that is: nothing moves, nothing is lost
            const gone = [ { cells: [ { type: "play" }, { type: "panel", rows: [] } ] } ]
            B.moveCell(gone, { p: [], r: 0, c: 0 }, { p: [[0, 1]], r: 1, i: 0 }, B.lift(gone[0].cells[0]))
            B.moveCell(gone, { p: [], r: 0, c: 0 }, { p: [], r: 3, i: 0 }, B.lift(gone[0].cells[0]))
            B.moveCell(gone, { p: [[0, 0]], r: 0, c: 0 }, { p: [], r: 0, i: 0 }, { type: "next" })
            B.moveCell(gone, { p: [], r: 2, c: 0 }, null, { type: "next" })
            compare(gone[0].cells.map(c => c.type), ["play", "panel"])
        }

        function test_a_drop_into_a_panel_without_rows_makes_its_first() {
            const rows = [ { cells: [ { type: "play" }, { type: "panel", rows: [] } ] } ]
            B.moveCell(rows, { p: [], r: 0, c: 0 }, { p: [[0, 1]], r: 0, i: 0 }, B.lift(rows[0].cells[0]))
            compare(rows[0].cells.map(c => c.type), ["panel"])
            compare(JSON.stringify(rows[0].cells[0].rows), JSON.stringify([ { height: 24, gap: 8, cells: [ { type: "play" } ] } ]))
            // its drop target: the panel itself, as row 0 inside it
            const open = [ { cells: [ { type: "next" }, { type: "panel", rows: [] }, { type: "panel", rows: [ { cells: [] } ] } ] } ]
            compare(B.dragRows(open).map(e => JSON.stringify([e.p, e.r, e.open || null])),
                    ["[[],0,null]", "[[[0,1]],0,{\"p\":[],\"r\":0,\"c\":1}]", "[[[0,2]],0,null]"])
            verify(B.dragRows(open)[1].row.cells.length === 0)
        }

        function test_a_flex_cell_in_a_panel_widens_the_panels_round_it() {
            const rows = [ { cells: [ { type: "thumb" }, { type: "panel", rows: [ { cells: [ { type: "panel", rows: [ { cells: [] } ] } ] } ] },
                                      { type: "panel", w: 80, rows: [ { cells: [] } ] } ] } ]
            B.flexUp(rows, [[0, 1], [0, 0]], { type: "title", flex: 1 })
            compare(rows[0].cells[1].flex, 1, "the outer panel")
            compare(rows[0].cells[1].rows[0].cells[0].flex, 1, "the inner panel")
            B.flexUp(rows, [[0, 2]], { type: "title", flex: 2 })
            compare(rows[0].cells[2].flex, undefined, "a panel of its own width keeps it")
            B.flexUp(rows, [[0, 1]], { type: "play" })
            compare(rows[0].cells[1].flex, 1, "a cell of its own width changes nothing")
        }

        function test_the_inner_row_wins_inside_the_panel() {
            const lay = layC.createObject(scene, { width: 400, doc: withPanel })
            settle()
            const bands = bandsOf(lay, withPanel)
            compare(bands.length, 2)
            verify(bands[0] && bands[1])
            compare(bands[1].height, bands[0].height, "the inner band as tall as the outer: the tie goes inside")
            const inner = mid(lay, { p: [[0, 1]], r: 0, c: 1 }), beside = mid(lay, { p: [], r: 0, c: 0 })
            compare(B.targetRow(bands, inner.x, inner.y), 1, "inside the panel: its row")
            compare(B.targetRow(bands, beside.x, beside.y), 0, "beside it: the outer row")
            lay.destroy()
        }

        function test_a_panel_never_lands_inside_itself() {
            const lay = layC.createObject(scene, { width: 400, doc: withPanel })
            settle()
            const t = targetsOf(lay, withPanel, { p: [], r: 0, c: 1 })
            verify(t.bands[0] !== null, "the row it came from")
            compare(t.bands[1], null, "its own rows")
            const inner = mid(lay, { p: [[0, 1]], r: 0, c: 1 })
            compare(B.targetRow(t.bands, inner.x, inner.y), 0)
            compare(t.gaps[0].map(g => g.i), [0, 1, 2], "its gaps skip it")
            // a cell from inside it: its row a target, the gaps without it
            const out = targetsOf(lay, withPanel, { p: [[0, 1]], r: 0, c: 0 })
            verify(out.bands[1] !== null)
            compare(out.gaps[1].map(g => g.i), [0, 1])
            compare(out.gaps[0].map(g => g.i), [0, 1, 2, 3])
            lay.destroy()
        }

        function test_a_fill_panel_under_other_rows_gives_way() {
            const lay = layC.createObject(scene, { width: 400, doc: deck })
            settle()
            const bands = bandsOf(lay, deck)
            compare(bands.length, 5, "the display, its two lines, the transport, the knob")
            const play = mid(lay, { p: [], r: 1, c: 1 }), title = mid(lay, { p: [[0, 0]], r: 0, c: 0 })
            const scrub = mid(lay, { p: [[0, 0]], r: 1, c: 0 }), knob = mid(lay, { p: [], r: 2, c: 1 })
            compare(B.targetRow(bands, play.x, play.y), 3, "the transport keys: the transport, not the display")
            compare(B.targetRow(bands, title.x, title.y), 1, "the title line inside the display")
            compare(B.targetRow(bands, scrub.x, scrub.y), 2, "the scrub line inside the display")
            compare(B.targetRow(bands, knob.x, knob.y), 4)
            // a display line nearly as tall as the bar still gives way to the transport drawn over it
            const tall = JSON.parse(JSON.stringify(deck))
            tall.rows[0].cells[0].rows = [ { at: "bottom", height: 100, cells: [ { type: "thumb", flex: 1, h: 90 } ] } ]
            tall.rows[1].padTop = 60; tall.rows[1].padBottom = 0
            const lay3 = layC.createObject(scene, { width: 400, doc: tall })
            settle()
            const tb = bandsOf(lay3, tall)
            compare(tb[1].depth, 1); verify(tb[1].height > tb[2].height)
            const tplay = mid(lay3, { p: [], r: 1, c: 1 })
            compare(B.targetRow(tb, tplay.x, tplay.y), 2, "the transport over a tall display line")
            lay3.destroy()
            // an empty display takes a drop into its empty row
            const empty = JSON.parse(JSON.stringify(deck))
            empty.rows[0].cells[0].rows = [ { cells: [] } ]
            const lay2 = layC.createObject(scene, { width: 400, doc: empty })
            settle()
            const eb = bandsOf(lay2, empty)
            compare(eb[0], null, "the screen's own row is no target")
            verify(eb[1] !== null, "its empty row is")
            const top = lay2.rowRectAt([[0, 0]], 0, lay2)
            compare(B.targetRow(eb, top.x + 20, top.y + 4), 1)
            const eplay = mid(lay2, { p: [], r: 1, c: 1 })
            compare(B.targetRow(eb, eplay.x, eplay.y), 2, "the transport keys over the empty display")
            const g = B.nearestGap(targetsOf(lay2, empty, null).gaps[1], top.x + 20)
            compare(g.i, 0)
            lay2.destroy()
            lay.destroy()
        }

        // Tab's stack: every row and cell under a point, innermost first, named as
        // "p r" for a row and "p r:c" for a cell
        function stackOf(lay, doc, pt) {
            const els = B.docOrder(doc.rows).map(e => Object.assign({ rect: e.c !== undefined
                ? lay.cellRectAt(e, lay) : lay.rowRectAt(e.p, e.r, lay) }, e))
            return B.stackAt(els, pt.x, pt.y).map(i => { const e = els[i]
                return JSON.stringify(e.p) + " " + e.r + (e.c !== undefined ? ":" + e.c : "") })
        }
        function test_tab_goes_out_from_a_cell_in_a_panel() {
            const lay = layC.createObject(scene, { width: 400, doc: withPanel })
            settle()
            compare(stackOf(lay, withPanel, mid(lay, { p: [[0, 1]], r: 0, c: 0 })),
                    [ "[[0,1]] 0:0", "[[0,1]] 0", "[] 0:1", "[] 0" ], "the cell, its row, the panel, the bar's row")
            compare(stackOf(lay, withPanel, mid(lay, { p: [], r: 0, c: 0 })), [ "[] 0:0", "[] 0" ])
            compare(stackOf(lay, withPanel, { x: 399, y: 99 }), [], "nothing under the pointer")
            lay.destroy()
        }
        function test_tab_goes_out_through_nested_panels() {
            const doc = { height: 60, pad: 0, rows: [ { height: 40, cells: [
                { type: "thumb", w: 20, h: 16 },
                { type: "panel", pad: 4, rows: [ { height: 32, gap: 4, cells: [ { type: "thumb", w: 20, h: 20, r: 1 },
                    { type: "panel", pad: 4, rows: [ { height: 24, cells: [ { type: "thumb", w: 20, h: 16, r: 2 } ] } ] } ] } ] } ] } ] }
            const lay = layC.createObject(scene, { width: 400, doc: doc })
            settle()
            compare(stackOf(lay, doc, mid(lay, { p: [[0, 1], [0, 1]], r: 0, c: 0 })),
                    [ "[[0,1],[0,1]] 0:0", "[[0,1],[0,1]] 0", "[[0,1]] 0:1", "[[0,1]] 0", "[] 0:1", "[] 0" ])
            lay.destroy()
        }
        // Hi-Fi: edge rows the bar's height over and under each other
        function test_tab_through_overlapping_edge_rows() {
            const lay = layC.createObject(scene, { width: 400, doc: deck })
            settle()
            // the title line in the display: its line, the other line, the display, then the bar's rows
            compare(stackOf(lay, deck, mid(lay, { p: [[0, 0]], r: 0, c: 0 })),
                    [ "[[0,0]] 0:0", "[[0,0]] 0", "[[0,0]] 1", "[] 0:0", "[] 0", "[] 1", "[] 2" ])
            // a transport key over the display
            const s = stackOf(lay, deck, mid(lay, { p: [], r: 1, c: 1 }))
            compare(s[0], "[] 1:1", "the key first, as a click picks it")
            compare(s.slice(-3), [ "[] 0", "[] 1", "[] 2" ], "the bar's rows last")
            verify(s.indexOf("[] 0:0") >= 0, "the display under it")
            compare(K.stackCount(s, s[1]), "2 of " + s.length, "Tab once: the second of the stack")
            compare(K.stackCount(s, s[s.length - 1]), s.length + " of " + s.length)
            lay.destroy()
        }
    }
    Component { id: layC; BarLayout { height: 100 } }
}
