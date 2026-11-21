import QtQuick
import QtTest
import "../../src/qml/components/barkeys.js" as Keys
import "../../src/qml/components/bararrange.js" as B

// What a bar cell is called. The renderer tells an edit from a replacement
// with these, and the arranger addresses the cell it is editing with them, so
// the two must agree — a cell keyed one way and picked another can only be
// reached by where it happens to sit.
TestCase {
    name: "BarKeys"

    function test_a_cells_key_is_its_kind_not_its_document() {
        // the same cell through an edit
        compare(Keys.cellKey({ type: "thumb", w: 48, h: 28 }),
                Keys.cellKey({ type: "thumb", w: 64, h: 37 }))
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
        compare(Keys.cellKey({ type: "panel", look: "vfd", rows: [] }), "panel")
        compare(Keys.cellKeys([ { type: "panel" }, { type: "thumb" }, { type: "panel", w: 40 } ]), ["panel", "thumb", "panel#2"])
    }

    // a panel holding [thumb, title] at row 0, cell 1
    function panelRows() {
        return [ { cells: [ { type: "play" }, { type: "panel", rows: [ { cells: [ { type: "thumb" }, { type: "title" } ] } ] },
                            { type: "button", id: "eq" } ] } ]
    }

    function test_a_pick_reaches_into_a_panel() {
        const rows = panelRows()
        const place = { p: [[0, 1]], r: 0, c: 1 }
        const pick = Keys.cellPickAt(rows, place)
        verify(Keys.isCell(pick)); verify(!Keys.isRow(pick))
        compare(Keys.placeOfPick(rows, pick), place)
        compare(Keys.rowOfPick(rows, pick), { p: [[0, 1]], r: 0 }, "a cell's row")
        const top = Keys.cellPickAt(rows, { p: [], r: 0, c: 2 })
        compare(Keys.placeOfPick(rows, top), { p: [], r: 0, c: 2 })
        const row = Keys.rowPickAt(rows, [[0, 1]], 0)
        verify(Keys.isRow(row)); verify(!Keys.isCell(row))
        compare(Keys.rowOfPick(rows, row), { p: [[0, 1]], r: 0 })
        compare(Keys.placeOfPick(rows, row), null, "a row is no cell")
        compare(Keys.rowOfPick(rows, Keys.rowPickAt(rows, [], 0)), { p: [], r: 0 })
        compare(Keys.rowOfPick(rows, Keys.rowPickAt(rows, [], 0).replace('"r":0', '"r":1')), null, "a row gone")
    }

    function test_a_pick_round_trips_even_through_a_comma() {
        // a spacer's key is a document and holds commas, so a comma cannot
        // tell a cell pick from a row pick, nor one step from the next
        const sp = { type: "spacer", w: 16, gap: 4 }
        verify(Keys.cellKey(sp).indexOf(",") >= 0)
        const rows = [ { cells: [ sp, { type: "panel", rows: [ { cells: [ { type: "thumb" }, sp ] } ] } ] } ]
        for (const place of [ { p: [], r: 0, c: 0 }, { p: [[0, 1]], r: 0, c: 1 } ]) {
            const pick = Keys.cellPickAt(rows, place)
            verify(Keys.isCell(pick)); verify(!Keys.isRow(pick))
            compare(Keys.placeOfPick(rows, pick), place)
        }
        compare(Keys.cellPickAt(rows, { p: [], r: 0, c: 0 }), "cell:" + JSON.stringify([[0, Keys.cellKey(sp)]]))
    }

    function test_a_selection_survives_a_reorder() {
        const before = [ { type: "thumb" }, { type: "title" }, { type: "button", id: "eq" } ]
        const key = Keys.cellKeys(before)[2]
        compare(Keys.indexOfKey(before, key), 2)
        // the same cells, reordered, and one of them edited
        const after = [ { type: "button", id: "eq" }, { type: "thumb", w: 64 }, { type: "title" } ]
        compare(Keys.indexOfKey(after, key), 0)
        // and gone means gone, not "whatever took that slot"
        compare(Keys.indexOfKey([ { type: "thumb" }, { type: "title" } ], key), -1)
        // the panel moved to the front, its cells swapped: the inner pick follows the title
        const rows = panelRows()
        const pick = Keys.cellPickAt(rows, { p: [[0, 1]], r: 0, c: 1 })
        const moved = [ { cells: [ { type: "panel", rows: [ { cells: [ { type: "title" }, { type: "thumb" } ] } ] },
                                   { type: "play" }, { type: "button", id: "eq" } ] } ]
        compare(Keys.placeOfPick(moved, pick), { p: [[0, 0]], r: 0, c: 0 })
    }

    function test_a_cell_gone_from_its_panel_is_no_pick() {
        const rows = panelRows()
        const pick = Keys.cellPickAt(rows, { p: [[0, 1]], r: 0, c: 1 })
        rows[0].cells[1].rows[0].cells.pop()
        compare(Keys.placeOfPick(rows, pick), null)
        compare(Keys.rowOfPick(rows, pick), null)
        // the panel itself gone
        compare(Keys.placeOfPick([ { cells: [ { type: "play" } ] } ], pick), null)
        compare(Keys.placeOfPick(rows, "cell:not json"), null)
    }

    // Tab with nothing under the pointer: every row and cell, a panel's rows
    // and their cells right after the panel, at any depth
    function test_tab_walks_the_document_depth_first() {
        const rows = [
            { cells: [ { type: "thumb" },
                       { type: "panel", rows: [ { cells: [ { type: "title" },
                                                           { type: "panel", rows: [ { cells: [ { type: "play" } ] } ] } ] } ] },
                       { type: "volume" } ] },
            { cells: [] } ]
        const order = B.docOrder(rows)
        compare(order.map(e => JSON.stringify(e.p) + e.r + (e.c !== undefined ? ":" + e.c : "")),
                [ "[]0", "[]0:0", "[]0:1", "[[0,1]]0", "[[0,1]]0:0", "[[0,1]]0:1", "[[0,1],[0,1]]0", "[[0,1],[0,1]]0:0",
                  "[]0:2", "[]1" ])
        const picks = order.map(e => Keys.pickOf(rows, e))
        verify(picks.every(p => p.length > 0))
        compare(Keys.placeOfPick(rows, picks[7]), { p: [[0, 1], [0, 1]], r: 0, c: 0 }, "the nested panel's play")
        compare(Keys.rowOfPick(rows, picks[6]), { p: [[0, 1], [0, 1]], r: 0 }, "the nested panel's row")
        compare(Keys.rowOfPick(rows, picks[9]), { p: [], r: 1 }, "the empty row")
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
