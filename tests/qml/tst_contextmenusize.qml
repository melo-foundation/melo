import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The menu window has its rows' height when it is shown, before the Column lays out:
// on a theme with no menu inset a Column-sized window would be 0 high, and Wayland would end melo for it.
Item {
    id: root
    width: 400; height: 300

    ContextMenu { id: cm }
    DropMenu { id: dm }

    TestCase {
        name: "ContextMenuSize"
        when: windowShown
        function cleanup() { cm.close(); delete Theme.ts.insets; Theme.tsChanged() }
        function insets(v) { Theme.ts.insets = v; Theme.tsChanged(); wait(10) }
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

        // a theme's `insets.menu: 0` sizes the menu by its rows
        function test_no_menu_inset_keeps_the_rows_height() {
            insets({ menu: 0 })
            cm.open(10, 10, [{ label: "One", act: () => {} }])
            const w = cm.menuItem.Window.window
            compare(cm.pad("top"), 0)
            compare(w.height, cm.rowH + 2 * cm.room)
            verify(w.width > 0)
        }

        // a negative menu inset is none: it never eats into the rows
        function test_a_negative_menu_inset_is_none() {
            insets({ menu: -40 })
            compare(cm.pad("top"), 0)
            compare(dm.pad("bottom"), 0)
            cm.open(10, 10, [{ label: "One", act: () => {} }])
            compare(cm.menuItem.Window.window.height, cm.rowH + 2 * cm.room)
        }

        // a popup window is never 0 in either dimension, whatever it holds
        function test_an_empty_popup_is_never_zero() {
            insets({ menu: 0 })
            dm.actions = []
            verify(dm.height >= 1, "dropdown height " + dm.height)
            verify(dm.width >= 1)
        }
    }
}
