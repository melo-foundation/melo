import QtQuick
import QtQuick.Window
import ".."
import "../.."

// A theme in the picker: melo in that theme, its name, and the worn one
// marked. The picture is the theme's tile as shipped or baked (PreviewCache
// asks for a missing one); until it lands, a sketch in its colours stands in.
Item {
    id: tile
    objectName: "themeTile:" + themeId
    property string themeId
    property string name
    property bool current: false
    property bool selected: false
    property real tileW: 216
    property real tileH: 135
    // a star in the corner on hover, and while a favourite
    property bool pinnable: false
    property bool pinned: false
    signal clicked()
    signal pinClicked()
    // a ▾ beside the pin: what else can be done with the theme
    signal menuClicked(Item at)
    // the same menu at (x, y) in the tile
    signal menuAt(real x, real y)

    // px: a ruled cell — the picture and the name inside rules of this width, a rule
    // between them, the name strip inverted while worn; 0 the plain tile
    property real ruled: 0
    readonly property real r: ruled
    width: tileW + 2 * r
    height: r > 0 ? tileH + Theme.sp(22) + 3 * r : tileH + Theme.sp(22)
    // the grid's ratio: a Window attached object per tile makes every teardown
    // in the window walk all of them
    property real dpr: 0
    readonly property real ratio: dpr > 0 ? dpr : tile.Window.window ? tile.Window.window.devicePixelRatio : 1
    // the size whose image is shown; a grid moves it once the size settles, so
    // a resize scales the image it has
    property int bakeW: tileW
    property int bakeH: tileH
    property string url: PreviewCache.image(tile.themeId, tile.ratio, tile.bakeW, tile.bakeH)
    // A new size (the interface size moving) keeps this theme's last picture, scaled,
    // until its own bake lands: the sketch is only for a theme never baked here.
    property string heldUrl: ""
    property string heldTheme: ""
    onUrlChanged: if (url.length > 0) { heldUrl = url; heldTheme = themeId }
    Component.onCompleted: if (url.length > 0) { heldUrl = url; heldTheme = themeId }
    readonly property string shownUrl: url.length > 0 ? url : heldTheme === themeId ? heldUrl : ""
    readonly property bool baked: tile.shownUrl.length > 0
    // the outline's reach past the picture on every side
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
            // none before the first layout gives the tile a size
            source: tile.bakeW >= 20 && tile.bakeH >= 20 ? tile.shownUrl : ""
            // the bake scaled once to the settled size, in pixels: one that
            // follows the tile would scale every tile again each resize step.
            // Qt multiplies an image:// request by the window's ratio itself
            readonly property real scaleBy: String(source).startsWith("image:") ? 1 : tile.ratio
            sourceSize: Qt.size(Math.round(tile.bakeW * scaleBy), Math.round(tile.bakeH * scaleBy))
            asynchronous: false
            smooth: true
        }
        // laid out once at 240x150 and scaled: a resize moves one transform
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
        text: typeof AppearanceDraft !== "undefined" && AppearanceDraft.readying === tile.themeId && AppearanceDraft.readyFrom === "tile"
              ? AppearanceDraft.readyLabel
              : tile.name + (tile.current && typeof ThemeBackend !== "undefined" && ThemeBackend.dirty ? " · Edited" : "")
        ink: tile.current ? (tile.r > 0 ? "textOnSelected" : "text") : "textDim"
        elide: Text.ElideRight
        font { pixelSize: Theme.fs(11); family: Theme.fontFamily; weight: tile.current ? Theme.weightMedium : Font.Normal }
        // a theme's name is a name people give; the readying words are a label
        font.capitalization: typeof AppearanceDraft !== "undefined" && AppearanceDraft.readying === tile.themeId
                             && AppearanceDraft.readyFrom === "tile" ? Theme.labelCaps : Theme.contentCaps
    }
    // a right-click or a long press: the menu at the pointer
    MouseArea {
        id: ma
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        property bool held: false
        // the theme's bundled font loads before a pick, not during it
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
        InkText { anchors.centerIn: parent; text: "▾"; ink: Theme.btnInk("text"); font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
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
        // melo's own mark, not a theme's glyph: themes draw the player's icons
        Glyph { anchors.centerIn: parent; size: Theme.glyph(13); name: "star"
                color: tile.pinned ? Theme.textOnAccent : Theme.textOnButton
                glyphs: ({ star: { fill: tile.pinned, ink: 19.0, paths: ["M12 2.5L14.9 8.6L21.5 9.4L16.6 13.9L17.9 20.5L12 17.2L6.1 20.5L7.4 13.9L2.5 9.4L9.1 8.6Z"] } }) }
        MouseArea { id: pinMa; anchors.fill: parent; hoverEnabled: true; onClicked: tile.pinClicked() }
    }
}
