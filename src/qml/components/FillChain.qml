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
                // the bottom layer the window's shared texture stands for draws nothing of its own
                readonly property bool own: !isFilter && !(index === 0 && chain.sharedBase !== null)
                visible: own
                layer.enabled: own
                follows: own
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
                fill: chain.fill; fills: chainFills; steps: chainSteps; count: chain.layers; shared: chain.sharedBase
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
    // A still bottom layer drawn by its place in the window is the same for every chain in the
    // window: they sample the window's one texture of it (FillCache.fill) at their own place,
    // and scrolling redraws nothing. Not under a scale: a scaled item draws the pattern of its
    // unscaled box.
    readonly property var base: fill !== null && layers > 1 ? fill.stack[0] : null
    readonly property bool shareable: base !== null && fill.bottomIsTexture && !fill.local && !fill.maskColour
                                      && fill.lineHeightPx === 0 && fill.gridScale === 1 && Theme.windowStill(base)
    readonly property string shareKey: shareable ? Theme.windowKey(base) : ""
    property Item sharedBase: null
    property FillCache shareCache: null
    property string heldShare: ""
    // the new one before the old one is let go, as StyledFill.rebindField does
    function rebindShare() {
        const c = fill !== null ? Theme.fillCache(fill.Window.window) : null
        if (c !== shareCache) {
            if (heldShare.length > 0 && shareCache) shareCache.release(heldShare)
            heldShare = ""; shareCache = c
        }
        if (!shareCache) { sharedBase = null; return }
        if (heldShare === shareKey) return
        const old = heldShare
        heldShare = shareKey
        sharedBase = shareKey.length > 0 ? shareCache.fill(shareKey, base) : null
        if (old.length > 0) shareCache.release(old)
    }
    onShareKeyChanged: Qt.callLater(rebindShare)
    Component.onCompleted: Qt.callLater(rebindShare)
    Component.onDestruction: if (heldShare.length > 0 && shareCache) shareCache.release(heldShare)
    // The top rung draws on screen: its result is nobody's backdrop, so it needs no target
    Rung {
        id: topRung
        anchors.fill: parent
        fill: chain.fill; fills: chainFills; steps: chainSteps; count: chain.layers; shared: chain.sharedBase
        at: chain.layers - 1
        visible: chain.layers > 0 && chainSteps.count === chain.layers
    }
    // Rung `at` of `chain`'s stack
    component Rung: BlendStep {
        property StyledFill fill: null
        property Repeater fills: null
        property Repeater steps: null
        property int count: 0
        property Item shared: null   // the window's texture of the bottom layer, when it has one
        // the first rung above the bottom layer reads it
        readonly property bool overShared: lay !== null && at === 1 && shared !== null && fill.bottomIsTexture
        property int at: -1
        // device px per px and the fill's scale on screen, as it measures them (StyledFill.updateGrid)
        scr: fill ? Qt.vector4d(fill.gridDpr, fill.gridScale, 0, 0) : Qt.vector4d(1, 1, 0, 0)
        readonly property var lay: fill && at >= 0 && at < count ? fill.stack[at] : null
        readonly property string lKind: lay ? Theme.sourceOf(lay) : ""
        blank: fill ? fill.blank : null
        // the rung under this one, or, for the first rung above the bottom layer, that
        // layer's own texture in place of a rung
        below: !lay || at === 0 ? null
             : at === 1 && fill.bottomIsTexture
               ? (shared !== null ? shared : fills.count > 0 ? fills.itemAt(0) : null)
               : (steps.count > at ? steps.itemAt(at - 1) : null)
        // Null while the layer has no texture: a delegate that becomes a filter, or stops
        // being one, only toggles layer.enabled, and a ShaderEffect holding the same item
        // keeps sampling its old texture.
        above: lay && fills.count > at && fills.itemAt(at) && fills.itemAt(at).layer.enabled ? fills.itemAt(at) : null
        mode: lay ? Theme.blendIndex(lay.blend) : 0
        amount: lay ? Theme.layerAlpha(lay) : 1
        // ...or a filter of what is under it, within its mask
        filter: Theme.filterIndex(lKind)
        maskItem: (filter > 0 || overShared) && fill ? fill.mask : null
        win: overShared && shared !== null ? Qt.vector4d((fill.geo0.x - shared.x) / shared.width, (fill.geo0.y - shared.y) / shared.height,
                                      fill.width / shared.width, fill.height / shared.height)
                        : zero
        field: filter > 0 && fill ? fill.field : null
        msk: !lay ? Qt.vector4d(0, 3, 0, 0)
           : Qt.vector4d(Math.max(0, Theme.maskModes.indexOf(String(lay.mask))),
                         lay.maskDist !== undefined ? lay.maskDist : 3,
                         lay.phase !== undefined ? lay.phase : 0, fill.fieldReach)
        // a filter's options once a rung; a fill rung reads none
        // the layer under a lever step on its tint's layers, while the fill is shown
        readonly property var layNow: filter > 0 ? Theme.leverLayer(lay, fill.visible) : null
        // a dither under a depth takes the depth's set (Theme.ditherFed)
        readonly property var layFed: filter === 10 && at + 1 < count
                                      ? Theme.ditherFed(layNow, Theme.leverLayer(fill.stack[at + 1], fill.visible)) : layNow
        readonly property var vecs: filter > 0 ? Theme.filterVecs(lKind, layFed) : null
        readonly property var pars: vecs !== null ? vecs.pars : none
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
        // edges off over flat ground; a fed depth's levels (yzw) stay
        par6: { const v = pars[4] || zero; return flatBelow ? Qt.vector4d(0, v.y, v.z, v.w) : v }
        pal: vecs !== null ? vecs.pal : none
    }
}
