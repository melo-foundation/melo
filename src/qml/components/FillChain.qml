import QtQuick
import ".."

Item {
    id: chain
    property StyledFill fill: null
    anchors.fill: parent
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
                readonly property bool isFilter: Theme.isFilter(lKind)
                readonly property bool own: !isFilter && !(index === 0 && chain.sharedBase !== null)
                visible: own
                layer.enabled: own
                follows: own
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
                readonly property bool spare: (index === 0 && chain.fill.bottomIsTexture) || index === chain.layers - 1
                visible: !spare
                layer.enabled: !spare
            }
        }
    }
    readonly property var base: fill !== null && layers > 1 ? fill.stack[0] : null
    readonly property bool shareable: base !== null && fill.bottomIsTexture && !fill.local && !fill.maskColour
                                      && fill.lineHeightPx === 0 && fill.gridScale === 1 && Theme.windowStill(base)
    readonly property string shareKey: shareable ? Theme.windowKey(base) : ""
    property Item sharedBase: null
    property FillCache shareCache: null
    property string heldShare: ""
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
    Rung {
        id: topRung
        anchors.fill: parent
        fill: chain.fill; fills: chainFills; steps: chainSteps; count: chain.layers; shared: chain.sharedBase
        at: chain.layers - 1
        visible: chain.layers > 0 && chainSteps.count === chain.layers
    }
    component Rung: BlendStep {
        property StyledFill fill: null
        property Repeater fills: null
        property Repeater steps: null
        property int count: 0
        property Item shared: null
        readonly property bool overShared: lay !== null && at === 1 && shared !== null && fill.bottomIsTexture
        property int at: -1
        scr: fill ? Qt.vector4d(fill.gridDpr, fill.gridScale, 0, 0) : Qt.vector4d(1, 1, 0, 0)
        readonly property var lay: fill && at >= 0 && at < count ? fill.stack[at] : null
        readonly property string lKind: lay ? Theme.sourceOf(lay) : ""
        blank: fill ? fill.blank : null
        below: !lay || at === 0 ? null
             : at === 1 && fill.bottomIsTexture
               ? (shared !== null ? shared : fills.count > 0 ? fills.itemAt(0) : null)
               : (steps.count > at ? steps.itemAt(at - 1) : null)
        above: lay && fills.count > at && fills.itemAt(at) && fills.itemAt(at).layer.enabled ? fills.itemAt(at) : null
        mode: lay ? Theme.blendIndex(lay.blend) : 0
        amount: lay ? Theme.layerAlpha(lay) : 1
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
        readonly property var layNow: filter > 0 ? Theme.leverLayer(lay, fill.visible) : null
        readonly property var layFed: filter === 10 && at + 1 < count
                                      ? Theme.ditherFed(layNow, Theme.leverLayer(fill.stack[at + 1], fill.visible)) : layNow
        readonly property var vecs: filter > 0 ? Theme.filterVecs(lKind, layFed) : null
        readonly property var pars: vecs !== null ? vecs.pars : none
        readonly property var none: []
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
        par6: { const v = pars[4] || zero; return flatBelow ? Qt.vector4d(0, v.y, v.z, v.w) : v }
        pal: vecs !== null ? vecs.pal : none
    }
}
