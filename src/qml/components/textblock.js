.pragma library

// A text block takes one fill pass when every text in it draws the same tint stack:
// the same layers, kinds and levers, differing only in the colours that are each
// place's own (`place`, `placeStops`), which the pass reads from the words.

// a layer as the block compares it: its place colours left out
function keyOf(L) {
    const prm = JSON.parse(JSON.stringify(L.params || {}))
    if (Array.isArray(prm.colours))
        prm.colours = prm.colours.map((c, j) => (Number(L.placeStops || 0) >> j) & 1 ? "place" : c)
    return JSON.stringify([L.source, L.place ? "place" : String(L.colour), prm, L.blend, L.opacity,
                           L.mask, L.maskDist, L.maskSoft, L.phase, L.space, L.tint, Number(L.placeStops || 0)])
}
// `roles`: each text's ink role (Theme.inkRole); `drawsHere(kind)`: the kind is drawn by
// styled.frag (Theme.drawsInStyled). The stack they share, or null.
function shared(roles, drawsHere) {
    if (!roles || roles.length < 2) return null
    let key = null, stack = null
    for (const r of roles) {
        if (!r || !r.layers || !r.layers.length) return null
        const ls = r.layers
        // a hardware blend draws through BlendLayer, which has no mask colours
        for (const L of ls) if (!L.tint || !drawsHere(String(L.source)) || String(L.blend || "").length) return null
        const k = ls.map(keyOf).join("|")
        if (key === null) { key = k; stack = ls }
        else if (k !== key) return null
    }
    return stack
}

// The block wears its one pass while `stack` is set: its layer and effect are made only
// then, so a block on no tint's layers has none. Its texts name it as their blockHost and
// draw flat while it has a stack. `effect()`: Theme.textBlockEffect.
function wear(block, stack, effect) {
    const on = stack !== null
    if (on && !block.layer.effect) {
        block.layer.effect = effect()
        // one texel a device pixel as drawn: the block is often under a scale (a card's 2x layout)
        block.layer.smooth = true   // the block sits at a fraction of a device pixel
        block.layer.textureSize = Qt.binding(() => {
            const w = block.Window.window
            let k = w ? w.devicePixelRatio : 1
            for (let p = block; p; p = p.parent) k *= Math.abs(p.scale)
            return Qt.size(Math.ceil(block.width * k), Math.ceil(block.height * k))
        })
    }
    if (on || block.layer.enabled) block.layer.enabled = on
}
