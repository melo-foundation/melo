import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/attach.js" as Attach

// A list row's resting face: `row` under hover and selected, `rowAlt` on every
// second row, `row::edge` on the sides `rowEdge` names; nothing built unless set.
Item {
    id: root
    width: 400; height: 200
    Component {
        id: rowComp
        Surface {
            id: row
            property int index: 0
            width: 300; height: 40
            radius: 4
            readonly property string themeScope: "row"
            readonly property bool faced: Theme.rowFaced
            onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
            Component.onCompleted: Attach.sync(row, faced, "RowFace.qml", "rowFace")
        }
    }
    Component { id: plainComp; Surface { width: 300; height: 40 } }
    Component { id: songComp; ChannelTrackRow { width: 300; title: "One" } }
    Component { id: tabComp; SelectTab { width: 80; height: 28; label: "Tab" } }
    Component { id: menuComp; Item { readonly property string themeScope: "menu"; Item { objectName: "entry" } } }
    TestCase {
        name: "RowFace"
        when: windowShown
        property var before: ({})
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function init() { before = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged()
            delete Theme.ts.rowEdge; delete Theme.ts.rowEdgeWidth; delete Theme.ts.selectedWeight; Theme.tsChanged()
            wait(20)
        }
        function face(r) { for (const c of r.children) if (c.objectName === "rowFace") return c; return null }
        function set(k, v) { Theme.p[k] = v; Theme.pChanged(); wait(20) }
        function ground(r) { return findChild(face(r), "rowFaceGround") }
        function line(r, side) { return findChild(face(r), "rowEdge_" + side) }

        // selectedWeight: the playing row's title; unset, every row keeps its own
        function test_the_playing_row_takes_its_weight() {
            const playing = createTemporaryObject(songComp, root, { current: true })
            const other = createTemporaryObject(songComp, root, { y: 50 })
            const t1 = findTitle(playing), t2 = findTitle(other)
            compare(t1.font.weight, Theme.weightMedium)
            compare(t2.font.weight, Theme.weightMedium)
            for (const [v, w] of [["bold", Theme.weightBold], ["regular", Theme.weightBase], ["medium", Theme.weightMedium]]) {
                Theme.ts.selectedWeight = v; Theme.tsChanged(); wait(10)
                compare(t1.font.weight, w, v)
                compare(t2.font.weight, Theme.weightMedium, "another row keeps its own")
            }
            playing.current = false; Theme.ts.selectedWeight = "bold"; Theme.tsChanged(); wait(10)
            compare(t1.font.weight, Theme.weightMedium)
            // a row with no weight of its own (the queue's) keeps it unset
            delete Theme.ts.selectedWeight; Theme.tsChanged()
            compare(Theme.rowWeight(true, Font.Normal), Font.Normal)
            Theme.ts.selectedWeight = "bold"; Theme.tsChanged()
            compare(Theme.rowWeight(true, Font.Normal), Theme.weightBold)
            compare(Theme.rowWeight(false, Font.Normal), Font.Normal)
        }
        function findTitle(r) {
            let hit = null
            const walk = (o) => { for (const c of o.children) { if (!hit && c.text === "One") hit = c; walk(c) } }
            walk(r)
            return hit
        }
        function test_a_theme_without_rows_builds_nothing() {
            verify(!Theme.rowFaced)
            const r = createTemporaryObject(rowComp, root)
            const plain = createTemporaryObject(plainComp, root)
            compare(face(r), null)
            compare(r.children.length, plain.children.length, "no object beyond a plain surface")
        }
        function test_the_resting_face_sits_under_hover() {
            set("row", "#204060")
            verify(Theme.rowFaced)
            const r = createTemporaryObject(rowComp, root, { index: 0 })
            const f = face(r)
            verify(f !== null)
            verify(f.z < 0, "under the row's own face")
            compare(ground(r).role, "row")
            compare(ground(r).color, Qt.color("#204060"))
            compare(ground(r).radius, 4)
            compare(line(r, "bottom"), null, "no edge unless set")
            r.role = "hover"; wait(20)
            verify(face(r) === f, "hover draws over it; the face stays")
            const odd = createTemporaryObject(rowComp, root, { index: 1 })
            compare(ground(odd).role, "rowAlt")
            compare(ground(odd).color, Qt.color("#204060"), "rowAlt follows row")
            set("rowAlt", "#305070")
            compare(ground(odd).color, Qt.color("#305070"))
            delete Theme.p.row; delete Theme.p.rowAlt; Theme.pChanged()
            tryVerify(() => face(r) === null, 1000, "unset: the face goes")
        }
        // a channel's song rests on the row face, as a Library row does, and costs nothing unset
        function test_a_channel_song_rests_on_the_row() {
            const unset = createTemporaryObject(songComp, root)
            compare(face(unset), null)
            const n = unset.children.length
            compare(unset.themeScope, "row")
            set("row", "#204060")
            const r = createTemporaryObject(songComp, root)
            compare(ground(r).role, "row")
            compare(ground(r).color, Qt.color("#204060"))
            compare(r.children.length, n + 1, "one part, only while the theme sets it")
            tryVerify(() => face(unset) !== null, 1000, "a row built before the theme set it takes it too")
        }
        // every object under an item, itself included
        function tally(it) { let n = 1; for (const c of it.children) n += tally(c); return n }
        function findKind(it, name) {
            if (String(it).indexOf(name) === 0) return it
            for (const c of it.children) { const f = findKind(c, name); if (f) return f }
            return null
        }
        function hover(r, on) { if (on) mouseMove(r, 20, 10); else mouseMove(root, 390, 190); wait(50) }
        // a surface's ring: its SurfaceBorder part, holding the fill ring's Loader and the plain ring
        function ringOf(r) {
            for (const c of r.children) if (c.objectName === "surfaceRings") return c
            return null
        }
        // Hi-Fi rings its hovered card in the card scope only: rows stay as they are
        function test_a_card_scope_edge_rings_no_row() {
            const bare = createTemporaryObject(songComp, root)
            hover(bare, true)
            const n = tally(bare)
            hover(bare, false)
            Theme.p["@parts"] = true; Theme.p["@scoped"] = true
            set("hover::edge@card", { "colour": "#ffb444" })
            verify(!Theme.stateEdges)
            set("selected::edge@dialog", "#ffb444")
            verify(!Theme.stateEdges, "a scope with no row, menu or tab counts for nothing")
            const r = createTemporaryObject(songComp, root)
            hover(r, true)
            compare(r.role, "hover")
            compare(r.borderWidth, 0)
            compare(tally(r), n, "no object beyond an unset row")
            hover(r, false)
        }
        function test_a_scoped_hover_edge_rings_a_hovered_row() {
            Theme.p["@parts"] = true; Theme.p["@scoped"] = true
            set("hover::edge@row", "#ff0000")
            verify(Theme.stateEdges && !Theme.stateEdgeFill)
            const r = createTemporaryObject(songComp, root)
            compare(r.borderWidth, 1)
            compare(r.borderColor.a, 0, "at rest: no ring")
            const n = tally(ringOf(r))
            hover(r, true)
            compare(r.role, "hover")
            compare(r.borderColor, Qt.color("#ff0000"))
            compare(r.radius, Theme.radii.row < 0 ? r.height / 2 : Theme.radii.row)
            compare(tally(ringOf(r)), n, "the ring builds nothing on hover")
            hover(r, false)
            compare(r.borderColor.a, 0)
            r.current = true; wait(20)
            compare(r.borderColor.a, 0, "selected sets no edge of its own")
            set("selected::edge", "#00ff00")
            compare(r.borderColor, Qt.color("#00ff00"))
        }
        function test_a_fill_state_edge_is_built_with_the_row() {
            Theme.p["@parts"] = true; Theme.p["@scoped"] = true
            set("hover::edge@row", { "source": "rainbow", "colour": "#ff0000", "params": Theme.styledOf(null) })
            verify(Theme.stateEdges && Theme.stateEdgeFill)
            const r = createTemporaryObject(songComp, root)
            wait(20)
            const fill = findKind(r, "StyledFill")
            verify(fill !== null, "built with the row")
            verify(!fill.parent.visible, "hidden at rest")
            const n = tally(ringOf(r))
            hover(r, true)
            verify(r.borderStyled)
            verify(fill.parent.visible && fill.visible)
            compare(tally(ringOf(r)), n, "the ring builds nothing on hover")
            hover(r, false)
            verify(!fill.parent.visible)
            const t = createTemporaryObject(tabComp, root)
            compare(t.borderWidth, 1)
            verify(!t.borderKept && findKind(t, "StyledFill") === null, "a row's fill builds no ring on a tab")
        }
        function test_a_tab_and_a_menu_entry_take_their_scope_edge() {
            Theme.p["@parts"] = true; Theme.p["@scoped"] = true
            const t = createTemporaryObject(tabComp, root)
            t.hover = true; wait(20)
            compare(t.borderWidth, 0, "off: a filled tab has no ring")
            set("hover::edge", "#0000ff")
            compare(t.role, "hover")
            compare(t.borderWidth, 1)
            compare(t.borderColor, Qt.color("#0000ff"))
            t.style = "underline"; wait(20)
            compare(t.borderWidth, 0, "an underline tab draws no face")
            set("hover::edge@menu", "#00ff00")
            const m = createTemporaryObject(menuComp, root)
            compare(Theme.stateEdgeOf("hover", findChild(m, "entry")), "hover::edge@menu")
            compare(Theme.stateEdgeOf("menu", findChild(m, "entry")), "", "a resting face is no state")
        }
        function test_the_edge_draws_on_the_sides_named() {
            Theme.p["@parts"] = true
            set("row::edge", "#ff0000")
            verify(Theme.rowFaced, "an edge alone builds the face")
            const r = createTemporaryObject(rowComp, root)
            compare(ground(r), null, "an edge alone builds no face")
            compare(line(r, "top"), null)
            const bottom = line(r, "bottom")
            verify(bottom !== null)
            compare(bottom.height, 1)
            compare(bottom.y, r.height - 1)
            compare(bottom.color, Qt.color("#ff0000"))
            Theme.ts.rowEdge = "top"; Theme.ts.rowEdgeWidth = 2; Theme.tsChanged(); wait(20)
            compare(line(r, "bottom"), null)
            compare(line(r, "top").height, 2)
            compare(line(r, "top").y, 0)
            Theme.ts.rowEdge = "both"; Theme.tsChanged(); wait(20)
            verify(line(r, "top") !== null && line(r, "bottom") !== null)
            Theme.ts.rowEdge = "box"; Theme.tsChanged(); wait(20)
            verify(line(r, "top") === null && line(r, "bottom") === null)
            compare(ground(r).borderWidth, 2)
            compare(ground(r).borderColor, Qt.color("#ff0000"))
        }
        // a plain-colour line is a bare Rectangle; a fill line the full Surface
        function test_a_plain_line_is_bare() {
            Theme.p["@parts"] = true
            set("row::edge", "#ff0000")
            const r = createTemporaryObject(rowComp, root)
            compare(line(r, "bottom").role, undefined, "a plain colour is a bare line")
            set("row::edge", ({ colour: "#ff0000", source: "gradient", params: { speed: 0 } }))
            tryVerify(() => line(r, "bottom") !== null && line(r, "bottom").role === "row::edge", 1000,
                      "a fill draws through a Surface")
            set("row::edge", ({ colour: "#ff0000", blend: "multiply" }))
            tryVerify(() => line(r, "bottom") !== null && line(r, "bottom").role === "row::edge", 1000,
                      "a blend draws through a Surface")
            compare(line(r, "bottom").blend, "multiply")
            set("row::edge", "#00ff00")
            tryVerify(() => line(r, "bottom") !== null && line(r, "bottom").role === undefined, 1000)
            compare(line(r, "bottom").color, Qt.color("#00ff00"))
        }
        // the entry's own width beats rowEdgeWidth, on every side
        function test_the_edge_entry_sets_its_width() {
            Theme.p["@parts"] = true
            Theme.ts.rowEdgeWidth = 2; Theme.tsChanged()
            set("row::edge", ({ colour: "#ff0000", width: 4 }))
            const r = createTemporaryObject(rowComp, root)
            compare(line(r, "bottom").height, 4)
            compare(line(r, "bottom").y, r.height - 4)
            Theme.ts.rowEdge = "box"; Theme.tsChanged(); wait(20)
            compare(ground(r).borderWidth, 4)
            set("row::edge", "#ff0000")
            compare(ground(r).borderWidth, 2, "without one, rowEdgeWidth")
        }
    }
}
