import QtQuick
import ".."
import "../.."

SkeletonText {
    id: cell
    required property var host
    readonly property string from: PlayerState.hasTrack ? PlayerState.playingFrom || "" : ""
    readonly property string quality: PlayerState.playingQuality || ""
    implicitHeight: Theme.sp(14)
    loading: !from
    shimmer: PlayerState.loading === true
    placeholderWidth: 100; barHeight: 9
    text: from && quality ? from + " · " + quality : from
    ink: host.inkOr("textSoft")
    readonly property real own: Theme.sizeBase(host.doc.size)
    step: Theme.typeOn ? "barTime@" + (own || 11) : ""
    font { pixelSize: own ? Theme.fs(own) : Theme.fs(11, "barTime"); family: Theme.fontFamily; features: Theme.figures
           weight: Theme.fw(Theme.weightBase, "barTime@" + (own || 11)) }

    readonly property var playerBar: host.bar || null
    readonly property bool opens: !!playerBar && typeof playerBar.signalPathOpen === "function" && playerBar.customising !== true
                                  && !Theme.arranging && PlayerState.hasSignalPath === true
    function activate() { if (opens) playerBar.signalPathOpen(cell) }
    Component.onCompleted: if (playerBar && typeof playerBar.addClickCell === "function") playerBar.addClickCell(cell)
    Component.onDestruction: if (playerBar && typeof playerBar.removeClickCell === "function") playerBar.removeClickCell(cell)
    HoverHandler { objectName: "sourceHand"; enabled: cell.opens; cursorShape: Qt.ArrowCursor }
    activeFocusOnTab: opens || activeFocus
    Accessible.role: Accessible.Button
    Accessible.name: qsTr("Signal path")
    Accessible.description: text
    Keys.onPressed: (e) => {
        if (e.key === Qt.Key_Space || e.key === Qt.Key_Return || e.key === Qt.Key_Enter) { cell.activate(); e.accepted = cell.opens }
    }
}
