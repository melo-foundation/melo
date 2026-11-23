import QtQuick
import ".."
import "../.."
import "../downloads.js" as Dl

// Two lines: title over artist, skeleton bars while there is no track.
// One line: the title, the artist inline after a dot.
Item {
    id: root
    required property var host
    // Whether it stands in for a title it does not have. A bar on a card is
    // worth a placeholder; a bar on a black readout strip is a grey slab
    // sitting in the middle of it, so a document may say no and get an empty
    // strip until there is something to name. `skeleton` defaults to true.
    readonly property bool bars: root.host.doc.skeleton !== false
    implicitWidth: 200
    // the column's height, from its lines: the column measures 0 while the cell is 0 wide, as a new row's cell is
    implicitHeight: host.doc.lines === 1 ? Theme.sp(16)
                  : Theme.sp(14) + (host.doc.artist !== "none" ? Theme.gap(2) + Theme.sp(12) : 0)

    Column {
        id: metaCol
        visible: root.host.doc.lines !== 1
        width: parent.width
        anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.gap(2)
        SkeletonText {
            width: parent.width
            height: Theme.sp(14)
            loading: root.bars && !PlayerState.hasTrack
            shimmer: root.bars && PlayerState.loading
            placeholderWidth: 120; barHeight: 11; barAlign: "top"
            text: PlayerState.hasTrack ? PlayerState.trackTitle : ""
            ink: root.host.inkOr("text")
            font { pixelSize: Theme.fs(root.host.doc.size || 13); weight: Theme.weightBold; family: Theme.fontFamily }
        }
        SkeletonText {
            visible: root.host.doc.artist !== "none"
            width: parent.width
            height: Theme.sp(12)
            loading: root.bars && !PlayerState.hasTrack
            shimmer: root.bars && PlayerState.loading
            placeholderWidth: 80; barHeight: 9; barAlign: "bottom"
            id: artistLine
            // its download's mark first, the loading pulse behind it while it runs
            text: (PlayerState.hasTrack ? Downloads.prefix(PlayerState.currentTrack.id) : "") + PlayerState.trackChannel
            onTextChanged: function() { Dl.pulse(artistLine, artistLine.text) }
            Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(artistLine, text)
            ink: root.host.inkOr("textDim")
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: Theme.weightBase }
        }
    }
    SkeletonText {
        visible: root.host.doc.lines === 1
        width: parent.width
        anchors.verticalCenter: parent.verticalCenter
        loading: root.bars && !PlayerState.hasTrack
        shimmer: root.bars && PlayerState.loading
        placeholderWidth: 140; barHeight: 10
        text: !PlayerState.hasTrack ? ""
            : PlayerState.trackTitle + (root.host.doc.artist !== "none" && PlayerState.trackChannel.length > 0
                                        ? "  ·  " + Downloads.prefix(PlayerState.currentTrack.id) + PlayerState.trackChannel : "")
        ink: root.host.inkOr("text")
        font { pixelSize: Theme.fs(root.host.doc.size || 12); weight: Theme.weightMedium; family: Theme.fontFamily }
    }
}
