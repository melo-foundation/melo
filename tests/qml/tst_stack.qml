import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/stack"

// The layout engine on a surface of plain boxes: a leaf is as wide and tall as
// its document's w and h, the scale is 1.
Item {
    id: scene
    width: 300; height: 100
    property int builds: 0

    StackSurface {
        id: surf
        width: 300
        function leaf(doc) { return leafC }
    }
    Component {
        id: leafC
        Item {
            required property var host
            implicitWidth: host.doc.w || 0
            implicitHeight: host.doc.h || 0
            Component.onCompleted: scene.builds++
        }
    }
    Component { id: boxC; StackBox {} }

    TestCase {
        name: "Stack"
        when: windowShown
        function settle() { wait(60) }
        function stack(doc, props) {
            const b = boxC.createObject(scene, Object.assign({ surface: surf, width: 300, height: 40, doc: doc }, props || {}))
            settle(); return b
        }
        function init() { surf.width = 300; surf.arranging = false; surf.gliding = false; surf.edgeRadius = 0 }

        function test_hidden_takes_no_room() { const b = stack({ gap: 10, items: [ { type: "a", w: 20, hidden: true }, { type: "b", w: 20 } ] }); verify(!b.slotAt(0).visible); compare(b.slotAt(1).x, 0); b.destroy() }
        function test_across_lays_with_gap_and_padding() {
            const b = stack({ gap: 10, padLeft: 5, items: [ { w: 20, h: 10 }, { w: 30, h: 10 } ] }, { width: 200, height: 40 })
            verify(b.ready)
            compare(b.slotAt(0).x, 5); compare(b.slotAt(1).x, 35)
            compare(b.slotAt(0).y, 15); compare(b.slotAt(1).y, 15)
            compare(b.slotAt(0).width, 20); compare(b.slotAt(1).width, 30)
            b.destroy()
        }
        // Down with no align of its own: a stack stretches across, an element keeps its
        // width at the start unless it fills (Figma's hug); Stretch stretches both
        function test_down_stacks_and_stretches() {
            const doc = { dir: "down", gap: 4, padTop: 6, items: [ { w: 30, h: 10 }, { h: 20, width: "fill" },
                          { type: "panel", items: [ { w: 20, h: 10 } ] } ] }
            let b = stack(doc, { width: 200, height: 100 })
            compare(b.slotAt(0).y, 6); compare(b.slotAt(1).y, 20)
            compare(b.slotAt(0).x, 0); compare(b.slotAt(0).width, 30, "an element hugs")
            compare(b.slotAt(1).width, 200, "fill fills")
            compare(b.slotAt(2).width, 200, "a stack stretches")
            compare(b.slotAt(1).height, 20)
            b.destroy()
            b = stack(Object.assign({}, doc, { align: "stretch" }), { width: 200, height: 100 })
            compare(b.slotAt(0).width, 200, "Stretch set: every child")
            b.destroy()
            b = stack(Object.assign({}, doc, { align: "centre" }), { width: 200, height: 100 })
            compare(b.slotAt(0).x, 85); compare(b.slotAt(2).width, 20)
            b.destroy()
        }
        // a reorder down a stack glides in y, as one across glides in x
        function test_a_reorder_down_glides() {
            surf.gliding = true
            const b = stack({ dir: "down", items: [ { type: "a", w: 10, h: 10 }, { type: "b", w: 10, h: 30 } ] }, { width: 200, height: 100 })
            const a = b.slotAt(0)
            compare(a.y, 0)
            b.doc = { dir: "down", items: [ { type: "b", w: 10, h: 30 }, { type: "a", w: 10, h: 10 } ] }
            wait(40)
            verify(a.y > 0 && a.y < 30, "on its way: " + a.y)
            tryCompare(a, "y", 30, 1000)
            b.destroy()
        }
        // kept room pads every child but leaves the centre where it was, unless the child would enter it
        function test_kept_room_does_not_move_the_centre() {
            let b = stack({ dir: "down", justify: "centre", items: [ { h: 20 } ] }, { width: 200, height: 100, keepTop: 10, keepBottom: 30 })
            compare(b.slotAt(0).y, 40)
            b.keepTop = 50; settle()
            compare(b.slotAt(0).y, 50)
            b.destroy()
            b = stack({ items: [ { w: 10, h: 10 } ] }, { width: 200, height: 40, keepTop: 2, keepBottom: 8 })
            compare(b.slotAt(0).y, 15)
            b.destroy()
        }
        function test_fill_shares_by_weight() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 50 }, { type: "b", width: "fill" },
                                                { type: "c", width: "fill", weight: 2 }, { type: "d", w: 30 } ] })
            compare(b.slotAt(0).width, 50)
            fuzzyCompare(b.slotAt(1).width, 63.33, 0.01)
            fuzzyCompare(b.slotAt(2).width, 126.67, 0.01)
            compare(b.slotAt(3).width, 30); compare(b.slotAt(3).x, 270)
            b.destroy()
        }
        function test_a_fill_child_stops_at_its_max() {
            const b = stack({ items: [ { type: "a", width: "fill", maxW: 40 }, { type: "b", width: "fill" } ] })
            compare(b.slotAt(0).width, 40)
            compare(b.slotAt(1).x, 40); compare(b.slotAt(1).width, 260)
            b.destroy()
        }
        function test_a_centred_child_and_its_sides() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 40 }, { type: "b", w: 100, centre: true }, { type: "c", w: 40 } ] })
            compare(b.slotAt(1).x, 100)           // centred
            compare(b.slotAt(0).x, 50)            // hugs the centre, a gap before it
            compare(b.slotAt(2).x, 210)           // hugs the centre, a gap after it
            b.destroy()
        }
        function test_gapBefore_at_the_start_insets() {
            const b = stack({ gap: 10, items: [ { w: 10, gapBefore: 7 } ] })
            compare(b.slotAt(0).x, 7)
            b.destroy()
        }
        function test_align_each_way() {
            const y = (align, item) => {
                const b = stack({ align: align, items: [ item || { h: 10, w: 10 } ] })
                const s = b.slotAt(0), out = { y: s.y, h: s.height }
                b.destroy(); return out
            }
            compare(y("start").y, 0)
            compare(y("centre").y, 15)
            compare(y("end").y, 30)
            compare(y("stretch").y, 0); compare(y("stretch").h, 40)
            const filled = y("centre", { w: 10, h: 10, height: "fill" })
            compare(filled.y, 0); compare(filled.h, 40)
        }
        function test_a_child_taller_than_the_room_is_centred_over_it() {
            for (const align of ["start", "centre", "end"]) {
                const b = stack({ align: align, items: [ { w: 10, h: 30 } ] }, { height: 20 })
                compare(b.slotAt(0).y, -5, align)
                b.destroy()
            }
        }
        function test_justify_centre_is_held_inside_the_padding() {
            let b = stack({ dir: "down", gap: 4, justify: "centre", offset: 2, items: [ { type: "a", h: 28 }, { type: "b", h: 24 } ] },
                          { height: 77 })
            compare(b.slotAt(0).y, 12.5)
            b.destroy()
            b = stack({ dir: "down", gap: 4, justify: "centre", offset: 2, padTop: 10, padBottom: 10,
                        items: [ { type: "a", h: 28 }, { type: "b", h: 24 } ] }, { height: 77 })
            compare(b.slotAt(0).y, 11)
            b.destroy()
        }
        function test_justify_end_and_its_overflow() {
            let b = stack({ gap: 10, padRight: 5, justify: "end", items: [ { type: "a", w: 20 }, { type: "b", w: 30 } ] }, { width: 200 })
            compare(b.slotAt(0).x, 135); compare(b.slotAt(1).x, 165)
            b.destroy()
            // longer than the room: it overhangs the start, its end held at the end
            b = stack({ gap: 10, pad: 5, justify: "end", items: [ { type: "a", w: 40 }, { type: "b", w: 40 } ] }, { width: 50 })
            compare(b.slotAt(0).x, -45); compare(b.slotAt(1).x + 40, 45)
            b.destroy()
        }
        function test_dy_moves_a_child_down() {
            const b = stack({ items: [ { w: 10, h: 10, dy: 3 } ] })
            compare(b.slotAt(0).y, 18)
            b.destroy()
        }
        function test_gapAfter_adds_and_a_negative_overlaps() {
            let b = stack({ gap: 10, items: [ { type: "a", w: 20, gapAfter: 4 }, { type: "b", w: 20 } ] })
            compare(b.slotAt(1).x, 34)
            b.destroy()
            b = stack({ gap: 10, items: [ { type: "a", w: 20, gapAfter: -5 }, { type: "b", w: 20 } ] })
            compare(b.slotAt(1).x, 25)
            b.destroy()
        }
        function test_reach_sides_spans_the_roots_side_padding() {
            const b = stack({ dir: "down", padLeft: 10, padRight: 10, items: [ { type: "a", h: 10, reach: "sides" }, { type: "b", h: 10 } ] },
                            { width: 200, height: 100, root: true })
            compare(b.slotAt(0).x, 0); compare(b.slotAt(0).width, 200)
            compare(b.slotAt(1).x, 10); compare(b.slotAt(1).width, 0, "an element without a width hugs to none")
            b.destroy()
        }
        function test_hideUnder_hides_a_child_under_the_surfaces_width() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 20, hideUnder: 400 }, { type: "b", w: 20 } ] })
            verify(!b.slotAt(0).visible)
            compare(b.slotAt(1).x, 0)
            surf.width = 500; settle()
            verify(b.slotAt(0).visible)
            compare(b.slotAt(1).x, 30)
            b.destroy()
        }
        // while the run overflows its room, `dropOrder` children hide, the lowest order first and equal orders
        // together; a fill child counts its least length; they come back as the room does
        function test_drop_order_hides_before_anything_moves() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 100 }, { type: "s", width: "fill", minW: 40, h: 10, dropOrder: 3 },
                                                { type: "t", w: 20, dropOrder: 2 }, { type: "u", w: 20, dropOrder: 2 },
                                                { type: "v", w: 50, dropOrder: 1 } ] }, { width: 400 })
            const at = (w) => { b.width = w; settle(); return [0, 1, 2, 3, 4].map(i => b.slotAt(i).shown) }
            compare(at(400), [true, true, true, true, true]); compare(b.slotAt(1).width, 170)
            compare(at(270), [true, true, true, true, true]); compare(b.slotAt(1).width, 40, "the fill at its least")
            compare(at(269), [true, true, true, true, false], "order 1 first")
            compare(b.slotAt(1).width, 99)
            compare(at(209), [true, true, false, false, false], "equal orders together")
            compare(b.slotAt(1).width, 99)
            compare(at(149), [true, false, false, false, false])
            compare(at(60), [true, false, false, false, false], "nothing left to drop: it overflows")
            compare(b.slotAt(0).x, 0)
            compare(at(400), [true, true, true, true, true], "back with the room")
            b.destroy()
        }
        // a `shrink` container given less than it wants drops its own `dropOrder` children, and measures
        // as if none were dropped, so they come back as its room does
        function test_a_squeezed_container_drops_its_children() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 100 },
                                                { type: "panel", gap: 10, shrink: true, items: [ { type: "p", w: 50 }, { type: "q", w: 50, dropOrder: 1 } ] } ] },
                            { width: 300 })
            const panel = b.slotAt(1).body
            verify(panel.slotAt(1).shown); compare(b.slotAt(1).width, 110)
            b.width = 200; settle()
            verify(!panel.slotAt(1).shown, "dropped once its container is squeezed")
            compare(panel.fitW, 110, "measured as if none were dropped")
            b.width = 300; settle()
            verify(panel.slotAt(1).shown, "back once the room is")
            b.destroy()
        }
        // a `replaces` child is hidden until its order drops, then stands in its place, and may drop
        // in turn; its container measures without it
        function test_a_stand_in_appears_when_its_order_drops() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 100 }, { type: "s", w: 90, dropOrder: 1 },
                                                { type: "i", w: 20, replaces: 1, dropOrder: 2 } ] }, { width: 300 })
            const at = (w) => { b.width = w; settle(); return [0, 1, 2].map(i => b.slotAt(i).shown) }
            compare(at(300), [true, true, false])
            compare(b.fitW, 200, "measured without the stand-in")
            compare(at(200), [true, true, false])
            compare(at(199), [true, false, true], "in the slider's place at once")
            compare(b.slotAt(2).x, 110)
            compare(at(129), [true, false, false], "its own order drops it")
            compare(at(300), [true, true, false])
            b.destroy()
        }
        // a fill child takes its least length before the others share what is left
        function test_a_fill_child_takes_its_least_length() {
            const b = stack({ items: [ { type: "a", width: "fill", minW: 200 }, { type: "b", width: "fill" } ] }, { width: 300 })
            compare(b.slotAt(0).width, 200); compare(b.slotAt(1).width, 100)
            b.width = 500; settle()
            compare(b.slotAt(0).width, 250); compare(b.slotAt(1).width, 250)
            b.destroy()
        }
        // a fit child clamps its natural width between minW and maxW
        function test_a_fit_child_respects_its_min_and_max() {
            const b = stack({ gap: 10, items: [
                { type: "a", w: 40, width: "fit", minW: 90, maxW: 220 },
                { type: "b", w: 140, width: "fit", minW: 90, maxW: 220 },
                { type: "c", w: 300, width: "fit", minW: 90, maxW: 220 } ] }, { width: 600 })
            compare(b.slotAt(0).width, 90)
            compare(b.slotAt(1).width, 140)
            compare(b.slotAt(2).width, 220)
            b.destroy()
        }
        // a shrink child with shrinkOrder trims down to its minW floor before drops at or above
        // that order hide, while short content stays at its natural size and never inflates to minW
        function test_shrink_order_trims_to_floor_before_dropping() {
            const b = stack({ gap: 10, items: [
                { type: "a", w: 100 },
                { type: "t", w: 200, width: "fit", minW: 80, maxW: 200, shrink: true, shrinkOrder: 1, dropOrder: 2 },
                { type: "v", w: 40, dropOrder: 1 } ] }, { width: 400 })
            // 100 + 10 + 200 + 10 + 40 = 360: all fit at natural size
            compare(b.slotAt(1).width, 200); verify(b.slotAt(2).shown)
            // 300: t shrinks to 140 (> floor 80), v stays alive
            b.width = 300; settle()
            compare(b.slotAt(1).width, 140); verify(b.slotAt(2).shown, "v stays while t has slack")
            // 240: t hits its floor 80, v still stays (100 + 10 + 80 + 10 + 40 = 240)
            b.width = 240; settle()
            compare(b.slotAt(1).width, 80); verify(b.slotAt(2).shown, "v stays at t's floor")
            // 239: even at floor it overflows -> v (order 1) drops, t gets the freed room back
            b.width = 239; settle()
            verify(!b.slotAt(2).shown, "v drops once t hits floor")
            compare(b.slotAt(1).width, 129)
            b.destroy()

            // short content (w: 30 < minW: 80): stays 30, keeps v alive down to 190
            const s = stack({ gap: 10, items: [
                { type: "a", w: 100 },
                { type: "t", w: 30, width: "fit", minW: 80, maxW: 200, shrink: true, shrinkOrder: 1, dropOrder: 2 },
                { type: "v", w: 40, dropOrder: 3 } ] }, { width: 200 })
            compare(s.slotAt(1).width, 30, "short shrink fit does not inflate to minW")
            verify(s.slotAt(2).shown)
            // 189: overflows (100 + 10 + 30 + 10 + 40 = 190) -> t (order 2) drops before v (order 3)
            s.width = 189; settle()
            verify(!s.slotAt(1).shown, "t drops before v")
            verify(s.slotAt(2).shown, "v survives after t drops")
            s.destroy()
        }
        function test_a_centred_childs_sides_stop_at_the_box() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 150 }, { type: "b", w: 100, centre: true }, { type: "c", w: 150 } ] })
            compare(b.slotAt(1).x, 100)
            compare(b.slotAt(0).x, 0)             // held at the start
            compare(b.slotAt(2).x, 150)           // ends at the box's end
            b.destroy()
        }
        // kept room leaves the centred child where it was, unless the child would enter it
        function test_kept_room_does_not_move_a_centred_child() {
            let b = stack({ items: [ { type: "a", w: 100, centre: true } ] }, { width: 300, keepLeft: 40 })
            compare(b.slotAt(0).x, 100)
            b.keepLeft = 120; settle()
            compare(b.slotAt(0).x, 120)
            b.destroy()
        }
        function test_a_capped_box_with_nothing_measured_is_its_cap() {
            const b = stack({ dir: "down", items: [ { type: "panel", maxH: 24, items: [ { w: 20, h: 0 } ] } ] }, { height: 100 })
            compare(b.slotAt(0).body.fitH, 24)
            compare(b.slotAt(0).height, 24)
            b.destroy()
        }
        function test_an_empty_box_takes_no_room_outside_the_editor() {
            const doc = (gap) => ({ dir: "down", gap: gap, items: [ { type: "a", h: 10 }, { type: "panel", items: [] }, { type: "b", h: 10 } ] })
            let b = stack(doc(0), { height: 100 })
            verify(b.ready)
            verify(!b.slotAt(1).shown)
            compare(b.slotAt(2).y, 10)
            b.destroy()
            b = stack(doc(4), { height: 100 })
            compare(b.slotAt(2).y, 14)            // one gap, not two
            b.destroy()
            surf.arranging = true
            b = stack(doc(0), { height: 100 })
            const panel = b.slotAt(1).body
            compare(panel.fitW, 48); compare(panel.fitH, 24)
            compare(b.slotAt(1).height, 24)
            compare(b.slotAt(2).y, 34)
            b.destroy()
        }
        function test_a_box_whose_items_all_hide_takes_no_room() {
            const b = stack({ gap: 10, items: [ { type: "panel", items: [ { w: 50, hideUnder: 500 } ] }, { type: "b", width: "fill" } ] })
            const panel = b.slotAt(0).body
            verify(panel.ready)
            verify(!panel.occupied); compare(panel.fitW, 0)
            verify(!b.slotAt(0).shown); verify(!b.slotAt(0).visible)
            compare(b.slotAt(1).x, 0); compare(b.slotAt(1).width, 300)
            surf.width = 600; settle()
            verify(panel.occupied); compare(panel.fitW, 50)
            compare(b.slotAt(1).x, 60)
            b.destroy()
        }
        function test_a_capped_row_of_hidden_items_keeps_its_cap() {
            const b = stack({ dir: "down", items: [ { type: "panel", maxH: 24, items: [ { w: 50, hideUnder: 500 } ] },
                                                     { type: "b", h: 10 } ] }, { height: 100 })
            verify(b.slotAt(0).body.occupied)
            compare(b.slotAt(0).height, 24)
            compare(b.slotAt(1).y, 24)
            b.destroy()
        }
        function test_nested_boxes_add_their_padding() {
            const b = stack({ dir: "down", padLeft: 5, items: [ { type: "a", h: 10 },
                { type: "panel", padLeft: 7, items: [ { w: 20, h: 10 } ] } ] }, { height: 100 })
            const s = b.slotAtPath([1, 0])
            verify(s !== null)
            compare(s.mapToItem(b, 0, 0).x, 5 + 7)
            compare(b.slotAtPath([1]), b.slotAt(1))
            verify(b.slotAtPath([2]) === null)
            verify(b.slotAtPath([0, 0]) === null)
            b.destroy()
        }
        function test_an_edit_keeps_the_slot_and_a_reorder_moves_it() {
            const before = scene.builds
            const b = stack({ gap: 10, items: [ { type: "a", w: 10 }, { type: "b", w: 20 } ] })
            compare(scene.builds, before + 2)
            const a = b.slotAt(0)
            b.doc = { gap: 10, items: [ { type: "b", w: 20 }, { type: "a", w: 15 } ] }
            wait(400)
            compare(b.slotCount(), 2)
            verify(b.slotAt(1) === a)
            compare(a.x, 30); compare(a.width, 15)
            compare(scene.builds, before + 2)    // nothing rebuilt
            b.destroy()
        }
        function test_a_box_without_a_look_builds_none() {
            const b = stack({ items: [ { type: "panel", items: [ { w: 20, h: 10 } ] } ] })
            verify(findChild(b, "stackLook") === null)
            verify(findChild(b, "stackPlate") === null)
            b.destroy()
        }
        // one 20px leaf, inset -10: a circle of radius 10; tail 40 and drop 5 as tst_barlayout's
        function test_a_circles_look_follows_the_laid_slots() {
            const b = stack({ look: "accent", shape: "circles", inset: -10, tail: 40, drop: 5, items: [ { w: 20 } ] }, { height: 20 })
            const plate = findChild(b, "stackPlate")
            verify(plate !== null)
            verify(findChild(b, "stackLook") === null)
            const cy = b.slotAt(0).y
            verify(plate.outline.indexOf(" L 60.00 " + (cy - 7).toFixed(2)) >= 0, plate.outline)
            verify(plate.outline.indexOf(" A44.00 22.00 0 0 1 16.00 " + (cy + 15).toFixed(2)) >= 0, plate.outline)
            b.destroy()
        }
        function test_a_box_look_takes_its_insets_and_corners() {
            const b = stack({ look: "accent", shape: "round", corners: 5, insetTop: 2, insetRight: -3, items: [ { w: 20, h: 10 } ] })
            const look = findChild(b, "stackLook")
            verify(look !== null)
            compare(look.x, 0); compare(look.y, 2)
            compare(look.width, b.width + 3); compare(look.height, b.height - 2)
            compare(look.radius, 5); compare(look.role, "accent")
            b.destroy()
        }
        function test_text_reaches_nested_leaves() {
            const doc = (text) => ({ text: "highlight", items: [ text ? { type: "panel", text: text, items: [ { w: 10 } ] }
                                                                      : { type: "panel", items: [ { w: 10 } ] } ] })
            const b = stack(doc(""))
            compare(b.textKey, "highlight")
            compare(b.slotAt(0).body.textKey, "highlight")
            compare(b.slotAtPath([0, 0]).ink, "highlight")
            b.doc = doc("link"); settle()
            compare(b.slotAt(0).body.textKey, "link")
            compare(b.slotAtPath([0, 0]).ink, "link")
            b.destroy()
        }
        function test_a_bottom_child_sits_on_the_bottom_and_alone_is_masked() {
            surf.edgeRadius = 4
            const b = stack({ dir: "down", items: [ { type: "a", w: 20, h: 10 }, { type: "e", h: 12, reach: "bottom" } ] },
                            { root: true, height: 100, extraPadBottom: 6 })
            const edge = b.slotAt(1), other = b.slotAt(0)
            compare(edge.y + edge.height, 100)
            compare(edge.x, 0); compare(edge.width, 300)
            verify(edge.layer.enabled)
            verify(!other.layer.enabled)
            compare(other.y, 0)                   // out of the flow
            compare(b.fitH, 10 + 6)
            b.destroy()
        }
        // a fit bottom child holds the bar to its own height; one with its own px or fill does not
        function test_a_fit_bottom_child_holds_the_bars_height() {
            const b = stack({ items: [ { type: "panel", dir: "down", reach: "bottom",
                                         items: [ { type: "a", w: 20, h: 30 }, { type: "panel", height: 40, items: [ { type: "b", w: 10, h: 10 } ] } ] },
                                       { type: "e", h: 50, reach: "bottom" } ] },
                            { root: true, height: 70 })
            compare(b.edgeFitH, 70)
            const w = b.slotAt(0)
            compare(w.y, 0); compare(w.height, 70); compare(w.width, 300)
            compare(b.slotAtPath([0, 1]).y, 30, "the bottom row stands on the bottom")
            compare(b.slotAtPath([0, 1]).width, 300)
            b.destroy()
        }
        function test_a_width_change_is_laid_out_before_the_frame() {
            const b = stack({ gap: 10, items: [ { type: "a", w: 50 }, { type: "b", width: "fill" }, { type: "c", w: 30 } ] })
            b.width = 500
            compare(b.slotAt(2).x, 470)           // no wait
            compare(b.slotAt(1).width, 400)
            b.destroy()
        }
        // In the editor an edit builds what it adds at once: a stack moved out of another by an
        // undo is drawn on the next frame. Outside it, a slot builds off the frame.
        function test_an_edit_in_the_editor_builds_what_it_adds_at_once() {
            const before = { gap: 10, items: [ { type: "panel", dir: "down", items: [ { type: "panel", items: [ { type: "a", w: 10, h: 10 } ] } ] }, { type: "x", w: 10, h: 10 } ] }
            const after = { gap: 10, items: [ { type: "panel", dir: "down", items: [] }, { type: "panel", items: [ { type: "a", w: 10, h: 10 } ] }, { type: "x", w: 10, h: 10 } ] }
            for (const on of [true, false]) {
                surf.arranging = on; surf.gliding = true
                const b = stack(before)
                b.doc = after
                const s = b.slotAtPath([1, 0])
                // built now, and it opens from the next frame on
                if (on) { verify(s !== null && s.ready, "built now"); wait(40); verify(b.slotAtPath([1]).visible); tryCompare(s, "width", 10, 1000) }
                else verify(s === null || !s.ready, "built off the frame")
                settle()
                b.destroy()
            }
        }
        // across its box a child follows the box at once: a column's stack takes the column's new width now
        function test_across_its_box_a_child_follows_at_once() {
            surf.gliding = true
            const b = stack({ dir: "down", items: [ { type: "panel", items: [ { type: "a", w: 10, h: 10 } ] } ] }, { width: 200, height: 100 })
            const row = b.slotAt(0)
            compare(row.width, 200)
            b.width = 120
            compare(row.width, 120)
            b.destroy()
        }
        // A box whose slot goes while a relayout is queued on it: the slot's context is gone
        // before the box is deleted, and the queued call must not reach it
        function test_a_box_gone_with_a_relayout_queued_logs_nothing() {
            failOnWarning(/invalid context/)
            const b = stack({ items: [ { type: "panel", items: [ { type: "a", w: 5 } ] }, { type: "x", w: 3 } ] })
            const inner = b.slotAt(0).body
            verify(inner !== null)
            inner.later()
            // not yet laid: the slot is taken out at once, not squeezed out
            b.laid = false
            b.doc = { items: [ { type: "x", w: 3 } ] }
            settle()
            compare(b.slotCount(), 1)
            b.destroy()
        }
    }
}
