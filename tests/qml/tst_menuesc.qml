import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Esc closes an open dropdown and leaves the window under it open; the next
// Esc is that window's. A window's Esc is its own while it has the keys, though
// Qt counts every window of a transient family active.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }
    property int hostEsc: 0
    // gated as melo's windows gate theirs
    Shortcut { sequence: "Escape"; enabled: root.Window.window !== null && root.Window.window.contentItem.focus
               onActivated: root.hostEsc++ }

    // as on a desktop, the open menu is the window keys go to
    function open() {
        dm.openAt(root.Window.window, 0, 40, root.rows(5), null)
        dm.requestActivate()
    }

    // two windows of the test window's family, both shown
    property int aEsc: 0
    property int bEsc: 0
    MeloWindow { id: wa; width: 200; height: 150; onCloseRequested: root.aEsc++ }
    MeloWindow { id: wb; width: 200; height: 150; onCloseRequested: root.bEsc++ }

    function rows(n) {
        const out = []
        for (let i = 0; i < n; ++i) out.push({ label: "Entry " + i, check: i === 1, act: () => {} })
        return out
    }

    TestCase {
        name: "MenuEsc"
        when: windowShown
        function hostKeys() { return root.Window.window.contentItem.focus }
        function init() {
            root.hostEsc = 0; root.aEsc = 0; root.bEsc = 0
            root.Window.window.requestActivate()
            tryVerify(hostKeys, 1000)
        }
        function cleanup() { dm.close(); wa.visible = false; wb.visible = false }

        function test_a_window_s_esc_is_its_own() {
            wa.visible = true; wb.visible = true
            wb.requestActivate()
            tryVerify(() => wb.contentItem.focus, 1000)
            verify(wa.active && root.Window.window.active, "Qt calls the whole family active")
            keyClick(Qt.Key_Escape)
            compare(root.bEsc, 1)
            compare(root.aEsc, 0)
            compare(root.hostEsc, 0)
        }

        function test_a_menu_over_a_window_closes_first() {
            wa.visible = true
            wa.requestActivate()
            tryVerify(() => wa.contentItem.focus, 1000)
            dm.openAt(wa, 0, 40, root.rows(5), null)
            dm.requestActivate()
            tryVerify(() => !wa.contentItem.focus, 1000)
            keyClick(Qt.Key_Escape)
            tryVerify(() => !dm.visible, 1000)
            compare(root.aEsc, 0)
            wa.requestActivate()
            tryVerify(() => wa.contentItem.focus, 1000)
            keyClick(Qt.Key_Escape)
            compare(root.aEsc, 1)
        }

        function test_esc_closes_only_the_menu() {
            root.open()
            verify(dm.visible)
            tryVerify(() => !hostKeys(), 1000, "the menu has the keys")
            keyClick(Qt.Key_Escape)
            tryVerify(() => !dm.visible, 1000, "Esc closes the menu")
            compare(root.hostEsc, 0, "the window under it keeps its Esc")
        }

        function test_the_next_esc_is_the_window_s() {
            root.open()
            tryVerify(() => !hostKeys(), 1000)
            keyClick(Qt.Key_Escape)
            tryVerify(() => !dm.visible, 1000)
            root.Window.window.requestActivate()
            tryVerify(hostKeys, 1000)
            keyClick(Qt.Key_Escape)
            compare(root.hostEsc, 1)
        }

        function test_other_keys_still_reach_the_menu() {
            root.open()
            tryVerify(() => !hostKeys(), 1000)
            compare(dm.hi, 1)
            keyClick(Qt.Key_Down)
            compare(dm.hi, 2)
            verify(dm.visible)
            compare(root.hostEsc, 0)
        }
    }
}
