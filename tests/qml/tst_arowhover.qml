import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// A row stays hovered while the pointer is over its own controls, so a tint
// row keeps its places outlined over its swatch and its ▾.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_arowhover.qml
Item {
    id: root
    width: 400; height: 200

    ARow {
        id: row
        y: 20; width: 300
        label: "Ink"; value: "73 places"
        controlWidth: 80
        Row {
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            spacing: 4
            Rectangle {
                id: swatch
                width: 40; height: 20
                MouseArea { id: swatchMa; anchors.fill: parent; hoverEnabled: true }
            }
            PushButton { id: btn; width: 22; height: 22; pad: 0; label: "▾" }
        }
    }

    TestCase {
        name: "ARowHover"
        when: windowShown
        function test_hover_holds_over_the_controls() {
            mouseMove(root, 380, 190)
            tryCompare(row, "hovered", false)
            mouseMove(row, 20, row.height / 2)
            tryCompare(row, "hovered", true)
            const p = swatch.mapToItem(root, swatch.width / 2, swatch.height / 2)
            mouseMove(root, p.x, p.y)
            tryCompare(swatchMa, "containsMouse", true)
            compare(row.hovered, true)
            const q = btn.mapToItem(root, btn.width / 2, btn.height / 2)
            mouseMove(root, q.x, q.y)
            wait(50)
            compare(row.hovered, true)
            mouseMove(root, 380, 190)
            tryCompare(row, "hovered", false)
        }
        // the hover face follows the same hover
        function test_the_face_shows_over_a_control() {
            const p = swatch.mapToItem(root, swatch.width / 2, swatch.height / 2)
            mouseMove(root, p.x, p.y)
            tryCompare(row, "hovered", true)
            let face = null
            for (const c of row.children) if (c.objectName === "aRowFace") face = c
            compare(face.role, "hover")
        }
        function test_right_click_still_asks_for_reset() {
            let from = null
            row.resetRequested.connect(f => from = f)
            mouseClick(row, 20, row.height / 2, Qt.RightButton)
            compare(from, row)
        }
    }
}
