import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance"
import "../../src/qml/components/appearance/layertree.js" as L
import "../../src/qml/components/barkeys.js" as K
import "../../src/qml/components/stackedit.js" as S

// The Layers tree: rows from layout documents, and the panel that lists them,
// over a stand-in arranger (the real one needs ThemeBackend).
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_layertree.qml
Item {
    id: root
    width: 300; height: 400

    readonly property var rootsR: [{ id: "barMain", label: "Player bar", doc: { dir: "down", items: [
        { type: "panel", dir: "across", items: [ { type: "play" } ] }, { type: "volume", hidden: true } ] } }]

    TestCase {
        name: "LayerTree"

        function test_rows_list_roots_then_stacks_and_items() {
            const r = L.rows(rootsR, { "barMain:[0]": true }, c => c.type)
            compare(r.map(x => x.label), ["Player bar", "Row", "play", "volume"])
            compare(r.map(x => x.depth), [0, 1, 2, 1])
        }
        function test_a_stack_reads_row_or_column_unless_named() {
            compare(L.stackName({ type: "panel", dir: "down" }), "Column"); compare(L.stackName({ type: "panel" }), "Row")
            compare(L.stackName({ type: "panel", name: "Transport" }), "Transport"); compare(L.stackName({ type: "panel", name: "" }), "Row")
        }
        function test_closed_stacks_hide_children() { compare(L.rows(rootsR, {}, c => c.type).length, 3) }
        function test_hidden_greys_what_is_under_it() { verify(L.rows(rootsR, {}, c => c.type)[2].hidden) }
        function test_reveal_opens_every_ancestor() { compare(L.reveal({}, "barMain", [0, 0])["barMain:[0]"], true) }

        function test_row_fields() {
            const r = L.rows(rootsR, { "barMain:[0]": true }, c => c.type)
            compare(r[0].key, "barMain:[]"); compare(r[1].key, L.rowKey("barMain", [0]))
            compare(r.map(x => x.box), [true, true, false, false])
            compare(r.map(x => x.kids), [2, 1, 0, 0])
            compare(r.map(x => x.open), [true, true, false, false])
            compare(r.map(x => x.hidden), [false, false, false, true])
            compare(JSON.stringify(r[2].path), "[0,0]"); compare(r[2].root, "barMain")
        }
        // a button's glyphs: its children while it is open; a key's states, the library's two
        function test_glyphsOf_names_what_an_item_draws() {
            const names = ["play", "pause", "next", "plus", "check", "eq"]
            compare(L.glyphsOf({ type: "play" }, names), ["play", "pause"])
            compare(L.glyphsOf({ type: "playdisc" }, names), ["play", "pause"])
            compare(L.glyphsOf({ type: "next" }, names), ["next"])
            compare(L.glyphsOf({ type: "button", id: "library" }, names), ["plus", "check"])
            compare(L.glyphsOf({ type: "button", id: "eq#2" }, names), ["eq"])
            compare(L.glyphsOf({ type: "button", id: "plugin:x.y" }, names), [])
            compare(L.glyphsOf({ type: "volume" }, names), [])
            compare(L.glyphsOf({ type: "panel", items: [] }, names), [])
        }
        function test_an_open_button_lists_its_glyphs_under_it() {
            const g = c => L.glyphsOf(c, ["play", "pause"])
            const shut = L.rows(rootsR, { "barMain:[0]": true }, c => c.type, g)
            compare(shut[2].kids, 2); verify(!shut[2].open); compare(shut.length, 4)
            const r = L.rows(rootsR, { "barMain:[0]": true, "barMain:[0,0]": true }, c => c.type, g)
            compare(r.map(x => x.label), ["Player bar", "Row", "play", "Play glyph", "Pause glyph", "volume"])
            compare(r.map(x => x.depth), [0, 1, 2, 3, 3, 1])
            compare(r[3].key, L.glyphKey(L.rowKey("barMain", [0, 0]), "play")); compare(r[4].glyph, "pause")
            compare(JSON.stringify(r[3].path), "[0,0]"); verify(!r[3].box)
            compare(r[2].glyph, "")
        }
        function test_reveal_self_opens_the_row_itself() {
            compare(L.reveal({}, "barMain", [0, 0], true)["barMain:[0,0]"], true)
            compare(L.reveal({}, "barMain", [0, 0])["barMain:[0,0]"], undefined)
        }
        function test_nothing_drops_on_a_glyph() {
            compare(L.dropAt({ root: "barMain", path: [1] }, { root: "barMain", path: [0, 0], glyph: "play" }, "above", 0), null)
        }
        function test_a_closed_root_shows_only_itself() { compare(L.rows(rootsR, { "barMain:[]": false }, c => c.type).length, 1) }
        // a drag in the tree: where the pointer is in a row, and the place that gives
        readonly property var a: ({ root: "barMain", path: [0] })
        readonly property var b: ({ root: "barMain", path: [2] })
        function test_zone_fifths() { compare(L.zone(3, 20, true), "above"); compare(L.zone(10, 20, true), "inside"); compare(L.zone(17, 20, true), "below"); compare(L.zone(9, 20, false), "above"); compare(L.zone(11, 20, false), "below") }
        function test_dropAt_same_container_counts_without_the_item() { compare(JSON.stringify(L.dropAt(a, b, "below", 0)), JSON.stringify({ path: [], i: 2 })) }
        function test_dropAt_never_inside_itself() { compare(L.dropAt({ root: "barMain", path: [1] }, { root: "barMain", path: [1, 0] }, "above", 0), null) }
        function test_dropAt_root_takes_only_inside() { compare(L.dropAt(a, { root: "barMain", path: [] }, "above", 3), null); compare(L.dropAt(a, { root: "barMain", path: [] }, "inside", 3).i, 3) }
        function test_dropAt_across_roots_is_null() { compare(L.dropAt(a, { root: "barMini", path: [0] }, "above", 0), null) }
        function test_dropAt_from_the_shelf() { compare(JSON.stringify(L.dropAt({ root: "barMain", path: null }, b, "below", 0)), JSON.stringify({ path: [], i: 3 })) }
        function test_dropAt_inside_needs_a_stack() { compare(L.dropAt(a, { root: "barMain", path: [2], box: false }, "inside", 0), null) }
        function test_dropAt_above_in_another_container() {
            compare(JSON.stringify(L.dropAt(b, { root: "barMain", path: [0, 1] }, "above", 0)), JSON.stringify({ path: [0], i: 1 }))
            compare(JSON.stringify(L.dropAt(b, { root: "barMain", path: [0], box: true }, "inside", 4)), JSON.stringify({ path: [0], i: 4 }))
            // an earlier sibling's container: counted with the item still there
            compare(JSON.stringify(L.dropAt(a, { root: "barMain", path: [2, 0] }, "below", 0)), JSON.stringify({ path: [2], i: 1 }))
        }
        // the drop as the arranger makes it: the stacks taken before, read after
        function moveIn(doc, from, at) {
            const was = L.stackPaths(doc), it = S.lift(S.itemAt(doc, from))
            const left = from.length > 1 ? S.boxAt(doc, from.slice(0, -1)) : null
            if (left) left._left = true
            const put = S.dropEmptyRows(doc, S.dropItem(doc, from, at, it, false))
            return { put: put, moved: L.pathsMoved(was, doc) }
        }
        function test_open_marks_follow_a_move() {
            const doc = { dir: "down", items: [ { type: "panel", items: [ { type: "play" } ] }, { type: "volume" },
                                                 { type: "panel", items: [ { type: "thumb" }, { type: "panel", items: [ { type: "title" } ] } ] } ] }
            const r = moveIn(doc, [2], { path: [], i: 0 })
            compare(JSON.stringify(r.put), "[0]")
            const o = L.remapOpen({ "barMain:[]": false, "barMain:[0]": true, "barMain:[2]": true, "barMain:[2,1]": false, "barMini:[0]": true }, "barMain", [2], r.put, r.moved)
            compare(o["barMain:[]"], false); compare(o["barMain:[1]"], true); compare(o["barMain:[0]"], true); compare(o["barMain:[0,1]"], false)
            compare(o["barMini:[0]"], true)
        }
        // the row the item left goes: the rows after it move up, and its mark goes with it
        function test_open_marks_follow_a_row_the_move_removes() {
            const doc = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "thumb" } ] },
                                                 { type: "panel", dir: "across", items: [ { type: "play" }, { type: "panel", dir: "down", items: [ { type: "next" }, { type: "elapsed" } ] } ] },
                                                 { type: "panel", dir: "across", items: [ { type: "title" }, { type: "panel", items: [ { type: "a" }, { type: "b" } ] } ] } ] }
            const r = moveIn(doc, [0, 0], { path: [2], i: 0 })
            compare(doc.items.length, 2, "the emptied row is gone")
            compare(JSON.stringify(r.put), "[1,0]")
            const o = L.remapOpen({ "barMain:[0]": true, "barMain:[1]": true, "barMain:[1,1]": true, "barMain:[2]": false, "barMain:[2,1]": true },
                                  "barMain", [0, 0], r.put, r.moved)
            compare(JSON.stringify(Object.keys(o).sort()), JSON.stringify(["barMain:[0,1]", "barMain:[0]", "barMain:[1,2]", "barMain:[1]"]))
            compare(o["barMain:[0]"], true); compare(o["barMain:[0,1]"], true); compare(o["barMain:[1]"], false); compare(o["barMain:[1,2]"], true)
        }
        function test_reveal_leaves_the_given_open_alone() {
            const o = { "barMain:[1]": true, "barMini:[]": false }, r = L.reveal(o, "barMini", [2])
            compare(o["barMini:[]"], false)
            compare(r["barMini:[]"], true); compare(r["barMain:[1]"], true)
        }
        // nothing to open: the same object, so the rows are not listed again
        function test_reveal_with_everything_open_is_the_same_open() {
            const o = { "barMain:[0]": true }
            verify(L.reveal(o, "barMain", [0, 0]) === o)
            verify(L.reveal(o, "barMain", [1]) === o)
            verify(L.reveal(o, "barMain", [1, 0]) !== o)
        }
        // Undo and Redo: the marks remembered by document come back with it, per root
        function test_recall_puts_back_the_marks_of_the_document() {
            const memo = new Map()
            const d0 = { dir: "down", items: [ { type: "panel", items: [ { type: "play" } ] } ] }
            const d1 = { dir: "down", items: [ { type: "panel", items: [] }, { type: "panel", items: [ { type: "play" } ] } ] }
            const mini = { id: "barMini", doc: { items: [ { type: "panel", items: [] } ] } }
            L.remember(memo, [{ id: "barMain", doc: d0 }, mini], { "barMain:[0]": true, "barMini:[0]": false })
            L.remember(memo, [{ id: "barMain", doc: d1 }], { "barMain:[1]": true, "barMain:[0]": false })
            // each root takes the marks of its own document
            const now = { "barMain:[1]": true, "barMini:[0]": true }
            const o = L.recall(memo, [{ id: "barMain", doc: JSON.parse(JSON.stringify(d0)) }, mini], now)
            compare(JSON.stringify(L.marksOf(o, "barMain")), JSON.stringify({ "barMain:[0]": true }))
            compare(o["barMini:[0]"], false)
            // keys in another order are the same document
            const back = L.recall(memo, [{ id: "barMain", doc: { items: d1.items, dir: "down" } }], o)
            compare(L.canon(L.marksOf(back, "barMain")), L.canon({ "barMain:[1]": true, "barMain:[0]": false }))
        }
        function test_recall_of_an_unknown_document_is_the_same_open() {
            const memo = new Map(), o = { "barMain:[0]": true }
            verify(L.recall(memo, [{ id: "barMain", doc: { items: [] } }], o) === o)
            L.remember(memo, [{ id: "barMain", doc: { items: [] } }], o)
            verify(L.recall(memo, [{ id: "barMain", doc: { items: [] } }], { "barMain:[0]": true }) !== null)
            const same = { "barMain:[0]": true }
            verify(L.recall(memo, [{ id: "barMain", doc: { items: [] } }], same) === same, "nothing changes")
        }
        function test_recallPick_is_the_pick_under_its_slot() {
            const memo = new Map(), main = { id: "barMain", doc: { items: [] } }, mini = { id: "barMini", doc: { items: [1] } }
            compare(L.recallPick(memo, [main, mini], "barMain"), null)
            L.remember(memo, [main, mini], {}, "barMain", "play#0")
            compare(L.recallPick(memo, [main, mini], "barMain"), "play#0")
            compare(L.recallPick(memo, [main, mini], "barMini"), null)
            L.remember(memo, [main], {}, "barMain", "")
            compare(L.recallPick(memo, [main], "barMain"), "")
        }
        function test_remember_keeps_the_newest_200() {
            const memo = new Map()
            for (let i = 0; i < 250; ++i) L.remember(memo, [{ id: "barMain", doc: { n: i } }], { "barMain:[0]": i % 2 === 0 })
            compare(memo.size, 200)
            verify(!memo.has(L.memoKey({ id: "barMain", doc: { n: 0 } })))
            verify(memo.has(L.memoKey({ id: "barMain", doc: { n: 249 } })))
        }
        // a ListModel synced by key: kept rows are the same entries, moved or updated in place
        // the row menu: Add goes inside a stack or a root at its end, after an item
        function test_addAt_inside_a_stack_after_an_item() {
            compare(JSON.stringify(L.addAt({ path: [], box: true, kids: 3 })), JSON.stringify({ path: [], i: 3 }))
            compare(JSON.stringify(L.addAt({ path: [0], box: true, kids: 2 })), JSON.stringify({ path: [0], i: 2 }))
            compare(JSON.stringify(L.addAt({ path: [0, 1], box: false, kids: 0 })), JSON.stringify({ path: [0], i: 2 }))
        }
        function test_menuFor_leaves_out_what_makes_no_sense() {
            compare(L.menuFor({ path: [], box: true }, true), ["add", "row"])
            compare(L.menuFor({ path: [0], box: true, hides: false }, true), ["rename", "hide", "add", "row", "remove"])
            compare(L.menuFor({ path: [1], box: false, hides: true }, false), ["show", "add", "remove"])
            // a glyph's: the Glyphs panel cell's
            compare(L.menuFor({ path: [1], glyph: "play" }, true, false), ["import"])
            compare(L.menuFor({ path: [1], glyph: "play" }, true, true), ["import", "builtin"])
        }
        function test_sync_rows_keeps_rows_by_key() {
            const m = Qt.createQmlObject("import QtQuick; ListModel {}", root)
            let inserted = 0, removed = 0
            m.rowsInserted.connect((p, a, b) => inserted += b - a + 1)
            m.rowsRemoved.connect((p, a, b) => removed += b - a + 1)
            const docA = { dir: "down", items: [ { type: "play" }, { type: "next" }, { type: "volume" } ] }
            L.syncRows(m, L.rows([{ id: "barMain", label: "Player bar", doc: docA }], {}, c => c.type))
            compare(m.count, 4); compare(inserted, 4)
            inserted = 0
            // reordered, one hidden, one gone
            const docB = { dir: "down", items: [ { type: "next" }, { type: "play", hidden: true } ] }
            const want = L.rows([{ id: "barMain", label: "Player bar", doc: docB }], {}, c => c.type)
            L.syncRows(m, want)
            compare(m.count, want.length)
            for (let i = 0; i < want.length; ++i) { compare(m.get(i).key, want[i].key); compare(m.get(i).label, want[i].label); compare(m.get(i).hides, want[i].hides) }
            compare(inserted, 0); compare(removed, 1)
            m.destroy()
        }
    }

    // a stand-in arranger: the arranged root is Theme.arrangeSlot's document
    QtObject {
        id: fake
        readonly property var docs: ({ barMain: rootsR[0].doc, barMini: { dir: "down", items: [ { type: "play" }, { type: "next" } ] } })
        // the mini slot arranged under a narrow window: its variant's items, in another order
        readonly property var narrowMini: ({ dir: "down", items: [ { type: "next" }, { type: "play" } ] })
        readonly property var root: Theme.arrangeSlot === "barMini" ? fake.narrowMini : fake.docs.barMain
        readonly property var roots: [ { id: "barMain", label: "Player bar", doc: Theme.arrangeSlot === "barMain" ? fake.root : fake.docs.barMain },
                                       { id: "barMini", label: "Mini bar", doc: Theme.arrangeSlot === "barMini" ? fake.root : fake.docs.barMini } ]
        readonly property string picked: ThemeEdit.layoutPick
        readonly property var pickedPath: fake.picked.length ? K.pathOfPick(fake.root, fake.picked) : null
        property Item treeKeys: null
        property var dragItem: null
        property string dragDriver: ""
        property var calls: []
        function setHidden(path, on) { calls = calls.concat([["hidden", path, on]]) }
        function beginDrag(from, entry, grab, driver) { dragItem = { type: "x" }; dragDriver = driver || "bar"; calls = calls.concat([["begin", from]]) }
        function previewAt(at) { calls = calls.concat([["at", at]]) }
        function endDrag() { calls = calls.concat([["end"]]); dragItem = null; dragDriver = ""; return { put: [0, 0], moved: {} } }
        function cancelDrag() { calls = calls.concat([["cancel"]]); dragItem = null; dragDriver = "" }
        function dndEnter(entry) { if (dragItem === null) { dragItem = entry; dragDriver = "dnd" } calls = calls.concat([["enter", entry]]); return true }
        function dndExit() { calls = calls.concat([["exit"]]) }
        function dndDrop() { return endDrag() }
        function keyPress(e, fromTree) { return false }
        function labelOf(c) { return K.cellLabel(c, null) }
        function setPick(p) { ThemeEdit.layoutPick = p; ThemeEdit.inGlyph = false }
        // the real one picks the glyph item it draws; the stand-in marks the pick
        function pickGlyph(name) { if (!fake.pickedPath || fake.pickedPath.length === 0) return false
                                   calls = calls.concat([["glyph", name]]); ThemeEdit.inGlyph = true; ThemeEdit.glyph = name || "play"; return true }
        property var binds: ({ editRemove: "Delete" })
        readonly property var elements: [ { type: "play", label: "Play" }, { type: "panel", label: "Stack" } ]
        function rowPlaceAfter(path) { const k = S.rowAfter(fake.root, path); return k === null ? null : { path: [], i: 1, row: true, rowAt: k } }
        function addAt(entry, at) { calls = calls.concat([["add", entry, at]]); return { put: [0, 0], moved: {} } }
        function removeItem(path) { calls = calls.concat([["remove", path]]) }
    }
    // the editor window's side of the menu
    QtObject {
        id: fakeEd
        property var acts: []
        property var addRows: []
        readonly property QtObject rowMenu: QtObject { function open(x, y, acts, host) { fakeEd.acts = acts } }
        function openAdd(gx, gy, rows) { fakeEd.addRows = rows }
        readonly property QtObject glyphRows: QtObject {
            id: fakeGlyphs
            property var own: []
            property var calls: []
            function hasOwn(n) { return own.indexOf(n) >= 0 }
            function startImport(n) { calls = calls.concat(["import " + n]) }
            function setGlyph(n, e) { calls = calls.concat([(e === undefined ? "clear " : "set ") + n]) }
        }
        function springAt(p) { }
    }
    LayersPanel {
        id: panel
        width: 300; height: 150
        arranger: fake
        ed: fakeEd
        visible: true
    }

    TestCase {
        name: "LayersPanel"
        when: windowShown

        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function layerRow(rootId, path) { return find(panel, "layer:" + L.rowKey(rootId, path)) }
        // the rows under the panel's header
        function rows() { return find(panel, "layersRows") }
        function init() { Theme.arrangeSlot = "barMain"; ThemeEdit.layoutPick = ""; ThemeEdit.inGlyph = false; panel.open = ({}); panel.contentY = 0; panel.height = 120 + rows().y; fake.calls = []; fake.dragItem = null; fakeGlyphs.own = []; fakeGlyphs.calls = [] }
        function last(kind) { const l = fake.calls.filter(c => c[0] === kind); return l.length ? l[l.length - 1] : null }

        // a pick or a stack opened builds only the rows it adds
        function test_a_pick_keeps_the_rows() {
            const keys = ["barMain:[]", "barMain:[0]", "barMain:[1]", "barMini:[]"]
            const before = keys.map(k => find(panel, "layer:" + k))
            verify(before.every(r => r !== null))
            ThemeEdit.layoutPick = K.pickAt(fake.root, [0, 0])
            compare(JSON.stringify(fake.pickedPath), "[0,0]")
            verify(find(panel, "layer:barMain:[0,0]") !== null, "revealed")
            const after = keys.map(k => find(panel, "layer:" + k))
            for (let i = 0; i < keys.length; ++i) verify(after[i] === before[i], keys[i] + " rebuilt")
            verify(find(panel, "layer:barMain:[0,0]").picked)
            const play = find(panel, "layer:barMain:[0,0]")
            ThemeEdit.layoutPick = K.pickAt(fake.root, [1])
            verify(find(panel, "layer:barMain:[0,0]") === play, "a pick elsewhere keeps the open rows")
            compare(play.y, 2 * panel.rowH)
        }
        function test_the_eye_shows_and_hides() {
            const eye = find(layerRow("barMain", [1]), "eye:" + L.rowKey("barMain", [1]))
            compare(eye.text, "◎"); compare(eye.ink, "textDim")
            mouseClick(eye)
            compare(JSON.stringify(last("hidden")), JSON.stringify(["hidden", [1], false]))
            verify(!find(layerRow("barMain", []), "eye:" + L.rowKey("barMain", [])).visible, "a root has no eye")
            compare(find(layerRow("barMain", [0]), "eye:" + L.rowKey("barMain", [0])).text, "◉")
        }
        function test_a_row_drag_previews_then_drops() {
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            const vol = layerRow("barMain", [1]), play = layerRow("barMain", [0, 0])
            const p0 = vol.mapToItem(panel, 30, vol.height / 2), p1 = play.mapToItem(panel, 30, 2)
            mousePress(panel, p0.x, p0.y)
            mouseMove(panel, p0.x, p0.y - 4); mouseMove(panel, p1.x, p1.y + 2); mouseMove(panel, p1.x, p1.y)
            compare(JSON.stringify(last("begin")), JSON.stringify(["begin", [1]]))
            compare(fake.dragDriver, "tree")
            compare(JSON.stringify(last("at")), JSON.stringify(["at", { path: [0], i: 0 }]))
            verify(find(panel, "treeLine").visible); verify(!find(panel, "treeInside").visible)
            // the stack row's middle: inside it, after its children
            const row = layerRow("barMain", [0]), p2 = row.mapToItem(panel, 30, row.height / 2)
            mouseMove(panel, p2.x, p2.y)
            compare(JSON.stringify(last("at")), JSON.stringify(["at", { path: [0], i: 1 }]))
            verify(find(panel, "treeInside").visible); verify(!find(panel, "treeLine").visible)
            mouseRelease(panel, p2.x, p2.y)
            verify(last("end") !== null)
            verify(!find(panel, "treeInside").visible)
        }
        function test_a_drag_off_every_place_goes_back() {
            const vol = layerRow("barMain", [1]), p0 = vol.mapToItem(panel, 30, vol.height / 2)
            mousePress(panel, p0.x, p0.y)
            // over its own root's row: only inside, and the root is no stack to drop beside
            const top = layerRow("barMini", []), p1 = top.mapToItem(panel, 30, top.height / 2)
            mouseMove(panel, p0.x, p0.y + 8); mouseMove(panel, p1.x, p1.y)
            compare(JSON.stringify(last("at")), JSON.stringify(["at", { path: [], i: 1 }]))
            verify(!find(panel, "treeLine").visible && !find(panel, "treeInside").visible)
            mouseRelease(panel, p1.x, p1.y)
            verify(last("cancel") !== null); compare(last("end"), null)
        }
        // released beside the rows, level with one: back where it was
        function test_a_drag_released_off_the_rows_goes_back() {
            const vol = layerRow("barMain", [1]), play = layerRow("barMain", [0])
            const p0 = vol.mapToItem(panel, 30, vol.height / 2), p1 = play.mapToItem(panel, 30, 2)
            mousePress(panel, p0.x, p0.y); mouseMove(panel, p0.x, p0.y - 8); mouseMove(panel, p1.x, p1.y)
            verify(find(panel, "treeLine").visible)
            for (const x of [-20, panel.width + 20]) {
                mouseMove(panel, x, p1.y)
                compare(JSON.stringify(last("at")), JSON.stringify(["at", { path: [], i: 1 }]))
                verify(!find(panel, "treeLine").visible && !find(panel, "treeInside").visible)
            }
            mouseRelease(panel, -20, p1.y)
            verify(last("cancel") !== null); compare(last("end"), null)
        }
        function test_an_ended_drag_drops_its_marks() {
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            const vol = layerRow("barMain", [1]), play = layerRow("barMain", [0, 0])
            const p0 = vol.mapToItem(panel, 30, vol.height / 2), p1 = play.mapToItem(panel, 30, 2)
            mousePress(panel, p0.x, p0.y); mouseMove(panel, p0.x, p0.y - 8); mouseMove(panel, p1.x, p1.y)
            verify(find(panel, "treeLine").visible)
            fake.cancelDrag()
            verify(!find(panel, "treeLine").visible)
            mouseMove(panel, p1.x, p1.y + 20)
            mouseRelease(panel, p1.x, p1.y + 20)
            compare(last("end"), null)
        }

        // a shelf element over the tree: the arranged root's rows take it, another root's none, the bar previewing either
        function test_a_shelf_element_drops_into_the_arranged_root() {
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            const row = layerRow("barMain", [0]), p = row.mapToItem(panel.contentItem, 30, row.height / 2)
            verify(panel.shelfEnter({ type: "spacer" }, p.y))
            compare(JSON.stringify(last("enter")), JSON.stringify(["enter", { type: "spacer" }]))
            compare(JSON.stringify(last("at")), JSON.stringify(["at", { path: [0], i: 1 }]))
            verify(find(panel, "treeInside").visible)
            const mini = layerRow("barMini", [0]), q = mini.mapToItem(panel.contentItem, 30, mini.height / 2)
            panel.shelfMove(q.y)
            compare(JSON.stringify(last("at")), JSON.stringify(["at", null]))
            verify(!find(panel, "treeInside").visible && !find(panel, "treeLine").visible)
            panel.shelfMove(p.y)
            panel.shelfLeave()
            verify(!find(panel, "treeInside").visible)
            fake.cancelDrag()
        }
        function test_a_row_press_picks_it() {
            const row = layerRow("barMain", [1])
            verify(row !== null)
            mousePress(row, 20, row.height / 2); mouseRelease(row, 20, row.height / 2)
            compare(ThemeEdit.layoutPick, K.pickAt(fake.root, [1]))
            verify(row.picked)
            compare(Theme.arrangeSlot, "barMain")
        }
        function test_a_row_under_another_root_arranges_that_slot() {
            mouseClick(find(panel, "open:" + L.rowKey("barMini", [])))
            verify(layerRow("barMini", [0]) === null)
            mouseClick(find(panel, "open:" + L.rowKey("barMini", [])))
            const row = layerRow("barMini", [0])
            verify(row !== null)
            // the slot switch rebuilds the rows: the release goes to the panel
            const p = row.mapToItem(panel, 60, row.height / 2)   // past the disclosure: Play holds its glyphs
            mousePress(panel, p.x, p.y); mouseRelease(panel, p.x, p.y)
            compare(Theme.arrangeSlot, "barMini")
            // the row's own item, Play, though the arranged root holds Next at [0]
            compare(ThemeEdit.layoutPick, 'item:["play"]')
        }
        // glyph rows shown, picked, hidden and gone again lay out without a binding loop
        function test_glyph_rows_lay_out_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0, 0])))
            const key = L.glyphKey(L.rowKey("barMain", [0, 0]), "play")
            const g = find(panel, "layer:" + key)
            verify(g !== null)
            mouseClick(g, 80, g.height / 2)
            compare(panel.pickedKey, key)
            // the eye beside the button, none beside its glyphs
            verify(find(panel, "eye:" + L.rowKey("barMain", [0, 0])).visible)
            verify(!find(panel, "eye:" + key).visible, "no eye beside a glyph")
            // rows built while the panel is hidden (another panel open), then shown
            panel.visible = false
            panel.open = ({})
            wait(50)
            panel.open = ({ "barMain:[0]": true, "barMain:[0,0]": true, "barMini:[]": false })
            wait(50)
            panel.visible = true
            wait(50)
            verify(find(panel, "eye:" + L.rowKey("barMain", [0, 0])).visible)
            verify(!find(panel, "eye:" + key).visible, "no eye beside a glyph")
            // a glyph's label runs to the row's edge, an item's stops at its eye
            const gl = find(find(panel, "layer:" + key), "layerLabel"), il = find(layerRow("barMain", [0, 0]), "layerLabel")
            verify(gl.x + gl.width > il.x + il.width, "glyph label " + (gl.x + gl.width) + " item label " + (il.x + il.width))
        }
        // a button's double-click opens it and picks its glyph; the glyph row shows picked
        function test_a_button_double_click_drills_into_its_glyph() {
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            const row = layerRow("barMain", [0, 0])
            verify(row !== null)
            mouseDoubleClickSequence(row, 80, row.height / 2)
            compare(JSON.stringify(last("glyph")), JSON.stringify(["glyph", ""]))
            compare(ThemeEdit.layoutPick, K.pickAt(fake.root, [0, 0]))
            const g = find(panel, "layer:" + L.glyphKey(L.rowKey("barMain", [0, 0]), "play"))
            verify(g !== null, "the glyph rows show")
            tryVerify(() => g.picked)
            verify(!layerRow("barMain", [0, 0]).picked)
            verify(find(panel, "layer:" + L.glyphKey(L.rowKey("barMain", [0, 0]), "pause")) !== null)
            verify(!find(panel, "eye:" + L.glyphKey(L.rowKey("barMain", [0, 0]), "play")).visible, "a glyph has no eye")
        }
        // a glyph row's press picks its button, then that glyph; its right-click opens the Glyphs cell menu
        function test_a_glyph_row_picks_that_glyph() {
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0, 0])))
            const key = L.glyphKey(L.rowKey("barMain", [0, 0]), "pause")
            const g = find(panel, "layer:" + key)
            verify(g !== null)
            mouseClick(g, 80, g.height / 2)
            compare(JSON.stringify(last("glyph")), JSON.stringify(["glyph", "pause"]))
            compare(panel.pickedKey, key)
            // its menu: Import…, and Built-in for the theme's own glyph, written through the Glyphs panel's rows
            fakeEd.acts = []
            mouseClick(g, 80, g.height / 2, Qt.RightButton)
            compare(labels(), ["Import…"])
            act("Import…")
            compare(fakeGlyphs.calls, ["import pause"])
            fakeGlyphs.own = ["pause"]
            mouseClick(g, 80, g.height / 2, Qt.RightButton)
            compare(labels(), ["Import…", "Built-in"])
            act("Built-in")
            compare(fakeGlyphs.calls, ["import pause", "clear pause"])
            compare(panel.pickedKey, key, "the right-click keeps the glyph picked")
            // the button row again: the button
            const b = layerRow("barMain", [0, 0])
            mouseClick(b, 80, b.height / 2)
            compare(panel.pickedKey, L.rowKey("barMain", [0, 0]))
        }
        function test_the_disclosure_opens_a_stack() {
            verify(layerRow("barMain", [0, 0]) === null)
            mouseClick(find(panel, "open:" + L.rowKey("barMain", [0])))
            verify(layerRow("barMain", [0, 0]) !== null)
            compare(find(panel, "open:" + L.rowKey("barMain", [0])).text, "▾")
        }
        function test_a_pick_reveals_and_scrolls_to_its_row() {
            panel.height = 40 + rows().y
            ThemeEdit.layoutPick = K.pickAt(fake.root, [0, 0])
            const row = layerRow("barMain", [0, 0])
            verify(row !== null)
            verify(row.picked)
            const y = row.mapToItem(rows(), 0, 0).y
            verify(y >= 0 && y + row.height <= rows().height, "row at " + y)
        }
        // a right-click picks the row, then opens its menu: only what fits the row, a hairline between groups
        function rightClick(rootId, path) { fakeEd.acts = []; const r = layerRow(rootId, path); mouseClick(r, 40, r.height / 2, Qt.RightButton) }
        function labels() { return fakeEd.acts.map(a => (a.rule ? "|" : "") + a.label + (a.keys ? " " + a.keys : "")) }
        function act(label) { fakeEd.acts.find(a => a.label === label).act() }
        function test_a_right_click_picks_and_opens_the_menu() {
            rightClick("barMain", [1])
            compare(JSON.stringify(fake.pickedPath), "[1]")
            compare(labels(), ["Show", "|Add", "Add row", "|Remove Delete"])
            rightClick("barMain", [0])
            compare(JSON.stringify(fake.pickedPath), "[0]")
            compare(labels(), ["Rename", "Hide", "|Add", "Add row", "|Remove Delete"])
            rightClick("barMain", [])
            compare(labels(), ["Add", "Add row"])
            verify(!fakeEd.acts.some(a => a.label === "Edit look" || a.label === "Edit layout"), "no panel switches")
        }
        function test_the_menu_entries_act_on_the_row() {
            rightClick("barMain", [1])
            act("Show")
            compare(JSON.stringify(last("hidden")), JSON.stringify(["hidden", [1], false]))
            rightClick("barMain", [1])
            act("Remove")
            compare(JSON.stringify(last("remove")), JSON.stringify(["remove", [1]]))
            // Add on a stack: inside at its end; on an item: right after it
            rightClick("barMain", [0])
            fakeEd.acts.find(a => a.label === "Add").act(0, 0)
            compare(fakeEd.addRows.map(r => r.label), ["Play", "Stack"])
            fakeEd.addRows[0].act()
            compare(JSON.stringify(last("add")), JSON.stringify(["add", { type: "play", label: "Play" }, { path: [0], i: 1 }]))
            rightClick("barMain", [1])
            fakeEd.acts.find(a => a.label === "Add").act(0, 0)
            fakeEd.addRows[1].act()
            compare(JSON.stringify(last("add")), JSON.stringify(["add", { type: "panel", label: "Stack" }, { path: [], i: 2 }]))
            // Add row: an empty stack in a new row after the row's own
            rightClick("barMain", [0])
            act("Add row")
            compare(JSON.stringify(last("add")), JSON.stringify(["add", { type: "panel" }, { path: [], i: 1, row: true, rowAt: 1 }]))
        }
        // an act after an edit moved its row away finds nothing to do
        function test_an_act_whose_row_went_does_nothing() {
            rightClick("barMain", [1])
            ThemeEdit.layoutPick = ""
            Theme.arrangeSlot = "barMini"
            act("Remove")
            compare(last("remove"), null)
        }
        // after an Undo the marks of its document come back, and the pick shows in them
        function test_recall_restores_the_marks_and_reveals_the_pick() {
            panel.open = ({ "barMain:[0]": false })
            L.remember(panel.memo, fake.roots, panel.open)
            panel.open = ({ "barMain:[0]": true, "barMini:[]": false })
            panel.recallOpen()
            compare(panel.open["barMain:[0]"], false)
            compare(panel.open["barMini:[]"], undefined)
            verify(layerRow("barMain", [0, 0]) === null)
            // the pick remembered comes back, its stack opened
            L.remember(panel.memo, fake.roots, ({}), "barMain", K.pickAt(fake.root, [0, 0]))
            ThemeEdit.layoutPick = ""
            panel.open = ({ "barMain:[0]": false })
            panel.recallOpen()
            compare(JSON.stringify(fake.pickedPath), "[0,0]")
            compare(panel.open["barMain:[0]"], true, "the pick's stack opens")
            verify(layerRow("barMain", [0, 0]) !== null)
        }
        function test_a_hidden_row_reads_dim() {
            compare(find(layerRow("barMain", [1]), "layerLabel").ink, "textDim")
            compare(find(layerRow("barMain", [0]), "layerLabel").ink, "text")
        }
    }
}
