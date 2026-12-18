import QtQuick
import Melo 1.0

BlendRect {
    required property BlendSurface bs
    anchors.fill: parent
    visible: bs.wantRect
    color: Qt.rgba(bs.colour.r, bs.colour.g, bs.colour.b, 1)
    source: bs.blend.length > 0
            ? (bs.adaptive ? (bs.adaptiveSource ? bs.adaptiveSource.fill : null)
                           : bs.styled && bs.styledSource ? bs.styledSource.fill : null) : null
    mode: bs.hwMode
}
