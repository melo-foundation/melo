import QtQuick
import ".."
import "barkeys.js" as K
import "bararrange.js" as B
import "stackedit.js" as S

// The arranger, laid over the live player bar: a handle per item, and a panel
// of slot, layout, Reset, Undo, Done, the shelf and the picked item's knobs. It
// edits the stack tree in force at the window's width; a built-in forks on the
// first change. Places are paths (stackedit.js), picks are keys (barkeys.js).
Item {
    id: ed
    objectName: "barArrange"
    property PlayerBar bar                       // the live bar, which this fills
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
    // The root as edited: the document's, or under a narrow window the
    // variant's keys over the document's, as the bar draws it
    readonly property var root: {
        const v = S.editRoot(doc, narrow)
        if (v === doc) return doc
        const o = Object.assign({}, doc)
        delete o.variants
        for (const k in v) if (k !== "maxWidth") o[k] = v[k]
        if (!Array.isArray(o.items)) o.items = doc.items || []
        return o
    }
    // what an edit writes: the variant under a narrow window, given the document's items if it has none
    function editedRoot(d) {
        const v = S.editRoot(d, narrow)
        if (v !== d && !Array.isArray(v.items)) v.items = JSON.parse(JSON.stringify(d.items || []))
        return v
    }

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
        l.push({ type: "volume", label: "Volume" }); l.push({ type: "panel", label: "Stack" }); l.push({ type: "spacer", label: "Spacer" })
        return l
    }
    function keyOf(c) { return K.elementKey(c) }
    function shelfKey(e) { return K.elementKey(e.type === "button" ? { type: "button", id: e.id } : e) }
    function labelOf(c) { return c ? K.cellLabel(c, typeof BarButtons !== "undefined" ? BarButtons : null) : "" }

    // WRITE: the slot's unsaved override, an edit of the theme like any
    // other: the theme's Save writes it, Discard drops it, each change is one
    // undo step. A document back to the layout's is no override.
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
    function withDoc(fn) { const d = JSON.parse(JSON.stringify(doc)); fn(d, editedRoot(d)); commit(d) }
    // the bar's height in force, in the document's units
    function docHeight() { return root.height || doc.height || 77 }
    function barScale() { return Theme.bar(1000) / 1000 }

    // Where the items are, in this item's space, by JSON path; null for one not
    // shown. Read on the bar's laidOut and for the glide after it, never in a binding.
    property var flat: []                // stackedit.js flatItems of root
    property var rects: ({})
    function pathKey(p) { return JSON.stringify(p) }
    function refresh() {
        if (!bar || dragItem !== null) return
        const fl = S.flatItems(root), m = {}
        for (const e of fl) {
            const r = bar.itemRectAt(e.path, ed)
            // a 0-tall spacer still has a place; one laid out of the flow is 0 wide
            m[pathKey(e.path)] = r && r.width > 0 ? r : null
        }
        flat = fl; rects = m
        // through a layout's glide the pick's outline keeps its last place while its item's new slot builds
        const pr = pickedPath ? m[pathKey(pickedPath)] : null
        if (pr) pickRect = pr
        else if (!follow.running) pickRect = null
    }
    property var pickRect: null
    // How far the handles are from their items, for the test hooks: the
    // snapshot against where the items are now. Anything but zero is a press
    // that will land on the wrong item.
    function handleDrift() {
        if (dragItem !== null) return "dragging"
        let worst = 0, worstKey = "", n = 0
        const out = []
        for (const e of flat) {
            if (!e.path.length) continue
            const live = bar ? bar.itemRectAt(e.path, ed) : null, key = pathKey(e.path), snap = rects[key]
            if (!live || !snap || live.width <= 0) continue
            ++n
            const d = Math.max(Math.abs(live.x - snap.x), Math.abs(live.y - snap.y), Math.abs(live.width - snap.width))
            if (d > 0.5) out.push(key + " off by " + d.toFixed(1))
            if (d > worst) { worst = d; worstKey = key }
        }
        return "items=" + n + " worst=" + worst.toFixed(1) + (worstKey.length ? " at " + worstKey : "")
             + (out.length ? " [" + out.join("; ") + "]" : "")
    }
    // children glide for twice the move after a layout, and mapToItem is not
    // reactive: re-read each frame for that long, then once more
    Timer { id: follow; interval: Theme.motionMove * 2 + 100; onTriggered: ed.refresh() }
    Connections { target: ed.bar; function onLaidOut() { if (ed.visible) { follow.restart(); ed.refresh(); ed.placeOutline() } } }
    Connections {
        target: ed.visible && follow.running ? ed.Window.window : null
        function onAfterAnimating() { ed.refresh(); ed.placeOutline() }
    }
    // a pick that leads nowhere in the new tree goes; the handles follow the tree's shape
    onRootChanged: {
        if (picked.length && K.pathOfPick(root, picked) === null) picked = ""
        indexPlaced()
        if (dragItem === null) { rebuildHandles(); follow.restart(); refresh() }
    }
    onVisibleChanged: if (visible) { refresh(); follow.restart(); tabKeys.forceActiveFocus() }
    Component.onCompleted: { indexPlaced(); rebuildHandles(); refresh(); follow.restart() }
    // a pick belongs to one bar: another theme, slot or layout drops it
    onSlotChanged: { picked = ""; more = false; closeLook() }
    onIdChanged: { picked = ""; closeLook() }
    readonly property string themeId: ThemeBackend.activeId
    onThemeIdChanged: { picked = ""; more = false; closeLook() }
    Connections { target: Theme; function onArrangingChanged() { if (!Theme.arranging) { ed.picked = ""; ed.more = false; ed.closeLook(); ed.notice = "" } } }

    // Where each shelf element first sits, by its shelf key: a chip's click
    // picks it, the only way to reach an item the window is too narrow to show
    property var placedAt: ({})
    function indexPlaced() {
        const m = {}
        for (const e of S.flatItems(root)) if (e.path.length && !e.isBox) {
            const k = K.elementKey(e.item)
            if (m[k] === undefined) m[k] = e.path
        }
        placedAt = m
    }

    // What is picked, by identity (barkeys.js pickAt): an item by its key at
    // each level, so the pick follows it through reorders and edits around it
    property string picked: ""
    property bool more: false
    readonly property var pickedPath: picked.length ? K.pathOfPick(root, picked) : null
    readonly property var pickedItem: pickedPath ? S.itemAt(root, pickedPath) : null
    readonly property bool pickedIsBox: pickedPath !== null && pickedItem !== null && S.isBox(pickedItem, pickedPath)
    readonly property string pickedKey: pickedPath ? pathKey(pickedPath) : ""
    // the direction of the picked item's container; "" for the root
    readonly property string parentDir: {
        if (!pickedPath || !pickedPath.length) return ""
        const b = S.boxAt(root, pickedPath.slice(0, -1))
        return b && b.dir === "down" ? "down" : "across"
    }
    function pickItem(path) { picked = path ? K.pickAt(root, path) : "" }
    // a click picks an item and a second unpicks it; on a picked container,
    // raised over its children, it picks the child under the point
    function clickPick(pick, path, bx, by) {
        if (picked !== pick) { picked = pick; return }
        const it = path ? S.itemAt(root, path) : null
        if (it && S.isBox(it, path)) {
            const kids = flat.filter(e => e.path.length === path.length + 1 && S.within(e.path, path))
                             .map(e => ({ path: e.path, rect: rects[pathKey(e.path)] }))
            const under = S.stackAt(kids, bx, by)
            if (under.length) { picked = K.pickAt(root, kids[under[0]].path); return }
        }
        picked = ""
    }

    // Tab / Shift+Tab: out from the innermost item under the pointer through
    // its containers to the root, wrapping; off the bar, every item in order
    function tabStep(dir) {
        refresh()
        const els = flat.map(e => ({ path: e.path, rect: rects[pathKey(e.path)], pick: K.pickAt(root, e.path) }))
                        .filter(x => x.rect && x.pick.length)
        const pt = hover.hovered ? hover.point.position : null
        const under = pt ? S.stackAt(els, pt.x, pt.y).map(i => els[i]) : []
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
    HoverHandler { id: hover }
    // holds the keyboard while the bar is clicked: a knob's field keeps its own Tab
    Item {
        id: tabKeys
        objectName: "barTabKeys"
        Keys.onTabPressed: (e) => ed.tabStep(e.modifiers & Qt.ShiftModifier ? -1 : 1)
        Keys.onBacktabPressed: ed.tabStep(-1)
        Keys.onLeftPressed: (e) => e.accepted = ed.arrowKey("left", e)
        Keys.onRightPressed: (e) => e.accepted = ed.arrowKey("right", e)
        Keys.onUpPressed: (e) => e.accepted = ed.arrowKey("up", e)
        Keys.onDownPressed: (e) => e.accepted = ed.arrowKey("down", e)
    }
    // melo's bare-key shortcuts (the arrows seek) yield while the editor holds the keys
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"
              value: tabKeys.activeFocus; when: ed.visible }
    // An arrow along the pick's container moves it a place, one undo step;
    // taken whenever something is picked, so it never reaches the player
    function arrowKey(key, e) {
        if (!picked.length) return false
        if (e.modifiers & (Qt.ShiftModifier | Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return false
        stepPick(B.arrowStep(key, parentDir))
        return true
    }
    function stepPick(step) {
        const path = pickedPath
        if (!step || !path || !path.length || dragItem !== null) return
        refresh()
        const boxes = dropBoxes()
        const isShut = p => boxes.some(b => pathKey(b.path) === pathKey(p) && S.shut(b, path))
        const d = JSON.parse(JSON.stringify(doc)), v = editedRoot(d)
        const put = S.stepItem(v, path, step, isShut)
        if (!put) return
        stepping = true
        picked = K.pickAt(v, put)
        stepping = false
        commit(d)
    }
    property bool stepping: false
    // the picker previews on the item it opened on
    onPickedChanged: { closeLook(); if (!tabbing) tabPicks = []; if (!stepping) pickRect = null }

    // The drag, live. While one is in flight the bar draws a preview: the item
    // taken from where it was and its room held open where the pointer would
    // drop it, the others gliding aside, and one line at that gap. Over the
    // panel an item from the bar comes off; nowhere else removes.
    property var previewDoc: null
    property var dragItem: null          // the item in flight
    property var dragFrom: null          // its path, or null from the shelf
    property var dragAt: null            // { path, i } it is previewed at, or null
    property var dropLine: null          // the line at that gap, in this item's space
    property bool overPanel: false       // the pointer is over the panel
    readonly property bool removing: dragItem !== null && dragFrom !== null && overPanel
    // the containers, taken once as the drag begins: the preview sets items gliding under a still pointer
    property var dragBoxes: []
    // where this stood in the window as the drag began: the preview grows the bar, and this with it,
    // so the pointer is read in that space and a still pointer keeps its target
    property var dragOrigin: ({ x: 0, y: 0 })
    property var dragLine: null          // the line in that space
    function placeLine() {
        dropLine = dragLine ? B.outOfDragFrame(dragLine, dragOrigin, ed.mapToItem(null, 0, 0)) : null
    }
    onHeightChanged: if (dragItem !== null) placeLine()
    function dropBoxes() { return S.boxesOf(flat, p => rects[pathKey(p)] || null, p => bar.padAt(p) || {}) }
    // within this of a box's edge a drop goes beside the box (stackedit.js stepOut)
    function dropZone() { return 8 * Theme.uiScale }
    // The box the drop lands in, as the preview lays it: outlined while the drag holds a place
    property var targetPath: null
    property var targetRect: null
    function placeOutline() {
        if (dragItem === null) return
        const r = targetPath && !overPanel ? bar.itemRectAt(targetPath, ed) : null
        targetRect = r && r.width > 0 ? r : null
    }
    // `grab`: the press, in this item's space; a drag from the bar holds the item there
    function beginDrag(from, entry, grab) {
        refresh()
        const f = from && from.length ? from : null
        const it = f ? S.itemAt(root, f) : null
        if (f && !it) return
        const r = f ? rects[pathKey(f)] : null
        ghostRect = r && grab ? { x: grab.x - r.x, y: grab.y - r.y, width: r.width, height: r.height } : null
        ghostInk = ""
        const lay = bar.shownItem as BarLayout
        if (f && lay) { const s = lay.itemAt(f); if (s && s.ink) ghostInk = s.ink }
        if (grab) { ghostX = grab.x; ghostY = grab.y }
        dragBoxes = dropBoxes()
        dragOrigin = ed.mapToItem(null, 0, 0)
        dragFrom = f
        dragLine = null; dropLine = null
        // from the bar it starts where it was; from the shelf, over the panel
        dragAt = f ? { path: f.slice(0, -1), i: f[f.length - 1] } : null
        overPanel = f === null
        dragItem = f ? S.lift(it) : defaultCell(entry)
        previewWith(dragAt)
    }
    // the preview document with the item at `at`, or nowhere
    function previewWith(at) {
        const d = JSON.parse(JSON.stringify(doc)), v = editedRoot(d)
        const put = S.moveItem(v, dragFrom, at, dragItem, true)
        if (put) S.fillUp(v, put.slice(0, -1), S.itemAt(v, put))
        targetPath = put ? put.slice(0, -1) : null
        if (!put) targetRect = null
        previewDoc = d
    }
    function panelHas(x, y) { return S.contains(panel.mapToItem(ed, 0, 0, panel.width, panel.height), x, y) }
    function sameAt(a, b) { return a === b || (!!a && !!b && a.i === b.i && pathKey(a.path) === pathKey(b.path)) }
    function moveDrag(bx, by) {
        if (dragItem === null) return
        const over = panelHas(bx, by)
        let at = dragAt, line = dragLine
        if (over) { at = null; line = null }
        else {
            const p = B.inDragFrame({ x: bx, y: by }, dragOrigin, ed.mapToItem(null, 0, 0))
            const t = S.dropTarget(dragBoxes, p.x, p.y, dragFrom, dropZone())
            if (t) { at = { path: t.path, i: t.i }; line = t.line }
        }
        overPanel = over
        dragLine = line
        placeLine()
        if (sameAt(at, dragAt)) return
        dragAt = at
        previewWith(at)
    }
    function stripDrag(it) {
        if (!it || typeof it !== "object") return
        delete it._drag
        for (const c of it.items || []) stripDrag(c)
        for (const v of it.variants || []) stripDrag(v)
    }
    function endDrag() {
        if (dragItem === null) return
        const act = B.releaseAction(overPanel, dragFrom !== null, dragAt)
        if (act === "place" || act === "remove") {
            const d = JSON.parse(JSON.stringify(previewDoc))
            stripDrag(d)
            // committed before the preview goes: with the preview gone first the
            // bar reads the old document for a moment and builds the item twice
            commit(d)
        }
        cancelDrag()
        picked = ""
    }
    function cancelDrag() {
        dragItem = null; dragFrom = null; dragAt = null; previewDoc = null; dragBoxes = []; dragLine = null; dropLine = null; overPanel = false
        targetPath = null; targetRect = null
        rebuildHandles(); refresh(); follow.restart()
    }
    // the scripted drop, for the shot hook: one move and the drop
    function drop(from, entry, bx, by) { beginDrag(from, entry); moveDrag(bx, by); endDrag() }
    // the index the drag is previewed at, -1 nowhere, for the test hooks
    function previewIndex() { return dragAt ? dragAt.i : -1 }
    // the element as the shelf shows it: its default, at a width that fits
    function shelfCell(entry) {
        const c = defaultCell(entry)
        if (c.type === "title") { delete c.width; c.lines = 1; c.artist = c.artist === "none" ? "none" : "inline" }
        if (c.type === "scrub") { delete c.width; c.w = 48 }
        if (c.type === "spacer") c.w = 24
        return c
    }
    function defaultCell(entry) {
        const e = typeof entry === "string" ? { type: entry } : entry
        switch (e.type) {
        case "thumb": return { type: "thumb", w: 48, h: 28 }
        case "title": return e.artist === "none" ? { type: "title", width: "fill", lines: 1, artist: "none" }
                                                 : { type: "title", width: "fill", lines: 2, artist: "below" }
        case "prev": case "play": case "playdisc": case "next": return { type: e.type, size: 24 }
        case "scrub": return { type: "scrub", width: "fill", h: 24 }
        case "button": return { type: "button", id: e.id }
        case "spacer": return { type: "spacer", w: 16 }
        case "volume": return { type: "volume", w: 90 }
        case "panel": return { type: "panel", dir: "across", items: [] }
        }
        return { type: e.type }
    }

    // ---- edits of the picked item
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
    // the picked item, edited where it is (the root for "item:[]"); a spacer's
    // identity is its document, so a knob on one renames it, and the pick with it
    function editPicked(fn) {
        const path = pickedPath
        if (!path) return
        withDoc((d, v) => {
            const it = S.itemAt(v, path)
            if (!it) return
            fn(it, path, v)
            picked = K.pickAt(v, path)
        })
    }
    // one edit: Below and Inline set the line count, None hides the artist
    function setTitleArtist(v) {
        editPicked(it => {
            if (v === "none") it.artist = "none"
            else { delete it.artist; it.lines = v === "inline" ? 1 : 2 }
        })
    }
    function setKnob(key, value) { setKnobs({ [key]: value }) }
    // several keys, one undo step; undefined removes a key
    function setKnobs(kv) {
        editPicked((it, path, v) => {
            for (const key of Object.keys(kv)) {
                const value = kv[key]
                if (value === undefined) delete it[key]; else it[key] = value
                if (key === "centre" && value === true && path.length)
                    S.boxAt(v, path.slice(0, -1)).items.forEach((o, i) => { if (i !== path[path.length - 1]) delete o.centre })
            }
        })
    }
    // Fit, Fill or Fixed along an axis: Fixed starts at the length drawn now
    function setSize(key, mode) {
        const cur = pickedItem ? pickedItem[key] : undefined
        if (mode === "fixed") {
            if (typeof cur === "number") return
            const r = rects[pickedKey]
            const l = r ? (key === "width" ? r.width : r.height) / barScale() : 48
            setKnob(key, Math.max(0, Math.min(400, Math.round(l))))
        } else editPicked((it, path, v) => S.setLength(v, path, key, mode === "fill" ? "fill" : undefined))
    }
    function setDir(dir) { editPicked((it, path, v) => S.setDir(v, path, dir)) }
    function removeItem(path) {
        withDoc((d, v) => { const it = S.itemAt(v, path); if (it && path.length) S.moveItem(v, path, null, it) })
        picked = ""
    }
    // the bar's own height, the variant's under a narrow window: its height alone, its items left to the document's
    function setBarHeight(h) { const d = JSON.parse(JSON.stringify(doc)); S.editRoot(d, narrow).height = h; commit(d) }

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
        const c = pickedItem || {}
        return B.drawnKey(key, c, Theme.lookRole(c.face) || "accent", k => Theme.resolves(k))
    }
    function openLook(key, at, inks) {
        if (!pickedItem) return
        if (!lookPicker) {
            lookPicker = lookPickerC.createObject(ed, { transientParent: ed.Window.window })
            lookPicker.visibleChanged.connect(() => { if (!lookPicker.visible) Qt.callLater(ed.dropLookPreview) })
        }
        // another knob while open: the window stays up; the last knob's preview is dropped, not restored, so nothing flashes
        if (lookPicker.visible) { lookPicker.previewCb = null; previewDoc = null }
        // unset opens on the colour drawn, as its own: the first edit is inline, not a palette link
        const v = pickedItem[key]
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
        if (!lookPicker || !lookPicker.visible || !pickedPath) return
        ThemeBackend.registerInline(v)
        const d = JSON.parse(JSON.stringify(doc))
        const it = S.itemAt(editedRoot(d), pickedPath)
        if (!it) return
        it[key] = JSON.parse(JSON.stringify(v))
        previewDoc = d
    }
    // on close, after OK's commit has landed: the preview and its palette keys go
    function dropLookPreview() {
        if (lookPicker && lookPicker.visible) return
        if (dragItem === null) previewDoc = null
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
    // ---- the element in flight: from the bar at its own size, held where it
    // was pressed; from the shelf centred on the pointer; danger red over the
    // panel, where it comes off
    property real ghostX: 0
    property real ghostY: 0
    property var ghostRect: null         // { x, y: the press inside the item, width, height }
    property string ghostInk: ""
    Item {
        id: ghost
        objectName: "ghost"
        visible: ed.dragItem !== null
        z: 30
        readonly property bool held: ed.ghostRect !== null && !ed.removing
        readonly property bool boxed: !!ed.dragItem && ed.dragItem.type === "panel"
        readonly property var at: B.ghostAt(ed.ghostX, ed.ghostY, held ? ed.ghostRect : null,
            ed.removing ? { width: offRow.implicitWidth + Theme.gap(16), height: Theme.ctl(26) }
            : boxed ? { width: Theme.ctl(48), height: Theme.ctl(28) }
            : { width: Math.max(8, Math.min(ghostCell.implicitWidth, Theme.sp(160))), height: ghostCell.implicitHeight })
        x: at.x; y: at.y; width: at.width; height: at.height
        BarLeaf {
            id: ghostCell
            visible: !ed.removing && !ghost.boxed
            opacity: 0.7
            host: ({ doc: ed.dragItem ? ed.dragItem : ({}), surface: { bar: ed.bar, layout: null }, ink: ed.ghostInk, shown: true })
            anchors.fill: parent
            enabled: false
        }
        // a stack: its outline
        Rectangle {
            anchors.fill: parent
            visible: !ed.removing && ghost.boxed
            color: "transparent"
            radius: Theme.radiusSm
            border.width: 1
            border.color: Theme.text
            opacity: 0.7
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
            InkText { text: ed.labelOf(ed.dragItem); color: Theme.textOnAccent
                      anchors.verticalCenter: parent.verticalCenter
                      font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
        }
    }
    // ---- the one marker of where it lands: a line at the gap, across the
    // container's inner extent; an accent core in a text-coloured edge
    Rectangle {
        objectName: "dropLine"
        visible: ed.dragItem !== null && ed.dragAt !== null && !ed.overPanel && ed.dropLine !== null
        // over the item in flight
        z: 31
        x: ed.dropLine ? ed.dropLine.x : 0
        y: ed.dropLine ? ed.dropLine.y : 0
        width: ed.dropLine ? ed.dropLine.width : 0
        height: ed.dropLine ? ed.dropLine.height : 0
        color: Theme.accent
        Rectangle { anchors.fill: parent; anchors.margins: -1; z: -1; radius: 1; color: Theme.text }
    }
    // ---- the box it lands in: the pick's outline, thinner
    Rectangle {
        objectName: "targetOutline"
        readonly property var rc: ed.targetRect
        visible: ed.dragItem !== null && ed.dragAt !== null && !ed.overPanel && rc !== null
        x: rc ? rc.x : 0; y: rc ? rc.y : 0
        width: rc ? Math.max(8, rc.width) : 0; height: rc ? Math.max(8, rc.height) : 0
        z: 24
        color: "transparent"
        radius: Theme.radiusSm
        border.width: 1
        border.color: Theme.accent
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
        // threshold, so picking an item does not turn into a drop of it
        onPositionChanged: (m) => {
            if (!pressed) return
            if (!dragging) {
                if (Math.abs(m.x - px) + Math.abs(m.y - py) < 6) return
                dragging = true
                ed.beginDrag(from, entry, mapToItem(ed, px, py))
            }
            const p = mapToItem(ed, m.x, m.y)
            ed.ghostX = p.x; ed.ghostY = p.y
            ed.moveDrag(p.x, p.y)
        }
        onReleased: (m) => {
            if (MELO_ARRANGE_DEBUG) console.warn("[arrange] released dragging=" + dragging + " at=" + JSON.stringify(ed.dragAt) + " overPanel=" + ed.overPanel)
            if (!dragging) { if (pick.length) { const p = mapToItem(ed, m.x, m.y); ed.clickPick(pick, from, p.x, p.y) } return }
            dragging = false
            ed.endDrag()
        }
        onCanceled: { dragging = false; ed.cancelDrag() }
    }
    // ---- the bar's own ground: a press or a wheel between the handles ends
    // here, not on a scrub or a volume slider; a click picks the bar
    MouseArea {
        anchors.fill: parent
        z: 15
        acceptedButtons: Qt.AllButtons
        hoverEnabled: true
        onPressed: ed.takeKeys()
        onClicked: (m) => { if (m.button === Qt.LeftButton) { const p = K.pickAt(ed.root, []); ed.picked = ed.picked === p ? "" : p } }
        onWheel: (w) => w.accepted = true
    }
    // ---- the pick's outline, the bar's included
    Rectangle {
        objectName: "pickOutline"
        readonly property var rc: ed.pickedKey.length ? ed.rects[ed.pickedKey] || ed.pickRect : null
        visible: rc !== null && ed.dragItem === null
        x: rc ? rc.x : 0; y: rc ? rc.y : 0
        width: rc ? Math.max(8, rc.width) : 0; height: rc ? Math.max(8, rc.height) : 0
        z: 24
        color: "transparent"
        radius: Theme.radiusSm
        border.width: 2
        border.color: Theme.accent
    }
    // ---- handles over the items, in the bar's own space (this fills the bar)
    // Frozen while a drag is in flight, rebuilt when it ends: any change to this
    // JS-array model rebuilds every delegate, including the one holding the mouse
    // grab, and the preview rewrites the tree on every pointer move.
    property var handleModel: []
    function rebuildHandles() {
        const l = S.flatItems(root).filter(e => e.path.length).map(e => ({ key: pathKey(e.path), path: e.path }))
        // only when the shape changed: a knob write keeps the items, and a new model would churn every handle
        if (l.length === handleModel.length && l.every((e, i) => e.key === handleModel[i].key)) return
        handleModel = l
    }
    Repeater {
        model: ed.handleModel
        Item {
            id: hd
            required property var modelData
            readonly property var path: modelData.path
            readonly property string pick: { const dep = ed.root; return K.pickAt(ed.root, path) }
            readonly property var item: { const dep = ed.root; return S.itemAt(ed.root, path) }
            readonly property bool box: item !== null && item.type === "panel"
            readonly property bool empty: box && (item.items || []).length === 0
            readonly property var rc: ed.rects[modelData.key] || null
            readonly property bool has: rc !== null && item !== null
            // a line of an item (a spacer, a rule) is still a target 8 wide
            readonly property real w: has ? Math.max(8, rc.width) : 0
            readonly property real h: has ? Math.max(8, rc.height) : 0
            // shown while a drag is in flight: hiding the grabbing MouseArea cancels the drag
            visible: has || ed.dragItem !== null
            x: has ? rc.x + (rc.width - w) / 2 : 0
            y: has ? rc.y + (rc.height - h) / 2 : 0
            width: w; height: h
            // small over large, deeper over an equal: an item inside another's box stays
            // reachable; a picked container comes up over its children to be dragged whole
            z: 20 + 1 / (1 + w * h / 1000) + path.length * 0.0001 + (box && ed.picked === pick ? 2 : 0)
            Rectangle {
                anchors.fill: parent
                // the one under the pointer; an empty container always, as room to drop into
                visible: ed.dragItem === null && ed.picked !== hd.pick && (hMa.containsMouse || hd.empty)
                color: "transparent"
                radius: Theme.radiusSm
                border.width: 1
                border.color: Theme.textDim
                opacity: hMa.containsMouse ? 1 : 0.4
            }
            Handle { id: hMa; anchors.fill: parent; from: hd.path; pick: hd.pick; enabled: hd.has || ed.dragItem !== null }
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
                                objectName: "slot:" + modelData.l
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
                                .concat([ { label: "Export…", rule: true, act: () => { const sfx = ThemeBackend.layoutSuffix(ed.doc)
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
            // The shelf: the elements as small chips, each drawn by the leaf the
            // bar uses at chip size, its name beside it; no box round any
            Flow {
                width: parent.width
                spacing: Theme.gap(4)
                Repeater {
                    model: ed.elements
                    Item {
                        id: chip
                        required property var modelData
                        readonly property var at: chip.modelData.type === "panel" ? undefined : ed.placedAt[ed.shelfKey(chip.modelData)]
                        readonly property bool placed: at !== undefined
                        readonly property real boxH: Theme.ctl(20)
                        width: chipRow.implicitWidth + Theme.gap(12)
                        height: Theme.ctl(26)
                        // faint only while it is the one in flight: an element
                        // may be placed as many times as it is dragged
                        opacity: ed.dragItem && ed.dragFrom === null && ed.keyOf(ed.dragItem) === ed.keyOf(ed.defaultCell(modelData)) ? 0.35 : 1
                        Surface { anchors.fill: parent; radius: Theme.radiusSm
                                  visible: (ed.picked.length > 0 && ed.picked === pMa.pick) || pMa.containsMouse
                                  role: ed.picked.length && ed.picked === pMa.pick ? "selected" : "hover" }
                        Row {
                            id: chipRow
                            x: Theme.gap(6)
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(5)
                            // the leaf at chip size, clipped: a theme's knob or plate stays in its chip
                            Item {
                                id: box
                                anchors.verticalCenter: parent.verticalCenter
                                readonly property real k: shelfCell.implicitHeight > chip.boxH ? chip.boxH / shelfCell.implicitHeight : 1
                                width: chip.modelData.type === "volume" ? Theme.sp(28)
                                     : Math.max(4, Math.min(shelfCell.implicitWidth * k, Theme.sp(56)))
                                height: chip.boxH
                                clip: true
                                BarLeaf {
                                    id: shelfCell
                                    visible: chip.modelData.type !== "volume"
                                    host: ({ doc: ed.shelfCell(chip.modelData), surface: { bar: ed.bar, layout: null }, ink: "", shown: true })
                                    width: Math.max(8, Math.min(implicitWidth, Theme.sp(56) / box.k)); height: implicitHeight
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
                        // bar picks that one.
                        Handle { id: pMa; anchors.fill: parent; entry: chip.modelData
                                 pick: { const dep = ed.root; return chip.placed ? K.pickAt(ed.root, chip.at) : "" } }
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
            }
            // the knobs of what is picked: a strip, the rest behind More
            Column {
                id: knobs
                objectName: "knobs"
                width: parent.width
                visible: ed.pickedItem !== null
                spacing: Theme.gap(6)
                readonly property var item: ed.pickedItem
                readonly property bool isRoot: ed.pickedPath !== null && ed.pickedPath.length === 0
                readonly property bool box: ed.pickedIsBox
                readonly property string dir: box && item && item.dir === "down" ? "down" : "across"
                readonly property string type: item && !box ? item.type || "spacer" : ""
                readonly property bool key: type === "prev" || type === "play" || type === "playdisc" || type === "next"
                readonly property bool look: box && !isRoot
                readonly property string shape: look && item ? (item.shape || "rect") : ""
                // the item's size along its container's direction, and across it
                readonly property string sizeKey: ed.parentDir === "down" ? "height" : "width"
                readonly property string crossKey: ed.parentDir === "down" ? "width" : "height"
                function px(k, d) { return item && item[k] !== undefined && typeof item[k] === "number" ? Number(item[k]) : d }
                function mode(v) { return v === "fill" ? "fill" : typeof v === "number" ? "fixed" : "fit" }
                readonly property var onOff: [ { v: true, l: "On" }, { v: false, l: "Off" } ]
                readonly property var sizes: [ { v: "fit", l: "Fit" }, { v: "fill", l: "Fill" }, { v: "fixed", l: "Fixed" } ]
                // the gap before it, its container's when it has none of its own
                readonly property real parentGap: { const p = ed.pickedPath; const b = p && p.length ? S.boxAt(ed.root, p.slice(0, -1)) : null; return b && typeof b.gap === "number" ? b.gap : 0 }
                component Knob: Row {
                    id: kn
                    property string name
                    default property alias content: slot.data
                    spacing: Theme.gap(8)
                    height: Theme.ctl(26)
                    InkText { anchors.verticalCenter: parent.verticalCenter; text: kn.name; ink: "textSoft"
                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    Item { id: slot; anchors.verticalCenter: parent.verticalCenter; width: childrenRect.width; height: parent.height }
                }
                // chips, one active; `tag` names them for the test hooks ("dir:Down")
                component Choice: Row {
                    id: ch
                    property string key
                    property string tag: key
                    property var options: []
                    property var current
                    property var map: (v) => v
                    property var write: (k, v) => ed.setKnob(k, v)
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(2)
                    Repeater {
                        model: ch.options
                        SelectTab {
                            required property var modelData
                            objectName: ch.tag + ":" + modelData.l
                            style: Theme.chips
                            label: modelData.l
                            active: ch.current === modelData.v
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
                    property string tag: key
                    property real lo: 0
                    property real hi: 100
                    property real step: 1
                    property real value: 0
                    property var write: (k, v) => ed.setKnob(k, v)
                    objectName: "num:" + tag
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
                // Fit, Fill or Fixed along one axis, a px slider with Fixed
                component Size: Row {
                    id: sz
                    property string key
                    property string tag
                    readonly property var v: knobs.item ? knobs.item[key] : undefined
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(10)
                    Choice { key: sz.key; tag: sz.tag; current: knobs.mode(sz.v); options: knobs.sizes
                             write: (k, m) => ed.setSize(k, m) }
                    Num { visible: typeof sz.v === "number"; key: sz.key; tag: sz.tag; lo: 0; hi: 400
                          value: typeof sz.v === "number" ? sz.v : 0 }
                }
                // a look or an ink: its key, Own or the none label; the head opens the picker
                component Look: Row {
                    id: lk
                    property string key
                    property bool inks: false
                    property string none: "None"
                    readonly property var current: knobs.item ? knobs.item[key] : undefined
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
                // what it is, its main knobs, More
                Flow {
                    width: parent.width
                    spacing: Theme.gap(18)
                    InkText {
                        objectName: "pickLabel"
                        height: Theme.ctl(26); verticalAlignment: Text.AlignVCenter
                        text: (knobs.isRoot ? "Bar" : ed.labelOf(knobs.item)) + (ed.tabCount ? "  " + ed.tabCount : "")
                        ink: "text"
                        font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
                    }
                    // a container's own: the bar's too
                    Knob { visible: knobs.box; name: "Direction"
                           Choice { key: "dir"; current: knobs.dir
                                    options: [ { v: "across", l: "Across" }, { v: "down", l: "Down" } ]
                                    write: (k, v) => ed.setDir(v) } }
                    Knob { visible: knobs.box; name: "Gap"
                           Num { key: "gap"; lo: 0; hi: 32; value: knobs.px("gap", 0) } }
                    Knob { visible: knobs.box; name: "Padding"
                           Num { key: "pad"; lo: 0; hi: 32; value: knobs.px("pad", 0)
                                 write: (k, v) => ed.setKnobs({ pad: v === 0 ? undefined : v, padTop: undefined, padRight: undefined,
                                                                padBottom: undefined, padLeft: undefined }) } }
                    Knob { visible: knobs.box; name: "Align"
                           Choice { key: "align"
                                    current: knobs.item && ["start", "centre", "end", "stretch"].indexOf(knobs.item.align) >= 0
                                             ? knobs.item.align : (knobs.dir === "down" ? "stretch" : "centre")
                                    options: [ { v: "start", l: "Start" }, { v: "centre", l: "Centre" },
                                               { v: "end", l: "End" }, { v: "stretch", l: "Stretch" } ] } }
                    // an item's own, a container or an element, along its container
                    Knob { visible: !knobs.isRoot; name: "Size"; Size { key: knobs.sizeKey; tag: "size" } }
                    // a container's look, the bar's aside
                    Knob { visible: knobs.look; name: "Look"; Look { key: "look" } }
                    Knob { visible: knobs.look; name: "Shape"
                           Choice { key: "shape"; current: knobs.shape
                                    options: [ { v: "rect", l: "Box" }, { v: "round", l: "Rounded" },
                                               { v: "stadium", l: "Pill" }, { v: "circles", l: "Circles" } ]
                                    map: (v) => v === "rect" ? undefined : v } }
                    Knob { visible: knobs.shape === "round"; name: "Corners"
                           Num { key: "corners"; lo: 0; hi: 24; value: knobs.px("corners", Theme.radiusMd) } }
                    Knob { visible: knobs.look; name: "Inset"
                           Num { key: "inset"; lo: -24; hi: 24; value: knobs.px("inset", 0)
                                 write: (k, v) => ed.setKnobs({ inset: v === 0 ? undefined : v, insetTop: undefined, insetRight: undefined,
                                                                insetBottom: undefined, insetLeft: undefined }) } }
                    Knob { visible: knobs.look; name: "Text"; Look { key: "text"; inks: true; none: "Theme" } }
                    // an element's own
                    Knob { visible: knobs.type === "thumb"; name: "Art"
                           Num { key: "w"; lo: 16; hi: 96; value: knobs.px("w", 48)
                                 write: (k, v) => ed.setKnobs({ w: v, h: Math.round(v * 28 / 48) }) } }
                    Knob { visible: knobs.type === "thumb"; name: "Art height"
                           Num { key: "h"; lo: 12; hi: 96; value: knobs.px("h", 28) } }
                    Knob { visible: knobs.type === "thumb"; name: "Corners"
                           Num { key: "r"; lo: 0; hi: 48; value: knobs.px("r", 2) } }
                    Knob { visible: knobs.type === "title"; name: "Text size"
                           Num { key: "size"; lo: 9; hi: 18; value: knobs.px("size", knobs.item && knobs.item.lines === 1 ? 12 : 13) } }
                    // the artist's place is the title's line count: below is 2, inline is 1
                    Knob { visible: knobs.type === "title"; name: "Artist"
                           Choice { key: "artist"
                                    current: !knobs.item ? "below" : knobs.item.artist === "none" ? "none"
                                           : knobs.item.lines === 1 ? "inline" : "below"
                                    options: [ { v: "below", l: "Below" }, { v: "inline", l: "Inline" }, { v: "none", l: "None" } ]
                                    write: (k, v) => ed.setTitleArtist(v) } }
                    Knob { visible: knobs.type === "title" || knobs.type === "artist"; name: "Max width"
                           Num { key: "maxW"; lo: 0; hi: 800; step: 10; value: knobs.px("maxW", 0)
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.key; name: "Key size"
                           Num { key: "size"; lo: 18; hi: 40; value: knobs.px("size", 28) } }
                    Knob { visible: knobs.key; name: "Glyph size"
                           Num { key: "glyph"; lo: 8; hi: 32; value: knobs.px("glyph", Math.round(0.62 * knobs.px("size", 28))) } }
                    Knob { visible: knobs.key && knobs.type !== "playdisc"; name: "Disc"
                           Choice { key: "disc"; current: knobs.item ? knobs.item.disc === true : false; options: knobs.onOff
                                    map: (v) => v ? true : undefined } }
                    Knob { visible: knobs.key; name: "Face"; Look { key: "face"; none: "Accent" } }
                    Knob { visible: knobs.key; name: "Hover"; Look { key: "faceHover"; none: "Theme" } }
                    Knob { visible: knobs.key; name: "Press"; Look { key: "facePress"; none: "Theme" } }
                    Knob { visible: knobs.key; name: "Glyph"; Look { key: "glyphInk"; inks: true; none: "Theme" } }
                    Knob { visible: knobs.key && knobs.item !== null && (knobs.item.disc === true || knobs.type === "playdisc"); name: "Disc width"
                           Num { key: "w"; lo: 0; hi: 96; value: knobs.px("w", 0)
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.key && knobs.item !== null && (knobs.item.disc === true || knobs.type === "playdisc"); name: "Disc height"
                           Num { key: "h"; lo: 0; hi: 64; value: knobs.px("h", 0)
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: knobs.type === "scrub"; name: "Track"
                           Num { key: "track"; lo: 2; hi: 16; value: knobs.px("track", 6) } }
                    Knob { visible: knobs.type === "scrub"; name: "Height"
                           Num { key: "h"; lo: 4; hi: 40; value: knobs.px("h", 24) } }
                    Knob { visible: knobs.type === "scrub"; name: "Hover"
                           Num { key: "hover"; lo: 0; hi: 24; value: knobs.px("hover", knobs.px("track", 6) + 2) } }
                    Knob { visible: knobs.type === "scrub"; name: "Corners"
                           Num { key: "radius"; lo: 0; hi: 12; value: knobs.px("radius", Math.round(knobs.px("track", 6) / 2)) } }
                    Knob { visible: knobs.type === "scrub"; name: "Bubble"
                           Choice { key: "bubble"; current: knobs.item ? knobs.item.bubble !== false : true; options: knobs.onOff
                                    map: (v) => v ? undefined : false } }
                    Knob { visible: knobs.type === "scrub"; name: "Own width"
                           Num { key: "w"; lo: 80; hi: 600; step: 10; value: knobs.px("w", 200) } }
                    Knob { visible: knobs.type === "time"; name: "After the elapsed"
                           Choice { key: "second"; current: knobs.item ? (knobs.item.second || "total") : "total"
                                    options: [ { v: "total", l: "Total" }, { v: "countdown", l: "Countdown" } ]
                                    map: (v) => v === "total" ? undefined : v } }
                    Knob { visible: knobs.type === "button"; name: "Button size"
                           Num { key: "size"; lo: 16; hi: 32; value: knobs.px("size", 22) } }
                    Knob { visible: knobs.type === "elapsed" || knobs.type === "total" || knobs.type === "countdown" || knobs.type === "time" || knobs.type === "artist"; name: "Text size"
                           Num { key: "size"; lo: 9; hi: 16; value: knobs.px("size", 11) } }
                    Knob { visible: knobs.type === "spacer"; name: "Spacer"
                           Num { key: "w"; lo: 0; hi: 240; step: 2; value: knobs.px("w", 16) } }
                    Knob { visible: knobs.type === "volume"; name: "Length"
                           Num { key: "w"; lo: 40; hi: 240; step: 2; value: knobs.px("w", 90) } }
                    SelectTab {
                        style: Theme.chips
                        label: "More"
                        active: ed.more
                        hover: moreMa.containsMouse; pressed: moreMa.pressed
                        fontSize: 11
                        width: implicitWidth; height: Theme.ctl(22)
                        MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; onClicked: ed.more = !ed.more }
                    }
                }
                // More: a container's sides and packing, an item's place in its container
                Flow {
                    width: parent.width
                    visible: ed.more
                    spacing: Theme.gap(18)
                    Repeater {
                        model: [ { k: "padTop", l: "Pad top" }, { k: "padRight", l: "Pad right" },
                                 { k: "padBottom", l: "Pad bottom" }, { k: "padLeft", l: "Pad left" } ]
                        Knob { id: pk; required property var modelData; visible: knobs.box; name: modelData.l
                               Num { key: pk.modelData.k; lo: 0; hi: 32; value: knobs.px(pk.modelData.k, knobs.px("pad", 0)) } }
                    }
                    Knob { visible: knobs.box; name: "Pack"
                           Choice { key: "justify"; current: knobs.item && (knobs.item.justify === "centre" || knobs.item.justify === "end") ? knobs.item.justify : "start"
                                    options: [ { v: "start", l: "Start" }, { v: "centre", l: "Centre" }, { v: "end", l: "End" } ]
                                    map: (v) => v === "start" ? undefined : v } }
                    Knob { visible: knobs.box && knobs.item !== null && knobs.item.justify === "centre"; name: "Offset"
                           Num { key: "offset"; lo: -16; hi: 16; value: knobs.px("offset", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: !knobs.isRoot; name: "Cross"; Size { key: knobs.crossKey; tag: "cross" } }
                    // a child of the bar: Sides runs it to the bar's sides, only down a down bar
                    Knob { visible: ed.pickedPath !== null && ed.pickedPath.length === 1; name: "Edge"
                           Choice { key: "reach"; current: knobs.item && (knobs.item.reach === "sides" || knobs.item.reach === "edges") ? knobs.item.reach : ""
                                    options: ed.root.dir === "down" ? [ { v: "", l: "Off" }, { v: "sides", l: "Sides" }, { v: "edges", l: "On" } ]
                                                                    : [ { v: "", l: "Off" }, { v: "edges", l: "On" } ]
                                    map: (v) => v === "" ? undefined : v } }
                    Knob { visible: !knobs.isRoot && ed.parentDir === "across"; name: "Centre"
                           Choice { key: "centre"; current: knobs.item ? knobs.item.centre === true : false; options: knobs.onOff
                                    map: (v) => v ? true : undefined } }
                    Knob { visible: !knobs.isRoot; name: "Gap before"
                           Num { key: "gapBefore"; lo: 0; hi: 40; value: knobs.px("gapBefore", knobs.parentGap) } }
                    Knob { visible: !knobs.isRoot; name: "Gap after"
                           Num { key: "gapAfter"; lo: 0; hi: 40; value: knobs.px("gapAfter", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: !knobs.isRoot; name: "Hide under"
                           Num { key: "minWidth"; lo: 0; hi: 1200; value: knobs.px("minWidth", 0)
                                 write: (k, v) => ed.setKnob(k, v > 0 ? v : undefined) } }
                    Knob { visible: !knobs.isRoot; name: "Vertical offset"
                           Num { key: "dy"; lo: -12; hi: 12; value: knobs.px("dy", 0)
                                 write: (k, v) => ed.setKnob(k, v === 0 ? undefined : v) } }
                    Knob { visible: knobs.type === "title"; name: "Skeleton"
                           Choice { key: "skeleton"; current: knobs.item ? knobs.item.skeleton !== false : true; options: knobs.onOff
                                    map: (v) => v ? undefined : false } }
                    Repeater {
                        model: [ { k: "insetTop", l: "Inset top" }, { k: "insetRight", l: "Inset right" },
                                 { k: "insetBottom", l: "Inset bottom" }, { k: "insetLeft", l: "Inset left" } ]
                        Knob { id: ik; required property var modelData; visible: knobs.look; name: modelData.l
                               Num { key: ik.modelData.k; lo: -24; hi: 24; value: knobs.px(ik.modelData.k, knobs.px("inset", 0)) } }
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
            }
        }
    }
}
