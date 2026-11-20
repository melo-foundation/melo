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
            delete Theme.ts.rowEdge; delete Theme.ts.rowEdgeWidth; Theme.tsChanged()
            wait(20)
        }
        function face(r) { for (const c of r.children) if (c.objectName === "rowFace") return c; return null }
        function set(k, v) { Theme.p[k] = v; Theme.pChanged(); wait(20) }
        function ground(r) { return findChild(face(r), "rowFaceGround") }
        function line(r, side) { return findChild(face(r), "rowEdge_" + side) }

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
    }
}
