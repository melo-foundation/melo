import QtQuick
import QtTest
import "../../src/qml/components/barkeys.js" as Keys

// What a bar cell is called. The renderer tells an edit from a replacement
// with these, and the arranger addresses the cell it is editing with them, so
// the two must agree — a cell keyed one way and picked another can only be
// reached by where it happens to sit.
TestCase {
    name: "BarKeys"

    // a duplicate given a fresh id on load is still its button
    function test_a_fresh_id_keeps_its_button() {
        compare(Keys.buttonId({ type: "button", id: "eq#2" }), "eq")
        compare(Keys.cellLabel({ type: "button", id: "eq#2" }, null), "EQ")
        compare(Keys.elementKey({ type: "button", id: "eq#2" }), "button:eq")
    }
    function test_a_cells_key_is_its_kind_not_its_document() {
        // the same cell through an edit
        compare(Keys.cellKey({ type: "thumb", width: 48, height: 28 }),
                Keys.cellKey({ type: "thumb", width: 64, height: 37 }))
        compare(Keys.cellKey({ type: "title", lines: 2 }),
                Keys.cellKey({ type: "title", lines: 1 }))
        // different kinds are different cells
        verify(Keys.cellKey({ type: "elapsed" }) !== Keys.cellKey({ type: "total" }))
    }

    function test_a_button_is_named_by_its_command() {
        compare(Keys.cellKey({ type: "button", id: "eq" }), "button:eq")
        verify(Keys.cellKey({ type: "button", id: "eq" }) !== Keys.cellKey({ type: "button", id: "queue" }))
        // a size knob does not rename it
        compare(Keys.cellKey({ type: "button", id: "eq" }),
                Keys.cellKey({ type: "button", id: "eq", size: 24 }))
    }

    function test_a_spacer_is_its_width_and_copies_are_numbered_apart() {
        const cells = [ { type: "spacer", w: 16 }, { type: "button", id: "eq" },
                        { type: "spacer", w: 16 }, { type: "spacer", w: 8 } ]
        const k = Keys.cellKeys(cells)
        compare(k.length, 4)
        verify(k[0] !== k[2])              // two of one width, told apart
        compare(k[2], k[0] + "#2")
        verify(k[3] !== k[0] && k[3] !== k[2])
        // every key in a row is unique, which is what the diff relies on
        compare((new Set(k)).size, 4)
    }

    function test_the_drag_marker_never_renames_a_cell() {
        compare(Keys.cellKey({ type: "spacer", w: 16 }),
                Keys.cellKey({ type: "spacer", w: 16, _drag: true }))
    }

    function test_the_disc_is_one_element_but_two_cells() {
        compare(Keys.elementKey({ type: "playdisc" }), Keys.elementKey({ type: "play" }))
        // a title without its artist is its own shelf element
        verify(Keys.elementKey({ type: "title", artist: "none" }) !== Keys.elementKey({ type: "title" }))
        compare(Keys.elementKey({ type: "title", artist: "inline" }), Keys.elementKey({ type: "title" }))
        verify(Keys.cellKey({ type: "playdisc" }) !== Keys.cellKey({ type: "play" }))
    }

    function test_a_panel_is_one_element_and_its_copies_are_numbered() {
        compare(Keys.elementKey({ type: "panel" }), "panel")
        compare(Keys.cellKey({ type: "panel", look: "vfd", items: [] }), "panel:[]")
        compare(Keys.CELL_LABELS.panel, "Stack")
        compare(Keys.cellKeys([ { type: "panel" }, { type: "thumb" }, { type: "panel", w: 40 } ]), ["panel:[]", "thumb", "panel:[]#2"])
    }

    function test_a_container_is_known_by_what_it_holds() {
        const a = { type: "panel", items: [ { type: "play" }, { type: "next" } ] }
        const b = { type: "panel", look: "vfd", items: [ { type: "time" } ] }
        compare(Keys.cellKey(a), "panel:[next|play]")
        compare(Keys.cellKey({ type: "panel", items: [ { type: "next" }, { type: "play" } ] }), Keys.cellKey(a), "in any order")
        compare(Keys.cellKey({ type: "panel", items: [ { type: "play" } ] }) === Keys.cellKey(a), false)
        // swapped, each pick follows its container
        const root = { items: [ a, b ] }
        const pa = Keys.pickAt(root, [0]), pb = Keys.pickAt(root, [1])
        root.items.reverse()
        compare(Keys.pathOfPick(root, pa), [1])
        compare(Keys.pathOfPick(root, pb), [0])
        // a nested container's list is its own: [stack[a, play]] is not [stack[a], play]
        verify(Keys.cellKey({ type: "panel", items: [ { type: "panel", items: [ { type: "time" }, { type: "play" } ] } ] })
               !== Keys.cellKey({ type: "panel", items: [ { type: "panel", items: [ { type: "time" } ] }, { type: "play" } ] }))
        // two that hold the same are numbered apart
        compare(Keys.cellKeys([ a, Object.assign({}, a) ]), ["panel:[next|play]", "panel:[next|play]#2"])
    }

    // a bar: play, a stack holding [thumb, a stack holding [spacer, title, spacer]], eq
    function tree() {
        return { height: 77, items: [ { type: "play" },
                 { type: "panel", dir: "down", items: [ { type: "thumb" },
                   { type: "panel", items: [ { type: "spacer", w: 16, gap: 4 }, { type: "title" }, { type: "spacer", w: 16, gap: 4 } ] } ] },
                 { type: "button", id: "eq" } ] }
    }

    function test_a_pick_round_trips_at_any_depth() {
        const root = tree()
        verify(Keys.cellKey(root.items[1].items[1].items[2]).indexOf(",") >= 0, "a spacer key holds a comma")
        for (const path of [ [0], [1], [1, 0], [1, 1], [1, 1, 0], [1, 1, 1], [1, 1, 2], [2] ]) {
            const pick = Keys.pickAt(root, path)
            compare(pick.lastIndexOf("item:", 0), 0)
            compare(Keys.pathOfPick(root, pick), path)
        }
        verify(Keys.pickAt(root, [1, 1, 0]) !== Keys.pickAt(root, [1, 1, 2]), "copies told apart")
        compare(Keys.pickAt(root, [1, 1, 2]),
                "item:" + JSON.stringify([Keys.cellKey(root.items[1]), Keys.cellKey(root.items[1].items[1]),
                                          Keys.cellKey(root.items[1].items[1].items[2]) + "#2"]))
        compare(Keys.pickAt(root, [3]), "", "a path that leads nowhere")
        compare(Keys.pickAt(root, [0, 0]), "", "a leaf holds nothing")
    }

    function test_the_bar_itself_is_a_pick() {
        const root = tree()
        compare(Keys.pickAt(root, []), "item:[]")
        compare(Keys.pathOfPick(root, "item:[]"), [])
    }

    function test_a_pick_survives_a_reorder() {
        const root = tree()
        const pick = Keys.pickAt(root, [1, 1, 1])
        // the outer stack moved to the front, the title moved first in its own, the thumb edited
        const moved = tree()
        const stack = moved.items.splice(1, 1)[0]
        moved.items.unshift(stack)
        const inner = stack.items[1].items
        inner.unshift(inner.splice(1, 1)[0])
        stack.items[0].w = 64
        compare(Keys.pathOfPick(moved, pick), [0, 1, 0])
        compare(Keys.pathOfPick(moved, Keys.pickAt(root, [1, 0])), [0, 0], "an edited item is the same pick")
    }

    function test_an_item_gone_is_no_pick() {
        const root = tree()
        const pick = Keys.pickAt(root, [1, 1, 1])
        root.items[1].items[1].items.splice(1, 1)
        compare(Keys.pathOfPick(root, pick), null)
        // its container gone
        compare(Keys.pathOfPick({ items: [ { type: "play" } ] }, pick), null)
        compare(Keys.pathOfPick(root, "item:not json"), null)
        compare(Keys.pathOfPick(root, "cell:[]"), null)
        compare(Keys.pathOfPick(root, ""), null)
    }

    function test_tab_and_shift_tab_wrap() {
        const picks = ["a", "b", "c"]
        compare(Keys.nextPick(picks, "a", 1), "b")
        compare(Keys.nextPick(picks, "c", 1), "a", "Tab wraps to the first")
        compare(Keys.nextPick(picks, "a", -1), "c", "Shift+Tab wraps to the last")
        compare(Keys.nextPick(picks, "b", -1), "a")
        compare(Keys.nextPick(picks, "", 1), "a", "nothing picked: Tab starts at the first")
        compare(Keys.nextPick(picks, "gone", -1), "c", "and Shift+Tab at the last")
        compare(Keys.nextPick(["a"], "a", 1), "a")
        compare(Keys.nextPick([], "a", 1), "")
    }

    // the count by the pick: where it is in the list Tab cycles
    function test_tab_count_is_n_of_m() {
        const picks = ["a", "b", "c"]
        compare(Keys.stackCount(picks, "a"), "1 of 3")
        compare(Keys.stackCount(picks, "c"), "3 of 3")
        compare(Keys.stackCount(["a"], "a"), "", "a single element: no count")
        compare(Keys.stackCount(picks, "gone"), "", "a pick from elsewhere: no count")
        compare(Keys.stackCount([], ""), "")
        let cur = "a"
        for (let i = 0; i < 3; ++i) cur = Keys.nextPick(picks, cur, 1)
        compare(Keys.stackCount(picks, cur), "1 of 3", "Tab around the stack comes back to 1")
        compare(Keys.stackCount(picks, Keys.nextPick(picks, "a", -1)), "3 of 3", "Shift+Tab from the first")
    }
}
