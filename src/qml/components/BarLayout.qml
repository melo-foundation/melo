import QtQuick
import ".."

// A bar from a document: rows of cells, stacked from the top or centred
// in the bar, one row allowed on the bottom edge; a variant's rows under
// its width. The only thing that draws a player bar. The document is
// `docs/bar-layout.md`.
Item {
    id: lay
    property var doc: ({})
    property var bar
    signal laidOut()   // a row laid its cells out: what asks where things are may ask again
    // READY when every row has laid its cells out at least once; ON SCREEN
    // at the first frame the window swaps after that — Qt's frameSwapped is
    // the last signal of a rendered frame, so this is "drawn", not a guess
    readonly property bool ready: {
        const dep = rowGen, r0 = rep()
        if (r0.count === 0 || r0.count !== rowDocs.length) return false
        for (let i = 0; i < r0.count; ++i) { const r = r0.itemAt(i); if (!r || !r.laid) return false }
        return true
    }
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
    // the rows in force: the first variant the bar is narrower than, else the document's
    readonly property var variant: {
        const vs = doc.variants || []
        for (const v of vs) if (width < (v.maxWidth === "narrow" ? GridUi.narrowW : v.maxWidth)) return v
        return null
    }
    readonly property var rowDocs: variant && variant.rows ? variant.rows : (doc.rows || [])
    // MELO_BAR_DEBUG=1: which arrangement this renderer is on and why. The
    // wide arrangement showing for a frame between two bars is an `alt` that
    // went false — either the width crossed the threshold, or the document
    // arrived without the variants it should have had.
    function _dbg(why) {
        if (typeof MELO_BAR_DEBUG === "undefined" || !MELO_BAR_DEBUG) return
        console.warn("[bar] " + (typeof key !== "undefined" ? key : "?") + " " + why
                     + " w=" + Math.round(width) + " alt=" + alt + " fade=" + fade.toFixed(2)
                     + " variants=" + ((doc.variants || []).length)
                     + " rows=" + rowDocs.length + " h=" + Math.round(docHeight))
    }
    onWidthChanged: _dbg("width")
    onAltChanged: _dbg("ALT")
    onDocChanged: _dbg("doc")
    onFadeChanged: _dbg("fade")
    // The two arrangements, both built: the document's rows and the last
    // variant's, so crossing the threshold crossfades them on the move token
    // instead of rebuilding every row mid-resize. The variant set keeps the
    // last variant that applied, so leaving and re-entering it builds nothing.
    readonly property bool alt: variant !== null
    property var altDoc: variant
    onVariantChanged: if (variant) altDoc = variant
    readonly property var altRows: altDoc && altDoc.rows ? altDoc.rows : []
    function rep() { return alt ? repAlt : repMain }
    // every row of one arrangement laid out
    function setLaid(r0, docs) {
        if (r0.count !== docs.length) return false
        for (let i = 0; i < r0.count; ++i) { const r = r0.itemAt(i); if (!r || !r.laid) return false }
        return true
    }
    readonly property bool mainLaid: { const dep = rowGen; return setLaid(repMain, lay.doc.rows || []) }
    readonly property bool altLaid: { const dep = rowGen; return setLaid(repAlt, altRows) }
    // The arrangement coming in shows once it is laid out; until then the one going
    // stays, so a switch mid-drag never draws a half-built bar.
    property real fade: alt ? (altLaid || !mainLaid ? 1 : 0) : (mainLaid || !altLaid ? 0 : 1)
    // No crossfade until the renderer has been drawn: on the document's first frame
    // `variant` has not re-evaluated, reads the wide arrangement and flips a moment
    // later. Nor while `quiet`: the handover gives the mini bar the document at the
    // old window width, and the resize that follows would crossfade the centred
    // scrubber out.
    Behavior on fade {
        enabled: lay.onScreen && !(lay.bar && lay.bar.quiet === true)
        NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase }
    }
    readonly property real docHeight: variant && variant.height !== undefined ? variant.height : (doc.height || 77)
    // A sum over the rows is evaluated when the count changes, before the
    // rows exist, and so captures nothing to re-evaluate on; the rows bump
    // this when their height or emptiness changes, and the sums read it.
    property int rowGen: 0
    // less the rows that are empty and not being arranged
    readonly property real collapsedH: {
        const dep = rowGen, r0 = rep()
        let h = 0
        for (let i = 0; i < r0.count; ++i) { const r = r0.itemAt(i); if (r && r.collapsed && !r.onEdge) h += (r.rowH + rowGap) }
        return h
    }
    // What the rows need: the least room above them, the shown rows and their
    // gaps, the least room below. The bar is never shorter.
    readonly property real contentH: {
        const dep = rowGen
        return minAbove(alt ? altTop : mainTop) + stackOf(rep()) + minBelow()
    }
    // collapsedH is in the bar's scale (the rows' heights are), docHeight is not
    readonly property real barHeight: Math.max(Math.max(Theme.bar(24), Theme.bar(docHeight) - collapsedH), contentH)
    // A bar on its way out keeps its padding, frozen like its height: `backing` is
    // not animated and flips to the incoming value at once, so the outgoing cells
    // would jump sideways by the card's inset a frame before their transition.
    property real frozenEdge: -1
    property real frozenEdgeR: -1
    // Side padding: the document's `padLeft`/`padRight`, else `pad`, else 12, plus
    // the theme's inset for this bar (the mini player has its own); a floating
    // card adds its inset on top.
    // asOther: this renderer draws the other bar's slot (a mini toggle's handover), so it
    // lays out by that bar's insets and cuts and sits where it did there
    property bool asOther: false
    readonly property string insetName: (bar && bar.mini === true) !== asOther ? "miniPlayer" : "player"
    function cut(side) {
        if (!bar) return 0
        return side === "left" ? (asOther ? bar.otherCutLeft : bar.cutLeft)
             : side === "right" ? (asOther ? bar.otherCutRight : bar.cutRight)
             : side === "top" ? (asOther ? bar.otherCutTop : bar.cutTop)
             : (asOther ? bar.otherCutBottom : bar.cutBottom)
    }
    function docPad(side) {
        const own = side === "left" ? doc.padLeft : doc.padRight
        const layoutPad = own !== undefined ? Number(own) : doc.pad !== undefined ? Number(doc.pad) : 12
        return layoutPad + Theme.inset(insetName, side)
    }
    function sideEdge(side) {
        return docPad(side)
               + (bar && bar.backing === "floating" ? bar.inset : 0)
               // ...and what the window's shape cuts away at that end
               + cut(side)
    }
    readonly property real edge: frozenEdge >= 0 ? frozenEdge : sideEdge("left")
    readonly property real edgeRight: frozenEdgeR >= 0 ? frozenEdgeR : sideEdge("right")
    // Least room between the bar's edge and the rows: above, the document's `top`
    // (a variant's first) plus the theme's top inset; below, the theme's bottom inset.
    // Each side adds what covers the bar: a floating card's inset and a shaped
    // window's frame band (cutTop, cutBottom).
    readonly property real mainTop: (doc.top !== undefined ? Number(doc.top) : 0) + Theme.inset(insetName, "top")
    readonly property real altTop: altDoc && altDoc.top !== undefined ? Number(altDoc.top) + Theme.inset(insetName, "top") : mainTop
    readonly property bool onCard: bar && bar.backing === "floating"
    function coverTop() { return (onCard ? bar.cardTop : 0) + cut("top") }
    function coverBottom() { return (onCard ? bar.cardBottom : 0) + cut("bottom") }
    function minAbove(top) { return coverTop() + top }
    function minBelow() { return coverBottom() + Theme.inset(insetName, "bottom") }
    readonly property real rowGap: Theme.bar(doc.rowGap !== undefined ? doc.rowGap : 4)
    readonly property bool vcenter: doc.vcenter === true
    readonly property real vOffset: doc.vOffset || 0

    function heightsOf(r0) {
        const hs = []
        for (let i = 0; i < r0.count; ++i) { const r = r0.itemAt(i); hs.push(r && !r.onEdge ? r.usedH : 0) }
        return hs
    }
    // A gap only between two rows that are there, so an empty row does not
    // make the stack a gap too tall and centre everything half a gap high.
    function stackOf(r0) {
        const shown = heightsOf(r0).filter(h => h > 0)
        return shown.reduce((a, h) => a + h, 0) + Math.max(0, shown.length - 1) * rowGap
    }
    // the stacked rows' y, for one arrangement: with vcenter, centred in what the
    // bar shows and nudged by vOffset, else at the top; never closer to either
    // edge than the least room above and below.
    function stackYs(r0, top) {
        const hs = heightsOf(r0), stack = stackOf(r0)
        const above = minAbove(top), below = minBelow()
        let y = above
        if (vcenter) {
            const t = coverTop(), b = coverBottom()
            y = t + (height - t - b - stack) / 2 + vOffset
            y = Math.max(above, Math.min(y, height - below - stack))
        }
        const ys = []
        for (let i = 0; i < hs.length; ++i) { ys.push(y); if (hs[i] > 0) y += hs[i] + rowGap }
        return ys
    }
    readonly property var ysMain: { const dep = rowGen; return stackYs(repMain, mainTop) }
    readonly property var ysAlt: { const dep = rowGen; return stackYs(repAlt, altTop) }
    readonly property var rowYs: alt ? ysAlt : ysMain
    Item {
        id: setMain
        anchors.fill: parent
        opacity: 1 - lay.fade
        visible: opacity > 0.001
        Repeater {
            id: repMain
            readonly property bool themeInstances: true   // the document's rows
            model: (lay.doc.rows || []).length
            BarRow {
                required property int index
                doc: lay.doc.rows[index]
                bar: lay.bar
                layout: lay
                x: pad
                width: lay.width - pad - padRight
                y: onEdge ? 0 : (lay.ysMain[index] || 0)
            }
        }
    }
    Item {
        id: setAlt
        anchors.fill: parent
        opacity: lay.fade
        visible: opacity > 0.001
        Repeater {
            id: repAlt
            readonly property bool themeInstances: true
            model: lay.altRows.length
            BarRow {
                required property int index
                doc: lay.altRows[index]
                bar: lay.bar
                layout: lay
                x: pad
                width: lay.width - pad - padRight
                y: onEdge ? 0 : (lay.ysAlt[index] || 0)
            }
        }
    }

    // for the editor and the tests: where things are
    function rowAt(i) { return rep().itemAt(i) }
    function rowCountItems() { return rep().count }
    // finish every cell's build synchronously, now
    function finish() {
        for (const r0 of [repMain, repAlt]) for (let i = 0; i < r0.count; ++i) { const r = r0.itemAt(i); if (r) r.finish() }
    }
    function cellRect(rowIndex, cellIndex, target) {
        const r = rep().itemAt(rowIndex); return r ? r.cellRect(cellIndex, target) : null
    }
    // A place: { p: [[r, c], ...], r, c }, the panels from the top by row and
    // cell index, then the row and cell inside the last one
    function rowAtPlace(p, r) {
        let row = null, panel = null
        for (const step of p || []) {
            row = panel ? panel.rowAt(step[0]) : rowAt(step[0])
            const c = row ? row.cellAt(step[1]) : null
            panel = c && c.type === "panel" ? c.body : null
            if (!panel) return null
        }
        return (panel ? panel.rowAt(r) : rowAt(r)) || null
    }
    function cellAtPlace(place) {
        const row = rowAtPlace(place.p, place.r)
        return row ? (row.cellAt(place.c) || null) : null
    }
    function cellRectAt(place, target) {
        const c = cellAtPlace(place)
        return c && c.shown ? c.mapToItem(target, 0, 0, c.width, c.height) : null
    }
    function rowRectAt(p, r, target) {
        const row = rowAtPlace(p, r)
        return row ? row.mapToItem(target, 0, 0, row.width, row.height) : null
    }
    // the first cell of the arrangement in force, depth first through panels, that pred takes
    function findCell(pred) {
        const r0 = rep()
        let found = null
        for (let i = 0; i < r0.count && !found; ++i) {
            const r = r0.itemAt(i); if (!r) continue
            r.eachCell(c => { if (pred(c)) { found = c; return true } return false })
        }
        return found
    }
    // the arranger's preview cell (`_drag`), wherever it has landed in the rows
    function dragRect(target) {
        const c = findCell(c => c.doc._drag === true && c.shown)
        return c ? c.mapToItem(target, 0, 0, c.width, c.height) : null
    }
    function buttonRect(id, target) {
        let rr = null
        findCell(c => { if (c.type === "button" && c.shown && c.body) rr = c.body.rectOf(id, target); return rr !== null })
        return rr
    }
    // The edge row's cell, if this arrangement has one: an "at: bottom" row is
    // the bar's whole height and lays its cells at the foot of it, so its cell
    // must sit flush with the bar's bottom edge. Reported against the layout's
    // own bottom, which is where it should be zero.
    function edgeProbe(target) {
        for (const r0 of [repMain, repAlt])
            for (let i = 0; i < r0.count; ++i) {
                const r = r0.itemAt(i)
                if (!r || !r.onEdge) continue
                let c = null
                r.eachCell(x => { if (x.type === "panel") return false; c = x; return true })
                if (!c || !c.shown) continue
                const rc = c.mapToItem(target, 0, 0, c.width, c.height)
                return Math.round(rc.y + rc.height)
            }
        return -1
    }
    // The play button's rectangle, for the swap check: it is in every layout,
    // and its distance from the bar's bottom edge is fixed for a given set of
    // rows. If that distance moves while the rows on screen have not, the bar
    // has changed size around the layout it is still showing.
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
