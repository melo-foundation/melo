import QtQuick
import ".."
import "attach.js" as Attach
import "downloads.js" as Dl

Surface {
    id: row
    property int num: 0
    property int seed: num
    property string title: ""
    property var artists: []
    property string byline: ""
    property string album: ""
    property string plays: ""
    property int duration: 0
    property bool explicit_: false
    property string thumbnail: ""
    property string artSource: ""
    property bool square: true
    property bool placeholder: false
    property bool current: false
    property bool compact: false
    property bool durationLoading: false
    property bool canQueue: true
    signal activated()
    signal menu(real sceneX, real sceneY)
    signal queue()
    signal openArtist(var ref)
    signal pressed_(bool down)

    readonly property bool hovered: ma.containsMouse || qma.containsMouse
    property string videoId: ""
    readonly property bool squareArt: /^https:\/\/(lh\d|yt\d)\.(googleusercontent|ggpht)\.com\//.test(thumbnail) && /=w\d+-h\d+/.test(thumbnail)
    readonly property bool roomForPlays: width >= Theme.sp(compact ? 520 : 600)
    readonly property string artistLine: artists.length ? artists.map((a) => a.name).join(", ") : byline
    readonly property string meta: Downloads.prefix(videoId) + [artistLine, album].filter((s) => s.length).join(" · ")

    height: Theme.sp(compact ? 26 : GridUi.rowH(width)) + Theme.rowLead
    readonly property string themeElement: "listRow"
    readonly property string themeScope: "row"
    radius: (Theme.radii.row < 0 ? height / 2 : Theme.radii.row)
    HoverMark { on: hovered && !placeholder }
    role: current ? (hovered ? "selectedHover" : "selected") : !placeholder && hovered ? (ma.pressed ? "hoverPress" : "hover") : ""
    borderWidth: Theme.stateEdges ? 1 : 0
    borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, row) : ""
    borderKept: Theme.stateEdgeFill && Theme.stateFillOf(row).length > 0
    readonly property bool faced: Theme.rowFaced
    onFacedChanged: Attach.sync(row, faced, "RowFace.qml", "rowFace")
    Component.onCompleted: {
        Attach.sync(row, faced, "RowFace.qml", "rowFace")
        if (meta.charAt(0) === "\u2060") syncPulse()
    }
    function syncPulse() { Dl.pulse(row, meta) }
    onMetaChanged: syncPulse()

    function fmtDur(s) {
        if (!s) return ""
        s = Math.floor(s)
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
        return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (r < 10 ? "0" : "") + r
    }

    Row {
        id: line
        anchors.fill: parent
        anchors.topMargin: Theme.rowPad("top", row.compact)
        anchors.bottomMargin: Theme.rowPad("bottom", row.compact)
        anchors.leftMargin: Theme.inset("row", "left") + (row.compact ? 2 : 0)
        anchors.rightMargin: Theme.rowInset("right", row.compact ? 8 : 0)
        spacing: row.compact ? 8 : 10

        InkText {
            visible: row.num > 0
            width: Math.max(Theme.sp(20), implicitWidth)
            anchors.verticalCenter: parent.verticalCenter
            horizontalAlignment: Text.AlignRight
            text: row.num
            ink: row.current ? "highlight" : "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        Item {
            id: art
            visible: !row.compact
            width: GridUi.rowThumbW(row.width)
            height: Math.round(width * 9 / 16)
            anchors.verticalCenter: parent.verticalCenter
            Skeleton {
                picture: coverImg
                objectName: "rowCover"
                anchors.centerIn: parent
                width: row.squareArt ? parent.height : parent.width
                height: parent.height
                radius: Theme.radii.small
                shimmer: row.placeholder
                Image {
                    id: coverImg
                    anchors.fill: parent
                    property bool everShown: false
                    onVisibleChanged: if (visible) everShown = true
                    Component.onCompleted: if (visible) everShown = true
                    source: row.placeholder || !(visible || everShown) ? "" : GridUi.art(row.thumbnail, visible, parent, row.artSource); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                    fillMode: Image.PreserveAspectCrop; asynchronous: true
                    sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.rowPx) : Qt.size(GridUi.rowPx, 0)
                    opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
                    Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
                }
            }
        }
        Column {
            visible: !row.compact
            width: Math.max(0, line.width - (row.num > 0 ? Math.max(Theme.sp(20), 0) + line.spacing : 0)
                               - art.width - line.spacing - rowRight.width - line.spacing)
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(2)
            Item {
                width: parent.width
                height: titleText.height
                SkeletonText {
                    id: titleText
                    width: Math.min(implicitWidth, parent.width - (badge.visible ? badge.width + Theme.gap(6) : 0))
                    text: row.title; ink: row.current ? "highlight" : "text"
                    hoverSource: ma
                    loading: row.placeholder
                    placeholderWidth: Theme.sp(180 + ((row.seed * 53) % 260)); barHeight: 13
                    step: Theme.typeOn ? "rowTitle@13" : ""; font { pixelSize: Theme.fs(13, "rowTitle"); weight: Theme.rowWeight(row.current, Theme.weightMedium, "rowTitle@13"); family: Theme.fontFamily }
                }
                Badge { id: badge; anchors.left: titleText.right; anchors.verticalCenter: titleText.verticalCenter }
            }
            Item {
                width: parent.width
                height: metaText.height
                SkeletonText {
                    id: metaText
                    width: parent.width
                    visible: !metaLinks.showing
                    text: row.meta; ink: "textDim"
                    loading: row.placeholder
                    placeholderWidth: Theme.sp(160 + ((row.seed * 29) % 60)); barHeight: 11
                    step: Theme.typeOn ? "rowMeta@11" : ""; font { pixelSize: Theme.fs(11, "rowMeta"); family: Theme.fontFamily }
                }
                ArtistLine {
                    id: metaLinks
                    width: parent.width
                    anchors.baseline: metaText.baseline
                    plainShown: false
                    active: !row.compact && !row.placeholder && row.hovered
                    names: row.artists.map((a) => a.name)
                    ids: row.artists.map((a) => a.id)
                    fallback: row.byline
                    suffix: row.album.length ? " · " + row.album : ""
                    step: metaText.step
                    font.pixelSize: Theme.fs(11, "rowMeta"); font.family: Theme.fontFamily
                }
            }
        }
        CompactPair {
            id: cPair
            visible: row.compact
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(0, line.width - (row.num > 0 ? Theme.sp(20) + line.spacing : 0)
                               - line.spacing - rowRight.width)
            spacing: line.spacing
            title: row.title
            titleInk: row.current ? "highlight" : "text"
            meta: row.meta
            hoverSource: ma
            loading: row.placeholder
            seed: row.seed
            ArtistLine {
                id: cLinks
                x: cPair.metaItem.x
                width: cPair.metaItem.width
                anchors.baseline: cPair.metaItem.baseline
                plainShown: false
                active: row.compact && !row.placeholder && row.hovered
                names: row.artists.map((a) => a.name)
                ids: row.artists.map((a) => a.id)
                fallback: row.byline
                suffix: row.album.length ? " · " + row.album : ""
                font.pixelSize: Theme.fs(11); font.family: Theme.fontFamily
            }
            Binding { target: cPair.metaItem; property: "visible"; value: !cLinks.showing }
        }
        Row {
            id: rowRight
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(10)
            SkeletonValue {
                visible: row.roomForPlays && (row.plays.length > 0 || row.placeholder)
                anchors.verticalCenter: parent.verticalCenter
                width: Math.max(Theme.sp(60), textW)
                alignRight: true
                text: row.placeholder ? "" : row.plays
                loading: row.placeholder
                placeholderWidth: 50; barHeight: 11
                color: Theme.textSoft
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
            Item {
                width: Math.max(Theme.sp(40), durText.textW)
                height: Theme.ctl(22)
                anchors.verticalCenter: parent.verticalCenter
                SkeletonValue {
                    id: durText
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    width: parent.width
                    visible: !(row.canQueue && row.hovered && !row.placeholder)
                    alignRight: true
                    text: row.placeholder ? "" : row.fmtDur(row.duration)
                    loading: row.placeholder || (row.durationLoading && row.duration <= 0)
                    placeholderWidth: 30; barHeight: 11
                    color: Theme.textSoft
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily; features: Theme.figures }
                }
                Surface {
                    objectName: "queueRow"
                    z: 2
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    visible: row.canQueue && row.hovered && !row.placeholder
                    width: Theme.ctl(22); height: width; radius: width / 2
                    role: qma.containsMouse ? "hover" : ""
                    Icon { anchors.centerIn: parent; name: "plus"; size: Theme.glyph(12)
                           ink: qma.containsMouse ? "text" : "textFaint" }
                    MouseArea { id: qma; anchors.fill: parent; hoverEnabled: true; onClicked: row.queue() }
                }
            }
        }
    }

    component Badge: Surface {
        id: eBox
        objectName: "explicitBadge"
        visible: row.explicit_ && !row.placeholder
        anchors.leftMargin: Theme.gap(6)
        width: Theme.sp(14); height: width
        radius: Theme.radii.small
        role: Theme.marksSet ? "mark" : "button"
        borderWidth: Theme.marksSet && Theme.edgeKey("mark", eBox).length > 0 ? 1 : 0
        borderRole: "border"
        InkText { anchors.centerIn: parent; text: "E"; ink: Theme.marksSet ? "markInk" : "textDim"
                  font { pixelSize: Theme.fs(9); weight: Theme.weightBold; family: Theme.fontFamily } }
    }

    MouseArea {
        id: ma
        z: -1
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        readonly property var links: row.compact ? cLinks : metaLinks
        cursorShape: links.hot >= 0 ? Qt.PointingHandCursor : Qt.ArrowCursor
        onContainsMouseChanged: if (containsMouse && row.videoId.length) SponsorBlock.hover(row.videoId)
        onPressed: if (row.videoId.length) SponsorBlock.press(row.videoId)
        onPressedChanged: row.pressed_(pressed)
        onPositionChanged: (m) => links.track(ma, m.x, m.y)
        onClicked: (m) => {
            if (row.placeholder) return
            const ref = m.button === Qt.LeftButton ? links.pick(ma, m.x, m.y) : null
            if (ref) { row.openArtist(ref); return }
            if (m.button === Qt.RightButton) {
                const p = ma.mapToItem(null, m.x, m.y)
                row.menu(p.x, p.y)
            } else row.activated()
        }
    }
}
