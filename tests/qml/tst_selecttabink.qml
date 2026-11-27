import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 240; height: 100
    SelectTab { id: tab; width: 180; height: 30; label: "Example"; active: true }
    TestCase {
        name: "SelectTabInk"
        when: windowShown
        property var original: ({})
        function initTestCase() { failOnWarning(/.*/); Theme.held = true }
        function init() {
            original = Object.assign({}, Theme.p)
            Theme.p.text = "#263246"
            Theme.p.textOnAccent = "#fffaf0"
            Theme.p.textOnSelected = "#173829"
            Theme.p.textOnActive = "#512843"
            Theme.pChanged()
        }
        function cleanup() {
            for (const key in Theme.p) delete Theme.p[key]
            Object.assign(Theme.p, original)
            Theme.pChanged()
        }
        function cleanupTestCase() { Theme.held = false }
        function test_active_ink_data() {
            return [
                { tag: "segment", style: "segment", ink: "textOnAccent" },
                { tag: "filled", style: "filled", ink: "textOnSelected" },
                { tag: "pill", style: "pill", ink: "textOnSelected" },
                { tag: "underline", style: "underline", ink: "text" },
                { tag: "button", style: "button", ink: "textOnActive" }
            ]
        }
        function test_active_ink(data) {
            tab.style = data.style
            wait(10)
            let label = null
            for (const child of tab.children) if (child.text === "Example") label = child
            verify(label !== null)
            compare(label.ink, data.ink)
            compare(label.color, Qt.color(Theme.p[data.ink]))
            // A light accent on a dark page must reverse the ink as well.
            Theme.p.text = "#eaf4ff"
            Theme.p.textOnAccent = "#092518"
            Theme.pChanged()
            wait(10)
            compare(label.color, Qt.color(Theme.p[data.ink]))
        }
        // tabPad: the label's padding a side, both or each; below 0 the style's own
        function test_tab_pad() {
            tab.style = "underline"; wait(10)
            const own = tab.implicitWidth
            Theme.ts.tabPad = 20; Theme.tsChanged(); wait(10)
            compare(tab.padL, 20); compare(tab.padR, 20)
            compare(tab.implicitWidth, own - 32 + 40)
            Theme.ts.tabPad = ({ left: 30, right: 6 }); Theme.tsChanged(); wait(10)
            compare(tab.implicitWidth, own - 32 + 36)
            compare(tab.padL - tab.padR, 24)
            Theme.ts.tabPad = -1; Theme.tsChanged(); wait(10)
            compare(tab.implicitWidth, own)
            delete Theme.ts.tabPad; Theme.tsChanged()
        }
        // the underline: 2 px, the tab's width, square until the theme sizes it
        function test_tab_line_geometry() {
            tab.style = "underline"; wait(10)
            let line = null
            for (const c of tab.children) if (c.role === "tabLine") line = c
            verify(line !== null && line.visible)
            compare(line.height, 2); compare(line.x, 0); compare(line.width, 180); compare(line.radius, 0)
            compare(line.y, 28)
            Theme.ts.tabLineHeight = 3; Theme.ts.tabLineInset = 8; Theme.ts.tabLineRadius = 2; Theme.tsChanged(); wait(10)
            compare(line.height, 3); compare(line.x, 8); compare(line.width, 164); compare(line.radius, 2)
            compare(line.y, 27)
            Theme.ts.tabLineHeight = 9; Theme.ts.tabLineInset = 40; Theme.ts.tabLineRadius = 5; Theme.tsChanged(); wait(10)
            compare(line.height, 6); compare(line.x, 24); compare(line.radius, 3)
            for (const k of ["tabLineHeight", "tabLineInset", "tabLineRadius"]) delete Theme.ts[k]
            Theme.tsChanged()
        }
    }
}
