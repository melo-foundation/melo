.pragma library

function hasKind(colours, mode) { return (colours || []).some((p) => p.mode === mode) }
function bothKinds(colours) { return hasKind(colours, "light") && hasKind(colours, "dark") }

function count(colours) {
    const c = colours || []
    return c.length > 0 && !bothKinds(c) ? 1 : 2
}

function head(colours, index) {
    return count(colours) === 1 ? { kind: "", label: "Colours" }
         : index === 0 ? { kind: "light", label: "Light" } : { kind: "dark", label: "Dark" }
}

function listOf(colours, kind, customs) {
    const c = colours || []
    const list = kind === "" ? c : c.filter((p) => p.mode === kind || p.mode === "desktop")
    const own = customs ? customs[kind] : undefined
    return own ? list.concat([own]) : list
}

function pickOf(tb, kind) {
    const own = tb.colourCustoms ? tb.colourCustoms[kind] : undefined
    if (own && own.picked) return own.id
    return kind === "light" ? tb.lightPick : kind === "dark" ? tb.darkPick : tb.wornColour
}

function nameOf(list, id) {
    for (const p of list || []) if (p.id === id) return String(p.name)
    return ""
}

function shown(list, id) { return nameOf(list, id) }

function pick(tb, kind, list, id) {
    if (id === "custom") { tb.pickCustomColours(kind); return }
    const p = (list || []).find((x) => x.id === id)
    tb.pickColour(kind || (p && p.mode === "light" ? "light" : "dark"), id)
}

function modeShown(colours) { return bothKinds(colours) || hasKind(colours, "desktop") }
function swatchesShown(list) { return (list || []).length > 1 }
function glassShown(glass, custom) { return (glass || []).length > 1 || custom === true }

function options(glass) { return (glass || []).map((p) => ({ value: p.id, label: p.name })) }
function segmentsFit(glass) { return (glass || []).length <= 4 }

function wornCustom(tb, presets) {
    const c = tb.colourCustoms || {}
    for (const k in c) if (c[k] && c[k].picked) return c[k]
    if (c[""]) return c[""]
    const p = (presets || []).find((x) => x.id === tb.wornColour)
    const row = p && (p.mode === "light" || p.mode === "dark") ? p.mode : tb.colourMode === "light" ? "light" : "dark"
    return c[row] || null
}
