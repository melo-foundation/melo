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
                follows: !isFilter
                // One colour edge to edge is one texel: a rung samples it anywhere
                readonly property bool flat: lKind === "colour" && !chain.fill.mask
                                             && Theme.maskModes.indexOf(String(modelData.mask)) <= 0
                layer.textureSize: flat ? Qt.size(1, 1) : Qt.size(0, 0)
            }
        }
        Repeater {
            id: chainSteps
            model: chain.layers
            Rung {
                required property int index
                fill: chain.fill; fills: chainFills; steps: chainSteps; count: chain.layers
                at: spare ? -1 : index
                width: chain.fill.width; height: chain.fill.height
                // No target and no draw for rung 0 over a bottom layer that is its own
                // texture, nor for the top rung, which is the one on screen
                readonly property bool spare: (index === 0 && chain.fill.bottomIsTexture) || index === chain.layers - 1
                visible: !spare
                layer.enabled: !spare
            }
        }
    }
    // The top rung draws on screen: its result is nobody's backdrop, so it needs no target
    Rung {
        id: topRung
        anchors.fill: parent
        fill: chain.fill; fills: chainFills; steps: chainSteps; count: chain.layers
        at: chain.layers - 1
        visible: chain.layers > 0 && chainSteps.count === chain.layers
    }
    // the filter rungs' device pixel ratio and scale on screen (StyledFill.updateGrid)
    function grid(r, s) {
        const set = (k) => { if (k.filter > 0 && (k.scr.x !== r || k.scr.y !== s)) k.scr = Qt.vector4d(r, s, 0, 0) }
        for (let i = 0; i < chainSteps.count; ++i) { const k = chainSteps.itemAt(i); if (k) set(k) }
        set(topRung)
    }
    // Rung `at` of `chain`'s stack
    component Rung: BlendStep {
        property StyledFill fill: null
        property Repeater fills: null
        property Repeater steps: null
        property int count: 0
        property int at: -1
        readonly property var lay: fill && at >= 0 && at < count ? fill.stack[at] : null
        readonly property string lKind: lay ? Theme.sourceOf(lay) : ""
        blank: fill ? fill.blank : null
        // the rung under this one, or, for the first rung above the bottom layer, that
        // layer's own texture in place of a rung
        below: !lay || at === 0 ? null
             : at === 1 && fill.bottomIsTexture
               ? (fills.count > 0 ? fills.itemAt(0) : null)
               : (steps.count > at ? steps.itemAt(at - 1) : null)
        // Null while the layer has no texture: a delegate that becomes a filter, or stops
        // being one, only toggles layer.enabled, and a ShaderEffect holding the same item
        // keeps sampling its old texture.
        above: lay && fills.count > at && fills.itemAt(at).layer.enabled ? fills.itemAt(at) : null
        mode: lay ? Theme.blendIndex(lay.blend) : 0
        amount: lay ? Theme.layerAlpha(lay) : 1
        // ...or a filter of what is under it, within its mask
        filter: Theme.filterIndex(lKind)
        maskItem: filter > 0 && fill ? fill.mask : null
        field: filter > 0 && fill ? fill.field : null
        msk: !lay ? Qt.vector4d(0, 3, 0, 0)
           : Qt.vector4d(Math.max(0, Theme.maskModes.indexOf(String(lay.mask))),
                         lay.maskDist !== undefined ? lay.maskDist : 3,
                         lay.phase !== undefined ? lay.phase : 0, fill.fieldReach)
        // a filter's options once a rung; a fill rung reads none
        // the layer under a lever step on its tint's layers, while the fill is shown
        readonly property var layNow: filter > 0 ? Theme.leverLayer(lay, fill.visible) : null
        readonly property var pars: filter > 0 ? Theme.filterPars(lKind, layNow) : none
        readonly property var none: []
        // nothing but plain colours under it: no edge for dither's edges to keep
        readonly property bool flatBelow: {
            if (filter !== 10 || fill.mask) return false
            for (let i = 0; i < at; ++i) {
                const L = fill.stack[i]
                if (Theme.sourceOf(L) !== "colour" || Theme.maskModes.indexOf(String(L.mask)) > 0) return false
            }
            return true
        }
        par2: pars[0] || zero
        par3: pars[1] || zero
        par4: pars[2] || zero
        par5: pars[3] || zero
        par6: flatBelow ? zero : pars[4] || zero
        pal: filter > 0 ? Theme.paletteVecs(lKind, layNow) : none
    }
}
