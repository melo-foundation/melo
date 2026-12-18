import QtQuick
import ".."
import "../.."

Item {
    id: tbtn
    property string which: "play"
    property bool disc: false
    property string role: "accent"
    property string hoverRole: hoverOf(role)
    property string pressRole: pressOf(role)
    function hoverOf(r) {
        const own = r + "Hover", derived = "~" + own
        return Theme.resolves(own) ? own : Theme.p[derived] !== undefined ? derived : r
    }
    function pressOf(r) {
        return r === "accent" ? "accentPress" : Theme.p[r + "Press"] !== undefined ? r + "Press" : hoverOf(r)
    }
    readonly property string discRole: tbtn.held && Theme.pressStyle !== "none" ? tbtn.pressRole
                                     : tbtn.hovered ? tbtn.hoverRole : tbtn.role
    property string glyphInk: ""
    readonly property string discInk: !disc ? "" : Theme.chainOf(role).indexOf("accent") >= 0
                                      || Theme.scoped("textOnAccent", tbtn) !== "textOnAccent" ? "textOnAccent" : "textOnButton"
    property int size: Theme.ctl(28)
    property int glyphSize: Math.round(size * 0.62)
    readonly property bool play: which === "play"
    readonly property string glyph: play ? (PlayerState.isPlaying ? "pause" : "play") : which
    readonly property bool enabled_: PlayerState.hasTrack
    readonly property string a11yName: which === "prev" ? "Previous track"
                                     : which === "next" ? "Next track"
                                     : PlayerState.isPlaying ? "Pause" : "Play"
    property real pillW: 0
    property real pillH: 0
    implicitWidth: pillW > 0 ? pillW : play && disc ? size + Math.round(size * 0.28) : size
    implicitHeight: pillH > 0 ? pillH : pillW > 0 && !disc ? size : implicitWidth
    activeFocusOnTab: enabled_
    Accessible.role: Accessible.Button
    Accessible.name: tbtn.a11yName
    Accessible.description: tbtn.a11yName
    Accessible.onPressAction: if (tbtn.enabled_) tbtn.press()
    Keys.onPressed: (e) => {
        if (!tbtn.enabled_) return
        if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) { tbtn.press(); e.accepted = true }
    }
    function press() {
        if (which === "prev") Player.previous()
        else if (which === "next") Player.next()
        else Player.togglePlay()
    }
    readonly property bool hovered: enabled_ && bma.containsMouse
    readonly property bool held: enabled_ && bma.pressed && bma.containsMouse
    Surface {
        anchors.fill: parent
        radius: Math.min(width, height) / 2
        visible: tbtn.disc
        role: tbtn.discRole
        FaceFade on color {}
    }
    IconButton {
        id: glyphBtn
        objectName: "transportButton"
        barCell: true
        anchors.centerIn: parent
        name: tbtn.glyph
        size: tbtn.disc ? tbtn.glyphSize + 2 : tbtn.glyphSize
        ink: tbtn.disc ? (tbtn.glyphInk.length > 0 ? tbtn.glyphInk : tbtn.discInk)
           : !tbtn.enabled_ ? "controlOff" : (tbtn.hovered ? "controlHover" : "control")
        color: tbtn.disc && tbtn.glyphInk.length > 0 ? Theme.inkColour(ink) : Theme[ink]
        framed: Theme.transportButtons === "button" && !tbtn.disc
        hovered: tbtn.hovered
        pressed: tbtn.held
        enabled: tbtn.enabled_
        focused: tbtn.activeFocus
        frameWidth: tbtn.width
        frameHeight: tbtn.height
    }
    MouseArea {
        id: bma
        anchors.fill: parent
        hoverEnabled: true
        onPressed: (m) => { if (!tbtn.enabled_) m.accepted = false }
        onClicked: if (tbtn.enabled_) tbtn.press()
    }
}
