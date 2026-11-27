import QtQuick
import ".."
import "stack"

// A bar from a document: a stack of containers and leaves (`items`), a
// variant's under its width. The only thing that draws a player bar. The
// document is `docs/bar-layout.md`; older files arrive converted.
Item {
    id: lay
    property var doc: ({})
    property var bar
    signal laidOut()   // a box laid out: what asks where things are may ask again
    function emitLaid() { laidOut() }
    // ready: every box has laid its children out at least once; onScreen: the
    // first frame the window swaps after that (frameSwapped is the last signal
    // of a rendered frame)
    readonly property bool ready: (alt ? rootAlt : rootMain).ready
    property bool onScreen: false
    // an unexposed window swaps nothing: ready counts as on screen there
    // FrameClock is the app's; a test has none, and there ready is on screen
    readonly property var clock: typeof FrameClock !== "undefined" ? FrameClock : null
    onReadyChanged: {
        if (!ready) { onScreen = false; return }
        if (!clock || (Window.window && !clock.exposed(Window.window.title))) onScreen = true
    }
    Connections {
        target: lay.ready && !lay.onScreen ? lay.clock : null
        function onSwapped(title) { if (lay.Window.window && title === lay.Window.window.title) lay.onScreen = true }
    }
    // the arrangement in force: the first variant the bar is narrower than, else the document's
    readonly property var variant: {
        const vs = doc.variants || []
        for (const v of vs) if (width < (v.maxWidth === "narrow" ? GridUi.narrowW : v.maxWidth)) return v
        return null
    }
    // the root container: the document, with the keys a variant names replaced
    function merged(v) {
        const o = Object.assign({}, doc)
        delete o.variants
        if (v) for (const k in v) if (k !== "maxWidth") o[k] = v[k]
        return o
    }
    // MELO_BAR_DEBUG=1: which arrangement this renderer is on and why. The
    // wide arrangement showing for a frame between two bars is an `alt` that
    // went false — either the width crossed the threshold, or the document
    // arrived without the variants it should have had.
    function _dbg(why) {
        if (typeof MELO_BAR_DEBUG === "undefined" || !MELO_BAR_DEBUG) return
        console.warn("[bar] " + (typeof key !== "undefined" ? key : "?") + " " + why
                     + " w=" + Math.round(width) + " alt=" + alt + " fade=" + fade.toFixed(2)
                     + " variants=" + ((doc.variants || []).length)
                     + " items=" + (merged(variant).items || []).length + " h=" + Math.round(docHeight))
    }
    onWidthChanged: _dbg("width")
    onAltChanged: { _dbg("ALT"); settleShown() }
    onDocChanged: _dbg("doc")
    onFadeChanged: _dbg("fade")
    // The two arrangements, both built: the document's and the last
    // variant's, so crossing the threshold crossfades them on the move token
    // instead of rebuilding every box mid-resize. The variant set keeps the
    // last variant that applied, so leaving and re-entering it builds nothing.
    readonly property bool alt: variant !== null
    property var altDoc: variant
    onVariantChanged: if (variant) altDoc = variant
    readonly property bool mainLaid: rootMain.ready
    readonly property bool altLaid: rootAlt.ready
    // The arrangement coming in shows once it is laid out; until then the one going
    // stays, so a switch mid-drag never draws a half-built bar. The one shown stays
    // while a child arriving in it builds.
    property bool showsAlt: false
    function settleShown() { if (alt ? (altLaid || !mainLaid) : (mainLaid || !altLaid)) showsAlt = alt }
    onMainLaidChanged: settleShown()
    onAltLaidChanged: settleShown()
    Component.onCompleted: settleShown()
    property real fade: showsAlt ? 1 : 0
    // No crossfade until the renderer has been drawn: on the document's first frame
    // `variant` has not re-evaluated, reads the wide arrangement and flips a moment
    // later. Nor while `quiet`: the handover gives the mini bar the document at the
    // old window width, and the resize that follows would crossfade the centred
    // scrubber out.
    Behavior on fade {
        enabled: lay.onScreen && !(lay.bar && lay.bar.quiet === true) && Theme.fades
        NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    }
    // the height of the arrangement drawn: one still building keeps the one going at its own height
    readonly property real docHeight: showsAlt && altDoc && altDoc.height !== undefined ? altDoc.height : (doc.height || 77)
    // its fit, edge children left out but for a `fit` one's own height; empty children give up their room down the bar.
    // `holdH` above 0 is the height instead: the arranger holds it while a drag is in flight;
    // with `holdFloor` it is the least height, so a row the preview adds has room
    property real holdH: 0
    property bool holdFloor: false
    readonly property real barHeight: {
        if (holdH > 0 && !holdFloor) return holdH
        const r = showsAlt ? rootAlt : rootMain
        return Math.max(holdH, Theme.bar(24), Theme.bar(docHeight) - (r.frame.dir === "down" ? r.collapsedExtent : 0), r.fitH, r.edgeFitH)
    }
    // A bar on its way out keeps its padding, frozen like its height: `backing` is
    // not animated and flips to the incoming value at once, so the outgoing items
    // would jump sideways by the card's inset a frame before their transition.
    property real frozenEdge: -1
    property real frozenEdgeR: -1
    // asOther: this renderer draws the other bar's slot (a mini toggle's handover), so it
    // lays out by that bar's insets and cuts and sits where it did there
    property bool asOther: false
    readonly property string insetName: (bar && bar.mini === true) !== asOther ? "miniPlayer" : "player"
    function cut(side) {
        if (!bar) return 0
        return Number(side === "left" ? (asOther ? bar.otherCutLeft : bar.cutLeft)
             : side === "right" ? (asOther ? bar.otherCutRight : bar.cutRight)
             : side === "top" ? (asOther ? bar.otherCutTop : bar.cutTop)
             : (asOther ? bar.otherCutBottom : bar.cutBottom)) || 0
    }
    // The root's runtime side padding, on top of its own: the theme's inset for this
    // bar (the mini player has its own), a floating card's inset, the window shape's cut
    function sideEdge(side) {
        return Theme.inset(insetName, side)
               + (bar && bar.backing === "floating" ? bar.inset : 0)
               + cut(side)
    }
    readonly property real edge: frozenEdge >= 0 ? frozenEdge : sideEdge("left")
    readonly property real edgeRight: frozenEdgeR >= 0 ? frozenEdgeR : sideEdge("right")
    // above and below, what covers the bar: a floating card's inset and a shaped
    // window's frame band (cutTop, cutBottom); the theme's inset is kept clear
    // inside that and leaves the centre where it is
    readonly property bool onCard: !!bar && bar.backing === "floating"
    function coverTop() { return (onCard ? bar.cardTop : 0) + cut("top") }
    function coverBottom() { return (onCard ? bar.cardBottom : 0) + cut("bottom") }
    readonly property real coverT: coverTop()
    readonly property real coverB: coverBottom()
    readonly property real insetT: Theme.inset(insetName, "top")
    readonly property real insetB: Theme.inset(insetName, "bottom")
    BarSurface {
        id: barSurface
        bar: lay.bar
        layout: lay
        onLaidOut: Qt.callLater(lay.emitLaid)
    }
    Item {
        id: setMain
        anchors.fill: parent
        opacity: 1 - lay.fade
        visible: opacity > 0.001
        StackBox {
            id: rootMain
            anchors.fill: parent
            root: true
            surface: barSurface
            doc: lay.merged(null)
            extraPadLeft: lay.edge; extraPadRight: lay.edgeRight
            extraPadTop: lay.coverT; extraPadBottom: lay.coverB
            keepTop: lay.insetT; keepBottom: lay.insetB
        }
    }
    Item {
        id: setAlt
        anchors.fill: parent
        opacity: lay.fade
        visible: opacity > 0.001
        StackBox {
            id: rootAlt
            anchors.fill: parent
            root: true
            surface: barSurface
            doc: lay.altDoc ? lay.merged(lay.altDoc) : ({})
            extraPadLeft: lay.edge; extraPadRight: lay.edgeRight
            extraPadTop: lay.coverT; extraPadBottom: lay.coverB
            keepTop: lay.insetT; keepBottom: lay.insetB
        }
    }

    // finish every leaf's build synchronously, now
    function finish() { rootMain.finish(); rootAlt.finish() }
    // An item by path: [i, j, ...] item indexes from the root, [] the root
    function itemAt(path) {
        const r = alt ? rootAlt : rootMain
        return (path || []).length === 0 ? r : r.slotAtPath(path)
    }
    function itemRectAt(path, target) {
        const it = itemAt(path)
        if (!it || ((path || []).length > 0 && !it.shown)) return null
        return it.mapToItem(target, 0, 0, it.width, it.height)
    }
    // a container's padding in px, its runtime terms included; null for a path that is no container
    function padAt(path) {
        const it = itemAt(path)
        const b = (path || []).length === 0 ? it : (it && it.isBox ? it.body : null)
        if (!b || !b.frame) return null
        return { left: b.frame.padLeft, top: b.frame.padTop, right: b.frame.padRight, bottom: b.frame.padBottom }
    }
    // every slot of the arrangement in force, depth first, until fn returns true
    function eachItem(fn) { return (alt ? rootAlt : rootMain).eachSlot(fn) }
    // the first leaf of the arrangement in force, at any depth, that pred takes
    function findCell(pred) {
        let found = null
        eachItem(s => { if (s.isBox || !s.body || !pred(s.body)) return false; found = s.body; return true })
        return found
    }
    function buttonRect(id, target) {
        let rr = null
        findCell(c => { if (c.type === "button" && c.shown && c.body) rr = c.body.rectOf(id, target); return rr !== null })
        return rr
    }
    // The bottom of the first leaf of a `reach: "bottom"` child, in the arrangement in force:
    // it must sit flush with the bar's bottom edge, reported against the layout's
    // own bottom, which is where it should be zero.
    function edgeProbe(target) {
        const b = alt ? rootAlt : rootMain
        for (let i = 0; i < b.slotCount(); ++i) {
            const s = b.slotAt(i)
            if (!s || !s.shown || s.spec.reach !== "bottom") continue
            let c = s.isBox ? null : s
            if (s.isBox && s.body) s.body.eachSlot(x => { if (x.isBox) return false; c = x; return true })
            if (!c || !c.shown) continue
            const rc = c.mapToItem(target, 0, 0, c.width, c.height)
            return Math.round(rc.y + rc.height)
        }
        return -1
    }
    // The play button's rectangle, for the swap check: it is in every layout,
    // and its distance from the bar's bottom edge is fixed for a given
    // arrangement. If that distance moves while the arrangement on screen has
    // not, the bar has changed size around the layout it is still showing.
    function playCell() { return findCell(c => (c.type === "play" || c.type === "playdisc") && c.shown) }
    function transportRect(target) {
        const c = playCell()
        return c ? c.mapToItem(target, 0, 0, c.width, c.height) : null
    }
    function transportCentreX(target) {
        const c = playCell()
        return c ? c.mapToItem(target, c.width / 2, 0).x : width / 2
    }
}
