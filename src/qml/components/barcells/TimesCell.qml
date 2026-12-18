import QtQuick
import ".."
import "../.."

Item {
    id: root
    required property var host
    readonly property real labelW: host.type === "time" ? timeText.contentWidth : Math.max(Theme.sp(36), timeText.contentWidth)
    readonly property bool lone: PlayerState.live && host.type === "total"
    readonly property bool buffering: PlayerState.live && PlayerState.liveBuffering === true && PlayerState.isPlaying && !lone
    readonly property bool behind: PlayerState.live && PlayerState.liveBehind >= 5 && !lone && !buffering
    implicitWidth: labelW + (behind ? Theme.gap(6) + liveKey.implicitWidth : 0)
    implicitHeight: timeText.implicitHeight
    readonly property real remaining: Math.max(0, PlayerState.duration - PlayerState.position)
    InkText {
        id: timeText
        objectName: "timesLabel"
        width: root.labelW
        height: parent.height
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        text: root.lone ? "" : PlayerState.live ? (root.buffering ? qsTr("Buffering")
                                                   : root.behind ? "\u2212" + root.host.fmt(PlayerState.liveBehind) : qsTr("Live"))
            : root.host.type === "elapsed" ? root.host.fmt(PlayerState.position)
            : root.host.type === "total" ? root.host.fmt(PlayerState.duration)
            : root.host.type === "countdown" ? "-" + root.host.fmt(root.remaining)
            : root.host.fmt(PlayerState.position) + (root.host.doc.sep || " / ")
              + (root.host.doc.second === "countdown" ? "-" + root.host.fmt(root.remaining)
                                                      : root.host.fmt(PlayerState.duration))
        ink: root.host.inkOr("textSoft")
        readonly property real own: Theme.sizeBase(root.host.doc.size)
        step: Theme.typeOn ? "barTime@" + (own || 11) : ""
        font { pixelSize: own ? Theme.fs(own) : Theme.fs(11, "barTime"); family: Theme.fontFamily; features: Theme.figures
               weight: Theme.fw(Theme.weightBase, "barTime@" + (own || 11)) }
    }
    TextKey {
        id: liveKey
        objectName: "goLive"
        visible: root.behind
        anchors.left: timeText.right
        anchors.leftMargin: Theme.gap(6)
        anchors.verticalCenter: parent.verticalCenter
        word: qsTr("Live")
        ink: liveMa.containsMouse ? "controlHover" : "control"
        hovered: liveMa.containsMouse
        ground: "player"
        pressed: liveMa.pressed && liveMa.containsMouse
        fontSize: Theme.sizeBase(root.host.doc.size) || 11
        pad: 0
        Accessible.role: Accessible.Button
        Accessible.name: word
        MouseArea { id: liveMa; anchors.fill: parent; hoverEnabled: true; onClicked: Player.goLive() }
    }
}
