import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "elements.js" as E
import "reach.js" as Reach
import "pick.js" as PickJs
import "findindex.js" as FindIdx
import "../shortcuts.js" as SC
import "../bararrange.js" as B
import "editorwin.js" as W

MeloWindow {
    id: ed
    objectName: "themeEditor"
    heading: "Theme editor"
    title: "melo theme editor"
    themeScope: "editor"
    flags: Qt.Dialog | Qt.FramelessWindowHint
    modality: Qt.NonModal
    resizable: true
    width: Theme.sp(380)
    height: Theme.sp(640)
    minimumWidth: ed.wide ? W.widthFor(Theme.sp(320), ed.column, true) : Theme.sp(320)
    minimumHeight: Theme.sp(360)
    property var hostWindow: null
    property var openSample: null
    property string notice: ""
    property int importTicket: 0
    property string importPath: ""
    readonly property string importLabel: !importTicket ? ""
        : ThemeBackend.importTicket === importTicket && ThemeBackend.importTotal > 0
          ? "Importing… " + ThemeBackend.importDone + "/" + ThemeBackend.importTotal : "Importing…"
    onImportLabelChanged: if (importTicket) { noticeTimer.stop(); ed.notice = importLabel }
    property var arranger: null
    readonly property string slot: Theme.arrangeSlot
    function slotFromPick() { const s = PickJs.slotOf(ThemeEdit.item); if (s.length) Theme.arrangeSlot = s }
    Component.onCompleted: { ThemeEdit.recall(); slotFromPick() }

    readonly property real column: Theme.sp(220)
    property bool wide: false
    function fitPin() {
        if (ThemeEdit.pinned === ed.wide) return
        if (ThemeEdit.pinned) { ed.width = W.widthFor(ed.width, ed.column, true); ed.wide = true }
        else { ed.wide = false; ed.width = W.widthFor(ed.width, ed.column, false) }
    }
    Connections { target: ThemeEdit; function onPinnedChanged() { ed.fitPin() } }
    function springAt(p) { const q = p ? rail.mapFromItem(null, p.x, p.y) : null; rail.springOver(q ? rail.idAt(q.x, q.y) : "") }
    onCloseRequested: { if (arranger) arranger.cancelDrag(); ThemeEdit.open = false }
    onVisibleChanged: {
        if (!visible && arranger) arranger.cancelDrag()
        if (!visible && importTicket) { ThemeBackend.cancelImport(importTicket); importTicket = 0; notice = "" }
        ThemeEdit.open = visible
        if (!visible) placesItem.close()
        if (!visible && typeof ThemeBackend !== "undefined") ThemeBackend.recordAdvanced = false
        if (typeof PickBridge !== "undefined") PickBridge.editor = visible ? ed : null
        if (!visible && typeof PickBridge !== "undefined") PickBridge.active = false
    }
    readonly property bool arrangeNow: ed.visible && (ThemeEdit.panel === "layout"
                                                      || (typeof PickBridge !== "undefined" && PickBridge.active))
    onArrangeNowChanged: {
        if (!ed.arrangeNow && ed.arranger) ed.arranger.cancelDrag()
        Theme.arranging = ed.arrangeNow
    }

    property bool sizing: false
    function restoreSize() {
        const st = ThemeEdit.store
        const sz = W.sizeFor(st ? st.uiGet("editorSize", null) : null, Theme.sp(380), Theme.sp(640),
                             Theme.sp(320), ed.minimumHeight, ed.screen ? ed.screen.desktopAvailableWidth : 0,
                             ed.screen ? ed.screen.desktopAvailableHeight : 0)
        ed.sizing = true
        if (ed.wide) { ed.wide = false }
        ed.width = sz.w
        ed.height = sz.h
        ed.fitPin()
        ed.sizing = false
    }
    function saveSize() {
        const st = ThemeEdit.store
        if (!st || !ed.visible) return
        const sz = { w: Math.round(ed.wide ? W.widthFor(ed.width, ed.column, false) : ed.width), h: Math.round(ed.height) }
        const was = st.uiGet("editorSize", null)
        if (!was || was.w !== sz.w || was.h !== sz.h) st.uiSet("editorSize", sz)
    }
    Timer { id: sizeSave; interval: 400; onTriggered: ed.saveSize() }
    onWidthChanged: if (ed.visible && !ed.sizing) sizeSave.restart()
    onHeightChanged: if (ed.visible && !ed.sizing) sizeSave.restart()

    function openBeside(pickNow, bar) {
        ed.restoreSize()
        if (bar) {
            x = bar.x + bar.width - width
            y = Math.max(0, bar.y - height - 8)
        } else if (hostWindow) {
            x = hostWindow.x + hostWindow.width + 8
            y = hostWindow.y
        }
        openWindow()
        if (pickNow && typeof PickBridge !== "undefined") PickBridge.active = true
    }
    function say(text) { ed.notice = text; noticeTimer.restart() }
    Connections { target: ed.arranger; function onNoticed(text) { ed.say(text) } }
    Binding { target: ed.arranger; property: "editorKeys"; value: B.holdsKeys(ed.activeFocusItem, deck); when: !!ed.arranger }
    Timer { id: noticeTimer; interval: 4000; onTriggered: ed.notice = "" }

    readonly property var names: typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeNames : ({})
    readonly property string baseNode: Reach.baseNode(ThemeEdit.nodeOf(ThemeEdit.role))
    readonly property string node: ThemeEdit.stateName.length ? ed.baseNode + ":" + ThemeEdit.stateName
                                                              : ThemeEdit.nodeOf(ThemeEdit.role)
    readonly property var chain: ThemeEdit.scopes
    readonly property var reaches: ThemeEdit.role.length ? Reach.options(ed.baseNode, ed.chain, ThemeEdit.scopeLabels) : []
    readonly property var reach: ed.reaches.length ? ed.reaches[Math.min(ThemeEdit.reachIndex, ed.reaches.length - 1)]
                                                   : ({ label: "", scope: "", everything: false })
    readonly property string surfaceNode: Reach.baseNode(ThemeEdit.nodeOf(ThemeEdit.surfaceRole))
    readonly property string elementId: ThemeEdit.element.length ? ThemeEdit.element : ThemeEdit.role.length ? "" : "theme"
    property var findOptions: []
    property var found: ({})
    property var findBy: ({})
    property var seen: ({ elements: {}, glyphs: {}, bars: {}, ground: null })
    property var findModel: null
    property var findStatics: []
    function buildFind() {
        if (!ed.findModel) {
            ed.findModel = FindIdx.model(Theme.tree, (r) => ThemeEdit.nodeOf(r), Theme.glyphNames)
            ed.findStatics = FindIdx.statics(ed.findModel)
        }
        const m = ed.findModel
        const groups = ({}), order = [], seen = { elements: {}, glyphs: {}, bars: {}, ground: null }
        for (let h = 0; h < ThemeEdit.hosts.length; ++h) {
            const host = ThemeEdit.hosts[h]
            if (host.editorOwned || !host.scene) continue
            if (!seen.ground && host.win === ed.hostWindow) seen.ground = { item: ThemeEdit.groundOf(host.scene), win: host.win }
            const visit = (it, up) => {
                if (!it.visible || it.opacity <= 0 || it === host) return
                const own = it.themeScope
                const sc = own ? [String(own)].concat(up) : up
                if (ThemeEdit.isKind(it) && host.onScreen(it)) {
                    const role = ThemeEdit.roleOf(it)
                    const key = role + "@" + (sc[0] || "")
                    let g = groups[key]
                    if (g === undefined) {
                        const el = PickJs.elementItem(it), name = el ? PickJs.ownElement(el) : ""
                        if (name.length && !seen.elements[name]) seen.elements[name] = { item: el, win: host.win }
                        if (sc[0] && sc[0].indexOf("bar.") === 0 && !seen.bars[sc[0].slice(4)]) seen.bars[sc[0].slice(4)] = { item: it, win: host.win }
                        g = groups[key] = { role: role, scope: sc[0] || "", scopes: sc.slice(0, 16), labels: ThemeEdit.labelsOf(it), items: [], win: host.win,
                                            element: name, edgeItem: null, ink: ThemeEdit.isInk(it) }
                        order.push(key)
                    }
                    g.items.push(it)
                    if (!g.edgeItem && !g.ink && it.borderWidth > 0) g.edgeItem = it
                    if (g.ink && typeof it.name === "string" && !seen.glyphs[it.name] && ThemeEdit.isGlyph(it)) seen.glyphs[it.name] = { item: it, win: host.win }
                }
                if (it.clip && !host.onScreen(it)) return
                const kids = it.children
                for (let i = 0; i < kids.length; ++i) visit(kids[i], sc)
            }
            const top = Theme.scopeName(host.scene)
            visit(host.scene, top && !host.scene.themeScope ? [top] : [])
        }
        ed.found = groups
        ed.seen = seen
        const kinds = order.map(k => {
            const g = groups[k], node = ThemeEdit.nodeOf(g.role)
            const where = g.scopes.filter(s => s !== "window").slice(0, 2).reverse().map(s => Reach.scopeWords(s, g.labels)[0]).join(" " + Theme.mark("forward") + " ")
            return Object.assign({ key: k, role: g.role, label: Reach.kindWords(node)[0], where: where, count: g.items.length,
                                   element: g.element, scopes: g.scopes.join(" ") }, FindIdx.parts(m, g.role, g.edgeItem !== null))
        })
        const opts = FindIdx.merge(ed.findStatics, FindIdx.screen(m, kinds))
        const by = ({})
        for (const o of opts) by[o.value] = o
        ed.findBy = by
        ed.findOptions = opts
    }
    function outlineFound(v) {
        const o = ed.findBy[v], g = o && o.go.kind === "item" ? ed.found[o.go.key] : undefined
        ThemeEdit.outlineRoles = g ? [g.role] : o && o.go.kind === "role" ? [o.go.role] : []
        ThemeEdit.outlineScope = g ? g.scope : ""
    }
    function elementAt(id) {
        if (id === "window") return ed.seen.ground
        return id.length ? ed.seen.elements[id] || null : null
    }
    property string revealName: ""
    Timer { id: revealTimer; interval: 50; onTriggered: ThemeEdit.showRow(ed.revealName) }
    function showIn(panel, row) {
        if (ThemeEdit.panel !== panel && !(panel === "layers" && ThemeEdit.pinned)) ThemeEdit.choose(panel)
        ed.revealName = row || ""
        if (ed.revealName.length) revealTimer.restart()
    }
    function pickFound(v) {
        const o = ed.findBy[v]
        ThemeEdit.outlineRoles = []
        if (!o) return
        const go = o.go
        if (go.kind === "theme") { ThemeEdit.clear(); ed.showIn("look", ""); return }
        if (go.kind === "item") {
            const g = ed.found[go.key]
            if (!g || !g.items.length) return
            ThemeEdit.pick(go.edge === true && g.edgeItem ? g.edgeItem : g.items[0], g.win, go.edge === true)
            if (go.state) ThemeEdit.stateName = go.state
            ed.showIn("look", go.reveal)
            return
        }
        if (go.kind === "role" || go.kind === "element") {
            const at = ed.elementAt(go.element || "")
            if (go.kind === "role") ThemeEdit.pickRole(go.role, at ? at.item : null, at ? at.win : null, go.part)
            else if (at) ThemeEdit.pick(at.item, at.win)
            else ThemeEdit.clear()
            if (!at && go.element) ThemeEdit.element = go.element
            if (go.step) ThemeEdit.typeStep = go.step
            ed.showIn("look", go.reveal)
            return
        }
        if (go.kind === "glyph") {
            const at = ed.seen.glyphs[go.glyph]
            if (at) { ThemeEdit.pick(at.item, at.win, false, true); ed.showIn("look", "rowGlyphLink") }
            else { ThemeEdit.glyph = go.glyph; ed.showIn("glyphs", "") }
            return
        }
        if (go.kind === "bar") {
            const at = ed.seen.bars[go.id]
            if (at) { ThemeEdit.pick(ThemeEdit.groundOf(at.item), at.win); ed.showIn("look", "") }
            else ed.showIn("layout", "")
            return
        }
        ed.showIn(go.panel, go.reveal)
    }
    function afterWrite() { if (ThemeBackend.lastError.length) ed.say(ThemeBackend.lastError) }

    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        editorMenu.openAt(ed, p.x, p.y, rows, from)
    }

    function themeMenu(from) {
        ed.openAt(from, ThemeBackend.themes.map(t => ({ label: t.name, check: t.id === ThemeBackend.activeId,
                                                        act: () => AppearanceDraft.pick(t.id, dlg, null, "editor") })))
    }
    function moreMenu(from) {
        const rows = []
        if (AppearanceDraft.canSave)
            rows.push({ label: "Save", act: () => AppearanceDraft.save() })
        rows.push({ label: "Save as…", act: () => AppearanceDraft.saveAs(dlg, null) })
        if (ThemeBackend.dirty) rows.push({ label: "Discard", act: () => AppearanceDraft.discard(dlg) })
        rows.push({ label: "Export", rule: true, act: () => Portal.saveFile("editor-export", "Export theme",
                                                                      ThemeBackend.activeName + ".melotheme", "Theme", ["*.melotheme"]) })
        rows.push({ label: ed.importTicket ? ed.importLabel : "Import",
                    act: () => { if (!ed.importTicket) Portal.openFile("editor-import", "Import theme", "Theme", ["*.json", "*.melotheme"], false) } })
        ed.openAt(from, rows)
    }
    function exportTo(path) {
        if (!ThemeBackend.exportLive(path)) ed.say(ThemeBackend.lastError.length ? ThemeBackend.lastError : "Could not write " + path + ". Pick another folder.")
        else ed.say("Exported " + ThemeBackend.activeName)
    }
    function importFrom(path) {
        if (ed.importTicket) return
        ed.importPath = path
        ed.importTicket = ThemeBackend.startImport(path)
    }
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onImportFinished(ticket, id) {
            if (ticket !== ed.importTicket) return
            ed.importTicket = 0
            const said = () => ed.say("Imported " + AppearanceDraft.themeName(id))
            said()
            AppearanceDraft.pick(id, dlg, said, "editor")
        }
        function onImportFailed(ticket, error) {
            if (ticket !== ed.importTicket) return
            ed.importTicket = 0
            ed.say(error || "Could not import " + ed.importPath + ".")
        }
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            if (tag === "editor-export" && paths.length) ed.exportTo(paths[0])
            else if (tag === "editor-import" && paths.length) ed.importFrom(paths[0])
        }
    }

    readonly property var menu: editorMenu
    readonly property var picker: pickerItem
    readonly property var tintPicker: tintPickerItem
    readonly property var dlg: dlgItem
    readonly property var effectPicker: effectPickerItem

    TextMetrics { id: editedTm; text: "· Edited"; font.pixelSize: Theme.fs(11); font.family: Theme.fontFamily }

    Item {
        parent: ed.body
        anchors.fill: parent

        Column {
            id: head
            objectName: "editorHeader"
            x: Theme.gap(8); y: Theme.gap(6)
            width: parent.width - Theme.gap(16)
            spacing: Theme.gap(6)
            Item {
                width: parent.width; height: Theme.sp(26)
                SelectHead {
                    id: themeSel
                    objectName: "editorTheme"
                    anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(Theme.sp(150), parent.width - tools.width - Theme.gap(10)
                                                   - (ThemeBackend.dirty ? editedTm.width + Theme.gap(8) : 0))
                    height: Theme.sp(24)
                    label: ThemeBackend.activeName
                    menu: editorMenu
                    onClicked: ed.themeMenu(themeSel)
                }
                InkText {
                    objectName: "editorEdited"
                    anchors.left: themeSel.right; anchors.leftMargin: Theme.gap(4)
                    anchors.right: tools.left; anchors.rightMargin: Theme.gap(4)
                    anchors.verticalCenter: parent.verticalCenter
                    visible: ThemeBackend.dirty
                    text: "· Edited"
                    ink: "textDim"
                    elide: Text.ElideRight
                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                }
                Row {
                    id: tools
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(3)
                    PushButton { objectName: "editorUndo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: Theme.mark("undo"); fontSize: 12
                                 enabled: ThemeBackend.canUndo; onClicked: ThemeBackend.undo() }
                    PushButton { objectName: "editorRedo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: Theme.mark("redo"); fontSize: 12
                                 enabled: ThemeBackend.canRedo; onClicked: ThemeBackend.redo() }
                    PushButton { id: moreBtn; objectName: "editorMore"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: Theme.mark("more"); fontSize: 12
                                 onClicked: ed.moreMenu(moreBtn) }
                    PushButton { objectName: "editorDone"; height: Theme.sp(24); label: "Done"; onClicked: ed.closeRequested() }
                }
            }
            Item {
                width: parent.width; height: Theme.sp(26)
                Row {
                    id: pickTools
                    anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(6)
                    PushButton { objectName: "editorPick"; height: Theme.sp(24); label: "Pick"
                                 active: typeof PickBridge !== "undefined" && PickBridge.active
                                 onClicked: PickBridge.active = !PickBridge.active }
                    MToggle { objectName: "editorKeep"
                              anchors.verticalCenter: parent.verticalCenter
                              checked: typeof PickBridge !== "undefined" && PickBridge.keep
                              onToggled: (v) => PickBridge.keep = v }
                    InkText { anchors.verticalCenter: parent.verticalCenter; text: "Keep"; ink: "textDim"
                              font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                }
                SearchSelect {
                    id: findSel
                    objectName: "editorFind"
                    anchors.left: pickTools.right; anchors.leftMargin: Theme.gap(8)
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    placeholder: "Find"
                    popupHeight: 300
                    options: ed.findOptions
                    onOpening: ed.buildFind()
                    onHighlighted: (v) => ed.outlineFound(v)
                    onPicked: (v) => ed.pickFound(v)
                }
            }
            ARow {
                objectName: "rowRecording"
                visible: ThemeBackend.recordAdvanced && ThemeEdit.panel !== "theme"
                label: "Exceptions"
                value: "Recording · " + ((themePanel.presetOf(ThemeBackend.colourPresets, ThemeBackend.wornColour) || { name: "" }).name)
                controlWidth: stopRec.width
                PushButton {
                    id: stopRec
                    objectName: "advancedStop"
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    height: Theme.sp(22); label: "Stop"; fontSize: 11
                    onClicked: ThemeBackend.recordAdvanced = false
                }
            }
            InkText {
                objectName: "editorNotice"
                visible: ed.notice.length > 0
                width: parent.width
                text: ed.notice
                ink: ed.notice.indexOf("Could not") === 0 || ed.notice.indexOf("Not a") === 0
                     || ed.notice.indexOf("theme version") === 0 || ed.notice.indexOf("Name is") === 0 ? "danger" : "textDim"
                wrapMode: Text.Wrap
                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
            }
        }
        Rule { role: "divider";
            id: headRule
            anchors.top: head.bottom; anchors.topMargin: Theme.gap(6)
            width: parent.width; height: Theme.hairline
        }

        EditorRail {
            id: rail
            anchors.top: headRule.bottom; anchors.left: parent.left; anchors.leftMargin: Theme.gap(4)
            open: ThemeEdit.panel
            pinned: ThemeEdit.pinned
            onChosen: (id) => ThemeEdit.choose(id)
            onSprung: (id) => { if (id !== ThemeEdit.panel && !(id === "layers" && ThemeEdit.pinned)) ThemeEdit.choose(id) }
        }
        Rule { role: "divider";
            id: railRule
            anchors.top: headRule.bottom; anchors.bottom: parent.bottom
            anchors.left: rail.right; anchors.leftMargin: Theme.gap(4)
            width: Theme.hairline
        }
        Item {
            id: deck
            anchors.top: headRule.bottom; anchors.topMargin: Theme.gap(4)
            anchors.left: railRule.right; anchors.right: parent.right; anchors.bottom: parent.bottom
            Item {
                id: layersColumn
                objectName: "layersColumn"
                visible: ThemeEdit.pinned
                x: Theme.gap(4)
                width: ed.column - Theme.gap(8) - Theme.hairline; height: parent.height
            }
            Rule { role: "divider";
                visible: ThemeEdit.pinned
                x: layersColumn.x + layersColumn.width + Theme.gap(4)
                y: -Theme.gap(4); height: parent.height + Theme.gap(4)
                width: Theme.hairline
            }
            Item {
                id: panels
                x: Theme.gap(4) + (ThemeEdit.pinned ? ed.column : 0)
                width: parent.width - x - Theme.gap(6); height: parent.height
                LayersPanel {
                    parent: ThemeEdit.pinned ? layersColumn : panels
                    anchors.fill: parent
                    ed: ed; arranger: ed.arranger
                }
                LookPanel { id: lookPanel; anchors.fill: parent; ed: ed }
                LayoutPanel { anchors.fill: parent; ed: ed }
                GlyphsPanel { id: glyphsPanel; anchors.fill: parent; menu: rowMenuItem }
                ThemePanel { id: themePanel; anchors.fill: parent; ed: ed }
            }
        }
        ChoiceDialog { id: dlgItem; objectName: "editorDialog" }
        EffectPicker { id: effectPickerItem; objectName: "editorEffectPicker" }
        ContextMenu { id: rowMenuItem; objectName: "layersMenu" }

        DropArea {
            id: offBar
            anchors.fill: parent
            keys: ["application/x-melo-bar-item"]
            onEntered: if (ed.arranger) ed.arranger.overEditor = true
            onExited: if (ed.arranger) ed.arranger.overEditor = false
            onDropped: (drop) => { drop.accept(Qt.MoveAction); if (ed.arranger) ed.arranger.endDrag() }
        }
        Rectangle {
            objectName: "removeOutline"
            anchors.fill: parent
            z: 40
            visible: !!ed.arranger && ed.arranger.overEditor && ed.arranger.dragFrom !== null
            color: "transparent"
            border.width: 2
            border.color: Theme.danger
        }
    }
    function affectedRoles() {
        if (!ThemeEdit.role.length || ed.reach.everything) return []
        const parents = ThemeBackend.nodeParents, names = ed.names
        const ids = {}
        for (const r in names) ids[String(names[r])] = r
        const chainOf = (n) => {
            const out = ids[n] !== undefined ? Theme.chainOf(ids[n]).map(r => String(names[r])) : [n]
            for (let x = parents[out[out.length - 1]]; x && out.length < 32; x = parents[x]) out.push(x)
            return out
        }
        const out = []
        for (const r in names) {
            const n = String(names[r])
            const ch = chainOf(n)
            const target = Reach.membersOf(ed.node).find(m => ch.indexOf(m) >= 0)
            if (target === undefined) continue
            const above = chainOf(target)
            if (n !== target) {
                const from = String(ThemeBackend.nodeValue(n, ed.reach.scope, "", ed.chain).from || "")
                let k = from.split("@")[0].split("::")[0]
                k = names[k] !== undefined ? String(names[k]) : k
                if (k.length && above.indexOf(k) < 0) continue
            }
            out.push(r)
        }
        return out
    }
    function updateSelection() {
        ThemeEdit.selAll = ed.visible && ThemeEdit.role.length > 0 && ed.reach.everything
        ThemeEdit.selRoles = ed.visible ? ed.affectedRoles() : []
        ThemeEdit.selScope = ed.reach.scope
        ThemeEdit.selGen++
    }
    Timer { id: selTimer; interval: 150; onTriggered: ed.updateSelection() }
    onNodeChanged: selTimer.restart()
    onReachChanged: selTimer.restart()
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onRevisionChanged() { if (ThemeEdit.role.length) selTimer.restart() }
    }
    Connections {
        target: ThemeEdit
        function onPickGenChanged() {
            selTimer.restart()
            ed.slotFromPick()
            if (ThemeEdit.pendingTint.length && ThemeEdit.role.length) {
                const t = ThemeEdit.pendingTint
                ThemeEdit.pendingTint = ""
                const sel = Reach.selectorFor(ed.node, ({ everything: false }), "")
                const slots = ThemeBackend.nodeValue(ed.node, "", "", ed.chain).slots || []
                if (slots.length && slots.every(s => s.grey))
                    for (let i = 0; i < slots.length; ++i) ThemeBackend.assignNodeTint(sel, "", "", t, i, ed.chain)
                else ThemeBackend.assignNodeTint(sel, "", "", t, -1, ed.chain)
                ed.say(lookPanel.tintName(t) + " · " + Reach.kindWords(ed.node)[0])
            }
        }
        function onReachIndexChanged() { selTimer.restart() }
    }

    DropMenu { id: editorMenu }
    function menuWindow() { return editorMenu }
    readonly property var rowMenu: rowMenuItem
    readonly property var glyphRows: glyphsPanel.rows
    Connections {
        target: glyphsPanel.rows
        function onErrorsChanged() { const r = glyphsPanel.rows, e = r.errors[r.importFor]; if (e && ThemeEdit.panel !== "glyphs") ed.say(e) }
    }
    DropMenu { id: addMenuItem; objectName: "layersAdd"; maxRows: 0; onVisibleChanged: if (!visible) rowMenuItem.subGone() }
    readonly property var addMenu: addMenuItem
    function openAdd(gx, gy, rows) { addMenuItem.openAt(ed, gx - ed.x, gy - ed.y, rows) }
    Connections { target: rowMenuItem; function onSubClosed() { addMenuItem.close() } }
    function pickerWindow() { return pickerItem }
    PlacesWindow { id: placesItem; objectName: "editorPlaces"; transientParent: ed; editor: ed }
    function openPlaces(t) { placesItem.openFor(t) }
    function placesWindow() { return placesItem }
    ColorPicker { id: pickerItem; objectName: "editorPicker"; transientParent: ed; peer: tintPickerItem }
    ColorPicker { id: tintPickerItem; objectName: "editorTintPicker"; single: true; transientParent: ed; peer: pickerItem }
    function tintPickerWindow() { return tintPickerItem }

    readonly property var keyBinds: hostWindow && hostWindow.sc ? hostWindow.sc : SC.merged(null)
    readonly property bool dragging: !!ed.arranger && ed.arranger.dragItem !== null
    Shortcut { sequence: SC.toQt(ed.keyBinds.editUndo || ""); enabled: !!ed.keyBinds.editUndo && !ed.dragging; onActivated: ThemeBackend.undo() }
    Shortcut { sequence: SC.toQt(ed.keyBinds.editRedo || ""); enabled: !!ed.keyBinds.editRedo && !ed.dragging; onActivated: ThemeBackend.redo() }
    escCloses: false
    Shortcut { sequence: "Escape"; enabled: !dlgItem.visible && !rowMenuItem.visible && ed.contentItem.focus && !(ed.arranger && ed.arranger.dragItem !== null); onActivated: { if (PickBridge.active) PickBridge.active = false; else ed.closeRequested() } }
}
