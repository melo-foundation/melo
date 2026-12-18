.pragma library

function keyOf(L) {
    const prm = JSON.parse(JSON.stringify(L.params || {}))
    if (Array.isArray(prm.colours))
        prm.colours = prm.colours.map((c, j) => (Number(L.placeStops || 0) >> j) & 1 ? "place" : c)
    return JSON.stringify([L.source, L.place ? "place" : String(L.colour), prm, L.blend, L.opacity,
                           L.mask, L.maskDist, L.maskSoft, L.phase, L.space, L.tint, Number(L.placeStops || 0)])
}
function shared(roles, drawsHere) {
    if (!roles || roles.length < 2) return null
    let key = null, stack = null
    for (const r of roles) {
        if (!r || !r.layers || !r.layers.length) return null
        const ls = r.layers
        for (const L of ls) if (!L.tint || !drawsHere(String(L.source)) || String(L.blend || "").length) return null
        const k = ls.map(keyOf).join("|")
        if (key === null) { key = k; stack = ls }
        else if (k !== key) return null
    }
    return stack
}

function wear(block, stack, effect) {
    const on = stack !== null
    if (on && !block.layer.effect) {
        block.layer.effect = effect()
        block.layer.smooth = true
        block.layer.textureSize = Qt.binding(() => {
            const w = block.Window.window
            let k = w ? w.devicePixelRatio : 1
            for (let p = block; p; p = p.parent) k *= Math.abs(p.scale)
            return Qt.size(Math.ceil(block.width * k), Math.ceil(block.height * k))
        })
    }
    if (on || block.layer.enabled) block.layer.enabled = on
}
