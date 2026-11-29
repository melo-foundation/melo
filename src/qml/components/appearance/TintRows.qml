import QtQuick
import ".."
import "../.."
import "reach.js" as Reach

// The tints: the theme's own, or with `scoped` the Everything reach's scope's.
Column {
    id: trs
    property var ed: null
    property bool scoped: false
    // the tint whose shift rows show
    property string shiftOpen: ""

    function editTint(t, colour, at) {
        const scope = trs.scoped ? trs.ed.reach.scope : ""
        trs.ed.tintPicker.open(colour, ({ at: at, tint: t, layers: !scope.length,
            preview: (c) => ThemeBackend.previewTint(String(t.id), String(c), scope),
            commit: (c) => { if (scope.length) ThemeBackend.setScopeTint(scope, String(t.id), String(c))
                             else ThemeBackend.setTint(String(t.id), String(c)) } }))
    }
    function tintMenu(from, t, scopedHere) {
        const rows = []
        if (trs.scoped) {
            if (scopedHere) rows.push({ label: "Reset to theme", act: () => ThemeBackend.resetScopeTint(trs.ed.reach.scope, t.id) })
        } else {
            rows.push({ label: "Rename…", act: () => trs.ed.dlg.prompt("Rename tint", String(t.name), (name) => {
                if (name === null) return
                if (!String(name).trim().length) { trs.ed.dlg.error("Name is empty. Type a name."); return }
                ThemeBackend.renameTint(t.id, String(name)) }) })
            rows.push({ label: "Places…", act: () => trs.ed.openPlaces(t) })
            rows.push({ label: "Assign by picking…", act: () => {
                ThemeEdit.pendingTint = String(t.id)
                if (typeof PickBridge !== "undefined") PickBridge.active = true } })
            rows.push({ label: "Shift…", check: trs.shiftOpen === String(t.id),
                        act: () => trs.shiftOpen = trs.shiftOpen === String(t.id) ? "" : String(t.id) })
            if (!ThemeBackend.recordAdvanced) rows.push({ label: "Delete", rule: true, act: () => ThemeBackend.deleteTint(t.id) })
        }
        trs.ed.openAt(from, rows)
    }

    ARow {
        objectName: trs.scoped ? "rowScopedTints" : "rowTints"
        label: trs.scoped ? "Tints in " + Reach.scopeWords(trs.ed.reach.scope, ThemeEdit.scopeLabels)[Reach.isElement(trs.ed.reach.scope) ? 0 : 1]
                          : "Tints"
        value: trs.scoped ? "" : String(ThemeBackend.tints.length)
        // the count in the column the tints' places take
        controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
    }
    Repeater {
        model: ThemeBackend.tints
        Column {
            id: tcol
            required property var modelData
            width: trs.width
            ARow {
                id: tr
                readonly property var modelData: tcol.modelData
                readonly property var scopeTints: (ThemeBackend.revision, trs.scoped ? ThemeBackend.scopeTints(trs.ed.reach.scope) : ({}))
                readonly property var own: tr.scopeTints[tr.modelData.id]
                readonly property string colour: tr.own && tr.own.colour ? String(tr.own.colour) : String(tr.modelData.colour)
                readonly property bool shifted: {
                    const s = tr.modelData.shift
                    return !trs.scoped && !!s && (s.hmode === "set" || Number(s.l || 0) !== 0
                           || (s.c !== undefined && Number(s.c) !== 1) || Number(s.h || 0) % 360 !== 0)
                }
                readonly property int layerCount: !trs.scoped && tr.modelData.layers ? tr.modelData.layers.length : 0
                objectName: (trs.scoped ? "scopedTint:" : "tint:") + tr.modelData.name
                label: tr.modelData.name
                edited: tr.own !== undefined || tr.shifted || tr.layerCount > 0
                // a desktop colour leads with its name, unless the tint is called that
                readonly property string follows: tr.modelData.follows && tr.modelData.follows !== tr.modelData.name
                                                  ? tr.modelData.follows + " · " : ""
                value: trs.scoped ? (tr.own !== undefined ? tr.colour : "theme")
                                  : tr.follows + tr.modelData.places + (tr.modelData.places === 1 ? " place" : " places")
                                    + (tr.layerCount > 0 ? " · " + tr.layerCount + (tr.layerCount === 1 ? " layer" : " layers") : "")
                controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
                              + (tr.shifted ? tShiftReset.implicitWidth + Theme.gap(4) : 0)
                onHoveredChanged: {
                    ThemeEdit.outlineRoles = hovered ? tr.modelData.roles : []
                    ThemeEdit.outlineScope = hovered && trs.scoped ? trs.ed.reach.scope : ""
                }
                Row {
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.gap(4)
                    PushButton {
                        id: tShiftReset
                        objectName: trs.scoped ? "" : "tintShiftReset:" + tr.modelData.name
                        visible: tr.shifted
                        height: Theme.sp(22); label: "Reset"; fontSize: 11
                        onClicked: ThemeBackend.setTintShift(String(tr.modelData.id), 0, 1, 0)
                    }
                    EntryChip {
                        width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                        entry: tr.own && tr.own.colour ? tr.colour
                             : (tr.modelData.chip !== undefined ? tr.modelData.chip : tr.colour)
                        fallback: tr.colour
                        borderWidth: Theme.hairline
                        borderColor: tMa.containsMouse ? Theme.borderStrong : Theme.border
                        MouseArea {
                            id: tMa; anchors.fill: parent; hoverEnabled: true
                            onClicked: trs.editTint(tr.modelData, tr.own && tr.own.colour ? tr.colour : String(tr.modelData.entry || tr.colour), parent)
                        }
                    }
                    PushButton {
                        id: tMore
                        objectName: (trs.scoped ? "scopedTintMenu:" : "tintMenu:") + tr.modelData.name
                        width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                        onClicked: trs.tintMenu(tMore, tr.modelData, tr.own !== undefined)
                    }
                }
            }
            // what the tint adds to every place: Shift… in its ⋯
            TintShiftRows {
                menu: trs.ed.menu
                tint: tcol.modelData
                visible: !trs.scoped && trs.shiftOpen === String(tcol.modelData.id)
            }
        }
    }
    // the list's own actions, under it
    Row {
        objectName: trs.scoped ? "" : "tintsFooter"
        visible: !trs.scoped
        x: Theme.gap(10)
        topPadding: Theme.gap(4); bottomPadding: Theme.gap(6)
        spacing: Theme.gap(4)
        PushButton {
            objectName: trs.scoped ? "" : "editorNewTint"
            height: Theme.sp(22); label: "New tint"; fontSize: 11
            onClicked: trs.ed.picker.open("#808080", ({ commit: (c) => ThemeBackend.addTint(String(c)) }))
        }
        PushButton {
            objectName: trs.scoped ? "" : "editorSuggestTints"
            enabled: !ThemeBackend.recordAdvanced
            height: Theme.sp(22); label: "Suggest tints"; fontSize: 11
            onClicked: { if (ThemeBackend.suggestTints() === 0) trs.ed.say("No tints to suggest") }
        }
    }
}
