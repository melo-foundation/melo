import QtQuick
import ".."

Item {
    id: rk
    property string themeScope
    readonly property string themeElement: "button"
    property string name: "refresh"
    property bool on: true
    signal clicked()
    readonly property bool words: Theme.toolButtons === "text"
    property real cellH: 0
    readonly property bool cell: cellH > 0
    readonly property real wordW: word.item ? (word.item as Item).implicitWidth : 0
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
        width: rk.cell ? rk.cellH : Math.max(Theme.ctl(28), height); radius: rk.cell ? 0 : Theme.pill(height / 2)
        height: rk.cell ? rk.cellH : implicitHeight
        borderWidth: rk.cell ? Theme.gridRule : link ? 0 : primary ? (primaryEdge.length > 0 ? 1 : 0) : 1
        glyph: "refresh"; label: "Refresh"; fontSize: 12; round: true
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
