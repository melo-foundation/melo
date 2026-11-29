import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// In a glyph set's line (glyphStyle heavy): a ruled title bar's keys at the player bar's share of
// their cell, and a menu's check at its label's cap height in the row's ink; in the line set, the keys keep their size.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_glyphfamily.qml
Item {
    id: root
    width: 700; height: 300
    TitleBar { id: title; width: 700 }
    ContextMenu { id: cm }
    DropMenu { id: dm }
    readonly property var rows: [{ label: "Keep melo above", check: true, act: () => {} }, { label: "Other", act: () => {} }]
    TestCase {
        name: "GlyphFamily"; when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() { cm.close(); dm.close(); delete Theme.ts.glyphStyle; delete Theme.ts.headerGrid; Theme.tsChanged(); wait(20) }
        function heavy() { Theme.ts.glyphStyle = { "default": "heavy", "transport": "solid" }; Theme.ts.headerGrid = true; Theme.tsChanged(); wait(50) }
        function find(it, pred) {
            if (pred(it)) return it
            for (const c of it.children) { const r = find(c, pred); if (r) return r }
            return null
        }
        function key(name) { return find(title, it => it.name === name && it.hovered !== undefined && it.size !== undefined) }
        function test_title_keys_take_the_bars_share_of_their_cell() {
            heavy()
            for (const n of ["search", "settings", "pin", "minimize", "close"]) {
                const k = key(n)
                verify(k, n)
                compare(k.size, Math.round(title.height * 0.6 / 0.75), n)
            }
        }
        function test_line_title_keys_keep_their_size() {
            compare(key("search").size, Theme.glyph(13))
        }
        function checkIn(menuRoot) { return find(menuRoot, it => it.objectName === "menuCheck" && it.visible && it.name === "check") }
        function labelOf(menuRoot, text) { return find(menuRoot, it => it.text === text && it.font !== undefined) }
        function test_menu_check_at_the_labels_cap_height_in_its_ink_data() { return [{ tag: "context" }, { tag: "drop" }] }
        function test_menu_check_at_the_labels_cap_height_in_its_ink(d) {
            heavy()
            let top
            if (d.tag === "context") { cm.open(10, 10, root.rows); top = cm.menuItem }
            else { dm.openAt(root.Window.window, 10, 10, root.rows); top = dm.contentItem }
            wait(50)
            const c = checkIn(top), l = labelOf(top, "Keep melo above")
            verify(c && l)
            const cap = Theme.capFace(Theme.fontFamily, l.font.weight).cap * l.font.pixelSize
            compare(c.size, Math.round(cap / 0.75))
            compare(c.color.toString(), l.color.toString(), "the row's ink")
        }
    }
}
