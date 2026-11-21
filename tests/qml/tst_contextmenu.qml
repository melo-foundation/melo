import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Right-click stack regression test: focused TextInput + the z:940
// focus-clear overlay + a row MouseArea + the real ContextMenu component.
// Guards the visibility-deadlock bug (layer bound to child's read-back
// visibility could never open).
Item {
    id: root
    width: 400; height: 300

    property bool actFired: false
    property point lastOpen: Qt.point(-1, -1)
    property int lastRow: 0

    TextInput { id: input; x: 10; y: 10; width: 100; height: 20; color: "white" }

    Rectangle {
        id: row
        x: 10; y: 60; width: 300; height: 40; color: "#222222"
        MouseArea {
            id: rowMa
            anchors.fill: parent
            hoverEnabled: true
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            onClicked: (m) => {
                if (m.button === Qt.RightButton) {
                    const p = rowMa.mapToItem(null, m.x, m.y)
                    root.lastOpen = Qt.point(p.x, p.y)
                    root.lastRow = 1
                    cm.open(p.x, p.y, [
                        { label: "Play", act: () => root.actFired = true },
                        { label: "Other", act: () => {} },
                    ])
                }
            }
        }
    }

    Rectangle {
        id: row2
        x: 10; y: 110; width: 300; height: 40; color: "#333333"
        MouseArea {
            id: row2Ma
            anchors.fill: parent
            hoverEnabled: true
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            onClicked: (m) => {
                if (m.button === Qt.RightButton) {
                    const p = row2Ma.mapToItem(null, m.x, m.y)
                    root.lastOpen = Qt.point(p.x, p.y)
                    root.lastRow = 2
                    cm.open(p.x, p.y, [
                        { label: "Queue", act: () => {} },
                    ])
                }
            }
        }
    }

    // the focus-clear overlay from Main.qml, verbatim behavior
    MouseArea {
        anchors.fill: parent
        z: 940
        enabled: input.activeFocus
        acceptedButtons: Qt.AllButtons
        onPressed: (m) => {
            if (!(m.x >= input.x && m.x <= input.x + input.width
                  && m.y >= input.y && m.y <= input.y + input.height))
                input.focus = false
            m.accepted = false
        }
    }

    // stands in for UiActivity.windowPressed, which qmltestrunner does not have
    QtObject { id: pressSource; signal windowPressed(var window) }
    MouseArea {
        anchors.fill: parent
        z: 2000
        acceptedButtons: Qt.AllButtons
        onPressed: (m) => { pressSource.windowPressed(root.Window.window); m.accepted = false }
    }

    ContextMenu { id: cm; presses: pressSource }

    TestCase {
        name: "RightClickMenu"
        when: windowShown

        function test_a_rightclick_no_focus() {
            mouseClick(row, 20, 20, Qt.RightButton)
            wait(30)
            verify(root.lastOpen.x > 0, "row handler ran: " + root.lastOpen)
            verify(cm.visible, "menu opened (no focus in play)")
            // the menu is a separate popup window; click the first item
            // (Play) directly on the popup's box: margins 4 + row 0 mid (~14)
            mouseClick(cm.menuItem, cm.menuItem.width / 2, 4 + 14, Qt.LeftButton)
            wait(30)
            verify(root.actFired, "action fired")
            verify(!cm.visible, "menu closed after action")
        }

        function test_b_rightclick_while_input_focused() {
            root.actFired = false
            // test A showed the popup window; make sure the host window is
            // active again so the input can take focus (offscreen multi-window)
            if (root.Window.window) root.Window.window.requestActivate()
            wait(30)
            mouseClick(input, 5, 5, Qt.LeftButton)
            input.forceActiveFocus()
            wait(30)
            verify(input.activeFocus, "input focused -> overlay enabled")
            mouseClick(row, 20, 20, Qt.RightButton)
            wait(30)
            verify(!input.activeFocus, "overlay cleared focus")
            verify(cm.visible, "menu opened despite overlay")
        }

        // menu open on row 1 -> ONE right-click on row 2 must reopen it
        // there (the menuLayer fall-through contract)
        function test_c_reopen_on_other_row() {
            cm.close()
            wait(30)
            mouseClick(row, 20, 20, Qt.RightButton)
            wait(30)
            verify(cm.visible, "menu open on row 1")
            compare(root.lastRow, 1)
            mouseClick(row2, 30, 20, Qt.RightButton)
            wait(50)
            verify(cm.visible, "menu reopened by a single right-click on row 2")
            compare(root.lastRow, 2)
        }

        // a bound shortcut shows at its row's right; a row with none shows nothing there, and the menu widens for it
        function test_g_keys_beside_the_label() {
            cm.close()
            cm.open(10, 10, [{ label: "Remove", keys: "Delete", act: () => {} }, { label: "Rename", act: () => {} }])
            wait(30)
            const shown = []
            function walk(it) { if (it.objectName === "menuKeys" && it.visible) shown.push(it.text); for (const c of it.children) walk(c) }
            walk(cm.menuItem)
            compare(shown, ["Delete"])
            const lab = "Remove every element of this stack"
            verify(cm.fitWidth([{ label: lab, keys: "Delete" }]) > cm.fitWidth([{ label: lab }]))
            cm.close()
        }
        // rows with and without keys, reopened with other keys, lay out without a binding loop
        function test_h_keys_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            cm.close()
            // rows built while the menu's box is hidden, then shown
            cm.menuItem.visible = false
            cm.open(10, 10, [{ label: "Rename", act: () => {} }, { label: "Remove", keys: "Delete", act: () => {} }])
            wait(30)
            cm.menuItem.visible = true
            wait(30)
            cm.close()
            cm.open(10, 10, [{ label: "Undo", keys: "Ctrl+Z", act: () => {} }, { label: "Remove", keys: "Backspace", act: () => {} },
                             { label: "Rename", act: () => {} }])
            wait(30)
            let keys = null, label = null
            function walk(it) { if (it.objectName === "menuKeys" && it.visible && !keys) keys = it; for (const c of it.children) walk(c) }
            walk(cm.menuItem)
            verify(keys !== null && keys.width > 0, "the keys show")
            cm.close()
        }
        // a right-click menu gets the window's extra entry; a picker opened by a button does not
        function test_f_picker_has_no_extra() {
            cm.close()
            cm.extraAct = () => ({ label: "Edit appearance", act: () => {} })
            cm.open(10, 10, [{ label: "One" }])
            compare(cm.menuItemCount(), 2)
            cm.close()
            cm.open(10, 10, [{ label: "One" }], undefined, undefined, true)
            compare(cm.menuItemCount(), 1)
            cm.close()
            cm.extraAct = null
        }

        // a press anywhere else in the window closes it, and reaches what is there
        function test_d_press_outside_closes() {
            mouseClick(row, 20, 20, Qt.RightButton)
            wait(30)
            verify(cm.visible, "menu open")
            pressSource.windowPressed(cm.menuItem.Window.window)
            verify(cm.visible, "a press on the menu itself leaves it open")
            mouseClick(root, 350, 250, Qt.LeftButton)
            wait(30)
            verify(!cm.visible, "a press elsewhere closes it")
        }
        // the entry under the pointer takes textOnHover; the separators menuRule (both follow
        // text and border until a theme sets them)
        function test_e_hover_ink_and_rule() {
            compare(Theme.roleParents.menuRule, "border")
            compare(Theme.menuRule, Theme.border)
            compare(Theme.textOnHover, Theme.text)
            mouseClick(row, 20, 20, Qt.RightButton)
            wait(30)
            verify(cm.visible)
            mouseMove(cm.menuItem, cm.menuItem.width / 2, 4 + 14)
            wait(30)
            function inks(it, out) { if (it.ink !== undefined && it.text === "Play") out.push(it.ink); for (const c of it.children) inks(c, out); return out }
            tryVerify(() => inks(cm.menuItem, []).indexOf("textOnHover") >= 0, 2000, "the hovered entry ink")
            cm.close()
        }
    }
}
