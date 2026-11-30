import QtQuick
import ".."
import "../.."
import "elements.js" as E
import "reach.js" as Reach

// The worn colour preset's exceptions (advanced entries): one row each, by element and key,
// with its `when` and Remove in its ⋯. Record as exceptions makes the editor's edits entries.
Column {
    id: adv
    objectName: "advancedEntries"
    property var menu: null
    property var hostWindow: null
    property var names: ({})
    width: parent ? parent.width : 300

    readonly property var entries: (ThemeBackend.revision, ThemeBackend.dirty, ThemeBackend.wornColour,
                                    ThemeBackend.wornTransparency, ThemeBackend.advancedEntries())
    // collapsed unless the worn preset has entries; a toggle after that
    property bool expanded: false
    property string expandedFor: ""
    property var openEntries: ({})
    readonly property string wornKey: ThemeBackend.activeId + "/" + ThemeBackend.wornColour
    onWornKeyChanged: adv.settle()
    Component.onCompleted: adv.settle()
    function settle() {
        if (adv.expandedFor === adv.wornKey) return
        adv.expandedFor = adv.wornKey
        adv.expanded = ThemeBackend.advancedEntries().length > 0
        adv.openEntries = ({})
    }

    function unesc(s) { return String(s).replace(/~1/g, "/").replace(/~0/g, "~") }
    function settingLabel(k) {
        for (const el of E.ELEMENTS)
            for (const key of el.keys || [])
                if (key.k === k && !key.extra) return String(key.l)
        return String(k)
    }
    function keyLabel(k) {
        const at = k.indexOf("::"), base = at >= 0 ? k.slice(0, at) : k, part = at >= 0 ? k.slice(at + 2) : ""
        const name = E.ROLE_LABELS[base] !== undefined ? E.ROLE_LABELS[base]
                   : Reach.kindWords(adv.names[base] !== undefined ? String(adv.names[base]) : base)[0]
        return part.length ? name + " " + part : name
    }
    function pointerLabel(ptr) {
        if (String(ptr).charAt(0) !== "/") return adv.settingLabel(ptr)
        const segs = String(ptr).slice(1).split("/").map(adv.unesc)
        let head = "", rest = []
        if (segs[0] === "palette") { head = adv.keyLabel(segs[1] || ""); rest = segs.slice(2) }
        else if (segs[0] === "scopes") {
            const where = Reach.scopeWords(segs[1] || "")[0]
            head = segs[2] === "tints" ? "Tints · " + where : adv.keyLabel(segs[2] || "") + " · " + where
            rest = segs.slice(3)
        } else if (segs[0] === "settings") { head = adv.settingLabel(segs[1] || ""); rest = segs.slice(2) }
        else if (segs[0] === "tints") { head = "Tints"; rest = [] }
        else { head = segs[0]; rest = segs.slice(1) }
        return [head].concat(rest).join(" › ")
    }
    function entryPointers(e) {
        const out = []
        for (const k in (e.set || {})) out.push({ op: "set", ptr: k, label: adv.pointerLabel(k) })
        for (const k in (e.add || {})) out.push({ op: "add", ptr: k, label: "+ " + adv.pointerLabel(k) })
        for (const k of (e.remove || [])) out.push({ op: "remove", ptr: k, label: "− " + adv.pointerLabel(k) })
        return out
    }
    function entryLabel(e) {
        const pts = adv.entryPointers(e)
        if (pts.length <= 2) return pts.map(p => p.label).join(", ")
        return pts[0].label + ", " + pts[1].label + " (+" + (pts.length - 2) + ")"
    }
    function toggleOpen(idx) {
        const o = Object.assign({}, adv.openEntries)
        if (o[idx]) delete o[idx]; else o[idx] = true
        adv.openEntries = o
    }
    function transparencyName(id) {
        for (const p of ThemeBackend.transparencyPresets) if (p.id === id) return String(p.name)
        return String(id)
    }
    function whenText(e) {
        const w = e.when || {}, out = []
        const t = w.transparency
        if (typeof t === "string") out.push(adv.transparencyName(t))
        else if (t && t.length) out.push(t.map(adv.transparencyName).join(", "))
        if (w.mode === "light") out.push("Light")
        else if (w.mode === "dark") out.push("Dark")
        if (w.effects === true) out.push("Effects on")
        else if (w.effects === false) out.push("Effects off")
        return out.join(" · ")
    }
    function idsOf(w) {
        const t = w.transparency
        return typeof t === "string" ? [t] : t && t.length ? Array.from(t) : []
    }
    function setWhen(e, ids, mode, effects) {
        const w = ({})
        if (ids.length) w.transparency = ids.length === 1 ? ids[0] : ids
        if (mode.length) w.mode = mode
        if (effects === true || effects === false) w.effects = effects
        ThemeBackend.setAdvancedWhen(e.index, w, e)
    }
    // a checklist: ticking keeps it open; Remove closes it
    function entryRows(e) {
        const w = e.when || {}, ids = adv.idsOf(w), mode = w.mode === "light" || w.mode === "dark" ? String(w.mode) : ""
        const fx = typeof w.effects === "boolean" ? w.effects : null
        const pts = adv.entryPointers(e)
        const rows = [{ label: "Transparency", heading: true },
                      { label: "Any", check: ids.length === 0, keep: true, act: () => adv.setWhen(e, [], mode, fx) }]
        for (const p of ThemeBackend.transparencyPresets) {
            const on = ids.indexOf(p.id) >= 0
            rows.push({ label: String(p.name), check: on, keep: true,
                        act: () => adv.setWhen(e, on ? ids.filter(i => i !== p.id) : ids.concat([p.id]), mode, fx) })
        }
        rows.push({ label: "Mode", heading: true, rule: true })
        rows.push({ label: "Any", check: mode === "", keep: true, act: () => adv.setWhen(e, ids, "", fx) })
        rows.push({ label: "Light", check: mode === "light", keep: true, act: () => adv.setWhen(e, ids, "light", fx) })
        rows.push({ label: "Dark", check: mode === "dark", keep: true, act: () => adv.setWhen(e, ids, "dark", fx) })
        rows.push({ label: "Effects", heading: true, rule: true })
        rows.push({ label: "Any", check: fx === null, keep: true, act: () => adv.setWhen(e, ids, mode, null) })
        rows.push({ label: "Effects on", check: fx === true, keep: true, act: () => adv.setWhen(e, ids, mode, true) })
        rows.push({ label: "Effects off", check: fx === false, keep: true, act: () => adv.setWhen(e, ids, mode, false) })
        if (pts.length > 1)
            rows.push({ label: adv.openEntries[e.index] ? "Hide pointers" : "Inspect pointers (" + pts.length + ")",
                        rule: true, act: () => adv.toggleOpen(e.index) })
        rows.push({ label: "Remove", rule: true, act: () => ThemeBackend.removeAdvanced(e.index, e) })
        return rows
    }
    function entryMenu(from, e) {
        const p = from.mapToItem(null, 0, from.height + 2)
        // after a tick, the entry as it now stands
        const fresh = () => adv.entryRows(ThemeBackend.advancedEntries().find((x) => x.index === e.index) || e)
        adv.menu.openAt(adv.hostWindow, p.x, p.y, adv.entryRows(e), from)
        adv.menu.rowsOf = fresh
    }

    ARow {
        objectName: "rowAdvanced"
        label: "Exceptions"
        value: String(adv.entries.length)
        controlWidth: Theme.ctl(22)
        PushButton {
            objectName: "advancedExpand"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            width: Theme.ctl(22); height: Theme.sp(22); pad: 0
            label: Theme.mark(adv.expanded ? "open" : "closed"); fontSize: 10
            onClicked: adv.expanded = !adv.expanded
        }
    }
    Repeater {
        model: adv.expanded ? adv.entries : []
        Column {
            id: entryGroup
            required property var modelData
            required property int index
            width: adv.width
            ARow {
                id: er
                objectName: "advancedEntry" + entryGroup.index
                label: adv.entryLabel(entryGroup.modelData)
                value: adv.whenText(entryGroup.modelData)
                valueInk: entryGroup.modelData.holds ? "textDim" : "textFaint"
                controlWidth: Theme.ctl(22)
                PushButton {
                    id: entryMore
                    objectName: "advancedMenu" + entryGroup.index
                    anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                    onClicked: adv.entryMenu(entryMore, entryGroup.modelData)
                }
            }
            Repeater {
                model: adv.openEntries[entryGroup.modelData.index] ? adv.entryPointers(entryGroup.modelData) : []
                ARow {
                    id: ptrRow
                    required property var modelData
                    required property int index
                    objectName: "advancedPtr:" + entryGroup.index + ":" + index
                    label: "  " + modelData.label
                    value: ""
                    valueShown: false
                    controlWidth: Theme.ctl(22)
                    PushButton {
                        anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                        width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: "×"; fontSize: 11
                        onClicked: ThemeBackend.removeAdvancedPointer(entryGroup.modelData.index, ptrRow.modelData.op,
                                                                      ptrRow.modelData.ptr, entryGroup.modelData)
                    }
                }
            }
        }
    }
    // under the list it records into
    ARow {
        objectName: "rowAdvancedRecord"
        label: "Record as exceptions"
        valueShown: false
        controlWidth: recToggle.width
        MToggle {
            id: recToggle
            objectName: "advancedRecord"
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            checked: ThemeBackend.recordAdvanced
            onToggled: (v) => ThemeBackend.recordAdvanced = v
        }
    }
}
