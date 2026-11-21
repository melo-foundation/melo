import QtQuick
import ".."

// BlendSurface's styled fill rendered to a texture for BlendRect. The item is the
// zero-sized clip: a source only has a texture if it renders, and one that renders
// also draws unless something clips it away.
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
