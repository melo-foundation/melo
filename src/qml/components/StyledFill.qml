import QtQuick
import QtQuick.Window
import ".."

// A procedural fill (styled.frag) over this item, or through `mask`'s coverage (a
// same-size layered item, like HueLumText's glyphs). The pattern lives in window
// space and mapToItem is not reactive, so the position is recomputed per frame.
// `layers` gives a stack, bottom to top; the scalar kind/params/colourA remain
// the API for one fill.
Item {
    id: root
    property Item mask: null
    // the scale a native or nine-slice picture is drawn at
    property real pictureScale: Theme.uiScale
    property string kind: "rainbow"
    property var params: Theme.styledOf(null)
    // an entry that has no levers yet reads as the defaults, never as undefined
    readonly property var prm: params && typeof params === "object" ? params : Theme.styledOf(null)
    property color colourA: "#ffffff"
    // one line's height in px, for shape-aware edge widths; 0: the whole item
    property real lineHeightPx: 0
    // the pattern in this item's own space rather than the window's: a
    // preview shows the whole of it
    property bool local: false
    // What an adaptive layer reads. Only needed when a stack has one; the
    // scene's own is the right default for everything that does not have a
    // backdrop of its own to name.
    property Item backdrop: Theme.backdrop
    // a text block's one pass: a tint layer's place colours come from the words in `mask`
    property bool maskColour: false

    // Theme.layersOf's shape: source, colour, params, opacity, mask, maskDist
    property var layers: null
    // Each layer's alpha is applied per layer here. A caller multiplying the
    // entry's colour alpha into its own opacity would apply the BOTTOM layer's
    // alpha to all of them. The one-layer fallback below hands over an opaque
    // colour, because there the caller still holds the alpha.
    readonly property var stack: (Theme.isList(layers) && layers.length > 0) ? layers
        : [({ source: kind, colour: Qt.rgba(colourA.r, colourA.g, colourA.b, 1),
              params: prm, opacity: 1, mask: "all", maskDist: 0 })]

    // First visible layer (Theme.coveredBelow): layers under an opaque one would be a
    // shader pass each for hidden pixels. A chain keeps them, since its rungs are
    // indexed by the whole stack.
    readonly property int firstDrawn: chained ? 0 : Math.max(Theme.coveredBelow(stack), groundCovers ? 1 : 0)

    // A surface already paints its role's bottom colour with a Rectangle under this
    // fill; the caller names that colour here so a stack starting with it opaque is
    // not drawn again. Transparent skips nothing.
    property color groundColour: "transparent"
    readonly property bool groundCovers: {
        if (stack.length < 2 || groundColour.a < 1 || opacity < 1) return false
        const b = stack[0]
        return Theme.sourceOf(b) === "colour" && String(b.mask || "all") === "all"
            && String(b.blend || "").length === 0
            && (b.opacity !== undefined ? b.opacity : 1) >= 1
            && Qt.colorEqual(Theme.colorOf(b, "#ffffff"), groundColour)
    }

    // Item opacity applies per node, so at half strength each layer would show the
    // one below through it; rendering the stack to a texture applies opacity once.
    // Only with more than one drawn layer, below full opacity, and not chained (a
    // chain already ends in one node).
    layer.enabled: opacity < 1 && stack.length - firstDrawn > 1 && !chained

    // One distance field for the stack, depending only on mask and size, so
    // shape-aware layers and mask modes share it. A shape the shader can solve
    // analytically needs no EdgeField at all.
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
    // The BOTTOM layer has no layers under it (what is under it is the
    // surface's backdrop), so its mode is the entry's, applied by
    // BlendSurface. Everything above blends here.
    readonly property bool hasBlend: {
        for (let i = 1; i < stack.length; ++i)
            if (String(stack[i].blend || "").length > 0) return true
        return false
    }
    // A mode the hardware cannot do turns the stack into a chain: every layer to a
    // texture, composited rung by rung, since overlay and the rest must read what is
    // under them. That costs a pass per layer and per rung, against none for the six
    // blend factors, so only such a mode chains.
    readonly property bool chained: Theme.stackChains(stack)
    // No rung for the bottom layer: it has nothing below, so the first real rung uses
    // its texture as the backdrop. A rung applies `amount` only to what is above it,
    // so a translucent bottom layer or a bottom filter keeps its rung.
    readonly property bool bottomIsTexture: {
        const b = stack[0]
        if (Theme.isFilter(Theme.sourceOf(b))) return false
        return Theme.layerAlpha(b) >= 1
    }
    // The bottom layer is a picture and has been on screen a frame: a surface's
    // ground under it would show through the picture's own transparent corners.
    // One swapped frame after Ready, so a shared corner mask has rendered too.
    readonly property bool bottomPicture: firstDrawn === 0 && Theme.fillImage(Theme.sourceOf(stack[0]))
    readonly property var bottomImage: bottomPicture && pictures.built >= 0 && pictures.count > 0 ? pictures.itemAt(0) : null
    readonly property bool bottomReady: bottomImage !== null && bottomImage.status === Image.Ready
                                        && bottomImage.width > 0
    property bool pictureDrawn: false
    // A reload clears the source and sets it again in one turn; a cached picture is
    // Ready again before the turn ends, so the ground does not flash under a hover.
    onBottomReadyChanged: if (!bottomReady) Qt.callLater(settleGround)
    readonly property bool groundArmed: bottomReady && Window.window !== null
    onGroundArmedChanged: if (groundArmed) armGround()
    function settleGround() { if (!bottomReady) pictureDrawn = false }
    // a one-shot on the window rather than a Connections object in every fill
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
    // ...and where it sits in the SCROLLED CONTENT, for a layer anchored to
    // that instead. One pattern down a whole list rather than across the
    // viewport it happens to be showing through: the difference is whether a
    // card keeps its own slice while it scrolls or slides across a fixed one.
    property vector4d geoScroll: Qt.vector4d(0, 0, 1, 1)
    function updateOrigin() {
        // Size is valid before the item is attached to a window. Left at 1x1
        // until the slow tick, geo0 makes shape normals vanish on the first
        // still frame, then pop in a third of a second later.
        const p = root.Window.window ? root.mapToItem(null, 0, 0) : Qt.point(0, 0)
        const ww = Math.max(1, width), hh = Math.max(1, height)
        // geo0 is a uniform, and writing it marks the effect dirty and renders a frame;
        // the slow tick re-maps every visible fill, so unconditional writes would repaint
        // an idle app three times a second.
        // the content mapping is only paid for where a layer asks for it
        if ((stackNeeds & 1) && scroller) {
            // one read of a vector property: each read is a new JS heap object
            const c = mapToItem(scroller.contentItem, 0, 0), s = geoScroll
            if (s.x !== c.x || s.y !== c.y || s.z !== ww || s.w !== hh)
                geoScroll = Qt.vector4d(c.x, c.y, ww, hh)
        }
        if (gridKept) updateGrid()
        // where it was when it was still, for followContent()
        restOx = p.x; restOy = p.y
        if (scroller) { restCx = scroller.contentX; restCy = scroller.contentY }
        const g = geo0
        if (g.x === p.x && g.y === p.y && g.z === ww && g.w === hh) return
        geo0 = Qt.vector4d(p.x, p.y, ww, hh)
    }
    // Not re-mapped while scrolling: an item in a Flickable moves by exactly the
    // content's travel, so the map is taken at rest (slow tick, size change) and the
    // live origin is that minus the travel since. geoScroll, the position in the
    // content, does not change with scrolling.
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
    // What the stack needs past a plain draw: 1, its position in the scrolled
    // content; 2, a grid or noise in device pixels (pixelate, dither, palette, posterize), kept by GridBus.
    readonly property int stackNeeds: {
        let n = 0
        for (const L of stack) {
            if (String(L.space) === "scroll") n |= 1
            if (L.source === "pixelate" || L.source === "dither" || L.source === "palette" || L.source === "posterize") n |= 2
        }
        return n
    }
    // A grid rung's cell is whole device pixels on screen: the window's ratio and
    // this item's scale there, written to the rung only when either moves.
    function updateGrid() {
        const w = root.Window.window
        if (!w || width <= 0) return
        // one map a frame: a rect's width is the scale
        const r = w.devicePixelRatio, s = mapToItem(null, Qt.rect(0, 0, width, 1)).width / width
        if (!(s > 0)) return
        if (gridDpr !== r) gridDpr = r
        if (gridScale !== s) gridScale = s
    }
    // the window's device pixel ratio and this item's scale on screen, which the chain's rungs read
    property real gridDpr: 1
    property real gridScale: 1
    // Only a shown fill is measured each frame (GridBus): a hidden page's are measured as they show
    readonly property bool gridKept: ((stackNeeds & 2) !== 0 || chained) && visible
    onGridKeptChanged: { GridBus.track(root, gridKept); if (gridKept) updateGrid() }
    // Synchronous, because the shader reads geo0 this frame: deferred, a
    // window-anchored pattern paints at the previous step's offset and the surface
    // warps during a drag.
    onWidthChanged: updateOrigin()
    onHeightChanged: updateOrigin()
    // a stack that has just asked for the content mapping has never had one:
    // scrolling no longer re-maps, so nothing else would fill it in
    onStackNeedsChanged: updateOrigin()
    Component.onCompleted: { scroller = findScroller(); blank = Theme.blankFor(Window.window); updateOrigin(); Qt.callLater(rebindField)
                             if (gridKept) { GridBus.track(root, true); updateGrid() }
                             FollowBus.shown(root, ticked) }
    Window.onWindowChanged: { scroller = findScroller(); blank = Theme.blankFor(Window.window); updateOrigin(); Qt.callLater(rebindField) }
    // REQUIRED, not housekeeping: a queued fill that is destroyed without
    // forget() leaves a dead QObject in FollowBus.pending, and the next flush
    // throws on it. Delegates are destroyed mid-scroll, so this fires.
    Component.onDestruction: { if (heldField.length > 0 && fieldCache) fieldCache.release(heldField)
                               GridBus.track(root, false)
                               FollowBus.leave(root) }
    // Refreshed on Theme's slow tick, not per frame: per-frame mapToItem for several
    // hundred fills is most of a core while idle. A moving label carries its pattern
    // briefly, then re-aligns. FollowBus holds the one connection for every fill.
    // Except while scrolling, where the slow tick would let the pattern ride along
    // for up to 300ms and then snap back, every card at once. An item in a Flickable
    // moves exactly when its content does, so that is what is followed; only a moving
    // scroller costs anything. The walk up is once per fill.
    property Item scroller: null
    function findScroller() {
        let p = parent
        while (p) {
            if (p.flickableDirection !== undefined && p.contentY !== undefined) return p
            p = p.parent
        }
        return null
    }
    // geo0 is written once a frame, not per event: a drag delivers ~3 pointer moves
    // per frame, and per-event writes were mostly overwritten before drawing. Events
    // mark the fill dirty; FrameClock.syncing (beforeSynchronizing, not frameSwapped,
    // which paints one frame stale) flushes it. -17% cycles on a drag.
    // Without FrameClock (qmltestrunner) the fill would never flush, so it writes per
    // event instead (tst_scrollfills). Known limit: a hook that exists but stays
    // silent for one window is not covered.
    // Only following the scroller is gated on `visible`: a fill hidden after it is
    // queued is still flushed, so its offset cannot go stale while hidden.
    readonly property bool frameHook: typeof FrameClock !== "undefined" && FrameClock !== null
    property bool followDirty: false
    function markFollow() {
        if (!frameHook) { followContent(); return }
        // FollowBus holds the one FrameClock connection for every fill and
        // calls followContent() on whatever is queued when the frame syncs.
        FollowBus.mark(root)
    }
    // the scroller this fill follows while it is shown; FollowBus holds the connection
    readonly property Item following: ticked && placed ? scroller : null
    // a layer drawn by where it sits in the window: only such a stack follows its scroller
    readonly property bool placed: {
        for (const L of stack) {
            const k = Theme.sourceOf(L)
            if (k !== "colour" && !Theme.isFilter(k) && String(L.space || "window") === "window") return true
        }
        return false
    }
    // shown and window-anchored: what the slow tick re-maps
    readonly property bool ticked: visible && !local
    onTickedChanged: FollowBus.shown(root, ticked)
    property Item followed: null
    onFollowingChanged: if (following) FollowBus.follow(root, following); else FollowBus.unfollow(root)
    // What a layer binds when there is nothing to bind: every declared sampler needs a
    // texture, and the field only exists for some stacks. The window's one white pixel,
    // set with the window: as a binding it loops through the cache it creates.
    property Item blank: null
    readonly property Item field: sharedField ? sharedField : edgePart
    // how far in the field is measured: 32, or as far as a layer's contour
    // reaches — a stack pays for the deeper scan only when it asks
    readonly property real fieldReach: Theme.fieldReach(stack)

    // Names a mask other fills share (BlendSurface passes its rounded rectangle), so
    // the distance field is built once per shape per window. Empty: the fill keeps its
    // own. Glyph coverage is never shared.
    property string maskKey: ""
    // ...and the shape behind that mask, when the caller knows it is a
    // rounded rectangle. See FillLayer.rad.
    property vector4d rad: Qt.vector4d(-1, -1, -1, -1)
    // A surface body takes the half-resolution field, a glyph does not: see
    // EdgeField.coarse. Set by the callers that know their mask is a filled
    // shape rather than lettering.
    property bool coarseField: false
    // EdgeField.density for this fill's own field; a shared field keeps 1
    property real fieldDensity: 1
    // A drawn pen is not a soft bevel. Half-resolution geometry moves a
    // one-pixel toon outline off the real edge and breaks it around corners.
    // Keep the optimization for soft materials, including other stacks that
    // share this mask; the resolution is part of the cache key.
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
    // The new one before the old one is let go, for the reason BlendSurface's
    // own rebind does it in that order.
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
        // At the mask's size, not this item's. The shared mask holds the size
        // its shape settled at, and every reader samples the field in uv — so
        // the field has to cover the mask, exactly, or the distances are read
        // against a picture of another shape.
        sharedField = fieldKey.length > 0
            ? fieldCache.field(fieldKey, mask, mask.width, mask.height, fieldReach, fieldCoarse)
            : null
        if (old.length > 0) fieldCache.release(old)
    }
    // ...on the key that stuck, for the reason BlendSurface's rebind is
    // deferred: the mask's own key walks there through the corner radii.
    onFieldKeyChanged: Qt.callLater(rebindField)
    // a texture to bind when there is no mask: every declared sampler binds
    // Only with a size: a sizeless layer is an empty render target the scene graph
    // still grabs during preprocess, inside the running pass. Not when `fieldKey`
    // names a shape the window's cache already holds.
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
    // the pictures, for the side paths
    readonly property alias pics: pictures
    Item { id: clipBox; width: 0; height: 0; clip: true
           // The picture for an image layer, at most 1024 wide; none without one. Bound
           // straight to the sampler, the Image's texture is the scene graph's one copy per
           // source per window; a layer would be a private copy per fill. Tiling is fract()
           // in the shader.
           Repeater {
               id: pictures
               model: root.anyImage ? root.stack.length : 0
               // count moves before the items exist (an asynchronous Loader, as the bar's
               // cells are; a theme switch; an import): readers of itemAt() follow this
               property int built: 0
               onItemAdded: built++
               onItemRemoved: built++
               Image {
                   required property int index
                   readonly property var modelData: root.stack[index]
                   readonly property string named: Theme.fillImage(Theme.sourceOf(modelData))
                           ? ((modelData.params && modelData.params.src) || "") : ""
                   // x@2x.png for x.png above ratio 1
                   readonly property string wanted: Theme.picture(named, Window.window ? Window.window.devicePixelRatio : 1)
                   // Native placement and nine-slice cuts are in SOURCE pixels;
                   // decoding those at 1024 would silently rescale their borders.
                   readonly property var imageParams: Theme.styledOf(modelData)
                   readonly property bool nativeFit: Theme.imageOption(imageParams, "fit") >= 4
                                                     || Theme.imageOption(imageParams, "pixelScale") > 0
                                                     || Theme.imageOption(imageParams, "pixels") === 1
                   // Sharp: the nearest source pixel, never filtered
                   smooth: Theme.imageOption(imageParams, "pixels") !== 1
                   // A vector picture with no requested size must load synchronously: Qt before
                   // 6.12 rasterises it at 1x on the async path but still divides by the screen
                   // ratio, reporting half size at 2x (QTBUG-143453). The cache key ignores ratio
                   // and async flag, so one async load poisons later sync loads; the properties are
                   // set here in order, source last, because bindings could start an async load
                   // first.
                   // an animated GIF, WebP or PNG: the shared player's frame, the file until decoded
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
                       // A file or a decoded frame loads in step, so the picture is there on
                       // the first frame it is shown and nothing blanks between frames
                       asynchronous = !vector && shown.indexOf("image://anim/") !== 0 && shown.indexOf("file:") !== 0
                       sourceSize = Qt.size(nativeFit ? 0 : 1024, 0)
                       source = shown
                   }
                   onShownChanged: request()
                   onNativeFitChanged: request()
                   Component.onCompleted: request()
                   // A vector picture is rasterised at whole device pixels, so
                   // 24px at 1.9x is 46px and reads back as 24.21. FillLayer
                   // takes the size from here.
                   width: Math.round(implicitWidth); height: Math.round(implicitHeight)
               }
           } }

    // The model is the count, not the list: replacing a JS-array model rebuilds every
    // delegate, and `stack` is rebuilt on every colour or params change (each hover
    // where inks are fills). All else reaches the shader as uniforms.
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
            // the Image for this layer, once the Repeater has built it
            picture: lImage && pictures.built >= 0 && pictures.count > index ? pictures.itemAt(index) : null
            // Bottom to top across every Repeater. An adaptive layer is drawn
            // by a HueLum below and a blended one by a BlendRect; z is what
            // keeps them interleaved in the stack's own order.
            z: index
            // drawn by the loader below instead, through a hardware mode —
            // and a filter here has nothing under it to read, so nothing
            visible: index >= root.firstDrawn
                     && lKind !== "adaptive" && !blended && !Theme.isFilter(lKind)
            readonly property bool blended: index > 0 && String(modelData.blend || "").length > 0
            opacity: Theme.layerAlpha(modelData)
        }
    }
    // The side paths, built only where taken, as a Loader would: most stacks take neither.
    // FillSide holds the blended and adaptive layers, FillChain the chain.
    readonly property bool sideWanted: (hasBlend && !chained) || hasAdaptive
    property Item sidePart: null
    onSideWantedChanged: sidePart = syncPart(sideWanted, sidePart, "FillSide.qml", 0)
    // over the side paths whichever is built first; a chained stack has no FillLayers here
    // var: FillChain names StyledFill, so naming it here would be a cycle
    property var chainPart: null
    // Kept once built: a role and its hover twin may differ in chaining, and a hover would
    // build and drop the chain and its render targets each way. An idle chain holds no layers.
    onChainedChanged: if (chained && !chainPart) chainPart = syncPart(true, chainPart, "FillChain.qml", 0.5)
    // Made in this fill's context, not Parts': a part outlives the fill by a moment, and
    // its bindings must die with the fill's context rather than run on a null fill.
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
