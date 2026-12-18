pragma Singleton
import QtQuick
import "../.."
import "pick.js" as PickJs
import "reach.js" as Reach
import "editorwin.js" as W

QtObject {
    id: te

    property bool open: false
    property var item: null
    property var window: null
    property string role: ""
    property string part: "face"
    property var surfaceItem: null
    property string surfaceRole: ""
    property var scopes: []
    property var scopeLabels: ({})
    property string element: ""
    property int reachIndex: 0
    property string stateName: ""
    property string typeStep: ""
    property var outlineRoles: []
    property string outlineScope: ""
    property var placesOutline: []
    property string placesPick: ""
    property var placesBackend: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
    property var placesMemo: ({})
    property Connections placesWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        ignoreUnknownSignals: true
        function onRevisionChanged() { te.placesMemo = ({}) }
        function onPaletteChanged() { te.placesMemo = ({}) }
    }
    property var selRoles: []
    property string selScope: ""
    property bool selAll: false
    property int selGen: 0
    property int pickGen: 0
    property string pendingTint: ""
    property var hosts: []
    property string layoutPick: ""
    property bool fromLayout: false
    property var layoutWindow: null
    property string panel: "look"
    property bool pinned: false
    property string lastPanel: "look"
    property string glyph: "play"
    property bool inGlyph: false
    property var store: typeof Settings !== "undefined" ? Settings : null
    property bool restored: false
    function state() { return { panel: te.panel, pinned: te.pinned, last: te.lastPanel } }
    function apply(st) { te.pinned = st.pinned; te.lastPanel = st.last; te.panel = st.panel }
    function choose(id) { te.apply(W.railClick(id, te.state())) }
    function pin() { te.apply(W.pin(te.state())) }
    function recall() {
        if (te.restored) return
        te.apply(W.restore(te.store ? te.store.uiGet("editor", null) : null))
        te.written = JSON.stringify(te.state())
        te.restored = true
    }
    property string written: ""
    function remember() {
        const st = JSON.stringify(te.state())
        if (!te.restored || !te.store || st === te.written) return
        te.written = st
        te.store.uiSet("editor", te.state())
    }
    onPanelChanged: Qt.callLater(te.remember)
    onPinnedChanged: Qt.callLater(te.remember)
    onLastPanelChanged: Qt.callLater(te.remember)

    function kindItemOf(it) {
        for (let x = it; x; x = x.parent) {
            if (x.inkRole !== undefined && typeof x.ink === "string" && x.ink.length > 0) return x
            if (x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0) return x
        }
        return null
    }
    function isKind(x) {
        return (x.inkRole !== undefined && typeof x.ink === "string" && x.ink.length > 0)
            || (x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0)
    }
    function isInk(it) { return it !== null && it.inkRole !== undefined }
    function roleOf(it) { return it === null ? "" : isInk(it) ? String(it.ink) : typeof it.role === "string" ? it.role : "" }
    function isSurface(x) { return x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0 }
    function surfaceOf(it) {
        for (let x = it; x; x = x.parent) {
            if (isSurface(x)) return x
            const kids = x.children || []
            for (let i = 0; i < kids.length; ++i) {
                const k = kids[i]
                if (k !== it && isSurface(k) && k.visible && Math.abs(k.width - x.width) < 1 && Math.abs(k.height - x.height) < 1)
                    return k
            }
        }
        return null
    }
    function nodeOf(role) {
        const names = typeof ThemeBackend !== "undefined" ? ThemeBackend.nodeNames : ({})
        return names[role] !== undefined ? String(names[role]) : role
    }
    function pick(it, win, edge, glyph) {
        te.place(it, win, edge, glyph)
        te.pickGen++
    }
    function place(it, win, edge, glyph) {
        te.item = it
        te.window = win
        te.role = te.roleOf(it)
        te.part = te.isInk(it) ? "ink" : edge === true ? "edge" : "face"
        te.surfaceItem = te.surfaceOf(it)
        te.surfaceRole = te.surfaceItem ? String(te.surfaceItem.role) : ""
        te.scopes = it ? Theme.scopesOf(it) : []
        te.scopeLabels = te.labelsOf(it)
        const el = it ? PickJs.elementItem(it) : null
        te.element = el ? PickJs.ownElement(el) : ""
        te.reachIndex = Reach.ownIndex(te.scopes)
        te.stateName = ""
        te.typeStep = ""
        te.inGlyph = te.isGlyph(it) && glyph !== false
        if (te.isGlyph(it)) te.glyph = it.name
    }
    function clear() { pick(null, null) }
    function pickRole(role, el, win, part) {
        const by = el ? PickJs.drawing(el, role, [], 1) : []
        te.place(by.length ? by[0] : el, win, part === "edge")
        const type = Theme.tree.type[role]
        te.role = role
        te.part = type === "ink" ? "ink" : part === "edge" ? "edge" : "face"
        if (type === "line") { te.surfaceItem = null; te.surfaceRole = "" }
        else if (type !== "ink") { te.surfaceItem = by.length && te.isSurface(by[0]) ? by[0] : null; te.surfaceRole = role }
        te.inGlyph = false
        te.pickGen++
    }
    property string reveal: ""
    property int revealGen: 0
    function showRow(name) { te.reveal = name; te.revealGen++ }
    property var flashItem: null
    property Timer flashTimer: Timer { interval: 1500; onTriggered: te.flash(null) }
    function flash(it) {
        if (te.flashItem && te.flashItem.flashed !== undefined) te.flashItem.flashed = false
        te.flashItem = it
        if (it && it.flashed !== undefined) { it.flashed = true; te.flashTimer.restart() }
    }
    function isGlyph(it) { return te.isInk(it) && typeof it.name === "string" && Theme.glyphNames.indexOf(it.name) >= 0 }
    function glyphIn(it) {
        if (!it || !it.visible) return null
        if (te.isGlyph(it)) return it
        const kids = it.children || []
        for (let i = 0; i < kids.length; ++i) { const g = te.glyphIn(kids[i]); if (g) return g }
        return null
    }

    function pickInLayout(key, target, win, glyph) {
        te.layoutPick = key
        if (!target) return
        te.fromLayout = true
        try { te.pick(target, win, false, glyph === true) } finally { te.fromLayout = false }
    }
    function layoutTarget(slot) {
        if (!slot) return null
        if (!(slot.isBox === true || slot.root === true)) {
            const g = te.groundOf(slot)
            if (te.isSurface(g)) return g
            const k = te.firstPart(slot)
            if (k) return k
        }
        for (let x = slot; x; x = x.parent) {
            const g = te.groundOf(x)
            if (te.isSurface(g)) return g
        }
        return null
    }
    function firstPart(it) {
        const kids = it.children || []
        for (let i = 0; i < kids.length; ++i) {
            const k = kids[i]
            if (!k.visible) continue
            if (te.kindItemOf(k) === k && PickJs.pickable(k)) return k
            const f = te.firstPart(k)
            if (f) return f
        }
        return null
    }

    function isElementScope(s) { return String(s).indexOf(".") > 0 }
    function labelOf(x) {
        const keys = ["themeLabel", "label", "tooltip", "a11yName"]
        for (let i = 0; i < keys.length; ++i) {
            const v = x[keys[i]]
            if (typeof v === "string" && v.length) return v
        }
        return ""
    }
    function labelsOf(it) {
        const out = {}
        for (let x = it; x; x = x.parent) {
            const s = Theme.scopeName(x)
            if (s && te.isElementScope(s) && out[s] === undefined) out[s] = te.labelOf(x)
        }
        return out
    }

    function pickContainerAt(depth) {
        let n = 0
        for (let x = te.item; x; x = x.parent) {
            if (!Theme.scopeName(x)) continue
            if (n++ === depth) { te.pick(te.groundOf(x), te.window); return }
        }
    }
    function pickContainer(scope) {
        for (let x = te.item; x; x = x.parent) {
            if (Theme.scopeName(x) === scope) {
                te.pick(te.groundOf(x), te.window)
                return
            }
        }
    }
    function groundOf(x) {
        const win = !x.parent && x.Window ? x.Window.window : null
        const declared = x.themeGround !== undefined ? x.themeGround : win && win.themeGround !== undefined ? win.themeGround : null
        if (declared) return declared
        if (te.isSurface(x)) return x
        let hidden = null
        const queue = [].concat(x.children || [])
        while (queue.length) {
            const it = queue.shift()
            if (Theme.scopeName(it)) continue
            if (te.isSurface(it)) {
                const r = it.mapToItem(x, 0, 0, it.width, it.height)
                if (Math.abs(r.x) < 1 && Math.abs(r.y) < 1 && Math.abs(r.width - x.width) < 1 && Math.abs(r.height - x.height) < 1) {
                    if (it.visible) return it
                    if (!hidden) hidden = it
                }
            }
            const kids = it.children || []
            for (let i = 0; i < kids.length; ++i) queue.push(kids[i])
        }
        return hidden || x
    }
}
