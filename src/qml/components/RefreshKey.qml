import QtQuick
import ".."

// A page's refresh: the round ↻, or its word where the theme's tool buttons are words
// (toolButtons: text), as tall as the layout words beside it.
Item {
    id: rk
    // "home.refresh", "subs.refresh": the key's own scope
    property string themeScope
    // a pick on either form is the button element
    readonly property string themeElement: "button"
    property string name: "refresh"
    property bool on: true
    signal clicked()
    readonly property bool words: Theme.toolButtons === "text"
    // a cell of a headerGrid tool row this tall: square, or its word with air, ruled at gridRule
    property real cellH: 0
    readonly property bool cell: cellH > 0
    readonly property real wordW: word.item ? (word.item as Item).implicitWidth : 0
    // px from its left edge to its word's first ink (0 as a glyph)
    property real keyInkL: 0
    property real keyInkR: 0
    readonly property real inkL: words && word.item ? ((word.item as Item).width - wordW) / 2 + keyInkL : 0
    readonly property real inkR: words && word.item ? ((word.item as Item).width - wordW) / 2 + keyInkR : 0
    implicitWidth: cell ? (words ? wordW + 2 * Theme.ctl(9) + 2 * Theme.gridRule : cellH)
                 : words ? wordW : btn.width
    implicitHeight: cell ? cellH : words ? Theme.ctl(26) : btn.height
    width: implicitWidth; height: implicitHeight

    Surface {
        visible: rk.cell && rk.words
        anchors.fill: parent
        role: visible ? Theme.faceOf("button", cellMa.containsMouse, cellMa.pressed && cellMa.containsMouse) : ""
        borderWidth: visible ? Theme.gridRule : 0
        borderRole: "border"
        MouseArea { id: cellMa; anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton }
    }

    PushButton {
        id: btn
        visible: !rk.words
        readonly property string themeScope: rk.themeScope
        intent: "pageAction"
        readonly property string themeLabel: "Refresh"
        objectName: rk.words ? "" : rk.name
        // a round one, never taller than it is wide
        // a cell's square from cellH, not the key's size: the key's size is read from this one
        width: rk.cell ? rk.cellH : Math.max(Theme.ctl(28), height); radius: rk.cell ? 0 : Theme.pill(height / 2)
        height: rk.cell ? rk.cellH : implicitHeight
        borderWidth: rk.cell ? Theme.gridRule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
        label: "↻"; fontSize: 12; round: true
        enabled: rk.on
        onClicked: rk.clicked()
    }
    Loader {
        id: word
        active: rk.words
        anchors.fill: parent
        sourceComponent: Item {
            readonly property string themeScope: rk.themeScope
            readonly property string themeLabel: "Refresh"
            objectName: rk.name
            implicitWidth: key.implicitWidth
            Binding { target: rk; property: "keyInkL"; value: key.inkL }
            Binding { target: rk; property: "keyInkR"; value: key.inkR }
            TextKey {
                id: key
                anchors.centerIn: parent
                // off the grid, the size of the chips beside it
                fontSize: Theme.headerGrid ? 12 : 11
                word: qsTr("refresh")
                ink: !rk.on ? "textFaint" : ma.containsMouse ? "textSoft" : "textDim"
                hovered: rk.on && ma.containsMouse
                pressed: ma.pressed && ma.containsMouse
            }
            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                enabled: rk.on
                onClicked: rk.clicked()
            }
        }
    }
}
