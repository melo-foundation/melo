import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// A name prompt with a Mode row: Light or Dark, the one given marked, and the
// one marked at Save handed back with the name.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_choicemode.qml
Item {
    id: root
    width: 600; height: 400
    property var got: []
    ChoiceDialog { id: choice }

    TestCase {
        name: "ChoiceMode"
        when: windowShown
        function init() { root.got = [] }
        function find(item, name) {
            if (item.objectName === name) return item
            for (const c of item.children) { const f = find(c, name); if (f) return f }
            return null
        }

        function test_mode_row_only_when_asked() {
            choice.prompt("Save as", "Mine", (n, m) => root.got = [n, m])
            verify(!find(choice, "choiceMode").parent.visible)
            choice.cancel()
            compare(root.got, [null, ""])
        }
        function test_the_mode_marked_is_saved() {
            choice.promptMode("Save colours", "Midnight 2", "dark", (n, m) => root.got = [n, m])
            const seg = find(choice, "choiceMode")
            verify(seg.parent.visible)
            compare(seg.value, "dark")
            verify(find(seg, "choiceMode:light"))
            // the dialog is a window of its own: a synthetic click misses it under the GL backend
            seg.picked("light")
            compare(seg.value, "light")
            choice.accept()
            compare(root.got, ["Midnight 2", "light"])
        }
        function test_cancel_hands_back_no_name() {
            choice.promptMode("Save colours", "X", "light", (n, m) => root.got = [n, m])
            choice.cancel()
            compare(root.got[0], null)
        }
    }
}
