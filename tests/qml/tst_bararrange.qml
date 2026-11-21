import QtQuick
import QtTest
import "../../src/qml/components/bararrange.js" as B
import "../../src/qml/components/stackedit.js" as S
import "../../src/qml/components/shortcuts.js" as SC

// The arranger's decisions apart from the tree: only the editor window removes, a
// document back to the layout's is no edit, a knob's range and colour.
TestCase {
    name: "BarArrange"

    // A commit back to the layout clears the override; otherwise it is written.
    function test_a_commit_back_to_the_layout_clears() {
        const base = { id: "x", height: 77, items: [ { type: "play" } ] }
        const edited = JSON.parse(JSON.stringify(base)); edited.height = 80
        compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, edited), "clear")
        compare(B.commitAction(JSON.parse(JSON.stringify(base)), base, null), "none")
        compare(B.commitAction(edited, base, null), "set")
    }
    // A commit equal to the override in force is no edit and no Undo step
    function test_a_commit_equal_to_the_override_writes_nothing() {
        const base = { id: "x", height: 77, items: [ { type: "play" } ] }
        const over = { id: "x", height: 80.0, items: [ { type: "play" } ] }
        compare(B.commitAction({ id: "x", height: 80, items: [ { type: "play" } ] }, base, over), "none")
        compare(B.commitAction({ id: "x", height: 81, items: [ { type: "play" } ] }, base, over), "set")
    }

    // A drop back in its own place is the document it was: the arranger commits nothing for it
    function test_a_drop_home_is_the_same_document() {
        const doc = { height: 77, dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" }, { type: "title", centre: true } ] },
                                                       { type: "panel", dir: "across", items: [ { type: "play" } ] } ] }
        const drop = (from, at) => {
            const d = JSON.parse(JSON.stringify(doc)), it = S.lift(S.itemAt(d, from))
            const left = S.boxAt(d, from.slice(0, -1)); left._left = true
            S.dropItem(d, from, at, it, false); S.dropEmptyRows(d)
            return d
        }
        verify(B.sameDoc(drop([0, 1], { path: [0], i: 1 }), doc), "home")
        verify(!B.sameDoc(drop([0, 1], { path: [1], i: 0 }), doc), "a move")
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

    // the shelf never adds a child whose id the tree holds: that child is moved
    function test_a_placed_id_moves_from_the_shelf() {
        const root = { items: [ { type: "play" }, { type: "panel", items: [ { type: "button", id: "eq" } ] } ] }
        compare(B.shelfFrom(root, { type: "button", id: "eq" }), [1, 0])
        compare(B.shelfFrom(root, { type: "button", id: "queue" }), null)
        compare(B.shelfFrom(root, { type: "spacer" }), null)
    }
    // Over the editor window an item from the bar comes off; a shelf element goes back
    function test_only_the_editor_removes() {
        compare(B.releaseAction(true, true, null), "remove"); compare(B.releaseAction(true, false, null), "cancel")
        compare(B.releaseAction(false, true, { path: [], i: 0 }), "place"); compare(B.releaseAction(false, true, null), "cancel")
    }
    function test_outside_the_window_hands_off() { verify(B.outsideWindow(-1, 10, 100, 100)); verify(B.outsideWindow(10, 100, 100, 100)); verify(!B.outsideWindow(0, 99, 100, 100)) }
    // Past the bar's band, by its row zone, a drag from the bar goes on across windows
    function test_outside_the_band_hands_off() {
        verify(!B.outsideBand(-8, 77, 8)); verify(B.outsideBand(-8.5, 77, 8))
        verify(!B.outsideBand(84, 77, 8)); verify(B.outsideBand(85, 77, 8))
    }
    // Released outside every melo window: an item from the bar lands where it was held, a shelf element goes back
    function test_a_drag_dropped_nowhere() {
        const at = { path: [], i: 0, row: true }
        compare(B.dndEnd(Qt.IgnoreAction, true, at, true), "place")
        compare(B.dndEnd(Qt.IgnoreAction, false, at, true), "cancel")
        compare(B.dndEnd(Qt.IgnoreAction, true, null, true), "cancel")
        compare(B.dndEnd(Qt.MoveAction, true, at, true), "cancel")
        compare(B.dndEnd(Qt.CopyAction, true, at, false), "cancel")
    }
    // Esc, or a compositor that sends no drop: the drag goes back
    function test_no_drop_seen_cancels() {
        const at = { path: [], i: 0, row: true }
        compare(B.dndEnd(Qt.IgnoreAction, true, at, false), "cancel")
        compare(B.dndEnd(Qt.IgnoreAction, true, at, undefined), "cancel")
        compare(B.dndEnd(Qt.IgnoreAction, false, at, false), "cancel")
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

    // A knob's slider focused in the editor holds the keys as the bar does: the player's bare keys yield
    function test_a_focused_knob_holds_the_keys() {
        const ed = { parent: { parent: null } }, panel = { parent: ed }, slider = { parent: { parent: panel } }
        verify(B.holdsKeys(slider, ed), "a knob's slider")
        verify(B.holdsKeys(ed, ed), "the editor itself")
        verify(!B.holdsKeys(ed.parent, ed), "outside the editor")
        verify(!B.holdsKeys({ parent: ed.parent }, ed), "a sibling of the editor")
        verify(!B.holdsKeys(null, ed), "nothing focused")
    }

    // the default keys, as the arranger reads them; `ev` a key event as Qt gives it
    readonly property var binds: SC.merged(null)
    function key(k, mods) { return k === Qt.Key_Escape ? "Escape" : SC.fromKeyEvent({ key: k, modifiers: mods || 0, text: "" }) }
    function act(k, mods, st, b) { return B.keyAction(key(k, mods), st, b || binds) }

    // Enter into a button's glyph, Shift+Enter back out to the button
    function test_enter_and_shift_enter_step_through_a_glyph() {
        compare(act(Qt.Key_Return, 0, { picked: true, item: true, glyph: true }), "glyph")
        compare(act(Qt.Key_Return, 0, { picked: true, item: true, kids: true }), "into")
        compare(act(Qt.Key_Return, 0, { picked: true, item: true }), "")
        compare(act(Qt.Key_Return, Qt.ShiftModifier, { picked: true, item: true, inGlyph: true }), "button")
        compare(act(Qt.Key_Return, Qt.ShiftModifier, { picked: true, item: true }), "out")
    }

    // Shift+A wraps the pick, not the bar, not while a drag is in flight
    function test_shift_a_wraps_the_pick() {
        const st = { picked: true, item: true, dragging: false }
        compare(act(Qt.Key_A, Qt.ShiftModifier, { picked: true, item: false }), "", "never the bar")
        compare(act(Qt.Key_A, Qt.ShiftModifier, st), "wrap")
        compare(act(Qt.Key_A, 0, st), "", "a bare A is the player's")
        compare(act(Qt.Key_A, Qt.ShiftModifier | Qt.ControlModifier, st), "")
        compare(act(Qt.Key_A, Qt.ShiftModifier, { picked: false }), "", "nothing picked")
        compare(act(Qt.Key_A, Qt.ShiftModifier, { picked: true, item: true, dragging: true }), "")
    }

    // Wrap rebound: the new key wraps, Shift+A does nothing
    function test_a_rebound_wrap_key_wraps() {
        const st = { picked: true, item: true }
        const b = SC.merged(SC.rebind({}, binds, "editWrap", "KeyW"))
        compare(act(Qt.Key_W, 0, st, b), "wrap")
        compare(act(Qt.Key_A, Qt.ShiftModifier, st, b), "")
        compare(act(Qt.Key_W, 0, st), "", "W is nothing by default")
    }

    // an editor key may share a player key; one shared with another editor key moves
    function test_editor_keys_keep_player_keys() {
        const m = SC.rebind({}, binds, "editRemoveAlt", "KeyQ")
        compare(SC.merged(m).toggleQueue, "KeyQ", "the player keeps Q")
        compare(SC.merged(m).editRemoveAlt, "KeyQ")
        const n = SC.rebind({}, binds, "editWrap", "Delete")
        compare(SC.merged(n).editRemove, "", "Remove gives Delete up to Wrap")
        verify(SC.isEditor("editUndo")); verify(!SC.isEditor("playPause"))
    }

    // Alt+Shift+A unwraps a picked stack, never the bar
    function test_alt_shift_a_unwraps_a_stack() {
        const as = Qt.ShiftModifier | Qt.AltModifier
        compare(act(Qt.Key_A, as, { picked: true, stack: true }), "unwrap")
        compare(act(Qt.Key_A, as, { picked: true, stack: false }), "", "a leaf or the bar")
        compare(act(Qt.Key_A, as, { picked: true, stack: true, dragging: true }), "")
        compare(act(Qt.Key_A, Qt.ShiftModifier, { picked: true, item: true, stack: true }), "wrap", "Shift+A wraps a stack too")
    }

    // Delete and Backspace take the pick off the bar; Shift+Delete stays the player's
    function test_delete_removes_the_pick() {
        const st = { picked: true, item: true }
        compare(act(Qt.Key_Delete, 0, st), "remove")
        compare(act(Qt.Key_Backspace, 0, st), "remove")
        compare(act(Qt.Key_Delete, Qt.ShiftModifier, st), "")
        compare(act(Qt.Key_Delete, 0, { picked: true, item: false }), "", "the bar stays")
        compare(act(Qt.Key_Delete, 0, { picked: false }), "")
        compare(act(Qt.Key_Delete, 0, { picked: true, item: true, dragging: true }), "")
    }

    // Esc drops a drag in flight where it began; otherwise it is not the arranger's
    function test_esc_cancels_a_drag() {
        compare(act(Qt.Key_Escape, 0, { dragging: true, picked: true, item: true }), "cancel")
        compare(act(Qt.Key_Escape, 0, { dragging: false, picked: true }), "")
    }

    // Enter picks a stack's first child, Shift+Enter the pick's stack
    function test_enter_goes_in_and_shift_enter_out() {
        compare(act(Qt.Key_Return, 0, { picked: true, kids: true }), "into")
        compare(act(Qt.Key_Enter, 0, { picked: true, kids: true }), "into")
        compare(act(Qt.Key_Return, 0, { picked: true, item: true, kids: false }), "", "a leaf or an empty stack")
        compare(act(Qt.Key_Return, Qt.ShiftModifier, { picked: true, item: true }), "out", "not the Up arrow's move")
        compare(act(Qt.Key_Return, Qt.ShiftModifier, { picked: true, item: false, kids: true }), "", "the bar has no stack round it")
        compare(act(Qt.Key_Return, 0, { picked: true, kids: true, dragging: true }), "")
    }

    // the arrows move a pick, Tab and Shift+Tab step through the picks
    function test_arrows_and_tab() {
        compare(act(Qt.Key_Left, 0, { picked: true }), "left")
        compare(act(Qt.Key_Down, 0, { picked: true }), "down")
        compare(act(Qt.Key_Left, 0, { picked: false }), "")
        compare(act(Qt.Key_Left, Qt.ShiftModifier, { picked: true }), "")
        compare(act(Qt.Key_Tab, 0, {}), "next")
        compare(act(Qt.Key_Backtab, Qt.ShiftModifier, {}), "prev")
    }

    // The bar's keys are the editor's with Layout open or pressed in the Layers tree; else they are melo's
    function test_the_bar_keys_live_with_layout_or_the_tree() {
        verify(B.keysLive("layout", false)); verify(!B.keysLive("look", false)); verify(B.keysLive("look", true))
    }
}
