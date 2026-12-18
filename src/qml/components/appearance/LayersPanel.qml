import QtQuick
import QtQuick.Shapes
import ".."
import "../.."
import "layertree.js" as L
import "../barkeys.js" as K
import "../stackedit.js" as S
import "../shortcuts.js" as SC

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

    property var open: ({})
    readonly property real rowH: Theme.ctl(24)
    property var held: null
    readonly property var list: lyr.held !== null ? lyr.held
                              : lyr.arranger && lyr.arranger.roots ? L.rows(lyr.arranger.roots, lyr.open, lyr.arranger.labelOf, lyr.glyphsOf) : []
    function glyphsOf(c) { return L.glyphsOf(c, Theme.glyphNames) }
    readonly property string pickedKey: lyr.keyOfPick(lyr.arranger ? lyr.arranger.pickedPath : null, ThemeEdit.inGlyph, ThemeEdit.glyph)
    function keyOfPick(path, inGlyph, glyph) {
        if (!path) return ""
        const k = L.rowKey(Theme.arrangeSlot, path)
        return inGlyph && path.length ? L.glyphKey(k, glyph) : k
    }

    function pickRow(row) {
        if (!lyr.arranger) return
        const r = (lyr.arranger.roots || []).find(x => x.id === row.root)
        const key = K.pickAt(r ? r.doc : lyr.arranger.root, row.path)
        if (Theme.arrangeSlot !== row.root) Theme.arrangeSlot = row.root
        lyr.arranger.setPick(key)
        if (row.glyph && lyr.arranger.pickGlyph) lyr.arranger.pickGlyph(row.glyph)
    }
    function drill(row) {
        if (row.box || !row.kids || row.glyph || !lyr.arranger || !lyr.arranger.pickGlyph) return
        if (!row.open) lyr.toggle(row)
        lyr.pickRow(row)
        lyr.arranger.pickGlyph("")
    }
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
    function rename(row) {
        if (!lyr.arranger || !row.box || !row.path.length || !lyr.ed) return
        const path = lyr.arrangedPath(row), it = path ? S.itemAt(lyr.arranger.root, path) : null
        if (!it) return
        const slot = Theme.arrangeSlot, key = K.pickAt(lyr.arranger.root, path)
        lyr.ed.dlg.prompt("Rename", L.stackName(it), name => {
            keys.forceActiveFocus()
            if (name === null || !lyr.arranger || Theme.arrangeSlot !== slot) return
            const at = K.pathOfPick(lyr.arranger.root, key)
            if (at !== null && at.length) lyr.arranger.setName(at, name)
        })
    }

    function menuRowNow(slot, key) {
        if (!lyr.arranger || Theme.arrangeSlot !== slot) return null
        const path = K.pathOfPick(lyr.arranger.root, key)
        if (path === null) return null
        return lyr.list.find(r => r.key === L.rowKey(slot, path)) || null
    }
    function menuActs(row) {
        if (row.glyph) return lyr.glyphActs(row)
        const ar = lyr.arranger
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
            const g = L.MENU_GROUPS[e]
            a.rule = group >= 0 && g !== group
            group = g
            acts.push(a)
        }
        return acts
    }
    function glyphActs(row) {
        const gr = lyr.ed ? lyr.ed.glyphRows : null, n = row.glyph
        if (!gr) return []
        return L.menuFor(row, false, gr.hasOwn(n)).map(e => e === "import"
            ? { label: "Import…", act: () => gr.startImport(n) }
            : { label: "Built-in", act: () => gr.setGlyph(n, undefined) })
    }
    function openMenu(row, wx, wy) {
        if (!lyr.arranger || !lyr.ed || !lyr.ed.rowMenu) return
        const acts = lyr.menuActs(row)
        if (acts.length) lyr.ed.rowMenu.open(wx, wy, acts, lyr.Window.window)
    }
    function addTo(row, entry) {
        const r = lyr.arranger.addAt(entry, L.addAt(row))
        if (r) lyr.open = L.remapOpen(lyr.open, Theme.arrangeSlot, null, r.put, r.moved)
    }
    function addRow(row) {
        const at = lyr.arranger.rowPlaceAfter(row.path)
        const r = at ? lyr.arranger.addAt({ type: "panel" }, at) : null
        if (r) lyr.open = L.remapOpen(lyr.open, Theme.arrangeSlot, null, r.put, r.moved)
    }
    function remove(row) { if (row.path.length) lyr.arranger.removeItem(row.path) }

    property bool treeDragging: false
    property var dragFrom: null
    property var treeAt: null
    property var treeMark: null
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
        rowsMa.row = null
        lyr.treeDragging = false; lyr.held = null; lyr.dragFrom = null; lyr.treeAt = null; lyr.treeMark = null
        if (lyr.ed) lyr.ed.springAt(null)
        if (!lyr.arranger || lyr.arranger.dragItem === null) return
        if (!drop || !at) { lyr.arranger.cancelDrag(); return }
        const r = lyr.arranger.endDrag()
        if (r) lyr.open = L.remapOpen(lyr.open, from.root, from.path, r.put, r.moved)
    }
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
        lyr.revealed = ""
        lyr.reveal()
    }
    ListModel { id: rowModel }
    onListChanged: L.syncRows(rowModel, lyr.list)
    Component.onCompleted: L.syncRows(rowModel, lyr.list)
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
    Connections {
        target: lyr.arranger
        function onPickedPathChanged() { lyr.reveal() }
    }
    onPickedKeyChanged: lyr.reveal()
    property int hoverIndex: rowsMa.containsMouse ? Math.floor(rowsMa.mouseY / lyr.rowH) : -1

    property bool shelfOver: false
    function shelfEnter(entry, y) {
        if (!lyr.arranger || !entry || !lyr.arranger.dndEnter(entry)) return false
        lyr.held = lyr.list
        lyr.shelfOver = true
        lyr.shelfMove(y)
        return true
    }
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
                        visible: row.depth > 0 && !row.glyph
                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(6)
                        anchors.verticalCenter: parent.verticalCenter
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
                const v = rowsMa.mapToItem(flick, m.x, m.y)
                const over = v.x >= 0 && v.x < flick.width && v.y >= 0 && v.y < flick.height
                if (lyr.arranger.dragItem !== null) lyr.moveTreeDrag(over ? m.y : -1)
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
        Item {
            id: keys
            objectName: "layerKeys"
            Keys.onPressed: (e) => e.accepted = !!lyr.arranger && lyr.arranger.keyPress(e, true)
        }
    }
}
