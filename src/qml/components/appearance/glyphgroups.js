.pragma library

// The Glyphs panel's groups, in order. A name not listed goes where its parent
// (Theme.glyphParents) is, else under Pages.
const GROUPS = [
    ["Playback", ["play", "pause", "prev", "next", "shuffle", "repeat", "repeatOne", "radio", "queue", "eq", "vis", "lyrics", "mini", "volume", "volumeMute",
                  "like", "dislike", "download"]],
    ["Window", ["close", "minimize", "maximize", "restore", "pin", "lock", "sidebar"]],
    ["Pages", ["search", "filter", "settings", "plus", "minus", "link", "channel", "subscribe", "alert", "check",
               "checkBox", "chevron", "revert"]],
    ["Layout", ["layoutList", "layoutGrid", "layoutCompact"]]
]
const FALLBACK = "Pages"

// "layoutList" -> "Layout list"
function label(name) {
    const s = String(name).replace(/([A-Z])/g, " $1").toLowerCase()
    return s.charAt(0).toUpperCase() + s.slice(1)
}
function groupOf(name, parents) {
    for (const g of GROUPS) if (g[1].indexOf(name) >= 0) return g[0]
    const p = parents ? parents[name] : undefined
    if (p !== undefined && p !== name) return groupOf(p, null)
    return FALLBACK
}
function matches(name, filter) {
    const f = String(filter || "").trim().toLowerCase()
    if (!f.length) return true
    return String(name).toLowerCase().indexOf(f) >= 0 || label(name).toLowerCase().indexOf(f) >= 0
}
// [{ name, glyphs: [names] }]: every name once, in the table's order, then the
// unlisted in `names`' order; groups left empty by the filter are dropped
function groups(names, filter, parents) {
    const out = GROUPS.map(g => ({ name: g[0], glyphs: [] }))
    const at = (n) => out.find(g => g.name === n)
    for (const g of GROUPS)
        for (const n of g[1]) if (names.indexOf(n) >= 0 && matches(n, filter)) at(g[0]).glyphs.push(n)
    for (const n of names) {
        if (GROUPS.some(g => g[1].indexOf(n) >= 0) || !matches(n, filter)) continue
        const g = at(groupOf(n, parents))
        if (g.glyphs.indexOf(n) < 0) g.glyphs.push(n)
    }
    return out.filter(g => g.glyphs.length > 0)
}
