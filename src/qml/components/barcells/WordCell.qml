import QtQuick
import "../barstyles"
import ".."
import "../.."

// A transport key or a bar button shown as its word (`"show": "word"`): the
// glyph's inks and actions, no face. A button's state and actions are BarGroup's,
// with no glyphs built.
Item {
    id: root
    required property var host
    readonly property string type: host.type === "playdisc" ? "play" : host.type
    readonly property bool transport: type === "prev" || type === "play" || type === "next"
    readonly property string id_: String(host.doc.id || "").split("#")[0]
    readonly property bool mini: !!host.bar && host.bar.miniActive === true
    readonly property string word: type === "prev" ? qsTr("prev")
        : type === "next" ? qsTr("next")
        : type === "play" ? (PlayerState.isPlaying ? qsTr("pause") : qsTr("play"))
        : id_ === "library" ? qsTr("library") : id_ === "radio" ? qsTr("radio")
        : id_ === "eq" ? qsTr("eq") : id_ === "queue" ? qsTr("queue")
        : id_ === "vis" ? qsTr("vis") : id_ === "shuffle" ? qsTr("shuffle")
        : id_ === "repeat" ? (PlayerState.repeat === 1 ? qsTr("repeat 1") : qsTr("repeat"))
        : id_ === "lyrics" ? qsTr("lyrics")
        : id_ === "mini" ? (mini ? qsTr("main") : qsTr("mini"))
        : id_ === "download" ? qsTr("download") : id_ === "link" ? qsTr("link")
        : id_ === "like" ? qsTr("like") : id_ === "dislike" ? qsTr("dislike")
        : id_ === "channel" ? qsTr("channel") : id_ === "subscribe" ? qsTr("subscribe")
        : id_ === "volume" ? qsTr("vol")
        : id_
    // a button's state, as its glyph has it
    readonly property BarGroup group: logic.item as BarGroup
    readonly property bool shown: transport || !group || !group.hides(id_)
    readonly property bool on: transport ? PlayerState.hasTrack === true : !!group && group.enabledOf(id_)
    readonly property bool isActive: !transport && !!group && on && group.activeOf(id_)
    readonly property string ink: !on ? "controlOff" : isActive ? "highlight" : ma.containsMouse ? "controlHover" : "control"
    implicitWidth: shown ? key.implicitWidth : 0
    implicitHeight: key.implicitHeight
    visible: shown

    Loader {
        id: logic
        active: !root.transport
        sourceComponent: BarGroup { bar: root.host.bar; explicitIds: []; visible: false }
    }
    TextKey {
        id: key
        anchors.centerIn: parent
        word: root.word
        ink: root.ink
        active: root.isActive
        hovered: root.on && ma.containsMouse
        ground: "player"
        pressed: root.on && ma.pressed && ma.containsMouse
        fontSize: Theme.sizeBase(root.host.doc.size) || 12
        pad: 0
    }
    Accessible.role: Accessible.Button
    Accessible.name: root.word
    activeFocusOnTab: root.on
    Accessible.onPressAction: root.press()
    Keys.onPressed: (e) => {
        if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) { root.press(); e.accepted = true }
    }
    function press() {
        if (!on) return
        if (type === "prev") Player.previous()
        else if (type === "next") Player.next()
        else if (type === "play") Player.togglePlay()
        else if (group) group.press(id_, root)
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        onPressed: (m) => { if (!root.on) m.accepted = false }
        onClicked: root.press()
    }
}
