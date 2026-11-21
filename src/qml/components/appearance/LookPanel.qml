import QtQuick
import ".."
import "../.."
import "elements.js" as E
import "reach.js" as Reach
import "glyphgroups.js" as G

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

    // the states this kind has, from the tree: Rest first
    readonly property var kindStates: {
        const out = [""]
        const parents = typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeParents : ({})
        for (const n in parents)
            if (n.indexOf(lp.ed.baseNode + ":") === 0 && n.slice(lp.ed.baseNode.length + 1).indexOf(":") < 0)
                out.push(n.slice(lp.ed.baseNode.length + 1))
        return out
    }
    function crumbList() { return ThemeEdit.role.length ? Reach.crumbs(lp.ed.node, lp.ed.chain, ThemeEdit.scopeLabels) : [] }
    function stateLabel(s) { return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : "Rest" }

    // the part rows, by what is picked (Reach.partRows); Everything shows the classes
    readonly property var partRows: {
        if (!ThemeEdit.role.length) return []
        if (lp.ed.reach.everything)
            return [{ l: "Face", node: "Surface", part: "face" }, { l: "Edge", node: "Line", part: "edge" },
                    { l: "Ink", node: "Ink", part: "ink" }]
        // an edge row only where the surface draws one
        const s = ThemeEdit.surfaceItem
        const edged = s !== null && s.borderWidth > 0
        const node = lp.ed.node, surfaceNode = lp.ed.surfaceNode
        if (ThemeEdit.part === "edge" && edged) {
            out.push({ l: "Edge", node: node, part: "edge" })
            out.push({ l: "Face", node: node, part: "face" })
        } else if (ThemeEdit.part !== "ink") {
            out.push({ l: "Face", node: node, part: "face" })
            if (edged) out.push({ l: "Edge", node: node, part: "edge" })
        } else {
            out.push({ l: "Ink", node: node, part: "ink" })
            if (surfaceNode.length) {
                out.push({ l: "Face", node: surfaceNode, part: "face" })
                if (edged) out.push({ l: "Edge", node: surfaceNode, part: "edge" })
            }
        }
        return out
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
                width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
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
                width: Theme.ctl(24); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                onClicked: lp.ed.openAt(stateBtn, lp.kindStates.map(s => ({ label: lp.stateLabel(s), check: s === ThemeEdit.stateName,
                                                                       act: () => ThemeEdit.stateName = s })))
            }
        }
        // a stack's look and a key's inks, from the bar's arranger
        ArrangerLookRows { width: body.width; arranger: lp.ed ? lp.ed.arranger : null }
        Rectangle { width: parent.width; height: 1; color: Theme.border; visible: lp.partRows.length > 0 }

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
                            width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radiusMd
                            color: pr.shown.length ? pr.shown : "transparent"
                            border.width: 1
                            border.color: swMa.containsMouse ? Theme.borderStrong : Theme.border
                            MouseArea { id: swMa; anchors.fill: parent; hoverEnabled: true
                                        onClicked: lp.editColour(pr.modelData, pr.v) }
                        }
                        PushButton {
                            id: partMore
                            objectName: "partMenu" + pr.modelData.l
                            width: Theme.ctl(22); height: Theme.sp(22); pad: 0
                            label: "▾"; fontSize: 10
                            onClicked: lp.partMenu(partMore, pr.modelData, pr.v)
                        }
                    }
                }
            }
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
        // the element's own settings rows, as the docked inspector had them; its layout is Layout's
        Repeater {
            // words: only their type
            model: !lp.ed.reach.everything && E.byId(lp.ed.elementId)
                   ? E.byId(lp.ed.elementId).keys.filter(k => k.kind !== "layout" && (ThemeEdit.part !== "ink" || k.k === "typeRamp")) : []
            KeyRow {
                required property var modelData
                objectName: "key:" + String(modelData.k || "") + (modelData.sub ? ":" + modelData.sub : "")
                spec: modelData
                slot: lp.ed.slot
                menu: lp.ed.menu
                hostWindow: lp.ed
            }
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
        Rectangle { width: parent.width; height: 1; color: Theme.border; visible: glyphLink.visible }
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
        Rectangle { width: parent.width; height: 1; color: Theme.border; visible: lp.ed.reach.everything }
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
