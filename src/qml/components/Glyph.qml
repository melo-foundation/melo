import QtQuick
import QtQuick.Shapes
import QtQuick.Window
import ".."

// The drawing of an icon, on its own: the paths of a named glyph at a size
// in a colour. Icon draws itself with one, and its halo draws copies of one
// — a component cannot hold an instance of itself, so the drawing lives
// here and Icon is the reader of the theme around it.
Item {
    id: g
    property string name
    property color color: "#aaaaaa"
    property real size: 14
    property real strokeWidth: 2
    property var glyphs: ({})
    width: size; height: size
    readonly property var spec: glyphs[name] ?? { fill: false, paths: [] }
    // an image in place of paths: `tint` draws its coverage in the glyph's colour,
    // `smooth: false` keeps its pixels square
    readonly property bool isImage: typeof spec.image === "string" && spec.image.length > 0
    readonly property var p: isImage ? [] : (spec.paths ?? [])
    readonly property color fillC: spec.fill ? color : "transparent"
    readonly property color strokeC: spec.fill ? "transparent" : color
    readonly property real vb: spec.vb ?? 24
    readonly property real swRaw: spec.sw ?? strokeWidth
    // `fit` scales each glyph so its ink (measured per glyph, in its own units) is the
    // same fraction of the box; unfitted, an eq draws 71% wider than a play at the
    // same `size` and rows move when their icons change. `inkFill` is the one
    // tunable. The stroke is divided back out so it does not thin as a glyph shrinks.
    readonly property real inkFill: 0.75          // 18 of a 24 box
    readonly property real ink: spec.ink ?? vb
    readonly property real inkSw: spec.fill ? 0 : swRaw
    readonly property real fit: ink > inkSw ? (inkFill * vb - inkSw) / (ink - inkSw) : 1
    readonly property real sw: swRaw / fit
    readonly property real k: size / vb * fit
    // the window's own scale: under fractional scaling the screen's is a whole number
    readonly property real dpr: GridUi.dpr > 1 ? GridUi.dpr
                              : Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    // A glyph of only horizontal and vertical lines is drawn on the pixel grid at a
    // whole-pixel width, or its lines come out different weights (a 2-unit line at
    // 16 px is 1.33 px wide). Null when any path is not such a line.
    readonly property int lineDev: spec.fill ? 0 : Math.max(1, Math.round(sw * k * dpr))
    // A fill whose edges all sit on one grid step is pixel art: each step is a whole
    // number of device pixels, or its equal blocks round to unequal widths. Only
    // when that moves the size by 20% or less.
    readonly property var grid: {
        if (!spec.fill || p.length === 0 || p.some((s) => /[.e]/.test(s))) return null
        const nums = p.join(" ").match(/-?\d+/g).map(Number)
        const gcd = (a, b) => b ? gcd(b, a % b) : a
        const unit = nums.reduce((a, v) => gcd(a, Math.abs(v - nums[0])), 0)
        const step = unit * k * dpr, stepDev = Math.round(step)
        return unit > 0 && stepDev > 0 && Math.abs(stepDev - step) <= 0.2 * step
            ? { unit: unit, base: nums[0], stepDev: stepDev } : null
    }
    readonly property var hinted: hintPaths(p, k, size / 2 - vb / 2 * k, dpr, lineDev)
    function hintPaths(paths, k, t, d, n) {
        if (!paths || paths.length === 0) return null
        // Rounded outward from the glyph's centre, so lines the same distance from it
        // stay the same distance apart. A stroke's centre sits mid-pixel for an odd
        // width and on a pixel edge otherwise; a fill's edges sit on pixel edges.
        const c = size / 2 * d
        const c0 = n % 2 ? Math.floor(c) + 0.5 : Math.round(c)
        const gr = grid
        const o = gr ? Math.round(c + (gr.base - vb / 2) * gr.stepDev / gr.unit) : 0
        const snap = gr ? (v) => (o + (v - gr.base) * gr.stepDev / gr.unit) / d : (v) => {
            const off = (v * k + t) * d - c
            return (c0 + Math.sign(off) * Math.round(Math.abs(off))) / d
        }
        const out = []
        for (const path of paths) {
            const tok = path.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g)
            if (!tok) return null
            let cmd = "", x = 0, y = 0, sx = 0, sy = 0, s = ""
            for (let i = 0; i < tok.length;) {
                if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++]
                if (cmd === "Z") {
                    if (i < tok.length && !/[A-Za-z]/.test(tok[i])) return null
                    s += "Z"; x = sx; y = sy; continue
                }
                let nx = x, ny = y
                if (cmd === "M" || cmd === "L") { nx = +tok[i++]; ny = +tok[i++] }
                else if (cmd === "H") nx = +tok[i++]
                else if (cmd === "V") ny = +tok[i++]
                else return null
                if (isNaN(nx) || isNaN(ny)) return null
                if (cmd === "L" && nx !== x && ny !== y) return null   // diagonal
                s += (cmd === "M" ? "M" : "L") + snap(nx) + " " + snap(ny)
                if (cmd === "M") { sx = nx; sy = ny; cmd = "L" }
                x = nx; y = ny
            }
            out.push(s)
        }
        return out
    }
    readonly property var drawn: hinted ?? p
    // Pixel art lands on the screen's pixels too: where the glyph sits in the
    // window is read once a frame and its fraction of a device pixel taken off.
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
        // a fill on the pixel grid has nothing to smooth, and smoothing seams it
        // where two of its blocks meet
        readonly property bool crisp: g.hinted !== null && g.spec.fill === true
        preferredRendererType: crisp ? Shape.GeometryRenderer : Shape.CurveRenderer
        antialiasing: !crisp
        // scaling is about (0,0), so a glyph fitted smaller than its box would
        // sit in the top-left corner of it; put its centre back in the middle
        transform: [ Scale { xScale: g.hinted ? 1 : g.k; yScale: g.hinted ? 1 : g.k },
                     Translate { x: g.hinted ? g.alignX : g.size / 2 - g.vb / 2 * g.k
                                 y: g.hinted ? g.alignY : g.size / 2 - g.vb / 2 * g.k } ]

    }
    // Grow-only: a ShapePath for each subpath the drawing has needed so far, the rest
    // drawing an empty path as before. Shape takes paths appended after completion.
    property int pathsMade: 0
    onDrawnChanged: {
        for (; pathsMade < Math.min(drawn.length, 9); ++pathsMade)
            shape.data.push(Parts.make("GlyphPath.qml", shape, { g: g, index: pathsMade }))
    }
    // the picture takes the share of the box a path glyph's ink does
    Loader {
        anchors.centerIn: parent
        width: g.size * g.inkFill; height: width
        active: g.isImage
        sourceComponent: Item {
            id: box
            readonly property bool tint: g.spec.tint === true
            // tinted, the picture is only the shader's texture: held in a zero-sized clip,
            // where it is still a texture provider but draws nothing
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
                    // Qt applies the window's ratio itself to image:// and vector sources
                    readonly property bool scalable: String(source).startsWith("image:")
                                                     || /(svgz?|pdf)$/.test(String(source).split(/[?#]/)[0])
                    readonly property real ratio: scalable ? 1 : g.dpr
                    sourceSize: smooth ? Qt.size(Math.ceil(width * ratio), Math.ceil(height * ratio)) : undefined
                }
            }
            // tinted: the glyph's colour, the picture's alpha as its coverage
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
