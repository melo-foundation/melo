import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// ctest: melo stubs
Item {
    id: root
    width: 640; height: 400
    Item {
        id: view
        width: 600; height: 300
        Item { id: content; y: 40; width: view.width - Theme.mainScrollGutter; height: 260 }
        Rectangle { id: columnRule; x: view.width - Theme.mainScrollGutter - Theme.gridRule; width: Theme.gridRule; height: view.height }
        EmptyNote { id: note; area: content; text: "Play something to build suggestions" }
        EmptyNote { id: bare; area: content; text: "No matches"; gutter: 0 }
    }

    TestCase {
        name: "EmptyBand"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { cleanup(); Theme.held = false }
        function cleanup() {
            for (const k of ["emptyText", "headerGrid", "scrollbars", "scrollbarWidth", "uiScale", "textAxis"]) delete Theme.ts[k]
            Theme.tsChanged(); wait(20)
        }
        function set(o) { for (const k in o) Theme.ts[k] = o[k]; Theme.tsChanged(); wait(30) }
        function rule(n) {
            const walk = (it) => { if (it instanceof Rectangle && it.visible && it.height <= Math.max(1, Theme.gridRule) && it.width > 100) return it
                                   for (const c of it.children) { const r = walk(c); if (r) return r } return null }
            return walk(n)
        }
        function rightOf(it) { return it.mapToItem(view, it.width, 0).x }

        function test_unset_is_centred() {
            verify(note.centred)
            compare(note.width, note.implicitWidth)
        }
        function test_band_ends_on_the_scroll_column_data() {
            return [{ tag: "block, scale 1", scale: 1 }, { tag: "block, scale 1.9", scale: 1.9 }, { tag: "block, scale 2", scale: 2 }]
        }
        function test_band_ends_on_the_scroll_column(data) {
            set({ emptyText: { place: "band", ink: "text" }, headerGrid: true, scrollbars: "block", scrollbarWidth: 6, uiScale: data.scale })
            verify(note.band)
            verify(Theme.mainScrollGutter > 0, "a block bar has a column")
            compare(note.x, 0)
            fuzzyCompare(rightOf(note), content.width, 0.001)
            const r = rule(note)
            verify(r !== null, "the band's rule")
            fuzzyCompare(rightOf(r), content.width, 0.001)
            fuzzyCompare(rightOf(r), columnRule.x + columnRule.width, 0.001)
        }
        function test_band_words_on_the_text_axis() {
            failOnWarning(/Binding loop/)
            set({ emptyText: { place: "band", ink: "text" }, headerGrid: true, textAxis: 8 })
            let words = null
            const walk = (it) => { for (const c of it.children) { if (c.text === note.text && c.font !== undefined) words = c; walk(c) } }
            walk(note)
            verify(words !== null)
            const lead = Theme.inkLead(words.font.capitalization === Font.AllUppercase ? words.text.toUpperCase() : words.text,
                                       words.font.family, words.font.weight, words.font.pixelSize)
            fuzzyCompare(words.mapToItem(view, 0, 0).x + lead, 8, 0.01)
            verify(lead > 0, "a first letter has a side bearing")
        }
        function test_no_column_runs_the_width() {
            set({ emptyText: { place: "band" }, headerGrid: true, scrollbars: "block" })
            fuzzyCompare(rightOf(bare), view.width, 0.001)
        }
    }
}
