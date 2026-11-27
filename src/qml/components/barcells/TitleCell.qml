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
    // `size`: px or a size step; 0 is the line's own
    readonly property real size: Theme.sizeBase(root.host.doc.size)
    // `hug`: as wide as its words (one line, or the wider of title and artist on two,
    // falling back to 120 px with no track), at most 480 bar px
    readonly property real hugWidth: root.host.doc.lines === 1
        ? oneLine.implicitWidth
        : (!PlayerState.hasTrack ? 120
           : Math.max(titleLine.implicitWidth, root.host.doc.artist !== "none" ? artistLine.implicitWidth : 0))
    implicitWidth: root.host.doc.hug === true ? Math.min(Math.ceil(root.hugWidth), Theme.bar(480)) : 200
    // the column's height, from its lines: the column measures 0 while the cell is 0 wide, as a new row's cell is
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
            text: PlayerState.hasTrack ? PlayerState.trackTitle : ""
            ink: root.host.inkOr("text")
            step: Theme.typeOn ? "barTitle@" + (root.size || 13) : ""
            // a layout's own size wins over the step's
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
            // its download's mark first, the loading pulse behind it while it runs
            text: (PlayerState.hasTrack ? Downloads.prefix(PlayerState.currentTrack.id) : "") + PlayerState.trackChannel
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
        text: !PlayerState.hasTrack ? ""
            : PlayerState.trackTitle + (root.host.doc.artist !== "none" && PlayerState.trackChannel.length > 0
                                        ? "  ·  " + Downloads.prefix(PlayerState.currentTrack.id) + PlayerState.trackChannel : "")
        ink: root.host.inkOr("text")
        step: Theme.typeOn ? "barTitle@" + (root.size || 12) : ""
        font { pixelSize: root.size ? Theme.fs(root.size) : Theme.fs(12, "barTitle")
               weight: Theme.fw(Theme.weightMedium, "barTitle@" + (root.size || 12)); family: Theme.fontFamily }
    }
}
