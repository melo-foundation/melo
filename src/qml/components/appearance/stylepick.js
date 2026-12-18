.pragma library

function isApp(kind) { return kind === "size" || kind === "behaviour" }

function value(tb, kind) {
    if (!isApp(kind) && !tb.partDirty(kind)) return "Theme"
    return tb.matchingPreset(kind) || "Custom"
}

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

function exportName(tb, kind, current, title) {
    const hit = tb.presets(kind).find((p) => p.id === current)
    return hit ? String(hit.name) : String(title)
}

function exportTo(tb, kind, name, path) {
    const ok = tb.exportCurrent(kind, name, path)
    return { bad: !ok, notice: ok ? "Exported " + name
                                  : (tb.lastError || "Could not write " + path + ". Pick another folder.") }
}
