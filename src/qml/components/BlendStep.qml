import QtQuick

// One rung of the stack: `below` (everything under this layer) and `above` (the
// layer) blended and composited; the next rung takes the result as its `below`.
// Built only for modes the GPU's blend factors cannot do (see StyledFill).
ShaderEffect {
    id: step
    property Item below: null      // null for the bottom rung: nothing under it
    property Item above: null
    property Item blank: null      // a texture to bind when there is no backdrop
    property int mode: 0
    property real amount: 1        // the layer's own opacity
    // A filter rung: no fill of its own, the layers under it changed instead.
    // What it needs beyond a blend is what a fill's shader needs for its mask
    // mode — the coverage, the distance field — and its own options.
    property int filter: 0
    property Item maskItem: null
    property Item field: null
    property vector4d msk: Qt.vector4d(0, 3, 0, 0)
    property vector4d par2: Qt.vector4d(0, 0, 0, 0)
    property vector4d par3: Qt.vector4d(0, 0, 0, 0)
    property vector4d par4: Qt.vector4d(0, 0, 0, 0)   // and eight more, for a kind with that many
    property vector4d par5: Qt.vector4d(0, 0, 0, 0)
    property vector4d par6: Qt.vector4d(0, 0, 0, 0)
    // device px per px, and the item's scale on screen: the pixelate and dither grid
    property vector4d scr: Qt.vector4d(1, 1, 0, 0)
    // `below` is a texture of the whole window (FillCache.fill): this item's corner and size in it
    property vector4d win: Qt.vector4d(0, 0, 0, 0)
    // a palette filter's sixteen colours (Theme.paletteVecs), each its own uniform
    property var pal: []
    readonly property vector4d pal0: palAt(0)
    readonly property vector4d pal1: palAt(1)
    readonly property vector4d pal2: palAt(2)
    readonly property vector4d pal3: palAt(3)
    readonly property vector4d pal4: palAt(4)
    readonly property vector4d pal5: palAt(5)
    readonly property vector4d pal6: palAt(6)
    readonly property vector4d pal7: palAt(7)
    readonly property vector4d pal8: palAt(8)
    readonly property vector4d pal9: palAt(9)
    readonly property vector4d pal10: palAt(10)
    readonly property vector4d pal11: palAt(11)
    readonly property vector4d pal12: palAt(12)
    readonly property vector4d pal13: palAt(13)
    readonly property vector4d pal14: palAt(14)
    readonly property vector4d pal15: palAt(15)
    function palAt(i) { return i < pal.length ? pal[i] : unset }
    readonly property vector4d unset: Qt.vector4d(0, 0, 0, -1)
    readonly property vector4d zero: Qt.vector4d(0, 0, 0, 0)

    fragmentShader: Qt.resolvedUrl("stackblend.frag.qsb")
    blending: true
    property variant belowTex: below ? below : blank
    property variant aboveTex: above ? above : blank
    property variant mask: maskItem ? maskItem : blank
    property variant shapeMap: field ? field : blank
    // the dither and posterize thresholds' blue-noise tile
    // (posterize 2, dither 10); every other rung binds the blank
    readonly property bool noisy: filter === 2 || filter === 10
    property variant noiseTex: noisy ? noise : blank
    Image { id: noise; visible: false; source: step.noisy ? "bluenoise64.png" : ""; smooth: false }
    property vector4d par: Qt.vector4d(mode, below ? 1 : 0, amount, filter)
    property vector4d geo: Qt.vector4d(Math.max(1, width), Math.max(1, height), maskItem ? 1 : 0, 0)
}
