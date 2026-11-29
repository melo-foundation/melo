.pragma library

// A tint's layers in the colour picker. In the picker a colour following the tint
// stands for each place's own colour: at no offset it is the place's colour ("place"),
// with an offset it is that offset from the place.

function copy(v) { return JSON.parse(JSON.stringify(v)) }
function zero(r) {
    return Math.abs(Number(r.l || 0)) < 1e-4 && (r.c === undefined || Math.abs(Number(r.c) - 1) < 1e-4)
           && Math.abs(Number(r.h || 0)) < 1e-4 && Math.abs(Number(r.dc || 0)) < 1e-4
}
// an offset from the place as written in a tint layer: l, c, h; against a grey tint l, dc, hue
function offsetOf(r) {
    const o = { l: Number(r.l || 0) }
    if (r.c !== undefined) { o.c = Number(r.c); o.h = Number(r.h || 0) }
    else if (r.dc !== undefined) { o.dc = Number(r.dc); o.hue = Number(r.hue || 0) }
    return o
}

// The stack as the picker edits it. `refAt(hex)` is the tint's ref at that colour
// (ThemeBackend.tintRef(id, hex).ref), `colourOf(ref)` what a ref draws
// (ThemeBackend.tintColour).
function toEntry(layers, tint, refAt, colourOf) {
    const c = String(tint.colour), id = String(tint.id)
    const asRef = (off) => Object.assign({ id: id }, off)
    const ls = (layers || []).map((l) => {
        const o = typeof l === "string" ? { colour: l } : copy(l)
        if (o.tint && !o.tint.id) {
            o.tint = asRef(o.tint)
            o.colour = colourOf(o.tint) || c
        } else if (!o.tint && (o.colour === undefined || o.colour === "place")) {
            o.colour = c
            o.tint = refAt(c)
        }
        if (o.params && Array.isArray(o.params.colours)) {
            const ts = Array.isArray(o.params.tints) ? o.params.tints.slice() : []
            for (let j = 0; j < o.params.colours.length; ++j) {
                const t = ts[j]
                if (t && !t.id) { ts[j] = asRef(t); o.params.colours[j] = colourOf(ts[j]) || c }
                else if (o.params.colours[j] === "place") { o.params.colours[j] = c; ts[j] = refAt(c) }
                else if (ts[j] === undefined) ts[j] = null
            }
            if (ts.some((t) => t)) o.params.tints = ts
        }
        return o
    })
    if (!ls.length) return { colour: c, tint: refAt(c) }
    return ls.length === 1 ? ls[0] : { layers: ls }
}

// The picker's entry back as the tint's layers. A layer whose kind differs from the one
// it replaces, or a new one, takes the place's colours (`palette(kind)`: the kind runs
// through a list) and stands still.
function fromEntry(entry, tint, before, palette) {
    const id = String(tint.id)
    const raw = entry !== null && typeof entry === "object" && Array.isArray(entry.layers) ? entry.layers : [entry]
    const was = before || []
    const out = raw.map((l, i) => {
        const o = typeof l === "string" ? { colour: l } : copy(l)
        delete o.effect
        if (o.tint && o.tint.id === id) {
            const r = o.tint
            delete o.colour
            if (zero(r)) delete o.tint
            else o.tint = offsetOf(r)
        }
        if (o.params && Array.isArray(o.params.colours)) {
            const ts = Array.isArray(o.params.tints) ? o.params.tints.slice() : []
            for (let j = 0; j < o.params.colours.length; ++j) {
                const t = ts[j]
                if (t && t.id === id) {
                    if (zero(t)) { o.params.colours[j] = "place"; ts[j] = null }
                    else ts[j] = offsetOf(t)
                }
            }
            if (ts.some((t) => t)) o.params.tints = ts
            else delete o.params.tints
        }
        const prev = was[i]
        const prevKind = prev && typeof prev === "object" ? String(prev.source || "") : ""
        const kind = String(o.source || "")
        if (kind.length && (i >= was.length || kind !== prevKind)) {
            o.params = o.params || {}
            if (o.params.speed === undefined) o.params.speed = 0
        }
        // Natural, or a palette fill with no colours: its own colours, never the place's
        // a palette fill with no colours draws its own, never the place's; the Natural mark is the
        // picker's (chosen there, or stored), never added here
        if (o.natural || (palette(kind) && !(o.params && Array.isArray(o.params.colours) && o.params.colours.length))) {
            if (o.params) { delete o.params.colours; delete o.params.tints }
        }
        return o
    })
    // the place's colour alone is no stack: the tint has no layers
    if (out.length === 1 && Object.keys(out[0]).length === 0) return []
    return out
}
