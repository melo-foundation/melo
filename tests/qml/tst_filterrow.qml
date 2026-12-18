// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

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
        function measure() {
            main.showFilters = true
            const band = find(main.contentItem, it => it.themeElement === "header" && it.themeScope === "header")
            verify(band !== null)
            const row = find(band, isRow)
            verify(row !== null)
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
        function test_uneven_insets() {
            Theme.ts.insets = { header: { left: 10, top: 8, right: 10, bottom: 4 } }; Theme.tsChanged(); wait(20)
            check(measure())
        }
        function test_row_stays_while_closing() {
            measure()
            const row = find(main.contentItem, isRow)
            main.showFilters = false
            verify(row.visible)
            tryCompare(row, "visible", false, 2000)
        }
        function test_youtube_filters_and_choices() {
            measure()
            const row = find(main.contentItem, isRow)
            for (const k of ["sort", "type", "uploadDate", "duration"])
                verify(find(row, it => it.objectName === "searchFilter_" + k) !== null, k)
            main.chooseFilter("duration", "short")
            compare(main.buildFilters(), { duration: "short" })
            verify(main.hasFilters)
            main.chooseFilter("type", "playlist")
            compare(main.buildFilters(), { type: "playlist" })
            verify(!find(row, it => it.objectName === "searchFilter_duration").enabled)
            main.clearFilters()
            compare(main.buildFilters(), {})
            verify(!main.hasFilters)
        }
        function test_selects_sit_in_the_row() {
            measure()
            const row = find(main.contentItem, isRow)
            const sel = find(row, it => it.objectName === "searchFilter_sort")
            compare(sel.height, find(main.contentItem, it => it.objectName === "viewTabs").tabH)
            const g = findChild(sel, "caretGlyph")
            verify(g.visible)
            const mid = g.mapToItem(sel, 0, g.height / 2).y
            verify(Math.abs(mid - sel.height / 2) <= 1, "caret " + mid + " box " + sel.height / 2)
        }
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
