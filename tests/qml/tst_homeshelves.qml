import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

// Home's YouTube Music shelves: a song shelf's rows rest on the row face and carry
// the row scope, a card shelf's cards carry the card scope and its edges.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_homeshelves.qml
Item {
    id: root
    width: 900; height: 600

    HomeView { id: hv; anchors.fill: parent; layout: "grid" }

    TestCase {
        name: "HomeShelves"
        when: windowShown
        property var before: ({})
        function initTestCase() {
            const song = (i) => ({ kind: "song", title: "Song " + i, channel: "A", thumbnail: "", videoId: "v" + i })
            const album = (i) => ({ kind: "album", title: "Album " + i, channel: "A", thumbnail: "", browseId: "b" + i })
            hv.sections = [{ title: "Quick picks", items: [song(1), song(2), song(3)] },
                           { title: "Albums", items: [album(1), album(2)] }]
            wait(50)
        }
        function init() { before = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }
        function all(test) {
            const out = []
            ;(function walk(it) { if (test(it)) out.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            return out
        }
        function part(it, name) { for (const c of it.children) if (c.objectName === name) return c; return null }
        function rows() { return all((it) => it.song === true) }
        function cards() { return all((it) => it.artIn !== undefined && it.themeScope === "card") }

        function test_song_rows_rest_on_the_row_face() {
            const rs = rows()
            compare(rs.length, 3)
            compare(rs[0].themeScope, "row")
            compare(part(rs[0], "rowFace"), null, "nothing built unset")
            Theme.p.row = "#204060"; Theme.p.rowAlt = "#305070"; Theme.pChanged()
            tryVerify(() => part(rs[0], "rowFace") !== null, 1000)
            compare(findChild(part(rs[0], "rowFace"), "rowFaceGround").color, Qt.color("#204060"))
            compare(findChild(part(rs[1], "rowFace"), "rowFaceGround").color, Qt.color("#305070"))
        }

        function test_shelf_cards_carry_the_card_scope() {
            const cs = cards()
            compare(cs.length, 2)
            const c = cs[0]
            compare(c.role, "card")
            compare(part(c, "cardEdge"), null, "no edge unset")
            Theme.p.card = "#101010"; Theme.p.hover = "#202020"
            Theme.p["hover@card"] = "#303030"; Theme.p["card::edge"] = "#ff0000"
            Theme.p["@scoped"] = true; Theme.p["@parts"] = true
            Theme.pChanged(); Theme.invalidateRoles(); wait(20)
            tryVerify(() => part(c, "cardEdge") !== null, 1000)
            compare(part(c, "cardEdge").borderColor, Qt.color("#ff0000"))
            c.role = "hover"; wait(20)
            compare(c.color, Qt.color("#303030"), "the cards' hover, not the page's")
        }
    }
}
