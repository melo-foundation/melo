import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A ruled grid's close key is the theme's close cell, with edge columns set (Concrete) and without
// (Concrete/Raw's framed keys); the scrollbar's column keeps its own width, apart from it.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_gridcolumn.qml
Item {
    width: 600; height: 200
    Item { id: bar; width: 600; height: Theme.titleBarH; CloseKey { id: close } }
    TestCase {
        name: "GridColumn"; when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() {
            for (const k of ["headerGrid", "scrollbars", "edgeColumns", "windowButtons"]) delete Theme.ts[k]
            Theme.tsChanged(); wait(20)
        }
        function set(o) { for (const k in o) Theme.ts[k] = o[k]; Theme.tsChanged(); wait(30) }
        function test_one_column_data() {
            return [{ tag: "edge columns", s: { headerGrid: true, scrollbars: "block", edgeColumns: [33, 33, 33] } },
                    { tag: "framed keys", s: { headerGrid: true, scrollbars: "block", windowButtons: "button" } }]
        }
        function test_one_column(d) {
            set(d.s)
            verify(Theme.closeCellW > 0)
            compare(close.width, Theme.closeCellW, "the close key's cell")
            verify(Theme.scrollGutter + Theme.gridRule < Theme.closeCellW, "the scrollbar's column its own, narrower")
        }
        function test_no_grid_keeps_its_gutter() {
            set({ scrollbars: "block" })
            verify(Theme.scrollGutter < Theme.ctl(20))
        }
    }
}
