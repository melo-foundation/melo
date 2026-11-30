import QtQuick
import ".."

// A detached window's close: the main window's glyph, frame and press, or its word
Item {
    id: key
    property string themeScope
    readonly property string themeLabel: "Close"
    readonly property bool titleBand: true
    signal clicked()
    anchors.right: parent.right
    // headerGrid: a cell of the band's height (above its rules), its rule on the left (titleButtonBorder)
    readonly property bool grid: Theme.headerGrid
    readonly property real ownW: Theme.windowButtons === "text" ? (word.item ? (word.item as TextKey).implicitWidth : 0)
         : Theme.windowButtons === "button" ? Theme.titleBtn : Theme.ctl(26)
    // on whole pixels, as the main window's buttons are
    y: grid ? 0 : Math.round((parent.height - height + Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2)
    // the theme's close cell (Theme.closeCellW), as the main window's close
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
        // a cell: centred in what is right of its rule, unrounded, as the main window's keys
        x: key.grid ? Theme.gridRule + (key.width - Theme.gridRule - width) / 2 : 0
        y: key.grid ? (key.height - height) / 2 : 0
        name: "close"; size: key.grid ? Theme.cellGlyph("close", key.height, 13) : Theme.glyph(13)
        ink: ma.containsMouse ? "closeHover" : "close"
        face: "close"; framed: Theme.windowButtons === "button" && !key.grid
        hovered: ma.containsMouse; pressed: key.down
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
    // held only while the pointer is on it: dragged off, face and ink rest together
    readonly property bool down: ma.pressed && ma.containsMouse
}
