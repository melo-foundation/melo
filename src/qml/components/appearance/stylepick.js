.pragma library

// A Styles row's value, in Appearance and first run: "Theme" while the part is
// the theme's own, else the preset it matches, else "Custom". Size and
// behaviour are the profile's and never read "Theme".

function isApp(kind) { return kind === "size" || kind === "behaviour" }

function value(tb, kind) {
    if (!isApp(kind) && !tb.partDirty(kind)) return "Theme"
    return tb.matchingPreset(kind) || "Custom"
}

function label(tb, kind) {
    const v = value(tb, kind)
    if (v === "Theme") return "Theme's own"
    const hit = tb.presets(kind).find((p) => p.id === v)
    return hit ? String(hit.name) : "Custom"
}
