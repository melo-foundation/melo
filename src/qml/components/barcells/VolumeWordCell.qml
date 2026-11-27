import QtQuick
import ".."
import "../.."

// The volume as its word and number, "vol 72" (`"show": "word"`). A drag across moves it
// a hundredth per control px, a click mutes and gives the level back, the arrow keys step
// it by 5; the bar's wheel moves it as anywhere on the bar.
Item {
    id: root
    required property var host
    // the level a click gives back after a mute
    property real before: 0
    readonly property int level: Math.round(PlayerState.volume * 100)
    function set(v) { Player.setVolume(Math.max(0, Math.min(1, v))) }
    function toggleMute() {
        if (PlayerState.volume > 0) { before = PlayerState.volume; set(0) }
        else set(before > 0 ? before : 0.5)
    }
    // as wide as "vol 100", so the cells beside it hold still while it changes
    implicitWidth: Math.max(key.implicitWidth, widest.implicitWidth)
    implicitHeight: key.implicitHeight
    TextKey {
        id: widest
        visible: false
        word: qsTr("vol") + " 100"
        fontSize: key.fontSize
        pad: 0
    }
    TextKey {
        id: key
        objectName: "volumeWord"
        anchors.centerIn: parent
        word: qsTr("vol") + " " + root.level
        ink: ma.containsMouse || ma.pressed ? "controlHover" : "control"
        pressed: ma.pressed && !ma.moved
        fontSize: Theme.sizeBase(root.host.doc.size) || 12
        pad: 0
    }
    Accessible.role: Accessible.Slider
    Accessible.name: qsTr("Volume")
    Accessible.description: root.level + "%"
    activeFocusOnTab: true
    Keys.onPressed: (e) => {
        if (e.key === Qt.Key_Right || e.key === Qt.Key_Up) { root.set(PlayerState.volume + 0.05); e.accepted = true }
        else if (e.key === Qt.Key_Left || e.key === Qt.Key_Down) { root.set(PlayerState.volume - 0.05); e.accepted = true }
        else if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) { root.toggleMute(); e.accepted = true }
    }
    MouseArea {
        id: ma
        objectName: "volumeWordArea"
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.SizeHorCursor
        // a press that travels 3 px is a drag, else a click
        property real x0: 0
        property real v0: 0
        property bool moved: false
        onPressed: (m) => { x0 = m.x; v0 = PlayerState.volume; moved = false }
        onPositionChanged: (m) => {
            if (!pressed) return
            if (Math.abs(m.x - x0) >= 3) moved = true
            if (moved) root.set(v0 + (m.x - x0) / Theme.ctl(100))
        }
        onClicked: if (!moved) root.toggleMute()
    }
}
