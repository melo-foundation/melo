import QtQuick
import ".."
import "../.."
import "../downloads.js" as Dl

SkeletonText {
    id: artist
    required property var host
    implicitWidth: loading ? placeholderWidth : Math.ceil(metrics.advanceWidth)
    implicitHeight: Theme.sp(14)
    loading: !PlayerState.hasTrack
    shimmer: PlayerState.loading
    placeholderWidth: 80; barHeight: 9
    text: swap.shown
    readonly property NameSwap swap: NameSwap {
        label: artist
        text: PlayerState.hasTrack ? Downloads.prefix(PlayerState.currentTrack.id) + PlayerState.trackChannel : ""
    }
    Behavior on implicitWidth {
        enabled: artist.swap.running
        NumberAnimation { duration: Theme.motionSwap; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    }
    ink: host.inkOr("textDim")
    onTextChanged: function() { Dl.pulse(artist, artist.text) }
    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(artist, text)
    readonly property real size: Theme.sizeBase(host.doc.size)
    step: Theme.typeOn ? "barArtist@" + (size || 11) : ""
    font { pixelSize: size ? Theme.fs(size) : Theme.fs(11, "barArtist")
           family: Theme.fontFamily; weight: Theme.fw(Theme.weightBase, "barArtist@" + (size || 11)) }
    TextMetrics { id: metrics; font: artist.font; text: artist.text }
}
