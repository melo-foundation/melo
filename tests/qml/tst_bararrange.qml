import QtQuick
import QtTest
import "../../src/qml/components/bararrange.js" as B
import "../../src/qml/components/stackedit.js" as S

// The arranger's decisions apart from the tree: only the panel removes, a
// document back to the layout's is no edit, a knob's range and colour.
TestCase {
    name: "BarArrange"

    // A commit back to the layout clears the override; otherwise it is written.
    function test_a_commit_back_to_the_layout_clears() {
        const base = { id: "x", height: 77, items: [ { type: "play" } ] }
        compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, true), "clear")
        compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, false), "none")
        const edited = JSON.parse(JSON.stringify(base)); edited.height = 80
        compare(B.commitAction(edited, base, false), "set")
    }

    // The drop boxes are taken as the drag begins, in the editor's space then.
    // The preview grows the bar, and the editor with it: a still pointer keeps
    // its target, so the preview does not flip between two places.
    function test_a_still_pointer_keeps_its_target_as_the_bar_grows() {
        const boxes = [
            { path: [], dir: "down", rect: { x: 0, y: 0, width: 300, height: 77 }, pad: {},
              kids: [ { x: 0, y: 6, width: 300, height: 28 }, { x: 0, y: 46, width: 300, height: 24 } ] },
            { path: [1], dir: "across", rect: { x: 0, y: 46, width: 300, height: 24 }, pad: {},
              kids: [ { x: 10, y: 46, width: 20, height: 24 }, { x: 40, y: 46, width: 20, height: 24 } ] } ]
        const origin = { x: 0, y: 923 }
        const at = (edTop) => {
            // the pointer at window y 967, in the editor's space as it is now
            const now = { x: 0, y: edTop }, p = B.inDragFrame({ x: 50, y: 967 - edTop }, origin, now)
            const t = S.dropTarget(boxes, p.x, p.y, [1, 1])
            return JSON.stringify({ path: t.path, i: t.i })
        }
        const first = at(923)
        compare(first, JSON.stringify({ path: [], i: 1 }))
        compare(at(913), first, "the bar grew 10 px")
        compare(at(930), first, "the bar shrank 7 px")
        const line = B.outOfDragFrame({ x: 0, y: 37, width: 300, height: 2 }, origin, { x: 0, y: 913 })
        compare(line.y, 47, "the line stays where it was on the window")
    }

    // From the bar the item keeps its size and the point it was pressed at
    // stays under the pointer; from the shelf it is centred on the pointer.
    function test_the_item_in_flight_stays_under_the_pointer() {
        const held = { x: 62, y: 10, width: 124, height: 20 }
        compare(B.ghostAt(1538, 950, held, null), { x: 1476, y: 940, width: 124, height: 20 }, "where it was, at the press")
        compare(B.ghostAt(1200, 930, held, null), { x: 1138, y: 920, width: 124, height: 20 })
        compare(B.ghostAt(100, 50, null, { width: 40, height: 20 }), { x: 80, y: 40, width: 40, height: 20 })
    }

    function test_only_the_panel_removes() {
        const at = { path: [], i: 2 }
        compare(B.releaseAction(false, true, at), "place", "inside the bar: a drop")
        compare(B.releaseAction(false, true, null), "cancel", "nowhere shown: nothing")
        compare(B.releaseAction(true, true, null), "remove", "over the panel: off the bar")
        compare(B.releaseAction(true, false, null), "cancel", "a shelf drag back to the shelf: nothing")
    }

    function test_a_document_back_to_the_layout_is_no_edit() {
        const a = { id: "x", height: 100, items: [ { type: "panel", gap: 4, items: [ { type: "play", size: 24 } ] } ] }
        const b = JSON.parse(JSON.stringify(a))
        verify(B.sameDoc(a, b))
        b.items[0].items[0].size = 24.0
        verify(B.sameDoc(a, b), "100 and 100.0 are one number")
        b.items[0].extra = undefined
        verify(B.sameDoc(a, b), "an unset key is no key")
        b.items[0].items[0].size = 25
        verify(!B.sameDoc(a, b))
        verify(!B.sameDoc(a, { id: "x", height: 100, items: [] }))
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

    // the arrows along the picked item's container move it a place; across it, nothing
    function test_the_arrows_along_the_stack_move_the_pick() {
        compare(B.arrowStep("left", "across"), -1)
        compare(B.arrowStep("right", "across"), 1)
        compare(B.arrowStep("up", "across"), 0)
        compare(B.arrowStep("down", "across"), 0)
        compare(B.arrowStep("up", "down"), -1)
        compare(B.arrowStep("down", "down"), 1)
        compare(B.arrowStep("left", "down"), 0)
        compare(B.arrowStep("right", ""), 0, "the bar itself: nothing")
    }
}
