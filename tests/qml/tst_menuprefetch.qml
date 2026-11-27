import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A menu of theme pictures loads no font as it opens; the highlighted row's
// theme loads its own, one row at a time, by pointer or arrow keys.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }
    property var asked: []
    function rows() {
        return [{ label: "Modern", picture: "modern", check: true, act: () => {} },
                { label: "Concrete", picture: "concrete", act: () => {} },
                { label: "Plain", act: () => {} },
                { label: "Hi-Fi", picture: "hifi", act: () => {} }]
    }

    TestCase {
        name: "MenuPrefetch"
        when: windowShown
        function init() {
            root.asked = []
            dm.prefetch = (id) => { root.asked = root.asked.concat([id]) }
            dm.openAt(root.Window.window, 0, 40, root.rows(), null)
            verify(dm.visible)
        }
        function cleanup() { dm.close() }

        function test_opening_loads_nothing() {
            compare(root.asked, [])
        }
        function test_a_highlighted_row_loads_its_own_font() {
            dm.hi = 1            // as the pointer's hover sets it
            compare(root.asked, ["concrete"])
            dm.hi = 2            // no picture
            compare(root.asked, ["concrete"])
        }
        function test_the_arrow_keys_load_one_row_at_a_time() {
            dm.requestActivate()
            keyClick(Qt.Key_Down)
            compare(root.asked, ["concrete"])
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            compare(root.asked, ["concrete", "hifi"])
        }
    }
}
