import QtQuick
import Qt5Compat.GraphicalEffects
import ".."

// A strip of chips that drags sideways with momentum, its overflow edges in Theme.overflowEdge.
// The page places it and gives the chips: `delegate` over `model`, each a SelectTab in
// Theme.chips as high as the bar; `row` is the strip they sit in. The masks and the cut
// rules ride in the content, the rules held to the bar's edges by contentX.
Flickable {
    id: chipBar
    property alias model: chipRep.model
    property alias delegate: chipRep.delegate
    readonly property alias row: chipRow
    readonly property alias count: chipRep.count
    // the page's grid: its cut is the neighbouring cell's rule
    property bool ruled: false
    // theme scopes of the chips and of their track
    property string chipScope: ""
    property string trackScope: ""
    contentWidth: chipRow.width
    flickableDirection: Flickable.HorizontalFlick
    clip: true

    readonly property bool fadeLeft: contentX > 2
    readonly property bool fadeRight: contentX < contentWidth - width - 2
    // Theme.overflowEdge: "cut" clips hard with a rule, the others mask the edge
    layer.enabled: (fadeLeft || fadeRight) && !Theme.overflowCut
    // OpacityMask, not MultiEffect: MultiEffect's mask is an alpha threshold (at
    // maskThresholdMin 0 nothing is cut), while OpacityMask multiplies by alpha.
    layer.effect: OpacityMask { maskSource: Theme.overflowDither ? chipDither : chipMask }
    SegmentTrack { strip: chipRow; style: Theme.chips; separator: Theme.chipSeparator
                   readonly property string themeScope: chipBar.trackScope
                   readonly property string themeLabel: "Chip track" }
    Row {
        id: chipRow
        readonly property string themeScope: chipBar.chipScope
        readonly property string themeLabel: "Chips"
        spacing: Theme.chipStrip(Theme.gap(6))
        Repeater { id: chipRep }
    }

    // The chips fade their own alpha; a translucent Theme.window over them would
    // tint, not hide. A plain Rectangle: MultiEffect makes the texture itself, and a
    // layer of its own left nothing to sample. Stops bind through the id because
    // `parent` inside a Gradient is the Gradient, which gave NaN.
    Rectangle {
        id: chipMask
        width: chipBar.width
        height: chipBar.height
        visible: false
        // A long linear ramp dims a wide band of chips instead of ending
        // them: short, and weighted so most of the alpha is gone in the
        // first few pixels.
        readonly property real edge: Math.min(0.09, 12 / Math.max(1, width))
        gradient: Gradient {
            orientation: Gradient.Horizontal
            GradientStop { position: 0.0
                           color: chipBar.fadeLeft ? "#00ffffff" : "#ffffffff" }
            GradientStop { position: chipMask.edge * 0.45
                           color: chipBar.fadeLeft ? "#a0ffffff" : "#ffffffff" }
            GradientStop { position: chipMask.edge; color: "#ffffffff" }
            GradientStop { position: 1 - chipMask.edge; color: "#ffffffff" }
            GradientStop { position: 1 - chipMask.edge * 0.45
                           color: chipBar.fadeRight ? "#a0ffffff" : "#ffffffff" }
            GradientStop { position: 1.0
                           color: chipBar.fadeRight ? "#00ffffff" : "#ffffffff" }
        }
    }

    // `overflowEdge` "dither": the same band as the fade, its alpha an ordered (Bayer 4x4)
    // pattern of whole pixels, so the chips break up into the ground with no soft alpha
    Canvas {
        id: chipDither
        width: chipBar.width
        height: chipBar.height
        visible: false
        readonly property bool on: Theme.overflowDither
        readonly property real band: Math.min(chipMask.edge * width, 12)
        onWidthChanged: if (on) requestPaint()
        onHeightChanged: if (on) requestPaint()
        onOnChanged: if (on) requestPaint()
        Connections { target: chipBar; function onFadeLeftChanged() { chipDither.requestPaint() }
                                       function onFadeRightChanged() { chipDither.requestPaint() } }
        onPaint: {
            const ctx = getContext("2d")
            ctx.reset()
            ctx.fillStyle = "#ffffff"
            const b = Math.max(1, Math.round(band)), w = Math.round(width), h = Math.round(height)
            ctx.fillRect(b, 0, Math.max(0, w - 2 * b), h)
            const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
            for (let x = 0; x < b; x++) {
                // how much of the column stays, 0 at the very edge to 1 at the band's end
                const keep = (x + 0.5) / b
                for (let y = 0; y < h; y++) {
                    const t = (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16
                    if (!chipBar.fadeLeft || keep > t) ctx.fillRect(x, y, 1, 1)
                    if (!chipBar.fadeRight || keep > t) ctx.fillRect(w - 1 - x, y, 1, 1)
                }
            }
        }
    }
    // `overflowEdge` "cut": a hard edge, a 1 px rule where the chips are clipped
    // in the grid the neighbouring cell's rule is that cut
    Rectangle { visible: Theme.overflowCut && !chipBar.ruled && chipBar.fadeLeft; x: chipBar.contentX
                width: 1; height: chipBar.height; color: Theme.border }
    Rectangle { visible: Theme.overflowCut && !chipBar.ruled && chipBar.fadeRight; x: chipBar.contentX + chipBar.width - 1
                width: 1; height: chipBar.height; color: Theme.border }
}
