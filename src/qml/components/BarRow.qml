import QtQuick
import ".."
import QtQuick.Effects
import "barkeys.js" as Keys

// One row of a bar: cells left to right with a gap, flex cells sharing what is
// left. With a centred cell, cells before it lay leftward from it and cells after
// rightward; a side with a flex cell fills its half, a side without hugs the
// centre and stops at the row's edge.
Item {
    id: row
    property var doc: ({})
    property var bar
    property var layout
    // the PanelCell this row is inside; null for a row of the bar
    property Item panel: null
    // the ink its cells' words take: the panel's text
    property string ink: ""
    property real rowGap: doc.gap !== undefined ? doc.gap : 8
    // a row's own side padding, else the layout's (0 in a panel). `pad` sets both sides;
    // `padLeft` and `padRight` each name one, so a row can hold its left edge
    // where the others are and still pull its right end in.
    readonly property real pad: doc.padLeft !== undefined ? Number(doc.padLeft)
                              : doc.pad !== undefined ? Number(doc.pad)
                              : panel !== null ? 0
                              : (layout ? layout.edge : 12 + Theme.inset(bar && bar.mini ? "miniPlayer" : "player", "left"))
    readonly property real padRight: doc.padRight !== undefined ? Number(doc.padRight)
                                   : doc.pad !== undefined ? Number(doc.pad)
                                   : panel !== null ? 0
                                   : (layout ? layout.edgeRight : 12 + Theme.inset(bar && bar.mini ? "miniPlayer" : "player", "right"))
    // in the bar's scale, as the bar's own height is: the cells grow with the UI
    readonly property real rowH: Theme.bar(doc.height || 24)
    // a row on the bar's bottom edge is the bar's whole height, so a mask
    // of the window's corners lands where the window's corners are; in a
    // panel, on the panel's bottom edge, unmasked
    readonly property bool onEdge: doc.at === "bottom"
    // how tall the things in the row are; cells that hold nothing — a spacer,
    // a group with no buttons in it — have no say, nor a cell as tall as the row
    property int cellGen: 0
    readonly property real tallest: {
        const dep = cellGen
        let h = 0
        for (let i = 0; i < rep.count; ++i) { const c = rep.itemAt(i) as BarCell; if (c && c.shown && !c.fills) h = Math.max(h, c.implicitHeight) }
        return h
    }
    // the cells a relayout lays: shown, with a width or a share of one
    function laidCells() {
        const out = []
        for (let i = 0; i < rep.count; ++i) { const c = rep.itemAt(i) as BarCell; if (c && c.shown && (c.leaving || c.flex || c.natural > 0)) out.push(c) }
        return out
    }
    readonly property var shownCells: { const dep = cellGen; return laidCells() }
    // what the shown cells want, flex cells nothing, with their gaps
    readonly property real naturalW: widthOf(shownCells)
    // an empty row — one the document gives no cells — is room to drop into
    // while arranging, and nothing after. From the document, not from the
    // cells' loaded state, so a row whose cells are still loading does not
    // read as empty and dip the bar.
    readonly property bool empty: (doc.cells || []).length === 0
    readonly property bool collapsed: empty && !(bar && bar.customising === true)
    // A row bumps the layout's sums once built, and once on completing: a bump while
    // building lands inside the sum that is reading the row (a binding loop).
    property bool built: false
    onCollapsedChanged: if (layout && built) layout.rowGen++
    onUsedHChanged: { if (layout && built) layout.rowGen++; relayout() }
    // LAID once every cell is ready and the row has laid them out: until
    // then a cell is not drawn, so nothing sits at the edge for a frame
    property bool laid: false
    onLaidChanged: if (layout && built) layout.rowGen++
    // lay out once every cell is ready: the first time that makes the row
    // laid; after an insert it places the new cell, which was not drawn
    // until now
    function checkReady() {
        if (rep.count !== cellsModel.count) return
        for (let i = 0; i < rep.count; ++i) { const c = rep.itemAt(i) as BarCell; if (!c || !c.ready) return }
        relayout()
        laid = true
    }
    Component.onCompleted: {
        syncModel(); if ((doc.cells || []).length === 0) laid = true
        built = true
        if (layout) layout.rowGen++
    }
    // The cells, keyed by identity, so a new document that moves a cell moves
    // the item, one that edits a cell changes it, and only one that inserts a
    // cell builds one — the rest keep their loaders, their images, their
    // scrolling titles.
    ListModel { id: cellsModel }
    // Cell names live in barkeys.js, shared with the arranger.
    // Once the row has drawn, every change animates: an arriving cell opens where it
    // belongs, a leaving one closes at the seam, the rest glide aside.
    property bool animating: false
    Timer { id: animEnd; interval: Theme.motionMove * 2; onTriggered: row.animating = false }
    function syncModel() {
        const cells = doc.cells || []
        const morph = laid || (bar ? bar.morphing === true : false)
        if (morph) { animating = true; animEnd.restart() }
        const keys = Keys.cellKeys(cells)
        const want = new Set(keys)
        // a cell the document no longer has goes at once — or, in a morph,
        // squeezes out first and goes when the move is over
        for (let i = cellsModel.count - 1; i >= 0; --i) {
            const e = cellsModel.get(i)
            if (want.has(e.key)) { if (e.leaving) cellsModel.setProperty(i, "leaving", false); continue }
            if (!morph) { cellsModel.remove(i); continue }
            if (!e.leaving) {
                cellsModel.setProperty(i, "leaving", true)
                cellsModel.setProperty(i, "docJson", JSON.stringify(Object.assign(JSON.parse(e.docJson), { _leave: true })))
                purge.restart()
            }
        }
        // the wanted cells in order, passing over the ones on their way out
        let m = 0
        for (let i = 0; i < keys.length; ++i) {
            while (m < cellsModel.count && cellsModel.get(m).leaving) m++
            let j = -1
            for (let k = m; k < cellsModel.count; ++k) if (cellsModel.get(k).key === keys[i]) { j = k; break }
            const js = JSON.stringify(cells[i])
            if (j < 0) cellsModel.insert(m, { key: keys[i], docJson: js, leaving: false })
            else {
                if (j !== m) cellsModel.move(j, m, 1)
                if (cellsModel.get(m).docJson !== js) cellsModel.setProperty(m, "docJson", js)
            }
            m++
        }
    }
    Timer {
        id: purge
        interval: Theme.motionMove + 60
        onTriggered: {
            for (let i = cellsModel.count - 1; i >= 0; --i) if (cellsModel.get(i).leaving) cellsModel.remove(i)
            row.later()
        }
    }
    // The row's height is a ceiling on what its cells may take; with nothing measured
    // yet (cells building, or only spacers) the stated height stands. `padTop` and
    // `padBottom` (px) deepen a panel row past its cells so a plate's drop sits
    // inside it, and count toward the ceiling.
    readonly property real padTop: doc.padTop > 0 ? Theme.bar(Number(doc.padTop)) : 0
    readonly property real padBottom: doc.padBottom > 0 ? Theme.bar(Number(doc.padBottom)) : 0
    readonly property real usedH: collapsed ? 0 : (tallest > 0 ? Math.min(rowH, tallest + padTop + padBottom) : rowH)
    height: onEdge ? (layout ? layout.height : usedH) : usedH

    layer.enabled: onEdge && panel === null && (bar ? bar.edgeRadius : Theme.windowRadius) > 0
    layer.effect: MultiEffect {
        maskEnabled: true
        maskSource: cornerMask
        maskThresholdMin: 0.5
        maskSpreadAtMin: 1.0
    }
    Item {
        id: cornerMask
        visible: false
        anchors.fill: parent
        layer.enabled: true
        Rectangle { anchors.fill: parent; color: "#ffffff"
                    bottomLeftRadius: bar ? bar.edgeRadius : Theme.windowRadius
                    bottomRightRadius: bar ? bar.edgeRadius : Theme.windowRadius }
    }

    function cellRect(index, target) {
        const c = rep.itemAt(index) as BarCell
        return c && c.shown ? c.mapToItem(target, 0, 0, c.width, c.height) : null
    }
    function cellAt(index) { return rep.itemAt(index) }
    function cellCount() { return rep.count }
    // every cell, depth first through panels, until fn returns true
    function eachCell(fn) {
        for (let i = 0; i < rep.count; ++i) {
            const c = rep.itemAt(i) as BarCell; if (!c) continue
            if (fn(c) === true) return true
            if (c.type === "panel" && c.body && c.body.eachCell(fn)) return true
        }
        return false
    }
    // built and placed now: a cell left to the deferred relayout is not drawn on the next frame
    function finish() { for (let i = 0; i < rep.count; ++i) { const c = rep.itemAt(i) as BarCell; if (c) c.finish() }; if (laid) relayout() }

    // bumped each lay-out: a panel's plate follows the cells it sits under
    property int layGen: 0

    Repeater {
        id: rep
        // the document's cells: each an element of its own (BarCell's themeScope)
        readonly property bool themeInstances: true
        model: cellsModel
        BarCell {
            ink: row.ink
            height: fills ? row.height : implicitHeight
            required property int index
            required property string docJson
            doc: JSON.parse(docJson)
            bar: row.bar
            layout: row.layout
            rowAnimating: row.animating
            placed: false
            onReadyChanged: row.checkReady()
            onShownChanged: { row.cellGen++; row.later() }
            onNaturalChanged: { row.cellGen++; row.later() }
            onImplicitHeightChanged: { row.cellGen++; row.later() }
            onFlexChanged: row.cellGen++
            Component.onCompleted: { row.cellGen++; row.checkReady(); row.later() }
        }
    }
    // A width change lays out now: Qt.callLater lands after the frame renders, so each
    // resize frame would draw cells laid out for the previous width, a jitter worst
    // in the centre layout. layRun is 15us.
    onWidthChanged: relayout()
    // Height too: an "at: bottom" row lays its cell at `height - usedH`, so the edge
    // scrubber follows the height while the bar animates between layouts. A stacked
    // row moves with its own y instead.
    onHeightChanged: relayout()
    // An edge row's height is the bar's, so a new usedH or pad (the interface size
    // moving) never reaches it through height: each lays out on its own.
    onPadTopChanged: relayout()
    onPadBottomChanged: relayout()
    // A new document with the same cells keeps the row laid: the cells stay
    // and are laid out again. With other cells the row waits for them to be
    // ready, as at first — and checks now, since a cell already ready will
    // not say so again.
    onDocChanged: {
        syncModel()
        if ((doc.cells || []).length === 0) laid = true
        checkReady()
        later()
    }
    function later() { Qt.callLater(relayout) }

    function gapBefore(c) { return c.leaving ? 0 : (c.gap >= 0 ? c.gap : rowGap) }
    // at the edge of a run the row's gap does not apply, but a gap set on
    // the cell itself does: it insets the cell from the edge
    function edgeGap(c) { return c.leaving ? 0 : (c.gap >= 0 ? c.gap : 0) }
    // the space a cell asks for after itself, added to the next cell's own gap
    function gapAfterOf(c) { return c.leaving ? 0 : (c.gapAfter > 0 ? c.gapAfter : 0) }
    // lay a run of cells from x0 into avail, flex cells sharing the leftover
    function layRun(cells, x0, avail, noEdge) {
        let fixed = 0, flexSum = 0, gaps = 0
        cells.forEach((c, i) => { if (c.leaving) return; if (c.flex) flexSum += c.flexWeight; else fixed += c.natural
                                  gaps += (i > 0 ? gapBefore(c) : (noEdge ? 0 : edgeGap(c))) + gapAfterOf(c) })
        const leftover = Math.max(0, avail - fixed - gaps)
        // A flex cell with a maximum takes no more than it, and what it leaves
        // goes to the flex cells without one — shared again until none is over
        const share = new Map()
        let open = cells.filter(c => !c.leaving && c.flex), room = leftover
        while (open.length) {
            const sum = open.reduce((a, c) => a + c.flexWeight, 0)
            const over = open.filter(c => room * c.flexWeight / sum > c.maxW)
            if (!over.length) { open.forEach(c => share.set(c, room * c.flexWeight / sum)); break }
            over.forEach(c => { share.set(c, c.maxW); room -= c.maxW })
            open = open.filter(c => over.indexOf(c) < 0)
        }
        let x = x0
        cells.forEach((c, i) => {
            x += i > 0 ? gapBefore(c) : (noEdge ? 0 : edgeGap(c))
            // the width it is given, not read back: while a cell glides the
            // property holds the value on its way, and the run would stack up short
            const w = c.leaving ? 0 : c.flex ? share.get(c) : c.natural
            c.width = w
            c.x = x
            x += w + gapAfterOf(c)
        })
        return x - x0
    }
    function widthOf(cells, noEdge) {
        let w = 0
        cells.forEach((c, i) => { w += (c.flex ? 0 : c.natural) + gapAfterOf(c)
                                       + (i > 0 ? gapBefore(c) : (noEdge ? 0 : edgeGap(c))) })
        return w
    }
    // A hidden row (the arrangement not in force, a bar not on screen) is laid out
    // when it is shown, in that frame, not while hidden.
    property bool dirty: false
    onVisibleChanged: if (visible && dirty) relayout()
    function relayout() {
        // a row on its way out — the leaving layout's — can be asked to lay
        // out after its functions are gone
        if (typeof row.layRun !== "function") return
        if (!visible && laid) { dirty = true; return }
        dirty = false
        Qt.callLater(function() { if (row && row.layout) row.layout.laidOut() })
        const W = width
        const cells = []
        for (let i = 0; i < rep.count; ++i) {
            const c = rep.itemAt(i) as BarCell; if (!c) return
            // a cell with nothing in it — an empty group, no plugins — takes no room and no gap
            // a cell on its way out stays in the run at a width of nothing
            // and no gap: it slides to the seam as it closes, and the cell
            // behind it glides up to that seam rather than over it
            if (c.shown && (c.leaving || c.flex || c.natural > 0)) cells.push(c); else c.width = 0
        }
        const top = onEdge ? height - usedH : 0
        cells.forEach(c => { c.y = c.fills ? 0 : top + padTop + (usedH - padTop - padBottom - c.implicitHeight) / 2 + (c.doc.dy || 0) })
        const ci = cells.findIndex(c => c.centre)
        if (ci < 0) { layRun(cells, 0, W); cells.forEach(c => c.placed = true); row.layGen++; return }
        const centre = cells[ci]
        centre.width = centre.natural
        centre.x = (W - centre.width) / 2
        const left = cells.slice(0, ci), right = cells.slice(ci + 1)
        if (left.length) {
            const avail = centre.x - gapBefore(centre)
            if (left.some(c => c.flex)) layRun(left, 0, avail)
            else layRun(left, Math.max(0, avail - widthOf(left)), avail)
        }
        if (right.length) {
            // the first cell after the centre keeps its gap as the gap from
            // the centre, so the run starts past it with no edge inset
            const start = centre.x + centre.width + gapAfterOf(centre) + gapBefore(right[0])
            if (right.some(c => c.flex)) layRun(right, start, W - start, true)
            else layRun(right, Math.min(start, W - widthOf(right, true)), W - start, true)
        }
        // placed once laid out while shown: a cell's first placement is instant
        cells.forEach(c => c.placed = true)
        row.layGen++
    }
    onXChanged: if (layout) layout.laidOut()
    onYChanged: if (layout) layout.laidOut()
}
