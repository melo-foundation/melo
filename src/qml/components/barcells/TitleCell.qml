import QtQuick
import ".."
import "../.."
import "../downloads.js" as Dl

Item {
    id: root
    required property var host
    readonly property bool bars: root.host.doc.skeleton !== false
    readonly property real size: Theme.sizeBase(root.host.doc.size)
    readonly property real hugWidth: root.host.doc.lines === 1
        ? oneLine.implicitWidth
        : (!PlayerState.hasTrack ? 120
           : Math.max(titleLine.implicitWidth, root.host.doc.artist !== "none" ? artistLine.implicitWidth : 0))
    implicitWidth: root.host.doc.hug === true ? Math.min(Math.ceil(root.hugWidth), Theme.bar(480)) : 200
    Behavior on implicitWidth {
        enabled: titleSwap.running || artistSwap.running || oneSwap.running
        NumberAnimation { duration: Theme.motionSwap; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    }
    readonly property NameSwap titleSwap: NameSwap { label: titleLine; text: PlayerState.hasTrack ? PlayerState.trackTitle : "" }
    readonly property NameSwap artistSwap: NameSwap {
        label: artistLine
        text: (PlayerState.hasTrack ? Downloads.prefix(PlayerState.currentTrack.id) : "") + PlayerState.trackChannel
    }
    readonly property NameSwap oneSwap: NameSwap {
        label: oneLine
        text: !PlayerState.hasTrack ? ""
            : PlayerState.trackTitle + (root.host.doc.artist !== "none" && PlayerState.trackChannel.length > 0
                                        ? "  ·  " + Downloads.prefix(PlayerState.currentTrack.id) + PlayerState.trackChannel : "")
    }
    implicitHeight: root.host.doc.lines === 1 ? Theme.sp(16)
                  : Theme.sp(14) + (root.host.doc.artist !== "none" ? Theme.gap(2) + Theme.sp(12) : 0)

    Column {
        id: metaCol
        visible: root.host.doc.lines !== 1
        width: parent.width
        anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.gap(2)
        SkeletonText {
            id: titleLine
            width: parent.width
            height: Theme.sp(14)
            loading: root.bars && !PlayerState.hasTrack
            shimmer: root.bars && PlayerState.loading
            placeholderWidth: 120; barHeight: 11; barAlign: "top"
            text: root.titleSwap.shown
            ink: root.host.inkOr("text")
            step: Theme.typeOn ? "barTitle@" + (root.size || 13) : ""
            font { pixelSize: root.size ? Theme.fs(root.size) : Theme.fs(13, "barTitle")
                   weight: Theme.fw(Theme.weightBold, "barTitle@" + (root.size || 13)); family: Theme.fontFamily }
        }
        SkeletonText {
            visible: root.host.doc.artist !== "none"
            width: parent.width
            height: Theme.sp(12)
            loading: root.bars && !PlayerState.hasTrack
            shimmer: root.bars && PlayerState.loading
            placeholderWidth: 80; barHeight: 9; barAlign: "bottom"
            id: artistLine
            text: root.artistSwap.shown
            onTextChanged: function() { Dl.pulse(artistLine, artistLine.text) }
            Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(artistLine, text)
            ink: root.host.inkOr("textDim")
            step: Theme.typeOn ? "barArtist@11" : ""; font { pixelSize: Theme.fs(11, "barArtist"); family: Theme.fontFamily; weight: Theme.fw(Theme.weightBase, "barArtist@11") }
        }
    }
    SkeletonText {
        id: oneLine
        visible: root.host.doc.lines === 1
        width: parent.width
        anchors.verticalCenter: parent.verticalCenter
        loading: root.bars && !PlayerState.hasTrack
        shimmer: root.bars && PlayerState.loading
        placeholderWidth: 140; barHeight: 10
        text: root.oneSwap.shown
        ink: root.host.inkOr("text")
        step: Theme.typeOn ? "barTitle@" + (root.size || 12) : ""
        font { pixelSize: root.size ? Theme.fs(root.size) : Theme.fs(12, "barTitle")
               weight: Theme.fw(Theme.weightMedium, "barTitle@" + (root.size || 12)); family: Theme.fontFamily }
    }
}
