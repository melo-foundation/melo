import QtQuick
import ".."
import "textblock.js" as TB
import "attach.js" as Attach
import "downloads.js" as Dl

Rectangle {
    id: tile
    readonly property string themeElement: "card"
    readonly property string themeScope: "card"

    property string title_
    property string meta_
    readonly property string durationText: {
        const s = Math.max(0, Math.floor(duration))
        return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0")
    }
    property string art
    property string artSource: ""
    property int duration: 0
    property bool loading: false
    property bool tipTitle: false
    property bool selected: false
    property bool faint: false

    readonly property alias hovered: tileMa.containsMouse
    property string videoId: ""
    readonly property string dlPrefix: videoId.length ? Downloads.prefix(videoId) : ""

    signal clicked_(real sx, real sy)
    signal menu(real sx, real sy)
    signal pressed_(bool down)

    implicitHeight: GridUi.cellHFor(width + 8)
    radius: (Theme.radii.card < 0 ? height / 2 : Theme.radii.card)
    color: "transparent"
    clip: true
    Surface {
        id: ground
        anchors.fill: parent
        z: -1
        radius: tile.radius
        role: tile.selected ? (tileMa.containsMouse ? "cardSelectedHover" : "cardSelected")
            : tileMa.containsMouse ? (tileMa.pressed ? "cardPress" : "cardHover") : "card"
        readonly property string shadow: "card"
    }
    readonly property string edge: (frames & 3) === 0 ? ""
        : Theme.edgeKey(ground.role, ground) || Theme.edgeKey("card", ground)
    readonly property int frames: Theme.partsOn ? Theme.edgeKind(Theme.cardFaces, ground)
                                                  + 4 * Theme.edgeKind(Theme.cardArtFaces, ground) : 0
    property int framesBuilt: 0
    onFramesChanged: framesBuilt = Attach.frames(tile, framesBuilt, frames)
    readonly property Item artBox: thumb
    Component.onCompleted: {
        if (frames) framesBuilt = Attach.frames(tile, framesBuilt, frames)
        if (textBlock.blockStack !== null) TB.wear(textBlock, textBlock.blockStack, Theme.textBlockEffect)
        if (dlPrefix.length) Dl.pulse(tile, dlPrefix)
    }
    onDlPrefixChanged: Dl.pulse(tile, dlPrefix)
    readonly property real unit: width / 160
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
        needed: art.status !== Image.Ready && !GridUi.held(art.status, art.implicitWidth)
        loading: tile.loading
        picture: art
        Image {
            id: art
            anchors.fill: parent
            property bool everShown: false
            onVisibleChanged: if (visible) everShown = true
            Component.onCompleted: if (visible) everShown = true
            source: !(visible || everShown) ? "" : GridUi.art(tile.art, visible, parent, tile.artSource); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
            sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, GridUi.cardPx) : Qt.size(GridUi.cardPx, 0)
            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
        }
        Rectangle {
            objectName: "durationBadge"
            visible: tile.duration > 0 && !tile.loading && !Theme.badgeCaption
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
                font { pixelSize: Theme.fs(10); family: Theme.fontFamily; weight: Math.max(Font.Medium, Theme.weightMedium)
                       features: Theme.figures }
            }
        }
    }

    Item {
        id: textBlock
        readonly property real tscale: parent.width / 160
        readonly property real live: 2
        scale: tscale / live
        transformOrigin: Item.TopLeft
        readonly property var blockStack: Theme.tintLayersAny && !tile.loading
            ? TB.shared([titleText.inkRole, metaLine.inkRole], Theme.drawsInStyled) : null
        onBlockStackChanged: TB.wear(textBlock, blockStack, Theme.textBlockEffect)
        x: tile.inTxtL * tile.unit
        anchors.top: thumb.bottom
        anchors.topMargin: tile.inTxtT * tile.unit
        width: (160 - tile.inTxtL - tile.inTxtR) * live
        height: Math.max(20, (tile.height - thumb.y - thumb.height - anchors.topMargin - tile.inTxtB * tile.unit) / tscale) * live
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
                ink: tile.faint ? "textFaint" : Theme.selInk("text", tile.selected)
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
                text: tile.dlPrefix + tile.meta_ + (Theme.badgeCaption && tile.duration > 0
                                                    ? (tile.meta_.length ? " · " : "") + tile.durationText : "")
                ink: tile.faint ? "textFaint" : Theme.selInk("textDim", tile.selected)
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
        onPressedChanged: tile.pressed_(pressed)
        onClicked: (m) => {
            if (tile.loading) return
            const p = tileMa.mapToItem(null, m.x, m.y)
            if (m.button === Qt.RightButton) tile.menu(p.x, p.y)
            else tile.clicked_(p.x, p.y)
        }
    }
}
