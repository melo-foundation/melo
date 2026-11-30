import QtQuick
import ".."
import "../.."

// One of the transport's three (previous, play, next) as an element of
// its own, and play as a disc on the accent when a document says so.
Item {
    id: tbtn
    property string which: "play"        // prev play next
    property bool disc: false            // play on a solid disc
    // Disc face by role; `<role>Hover` is the hover face. Small buttons take a
    // role of their own because a rim that reads on a 33px disc disappears at 24px.
    property string role: "accent"
    property string hoverRole: hoverOf(role)
    property string pressRole: pressOf(role)
    // `<role>Hover` where the theme has one, else the derived `~<role>Hover`, else the face
    function hoverOf(r) {
        const own = r + "Hover", derived = "~" + own
        return Theme.resolves(own) ? own : Theme.p[derived] !== undefined ? derived : r
    }
    // held, where the theme presses: `<role>Press` (accentPress follows accentHover);
    // a role with no press face of its own keeps its hover face
    function pressOf(r) {
        return r === "accent" ? "accentPress" : Theme.p[r + "Press"] !== undefined ? r + "Press" : hoverOf(r)
    }
    readonly property string discRole: tbtn.held && Theme.pressStyle !== "none" ? tbtn.pressRole
                                     : tbtn.hovered ? tbtn.hoverRole : tbtn.role
    // the disc's glyph ink, a palette name; unless the document names one, textOnAccent on an
    // accent face or where the button's scope sets it, else textOnButton
    property string glyphInk: ""
    readonly property string discInk: !disc ? "" : Theme.chainOf(role).indexOf("accent") >= 0
                                      || Theme.scoped("textOnAccent", tbtn) !== "textOnAccent" ? "textOnAccent" : "textOnButton"
    property int size: Theme.ctl(28)
    property int glyphSize: Math.round(size * 0.62)
    readonly property bool play: which === "play"
    readonly property string glyph: play ? (PlayerState.isPlaying ? "pause" : "play") : which
    readonly property bool enabled_: PlayerState.hasTrack
    // What this button IS, said once. The glyph name is melo's own
    // vocabulary; a screen reader needs English.
    readonly property string a11yName: which === "prev" ? "Previous track"
                                     : which === "next" ? "Next track"
                                     : PlayerState.isPlaying ? "Pause" : "Play"
    // Play outgrows its neighbours by a share of their size; prev/next discs stay
    // the size asked for since they sit level with play. pillW/pillH make a capsule
    // (e.g. 35 x 13 seek buttons); the disc rounds to the shorter side.
    property real pillW: 0
    property real pillH: 0
    implicitWidth: pillW > 0 ? pillW : play && disc ? size + Math.round(size * 0.28) : size
    // a framed key given only a width stays the size high
    implicitHeight: pillH > 0 ? pillH : pillW > 0 && !disc ? size : implicitWidth
    // Keyboard and screen-reader access.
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
    // With no track the transport takes
    // no hover, no press face and no sink: a button that reacts promises a
    // click that does nothing.
    readonly property bool hovered: enabled_ && bma.containsMouse
    // held only while the pointer is on it, as a native button
    readonly property bool held: enabled_ && bma.pressed && bma.containsMouse
    Surface {
        anchors.fill: parent
        radius: Math.min(width, height) / 2
        visible: tbtn.disc
        role: tbtn.discRole
        // `motion.face`: the disc fades on a state change
        FaceFade on color {}
    }
    IconButton {
        id: glyphBtn
        objectName: "transportButton"
        barCell: true
        anchors.centerIn: parent
        name: tbtn.glyph
        size: tbtn.disc ? tbtn.glyphSize + 2 : tbtn.glyphSize
        // The ink the theme puts on its accent: the palette decides what reads
        // on it, and the players this disc comes from draw a dark glyph on a
        // pale glass face.
        ink: tbtn.disc ? (tbtn.glyphInk.length > 0 ? tbtn.glyphInk : tbtn.discInk)
           : !tbtn.enabled_ ? "controlOff" : (tbtn.hovered ? "controlHover" : "control")
        color: tbtn.disc && tbtn.glyphInk.length > 0 ? Theme.inkColour(ink) : Theme[ink]
        // A disc is already a face. Framing one would put a square button
        // under the circle; a button without a disc takes the frame.
        framed: Theme.transportButtons === "button" && !tbtn.disc
        hovered: tbtn.hovered
        pressed: tbtn.held
        enabled: tbtn.enabled_
        focused: tbtn.activeFocus
        // the transport sizes its own buttons: square, or the document's width and height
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
