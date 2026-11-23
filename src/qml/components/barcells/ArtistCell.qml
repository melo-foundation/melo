import QtQuick
import ".."
import "../.."
import "../downloads.js" as Dl

// The artist on its own, a skeleton bar while there is no track: as wide as the
// name (`width` fixes it or shares the row as the title does), in the row's ink.
SkeletonText {
    id: artist
    required property var host
    implicitWidth: loading ? placeholderWidth : Math.ceil(metrics.advanceWidth)
    implicitHeight: Theme.sp(14)
    loading: !PlayerState.hasTrack
    shimmer: PlayerState.loading
    placeholderWidth: 80; barHeight: 9
    // its download's mark first, as every other place the track shows
    text: PlayerState.hasTrack ? Downloads.prefix(PlayerState.currentTrack.id) + PlayerState.trackChannel : ""
    ink: host.inkOr("textDim")
    onTextChanged: function() { Dl.pulse(artist, artist.text) }
    Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(artist, text)
    font { pixelSize: Theme.fs(host.doc.size || 11); family: Theme.fontFamily; weight: Theme.weightBase }
    TextMetrics { id: metrics; font: artist.font; text: artist.text }
}
