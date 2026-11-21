import QtQuick

// BlendSurface's adaptive source alone, drawn alpha-over: no hardware mode to apply.
HueLum {
    required property BlendSurface bs
    anchors.fill: parent
    visible: bs.wantAdaptivePlain
    backdrop: bs.wantAdaptivePlain ? bs.backdrop : null
    mask: bs.cornerMask
    hue: bs.amounts.x
    lum: bs.amounts.y
    sat: bs.amounts.z
    opacity: bs.amounts.w
}
