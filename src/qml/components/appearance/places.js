.pragma library

// A tint's places on screen: which palette key each part of a live item is
// coloured from, matched against the keys of the tint's places
// (ThemeBackend.tintPlaces). A part is a surface's face or edge, or an ink.

// the parts an item draws: [{ sel, part, fallback }], fallback a line role an
// edge without its own ::edge key draws
function partsOf(item) {
    var out = []
    if (!item || item.width <= 0 || item.height <= 0) return out
    var surface = typeof item.role === "string" && item.role.length > 0 && item.borderRole !== undefined
    if (surface) out.push({ sel: item.role, part: "", fallback: "" })
    if (surface && typeof item.borderRole === "string" && item.borderRole.length > 0 && item.borderWidth > 0)
        out.push({ sel: item.role, part: "edge", fallback: item.borderRole.indexOf("::") < 0 ? item.borderRole : "" })
    if (typeof item.ink === "string" && item.ink.length > 0 && item.inkRole !== undefined)
        out.push({ sel: item.ink, part: "", fallback: "" })
    return out
}

// the key a part is coloured from, "" none; memo by selector, part and scopes
function winner(backend, p, chain, memo) {
    var id = p.sel + "|" + p.part + "|" + chain.join(" ")
    var hit = memo[id]
    if (hit !== undefined) return hit
    // read at the innermost scope, so every scope it sits in has its say
    var sc = chain.length ? chain[0] : ""
    var from = String(backend.nodeValue(p.sel, sc, p.part, chain).from || "")
    if (!from.length && p.fallback.length) from = String(backend.nodeValue(p.fallback, sc, "", chain).from || "")
    memo[id] = from
    return from
}

// the parts of an item coloured from one of `keys` (a set): [{ key, sel, part }], sel and
// part as an edit at the item writes them (an edge with no ::edge key as its line role)
function matches(backend, item, chain, keys, memo) {
    var out = []
    var parts = partsOf(item)
    for (var i = 0; i < parts.length; ++i) {
        var p = parts[i], k = winner(backend, p, chain, memo)
        if (!k.length || keys[k] !== true) continue
        var viaLine = p.part === "edge" && p.fallback.length && k.indexOf("::") < 0
        out.push({ key: k, sel: viaLine ? p.fallback : p.sel, part: viaLine ? "" : p.part })
    }
    return out
}

// The visible items under root coloured from any of `keys` (a set), up to
// limit; scopes come down the walk, innermost first. skip: items left out
// with all they hold. Each hit: { item, parts, chain }, parts as matches() gives them
function walk(backend, root, keys, skip, limit, memo, scopeName) {
    var out = []
    var visit = function (it, up) {
        if (out.length >= limit || !it.visible || it.opacity <= 0 || skip.indexOf(it) >= 0) return
        var own = scopeName(it)
        var chain = own ? [own].concat(up) : up
        var ps = matches(backend, it, chain, keys, memo)
        if (ps.length) out.push({ item: it, parts: ps, chain: chain })
        var kids = it.children || []
        for (var i = 0; i < kids.length; ++i) visit(kids[i], chain)
    }
    visit(root, [])
    return out
}

// the pages melo has; an item inside one is shown under it
var PAGES = ["home", "library", "search", "playlist", "np", "channel", "subs"]
// where an item is, for the list's sections: the page it is in, else the
// outermost scope inside its window, else its window's scope
function areaOf(chain) {
    for (var i = 0; i < chain.length; ++i) if (PAGES.indexOf(chain[i]) >= 0) return chain[i]
    if (chain.length >= 2) return chain[chain.length - 2]
    return chain.length ? chain[0] : ""
}

// an item scrolled into the middle of the list or page that holds it
function reveal(item) {
    for (var f = item.parent; f; f = f.parent) {
        if (f.contentY === undefined || f.contentHeight === undefined || f.flicking === undefined) continue
        var p = item.mapToItem(f.contentItem, 0, 0)
        var top = Math.max(0, Math.min(f.contentHeight - f.height, p.y + item.height / 2 - f.height / 2))
        if (p.y < f.contentY || p.y + item.height > f.contentY + f.height) f.contentY = top
        item = f
    }
}
