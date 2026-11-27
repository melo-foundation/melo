.pragma library

// The colour swatch rows Appearance and first run show: Light and Dark, each
// with the desktop presets too, or one Colours row when the theme has one kind
// (it is worn in any mode).

function hasKind(colours, mode) { return (colours || []).some((p) => p.mode === mode) }
function bothKinds(colours) { return hasKind(colours, "light") && hasKind(colours, "dark") }

// how many rows: one on a one-kind theme, else Light and Dark. A Repeater's
// model, so a pick or a switch between two-kind themes rebuilds no row.
function count(colours) {
    const c = colours || []
    return c.length > 0 && !bothKinds(c) ? 1 : 2
}

// row `index`'s head: { kind: "light"|"dark"|"", label }
function head(colours, index) {
    return count(colours) === 1 ? { kind: "", label: "Colours" }
         : index === 0 ? { kind: "light", label: "Light" } : { kind: "dark", label: "Dark" }
}

// a row's presets: its kind and the desktop ones, a Colours row's all; then
// the row's Custom swatch when it has one (customs: tb.colourCustoms)
function listOf(colours, kind, customs) {
    const c = colours || []
    const list = kind === "" ? c : c.filter((p) => p.mode === kind || p.mode === "desktop")
    const own = customs ? customs[kind] : undefined
    return own ? list.concat([own]) : list
}

// the row's pick: its Custom while picked there; a Colours row's is the worn one
function pickOf(tb, kind) {
    const own = tb.colourCustoms ? tb.colourCustoms[kind] : undefined
    if (own && own.picked) return own.id
    return kind === "light" ? tb.lightPick : kind === "dark" ? tb.darkPick : tb.wornColour
}

function nameOf(list, id) {
    for (const p of list || []) if (p.id === id) return String(p.name)
    return ""
}

// the row's value: the pick's name
function shown(list, id) { return nameOf(list, id) }

// a swatch in a row lands in the row's kind; on a Colours row, in its own
function pick(tb, kind, list, id) {
    if (id === "custom") { tb.pickCustomColours(kind); return }
    const p = (list || []).find((x) => x.id === id)
    tb.pickColour(kind || (p && p.mode === "light" ? "light" : "dark"), id)
}

// A row with nothing to choose is not shown: Mode while the theme has one kind
// and no desktop preset, a swatch row of one swatch, Transparency of one preset
// (unless the user's own Custom is worn there)
function modeShown(colours) { return bothKinds(colours) || hasKind(colours, "desktop") }
function swatchesShown(list) { return (list || []).length > 1 }
function glassShown(glass, custom) { return (glass || []).length > 1 || custom === true }

// Transparency's presets as segment options; past four they go in a list
function options(glass) { return (glass || []).map((p) => ({ value: p.id, label: p.name })) }
function segmentsFit(glass) { return (glass || []).length <= 4 }

// The theme editor's one colour list: the Custom of the row the worn colours
// are in, or null. Picked, it is what the editor shows as worn.
function wornCustom(tb, presets) {
    const c = tb.colourCustoms || {}
    for (const k in c) if (c[k] && c[k].picked) return c[k]
    if (c[""]) return c[""]
    const p = (presets || []).find((x) => x.id === tb.wornColour)
    const row = p && (p.mode === "light" || p.mode === "dark") ? p.mode : tb.colourMode === "light" ? "light" : "dark"
    return c[row] || null
}
