import QtQuick
import QtQuick.Window
import ".."
import "../.."

Item {
    id: tile
    objectName: "themeTile:" + themeId
    property string themeId
    property string name
    property bool current: false
    property bool selected: false
    property real tileW: 216
    property real tileH: 135
    property bool pinnable: false
    property bool pinned: false
    signal clicked()
    signal pinClicked()
    signal menuClicked(Item at)
    signal menuAt(real x, real y)

    property real ruled: 0
    readonly property real r: ruled
    width: tileW + 2 * r
    height: r > 0 ? tileH + Theme.sp(22) + 3 * r : tileH + Theme.sp(22)
    property real dpr: 0
    readonly property real ratio: dpr > 0 ? dpr : tile.Window.window ? tile.Window.window.devicePixelRatio : 1
    property int bakeW: tileW
    property int bakeH: tileH
    property string url: PreviewCache.image(tile.themeId, tile.ratio, tile.bakeW, tile.bakeH)
    property string heldUrl: ""
    property string heldTheme: ""
    onUrlChanged: if (url.length > 0) { heldUrl = url; heldTheme = themeId }
    Component.onCompleted: if (url.length > 0) { heldUrl = url; heldTheme = themeId }
    readonly property string shownUrl: url.length > 0 ? url : heldTheme === themeId ? heldUrl : ""
    readonly property bool baked: tile.shownUrl.length > 0
    readonly property int ring: 2

    Surface {
        objectName: "tileCell"
        visible: tile.r > 0
        anchors.fill: parent
        role: !visible ? "" : tile.current ? "selected" : ma.containsMouse || tile.selected ? "hover" : "card"
        borderWidth: visible ? tile.r : 0
        borderRole: "border"
        Rectangle { x: 0; y: tile.r + tile.tileH; width: parent.width; height: tile.r
                    color: Theme.roleColour(Theme.scoped("border", tile)) }
    }
    Rectangle {
        id: frame
        visible: tile.r === 0
        width: tile.tileW + 2 * tile.ring; height: tile.tileH + 2 * tile.ring
        x: -tile.ring; y: -tile.ring
        radius: Theme.radii.medium + tile.ring
        color: "transparent"
        border.width: tile.ring
        border.color: tile.current ? Theme.accent : tile.selected || ma.containsMouse ? Theme.borderStrong : "transparent"
    }
    Item {
        id: shot
        x: tile.r; y: tile.r
        width: tile.tileW; height: tile.tileH
        clip: true
        Image {
            objectName: "tileImage"
            anchors.fill: parent
            visible: tile.baked
            source: tile.bakeW >= 20 && tile.bakeH >= 20 ? tile.shownUrl : ""
            readonly property real scaleBy: String(source).startsWith("image:") ? 1 : tile.ratio
            sourceSize: Qt.size(Math.round(tile.bakeW * scaleBy), Math.round(tile.bakeH * scaleBy))
            asynchronous: false
            smooth: true
        }
        Loader {
            objectName: "tileSketch"
            width: 240; height: 150
            transform: Scale { xScale: tile.tileW / 240; yScale: tile.tileH / 150 }
            active: !tile.baked && tile.themeId.length > 0
            sourceComponent: ThemeSketch {
                resolved: typeof ThemeBackend !== "undefined" ? ThemeBackend.themeResolved(tile.themeId) : ({})
            }
        }
    }
    InkText {
        x: tile.r > 0 ? tile.r + Theme.gap(6) : 0
        y: tile.r > 0 ? tile.tileH + 2 * tile.r + Math.round((Theme.sp(22) - height) / 2) : tile.tileH + Theme.gap(4)
        width: tile.tileW - (tile.r > 0 ? Theme.gap(12) : 0)
        text: tile.name + (tile.current && typeof ThemeBackend !== "undefined" && ThemeBackend.dirty ? " · Edited" : "")
        ink: tile.current ? (tile.r > 0 ? "textOnSelected" : "text") : "textDim"
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: tile.current ? Theme.weightMedium : Font.Normal }
        font.capitalization: Theme.contentCaps
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        property bool held: false
        function prefetch() { if (typeof ThemeBackend !== "undefined") ThemeBackend.prefetchFont(tile.themeId) }
        onContainsMouseChanged: if (containsMouse) prefetch()
        onPressed: (m) => { held = false; prefetch() }
        onPressAndHold: (m) => { held = true; tile.menuAt(m.x, m.y) }
        onClicked: (m) => {
            if (m.button === Qt.RightButton) tile.menuAt(m.x, m.y)
            else if (!held) tile.clicked()
        }
    }
    Rectangle {
        id: tileMore
        objectName: "tileMenu"
        visible: tile.pinnable && (ma.containsMouse || pinMa.containsMouse || moreMa.containsMouse)
        x: tile.r + tile.tileW - 2 * width - 8; y: tile.r + 4
        width: Theme.ctl(22); height: Theme.ctl(22)
        radius: Theme.radii.small
        color: Theme[Theme.faceOf("button", moreMa.containsMouse, moreMa.pressed)]
        border.width: 1; border.color: Theme.border
        Caret { anchors.centerIn: parent; ink: Theme.btnInk("text"); fontSize: 11 }
        MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; onClicked: tile.menuClicked(tileMore) }
    }
    Rectangle {
        objectName: "tileFavourite"
        visible: tile.pinnable && (tile.pinned || ma.containsMouse || pinMa.containsMouse || moreMa.containsMouse)
        x: tile.r + tile.tileW - width - 4; y: tile.r + 4
        width: Theme.ctl(22); height: Theme.ctl(22)
        radius: Theme.radii.small
        color: tile.pinned ? Theme.accent : Theme[Theme.faceOf("button", pinMa.containsMouse, pinMa.pressed)]
        border.width: 1; border.color: Theme.border
        Glyph { anchors.centerIn: parent; size: Theme.glyph(13); name: "star"
                color: tile.pinned ? Theme.textOnAccent : Theme.textOnButton
                glyphs: ({ star: { fill: tile.pinned, ink: 19.0, paths: ["M12 2.5L14.9 8.6L21.5 9.4L16.6 13.9L17.9 20.5L12 17.2L6.1 20.5L7.4 13.9L2.5 9.4L9.1 8.6Z"] } }) }
        MouseArea { id: pinMa; anchors.fill: parent; hoverEnabled: true; onClicked: tile.pinClicked() }
    }
}
