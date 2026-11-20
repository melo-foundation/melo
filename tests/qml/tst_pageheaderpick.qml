import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"
import "../../src/qml/components/appearance/pick.js" as Pick

// Home's page header owns the air above, beside and below its tool row: a
// pick there finds the Page header, whose insets set it.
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
            delete Theme.ts.insets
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
        // the row is its tallest control, with the same air above and below it
        function test_the_row_is_its_tallest_control() {
            let tallest = 0
            for (let i = 0; i < row().children.length; ++i)
                tallest = Math.max(tallest, row().children[i].height)
            compare(row().height, tallest)
            compare(rowTop(), 10)
            compare(child("pageHeader").height, 10 + tallest + 10)
        }
        function test_the_insets_set_one_air_above_and_below() {
            Theme.ts.insets = { pageHeader: { top: 12, bottom: 4 } }
            Theme.tsChanged(); wait(20)
            compare(Theme.pageHeaderAir, 7)
            compare(rowTop(), 7)
            compare(child("pageHeader").height, 7 + row().height + 7)
            Theme.ts.insets = { pageHeader: { top: 18, bottom: 0 } }
            Theme.tsChanged(); wait(20)
            compare(Theme.pageHeaderAir, 3, "never more than 3 past the smaller")
            Theme.ts.insets = { pageHeader: 0 }
            Theme.tsChanged(); wait(20)
            compare(Theme.pageHeaderAir, 3, "never under 3")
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
    }
}
