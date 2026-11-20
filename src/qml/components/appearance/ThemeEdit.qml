pragma Singleton
import QtQuick
import "../.."
import "pick.js" as PickJs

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
    // what every overlay outlines besides the hover and the pick: items drawing
    // these roles, inside `outlineScope` when set
    property var outlineRoles: []
    property string outlineScope: ""
    // a tint's places (its ▾ › Select places), outlined while no row is hovered
    property var placesRoles: []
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

    // the nearest item at or above `it` that draws a kind: a surface by its
    // role, or words and glyphs by their ink
    function kindItemOf(it) {
        for (let x = it; x; x = x.parent) {
            if (x.inkRole !== undefined && typeof x.ink === "string" && x.ink.length > 0) return x
            if (x.borderRole !== undefined && x.r !== undefined && typeof x.role === "string" && x.role.length > 0) return x
        }
        return null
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
    // `edge`: the press was on the surface's border, so its edge leads
    function pick(it, win, edge) {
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
        te.pickGen++
    }
    function clear() { pick(null, null) }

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
