// The themes someone keeps near: favourites and the recently worn, in
// settings (ui.themeFavourites, ui.themeRecents), never in the themes.
.pragma library

var MAX_RECENTS = 12

function list(settings, key) { var v = settings ? settings.uiGet(key, null) : null; return v && v.length !== undefined ? Array.prototype.slice.call(v) : null }
function recents(settings) { return list(settings, "themeRecents") || [] }
// favourites; once named pins (ui.themePins), read from there until written
function favourites(settings) {
    var f = list(settings, "themeFavourites")
    if (f !== null) return f
    return list(settings, "themePins") || []
}
function isFavourite(settings, id) { return favourites(settings).indexOf(id) >= 0 }
// a theme worn: first among the recents
function wore(settings, id) {
    if (!settings || !id) return
    var r = recents(settings).filter(function (x) { return x !== id })
    r.unshift(id)
    settings.uiSet("themeRecents", r.slice(0, MAX_RECENTS))
}
function toggleFavourite(settings, id) {
    var f = favourites(settings)
    var i = f.indexOf(id)
    if (i >= 0) f.splice(i, 1); else f.push(id)
    settings.uiSet("themeFavourites", f)
}
// the shelf: the worn theme, then the favourites, then the recents, each
// once, only themes that exist
function shelf(themes, worn, settings) {
    var byId = {}
    for (var i = 0; i < themes.length; ++i) byId[themes[i].id] = themes[i]
    var out = [], seen = {}
    var add = function (id) { if (id && byId[id] && !seen[id]) { seen[id] = true; out.push(byId[id]) } }
    add(worn)
    favourites(settings).forEach(add)
    recents(settings).forEach(add)
    return out
}

// The row as it was when it shows the same themes, each with its new entry: a
// pick never moves a tile under the pointer. Otherwise the new row.
function steady(prev, next) {
    if (!prev || prev.length !== next.length) return next
    var byId = {}
    for (var i = 0; i < next.length; ++i) byId[next[i].id] = next[i]
    var out = [], same = true
    for (i = 0; i < prev.length; ++i) {
        var t = byId[prev[i].id]
        if (!t) return next
        same = same && t.name === prev[i].name
        out.push(t)
    }
    // the very row when nothing on it changed, so no tile is built again
    return same ? prev : out
}

function byName(a, b) {
    var an = String(a.name).toLocaleLowerCase(), bn = String(b.name).toLocaleLowerCase()
    if (an < bn) return -1
    if (an > bn) return 1
    var ai = String(a.id), bi = String(b.id)
    return ai < bi ? -1 : ai > bi ? 1 : 0
}

// A copy in the chosen order. `modified` is the theme file's mtime; the recents
// list is newest first, and themes outside it fall back to their names.
function sorted(themes, order, recents) {
    var out = Array.prototype.slice.call(themes || [])
    var recent = recents || []
    out.sort(function(a, b) {
        if (order === "newest" || order === "oldest") {
            var delta = Number(a.modified || 0) - Number(b.modified || 0)
            if (delta) return order === "newest" ? -delta : delta
        } else if (order === "recent") {
            var ai = recent.indexOf(a.id), bi = recent.indexOf(b.id)
            ai = ai < 0 ? 1000000000 : ai
            bi = bi < 0 ? 1000000000 : bi
            if (ai !== bi) return ai - bi
        }
        return byName(a, b)
    })
    return out
}

// #rgb, #rrggbb, #aarrggbb (Qt's order) as 0..1 channels, or null
function parseColour(s) {
    if (typeof s !== "string" || s.charAt(0) !== "#") return null
    var h = s.slice(1)
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2)
    var a = 1
    if (h.length === 8) { a = parseInt(h.slice(0, 2), 16) / 255; h = h.slice(2) }
    if (h.length !== 6 || isNaN(parseInt(h, 16))) return null
    return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: a }
}
// a theme's look from its resolved values: its window's lightness, hue and
// saturation (HSL), light, see-through, square-cornered
function kindOf(resolved) {
    var e = resolved && resolved.palette ? resolved.palette.window : undefined
    if (e && typeof e === "object" && e.layers && e.layers.length) e = e.layers[0]
    if (e && typeof e === "object") e = e.colour
    var c = parseColour(e) || { r: 0.125, g: 0.125, b: 0.125, a: 1 }
    var mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b), l = (mx + mn) / 2, d = mx - mn
    var s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)), h = 0
    if (d > 0) {
        if (mx === c.r) h = 60 * (((c.g - c.b) / d) % 6)
        else if (mx === c.g) h = 60 * ((c.b - c.r) / d + 2)
        else h = 60 * ((c.r - c.g) / d + 4)
        if (h < 0) h += 360
    }
    var st = resolved && resolved.settings ? resolved.settings : {}
    var op = st.opacity && st.opacity.window !== undefined ? Number(st.opacity.window) : 1
    return { l: l, h: h, s: s, light: l > 0.5, glass: c.a < 0.999 || op < 0.999,
             square: st.cornerStyle === "squared" || Number(st.windowRadius) === 0 }
}
function kindDistance(a, b) {
    var dh = Math.abs(a.h - b.h) % 360
    if (dh > 180) dh = 360 - dh
    return Math.abs(a.l - b.l) + 0.6 * (dh / 180) * Math.min(a.s, b.s)
        + (a.glass !== b.glass ? 0.3 : 0) + (a.square !== b.square ? 0.3 : 0)
}
// Up to n built-in themes not in `taken` (ids), to top the shelf up to a row:
// a light, a see-through and a square-cornered look when the row lacks one,
// then each the furthest from what the row has. `kinds` is id -> kindOf; the
// same inputs give the same themes in the same order.
function fill(themes, taken, kinds, n) {
    var have = [], cands = [], out = []
    var takenSet = {}
    for (var i = 0; i < taken.length; ++i) { takenSet[taken[i]] = true; if (kinds[taken[i]]) have.push(kinds[taken[i]]) }
    for (i = 0; i < themes.length; ++i)
        if (themes[i].builtIn && !takenSet[themes[i].id] && kinds[themes[i].id]) cands.push(themes[i])
    var gap = function (k) {
        var m = Infinity
        for (var j = 0; j < have.length; ++j) m = Math.min(m, kindDistance(k, have[j]))
        return m
    }
    var take = function (pred) {
        var best = -1, bestGap = -1
        for (var j = 0; j < cands.length; ++j) {
            var k = kinds[cands[j].id]
            if (!pred(k)) continue
            var g = gap(k)
            if (g > bestGap) { best = j; bestGap = g }
        }
        if (best < 0) return false
        have.push(kinds[cands[best].id])
        out.push(cands[best])
        cands.splice(best, 1)
        return true
    }
    var traits = ["light", "glass", "square"]
    for (i = 0; i < traits.length && out.length < n; ++i) {
        var t = traits[i], any = false
        for (var j = 0; j < have.length; ++j) if (have[j][t]) any = true
        if (!any) take(function (k) { return k[t] })
    }
    while (out.length < n && take(function () { return true })) {}
    return out
}
