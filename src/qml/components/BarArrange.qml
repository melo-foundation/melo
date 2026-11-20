import QtQuick
import ".."
import "barkeys.js" as Keys
import "bararrange.js" as B

// The arranger, laid over the live player bar: a handle per cell, and a panel
// of slot, layout, Reset, Undo, Done, the shelf and the picked cell's knobs. It
// edits the rows in force at the window's width; a built-in forks on the first change.
Item {
    id: ed
    objectName: "barArrange"
    property Item bar                            // the live PlayerBar, which this fills
    property real rightClear: 0                  // kept clear on the right: the inspector
    readonly property string slot: Theme.arrangeSlot
    readonly property string id: String(ThemeBackend.settings[slot] || (slot === "barNp" ? "centre" : "rows"))
    readonly property bool builtIn: ThemeBackend.isBuiltInLayout(id)
    // the slot's document: its unsaved edits if it has any, else the layout
    readonly property var doc: Theme.slotDoc(slot + ":" + id, slot === "barMini")
    readonly property bool custom: { const dep = Theme.layoutGen, d2 = ThemeBackend.settings; return ThemeBackend.hasLayoutOverride(slot) }
    // the bar is not the theme's own for this slot: another layout, or arranged
    readonly property bool slotDirty: { const dep = Theme.layoutGen, d2 = ThemeBackend.settings; return ThemeBackend.layoutSlotDirty(slot) }
    readonly property string layoutName: (doc.name || id) + (custom ? " · Custom" : "")
    readonly property bool narrow: bar ? bar.narrowVariant : false
    readonly property var rows: bar ? bar.shownRows : []

    // The elements: each its own entry, a plugin's buttons among melo's
    readonly property var buttonLabels: Keys.BUTTON_LABELS
    readonly property var elements: {
        const dep = typeof BarButtons !== "undefined" && BarButtons ? BarButtons.generation : 0
        const l = [ { type: "thumb", label: "Thumb" }, { type: "title", artist: "none", label: "Title" },
                    { type: "title", label: "Title + artist" }, { type: "artist", label: "Artist" },
                    { type: "prev", label: "Previous" }, { type: "play", label: "Play" }, { type: "playdisc", label: "Play disc" },
                    { type: "next", label: "Next" }, { type: "scrub", label: "Scrub" },
                    { type: "elapsed", label: "Elapsed" }, { type: "total", label: "Total" }, { type: "countdown", label: "Countdown" },
                    { type: "time", label: "Time" } ]
        for (const id of Keys.buttonsFor(Theme.buttonIds, true)) l.push({ type: "button", id: id, label: buttonLabels[id] })
        if (typeof BarButtons !== "undefined" && BarButtons)
            for (const b of BarButtons.all()) if (b.bar === "player")
                l.push({ type: "button", id: "plugin:" + b.pluginId + "." + b.id, label: b.label })
        l.push({ type: "volume", label: "Volume" }); l.push({ type: "spacer", label: "Spacer" })
        return l
    }
    function keyOf(c) { return Keys.elementKey(c) }
    // Where an element sits in the rows, the first of it, or null. Only for
    // the click that picks it: nothing stops a second copy being dragged on.
    function find(e) {
        const key = Keys.elementKey(e.type === "button" ? { type: "button", id: e.id } : e)
        for (let r = 0; r < rows.length; ++r) for (let c = 0; c < (rows[r].cells || []).length; ++c) if (Keys.elementKey(rows[r].cells[c]) === key) return { r: r, c: c }
        return null
    }
    function placed(e) { return find(e) !== null }
    function labelOf(c) {
        if (c.type === "button") { for (const e of elements) if (e.type === "button" && e.id === c.id) return e.label; return c.id }
        for (const e of elements) if (Keys.elementKey(e) === Keys.elementKey(c)) return e.label
        return c.type
    }

    // WRITE: the slot's unsaved override, an edit of the theme like any
    // other: the theme's Save writes it, Discard drops it, each change is one
    // undo step. The rows written are the rows in force: the variant's under
    // a narrow window. A document back to the layout's is no override.
    function commit(next) {
        const after = JSON.parse(JSON.stringify(next))
        const mini = slot === "barMini"
        const act = B.commitAction(after, Theme.stripMini(Theme.layoutDoc(id, mini), mini), ThemeBackend.hasLayoutOverride(slot))
        if (act === "clear") ThemeBackend.clearLayoutOverride(slot)
        if (act !== "set") return
        AppearanceDraft.layoutChanged(slot, ThemeBackend.layoutOverride(slot), after)
        ThemeBackend.setLayoutOverride(slot, after)
    }
    // another layout for the slot, the arrangement dropped: one step
    function pickLayout(lid) { ThemeBackend.setSlotLayout(slot, lid); picked = "" }
    function reset() { ThemeBackend.resetLayoutSlot(slot); picked = "" }
    readonly property var layoutList: { const dep = Theme.layoutGen; return ThemeBackend.presets("layout") }
    function withDoc(fn) { const d = JSON.parse(JSON.stringify(doc)); fn(d, narrow && d.variants && d.variants[0] ? d.variants[0] : d); commit(d) }
    function withRows(fn) { withDoc((d, v) => fn(v.rows)) }
    // the document height the rows in force are drawn in
    function docHeight() { const v = narrow && doc.variants && doc.variants[0] ? doc.variants[0] : doc; return v.height || doc.height || 77 }

    // Where the cells are, in the bar's space, re-read every frame while shown
    property var rects: ({})
    property var rowRects: []
    property var bands: []               // per row, its target band (bararrange.js rowBand) or null
    property var caretRect: null         // the preview cell's room, while a drag is in flight
    function cellRectsOf(r) {
        const out = []
        for (let c = 0; c < (rows[r].cells || []).length; ++c) {
            const x = bar ? bar.cellRect(r, c, bar) : null
            out.push(x && x.width > 0 ? x : null)
        }
        return out
    }
    function refresh() {
        if (!bar) return
        const m = {}, rr = [], bs = []
        for (let r = 0; r < rows.length; ++r) {
            const rect = bar.rowRect(r, bar)
            rr.push(rect)
            const cs = cellRectsOf(r)
            for (let c = 0; c < cs.length; ++c) if (cs[c]) m[r + "," + c] = cs[c]
            bs.push(B.rowBand(rows[r], rect, cs, barScale()))
        }
        rects = m; rowRects = rr; bands = bs
        caretRect = dragCell !== null && dragAt !== null && !overPanel ? bar.dragRect(bar) : null
    }
    function barScale() { return Theme.bar(1000) / 1000 }
    Timer { id: settle; interval: 450; onTriggered: ed.refresh() }
    // How far the handles are from their cells, for the test hooks: the
    // snapshot above against where the cells actually are now. Anything but
    // zero is a press that will land on the wrong cell.
    function handleDrift() {
        if (dragCell !== null) return "dragging"
        let worst = 0, worstKey = "", n = 0, out = []
        for (let r = 0; r < rows.length; ++r)
            for (let c = 0; c < (rows[r].cells || []).length; ++c) {
                const live = bar ? bar.cellRect(r, c, bar) : null
                const snap = rects[r + "," + c]
                if (!live || !snap || live.width <= 0) continue
                ++n
                const d = Math.max(Math.abs(live.x - snap.x), Math.abs(live.width - snap.width))
                if (d > 0.5) out.push(r + "," + c + " off by " + d.toFixed(1))
                if (d > worst) { worst = d; worstKey = r + "," + c }
            }
        return "cells=" + n + " worst=" + worst.toFixed(1) + (worstKey.length ? " at " + worstKey : "")
             + (out.length ? " [" + out.join("; ") + "]" : "")
    }
    Connections { target: ed.bar; function onLaidOut() { if (ed.visible) ed.refresh() } }
    // Cells glide for ~600 ms after a layout, and mapToItem is not reactive,
    // so cells are re-read once per frame while the arranger is on screen.
    Connections {
        target: ed.visible ? ed.Window.window : null
        function onAfterAnimating() { ed.refresh() }
    }
    // looked up in the new rows here: pickedCell may not have re-read them yet, and a
    // knob that renames its spacer would read as gone and drop the selection
    onRowsChanged: { settle.restart()
                     if (Keys.isCell(picked) && (!rows[pickedRow]
                         || Keys.indexOfKey(rows[pickedRow].cells || [], Keys.pickKey(picked)) < 0)) picked = ""
                     if (Keys.isRow(picked) && !rows[pickedRow]) picked = ""
                     if (dragCell === null) rebuildHandles() }
    onWidthChanged: settle.restart()
    onVisibleChanged: if (visible) settle.restart()
    Component.onCompleted: { settle.restart(); rebuildHandles() }
    // a pick belongs to one bar: another theme, slot or layout drops it
    onSlotChanged: { picked = ""; more = false }
    onIdChanged: picked = ""
    readonly property string themeId: ThemeBackend.activeId
    onThemeIdChanged: { picked = ""; more = false }
    Connections { target: Theme; function onArrangingChanged() { if (!Theme.arranging) { ed.picked = ""; ed.more = false } } }

    // What is picked, by identity: a cell's key within its row, not its place
    // in it, so the selection follows the cell through reorders and edits to
    // the row's makeup. Rows keep their index: they have no identity of their own.
    property string picked: ""
    property bool more: false
    readonly property int pickedRow: Keys.pickRow(picked)
    readonly property int pickedIndex: {
        const dep = rows
        if (!Keys.isCell(picked) || pickedRow < 0 || !rows[pickedRow]) return -1
        return Keys.indexOfKey(rows[pickedRow].cells || [], Keys.pickKey(picked))
    }
    readonly property var pickedCell: {
        const i = pickedIndex
        return i < 0 ? null : rows[pickedRow].cells[i]
    }

    // The drag, live. While one is in flight the bar draws a preview: the
    // cell taken from where it was and its room held open where the pointer
    // would drop it, the others gliding aside, and one caret in that room.
    // Over the panel a cell from the bar comes off; nowhere else removes.
    property var previewDoc: null
    property var dragCell: null          // the cell in flight
    property var dragFrom: null          // {r, c} it came from, or null from the shelf
    property var dragAt: null            // {r, i} it is previewed at, or null
    property bool overPanel: false       // the pointer is over the panel
    readonly property bool removing: dragCell !== null && dragFrom !== null && overPanel
    // bands and gaps are taken once as the drag begins: the preview sets cells gliding under a still pointer
    property var dragBands: []
    property var dragGaps: []
    function beginDrag(from, entry) {
        refresh()
        dragFrom = from
        dragCell = from ? B.lift(rows[from.r].cells[from.c]) : defaultCell(entry)
        const cs = []
        for (let r = 0; r < rows.length; ++r) cs.push(cellRectsOf(r))
        const t = B.dragTargets(rows, rowRects, cs, from, barScale())
        dragBands = t.bands; dragGaps = t.gaps
        // from the bar it starts where it was; from the shelf, over the panel
        dragAt = from ? { r: from.r, i: from.c } : null
        overPanel = from === null
        previewWith(dragAt)
    }
    // the preview document with the cell at (r, i), or nowhere
    function previewWith(at) {
        const d = JSON.parse(JSON.stringify(doc))
        const v = narrow && d.variants && d.variants[0] ? d.variants[0] : d
        B.moveCell(v.rows, dragFrom, at, dragCell, true)
        previewDoc = d
    }
    function panelHas(x, y) { return B.contains(panel.mapToItem(ed, 0, 0, panel.width, panel.height), x, y) }
    function moveDrag(bx, by) {
        if (!dragCell || !previewDoc) return
        const over = panelHas(bx, by)
        let at = dragAt
        if (over) at = null
        else {
            const r = B.targetRow(dragBands, bx, by)
            if (r >= 0) { const g = B.nearestGap(dragGaps[r], bx); if (g) at = { r: r, i: g.i } }
        }
        const same = (at === null && dragAt === null) || (at && dragAt && at.r === dragAt.r && at.i === dragAt.i)
        overPanel = over
        if (same) return
        dragAt = at
        previewWith(at)
    }
    function endDrag() {
        if (!dragCell) return
        const act = B.releaseAction(overPanel, dragFrom !== null, dragAt)
        if (act === "place" || act === "remove") {
            const d = JSON.parse(JSON.stringify(previewDoc))
            const strip = (rows) => { for (const r of rows || []) for (const c of r.cells || []) delete c._drag }
            strip(d.rows); for (const v of d.variants || []) strip(v.rows)
            // committed before the preview goes: with the preview gone first the
            // bar reads the old document for a moment and builds the cell twice
            commit(d)
        }
        cancelDrag()
        picked = ""
    }
    function cancelDrag() { dragCell = null; dragFrom = null; dragAt = null; previewDoc = null; dragBands = []; dragGaps = []; overPanel = false; caretRect = null }
    // the scripted drop, for the shot hook: one move and the drop
    function drop(from, entry, bx, by) { beginDrag(from, entry); moveDrag(bx, by); endDrag() }
    // the element as the shelf shows it: its default, at a width that fits
    function shelfCell(entry) {
        const c = defaultCell(entry)
        if (c.type === "title") { c.flex = undefined; c.lines = 1; c.artist = c.artist === "none" ? "none" : "inline" }
        if (c.type === "scrub") { c.flex = undefined; c.w = 48 }
        if (c.type === "spacer") c.w = 24
        return c
    }
    function defaultCell(entry) {
        const e = typeof entry === "string" ? { type: entry } : entry
        switch (e.type) {
        case "thumb": return { type: "thumb", w: 48, h: 28 }
        case "title": return e.artist === "none" ? { type: "title", flex: 1, lines: 1, artist: "none" }
                                                 : { type: "title", flex: 1, lines: 2, artist: "below" }
        case "prev": case "play": case "playdisc": case "next": return { type: e.type, size: 24 }
        case "scrub": return { type: "scrub", flex: 1, h: 24 }
        case "button": return { type: "button", id: e.id }
        case "spacer": return { type: "spacer", w: 16 }
        case "volume": return { type: "volume", w: 90 }
        }
        return { type: e.type }
    }
    // The palette roles a cell may name: the ones melo knows plus any the
    // theme invented, because a plate or a face may be a role of the theme's
    // own making and a fixed list cannot reach it.
    function roleList() {
        const seen = {}, out = []
        const add = (r) => { if (r && seen[r] === undefined) { seen[r] = 1; out.push(r) } }
        Theme.surfaceRoles.forEach(add)
        Object.keys(Theme.p || {}).forEach(k => { if (Theme.inkRoles.indexOf(k) < 0) add(k) })
        return out
    }
    function setKnob(key, value) {
        if (!picked) return
        const r = pickedRow, c = pickedIndex
        if (r < 0 || c < 0) return
        // A spacer's identity is its width, so a knob that widens one renames
        // it, and the pick is renamed with it.
        withRows(rs => {
            const cell = rs[r].cells[c]
            if (value === undefined) delete cell[key]; else cell[key] = value
            if (key === "centre" && value === true) rs[r].cells.forEach((o, i) => { if (i !== c) delete o.centre })
            picked = Keys.cellPick(r, Keys.cellKeys(rs[r].cells)[c])
        })
    }
    // a row's own key; height keeps a stacked bar's sum, position places an edge row
    function setRowKnob(r, key, value) {
        if (r < 0) return
        withDoc((d, v) => {
            if (!v.rows[r]) return
            if (key === "height") B.withRowHeight(d, v, r, value)
            else if (key === "position") B.placeEdgeRow(v.rows[r], v.height || d.height || 77, value)
            else if (value === undefined) delete v.rows[r][key]
            else v.rows[r][key] = value
        })
    }
    // an edge row's cells' middle, px below the bar's top in the document's units
    function positionOf(r) { return B.edgePosition(bands[r], height, docHeight(), barScale()) }
    function removeCell(r, c) { withRows(rs => B.moveCell(rs, { r: r, c: c }, null, rs[r].cells[c])); picked = "" }
    // pick by place, for a caller that has indices and not identities — the
    // test hooks, and anything that has just built a row
    function pickCell(r, c) {
        const cells = rows[r] ? (rows[r].cells || []) : []
        picked = c >= 0 && c < cells.length ? Keys.cellPick(r, Keys.cellKeys(cells)[c]) : ""
    }
    function setRowHeight(r, h) { setRowKnob(r, "height", h) }
    // the bar's own height, the variant's under a narrow window; edge rows keep their place from the bottom
    // a bar-wide key: `top` the variant's in force, the rest the document's
    function setDocKey(key, value) {
        withDoc((d, v) => { const o = key === "top" ? v : d; if (value === undefined) delete o[key]; else o[key] = value })
    }
    function setBarHeight(h) {
        const at = rows.map((row, r) => row.at === "bottom" ? positionOf(r) : undefined)
        withDoc((d, v) => B.withBarHeight(d, v, h, at))
    }
    function addRow() {
        withDoc((d, v) => { v.rows.push({ height: 24, gap: 8, cells: [] }); v.height = (v.height || d.height || 77) + 24 + (d.rowGap || 4) })
    }
    function removeRow(r) {
        withDoc((d, v) => {
            const row = v.rows[r]
            if (row.at !== "bottom") v.height = Math.max(24, (v.height || d.height || 77) - (row.height || 24) - (d.rowGap || 4))
            v.rows.splice(r, 1)
        })
        picked = ""
    }

    DropMenu { id: layoutMenu }
    DropMenu { id: roleMenu }
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "layout-export" && paths.length) ThemeBackend.exportLayoutDoc(ed.doc, paths[0])
            else if (tag === "layout-import" && paths.length) { const lid = ThemeBackend.importPreset(paths[0]); if (lid) ed.pickLayout(lid) }
        }
    }
    // ---- the element in flight, up and right of the pointer so the caret
    // under it stays in view; danger red over the panel, where it comes off
    property real ghostX: 0
    property real ghostY: 0
    Item {
        id: ghost
        objectName: "ghost"
        visible: ed.dragCell !== null
        z: 30
        x: ed.ghostX + Theme.gap(14)
        y: ed.ghostY - height - Theme.gap(10)
        width: ed.removing ? offRow.implicitWidth + Theme.gap(16) : Math.max(Theme.ctl(28), ghostCell.width + Theme.gap(12))
        height: ed.removing ? Theme.ctl(26) : ghostCell.height + Theme.gap(10)
        Surface {
            anchors.fill: parent
            visible: !ed.removing
            radius: Theme.radiusMd
            role: "dialog"
            borderRole: "borderStrong"; borderWidth: 1
            opacity: 0.7
        }
        BarCell {
            id: ghostCell
            visible: !ed.removing
            opacity: 0.7
            doc: ed.dragCell ? ed.dragCell : ({})
            bar: ed.bar
            anchors.centerIn: parent
            width: Math.max(8, Math.min(natural || 0, Theme.sp(160))); height: implicitHeight
            enabled: false
        }
        Rectangle {
            anchors.fill: parent
            visible: ed.removing
            radius: Theme.radiusMd
            color: Theme.danger
        }
        Row {
            id: offRow
            visible: ed.removing
            anchors.centerIn: parent
            spacing: Theme.gap(6)
            Icon { name: "close"; size: Theme.glyph(12); color: Theme.textOnAccent; anchors.verticalCenter: parent.verticalCenter }
            InkText { text: ed.dragCell ? ed.labelOf(ed.dragCell) : ""; color: Theme.textOnAccent
                      anchors.verticalCenter: parent.verticalCenter
                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
        }
    }
    // ---- the one marker of where it lands: a caret in the room held open
    Rectangle {
        id: caret
        objectName: "caret"
        readonly property var band: ed.dragAt ? (ed.bands[ed.dragAt.r] || ed.dragBands[ed.dragAt.r]) : null
        readonly property var gap: {
            if (!ed.dragAt) return null
            const gs = ed.dragGaps[ed.dragAt.r] || []
            for (const g of gs) if (g.i === ed.dragAt.i) return g
            return null
        }
        visible: ed.dragCell !== null && ed.dragAt !== null && !ed.overPanel && band !== null
        z: 29
        // an accent core in a text-coloured edge: a dark accent on a dark bar still shows
        width: 4
        x: Math.round((ed.caretRect ? ed.caretRect.x + ed.caretRect.width / 2 : (gap ? gap.x : 0)) - width / 2)
        y: band ? band.y : 0
        height: band ? Math.max(Theme.sp(12), band.height) : 0
        radius: 2
        color: Theme.text
        Rectangle { anchors.centerIn: parent; width: 2; height: parent.height - 2; radius: 1; color: Theme.accent }
    }
    component Handle: MouseArea {
        property var from: null
        property var entry: null
        property string pick: ""
        hoverEnabled: true
        property bool dragging: false
        property real px: 0
        property real py: 0
        onPressed: (m) => { dragging = false; px = m.x; py = m.y
                            if (MELO_ARRANGE_DEBUG) console.warn("[arrange] press pick=" + pick + " from=" + JSON.stringify(from)) }
        // a press that moves a little is a click: the drag starts past a
        // threshold, so picking a cell does not turn into a drop of it
        onPositionChanged: (m) => {
            if (!pressed) return
            if (!dragging) {
                if (Math.abs(m.x - px) + Math.abs(m.y - py) < 6) return
                dragging = true
                ed.beginDrag(from, entry)
            }
            const p = mapToItem(ed, m.x, m.y)
            ed.ghostX = p.x; ed.ghostY = p.y
            ed.moveDrag(p.x, p.y)
        }
        onReleased: (m) => {
            if (MELO_ARRANGE_DEBUG) console.warn("[arrange] released dragging=" + dragging + " at=" + JSON.stringify(ed.dragAt) + " overPanel=" + ed.overPanel)
            if (!dragging) { if (pick.length) ed.picked = ed.picked === pick ? "" : pick; return }
            dragging = false
            ed.endDrag()
        }
        onCanceled: { dragging = false; ed.cancelDrag() }
    }
    // ---- nothing reaches the bar: a press or a wheel between the handles
    // ends here, not on a scrub or a volume slider
    MouseArea {
        anchors.fill: parent
        z: 15
        acceptedButtons: Qt.AllButtons
        hoverEnabled: true
        onWheel: (w) => w.accepted = true
    }
    // ---- a stacked row's height, dragged on the seam under it; drawn only
    // under the pointer. Previewed live, committed on release: writing the
    // document per frame would put a settings write and a full re-read on each.
    property real rowDragH: 0
    function previewRowHeight(r, h) {
        const d = JSON.parse(JSON.stringify(doc))
        const v = narrow && d.variants && d.variants[0] ? d.variants[0] : d
        if (!v.rows[r]) return
        B.withRowHeight(d, v, r, h)
        previewDoc = d
    }
    Repeater {
        model: ed.rows.length
        Item {
            required property int index
            readonly property var rr: ed.rowRects[index]
            // an edge row is the bar's whole height; there is no seam to pull
            readonly property bool draggable: rr !== undefined && rr !== null
                                              && ed.rows[index] && ed.rows[index].at !== "bottom"
            visible: draggable && ed.dragCell === null
            x: 0
            y: rr ? rr.y + rr.height - Theme.sp(3) : 0
            width: ed.width
            height: Theme.sp(7)
            z: 22
            Rectangle {
                anchors.left: parent.left; anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                height: Math.max(1, Theme.sp(2))
                radius: height / 2
                color: Theme.accent
                visible: rowMa.containsMouse || rowMa.pressed
            }
            MouseArea {
                id: rowMa
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.SizeVerCursor
                // Measured in the window: the bar is anchored to the window's bottom, so a row
                // that grows moves this item's origin up, and a delta taken here would feed on itself.
                property real originY: 0
                onPressed: (m) => {
                    originY = mapToItem(null, m.x, m.y).y
                    ed.rowDragH = ed.rows[parent.index] ? (ed.rows[parent.index].height || 24) : 24
                }
                onPositionChanged: (m) => {
                    if (!pressed) return
                    const dy = mapToItem(null, m.x, m.y).y - originY
                    const rg = B.range(16, 64, ed.rowDragH)
                    ed.previewRowHeight(parent.index, Math.max(rg.from, Math.min(rg.to, Math.round(ed.rowDragH + dy))))
                }
                onReleased: {
                    if (ed.previewDoc) { const d = ed.previewDoc; ed.previewDoc = null; ed.commit(d) }
                }
                onCanceled: ed.previewDoc = null
            }
        }
    }
    // ---- an empty stacked row: room to drop into, outlined, and picked to remove
    Repeater {
        model: ed.rows.length
        Item {
            required property int index
            readonly property var rr: ed.rowRects[index]
            readonly property var row: ed.rows[index]
            readonly property bool open: rr !== undefined && rr !== null && row !== undefined
                                         && (row.cells || []).length === 0 && row.at !== "bottom" && row.role === undefined
            visible: open
            x: rr ? rr.x : 0; y: rr ? rr.y : 0
            width: rr ? rr.width : 0; height: rr ? rr.height : 0
            z: 19
            Rectangle {
                anchors.fill: parent
                color: "transparent"
                radius: Theme.radiusSm
                border.width: ed.picked === Keys.rowPick(parent.index) ? 2 : 1
                border.color: ed.picked === Keys.rowPick(parent.index) ? Theme.accent : Theme.textDim
                opacity: ed.picked === Keys.rowPick(parent.index) || emptyMa.containsMouse ? 1 : 0.4
            }
            MouseArea {
                id: emptyMa
                anchors.fill: parent
                hoverEnabled: true
                enabled: ed.dragCell === null
                onClicked: ed.picked = ed.picked === Keys.rowPick(parent.index) ? "" : Keys.rowPick(parent.index)
            }
        }
    }
    // ---- handles over the cells, in the bar's own space (this fills the bar)
    // Frozen while a drag is in flight, rebuilt when it ends: any change to this
    // JS-array model rebuilds every delegate, including the one holding the mouse
    // grab, and the preview rewrites the rows on every pointer move.
    property var handleModel: []
    function rebuildHandles() {
        const l = []
        for (let r = 0; r < rows.length; ++r) for (let c = 0; c < (rows[r].cells || []).length; ++c) l.push({ r: r, c: c })
        // only when the shape changed: a row being resized writes a document a
        // frame with the same cells, which would churn every handle
        if (l.length === handleModel.length
            && l.every((e, i) => e.r === handleModel[i].r && e.c === handleModel[i].c)) return
        handleModel = l
    }
    onDragCellChanged: if (dragCell === null) rebuildHandles()
    Repeater {
        model: ed.handleModel
        Item {
            required property var modelData
            // WHERE it is, for the rectangle; WHAT it is, for the selection.
            readonly property string key: modelData.r + "," + modelData.c
            readonly property string pick: Keys.cellPick(modelData.r,
                Keys.cellKeys(ed.rows[modelData.r] ? ed.rows[modelData.r].cells || [] : [])[modelData.c] || "")
            readonly property var cell: ed.rows[modelData.r] ? (ed.rows[modelData.r].cells || [])[modelData.c] : undefined
            readonly property var rc: ed.rects[key]
            // a spacer's handle is its width down its row's band; a flex spacer has none
            readonly property bool spacer: cell !== undefined && (cell.type || "spacer") === "spacer"
            readonly property var band: spacer ? ed.bands[modelData.r] : null
            readonly property bool has: rc !== undefined && cell !== undefined && !(spacer && (cell.flex || band === null))
            // shown while a drag is in flight: hiding the grabbing MouseArea cancels the drag
            visible: has || ed.dragCell !== null
            x: has ? rc.x - 2 : 0
            y: has ? (band ? band.y : rc.y) - 2 : 0
            width: has ? Math.max(8, rc.width) + 4 : 0
            height: has ? (band ? band.height : rc.height) + 4 : 0
            // small over large: a cell inside another's box stays reachable
            z: 20 + 1 / (1 + width * height / 1000)
            Rectangle {
                anchors.fill: parent
                // one outline: the picked cell's, else the one under the pointer
                visible: ed.dragCell === null && (ed.picked === parent.pick || hMa.containsMouse)
                color: "transparent"
                radius: Theme.radiusSm
                border.width: ed.picked === parent.pick ? 2 : 1
                border.color: ed.picked === parent.pick ? Theme.accent : Theme.textDim
            }
            Handle { id: hMa; anchors.fill: parent; from: parent.modelData; pick: parent.pick; enabled: parent.has || ed.dragCell !== null }
        }
    }
    // ---- the panel, above the bar
    Surface {
        id: panel
        z: 25
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.top
        anchors.bottomMargin: Theme.gap(6)
        anchors.leftMargin: Theme.gap(10)
        anchors.rightMargin: Theme.gap(10) + ed.rightClear
        height: panelCol.implicitHeight + Theme.gap(20)
        radius: Theme.radiusLg
        role: "dialog"
        borderRole: "border"; borderWidth: 1
        // A press, a hover or a wheel on the panel's own ground ends here, so
        // nothing under the panel is clicked. Nothing outside the panel is
        // covered, so the now-playing page still swipes around it.
        MouseArea {
            anchors.fill: parent
            acceptedButtons: Qt.AllButtons
            hoverEnabled: true
            onWheel: (w) => w.accepted = true
        }
        Column {
            id: panelCol
            x: Theme.gap(12); y: Theme.gap(10)
            width: parent.width - Theme.gap(24)
            spacing: Theme.gap(10)
            // the header: slot, layout, Reset, Undo … Done
            Item {
                width: parent.width
                height: Math.max(head.height, doneBtn.height)
                Row {
                    id: head
                    spacing: Theme.gap(8)
                    anchors.verticalCenter: parent.verticalCenter
                    Row {
                        spacing: Theme.gap(2)
                        anchors.verticalCenter: parent.verticalCenter
                        Repeater {
                            model: [ { v: "barMain", l: "Main" }, { v: "barNp", l: "Now playing" }, { v: "barMini", l: "Mini player" } ]
                            SelectTab {
                                required property var modelData
                                style: Theme.chips
                                label: modelData.l
                                active: Theme.arrangeSlot === modelData.v
                                hover: sMa.containsMouse; pressed: sMa.pressed
                                fontSize: 11
                                width: implicitWidth; height: Theme.ctl(22)
                                MouseArea { id: sMa; anchors.fill: parent; hoverEnabled: true
                                            onClicked: Theme.arrangeSlot = parent.modelData.v }
                            }
                        }
                    }
                    SelectHead {
                        id: lpMa
                        objectName: "layoutPicker"
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.min(Theme.sp(260), Math.max(Theme.sp(140), implicitWidth))
                        label: ed.layoutName + (ed.narrow ? "  ·  narrow" : "")
                        menu: layoutMenu
                        onClicked: {
                            const p = lpMa.mapToItem(null, 0, lpMa.height + 2)
                            layoutMenu.openAt(ed.Window.window, p.x, p.y,
                                [ { label: "Theme's own", act: () => ed.reset() } ]
                                .concat(ed.layoutList.map((l, i) => ({ label: l.name, act: () => ed.pickLayout(l.id), rule: i === 0 })))
                                .concat([ { label: "Add row", act: () => ed.addRow(), rule: true },
                                          { label: "Export…", act: () => Portal.saveFile("layout-export", "Export layout", (ed.doc.name || "layout") + ".json", "Layout", ["*.json"]) },
                                          { label: "Import…", act: () => Portal.openFile("layout-import", "Import layout", "Layout", ["*.json"], false) } ]), lpMa)
                        }
                    }
                    PushButton { objectName: "resetButton"; label: "Reset"; visible: ed.slotDirty
                                 anchors.verticalCenter: parent.verticalCenter; onClicked: ed.reset() }
                    PushButton { objectName: "undoButton"; label: "Undo"; enabled: ThemeBackend.canUndo
                                 opacity: enabled ? 1 : 0.5
                                 anchors.verticalCenter: parent.verticalCenter; onClicked: ThemeBackend.undo() }
                }
                PushButton { id: doneBtn; objectName: "doneButton"; label: "Done"; accent: true
                             anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                             onClicked: Theme.arranging = false }
            }
            // The shelf: the elements as small chips, each drawn by the cell the
            // bar uses at chip size, its name beside it; no box round any
            Flow {
                width: parent.width
                spacing: Theme.gap(4)
                Repeater {
                    model: ed.elements
                    Item {
                        id: chip
                        required property var modelData
                        readonly property bool placed: ed.placed(modelData)
                        readonly property real boxH: Theme.ctl(20)
                        width: chipRow.implicitWidth + Theme.gap(12)
                        height: Theme.ctl(26)
                        // faint only while it is the one in flight: an element
                        // may be placed as many times as it is dragged
                        opacity: ed.dragCell && ed.dragFrom === null && ed.keyOf(ed.dragCell) === ed.keyOf(ed.defaultCell(modelData)) ? 0.35 : 1
                        Surface { anchors.fill: parent; radius: Theme.radiusSm
                                  visible: (ed.picked.length > 0 && ed.picked === pMa.pick) || pMa.containsMouse
                                  role: ed.picked.length && ed.picked === pMa.pick ? "selected" : "hover" }
                        Row {
                            id: chipRow
                            x: Theme.gap(6)
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(5)
                            // the cell at chip size, clipped: a theme's knob or plate stays in its chip
                            Item {
                                id: box
                                anchors.verticalCenter: parent.verticalCenter
                                readonly property real k: shelfCell.implicitHeight > chip.boxH ? chip.boxH / shelfCell.implicitHeight : 1
                                width: chip.modelData.type === "volume" ? Theme.sp(28)
                                     : Math.max(4, Math.min((shelfCell.natural || 0) * k, Theme.sp(56)))
                                height: chip.boxH
                                clip: true
                                BarCell {
                                    id: shelfCell
                                    visible: chip.modelData.type !== "volume"
                                    doc: ed.shelfCell(chip.modelData)
                                    bar: ed.bar
                                    width: Math.max(8, Math.min(natural || 0, Theme.sp(56) / box.k)); height: implicitHeight
                                    anchors.centerIn: parent
                                    scale: box.k
                                    enabled: false
                                }
                                // volume is a bar here whatever the theme draws
                                Rectangle {
                                    visible: chip.modelData.type === "volume"
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: parent.width; height: Theme.sp(4); radius: height / 2
                                    color: Theme.textDim
                                    Rectangle { width: parent.width * 0.6; height: parent.height; radius: parent.radius; color: Theme.accent }
                                }
                            }
                            InkText { anchors.verticalCenter: parent.verticalCenter
                                      text: chip.modelData.label; ink: Theme.selInk("textSoft", ed.picked.length > 0 && ed.picked === pMa.pick)
                                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                        }
                        // A drag adds another, always: a second spacer, a
                        // second button. A click on an element already on the
                        // bar picks that one, which is the only way to reach a
                        // cell the window is too narrow to show.
                        Handle { id: pMa; anchors.fill: parent; entry: chip.modelData
                                 pick: chip.placed ? (function() {
                                     const f = ed.find(chip.modelData); if (!f) return ""
                                     return Keys.cellPick(f.r, Keys.cellKeys(ed.rows[f.r].cells || [])[f.c] || "")
                                 })() : "" }
                    }
                }
            }
            // the bar's own knobs, whatever is picked
            Flow {
                objectName: "barKnobs"
                width: parent.width
                spacing: Theme.gap(18)
                Knob { name: "Bar height"
                       Num { objectName: "barHeight"; key: "height"; lo: 24; hi: 160; value: ed.docHeight()
                             write: (k, v) => ed.setBarHeight(v) } }
                Knob { name: "Pad"
                       Num { objectName: "barPad"; key: "pad"; lo: 0; hi: 64; value: ed.doc.pad !== undefined ? ed.doc.pad : 12
                             write: (k, v) => ed.setDocKey(k, v) } }
                Knob { name: "Row gap"
                       Num { objectName: "barRowGap"; key: "rowGap"; lo: 0; hi: 24; value: ed.doc.rowGap !== undefined ? ed.doc.rowGap : 4
                             write: (k, v) => ed.setDocKey(k, v) } }
                Knob { name: "Top"
                       Num { objectName: "barTop"; key: "top"; lo: 0; hi: 32
                             value: { const v = ed.narrow && ed.doc.variants && ed.doc.variants[0] ? ed.doc.variants[0] : ed.doc; return v.top || 0 }
                             write: (k, v) => ed.setDocKey(k, v === 0 ? undefined : v) } }
                Knob { name: "Centre rows"
                       Row {
                           anchors.verticalCenter: parent.verticalCenter
                           spacing: Theme.gap(2)
                           Repeater {
                               model: [ { v: true, l: "On" }, { v: false, l: "Off" } ]
                               SelectTab {
                                   required property var modelData
                                   objectName: "barVcenter:" + modelData.l
                                   style: Theme.chips
                                   label: modelData.l
                                   active: (ed.doc.vcenter === true) === modelData.v
                                   hover: vcMa.containsMouse; pressed: vcMa.pressed
                                   fontSize: 11
                                   width: implicitWidth; height: Theme.ctl(22)
                                   MouseArea { id: vcMa; anchors.fill: parent; hoverEnabled: true
                                               onClicked: ed.setDocKey("vcenter", parent.modelData.v ? true : undefined) }
                               }
                           }
                       } }
            }
            // the knobs of what is picked: a strip, the rest behind More
            Column {
                id: knobs
                objectName: "knobs"
                width: parent.width
                visible: ed.picked.length > 0
                spacing: Theme.gap(6)
                readonly property var cell: ed.pickedCell
                readonly property bool isRow: Keys.isRow(ed.picked)
                readonly property int r: ed.pickedRow
                readonly property var row: r >= 0 ? ed.rows[r] : null
                readonly property bool edge: row !== null && row !== undefined && row.at === "bottom"
                readonly property string type: cell ? cell.type || "spacer" : ""
                readonly property bool plate: cell !== null && cell !== undefined && cell.backing !== undefined
                readonly property bool key: type === "prev" || type === "play" || type === "playdisc" || type === "next"
                readonly property var onOff: [ { v: true, l: "On" }, { v: false, l: "Off" } ]
                component Knob: Row {
                    property string name
                    default property alias content: slot.data
                    spacing: Theme.gap(8)
                    height: Theme.ctl(26)
                    InkText { anchors.verticalCenter: parent.verticalCenter; text: parent.name; ink: "textSoft"
                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    Item { id: slot; anchors.verticalCenter: parent.verticalCenter; width: childrenRect.width; height: parent.height }
                }
                component Choice: Row {
                    id: ch
                    property string key
                    property var options: []
                    property var current
                    property var map: (v) => v
                    property var write: (k, v) => ed.setKnob(k, v)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    Repeater {
                        model: parent.options
                        SelectTab {
                            required property var modelData
                            style: Theme.chips
                            label: modelData.l
                            active: parent.current === modelData.v
                            hover: cMa.containsMouse; pressed: cMa.pressed
                            fontSize: 11
                            width: implicitWidth; height: Theme.ctl(22)
                            MouseArea { id: cMa; anchors.fill: parent; hoverEnabled: true
                                        onClicked: ch.write(ch.key, ch.map(parent.modelData.v)) }
                        }
                    }
                }
                // a number: its slider's range always holds the value the document has
                component Num: Row {
                    id: num
                    property string key
                    property real lo: 0
                    property real hi: 100
                    property real step: 1
                    property real value: 0
                    property var write: (k, v) => ed.setKnob(k, v)
                    signal committed(real v)
                    onCommitted: (v) => write(key, Math.round(v / step) * step)
                    readonly property var rg: B.range(lo, hi, value)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(6)
                    MSlider {
                        anchors.verticalCenter: parent.verticalCenter
                        width: Theme.sp(120)
                        from: num.rg.from; to: num.rg.to; step: num.step
                        value: num.value
                        onCommitted: (v) => num.committed(v)
                    }
                    InkText { anchors.verticalCenter: parent.verticalCenter
                              width: Theme.sp(26)
                              text: String(Math.round(num.value * 10) / 10); ink: "textDim"
                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                }
                // a palette role, off a dropdown: the list is long and a theme
                // may have added to it, so it is not a row of chips
                component Role: SelectHead {
                    id: rh
                    property string key
                    property string current: ""
                    property string none: "None"
                    property var write: (k, v) => ed.setKnob(k, v)
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(140)
                    label: rh.current.length ? rh.current : rh.none
                    menu: roleMenu
                    onClicked: {
                        const p = rh.mapToItem(null, 0, rh.height + 2)
                        roleMenu.openAt(ed.Window.window, p.x, p.y,
                            [ { label: rh.none, act: () => rh.write(rh.key, undefined), rule: true } ]
                                .concat(ed.roleList().map(r => ({ label: r, act: () => rh.write(rh.key, r) }))), rh)
                    }
                }
                component RowKnobs: Flow {
                    width: knobs.width
                    spacing: Theme.gap(18)
                    Knob { visible: !knobs.edge; name: "Height"
                           Num { key: "height"; lo: 8; hi: 64
                                 value: knobs.row ? (knobs.row.height || 24) : 24; write: (k, v) => ed.setRowKnob(knobs.r, k, v) } }
                    Knob { visible: knobs.edge; name: "Position"
                           Num { key: "position"; lo: 0; hi: ed.docHeight(); value: (ed.bands, ed.positionOf(knobs.r)); write: (k, v) => ed.setRowKnob(knobs.r, k, v) } }
                    Knob { name: "Gap"
                           Num { key: "gap"; lo: 0; hi: 32; value: knobs.row ? (knobs.row.gap !== undefined ? knobs.row.gap : 8) : 8; write: (k, v) => ed.setRowKnob(knobs.r, k, v) } }
                    Knob { name: "Pad left"
                           Num { key: "padLeft"; lo: 0; hi: 160; write: (k, v) => ed.setRowKnob(knobs.r, k, v)
                                 value: knobs.row && knobs.row.padLeft !== undefined ? knobs.row.padLeft : (ed.rowRects[knobs.r] ? Math.round(ed.rowRects[knobs.r].x) : 0) } }
                    Knob { name: "Pad right"
                           Num { key: "padRight"; lo: 0; hi: 160; write: (k, v) => ed.setRowKnob(knobs.r, k, v)
                                 value: knobs.row && knobs.row.padRight !== undefined ? knobs.row.padRight
                                      : (ed.rowRects[knobs.r] ? Math.round(ed.width - ed.rowRects[knobs.r].x - ed.rowRects[knobs.r].width) : 0) } }
                    Knob { visible: !knobs.edge; name: "Pad top"
                           Num { key: "padTop"; lo: 0; hi: 32; value: knobs.row ? (knobs.row.padTop || 0) : 0
                                 write: (k, v) => ed.setRowKnob(knobs.r, k, v === 0 ? undefined : v) } }
                    Knob { visible: !knobs.edge; name: "Pad bottom"
                           Num { key: "padBottom"; lo: 0; hi: 32; value: knobs.row ? (knobs.row.padBottom || 0) : 0
                                 write: (k, v) => ed.setRowKnob(knobs.r, k, v === 0 ? undefined : v) } }
                    Knob { name: "Panel"
                           Role { key: "role"; current: knobs.row && knobs.row.role !== undefined ? String(knobs.row.role) : ""
                                  write: (k, v) => ed.setRowKnob(knobs.r, k, v) } }
                    Knob { visible: knobs.row !== null && knobs.row !== undefined && knobs.row.role !== undefined; name: "Panel radius"
                           Num { key: "radius"; lo: 0; hi: 24; value: knobs.row ? (knobs.row.radius || 0) : 0
                                 write: (k, v) => ed.setRowKnob(knobs.r, k, v === 0 ? undefined : v) } }
                    Knob { name: "Ink"
                           Role { key: "ink"; current: knobs.row && knobs.row.ink !== undefined ? String(knobs.row.ink) : ""
                                  write: (k, v) => ed.setRowKnob(knobs.r, k, v) } }
                }
                // what it is, its main knobs, More
                Flow {
                    width: parent.width
                    spacing: Theme.gap(18)
                    InkText {
                        height: Theme.ctl(26); verticalAlignment: Text.AlignVCenter
                        text: knobs.isRow ? "Row " + (knobs.r + 1) : (knobs.cell ? ed.labelOf(knobs.cell) : "")
                        ink: "text"
                        font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
                    }
                    Knob { visible: !knobs.isRow; name: "Width"
                           Choice { key: "flex"; current: knobs.cell ? (knobs.cell.flex || 0) : 0
                                    options: [ { v: 0, l: "Own" }, { v: 1, l: "Flex" }, { v: 2, l: "Flex ×2" } ]
                                    map: (v) => v === 0 ? undefined : v } }
                    Knob { visible: knobs.type === "thumb"; name: "Size"
                           Num { key: "w"; lo: 16; hi: 96; value: knobs.cell ? (knobs.cell.w || 48) : 48
                                 write: (k, v) => { ed.setKnob("w", v); ed.setKnob("h", Math.round(v * 28 / 48)) } } }
                    Knob { visible: knobs.type === "thumb"; name: "Height"
                           Num { key: "h"; lo: 12; hi: 96; value: knobs.cell ? (knobs.cell.h || 28) : 28 } }
                    Knob { visible: knobs.type === "thumb"; name: "Corners"
                           Num { key: "r"; lo: 0; hi: 48; value: knobs.cell ? (knobs.cell.r !== undefined ? knobs.cell.r : 2) : 2 } }
                    Knob { visible: knobs.type === "title"; name: "Text size"
                           Num { key: "size"; lo: 9; hi: 18; value: knobs.cell ? (knobs.cell.size || (knobs.cell.lines === 1 ? 12 : 13)) : 13 } }
                    Knob { visible: knobs.type === "title"; name: "Lines"
                           Choice { key: "lines"; current: knobs.cell ? (knobs.cell.lines || 2) : 2; options: [ { v: 1, l: "1" }, { v: 2, l: "2" } ] } }
                    Knob { visible: knobs.type === "title"; name: "Artist"
                           Choice { key: "artist"; current: knobs.cell ? (knobs.cell.artist || "below") : "below"
                                    options: [ { v: "below", l: "Below" }, { v: "inline", l: "Inline" }, { v: "none", l: "None" } ] } }
                    Knob { visible: knobs.type === "title" || knobs.type === "artist"; name: "Max width"
                           Num { key: "maxW"; lo: 0; hi: 800; step: 10; value: knobs.cell ? (knobs.cell.maxW || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.key; name: "Size"
                           Num { key: "size"; lo: 18; hi: 40; value: knobs.cell ? (knobs.cell.size || 28) : 28 } }
                    Knob { visible: knobs.key; name: "Glyph"
                           Num { key: "glyph"; lo: 8; hi: 32; value: knobs.cell ? (knobs.cell.glyph || Math.round(0.62 * (knobs.cell.size || 28))) : 17 } }
                    Knob { visible: knobs.key && knobs.type !== "playdisc"; name: "Disc"
                           Choice { key: "disc"; current: knobs.cell ? knobs.cell.disc === true : false; options: knobs.onOff
                                    map: (v) => v ? true : undefined } }
                    Knob { visible: knobs.key; name: "Face"
                           Role { key: "face"; current: knobs.cell ? (knobs.cell.face || "") : ""; none: "Accent" } }
                    Knob { visible: knobs.key && (knobs.cell.disc === true || knobs.type === "playdisc"); name: "Disc width"
                           Num { key: "w"; lo: 0; hi: 96; value: knobs.cell ? (knobs.cell.w || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.key && (knobs.cell.disc === true || knobs.type === "playdisc"); name: "Disc height"
                           Num { key: "h"; lo: 0; hi: 64; value: knobs.cell ? (knobs.cell.h || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.type === "scrub"; name: "Track"
                           Num { key: "track"; lo: 2; hi: 16; value: knobs.cell ? (knobs.cell.track || 6) : 6 } }
                    Knob { visible: knobs.type === "scrub"; name: "Height"
                           Num { key: "h"; lo: 4; hi: 40; value: knobs.cell ? (knobs.cell.h || 24) : 24 } }
                    Knob { visible: knobs.type === "scrub"; name: "Hover"
                           Num { key: "hover"; lo: 0; hi: 24; value: knobs.cell ? (knobs.cell.hover !== undefined ? knobs.cell.hover : (knobs.cell.track || 6) + 2) : 8 } }
                    Knob { visible: knobs.type === "scrub"; name: "Corners"
                           Num { key: "radius"; lo: 0; hi: 12; value: knobs.cell ? (knobs.cell.radius !== undefined ? knobs.cell.radius : Math.round((knobs.cell.track || 6) / 2)) : 3 } }
                    Knob { visible: knobs.type === "scrub"; name: "Bubble"
                           Choice { key: "bubble"; current: knobs.cell ? knobs.cell.bubble !== false : true; options: knobs.onOff
                                    map: (v) => v ? undefined : false } }
                    Knob { visible: knobs.type === "scrub"; name: "Own width"
                           Num { key: "w"; lo: 80; hi: 600; step: 10; value: knobs.cell ? (knobs.cell.w || 200) : 200 } }
                    Knob { visible: knobs.type === "time"; name: "After the elapsed"
                           Choice { key: "second"; current: knobs.cell ? (knobs.cell.second || "total") : "total"
                                    options: [ { v: "total", l: "Total" }, { v: "countdown", l: "Countdown" } ]
                                    map: (v) => v === "total" ? undefined : v } }
                    Knob { visible: knobs.type === "button"; name: "Size"
                           Num { key: "size"; lo: 16; hi: 32; value: knobs.cell ? (knobs.cell.size || 22) : 22 } }
                    Knob { visible: knobs.type === "elapsed" || knobs.type === "total" || knobs.type === "countdown" || knobs.type === "time" || knobs.type === "artist"; name: "Text size"
                           Num { key: "size"; lo: 9; hi: 16; value: knobs.cell ? (knobs.cell.size || 11) : 11 } }
                    Knob { visible: knobs.type === "spacer"; name: "Spacer"
                           Num { key: "w"; lo: 0; hi: 240; step: 2; value: knobs.cell ? (knobs.cell.w || 16) : 16 } }
                    Knob { visible: knobs.type === "volume"; name: "Length"
                           Num { key: "w"; lo: 40; hi: 240; step: 2; value: knobs.cell ? (knobs.cell.w || 90) : 90 } }
                    PushButton { visible: knobs.isRow && knobs.row && (knobs.row.cells || []).length === 0
                                 label: "Remove row"; onClicked: ed.removeRow(knobs.r) }
                    SelectTab {
                        visible: !knobs.isRow
                        style: Theme.chips
                        label: "More"
                        active: ed.more
                        hover: moreMa.containsMouse; pressed: moreMa.pressed
                        fontSize: 11
                        width: implicitWidth; height: Theme.ctl(22)
                        MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; onClicked: ed.more = !ed.more }
                    }
                }
                // an empty row picked: its own knobs, no fold
                RowKnobs { visible: knobs.isRow }
                // More: spacing, plate, the row the cell sits in
                Flow {
                    width: parent.width
                    visible: !knobs.isRow && ed.more
                    spacing: Theme.gap(18)
                    Knob { name: "Centre"
                           Choice { key: "centre"; current: knobs.cell ? knobs.cell.centre === true : false; options: knobs.onOff
                                    map: (v) => v ? true : undefined } }
                    Knob { name: "Gap before"
                           Num { key: "gap"; lo: 0; hi: 40; value: knobs.cell ? (knobs.cell.gap !== undefined ? knobs.cell.gap : 8) : 8 } }
                    Knob { name: "Gap after"
                           Num { key: "gapAfter"; lo: 0; hi: 40; value: knobs.cell ? (knobs.cell.gapAfter || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { name: "Hide under"
                           Num { key: "minWidth"; lo: 0; hi: 1200; value: knobs.cell ? (knobs.cell.minWidth || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { name: "Vertical offset"
                           Num { key: "dy"; lo: -12; hi: 12; value: knobs.cell ? (knobs.cell.dy || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.type === "title"; name: "Skeleton"
                           Choice { key: "skeleton"; current: knobs.cell ? knobs.cell.skeleton !== false : true; options: knobs.onOff
                                    map: (v) => v ? undefined : false } }
                    Knob { name: "Plate"
                           Role { key: "backing"; current: knobs.cell ? (knobs.cell.backing || "") : "" } }
                    Knob { visible: knobs.plate; name: "Plate shape"
                           Choice { key: "backingShape"; current: knobs.cell ? (knobs.cell.backingShape || "circles") : "circles"
                                    options: [ { v: "circles", l: "Circles" }, { v: "rect", l: "Box" },
                                               { v: "round", l: "Rounded" }, { v: "stadium", l: "Pill" } ]
                                    map: (v) => v === "circles" ? undefined : v } }
                    Knob { visible: knobs.plate; name: "Plate pad"
                           Num { key: "backingPad"; lo: 0; hi: 24; value: knobs.cell ? (knobs.cell.backingPad || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.plate; name: "Plate drop"
                           Num { key: "backingDrop"; lo: -16; hi: 32; value: knobs.cell ? (knobs.cell.backingDrop || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.plate; name: "Plate neck"
                           Num { key: "backingNeck"; lo: 0; hi: 240; value: knobs.cell ? (knobs.cell.backingNeck || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.plate; name: "Plate tail"
                           Num { key: "backingTail"; lo: 0; hi: 96; value: knobs.cell ? (knobs.cell.backingTail || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                }
                InkText {
                    visible: !knobs.isRow && ed.more
                    text: "Row " + (knobs.r + 1)
                    ink: "text"
                    font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
                }
                RowKnobs { visible: !knobs.isRow && ed.more }
            }
        }
    }
}
