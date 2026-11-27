import QtQuick
import ".."

// A StyledFill's chain: each layer rendered to a texture and composited onto the one
// below; only the last rung draws on screen. Rungs live in the zero-sized clip, since an
// undrawn source hands over an empty texture. `fill` is the StyledFill.
Item {
    id: chain
    property StyledFill fill: null
    anchors.fill: parent
    // None once the stack stops chaining: a dropped part lives until its deferred delete,
    // and a rung fed a stack it was not built for binds a texture-less item
    readonly property int layers: fill && fill.chained ? fill.stack.length : 0
    Item {
        width: 0; height: 0; clip: true
        Repeater {
            id: chainFills
            model: chain.layers
            FillLayer {
                required property int index
                width: chain.fill.width; height: chain.fill.height
                host: chain.fill
                maskColour: chain.fill.maskColour && chain.fill.mask !== null
                pictureScale: chain.fill.pictureScale
                modelData: chain.fill.stack[index]
                picture: lImage && chain.fill.pics.built >= 0 && chain.fill.pics.count > index ? chain.fill.pics.itemAt(index) : null
                // a filter has nothing of its own to render: no texture
                readonly property bool isFilter: Theme.isFilter(lKind)
                visible: !isFilter
                layer.enabled: !isFilter
            }
        }
        Repeater {
            id: chainSteps
            model: chain.layers
            BlendStep {
                required property int index
                readonly property var lay: chain.fill.stack[index]
                readonly property string lKind: Theme.sourceOf(lay)
                width: chain.fill.width; height: chain.fill.height
                blank: chain.fill.blank
                // the rung under this one — or, for the first rung above
                // the bottom layer, that layer's own texture in place of
                // a rung
                below: index === 0 ? null
                     : index === 1 && chain.fill.bottomIsTexture
                       ? (chainFills.count > 0 ? chainFills.itemAt(0) : null)
                       : (chainSteps.count > index ? chainSteps.itemAt(index - 1) : null)
                // Null while the layer has no texture: a delegate that becomes a
                // filter, or stops being one, only toggles layer.enabled, and a
                // ShaderEffect holding the same item keeps sampling its old texture.
                above: chainFills.count > index && chainFills.itemAt(index).layer.enabled
                       ? chainFills.itemAt(index) : null
                // ...and then rung 0 is nothing at all: no target, no draw
                readonly property bool spare: index === 0 && chain.fill.bottomIsTexture
                visible: !spare
                mode: Theme.blendIndex(lay.blend)
                amount: Theme.layerAlpha(lay)
                // ...or a filter of what is under it, within its mask
                filter: Theme.filterIndex(lKind)
                maskItem: chain.fill.mask
                field: chain.fill.field
                msk: Qt.vector4d(Math.max(0, Theme.maskModes.indexOf(String(lay.mask))),
                                 lay.maskDist !== undefined ? lay.maskDist : 3,
                                 lay.phase !== undefined ? lay.phase : 0, chain.fill.fieldReach)
                par2: Theme.filterPars(lKind, lay)[0]
                par3: Theme.filterPars(lKind, lay)[1]
                par4: Theme.filterPars(lKind, lay)[2] || Qt.vector4d(0, 0, 0, 0)
                par5: Theme.filterPars(lKind, lay)[3] || Qt.vector4d(0, 0, 0, 0)
                par6: Theme.filterPars(lKind, lay)[4] || Qt.vector4d(0, 0, 0, 0)
                pal: Theme.paletteVecs(lKind, lay)
                layer.enabled: !spare
            }
        }
    }
    // ...and the last rung, put on screen. A composite with nothing
    // under it is a plain draw, so this is the same shader rather than
    // another one.
    BlendStep {
        anchors.fill: parent
        visible: chain.layers > 0 && chainSteps.count === chain.layers
        blank: chain.fill ? chain.fill.blank : null
        below: null
        above: chainSteps.count > 0 ? chainSteps.itemAt(chainSteps.count - 1) : null
        mode: 0
    }
}
