import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A dropdown row with `sub` opens its rows beside it; a pick there closes
// both and runs, Left closes the submenu alone, and a plain row's hover closes it.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }
    property string picked: ""
    function rows() {
        return [{ label: "Plain", act: () => root.picked = "plain" },
                { label: "Colours", sub: true, rows: [{ label: "Aqua", act: () => root.picked = "aqua" },
                                                      { label: "Graphite", act: () => root.picked = "graphite" }] }]
    }
    function rowAt(menu, label) {
        for (let i = 0; i < menu.actions.length; ++i)
            if (menu.actions[i].label === label) return i
        return -1
    }

    TestCase {
        name: "DropMenuSub"
        when: windowShown
        function init() { root.picked = ""; dm.openAt(root.Window.window, 0, 40, root.rows(), null); verify(dm.visible) }
        function cleanup() { dm.close() }

        function test_the_row_opens_its_rows_beside_it() {
            dm.activate(root.rowAt(dm, "Colours"))
            verify(dm.visible, "the menu stays")
            verify(dm.sub && dm.sub.visible)
            compare(dm.sub.actions.map(a => a.label), ["Aqua", "Graphite"])
            verify(dm.sub.x >= dm.x + dm.width - 1, "beside the menu")
            compare(root.picked, "")
        }
        function test_a_pick_there_closes_both_and_runs() {
            dm.activate(root.rowAt(dm, "Colours"))
            dm.sub.activate(1)
            compare(root.picked, "graphite")
            verify(!dm.sub.visible)
            verify(!dm.visible)
        }
        function test_left_closes_the_submenu_alone() {
            dm.activate(root.rowAt(dm, "Colours"))
            dm.sub.requestActivate()
            keyClick(Qt.Key_Left)
            tryVerify(() => !dm.sub.visible)
            verify(dm.visible)
            compare(dm.subRow, -1)
        }
        function test_close_takes_the_submenu() {
            dm.activate(root.rowAt(dm, "Colours"))
            dm.close()
            verify(!dm.sub.visible)
        }
        function test_a_plain_row_in_a_menu_with_a_submenu_still_runs() {
            dm.activate(root.rowAt(dm, "Plain"))
            compare(root.picked, "plain")
            verify(!dm.visible)
        }
    }
}
