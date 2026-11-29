import QtQuick
import ".."
import "textblock.js" as TB
import "attach.js" as Attach
import "downloads.js" as Dl

// The grid tile: thumbnail, optional duration badge, then title and a line of
// meta.
Rectangle {
    id: tile
    // what Edit appearance calls it
    readonly property string themeElement: "card"
    readonly property string themeScope: "card"

    property string title_
    property string meta_
    readonly property string durationText: {
        const s = Math.max(0, Math.floor(duration))
        return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0")
    }
    property string art
    property int duration: 0            // 0 hides the badge
    property bool loading: false
    property bool tipTitle: false       // full-text popup when the title is cut
    property bool selected: false       // the playing one: its own face

    // callers that track which tile the pointer is on
    readonly property alias hovered: tileMa.containsMouse
    // the video a click plays, if any: its SponsorBlock ranges are asked ahead
    property string videoId: ""
    // while it downloads, the zero-width mark its shimmer follows (downloads.js)
    readonly property string dlPrefix: videoId.length ? Downloads.prefix(videoId) : ""

    signal clicked_(real sx, real sy)
    signal menu(real sx, real sy)

    // Implicit height, not `height:`: an anchor writes height from C++ without
    // removing a QML binding, so a bound height is written twice per step, each
    // walking the tile's subtree. Anchored callers override it with nothing to fight.
    implicitHeight: GridUi.cellHFor(width + 8)   // cellHFor works from a cell, not a tile
    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
    // the ground is the Surface below; a root cannot change type, so it
    // draws as a child behind everything and this stays transparent
    color: "transparent"
    clip: true
    Surface {
        id: ground
        anchors.fill: parent
        z: -1
        radius: tile.radius
        role: tile.selected ? (tileMa.containsMouse ? "cardSelectedHover" : "cardSelected")
            : tileMa.containsMouse ? (tileMa.pressed ? "cardPress" : "cardHover") : "card"
        // card::shadow, beside the tile: its clip would cut it off
        readonly property string shadow: "card"
    }
    // an edge only where the theme names one; a state without its own keeps the card's
    readonly property string edge: (frames & 3) === 0 ? ""
        : Theme.edgeKey(ground.role, ground) || Theme.edgeKey("card", ground)
    // the card's and its picture's ::edge over every state, card + 4 x picture (Theme.edgeKind):
    // one value over all states: a hover restyles what is built
    readonly property int frames: Theme.partsOn ? Theme.edgeKind(Theme.cardFaces, ground)
                                                  + 4 * Theme.edgeKind(Theme.cardArtFaces, ground) : 0
    property int framesBuilt: 0
    onFramesChanged: framesBuilt = Attach.frames(tile, framesBuilt, frames)
    // the picture's box, for its frame
    readonly property Item artBox: thumb
    Component.onCompleted: {
        if (frames) framesBuilt = Attach.frames(tile, framesBuilt, frames)
        // built on a tint's layers: the block's one pass from the start (its handler fires on changes only)
        if (textBlock.blockStack !== null) TB.wear(textBlock, textBlock.blockStack, Theme.textBlockEffect)
        if (dlPrefix.length) Dl.pulse(tile, dlPrefix)
    }
    // a download under way: the loading pulse behind its line, built only then
    onDlPrefixChanged: Dl.pulse(tile, dlPrefix)
    // Insets, in design units at the tile's scale: how far the picture and
    // the text sit in from the card's own edge, so a bevel there stays
    // visible. 0 is the edge.
    readonly property real unit: width / 160
    // The theme's insets, read once per theme: a drag changes the width of
    // every tile on screen every step, so a width change costs only the
    // multiply.
    readonly property real inArtL: (Theme.ts, Theme.cardInset("cardArt", "left"))
    readonly property real inArtT: (Theme.ts, Theme.cardInset("cardArt", "top"))
    readonly property real inArtR: (Theme.ts, Theme.cardInset("cardArt", "right"))
    readonly property real inTxtL: (Theme.ts, Theme.cardInset("cardText", "left"))
    readonly property real inTxtT: (Theme.ts, Theme.cardInset("cardText", "top"))
    readonly property real inTxtR: (Theme.ts, Theme.cardInset("cardText", "right"))
    readonly property real inTxtB: (Theme.ts, Theme.cardInset("cardText", "bottom"))
    Skeleton {
        id: thumb
        x: tile.inArtL * tile.unit
        y: tile.inArtT * tile.unit
        width: parent.width - x - tile.inArtR * tile.unit
        height: GridUi.dev(width * 9 / 16)
        radius: Theme.cardArtCorners === "square" ? 0 : Theme.cardArtCorners === "round" ? tile.radius
              : tile.inArtL > 0 ? Theme.radii.small : tile.radius
        bottomRadius: tile.inArtL > 0 ? radius : 0
        shimmer: tile.loading
        // the picture covers the container once it is there, so the skeleton's
        // fill is not needed behind it — see Skeleton.needed
        needed: art.status !== Image.Ready && !GridUi.held(art.status, art.implicitWidth)
        loading: tile.loading
        picture: art
        Image {
            id: art
            anchors.fill: parent
            // Nothing is fetched for a hidden page (`visible` reads through the parent
            // chain). Once shown it stays loaded, so returning to a page neither refetches nor
            // blanks.
            property bool everShown: false
            onVisibleChanged: if (visible) everShown = true
            Component.onCompleted: if (visible) everShown = true
            // Through ThumbImageProvider, which keeps the decoded frame: Qt holds
            // unreferenced pixmaps against a hardcoded 2MB (about seven cards), so a card
            // scrolled back into view re-decoded, a fifth of a cached scroll's cycles.
            // Non-http sources (local file, data: url) go straight to Image.
            source: !(visible || everShown) ? "" : GridUi.art(tile.art, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            // Decoded at half the source (see the row thumbnails). A card is
            // drawn at ~274px; decoding it at 720 fills the pixmap cache with
            // one image and re-decodes everything scrolled back to.
            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.cardPx) : Qt.size(GridUi.cardPx, 0)
            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
        }
        Rectangle {   // duration badge
            objectName: "durationBadge"
            visible: tile.duration > 0 && !tile.loading && !Theme.badgeCaption
            // x, not swapped anchors: a live switch would hold both and stretch the badge
            // from the visible corner: a ruled grid's rules lie over the picture's edges
            readonly property real inset: Theme.badgeInset
            x: Theme.badgeLeft ? inset : parent.width - width - inset
            anchors.bottom: parent.bottom
            anchors.bottomMargin: inset
            width: durText.implicitWidth + 8; height: 16
            radius: (Theme.radii.badge < 0 ? height / 2 : Theme.radii.badge); color: Theme.badge
            Text {
                id: durText
                anchors.centerIn: parent
                text: tile.durationText
                color: Theme.badgeInk
                // medium at least, as YouTube's: a light face thins out over a picture
                font { pixelSize: Theme.fs(10); family: Theme.fontFamily; weight: Math.max(Font.Medium, Theme.weightMedium)
                       features: Theme.figures }
            }
        }
    }

    // The text block. Every number below is in design units (the box, the
    // type, the spacing, the skeleton bars), so the layout keeps its
    // proportions at every tile width.
    Item {
        id: textBlock
        readonly property real tscale: parent.width / 160
        // Laid out once at twice the design size and drawn by a transform: rasterising at
        // the live size re-glyphs every tile per resize frame, stepping through integer
        // sizes, and re-rasterising at rest snaps visibly. At 2x only the largest tiles
        // magnify the raster.
        readonly property real live: 2
        scale: tscale / live
        transformOrigin: Item.TopLeft
        // title and meta on one tint's layers: one fill pass for both, at the 2x layout;
        // with no tint's layers, nothing at all
        readonly property var blockStack: Theme.tintLayersAny && !tile.loading
            ? TB.shared([titleText.inkRole, metaLine.inkRole], Theme.drawsInStyled) : null
        onBlockStackChanged: TB.wear(textBlock, blockStack, Theme.textBlockEffect)
        // The text's inset is from the card's left, right and bottom; the top
        // is the picture. The block is the room under the picture less the
        // inset, and its words sit centred in it.
        x: tile.inTxtL * tile.unit
        anchors.top: thumb.bottom
        anchors.topMargin: tile.inTxtT * tile.unit
        // the room in design units, which the tile's width cancels out of: written as
        // that constant, or float noise re-elides every card in every frame of a resize
        width: (160 - tile.inTxtL - tile.inTxtR) * live
        height: Math.max(20, (tile.height - thumb.y - thumb.height - anchors.topMargin - tile.inTxtB * tile.unit) / tscale) * live
        // title+meta as a CENTRED tight group (pinning them to opposite edges
        // opened a void between)
        Column {
            anchors.verticalCenter: parent.verticalCenter
            anchors.verticalCenterOffset: 3 * textBlock.live
            width: parent.width
            spacing: Math.max(1, Math.round(1 * textBlock.live))
            SkeletonText {
                id: titleText
                blockHost: textBlock
                width: parent.width
                text: tile.title_
                ink: Theme.selInk("text", tile.selected)
                loading: tile.loading
                tip: tile.tipTitle
                hoverSource: tileMa
                maxLines: 2; lineHeight: 0.95
                morph: false
                placeholderWidth: 108 * textBlock.live
                barHeight: 9 * textBlock.live; barOffset: -1 * textBlock.live
                step: Theme.typeOn ? "cardTitle@10" : ""
                font { pixelSize: Math.round(Theme.fs(10, "cardTitle") * textBlock.live)
                       weight: Theme.fw(Theme.weightMedium, "cardTitle@10"); family: Theme.fontFamily }
            }
            SkeletonText {
                width: parent.width
                id: metaLine
                blockHost: textBlock
                objectName: "cardMeta"
                // badgePlace "caption": the duration ends the meta line, off the picture
                text: tile.dlPrefix + tile.meta_ + (Theme.badgeCaption && tile.duration > 0
                                                    ? (tile.meta_.length ? " · " : "") + tile.durationText : "")
                ink: Theme.selInk("textDim", tile.selected)
                loading: tile.loading
                morph: false
                placeholderWidth: 72 * textBlock.live
                barHeight: 8 * textBlock.live
                step: Theme.typeOn ? "cardMeta@9" : ""
                font { pixelSize: Math.round(Theme.fs(9, "cardMeta") * textBlock.live)
                       family: Theme.fontFamily }
            }
        }
    }

    MouseArea {
        id: tileMa
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        onContainsMouseChanged: if (containsMouse && tile.videoId.length) SponsorBlock.hover(tile.videoId)
        onPressed: if (tile.videoId.length) SponsorBlock.press(tile.videoId)
        onClicked: (m) => {
            if (tile.loading) return
            const p = tileMa.mapToItem(null, m.x, m.y)
            if (m.button === Qt.RightButton) tile.menu(p.x, p.y)
            else tile.clicked_(p.x, p.y)
        }
    }
}
