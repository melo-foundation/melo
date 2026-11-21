import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"
import "../../src/qml/components/barplate.js" as Plate

// The bar renderer on a document of spacers, which need nothing from the
// app: flex cells share what is left, a centred cell's sides lay out from
// it, a cell under its minWidth steps aside, a variant's rows replace the
// document's under its width. The numbers are the rule in docs/bar-layout.md.
Item {
    id: scene
    width: 300; height: 100

    TestCase {
        name: "BarLayout"
        when: windowShown
        function cell(lay, r, i) { return lay.rowAt(r).cellAt(i) }
        function settle() { wait(60) }

        function test_flex_shares_the_leftover() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", flex: 1 }, { type: "spacer", w: 30 } ] } ] } })
            settle()
            compare(cell(lay, 0, 0).x, 0); compare(cell(lay, 0, 0).width, 50)
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 1).width, 200)
            compare(cell(lay, 0, 2).x, 270); compare(cell(lay, 0, 2).width, 30)
            lay.destroy()
        }
        // Either side on its own: a side that names its own padding wins; the
        // other still takes `pad`.
        function test_a_side_can_be_padded_on_its_own() {
            const flexed = (doc) => {
                const lay = flexC.createObject(null, { width: 300, doc: doc })
                settle(); return lay
            }
            // pad alone: both ends
            let lay = flexed({ height: 40, pad: 10, rows: [ { height: 20, cells: [
                { type: "spacer", flex: 1 } ] } ] })
            // the row is offset by the left pad, so a cell's x is its row's;
            // what the padding changes is the room the row has
            compare(cell(lay, 0, 0).width, 280, "pad takes off both ends")
            lay.destroy()
            // padRight alone on the document: the left keeps the theme's
            lay = flexed({ height: 40, pad: 10, padRight: 40, rows: [ { height: 20, cells: [
                { type: "spacer", flex: 1 } ] } ] })
            compare(cell(lay, 0, 0).width, 250, "only the right end pulls in")
            lay.destroy()
            // and a row may name one of its own, overriding the document's
            lay = flexed({ height: 40, pad: 10, rows: [ { height: 20, padRight: 60, cells: [
                { type: "spacer", flex: 1 } ] } ] })
            compare(cell(lay, 0, 0).width, 230, "the row's right padding wins")
            lay.destroy()
        }

        // Gap after. `gap` is the space before a cell; `gapAfter` holds the
        // last cell in a run off the end, and pushes the next cell away
        // without that cell naming a gap of its own.
        function test_a_cell_can_hold_the_space_after_it() {
            const flexed = (doc) => {
                const lay = flexC.createObject(null, { width: 300, doc: doc })
                settle(); return lay
            }
            // the flex cell is last: its gapAfter comes off its own width
            let lay = flexed({ height: 40, pad: 0, rows: [ { height: 20, gap: 0, cells: [
                { type: "spacer", w: 50 },
                { type: "spacer", flex: 1, gapAfter: 30 } ] } ] })
            compare(cell(lay, 0, 1).x, 50, "the run still starts where it did")
            compare(cell(lay, 0, 1).width, 220, "the trailing gap is held off the end")
            lay.destroy()
            // between two cells it ADDS to the next one's own gap
            lay = flexed({ height: 40, pad: 0, rows: [ { height: 20, gap: 0, cells: [
                { type: "spacer", w: 50, gapAfter: 12 },
                { type: "spacer", w: 40, gap: 8 },
                { type: "spacer", flex: 1 } ] } ] })
            compare(cell(lay, 0, 1).x, 70, "12 after the first plus 8 before the second")
            compare(cell(lay, 0, 2).x, 110, "and the run carries on from there")
            lay.destroy()
            // nothing set adds no space
            lay = flexed({ height: 40, pad: 0, rows: [ { height: 20, gap: 0, cells: [
                { type: "spacer", w: 50 },
                { type: "spacer", w: 40 } ] } ] })
            compare(cell(lay, 0, 1).x, 50, "no gapAfter, no space")
            lay.destroy()
        }

        // A maximum on a flex cell: it stops there, and the flex cell without
        // one takes what it left. Spacers across 300px, 10px gaps: 280 to share.
        function test_a_flex_cell_stops_at_its_maxW() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", flex: 1, maxW: 60 }, { type: "spacer", flex: 1 }, { type: "spacer", w: 10 } ] } ] } })
            settle()
            compare(cell(lay, 0, 0).width, 60)
            compare(cell(lay, 0, 1).x, 70); compare(cell(lay, 0, 1).width, 210)
            lay.destroy()
        }
        function test_a_centred_cell_and_its_sides() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 40 }, { type: "spacer", w: 100, centre: true }, { type: "spacer", w: 40 } ] } ] } })
            settle()
            compare(cell(lay, 0, 1).x, 100)           // centred
            compare(cell(lay, 0, 0).x, 50)            // hugs the centre, a gap before it
            compare(cell(lay, 0, 2).x, 210)           // hugs the centre, a gap after it
            lay.destroy()
        }
        function test_a_side_with_flex_fills_its_half() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 20 }, { type: "spacer", flex: 1 }, { type: "spacer", w: 100, centre: true },
                    { type: "spacer", flex: 1 }, { type: "spacer", w: 20 } ] } ] } })
            settle()
            compare(cell(lay, 0, 0).x, 0)             // from the edge
            compare(cell(lay, 0, 1).width, 60)        // 90 to the centre, less 20 and two gaps
            compare(cell(lay, 0, 4).x, 280)           // to the edge
            lay.destroy()
        }
        function test_a_cell_under_its_minWidth_steps_aside() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50, minWidth: 500 }, { type: "spacer", flex: 1 } ] } ] } })
            settle()
            verify(!cell(lay, 0, 0).visible)
            compare(cell(lay, 0, 1).x, 0); compare(cell(lay, 0, 1).width, 300)
            lay.width = 600; settle()
            verify(cell(lay, 0, 0).visible)
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 1).width, 540)
            lay.destroy()
        }
        function test_a_variant_replaces_the_rows_under_its_width() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 77, pad: 0,
                rows: [ { height: 20, cells: [ { type: "spacer", w: 10 } ] }, { height: 20, cells: [ { type: "spacer", w: 10 } ] } ],
                variants: [ { maxWidth: 400, height: 56, rows: [ { height: 20, cells: [ { type: "spacer", w: 10 } ] } ] } ] } })
            settle()
            compare(lay.rowDocs.length, 1); compare(lay.barHeight, Theme.bar(56))
            lay.width = 500; settle()
            compare(lay.rowDocs.length, 2); compare(lay.barHeight, Theme.bar(77))
            lay.destroy()
        }
        function test_a_gap_on_the_first_cell_insets_it_from_the_edge() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50, gap: 20 }, { type: "spacer", flex: 1 },
                    { type: "spacer", w: 60, centre: true }, { type: "spacer", flex: 1 }, { type: "spacer", w: 30, gap: 5 } ] } ] } })
            settle()
            compare(cell(lay, 0, 0).x, 20)            // the row's gap does not apply at the edge; the cell's own does
            compare(cell(lay, 0, 2).x, 120)           // centred
            compare(cell(lay, 0, 3).x, 190)           // the first after the centre: its gap is the gap from the centre, no inset
            compare(cell(lay, 0, 4).x, 270)           // to the edge, its gap before it
            lay.destroy()
        }
        function test_both_arrangements_stay_built_across_the_threshold() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 77, pad: 0,
                rows: [ { height: 20, cells: [ { type: "spacer", w: 10 }, { type: "spacer", w: 20 } ] } ],
                variants: [ { maxWidth: 400, height: 56, rows: [ { height: 20, cells: [ { type: "spacer", w: 10 } ] } ] } ] } })
            settle()
            const built = Theme.cellBuilds
            verify(lay.alt); compare(lay.rowAt(0).cellCount(), 1)
            lay.width = 500; settle()
            verify(!lay.alt); compare(lay.rowAt(0).cellCount(), 2)
            lay.width = 300; settle()
            verify(lay.alt); compare(lay.rowAt(0).cellCount(), 1)
            compare(Theme.cellBuilds, built)        // crossing twice built nothing: both sets were kept
            lay.destroy()
        }
        // A morph: the bar says it is morphing, a new document with other
        // cells arrives — the cell that goes squeezes to nothing where it
        // stood, the one that comes opens where it belongs, the others glide
        function test_a_morph_squeezes_cells_in_and_out() {
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", w: 30 }, { type: "spacer", w: 20 } ] } ] } })
            settle()
            compare(cell(lay, 0, 2).x, 100)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = { height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", w: 20 }, { type: "spacer", w: 40 } ] } ] }
            wait(20)
            compare(lay.rowAt(0).cellCount(), 4)      // the one going is still there, on its way out
            verify(cell(lay, 0, 1).leaving)
            compare(cell(lay, 0, 3).x, 90)            // the one coming is where it belongs from its first frame
            wait(80)
            verify(cell(lay, 0, 1).width > 0 && cell(lay, 0, 1).width < 30)    // squeezing out
            verify(cell(lay, 0, 3).width > 0 && cell(lay, 0, 3).width < 40)    // squeezing in
            verify(cell(lay, 0, 2).x < 90 && cell(lay, 0, 2).x > 60)           // gliding
            wait(300)
            compare(lay.rowAt(0).cellCount(), 3)      // gone
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 2).x, 90); compare(cell(lay, 0, 2).width, 40)
            lay.destroy()
        }
        // An edit animates like a morph does. No morph is in flight here and
        // no drag: a row that has drawn once animates any later change to its
        // cells.
        function test_a_cell_added_by_an_edit_opens_where_it_belongs() {
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", w: 40 } ] } ] } })
            settle()
            compare(cell(lay, 0, 1).x, 60)
            verify(!cell(lay, 0, 0).gliding)          // nothing is moving yet
            lay.doc = { height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", w: 30 }, { type: "spacer", w: 40 } ] } ] }
            wait(20)
            compare(lay.rowAt(0).cellCount(), 3)
            verify(lay.rowAt(0).animating)            // the row is drawing the change
            verify(cell(lay, 0, 1).gliding)
            compare(cell(lay, 0, 1).x, 60)            // the new one opens where it belongs
            wait(80)
            verify(cell(lay, 0, 1).width > 0 && cell(lay, 0, 1).width < 30)   // still opening
            wait(400)
            compare(cell(lay, 0, 1).width, 30); compare(cell(lay, 0, 2).x, 100)
            verify(!lay.rowAt(0).animating)
            lay.destroy()
        }
        // A cell is keyed by its kind, so an edit reuses the item: the thumb
        // keeps its artwork and glides to its new size. Spacers are keyed by
        // their document (several per row, and a spacer is its width);
        // rebuilding one loses nothing.
        function test_an_edit_keeps_the_cell_and_glides() {
            const lay = flexC.createObject(null, { width: 400,
                bar: { morphing: false, docOverride: null, customising: false }, doc: {
                height: 40, pad: 0, rows: [ { height: 30, gap: 10, cells: [
                    { type: "thumb", w: 48, h: 28 }, { type: "spacer", w: 20 } ] } ] } })
            wait(150)
            const thumb = cell(lay, 0, 0)
            const builds = Theme.cellBuilds
            compare(thumb.width, Theme.art(48))
            lay.doc = { height: 40, pad: 0, rows: [ { height: 30, gap: 10, cells: [
                    { type: "thumb", w: 64, h: 37 }, { type: "spacer", w: 20 } ] } ] }
            wait(25)
            compare(Theme.cellBuilds, builds)         // nothing was rebuilt
            compare(cell(lay, 0, 0), thumb)           // the same item
            compare(lay.rowAt(0).cellCount(), 2)      // no insert, no remove
            const w = cell(lay, 0, 0).width
            verify(w > Theme.art(48) && w < Theme.art(64))   // gliding, not re-opening
            wait(400)
            compare(cell(lay, 0, 0).width, Theme.art(64))
            lay.destroy()
        }
        // A width change is laid out in the same frame. Deferred through
        // Qt.callLater, every frame of a resize would draw cells placed for the
        // previous width: jitter, worst in the centre layout, where every
        // cell's x comes off the width.
        function test_a_width_change_is_laid_out_before_the_frame() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "spacer", w: 50 }, { type: "spacer", flex: 1 }, { type: "spacer", w: 30 } ] } ] } })
            settle()
            compare(cell(lay, 0, 2).x, 270)
            lay.width = 500
            compare(cell(lay, 0, 2).x, 470)      // no wait: before anything is drawn
            compare(cell(lay, 0, 1).width, 400)
            lay.width = 300
            compare(cell(lay, 0, 2).x, 270)
            lay.destroy()
        }
        // the arriving renderer of a swap that neither rises nor drops: its own height
        Component { id: ownHC; BarLayout { height: barHeight } }
        // A layout built with an empty row sums its rows without a binding loop,
        // built at once or a slice at a time (an asynchronous Loader), and collapses the row
        function test_an_empty_row_builds_without_a_binding_loop_data() {
            return [ { tag: "sync", mode: Qt.Synchronous }, { tag: "async", mode: Qt.Asynchronous } ]
        }
        function test_an_empty_row_builds_without_a_binding_loop(data) {
            failOnWarning(/Binding loop/)
            const doc = { height: 77, pad: 0, rows: [
                { height: 24, cells: [ { type: "spacer", w: 10 } ] },
                { height: 20, cells: [] },
                { height: 28, cells: [ { type: "spacer", w: 10 } ] } ] }
            const inc = ownHC.incubateObject(null, { width: 300, doc: doc }, data.mode)
            tryVerify(() => inc.status === Component.Ready, 2000)
            const lay = inc.object
            settle()
            compare(lay.collapsedH, lay.rowAt(1).rowH + lay.rowGap)
            compare(lay.height, lay.barHeight)
            lay.destroy()
        }
        function test_rows_stack_and_centre() {
            const lay = flexC.createObject(null, { width: 300, height: 77, doc: {
                height: 77, pad: 0, vcenter: true, vOffset: 2, rowGap: 4,
                rows: [ { height: 28, cells: [ { type: "spacer", w: 10 } ] }, { height: 24, cells: [ { type: "spacer", w: 10 } ] } ] } })
            settle()
            // 28 + 4 + 24 = 56 centred in 77, plus the offset
            compare(lay.rowAt(0).y, (77 - 56) / 2 + 2)
            compare(lay.rowAt(1).y, (77 - 56) / 2 + 2 + 28 + 4)
            lay.destroy()
        }
        // A renderer of the other bar's slot (a mini toggle's handover) centres by that
        // bar's cuts, so its rows sit where they did there: the main bar's foot band
        // alone puts the row 0.5 higher than the mini bar's two bands
        function test_the_other_bars_slot_lays_out_by_its_cuts() {
            const doc = { height: 56, pad: 0, vcenter: true,
                          rows: [ { height: 24, cells: [ { type: "spacer", w: 10 } ] } ] }
            const own = flexC.createObject(null, { width: 300, height: 56, bar: fakeBar, doc: doc })
            const other = flexC.createObject(null, { width: 300, height: 56, bar: fakeBar, asOther: true, doc: doc })
            settle()
            compare(own.rowAt(0).y, (56 - 0 - 1 - 24) / 2)
            compare(other.rowAt(0).y, 1 + (56 - 1 - 1 - 24) / 2)
            compare(other.insetName, "miniPlayer")
            compare(own.insetName, "player")
            own.destroy(); other.destroy()
        }
        // The theme's player inset adds to the document's pad, each side its
        // own; a document that names no pad has 12.
        function test_the_theme_inset_adds_to_the_side_pad() {
            const row = [ { height: 20, cells: [ { type: "spacer", flex: 1 } ] } ]
            const lay = flexC.createObject(null, { width: 300, doc: { height: 40, rows: row } })
            settle()
            compare(lay.rowAt(0).x, 12); compare(lay.rowAt(0).width, 276)
            Theme.held = true
            Theme.ts.insets = { player: { left: 4, right: 18 } }; Theme.tsChanged(); settle()
            compare(lay.rowAt(0).x, 16); compare(lay.rowAt(0).width, 254)
            lay.doc = { height: 40, pad: 2, rows: row }; settle()
            compare(lay.rowAt(0).x, 6); compare(lay.rowAt(0).width, 274)
            delete Theme.ts.insets; Theme.tsChanged(); Theme.held = false
            lay.destroy()
        }
        function test_a_plate_without_a_tail_ends_at_its_circle() {
            const lay = laid({ height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                { type: "panel", look: "accent", shape: "circles", inset: -10,
                  rows: [ { height: 20, gap: 10, cells: [ { type: "spacer", w: 20 } ] } ] } ] } ] })
            const plate = findChild(cell(lay, 0, 0), "panelPlate")
            verify(plate !== null)
            verify(plate.outline.indexOf("60.00") < 0, plate.outline)
            lay.destroy()
        }
        // Room in a panel row: `padTop` and `padBottom` deepen the row past
        // its tallest cell, up to its height, and the cell sits between them.
        // A thumb is the one cell that is a stated height without the app.
        function test_a_row_pads_above_and_below_its_cells() {
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 80, pad: 0, rows: [ { height: 60, padTop: 4, padBottom: 9, cells: [
                    { type: "thumb", w: 10, h: 20 } ] } ] } })
            settle()
            const row = lay.rowAt(0), c = cell(lay, 0, 0)
            compare(row.usedH, c.implicitHeight + 13)
            compare(c.y, 4)
            // the height is still the ceiling
            lay.doc = { height: 80, pad: 0, rows: [ { height: 30, padTop: 4, padBottom: 9, cells: [
                { type: "thumb", w: 10, h: 20 } ] } ] }
            settle()
            compare(lay.rowAt(0).usedH, 30)
            lay.destroy()
        }
        // An edge row is the bar's height, so the interface size reaches its cells
        // through usedH and the pads, not height: a fixed-height cell (the scrubber)
        // stays where the pads put it at every size.
        function test_an_edge_row_follows_the_interface_size() {
            const saved = Theme.ts.uiScale
            const lay = flexC.createObject(null, { width: 300, doc: {
                height: 100, pad: 0, rows: [ { height: 100, at: "bottom", padTop: 76, padBottom: 84, cells: [
                    { type: "spacer", flex: 1 } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            settle()
            const at = () => (lay.rowAt(0).usedH + lay.rowAt(0).padTop - lay.rowAt(0).padBottom) / 2
            compare(cell(lay, 0, 0).y, at())
            try {
                for (const k of [1.6, 0.8, 1.25, 1]) {
                    Theme.ts.uiScale = k; Theme.tsChanged()
                    compare(lay.height, Theme.bar(100))
                    compare(cell(lay, 0, 0).y, at(), "at " + k)
                }
            } finally {
                Theme.ts.uiScale = saved; Theme.tsChanged()
                lay.destroy()
            }
        }
        // A transport key's glyph is a control's size, as the key around it is
        function test_a_transport_glyph_follows_the_interface_size() {
            const saved = Theme.ts.uiScale
            const named = transportC.createObject(scene, { host: { type: "prev", doc: { glyph: 11, size: 26 } } })
            const fallback = transportC.createObject(scene, { host: { type: "next", doc: { size: 26 } } })
            try {
                for (const k of [1, 1.6, 0.8]) {
                    Theme.ts.uiScale = k; Theme.tsChanged()
                    compare(named.glyphSize, Theme.ctl(11), "named at " + k)
                    compare(fallback.glyphSize, Theme.ctl(26 * 0.62), "fallback at " + k)
                }
            } finally {
                Theme.ts.uiScale = saved; Theme.tsChanged()
                named.destroy(); fallback.destroy()
            }
        }
        // A drop below nought raises the bottom line into the cells: the
        // circle's bottom is at centre + r + drop, so r 10 and drop -6 put
        // it 4 px under the centre, and the side steps up to meet it.
        function test_a_negative_drop_raises_the_plates_bottom() {
            const lay = laid({ height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                { type: "panel", look: "accent", shape: "circles", inset: -10, drop: -6,
                  rows: [ { height: 20, gap: 10, cells: [ { type: "spacer", w: 20 } ] } ] } ] } ] })
            const plate = findChild(cell(lay, 0, 0), "panelPlate")
            const r = lay.rowAtPlace([[0, 0]], 0), cy = r.y + r.cellAt(0).y
            verify(plate.outline.indexOf(" L20.00 " + (cy - 6).toFixed(2)) >= 0, plate.outline)            // the side, up to the raised line
            verify(plate.outline.indexOf(" A10.00 10.00 0 0 1 0.00 " + (cy - 6).toFixed(2)) >= 0, plate.outline)   // the bottom arc round it
            lay.destroy()
        }
        // A box plate's panel: pad on every side, the drop below, the tail to
        // the right; rect square, round at its corners, stadium round-ended
        function test_a_box_plate_wraps_the_run() {
            for (const shape of ["rect", "round", "stadium"]) {
                const lay = laid({ height: 40, pad: 0, rows: [ { height: 20, gap: 10, cells: [
                    { type: "panel", look: "accent", shape: shape, corners: 5, inset: -4, insetBottom: -6, insetRight: -10,
                      rows: [ { height: 20, gap: 10, cells: [ { type: "thumb", w: 20, h: 16 }, { type: "thumb", w: 30, h: 12 } ] } ] } ] } ] })
                const row = lay.rowAt(0)
                const box = findChild(cell(lay, 0, 0), "panelLook")
                verify(box !== null, shape)
                const at = (c) => c.mapToItem(row, 0, 0)
                const a = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 }), b = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 1 })
                const bx = at(box), ax = at(a), bbx = at(b)
                compare(bx.x, ax.x - 4)
                compare(bx.y, Math.min(ax.y, bbx.y) - 4)
                compare(box.width, bbx.x + b.width - ax.x + 8 + 6)
                compare(box.height, Math.max(ax.y + a.implicitHeight, bbx.y + b.implicitHeight) - Math.min(ax.y, bbx.y) + 8 + 2)
                compare(box.radius, shape === "rect" ? 0 : shape === "round" ? 5 : Math.min(box.width, box.height) / 2)
                compare(box.role, "accent")
                lay.destroy()
            }
        }
        // a row's panel look stands in from the row's edges by its insets
        function test_a_row_surface_takes_its_insets() {
            const lay = laid({ height: 40, pad: 0, rows: [ { height: 30, cells: [
                { type: "panel", flex: 1, look: "accent", insetTop: 3, insetBottom: 5, insetLeft: 7, insetRight: 11,
                  rows: [ { height: 30, cells: [ { type: "spacer", w: 20 } ] } ] } ] } ] })
            const row = lay.rowAt(0), face = findChild(cell(lay, 0, 0), "panelLook")
            const at = face.mapToItem(row, 0, 0)
            compare(at.y, 3); compare(at.x, 7)
            compare(face.height, row.height - 8); compare(face.width, row.width - 18)
            lay.destroy()
        }
        // the artist cell takes its panel's text, and `w` when the document gives one
        function test_the_artist_takes_the_rows_ink_and_width() {
            const lay = laid({ height: 40, pad: 0, rows: [ { height: 30, cells: [
                { type: "panel", flex: 1, text: "highlight", rows: [ { height: 30, cells: [
                    { type: "artist" }, { type: "artist", w: 150 } ] } ] } ] } ] })
            const a = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 }), b = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 1 })
            tryCompare(b, "natural", Theme.bar(150))
            compare(a.body.ink, "highlight")
            lay.destroy()
        }
        // the arrangement not in force is laid out        // the arrangement not in force is laid out when it shows, at the width it shows at;
        // the one coming in waits until it is laid before it fades in
        function test_a_hidden_arrangement_is_laid_out_when_it_returns() {
            const lay = flexC.createObject(scene, { width: 500, doc: {
                height: 40, pad: 0,
                rows: [ { height: 20, cells: [ { type: "spacer", flex: 1 }, { type: "spacer", w: 20, minWidth: 450 } ] } ],
                variants: [ { maxWidth: 400, height: 40, rows: [ { height: 20, cells: [ { type: "spacer", w: 10 } ] } ] } ] } })
            settle()
            verify(!lay.alt); verify(lay.mainLaid); verify(lay.altLaid)
            compare(lay.fade, 0)
            const main = lay.rowAt(0)
            const w0 = main.cellAt(0).width
            lay.width = 300; settle()                 // main hidden: its row waits
            verify(lay.alt)
            tryCompare(lay, "fade", 1)
            verify(!main.visible)
            lay.width = 320; settle()
            verify(main.dirty)
            lay.width = 480; settle()                 // back: laid at the new width, minWidth honoured
            verify(!lay.alt)
            tryVerify(() => main.visible)
            compare(main.cellAt(1).shown, true)
            compare(main.cellAt(0).width, w0 - 20)
            verify(!main.dirty)
            lay.destroy()
        }

        // ---- panels ----
        function panelDoc(panel, rowH) {
            return { height: 40, pad: 0, rows: [ { height: rowH || 40, cells: [ panel ] } ] }
        }
        function laid(doc, bar) {
            const lay = flexC.createObject(scene, bar ? { width: 300, bar: bar, doc: doc } : { width: 300, doc: doc })
            settle(); return lay
        }
        function arranging(on) { return { morphing: false, docOverride: null, customising: on } }
        // pad 6, padLeft 10, two 20px spacers 4 apart: 10 + 20 + 4 + 20 + 6
        function test_a_panel_lays_its_rows_inside_its_padding() {
            const lay = laid(panelDoc({ type: "panel", pad: 6, padLeft: 10, rows: [ { height: 20, gap: 4, cells: [
                { type: "spacer", w: 20 }, { type: "spacer", w: 20 } ] } ] }))
            compare(cell(lay, 0, 0).natural, 60)
            compare(lay.rowAtPlace([[0, 0]], 0).x, 10); compare(lay.rowAtPlace([[0, 0]], 0).y, 6)
            compare(lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 1 }).x, 24)
            compare(lay.cellAtPlace({ p: [], r: 0, c: 0 }), cell(lay, 0, 0))
            compare(lay.rowAtPlace([], 0), lay.rowAt(0))
            compare(lay.cellRectAt({ p: [[0, 0]], r: 0, c: 1 }, lay).x, 34)
            compare(lay.rowRectAt([[0, 0]], 0, lay).y, cell(lay, 0, 0).mapToItem(lay, 0, 0).y + 6)
            verify(lay.cellAtPlace({ p: [[0, 1]], r: 0, c: 0 }) === null)
            lay.destroy()
        }
        // an inner row's padLeft 3: its cells move 3 right and the panel grows by 3
        function test_a_panels_row_keeps_its_side_padding() {
            const lay = laid(panelDoc({ type: "panel", pad: 6, padLeft: 10, rows: [ { height: 20, gap: 4, padLeft: 3, cells: [
                { type: "spacer", w: 20 }, { type: "spacer", w: 20 } ] } ] }))
            compare(cell(lay, 0, 0).natural, 63)
            compare(lay.rowAtPlace([[0, 0]], 0).x, 13)
            compare(lay.cellRectAt({ p: [[0, 0]], r: 0, c: 1 }, lay).x, 37)
            compare(lay.rowAtPlace([[0, 0]], 0).width, 63 - 13 - 6)
            lay.destroy()
        }
        // a row added to or taken from a panel's end leaves the rows that stay as they are
        function test_a_panel_row_count_change_keeps_its_rows() {
            const one = { type: "spacer", w: 20 }
            const lay = laid(panelDoc({ type: "panel", rows: [ { height: 20, cells: [ one ] } ] }))
            const row = lay.rowAtPlace([[0, 0]], 0), inner = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 })
            verify(row !== null && inner !== null)
            const builds = Theme.cellBuilds
            lay.doc = panelDoc({ type: "panel", rows: [ { height: 20, cells: [ one ] }, { height: 20, cells: [] } ] })
            wait(25)
            compare(Theme.cellBuilds, builds)
            compare(lay.rowAtPlace([[0, 0]], 0), row)
            compare(lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 }), inner)
            verify(lay.rowAtPlace([[0, 0]], 1) !== null)
            lay.doc = panelDoc({ type: "panel", rows: [ { height: 20, cells: [ one ] } ] })
            wait(25)
            compare(Theme.cellBuilds, builds)
            compare(lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 }), inner)
            verify(lay.rowAtPlace([[0, 0]], 1) === null)
            lay.destroy()
        }
        function test_a_panel_without_a_look_builds_none() {
            const lay = laid(panelDoc({ type: "panel", rows: [ { height: 20, cells: [ { type: "spacer", w: 20 } ] } ] }))
            verify(findChild(cell(lay, 0, 0), "panelLook") === null)
            verify(findChild(cell(lay, 0, 0), "panelPlate") === null)
            lay.destroy()
        }
        function test_a_box_look_takes_its_insets_and_corners() {
            for (const shape of ["rect", "round", "stadium"]) {
                const lay = laid(panelDoc({ type: "panel", look: "accent", shape: shape, corners: 5, insetTop: 2, insetRight: -3,
                                            rows: [ { height: 20, cells: [ { type: "thumb", w: 10, h: 20 } ] } ] }))
                const panel = cell(lay, 0, 0), look = findChild(panel, "panelLook")
                verify(look !== null, shape)
                compare(look.x, 0); compare(look.y, 2)
                compare(look.width, panel.width + 3); compare(look.height, panel.height - 2)
                compare(look.radius, shape === "rect" ? 0 : shape === "round" ? 5 : Math.min(look.width, look.height) / 2)
                compare(look.role, "accent")
                lay.destroy()
            }
        }
        // one 20px spacer, inset -10: a circle of radius 10; tail 40 and drop 5 as test_a_plate_tail_reaches_its_point
        function test_a_circles_look_draws_the_plate_path() {
            const lay = laid(panelDoc({ type: "panel", look: "accent", shape: "circles", inset: -10, tail: 40, drop: 5,
                                        rows: [ { height: 20, cells: [ { type: "spacer", w: 20 } ] } ] }))
            const plate = findChild(cell(lay, 0, 0), "panelPlate")
            verify(plate !== null)
            verify(findChild(cell(lay, 0, 0), "panelLook") === null)
            const r = lay.rowAtPlace([[0, 0]], 0), cy = r.y + r.cellAt(0).y
            verify(plate.outline.indexOf(" L 60.00 " + (cy - 7).toFixed(2)) >= 0, plate.outline)
            verify(plate.outline.indexOf(" A44.00 22.00 0 0 1 16.00 " + (cy + 15).toFixed(2)) >= 0, plate.outline)
            lay.destroy()
        }
        function test_panels_nest() {
            const lay = laid(panelDoc({ type: "panel", padLeft: 5, rows: [ { height: 30, cells: [
                { type: "spacer", w: 10 },
                { type: "panel", padLeft: 7, rows: [ { height: 20, cells: [ { type: "spacer", w: 20 } ] } ] } ] } ] }))
            const inner = lay.cellAtPlace({ p: [[0, 0], [0, 1]], r: 0, c: 0 })
            verify(inner !== null)
            compare(inner.natural, 20)
            compare(lay.cellRectAt({ p: [[0, 0], [0, 1]], r: 0, c: 0 }, lay).x, 5 + 10 + 8 + 7)
            compare(cell(lay, 0, 0).natural, 5 + 10 + 8 + 7 + 20)
            lay.destroy()
        }
        function test_a_fill_panel_is_its_rows_height() {
            let lay = flexC.createObject(scene, { width: 300, doc: { height: 100, pad: 0, rows: [ { height: 100, at: "bottom", cells: [
                { type: "panel", h: "fill", rows: [ { height: 20, cells: [ { type: "thumb", w: 10, h: 20 } ] } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            settle()
            compare(cell(lay, 0, 0).y, 0); compare(cell(lay, 0, 0).height, lay.height)
            lay.destroy()
            lay = laid({ height: 80, pad: 0, rows: [ { height: 60, cells: [
                { type: "thumb", w: 10, h: 20 },
                { type: "panel", h: "fill", rows: [ { height: 50, cells: [ { type: "thumb", w: 10, h: 40 } ] } ] } ] } ] })
            compare(lay.rowAt(0).tallest, Theme.art(20))
            compare(cell(lay, 0, 1).y, 0); compare(cell(lay, 0, 1).height, lay.rowAt(0).height)
            lay.destroy()
        }
        function test_an_edge_row_inside_a_panel_sits_on_its_bottom() {
            const lay = flexC.createObject(scene, { width: 300, doc: { height: 100, pad: 0, rows: [ { height: 100, at: "bottom", cells: [
                { type: "panel", h: "fill", rows: [ { height: 100, at: "bottom", padTop: 76, padBottom: 84, cells: [
                    { type: "thumb", w: 10, h: 20 } ] } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            settle()
            const r = lay.rowAtPlace([[0, 0]], 0), c = r.cellAt(0)
            compare(r.y, 0); compare(r.height, cell(lay, 0, 0).height)
            compare(c.y, (r.usedH + r.padTop - r.padBottom) / 2 - c.implicitHeight / 2)
            verify(!r.layer.enabled)
            lay.destroy()
        }
        function test_a_panels_text_reaches_its_cells_unless_their_scope_sets_it() {
            const lay = laid(panelDoc({ type: "panel", text: "highlight", rows: [ { height: 20, cells: [ { type: "artist" } ] } ] }))
            const label = lay.cellAtPlace({ p: [[0, 0]], r: 0, c: 0 }).body
            compare(label.ink, "highlight")
            try {
                Theme.p["textDim@bar.artist"] = "#808080"; Theme.invalidateRoles()
                compare(label.ink, "textDim")
            } finally {
                delete Theme.p["textDim@bar.artist"]; Theme.invalidateRoles()
                lay.destroy()
            }
        }
        function test_an_inner_panel_inherits_the_text() {
            const nested = (text) => panelDoc({ type: "panel", text: "highlight", rows: [ { height: 30, cells: [
                text ? { type: "panel", text: text, rows: [ { height: 20, cells: [ { type: "artist" } ] } ] }
                     : { type: "panel", rows: [ { height: 20, cells: [ { type: "artist" } ] } ] } ] } ] })
            const lay = laid(nested(""))
            const place = { p: [[0, 0], [0, 0]], r: 0, c: 0 }
            compare(lay.cellAtPlace(place).body.ink, "highlight")
            lay.doc = nested("link"); settle()
            compare(lay.cellAtPlace(place).body.ink, "link")
            lay.destroy()
        }
        function test_mini_cells_inside_a_panel_are_stripped() {
            const doc = () => ({ rows: [ { cells: [ { type: "panel", rows: [ { cells: [ { type: "panel", rows: [ { cells: [
                { type: "button", id: "vis", mini: true }, { type: "spacer", w: 4 } ] } ] } ] } ] } ] } ],
                variants: [ { rows: [ { cells: [ { type: "panel", rows: [ { cells: [ { type: "button", id: "vis", mini: true } ] } ] } ] } ] } ] })
            const deep = (d) => d.rows[0].cells[0].rows[0].cells[0].rows[0].cells
            const gone = Theme.stripMini(doc(), false)
            compare(deep(gone).length, 1); compare(deep(gone)[0].type, "spacer")
            compare(gone.variants[0].rows[0].cells[0].rows[0].cells.length, 0)
            compare(deep(Theme.stripMini(doc(), true)).length, 2)
        }
        function test_a_panel_whose_cells_all_hide_takes_no_room() {
            const lay = laid({ height: 40, pad: 0, rows: [ { height: 40, gap: 10, cells: [
                { type: "panel", look: "accent", rows: [ { height: 20, cells: [
                    { type: "spacer", w: 50, minWidth: 500 }, { type: "spacer", w: 50, minWidth: 500 } ] } ] },
                { type: "spacer", flex: 1 } ] } ] })
            const panel = cell(lay, 0, 0)
            compare(panel.natural, 0)
            verify(!panel.shown); verify(!panel.visible)
            compare(cell(lay, 0, 1).x, 0); compare(cell(lay, 0, 1).width, 300)
            const look = findChild(panel, "panelLook")
            verify(look === null || !look.visible)
            lay.destroy()
        }
        function test_an_empty_panel_is_room_to_drop_into_while_arranging() {
            const doc = panelDoc({ type: "panel", rows: [ { height: 24, cells: [] } ] })
            const lay = laid(doc, arranging(true))
            const panel = cell(lay, 0, 0)
            compare(panel.natural, Theme.bar(48))
            compare(panel.height, lay.rowAtPlace([[0, 0]], 0).rowH)
            lay.bar = arranging(false); settle()
            compare(panel.natural, 0)
            lay.destroy()
        }
        // Hi-Fi's screen: an edge row's fill panel with a look and no cells, the row's size
        function test_an_empty_panel_with_a_look_draws_it() {
            const lay = flexC.createObject(scene, { width: 300, doc: { height: 100, pad: 0, rows: [ { height: 100, at: "bottom",
                padLeft: 13, padRight: 136, cells: [ { type: "panel", flex: 1, h: "fill", look: "accent", rows: [] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            settle()
            const panel = cell(lay, 0, 0), look = findChild(panel, "panelLook")
            verify(panel.visible)
            verify(look !== null && look.visible)
            compare(look.width, 300 - 13 - 136); compare(look.height, lay.height)
            lay.destroy()
        }
        // a renderer finished on the frame it is wanted builds its panels at once
        function test_a_panel_finished_while_loading_builds() {
            const lay = flexC.createObject(scene, { width: 300, doc: { height: 40, pad: 0, rows: [ { height: 40, cells: [
                { type: "panel", look: "accent", rows: [ { height: 20, cells: [ { type: "spacer", w: 20 } ] } ] },
                { type: "panel", h: "fill", look: "accent", rows: [] } ] } ] } })
            wait(0)
            lay.finish()
            settle()
            for (const panel of [cell(lay, 0, 0), cell(lay, 0, 1)]) {
                verify(panel.body !== null)
                verify(panel.ready); verify(panel.shown)
            }
            lay.destroy()
        }
        function test_a_panel_crosses_the_narrow_threshold_without_building() {
            const panel = (w) => ({ type: "panel", rows: [ { height: 20, cells: [ { type: "spacer", w: w } ] } ] })
            const lay = laid({ height: 77, pad: 0,
                rows: [ { height: 20, cells: [ panel(10), { type: "spacer", w: 20 } ] } ],
                variants: [ { maxWidth: 400, height: 56, rows: [ { height: 20, cells: [ panel(30) ] } ] } ] })
            const built = Theme.cellBuilds
            verify(lay.alt); compare(cell(lay, 0, 0).natural, 30)
            lay.width = 500; settle()
            verify(!lay.alt); compare(cell(lay, 0, 0).natural, 10)
            lay.width = 300; settle()
            verify(lay.alt)
            compare(Theme.cellBuilds, built)
            lay.destroy()
        }
        function test_the_transport_is_found_inside_a_panel() {
            const lay = laid(panelDoc({ type: "panel", padLeft: 30, rows: [ { height: 30, cells: [ { type: "play" } ] } ] }))
            const rc = lay.transportRect(scene)
            verify(rc !== null)
            compare(rc.x, lay.cellRectAt({ p: [[0, 0]], r: 0, c: 0 }, scene).x)
            verify(lay.transportCentreX(scene) > 30)
            lay.destroy()
        }
        // ---- inline looks and key faces ----
        function withInlineKey(fn) {
            const savedOf = Theme.inlineKeyOf
            Theme.inlineKeyOf = (v) => "~t"
            Theme.p["~t"] = "#336699"; Theme.invalidateRoles()
            try { fn() } finally {
                Theme.inlineKeyOf = savedOf
                delete Theme.p["~t"]; Theme.invalidateRoles()
            }
        }
        function test_an_inline_look_draws_through_its_key() {
            withInlineKey(() => {
                const lay = laid(panelDoc({ type: "panel", look: { colour: "#336699" },
                                            rows: [ { height: 20, cells: [ { type: "spacer", w: 20 } ] } ] }))
                try { compare(findChild(cell(lay, 0, 0), "panelLook").role, "~t") } finally { lay.destroy() }
            })
        }
        function test_a_key_face_hovers_and_presses_as_set() {
            withInlineKey(() => {
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "trKey", faceHover: "accent" } } })
                try {
                    compare(k.role, "trKey"); compare(k.hoverRole, "accent"); compare(k.pressRole, "trKey")
                } finally { k.destroy() }
                const p = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "trKey", facePress: "#204060", glyphInk: "#ffffff" } } })
                try {
                    compare(p.hoverRole, "trKey"); compare(p.pressRole, "~t"); compare(p.glyphInk, "~t")
                } finally { p.destroy() }
            })
        }
        // a bare inline face hovers and presses on its derived <key>Hover
        function test_an_inline_face_hovers_on_its_derived_key() {
            withInlineKey(() => {
                Theme.p["~tHover"] = "#4477aa"; Theme.invalidateRoles()
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "#336699" } } })
                try {
                    compare(k.role, "~t"); compare(k.hoverRole, "~tHover"); compare(k.pressRole, "~tHover")
                } finally { k.destroy(); delete Theme.p["~tHover"]; Theme.invalidateRoles() }
                const h = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "#336699", faceHover: "accent" } } })
                try { compare(h.hoverRole, "accent"); compare(h.pressRole, "accent") } finally { h.destroy() }
            })
        }
        // a palette face with no <face>Hover hovers on its derived ~<face>Hover, else on itself, never black
        function test_a_palette_face_without_a_hover_is_not_black() {
            const saved = Theme.p["panel"], savedH = Theme.p["panelHover"]
            Theme.p["panel"] = "#2a4a6a"; delete Theme.p["panelHover"]; Theme.invalidateRoles()
            try {
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "panel" } } })
                try {
                    compare(k.hoverRole, "panel"); compare(k.pressRole, "panel")
                    compare(String(Theme.roleColour(k.hoverRole)), "#2a4a6a")
                } finally { k.destroy() }
                Theme.p["~panelHover"] = "#3b5b7b"; Theme.invalidateRoles()
                const d = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "panel" } } })
                try {
                    compare(d.hoverRole, "~panelHover"); compare(d.pressRole, "~panelHover")
                    compare(String(Theme.roleColour(d.hoverRole)), "#3b5b7b")
                } finally { d.destroy() }
            } finally {
                delete Theme.p["~panelHover"]
                if (saved === undefined) delete Theme.p["panel"]; else Theme.p["panel"] = saved
                if (savedH !== undefined) Theme.p["panelHover"] = savedH
                Theme.invalidateRoles()
            }
        }
        // a face whose hover the theme has, itself or up its chain, keeps it
        function test_a_face_with_a_hover_keeps_it() {
            const saved = Theme.p["accentHover"]
            Theme.p["accentHover"] = "#dd4444"; Theme.p["~accentHover"] = "#000001"; Theme.invalidateRoles()
            try {
                const a = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "accent" } } })
                try { compare(a.hoverRole, "accentHover"); compare(a.pressRole, "accentPress") } finally { a.destroy() }
                const b = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "button" } } })
                try { compare(b.hoverRole, "buttonHover") } finally { b.destroy() }
            } finally {
                delete Theme.p["~accentHover"]
                if (saved === undefined) delete Theme.p["accentHover"]; else Theme.p["accentHover"] = saved
                Theme.invalidateRoles()
            }
        }
    }
    Component { id: flexC; BarLayout { height: 40 } }
    Component { id: transportC; TransportCell {} }
    // the main bar under a framed window: a band over its foot; the mini bar's over both ends
    QtObject {
        id: fakeBar
        property bool mini: false
        property string backing: "surface"
        property real cutLeft: 0; property real cutRight: 0
        property real cutTop: 0; property real cutBottom: 1
        property real otherCutLeft: 0; property real otherCutRight: 0
        property real otherCutTop: 1; property real otherCutBottom: 1
    }
}
