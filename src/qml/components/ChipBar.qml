import QtQuick
import Qt5Compat.GraphicalEffects
import ".."

Flickable {
    id: chipBar
    property alias model: chipRep.model
    property alias chip: chipRep.delegate
    readonly property alias row: chipRow
    readonly property alias count: chipRep.count
    property bool ruled: false
    property string chipScope: ""
    property string trackScope: ""
    contentWidth: chipRow.width
    flickableDirection: Flickable.HorizontalFlick
    clip: true

    readonly property bool fadeLeft: contentX > 2
    readonly property bool fadeRight: contentX < contentWidth - width - 2
    layer.enabled: (fadeLeft || fadeRight) && !Theme.overflowCut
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

    Rectangle {
        id: chipMask
        width: chipBar.width
        height: chipBar.height
        visible: false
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
                const keep = (x + 0.5) / b
                for (let y = 0; y < h; y++) {
                    const t = (bayer[(y % 4) * 4 + (x % 4)] + 0.5) / 16
                    if (!chipBar.fadeLeft || keep > t) ctx.fillRect(x, y, 1, 1)
                    if (!chipBar.fadeRight || keep > t) ctx.fillRect(w - 1 - x, y, 1, 1)
                }
            }
        }
    }
    Rectangle { visible: Theme.overflowCut && !chipBar.ruled && chipBar.fadeLeft; x: chipBar.contentX
                width: 1; height: chipBar.height; color: Theme.border }
    Rectangle { visible: Theme.overflowCut && !chipBar.ruled && chipBar.fadeRight; x: chipBar.contentX + chipBar.width - 1
                width: 1; height: chipBar.height; color: Theme.border }
}
