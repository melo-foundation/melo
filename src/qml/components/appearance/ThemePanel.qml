import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "presetrows.js" as PresetRows

// The whole theme: its colour and transparency presets, advanced entries, tints
// and the shift over every colour.
Flickable {
    id: tp
    property var ed: null
    objectName: "panel:theme"
    visible: ThemeEdit.panel === "theme"
    contentHeight: body.implicitHeight + Theme.gap(12)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    readonly property bool allShifted: { const s = ThemeBackend.allShift; return s.hmode === "set" || s.l !== 0 || s.c !== 1 || s.h % 360 !== 0 }

    // ---- presets: the worn one's acts ----
    function presetOf(list, id) {
        for (const p of list) if (p.id === id) return p
        return null
    }
    function askName(title, initial, then) {
        tp.ed.dlg.prompt(title, initial, (name) => {
            if (name === null) return
            const n = String(name).trim()
            if (!n.length) { tp.ed.dlg.error("Name is empty. Type a name."); return }
            then(n)
        })
    }
    function colourMenu(from) {
        const id = ThemeBackend.wornColour, p = tp.presetOf(ThemeBackend.colourPresets, id)
        const own = p !== null && !p.builtIn
        const kind = p && p.mode === "light" ? "light" : p && p.mode === "dark" ? "dark"
                   : ThemeBackend.colourMode === "light" ? "light" : "dark"
        const rows = [{ label: "Save as preset…", act: () => tp.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName, (n) => {
            const kinds = kind === "light" ? ["Light", "Dark"] : ["Dark", "Light"]
            // after the key that accepted the name, or it answers this too
            Qt.callLater(() => tp.ed.dlg.ask("Light or dark?", kinds.concat(["Cancel"]), (i) => {
                if (i < 2) tp.afterPreset(ThemeBackend.saveColourPreset(n, kinds[i].toLowerCase()), n) }))
        }) }]
        if (own && ThemeBackend.colourCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("colours", id) })
        if (own) {
            rows.push({ label: "Rename…", rule: true, act: () => tp.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("colours", id, n)) })
            rows.push({ label: "Light", check: p.mode === "light", act: () => ThemeBackend.setPresetMode(id, "light") })
            rows.push({ label: "Dark", check: p.mode === "dark", act: () => ThemeBackend.setPresetMode(id, "dark") })
        }
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("colours", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => tp.deletePreset("colours", p) })
        tp.ed.openAt(from, rows)
    }
    function transparencyMenu(from) {
        const id = ThemeBackend.wornTransparency, p = tp.presetOf(ThemeBackend.transparencyPresets, id)
        const own = p !== null && !p.builtIn
        const rows = [{ label: "Save as preset…", act: () => tp.askName("Save as preset", p ? p.name + " 2" : ThemeBackend.activeName,
                                                                        (n) => tp.afterPreset(ThemeBackend.saveTransparencyPreset(n), n)) }]
        if (own && ThemeBackend.transparencyCustom) rows.push({ label: "Update preset", act: () => ThemeBackend.updatePreset("transparency", id) })
        if (own) rows.push({ label: "Rename…", rule: true, act: () => tp.askName("Rename preset", p.name, (n) => ThemeBackend.renamePreset("transparency", id, n)) })
        if (p && !ThemeBackend.activeBuiltIn) rows.push({ label: "Set as default", rule: !own, act: () => ThemeBackend.setDefaultPreset("transparency", id) })
        if (own) rows.push({ label: "Delete", rule: true, act: () => tp.deletePreset("transparency", p) })
        tp.ed.openAt(from, rows)
    }
    function afterPreset(id, name) { if (!id || !id.length) tp.ed.say("Could not save " + name + ".") }
    function deletePreset(kind, p) {
        tp.ed.dlg.ask("Delete " + p.name + "?", ["Delete", "Cancel"], (i) => { if (i === 0) ThemeBackend.deletePreset(kind, p.id) })
    }
    function pickPreset(kind, id) {
        if (kind === "transparency") { ThemeBackend.pickTransparency(id); return }
        const p = tp.presetOf(ThemeBackend.colourPresets, id)
        ThemeBackend.pickColour(p && p.mode === "light" ? "light" : "dark", id)
    }
    // the colour list's Custom, as Settings shows it among the swatches
    readonly property var colourCustom: PresetRows.wornCustom(ThemeBackend, ThemeBackend.colourPresets)
    function presetSelect(from, kind) {
        const list = kind === "transparency" ? ThemeBackend.transparencyPresets : ThemeBackend.colourPresets
        const custom = kind === "transparency" ? null : tp.colourCustom
        const worn = custom && custom.picked ? "" : kind === "transparency" ? ThemeBackend.wornTransparency : ThemeBackend.wornColour
        const rows = list.map((p, i) => ({ label: String(p.name), check: p.id === worn,
                                           rule: i > 0 && !p.builtIn && list[i - 1].builtIn,
                                           act: () => tp.pickPreset(kind, p.id) }))
        if (custom) rows.push({ label: String(custom.name), check: custom.picked === true, rule: true,
                                act: () => ThemeBackend.pickCustomColours(String(custom.mode || "")) })
        tp.ed.openAt(from, rows)
    }

    Column {
        id: body
        width: tp.width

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
                    label: (tp.colourCustom && tp.colourCustom.picked ? tp.colourCustom
                            : tp.presetOf(ThemeBackend.colourPresets, ThemeBackend.wornColour) || { name: "None" }).name
                    menu: tp.ed.menu
                    onClicked: tp.presetSelect(colourSel, "colours")
                }
                PushButton {
                    id: colourMore
                    objectName: "editorColourPresetMenu"
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                    onClicked: tp.colourMenu(colourMore)
                }
            }
        }
        AdvancedEntries {
            visible: ThemeBackend.colourPresets.length > 0
            menu: tp.ed.menu
            hostWindow: tp.ed
            names: tp.ed.names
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
                    label: (tp.presetOf(ThemeBackend.transparencyPresets, ThemeBackend.wornTransparency) || { name: "None" }).name
                    menu: tp.ed.menu
                    onClicked: tp.presetSelect(transSel, "transparency")
                }
                PushButton {
                    id: transMore
                    objectName: "editorTransparencyPresetMenu"
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "▾"; fontSize: 10
                    onClicked: tp.transparencyMenu(transMore)
                }
            }
        }

        Rectangle { width: parent.width; height: 1; color: Theme.border }
        TintRows {
            width: body.width
            ed: tp.ed
        }
        // over every colour, tinted or not
        ARow {
            objectName: "tint:All colours"
            label: "All colours"
            edited: tp.allShifted
            controlWidth: resetAll.implicitWidth
            PushButton {
                id: resetAll
                objectName: "allShiftReset"
                visible: tp.allShifted
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                height: Theme.sp(22); label: "Reset"; fontSize: 11
                onClicked: ThemeBackend.setAllShift(0, 1, 0)
            }
        }
        TintShiftRows { all: true; menu: tp.ed.menu }
    }
}
