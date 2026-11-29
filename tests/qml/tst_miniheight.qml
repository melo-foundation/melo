import QtQuick
import QtTest
import "../../src/qml"

// The mini player's window is exactly its bar: KWin is told its least and most height are the bar's, so a
// Meta + drag or a tiling rule cannot make it shorter than what it draws, and a bar that changes height
// moves both bounds, the one it passes first.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_miniheight.qml
// ctest: melo stubs
Item {
    width: 200; height: 100

    TestCase {
        name: "MiniHeight"
        when: windowShown

        property var main: null
        property var atStart: null
        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
            const w = miniWin()
            atStart = w ? { min: w.minimumHeight, max: w.maximumHeight, barH: main.barH } : null
        }
        function cleanupTestCase() { if (main) main.destroy() }
        function miniWin() {
            for (const o of main.data) if (o && o.title === "melo-mini") return o
            return null
        }
        // held from the start: unbounded, KWin shrinks it to its own 20 px floor
        function test_the_mini_window_is_held_from_the_start() {
            verify(atStart !== null, "the mini window")
            compare(atStart.max, atStart.min)
            compare(atStart.min, atStart.barH)
        }
        function test_a_bar_height_moves_both_bounds_data() {
            return [{ tag: "taller", h: 96 }, { tag: "shorter", h: 48 }, { tag: "the frame added", h: 70 }, { tag: "back", h: 64 }]
        }
        function test_a_bar_height_moves_both_bounds(d) {
            const w = miniWin()
            const seen = []
            const note = () => seen.push([w.minimumHeight, w.maximumHeight])
            w.minimumHeightChanged.connect(note); w.maximumHeightChanged.connect(note)
            main.fitMiniHeight(d.h)
            w.minimumHeightChanged.disconnect(note); w.maximumHeightChanged.disconnect(note)
            compare(w.minimumHeight, d.h)
            compare(w.maximumHeight, d.h)
            for (const s of seen) verify(s[0] <= s[1], "least above most on the way: " + s)
        }
    }
}
