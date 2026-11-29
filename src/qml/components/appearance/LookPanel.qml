import QtQuick
import ".."
import "../.."
import "elements.js" as E
import "reach.js" as Reach
import "glyphgroups.js" as G
import "editorwin.js" as W
import "pick.js" as PickJs

// The pick's colours: where it sits, how far an edit reaches, and its parts at
// that reach; nothing picked is the whole theme's own rows.
Flickable {
    id: lp
    property var ed: null
    objectName: "panel:look"
    visible: ThemeEdit.panel === "look"
    contentHeight: body.implicitHeight + Theme.gap(12)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    // the states this kind has, from the tree: Rest first, then each state and the states on it ("active:hover")
    readonly property var kindStates: Reach.statesOf(typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeParents : ({}), lp.ed.baseNode)
    function crumbList() { return ThemeEdit.role.length ? Reach.crumbs(lp.ed.node, lp.ed.chain, ThemeEdit.scopeLabels) : [] }
    function stateLabel(s) { return Reach.stateWords(s) }

    // the part rows, by what is picked (Reach.partRows); Everything shows the classes
    readonly property var partRows: {
        if (!ThemeEdit.role.length) return []
        if (lp.ed.reach.everything)
            return [{ l: "Face", node: "Surface", part: "face" }, { l: "Edge", node: "Line", part: "edge" },
                    { l: "Ink", node: "Ink", part: "ink" }]
        // an edge row only where the surface draws one
        // or where the role takes one its component draws only once it is set
        const s = ThemeEdit.surfaceItem
        const edged = (s !== null && s.borderWidth > 0) || E.EDGED.indexOf(ThemeEdit.surfaceRole) >= 0
        return Reach.partRows(ThemeEdit.part, edged, lp.ed.node)
    }
    // a row's reach: Everything writes the class, at the scope, as is
    function rowReach(row) { return lp.ed.reach.everything ? ({ label: lp.ed.reach.label, scope: lp.ed.reach.scope, everything: false }) : lp.ed.reach }
    function tintName(id) {
        if (!id) return ""
        const ts = ThemeBackend.tints
        for (let i = 0; i < ts.length; ++i) if (ts[i].id === id) return String(ts[i].name)
        return id
    }
    // what a part shows at the reach: {colour, grey, tint, from, set}
    function valueOf(row) {
        const dep = ThemeBackend.revision
        return Reach.value(ThemeBackend, row.node, lp.rowReach(row), row.part, lp.ed.chain)
    }
    // the component's own edge, when no node names one
    function componentEdge() {
        const s = ThemeEdit.surfaceItem
        if (!s || !s.borderRole || !s.borderRole.length) return ""
        return Theme.roleColour(Theme.edgeOf(s.role, s, s.borderRole)).toString()
    }

    // ---- writes ----
    // places inside a reach with their own entry: ask if there are any, write with the choice
    function checkInside(row, write) {
        const r = lp.rowReach(row), own = Reach.ownInside(ThemeBackend, row.node, r, row.part, lp.ed.chain)
        if (own.length === 0) { write(false); return }
        const kinds = Reach.kindWords(row.node)[1]
        const label = kinds + " with their own colour"
        const value = Reach.ownLabel(own, ThemeEdit.scopeLabels)
        lp.ed.dlg.ask(label + "\n" + value, ["Change all", "Only the rest"], (i) => { if (i >= 0) write(i === 0) })
    }
    function setColour(row, c) { lp.checkInside(row, (cover) => { Reach.setColour(ThemeBackend, row.node, lp.rowReach(row), row.part, String(c), lp.ed.chain, cover); lp.ed.afterWrite() }) }
    function assignRow(row, t, slot) { lp.checkInside(row, (cover) => { Reach.assign(ThemeBackend, row.node, lp.rowReach(row), row.part, t, slot, lp.ed.chain, cover); lp.ed.afterWrite() }) }
    function unassignRow(row, slot) { Reach.unassign(ThemeBackend, row.node, lp.rowReach(row), row.part, slot, lp.ed.chain); lp.ed.afterWrite() }
    function setOffset(row, slot, key, value) {
        const o = ({}); o[key] = value
        lp.checkInside(row, (cover) => { Reach.setOffsets(ThemeBackend, row.node, lp.rowReach(row), row.part, slot, o, lp.ed.chain, cover); lp.ed.afterWrite() })
    }
    // the first slot of a part that follows a tint, or -1
    function tintedSlot(v) {
        const sl = v.slots || []
        for (let i = 0; i < sl.length; ++i) if (sl[i].ref !== undefined) return i
        return -1
    }
    function resetRow(row) { Reach.reset(ThemeBackend, row.node, lp.rowReach(row), row.part); lp.ed.afterWrite() }
    function pushUp(row) {
        const to = Reach.nextOut(lp.rowReach(row), lp.ed.chain)
        if (to === null) return
        ThemeBackend.pushUpNode(Reach.selectorFor(row.node, lp.rowReach(row), row.part), lp.rowReach(row).scope,
                                row.part === "edge" ? "edge" : "", to)
        lp.ed.afterWrite()
    }
    function partMenu(from, row, v) {
        const rows = [{ label: "Colour…", act: () => lp.editColour(row, v) }]
        if (v.set) {
            const after = lp.winnerAfterReset(row)
            rows.push({ label: "Reset to " + after, rule: true, act: () => lp.resetRow(row) })
            const to = Reach.nextOut(lp.rowReach(row), lp.ed.chain)
            if (to !== null)
                rows.push({ label: "Push up to " + (to === "" ? Reach.kindWords(row.node)[1] + " everywhere"
                                       : Reach.isElement(to) ? Reach.scopeWords(to, ThemeEdit.scopeLabels)[1]
                                       : Reach.kindWords(row.node)[1] + " in " + Reach.scopeWords(to)[1]),
                            act: () => lp.pushUp(row) })
        }
        lp.ed.openAt(from, rows)
    }
    function winnerAfterReset(row) {
        const r = lp.rowReach(row)
        const out = Reach.nextOut(r, lp.ed.chain)
        const v = out === null ? ({ from: "" }) : Reach.value(ThemeBackend, row.node, ({ scope: out, everything: false }), row.part, lp.ed.chain)
        return v.from ? Reach.fromLabel(v.from, lp.ed.names) : row.part === "edge" ? "component" : "default"
    }
    // The picker opens on the entry as it draws (its layers, fills, contrast),
    // previews live, and writes what it returns: a colour keeps the part's tint,
    // anything more is the part's new entry.
    function editColour(row, v) {
        const r = lp.rowReach(row), sel = Reach.selectorFor(row.node, r, row.part)
        const part = row.part === "edge" ? "edge" : ""
        const start = v.refs !== undefined && v.refs !== null ? v.refs
                    : v.entry !== undefined && v.entry !== null ? v.entry
                    : v.colour.length ? v.colour : row.part === "edge" ? lp.componentEdge() : "#808080"
        // places inside with their own colour: the picker asks, and previews the answer
        const own = Reach.ownInside(ThemeBackend, row.node, r, row.part, lp.ed.chain)
        const pk = lp.ed.picker
        lp.ed.picker.open(start, ({
            adaptive: true, blend: row.part !== "ink", tints: true, skipUnchanged: true,
            own: own.length === 0 ? null : ({ label: Reach.kindWords(row.node)[1] + " with their own colour",
                                              value: Reach.ownLabel(own, ThemeEdit.scopeLabels),
                                              options: ["Change all", "Only the rest"], index: 1 }),
            preview: (c) => ThemeBackend.previewNode(sel, r.scope, part, -1, c, lp.ed.chain, own.length > 0 && pk.ownIndex === 0),
            // The picker always returns the whole entry (including any tint ref, desktop colour,
            // or explicit Own string when detached from a tint), matching previewNode(..., -1, c).
            commit: (c, i) => {
                const cover = own.length > 0 && i === 0
                ThemeBackend.setNode(sel, r.scope, part, c, lp.ed.chain, cover)
                lp.ed.afterWrite()
            } }))
    }
    // the roles a row reaches, outlined in every window while it is hovered
    function outlineRow(row, on) {
        if (!on) { ThemeEdit.outlineRoles = []; return }
        if (row.part === "edge") {
            const s = ThemeEdit.surfaceItem
            ThemeEdit.outlineRoles = s && s.borderRole ? [String(s.borderRole)] : []
        } else ThemeEdit.outlineRoles = [ThemeEdit.part === "ink" && row.part !== "ink" ? ThemeEdit.surfaceRole : ThemeEdit.role]
        ThemeEdit.outlineScope = lp.ed.reach.scope
    }
    // ---- an edge's width: a field of its entry at the reach ----
    readonly property var edgeRow: lp.partRows.find(r => r.part === "edge") || null
    readonly property var edgeValue: lp.edgeRow ? lp.valueOf(lp.edgeRow) : ({})
    readonly property var edgeWidth: {
        const e = lp.edgeValue.refs
        return e !== null && e !== undefined && typeof e === "object" && e.width !== undefined ? Number(e.width) : undefined
    }
    function setEdgeWidth(w) {
        const row = lp.edgeRow
        if (!row) return
        const v = lp.edgeValue, r = lp.rowReach(row)
        const base = v.refs !== undefined && v.refs !== null ? v.refs : v.colour.length ? v.colour : lp.componentEdge()
        ThemeBackend.setNode(Reach.selectorFor(row.node, r, "edge"), r.scope, "edge", Reach.edgeWithWidth(base, w))
        lp.ed.afterWrite()
    }
    // ---- a shadow: the surface's, at the reach ----
    readonly property string shadowNode: !ThemeEdit.role.length || lp.ed.reach.everything || ThemeEdit.part === "ink" ? ""
        : lp.ed.node
    readonly property bool shadowed: lp.shadowNode.length > 0 && E.SHADOWED.indexOf(Reach.baseNode(lp.shadowNode)) >= 0
    readonly property var shadowValue: lp.shadowed ? Reach.value(ThemeBackend, lp.shadowNode, lp.ed.reach, "shadow", lp.ed.chain) : ({})
    function writeShadow(e) {
        const r = lp.ed.reach, sel = Reach.selectorFor(lp.shadowNode, r, "shadow")
        // Reset drops the edit at this reach: the theme's own shadow comes back
        if (e === undefined) ThemeBackend.discardRoles([String(lp.shadowValue.key)], false)
        else ThemeBackend.setNode(sel, r.scope, "shadow", e)
        lp.ed.afterWrite()
    }

    // ---- an ink's effect: a field of its entry at the reach ----
    readonly property var inkRow: lp.partRows.find(r => r.part === "ink") || null
    readonly property var inkValue: lp.inkRow ? lp.valueOf(lp.inkRow) : ({})
    function entryOf(v) { return v.refs !== undefined && v.refs !== null ? v.refs : v.entry !== undefined ? v.entry : null }
    readonly property var inkEffect: {
        const e = lp.entryOf(lp.inkValue)
        // every field filled: an entry may set only its kind
        if (e !== null && typeof e === "object" && e.effect && typeof e.effect === "object") return Theme.effectOf(e)
        return lp.inkRow ? (Theme.inkRole(ThemeEdit.role).effect || ({ kind: "off" })) : ({ kind: "off" })
    }
    function effectLabel(k) { const s = String(k || "off"); return s.charAt(0).toUpperCase() + s.slice(1) }
    function editEffect() {
        const row = lp.inkRow, r = lp.rowReach(row), sel = Reach.selectorFor(row.node, r, "ink")
        const v = lp.inkValue, e0 = lp.entryOf(v)
        const base = e0 !== null ? e0 : v.colour.length ? v.colour : Theme.inkColour(ThemeEdit.role).toString()
        const withEff = (e) => {
            const o = base !== null && typeof base === "object" ? JSON.parse(JSON.stringify(base)) : ({ colour: String(base) })
            o.effect = e
            return o
        }
        const ep = lp.ed.effectPicker
        ep.openFor(ThemeEdit.role, (e) => { ThemeBackend.setNode(sel, r.scope, "", withEff(e)); lp.ed.afterWrite() },
                   (e) => ThemeBackend.previewNode(sel, r.scope, "", -1, withEff(e), lp.ed.chain),
                   (entry, cb, live) => lp.ed.picker.open(entry, ({ commit: cb, preview: live, adaptive: true })))
        // the effect at this reach, not the role's own
        ep.original = Object.assign({}, lp.inkEffect)
        ep.eff = Object.assign({}, lp.inkEffect)
    }
    // ---- words' own opacity: their ink's alpha at the reach ----
    readonly property real inkAlpha: {
        const c = lp.inkValue.colour
        return c && c.length ? Qt.color(c).a : 1
    }
    // a tinted ink keeps its tint: its alpha over the tint's goes in the ref; else the colour's alpha
    function setInkAlpha(v) {
        const row = lp.inkRow
        if (!row) return
        const val = lp.inkValue, sl = lp.tintedSlot(val), r = lp.rowReach(row)
        if (sl >= 0) {
            const t = ThemeBackend.tints.find(x => x.id === val.slots[sl].ref.id)
            const tc = t ? Qt.color(String(t.colour)) : null
            const ta = tc && tc.valid ? tc.a : 1
            lp.checkInside(row, (cover) => {
                Reach.setOffsets(ThemeBackend, row.node, r, "ink", sl, ({ a: ta > 0 ? Math.min(1, v / ta) : v }), lp.ed.chain, cover)
                lp.ed.afterWrite()
            })
        } else {
            const c = Qt.color(val.colour && val.colour.length ? val.colour : Theme.inkColour(ThemeEdit.role).toString())
            lp.checkInside(row, (cover) => {
                Reach.setColour(ThemeBackend, row.node, r, "ink", Qt.rgba(c.r, c.g, c.b, v).toString(), lp.ed.chain, cover)
                lp.ed.afterWrite()
            })
        }
    }
    // ---- the picked element's colours: a row picks that role there ----
    readonly property var colourRows: !lp.ed.reach.everything && ThemeEdit.part !== "ink" && E.byId(lp.ed.elementId) ? E.byId(lp.ed.elementId).roles || [] : []
    function pickColour(row) {
        const el = ThemeEdit.item ? PickJs.elementItem(ThemeEdit.item) : null
        const id = lp.ed.elementId
        ThemeEdit.pickRole(row.r, el, ThemeEdit.window, row.part)
        if (!el) ThemeEdit.element = id
    }
    // a row's colour: its edge's for an edge row (none set, none drawn), else the role's own
    function swatchOf(row) {
        const dep = ThemeBackend.revision, r = row.r
        if (row.part === "edge") { const k = Theme.edgeKey(r, null); return k.length ? Theme.roleColour(k) : "transparent" }
        return Theme.tree.type[r] === "ink" ? Theme.inkColour(r) : Theme.roleColour(r)
    }
    // a Find choice's row: scrolled to and marked
    Connections { target: ThemeEdit; function onRevealGenChanged() { if (lp.visible) ThemeEdit.flash(W.reveal(lp, ThemeEdit.reveal)) } }

    // a container crumb: that container's own ground becomes the pick
    function pickContainer(depth) { ThemeEdit.pickContainerAt(depth) }

    Column {
        id: body
        width: lp.width

        ARow {
            objectName: "rowOpen"
            label: "Open"
            value: ""
            controlWidth: Theme.sp(110)
            SelectHead {
                id: openSel
                anchors.fill: parent
                label: "Open"
                menu: lp.ed.menu
                onClicked: lp.ed.openAt(openSel, ["Context menu", "Dialog", "Toast", "Tooltip"].map(k => ({
                    label: k, act: () => { if (lp.ed.openSample) lp.ed.openSample(k) } })))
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
                    model: ThemeEdit.role.length ? lp.crumbList().reverse()
                         : E.byId(lp.ed.elementId) ? [E.byId(lp.ed.elementId).label] : ["—"]
                    InkText {
                        required property var modelData
                        required property int index
                        text: modelData + (index === 0 ? "" : " ›")
                        ink: index === 0 ? "text" : crumbMa.containsMouse ? "highlight" : "textDim"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        MouseArea {
                            id: crumbMa
                            anchors.fill: parent
                            hoverEnabled: true
                            enabled: index > 0
                            onClicked: lp.pickContainer(Reach.crumbDepth(index, lp.ed.chain))
                        }
                    }
                }
            }
        }
        ARow {
            objectName: "rowReach"
            label: "Reach"
            value: lp.ed.reach.label
            visible: ThemeEdit.role.length > 0
            controlWidth: Theme.ctl(28)
            PushButton {
                id: reachBtn
                objectName: "editorReach"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: Theme.mark("caret"); fontSize: 10
                onClicked: lp.ed.openAt(reachBtn, lp.ed.reaches.map((r, i) => ({ label: r.label, check: i === ThemeEdit.reachIndex,
                                                                                rule: r.everything && (i === 0 || !lp.ed.reaches[i - 1].everything),
                                                                                act: () => ThemeEdit.reachIndex = i })))
            }
        }
        ARow {
            objectName: "rowState"
            label: "State"
            value: lp.stateLabel(ThemeEdit.stateName)
            visible: ThemeEdit.role.length > 0 && !lp.ed.reach.everything && lp.kindStates.length > 1
            controlWidth: Theme.ctl(28)
            PushButton {
                id: stateBtn
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: Theme.mark("caret"); fontSize: 10
                onClicked: lp.ed.openAt(stateBtn, lp.kindStates.map(s => ({ label: lp.stateLabel(s), check: s === ThemeEdit.stateName,
                                                                       act: () => ThemeEdit.stateName = s })))
            }
        }
        // a stack's look and a key's inks, from the bar's arranger
        ArrangerLookRows { width: body.width; arranger: lp.ed ? lp.ed.arranger : null }
        Rule { role: "divider"; width: parent.width; height: Theme.hairline; visible: lp.partRows.length > 0 }

        Repeater {
            model: lp.partRows
            Column {
                id: pr
                required property var modelData
                width: body.width
                readonly property var v: lp.valueOf(modelData)
                readonly property string shown: v.colour.length ? v.colour
                                               : modelData.part === "edge" ? lp.componentEdge() : ""
                readonly property int tinted: lp.tintedSlot(v)
                readonly property var ref: tinted >= 0 ? v.slots[tinted].ref : ({})
                readonly property string fromText: v.from.length ? Reach.fromLabel(v.from, lp.ed.names)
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
                           : (pr.tinted >= 0 ? lp.tintName(pr.ref.id) : pr.v.colour)
                             + (pr.ratio.length ? " · " + pr.ratio : "")
                    // an ink below 4.5:1 over its face reads in danger
                    valueInk: pr.ratio.length && parseFloat(pr.ratio) < 4.5 ? "danger" : "textDim"
                    controlWidth: Theme.sp(190)
                    onHoveredChanged: lp.outlineRow(pr.modelData, hovered)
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
                            width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                            color: pr.shown.length ? pr.shown : "transparent"
                            border.width: Theme.hairline
                            border.color: swMa.containsMouse ? Theme.borderStrong : Theme.border
                            MouseArea { id: swMa; anchors.fill: parent; hoverEnabled: true
                                        onClicked: lp.editColour(pr.modelData, pr.v) }
                        }
                        PushButton {
                            id: partMore
                            objectName: "partMenu" + pr.modelData.l
                            width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                            label: Theme.mark("more"); fontSize: 12
                            onClicked: lp.partMenu(partMore, pr.modelData, pr.v)
                        }
                    }
                }
            }
        }
        ARow {
            objectName: "rowEffect"
            visible: lp.inkRow !== null
            label: "Effect"
            value: lp.effectLabel(lp.inkEffect.kind)
            controlWidth: Theme.ctl(28)
            PushButton {
                objectName: "editorEffect"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: Theme.mark("caret"); fontSize: 10
                onClicked: lp.editEffect()
            }
        }
        ARow {
            id: inkOpRow
            objectName: "rowInkOpacity"
            visible: lp.inkRow !== null
            label: "Opacity"
            value: inkOpSl.live.toFixed(2)
            controlWidth: Theme.sp(130)
            MSlider {
                id: inkOpSl
                objectName: "inkOpacitySlider"
                anchors.fill: parent
                from: 0; to: 1; step: 0.01
                value: lp.inkAlpha
                onCommitted: (v) => lp.setInkAlpha(Math.round(v * 100) / 100)
            }
        }
        KeyRow {
            objectName: "rowEdgeWidth"
            visible: lp.edgeRow !== null
            spec: ({ k: "edgeWidth", l: "Edge width", kind: "slider", from: 1, to: 8, step: 1 })
            menu: lp.ed.menu
            hostWindow: lp.ed
            override: true
            overrideValue: lp.edgeWidth
            overrideEdited: lp.edgeWidth !== undefined
            onOverrideCommit: (v) => lp.setEdgeWidth(v)
        }
        ShadowRows {
            objectName: "shadowRows"
            width: body.width
            visible: lp.shadowed
            menu: lp.ed.menu
            hostWindow: lp.ed
            picker: lp.ed.picker
            entry: lp.shadowValue.refs !== undefined && lp.shadowValue.refs !== null ? lp.shadowValue.refs : undefined
            edited: lp.shadowValue.edited === true
            write: (e) => lp.writeShadow(e)
        }
        ARow {
            id: opRow
            objectName: "rowOpacity"
            label: "Opacity"
            visible: ThemeEdit.role.length > 0 && ThemeEdit.surfaceRole.length > 0 && opRow.opKey.length > 0
            readonly property string opRole: ThemeEdit.surfaceRole
            readonly property string opScope: lp.ed.reach.scope
            // what the slider writes: the role, or the role in the reach's scope
            readonly property string opKey: Reach.opacityKey(opRow.opRole, ThemeEdit.part, lp.ed.reach)
            // the authored value, before Amount and Transparency effects: what the slider writes
            readonly property var authored: (ThemeBackend.authoredSettings, ThemeBackend.authoredSetting("opacity") || ({}))
            // at the reach: its scope's or the nearest out, else the role's
            readonly property real op: {
                const a = opRow.authored, chain = lp.ed.chain
                for (let i = opRow.opScope.length ? chain.indexOf(opRow.opScope) : -1; i >= 0 && i < chain.length; ++i) {
                    const v = a[opRow.opRole + "@" + chain[i]]
                    if (v !== undefined) return Number(v)
                }
                return Theme.roleFrom(ThemeBackend.palette, Object.assign({}, a), opRow.opRole).opacity
            }
            edited: opRow.opScope.length > 0 && opRow.authored[opRow.opKey] !== undefined
            value: opSl.live.toFixed(2)
            controlWidth: Theme.sp(130)
            MSlider {
                id: opSl
                objectName: "opacitySlider"
                anchors.fill: parent
                from: 0; to: 1; step: 0.01
                value: opRow.op
                onCommitted: (v) => {
                    const m = Object.assign({}, opRow.authored)
                    m[opRow.opKey] = Math.round(v * 100) / 100
                    ThemeBackend.setThemeSetting("opacity", m)
                }
            }
        }

        // the picked element's colours
        Rule { role: "divider"; width: parent.width; height: Theme.hairline; visible: lp.colourRows.length > 0 }
        ARow {
            objectName: "colourRows"
            visible: lp.colourRows.length > 0
            label: "Colours"
            value: ""
            controlWidth: 0
        }
        Repeater {
            model: lp.colourRows
            ARow {
                id: cr
                required property var modelData
                objectName: "colour:" + modelData.r + (modelData.part === "edge" ? "::edge" : "")
                label: modelData.l
                value: ""
                controlWidth: Theme.ctl(40)
                onHoveredChanged: { ThemeEdit.outlineRoles = hovered ? [cr.modelData.r] : []; ThemeEdit.outlineScope = "" }
                Rectangle {
                    objectName: "colourSwatch:" + cr.modelData.r
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                    color: lp.swatchOf(cr.modelData)
                    border.width: Theme.hairline
                    border.color: crMa.containsMouse ? Theme.borderStrong : Theme.border
                }
                MouseArea { id: crMa; anchors.fill: parent; hoverEnabled: true; onClicked: lp.pickColour(cr.modelData) }
            }
        }

        // the window ground's bottom layer: the background and its own knobs
        Repeater {
            model: !lp.ed.reach.everything && ThemeEdit.role === "window" ? E.BACKGROUND_ROWS : []
            KeyRow {
                required property var modelData
                objectName: "bgKey:" + (modelData.extra ? modelData.extra.k : "type")
                spec: modelData
                slot: lp.ed.slot
                menu: lp.ed.menu
                hostWindow: lp.ed
            }
        }
        // the element's own settings rows; its layout is Layout's
        Repeater {
            // words: only their type
            model: !lp.ed.reach.everything && E.byId(lp.ed.elementId)
                   ? E.byId(lp.ed.elementId).keys.filter(k => k.kind !== "layout" && (ThemeEdit.part !== "ink" || k.k === "typeRamp")) : []
            KeyRow {
                required property var modelData
                objectName: "key:" + tag
                spec: modelData
                slot: lp.ed.slot
                typeStep: ThemeEdit.typeStep.length ? ThemeEdit.typeStep : E.typeStepOf(lp.ed.elementId)
                menu: lp.ed.menu
                hostWindow: lp.ed
            }
        }
        MediaFilterRows {
            objectName: "mediaFilterRows"
            width: body.width
            visible: !lp.ed.reach.everything && lp.ed.elementId === "mediaFilter"
            menu: lp.ed.menu
            hostWindow: lp.ed
            picker: lp.ed.picker
        }
        ShapeRows {
            objectName: "shapeRows"
            width: body.width
            visible: !lp.ed.reach.everything && lp.ed.elementId === "window"
            menu: lp.ed.menu
            hostWindow: lp.ed
        }
        BandRows {
            objectName: "bandRows"
            width: body.width
            visible: !lp.ed.reach.everything && lp.ed.elementId === "window"
            menu: lp.ed.menu
            hostWindow: lp.ed
            picker: lp.ed.picker
        }
        // a picked glyph: its own rows under its colours; the Glyphs panel holds the whole set
        Rule { role: "divider"; width: parent.width; height: Theme.hairline; visible: glyphLink.visible }
        ARow {
            id: glyphLink
            objectName: "rowGlyphLink"
            visible: ThemeEdit.inGlyph && !lp.ed.reach.everything
            label: "Glyph"
            value: ThemeEdit.inGlyph ? G.label(ThemeEdit.glyph) : ""
            controlWidth: glyphsBtn.implicitWidth
            PushButton {
                id: glyphsBtn
                objectName: "glyphLink"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                height: Theme.sp(22); label: "Glyphs"; fontSize: 11
                onClicked: ThemeEdit.choose("glyphs")
            }
        }
        GlyphRows {
            objectName: "lookGlyphRows"
            width: body.width
            visible: glyphLink.visible
            name: ThemeEdit.glyph
            tag: "editor-glyph-import-look"
        }

        // the scope's tints, when Everything is chosen
        Rule { role: "divider"; width: parent.width; height: Theme.hairline; visible: lp.ed.reach.everything }
        TintRows {
            width: body.width
            ed: lp.ed
            scoped: true
            visible: lp.ed.reach.everything
        }
        ARow {
            objectName: "rowReachCount"
            label: "Reach count"
            visible: ThemeEdit.role.length > 0
            value: Reach.kindWords(lp.ed.node)[0] + " · " + lp.ed.onScreen + " on screen"
            controlWidth: 0
            onHoveredChanged: {
                ThemeEdit.outlineRoles = hovered && !lp.ed.reach.everything ? [ThemeEdit.role] : []
                ThemeEdit.outlineScope = lp.ed.reach.scope
            }
        }
    }
}
