.pragma library

function has(xs, v) {
    if (!xs || !xs.length) return false
    for (let i = 0; i < xs.length; i++) if (xs[i] === v) return true
    return false
}

function arr(s) {
    if (Array.isArray(s)) return s
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}

function interceptGrants(p) {
    return arr(p && p.grants && p.grants.intercept)
}

function rows(p) {
    const out = []
    if (!p) return out
    const perms = p.permissions || {}
    const ic = arr(perms.intercept)
    for (let i = 0; i < ic.length; i++)
        out.push({ kind: "intercept", name: String(ic[i]), action: String(ic[i]) })
    return out
}

function scrobbles(p) {
    return !!p && !!(p.permissions && p.permissions.scrobbling === true) && arr(p.sourceRoles).indexOf("scrobbler") >= 0
}

function hasSettings(p) {
    if (!p) return false
    return arr(p.settings).length > 0 || scrobbles(p)
}

function warning(p, kind, action) {
    const ws = (p && p.warnings) || []
    let needle = ""
    if (kind === "ui") needle = "inside melo"
    else if (kind === "rawNetwork") needle = "not limited"
    else needle = String(action || "")
    if (!needle.length) return ""
    for (let i = 0; i < ws.length; i++)
        if (String(ws[i]).indexOf(needle) >= 0) return String(ws[i])
    return ""
}

function checked(p, kind, action) {
    const g = (p && p.grants) || {}
    if (kind === "ui") return !!g.ui
    if (kind === "rawNetwork") return !!g.rawNetwork
    if (kind === "scrobbling") return g.scrobbling === true
    return has(interceptGrants(p), action)
}

function patch(p, kind, on, action) {
    if (kind === "ui") return { ui: !!on }
    if (kind === "rawNetwork") return { rawNetwork: !!on }
    if (kind === "scrobbling") return { scrobbling: !!on }
    const cur = interceptGrants(p)
    const ic = []
    for (let i = 0; i < cur.length; i++) ic.push(cur[i])
    let at = -1
    for (let j = 0; j < ic.length; j++) if (ic[j] === action) { at = j; break }
    if (on && at < 0) ic.push(action)
    if (!on && at >= 0) ic.splice(at, 1)
    return { intercept: ic }
}

function enableToggleEnabled(p) {
    if (!p) return false
    if (p.state !== "error") return true
    return !!p.enabled
}
