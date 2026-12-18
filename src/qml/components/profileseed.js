.pragma library

function count(p) { return p.done + " of " + p.total }

function merged(map, p) {
    const out = Object.assign({}, map || {})
    out[p.profile] = { profile: p.profile, done: Number(p.done) || 0, failed: Number(p.failed) || 0,
                       total: Number(p.total) || 0, state: String(p.state || "seeding") }
    return out
}

function without(map, profile) {
    const out = Object.assign({}, map || {})
    delete out[profile]
    return out
}

function pruned(map, profiles) {
    const out = {}
    for (const k in (map || {})) if ((profiles || []).indexOf(k) >= 0) out[k] = map[k]
    return out
}

function detail(map, profile) {
    const p = (map || {})[profile]
    return p && p.state === "seeding" ? count(p) : ""
}

function notices(map) {
    const out = []
    for (const k in (map || {})) {
        const p = map[k]
        const name = "“" + p.profile + "”"
        if (p.state === "seeding")
            out.push({ key: "seed:" + p.profile, message: name + " " + count(p), alert: false, actions: [], sticky: true })
        else if (p.state === "done" && p.failed >= p.total)
            out.push({ key: "seed:" + p.profile, message: name + ": YouTube didn't take the plays. Check your connection.",
                       actions: [] })
        else if (p.state === "done")
            out.push({ key: "seed:" + p.profile,
                       message: name + " is ready" + (p.failed > 0 ? " · " + (p.total - p.failed) + " of " + p.total + " added" : ""),
                       alert: false, actions: [{ id: "switch", label: "Switch" }] })
        else
            out.push({ key: "seed:" + p.profile, message: name + " stopped at " + count(p), alert: false, actions: [] })
    }
    return out
}
