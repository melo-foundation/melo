.pragma library

// A Styles row's value, in Appearance and first run: "Theme" while the part is
// the theme's own, else the preset it matches, else "Custom". Size and
// behaviour are the profile's and never read "Theme".

function isApp(kind) { return kind === "size" || kind === "behaviour" }

function value(tb, kind) {
    if (!isApp(kind) && !tb.partDirty(kind)) return "Theme"
    return tb.matchingPreset(kind) || "Custom"
}

// A Styles row's choices, as StylePicker takes them: the theme's own (not for size and
// behaviour), then every preset, built-in and saved, each with its picture
function options(tb, kind) {
    const own = isApp(kind) ? [] : [{ value: "Theme", label: "Theme's own", preview: "variant:" + kind + ":" }]
    return own.concat(tb.presets(kind).map((pr) => ({ value: pr.id, label: pr.name, builtIn: pr.builtIn,
                                                      preview: "variant:" + kind + ":" + pr.id })))
}

function label(tb, kind) {
    const v = value(tb, kind)
    if (v === "Theme") return "Theme's own"
    const hit = tb.presets(kind).find((p) => p.id === v)
    return hit ? String(hit.name) : "Custom"
}

// An exported preset is named after the preset in use, else the row
function exportName(tb, kind, current, title) {
    const hit = tb.presets(kind).find((p) => p.id === current)
    return hit ? String(hit.name) : String(title)
}

// { bad, notice } for the Settings notice line
function exportTo(tb, kind, name, path) {
    const ok = tb.exportCurrent(kind, name, path)
    return { bad: !ok, notice: ok ? "Exported " + name
                                  : (tb.lastError || "Could not write " + path + ". Pick another folder.") }
}
