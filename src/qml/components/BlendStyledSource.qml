import QtQuick
import ".."

Item {
    required property BlendSurface bs
    readonly property alias fill: fill
    width: 0; height: 0; clip: true
    visible: bs.wantSource
    StyledFill {
        id: fill
        width: bs.width; height: bs.height
        kind: bs.kind; params: bs.params; colourA: bs.colour
        layers: bs.layers
        backdrop: bs.backdrop
        pictureScale: bs.pictureScale
        mask: bs.cornerMask
        maskKey: bs.maskKey
        rad: bs.rad
        coarseField: true
        opacity: bs.fillOpacity
        layer.enabled: true
    }
}
