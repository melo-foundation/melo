pragma Singleton
import QtQuick
import "../.."
import "pick.js" as PickJs
import "reach.js" as Reach
import "editorwin.js" as W

// The appearance editor's state, shared by the editor window and the pick
// overlay in every melo window: what is picked, at which reach, and what the
// overlays outline.
QtObject {
    id: te

    property bool open: false
    // the picked thing, in whichever window it is
    property var item: null
    property var window: null
    // its kind: the legacy role it draws (a face, or an ink), and which
    property string role: ""
    property string part: "face"          // "face" or "edge" for a surface, "ink" for words and glyphs
    property var surfaceItem: null        // the surface it sits on, for the face and edge rows
    property string surfaceRole: ""
    property var scopes: []               // its containers, innermost first
    property var scopeLabels: ({})        // an element scope's name on screen, by scope
    property string element: ""           // elements.js, for its settings rows
    property int reachIndex: 0
    property string stateName: ""         // a state node of the kind, "" at rest
    property string typeStep: ""          // the Type rows' step; "" is the element's own (elements.js typeStepOf)
    // what every overlay outlines besides the hover and the pick: items drawing
    // these roles, inside `outlineScope` when set
    property var outlineRoles: []
    property string outlineScope: ""
    // a tint's Places window: the items its hovered or chosen row outlines in every
    // window, and the tint a Pick there assigns ("" none)
    property var placesOutline: []
    property string placesPick: ""
    // what resolves a part's key (ThemeBackend; a test's stand-in), and the
    // resolved keys by selector, part and scopes, dropped at each edit
    property var placesBackend: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
    property var placesMemo: ({})
    property Connections placesWatch: Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        ignoreUnknownSignals: true
        function onRevisionChanged() { te.placesMemo = ({}) }
        function onPaletteChanged() { te.placesMemo = ({}) }
    }
    // what an edit at the chosen reach changes, outlined while something is
    // picked: items drawing these roles inside selScope, or with selAll every
    // kind item inside it (the editor sets them; selGen moves with each)
    property var selRoles: []
    property string selScope: ""
    property bool selAll: false
    property int selGen: 0
    property int pickGen: 0
    // a tint waiting for the next pick (the editor › a tint › Assign by picking…)
    property string pendingTint: ""
    // the overlay in each open window (PickHost), for counts across windows
    property var hosts: []
    // the bar's pick (a barkeys.js key in Theme.arrangeSlot's edited root), "" none
    property string layoutPick: ""
    // true only while pickInLayout picks the colours, so the arranger does not take them back
    property bool fromLayout: false
    // the window whose bar the arranger outlines the pick on, null while it is hidden
    property var layoutWindow: null
    // the editor's open panel: "layers", "look", "layout", "glyphs" or "theme"; a pick never changes it
    property string panel: "look"
    // Layers as a column beside the panel, and the last other panel opened (editorwin.js)
    property bool pinned: false
    property string lastPanel: "look"
    // the glyph the Glyphs panel shows: a pick on a glyph selects it
    property string glyph: "play"
    // the pick is a glyph: its button's child in Layers, its rows in Look
    property bool inGlyph: false
    // where they are kept between sessions: Settings, or a test's stand-in
    property var store: typeof Settings !== "undefined" ? Settings : null
    // read from the store once a session, as the editor is first built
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
    // one write per change, after apply has set all three
    // each write is a sidecar RPC and a settings file write: none for an unchanged state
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

    // the nearest item at or above `it` that draws a kind: a surface by its
    // role, or words and glyphs by their ink
    function kindItemOf(it) {
        for (let x = it; x; x = x.parent) {
            if (x.inkRole !== undefined && typeof x.ink === "string" && x.ink.length > 0) return x
            if (x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0) return x
        }
        return null
    }
    // `it` itself draws a kind (kindItemOf(it) === it, without the climb)
    function isKind(x) {
        return (x.inkRole !== undefined && typeof x.ink === "string" && x.ink.length > 0)
            || (x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0)
    }
    function isInk(it) { return it !== null && it.inkRole !== undefined }
    // an element's own box draws nothing: no role
    function roleOf(it) { return it === null ? "" : isInk(it) ? String(it.ink) : typeof it.role === "string" ? it.role : "" }
    function isSurface(x) { return x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0 }
    // the surface a thing sits on: itself, an ancestor, or an ancestor's
    // ground (a surface child that fills it, as a card's does)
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
    // `edge`: the press was on the surface's border, so its edge leads; `glyph`
    // false: a glyph picked stands for its faceless button
    function pick(it, win, edge, glyph) {
        te.place(it, win, edge, glyph)
        te.pickGen++
    }
    // the pick's fields, without telling anyone
    function place(it, win, edge, glyph) {
        te.item = it
        te.window = win
        te.role = te.roleOf(it)
        te.part = te.isInk(it) ? "ink" : edge === true ? "edge" : "face"
        te.surfaceItem = te.surfaceOf(it)
        te.surfaceRole = te.surfaceItem ? String(te.surfaceItem.role) : ""
        te.scopes = it ? Theme.scopesOf(it) : []
        te.scopeLabels = te.labelsOf(it)
        // its element (elements.js), by marker, objectName or type: the player bar's rows come with it
        const el = it ? PickJs.elementItem(it) : null
        te.element = el ? PickJs.ownElement(el) : ""
        te.reachIndex = Reach.ownIndex(te.scopes)
        te.stateName = ""
        te.typeStep = ""
        te.inGlyph = te.isGlyph(it) && glyph !== false
        if (te.isGlyph(it)) te.glyph = it.name
    }
    function clear() { pick(null, null) }
    // A role at an element, drawn there or not, picked as a click on it would be:
    // the element's item drawing it, else the element itself standing for it.
    // `part` "edge" leads with its Edge row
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
    // the row a Find choice shows: its panel scrolls to the item of that objectName and marks it
    property string reveal: ""
    property int revealGen: 0
    function showRow(name) { te.reveal = name; te.revealGen++ }
    // the row a reveal marks, for a moment
    property var flashItem: null
    property Timer flashTimer: Timer { interval: 1500; onTriggered: te.flash(null) }
    function flash(it) {
        if (te.flashItem && te.flashItem.flashed !== undefined) te.flashItem.flashed = false
        te.flashItem = it
        if (it && it.flashed !== undefined) { it.flashed = true; te.flashTimer.restart() }
    }
    function isGlyph(it) { return te.isInk(it) && typeof it.name === "string" && Theme.glyphNames.indexOf(it.name) >= 0 }
    // the first shown glyph at or under `it`, depth first; null none
    function glyphIn(it) {
        if (!it || !it.visible) return null
        if (te.isGlyph(it)) return it
        const kids = it.children || []
        for (let i = 0; i < kids.length; ++i) { const g = te.glyphIn(kids[i]); if (g) return g }
        return null
    }

    // a pick on the bar: its key, then the colours of `target`; none keeps the colour pick.
    // `glyph`: the item's glyph picked; else a glyph target stands for its faceless button
    function pickInLayout(key, target, win, glyph) {
        te.layoutPick = key
        if (!target) return
        te.fromLayout = true
        try { te.pick(target, win, false, glyph === true) } finally { te.fromLayout = false }
    }
    // The colour item a layout slot maps to: a leaf's own ground, else its first
    // part; a stack's (or the bar root's) look, else its container's ground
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
    // the first visible kind item under `it`, depth first, worth stepping to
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

    // An element scope ("tab.library", "bar.play": one with a dot) names one
    // thing on screen; its name is the words the user sees on it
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

    // a container crumb: the picked item's container `depth` scopes out (te.scopes'
    // index), picked by its own ground
    function pickContainerAt(depth) {
        let n = 0
        for (let x = te.item; x; x = x.parent) {
            if (!Theme.scopeName(x)) continue
            if (n++ === depth) { te.pick(te.groundOf(x), te.window); return }
        }
    }
    // the picked item's innermost container named `scope`, picked by its own ground
    function pickContainer(scope) {
        for (let x = te.item; x; x = x.parent) {
            if (Theme.scopeName(x) === scope) {
                te.pick(te.groundOf(x), te.window)
                return
            }
        }
    }
    // A container's own ground: the one it (or its window) declares, itself as a
    // surface, else a surface of its own scope that fills it within 1px, hidden
    // or not, visible first; else the container. Never something placed inside it.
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
