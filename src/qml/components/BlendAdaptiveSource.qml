import QtQuick

// BlendSurface's adaptive shader rendered to a texture for BlendRect, in a zero-sized clip.
Item {
    required property BlendSurface bs
    readonly property alias fill: fill
    width: 0; height: 0; clip: true
    visible: bs.wantAdaptiveSource
    HueLum {
        id: fill
        width: bs.width
        height: bs.height
        backdrop: bs.adaptive ? bs.backdrop : null
        mask: bs.cornerMask
        hue: bs.amounts.x
        lum: bs.amounts.y
        sat: bs.amounts.z
        opacity: bs.amounts.w
        layer.enabled: true
    }
}
