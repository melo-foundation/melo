import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The menu window has its rows' height when it is shown, before the Column lays out:
// on a theme with no menu inset a Column-sized window would be 0 high, and Wayland would end melo.
Item {
    id: root
    width: 400; height: 300

    ContextMenu { id: cm }

    TestCase {
        name: "ContextMenuSize"
        when: windowShown
        function cleanup() { cm.close() }
        readonly property real pads: cm.pad("top") + cm.pad("bottom")

        function test_shown_at_its_rows_height() {
            cm.open(10, 10, [{ label: "One", act: () => {} }, { label: "Two", rule: true, act: () => {} },
                             { label: "Three", act: () => {} }])
            const w = cm.menuItem.Window.window
            compare(w.visible, true)
            compare(w.height, 3 * cm.rowH + Theme.gap(5) + pads)
            verify(w.width > 0)
        }

        function test_no_rows_no_menu() {
            cm.open(10, 10, [])
            verify(!cm.visible)
            verify(!cm.menuItem.Window.window.visible)
        }
    }
}
