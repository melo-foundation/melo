// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The open search filters: as much air above their controls as below, and
// the band ends the header's bottom inset under them.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_filterrow.qml
Item {
    width: 200; height: 100

    TestCase {
        name: "FilterRow"
        when: windowShown
        property var main: null

        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
            main.width = 1100; main.height = 760
            main.showSearch = true
        }
        function cleanupTestCase() { main.destroy() }
        function cleanup() { delete Theme.ts.insets; delete Theme.ts.buttonHeight; Theme.tsChanged(); main.showFilters = false; wait(200) }

        function find(it, pred) {
            if (pred(it)) return it
            for (const c of it.children) { const r = find(c, pred); if (r) return r }
            return null
        }
        function isRow(it) { return String(it).indexOf("QQuickFlow") === 0 }
        function shown(it) { for (let p = it; p; p = p.parent) if (!p.visible) return false; return true }
        function faces(it, out) {
            if (it.objectName === "selFace" && shown(it)) out.push(it)
            for (const c of it.children) faces(c, out)
            return out
        }
        // [field bottom, controls top, controls bottom, band bottom], in the band
        function measure() {
            main.showFilters = true
            const band = find(main.contentItem, it => it.themeElement === "header" && it.themeScope === "header")
            verify(band !== null)
            const row = find(band, isRow)
            verify(row !== null)
            // the band's open animation ends at openH, then the row lays out
            tryVerify(() => band.height === band.openH, 5000)
            verify(waitForPolish(main, 5000))
            const field = find(band, it => it.themeScope === "search.field")
            const fs = faces(row, [])
            verify(fs.length > 0)
            let top = 1e9, bot = -1e9
            for (const f of fs) {
                const p = f.mapToItem(band, 0, 0)
                top = Math.min(top, p.y); bot = Math.max(bot, p.y + f.height)
            }
            return { field: field.mapToItem(band, 0, 0).y + field.height, top: top, bot: bot, end: band.height }
        }
        function check(m) {
            const above = m.top - m.field, below = m.end - m.bot
            verify(Math.abs(above - below) <= 1, "above " + above + " below " + below)
            compare(below, Theme.inset("header", "bottom"))
        }

        function test_default_insets() { check(measure()) }
        // Hi-Fi's: more above the field than below it
        function test_uneven_insets() {
            Theme.ts.insets = { header: { left: 10, top: 8, right: 10, bottom: 4 } }; Theme.tsChanged(); wait(20)
            check(measure())
        }
        // closing, the band slides up over the row: it is not taken away first
        function test_row_stays_while_closing() {
            measure()
            const row = find(main.contentItem, isRow)
            main.showFilters = false
            verify(row.visible)
            tryCompare(row, "visible", false, 2000)
        }
        // a select's label sits on its centre line, at Hi-Fi's taller buttons too
        function test_labels_centred() {
            Theme.ts.buttonHeight = 24; Theme.tsChanged(); wait(20)
            measure()
            const row = find(main.contentItem, isRow)
            const f = faces(row, [])[0]
            const group = f.parent.parent.parent
            const label = group.children[0]
            const fc = f.mapToItem(group, 0, 0).y + f.height / 2
            verify(Math.abs(label.y + label.height / 2 - fc) <= 0.5, "label " + (label.y + label.height / 2) + " select " + fc)
        }
    }
}
