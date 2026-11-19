import QtQuick
import QtQuick.Window
import ".."
import "../.."

// A style chosen by what it looks like: the head reads the style in use, its
// list has each style's picture (the part it changes, in the worn theme
// with it on, baked as the theme tiles are), the one in use ticked, then
// `more` under a rule.
// options: [{ value, label, preview }], preview a theme id or a
// "variant:<kind>:<preset>"; more: DropMenu rows.
SelectHead {
    id: sp
    property var options: []
    property string value
    property string note: ""   // after the value: a slot's unsaved arrangement
    property var more: []
    signal picked(string v)
    function labelFor(v) { for (const o of options) if (o.value === v) return o.label; return v }
    label: labelFor(value) + note
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    width: Theme.sp(170)
    // the rows the list opens with: the styles, then the actions
    function rows() {
        const out = options.map(o => ({ label: String(o.label), picture: String(o.preview), check: o.value === sp.value,
                                        act: () => sp.picked(String(o.value)) }))
        const extra = typeof more === "function" ? more() : more
        for (let i = 0; i < extra.length; ++i) out.push(i === 0 ? Object.assign({ rule: true }, extra[i]) : extra[i])
        return out
    }
    readonly property DropMenu dm: menu as DropMenu
    // the pictures at the list's size, the one in use first; `now` for an open list
    function bake(now) {
        if (typeof PreviewBaker === "undefined" || !PreviewBaker || !sp.dm) return
        const host = sp.Window.window
        const ids = options.map(o => String(o.preview))
        const cur = options.findIndex(o => o.value === sp.value)
        if (cur > 0) ids.unshift(ids.splice(cur, 1)[0])
        const sz = sp.dm.picSize(ids.length ? ids[0] : "")
        PreviewBaker.bakeAll(ids, host ? host.devicePixelRatio : 1, sz.w, sz.h, now)
    }
    // baked ahead while the head shows, and again once the theme moves
    readonly property bool shown: visible && Window.window !== null && Window.window.visible
    Timer { id: ahead; interval: 400; onTriggered: if (sp.shown) sp.bake(false) }
    onShownChanged: if (shown) ahead.restart()
    onOptionsChanged: ahead.restart()
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onRevisionChanged() { ahead.restart() }
    }
    onClicked: {
        const menu = sp.dm
        if (!menu) return
        if (menu.visible && menu.owner === sp) { menu.close(); return }
        sp.bake(true)
        const p = sp.mapToItem(null, 0, sp.height + 2)
        menu.openAt(sp.Window.window, p.x, p.y, rows(), sp)
    }
}
