import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A ruled key held and dragged off: as a native button, its pressed look lasts only while the pointer
// is on it; off it, face and glyph are back at rest together, and a release there does not fire.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_keypress.qml
Item {
    id: root
    width: 300; height: 120
    CloseKey { id: close; x: 100; y: 20; width: 33; height: 24 }
    LayoutToggle { id: toggle; x: 10; y: 60 }
    SignalSpy { id: closed; target: close; signalName: "clicked" }
    TestCase {
        name: "KeyPress"; when: windowShown
        function initTestCase() { Theme.held = true; Theme.ts.headerGrid = true; Theme.tsChanged(); wait(30) }
        function cleanupTestCase() { delete Theme.ts.headerGrid; Theme.tsChanged(); Theme.held = false }
        function faceOf(it) { for (const c of it.children) if (c.role !== undefined && c.visible) return c.role; return "" }
        function glyphOf(it) {
            let g = null
            const walk = (n) => { for (const c of n.children) { if (c.pressed !== undefined && c.hovered !== undefined && c.name !== undefined) g = c; walk(c) } }
            walk(it); return g
        }
        function test_close_held_and_dragged_off() {
            const g = glyphOf(close)
            verify(g !== null)
            const rest = faceOf(close)
            mousePress(close, 16, 12)
            verify(g.pressed, "held on the key")
            const held = faceOf(close)
            verify(held !== rest, "a held face")
            // off the key, still holding
            mouseMove(root, 250, 110)

            compare(g.pressed, false)
            compare(g.hovered, false)
            compare(faceOf(close), rest, "the face is back at rest with the glyph")
            // back on: held again
            mouseMove(close, 16, 12)
            verify(g.pressed, "held again on the key")
            // off again and let go: nothing fires
            mouseMove(root, 250, 110)
            mouseRelease(root, 250, 110)
            compare(closed.count, 0)
        }
        function test_layout_key_held_and_dragged_off() {
            let key = null
            const walk = (n) => { for (const c of n.children) { if (c.objectName === "layout-list") key = c; walk(c) } }
            walk(toggle)
            verify(key !== null)
            const g = glyphOf(key)
            const rest = key.role
            mousePress(key, key.width / 2, key.height / 2)
            mouseMove(root, 290, 5)
            compare(key.role, rest, "the face rests off the key")
            if (g) compare(g.pressed === undefined ? false : g.pressed, false)
            mouseRelease(root, 290, 5)
        }
    }
}
