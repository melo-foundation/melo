import QtQuick
import ".."
import "../.."

// Window › the frame's bands, outermost first: each a width and its own
// colour or a border role (theme-format.md windowFrame; at most 8).
Column {
    id: br
    width: parent ? parent.width : 300
    property var menu: null
    property var hostWindow: null
    property var picker: null          // ColorPicker
    // what the rows read and where they write; tests swap them
    property var settings: typeof ThemeBackend !== "undefined" ? ThemeBackend.authoredSettings : ({})
    property var theirs: (br.settings, typeof ThemeBackend !== "undefined" ? ThemeBackend.themeValue("windowFrame") : undefined)
    property var writer: (k, v) => AppearanceDraft.setKey(k, v)
    property var roleWriter: (r, c) => AppearanceDraft.setRole(r, c)

    readonly property int most: 8
    readonly property var frame: br.settings && br.settings.windowFrame && typeof br.settings.windowFrame === "object"
                                 ? br.settings.windowFrame : ({})
    // a band's colour is an entry (a fill, or {colour, tint}), kept as it is
    readonly property var bands: {
        const bs = br.frame.bands, out = []
        if (bs) for (let i = 0; i < bs.length; ++i) {
            const b = { width: Number(bs[i].width) || 0 }
            if (bs[i].role !== undefined && String(bs[i].role).length) b.role = String(bs[i].role)
            else b.colour = bs[i].colour !== undefined ? JSON.parse(JSON.stringify(bs[i].colour)) : ""
            out.push(b)
        }
        return out
    }
    readonly property var roles: [ { k: "windowBorder", l: "Border" }, { k: "windowBorderOuter", l: "Outer line" },
                                   { k: "windowBorderInner", l: "Inner line" },
                                   { k: "windowBorderLight", l: "Light" } ]
    function roleLabel(k) {
        for (const r of br.roles) if (r.k === k) return r.l
        return k
    }
    // a copy to change: the bands property is the binding's own array
    function copy() { return JSON.parse(JSON.stringify(br.bands)) }
    function write(list) {
        const o = JSON.parse(JSON.stringify(br.frame))
        if (list.length) o.bands = list; else delete o.bands
        br.writer("windowFrame", o)
    }
    function setWidth(i, w) {
        const l = br.copy()
        if (i >= l.length) return
        l[i].width = w
        br.write(l)
    }
    function setColour(i, c) {
        const l = br.copy()
        if (i >= l.length) return
        l[i] = { width: l[i].width, colour: c }
        br.write(l)
    }
    function setRole(i, r) {
        const l = br.copy()
        if (i >= l.length) return
        l[i] = { width: l[i].width, role: r }
        br.write(l)
    }
    function add() {
        const l = br.copy()
        if (l.length >= br.most) return
        l.push({ width: 2, colour: Theme.roleColour("windowBorder").toString() })
        br.write(l)
    }
    function remove(i) {
        const l = br.copy()
        l.splice(i, 1)
        br.write(l)
    }
    function allRoles() {
        const seen = {}, out = []
        for (const r of Theme.surfaceRoles.concat(Object.keys(Theme.p || {}))) {
            if (!r || r.charAt(0) === "~" || r.indexOf("@") >= 0 || r.indexOf("::") >= 0 || seen[r]) continue
            seen[r] = true; out.push(r)
        }
        return out
    }
    function edit(i) {
        const b = br.bands[i]
        if (!b || !br.picker) return
        if (b.role !== undefined) {
            const e = Theme.entryOf(b.role)
            br.picker.open(e !== undefined ? e : Theme.roleColour(b.role).toString(),
                           ({ adaptive: true, tints: true, blend: true, roles: true, keys: br.allRoles(), key: b.role,
                              commit: (c) => br.roleWriter(b.role, c), commitKey: (k) => br.setRole(i, k) }))
            return
        }
        const own = b.colour !== undefined && b.colour !== "" ? b.colour : Theme.roleColour("windowBorder").toString()
        br.picker.open(own, ({ adaptive: true, tints: true, blend: true, roles: true, keys: br.allRoles(), key: "",
                               commit: (c) => br.setColour(i, c), commitKey: (k) => br.setRole(i, k) }))
    }
    function openAt(from, rows) {
        const p = from.mapToItem(null, 0, from.height + 2)
        br.menu.openAt(br.hostWindow, p.x, p.y, rows, from)
    }
    function bandMenu(from, i) {
        const b = br.bands[i]
        const rows = [{ label: "Own colour", check: b.role === undefined,
                        act: () => { if (b.role !== undefined) br.setColour(i, Theme.roleColour(b.role).toString()) } }]
        for (const r of br.roles)
            rows.push({ label: r.l, check: b.role === r.k, entry: Theme.entryOf(r.k), act: () => br.setRole(i, r.k) })
        rows.push({ label: "Remove", rule: true, act: () => br.remove(i) })
        br.openAt(from, rows)
    }

    ARow {
        id: head
        objectName: "rowFrameBands"
        readonly property string themeScope: "editor.frameBands"
        label: "Frame bands"
        value: br.bands.length ? String(br.bands.length) : "None"
        edited: JSON.stringify(br.frame) !== JSON.stringify(br.theirs && typeof br.theirs === "object" ? br.theirs : ({}))
        onResetRequested: (from) => { if (edited) br.openAt(from, [{ label: "Theme", act: () => br.writer("windowFrame",
                                                     br.theirs && typeof br.theirs === "object" ? br.theirs : ({})) }]) }
        controlWidth: addBtn.implicitWidth + (clearBtn.visible ? Theme.gap(4) + clearBtn.implicitWidth : 0)
        Row {
            anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.gap(4)
            PushButton {
                id: clearBtn
                objectName: "bandsClear"
                visible: br.bands.length > 0
                height: Theme.sp(22); label: "Clear"; fontSize: 11
                onClicked: br.write([])
            }
            PushButton {
                id: addBtn
                objectName: "bandsAdd"
                enabled: br.bands.length < br.most
                height: Theme.sp(22); label: "Add"; fontSize: 11
                onClicked: br.add()
            }
        }
    }
    Repeater {
        model: br.bands.length
        ARow {
            id: bandRow
            required property int index
            readonly property var band: br.bands[index] || ({ width: 0 })
            objectName: "band:" + index
            label: "Band " + (index + 1)
            value: Math.round(widthSl.live) + (bandRow.band.role !== undefined ? " · " + br.roleLabel(bandRow.band.role) : "")
            controlWidth: Theme.sp(80) + Theme.ctl(40) + Theme.ctl(22) + 2 * Theme.gap(4)
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                MSlider {
                    id: widthSl
                    objectName: "bandWidth:" + bandRow.index
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(80); height: Theme.sp(24)
                    from: 0; to: 32; step: 1
                    value: bandRow.band.width
                    onCommitted: (v) => br.setWidth(bandRow.index, Math.round(v))
                }
                Surface {
                    id: chip
                    objectName: "bandColour:" + bandRow.index
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
                    role: Theme.faceOf("button", chipMa.containsMouse, chipMa.pressed)
                    borderWidth: Theme.hairline
                    borderRole: chipMa.containsMouse ? "borderStrong" : "border"
                    EntryChip {
                        anchors.centerIn: parent
                        width: Theme.ctl(24); height: Theme.ctl(12)
                        entry: bandRow.band.role !== undefined ? Theme.entryOf(bandRow.band.role) : bandRow.band.colour
                        fallback: bandRow.band.role !== undefined ? Theme.roleColour(bandRow.band.role) : Qt.color("#00000000")
                    }
                    MouseArea { id: chipMa; anchors.fill: parent; hoverEnabled: true; onClicked: br.edit(bandRow.index) }
                }
                PushButton {
                    id: bandMore
                    objectName: "bandMenu:" + bandRow.index
                    width: Theme.ctl(22); height: Theme.sp(22); pad: 0; label: Theme.mark("more"); fontSize: 12
                    onClicked: br.bandMenu(bandMore, bandRow.index)
                }
            }
        }
    }
}
