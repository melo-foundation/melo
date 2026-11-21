import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "elements.js" as E
import "reach.js" as Reach
import "pick.js" as PickJs
import "presetrows.js" as PresetRows

// The appearance editor: its own window beside melo. Pick anything in any
// melo window; the rows show where it sits, how far an edit reaches, and its
// parts at that reach.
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
    minimumWidth: Theme.sp(320)
    minimumHeight: Theme.sp(360)
    property var hostWindow: null      // melo's main window, for placing beside it
    property var openSample: null      // fn(kind): shows a sample of a thing that cannot be shown at will
    property string notice: ""
    property string slot: "barMain"     // the player slot the bar rows edit
    // a pick in a player bar edits the slot that bar draws; the pick outlives a closed editor
    function slotFromPick() { const s = PickJs.slotOf(ThemeEdit.item); if (s.length) ed.slot = s }
    Component.onCompleted: slotFromPick()
    property string shiftOpen: ""       // the tint whose shift rows show
    readonly property bool allShifted: { const s = ThemeBackend.allShift; return s.hmode === "set" || s.l !== 0 || s.c !== 1 || s.h % 360 !== 0 }
    onCloseRequested: ThemeEdit.open = false
    onVisibleChanged: {
        ThemeEdit.open = visible
        if (!visible && typeof ThemeBackend !== "undefined") ThemeBackend.recordAdvanced = false
        if (typeof PickBridge !== "undefined") PickBridge.editor = visible ? ed : null
        if (!visible && typeof PickBridge !== "undefined") PickBridge.active = false
    }

    // above a bar window, else beside the host
    function openBeside(pickNow, bar) {
        if (bar) {
            x = bar.x + bar.width - width
            y = Math.max(0, bar.y - height - 8)
        } else if (hostWindow) {
            height = Math.max(minimumHeight, hostWindow.height)
            x = hostWindow.x + hostWindow.width + 8
            y = hostWindow.y
        }
        openWindow()
        if (pickNow && typeof PickBridge !== "undefined") PickBridge.active = true
    }
    function say(text) { ed.notice = text; noticeTimer.restart() }
    Timer { id: noticeTimer; interval: 4000; onTriggered: ed.notice = "" }

    // ---- what is picked, and the reach ----
    readonly property var names: typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeNames : ({})
    readonly property string baseNode: Reach.baseNode(ThemeEdit.nodeOf(ThemeEdit.role))
    // the node edited: the kind at the chosen state
    readonly property string node: ThemeEdit.stateName.length ? ed.baseNode + ":" + ThemeEdit.stateName
                                                              : ThemeEdit.nodeOf(ThemeEdit.role)
    readonly property var chain: ThemeEdit.scopes
    readonly property var reaches: ThemeEdit.role.length ? Reach.options(ed.baseNode, ed.chain, ThemeEdit.scopeLabels) : []
    readonly property var reach: ed.reaches.length ? ed.reaches[Math.min(ThemeEdit.reachIndex, ed.reaches.length - 1)]
                                                   : ({ label: "", scope: "", everything: false })
    readonly property string surfaceNode: Reach.baseNode(ThemeEdit.nodeOf(ThemeEdit.surfaceRole))
    // the element whose rows show: nothing picked is the whole theme
    readonly property string elementId: ThemeEdit.element.length ? ThemeEdit.element : ThemeEdit.role.length ? "" : "theme"
    // the states this kind has, from the tree: Rest first
    readonly property var states: {
        const out = [""]
        const parents = typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeParents : ({})
        for (const n in parents)
            if (n.indexOf(ed.baseNode + ":") === 0 && n.slice(ed.baseNode.length + 1).indexOf(":") < 0)
                out.push(n.slice(ed.baseNode.length + 1))
        return out
    }
    function crumbList() { return ThemeEdit.role.length ? Reach.crumbs(ed.node, ed.chain, ThemeEdit.scopeLabels) : [] }
    function stateLabel(s) { return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : "Rest" }

    // the part rows, by what is picked: a surface's face and edge, words' ink
    // over the surface they sit on; Everything shows the classes
    readonly property var partRows: {
        if (!ThemeEdit.role.length) return []
        if (ed.reach.everything)
            return [{ l: "Face", node: "Surface", part: "face" }, { l: "Edge", node: "Line", part: "edge" },
                    { l: "Ink", node: "Ink", part: "ink" }]
        const out = []
        // an edge row only where the surface draws one
        const s = ThemeEdit.surfaceItem
        const edged = s !== null && s.borderWidth > 0
        if (ThemeEdit.part === "edge" && edged) {
            out.push({ l: "Edge", node: ed.node, part: "edge" })
            out.push({ l: "Face", node: ed.node, part: "face" })
        } else if (ThemeEdit.part !== "ink") {
            out.push({ l: "Face", node: ed.node, part: "face" })
            if (edged) out.push({ l: "Edge", node: ed.node, part: "edge" })
        } else {
            out.push({ l: "Ink", node: ed.node, part: "ink" })
            if (ed.surfaceNode.length) {
                out.push({ l: "Face", node: ed.surfaceNode, part: "face" })
                if (edged) out.push({ l: "Edge", node: ed.surfaceNode, part: "edge" })
            }
        }
        return out
    }
    // a row's reach: Everything writes the class, at the scope, as is
    function rowReach(row) { return ed.reach.everything ? ({ label: ed.reach.label, scope: ed.reach.scope, everything: false }) : ed.reach }
    function tintName(id) {
        if (!id) return ""
        const ts = ThemeBackend.tints
        for (let i = 0; i < ts.length; ++i) if (ts[i].id === id) return String(ts[i].name)
        return id
    }
    // what a part shows at the reach: {colour, grey, tint, from, set}
    function valueOf(row) {
        const dep = ThemeBackend.revision
        return Reach.value(ThemeBackend, row.node, ed.rowReach(row), row.part, ed.chain)
    }
    // the component's own edge, when no node names one
    function componentEdge() {
        const s = ThemeEdit.surfaceItem
        if (!s || !s.borderRole || !s.borderRole.length) return ""
        return Theme.roleColour(Theme.edgeOf(s.role, s, s.borderRole)).toString()
    }

    // ---- writes ----
    function setColour(row, c) { Reach.setColour(ThemeBackend, row.node, ed.rowReach(row), row.part, String(c), ed.chain); ed.afterWrite() }
    function assignRow(row, t, slot) { Reach.assign(ThemeBackend, row.node, ed.rowReach(row), row.part, t, slot, ed.chain); ed.afterWrite() }
    function unassignRow(row, slot) { Reach.unassign(ThemeBackend, row.node, ed.rowReach(row), row.part, slot, ed.chain); ed.afterWrite() }
    function setOffset(row, slot, key, value) {
        const o = ({}); o[key] = value
        Reach.setOffsets(ThemeBackend, row.node, ed.rowReach(row), row.part, slot, o, ed.chain); ed.afterWrite()
    }
    // the first slot of a part that follows a tint, or -1
    function tintedSlot(v) {
        const sl = v.slots || []
        for (let i = 0; i < sl.length; ++i) if (sl[i].ref !== undefined) return i
        return -1
    }
    function resetRow(row) { Reach.reset(ThemeBackend, row.node, ed.rowReach(row), row.part); ed.afterWrite() }
    function pushUp(row) {
        const to = Reach.nextOut(ed.rowReach(row), ed.chain)
        if (to === null) return
        ThemeBackend.pushUpNode(Reach.selectorFor(row.node, ed.rowReach(row), row.part), ed.rowReach(row).scope,
                                row.part === "edge" ? "edge" : "", to)
        ed.afterWrite()
    }
    // ---- Find ----
    // what is on screen in every melo window, one row per kind and innermost
    // scope: its label, where it is, how many, and the names it answers to
    property var findOptions: []
    property var found: ({})
    function buildFind() {
        const groups = ({}), order = []
        for (let h = 0; h < ThemeEdit.hosts.length; ++h) {
            const host = ThemeEdit.hosts[h]
            if (host.editorOwned || !host.scene) continue
            const visit = (it) => {
                if (!it.visible || it.opacity <= 0 || it === host) return
                if (ThemeEdit.kindItemOf(it) === it && host.onScreen(it)) {
                    const role = ThemeEdit.roleOf(it), sc = Theme.scopesOf(it)
                    const key = role + "@" + (sc[0] || "")
                    if (groups[key] === undefined) {
                        const el = PickJs.elementItem(it)
                        groups[key] = { role: role, scope: sc[0] || "", scopes: sc, labels: ThemeEdit.labelsOf(it), items: [], win: host.win,
                                        element: el ? PickJs.ownElement(el) : "" }
                        order.push(key)
                    }
                    groups[key].items.push(it)
                }
                const kids = it.children || []
                for (let i = 0; i < kids.length; ++i) visit(kids[i])
            }
            visit(host.scene)
        }
        ed.found = groups
        ed.findOptions = [{ value: "@theme", label: E.labelOf("theme"), sub: "", keys: "whole theme presets colours transparency" }].concat(order.map(k => {
            const g = groups[k], node = ThemeEdit.nodeOf(g.role)
            const where = g.scopes.filter(s => s !== "window").slice(0, 2).reverse().map(s => Reach.scopeWords(s, g.labels)[0]).join(" › ")
            return { value: k,
                     label: Reach.kindWords(node)[0] + (where.length ? " · " + where : ""),
                     sub: String(g.items.length),
                     keys: [g.role, node, g.scope, g.element, g.element.length ? "#" + g.element : "",
                            g.scopes.join(" "), Reach.kindWords(node)[1]].join(" ") }
        }))
    }
    function outlineFound(v) {
        const g = v.length ? ed.found[v] : undefined
        ThemeEdit.outlineRoles = g ? [g.role] : []
        ThemeEdit.outlineScope = g ? g.scope : ""
    }
    // a found thing picked as a click on it would be: its first instance
    function pickFound(v) {
        const g = ed.found[v]
        ThemeEdit.outlineRoles = []
        if (v === "@theme") { ThemeEdit.clear(); return }
        if (!g || !g.items.length) return
        ThemeEdit.pick(g.items[0], g.win)
    }
    function afterWrite() { if (ThemeBackend.lastError.length) ed.say(ThemeBackend.lastError) }

    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        editorMenu.openAt(ed, p.x, p.y, rows, from)
    }
    function partMenu(from, row, v) {
        const rows = [{ label: "Colour…", act: () => ed.editColour(row, v) }]
        if (v.set) {
            const after = ed.winnerAfterReset(row)
            rows.push({ label: "Reset to " + after, rule: true, act: () => ed.resetRow(row) })
            const to = Reach.nextOut(ed.rowReach(row), ed.chain)
            if (to !== null)
                rows.push({ label: "Push up to " + (to === "" ? Reach.kindWords(row.node)[1] + " everywhere"
                                       : Reach.isElement(to) ? Reach.scopeWords(to, ThemeEdit.scopeLabels)[1]
                                       : Reach.kindWords(row.node)[1] + " in " + Reach.scopeWords(to)[1]),
                            act: () => ed.pushUp(row) })
        }
        ed.openAt(from, rows)
    }
    function winnerAfterReset(row) {
        const r = ed.rowReach(row)
        const out = Reach.nextOut(r, ed.chain)
        const v = out === null ? ({ from: "" }) : Reach.value(ThemeBackend, row.node, ({ scope: out, everything: false }), row.part, ed.chain)
        return v.from ? Reach.fromLabel(v.from, ed.names) : row.part === "edge" ? "component" : "default"
    }
    // The picker opens on the entry as it draws (its layers, fills, contrast),
    // previews live, and writes what it returns: a colour keeps the part's tint,
    // anything more is the part's new entry.
    function editColour(row, v) {
        const r = ed.rowReach(row), sel = Reach.selectorFor(row.node, r, row.part)
        const part = row.part === "edge" ? "edge" : ""
        const start = v.refs !== undefined && v.refs !== null ? v.refs
                    : v.entry !== undefined && v.entry !== null ? v.entry
                    : v.colour.length ? v.colour : row.part === "edge" ? ed.componentEdge() : "#808080"
        picker.open(start, ({
            adaptive: true, blend: row.part !== "ink", tints: true,
            preview: (c) => ThemeBackend.previewNode(sel, r.scope, part, -1, c, ed.chain),
            // each colour carries the tint it follows, so the entry is the part
            commit: (c) => { ThemeBackend.setNode(sel, r.scope, part, c); ed.afterWrite() } }))
    }
    function editTint(t, colour, at) {
        const scope = ed.reach.everything ? ed.reach.scope : ""
        tintPicker.open(colour, ({ at: at, tint: t,
            preview: (c) => ThemeBackend.previewTint(String(t.id), String(c), scope),
            commit: (c) => { if (scope.length) ThemeBackend.setScopeTint(scope, String(t.id), String(c))
                             else ThemeBackend.setTint(String(t.id), String(c)) } }))
    }

    // ---- presets: the worn one's acts ----
    function presetOf(list, id) {
        for (const p of list) if (p.id === id) return p
        return null
    }
    function askName(title, initial, then) {
        dlg.prompt(title, initial, (name) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { dlg.error("Name is empty. Type a name."); return }
            then(n)
        })
    }
    function colourMenu(from) {
        const id = ThemeBackend.wornColour, p = ed.presetOf(ThemeBackend.colourPresets, id)
        const own = p !== null && !p.builtIn
        const kind = p && p.mode === "light" ? "light" : p && p.mode === "dark" ? "dark"
                   : ThemeBackend.colourMode === "light" ? "light" : "dark"
        const rows = [{ label: "Save as preset…", act: () => ed.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName, (n) => {
            const kinds = kind === "light" ? ["Light", "Dark"] : ["Dark", "Light"]
            // after the key that accepted the name, or it answers this too
            Qt.callLater(() => dlg.ask("Light or dark?", kinds.concat(["Cancel"]), (i) => {
                if (i < 2) ed.afterPreset(ThemeBackend.saveColourPreset(n, kinds[i].toLowerCase()), n) }))
        }) }]
        if (own && ThemeBackend.colourCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("colours", id) })
        if (own) {
            rows.push({ label: "Rename…", rule: true, act: () => ed.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("colours", id, n)) })
            rows.push({ label: "Light", check: p.mode === "light", act: () => ThemeBackend.setPresetMode(id, "light") })
            rows.push({ label: "Dark", check: p.mode === "dark", act: () => ThemeBackend.setPresetMode(id, "dark") })
        }
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("colours", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => ed.deletePreset("colours", p) })
        ed.openAt(from, rows)
    }
    function transparencyMenu(from) {
        const id = ThemeBackend.wornTransparency, p = ed.presetOf(ThemeBackend.transparencyPresets, id)
        const own = p !== null && !p.builtIn
        const rows = [{ label: "Save as preset…", act: () => ed.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName,
                                                                        (n) => ed.afterPreset(ThemeBackend.saveTransparencyPreset(n), n)) }]
        if (own && ThemeBackend.transparencyCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("transparency", id) })
        if (own) rows.push({ label: "Rename…", rule: true, act: () => ed.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("transparency", id, n)) })
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("transparency", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => ed.deletePreset("transparency", p) })
        ed.openAt(from, rows)
    }
    function afterPreset(id, name) { if (!id || !id.length) ed.say("Could not save " + name + ".") }
    function deletePreset(kind, p) {
        dlg.ask("Delete " + p.name + "?", ["Delete", "Cancel"], (i) => { if (i === 0) ThemeBackend.deletePreset(kind, p.id) })
    }
    function pickPreset(kind, id) {
        if (kind === "transparency") { ThemeBackend.pickTransparency(id); return }
        const p = ed.presetOf(ThemeBackend.colourPresets, id)
        ThemeBackend.pickColour(p && p.mode === "light" ? "light" : "dark", id)
    }
    // the colour list's Custom, as Settings shows it among the swatches
    readonly property var colourCustom: PresetRows.wornCustom(ThemeBackend, ThemeBackend.colourPresets)
    function presetSelect(from, kind) {
        const list = kind === "transparency" ? ThemeBackend.transparencyPresets : ThemeBackend.colourPresets
        const custom = kind === "transparency" ? null : ed.colourCustom
        const worn = custom && custom.picked ? "" : kind === "transparency" ? ThemeBackend.wornTransparency : ThemeBackend.wornColour
        const rows = list.map((p, i) => ({ label: String(p.name), check: p.id === worn,
                                           rule: i > 0 && !p.builtIn && list[i - 1].builtIn,
                                           act: () => ed.pickPreset(kind, p.id) }))
        if (custom) rows.push({ label: String(custom.name), check: custom.picked === true, rule: true,
                                act: () => ThemeBackend.pickCustomColours(String(custom.mode || "")) })
        ed.openAt(from, rows)
    }

    // ---- the theme's acts ----
    function themeMenu(from) {
        ed.openAt(from, ThemeBackend.themes.map(t => ({ label: t.name, check: t.id === ThemeBackend.activeId,
                                                        act: () => AppearanceDraft.pick(t.id, dlg) })))
    }
    function moreMenu(from) {
        const rows = []
        if (AppearanceDraft.canSave)
            rows.push({ label: "Save", act: () => AppearanceDraft.save() })
        rows.push({ label: "Save as…", act: () => AppearanceDraft.saveAs(dlg, null) })
        if (ThemeBackend.dirty) rows.push({ label: "Discard", act: () => AppearanceDraft.discard(dlg) })
        rows.push({ label: "Export", rule: true, act: () => Portal.saveFile("editor-export", "Export theme",
                                                                      ThemeBackend.activeName + ".melotheme", "Theme", ["*.melotheme"]) })
        rows.push({ label: "Import", act: () => Portal.openFile("editor-import", "Import theme", "Theme", ["*.json", "*.melotheme"], false) })
        ed.openAt(from, rows)
    }
    function exportTo(path) {
        if (!ThemeBackend.exportLive(path)) ed.say(ThemeBackend.lastError.length ? ThemeBackend.lastError : "Could not write " + path + ". Pick another folder.")
        else ed.say("Exported " + ThemeBackend.activeName)
    }
    function importFrom(path) {
        const id = ThemeBackend.importTheme(path)
        if (id && id.length) { ed.say("Imported " + AppearanceDraft.themeName(id)); AppearanceDraft.pick(id, dlg) }
        else ed.say(ThemeBackend.lastError.length ? ThemeBackend.lastError : "Could not import " + path + ".")
    }
    Connections {
        target: typeof Portal !== "undefined" ? Portal : null
        function onPicked(tag, paths) {
            if (tag === "editor-export" && paths.length) ed.exportTo(paths[0])
            else if (tag === "editor-import" && paths.length) ed.importFrom(paths[0])
        }
    }

    // the roles a row reaches, outlined in every window while it is hovered
    function outlineRow(row, on) {
        if (!on) { ThemeEdit.outlineRoles = []; return }
        if (row.part === "edge") {
            const s = ThemeEdit.surfaceItem
            ThemeEdit.outlineRoles = s && s.borderRole ? [String(s.borderRole)] : []
        } else ThemeEdit.outlineRoles = [ThemeEdit.part === "ink" && row.part !== "ink" ? ThemeEdit.surfaceRole : ThemeEdit.role]
        ThemeEdit.outlineScope = ed.reach.scope
    }

    TextMetrics { id: editedTm; text: "· Edited"; font.pixelSize: Theme.fs(11); font.family: Theme.fontFamily }

    Item {
        parent: ed.body
        anchors.fill: parent

        Column {
            id: head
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
                    PushButton { objectName: "editorUndo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "↶"; fontSize: 12
                                 enabled: ThemeBackend.canUndo; onClicked: ThemeBackend.undo() }
                    PushButton { objectName: "editorRedo"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "↷"; fontSize: 12
                                 enabled: ThemeBackend.canRedo; onClicked: ThemeBackend.redo() }
                    PushButton { id: moreBtn; objectName: "editorMore"; width: Theme.ctl(24); height: Theme.sp(24); pad: 0; label: "⋯"; fontSize: 12
                                 onClicked: ed.moreMenu(moreBtn) }
                    PushButton { objectName: "editorDone"; height: Theme.sp(24); label: "Done"; onClicked: ed.closeRequested() }
                }
            }
            ARow {
                objectName: "rowRecording"
                visible: ThemeBackend.recordAdvanced && ed.elementId !== "theme"
                label: "Advanced"
                value: "Recording · " + ((ed.presetOf(ThemeBackend.colourPresets, ThemeBackend.wornColour) || { name: "" }).name)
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
            Rectangle { width: parent.width; height: 1; color: Theme.border }
        }

        Flickable {
            id: flick
            anchors.top: head.bottom; anchors.topMargin: Theme.gap(4)
            anchors.left: parent.left; anchors.right: parent.right; anchors.bottom: parent.bottom
            anchors.leftMargin: Theme.gap(6); anchors.rightMargin: Theme.gap(6)
            contentHeight: body.implicitHeight + Theme.gap(12)
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Column {
                id: body
                width: flick.width

                ARow {
                    objectName: "rowPick"
                    label: "Pick"
                    value: typeof PickBridge !== "undefined" && PickBridge.active ? "On" : "Off"
                    valueShown: false
                    controlWidth: Theme.sp(130)
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(6)
                        PushButton { objectName: "editorPick"; height: Theme.sp(24); label: "Pick"
                                     active: typeof PickBridge !== "undefined" && PickBridge.active
                                     onClicked: PickBridge.active = !PickBridge.active }
                        MToggle { anchors.verticalCenter: parent.verticalCenter
                                  checked: typeof PickBridge !== "undefined" && PickBridge.keep
                                  onToggled: (v) => PickBridge.keep = v }
                        InkText { anchors.verticalCenter: parent.verticalCenter; text: "Keep"; ink: "textDim"
                                  font { pixelSize: Theme.fs(11); family: Theme.fontFamily } }
                    }
                }
                // every pickable thing on screen, by name: a kind, where it is, an element
                ARow {
                    objectName: "rowFind"
                    label: "Find"
                    value: ""
                    controlWidth: Math.max(Theme.sp(150), body.width - Theme.sp(80))
                    SearchSelect {
                        id: findSel
                        objectName: "editorFind"
                        width: parent.width
                        placeholder: "Find"
                        popupHeight: 300
                        options: ed.findOptions
                        onOpening: ed.buildFind()
                        onHighlighted: (v) => ed.outlineFound(v)
                        onPicked: (v) => ed.pickFound(v)
                    }
                }
                ARow {
                    label: "Open"
                    value: ""
                    controlWidth: Theme.sp(110)
                    SelectHead {
                        id: openSel
                        anchors.fill: parent
                        label: "Open"
                        menu: editorMenu
                        onClicked: ed.openAt(openSel, ["Context menu", "Dialog", "Toast", "Tooltip"].map(k => ({
                            label: k, act: () => { if (ed.openSample) ed.openSample(k) } })))
                    }
                }
                // where the picked thing sits; a container crumb picks that container
                ARow {
                    objectName: "rowWhere"
                    label: "Where"
                    value: ""
                    controlWidth: Math.max(Theme.sp(60), body.width - Theme.sp(80))
                    Flow {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        width: parent.width
                        layoutDirection: Qt.RightToLeft
                        spacing: Theme.gap(2)
                        Repeater {
                            model: ThemeEdit.role.length ? ed.crumbList().reverse()
                                 : E.byId(ed.elementId) ? [E.byId(ed.elementId).label] : ["—"]
                            InkText {
                                required property var modelData
                                required property int index
                                text: (index === 0 ? "" : "") + modelData + (index === 0 ? "" : " ›")
                                ink: index === 0 ? "text" : crumbMa.containsMouse ? "highlight" : "textDim"
                                font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                                MouseArea {
                                    id: crumbMa
                                    anchors.fill: parent
                                    hoverEnabled: true
                                    enabled: index > 0
                                    onClicked: ed.pickContainer(Reach.crumbDepth(index))
                                }
                            }
                        }
                    }
                }
                ARow {
                    objectName: "rowReach"
                    label: "Reach"
                    value: ed.reach.label
                    visible: ThemeEdit.role.length > 0
                    controlWidth: Theme.ctl(28)
                    PushButton {
                        id: reachBtn
                        objectName: "editorReach"
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                        onClicked: ed.openAt(reachBtn, ed.reaches.map((r, i) => ({ label: r.label, check: i === ThemeEdit.reachIndex,
                                                                                    rule: r.everything && (i === 0 || !ed.reaches[i - 1].everything),
                                                                                    act: () => ThemeEdit.reachIndex = i })))
                    }
                }
                ARow {
                    label: "State"
                    value: ed.stateLabel(ThemeEdit.stateName)
                    visible: ThemeEdit.role.length > 0 && !ed.reach.everything && ed.states.length > 1
                    controlWidth: Theme.ctl(28)
                    PushButton {
                        id: stateBtn
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                        onClicked: ed.openAt(stateBtn, ed.states.map(s => ({ label: ed.stateLabel(s), check: s === ThemeEdit.stateName,
                                                                             act: () => ThemeEdit.stateName = s })))
                    }
                }
                Rectangle { width: parent.width; height: 1; color: Theme.border; visible: ed.partRows.length > 0 }

                Repeater {
                    model: ed.partRows
                    Column {
                        id: pr
                        required property var modelData
                        width: body.width
                        readonly property var v: ed.valueOf(modelData)
                        readonly property string shown: v.colour.length ? v.colour
                                                       : modelData.part === "edge" ? ed.componentEdge() : ""
                        readonly property int tinted: ed.tintedSlot(v)
                        readonly property var ref: tinted >= 0 ? v.slots[tinted].ref : ({})
                        readonly property string fromText: v.from.length ? Reach.fromLabel(v.from, ed.names)
                                                         : modelData.part === "edge" ? "component" : "default"
                        // the ink's contrast over the face it sits on
                        readonly property string ratio: {
                            if (modelData.part !== "ink" || !shown.length || !ThemeEdit.surfaceItem) return ""
                            const r = Reach.contrast(Qt.color(shown), ThemeEdit.surfaceItem.color)
                            return r.toFixed(1) + ":1"
                        }
                        ARow {
                            objectName: "part" + pr.modelData.l
                            label: pr.modelData.l
                            edited: pr.v.edited === true
                            value: !pr.v.colour.length ? ""
                                   : (pr.tinted >= 0 ? ed.tintName(pr.ref.id) : pr.v.colour)
                                     + (pr.ratio.length ? " · " + pr.ratio : "")
                            // an ink below 4.5:1 over its face reads in danger
                            valueInk: pr.ratio.length && parseFloat(pr.ratio) < 4.5 ? "danger" : "textDim"
                            controlWidth: Theme.sp(190)
                            onHoveredChanged: ed.outlineRow(pr.modelData, hovered)
                            Row {
                                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.gap(4)
                                InkText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: Theme.sp(190) - Theme.ctl(40) - Theme.ctl(22) - Theme.gap(8)
                                    horizontalAlignment: Text.AlignRight
                                    text: pr.fromText
                                    ink: pr.v.set ? "text" : "textDim"
                                    elide: Text.ElideLeft
                                    font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                                }
                                Rectangle {
                                    objectName: "swatch" + pr.modelData.l
                                    width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radiusMd
                                    color: pr.shown.length ? pr.shown : "transparent"
                                    border.width: 1
                                    border.color: swMa.containsMouse ? Theme.borderStrong : Theme.border
                                    MouseArea { id: swMa; anchors.fill: parent; hoverEnabled: true
                                                onClicked: ed.editColour(pr.modelData, pr.v) }
                                }
                                PushButton {
                                    id: partMore
                                    objectName: "partMenu" + pr.modelData.l
                                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                                    label: "▾"; fontSize: 10
                                    onClicked: ed.partMenu(partMore, pr.modelData, pr.v)
                                }
                            }
                        }
                    }
                }
                ARow {
                    id: opRow
                    objectName: "rowOpacity"
                    label: "Opacity"
                    visible: ThemeEdit.role.length > 0 && !ed.reach.everything && ThemeEdit.surfaceRole.length > 0
                    readonly property string opRole: ThemeEdit.surfaceRole
                    // the authored value, before Amount and Transparency effects: what the slider writes
                    readonly property var authored: (ThemeBackend.authoredSettings, ThemeBackend.authoredSetting("opacity") || ({}))
                    readonly property real op: Theme.roleFrom(ThemeBackend.palette, Object.assign({}, opRow.authored), opRow.opRole).opacity
                    value: op.toFixed(2)
                    controlWidth: Theme.sp(130)
                    MSlider {
                        anchors.fill: parent
                        from: 0; to: 1; step: 0.01
                        value: opRow.op
                        onCommitted: (v) => {
                            const m = Object.assign({}, opRow.authored)
                            m[opRow.opRole] = Math.round(v * 100) / 100
                            ThemeBackend.setThemeSetting("opacity", m)
                        }
                    }
                }

                // the window ground's bottom layer: the background and its own knobs
                Repeater {
                    model: !ed.reach.everything && ThemeEdit.role === "window" ? E.BACKGROUND_ROWS : []
                    KeyRow {
                        required property var modelData
                        objectName: "bgKey:" + (modelData.extra ? modelData.extra.k : "type")
                        spec: modelData
                        slot: ed.slot
                        menu: editorMenu
                        hostWindow: ed
                    }
                }
                // the player bar: which slot its rows edit, and Arrange on the bar itself
                ARow {
                    objectName: "rowArrange"
                    readonly property var el: E.byId(ed.elementId)
                    visible: !ed.reach.everything && el !== null && el.arrange === true
                    label: "Slot"
                    value: ""
                    controlWidth: Theme.sp(170)
                    Row {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(4)
                        SelectHead {
                            id: slotSel
                            width: Theme.sp(90); height: Theme.sp(24)
                            label: E.SLOTS.find(s => s.value === ed.slot).label
                            menu: editorMenu
                            onClicked: ed.openAt(slotSel, E.SLOTS.map(s => ({ label: s.label, check: s.value === ed.slot,
                                                                            act: () => ed.slot = s.value })))
                        }
                        PushButton {
                            objectName: "editorArrange"
                            height: Theme.sp(24)
                            label: Theme.arranging ? "Arranging" : "Arrange"
                            active: Theme.arranging
                            onClicked: if (!Theme.arranging && ed.hostWindow) ed.hostWindow.startArrange(ed.slot)
                        }
                    }
                }
                // the whole theme's presets: colour, its advanced entries, transparency
                Column {
                    width: body.width
                    visible: !ed.reach.everything && ed.elementId === "theme"
                    ARow {
                        objectName: "rowColourPreset"
                        label: "Colour preset"
                        valueShown: false
                        controlWidth: Theme.sp(150) + Theme.gap(4) + Theme.ctl(22)
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(4)
                            SelectHead {
                                id: colourSel
                                objectName: "editorColourPreset"
                                width: Theme.sp(150); height: Theme.sp(24)
                                enabled: ThemeBackend.colourPresets.length > 0
                                label: (ed.colourCustom && ed.colourCustom.picked ? ed.colourCustom
                                        : ed.presetOf(ThemeBackend.colourPresets, ThemeBackend.wornColour) || { name: "None" }).name
                                menu: editorMenu
                                onClicked: ed.presetSelect(colourSel, "colours")
                            }
                            PushButton {
                                id: colourMore
                                objectName: "editorColourPresetMenu"
                                width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                                onClicked: ed.colourMenu(colourMore)
                            }
                        }
                    }
                    AdvancedEntries {
                        visible: ThemeBackend.colourPresets.length > 0
                        menu: editorMenu
                        hostWindow: ed
                        names: ed.names
                    }
                    ARow {
                        objectName: "rowTransparencyPreset"
                        label: "Transparency preset"
                        edited: ThemeBackend.transparencyCustom
                        valueShown: false
                        controlWidth: Theme.sp(150) + Theme.gap(4) + Theme.ctl(22)
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(4)
                            SelectHead {
                                id: transSel
                                objectName: "editorTransparencyPreset"
                                width: Theme.sp(150); height: Theme.sp(24)
                                enabled: ThemeBackend.transparencyPresets.length > 0
                                label: (ed.presetOf(ThemeBackend.transparencyPresets, ThemeBackend.wornTransparency) || { name: "None" }).name
                                menu: editorMenu
                                onClicked: ed.presetSelect(transSel, "transparency")
                            }
                            PushButton {
                                id: transMore
                                objectName: "editorTransparencyPresetMenu"
                                width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                                onClicked: ed.transparencyMenu(transMore)
                            }
                        }
                    }
                }
                // the element's own settings rows, as the docked inspector had them
                Repeater {
                    model: !ed.reach.everything && E.byId(ed.elementId) ? E.byId(ed.elementId).keys : []
                    KeyRow {
                        required property var modelData
                        spec: modelData
                        slot: ed.slot
                        menu: editorMenu
                        hostWindow: ed
                    }
                }
                ShapeRows {
                    objectName: "shapeRows"
                    width: body.width
                    visible: !ed.reach.everything && ed.elementId === "window"
                    menu: editorMenu
                    hostWindow: ed
                }
                BandRows {
                    objectName: "bandRows"
                    width: body.width
                    visible: !ed.reach.everything && ed.elementId === "window"
                    menu: editorMenu
                    hostWindow: ed
                    picker: picker
                }
                GlyphRows {
                    id: glyphRows
                    objectName: "glyphRows"
                    width: body.width
                    visible: !ed.reach.everything && (ed.elementId === "theme" || glyphRows.picked.length > 0)
                    menu: editorMenu
                    hostWindow: ed
                }

                Rectangle { width: parent.width; height: 1; color: Theme.border }
                // the theme's tints, or the scope's when Everything is chosen
                ARow {
                    objectName: "rowTints"
                    label: ed.reach.everything ? "Tints in " + Reach.scopeWords(ed.reach.scope, ThemeEdit.scopeLabels)[Reach.isElement(ed.reach.scope) ? 0 : 1] : "Tints (" + ThemeBackend.tints.length + ")"
                    value: ""
                    controlWidth: Theme.sp(190)
                    Row {
                        visible: !ed.reach.everything
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(4)
                        PushButton {
                            objectName: "editorSuggestTints"
                            enabled: !ThemeBackend.recordAdvanced
                            height: Theme.sp(22); label: "Suggest tints"; fontSize: 11
                            onClicked: { if (ThemeBackend.suggestTints() === 0) ed.say("No tints to suggest") }
                        }
                        PushButton {
                            objectName: "editorNewTint"
                            height: Theme.sp(22); label: "New tint"; fontSize: 11
                            onClicked: picker.open("#808080", ({ commit: (c) => ThemeBackend.addTint(String(c)) }))
                        }
                    }
                }
                Repeater {
                    model: ThemeBackend.tints
                    Column {
                    id: tcol
                    required property var modelData
                    width: body.width
                    ARow {
                        id: tr
                        readonly property var modelData: tcol.modelData
                        readonly property var scoped: (ThemeBackend.revision, ed.reach.everything ? ThemeBackend.scopeTints(ed.reach.scope) : ({}))
                        readonly property var own: tr.scoped[tr.modelData.id]
                        readonly property string colour: tr.own && tr.own.colour ? String(tr.own.colour) : String(tr.modelData.colour)
                        readonly property bool shifted: {
                            const s = tr.modelData.shift
                            return !ed.reach.everything && !!s && (s.hmode === "set" || Number(s.l || 0) !== 0
                                   || (s.c !== undefined && Number(s.c) !== 1) || Number(s.h || 0) % 360 !== 0)
                        }
                        objectName: "tint:" + tr.modelData.name
                        label: tr.modelData.name
                        edited: tr.own !== undefined || tr.shifted
                        // a desktop colour leads with its name, unless the tint is called that
                        readonly property string follows: tr.modelData.follows && tr.modelData.follows !== tr.modelData.name
                                                          ? tr.modelData.follows + " · " : ""
                        value: ed.reach.everything ? (tr.own !== undefined ? tr.colour : "theme")
                                                   : tr.follows + tr.modelData.places + (tr.modelData.places === 1 ? " place" : " places")
                        controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
                                      + (tr.shifted ? tShiftReset.implicitWidth + Theme.gap(4) : 0)
                        onHoveredChanged: {
                            ThemeEdit.outlineRoles = hovered ? tr.modelData.roles : []
                            ThemeEdit.outlineScope = hovered && ed.reach.everything ? ed.reach.scope : ""
                        }
                        Row {
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(4)
                            PushButton {
                                id: tShiftReset
                                objectName: "tintShiftReset:" + tr.modelData.name
                                visible: tr.shifted
                                height: Theme.sp(22); label: "Reset"; fontSize: 11
                                onClicked: ThemeBackend.setTintShift(String(tr.modelData.id), 0, 1, 0)
                            }
                            Rectangle {
                                width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radiusMd
                                color: tr.colour
                                border.width: 1
                                border.color: tMa.containsMouse ? Theme.borderStrong : Theme.border
                                MouseArea {
                                    id: tMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: ed.editTint(tr.modelData, tr.own && tr.own.colour ? tr.colour : String(tr.modelData.entry || tr.colour), parent)
                                }
                            }
                            PushButton {
                                id: tMore
                                objectName: "tintMenu:" + tr.modelData.name
                                width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                                onClicked: ed.tintMenu(tMore, tr.modelData, tr.own !== undefined)
                            }
                        }
                    }
                    // what the tint adds to every place: Shift… in its ▾
                    TintShiftRows {
                        menu: editorMenu
                        tint: tcol.modelData
                        visible: !ed.reach.everything && ed.shiftOpen === String(tcol.modelData.id)
                    }
                    }
                }
                // over every colour, tinted or not
                Column {
                    width: body.width
                    visible: !ed.reach.everything
                    ARow {
                        objectName: "tint:All colours"
                        label: "All colours"
                        edited: ed.allShifted
                        controlWidth: resetAll.implicitWidth
                        PushButton {
                            id: resetAll
                            objectName: "allShiftReset"
                            visible: ed.allShifted
                            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                            height: Theme.sp(22); label: "Reset"; fontSize: 11
                            onClicked: ThemeBackend.setAllShift(0, 1, 0)
                        }
                    }
                    TintShiftRows { all: true; menu: editorMenu }
                }
                ARow {
                    objectName: "rowReachCount"
                    label: "Reach count"
                    visible: ThemeEdit.role.length > 0
                    value: Reach.kindWords(ed.node)[0] + " · " + ed.onScreen + " on screen"
                    controlWidth: 0
                    onHoveredChanged: {
                        ThemeEdit.outlineRoles = hovered && !ed.reach.everything ? [ThemeEdit.role] : []
                        ThemeEdit.outlineScope = ed.reach.scope
                    }
                }
            }
        }
        ChoiceDialog { id: dlg; objectName: "editorDialog" }
    }
    // how many items the chosen reach paints, in every window; counted once
    // the pick or the reach settles, not in a binding (it walks every tree)
    property int onScreen: 0
    function countReach() {
        if (!ed.visible || !ThemeEdit.role.length) { ed.onScreen = 0; return }
        let n = 0
        for (let i = 0; i < ThemeEdit.hosts.length; ++i)
            n += ed.reach.everything ? ThemeEdit.hosts[i].countInScope(ed.reach.scope)
                                     : ThemeEdit.hosts[i].countFor(ThemeEdit.selRoles, ed.reach.scope)
        ed.onScreen = n
    }
    // the roles an edit of the node at the reach changes: the node's own and
    // every role below it that takes its value from the node or above it
    function affectedRoles() {
        if (!ThemeEdit.role.length || ed.reach.everything) return []
        const parents = ThemeBackend.nodeParents, names = ed.names
        const chainOf = (n) => { const out = []; for (let x = n; x && out.length < 32; x = parents[x]) out.push(x); return out }
        const out = []
        for (const r in names) {
            const n = String(names[r])
            const ch = chainOf(n)
            // the member of the edited family this role is under, if any
            const target = Reach.membersOf(ed.node).find(m => ch.indexOf(m) >= 0)
            if (target === undefined) continue
            const above = chainOf(target)
            if (n !== target) {
                const from = String(ThemeBackend.nodeValue(n, ed.reach.scope, "", ed.chain).from || "")
                let k = from.split("@")[0].split("::")[0]
                k = names[k] !== undefined ? String(names[k]) : k
                if (k.length && above.indexOf(k) < 0) continue   // it has a value of its own below the node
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
    Timer { id: countTimer; interval: 150; onTriggered: { ed.updateSelection(); ed.countReach() } }
    onNodeChanged: countTimer.restart()
    onReachChanged: countTimer.restart()
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onRevisionChanged() { if (ThemeEdit.role.length) countTimer.restart() }
    }
    Connections {
        target: ThemeEdit
        function onPickGenChanged() {
            countTimer.restart()
            ed.slotFromPick()
            // a tint waiting for a pick takes the picked part, everywhere it is that kind
            if (ThemeEdit.pendingTint.length && ThemeEdit.role.length) {
                const t = ThemeEdit.pendingTint
                ThemeEdit.pendingTint = ""
                // every slot (-1) leaves greys out: a part with no colour of its own takes it slot by slot
                const sel = Reach.selectorFor(ed.node, ({ everything: false }), "")
                const slots = ThemeBackend.nodeValue(ed.node, "", "", ed.chain).slots || []
                if (slots.length && slots.every(s => s.grey))
                    for (let i = 0; i < slots.length; ++i) ThemeBackend.assignNodeTint(sel, "", "", t, i, ed.chain)
                else ThemeBackend.assignNodeTint(sel, "", "", t, -1, ed.chain)
                ed.say(ed.tintName(t) + " · " + Reach.kindWords(ed.node)[0])
            }
        }
        function onReachIndexChanged() { countTimer.restart() }
    }

    function tintMenu(from, t, scopedHere) {
        const rows = []
        if (ed.reach.everything) {
            if (scopedHere) rows.push({ label: "Reset to theme", act: () => ThemeBackend.resetScopeTint(ed.reach.scope, t.id) })
        } else {
            rows.push({ label: "Rename…", act: () => dlg.prompt("Rename tint", String(t.name), (name) => {
                if (name === null) return
                if (!String(name).trim().length) { dlg.error("Name is empty. Type a name."); return }
                ThemeBackend.renameTint(t.id, String(name)) }) })
            rows.push({ label: "Select places", act: () => { ThemeEdit.placesRoles = t.roles; outlineTimer.restart() } })
            rows.push({ label: "Assign by picking…", act: () => {
                ThemeEdit.pendingTint = String(t.id)
                if (typeof PickBridge !== "undefined") PickBridge.active = true } })
            rows.push({ label: "Shift…", check: ed.shiftOpen === String(t.id),
                        act: () => ed.shiftOpen = ed.shiftOpen === String(t.id) ? "" : String(t.id) })
            if (!ThemeBackend.recordAdvanced) rows.push({ label: "Delete", rule: true, act: () => ThemeBackend.deleteTint(t.id) })
        }
        ed.openAt(from, rows)
    }
    // a container crumb: that container's own ground becomes the pick
    function pickContainer(depth) { ThemeEdit.pickContainer(ed.chain[depth]) }

    DropMenu { id: editorMenu }
    function menuWindow() { return editorMenu }   // test hooks
    function pickerWindow() { return picker }
    // Select places: the outlines stay a while, then go
    Timer { id: outlineTimer; interval: 4000; onTriggered: ThemeEdit.placesRoles = [] }
    ColorPicker { id: picker; objectName: "editorPicker"; transientParent: ed }
    ColorPicker { id: tintPicker; objectName: "editorTintPicker"; single: true; transientParent: ed }
    function tintPickerWindow() { return tintPicker }   // test hook

    Shortcut { sequence: "Ctrl+Z"; onActivated: ThemeBackend.undo() }
    Shortcut { sequence: "Ctrl+Shift+Z"; onActivated: ThemeBackend.redo() }
    escCloses: false
    // only while this window has the keys: Qt counts every window of a transient family active
    Shortcut { sequence: "Escape"; enabled: !dlg.visible && ed.contentItem.focus; onActivated: { if (PickBridge.active) PickBridge.active = false; else ed.closeRequested() } }
}
