.pragma library
.import "profileseed.js" as Seed

function statusKey(kind, id) {
    return kind + ":" + id
}

function detailOf(st) {
    if (!st) return ""
    if (st.unread) return "couldn't read"
    if (!st.signedIn) return "signed out"
    return st.account && st.account.name ? st.account.name : "signed in"
}

function entries(o) {
    const out = []
    const browsers = o.legacy === false ? [] : (o.browsers || []).slice()
    if (o.cookieSource === "browser" && o.browser && browsers.indexOf(o.browser) < 0)
        browsers.push(o.browser)
    const status = o.status || {}
    const checking = o.checking || {}

    for (let i = 0; i < browsers.length; i++) {
        const id = browsers[i]
        const active = o.cookieSource === "browser" && o.browser === id
        const allowed = allowedIn(o.access, id)
        const st = allowed ? status[statusKey("browser", id)] : undefined
        const busy = allowed && checking[statusKey("browser", id)] === true
        const detail = busy ? "checking…" : detailOf(st)
        out.push({ kind: "browser", id: id, key: "browser:" + id, name: browserLabel(id),
                   label: browserLabel(id) + (detail ? " · " + detail : ""),
                   account: !busy && st && st.signedIn ? st.account : null,
                   allowed: allowed, busy: busy, active: active })
    }
    const profiles = o.profiles || []
    for (let i = 0; i < profiles.length; i++) {
        const id = profiles[i]
        const st = status[statusKey("guest", id)]
        const detail = Seed.detail(o.seeding, id) || (st && st.signedIn ? detailOf(st) : "")
        out.push({ kind: "guest", id: id, key: "guest:" + id, name: id,
                   label: id + (detail ? " · " + detail : ""),
                   account: st && st.signedIn ? st.account : null, signedIn: !!(st && st.signedIn),
                   active: o.cookieSource === "guest" && o.cookieProfile === id })
    }
    const empty = out.length === 0
    out.push({ kind: "none", id: "none", key: "none:none", name: "No account", label: "No account", account: null,
               active: o.cookieSource === "none" || empty })
    return out
}

function signInChoices(list) {
    const out = [{ label: "No sign-in", value: "" }]
    const seen = {}
    for (const e of list || []) {
        if (e.kind !== "guest" || !e.signedIn) continue
        const a = e.account
        const key = a && a.handle ? "account:" + a.handle : "profile:" + e.id
        if (seen[key]) continue
        seen[key] = true
        out.push({ label: a && a.name ? a.name : e.name, value: e.id })
    }
    return out
}

function signInServices(list, plugins) {
    const out = []
    const yt = signInChoices(list)
    if (yt.length > 1) out.push({ service: "youtube", label: "YouTube", choices: yt })
    for (const p of plugins || []) {
        const accounts = (p && p.accounts) || []
        if (!accounts.length) continue
        out.push({ service: p.service, label: p.name,
                   choices: [{ label: "No sign-in", value: "" }].concat(accounts.map((a) => ({ label: a.label, value: a.from }))) })
    }
    return out
}

function createParams(name, picks) {
    const signIns = []
    for (const service in picks || {})
        if (picks[service]) signIns.push({ service: service, from: picks[service] })
    return signIns.length ? { name: name, signIns: signIns } : { name: name }
}

function legacyShown(v) {
    return v !== "off"
}

function signInRows(o) {
    if (o.signin && o.signin.state === "waiting")
        return [{ label: "Signing in…", act: "", enabled: false },
                { label: "Cancel", act: "cancel", enabled: true }]
    const a = o.active
    if (a && a.kind === "browser") return []
    if (a && a.kind === "guest" && a.signedIn) return [{ label: "Sign out", act: "signout", enabled: !o.busy }]
    return [{ label: "Sign in", act: "signin", enabled: !o.busy }]
}

function signInLabel(state, active) {
    if (state && state.state === "waiting") return "Signing in…"
    if (!active || !active.account && !active.signedIn) return "Signed out"
    return active.account && active.account.name ? active.account.name : "Signed in"
}

function applyChoice(e, settings) {
    if (e.kind === "browser") {
        if (settings.browser !== e.id) settings.browser = e.id
        if (settings.cookieSource !== "browser") settings.cookieSource = "browser"
    } else if (e.kind === "guest") {
        if (settings.cookieProfile !== e.id) settings.cookieProfile = e.id
        if (settings.cookieSource !== "guest") settings.cookieSource = "guest"
    } else if (settings.cookieSource !== "none") {
        settings.cookieSource = "none"
    }
}

function askStatus(host, kind, id, done, fresh, fail) {
    const p = kind === "browser" ? { source: "browser", browser: id } : { source: "guest", profile: id }
    if (fresh && kind === "browser") p.fresh = true
    const key = statusKey(kind, id)
    host.rpc("cookies/status", p, (r) => {
        if (!r || !r.ok || !r.result) { if (fail) fail(key); return }
        done(key, { signedIn: !!r.result.signedIn, account: r.result.account || null, unread: !!r.result.unread })
    })
}

function allowedIn(access, browser) {
    return !!access && access[String(browser || "").toLowerCase()] === true
}

function browsersToAsk(browsers, menu, cookieSource, browser, access) {
    const list = (browsers || []).filter((b) => allowedIn(access, b))
    if (menu) return list
    return cookieSource === "browser" ? list.filter((b) => b === browser) : []
}

function pickStep(e) {
    return e.kind === "browser" && !e.allowed ? "ask" : "use"
}

function busyOf(list) {
    const a = activeOf(list)
    return !!a && a.busy === true
}

function accessQuestion(browser) {
    return "Let melo read " + browserLabel(browser) + "'s cookies?"
}

function activeOf(list) {
    return (list || []).find((e) => e.active) || null
}

function titleOf(list) {
    const a = activeOf(list)
    if (!a) return "No account"
    return a.account && a.account.name ? a.account.name : a.name
}

function photoOf(list) {
    const a = activeOf(list)
    return a && a.account && a.account.photo ? a.account.photo : ""
}

const BROWSER_LABELS = {
    firefox: "Firefox", chrome: "Chrome", chromium: "Chromium",
    brave: "Brave", edge: "Edge",
}

function browserLabel(value) {
    return BROWSER_LABELS[value] || value || ""
}

function likedAddNewKey(s) {
    const src = s ? String(s.cookieSource || "") : ""
    const id = src === "browser" ? "browser:" + s.browser : src === "guest" ? "guest:" + s.cookieProfile : "none"
    return "sourceAddNew.youtube:" + id
}
