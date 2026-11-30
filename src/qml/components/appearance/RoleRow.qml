import QtQuick
import ".."
import "../.."
import "elements.js" as E

// A palette role: its swatch and what it is — a colour, a fill, or the role
// it follows. The swatch opens the picker; ▾ offers the theme's value, the
// theme's swatches, recents, or following the parent role.
ARow {
    id: rr
    property string roleName
    property var picker: null      // ColorPicker
    property var menu: null        // DropMenu
    property var hostWindow: null

    reachRole: roleName
    readonly property var pal: ThemeBackend.palette
    readonly property var entry: (rr.pal, Theme.entryOf(rr.roleName))
    readonly property string follows: rr.entry === undefined ? Theme.roleParent(rr.roleName) : ""
    edited: (ThemeBackend.revision, ThemeBackend.rolesDirty([rr.roleName], false))
    value: {
        if (rr.entry === undefined)
            return rr.follows.length ? "follows " + E.roleLabel(rr.follows) : "Default"
        const from = (rr.entry !== null && typeof rr.entry === "object" && rr.entry.from !== undefined) ? String(rr.entry.from) : ""
        if (from.length) {
            const l = ThemeBackend.themeSwatches()
            for (let i = 0; i < l.length; ++i) if (String(l[i].id) === from) return String(l[i].name)
        }
        return Theme.entryLabel(rr.entry)
    }
    controlWidth: Theme.ctl(40) + Theme.gap(4) + Theme.ctl(22)
    onResetRequested: (from) => rr.openMenu(from)

    function edit() {
        const cur = rr.entry !== undefined ? rr.entry : Theme.roleColour(rr.roleName).toString()
        rr.picker.open(cur, ({ commit: (c) => AppearanceDraft.setRole(rr.roleName, c),
                               preview: (c) => ThemeBackend.previewPaletteColor(rr.roleName, c),
                               adaptive: true, tints: true, blend: true, roles: true }))
    }
    function openMenu(from) {
        const rows = []
        const te = ThemeBackend.themeEntry(rr.roleName)
        const own = AppearanceDraft.overrideOf(rr.roleName) !== undefined
        if (rr.follows.length || (own && (te === undefined || te === null))) {
            rows.push({ label: "Own colour…", act: () => rr.edit() })
            const p = Theme.roleParent(rr.roleName)
            if (p.length) rows.push({ label: "Follow " + E.roleLabel(p), act: () => AppearanceDraft.resetRole(rr.roleName) })
        } else {
            if (te !== undefined && te !== null)
                rows.push({ label: "Theme", entry: te, act: () => AppearanceDraft.resetRole(rr.roleName) })
            const sw = ThemeBackend.themeSwatches()
            for (let i = 0; i < sw.length; ++i) {
                const s = sw[i]
                rows.push({ label: String(s.name), entry: s.entry, rule: i === 0 && rows.length > 0,
                            act: () => AppearanceDraft.setRole(rr.roleName, Theme.stamped(s.entry, s.id)) })
            }
            const rs = rr.picker ? rr.picker.recentList() : []
            for (let i = 0; i < rs.length; ++i) {
                const e = rs[i]
                rows.push({ label: Theme.entryLabel(e), entry: e, rule: i === 0 && rows.length > 0,
                            act: () => { rr.picker.remember(e); AppearanceDraft.setRole(rr.roleName, e) } })
            }
        }
        if (!rows.length) return
        const p = from.mapToItem(null, 0, from.height + 2)
        rr.menu.openAt(rr.hostWindow, p.x, p.y, rows, from)
    }

    Row {
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.gap(4)
        Surface {
            objectName: "roleSwatch:" + rr.roleName
            width: Theme.ctl(40); height: Theme.sp(22); radius: Theme.radii.medium
            role: Theme.faceOf("button", swMa.containsMouse, swMa.pressed)
            borderWidth: Theme.hairline
            borderRole: swMa.containsMouse ? "borderStrong" : "border"
            EntryChip {
                anchors.centerIn: parent
                width: Theme.ctl(24); height: Theme.ctl(12)
                entry: rr.entry
                fallback: (rr.pal, Theme.roleColour(rr.roleName))
            }
            MouseArea { id: swMa; anchors.fill: parent; hoverEnabled: true; onClicked: rr.edit() }
        }
        PushButton {
            id: more
            objectName: "roleMenu:" + rr.roleName
            width: Theme.ctl(22); height: Theme.sp(22); pad: 0
            label: Theme.mark("caret"); fontSize: 10
            onClicked: rr.openMenu(more)
        }
    }
}
