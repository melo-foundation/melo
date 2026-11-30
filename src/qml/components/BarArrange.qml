import QtQuick
import ".."
import "barkeys.js" as K
import "bararrange.js" as B
import "stackedit.js" as S
import "shortcuts.js" as SC
import "appearance/pick.js" as PickJs
import "appearance/layertree.js" as L

// The arranger, laid over the live player bar: a handle per item; the shelf and
// the picked item's knobs are the theme editor's Layout and Look. It edits the
// stack tree in force at the window's width; a built-in forks on the first
// change. Places are paths (stackedit.js), picks are keys (barkeys.js).
Item {
    id: ed
    objectName: "barArrange"
    property PlayerBar bar                       // the live bar, which this fills
    readonly property string slot: Theme.arrangeSlot
    function layoutOf(s) { return String(ThemeBackend.settings[s] || (s === "barNp" ? "centre" : "rows")) }
    readonly property string id: layoutOf(slot)
    readonly property bool builtIn: ThemeBackend.isBuiltInLayout(id)
    // the slot's document: its unsaved edits if it has any, else the layout
    readonly property var doc: ed.slotDocOf(slot + ":" + id, slot === "barMini")
    // where the document comes from: a test without ThemeBackend gives its own
    property var slotDocOf: (key, mini) => Theme.slotDoc(key, mini)
    readonly property bool custom: { const dep = Theme.layoutGen, d2 = ThemeBackend.settings; return ThemeBackend.hasLayoutOverride(slot) }
    // the bar is not the theme's own for this slot: another layout, or arranged
    readonly property bool slotDirty: { const dep = Theme.layoutGen, d2 = ThemeBackend.settings; return ThemeBackend.layoutSlotDirty(slot) }
    readonly property string layoutName: { const dep = Theme.layoutGen; return ThemeBackend.layoutName(id) + (custom ? " · Custom" : "") }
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

    // The Layers tree's roots, in order: the arranged slot as edited, the others as their documents
    readonly property var roots: [["barMain", "Player bar"], ["barMini", "Mini bar"], ["barNp", "Now playing bar"]].map(r => ({
        id: r[0], label: r[1], doc: r[0] === slot ? root : Theme.slotDoc(r[0] + ":" + layoutOf(r[0]), r[0] === "barMini") }))

    // Writes the slot's unsaved override, an edit of the theme like any
    // other: the theme's Save writes it, Discard drops it, each change is one
    // undo step. A document back to the layout's is no override; the document in force again is no edit.
    function commit(next) {
        const after = JSON.parse(JSON.stringify(next))
        if (previewing) { previewDoc = after; return }
        const mini = slot === "barMini"
        const act = B.commitAction(after, Theme.stripMini(Theme.layoutDoc(id, mini), mini),
                                   ThemeBackend.hasLayoutOverride(slot) ? doc : null)
        if (act === "clear") ThemeBackend.clearLayoutOverride(slot)
        else if (act === "set") {
            AppearanceDraft.layoutChanged(slot, ThemeBackend.layoutOverride(slot), after)
            ThemeBackend.setLayoutOverride(slot, after)
        }
        pickBefore = null
    }
    // the pick an edit started from, while it re-keys the pick before its commit: the undo step goes with it
    property var pickBefore: null
    // another layout for the slot, the arrangement dropped: one step
    function pickLayout(lid) { ThemeBackend.setSlotLayout(slot, lid); rekey("") }
    function reset() { ThemeBackend.resetLayoutSlot(slot); rekey("") }
    readonly property var layoutList: { const dep = Theme.layoutGen; return ThemeBackend.presets("layout") }
    function withDoc(fn) {
        if (pickBefore === null && !previewing) pickBefore = ThemeEdit.layoutPick
        const d = JSON.parse(JSON.stringify(doc)); fn(d, editedRoot(d)); commit(d)
    }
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
    Connections { target: ed.bar; function onLaidOut() { ed.takeColours(); if (ed.visible) { follow.restart(); ed.refresh(); ed.placeOutline() } } }
    Connections {
        target: ed.visible && follow.running ? ed.Window.window : null
        function onAfterAnimating() { ed.refresh(); ed.placeOutline() }
    }
    // a pick that leads nowhere in the new tree goes; the handles follow the tree's shape
    onRootChanged: {
        if (picked.length && K.pathOfPick(root, picked) === null) rekey("")
        indexPlaced()
        if (dragItem === null) { rebuildHandles(); follow.restart(); refresh() }
    }
    onVisibleChanged: if (visible) { refresh(); follow.restart(); tabKeys.forceActiveFocus() }
    Component.onCompleted: { indexPlaced(); rebuildHandles(); refresh(); follow.restart() }
    // a pick belongs to one bar: another slot drops it; another theme or layout keeps it where its key still leads
    onSlotChanged: { rekey(""); more = false; closeLook() }
    function keepPick() { if (picked.length && K.pathOfPick(root, picked) === null) rekey("") }
    onIdChanged: { keepPick(); closeLook() }
    readonly property string themeId: ThemeBackend.activeId
    onThemeIdChanged: { keepPick(); more = false; closeLook() }
    // a drag ends with arranging; the pick and its Look rows stay while the editor is open
    // (Pick going off ends arranging, not the edit) and go with it
    Connections { target: Theme; function onArrangingChanged() { if (!Theme.arranging) { ed.cancelDrag(); ed.more = false; if (!ThemeEdit.open) ed.clearPick() } } }
    Connections { target: ThemeEdit; function onOpenChanged() { if (!ThemeEdit.open) ed.clearPick() } }
    function clearPick() { ed.rekey(""); ed.closeLook() }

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
    readonly property string picked: ThemeEdit.layoutPick
    Binding { target: ThemeEdit; property: "layoutWindow"; value: ed.visible ? ed.Window.window : null }
    property bool more: false
    // A user's pick: the bar's, and the colours of the element it maps to. A
    // slot not built yet (another slot just switched in) gives its colours on
    // the next laidOut.
    function setPick(p) {
        const path = p.length ? K.pathOfPick(root, p) : null
        const it = path ? slotAt(path) : null
        pendingColours = path !== null && it === null
        pendingGlyph = null
        ThemeEdit.pickInLayout(p, it ? ThemeEdit.layoutTarget(it) : null, bar ? bar.Window.window : null)
    }
    // the same pick re-keyed after an edit, or none: the colours stay
    function rekey(p) { if (previewing) return; if (stepping && pickBefore === null) pickBefore = ThemeEdit.layoutPick; pendingColours = false; pendingGlyph = null; ThemeEdit.layoutPick = p }
    property bool pendingColours: false
    function slotAt(path) { const lay = bar ? bar.shownItem as BarLayout : null; return lay ? lay.itemAt(path) : null }
    function takeColours() {
        if (!pendingColours) return
        const path = pickedPath, it = path ? slotAt(path) : null
        if (!it) return
        pendingColours = false
        ThemeEdit.pickInLayout(picked, ThemeEdit.layoutTarget(it), bar.Window.window)
        if (pendingGlyph !== null) pickGlyph(pendingGlyph)
    }
    // the picked item's glyph, its colours and rows: `name` ("" the one it draws now);
    // a slot not built yet takes it on the next laidOut. False when it draws none
    property var pendingGlyph: null
    function glyphItem() { const it = pickedPath && !pickedIsBox ? slotAt(pickedPath) : null; return it ? ThemeEdit.glyphIn(it) : null }
    function pickGlyph(name) {
        pendingGlyph = null
        if (pendingColours) { pendingGlyph = name; return true }
        const g = glyphItem()
        if (!g) return false
        ThemeEdit.pickInLayout(picked, g, bar.Window.window, true)
        if (name.length) ThemeEdit.glyph = name
        return true
    }
    // where a colour pick sits in the edited root: null off the bar, [] the bar
    // or outside every item, else the deepest item holding it
    function pathOfItem(item) {
        if (!bar || !item) return null
        let under = false
        for (let x = item; x; x = x.parent) if (x === bar) { under = true; break }
        if (!under) return null
        let best = []
        for (const e of S.flatItems(root)) {
            if (!e.path.length || e.path.length <= best.length) continue
            const s = slotAt(e.path)
            for (let x = item; s && x && x !== bar; x = x.parent) if (x === s) { best = e.path; break }
        }
        return best
    }
    // a colour pick made outside the bar's own: the row it sits in, another
    // bar's slot, or none
    Connections {
        target: ThemeEdit
        function onPickGenChanged() {
            if (ThemeEdit.fromLayout) return
            const it = ThemeEdit.item
            const path = it && ThemeEdit.window === ed.bar.Window.window ? ed.pathOfItem(it) : null
            if (path !== null) { ed.rekey(K.pickAt(ed.root, path)); return }
            const s = it ? PickJs.slotOf(it) : ""
            if (s.length) { Theme.arrangeSlot = s; ed.rekey(K.pickAt(ed.root, [])); return }
            ed.rekey("")
        }
    }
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
    function pickItem(path) { setPick(path ? K.pickAt(root, path) : "") }
    // a click picks an item and a second unpicks it; on a picked container,
    // raised over its children, it picks the child under the point, on a picked
    // button its glyph (Figma's double-click into a group)
    function clickPick(pick, path, bx, by) {
        if (picked !== pick) { setPick(pick); return }
        const it = path ? S.itemAt(root, path) : null
        if (it && S.isBox(it, path)) {
            const kids = flat.filter(e => e.path.length === path.length + 1 && S.within(e.path, path))
                             .map(e => ({ path: e.path, rect: rects[pathKey(e.path)] }))
            const under = S.stackAt(kids, bx, by)
            if (under.length) { setPick(K.pickAt(root, kids[under[0]].path)); return }
        }
        if (!ThemeEdit.inGlyph && pickGlyph("")) return
        setPick("")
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
        setPick(K.nextPick(l, picked, dir))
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
        Keys.onPressed: (e) => e.accepted = ed.keyPress(e, false)
    }
    // the editor's keys as Settings › Shortcuts binds them
    property var binds: SC.merged(Settings.uiGet("shortcuts", null))
    Connections { target: Settings; function onChanged() { ed.binds = SC.merged(Settings.uiGet("shortcuts", null)) } }
    function keyLabel(id) { return binds[id] ? "  " + SC.format(binds[id]) : "" }
    // the Layers tree's key item, in the editor's window
    property Item treeKeys: null
    // the theme editor's window holds the keys: a knob's slider or the tree has them
    property bool editorKeys: false
    // melo's bare-key shortcuts (the arrows seek) yield while the bar holds the keys with Layout open, or the editor does
    Binding { target: typeof CommandMap !== "undefined" ? CommandMap : null; property: "popupTyping"
              value: (B.keysLive(ThemeEdit.panel, false) && B.holdsKeys(ed.Window.activeFocusItem, ed))
                     || (ed.treeKeys !== null && ed.treeKeys.activeFocus) || ed.editorKeys
              when: ed.visible && Theme.arranging }
    // An arrow along the pick's container moves it a place, one undo step;
    // taken whenever something is picked, so it never reaches the player
    function arrowKey(key) {
        if (!picked.length) return false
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
        const box = path.length > 1 ? S.boxAt(v, path.slice(0, -1)) : null
        if (box) box._left = true
        const put = S.dropEmptyRows(v, S.stepItem(v, path, step, isShut))
        if (!put) return
        stepping = true
        rekey(K.pickAt(v, put))
        stepping = false
        commit(d)
    }
    property bool stepping: false
    // the keys bararrange.js keyAction gives a use: taken, so they never reach the player;
    // `fromTree`: pressed in the Layers tree. Off the tree they are the bar's with Layout open; Esc ends a drag with any
    function keyPress(e, fromTree) {
        // Esc ends a recording in Settings, so it is never recorded: it is matched here
        const seq = e.key === Qt.Key_Escape ? "Escape" : SC.fromKeyEvent(e)
        const act = B.keyAction(seq,
            { dragging: dragItem !== null, picked: pickedPath !== null, item: pickedPath !== null && pickedPath.length > 0,
              stack: pickedIsBox && pickedPath.length > 0, kids: pickedIsBox && (pickedItem.items || []).length > 0,
              inGlyph: pickedPath !== null && ThemeEdit.inGlyph, glyph: !ThemeEdit.inGlyph && glyphItem() !== null }, binds)
        if (act !== "cancel" && !B.keysLive(ThemeEdit.panel, fromTree)) return false
        switch (act) {
        case "left": case "right": case "up": case "down": return arrowKey(act)
        case "next": tabStep(1); return true
        case "prev": tabStep(-1); return true
        case "wrap": wrapPick(); return true
        case "unwrap": unwrapPick(); return true
        case "remove": removeItem(pickedPath); return true
        case "cancel": cancelDrag(); return true
        case "into": pickItem(pickedPath.concat([0])); return true
        case "out": pickItem(pickedPath.slice(0, -1)); return true
        case "glyph": pickGlyph(""); return true
        case "button": setPick(picked); return true
        }
        return false
    }
    // an edit that moves the pick: the pick follows into the new tree, one undo step
    function rePick(fn) {
        const path = pickedPath
        if (!path || dragItem !== null) return
        const d = JSON.parse(JSON.stringify(doc)), v = editedRoot(d)
        const put = fn(v, path)
        if (!put) return
        stepping = true
        rekey(K.pickAt(v, put))
        stepping = false
        commit(d)
    }
    // the pick in a new stack at its place; never the bar, already a column of rows
    function wrapPick() { if (pickedPath && pickedPath.length) rePick((v, path) => S.wrapItem(v, path)) }
    // a picked stack's children in its place; the first is picked
    function unwrapPick() {
        if (!pickedIsBox || !pickedPath.length) return
        if (!(pickedItem.items || []).length) { removeItem(pickedPath); return }
        rePick((v, path) => S.unwrapItem(v, path))
    }
    // the picker previews on the item it opened on
    onPickedChanged: { closeLook(); if (!tabbing) tabPicks = []; if (!stepping) pickRect = null }

    // The drag, live. While one is in flight the bar draws a preview: the item
    // taken from where it was and its room held open where the pointer would
    // drop it, the others gliding aside, and one line at that gap. Over the
    // editor window an item from the bar comes off; nowhere else removes.
    property var previewDoc: null
    property var dragItem: null          // the item in flight
    property var dragFrom: null          // its path, or null from the shelf
    // what moves it: "bar", "tree", "dnd" (a drag across windows); the ghost follows only the bar's
    property string dragDriver: ""
    property var dragAt: null            // { path, i } it is previewed at, or null
    property var dropLine: null          // the line at that gap, in this item's space
    // the pointer is over the editor window (its DropArea sets it): the preview drops the item
    property bool overEditor: false
    property var keptAt: null            // the target held while over the editor, back on leaving it
    property var keptLine: null
    onOverEditorChanged: {
        if (dragItem === null) return
        if (overEditor) {
            keptAt = dragAt; keptLine = dragLine
            dragLine = null; dropLine = null; targetRect = null
            ghostLingers = false
            if (dragAt !== null) { dragAt = null; previewWith(null) }
        } else {
            dragLine = keptLine; placeLine()
            const at = keptAt
            keptAt = null; keptLine = null
            if (!sameAt(at, dragAt)) { dragAt = at; previewWith(at) }
        }
    }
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
    // a stack held over itself: it stays where it was, nothing outlined, no line
    property bool dragHome: false
    function placeOutline() {
        if (dragItem === null) return
        const r = targetPath && !overEditor && !dragHome ? bar.itemRectAt(targetPath, ed) : null
        // a stack the drop makes opens from 0 along its box: outlined from its first frame;
        // the same box between two sizes keeps its outline, a hidden item's box has none to keep
        const sized = r && (r.width > 0 || (previewRow && r.height > 0)), key = targetPath ? pathKey(targetPath) : ""
        const keep = !sized && previewRow && r !== null && targetRect !== null && key === targetRectKey && dragItem.hidden !== true
        if (!keep) { targetRect = sized ? r : null; targetRectKey = sized ? key : "" }
    }
    property string targetRectKey: ""    // the path targetRect outlines
    // `grab`: the press, in this item's space; a drag from the bar holds the item there.
    // `driver`: "bar" unless given
    function beginDrag(from, entry, grab, driver) {
        refresh()
        // from the shelf, an element already on the bar is moved, never added twice
        const f = from && from.length ? from : B.shelfFrom(root, entry)
        const it = f ? S.itemAt(root, f) : null
        if (f && !it) return
        const r = f ? rects[pathKey(f)] : null
        ghostRect = r && grab ? { x: grab.x - r.x, y: grab.y - r.y, width: r.width, height: r.height } : null
        ghostInk = ""
        const lay = bar.shownItem as BarLayout
        if (f && lay) { const s = lay.itemAt(f); if (s && s.ink) ghostInk = s.ink }
        if (grab) { ghostX = grab.x; ghostY = grab.y }
        dragGrab = null; grabPending = false; wantHandOff = false; ++dragSerial; ghostLingers = false
        // the bar keeps its height until the drop, so the rows stay under a still pointer
        bar.dragHold = lay ? lay.barHeight : bar.height
        dragRows = rowCount(JSON.parse(JSON.stringify(doc)))
        // empty stacks open to their drag size now, laid out before the drop boxes are read
        if (lay) { lay.finish(); refresh() }
        dragBoxes = dropBoxes()
        dragOrigin = ed.mapToItem(null, 0, 0)
        dragFrom = f
        dragLine = null; dropLine = null
        // from the bar it starts where it was; from the shelf, nowhere
        dragAt = f ? { path: f.slice(0, -1), i: f[f.length - 1] } : null
        overEditor = false; keptAt = null; keptLine = null
        dragDriver = driver || "bar"
        dragItem = f ? S.lift(it) : defaultCell(entry)
        previewWith(dragAt)
    }
    // the preview at `at`, from a pointer off the bar: no line on the bar, the box it lands in outlined
    function previewAt(at) {
        if (dragItem === null) return
        dragLine = null; dropLine = null; dragHome = false
        if (sameAt(at, dragAt)) return
        dragAt = at
        // the outline follows on the bar's laidOut, as a drag on the bar's does
        previewWith(at)
    }
    // the document with the item in flight put at `at`, or nowhere; `drop`: the
    // drop itself, with the drag marks off, a row it leaves empty gone and a
    // stack it leaves one element unwrapped
    function placed(at, drop) {
        const d = JSON.parse(JSON.stringify(doc)), v = editedRoot(d)
        // a new row runs across the bar's column; a wrap's stack runs across the box it is made in
        const box = at && !at.row ? S.boxAt(v, at.path) : null
        const it = dragFrom === null && at ? S.shelfStack(dragItem, at.row ? { dir: "down" } : at.wrap !== undefined && box ? { dir: S.otherDir(box.dir) } : box) : dragItem
        const left = drop && dragFrom && dragFrom.length > 1 ? S.boxAt(v, dragFrom.slice(0, -1)) : null
        if (left) left._left = true
        const was = drop ? L.stackPaths(v) : null
        const put = S.dropItem(v, dragFrom, at, it, !drop)
        if (put) S.fillUp(v, put.slice(0, -1), S.itemAt(v, put))
        if (!drop) return { doc: d, put: put }
        const after = S.dropEmptyRows(v, put)
        return { doc: d, put: after, moved: L.pathsMoved(was, v) }
    }
    // the preview puts the item in a row or a wrap of its own
    property bool previewRow: false
    // the rows of the bar's column (stackedit.js rowHost) in a copy of a document, 1 for a bar that is one row
    function rowCount(d) {
        const v = editedRoot(d), k = S.rowHost(v)
        const c = k === null ? null : k >= 0 ? v.items[k] : v
        return c && c.dir === "down" ? (c.items || []).filter(x => !!x && (k >= 0 || !x.reach)).length : 1
    }
    property int dragRows: 0    // rowCount of the document a drag started on
    function previewWith(at) {
        const p = placed(at, false), put = p.put
        targetPath = put ? put.slice(0, -1) : null
        if (!put) targetRect = null
        const row = !!put && !!at && (!!at.row || put.length > at.path.length + 1)
        // the bar grows to hold a row the preview adds while the pointer is over its place, and shrinks back after
        const grows = !!put && rowCount(p.doc) > dragRows
        const built = row || previewRow || grows || bar.dragRow
        previewRow = row
        previewDoc = p.doc
        bar.dragRow = grows
        // a row made or unmade, the bar turned into a column or back: it builds now, so no item is drawn nowhere
        if (built) { const lay = bar.shownItem as BarLayout; if (lay) { lay.finish(); placeOutline() } }
    }
    function sameAt(a, b) { return a === b || (!!a && !!b && a.i === b.i && !a.row === !b.row && a.wrap === b.wrap && pathKey(a.path) === pathKey(b.path)) }
    function moveDrag(bx, by) {
        if (dragItem === null) return
        let at = dragAt, line = dragLine
        const p = B.inDragFrame({ x: bx, y: by }, dragOrigin, ed.mapToItem(null, 0, 0))
        const t = S.dropTarget(dragBoxes, p.x, p.y, dragFrom, dropZone())
        if (t) { at = t.row ? { path: t.path, i: t.i, row: true } : t.wrap !== undefined ? { path: t.path, i: t.i, wrap: t.wrap } : { path: t.path, i: t.i }; line = t.line }
        dragHome = !!(t && t.home)
        dragLine = line
        placeLine()
        if (dragHome) targetRect = null
        if (sameAt(at, dragAt)) return
        dragAt = at
        previewWith(at)
    }
    // returns { put: where the item landed or null, moved: layertree.js pathsMoved }, null for no edit.
    // The pick follows the dropped item to its place; a drop that edits nothing keeps the pick it had
    function endDrag() {
        if (dragItem === null) return null
        const act = B.releaseAction(overEditor, dragFrom !== null, dragAt)
        let put = null
        if (act === "place" || act === "remove") {
            const p = placed(dragAt, true)
            put = B.sameDoc(p.doc, doc) ? null : { put: p.put, moved: p.moved }
            // committed before the preview goes: with the preview gone first the
            // bar reads the old document for a moment and builds the item twice;
            // a drop back in its own place is no edit and no Undo step
            if (put) {
                stepping = true
                rekey(p.put ? K.pickAt(editedRoot(p.doc), p.put) : "")
                stepping = false
                commit(p.doc)
            }
        }
        cancelDrag()
        return put
    }
    function cancelDrag() {
        if (dragItem === null) return
        // the hold goes first: the bar then builds what the drop adds at once, as an Undo does
        bar.dragHold = 0; bar.dragRow = false
        dragItem = null; dragFrom = null; dragDriver = ""; dragAt = null; previewDoc = null; dragBoxes = []; dragLine = null; dropLine = null
        overEditor = false; keptAt = null; keptLine = null; ghostLingers = false; wantHandOff = false
        targetPath = null; targetRect = null; targetRectKey = ""; dragHome = false; previewRow = false
        rebuildHandles(); refresh(); follow.restart()
    }

    // ---- drags across windows (Drag.Automatic): a shelf element from the editor, or
    // an item from the bar handed off as the pointer leaves this window. The main
    // window's DropArea maps its events here, in this item's space.
    // `entry`: a shelf element, which begins a drag; null: the bar's own drag coming back
    function dndEnter(entry, x, y) {
        ghostLingers = false
        if (dragItem === null) {
            if (!entry) return false
            beginDrag(null, entry, null, "dnd")
            if (dragItem === null) return false
        }
        if (x !== undefined && x !== null) moveDrag(x, y)
        return true
    }
    function dndMove(x, y) { ghostLingers = false; moveDrag(x, y) }
    // out of a window: a shelf element previews nowhere, an item from the bar keeps its last target
    function dndExit() {
        if (dragItem === null || dragFrom !== null) return
        dragLine = null; dropLine = null; dragHome = false; targetRect = null
        if (dragAt !== null) { dragAt = null; previewWith(null) }
    }
    function dndDrop() { return endDrag() }
    // the drag's end, from its source: a drop no melo window took (B.dndEnd)
    function dndFinished(action) {
        ghostLingers = false
        const outcome = typeof DragOutcome !== "undefined" ? DragOutcome : null
        if (outcome) outcome.end()
        if (dragItem !== null) {
            if (B.dndEnd(action, dragFrom !== null, dragAt, outcome !== null && outcome.dropPerformed) === "place") endDrag()
            else cancelDrag()
        }
        if (!handed) return
        handed = false
        dndSource.Drag.active = false
        // a drop outside every window leaves the pressed handle grabbed (QtWayland sends it no release): rebuilt
        handleModel = []
        rebuildHandles()
    }
    // the bar's drag handed to a drag across windows: its handle's release and cancel are no longer the drag's
    property bool handed: false
    property var dragGrab: null          // the ghost's image, taken as it shows
    // the hand-off waits for that image, a frame after the ghost shows: the bar's drag and its ghost go on till then
    property bool grabPending: false
    property bool wantHandOff: false
    property int dragSerial: 0
    function takeGrab(it) {
        const n = dragSerial
        grabPending = true
        it.grabToImage(r => {
            if (n !== ed.dragSerial) return
            ed.dragGrab = r; ed.grabPending = false
            if (ed.wantHandOff) ed.handOff()
        })
    }
    // the ghost stays up after the hand-off until the drag icon is: no frame draws the item nowhere
    property bool ghostLingers: false
    Timer { id: iconUp; interval: 50; onTriggered: ed.ghostLingers = false }
    function handOff() {
        if (dragItem === null || dragDriver !== "bar" || dragFrom === null) { wantHandOff = false; return }
        if (grabPending) { wantHandOff = true; return }
        wantHandOff = false
        handed = true
        ghostLingers = true
        dragDriver = "dnd"
        dndSource.Drag.mimeData = { "application/x-melo-bar-item": JSON.stringify({ slot: slot, from: dragFrom }) }
        dndSource.Drag.imageSourceSize = Qt.size(-1, -1)
        dndSource.Drag.imageSource = dragGrab ? dragGrab.url : ""
        dndSource.Drag.hotSpot = ghostRect ? Qt.point(ghostRect.x, ghostRect.y) : Qt.point(0, 0)
        if (typeof DragOutcome !== "undefined") DragOutcome.begin()
        dndSource.Drag.active = true
    }
    Item {
        id: dndSource
        objectName: "dndSource"
        visible: false
        Drag.dragType: Drag.Automatic
        Drag.supportedActions: Qt.MoveAction
        Drag.keys: ["application/x-melo-bar-item"]
        Drag.onDragStarted: iconUp.restart()
        Drag.onDragFinished: (a) => ed.dndFinished(a)
    }
    // the scripted drop, for the shot hook: one move and the drop
    function drop(from, entry, bx, by) { beginDrag(from, entry); moveDrag(bx, by); endDrag() }
    // a shelf element dropped at `at` (stackedit.js dropItem's place): one undo step, the new part picked; as endDrag
    function addAt(entry, at) {
        if (dragItem !== null || !at) return null
        beginDrag(null, entry, null, "menu")
        if (dragItem === null) return null
        previewAt(at)
        return endDrag()
    }
    // a new empty row just after the row holding `path`, as dropItem places it; null for a bar that takes no rows
    function rowPlaceAfter(path) {
        const k = S.rowAfter(root, path)
        return k === null ? null : { path: [], i: 1, row: true, rowAt: k }
    }
    // the index the drag is previewed at, -1 nowhere, for the test hooks
    function previewIndex() { return dragAt ? dragAt.i : -1 }
    // the element as the shelf shows it: its default, at a width that fits
    function shelfCell(entry) {
        const c = defaultCell(entry)
        if (c.type === "title") { delete c.width; c.lines = 1; c.artist = c.artist === "none" ? "none" : "inline" }
        if (c.type === "scrub") c.width = 48
        if (c.type === "spacer") c.width = 24
        return c
    }
    function defaultCell(entry) {
        const e = typeof entry === "string" ? { type: entry } : entry
        switch (e.type) {
        case "thumb": return { type: "thumb", width: 48, height: 28 }
        case "title": return e.artist === "none" ? { type: "title", width: "fill", lines: 1, artist: "none" }
                                                 : { type: "title", width: "fill", lines: 2, artist: "below" }
        case "prev": case "play": case "playdisc": case "next": return { type: e.type, size: 24 }
        case "scrub": return { type: "scrub", width: "fill", height: 24 }
        case "button": return { type: "button", id: e.id }
        case "spacer": return { type: "spacer", width: 16 }
        case "volume": return { type: "volume", width: 90 }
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
            rekey(K.pickAt(v, path))
        })
    }
    // one edit: Below and Inline set the line count, None hides the artist
    function setTitleArtist(v) {
        editPicked(it => {
            if (v === "none") it.artist = "none"
            else { delete it.artist; it.lines = v === "inline" ? 1 : 2 }
        })
    }
    // an edit drawn on the bar and not written: a knob's slider while it is dragged
    property bool previewing: false
    function previewEdit(fn) { previewing = true; try { fn() } finally { previewing = false } }
    function dropEditPreview() { if (dragItem === null && !(lookPicker && lookPicker.visible)) previewDoc = null }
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
    // `hidden`: drawn nowhere, kept in the document; never the bar itself. One undo step.
    function setHidden(path, on) {
        const it = path && path.length ? S.itemAt(root, path) : null
        if (!it || (it.hidden === true) === !!on) return
        withDoc((d, v) => { const c = S.itemAt(v, path); if (on) c.hidden = true; else delete c.hidden })
    }
    // a stack's name in the editor; a blank one is no name. One undo step.
    function setName(path, name) {
        const it = path ? S.itemAt(root, path) : null, n = String(name || "").trim()
        if (!it || it.type !== "panel" || (it.name || "") === n) return
        withDoc((d, v) => { const c = S.itemAt(v, path); if (n.length) c.name = n; else delete c.name })
    }
    function setDir(dir) { editPicked((it, path, v) => S.setDir(v, path, dir)) }
    function removeItem(path) {
        withDoc((d, v) => {
            const it = S.itemAt(v, path)
            if (!it || !path.length) return
            const box = S.boxAt(v, path.slice(0, -1))
            if (box && path.length > 1) box._left = true
            S.moveItem(v, path, null, it)
            S.dropEmptyRows(v)
        })
        rekey("")
    }
    // the bar's own height, the variant's under a narrow window: its height alone, its items left to the document's
    function setBarHeight(h) { const d = JSON.parse(JSON.stringify(doc)); S.editRoot(d, narrow).height = h; commit(d) }
    // the document as stored, its variants whatever centreScrub does to them on the bar
    readonly property var storedDoc: { const dep = Theme.layoutGen, d2 = ThemeBackend.settings
                                       return ThemeBackend.hasLayoutOverride(slot) ? ThemeBackend.layoutOverride(slot) : ThemeBackend.layoutDoc(id) }
    function setCentreScrub(v) { const d = JSON.parse(JSON.stringify(storedDoc)); d.centreScrub = v; commit(d) }
    function addNarrowVariant() {
        const d = JSON.parse(JSON.stringify(storedDoc))
        const v = JSON.parse(JSON.stringify(d))
        delete v.variants; delete v.centreScrub; delete v.id; delete v.name
        v.maxWidth = 700
        d.variants = (d.variants || []).concat([v])
        commit(d)
    }
    function setVariantMaxWidth(w) {
        const d = JSON.parse(JSON.stringify(storedDoc))
        if (!Array.isArray(d.variants) || !d.variants.length) return
        d.variants[0].maxWidth = Math.max(200, Math.min(1600, Math.round(Number(w) || 700)))
        commit(d)
    }
    function removeNarrowVariant() {
        const d = JSON.parse(JSON.stringify(storedDoc))
        delete d.variants
        commit(d)
    }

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
    // `at`: the knob, in the theme editor's window; the picker stands over that window
    function openLook(key, at, inks) {
        if (!pickedItem) return
        const win = at ? at.Window.window : ed.Window.window
        if (!lookPicker) {
            lookPicker = lookPickerC.createObject(ed, { transientParent: win })
            lookPicker.visibleChanged.connect(() => { if (!lookPicker.visible) Qt.callLater(ed.dropLookPreview) })
        } else if (!lookPicker.visible) lookPicker.transientParent = win
        // another knob while open: the window stays up; the last knob's preview is dropped, not restored, so nothing flashes
        if (lookPicker.visible) { lookPicker.previewCb = null; previewDoc = null }
        // unset opens on the colour drawn, as its own: the first edit is inline, not a palette link
        const v = pickedItem[key]
        lookPicker.open(lookEntry(v, drawnKey(key)), {
            adaptive: true, tints: true, blend: !inks, roles: !inks, at: at,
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

    // what went wrong with an export or import of the layout: the theme editor's notice
    signal noticed(string text)
    Connections {
        target: Portal
        function onPicked(tag, paths) {
            if (tag === "layout-export" && paths.length) {
                if (!ThemeBackend.exportLayoutDoc(ed.doc, paths[0], ThemeBackend.layoutName(ed.id), ed.id)) ed.noticed("Could not write " + paths[0] + ".")
            } else if (tag === "layout-import" && paths.length) {
                const lid = ThemeBackend.importPreset(paths[0], "layout")
                if (lid) ed.pickLayout(lid)
                else ed.noticed(ThemeBackend.lastError || "Not a melo layout. Pick a .json or .melolayout exported by melo.")
            }
        }
    }
    // ---- the element in flight on the bar's own drag: at its own size, held where it was pressed
    property real ghostX: 0
    property real ghostY: 0
    property var ghostRect: null         // { x, y: the press inside the item, width, height }
    property string ghostInk: ""
    Item {
        id: ghost
        objectName: "ghost"
        visible: ed.dragItem !== null && (ed.dragDriver === "bar" || ed.ghostLingers)
        z: 30
        // its image is the drag icon if the drag leaves the window
        onVisibleChanged: if (visible && width > 0 && height > 0 && ed.dragGrab === null && !ed.grabPending) ed.takeGrab(ghost)
        readonly property bool held: ed.ghostRect !== null
        readonly property bool boxed: !!ed.dragItem && ed.dragItem.type === "panel"
        readonly property var at: B.ghostAt(ed.ghostX, ed.ghostY, held ? ed.ghostRect : null,
            boxed ? { width: Theme.ctl(48), height: Theme.ctl(28) }
            : { width: Math.max(8, Math.min(ghostCell.implicitWidth, Theme.sp(160))), height: ghostCell.implicitHeight })
        x: at.x; y: at.y; width: at.width; height: at.height
        BarLeaf {
            id: ghostCell
            visible: !ghost.boxed
            opacity: 0.7
            host: ({ doc: ed.dragItem ? ed.dragItem : ({}), surface: { bar: ed.bar, layout: null }, ink: ed.ghostInk, shown: true })
            anchors.fill: parent
            enabled: false
        }
        // a stack: its outline
        Rectangle {
            anchors.fill: parent
            visible: ghost.boxed
            color: "transparent"
            radius: Theme.radii.small
            border.width: 1
            border.color: Theme.text
            opacity: 0.7
        }
    }
    // ---- the one marker of where it lands: a line at the gap, across the
    // container's inner extent; an accent core in a text-coloured edge
    Rectangle {
        objectName: "dropLine"
        visible: ed.dragItem !== null && ed.dragAt !== null && !ed.overEditor && ed.dropLine !== null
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
        visible: ed.dragItem !== null && ed.dragAt !== null && !ed.overEditor && rc !== null
        x: rc ? rc.x : 0; y: rc ? rc.y : 0
        width: rc ? Math.max(8, rc.width) : 0; height: rc ? Math.max(8, rc.height) : 0
        z: 24
        color: "transparent"
        radius: Theme.radii.small
        border.width: 1
        border.color: Theme.accent
    }
    component Handle: MouseArea {
        property var from: null
        property string pick: ""
        hoverEnabled: true
        property bool dragging: false
        property real px: 0
        property real py: 0
        onPressed: (m) => { dragging = false; px = m.x; py = m.y; ed.takeKeys() }
        // a press that moves a little is a click: the drag starts past a
        // threshold, so picking an item does not turn into a drop of it
        onPositionChanged: (m) => {
            if (!pressed || ed.handed) return
            if (!dragging) {
                if (Math.abs(m.x - px) + Math.abs(m.y - py) < 6) return
                dragging = true
                ed.beginDrag(from, null, mapToItem(ed, px, py))
            }
            const p = mapToItem(ed, m.x, m.y)
            ed.ghostX = p.x; ed.ghostY = p.y
            ed.moveDrag(p.x, p.y)
            // past the bar's band or the window's edge it goes on as a drag across windows, its target
            // where it left: the editor may be drawn over this window
            const w = mapToItem(null, m.x, m.y)
            if (ed.dragItem !== null && (B.outsideBand(p.y, ed.height, ed.dropZone()) || B.outsideWindow(w.x, w.y, ed.Window.width, ed.Window.height))) ed.handOff()
        }
        onReleased: (m) => {
            if (ed.handed) { dragging = false; return }
            if (!dragging) { if (pick.length) { const p = mapToItem(ed, m.x, m.y); ed.clickPick(pick, from, p.x, p.y) } return }
            dragging = false
            ed.endDrag()
        }
        onCanceled: { dragging = false; if (!ed.handed) ed.cancelDrag() }
    }
    // ---- the bar's own ground: a press or a wheel between the handles ends
    // here, not on a scrub or a volume slider; a click picks the bar
    MouseArea {
        anchors.fill: parent
        z: 15
        acceptedButtons: Qt.AllButtons
        hoverEnabled: true
        onPressed: ed.takeKeys()
        onClicked: (m) => { if (m.button === Qt.LeftButton) { const p = K.pickAt(ed.root, []); ed.setPick(ed.picked === p ? "" : p) } }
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
        radius: Theme.radii.small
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
                radius: Theme.radii.small
                border.width: 1
                border.color: Theme.textDim
                opacity: hMa.containsMouse ? 1 : 0.4
            }
            Handle { id: hMa; anchors.fill: parent; from: hd.path; pick: hd.pick; enabled: hd.has || ed.dragItem !== null }
        }
    }
}
