import QtQuick
import QtTest
import "../../src/qml/components/stackedit.js" as S
import "../../src/qml/components/barkeys.js" as K

// The arranger's model: places are paths in the stack tree, a drop lands in
// the innermost container under the pointer, and nothing lands inside itself.
TestCase {
    name: "StackEdit"

    function copy(o) { return JSON.parse(JSON.stringify(o)) }
    function types(items) { return items.map(c => c.type) }
    // root across: play, next, a stack across [thumb, title]
    function simple() {
        return { height: 77, items: [ { type: "play" }, { type: "next" },
                 { type: "panel", dir: "across", items: [ { type: "thumb" }, { type: "title" } ] } ] }
    }

    function test_a_row_of_hidden_items_is_kept() { const r = { dir: "down", items: [ { type: "panel", items: [ { type: "play", hidden: true } ] } ] }; S.dropEmptyRows(r); compare(r.items.length, 1) }
    function test_paths_address_the_tree() {
        const root = simple()
        verify(S.itemAt(root, []) === root)
        compare(S.itemAt(root, [2, 1]).type, "title")
        compare(S.itemAt(root, [3]), null)
        compare(S.itemAt(root, [0, 0]), null, "a leaf holds nothing")
        verify(S.boxAt(root, []) === root, "the root is a container")
        verify(S.boxAt(root, [2]) === root.items[2])
        compare(S.boxAt(root, [0]), null, "a leaf is no container")
        verify(S.within([2, 1], [2])); verify(S.within([2], [2])); verify(S.within([2], []))
        verify(!S.within([2], [2, 1])); verify(!S.within([1, 0], [2]))
        compare(S.flatItems(root).map(e => JSON.stringify(e.path) + (e.isBox ? "B" : "")),
                ["[]B", "[0]", "[1]", "[2]B", "[2,0]", "[2,1]"])
        verify(S.flatItems(root)[4].item === root.items[2].items[0])
    }

    function test_an_item_moves_into_a_container() {
        const root = simple()
        S.moveItem(root, [0], { path: [2], i: 0 }, S.lift(root.items[0]))
        compare(types(root.items), ["next", "panel"])
        compare(root.items[1].items[0].type, "play")
        compare(types(root.items[1].items), ["play", "thumb", "title"])
    }

    function test_an_item_moves_out_of_a_container() {
        const root = simple()
        S.moveItem(root, [2, 1], { path: [], i: 0 }, S.lift(root.items[2].items[1]), true)
        compare(types(root.items), ["title", "play", "next", "panel"])
        verify(root.items[0]._drag === true)
        compare(types(root.items[3].items), ["thumb"])
    }

    function test_an_item_moves_before_and_after_a_sibling() {
        // i counts the container without the item in flight
        const after = simple()
        S.moveItem(after, [0], { path: [], i: 1 }, S.lift(after.items[0]))
        compare(types(after.items), ["next", "play", "panel"])
        const before = simple()
        S.moveItem(before, [2], { path: [], i: 0 }, S.lift(before.items[2]))
        compare(types(before.items), ["panel", "play", "next"])
        const same = simple()
        S.moveItem(same, [1], { path: [], i: 1 }, S.lift(same.items[1]))
        compare(JSON.stringify(same), JSON.stringify(simple()), "dropped where it started: unchanged")
        // from the shelf, and off the bar
        const shelf = simple()
        S.moveItem(shelf, null, { path: [2], i: 1 }, { type: "volume" })
        compare(types(shelf.items[2].items), ["thumb", "volume", "title"])
        const off = simple()
        S.moveItem(off, [2, 0], null, off.items[2].items[0])
        compare(types(off.items[2].items), ["title"])
    }

    function test_a_place_that_leads_nowhere_moves_nothing() {
        const root = simple()
        S.moveItem(root, [0], { path: [1], i: 0 }, { type: "play" })
        S.moveItem(root, [0], { path: [5], i: 0 }, { type: "play" })
        S.moveItem(root, [7], { path: [], i: 0 }, { type: "play" })
        S.moveItem(root, [2, 4], null, { type: "play" })
        compare(JSON.stringify(root), JSON.stringify(simple()))
    }

    // boxes for a root across 0..300 x 0..60 holding [a 0..40, a stack 50..250 x 10..50
    // (across, pad 10) holding [b 60..100, its own stack 110..240 (down, pad 5) holding [c, d]], e 260..300]
    function scene() {
        const root = { items: [ { type: "play" },
                       { type: "panel", dir: "across", items: [ { type: "next" },
                         { type: "panel", dir: "down", items: [ { type: "thumb" }, { type: "title" } ] } ] },
                       { type: "prev" } ] }
        const boxes = [
            { path: [], dir: "across", rect: { x: 0, y: 0, width: 300, height: 60 }, pad: {},
              kids: [ { x: 0, y: 10, width: 40, height: 40 }, { x: 50, y: 10, width: 200, height: 40 },
                      { x: 260, y: 10, width: 40, height: 40 } ] },
            { path: [1], dir: "across", rect: { x: 50, y: 10, width: 200, height: 40 },
              pad: { left: 10, top: 10, right: 10, bottom: 10 },
              kids: [ { x: 60, y: 20, width: 40, height: 20 }, { x: 110, y: 15, width: 130, height: 30 } ] },
            { path: [1, 1], dir: "down", rect: { x: 110, y: 15, width: 130, height: 30 },
              pad: { left: 5, top: 5, right: 5, bottom: 5 },
              kids: [ { x: 115, y: 20, width: 120, height: 10 }, { x: 115, y: 30, width: 120, height: 10 } ] } ]
        return { root: root, boxes: boxes }
    }

    function test_the_innermost_container_takes_the_drop() {
        const s = scene()
        compare(S.dropTarget(s.boxes, 150, 22).path, [1, 1])
        compare(S.dropTarget(s.boxes, 150, 22).i, 0)
        compare(S.dropTarget(s.boxes, 150, 38).i, 2)
        compare(S.dropTarget(s.boxes, 55, 30).path, [1])
        compare(S.dropTarget(s.boxes, 55, 30).i, 0)
        compare(S.dropTarget(s.boxes, 105, 30).i, 1)
        compare(S.dropTarget(s.boxes, 255, 30).path, [])
        compare(S.dropTarget(s.boxes, 255, 30).i, 2)
        compare(S.dropTarget(s.boxes, 500, 500).path, [], "outside every box: the root")
        compare(S.dropTarget(s.boxes, 500, 500).i, 3)
        // two of one size: the deeper
        const twin = [ { path: [], dir: "across", rect: { x: 0, y: 0, width: 100, height: 20 }, kids: [] },
                       { path: [0], dir: "across", rect: { x: 0, y: 0, width: 100, height: 20 }, kids: [] } ]
        compare(S.dropTarget(twin, 50, 10).path, [0])
        compare(S.dropTarget([], 0, 0), null)
    }

    function test_a_container_never_lands_inside_itself() {
        const s = scene()
        for (const pt of [ [150, 22], [105, 30], [55, 30] ]) {
            const t = S.dropTarget(s.boxes, pt[0], pt[1], [1])
            verify(!S.within(t.path, [1]), "over " + pt + ": " + JSON.stringify(t.path))
        }
        compare(S.dropTarget(s.boxes, 150, 22, [1]).path, [])
        // within its own container the dragged item leaves no gap
        compare(S.dropTarget(s.boxes, 145, 30, [1]).i, 1)
        compare(S.dropTarget(s.boxes, 255, 30, [1]).i, 2)
        const before = copy(s.root)
        S.moveItem(s.root, [1], { path: [1, 0], i: 0 }, S.lift(s.root.items[1]))
        S.moveItem(s.root, [1], { path: [1, 1], i: 0 }, S.lift(s.root.items[1]))
        S.moveItem(s.root, [1], { path: [1], i: 0 }, S.lift(s.root.items[1]))
        compare(JSON.stringify(s.root), JSON.stringify(before))
    }

    function test_the_line_follows_the_direction() {
        const s = scene()
        const a = S.dropTarget(s.boxes, 105, 30)
        compare(a.line.width, 2)
        compare(a.line.height, 20, "the across box's inner height")
        compare(a.line.y, 20)
        fuzzyCompare(a.line.x + 1, 105, 0.01, "between b and the inner stack")
        const d = S.dropTarget(s.boxes, 150, 38)
        compare(d.line.height, 2)
        compare(d.line.width, 120, "the down box's inner width")
        compare(d.line.x, 115)
        verify(d.line.y >= 20 && d.line.y + 2 <= 40, "inside the down box's padding")
    }

    function test_an_empty_container_takes_a_drop_at_its_start() {
        const boxes = [ { path: [], dir: "across", rect: { x: 0, y: 0, width: 300, height: 60 }, kids: [ { x: 20, y: 0, width: 100, height: 60 } ] },
                        { path: [0], dir: "across", rect: { x: 20, y: 0, width: 100, height: 60 },
                          pad: { left: 8, top: 6, right: 8, bottom: 6 }, kids: [] },
                        { path: [1], dir: "down", rect: { x: 200, y: 0, width: 50, height: 60 },
                          pad: { left: 4, top: 12, right: 4, bottom: 4 }, kids: [ null ] } ]
        const a = S.dropTarget(boxes, 100, 30)
        compare(a.path, [0]); compare(a.i, 0)
        compare(a.line, { x: 28, y: 6, width: 2, height: 48 })
        const d = S.dropTarget(boxes, 225, 50)
        compare(d.path, [1]); compare(d.i, 0)
        compare(d.line, { x: 204, y: 12, width: 42, height: 2 })
    }

    function test_a_centre_child_hands_its_centre_on() {
        const doc = () => ({ items: [ { type: "panel", items: [ { type: "prev" }, { type: "play", centre: true }, { type: "next" } ] },
                                      { type: "panel", items: [ { type: "time" } ] } ] })
        const lifted = S.lift(doc().items[0].items[1])
        verify(lifted.centre === undefined, "the item in flight leaves its centre")
        const along = doc(); S.moveItem(along, [0, 1], { path: [0], i: 2 }, S.lift(along.items[0].items[1]))
        compare(types(along.items[0].items), ["prev", "next", "play"])
        compare(along.items[0].items.filter(c => c.centre === true).map(c => c.type), ["play"], "within its container: still centred")
        const away = doc(); S.moveItem(away, [0, 1], { path: [1], i: 1 }, S.lift(away.items[0].items[1]))
        compare(away.items[0].items.filter(c => c.centre === true).map(c => c.type), ["next"], "leaving: the neighbour takes it")
        verify(away.items[1].items[1].centre === undefined)
        const off = doc(); S.moveItem(off, [0, 1], null, S.lift(off.items[0].items[1]))
        compare(off.items[0].items.filter(c => c.centre === true).map(c => c.type), ["next"], "removed: the neighbour takes it")
    }

    function test_a_fill_item_widens_the_containers_round_it() {
        const root = { items: [ { type: "thumb" }, { type: "panel", items: [ { type: "panel", items: [] } ] },
                                { type: "panel", width: 80, items: [] } ] }
        S.fillUp(root, [1, 0], { type: "title", width: "fill", weight: 2 })
        compare(root.items[1].width, "fill", "the outer container")
        compare(root.items[1].items[0].width, "fill", "the inner container")
        compare(root.items[1].weight, 2)
        S.fillUp(root, [2], { type: "title", width: "fill" })
        compare(root.items[2].width, 80, "a container of its own width keeps it")
        verify(root.width === undefined, "the root is not touched")
        const fit = { items: [ { type: "panel", items: [] } ] }
        S.fillUp(fit, [0], { type: "play" })
        verify(fit.items[0].width === undefined, "an item of its own width changes nothing")
    }

    function test_fill_from_the_size_knob_widens_its_container() {
        const root = { items: [ { type: "next" }, { type: "panel", items: [ { type: "play" } ] } ] }
        S.setLength(root, [1, 0], "width", "fill")
        compare(root.items[1].items[0].width, "fill")
        compare(root.items[1].width, "fill", "the fit container fills with it")
        S.setLength(root, [1, 0], "width", undefined)
        verify(root.items[1].items[0].width === undefined, "back to fit")
        S.setLength(root, [], "width", "fill")
        compare(root.width, "fill", "the root fills nothing round it")
    }

    function test_a_shared_edge_belongs_to_one_rect() {
        const a = { x: 0, y: 0, width: 10, height: 10 }, b = { x: 10, y: 0, width: 10, height: 10 }
        verify(S.contains(a, 0, 0), "left and top inclusive")
        verify(!S.contains(a, 10, 5), "right exclusive"); verify(S.contains(b, 10, 5))
        verify(!S.contains(a, 5, 10), "bottom exclusive")
        verify(!S.contains(null, 0, 0))
    }

    function test_a_turned_container_fills_round_its_fill_children() {
        // a down stack holding a width-fill title, in a down stack: turned across, its width is cross there, so nothing fills
        const root = { dir: "down", items: [ { type: "panel", dir: "down", items: [
                         { type: "panel", dir: "down", items: [ { type: "title", width: "fill" } ] } ] } ] }
        S.setDir(root, [0, 0], "across")
        compare(root.items[0].items[0].dir, "across")
        verify(root.items[0].items[0].width === undefined, "width is cross in its down parent")
        const flat = { items: [ { type: "panel", dir: "down", items: [ { type: "title", width: "fill" } ] } ] }
        S.setDir(flat, [0], "across")
        compare(flat.items[0].width, "fill", "turned across in an across root: the title's fill reaches it")
    }

    function test_a_move_returns_where_the_item_landed() {
        const root = { items: [ { type: "title", width: "fill" }, { type: "next" }, { type: "panel", items: [ { type: "thumb" } ] } ] }
        const at = S.moveItem(root, [0], { path: [2], i: 0 }, root.items[0])
        compare(at, [1, 0], "the container moved up one with the removal")
        compare(S.itemAt(root, at).type, "title")
        S.fillUp(root, at.slice(0, -1), S.itemAt(root, at))
        compare(root.items[1].width, "fill", "the container it landed in fills")
        // out of a container, from the shelf, nowhere
        const out = { items: [ { type: "panel", items: [ { type: "thumb" }, { type: "title" } ] }, { type: "next" } ] }
        compare(S.moveItem(out, [0, 1], { path: [], i: 2 }, out.items[0].items[1]), [2])
        compare(S.moveItem(out, null, { path: [0], i: 5 }, { type: "play" }), [0, 1], "past the end: the end")
        compare(S.moveItem(out, [1], null, out.items[1]), null, "removed: no place")
        compare(S.moveItem(out, [0], { path: [0], i: 0 }, out.items[0]), null, "into itself: nothing")
        // a later container in a deeper source keeps its index when the removal is above it
        const deep = { items: [ { type: "panel", items: [ { type: "play" }, { type: "panel", items: [] } ] } ] }
        compare(S.moveItem(deep, [0, 0], { path: [0, 1], i: 0 }, deep.items[0].items[0]), [0, 0, 0])
    }

    function test_fill_follows_each_containers_direction() {
        // a width-fill item in a down container widens nothing
        const down = { items: [ { type: "panel", dir: "down", items: [] } ] }
        S.fillUp(down, [0], { type: "scrub", width: "fill" })
        verify(down.items[0].width === undefined)
        // a height-fill item in a down container, inside a down container: the inner one fills its height
        const tall = { dir: "down", items: [ { type: "panel", dir: "down", items: [] } ] }
        S.fillUp(tall, [0], { type: "scrub", height: "fill", weight: 3 })
        compare(tall.items[0].height, "fill"); compare(tall.items[0].weight, 3)
        verify(tall.items[0].width === undefined)
        // the inner down container in an across parent: its height is cross there, nothing to fill
        const cross = { items: [ { type: "panel", dir: "down", items: [] } ] }
        S.fillUp(cross, [0], { type: "scrub", height: "fill" })
        verify(cross.items[0].height === undefined)
        // across inside down inside across: the width stops at the down container
        const mixed = { items: [ { type: "panel", dir: "down", items: [ { type: "panel", items: [] } ] } ] }
        S.fillUp(mixed, [0, 0], { type: "title", width: "fill" })
        verify(mixed.items[0].items[0].width === undefined, "across in a down parent: width is cross there")
        verify(mixed.items[0].width === undefined)
        // a container already filling keeps its own weight and passes the fill on
        const kept = { items: [ { type: "panel", items: [ { type: "panel", width: "fill", weight: 5, items: [] } ] } ] }
        S.fillUp(kept, [0, 0], { type: "title", width: "fill", weight: 2 })
        compare(kept.items[0].items[0].weight, 5)
        compare(kept.items[0].width, "fill"); compare(kept.items[0].weight, 5)
    }

    function test_an_item_leaving_its_container_drops_its_centre() {
        const doc = () => ({ items: [ { type: "panel", items: [ { type: "prev" }, { type: "play", centre: true }, { type: "next" } ] },
                                      { type: "panel", items: [ { type: "time" } ] } ] })
        const away = doc(); S.moveItem(away, [0, 1], { path: [1], i: 0 }, away.items[0].items[1])
        verify(away.items[1].items[0].centre === undefined, "unlifted, still no centre in the new container")
        compare(away.items[0].items.filter(c => c.centre === true).map(c => c.type), ["next"])
        const along = doc(); S.moveItem(along, [0, 1], { path: [0], i: 0 }, along.items[0].items[1])
        compare(along.items[0].items.filter(c => c.centre === true).map(c => c.type), ["play"], "within its container: kept")
    }

    function test_tab_steps_out_from_the_innermost() {
        const root = simple()
        const els = S.flatItems(root)
        const rects = { "[]": { x: 0, y: 0, width: 300, height: 60 }, "[0]": { x: 0, y: 10, width: 40, height: 40 },
                        "[1]": { x: 50, y: 10, width: 40, height: 40 }, "[2]": { x: 100, y: 5, width: 150, height: 50 },
                        "[2,0]": { x: 110, y: 15, width: 40, height: 30 }, "[2,1]": { x: 160, y: 15, width: 80, height: 30 } }
        els.forEach(e => e.rect = rects[JSON.stringify(e.path)])
        const under = S.stackAt(els, 120, 30)
        compare(under.map(i => JSON.stringify(els[i].path)), ["[2,0]", "[2]", "[]"], "leaf, its container, the root")
        const picks = under.map(i => K.pickAt(root, els[i].path))
        compare(K.stackCount(picks, picks[1]), "2 of 3")
        compare(K.nextPick(picks, picks[2], 1), picks[0], "past the root, back to the leaf")
        // one size: the deeper first
        const same = [ { path: [], rect: { x: 0, y: 0, width: 10, height: 10 } }, { path: [0], rect: { x: 0, y: 0, width: 10, height: 10 } } ]
        compare(S.stackAt(same, 5, 5), [1, 0])
    }

    function test_a_narrow_edit_changes_only_the_variant() {
        const doc = { height: 77, items: [ { type: "play" }, { type: "next" } ],
                      variants: [ { maxWidth: "narrow", items: [ { type: "play" }, { type: "next" } ] } ] }
        const wide = copy(doc.items)
        verify(S.editRoot(doc, false) === doc)
        verify(S.editRoot(doc, true) === doc.variants[0])
        const r = S.editRoot(doc, true)
        S.moveItem(r, [0], { path: [], i: 1 }, S.lift(r.items[0]))
        compare(JSON.stringify(doc.items), JSON.stringify(wide))
        compare(types(doc.variants[0].items), ["next", "play"])
        const plain = { items: [] }
        verify(S.editRoot(plain, true) === plain, "no narrow arrangement: the document")
    }

    // Hi-Fi's shape: root across 0..400 x 0..100 holding [0], a row across with no pad
    // holding [0,0] (down, 0..300) and a leaf 300..400; [0,0] holds two across rows that tile
    // it, [0,0,0] 0..50 high and [0,0,1] 50..100, each with two leaves
    function tiled() {
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        return [
            { path: [], dir: "across", rect: r(0, 0, 400, 100), pad: {}, kids: [ r(0, 0, 400, 100) ] },
            { path: [0], dir: "across", rect: r(0, 0, 400, 100), pad: {}, kids: [ r(0, 0, 300, 100), r(300, 40, 100, 20) ] },
            { path: [0, 0], dir: "down", rect: r(0, 0, 300, 100), pad: {}, kids: [ r(0, 0, 300, 50), r(0, 50, 300, 50) ] },
            { path: [0, 0, 0], dir: "across", rect: r(0, 0, 300, 50), pad: {}, kids: [ r(0, 10, 100, 30), r(100, 10, 100, 30) ] },
            { path: [0, 0, 1], dir: "across", rect: r(0, 50, 300, 50), pad: {}, kids: [ r(0, 60, 100, 30), r(100, 60, 100, 30) ] } ]
    }
    function at(t) { return t ? JSON.stringify(t.path) + "/" + t.i : "none" }

    // Within the zone of a box's edge along its container's direction, the
    // drop goes into that container, beside the box
    function test_an_edge_zone_drops_beside_the_box() {
        const s = scene()
        compare(at(S.dropTarget(s.boxes, 52, 30, null, 8)), "[]/1", "left edge of [1]: before it in the root")
        compare(at(S.dropTarget(s.boxes, 248, 30, null, 8)), "[]/2", "right edge: after it")
        compare(at(S.dropTarget(s.boxes, 112, 30, null, 8)), "[1]/1", "left edge of [1,1]: before it in [1]")
        compare(at(S.dropTarget(s.boxes, 238, 30, null, 8)), "[1]/2")
        compare(at(S.dropTarget(s.boxes, 150, 12, null, 8)), "[1,1]/0", "over a down stack in a row: its start")
        compare(at(S.dropTarget(s.boxes, 105, 12, null, 8)), "[1]/1", "over the gap between them: the gap")
        compare(at(S.dropTarget(s.boxes, 52, 30)), "[1]/0", "no zone: the innermost box")
        compare(at(S.dropTarget(s.boxes, 52, 30, [0], 8)), "[]/0", "counted without the item in flight")
        const t = S.dropTarget(s.boxes, 52, 30, null, 8)
        compare(t.line, { x: 44, y: 0, width: 2, height: 60 }, "the line at the root's gap")
        compare(t.rect, s.boxes[0].rect, "the box it lands in")
        compare(S.dropTarget(s.boxes, 150, 22, null, 8).rect, s.boxes[2].rect)
    }

    function test_shared_edges_step_out_one_level_per_band() {
        const b = tiled()
        compare(at(S.dropTarget(b, 1, 75, null, 8)), "[]/0", "nearest the edge: the outermost")
        compare(at(S.dropTarget(b, 5, 75, null, 8)), "[0]/0", "the next band in: one level in")
        compare(at(S.dropTarget(b, 9, 75, null, 8)), "[0,0,1]/0", "past the zone: the box's own")
        compare(at(S.dropTarget(b, 298, 75, null, 8)), "[0]/1", "after the column, beside the leaf")
        compare(at(S.dropTarget(b, 150, 52, null, 8)), "[0,0]/1", "between two rows that tile their box")
        compare(at(S.dropTarget(b, 150, 48, null, 8)), "[0,0]/1")
        compare(at(S.dropTarget(b, 150, 5, null, 8)), "[0,0]/0", "above the first row")
        compare(at(S.dropTarget(b, 150, 95, null, 8)), "[0,0]/2", "below the last")
        // the across bar's own edge, outermost: a new row of the bar
        verify(S.dropTarget(b, 150, 2, null, 8).row, "nearest the bar's top")
        verify(S.dropTarget(b, 150, 98, null, 8).row, "nearest the bar's bottom")
        const l = S.dropTarget(b, 150, 52, null, 8).line
        compare(l, { x: 0, y: 49, width: 300, height: 2 })
        compare(S.dropTarget(b, 150, 52, null, 8).rect, b[2].rect)
    }

    function test_a_small_box_keeps_its_middle() {
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        const b = [ { path: [], dir: "down", rect: r(0, 0, 100, 40), pad: {}, kids: [ r(0, 0, 100, 10), r(0, 10, 100, 30) ] },
                    { path: [0], dir: "across", rect: r(0, 0, 100, 10), pad: {}, kids: [ r(0, 0, 40, 10), r(40, 0, 40, 10) ] } ]
        compare(at(S.dropTarget(b, 50, 1, null, 8)), "[]/0", "a quarter of 10 from the top")
        compare(at(S.dropTarget(b, 50, 5, null, 8)), "[0]/1", "the middle half is its own")
        compare(at(S.dropTarget(b, 50, 8, null, 8)) + " " + S.dropTarget(b, 50, 8, null, 8).wrap, "[0]/1 1", "the inner band: below the element")
        compare(at(S.dropTarget(b, 50, 9, null, 8)), "[]/1")
    }

    // An element's edges across its box, and the room past them, wrap it in a stack running the other way
    function test_an_elements_cross_edges_wrap_it() {
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        // Hi-Fi: everything in an edges row; the volume 300..400 x 40..60 beside the display column
        const b = tiled()
        b[0].edges = [ true ]
        const w = (x, y, from) => { const t = S.dropTarget(b, x, y, from || null, 8); return at(t) + (t.wrap !== undefined ? " wrap " + t.wrap : "") }
        compare(w(350, 41), "[0]/1 wrap 0", "the volume's top band")
        compare(w(350, 20), "[0]/1 wrap 0", "the room above it")
        compare(w(350, 1), "[0]/1 wrap 0", "up to the row's edge")
        compare(w(350, 58), "[0]/1 wrap 1", "its bottom band")
        compare(w(350, 95), "[0]/1 wrap 1", "the room below it")
        compare(w(380, 50), "[0]/2", "its middle: beside it")
        compare(w(350, 20, [0, 0, 1, 0]), "[0]/1 wrap 0", "an item from elsewhere")
        compare(S.dropTarget(b, 350, 20, null, 8).line, r(300, 40, 100, 2), "a line on its top edge")
        compare(S.dropTarget(b, 350, 95, null, 8).line, r(300, 58, 100, 2))
        compare(w(350, 20, [0, 1]), "[0]/1", "never itself")
        // the room past a stack running the other way: its own start or end
        const wrapped = copy(b)
        wrapped[1].kids[1] = r(300, 26, 100, 48)
        wrapped.push({ path: [0, 1], dir: "down", rect: r(300, 26, 100, 48), pad: {}, kids: [ r(300, 26, 100, 28), r(300, 54, 100, 20) ] })
        compare(at(S.dropTarget(wrapped, 350, 90, null, 8)), "[0,1]/2", "below the stack: its end")
        compare(at(S.dropTarget(wrapped, 350, 10, null, 8)), "[0,1]/0", "above it: its start")
        // a down column: left and right
        const col = [ { path: [], dir: "down", rect: r(0, 0, 100, 60), pad: {}, kids: [ r(30, 0, 40, 30), r(0, 30, 100, 30) ] } ]
        const c = (x, y) => { const t = S.dropTarget(col, x, y, null, 8); return at(t) + (t.wrap !== undefined ? " wrap " + t.wrap : "") }
        compare(c(10, 15), "[]/0 wrap 0", "left of it")
        compare(c(68, 15), "[]/0 wrap 1", "its right band")
        compare(S.dropTarget(col, 10, 15, null, 8).line, r(30, 0, 2, 30))
        compare(c(50, 22), "[]/1", "its middle: below it")
        compare(c(50, 15).indexOf("wrap"), -1)
    }

    // The drop: the element in a new stack with the item before or after it, one edit; leaving it unwraps it exactly
    function test_a_wrap_drop_and_back() {
        const hifi = { id: "d", height: 100, items: [ { type: "panel", dir: "across", reach: "bottom", items: [
            { type: "panel", dir: "down", items: [ { type: "panel", dir: "across", items: [
                { type: "play" }, { type: "button", id: "eq", hideUnder: 410 }, { type: "button", id: "vis", gapBefore: 6 } ] } ] },
            { type: "volume", width: 124 } ] } ] }
        const d = copy(hifi)
        compare(S.dropItem(d, [0, 0, 0, 1], { path: [0], i: 1, wrap: 0 }, S.lift(d.items[0].items[0].items[0].items[1])), [0, 1, 0])
        compare(JSON.stringify(d.items[0].items[1]), JSON.stringify({ type: "panel", dir: "down",
            items: [ { type: "button", id: "eq", hideUnder: 410 }, { type: "volume", width: 124 } ] }))
        compare(types(d.items[0].items[0].items[0].items), ["play", "button"])
        // EQ dragged back: its stack keeps the volume alone and goes
        d.items[0].items[1]._left = true
        S.moveItem(d, [0, 1, 0], { path: [0, 0, 0], i: 1 }, S.lift(d.items[0].items[1].items[0]))
        compare(S.dropEmptyRows(d, [0, 1, 0]), [0, 1], "the path follows")
        compare(JSON.stringify(d), JSON.stringify(hifi))
        // below, from the shelf; a place key goes to the stack and comes back
        const e = copy(hifi)
        compare(S.dropItem(e, null, { path: [0, 0, 0], i: 2, wrap: 1 }, { type: "button", id: "queue" }), [0, 0, 0, 2, 1])
        const st = e.items[0].items[0].items[0].items[2]
        compare(st.dir, "down"); compare(st.gapBefore, 6); compare(st.items[0].gapBefore, undefined)
        st._left = true
        S.moveItem(e, [0, 0, 0, 2, 1], null, st.items[1])
        S.dropEmptyRows(e)
        compare(JSON.stringify(e), JSON.stringify(hifi))
        // a stack with keys of its own stays
        const own = { dir: "across", items: [ { type: "panel", dir: "down", gap: 4, _left: true, items: [ { type: "play" } ] } ] }
        S.dropEmptyRows(own)
        compare(own.items[0].type, "panel")
        // a row of a down bar stays a row
        const rows = { dir: "down", items: [ { type: "panel", dir: "across", _left: true, items: [ { type: "play" } ] },
                                             { type: "panel", dir: "across", items: [ { type: "next" } ] } ] }
        S.dropEmptyRows(rows)
        compare(rows.items[0].type, "panel")
    }

    // An edges child over a box's whole inner rect: an item laid in that box's
    // flow would sit under it, so the box takes no drop
    function test_a_box_under_an_edges_child_takes_no_drop() {
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        const b = [ { path: [], dir: "across", rect: r(0, 0, 400, 100), pad: { left: 1, right: 1, bottom: 1 },
                      kids: [ r(0, 0, 400, 100) ], edges: [ true ] },
                    { path: [0], dir: "across", rect: r(0, 0, 400, 100), pad: { left: 13 }, kids: [ r(13, 0, 387, 100) ] },
                    { path: [0, 0], dir: "down", rect: r(13, 0, 387, 100), pad: {}, kids: [ r(13, 0, 387, 50), r(13, 50, 387, 50) ] } ]
        verify(S.shut(b[0]))
        verify(!S.shut(b[1]))
        verify(!S.shut(b[0], [0]), "the edges child in flight shuts nothing")
        compare(S.dropTarget(b, 500, 500, null, 8), null, "outside every box: none")
        compare(at(S.dropTarget(b, 1, 50, null, 8)), "[0]/0", "the zone steps past the shut root")
        compare(at(S.dropTarget(b, 398, 50, null, 8)), "[0]/1")
        compare(at(S.dropTarget(b, 500, 500, [0], 8)), "[]/0", "the edges child itself moves in the root")
        compare(S.dropPlaces(b).map(p => JSON.stringify(p.path) + "/" + p.i), ["[0]/0", "[0]/1", "[0,0]/0", "[0,0]/1", "[0,0]/2"])
        compare(S.dropPlaces(b, [0, 0]).map(p => JSON.stringify(p.path) + "/" + p.i), ["[0]/0"], "none in the item in flight, and no gap for it")
        // a band at the bottom leaves the flow above it open
        const low = [ { path: [], dir: "down", rect: r(0, 0, 400, 100), pad: {}, kids: [ r(0, 0, 400, 30), r(0, 60, 400, 40) ], edges: [ false, true ] } ]
        verify(!S.shut(low[0]))
    }

    // Arrow keys: one place along the item's container; past either end, out
    // into the container's own container beside it
    function test_a_step_moves_one_place_and_out_past_the_ends() {
        const no = () => false
        const tr = (root) => JSON.stringify(root.items.map(c => c.type === "panel" ? c.items.map(x => x.type) : c.type))
        let root = simple()
        compare(S.stepItem(root, [0], 1, no), [1]); compare(tr(root), '["next","play",["thumb","title"]]')
        root = simple()
        compare(S.stepItem(root, [1], -1, no), [0]); compare(tr(root), '["next","play",["thumb","title"]]')
        root = simple()
        compare(S.stepItem(root, [2, 1], -1, no), [2, 0]); compare(tr(root), '["play","next",["title","thumb"]]')
        root = simple()
        compare(S.stepItem(root, [2, 0], -1, no), [2], "out before its stack")
        compare(tr(root), '["play","next","thumb",["title"]]')
        root = simple()
        compare(S.stepItem(root, [2, 1], 1, no), [3], "out after its stack")
        compare(tr(root), '["play","next",["thumb"],"title"]')
        root = simple()
        compare(S.stepItem(root, [0], -1, no), null, "the root has no outside")
        compare(S.stepItem(root, [2], 1, no), null)
        compare(S.stepItem(root, [], 1, no), null)
        compare(tr(root), tr(simple()), "nothing moved")
        root = simple()
        compare(S.stepItem(root, [2, 0], -1, p => p.length === 0), null, "a shut container takes nothing")
        compare(tr(root), tr(simple()))
    }

    function test_a_step_keeps_the_drop_rules() {
        // the centre stays within its container and goes with a step out of it
        const doc = () => ({ items: [ { type: "next" }, { type: "panel", dir: "across", items: [ { type: "prev" }, { type: "play", centre: true } ] } ] })
        let root = doc()
        compare(S.stepItem(root, [1, 1], -1, () => false), [1, 0])
        verify(root.items[1].items[0].centre === true, "within its container: kept")
        root = doc()
        compare(S.stepItem(root, [1, 1], 1, () => false), [2])
        verify(root.items[2].centre === undefined, "out of it: dropped")
        compare(root.items[1].items[0].centre, true, "its neighbour takes it")
        // a fill item stepping out of a down stack into an across one fills that one
        const f = { dir: "across", items: [ { type: "panel", dir: "across", items: [ { type: "panel", dir: "down", items: [ { type: "title", width: "fill" } ] } ] } ] }
        verify(f.items[0].width === undefined)
        compare(S.stepItem(f, [0, 0, 0], 1, () => false), [0, 1])
        compare(f.items[0].items[1].width, "fill")
        compare(f.items[0].width, "fill", "its new container fills round it")
    }

    // Shift+A: the item in a stack of its own at its place, running across its
    // container, with the item's place keys and its fill
    function test_a_wrap_puts_the_item_in_a_stack_of_its_own() {
        const root = { dir: "down", items: [ { type: "panel", dir: "across", items: [
                         { type: "thumb" }, { type: "title", width: "fill", gapBefore: 8, centre: true }, { type: "button", id: "eq" } ] } ] }
        compare(S.wrapItem(root, [0, 1]), [0, 1])
        const s = root.items[0].items[1]
        compare(s.type, "panel")
        compare(s.dir, "down", "across its row")
        compare(s.width, "fill", "a fill along the row stays one")
        compare(s.gapBefore, 8); compare(s.centre, true)
        compare(s.items, [ { type: "title", width: "fill" } ])
        compare(types(root.items[0].items), ["thumb", "panel", "button"])
        // a stack wraps too, and a column's child wraps into a row
        compare(S.wrapItem(root, [0]), [0])
        compare(root.items[0].dir, "across")
        compare(root.items[0].items[0].dir, "across")
        compare(S.wrapItem(root, [5]), null)
        compare(S.wrapItem(root, [0, 0, 7]), null)
    }

    // the bar wrapped: its items a row in a column, as Strip turns into one row of Rows
    function test_a_wrap_of_the_bar_makes_its_items_a_row() {
        const strip = { dir: "across", gap: 6, height: 56, padLeft: 12, padRight: 12,
                        items: [ { type: "thumb" }, { type: "title", width: "fill" }, { type: "play", centre: true } ] }
        compare(S.wrapItem(strip, []), [0])
        compare(strip.dir, "down")
        compare(strip.justify, "centre", "the row stays in the bar's middle")
        compare(strip.gap, undefined)
        compare(strip.padLeft, 12, "the bar keeps its own padding")
        compare(strip.items.length, 1)
        const row = strip.items[0]
        compare(row.type, "panel"); compare(row.dir, "across"); compare(row.gap, 6)
        compare(types(row.items), ["thumb", "title", "play"])
        verify(row.items[2].centre)
        // a column bar: its rows a column in a row, across the whole bar; an edge row stays the bar's own
        const rows = { dir: "down", gap: 4, justify: "centre", items: [ { type: "panel", dir: "across", items: [] },
                       { type: "panel", dir: "down", reach: "bottom", items: [] } ] }
        compare(S.wrapItem(rows, []), [0])
        compare(rows.dir, "across")
        compare(rows.justify, undefined)
        compare(rows.items[0].dir, "down"); compare(rows.items[0].justify, "centre"); compare(rows.items[0].width, "fill")
        compare(rows.items[0].items.length, 1)
        compare(rows.items[1].reach, "bottom")
    }

    // Alt+Shift+A: the stack's children in its place, its gaps on the ends
    function test_an_unwrap_puts_the_children_in_the_stacks_place() {
        const root = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" },
                         { type: "panel", dir: "down", gapBefore: 8, items: [ { type: "title" }, { type: "artist", gapBefore: 2 } ] },
                         { type: "play" } ] } ] }
        compare(S.unwrapItem(root, [0, 1]), [0, 1], "the first child's path")
        compare(types(root.items[0].items), ["thumb", "title", "artist", "play"])
        compare(root.items[0].items[1].gapBefore, 8, "the first takes the stack's gap")
        compare(root.items[0].items[2].gapBefore, 2, "its own kept")
        compare(root.items[0].dir, "across")
        compare(S.unwrapItem(root, [0, 0]), null, "a leaf is no stack")
        compare(S.unwrapItem(root, []), null, "the bar is not unwrapped")
        // an empty stack goes
        const e = { items: [ { type: "play" }, { type: "panel", dir: "down", items: [] } ] }
        compare(S.unwrapItem(e, [1]), null)
        compare(types(e.items), ["play"])
        // a fill child widens the container it lands in
        const f = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "play" },
                      { type: "panel", dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "scrub", width: "fill" } ] } ] } ] } ] }
        S.unwrapItem(f, [0, 1])
        compare(f.items[0].items[1].width, "fill")
    }

    // an unwrap of a container's only child undoes a wrap of the bar
    function test_an_unwrap_of_the_only_child_undoes_a_wrap_of_the_bar() {
        const strip = { dir: "across", gap: 6, height: 56, padLeft: 12,
                        items: [ { type: "thumb" }, { type: "title", width: "fill" }, { type: "play", centre: true } ] }
        const before = copy(strip)
        S.wrapItem(strip, [])
        compare(S.unwrapItem(strip, [0]), [0])
        compare(JSON.stringify(strip), JSON.stringify(before))
        const rows = { dir: "down", gap: 4, justify: "centre", items: [ { type: "panel", dir: "across", items: [ { type: "play" } ] },
                                                                        { type: "panel", dir: "across", items: [ { type: "next" } ] } ] }
        const r0 = copy(rows)
        S.wrapItem(rows, [])
        S.unwrapItem(rows, [0])
        delete rows.items[0].width; delete rows.items[1].width
        compare(JSON.stringify(rows), JSON.stringify(r0))
    }

    // An across bar is a column holding its row: its top and bottom edges, and past them, make a new row
    function test_an_across_bars_edges_make_a_new_row() {
        const boxes = [ { path: [], dir: "across", rect: { x: 0, y: 0, width: 300, height: 58 }, pad: { left: 12, right: 12 },
                          kids: [ { x: 12, y: 15, width: 28, height: 28 }, { x: 48, y: 15, width: 28, height: 28 } ] } ]
        const t = (y) => { const r = S.dropTarget(boxes, 50, y, null, 8); return r.row ? "row " + r.i : "in " + r.i }
        compare(t(2), "row 0"); compare(t(-20), "row 0", "above the bar")
        compare(t(55), "row 1"); compare(t(80), "row 1", "below the bar")
        compare(t(29), "in 1", "the row's middle is the row")
        compare(S.dropTarget(boxes, 50, 2, null, 0).row, undefined, "no zone, no row")
        const top = S.dropTarget(boxes, 50, 2, null, 8)
        compare([top.line.x, top.line.width, top.line.height], [12, 276, 2], "a line across the row")
        const down = copy(boxes); down[0].dir = "down"
        compare(S.dropTarget(down, 50, 2, null, 8).row, undefined, "a down bar's rows are its own children")
    }

    // A drop above or below an across bar's row: the bar a column, the item in a row of its own, one edit
    function test_a_drop_beside_the_row_makes_the_bar_a_column() {
        const strip = { dir: "across", gap: 6, height: 56, padLeft: 12,
                        items: [ { type: "thumb" }, { type: "title", width: "fill" }, { type: "play", centre: true } ] }
        const a = copy(strip)
        compare(S.dropItem(a, null, { path: [], i: 1, row: true }, { type: "button", id: "eq" }), [1, 0])
        compare(a.dir, "down"); compare(a.justify, "centre"); compare(a.padLeft, 12)
        compare(types(a.items[0].items), ["thumb", "title", "play"]); compare(a.items[0].gap, 6)
        compare(a.items[1].dir, "across"); compare(a.items[1].items[0].id, "eq")
        // from the bar itself, above it
        const b = copy(strip)
        compare(S.dropItem(b, [0], { path: [], i: 0, row: true }, S.lift(b.items[0])), [0, 0])
        compare(types(b.items[0].items), ["thumb"]); compare(types(b.items[1].items), ["title", "play"])
        // a Stack is a row as it is
        const c = copy(strip)
        compare(S.dropItem(c, null, { path: [], i: 1, row: true }, { type: "panel", dir: "across", items: [] }), [1])
        compare(c.items[1].items.length, 0)
    }

    // A new row just after the row holding a path (the Layers menu's Add row)
    function test_a_row_after_a_given_row() {
        const strip = { dir: "across", items: [ { type: "thumb" }, { type: "play" } ] }
        compare(S.rowAfter(strip, [1]), 1)
        const a = copy(strip)
        compare(S.dropItem(a, null, { path: [], i: 1, row: true, rowAt: S.rowAfter(a, [1]) }, { type: "panel", dir: "across", items: [] }), [1])
        compare(a.dir, "down"); compare(types(a.items[0].items), ["thumb", "play"]); compare(a.items[1].items.length, 0)
        const rows = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" } ] },
                                             { type: "panel", dir: "across", items: [ { type: "play" } ] },
                                             { type: "panel", dir: "across", reach: "bottom", items: [] } ] }
        compare(S.rowAfter(rows, [0, 0]), 1); compare(S.rowAfter(rows, [1]), 2); compare(S.rowAfter(rows, []), 3)
        const b = copy(rows)
        compare(S.dropItem(b, null, { path: [], i: 1, row: true, rowAt: 1 }, { type: "panel", dir: "across", items: [] }), [1])
        compare(types(b.items[2].items), ["play"])
        // the bar's edges children stay last
        const c = copy(rows)
        compare(S.dropItem(c, null, { path: [], i: 1, row: true, rowAt: 3 }, { type: "panel", dir: "across", items: [] }), [2])
        compare(c.items[3].reach, "bottom")
    }

    // Into a down bar, an item from a row lands in a row of its own; the bar's own items and stacks move as they are
    function test_an_item_dropped_in_a_down_bar_gets_a_row() {
        const rows = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" }, { type: "title" } ] },
                                             { type: "panel", dir: "across", items: [ { type: "play" }, { type: "button", id: "eq" } ] } ] }
        const a = copy(rows)
        compare(S.dropItem(a, [1, 1], { path: [], i: 2 }, S.lift(a.items[1].items[1])), [2, 0])
        compare(a.items[2].type, "panel"); compare(a.items[2].dir, "across"); compare(a.items[2].items[0].id, "eq")
        const b = copy(rows)
        compare(S.dropItem(b, null, { path: [], i: 0 }, { type: "volume" }), [0, 0], "from the shelf")
        const c = { dir: "down", items: [ { type: "scrub" }, { type: "panel", dir: "across", items: [] } ] }
        compare(S.dropItem(c, [0], { path: [], i: 1 }, S.lift(c.items[0])), [1], "the bar's own leaf moves as it is")
        compare(c.items[1].type, "scrub")
        const d = copy(rows)
        compare(S.dropItem(d, null, { path: [], i: 1 }, { type: "spacer", height: 8 }), [1], "a spacer is room down the bar")
    }

    // A row an item left empty goes; a column back to one row of an across bar is that bar again
    function test_an_emptied_row_goes() {
        const strip = { dir: "across", gap: 6, height: 56, items: [ { type: "thumb" }, { type: "play" } ] }
        const d = copy(strip)
        S.dropItem(d, null, { path: [], i: 1, row: true }, { type: "button", id: "eq" })
        // EQ dragged back into the row: its row is left empty
        d.items[1]._left = true
        compare(S.moveItem(d, [1, 0], { path: [0], i: 2 }, S.lift(d.items[1].items[0])), [0, 2])
        compare(S.dropEmptyRows(d, [0, 2]), [2], "the path follows")
        compare(JSON.stringify(d), JSON.stringify({ dir: "across", gap: 6, height: 56,
            items: [ { type: "thumb" }, { type: "play" }, { type: "button", id: "eq" } ] }))
        // Rows: the emptied row goes, the other two stay rows
        const rows = { dir: "down", gap: 4, items: [ { type: "panel", dir: "across", items: [ { type: "thumb" } ] },
                       { type: "panel", dir: "across", _left: true, items: [] },
                       { type: "panel", dir: "across", items: [ { type: "play" } ] } ] }
        compare(S.dropEmptyRows(rows, [2, 0]), [1, 0])
        compare(rows.items.length, 2); compare(rows.dir, "down")
        // kept: a row with a look, one nothing left, a stack inside a row
        const kept = { dir: "down", items: [ { type: "panel", dir: "across", look: "card", _left: true, items: [] },
                       { type: "panel", dir: "across", items: [] },
                       { type: "panel", dir: "across", items: [ { type: "panel", dir: "down", _left: true, items: [] } ] } ] }
        S.dropEmptyRows(kept)
        compare(kept.items.length, 3)
        compare(kept.items[2].items.length, 1)
        compare(JSON.stringify(kept).indexOf("_left"), -1, "the marks go")
        // a column the user made of one row stays a column
        const own = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "play" } ] },
                      { type: "panel", dir: "across", _left: true, items: [] } ] }
        S.dropEmptyRows(own)
        compare(own.dir, "down"); compare(own.items.length, 1)
    }

    // Hi-Fi: the bar's flow empty, one edges row. A drop past the bar's edge puts the item in a row
    // inside a down stack that takes the edges row's place keys; back, the edges row is itself again
    function hifi() {
        return { dir: "across", height: 100,
                 items: [ { type: "panel", dir: "across", reach: "bottom", height: 100, padLeft: 13, gap: 12,
                            items: [ { type: "panel", dir: "down", width: "fill", items: [ { type: "button", id: "eq" } ] },
                                     { type: "volume", width: 124 } ] } ] }
    }
    function test_past_the_bar_a_row_goes_in_the_edges_stack() {
        compare(S.rowHost(hifi()), 0)
        compare(S.rowHost({ dir: "across", items: [ { type: "play" }, { type: "panel", reach: "bottom", items: [] } ] }), -1, "a bar with a flow")
        compare(S.rowHost({ items: [ { type: "panel", reach: "bottom", height: "fill", items: [] } ] }), null, "a fill edges child")
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        const boxes = [ { path: [], dir: "across", rect: r(0, 500, 400, 100), pad: {}, kids: [ r(0, 500, 400, 100) ], edges: [ true ], host: 0 },
                        { path: [0], dir: "across", rect: r(0, 500, 400, 100), pad: { left: 13 }, kids: [ r(13, 500, 263, 100), r(276, 540, 124, 20) ] } ]
        const t = (y, from) => { const x = S.dropTarget(boxes, 200, y, from || null, 8); return x ? (x.row ? "row " + x.i : at(x)) : "none" }
        compare(t(100), "row 0", "well above the bar")
        compare(t(700), "row 1", "below it, past the window")
        compare(t(550, null), "[0]/1", "on the bar: its own")
        compare(t(100, [0]), "[]/0", "the edges row itself in flight: no row")
        const top = S.dropTarget(boxes, 200, 100, null, 8)
        compare(top.line, r(13, 500, 387, 2), "the line along the bar's top")
        const bot = S.dropTarget(boxes, 200, 700, null, 8)
        compare(bot.line, r(13, 598, 387, 2))
        compare(S.dropTarget(boxes, 200, 100, null, 0), null, "no zone, no row")

        const a = hifi()
        compare(S.dropItem(a, [0, 0, 0], { path: [], i: 0, row: true }, S.lift(a.items[0].items[0].items[0])), [0, 0, 0])
        compare(a.items.length, 1)
        const w = a.items[0]
        compare([w.type, w.dir, w.reach, w.height], ["panel", "down", "bottom", undefined])
        compare(w.items[0].dir, "across"); compare(w.items[0].items[0].id, "eq")
        compare(JSON.stringify(w.items[1]), JSON.stringify(hifi().items[0]).replace('{"type":"button","id":"eq"}', ""), "the edges row as it was")
        // another past the bottom: a row at the end of the same stack
        compare(S.dropItem(a, [0, 1, 1], { path: [], i: 1, row: true }, S.lift(a.items[0].items[1].items[1])), [0, 2, 0])
        compare(a.items[0].items.length, 3); compare(a.items[0].items[2].items[0].type, "volume")
        // back: each row left empty goes, and the edges row is itself again
        a.items[0].items[2]._left = true
        S.moveItem(a, [0, 2, 0], { path: [0, 1], i: 1 }, S.lift(a.items[0].items[2].items[0]))
        S.dropEmptyRows(a)
        compare(a.items[0].items.length, 2)
        a.items[0].items[0]._left = true
        compare(S.moveItem(a, [0, 0, 0], { path: [0, 1, 0], i: 0 }, S.lift(a.items[0].items[0].items[0])), [0, 1, 0, 0])
        compare(S.dropEmptyRows(a, [0, 1, 0, 0]), [0, 0, 0], "the path follows")
        compare(JSON.stringify(a), JSON.stringify(hifi()))
        // an item from the shelf into the stack between its rows gets a row; a Stack past the bar is a row as it is
        const b = hifi()
        S.dropItem(b, null, { path: [], i: 1, row: true }, { type: "panel", dir: "across", items: [] })
        compare(b.items[0].items[1].items.length, 0)
        compare(S.dropItem(b, null, { path: [0], i: 1 }, { type: "play" }), [0, 1, 0])
        compare(b.items[0].items[1].dir, "across")
    }
    // past a column bar's top or bottom edge, a row at its top or bottom
    function test_past_a_column_bar_a_row_at_its_end() {
        const r = (x, y, w, h) => ({ x: x, y: y, width: w, height: h })
        const boxes = [ { path: [], dir: "down", rect: r(0, 500, 300, 80), pad: { left: 12, right: 12 }, kids: [ r(12, 510, 276, 28), r(12, 542, 276, 28) ], edges: [ false, false ], host: -1 } ]
        const t = S.dropTarget(boxes, 50, 300, null, 8)
        verify(t.row); compare(t.i, 0)
        compare(S.dropTarget(boxes, 50, 900, null, 8).i, 1)
        const rows = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" } ] },
                                             { type: "panel", dir: "across", items: [ { type: "play" } ] },
                                             { type: "panel", reach: "bottom", height: "fill", items: [] } ] }
        compare(S.dropItem(rows, null, { path: [], i: 1, row: true }, { type: "button", id: "eq" }), [2, 0], "before the edges child")
        compare(S.dropItem(rows, null, { path: [], i: 0, row: true }, { type: "button", id: "queue" }), [0, 0])
        compare(rows.items.map(c => c.items.length ? (c.items[0].id || c.items[0].type) : "edges"), ["queue", "thumb", "play", "eq", "edges"])
    }

    // a Stack from the shelf runs across what it lands in; a stack with items keeps its own
    function test_a_new_stack_runs_across_its_container() {
        const fresh = { type: "panel", dir: "across", items: [] }
        compare(S.shelfStack(fresh, { dir: "down" }).dir, "across")
        compare(S.shelfStack(fresh, { dir: "across" }).dir, "down")
        compare(S.shelfStack(fresh, {}).dir, "down", "a container's dir is across unless it says down")
        compare(fresh.dir, "across", "the shelf's own is left alone")
        const full = { type: "panel", dir: "across", items: [ { type: "play" } ] }
        verify(S.shelfStack(full, { dir: "across" }) === full)
        const leaf = { type: "play" }
        verify(S.shelfStack(leaf, { dir: "across" }) === leaf)
        const root = { dir: "across", items: [ { type: "play" } ] }
        S.moveItem(root, null, { path: [], i: 1 }, S.shelfStack(fresh, S.boxAt(root, [])))
        compare(root.items[1].dir, "down")
    }

    // a stack held over itself or anything inside it goes nowhere: it stays where it was
    function test_a_stack_over_itself_stays_home() {
        const s = scene()
        for (const pt of [ [150, 22], [105, 30], [55, 30], [245, 48] ]) {
            const t = S.dropTarget(s.boxes, pt[0], pt[1], [1], 8)
            verify(t.home, "over " + pt)
            compare(at(t), "[]/1"); compare(t.line, null)
        }
        const inner = S.dropTarget(s.boxes, 150, 22, [1, 1], 8)
        verify(inner.home); compare(at(inner), "[1]/1")
        verify(!S.dropTarget(s.boxes, 255, 30, [1], 8).home, "outside it: a drop as ever")
        verify(!S.dropTarget(s.boxes, 20, 30, [0], 8).home, "an element over its own place drops as ever")
        // the drop where it began changes nothing
        const before = copy(s.root), t = S.dropTarget(s.boxes, 150, 22, [1], 8)
        S.moveItem(s.root, [1], { path: t.path, i: t.i }, S.lift(s.root.items[1]))
        compare(JSON.stringify(s.root), JSON.stringify(before))
    }
}
