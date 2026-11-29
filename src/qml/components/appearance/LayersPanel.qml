import QtQuick
import QtQuick.Shapes
import ".."
import "../.."
import "layertree.js" as L
import "../barkeys.js" as K
import "../stackedit.js" as S
import "../shortcuts.js" as SC

// Layers: each bar a root, then its stacks and items, a button's glyphs under it.
// A row's press is the bar's pick; a pick anywhere opens and scrolls to its row.
// A row dragged moves its item, previewed on the bar; a shelf element dropped on
// a row adds one; the eye hides it; a stack's double-click renames it, a button's
// picks its glyph; a right-click picks the row and opens its menu. The pin in
// its header puts it beside the open panel.
Item {
    id: lyr
    property var ed: null
    property var arranger: null
    objectName: "panel:layers"
    visible: ThemeEdit.panel === "layers" || ThemeEdit.pinned
    property alias contentY: flick.contentY
    readonly property alias contentItem: flick.contentItem

    Item {
        id: head
        width: lyr.width; height: Theme.ctl(24)
        InkText {
            anchors.left: parent.left; anchors.leftMargin: Theme.gap(6)
            anchors.verticalCenter: parent.verticalCenter
            text: "Layers"
            ink: "textDim"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        Surface {
            id: pinBtn
            objectName: "layersPin"
            anchors.right: parent.right; anchors.rightMargin: Theme.gap(2)
            anchors.verticalCenter: parent.verticalCenter
            width: Theme.ctl(20); height: width
            radius: Theme.radii.medium
            role: ThemeEdit.pinned ? "selected" : pinMa.containsMouse ? "hover" : ""
            Icon {
                anchors.centerIn: parent
                name: "pin"; size: Theme.glyph(12)
                ink: ThemeEdit.pinned ? "textOnSelected" : pinMa.containsMouse ? "text" : "textDim"
            }
            MouseArea {
                id: pinMa
                anchors.fill: parent
                hoverEnabled: true
                onPressed: { pinTip.stop(); Tip.hide(pinBtn) }
                onClicked: { if (ThemeEdit.pinned) ThemeEdit.choose("layers"); else ThemeEdit.pin() }
                onContainsMouseChanged: {
                    if (containsMouse) pinTip.restart()
                    else { pinTip.stop(); Tip.hide(pinBtn) }
                }
            }
            Timer { id: pinTip; interval: 500; onTriggered: if (pinMa.containsMouse) Tip.show(ThemeEdit.pinned ? "Unpin" : "Pin", pinBtn, pinBtn.Window.window) }
            Component.onDestruction: Tip.hide(pinBtn)
        }
    }

    // the disclosure of each row by key; see layertree.js rows
    property var open: ({})
    readonly property real rowH: Theme.ctl(24)
    // the rows as a drag began: held while it is in flight, as the bar's handles are
    property var held: null
    readonly property var list: lyr.held !== null ? lyr.held
                              : lyr.arranger && lyr.arranger.roots ? L.rows(lyr.arranger.roots, lyr.open, lyr.arranger.labelOf, lyr.glyphsOf) : []
    function glyphsOf(c) { return L.glyphsOf(c, Theme.glyphNames) }
    readonly property string pickedKey: lyr.keyOfPick(lyr.arranger ? lyr.arranger.pickedPath : null, ThemeEdit.inGlyph, ThemeEdit.glyph)
    // the picked row's key; read afresh in handlers, where pickedKey may not have followed yet
    function keyOfPick(path, inGlyph, glyph) {
        if (!path) return ""
        const k = L.rowKey(Theme.arrangeSlot, path)
        return inGlyph && path.length ? L.glyphKey(k, glyph) : k
    }

    // a row's pick: keyed in its own document, then its root arranged; a key
    // finds its item there even where the arranged root is a narrow variant
    function pickRow(row) {
        if (!lyr.arranger) return
        const r = (lyr.arranger.roots || []).find(x => x.id === row.root)
        const key = K.pickAt(r ? r.doc : lyr.arranger.root, row.path)
        if (Theme.arrangeSlot !== row.root) Theme.arrangeSlot = row.root
        lyr.arranger.setPick(key)
        if (row.glyph && lyr.arranger.pickGlyph) lyr.arranger.pickGlyph(row.glyph)
    }
    // a button's double-click: its glyph rows shown, the one it draws now picked
    function drill(row) {
        if (row.box || !row.kids || row.glyph || !lyr.arranger || !lyr.arranger.pickGlyph) return
        if (!row.open) lyr.toggle(row)
        lyr.pickRow(row)
        lyr.arranger.pickGlyph("")
    }
    // a row's item as the arranged root holds it: picked first under another root
    function arrangedPath(row) {
        if (Theme.arrangeSlot === row.root) return row.path
        lyr.pickRow(row)
        return lyr.arranger.pickedPath
    }
    function eye(row) {
        if (!lyr.arranger || !row.path.length || row.glyph) return
        const path = lyr.arrangedPath(row)
        if (path) lyr.arranger.setHidden(path, !row.hides)
    }
    // the stack is found again by its pick key at Save: gone or under another slot by then, nothing is renamed
    function rename(row) {
        if (!lyr.arranger || !row.box || !row.path.length || !lyr.ed) return
        const path = lyr.arrangedPath(row), it = path ? S.itemAt(lyr.arranger.root, path) : null
        if (!it) return
        const slot = Theme.arrangeSlot, key = K.pickAt(lyr.arranger.root, path)
        // the keys come back to the tree: the closed dialog's field would keep Ctrl+Z
        lyr.ed.dlg.prompt("Rename", L.stackName(it), name => {
            keys.forceActiveFocus()
            if (name === null || !lyr.arranger || Theme.arrangeSlot !== slot) return
            const at = K.pathOfPick(lyr.arranger.root, key)
            if (at !== null && at.length) lyr.arranger.setName(at, name)
        })
    }

    // ---- the row menu, its entries by layertree.js menuFor. Each act finds the
    // row again by its pick: an edit while the menu was up moves it or drops it
    function menuRowNow(slot, key) {
        if (!lyr.arranger || Theme.arrangeSlot !== slot) return null
        const path = K.pathOfPick(lyr.arranger.root, key)
        if (path === null) return null
        return lyr.list.find(r => r.key === L.rowKey(slot, path)) || null
    }
    function menuActs(row) {
        if (row.glyph) return lyr.glyphActs(row)
        const ar = lyr.arranger
        // picked already by its press
        const doc = ((ar.roots || []).find(x => x.id === row.root) || { doc: ar.root }).doc
        if (Theme.arrangeSlot !== row.root || ar.picked !== K.pickAt(doc, row.path)) lyr.pickRow(row)
        const path = ar.pickedPath
        if (path === null) return []
        const slot = Theme.arrangeSlot, key = ar.picked
        const r = lyr.list.find(x => x.key === L.rowKey(slot, path))
        if (!r) return []
        const now = (fn) => () => { const x = lyr.menuRowNow(slot, key); if (x) fn(x) }
        const rowAt = ar.rowPlaceAfter(path)
        const rm = ar.binds.editRemove ? SC.format(ar.binds.editRemove) : ""
        const acts = []
        let group = -1
        for (const e of L.menuFor(r, rowAt !== null)) {
            let a = null
            switch (e) {
            case "rename": a = { label: "Rename", act: now(x => lyr.rename(x)) }; break
            case "hide": case "show": a = { label: e === "hide" ? "Hide" : "Show", act: now(x => lyr.eye(x)) }; break
            case "add":
                a = { label: "Add", sub: true,
                      act: (gx, gy) => lyr.ed.openAdd(gx, gy, ar.elements.map(el => ({ label: el.label, act: now(x => lyr.addTo(x, el)) }))) }
                break
            case "row": a = { label: "Add row", act: now(x => lyr.addRow(x)) }; break
            case "remove": a = { label: "Remove", keys: rm, act: now(x => lyr.remove(x)) }; break
            }
            // a hairline between the groups: the row itself, add, remove
            const g = L.MENU_GROUPS[e]
            a.rule = group >= 0 && g !== group
            group = g
            acts.push(a)
        }
        return acts
    }
    // a glyph row's menu: the Glyphs panel cell's, through its rows; picked by its press
    function glyphActs(row) {
        const gr = lyr.ed ? lyr.ed.glyphRows : null, n = row.glyph
        if (!gr) return []
        return L.menuFor(row, false, gr.hasOwn(n)).map(e => e === "import"
            ? { label: "Import…", act: () => gr.startImport(n) }
            : { label: "Built-in", act: () => gr.setGlyph(n, undefined) })
    }
    // the row's menu at a point in its window
    function openMenu(row, wx, wy) {
        if (!lyr.arranger || !lyr.ed || !lyr.ed.rowMenu) return
        const acts = lyr.menuActs(row)
        if (acts.length) lyr.ed.rowMenu.open(wx, wy, acts, lyr.Window.window)
    }
    // an element added for a row (layertree.js addAt), picked; the open stacks follow
    function addTo(row, entry) {
        const r = lyr.arranger.addAt(entry, L.addAt(row))
        if (r) lyr.open = L.remapOpen(lyr.open, Theme.arrangeSlot, null, r.put, r.moved)
    }
    // a new empty row after the row's own, picked
    function addRow(row) {
        const at = lyr.arranger.rowPlaceAfter(row.path)
        const r = at ? lyr.arranger.addAt({ type: "panel" }, at) : null
        if (r) lyr.open = L.remapOpen(lyr.open, Theme.arrangeSlot, null, r.put, r.moved)
    }
    // as the remove key: the pick goes
    function remove(row) { if (row.path.length) lyr.arranger.removeItem(row.path) }

    // ---- the drag: past 6 px a press on an item's row takes it; each move
    // previews the place under the pointer (layertree.js zone, dropAt)
    property bool treeDragging: false
    property var dragFrom: null          // { root, path } of the item in flight
    property var treeAt: null            // { path, i } it drops at, or null: back where it was
    property var treeMark: null          // { y, x, inside, top } the mark, in the rows' space
    readonly property bool inFlight: (lyr.treeDragging && !!lyr.arranger && lyr.arranger.dragItem !== null && lyr.arranger.dragDriver === "tree")
                                     || (lyr.shelfOver && !!lyr.arranger && lyr.arranger.dragItem !== null)
    function beginTreeDrag(row) {
        if (row.glyph) return
        const path = lyr.arrangedPath(row)
        if (!path || !path.length) return
        lyr.held = lyr.list
        lyr.arranger.beginDrag(path, null, null, "tree")
        if (lyr.arranger.dragItem === null) { lyr.held = null; return }
        lyr.dragFrom = { root: Theme.arrangeSlot, path: path }
        lyr.treeAt = null; lyr.treeMark = null
        lyr.treeDragging = true
    }
    // the place under `y` for a drag from `from`, marked; returns it or null
    function markAt(y, from) {
        const i = Math.floor(y / lyr.rowH), to = i >= 0 && i < lyr.list.length ? lyr.list[i] : null
        const z = to ? L.zone(y - i * lyr.rowH, lyr.rowH, to.box) : ""
        const at = to ? L.dropAt(from, to, z, to.kids) : null
        lyr.treeAt = at
        lyr.treeMark = at ? { y: i * lyr.rowH + (z === "below" ? lyr.rowH : 0), x: Theme.gap(6) + to.depth * Theme.gap(12),
                              inside: z === "inside", top: i * lyr.rowH } : null
        return at
    }
    function moveTreeDrag(y) {
        const at = lyr.markAt(y, lyr.dragFrom)
        const home = { path: lyr.dragFrom.path.slice(0, -1), i: lyr.dragFrom.path[lyr.dragFrom.path.length - 1] }
        lyr.arranger.previewAt(at || home)
    }
    function endTreeDrag(drop) {
        const from = lyr.dragFrom, at = lyr.treeAt
        // the press still held moves nothing more
        rowsMa.row = null
        lyr.treeDragging = false; lyr.held = null; lyr.dragFrom = null; lyr.treeAt = null; lyr.treeMark = null
        if (lyr.ed) lyr.ed.springAt(null)
        if (!lyr.arranger || lyr.arranger.dragItem === null) return
        if (!drop || !at) { lyr.arranger.cancelDrag(); return }
        const r = lyr.arranger.endDrag()
        // the open stacks follow the edit
        if (r) lyr.open = L.remapOpen(lyr.open, from.root, from.path, r.put, r.moved)
    }
    // Esc in the arranger ends the drag
    Connections {
        target: lyr.arranger
        function onDragItemChanged() {
            if (lyr.arranger.dragItem !== null) return
            if (lyr.treeDragging) lyr.endTreeDrag(false)
            if (lyr.shelfOver) lyr.shelfLeave()
        }
    }

    function toggle(row) {
        const o = Object.assign({}, lyr.open)
        o[row.key] = !row.open
        lyr.open = o
    }
    // the marks and the pick at each undo step, by document (layertree.js remember):
    // an Undo or Redo puts back those that went with what it brings back
    property var memo: new Map()
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onStepping() {
            const ar = lyr.arranger
            if (ar) L.remember(lyr.memo, ar.roots, lyr.open, Theme.arrangeSlot, typeof ar.pickBefore === "string" ? ar.pickBefore : ar.picked)
        }
        function onStepped() { lyr.recallOpen() }
    }
    function recallOpen() {
        if (!lyr.arranger) return
        const o = L.recall(lyr.memo, lyr.arranger.roots, lyr.open)
        if (o !== lyr.open) lyr.open = o
        const p = L.recallPick(lyr.memo, lyr.arranger.roots, Theme.arrangeSlot)
        if (p !== null && p !== lyr.arranger.picked && (!p.length || K.pathOfPick(lyr.arranger.root, p) !== null)) lyr.arranger.setPick(p)
        // the pick opens and scrolls into view in the marks put back
        lyr.revealed = ""
        lyr.reveal()
    }
    // the rows by key: an edit or a pick changes only the rows it touches (layertree.js syncRows)
    ListModel { id: rowModel }
    onListChanged: L.syncRows(rowModel, lyr.list)
    Component.onCompleted: L.syncRows(rowModel, lyr.list)
    // the picked row opened to and scrolled into view, once per pick, slot or place
    property string revealed: ""
    function reveal() {
        const path = lyr.arranger ? lyr.arranger.pickedPath : null
        const key = lyr.keyOfPick(path, ThemeEdit.inGlyph, ThemeEdit.glyph)
        const at = Theme.arrangeSlot + "|" + (lyr.arranger ? lyr.arranger.picked : "") + "|" + key
        if (at === lyr.revealed) return
        lyr.revealed = at
        if (!path) return
        const o = L.reveal(lyr.open, Theme.arrangeSlot, path, key !== L.rowKey(Theme.arrangeSlot, path))
        if (o !== lyr.open) lyr.open = o
        const i = lyr.list.findIndex(r => r.key === key)
        if (i < 0) return
        const top = i * lyr.rowH, max = Math.max(0, lyr.list.length * lyr.rowH + Theme.gap(12) - flick.height)
        if (top < lyr.contentY) lyr.contentY = Math.min(top, max)
        else if (top + lyr.rowH > lyr.contentY + flick.height) lyr.contentY = Math.min(top + lyr.rowH - flick.height, max)
    }
    // the arranger's path is read after it follows the pick, the slot or the document
    Connections {
        target: lyr.arranger
        function onPickedPathChanged() { lyr.reveal() }
    }
    onPickedKeyChanged: lyr.reveal()
    property int hoverIndex: rowsMa.containsMouse ? Math.floor(rowsMa.mouseY / lyr.rowH) : -1

    // ---- a shelf element dragged across windows: a row of the arranged bar takes it, previewed on the bar
    property bool shelfOver: false
    function shelfEnter(entry, y) {
        if (!lyr.arranger || !entry || !lyr.arranger.dndEnter(entry)) return false
        lyr.held = lyr.list
        lyr.shelfOver = true
        lyr.shelfMove(y)
        return true
    }
    // a shelf element's from: no path, so only the arranged root's rows take it
    function shelfMove(y) { if (lyr.shelfOver) lyr.arranger.previewAt(lyr.markAt(y, { root: Theme.arrangeSlot, path: null })) }
    function shelfLeave() {
        lyr.shelfOver = false; lyr.held = null; lyr.treeAt = null; lyr.treeMark = null
    }
    Binding { target: lyr.arranger; property: "treeKeys"; value: keys; when: !!lyr.arranger }

    Flickable {
        id: flick
        objectName: "layersRows"
        y: head.height
        width: lyr.width; height: lyr.height - head.height
        contentHeight: lyr.list.length * lyr.rowH + Theme.gap(12)
        clip: true
        boundsBehavior: Flickable.StopAtBounds

        Item {
            id: body
            width: lyr.width
            Repeater {
                model: rowModel
                Item {
                    id: row
                    required property int index
                    required property string key
                    required property int depth
                    required property string label
                    required property bool box
                    required property int kids
                    required property bool open
                    required property bool hidden
                    required property bool hides
                    required property string glyph
                    readonly property bool picked: row.key === lyr.pickedKey
                    objectName: "layer:" + row.key
                    y: row.index * lyr.rowH
                    width: body.width; height: lyr.rowH
                    Surface {
                        anchors.fill: parent
                        radius: Theme.radii.small
                        visible: row.picked || lyr.hoverIndex === row.index
                        role: row.picked ? "selected" : "hover"
                    }
                    InkText {
                        id: tri
                        objectName: "open:" + row.key
                        x: Theme.gap(6) + row.depth * Theme.gap(12)
                        width: Theme.gap(12)
                        anchors.verticalCenter: parent.verticalCenter
                        visible: row.kids > 0
                        text: Theme.mark(row.open ? "open" : "closed")
                        ink: Theme.selInk("textDim", row.picked)
                        font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                        MouseArea {
                            anchors.fill: parent
                            anchors.margins: -Theme.gap(3)
                            onClicked: lyr.toggle(lyr.list[row.index])
                        }
                    }
                    Icon {
                        id: glyphMark
                        objectName: "glyphMark:" + row.key
                        visible: row.glyph.length > 0
                        anchors.left: tri.right; anchors.leftMargin: visible ? Theme.gap(2) : 0
                        anchors.verticalCenter: parent.verticalCenter
                        width: visible ? size : 0
                        name: row.glyph; size: Theme.glyph(12)
                        ink: Theme.selInk(row.hidden ? "textDim" : "text", row.picked)
                    }
                    InkText {
                        objectName: "layerLabel"
                        anchors.left: glyphMark.right; anchors.leftMargin: Theme.gap(2)
                        // a row without an eye runs to the edge
                        anchors.right: eyeMark.visible ? eyeMark.left : parent.right
                        anchors.rightMargin: eyeMark.visible ? Theme.gap(4) : Theme.gap(6)
                        anchors.verticalCenter: parent.verticalCenter
                        text: row.label
                        ink: Theme.selInk(row.hidden ? "textDim" : "text", row.picked)
                        elide: Text.ElideRight
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    InkText {
                        id: eyeMark
                        objectName: "eye:" + row.key
                        // a root has no eye, nor a glyph; depth 0 is a root
                        visible: row.depth > 0 && !row.glyph
                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(6)
                        anchors.verticalCenter: parent.verticalCenter
                        // sized by its own text: a width bound to implicitWidth loops when a hidden
                        // row's text is laid out late, as it shows
                        text: Theme.mark(row.hides ? "hidden" : "shown")
                        ink: Theme.selInk(row.hidden ? "textDim" : "text", row.picked)
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        MouseArea {
                            anchors.fill: parent
                            anchors.margins: -Theme.gap(3)
                            enabled: eyeMark.visible
                            onClicked: lyr.eye(lyr.list[row.index])
                        }
                    }
                }
            }
        }
        // presses, drags and double-clicks on the rows: one area under them, so a
        // slot switch that rebuilds the rows keeps the press
        MouseArea {
            id: rowsMa
            z: -1
            width: lyr.width; height: Math.max(flick.height, lyr.list.length * lyr.rowH)
            hoverEnabled: true
            preventStealing: true
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            property var row: null
            property real px: 0
            property real py: 0
            function rowAt(y) { const i = Math.floor(y / lyr.rowH); return i >= 0 && i < lyr.list.length ? lyr.list[i] : null }
            onPressed: (m) => {
                keys.forceActiveFocus()
                if (m.button === Qt.RightButton) {
                    if (lyr.treeDragging) return
                    row = null
                    const r = rowAt(m.y)
                    if (r) lyr.pickRow(r)
                    return
                }
                row = rowAt(m.y); px = m.x; py = m.y
                if (row) lyr.pickRow(row)
            }
            // the menu opens on the click, as melo's other right-clicks do
            onClicked: (m) => {
                if (m.button !== Qt.RightButton || lyr.treeDragging) return
                const r = rowAt(m.y), p = rowsMa.mapToItem(null, m.x, m.y)
                if (r) lyr.openMenu(r, p.x, p.y)
            }
            onPositionChanged: (m) => {
                if (!pressed || !row) return
                if (!lyr.treeDragging) {
                    if (!row.path.length || Math.abs(m.x - px) + Math.abs(m.y - py) < 6) return
                    lyr.beginTreeDrag(row)
                    if (!lyr.treeDragging) { row = null; return }
                }
                // a place only under the shown rows: elsewhere it goes back where it was
                const v = rowsMa.mapToItem(flick, m.x, m.y)
                const over = v.x >= 0 && v.x < flick.width && v.y >= 0 && v.y < flick.height
                if (lyr.arranger.dragItem !== null) lyr.moveTreeDrag(over ? m.y : -1)
                // pinned, the tree stays shown whatever panel a held rail icon opens
                if (lyr.ed && ThemeEdit.pinned) lyr.ed.springAt(rowsMa.mapToItem(null, m.x, m.y))
            }
            onReleased: (m) => { if (m.button === Qt.RightButton) return; row = null; if (lyr.treeDragging) lyr.endTreeDrag(true) }
            onCanceled: { row = null; if (lyr.treeDragging) lyr.endTreeDrag(false) }
            onDoubleClicked: (m) => {
                if (m.button !== Qt.LeftButton) return
                const r = rowAt(m.y)
                if (r && r.box) lyr.rename(r)
                else if (r) lyr.drill(r)
            }
        }
        DropArea {
            id: shelfDrop
            width: lyr.width; height: Math.max(flick.height, lyr.list.length * lyr.rowH)
            keys: ["application/x-melo-bar-element"]
            onEntered: (drag) => {
                let entry = null
                try { entry = JSON.parse(drag.getDataAsString("application/x-melo-bar-element")) } catch (e) { entry = null }
                if (!lyr.shelfEnter(entry, drag.y)) drag.accepted = false
            }
            onPositionChanged: (drag) => lyr.shelfMove(drag.y)
            onExited: { lyr.shelfLeave(); if (lyr.arranger) lyr.arranger.dndExit() }
            onDropped: (drop) => {
                drop.accept(Qt.CopyAction)
                lyr.shelfLeave()
                const r = lyr.arranger ? lyr.arranger.dndDrop() : null
                if (r) lyr.open = L.remapOpen(lyr.open, Theme.arrangeSlot, null, r.put, r.moved)
            }
        }

        // ---- where the drag lands: a line between rows at the target's depth, or the stack it goes into outlined
        Rectangle {
            objectName: "treeLine"
            readonly property var mk: lyr.treeMark
            visible: lyr.inFlight && mk !== null && !mk.inside
            x: mk ? mk.x : 0; y: mk ? mk.y - 1 : 0
            width: mk ? lyr.width - mk.x - Theme.gap(6) : 0; height: 2
            color: Theme.accent
        }
        Shape {
            objectName: "treeInside"
            readonly property var mk: lyr.treeMark
            visible: lyr.inFlight && mk !== null && mk.inside
            x: Theme.gap(2); y: mk ? mk.top + 1 : 0
            width: lyr.width - Theme.gap(4); height: lyr.rowH - 2
            ShapePath {
                strokeColor: Theme.accent
                strokeWidth: 1
                strokeStyle: ShapePath.DashLine
                dashPattern: [3, 3]
                fillColor: "transparent"
                startX: 0.5; startY: 0.5
                PathLine { x: lyr.width - Theme.gap(4) - 0.5; y: 0.5 }
                PathLine { x: lyr.width - Theme.gap(4) - 0.5; y: lyr.rowH - 2.5 }
                PathLine { x: 0.5; y: lyr.rowH - 2.5 }
                PathLine { x: 0.5; y: 0.5 }
            }
        }
        // the tree's keys: the arranger's, melo's bare-key shortcuts held off while it has them
        Item {
            id: keys
            objectName: "layerKeys"
            Keys.onPressed: (e) => e.accepted = !!lyr.arranger && lyr.arranger.keyPress(e, true)
        }
    }
}
