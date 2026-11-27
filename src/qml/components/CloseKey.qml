import QtQuick
import ".."

// A detached window's close: the main window's glyph, frame and press, or its word
Item {
    id: key
    property string themeScope
    readonly property string themeLabel: "Close"
    signal clicked()
    anchors.right: parent.right
    // headerGrid: a cell of the title bar's height, its rule on the left (titleButtonBorder)
    readonly property bool grid: Theme.headerGrid
    readonly property real ownW: Theme.windowButtons === "text" ? (word.item ? (word.item as TextKey).implicitWidth : 0)
         : Theme.windowButtons === "button" ? Theme.titleBtn : Theme.ctl(26)
    // on whole pixels, as the main window's buttons are
    y: grid ? 0 : Math.round((parent.height - height + Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2)
    width: grid ? Theme.gridRule + (Theme.windowButtons === "text" ? ownW + 2 * Theme.ctl(9) : Math.max(ownW, parent.height + Theme.ctl(6))) : ownW
    height: grid ? parent.height : Theme.windowButtons === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
    Rectangle {
        visible: key.grid
        width: Theme.gridRule; height: parent.height
        color: Theme.roleColour(Theme.scoped("titleButtonBorder", key))
    }
    Surface {
        visible: key.grid
        x: Theme.gridRule; width: parent.width - x; height: parent.height
        role: visible && (ma.containsMouse || ma.pressed) ? Theme.faceOf("close", ma.containsMouse, ma.pressed, false) : ""
    }
    IconButton {
        visible: Theme.windowButtons !== "text"
        anchors.centerIn: parent; name: "close"; size: Theme.glyph(13)
        anchors.horizontalCenterOffset: key.grid ? Theme.gridRule / 2 : 0
        ink: ma.containsMouse ? "closeHover" : "close"
        face: "close"; framed: Theme.windowButtons === "button" && !key.grid
        hovered: ma.containsMouse; pressed: ma.pressed
        frameWidth: Theme.titleBtn; frameHeight: Theme.titleBtnH }
    Loader {
        id: word
        active: Theme.windowButtons === "text"
        anchors.centerIn: parent
        anchors.horizontalCenterOffset: key.grid ? Theme.gridRule / 2 : 0
        sourceComponent: TextKey { word: Theme.windowWord("close", qsTr("close")); ink: ma.containsMouse ? "closeHover" : "close"
                                   pressed: ma.pressed; fontSize: Theme.titleFontSize }
    }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; onClicked: key.clicked() }
}
