import QtQuick
import ".."
import "barkeys.js" as K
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
    // every row, panels' rows after the row holding them (bararrange.js flatRows)
    readonly property var flat: B.flatRows(rows)
    function placeKey(p, r, c) { return JSON.stringify({ p: p, r: r, c: c }) }

    // The elements: each its own entry, a plugin's buttons among melo's
    readonly property var buttonLabels: K.BUTTON_LABELS
    readonly property var elements: {
        const dep = typeof BarButtons !== "undefined" && BarButtons ? BarButtons.generation : 0
        const l = [ { type: "thumb", label: "Thumb" }, { type: "title", artist: "none", label: "Title" },
                    { type: "title", label: "Title + artist" }, { type: "artist", label: "Artist" },
                    { type: "prev", label: "Previous" }, { type: "play", label: "Play" }, { type: "playdisc", label: "Play disc" },
                    { type: "next", label: "Next" }, { type: "scrub", label: "Scrub" },
                    { type: "elapsed", label: "Elapsed" }, { type: "total", label: "Total" }, { type: "countdown", label: "Countdown" },
                    { type: "time", label: "Time" } ]
        for (const id of K.buttonsFor(Theme.buttonIds, true)) l.push({ type: "button", id: id, label: buttonLabels[id] })
        if (typeof BarButtons !== "undefined" && BarButtons)
            for (const b of BarButtons.all()) if (b.bar === "player")
                l.push({ type: "button", id: "plugin:" + b.pluginId + "." + b.id, label: b.label })
        l.push({ type: "volume", label: "Volume" }); l.push({ type: "panel", label: "Panel" }); l.push({ type: "spacer", label: "Spacer" })
        return l
    }
    function keyOf(c) { return K.elementKey(c) }
    // Where an element sits in the rows, the first of it, or null. Only for
    // the click that picks it: nothing stops a second copy being dragged on.
    function find(e) {
        const key = K.elementKey(e.type === "button" ? { type: "button", id: e.id } : e)
        for (const f of flat) for (let c = 0; c < (f.row.cells || []).length; ++c)
            if (K.elementKey(f.row.cells[c]) === key) return { p: f.p, r: f.r, c: c }
        return null
    }
    function placed(e) { return find(e) !== null }
    function labelOf(c) {
        if (c.type === "button") { for (const e of elements) if (e.type === "button" && e.id === c.id) return e.label; return c.id }
        for (const e of elements) if (K.elementKey(e) === K.elementKey(c)) return e.label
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
    property var rects: ({})             // by placeKey
    property var rowRects: []            // indexed as flat
    property var bands: []               // indexed as flat: its target band (bararrange.js rowBand) or null
    property var caretRect: null         // the preview cell's room, while a drag is in flight
    function cellRectsOf(e) {
        const out = []
        for (let c = 0; c < (e.row.cells || []).length; ++c) {
            const x = bar ? bar.cellRectAt({ p: e.p, r: e.r, c: c }, bar) : null
            out.push(x && x.width > 0 ? x : null)
        }
        return out
    }
    // the flat index of the row at { p, r }, or -1
    function flatIndex(p, r) {
        const k = JSON.stringify(p)
        for (let i = 0; i < flat.length; ++i) if (flat[i].r === r && JSON.stringify(flat[i].p) === k) return i
        return -1
    }
    function refresh() {
        if (!bar) return
        const m = {}, rr = [], bs = []
        for (const e of flat) {
            const rect = bar.rowRectAt(e.p, e.r, bar)
            rr.push(rect)
            const cs = cellRectsOf(e)
            for (let c = 0; c < cs.length; ++c) if (cs[c]) m[placeKey(e.p, e.r, c)] = cs[c]
            bs.push(B.rowBand(e.row, rect, cs, barScale()))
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
        for (const e of flat)
            for (let c = 0; c < (e.row.cells || []).length; ++c) {
                const live = bar ? bar.cellRectAt({ p: e.p, r: e.r, c: c }, bar) : null
                const key = placeKey(e.p, e.r, c), snap = rects[key]
                if (!live || !snap || live.width <= 0) continue
                ++n
                const d = Math.max(Math.abs(live.x - snap.x), Math.abs(live.width - snap.width))
                if (d > 0.5) out.push(key + " off by " + d.toFixed(1))
                if (d > worst) { worst = d; worstKey = key }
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
                     if (K.isCell(picked) && !K.placeOfPick(rows, picked)) picked = ""
                     if (K.isRow(picked) && !K.rowOfPick(rows, picked)) picked = ""
                     if (dragCell === null) rebuildHandles() }
    onWidthChanged: settle.restart()
    onVisibleChanged: if (visible) { settle.restart(); tabKeys.forceActiveFocus() }
    Component.onCompleted: { settle.restart(); rebuildHandles() }
    // a pick belongs to one bar: another theme, slot or layout drops it
    onSlotChanged: { picked = ""; more = false; closeLook() }
    onIdChanged: { picked = ""; closeLook() }
    readonly property string themeId: ThemeBackend.activeId
    onThemeIdChanged: { picked = ""; more = false; closeLook() }
    Connections { target: Theme; function onArrangingChanged() { if (!Theme.arranging) { ed.picked = ""; ed.more = false; ed.closeLook(); ed.notice = "" } } }

    // What is picked, by identity (barkeys.js picks): a cell by its key at each
    // level, so the selection follows the cell through reorders and edits to
    // the row's makeup. Rows keep their index: they have no identity of their own.
    property string picked: ""
    property bool more: false
    // Tab / Shift+Tab: out from the innermost thing under the pointer, wrapping;
    // off the bar, every row and cell in document order
    function tabStep(dir) {
        refresh()
        const els = B.docOrder(rows).map(e => Object.assign({ pick: K.pickOf(rows, e), rect: shownRect(e) }, e))
                                    .filter(x => x.pick.length && x.rect)
        const pt = hover.hovered ? hover.point.position : null
        const under = pt ? B.stackAt(els, pt.x, pt.y).map(i => els[i]) : []
        const l = (under.length ? under : els).map(x => x.pick)
        tabbing = true
        picked = K.nextPick(l, picked, dir)
        tabPicks = l
        tabbing = false
    }
    // the list Tab last cycled, for the "N of M" by the pick; any other pick drops it
    property var tabPicks: []
    property bool tabbing: false
    readonly property string tabCount: K.stackCount(tabPicks, picked)
    // a press on the bar: the keys come here, and the next pick is a single one
    function takeKeys() { tabKeys.forceActiveFocus(); tabPicks = [] }
    // where a pick is outlined: a row's rect, a cell's handle; null when it has none
    function shownRect(e) {
        const k = flatIndex(e.p, e.r)
        if (e.c === undefined) return rowRects[k] || null
        const rc = rects[placeKey(e.p, e.r, e.c)], cell = B.cellAt(rows, e)
        if (!rc || !cell) return null
        if ((cell.type || "spacer") !== "spacer") return rc
        const band = bands[k]
        return cell.flex || !band ? null : { x: rc.x, y: band.y, width: Math.max(8, rc.width), height: band.height }
    }
    HoverHandler { id: hover }
    // holds the keyboard while the bar is clicked: a knob's field keeps its own Tab
    Item {
        id: tabKeys
        objectName: "barTabKeys"
        Keys.onTabPressed: (e) => ed.tabStep(e.modifiers & Qt.ShiftModifier ? -1 : 1)
        Keys.onBacktabPressed: ed.tabStep(-1)
    }
    // the picker previews on the cell it opened on
    onPickedChanged: { closeLook(); if (!tabbing) tabPicks = [] }
    readonly property var pickedPlace: { const dep = rows; return K.isCell(picked) ? K.placeOfPick(rows, picked) : null }
    readonly property var pickedCell: pickedPlace ? B.cellAt(rows, pickedPlace) : null
    // the picked row, or the picked cell's: { p, r }
    readonly property var pickedRowAt: { const dep = rows; return picked.length ? K.rowOfPick(rows, picked) : null }
    readonly property var pickedRowDoc: { const rs = pickedRowAt ? B.rowsAt(rows, pickedRowAt.p) : null; return rs ? rs[pickedRowAt.r] || null : null }

    // The drag, live. While one is in flight the bar draws a preview: the
    // cell taken from where it was and its room held open where the pointer
    // would drop it, the others gliding aside, and one caret in that room.
    // Over the panel a cell from the bar comes off; nowhere else removes.
    property var previewDoc: null
    property var dragCell: null          // the cell in flight
    property var dragFrom: null          // the place { p, r, c } it came from, or null from the shelf
    property var dragAt: null            // { k, p, r, i } it is previewed at (k its dragFlat index), or null
    property bool overPanel: false       // the pointer is over the panel
    readonly property bool removing: dragCell !== null && dragFrom !== null && overPanel
    // bands and gaps are taken once as the drag begins: the preview sets cells gliding under a still pointer
    property var dragBands: []
    property var dragGaps: []
    property var dragFlat: []            // bararrange.js dragRows, as the drag began
    function beginDrag(from, entry) {
        refresh()
        dragFrom = from
        dragCell = from ? B.lift(B.cellAt(rows, from)) : defaultCell(entry)
        // a panel without rows is a target as its own rect
        const fl = B.dragRows(rows)
        const rr = fl.map(e => e.open ? bar.cellRectAt(e.open, bar) : bar.rowRectAt(e.p, e.r, bar))
        const t = B.dragTargets(fl, rr, fl.map(e => e.open ? [] : cellRectsOf(e)), from, barScale())
        dragFlat = fl; dragBands = t.bands; dragGaps = t.gaps
        // from the bar it starts where it was; from the shelf, over the panel
        const k = from ? fl.findIndex(e => !e.open && e.r === from.r && JSON.stringify(e.p) === JSON.stringify(from.p)) : -1
        dragAt = from ? { k: k, p: from.p, r: from.r, i: from.c } : null
        overPanel = from === null
        previewWith(dragAt)
    }
    // the preview document with the cell at (r, i), or nowhere
    function previewWith(at) {
        const d = JSON.parse(JSON.stringify(doc))
        const v = narrow && d.variants && d.variants[0] ? d.variants[0] : d
        B.moveCell(v.rows, dragFrom, at, dragCell, true)
        if (at) B.flexUp(v.rows, at.p, dragCell)
        previewDoc = d
    }
    function panelHas(x, y) { return B.contains(panel.mapToItem(ed, 0, 0, panel.width, panel.height), x, y) }
    function moveDrag(bx, by) {
        if (!dragCell || !previewDoc) return
        const over = panelHas(bx, by)
        let at = dragAt
        if (over) at = null
        else {
            const k = B.targetRow(dragBands, bx, by)
            if (k >= 0) { const g = B.nearestGap(dragGaps[k], bx), e = dragFlat[k]; if (g) at = { k: k, p: e.p, r: e.r, i: g.i } }
        }
        const same = (at === null && dragAt === null) || (at && dragAt && at.k === dragAt.k && at.i === dragAt.i)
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
            const strip = (rows) => { for (const r of rows || []) for (const c of r.cells || []) { delete c._drag; strip(c.rows) } }
            strip(d.rows); for (const v of d.variants || []) strip(v.rows)
            // committed before the preview goes: with the preview gone first the
            // bar reads the old document for a moment and builds the cell twice
            commit(d)
        }
        cancelDrag()
        picked = ""
    }
    function cancelDrag() { dragCell = null; dragFrom = null; dragAt = null; previewDoc = null; dragBands = []; dragGaps = []; dragFlat = []; overPanel = false; caretRect = null }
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
        case "panel": return { type: "panel", rows: [ { height: 24, gap: 8, cells: [] } ] }
        }
        return { type: e.type }
    }
    // The palette keys a look or a face may name: the ones melo knows plus any
    // the theme invented, because a fixed list cannot reach a theme's own.
    function themeKeys() { return Object.keys(Theme.p || {}).filter(k => k.charAt(0) !== "~" && Theme.inkRoles.indexOf(k) < 0 && Theme.surfaceRoles.indexOf(k) < 0) }
    function uniq(l) { return l.filter((k, i) => l.indexOf(k) === i) }
    function roleList() { return uniq(Theme.surfaceRoles.concat(themeKeys())) }
    function inkList() { return uniq(Theme.inkRoles.concat(themeKeys())) }
    // a look's value as the knob shows it: its key, Own (inline) or None
    function lookLabel(v) {
        if (v === undefined || v === null || v === "") return "None"
        return typeof v === "string" && v.charAt(0) !== "#" ? v : "Own"
    }
    // the picked cell, edited where it is; a spacer's identity is its width, so
    // a knob that widens one renames it, and the pick is renamed with it
    function editPicked(fn) {
        const pl = pickedPlace
        if (!pl) return
        withRows(rs => {
            const ts = B.rowsAt(rs, pl.p), row = ts ? ts[pl.r] : null, cell = row ? (row.cells || [])[pl.c] : null
            if (!cell) return
            fn(cell, row, pl)
            picked = K.cellPickAt(rs, pl)
        })
    }
    // one edit: Below and Inline set the line count, None hides the artist
    function setTitleArtist(v) {
        editPicked(cell => {
            if (v === "none") cell.artist = "none"
            else { delete cell.artist; cell.lines = v === "inline" ? 1 : 2 }
        })
    }
    function setKnob(key, value) { setKnobs({ [key]: value }) }
    // several keys, one undo step; undefined removes a key
    function setKnobs(kv) {
        editPicked((cell, row, pl) => {
            for (const key of Object.keys(kv)) {
                const value = kv[key]
                if (value === undefined) delete cell[key]; else cell[key] = value
                if (key === "centre" && value === true) row.cells.forEach((o, i) => { if (i !== pl.c) delete o.centre })
            }
        })
    }
    // a row's own key at { p, r }; height keeps the bar's sum for a top-level
    // stacked row, position places an edge row
    function setRowKnob(rp, key, value) {
        if (!rp) return
        withDoc((d, v) => {
            const rs = B.rowsAt(v.rows, rp.p), row = rs ? rs[rp.r] : null
            if (!row) return
            if (key === "height" && rp.p.length === 0) B.withRowHeight(d, v, rp.r, value)
            else if (key === "position") { if (rp.p.length === 0) B.placeEdgeRow(row, v.height || d.height || 77, value) }
            else if (value === undefined) delete row[key]
            else row[key] = value
        })
    }
    // an edge row's cells' middle, px below the bar's top in the document's units
    function positionOf(rp) { return rp ? B.edgePosition(bands[flatIndex(rp.p, rp.r)], height, docHeight(), barScale()) : 0 }
    function removeCell(place) { withRows(rs => { const c = B.cellAt(rs, place); if (c) B.moveCell(rs, place, null, c) }); picked = "" }
    // pick by place, for a caller that has places and not identities — the
    // test hooks, and anything that has just built a row
    function pickCell(place) { picked = place ? K.cellPickAt(rows, place) : "" }
    function setRowHeight(r, h) { setRowKnob({ p: [], r: r }, "height", h) }
    // the bar's own height, the variant's under a narrow window; edge rows keep their place from the bottom
    // a bar-wide key: `top` the variant's in force, the rest the document's
    function setDocKey(key, value) {
        withDoc((d, v) => { const o = key === "top" ? v : d; if (value === undefined) delete o[key]; else o[key] = value })
    }
    function setBarHeight(h) {
        const at = rows.map((row, r) => row.at === "bottom" ? positionOf({ p: [], r: r }) : undefined)
        withDoc((d, v) => B.withBarHeight(d, v, h, at))
    }
    function addRow() {
        withDoc((d, v) => { v.rows.push({ height: 24, gap: 8, cells: [] }); v.height = (v.height || d.height || 77) + 24 + (d.rowGap || 4) })
    }
    // a row at { p, r }: a top-level stacked one gives the bar its height back
    function removeRow(rp) {
        withDoc((d, v) => {
            const rs = B.rowsAt(v.rows, rp.p), row = rs ? rs[rp.r] : null
            if (!row) return
            if (rp.p.length === 0 && row.at !== "bottom") v.height = Math.max(24, (v.height || d.height || 77) - (row.height || 24) - (d.rowGap || 4))
            rs.splice(rp.r, 1)
        })
        picked = ""
    }
    // the picked panel's rows: one more at the bottom
    function addPanelRow() { editPicked(cell => { cell.rows = (cell.rows || []).concat([{ height: 24, gap: 8, cells: [] }]) }) }

    // ---- looks and inks, in the colour picker: built on first use, previewed
    // through previewDoc (no undo step), written on OK, untouched on Cancel
    property var lookPicker: null
    Component { id: lookPickerC; ColorPicker { objectName: "barPicker" } }
    // what the picker loads: the set value, else the palette key drawn in its place
    function lookEntry(v, drawn) {
        const unset = v === undefined || v === null || v === ""
        if (unset) v = drawn || ""
        if (v === "") return "#808080"
        if (typeof v !== "string" || v.charAt(0) === "#") return v
        const e = Theme.entryOf(v)
        if (e !== undefined) return unstamped(e)
        // an ink drawn from the theme's fallbacks has no entry: its colour
        return unset && Theme[v] !== undefined ? Theme[v].toString() : "#808080"
    }
    function drawnKey(key) {
        const c = pickedCell || {}
        return B.drawnKey(key, c, Theme.lookRole(c.face) || "accent", k => Theme.resolves(k))
    }
    function openLook(key, at, inks) {
        if (!pickedCell) return
        if (!lookPicker) {
            lookPicker = lookPickerC.createObject(ed, { transientParent: ed.Window.window })
            lookPicker.visibleChanged.connect(() => { if (!lookPicker.visible) Qt.callLater(ed.dropLookPreview) })
        }
        // another knob while open: the window stays up; the last knob's preview is dropped, not restored, so nothing flashes
        if (lookPicker.visible) { lookPicker.previewCb = null; previewDoc = null }
        // unset opens on the colour drawn, as its own: the first edit is inline, not a palette link
        const v = pickedCell[key]
        lookPicker.open(lookEntry(v, drawnKey(key)), {
            adaptive: true, tints: true, at: at,
            keys: inks ? inkList() : roleList(),
            key: typeof v === "string" && v.charAt(0) !== "#" ? v : "",
            commit: x => setKnob(key, unstamped(x)),
            commitKey: k => setKnob(key, k),
            preview: x => previewKnob(key, unstamped(x))
        })
    }
    // an inline look follows no theme swatch: its `from` stamp goes
    function unstamped(x) {
        if (x === null || typeof x !== "object" || x.from === undefined) return x
        const o = Object.assign({}, x); delete o.from; return o
    }
    function previewKnob(key, v) {
        if (!lookPicker || !lookPicker.visible || !pickedPlace) return
        ThemeBackend.registerInline(v)
        const d = JSON.parse(JSON.stringify(doc))
        const vr = narrow && d.variants && d.variants[0] ? d.variants[0] : d
        const c = B.cellAt(vr.rows, pickedPlace)
        if (!c) return
        c[key] = JSON.parse(JSON.stringify(v))
        previewDoc = d
    }
    // on close, after OK's commit has landed: the preview and its palette keys go
    function dropLookPreview() {
        if (lookPicker && lookPicker.visible) return
        if (dragCell === null) previewDoc = null
        ThemeBackend.dropInlinePreviews()
    }
    function closeLook() { if (lookPicker && lookPicker.visible) lookPicker.reject() }

    DropMenu { id: layoutMenu }
    property string notice: ""           // what went wrong with the last export or import
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "layout-export" && paths.length)
                ed.notice = ThemeBackend.exportLayoutDoc(ed.doc, paths[0]) ? "" : "Could not write " + paths[0] + "."
            else if (tag === "layout-import" && paths.length) {
                const lid = ThemeBackend.importPreset(paths[0], "layout")
                ed.notice = lid ? "" : (ThemeBackend.lastError || "Not a melo layout. Pick a .json or .melolayout exported by melo.")
                if (lid) ed.pickLayout(lid)
            }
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
        // the row's live band where it is still found, else the one taken as the drag began
        readonly property var band: {
            if (!ed.dragAt) return null
            const k = ed.flatIndex(ed.dragAt.p, ed.dragAt.r)
            return (k >= 0 ? ed.bands[k] : null) || ed.dragBands[ed.dragAt.k]
        }
        readonly property var gap: {
            if (!ed.dragAt) return null
            const gs = ed.dragGaps[ed.dragAt.k] || []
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
        onPressed: (m) => { dragging = false; px = m.x; py = m.y; ed.takeKeys()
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
        onPressed: ed.takeKeys()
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
        model: ed.flat.length
        Item {
            required property int index
            readonly property var e: ed.flat[index]
            readonly property var rr: ed.rowRects[index]
            // a top-level row's seam; an edge row is the bar's whole height, there is no seam to pull
            readonly property bool draggable: rr !== undefined && rr !== null && e !== undefined
                                              && e.p.length === 0 && e.row.at !== "bottom"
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
                    ed.rowDragH = parent.e ? (parent.e.row.height || 24) : 24
                }
                onPositionChanged: (m) => {
                    if (!pressed) return
                    const dy = mapToItem(null, m.x, m.y).y - originY
                    const rg = B.range(16, 64, ed.rowDragH)
                    ed.previewRowHeight(parent.e.r, Math.max(rg.from, Math.min(rg.to, Math.round(ed.rowDragH + dy))))
                }
                onReleased: {
                    if (ed.previewDoc) { const d = ed.previewDoc; ed.previewDoc = null; ed.commit(d) }
                }
                onCanceled: ed.previewDoc = null
            }
        }
    }
    // ---- an empty stacked row, a panel's too: room to drop into, outlined, and picked to remove;
    // any row, outlined while picked
    Repeater {
        model: ed.flat.length
        Item {
            required property int index
            readonly property var rr: ed.rowRects[index]
            readonly property var e: ed.flat[index]
            readonly property var row: e ? e.row : undefined
            readonly property string pick: e ? K.rowPickAt(ed.rows, e.p, e.r) : ""
            readonly property bool open: rr !== undefined && rr !== null && row !== undefined
                                         && (row.cells || []).length === 0 && row.at !== "bottom"
            readonly property bool chosen: ed.picked.length > 0 && ed.picked === pick
            visible: open || (chosen && rr !== undefined && rr !== null && ed.dragCell === null)
            x: rr ? rr.x : 0; y: rr ? rr.y : 0
            width: rr ? rr.width : 0; height: rr ? rr.height : 0
            z: 19
            Rectangle {
                anchors.fill: parent
                color: "transparent"
                radius: Theme.radiusSm
                border.width: ed.picked === parent.pick ? 2 : 1
                border.color: ed.picked === parent.pick ? Theme.accent : Theme.textDim
                opacity: ed.picked === parent.pick || emptyMa.containsMouse ? 1 : 0.4
            }
            MouseArea {
                id: emptyMa
                anchors.fill: parent
                hoverEnabled: true
                enabled: parent.open && ed.dragCell === null
                onPressed: ed.takeKeys()
                onClicked: ed.picked = ed.picked === parent.pick ? "" : parent.pick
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
        flat.forEach((e, k) => { for (let c = 0; c < (e.row.cells || []).length; ++c) l.push({ k: k, p: e.p, r: e.r, c: c }) })
        // only when the shape changed: a row being resized writes a document a
        // frame with the same cells, which would churn every handle
        if (l.length === handleModel.length
            && l.every((e, i) => ed.placeKey(e.p, e.r, e.c) === ed.placeKey(handleModel[i].p, handleModel[i].r, handleModel[i].c))) return
        handleModel = l
    }
    onDragCellChanged: if (dragCell === null) rebuildHandles()
    Repeater {
        model: ed.handleModel
        Item {
            required property var modelData
            // WHERE it is, for the rectangle; WHAT it is, for the selection.
            readonly property var place: ({ p: modelData.p, r: modelData.r, c: modelData.c })
            readonly property string key: ed.placeKey(modelData.p, modelData.r, modelData.c)
            readonly property string pick: { const dep = ed.rows; return K.cellPickAt(ed.rows, place) }
            readonly property var cell: { const c = B.cellAt(ed.rows, place); return c === null ? undefined : c }
            readonly property var rc: ed.rects[key]
            // a spacer's handle is its width down its row's band; a flex spacer has none
            readonly property bool spacer: cell !== undefined && (cell.type || "spacer") === "spacer"
            readonly property var band: spacer ? ed.bands[modelData.k] : null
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
            Handle { id: hMa; anchors.fill: parent; from: parent.place; pick: parent.pick; enabled: parent.has || ed.dragCell !== null }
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
                                          { label: "Export…", act: () => { const sfx = ThemeBackend.layoutSuffix(ed.doc)
                                              Portal.saveFile("layout-export", "Export layout", (ed.doc.name || "layout") + sfx, "Layout", ["*" + sfx]) } },
                                          { label: "Import…", act: () => Portal.openFile("layout-import", "Import layout", "Layout", ["*.json", "*.melolayout"], false) } ]), lpMa)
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
            InkText {
                objectName: "arrangeNotice"
                visible: ed.notice.length > 0
                width: parent.width
                text: ed.notice
                color: Theme.danger
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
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
                                     const f = ed.find(chip.modelData); return f ? K.cellPickAt(ed.rows, f) : ""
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
                readonly property bool isRow: K.isRow(ed.picked)
                readonly property var rp: ed.pickedRowAt
                readonly property string type: cell ? cell.type || "spacer" : ""
                readonly property bool key: type === "prev" || type === "play" || type === "playdisc" || type === "next"
                readonly property bool isPanel: type === "panel"
                readonly property string shape: isPanel ? (cell.shape || "rect") : ""
                // the picked panel's own rows sit at this path
                readonly property var inner: isPanel && ed.pickedPlace ? ed.pickedPlace.p.concat([[ed.pickedPlace.r, ed.pickedPlace.c]]) : []
                function px(k, d) { return cell && cell[k] !== undefined ? Number(cell[k]) : d }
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
                // a look or an ink: its key, Own or the none label; the head opens the picker
                component Look: Row {
                    id: lk
                    property string key
                    property bool inks: false
                    property string none: "None"
                    readonly property var current: knobs.cell ? knobs.cell[key] : undefined
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    SelectHead {
                        id: lkHead
                        objectName: lk.key + "Knob"
                        anchors.verticalCenter: parent.verticalCenter
                        width: Theme.sp(120)
                        label: { const l = ed.lookLabel(lk.current); return l === "None" ? lk.none : l }
                        onClicked: ed.openLook(lk.key, lkHead, lk.inks)
                    }
                    SelectTab {
                        style: Theme.chips
                        label: lk.none
                        active: ed.lookLabel(lk.current) === "None"
                        hover: noMa.containsMouse; pressed: noMa.pressed
                        fontSize: 11
                        width: implicitWidth; height: Theme.ctl(22)
                        MouseArea { id: noMa; anchors.fill: parent; hoverEnabled: true; onClicked: ed.setKnob(lk.key, undefined) }
                    }
                }
                // a row's knobs at rp ({ p, r }): the picked row's, or one inside the picked panel
                component RowKnobs: Flow {
                    id: rk
                    property var rp: knobs.rp
                    property bool removable: false
                    readonly property var row: { const rs = rp ? B.rowsAt(ed.rows, rp.p) : null; return rs ? rs[rp.r] || null : null }
                    readonly property bool atTop: rp !== null && rp !== undefined && rp.p.length === 0
                    readonly property bool edge: row !== null && row.at === "bottom"
                    readonly property var rect: { const k = rp ? ed.flatIndex(rp.p, rp.r) : -1; return atTop && k >= 0 ? ed.rowRects[k] : null }
                    function write(k, v) { ed.setRowKnob(rk.rp, k, v) }
                    width: knobs.width
                    spacing: Theme.gap(18)
                    Knob { visible: !rk.edge; name: "Height"
                           Num { key: "height"; lo: 8; hi: 64
                                 value: rk.row ? (rk.row.height || 24) : 24; write: (k, v) => rk.write(k, v) } }
                    // a panel's edge row is placed by its pads, a bar's by its position
                    Knob { visible: rk.edge && rk.atTop; name: "Position"
                           Num { key: "position"; lo: 0; hi: ed.docHeight(); value: (ed.bands, ed.positionOf(rk.rp)); write: (k, v) => rk.write(k, v) } }
                    Knob { name: "Gap"
                           Num { key: "gap"; lo: 0; hi: 32; value: rk.row ? (rk.row.gap !== undefined ? rk.row.gap : 8) : 8; write: (k, v) => rk.write(k, v) } }
                    Knob { name: "Pad left"
                           Num { key: "padLeft"; lo: 0; hi: 160; write: (k, v) => rk.write(k, v)
                                 value: rk.row && rk.row.padLeft !== undefined ? rk.row.padLeft : (rk.rect ? Math.round(rk.rect.x) : 0) } }
                    Knob { name: "Pad right"
                           Num { key: "padRight"; lo: 0; hi: 160; write: (k, v) => rk.write(k, v)
                                 value: rk.row && rk.row.padRight !== undefined ? rk.row.padRight
                                      : (rk.rect ? Math.round(ed.width - rk.rect.x - rk.rect.width) : 0) } }
                    Knob { visible: !rk.edge || !rk.atTop; name: "Pad top"
                           Num { key: "padTop"; lo: 0; hi: 32; value: rk.row ? (rk.row.padTop || 0) : 0
                                 write: (k, v) => rk.write(k, v === 0 ? undefined : v) } }
                    Knob { visible: !rk.edge || !rk.atTop; name: "Pad bottom"
                           Num { key: "padBottom"; lo: 0; hi: 32; value: rk.row ? (rk.row.padBottom || 0) : 0
                                 write: (k, v) => rk.write(k, v === 0 ? undefined : v) } }
                    PushButton { visible: rk.removable && rk.row !== null && (rk.row.cells || []).length === 0
                                 label: "Remove row"; onClicked: ed.removeRow(rk.rp) }
                }
                // what it is, its main knobs, More
                Flow {
                    width: parent.width
                    spacing: Theme.gap(18)
                    InkText {
                        objectName: "pickLabel"
                        height: Theme.ctl(26); verticalAlignment: Text.AlignVCenter
                        text: (knobs.isRow && knobs.rp ? "Row " + (knobs.rp.r + 1) : (knobs.cell ? ed.labelOf(knobs.cell) : ""))
                              + (ed.tabCount ? "  " + ed.tabCount : "")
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
                    // the artist's place is the title's line count: below is 2, inline is 1
                    Knob { visible: knobs.type === "title"; name: "Artist"
                           Choice { key: "artist"
                                    current: !knobs.cell ? "below" : knobs.cell.artist === "none" ? "none"
                                           : knobs.cell.lines === 1 ? "inline" : "below"
                                    options: [ { v: "below", l: "Below" }, { v: "inline", l: "Inline" }, { v: "none", l: "None" } ]
                                    write: (k, v) => ed.setTitleArtist(v) } }
                    Knob { visible: knobs.type === "title" || knobs.type === "artist"; name: "Max width"
                           Num { key: "maxW"; lo: 0; hi: 800; step: 10; value: knobs.cell ? (knobs.cell.maxW || 0) : 0
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.key; name: "Size"
                           Num { key: "size"; lo: 18; hi: 40; value: knobs.cell ? (knobs.cell.size || 28) : 28 } }
                    Knob { visible: knobs.isPanel; name: "Look"; Look { key: "look" } }
                    Knob { visible: knobs.isPanel; name: "Shape"
                           Choice { key: "shape"; current: knobs.shape
                                    options: [ { v: "rect", l: "Box" }, { v: "round", l: "Rounded" },
                                               { v: "stadium", l: "Pill" }, { v: "circles", l: "Circles" } ]
                                    map: (v) => v === "rect" ? undefined : v } }
                    Knob { visible: knobs.shape === "round"; name: "Corners"
                           Num { key: "corners"; lo: 0; hi: 24; value: knobs.px("corners", Theme.radiusMd) } }
                    Knob { visible: knobs.isPanel; name: "Inset"
                           Num { key: "inset"; lo: -24; hi: 24; value: knobs.px("inset", 0)
                                 write: (k, v) => ed.setKnobs({ inset: v === 0 ? undefined : v, insetTop: undefined, insetRight: undefined,
                                                                insetBottom: undefined, insetLeft: undefined }) } }
                    Knob { visible: knobs.isPanel; name: "Padding"
                           Num { key: "pad"; lo: 0; hi: 32; value: knobs.px("pad", 0)
                                 write: (k, v) => ed.setKnobs({ pad: v === 0 ? undefined : v, padTop: undefined, padRight: undefined,
                                                                padBottom: undefined, padLeft: undefined }) } }
                    Knob { visible: knobs.isPanel; name: "Text"; Look { key: "text"; inks: true; none: "Theme" } }
                    Knob { visible: knobs.key; name: "Glyph size"
                           Num { key: "glyph"; lo: 8; hi: 32; value: knobs.cell ? (knobs.cell.glyph || Math.round(0.62 * (knobs.cell.size || 28))) : 17 } }
                    Knob { visible: knobs.key && knobs.type !== "playdisc"; name: "Disc"
                           Choice { key: "disc"; current: knobs.cell ? knobs.cell.disc === true : false; options: knobs.onOff
                                    map: (v) => v ? true : undefined } }
                    Knob { visible: knobs.key; name: "Face"; Look { key: "face"; none: "Accent" } }
                    Knob { visible: knobs.key; name: "Hover"; Look { key: "faceHover"; none: "Theme" } }
                    Knob { visible: knobs.key; name: "Press"; Look { key: "facePress"; none: "Theme" } }
                    Knob { visible: knobs.key; name: "Glyph"; Look { key: "glyphInk"; inks: true; none: "Theme" } }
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
                    PushButton { visible: knobs.isRow && ed.pickedRowDoc !== null && (ed.pickedRowDoc.cells || []).length === 0
                                 label: "Remove row"; onClicked: ed.removeRow(knobs.rp) }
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
                // More: spacing, a panel's sides and rows, the row the cell sits in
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
                    Knob { visible: knobs.isPanel; name: "Height"
                           Choice { key: "h"; current: knobs.cell && knobs.cell.h === "fill" ? "fill" : "fit"
                                    options: [ { v: "fit", l: "Fit" }, { v: "fill", l: "Fill" } ]
                                    map: (v) => v === "fill" ? "fill" : undefined } }
                    Repeater {
                        model: [ { k: "insetTop", l: "Inset top" }, { k: "insetRight", l: "Inset right" },
                                 { k: "insetBottom", l: "Inset bottom" }, { k: "insetLeft", l: "Inset left" } ]
                        Knob { id: ik; required property var modelData; visible: knobs.isPanel; name: modelData.l
                               Num { key: ik.modelData.k; lo: -24; hi: 24; value: knobs.px(ik.modelData.k, knobs.px("inset", 0)) } }
                    }
                    Repeater {
                        model: [ { k: "padTop", l: "Pad top" }, { k: "padRight", l: "Pad right" },
                                 { k: "padBottom", l: "Pad bottom" }, { k: "padLeft", l: "Pad left" } ]
                        Knob { id: pk; required property var modelData; visible: knobs.isPanel; name: modelData.l
                               Num { key: pk.modelData.k; lo: 0; hi: 32; value: knobs.px(pk.modelData.k, knobs.px("pad", 0)) } }
                    }
                    Knob { visible: knobs.shape === "circles"; name: "Neck"
                           Num { key: "neck"; lo: 0; hi: 240; value: knobs.px("neck", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.shape === "circles"; name: "Drop"
                           Num { key: "drop"; lo: -16; hi: 32; value: knobs.px("drop", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.shape === "circles"; name: "Tail"
                           Num { key: "tail"; lo: 0; hi: 96; value: knobs.px("tail", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                }
                // a panel's own rows
                Repeater {
                    model: !knobs.isRow && ed.more && knobs.isPanel ? (knobs.cell.rows || []).length : 0
                    Column {
                        id: ir
                        required property int index
                        width: knobs.width
                        spacing: Theme.gap(6)
                        InkText {
                            text: "Row " + (ir.index + 1)
                            ink: "text"
                            font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
                        }
                        RowKnobs { rp: ({ p: knobs.inner, r: ir.index }); removable: true }
                    }
                }
                PushButton { visible: !knobs.isRow && ed.more && knobs.isPanel; label: "Add row"; onClicked: ed.addPanelRow() }
                InkText {
                    visible: !knobs.isRow && ed.more
                    text: "Row " + (knobs.rp ? knobs.rp.r + 1 : 1)
                    ink: "text"
                    font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
                }
                RowKnobs { visible: !knobs.isRow && ed.more }
            }
        }
    }
}
