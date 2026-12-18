import QtQuick
import ".."
import "stack"

Item {
    id: lay
    property var doc: ({})
    property var bar
    signal laidOut()
    function emitLaid() { laidOut() }
    readonly property bool ready: (alt ? rootAlt : rootMain).ready
    property bool onScreen: false
    readonly property var clock: typeof FrameClock !== "undefined" ? FrameClock : null
    onReadyChanged: {
        if (!ready) { onScreen = false; return }
        if (!clock || (Window.window && !clock.exposed(Window.window.title))) onScreen = true
    }
    Connections {
        target: lay.ready && !lay.onScreen ? lay.clock : null
        function onSwapped(title) { if (lay.Window.window && title === lay.Window.window.title) lay.onScreen = true }
    }
    readonly property var variant: {
        const vs = doc.variants || []
        for (const v of vs) if (width < (v.maxWidth === "narrow" ? GridUi.narrowW : v.maxWidth)) return v
        return null
    }
    function merged(v) {
        const o = Object.assign({}, doc)
        delete o.variants
        if (v) for (const k in v) if (k !== "maxWidth") o[k] = v[k]
        return o
    }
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
    readonly property bool alt: variant !== null
    property var altDoc: variant
    onVariantChanged: if (variant) altDoc = variant
    readonly property bool mainLaid: rootMain.ready
    readonly property bool altLaid: rootAlt.ready
    property bool showsAlt: false
    function settleShown() { if (alt ? (altLaid || !mainLaid) : (mainLaid || !altLaid)) showsAlt = alt }
    onMainLaidChanged: settleShown()
    onAltLaidChanged: settleShown()
    Component.onCompleted: settleShown()
    property real fade: showsAlt ? 1 : 0
    Behavior on fade {
        enabled: lay.onScreen && !(lay.bar && lay.bar.quiet === true) && Theme.fades
        NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    }
    readonly property real docHeight: showsAlt && altDoc && altDoc.height !== undefined ? altDoc.height : (doc.height || 77)
    property real holdH: 0
    property bool holdFloor: false
    readonly property real barHeight: {
        if (holdH > 0 && !holdFloor) return holdH
        const r = showsAlt ? rootAlt : rootMain
        return Math.max(holdH, Theme.bar(24), Theme.bar(docHeight) - (r.frame.dir === "down" ? r.collapsedExtent : 0), r.fitH, r.edgeFitH)
    }
    property real frozenEdge: -1
    property real frozenEdgeR: -1
    property bool asOther: false
    readonly property string insetName: (bar && bar.mini === true) !== asOther ? "miniPlayer" : "player"
    function cut(side) {
        if (!bar) return 0
        return Number(side === "left" ? (asOther ? bar.otherCutLeft : bar.cutLeft)
             : side === "right" ? (asOther ? bar.otherCutRight : bar.cutRight)
             : side === "top" ? (asOther ? bar.otherCutTop : bar.cutTop)
             : (asOther ? bar.otherCutBottom : bar.cutBottom)) || 0
    }
    function sideEdge(side) {
        return Theme.inset(insetName, side)
               + (bar && bar.backing === "floating" ? bar.inset : 0)
               + cut(side)
    }
    readonly property real edge: frozenEdge >= 0 ? frozenEdge : sideEdge("left")
    readonly property real edgeRight: frozenEdgeR >= 0 ? frozenEdgeR : sideEdge("right")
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

    function finish() { rootMain.finish(); rootAlt.finish() }
    function itemAt(path) {
        const r = alt ? rootAlt : rootMain
        return (path || []).length === 0 ? r : r.slotAtPath(path)
    }
    function itemRectAt(path, target) {
        const it = itemAt(path)
        if (!it || ((path || []).length > 0 && !it.shown)) return null
        return it.mapToItem(target, 0, 0, it.width, it.height)
    }
    function padAt(path) {
        const it = itemAt(path)
        const b = (path || []).length === 0 ? it : (it && it.isBox ? it.body : null)
        if (!b || !b.frame) return null
        return { left: b.frame.padLeft, top: b.frame.padTop, right: b.frame.padRight, bottom: b.frame.padBottom }
    }
    function eachItem(fn) { return (alt ? rootAlt : rootMain).eachSlot(fn) }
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
