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
function ownElement(item) {
    if (item.themeElement !== undefined && item.themeElement !== "") return String(item.themeElement)
    if (item.objectName && BY_NAME[item.objectName] !== undefined) return BY_NAME[item.objectName]
    var t = typeName(item)
    if (t === "MSlider" && item.parts === "volume") return "volume"
    return BY_TYPE[t] !== undefined ? BY_TYPE[t] : ""
}
function elementItem(item) {
    for (var it = item; it; it = it.parent) if (ownElement(it) !== "") return it
    return null
}

function slotOf(item) {
    for (var it = item; it; it = it.parent)
        if (it.settleLayout !== undefined && typeof it.layout === "string") {
            var i = it.layout.indexOf(":")
            return i > 0 ? it.layout.slice(0, i) : ""
        }
    return ""
}

function itemsAt(root, x, y, skip) {
    var out = []
    walk(root, x, y, skip || [], out, false)
    return out
}
function walk(item, x, y, skip, out, self) {
    var kids = item.children ? Array.prototype.slice.call(item.children) : []
    kids = kids.map(function (k, i) { return { k: k, i: i } })
    kids.sort(function (a, b) { return (b.k.z - a.k.z) || (b.i - a.i) })
    var visit = function (k) {
        if (!k.visible || k.opacity <= 0 || k.pickThrough === true || skip.indexOf(k) >= 0) return
        var p = item.mapToItem(k, x, y)
        var inside = p.x >= 0 && p.y >= 0 && p.x < k.width && p.y < k.height
        var through = k === item.contentItem || (k.width <= 0 && k.height <= 0)
        if (!inside && (k.clip || !through)) return
        walk(k, p.x, p.y, skip, out, inside && k !== item.contentItem)
    }
    var n
    for (n = 0; n < kids.length; ++n) if (kids[n].k.z >= 0) visit(kids[n].k)
    if (self) out.push(item)
    for (n = 0; n < kids.length; ++n) if (kids[n].k.z < 0) visit(kids[n].k)
}
function stepIndex(n, idx, step) {
    if (n <= 0) return -1
    return ((idx + step) % n + n) % n
}
function keptIndex(oldStack, newStack, idx) {
    if (!newStack.length) return -1
    if (!oldStack.length || oldStack[0] !== newStack[0] || idx < 0) return 0
    var at = newStack.indexOf(oldStack[idx])
    return at >= 0 ? at : 0
}
function pickable(item) {
    if (!item || !item.visible || item.width <= 0 || item.height <= 0 || item.opacity <= 0) return false
    var c = item.color
    var empty = item.borderRole !== undefined && item.inkRole === undefined
             && c !== undefined && c !== null && c.a !== undefined && c.a < 0.004
             && !(item.borderWidth > 0) && !(item.layers && item.layers.length)
    if (!empty) return true
    for (var it = item; it; it = it.parent) {
        if (presses(it)) return true
        if (ownElement(it) !== "") break
    }
    return false
}
function presses(it) {
    var ds = it.data || []
    for (var i = 0; i < ds.length; ++i) {
        var d = ds[i]
        if (!d || d.enabled === false) continue
        if ((d.containsMouse !== undefined && d.acceptedButtons !== undefined) || d.grabPermissions !== undefined) return true
    }
    return false
}
function faceOf(glyph, surfaceOf) {
    var b = null
    for (var it = glyph.parent; it && !b; it = it.parent) if (presses(it)) b = it
    var s = b ? surfaceOf(glyph) : null
    for (var x = s; x; x = x.parent) if (x === b) return s
    return null
}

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
