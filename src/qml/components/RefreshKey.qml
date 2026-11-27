import QtQuick
import ".."

// A page's refresh: the round ↻, or its word where the theme's tool buttons are words
// (toolButtons: text), as tall as the layout words beside it.
Item {
    id: rk
    // "home.refresh", "subs.refresh": the key's own scope
    property string themeScope
    // a pick on either form is the button element, as the round key alone was
    readonly property string themeElement: "button"
    property string name: "refresh"
    property bool on: true
    signal clicked()
    readonly property bool words: Theme.toolButtons === "text"
    // a cell of a headerGrid tool row this tall: square, or its word with air, ruled at gridRule
    property real cellH: 0
    readonly property bool cell: cellH > 0
    readonly property real wordW: word.item ? (word.item as Item).implicitWidth : 0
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
        width: rk.cell ? rk.width : Math.max(Theme.ctl(28), height); radius: rk.cell ? 0 : Theme.pill(height / 2)
        height: rk.cell ? rk.height : implicitHeight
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
            TextKey {
                id: key
                anchors.centerIn: parent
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
