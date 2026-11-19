import QtQuick
import ".."
import "../.."

// The artist on its own, a skeleton bar while there is no track: as wide as the
// name (`w` fixes it, `flex` shares the row as the title does), in the row's ink.
SkeletonText {
    id: artist
    required property var host
    implicitWidth: host.doc.w > 0 ? Theme.bar(host.doc.w) : loading ? placeholderWidth : Math.ceil(metrics.advanceWidth)
    implicitHeight: Theme.sp(14)
    loading: !PlayerState.hasTrack
    shimmer: PlayerState.loading
    placeholderWidth: 80; barHeight: 9
    text: PlayerState.hasTrack ? PlayerState.trackChannel : ""
    ink: host.ink.length > 0 ? host.ink : "textDim"
    font { pixelSize: Theme.fs(host.doc.size || 11); family: Theme.fontFamily; weight: Theme.weightBase }
    TextMetrics { id: metrics; font: artist.font; text: artist.text }
}
