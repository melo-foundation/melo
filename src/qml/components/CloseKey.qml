import QtQuick
import ".."

// A detached window's close: the main window's glyph, frame and press, or its word
Item {
    id: key
    property string themeScope
    readonly property string themeLabel: "Close"
    signal clicked()
    anchors.right: parent.right
    // on whole pixels, as the main window's buttons are
    y: Math.round((parent.height - height + Theme.inset("title", "top") - Theme.inset("title", "bottom")) / 2)
    width: Theme.windowButtons === "text" ? (word.item ? (word.item as TextKey).implicitWidth : 0)
         : Theme.windowButtons === "button" ? Theme.titleBtn : Theme.ctl(26)
    height: Theme.windowButtons === "button" && Number(Theme.ts.titleButtonSize) > 0 ? Theme.titleBtn : Theme.ctl(20)
    IconButton {
        visible: Theme.windowButtons !== "text"
        anchors.centerIn: parent; name: "close"; size: Theme.glyph(13)
        ink: ma.containsMouse ? "closeHover" : "close"
        face: "close"; framed: Theme.windowButtons === "button"
        hovered: ma.containsMouse; pressed: ma.pressed
        frameWidth: Theme.titleBtn; frameHeight: Theme.titleBtnH }
    Loader {
        id: word
        active: Theme.windowButtons === "text"
        anchors.centerIn: parent
        sourceComponent: TextKey { word: Theme.windowWord("close", qsTr("close")); ink: ma.containsMouse ? "closeHover" : "close"
                                   pressed: ma.pressed; fontSize: Theme.titleFontSize }
    }
    MouseArea { id: ma; anchors.fill: parent; hoverEnabled: true; onClicked: key.clicked() }
}
