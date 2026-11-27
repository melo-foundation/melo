import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Word tabs short of room: at the window's least width every view tab is shown whole inside the
// bar, its words inside the tab (elided only once the padding is gone); with room, no tab is
// squeezed. The bar's implicit width stays the natural one.
// Run: QML_XHR_ALLOW_FILE_READ=1 QML_IMPORT_PATH=tests/qml/stubs QT_QPA_PLATFORM=offscreen qmltestrunner -input tests/qml/tst_tabfit.qml
// ctest: file reads
Item {
    id: root
    width: 1000; height: 120
    AppTabBar { id: bar; width: 382; ground: false }
    // a tool row as Library's: sort words, then keys held to the right, in a 382 px window
    Item {
        id: tools
        y: 60; width: 366; height: 30
        Row {
            id: sortRow
            spacing: 2
            component Sort: SelectTab {
                id: sortTab
                style: "bracket"; fontSize: 11
                squeeze: sortFit.fit.squeeze
                textRoom: sortFit.roomOf(sortTab)
                width: sortFit.widthOf(sortTab); height: 22
            }
            Sort { label: "Date ↓"; active: true }
            Sort { label: "Title" }
            Sort { label: "Artist" }
            Sort { label: "Duration" }
        }
        Rectangle { id: keys; anchors.right: parent.right; width: 150; height: 22; color: "transparent" }
        WordFit { id: sortFit; strip: sortRow; room: keys.x - sortRow.x - 8; separator: "|"; fontSize: 11 }
    }
    TestCase {
        name: "TabFit"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() {
            for (const k of ["viewTabs", "tabSeparator", "tabPad", "font", "headerGrid"]) delete Theme.ts[k]
            Theme.tsChanged(); Theme.held = false
        }
        function tabs() {
            const out = []
            const walk = (it) => { for (const c of it.children) { if (c.label !== undefined && c.view !== undefined) out.push(c); else walk(c) } }
            walk(bar)
            return out
        }
        function words(t) { for (const c of t.children) if (c.visible && c.text === t.words) return c; return null }
        function setUp(style, sep) {
            Theme.ts.viewTabs = style; Theme.ts.tabSeparator = sep; Theme.ts.tabPad = { left: 6, right: 6 }
            Theme.ts.font = "Liberation Mono"; delete Theme.ts.headerGrid
            Theme.tsChanged()
            for (const t of tabs()) t.available = true   // with a track: all five
            wait(50)
        }
        function check(least) {
            const ts = tabs().filter(t => t.visible)
            compare(ts.length, 5)
            const room = bar.width - Theme.inset("tabs", "right")
            for (const t of ts) {
                const p = t.mapToItem(bar, 0, 0)
                verify(p.x >= 0 && p.x + t.width <= room + 0.5, t.label + " in the bar: " + p.x + " + " + t.width + " of " + room)
                const w = words(t)
                verify(w !== null, t.label + " has words")
                verify(w.x >= -0.5 && w.x + w.width <= t.width + 0.5, t.label + " words inside the tab: " + w.x + " + " + w.width + " of " + t.width + " room " + t.textRoom + " squeeze " + t.squeeze + " implicit " + t.implicitWidth + " text " + w.text)
                if (!least) { compare(t.squeeze, 0); compare(t.textRoom, -1) }
            }
        }
        // the sort words end before the keys, their words inside them; with room none is squeezed
        function test_tool_row_stops_before_its_keys() {
            setUp("bracket", "|")
            tools.width = 366; wait(50)
            const ts = sortRow.children.filter(c => c.label !== undefined)
            const last = ts[ts.length - 1]
            verify(sortRow.x + last.x + last.width <= keys.x - 8 + 0.5, "the words end at " + (sortRow.x + last.x + last.width) + ", the keys start at " + keys.x)
            for (const t of ts) {
                const w = words(t)
                verify(w !== null && w.x >= -0.5 && w.x + w.width <= t.width + 0.5, t.label + " words inside")
            }
            // the chosen one keeps its words whole
            compare(ts[0].textRoom, -1)
            verify(ts.slice(1).some(t => t.textRoom >= 0), "the others give way")
            tools.width = 900; wait(50)
            for (const t of ts) { compare(t.squeeze, 0); compare(t.textRoom, -1) }
        }
        function test_least_width_shows_every_tab_data() {
            return [{ tag: "underline |", style: "underline", sep: "|" }, { tag: "button /", style: "button", sep: "/" },
                    { tag: "bracket |", style: "bracket", sep: "|" }, { tag: "segment", style: "segment", sep: "none" },
                    { tag: "pill", style: "pill", sep: "none" }, { tag: "filled", style: "filled", sep: "none" }]
        }
        function test_least_width_shows_every_tab(data) {
            setUp(data.style, data.sep)
            bar.width = 382; wait(50)
            verify(bar.implicitWidth > bar.width, "the row is wider than the least window: " + bar.implicitWidth)
            check(true)
            bar.width = 900; wait(50)
            check(false)
            bar.width = 382; wait(50)
            // the natural width does not follow the squeeze
            verify(bar.implicitWidth > bar.width)
        }
    }
}
