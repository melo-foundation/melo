import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Edit appearance from the mini player: the editor opens there, and a pick in
// a player bar selects the slot that bar draws.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_editappearance.qml
// ctest: melo stubs
Item {
    id: root
    width: 200; height: 100

    TestCase {
        name: "EditAppearance"
        when: windowShown

        property var main: null
        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
        }
        function cleanupTestCase() { if (main) main.destroy() }
        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function barNamed(name) {
            for (const o of [main].concat(main.data)) {
                if (!o || o.contentItem === undefined) continue
                const b = find(o.contentItem, name)
                if (b) return { bar: b, win: o }
            }
            return null
        }
        function editor() {
            for (const o of main.data)
                if (o instanceof Loader && o.item && o.item.objectName === "themeEditor") return o.item
            return null
        }

        function test_mini_stays_mini_and_picks_the_mini_slot() {
            main.miniPlayer = true
            main.editAppearance()
            verify(main.miniPlayer, "left the mini player")
            let ed = editor()
            verify(ed !== null, "no editor")
            verify(ed.visible, "editor hidden")
            compare(ed.slot, "barMain")

            const mini = barNamed("miniBar")
            verify(mini !== null, "no mini bar")
            ThemeEdit.pick(mini.bar, mini.win)
            compare(ed.slot, "barMini")

            // closed and opened again, as Settings' Edit… does: the pick, and its slot, stay
            ed.visible = false
            tryVerify(() => editor() === null)
            main.editAppearance()
            verify(main.miniPlayer, "left the mini player")
            ed = editor()
            verify(ed !== null && ed.visible, "editor not reopened")
            compare(ed.slot, "barMini")

            main.miniPlayer = false
            const full = barNamed("playerBar")
            verify(full !== null, "no main bar")
            compare(full.bar.layout.split(":")[0], "barMain")
            ThemeEdit.pick(full.bar, main)
            compare(ed.slot, "barMain")
            ThemeEdit.clear()
            ed.visible = false
        }
    }
}
