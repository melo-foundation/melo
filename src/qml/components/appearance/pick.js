// What a point in the window is, as an element of elements.js. An item says
// so with `themeElement`, by objectName, or by its QML type; the overlay asks
// the items under the point, topmost first, and climbs each to the nearest
// that says. Item.childAt answers for direct children only, so this recurses.
.pragma library

var BY_TYPE = {
    MediaTile: "card", AppTabBar: "viewTabs", PlayerBar: "playerBar", PushButton: "button",
    IconButton: "button", MSlider: "slider", MToggle: "toggle", MScrollBar: "scrollbar",
    QueuePanel: "queuePanel", TitleBar: "titleBar", ScrubCell: "scrub", VolumeCell: "volume",
    SelectTab: "chips", SegmentTrack: "chips", SearchSelect: "textInput"
}
var BY_NAME = { pageHeader: "pageHeader", playerBar: "playerBar" }

function typeName(item) {
    return String(item).split("(")[0].replace(/(_QMLTYPE_\d+|_QML_\d+)+$/, "")
}
// the element an item itself names, or ""
function ownElement(item) {
    if (item.themeElement !== undefined && item.themeElement !== "") return String(item.themeElement)
    if (item.objectName && BY_NAME[item.objectName] !== undefined) return BY_NAME[item.objectName]
    var t = typeName(item)
    if (t === "MSlider" && item.parts === "volume") return "volume"
    return BY_TYPE[t] !== undefined ? BY_TYPE[t] : ""
}
// the nearest item at or above this one that names an element
function elementItem(item) {
    for (var it = item; it; it = it.parent) if (ownElement(it) !== "") return it
    return null
}

// the bar slot a picked item is drawn by: its player bar's layout ("barMini:rows"), or ""
function slotOf(item) {
    for (var it = item; it; it = it.parent)
        if (it.settleLayout !== undefined && typeof it.layout === "string") {
            var i = it.layout.indexOf(":")
            return i > 0 ? it.layout.slice(0, i) : ""
        }
    return ""
}

// every visible item under (x, y) of root, topmost first; skip is a list of
// items whose subtrees are left out, as is any item with pickThrough
function itemsAt(root, x, y, skip) {
    var out = []
    walk(root, x, y, skip || [], out, false)
    return out
}
// paint order, topmost first: children with z >= 0 (higher z, then later,
// first), the item itself, then children with z < 0, which paint under it
function walk(item, x, y, skip, out, self) {
    var kids = item.children ? Array.prototype.slice.call(item.children) : []
    kids = kids.map(function (k, i) { return { k: k, i: i } })
    kids.sort(function (a, b) { return (b.k.z - a.k.z) || (b.i - a.i) })
    var visit = function (k) {
        if (!k.visible || k.opacity <= 0 || k.pickThrough === true || skip.indexOf(k) >= 0) return
        var p = item.mapToItem(k, x, y)
        var inside = p.x >= 0 && p.y >= 0 && p.x < k.width && p.y < k.height
        // a Flickable's content starts above its origin when it has a header,
        // and an unsized item holds what is laid out in it: both are walked through
        var through = k === item.contentItem || (k.width <= 0 && k.height <= 0)
        if (!inside && (k.clip || !through)) return
        walk(k, p.x, p.y, skip, out, inside && k !== item.contentItem)
    }
    var n
    for (n = 0; n < kids.length; ++n) if (kids[n].k.z >= 0) visit(kids[n].k)
    if (self) out.push(item)
    for (n = 0; n < kids.length; ++n) if (kids[n].k.z < 0) visit(kids[n].k)
}
// Tab's step through a stack of n: wraps both ways
function stepIndex(n, idx, step) {
    if (n <= 0) return -1
    return ((idx + step) % n + n) % n
}
// the index to show after the stack under the pointer is measured again: the
// same topmost keeps what Tab reached (where it still is), another starts over
function keptIndex(oldStack, newStack, idx) {
    if (!newStack.length) return -1
    if (!oldStack.length || oldStack[0] !== newStack[0] || idx < 0) return 0
    var at = newStack.indexOf(oldStack[idx])
    return at >= 0 ? at : 0
}
// a kind item worth stepping to: drawn, and not an empty face nothing handles
function pickable(item) {
    if (!item || !item.visible || item.width <= 0 || item.height <= 0 || item.opacity <= 0) return false
    var c = item.color
    var empty = item.borderRole !== undefined && item.inkRole === undefined
             && c !== undefined && c !== null && c.a !== undefined && c.a < 0.004
             && !(item.borderWidth > 0) && !(item.layers && item.layers.length)
    if (!empty) return true
    // a MouseArea, or a pointer handler, on it or on what holds it up to its element
    for (var it = item; it; it = it.parent) {
        if (presses(it)) return true
        if (ownElement(it) !== "") break
    }
    return false
}
// an item holding a MouseArea or a pointer handler
function presses(it) {
    var ds = it.data || []
    for (var i = 0; i < ds.length; ++i) {
        var d = ds[i]
        if (!d || d.enabled === false) continue
        if ((d.containsMouse !== undefined && d.acceptedButtons !== undefined) || d.grabPermissions !== undefined) return true
    }
    return false
}
// A glyph's face: the surface it sits on (surfaceOf), when that is inside the
// button that takes its presses; null for a glyph drawn with no face of its own
function faceOf(glyph, surfaceOf) {
    var b = null
    for (var it = glyph.parent; it && !b; it = it.parent) if (presses(it)) b = it
    var s = b ? surfaceOf(glyph) : null
    for (var x = s; x; x = x.parent) if (x === b) return s
    return null
}

// The element under the point: the first item, topmost first, whose climb
// finds an element other than the window; else the window's.
function pickAt(root, x, y, skip) {
    var items = itemsAt(root, x, y, skip)
    var fallback = null
    for (var i = 0; i < items.length; ++i) {
        var it = elementItem(items[i])
        if (!it) continue
        var id = ownElement(it)
        if (id !== "window") return { id: id, item: it }
        if (!fallback) fallback = { id: id, item: it }
    }
    return fallback ? fallback : { id: "window", item: null }
}

// The pick stack with each glyph under the face it sits on: a click picks the
// button, the second its glyph (Figma's double-click into a group).
// isGlyph(item), faceOf(item): the surface it sits on, or null
function glyphsUnder(stack, isGlyph, faceOf) {
    var out = stack.slice()
    for (var i = out.length - 1; i >= 0; --i) {
        if (!isGlyph(out[i])) continue
        var j = out.indexOf(faceOf(out[i]))
        if (j <= i) continue
        var g = out.splice(i, 1)[0]
        out.splice(j, 0, g)
    }
    return out
}

// The pick stack with the element whose air the point is in: an element no
// kind item in the stack belongs to joins it as its own box, under what it
// holds and over what it sits on. items: itemsAt's list for the same point.
function withBox(items, stack) {
    var box = null
    for (var i = 0; i < items.length && !box; ++i) {
        var it = elementItem(items[i])
        if (it && ownElement(it) !== "window") box = it
    }
    if (!box) return stack
    for (var j = 0; j < stack.length; ++j) if (elementItem(stack[j]) === box) return stack
    var inside = function (x) { for (; x; x = x.parent) if (x === box) return true; return false }
    var at = 0
    while (at < stack.length && inside(stack[at])) ++at
    return stack.slice(0, at).concat([box], stack.slice(at))
}

// The visible items drawing with a role, as a face, an edge or an ink, up
// to limit; for the outlines a hovered role row shows.
function drawing(root, role, skip, limit) {
    var out = []
    var visit = function (item) {
        if (out.length >= limit || !item.visible || item.opacity <= 0 || skip.indexOf(item) >= 0) return
        if ((item.role === role || item.borderRole === role || item.ink === role) && item.width > 0 && item.height > 0)
            out.push(item)
        var kids = item.children || []
        for (var i = 0; i < kids.length; ++i) visit(kids[i])
    }
    visit(root)
    return out
}

// The visible items drawing any of the roles, as a face, an edge or an ink,
// up to limit; for the outlines a hovered row or tint shows.
function drawingAny(root, roles, skip, limit) {
    var out = []
    var want = {}
    for (var r = 0; r < roles.length; ++r) want[roles[r]] = true
    var visit = function (item) {
        if (out.length >= limit || !item.visible || item.opacity <= 0 || skip.indexOf(item) >= 0) return
        if (item.width > 0 && item.height > 0
            && ((typeof item.role === "string" && want[item.role] && item.borderRole !== undefined)
                || (typeof item.borderRole === "string" && want[item.borderRole] && item.borderWidth > 0)
                || (typeof item.ink === "string" && want[item.ink] && item.inkRole !== undefined)))
            out.push(item)
        var kids = item.children || []
        for (var i = 0; i < kids.length; ++i) visit(kids[i])
    }
    visit(root)
    return out
}
