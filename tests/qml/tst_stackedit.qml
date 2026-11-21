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
        compare(at(S.dropTarget(s.boxes, 150, 12, null, 8)), "[1]/1", "top edge of an across child of an across box: no gap there")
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
        compare(at(S.dropTarget(b, 150, 2, null, 8)), "[0,0]/0", "above the first row")
        compare(at(S.dropTarget(b, 150, 98, null, 8)), "[0,0]/2", "below the last")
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
        compare(at(S.dropTarget(b, 50, 8, null, 8)), "[]/1")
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
}
