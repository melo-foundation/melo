import QtQuick
import QtQuick.Window
import ".."

Item {
    id: root
    property Item mask: null
    property real pictureScale: Theme.uiScale
    property string kind: "rainbow"
    property var params: Theme.styledOf(null)
    readonly property var prm: params && typeof params === "object" ? params : Theme.styledOf(null)
    property color colourA: "#ffffff"
    property real lineHeightPx: 0
    property bool local: false
    property Item backdrop: Theme.backdrop
    property bool maskColour: false

    property var layers: null
    readonly property var stack: (Theme.isList(layers) && layers.length > 0) ? layers
        : [({ source: kind, colour: Qt.rgba(colourA.r, colourA.g, colourA.b, 1),
              params: prm, opacity: 1, mask: "all", maskDist: 0 })]

    readonly property int firstDrawn: chained ? 0 : Math.max(Theme.coveredBelow(stack), groundCovers ? 1 : 0)

    property color groundColour: "transparent"
    readonly property bool groundCovers: {
        if (stack.length < 2 || groundColour.a < 1 || opacity < 1) return false
        const b = stack[0]
        return Theme.sourceOf(b) === "colour" && String(b.mask || "all") === "all"
            && String(b.blend || "").length === 0
            && (b.opacity !== undefined ? b.opacity : 1) >= 1
            && Qt.colorEqual(Theme.colorOf(b, "#ffffff"), groundColour)
    }

    layer.enabled: opacity < 1 && stack.length - firstDrawn > 1 && !chained

    readonly property bool analyticShape: rad.x >= 0
    readonly property bool wantsField: {
        if (analyticShape) return false
        for (const L of stack)
            if (Theme.fillShape(Theme.sourceOf(L)) || Theme.maskModes.indexOf(String(L.mask)) > 0) return true
        return false
    }
    readonly property bool anyImage: {
        for (const L of stack) if (Theme.fillImage(Theme.sourceOf(L))) return true
        return false
    }
    readonly property bool hasBlend: {
        for (let i = 1; i < stack.length; ++i)
            if (String(stack[i].blend || "").length > 0) return true
        return false
    }
    readonly property bool chained: Theme.stackChains(stack)
    readonly property bool bottomIsTexture: {
        const b = stack[0]
        if (Theme.isFilter(Theme.sourceOf(b))) return false
        return Theme.layerAlpha(b) >= 1
    }
    readonly property bool bottomPicture: firstDrawn === 0 && Theme.fillImage(Theme.sourceOf(stack[0]))
    readonly property var bottomImage: bottomPicture && pictures.built >= 0 && pictures.count > 0 ? pictures.itemAt(0) : null
    readonly property bool bottomReady: bottomImage !== null && bottomImage.status === Image.Ready
                                        && bottomImage.width > 0
    property bool pictureDrawn: false
    onBottomReadyChanged: if (!bottomReady) Qt.callLater(settleGround)
    readonly property bool groundArmed: bottomReady && Window.window !== null
    onGroundArmedChanged: if (groundArmed) armGround()
    function settleGround() { if (!bottomReady) pictureDrawn = false }
    function armGround() {
        const w = Window.window
        if (!w || pictureDrawn) return
        const once = function() {
            w.frameSwapped.disconnect(once)
            try { root.pictureDrawn = root.bottomReady } catch (e) {}
        }
        w.frameSwapped.connect(once)
    }
    readonly property bool hasAdaptive: {
        for (const L of stack) if (Theme.sourceOf(L) === "adaptive") return true
        return false
    }

    property vector4d geo0: Qt.vector4d(0, 0, 1, 1)
    property vector4d geoScroll: Qt.vector4d(0, 0, 1, 1)
    function updateOrigin() {
        const p = root.Window.window ? root.mapToItem(null, 0, 0) : Qt.point(0, 0)
        const ww = Math.max(1, width), hh = Math.max(1, height)
        if ((stackNeeds & 1) && scroller) {
            const c = mapToItem(scroller.contentItem, 0, 0), s = geoScroll
            if (s.x !== c.x || s.y !== c.y || s.z !== ww || s.w !== hh)
                geoScroll = Qt.vector4d(c.x, c.y, ww, hh)
        }
        if (gridKept) updateGrid()
        restOx = p.x; restOy = p.y
        if (scroller) { restCx = scroller.contentX; restCy = scroller.contentY }
        const g = geo0
        if (g.x === p.x && g.y === p.y && g.z === ww && g.w === hh) return
        geo0 = Qt.vector4d(p.x, p.y, ww, hh)
    }
    property real restOx: 0
    property real restOy: 0
    property real restCx: 0
    property real restCy: 0
    function followContent() {
        if (!scroller) return
        geo0 = Qt.vector4d(restOx - (scroller.contentX - restCx),
                           restOy - (scroller.contentY - restCy),
                           Math.max(1, width), Math.max(1, height))
    }
    readonly property int stackNeeds: {
        let n = 0
        for (const L of stack) {
            if (String(L.space) === "scroll") n |= 1
            if (L.source === "pixelate" || L.source === "dither" || L.source === "palette" || L.source === "posterize") n |= 2
        }
        return n
    }
    function updateGrid() {
        const w = root.Window.window
        if (!w || width <= 0) return
        const r = w.devicePixelRatio, s = mapToItem(null, Qt.rect(0, 0, width, 1)).width / width
        if (!(s > 0)) return
        if (gridDpr !== r) gridDpr = r
        if (gridScale !== s) gridScale = s
    }
    property real gridDpr: 1
    property real gridScale: 1
    readonly property bool gridKept: ((stackNeeds & 2) !== 0 || chained) && visible
    onGridKeptChanged: { GridBus.track(root, gridKept); if (gridKept) updateGrid() }
    onWidthChanged: updateOrigin()
    onHeightChanged: updateOrigin()
    onStackNeedsChanged: updateOrigin()
    Component.onCompleted: { scroller = findScroller(); blank = Theme.blankFor(Window.window); updateOrigin(); Qt.callLater(rebindField)
                             if (gridKept) { GridBus.track(root, true); updateGrid() }
                             FollowBus.shown(root, ticked) }
    Window.onWindowChanged: { scroller = findScroller(); blank = Theme.blankFor(Window.window); updateOrigin(); Qt.callLater(rebindField) }
    Component.onDestruction: { if (heldField.length > 0 && fieldCache) fieldCache.release(heldField)
                               GridBus.track(root, false)
                               FollowBus.leave(root) }
    property Item scroller: null
    function findScroller() {
        let p = parent
        while (p) {
            if (p.flickableDirection !== undefined && p.contentY !== undefined) return p
            p = p.parent
        }
        return null
    }
    readonly property bool frameHook: typeof FrameClock !== "undefined" && FrameClock !== null
    property bool followDirty: false
    function markFollow() {
        if (!frameHook) { followContent(); return }
        FollowBus.mark(root)
    }
    readonly property Item following: ticked && placed ? scroller : null
    readonly property bool placed: {
        for (const L of stack) {
            const k = Theme.sourceOf(L)
            if (k !== "colour" && !Theme.isFilter(k) && String(L.space || "window") === "window") return true
        }
        return false
    }
    readonly property bool ticked: visible && !local
    onTickedChanged: FollowBus.shown(root, ticked)
    property Item followed: null
    onFollowingChanged: if (following) FollowBus.follow(root, following); else FollowBus.unfollow(root)
    property Item blank: null
    readonly property Item field: sharedField ? sharedField : edgePart
    readonly property real fieldReach: Theme.fieldReach(stack)

    property string maskKey: ""
    property vector4d rad: Qt.vector4d(-1, -1, -1, -1)
    property bool coarseField: false
    property real fieldDensity: 1
    readonly property bool fieldCoarse: {
        if (!coarseField) return false
        for (const L of stack) if (Theme.sourceOf(L) === "toon") return false
        return true
    }
    readonly property string fieldKey: maskKey.length > 0 && wantsField && mask !== null
        ? "f:" + maskKey + ":" + fieldReach + (fieldCoarse ? ":c" : "") : ""
    property Item sharedField: null
    property Item fieldCache: null
    property string heldField: ""
    function rebindField() {
        const c = Theme.fillCache(Window.window)
        if (c !== fieldCache) {
            if (heldField.length > 0 && fieldCache) fieldCache.release(heldField)
            heldField = ""
            fieldCache = c
        }
        if (!fieldCache) { sharedField = null; return }
        if (heldField === fieldKey) return
        const old = heldField
        heldField = fieldKey
        sharedField = fieldKey.length > 0
            ? fieldCache.field(fieldKey, mask, mask.width, mask.height, fieldReach, fieldCoarse)
            : null
        if (old.length > 0) fieldCache.release(old)
    }
    onFieldKeyChanged: Qt.callLater(rebindField)
    readonly property bool edgeWanted: wantsField && mask !== null && width > 0 && height > 0
                                       && fieldKey.length === 0
    property Item edgePart: null
    onEdgeWantedChanged: {
        if (edgeWanted && !edgePart) {
            const e = make("EdgeField.qml", clipBox, { objectName: "edgeFieldCache" })
            if (!e) return
            e.width = Qt.binding(() => root.width); e.height = Qt.binding(() => root.height)
            e.mask = Qt.binding(() => root.mask); e.reach = Qt.binding(() => root.fieldReach)
            e.coarse = Qt.binding(() => root.fieldCoarse); e.density = Qt.binding(() => root.fieldDensity)
            edgePart = e
        } else if (!edgeWanted && edgePart) {
            edgePart.visible = false
            edgePart.destroy()
            edgePart = null
        }
    }
    readonly property alias pics: pictures
    Item { id: clipBox; width: 0; height: 0; clip: true
           Repeater {
               id: pictures
               model: root.anyImage ? root.stack.length : 0
               property int built: 0
               onItemAdded: built++
               onItemRemoved: built++
               Image {
                   required property int index
                   readonly property var modelData: root.stack[index]
                   readonly property string named: Theme.fillImage(Theme.sourceOf(modelData))
                           ? ((modelData.params && modelData.params.src) || "") : ""
                   readonly property string wanted: Theme.picture(named, Window.window ? Window.window.devicePixelRatio : 1)
                   readonly property var imageParams: Theme.styledOf(modelData)
                   readonly property bool nativeFit: Theme.imageOption(imageParams, "fit") >= 4
                                                     || Theme.imageOption(imageParams, "pixelScale") > 0
                                                     || Theme.imageOption(imageParams, "pixels") === 1
                   smooth: Theme.imageOption(imageParams, "pixels") !== 1
                   readonly property var anim: wanted.length && typeof AnimatedImages !== "undefined" && AnimatedImages
                                               ? AnimatedImages.track(wanted) : null
                   readonly property string shown: anim ? anim.source : wanted
                   readonly property bool showing: root.visible && !Theme.held && Window.window !== null
                                                   && Window.window.visible && Window.window.visibility !== Window.Minimized
                   onShowingChanged: if (anim) anim.use(this, showing)
                   onAnimChanged: if (anim) anim.use(this, showing); else if (typeof AnimatedImages !== "undefined" && AnimatedImages) AnimatedImages.drop(this)
                   Component.onDestruction: if (anim) anim.drop(this)
                   function request() {
                       const vector = nativeFit && /\.(svgz?|pdf)(\?|#|$)/i.test(shown)
                       source = ""
                       asynchronous = !vector && shown.indexOf("image://anim/") !== 0 && shown.indexOf("file:") !== 0
                       sourceSize = Qt.size(nativeFit ? 0 : 1024, 0)
                       source = shown
                   }
                   onShownChanged: request()
                   onNativeFitChanged: request()
                   Component.onCompleted: request()
                   width: Math.round(implicitWidth); height: Math.round(implicitHeight)
               }
           } }

    Repeater {
        id: fills
        model: root.chained ? 0 : root.stack.length
        FillLayer {
            required property int index
            objectName: "fillLayer_" + index
            anchors.fill: parent
            host: root
            maskColour: root.maskColour && root.mask !== null
            pictureScale: root.pictureScale
            modelData: root.stack[index]
            picture: lImage && pictures.built >= 0 && pictures.count > index ? pictures.itemAt(index) : null
            z: index
            visible: index >= root.firstDrawn
                     && lKind !== "adaptive" && !blended && !Theme.isFilter(lKind)
            readonly property bool blended: index > 0 && String(modelData.blend || "").length > 0
            opacity: Theme.layerAlpha(modelData)
        }
    }
    readonly property bool sideWanted: (hasBlend && !chained) || hasAdaptive
    property Item sidePart: null
    onSideWantedChanged: sidePart = syncPart(sideWanted, sidePart, "FillSide.qml", 0)
    property var chainPart: null
    onChainedChanged: if (chained && !chainPart) chainPart = syncPart(true, chainPart, "FillChain.qml", 0.5)
    function make(file, parent, props) {
        const c = Qt.createComponent(file)
        if (c.status === Component.Error) console.warn("StyledFill:", c.errorString())
        return c.status === Component.Ready ? c.createObject(parent, props) : null
    }
    function syncPart(wanted, part, file, z) {
        if (wanted && !part) return make(file, root, { fill: root, z: z })
        if (!wanted && part) { part.visible = false; part.destroy(); return null }
        return part
    }
}
