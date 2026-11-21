import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A checklist's rows keep the list open and show the new ticks; a plain row
// closes it as a dropdown does.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }
    property var ticked: ["b"]
    property int plain: 0
    function rows() {
        const out = ["a", "b", "c"].map((k) => ({ label: k, check: root.ticked.indexOf(k) >= 0, keep: true,
            act: () => { root.ticked = root.ticked.indexOf(k) >= 0 ? root.ticked.filter((x) => x !== k) : root.ticked.concat([k]) } }))
        out.push({ label: "Done", rule: true, act: () => root.plain++ })
        return out
    }
    function ticks() { return dm.actions.filter((a) => a.check === true).map((a) => a.label).join(",") }

    TestCase {
        name: "MenuKeep"
        when: windowShown
        function init() { root.ticked = ["b"]; root.plain = 0 }
        function cleanup() { dm.close() }

        function test_ticking_two_in_one_opening() {
            dm.openAt(root.Window.window, 0, 40, root.rows(), null); dm.rowsOf = root.rows
            verify(dm.visible)
            dm.activate(0)
            verify(dm.visible, "a checklist row leaves the list open")
            compare(root.ticks(), "a,b")
            dm.activate(1)
            verify(dm.visible)
            compare(root.ticks(), "a")
            compare(root.ticked, ["a"])
        }

        function test_a_plain_row_closes_it() {
            dm.openAt(root.Window.window, 0, 40, root.rows(), null); dm.rowsOf = root.rows
            dm.activate(3)
            verify(!dm.visible)
            compare(root.plain, 1)
        }

        function test_a_single_choice_list_still_closes_on_pick() {
            let picked = ""
            dm.openAt(root.Window.window, 0, 40, [{ label: "x", check: true, act: () => picked = "x" },
                                                  { label: "y", act: () => picked = "y" }], null)
            dm.activate(1)
            verify(!dm.visible)
            compare(picked, "y")
            compare(dm.rowsOf, null)
        }
    }
}
