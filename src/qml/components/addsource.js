.pragma library
.import "sourcestab.js" as ST
.import "errortext.js" as ErrorText
.import "librarypick.js" as LP

const GROUPS = [["service", "Services"], ["scrobbler", "Services"], ["server", "Your server"], ["folder", "On this computer"],
                ["share", "On this computer"], ["station", "Radio and podcasts"], ["feed", "Radio and podcasts"],
                ["page", "On the web"]]
const WORDS = { service: "Service", server: "Server", folder: "Folder", share: "Share", station: "Station",
                feed: "Feed", page: "Page", scrobbler: "Scrobbler" }

function arr(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}
function roles(p) { return arr(p && p.sourceRoles) }

function instancesOf(plugins, p) { return arr(plugins).filter((x) => (x.plugin || x.id) === (p.plugin || p.id)) }

function candidates(plugins, role) { return arr(plugins).filter(role === "scrobbler" ? ST.scrobbles : ST.provides) }
function alsoRole(role) { return role === "scrobbler" ? "source" : "scrobbler" }

function groups(plugins, query, role) {
    const q = String(query || "").trim().toLowerCase()
    const all = candidates(plugins, role)
    const shown = all.filter((p, i) => all.findIndex((x) => (x.plugin || x.id) === (p.plugin || p.id)) === i)
    const nameOf = (p) => String(p.pluginName || p.name)
    const out = []
    const seen = {}
    for (const [kind, title] of GROUPS) {
        const items = []
        for (const p of shown) {
            if ((p.kind || "service") !== kind || (q && nameOf(p).toLowerCase().indexOf(q) < 0)) continue
            const word = WORDS[kind] || ""
            const insts = instancesOf(all, p)
            const onRole = insts.some((x) => ST.onAs(x, role))
            const item = (id, name, act, label) => ({ id: id, name: name, word: word, act: act, label: label })
            if (p.multiInstance) {
                items.push(item(p.id, nameOf(p), insts.some((x) => x.enabled === true) ? "another" : "steps",
                                onRole ? "Add another" : "Add"))
                for (const x of insts) if (x.enabled === true && !ST.onAs(x, role)) items.push(item(x.id, x.name, "also", "Add"))
            } else if (onRole) {
                if (listOf(p.settings, p.connect)) items.push(item(p.id, nameOf(p), "further", "Add"))
            } else items.push(item(p.id, nameOf(p), p.enabled === true ? "also" : "steps", "Add"))
        }
        if (!items.length) continue
        if (seen[title]) { seen[title].items = seen[title].items.concat(items); continue }
        seen[title] = { title: title, items: items }
        out.push(seen[title])
    }
    return out
}
function searchShown(plugins, role) { return candidates(plugins, role).length > 8 }

function copyItem(p, copies) { return { id: p.id, act: arr(copies).length ? "another" : "steps" } }

function picked(plugins, id, installedHere, item, role) {
    const p = arr(plugins).find((x) => x.id === id)
    if (!p || installedHere) return "steps"
    if (item) return item.act || "steps"
    return ST.onAs(p, role || "source") ? "page" : "steps"
}

function steps(p, playFrom, another, role) {
    const out = ["source"]
    if (!p) return out
    const as = role || (ST.provides(p) ? "source" : "scrobbler")
    if (arr(p.warnings).length && !another) out.push("permissions")
    const perms = p.permissions || {}
    if (arr(p.connect).length || perms.server !== undefined || arr(perms.browserStorage).length) out.push("connect")
    if (ST.both(p)) out.push("also")
    if (as === "scrobbler") { out.push("send"); return out }
    if (roles(p).indexOf("stream") >= 0 && playFrom === "order") out.push("order")
    if (roles(p).indexOf("library") >= 0) out.push("library")
    if (roles(p).indexOf("catalogue") >= 0) out.push("try")
    return out
}
function rowShown(f, values, schema) {
    if (!f || !f.when) return true
    const v = values ? values[f.when.key] : undefined
    const on = arr(schema).find((x) => x.key === f.when.key)
    return String(v === undefined || v === "" ? (on && on.default !== undefined ? on.default : "") : v) === f.when.value
}
function connectRows(schema, connect) {
    const out = []
    for (const f of arr(schema)) {
        if (arr(connect).indexOf(f.key) < 0) continue
        if (f.type !== "list") { out.push(f); continue }
        for (const i of arr(f.items)) out.push(Object.assign({ draftOf: f.key }, i))
    }
    return out
}
function listOf(schema, connect) {
    return arr(schema).find((f) => f.type === "list" && arr(connect).indexOf(f.key) >= 0) || null
}
function withDraft(list, draft) {
    const l = arr(list)
    if (!Object.keys(draft || {}).length) return l
    if (!l.length) return [Object.assign({}, draft)]
    return [Object.assign({}, l[0], draft)].concat(l.slice(1))
}
function draftOf(list) {
    const l = arr(list)
    if (!l.length) return {}
    const out = Object.assign({}, l[0])
    delete out.key
    return out
}
function next(list, step) { const i = list.indexOf(step); return i >= 0 && i + 1 < list.length ? list[i + 1] : "" }
function back(list, step) { const i = list.indexOf(step); return i > 0 ? list[i - 1] : "" }

function undo(list, reached, w) {
    const at = list.indexOf(reached)
    const past = (s) => list.indexOf(s) >= 0 && list.indexOf(s) <= at
    const out = []
    if (w && w.staged) out.push("discard")
    if (w && w.another) return ["removeInstance"]
    if (w && w.turnedOn) out.push(w.installedHere ? "uninstall" : "off")
    if (past("connect") && w && w.connectSet && w.connectSet.length) out.push("clearConnect")
    if (past("order")) out.push("restoreOrder")
    if (past("send")) out.push("restoreSend")
    return out
}

const FOUND = ["folder", "share", "station", "feed", "page"]
function status(p, phase, result) {
    const server = !!p && (p.kind === "server" || ((p.permissions || {}).server !== undefined && p.kind !== "scrobbler"))
    const found = !!p && FOUND.indexOf(p.kind) >= 0
    if (phase === "checking") return found ? "Reading…" : server ? "Connecting…" : "Checking…"
    if (phase === "approving") return "Waiting for " + (p ? p.name : "") + "…"
    if (!result) return ""
    if (result.ok && found) return result.account || ""
    if (result.ok) return result.account ? (server ? "Connected as " : "Signed in as ") + result.account
                                         : (server ? "Connected" : "Signed in")
    return result.error || ""
}
function connectAction(p) { return arr(p && p.connect).length || (p && (p.permissions || {}).server !== undefined) ? "Next" : "Sign in" }

const BARE_HOST = /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*|\[[0-9A-Fa-f:.]+\])(?::(\d{1,5}))?(\/\S*)?$/
function serverAddress(v) {
    const s = String(v === undefined || v === null ? "" : v).trim()
    if (!s) return ""
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/.exec(s)
    if (scheme && !/^https?$/i.test(scheme[1])) return null
    const m = BARE_HOST.exec(scheme ? scheme[2] : s)
    if (!m || (m[2] !== undefined && Number(m[2]) > 65535)) return null
    return scheme ? s : (localHost(m[1]) ? "http://" : "https://") + s
}
function localHost(host) {
    const h = String(host || "").toLowerCase().replace(/^\[(.*)\]$/, "$1")
    if (h.indexOf(":") >= 0)
        return h === "::1" || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)
    const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
    if (v4) {
        const a = Number(v4[1]), b = Number(v4[2])
        return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
            || (a === 100 && b >= 64 && b <= 127)
    }
    return h.indexOf(".") < 0 || h === "localhost" || /\.(localhost|local|home\.arpa)$/.test(h)
}
function httpGuess(v) {
    const a = serverAddress(v)
    return a && /^https:\/\//.test(a) && !/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(String(v).trim()) ? "http://" + String(v).trim() : ""
}
function hostOf(v) {
    const a = serverAddress(v)
    const m = a ? /^[A-Za-z]+:\/\/([^/]+)/.exec(a) : null
    return m ? m[1].replace(/:\d+$/, "") : ""
}
function connectErrors(p, result, values, shown) {
    const none = { rows: {}, status: "" }
    if (!result || result.ok !== false) return none
    const on = (k) => !!k && (!shown || arr(shown).indexOf(k) >= 0)
    const line = ErrorText.ownLine(p && p.name, result.error)
    if (on(result.setting)) return { rows: { [result.setting]: line }, status: "" }
    const server = ((p && p.permissions) || {}).server
    const host = server ? hostOf((values || {})[server]) : ""
    if (on(server) && host && addAnyway(result)) return { rows: { [server]: "No answer from " + host + "." }, status: "" }
    return { rows: {}, status: String(result.error || "") }
}

function tryError(p, raw, data, values) {
    const t = ErrorText.sourceSearch(String((p && p.name) || ""), raw, data)
    const server = ((p && p.permissions) || {}).server
    const host = server ? hostOf((values || {})[server]) : ""
    if (t.text === "No answer." && host) return { text: "No answer from " + host + ".", fix: t.fix }
    return { text: t.text, fix: t.fix }
}

function addAnyway(result) {
    return !!result && result.ok === false && /did not answer|No answer/.test(String(result.error || ""))
}

function moved(order, id, delta) {
    const out = arr(order).slice()
    const i = out.indexOf(id), j = i + delta
    if (i < 0 || j < 0 || j >= out.length) return out
    out.splice(i, 1)
    out.splice(j, 0, id)
    return out
}

function sourceIds(p) { return arr(p && p.sources).map((s) => String(s.id)) }

function tryStatus(phase, count, error) {
    if (phase === "searching") return "Searching…"
    if (phase === "error") return error || ""
    if (phase !== "done") return ""
    return count === 0 ? "Nothing found." : ""
}

const STEP_LABELS = { permissions: "Permissions", connect: "Connect", order: "Order", library: "Library", send: "Send", try: "Test" }
function trail(steps, role) {
    return arr(steps).filter((s) => s === "also" || STEP_LABELS[s])
        .map((s) => ({ step: s, label: s === "also" ? (alsoRole(role) === "scrobbler" ? "Scrobbling" : "Source") : STEP_LABELS[s] }))
}

function inline(p) {
    if (!p || arr(p.warnings).length || arr((p.permissions || {}).browserStorage).length) return null
    const own = arr(p.settings).filter((f) => arr(p.connect).indexOf(f.key) >= 0)
    if (own.length !== 1) return null
    const f = own[0]
    if (f.type === "list") return arr(f.items).length ? { list: f.key, rows: arr(f.items) } : null
    return ["text", "url", "secret"].indexOf(f.type) >= 0 ? { list: "", rows: [f] } : null
}
function rowAsked(i, result, draft, rows) {
    if (i === 0) return true
    const r = arr(rows)[i]
    if (r && draft && draft[r.key]) return true
    return !!result && result.ok === false && /user or password|sign in/i.test(String(result.error || ""))
}
function appended(list, first, entry) {
    const l = arr(list)
    const at = l.findIndex((e) => e && String(e[first] || "") === String(entry[first] || ""))
    if (at < 0) return l.concat([Object.assign({}, entry)])
    return l.map((e, i) => i === at ? Object.assign({}, e, entry) : e)
}
function stationSearch(p, text) {
    const t = String(text || "").trim()
    if (!p || p.kind !== "station" || !t) return false
    return !/:\/\//.test(t) && !/^[\w-]+(\.[\w-]+)+([/:]|$)/.test(t)
}

function imported(w) {
    if (!w || arr(w.steps).indexOf("library") < 0) return null
    const pick = w.library || "all"
    const chosen = pick === "chosen" && LP.count(w.chosen) > 0 ? LP.norm(w.chosen) : null
    const mode = pick === "all" ? "all" : chosen ? "chosen" : "none"
    const on = mode !== "none"
    return { mode: on ? "all" : "", library: mode, addNew: on ? "on" : "off", chosen: chosen }
}

const count = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
const songs = (n) => !n ? "No songs" : count(n) + (n === 1 ? " song" : " songs")
const errorLine = (name, st) => {
    const e = st.error ? ErrorText.ownLine(name, st.error) : ""
    return e && !/[.!?]$/.test(e) ? e + "." : e
}
function libraryStatus(st, name) {
    if (!st) return { text: "", error: "", running: false }
    if (st.running) return { text: !st.done ? "Adding\u2026" : count(st.done) + (st.total !== undefined ? " of " + count(st.total) : ""),
                             error: "", running: true }
    return { text: st.held === undefined ? "" : songs(Number(st.held) || 0), error: errorLine(name, st), running: false }
}
function importLine(st, name) {
    if (!st) return { text: "", error: "", running: false }
    if (st.running) return { text: !st.done ? "Adding…" : count(st.done) + (st.total !== undefined ? " of " + count(st.total) : ""),
                             error: "", running: true }
    const e = st.error ? ErrorText.ownLine(name, st.error) : ""
    return { text: count(st.added) + " added", error: e && !/[.!?]$/.test(e) ? e + "." : e, running: false }
}
