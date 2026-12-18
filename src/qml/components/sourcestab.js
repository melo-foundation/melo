.pragma library
.import "errortext.js" as ErrorText

function isSource(p) {
    return !!p && !String(p.id).startsWith("dir:") && (p.capabilities || []).indexOf("source") >= 0
}

function state(p, accounts) {
    const err = ErrorText.plugin(p)
    if (err) return { value: "", error: err.text }
    if (!p.enabled) return { value: "", error: "" }
    if (p.held) return { value: "Waiting for the keyring", error: "" }
    if (p.state !== "running") return { value: "Starting…", error: "" }
    const a = (accounts || {})[p.id]
    if (a && a.ok === false) return { value: "", error: ErrorText.ownLine(p.name, a.error) }
    return { value: a && a.account ? a.account : "", error: "" }
}

function arr(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}
function roles(p) { const r = arr(p && p.sourceRoles); return r.length ? r : ["stream", "catalogue"] }
function provides(p) { return isSource(p) && roles(p).some((r) => r !== "scrobbler") }
function scrobbles(p) { return isSource(p) && roles(p).indexOf("scrobbler") >= 0 }
function both(p) { return provides(p) && scrobbles(p) }

function onAs(p, role) {
    if (!p || p.enabled !== true) return false
    if (!both(p)) return role === "scrobbler" ? scrobbles(p) : provides(p)
    const g = p.grants || {}
    return role === "scrobbler" ? g.scrobbling === true : g.source !== false
}

function switched(p, role, on) {
    if (!both(p)) return { grants: null, enabled: on }
    const other = role === "scrobbler" ? "source" : "scrobbler"
    const patch = (r, v, into) => Object.assign(into || {}, r === "scrobbler" ? { scrobbling: v } : { source: v })
    if (on) return { grants: p.enabled === true ? patch(role, true) : patch(other, false, patch(role, true)), enabled: true }
    return onAs(p, other) ? { grants: patch(role, false), enabled: true } : { grants: null, enabled: false }
}

function rows(plugins, accounts, role) {
    const r = role || "source"
    return (plugins || []).filter(r === "scrobbler" ? scrobbles : provides).map((p) => {
        const on = onAs(p, r)
        const s = on || !p.enabled ? state(p, accounts) : { value: "", error: "" }
        return { id: p.id, name: p.name, value: s.value, error: s.error, on: on }
    })
}

function toCheck(plugins, accounts) {
    return (plugins || []).filter((p) => isSource(p) && p.enabled && p.state === "running" && p.checks
                                         && !(accounts || {})[p.id]).map((p) => p.id)
}

function pluginEntries(plugins) {
    const out = [], at = {}
    for (const p of plugins || []) {
        if (p.builtin === true) continue
        const key = p.plugin || p.id
        if (at[key] === undefined) {
            at[key] = out.length
            out.push(Object.assign({}, p, { members: [p] },
                                   p.multiInstance === true ? { name: p.pluginName || p.name } : {}))
        } else {
            const e = out[at[key]]
            e.members = e.members.concat([p])
            e.enabled = e.enabled || p.enabled === true
        }
    }
    return out
}

function addRole(p) { return provides(p) && p.kind !== "scrobbler" ? "source" : "scrobbler" }

function copies(plugins, p, accounts) {
    if (!p || p.multiInstance !== true) return []
    const key = p.plugin || p.id
    const members = (plugins || []).filter((x) => (x.plugin || x.id) === key)
    if (members.length < 2 && !members.some((x) => x.enabled === true)) return []
    return rows(members, accounts, addRole(p))
}

function canRemove(plugins, p) {
    if (!p || !p.multiInstance) return false
    return (plugins || []).filter((x) => (x.plugin || x.id) === (p.plugin || p.id)).length >= 2
}
