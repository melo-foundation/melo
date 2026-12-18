import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/likes.js" as L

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
            mouseClick(cm.menuItem, cm.menuItem.width / 2, 4 + 14, Qt.LeftButton)
            wait(30)
            verify(root.actFired, "action fired")
            verify(!cm.visible, "menu closed after action")
        }

        function test_b_rightclick_while_input_focused() {
            root.actFired = false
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
        function test_h_keys_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            cm.close()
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
        function test_i_a_liked_songs_row_unlikes() {
            cm.close()
            const t = { id: "sc:12345", source: "soundcloud" }
            const stored = { "soundcloud:sc:12345": "LIKE" }
            const calls = []
            cm.open(10, 10, L.menu(t, L.ratingOf({}, L.keyOf(t), "", null, stored), (id, r, tr) => calls.push([id, r, tr]), true))
            const texts = [], rows = []
            function walk(it) {
                if (it.objectName === "menuRow") { rows.push(it); for (const c of it.children) collect(c) }
                else for (const c of it.children) walk(c)
            }
            function collect(it) { if (it.text !== undefined && it.text.length && it.objectName === "") texts.push(it.text); for (const c of it.children) collect(c) }
            walk(cm.menuItem)
            compare(texts[0], "Remove like")
            wait(30)
            mouseClick(rows[0], rows[0].width / 2, rows[0].height - 6, Qt.LeftButton)
            wait(30)
            compare(calls.length, 1)
            compare(calls[0][0], "soundcloud:sc:12345")
            compare(calls[0][1], "INDIFFERENT")
            compare(calls[0][2], t)
            verify(!cm.visible)
        }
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
