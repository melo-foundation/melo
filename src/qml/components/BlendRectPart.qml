import QtQuick
import Melo 1.0

// BlendSurface's hardware blend: the colour, or a rendered source, combined by mode.
BlendRect {
    required property BlendSurface bs
    anchors.fill: parent
    visible: bs.wantRect
    // Full alpha: opacity sliders do not apply to a hardware mode (half an invert is
    // not expressible). White for a plain invert, a tint for the rest.
    color: Qt.rgba(bs.colour.r, bs.colour.g, bs.colour.b, 1)
    source: bs.blend.length > 0
            ? (bs.adaptive ? (bs.adaptiveSource ? bs.adaptiveSource.fill : null)
                           : bs.styled && bs.styledSource ? bs.styledSource.fill : null) : null
    mode: bs.hwMode
}
