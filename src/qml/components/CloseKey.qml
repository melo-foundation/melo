import QtQuick
import ".."

Item {
    id: key
    property string themeScope
    readonly property string themeLabel: "Close"
    readonly property bool titleBand: true
    signal clicked()
    activeFocusOnTab: true
    Keys.onPressed: (e) => {
        if (e.key !== Qt.Key_Space && e.key !== Qt.Key_Return && e.key !== Qt.Key_Enter) return
        if (e.isAutoRepeat || e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        e.accepted = true; key.clicked()
    }
    anchors.right: parent.right
    readonly property bool grid: Theme.headerGrid
    readonly property real ownW: Theme.windowButtons === "text" ? (word.item ? (word.item as TextKey).implicitWidth : 0)
         : Theme.windowButtons === "button" ? Theme.titleBtn : Theme.ctl(26)
    y: grid ? 0 : Math.round((parent.height - height + Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2)
    width: grid ? (Theme.closeCellW > 0 ? Theme.closeCellW : Theme.gridRule + ownW + 2 * Theme.ctl(9)) : ownW
    height: grid ? Theme.titleBarH : Theme.windowButtons === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
    Rectangle {
        visible: key.grid
        width: Theme.gridRule; height: parent.height
        color: Theme.roleColour(Theme.scoped("titleButtonBorder", key))
    }
    Surface {
        visible: key.grid
        x: Theme.gridRule; width: parent.width - x; height: parent.height
        role: visible && (ma.containsMouse || key.down) ? Theme.faceOf("close", ma.containsMouse, key.down, false) : ""
    }
    IconButton {
        visible: Theme.windowButtons !== "text"
        anchors.centerIn: key.grid ? undefined : parent
        x: key.grid ? Theme.gridRule + (key.width - Theme.gridRule - width) / 2 : 0
        y: key.grid ? (key.height - height) / 2 : 0
        name: "close"; size: key.grid ? Theme.cellGlyph("close", key.height, 13) : Theme.glyph(13)
        ink: ma.containsMouse ? "closeHover" : "close"
        face: "close"; framed: Theme.windowButtons === "button" && !key.grid
        hovered: ma.containsMouse; pressed: key.down; focused: key.activeFocus
        frameWidth: Theme.titleBtn; frameHeight: Theme.titleBtnH }
    Loader {
        id: word
        active: Theme.windowButtons === "text"
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: key.grid ? Theme.gridRule / 2 : 0
        sourceComponent: TextKey { word: Theme.windowWord("close", qsTr("close")); ink: ma.containsMouse ? "closeHover" : "close"
                                   pressed: key.down; fontSize: Theme.titleFontSize }
    }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; onClicked: key.clicked() }
    readonly property bool down: ma.pressed && ma.containsMouse
}
