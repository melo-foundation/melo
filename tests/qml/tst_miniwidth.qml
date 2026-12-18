import QtQuick
import QtTest
import "../../src/qml"

// ctest: melo stubs
Item {
    width: 200; height: 100

    TestCase {
        name: "MiniWidth"
        when: windowShown

        property var main: null
        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
        }
        function cleanupTestCase() { if (main) main.destroy() }
        function miniWin() {
            for (const o of main.data) if (o && o.title === "melo-mini") return o
            return null
        }
        function test_the_mini_player_is_no_narrower_than_the_full_window() {
            const w = miniWin()
            verify(w !== null, "the mini window")
            verify(!main.miniPlayer)
            verify(main.minimumWidth > 0, "the full window has a least width")
            compare(w.minimumWidth, main.minimumWidth)
        }
    }
}
