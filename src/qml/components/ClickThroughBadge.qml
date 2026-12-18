import QtQuick
import ".."

Item {
    id: badge
    readonly property string themeScope: "window.unlock"
    readonly property string themeLabel: "Click-through lock"
    signal released()
    readonly property string look: Theme.lockStyle
    width: look === "button" ? Theme.titleBtn : look === "pill" ? Theme.ctl(30)
         : look === "tab" ? Theme.ctl(44) : Theme.ctl(22)
    height: look === "button" ? Theme.titleBtnH : look === "pill" ? Theme.ctl(30)
          : look === "tab" ? Theme.ctl(18) : Theme.ctl(22)
    HoverHandler { id: hover }
    TapHandler { onTapped: badge.released() }

    Item {
        anchors.fill: parent
        opacity: hover.hovered ? 1 : 0
        Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
        Icon {
            visible: badge.look === "glyph"
            anchors.centerIn: parent
            name: "lock"; size: Theme.glyph(14); ink: "textDim"
        }
        IconButton {
            visible: badge.look === "button"
            anchors.centerIn: parent
            name: "lock"; size: Theme.glyph(13)
            ink: "titleGlyphHover"
            face: "title"
            framed: Theme.titleButtons === "button"
            hovered: true
            frameWidth: Theme.titleBtn; frameHeight: Theme.titleBtnH
        }
        Rectangle {
            visible: badge.look === "pill" || badge.look === "tab"
            anchors.fill: parent
            radius: Theme.pill(height / 2)
            color: Qt.rgba(0, 0, 0, 0.35)
            Icon { anchors.centerIn: parent; name: "lock"
                   size: Theme.glyph(badge.look === "tab" ? 12 : 16); ink: "text" }
        }
    }
}
