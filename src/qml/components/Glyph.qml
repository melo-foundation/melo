import QtQuick
import QtQuick.Shapes
import QtQuick.Window
import ".."
import "glyphhint.js" as GlyphHint

Item {
    id: g
    property string name
    property color color: "#aaaaaa"
    property real size: 14
    property real strokeWidth: 2
    property real strokePx: 0
    property var glyphs: ({})
    width: size; height: size
    readonly property var spec: glyphs[name] ?? { fill: false, paths: [] }
    readonly property bool isImage: typeof spec.image === "string" && spec.image.length > 0
    readonly property bool isText: typeof spec.text === "string"
    property string textAs: ""
    property bool underline: false
    readonly property string shownText: isText ? (textAs.length > 0 ? textAs : spec.text) : ""
    readonly property var p: isImage || isText ? [] : (spec.paths ?? [])
    readonly property color fillC: spec.fill ? color : "transparent"
    readonly property color strokeC: spec.fill ? "transparent" : color
    readonly property real vb: spec.vb ?? 24
    readonly property real swRaw: strokePx > 0 && size > 0 ? strokePx * vb / size : spec.sw ?? strokeWidth
    readonly property real inkFill: 0.75
    readonly property real ink: spec.ink ?? vb
    readonly property real inkSw: spec.fill ? 0 : swRaw
    readonly property real fit: ink > inkSw ? (inkFill * vb - inkSw) / (ink - inkSw) : 1
    readonly property real sw: swRaw / fit
    readonly property real k: size / vb * fit
    readonly property real dpr: GridUi.dpr > 1 ? GridUi.dpr
                              : Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    readonly property int lineDev: spec.fill ? 0 : Math.max(1, Math.round(sw * k * dpr))
    readonly property var grid: GlyphHint.grid(!!spec.fill, p, k, dpr)
    readonly property var hinted: GlyphHint.hint(p, k, size / 2 - vb / 2 * k, dpr, lineDev, size, vb, grid)
    readonly property var drawn: hinted ?? p
    property real alignX: 0
    property real alignY: 0
    function align() {
        if (!Window.window) return
        const q = mapToItem(null, 0, 0)
        const ax = (Math.round(q.x * dpr) - q.x * dpr) / dpr, ay = (Math.round(q.y * dpr) - q.y * dpr) / dpr
        if (ax !== alignX) alignX = ax
        if (ay !== alignY) alignY = ay
    }
    Connections {
        target: g.grid !== null && g.visible && typeof FrameClock !== "undefined" ? FrameClock : null
        function onSyncing() { g.align() }
    }
    readonly property real drawnSw: hinted ? lineDev / dpr : sw
    Shape {
        id: shape
        anchors.fill: parent
        visible: !g.isImage
        readonly property bool crisp: g.hinted !== null && g.spec.fill === true
        preferredRendererType: crisp ? Shape.GeometryRenderer : Shape.CurveRenderer
        antialiasing: !crisp
        transform: [ Scale { xScale: g.hinted ? 1 : g.k; yScale: g.hinted ? 1 : g.k },
                     Translate { x: g.hinted ? g.alignX : g.size / 2 - g.vb / 2 * g.k
                                 y: g.hinted ? g.alignY : g.size / 2 - g.vb / 2 * g.k } ]

    }
    property int pathsMade: 0
    onDrawnChanged: {
        for (; pathsMade < Math.min(drawn.length, 9); ++pathsMade)
            shape.data.push(Parts.make("GlyphPath.qml", shape, { g: g, index: pathsMade }))
    }
    Component {
        id: textGlyph
        Text {
            text: g.shownText
            color: g.color
            textFormat: Text.PlainText
            horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignVCenter
            font { pixelSize: Theme.fs(g.size * 0.9 / Math.max(0.1, Theme.uiScale)); family: Theme.fontFamily; weight: Font.Bold
                   underline: g.underline }
        }
    }
    Rectangle {
        visible: g.underline && !g.isText
        width: g.size; height: Math.max(1, Math.round(g.size / 14))
        y: g.size - height
        color: g.color
    }
    Loader {
        id: glyphLoader
        anchors.centerIn: parent
        width: g.isText ? g.size : g.size * g.inkFill; height: width
        active: g.isImage || g.shownText.length > 0
        sourceComponent: g.isText ? textGlyph : imageGlyph
    }
    readonly property real contentWidth: g.isText && glyphLoader.item ? Math.max(g.size, (glyphLoader.item as Text).implicitWidth) : g.size
    readonly property real contentHeight: g.isText && glyphLoader.item ? Math.max(g.size, (glyphLoader.item as Text).implicitHeight) : g.size
    Component {
        id: imageGlyph
        Item {
            id: box
            readonly property bool tint: g.spec.tint === true
            Item {
                width: box.tint ? 0 : box.width; height: box.tint ? 0 : box.height
                clip: box.tint
                Image {
                    id: pic
                    width: box.width; height: box.height
                    readonly property string named: Theme.picture(g.spec.image, g.dpr)
                    readonly property var anim: named && typeof AnimatedImages !== "undefined" && AnimatedImages
                                                ? AnimatedImages.track(named) : null
                    readonly property bool showing: g.visible && Window.window !== null && Window.window.visible
                                                    && Window.window.visibility !== Window.Minimized
                    onShowingChanged: if (anim) anim.use(this, showing)
                    onAnimChanged: if (anim) anim.use(this, showing); else if (typeof AnimatedImages !== "undefined" && AnimatedImages) AnimatedImages.drop(this)
                    Component.onDestruction: if (anim) anim.drop(this)
                    source: anim ? anim.source : named
                    fillMode: Image.PreserveAspectFit
                    smooth: g.spec.smooth !== false
                    mipmap: smooth
                    readonly property bool scalable: String(source).startsWith("image:")
                                                     || /(svgz?|pdf)$/.test(String(source).split(/[?#]/)[0])
                    readonly property real ratio: scalable ? 1 : g.dpr
                    sourceSize: smooth ? Qt.size(Math.ceil(width * ratio), Math.ceil(height * ratio)) : undefined
                }
            }
            ShaderEffect {
                objectName: "glyphTint"
                visible: box.tint && pic.status === Image.Ready
                anchors.centerIn: parent
                width: pic.paintedWidth; height: pic.paintedHeight
                property variant source: pic
                property vector4d ink: Qt.vector4d(g.color.r, g.color.g, g.color.b, g.color.a)
                fragmentShader: Qt.resolvedUrl("glyphtint.frag.qsb")
            }
        }
    }
}
