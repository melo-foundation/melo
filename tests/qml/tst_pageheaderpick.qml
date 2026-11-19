import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"
import "../../src/qml/components/appearance/elements.js" as Elements
import "../../src/qml/components/appearance/pick.js" as Pick

// Home's page header owns the air above, beside and below its tool row: a
// pick there finds the Page header, whose inset and height set it.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_pageheaderpick.qml
Item {
    id: root
    width: 900; height: 500

    HomeView { id: hv; anchors.fill: parent; layout: "list" }

    TestCase {
        name: "PageHeaderPick"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() {
            delete Theme.ts.insets; delete Theme.ts.pageHeaderHeight
            Theme.tsChanged(); wait(20)
        }

        function child(name) {
            for (let i = 0; i < hv.children.length; ++i)
                if (hv.children[i].objectName === name) return hv.children[i]
            return null
        }
        function row() { return child("pageHeader").children[0] }
        function rowTop() { return row().mapToItem(root, 0, 0).y }

        function test_the_air_above_the_row_is_the_page_header() {
            verify(rowTop() > 2)
            compare(Pick.pickAt(root, 450, 2, []).id, "pageHeader")
            compare(Pick.pickAt(root, 450, rowTop() - 1, []).id, "pageHeader")
        }
        function test_the_air_beside_and_below_the_row_is_the_page_header() {
            const r = row().mapToItem(root, 0, 0)
            compare(Pick.pickAt(root, 2, r.y + 5, []).id, "pageHeader")
            compare(Pick.pickAt(root, 450, r.y + row().height + 2, []).id, "pageHeader")
        }
        // the defaults are where the row always sat: 10 down, 40 tall, the list 10 below
        function test_nothing_moves_at_the_defaults() {
            compare(rowTop(), 10)
            compare(row().height, 40)
            compare(child("pageHeader").height, 60)
        }
        function test_the_inset_and_height_move_the_row() {
            Theme.ts.insets = { pageHeader: { top: 3, bottom: 4 } }
            Theme.ts.pageHeaderHeight = 50
            Theme.tsChanged(); wait(20)
            compare(rowTop(), 3)
            compare(row().height, 50)
            compare(child("pageHeader").height, 57)
        }
        // what PickHost.stackAt builds: the kind items under the point, then the box
        function stackAt(x, y) {
            const items = Pick.itemsAt(root, x, y, [])
            const out = []
            for (let i = 0; i < items.length; ++i) {
                const k = ThemeEdit.kindItemOf(items[i])
                if (k && out.indexOf(k) < 0 && Pick.pickable(k)) out.push(k)
            }
            return Pick.withBox(items, out)
        }
        function test_a_click_in_the_air_picks_the_page_header() {
            const s = stackAt(450, 2)
            verify(s.length > 0)
            compare(s[0], child("pageHeader"))
            ThemeEdit.pick(s[0], null)
            compare(ThemeEdit.element, "pageHeader")
            compare(ThemeEdit.role, "")
            ThemeEdit.clear()
        }
        function test_what_the_row_holds_stays_above_the_box() {
            const b = row().children[0]   // the refresh button
            const p = b.mapToItem(root, b.width / 2, b.height / 2)
            const s = stackAt(p.x, p.y)
            verify(s.indexOf(child("pageHeader")) < 0, "the button's own element owns its face")
            compare(Pick.elementItem(s[0]).objectName === "pageHeader", false)
        }
        function test_the_inspector_offers_the_height() {
            const e = Elements.ELEMENTS.find(x => x.id === "pageHeader")
            verify(e.keys.some(k => k.k === "pageHeaderHeight"))
        }
    }
}
