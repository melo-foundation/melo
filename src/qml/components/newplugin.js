.pragma library
.import "addsource.js" as AS

const URLISH = /^https?:\/\//i

var TRY_SOURCE = "_try"
var ROLES = [["catalogue", "Search"], ["stream", "Stream"], ["suggestions", "Suggestions"], ["stations", "Stations"],
               ["matcher", "Match"], ["scrobbler", "Scrobble"]]
var NETWORKS = [{ label: "Hosts", value: "hosts" }, { label: "Server", value: "server" }, { label: "None", value: "none" }]
var AUTHS = [{ label: "None", value: "none" }, { label: "API key", value: "key" }, { label: "Token", value: "token" },
             { label: "User and password", value: "password" }, { label: "Sign-in request", value: "login" },
             { label: "Salted token", value: "subsonic" }, { label: "From your browser", value: "browser" }]
function authsFor(d) { return AUTHS.filter((a) => a.value !== "browser" || (d && d.network === "hosts")) }
var BROWSER_SENDS = [{ label: "Cookie", value: "cookie" }, { label: "Header", value: "header" }]
var TEST_SERVERS = [{ label: "Default address", value: "default" }, { label: "Other", value: "other" }]
var SENDS = [{ label: "Header", value: "header" }, { label: "Query", value: "query" }]
var METHODS = ["GET", "POST", "PUT", "DELETE"].map((m) => ({ label: m, value: m }))
var ANSWERS = [{ label: "JSON", value: "json" }, { label: "HTML", value: "html" }, { label: "XML", value: "xml" }]
var PAGES = [{ label: "None", value: "none" }, { label: "Offset", value: "offset" }, { label: "Page", value: "page" },
             { label: "Cursor", value: "cursor" }, { label: "Link", value: "link" }]
var UNITS = [{ label: "Seconds", value: "s" }, { label: "Milliseconds", value: "ms" }, { label: "Ticks", value: "ticks" }]
var STREAM_FORMS = [{ label: "Address", value: "address" }, { label: "Request", value: "request" }]
var MODES = [{ label: "Request", value: "request" }, { label: "Code", value: "code" }]
var ONOFF = [{ label: "Off", value: "off" }, { label: "On", value: "on" }]
var CODE_ONLY = ["stations"]
var LISTS = { search: { key: "search", role: "catalogue" }, suggest: { key: "related", role: "suggestions" } }
var ROW_FIELDS = [["each", "Rows"], ["id", "ID"], ["title", "Title"], ["artists", "Artists"], ["album", "Album"],
                  ["duration", "Length"], ["thumbnail", "Picture"], ["pageUrl", "Link"]]
var STREAM_FIELDS = [["pick", "Pick"], ["duration", "Length"], ["codec", "Codec"]]
var CHECK_FIELDS = [["valid", "Valid from"], ["account", "Account from"], ["server", "Server name from"]]

function arr(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}
function copy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }
function obj(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }

function newRequest(method, url) { return { method: method || "GET", url: url || "", query: [], headers: [], body: "", answer: "json" } }
var PLAYED_BODY = JSON.stringify({ listen_type: "single", payload: [{ listened_at: "{play.atSeconds}",
    track_metadata: { artist_name: "{song.artist}", track_name: "{song.title}", release_name: "{song.album}" } }] }, null, 2)
var PLAYING_BODY = JSON.stringify({ listen_type: "playing_now", payload: [{
    track_metadata: { artist_name: "{song.artist}", track_name: "{song.title}", release_name: "{song.album}" } }] }, null, 2)
function withBody(r, body) { r.body = body; return r }

function start(base, as) {
    const scrobbler = as === "scrobbler"
    return { step: "connect", visited: ["connect"], roles: scrobbler ? ["scrobbler"] : ["catalogue", "stream"], name: "", id: "",
             network: "hosts", hosts: "", address: "", mayBeLocal: false, base: String(base || ""), folder: "", folderPicked: false,
             auth: scrobbler ? "token" : "none", authPicked: false, sendAs: "header", authName: "Authorization",
             authValue: "Bearer {setting.token}", login: newRequest("POST", ""), loginToken: "",
             probedAuth: "", testOther: false,
             browserSite: "", browserKey: "", browserKind: "cookie", browserSend: "cookie", browserHeader: "Authorization", browserPrefix: "Bearer ",
             trial: {},
             search: { request: newRequest("GET", ""), rows: { each: "", id: "", title: "", artists: "", album: "", duration: "",
                                                              thumbnail: "", pageUrl: "" },
                       unit: "s", pages: "none", limit: 50, next: "", total: "", pagesPicked: false, testQuery: "" },
             related: { request: newRequest("GET", ""), rows: { each: "", id: "", title: "", artists: "", album: "", duration: "",
                                                                thumbnail: "", pageUrl: "" },
                        unit: "s", pages: "none", limit: 50, next: "", total: "", pagesPicked: false, testId: "", ownFields: false },
             stream: { form: "address", request: newRequest("GET", ""), url: "", pick: "", duration: "", codec: "", testId: "",
                       live: "off", livePicked: false },
             played: withBody(newRequest("POST", ""), PLAYED_BODY), playing: withBody(newRequest("POST", ""), PLAYING_BODY),
             liked: newRequest("POST", ""), many: "off",
             check: { request: newRequest("GET", ""), account: "", server: "", valid: "" },
             code: { catalogue: "request", stream: "request", scrobbler: "request", matcher: "request",
                     suggestions: "request", stations: "code" },
             timeouts: {}, timeoutsSet: {}, timeoutTyped: {}, ownTimeouts: {},
             editing: false, original: null }
}
function scrobblesOnly(d) { return arr(d.roles).length === 1 && arr(d.roles)[0] === "scrobbler" }
function has(d, role) { return arr(d.roles).indexOf(role) >= 0 }
function byRequest(d, role) {
    if (role === "stations") return has(d, role) && byRequest(d, "suggestions")
    return has(d, role) && CODE_ONLY.indexOf(role) < 0 && (d.code || {})[role] !== "code"
}
function codeRoles(d) { return arr(d.roles).filter((r) => !byRequest(d, r)) }

function steps(d) {
    const out = ["connect"]
    if (has(d, "catalogue")) out.push("search")
    if (has(d, "suggestions")) out.push("suggest")
    if (has(d, "stream")) out.push("stream")
    if (has(d, "scrobbler")) out.push("scrobble")
    out.push("save", "done")
    return out
}
function partsOf(d) {
    if (d.step === "connect") return d.editing ? ["address", "signin", "check"] : ["roles", "name", "address", "signin", "check"]
    if (d.step === "save") return d.editing ? [] : ["folder"]
    return [d.step]
}
function pageOf(step) {
    return ["roles", "name", "address", "signin", "check"].indexOf(step) >= 0 ? "connect" : step === "folder" || step === "code" ? "save" : step
}
const STEP_LABELS = { connect: "Connect", search: "Search", suggest: "Suggestions", stream: "Stream", scrobble: "Scrobble", save: "Save" }
function trail(d) {
    return steps(d).filter((s) => s !== "done").map((s) => ({ step: s, label: STEP_LABELS[s], open: !!d && (d.editing || arr(d.visited).indexOf(s) >= 0) }))
}
function next(d) { const l = steps(d), i = l.indexOf(d.step); return i >= 0 && i + 1 < l.length ? l[i + 1] : "" }
function back(d) { const l = steps(d), i = l.indexOf(d.step); return i > 0 ? l[i - 1] : "" }
function lastStep(d) { const l = steps(d); return l[l.length - 2] }

const HOST = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
function hostList(text) { return String(text || "").toLowerCase().split(/[\s,]+/).filter((h) => h.length) }
function hostsTyped(text) {
    return String(text || "").split(/[\s,]+/).filter((t) => t.length).map((t) => {
        const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@\/?#]*@)?([^\/?#:]+)/i.exec(t)
        return m ? m[1].toLowerCase() : t
    }).filter((h, i, all) => all.indexOf(h) === i).join(" ")
}
function siteWildcard(hosts, host) {
    const h = String(host || "").toLowerCase(), site = siteOf(h)
    if (!h || h === site || hostList(hosts).indexOf("*." + site) >= 0) return ""
    return hostList(hosts).some((x) => siteOf(x.replace(/^\*\./, "")) === site) ? "*." + site : ""
}
function addressProblem(text) {
    const s = String(text || "").trim()
    if (!s || /^https?:\/\/([^\s\/?#@:\[\]]+|\[[0-9a-fA-F:.]+\])(:\d+)?([\/?#]\S*)?$/.test(s)) return ""
    return s + " is not an http(s) address."
}
function testValuesShown(d) { return !!d && (testServerShown(d) || authRows(d).length > 0) }
function testServerShown(d) { return !!d && d.network === "server" }
function testServerBox(d) { return !!d && d.network === "server" && (!String(d.address || "").trim() || !!d.testOther) }
function testServer(d) {
    const own = String((d.trial || {}).server || "").trim(), address = String(d.address || "").trim()
    const s = !address || d.testOther ? own || address : address
    const a = AS.serverAddress(s)
    return a === null ? s : a
}
function hostsProblem(text) {
    const bad = hostList(text).filter((h) => !HOST.test(h))
    return bad.length ? bad[0] + " is not a host name." : ""
}

const AUTH_ROWS = { none: [], key: [["apiKey", "API key", true]], token: [["token", "Token", true]],
                    password: [["user", "User", false], ["password", "Password", true]],
                    login: [["user", "User", false], ["password", "Password", true]],
                    subsonic: [["user", "User", false], ["password", "Password", true], ["apiKey", "API key (optional)", true]] }
function authRows(d) { return AUTH_ROWS[d.auth] || [] }
const AUTH_SENDS = { key: { sendAs: "query", authName: "api_key", authValue: "{setting.apiKey}" },
                     token: { sendAs: "header", authName: "Authorization", authValue: "Bearer {setting.token}" },
                     login: { sendAs: "header", authName: "Authorization", authValue: "Bearer {token}" } }
function authSends(d) { return d.auth === "key" || d.auth === "token" || d.auth === "login" }
function signsUrls(d) {
    return d.auth === "subsonic" || ((d.auth === "key" || d.auth === "token" || d.auth === "login") && d.sendAs === "query")
}

var SLDS = ["co", "com", "net", "org", "ac", "gov", "edu", "or", "ne", "go"]
function siteOf(host) {
    const parts = String(host).replace(/^\*\./, "").split(".")
    if (parts.length <= 2) return parts.join(".")
    const n = parts[parts.length - 1].length === 2 && SLDS.indexOf(parts[parts.length - 2]) >= 0 ? 3 : 2
    return parts.slice(-n).join(".")
}
function siteChoices(d) {
    const out = []
    for (const h of hostList(d && d.hosts)) {
        const host = h.replace(/^\*\./, "")
        if (!HOST.test(host)) continue
        for (const s of [siteOf(host), "www." + siteOf(host), host]) if (out.indexOf(s) < 0) out.push(s)
    }
    return out.map((s) => ({ label: s, value: s }))
}
function browserSite(d) {
    const c = siteChoices(d).map((o) => o.value)
    return c.indexOf(d.browserSite) >= 0 ? d.browserSite : c[0] || ""
}
function pickName(d, n) { return edit(d, { browserKey: String(n.name), browserKind: n.kind === "storage" ? "storage" : "cookie" }) }
function kindWord(kind) { return kind === "storage" ? "Storage" : "Cookie" }

function edit(d, patch) {
    const out = Object.assign({}, d, patch)
    if (("network" in patch || "roles" in patch) && !out.authPicked && !("auth" in patch))
        out.auth = scrobblesOnly(out) ? "token" : out.network === "server" ? out.probedAuth || "password" : "none"
    if ("network" in patch && out.network !== "hosts" && out.auth === "browser" && !("auth" in patch))
        out.auth = out.network === "server" ? out.probedAuth || "password" : "none"
    if ("auth" in patch) {
        if (!("authPicked" in patch)) out.authPicked = true
        const s = AUTH_SENDS[out.auth]
        if (s) Object.assign(out, s)
    }
    if ("step" in patch && arr(out.visited).indexOf(out.step) < 0) out.visited = arr(out.visited).concat([out.step])
    if ("folder" in patch) out.folderPicked = true
    else if (!out.folderPicked) out.folder = out.base
    return out
}
function toggleRole(d, role, on) {
    const roles = d.roles.filter((r) => r !== role)
    if (on) roles.push(role)
    return edit(d, { roles: ROLES.map((r) => r[0]).filter((r) => roles.indexOf(r) >= 0) })
}
function picked(d, dir) { return edit(d, { folder: String(dir).replace(/\/+$/, "") || "/" }) }

function requestAt(d, at) {
    const parts = String(at).split(".")
    let v = d
    for (const p of parts) v = v ? v[p] : undefined
    return v
}
function setAt(d, at, patch) {
    const parts = String(at).split(".")
    const out = Object.assign({}, d)
    let o = out
    for (let i = 0; i < parts.length; i++) {
        const k = parts[i]
        o[k] = i === parts.length - 1 ? Object.assign({}, o[k], patch) : Object.assign({}, o[k])
        o = o[k]
    }
    return out
}
function addressStart(d) {
    if (d.network === "server") return "{server}/"
    const h = hostList(d.hosts).filter((x) => x.indexOf("*") < 0)[0]
    return h ? "https://" + h + "/" : "https://"
}
function setPair(list, i, name, value) {
    const out = arr(list).map((p) => ({ name: p.name, value: p.value }))
    if (i >= out.length) out.push({ name: name, value: value })
    else out[i] = { name: name, value: value }
    return out
}
function dropPair(list, i) { return arr(list).filter((p, k) => k !== i) }

const PAGE_NAMES = ["page", "offset", "limit", "cursor"]
const SONG_NAMES = ["song.title", "song.artist", "song.artists", "song.album", "song.duration", "song.isrc", "song.mbid"]
const PLAY_NAMES = ["play.at", "play.atSeconds", "play.seconds"]
function placeholdersAt(at) {
    if (at === "search.request") return ["query"].concat(PAGE_NAMES)
    if (at === "related.request") return ["copy.id"].concat(SONG_NAMES, PAGE_NAMES)
    if (at === "stream.request") return ["id"]
    if (at === "stream.url") return ["id", "pick.…", "row.…"]
    if (at === "played") return SONG_NAMES.concat(PLAY_NAMES)
    if (at === "liked") return SONG_NAMES.concat(["liked.on"])
    if (at === "playing") return SONG_NAMES
    return []
}
function settingKeys(d) {
    const out = d.network === "server" ? ["server"] : []
    for (const r of authRows(d)) out.push(r[0])
    return out
}
function placeholderProblem(d, text, at) {
    const names = placeholdersAt(at).concat(d.network === "server" ? ["server"] : [])
    const keys = settingKeys(d)
    const re = /\{([^{}]+)\}/g
    let m
    while ((m = re.exec(String(text || ""))) !== null) {
        const n = m[1].trim()
        if (names.indexOf(n) >= 0) continue
        if (n.indexOf("setting.") === 0 && keys.indexOf(n.slice(8)) >= 0) continue
        if (n.indexOf("pick.") === 0 && n.length > 5 && names.indexOf("pick.…") >= 0) continue
        if (n.indexOf("row.") === 0 && n.length > 4 && names.indexOf("row.…") >= 0) {
            if (!byRequest(d, "catalogue")) return "{row.…} needs Search by request."
            continue
        }
        if (n === "token" && at === "auth") continue
        if (n === "server") return "{server} needs Network: Server."
        return "{" + n + "} is not a placeholder here."
    }
    return ""
}
var TAKEN = /^\{\s*(pick|row)\.[^{}]+\}$/
function takenFrom(text) { const m = /^\{\s*(pick|row)\./.exec(String(text || "").trim()); return m && TAKEN.test(String(text).trim()) ? m[1] : "" }
function urlProblem(d, text, at) {
    const s = String(text || "").trim()
    if (!s) return "Enter an address."
    if (at === "stream.url" && takenFrom(s)) {
        if (d.network === "none") return "Set Network to Hosts or Server."
        if (takenFrom(s) === "pick" && d.stream.form !== "request") return "Set Stream to Request for {pick.…}."
        if (takenFrom(s) === "pick" && !String(d.stream.pick || "").trim()) return "Pick the entry in the answer."
        return placeholderProblem(d, s, at)
    }
    if (/^\{server\}/.test(s)) return d.network === "server" ? placeholderProblem(d, s, at) : "{server} needs Network: Server."
    const m = /^https?:\/\/([^\/?#:{}\s]+)/i.exec(s)
    if (!m) return d.network === "server" ? "Start with {server} or https://." : "Start with https://."
    if (d.network === "none") return "Set Network to Hosts or Server."
    return placeholderProblem(d, s, at)
}
function bodyProblem(req) {
    const t = String(req.body || "").trim()
    if (!t) return ""
    if (req.method === "GET") return "Pick POST or PUT for a body."
    try { JSON.parse(t) } catch (e) { return "Not JSON: " + String(e.message || e) }
    return ""
}

function rowProblems(d, plugins) {
    const p = {}
    const put = (k, why) => { if (why && !p[k]) p[k] = why }
    const request = (at, required) => {
        const r = requestAt(d, at)
        if (!r) return
        if (!required && !String(r.url || "").trim()) return
        put("url:" + at, urlProblem(d, r.url, at))
        arr(r.query).forEach((q, i) => put("query:" + at + ":" + i, !String(q.name || "").trim() ? "Enter a name."
                                                                      : placeholderProblem(d, q.value, at)))
        arr(r.headers).forEach((q, i) => put("header:" + at + ":" + i, !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(String(q.name || ""))
                                                                        ? "Not a header name." : placeholderProblem(d, q.value, at)))
        put("body:" + at, bodyProblem(r))
    }
    const parts = partsOf(d)
    const on = (x) => parts.indexOf(x) >= 0
    if (on("roles")) put("roles", !d.roles.length ? "Pick a role." : "")
    if (on("name")) {
        put("name", !String(d.name || "").trim() ? "Enter a name." : "")
    }
    if (on("address")) {
        if (d.network === "hosts") put("hosts", hostsProblem(d.hosts))
        if (d.network === "server") put("address", addressProblem(d.address))
    }
    if (on("signin")) {
        if (authSends(d)) {
            put("authName", !String(d.authName || "").trim() ? "Enter a name." : "")
            put("authValue", !String(d.authValue || "").trim() ? "Enter a value." : placeholderProblem(d, d.authValue, "auth"))
        }
        if (d.auth === "browser") {
            put("browserSite", browserSite(d) ? "" : "Add a host.")
            put("browserKey", !d.browserKey ? "Pick a name." : "")
            if (d.browserSend === "header") put("browserHeader", /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(String(d.browserHeader || "")) ? "" : "Not a header name.")
        }
        if (d.auth === "login") {
            request("login", true)
            put("loginToken", !String(d.loginToken || "").trim() ? "Try, then pick the token in the answer." : "")
        }
    }
    const list = LISTS[d.step]
    if (list && byRequest(d, list.role)) {
        request(list.key + ".request", true)
        const rows = listOf(d, list.key).rows
        if (list.key === "search") put("url:search.request", names(requestAt(d, "search.request"), "query") ? "" : "Add {query} to the address.")
        put("rows.each", !rows.each ? "Try, then pick the list of songs." : "")
        put("rows.id", rows.each && !rows.id ? "Pick an ID." : "")
        put("rows.title", rows.each && !rows.title ? "Pick a title." : "")
        for (const f of ["thumbnail", "pageUrl"]) put("rows." + f, /\{/.test(rows[f]) ? placeholderRowProblem(d, rows[f]) : "")
    }
    if (d.step === "stream" && byRequest(d, "stream")) {
        if (d.stream.form === "request") {
            request("stream.request", true)
            put("url:stream.request", names(d.stream.request, "id") ? "" : "Add {id} to the address.")
        } else if (String(d.stream.url || "").trim() && !takenFrom(d.stream.url))
            put("url:stream.url", names({ url: d.stream.url }, "id") ? "" : "Add {id} to the address.")
        put("url:stream.url", d.stream.form === "request" && !String(d.stream.url || "").trim() && d.stream.pick
            ? "Enter an address." : String(d.stream.url || "").trim() || d.stream.form === "address" ? urlProblem(d, d.stream.url, "stream.url") : "")
    }
    if (d.step === "scrobble" && byRequest(d, "scrobbler")) {
        request("played", true)
        request("liked", false)
        request("playing", false)
        if (d.many === "on") put("many", manyBody(d) ? "" : "The body has no list to repeat.")
    }
    if (on("check")) request("check.request", false)
    for (const step of ["search", "suggest", "stream", "scrobble", "check"])
        if (on(step)) put("timeout:" + step, timeoutProblem((d.timeoutTyped || {})[step]))
    if (on("folder")) put("folder", d.folder ? "" : "Choose a folder.")
    return p
}
function names(req, name) {
    if (!req) return false
    const re = new RegExp("\\{\\s*" + name.replace(/\./g, "\\.") + "\\s*\\}")
    return [req.url].concat(arr(req.query).map((q) => q.value), arr(req.headers).map((h) => h.value), [req.body]).some((t) => re.test(String(t || "")))
}
function draftProblem(d, plugins) {
    for (const step of steps(d)) {
        if (step === "done") continue
        const why = problem(Object.assign({}, d, { step: step }), plugins)
        if (why) return { step: step, why: why }
    }
    return null
}
function placeholderRowProblem(d, text) {
    const re = /\{([^{}]+)\}/g
    let m
    while ((m = re.exec(String(text))) !== null) {
        const n = m[1].trim()
        if (n.indexOf("row.") === 0 && n.length > 4) continue
        const why = placeholderProblem(d, "{" + n + "}", "row")
        if (why) return why
    }
    return ""
}
function problem(d, plugins) {
    const p = rowProblems(d, plugins)
    for (const k in p) if (p[k]) return p[k]
    return ""
}

function requestDef(r) {
    const out = { method: r.method && r.method !== "GET" ? r.method : undefined, url: String(r.url || "").trim(),
                  query: undefined, headers: undefined, body: undefined, answer: undefined }
    const query = {}
    let anyQ = false
    for (const q of arr(r.query)) {
        const n = String(q.name || "").trim()
        if (!n) continue
        anyQ = true
        const v = String(q.value === undefined ? "" : q.value)
        query[n] = Object.prototype.hasOwnProperty.call(query, n) ? [].concat(query[n], [v]) : v
    }
    if (anyQ) out.query = query
    const headers = {}
    let anyH = false
    for (const h of arr(r.headers)) {
        const n = String(h.name || "").trim()
        if (!n) continue
        anyH = true
        headers[n] = String(h.value === undefined ? "" : h.value)
    }
    if (anyH) out.headers = headers
    const body = String(r.body || "").trim()
    if (body && r.method !== "GET") { try { out.body = JSON.parse(body) } catch (e) { } }
    if (r.answer && r.answer !== "json") out.answer = r.answer
    return out
}
function clean(o) {
    const out = {}
    for (const k in o) if (o[k] !== undefined) out[k] = o[k]
    return out
}
function one(k, v) { const o = {}; o[k] = v; return o }
function requestDraft(def, method) {
    const r = newRequest(method || "GET", "")
    if (!obj(def)) return r
    r.method = def.method || "GET"
    r.url = String(def.url || "")
    r.answer = def.answer || "json"
    for (const n in (def.query || {})) for (const v of [].concat(def.query[n])) r.query.push({ name: n, value: String(v) })
    for (const n in (def.headers || {})) r.headers.push({ name: n, value: String(def.headers[n]) })
    r.body = def.body === undefined || def.body === null ? "" : JSON.stringify(def.body, null, 2)
    return r
}
function rowField(v) { return String(v || "").trim() }
function manyBody(d) {
    let body
    try { body = JSON.parse(String(d.played.body || "")) } catch (e) { return null }
    let done = false
    const walk = (v) => {
        if (done) return v
        if (Array.isArray(v) && v.length === 1 && obj(v[0])) { done = true; return { each: "plays", as: v[0] } }
        if (Array.isArray(v)) return v.map(walk)
        if (obj(v)) { const o = {}; for (const k in v) o[k] = walk(v[k]); return o }
        return v
    }
    const out = walk(body)
    return done ? out : null
}
function authDef(d) {
    if (d.auth === "key" || d.auth === "token") return { type: d.sendAs, name: String(d.authName).trim(), value: String(d.authValue) }
    if (d.auth === "password") return { type: "basic", user: "{setting.user}", password: "{setting.password}" }
    if (d.auth === "subsonic") return { type: "subsonic", user: "{setting.user}", password: "{setting.password}", apiKey: "{setting.apiKey}" }
    if (d.auth === "browser") {
        const prefix = String(d.browserPrefix || "")
        return { type: "browser", site: browserSite(d), key: String(d.browserKey || ""), kind: d.browserKind === "storage" ? "storage" : "cookie",
                 send: d.browserSend === "header" ? clean({ type: "header", name: String(d.browserHeader || "").trim(), prefix: prefix || undefined })
                                                  : { type: "cookie" } }
    }
    if (d.auth === "login") return { type: "login", request: clean(requestDef(d.login)), token: String(d.loginToken).trim(),
                                     send: { type: d.sendAs, name: String(d.authName).trim(), value: String(d.authValue) } }
    return null
}

function over(original, own) {
    const out = obj(original) ? copy(original) : {}
    for (const k in own) { if (own[k] === undefined) delete out[k]; else out[k] = own[k] }
    return out
}

function listDef(s, os) {
    const block = over(os, { request: over(os.request, requestDef(s.request)) })
    const r = s.rows
    if (r.each && r.id && r.title) {
        const rows = over(os.rows, {})
        for (const f of ROW_FIELDS) {
            const v = rowField(r[f[0]])
            if (f[0] === "duration") {
                const was = obj(os.rows) ? os.rows.duration : undefined
                rows.duration = !v ? undefined : obj(was) && was.path === v && (was.unit || "s") === s.unit ? was
                    : s.unit === "s" && typeof was === "string" && was === v ? v : { path: v, unit: s.unit }
                if (rows.duration === undefined) delete rows.duration
            } else if (v) rows[f[0]] = v
            else delete rows[f[0]]
        }
        block.rows = rows
    } else delete block.rows
    if (s.pages === "none") delete block.pages
    else {
        const p = over(os.pages && os.pages.type === s.pages ? os.pages : null, { type: s.pages, limit: Number(s.limit) || 50 })
        if (s.pages === "page" && p.first === undefined) p.first = 1
        if ((s.pages === "cursor" || s.pages === "link") && String(s.next || "").trim()) p.next = String(s.next).trim()
        if ((s.pages === "offset" || s.pages === "page") && String(s.total || "").trim()) p.total = String(s.total).trim()
        block.pages = p
    }
    return block
}

function definition(d) {
    const o = obj(d.original) ? d.original : {}
    const def = over(o, { format: 1 })
    const set = (k, v) => { if (v === undefined || v === null) delete def[k]; else def[k] = v }
    set("auth", authDef(d) ? over(o.auth && o.auth.type === authDef(d).type ? o.auth : null, authDef(d)) : undefined)
    for (const step in LISTS) {
        const l = LISTS[step]
        if (byRequest(d, l.role) && String(d[l.key].request.url || "").trim()) set(l.key, listDef(listOf(d, l.key), obj(o[l.key]) ? o[l.key] : {}))
        else set(l.key, undefined)
    }
    set("match", def.search && byRequest(d, "matcher") ? (obj(o.match) ? o.match : {}) : undefined)
    if (byRequest(d, "stream") && (String(d.stream.url || "").trim() || d.stream.form === "request")) {
        const s = d.stream, os = obj(o.stream) ? o.stream : {}
        const block = over(os, { url: String(s.url || "").trim() })
        if (s.form === "request") {
            block.request = over(os.request, requestDef(s.request))
            if (s.pick) block.pick = String(s.pick).trim(); else delete block.pick
            const dur = String(s.duration || "").trim()
            if (dur) block.duration = obj(os.duration) && os.duration.path === dur ? os.duration : { path: dur, unit: "s" }
            else delete block.duration
            const codec = String(s.codec || "").trim()
            if (codec) block.quality = over(os.quality, { codec: obj(os.quality) && obj(os.quality.codec) && os.quality.codec.path === codec ? os.quality.codec : codec })
            else if (block.quality) { delete block.quality.codec; if (!Object.keys(block.quality).length) delete block.quality }
        } else { delete block.request; delete block.pick; delete block.duration; delete block.quality; delete block.smallest
                 delete block.ext; delete block.mime }
        if (signsUrls(d) && /^\{(server|base)\}/.test(block.url)) block.signed = true
        else delete block.signed
        if (s.live === "on") { block.live = true; delete block.duration } else delete block.live
        set("stream", block)
    } else set("stream", undefined)
    if (byRequest(d, "scrobbler") && String(d.played.url || "").trim()) {
        set("played", over(o.played, { request: over(o.played && o.played.request, requestDef(d.played)) }))
        const many = d.many === "on" ? manyBody(d) : null
        if (many) {
            const r = clean(requestDef(d.played))
            r.body = many
            set("playedMany", over(o.playedMany, { request: r }))
        } else set("playedMany", undefined)
        set("liked", String(d.liked.url || "").trim() ? over(o.liked, { request: over(o.liked && o.liked.request, requestDef(d.liked)) }) : undefined)
        const playing = d.playing || newRequest("POST", "")
        set("playing", String(playing.url || "").trim() ? over(o.playing, { request: over(o.playing && o.playing.request, requestDef(playing)) }) : undefined)
    } else { set("played", undefined); set("playedMany", undefined); set("liked", undefined); set("playing", undefined) }
    if (String(d.check.request.url || "").trim()) {
        const c = over(o.check, { request: over(o.check && o.check.request, requestDef(d.check.request)) })
        if (d.check.account) c.account = d.check.account; else delete c.account
        if (d.check.server) c.server = d.check.server; else delete c.server
        const rules = arr(c.errors).filter((e) => !(e && e.signedOut === true && e.when && e.when.is === false && Object.keys(e.when).length === 2))
        if (String(d.check.valid || "").trim()) rules.unshift({ when: { path: String(d.check.valid).trim(), is: false }, signedOut: true })
        if (rules.length) c.errors = rules; else delete c.errors
        set("check", c)
    } else set("check", undefined)
    return def
}

function options(d) {
    const def = definition(d)
    const blocks = def && ["search", "related", "stream", "played", "check"].some((k) => def[k] !== undefined)
    const out = { name: String(d.name).trim(),
                  roles: arr(d.roles),
                  ui: "none",
                  network: d.network === "hosts" ? hostList(d.hosts).join(" ") : "",
                  server: d.network === "server" ? "yes" : "no",
                  login: blocks ? "none" : d.auth === "password" || d.auth === "subsonic" ? "password" : d.auth === "token" || d.auth === "key" ? "token" : "none" }
    const address = String(d.address || "").trim()
    if (out.server === "yes" && address) out.address = address
    if (out.server === "yes" && d.mayBeLocal) out.local = "yes"
    if (blocks) out.definition = def
    if (d.id) out.id = d.id
    const timeouts = timeoutsOut(d)
    if (Object.keys(timeouts).length) out.timeouts = timeouts
    return out
}

var CALL_MS = { search: 10000, match: 8000, related: 10000, station: 10000, resolveStream: 30000,
                played: 5000, playedMany: 30000, event: 5000, liked: 5000, check: 15000 }
var MAX_MS = 60000
var STEP_CALLS = { search: ["search", "match"], suggest: ["related", "station"], stream: ["resolveStream"],
                   scrobble: ["played", "playedMany", "event", "liked"], check: ["check"] }
var CALL_ROLE = { match: "matcher", station: "stations" }
function stepDefault(step) { const c = STEP_CALLS[step]; return c ? CALL_MS[c[0]] : 0 }
function timeoutMs(d, step) { const t = (d.timeouts || {})[step]; return t ? t : stepDefault(step) }
function wholeSeconds(ms) { return Math.ceil(ms / 1000) * 1000 }
function measured(d, step, took) {
    const def = stepDefault(step)
    if (!def || !(took > def / 5) || (d.timeoutsSet || {})[step]) return d
    const want = Math.max(def, Math.min(MAX_MS, Math.max(wholeSeconds(3 * took), 2 * def)))
    if (want <= timeoutMs(d, step)) return d
    return Object.assign({}, d, { timeouts: Object.assign({}, d.timeouts, one(step, want)) })
}
function timeoutProblem(text) {
    const t = String(text === undefined ? "" : text).trim()
    if (!t.length) return ""
    const n = /^\d+$/.test(t) ? Number(t) : NaN
    return n >= 1 && n <= MAX_MS / 1000 ? "" : "Enter seconds from 1 to 60."
}
function typedTimeout(d, step, text) {
    const t = String(text === undefined ? "" : text).trim()
    const timeouts = Object.assign({}, d.timeouts), set = Object.assign({}, d.timeoutsSet), typed = Object.assign({}, d.timeoutTyped)
    delete typed[step]
    if (timeoutProblem(t)) typed[step] = t
    else if (!t.length) { delete timeouts[step]; delete set[step] }
    else { timeouts[step] = Number(t) * 1000; set[step] = true }
    return Object.assign({}, d, { timeouts: timeouts, timeoutsSet: set, timeoutTyped: typed })
}
function timeoutText(d, step) {
    const typed = (d.timeoutTyped || {})[step]
    return typed !== undefined ? typed : String(Math.round(timeoutMs(d, step) / 1000))
}
function overLimit(d, step, r) {
    return !!r && !r.late && typeof r.took === "number" && STEP_CALLS[step] !== undefined && r.took > timeoutMs(d, step)
}
function limitError(d, step, r) {
    return overLimit(d, step, r) ? "No answer within " + Math.round(timeoutMs(d, step) / 1000) + " s." : ""
}
function raiseTo(r) { return Math.min(MAX_MS, wholeSeconds(3 * Number(r && r.took || 0))) }
function raised(d, step, ms) {
    return Object.assign({}, d, { timeouts: Object.assign({}, d.timeouts, one(step, ms)),
                                  timeoutsSet: Object.assign({}, d.timeoutsSet, one(step, true)) })
}
function timeoutsOut(d) {
    const out = obj(d.ownTimeouts) ? copy(d.ownTimeouts) : {}
    const live = { search: has(d, "catalogue"), suggest: has(d, "suggestions"), stream: has(d, "stream"),
                   scrobble: has(d, "scrobbler"), check: true }
    for (const step in STEP_CALLS) {
        const calls = STEP_CALLS[step], v = (d.timeouts || {})[step]
        for (const c of calls) delete out[c]
        if (!v || !live[step]) continue
        calls.forEach((c, i) => {
            if (CALL_ROLE[c] && !has(d, CALL_ROLE[c])) return
            const ms = i === 0 ? v : Math.max(v, CALL_MS[c])
            if (ms !== CALL_MS[c]) out[c] = ms
        })
    }
    return out
}
function timeoutsIn(d, manifest) {
    const own = manifest && obj(manifest.source) && obj(manifest.source.timeouts) ? copy(manifest.source.timeouts) : {}
    const timeouts = {}, set = {}
    for (const step in STEP_CALLS) {
        const v = own[STEP_CALLS[step][0]]
        if (typeof v !== "number") continue
        timeouts[step] = v
        if (v < stepDefault(step)) set[step] = true
    }
    return Object.assign({}, d, { ownTimeouts: own, timeouts: timeouts, timeoutsSet: set, timeoutTyped: {} })
}

function trySettings(d) {
    const out = {}
    if (d.network === "server") out.server = testServer(d)
    for (const r of authRows(d)) out[r[0]] = (d.trial || {})[r[0]] === undefined ? "" : String(d.trial[r[0]])
    return out
}
var SPARSE_SONGS = [{ title: "Hey Jude", artists: ["The Beatles"], duration: 431 }, { title: "night drive", artists: [], duration: 214 }]
function tryAsk(d, step, rows) {
    const first = arr(rows)[0]
    if (step === "search") return { step: "search", query: String(d.search.testQuery || "") }
    if (step === "suggest") {
        const id = String(d.related.testId || (first ? first.id : ""))
        return { step: "related", song: { title: first ? first.title : "", artists: first ? first.artists : [], copy: { source: d.id || "draft", id: id } } }
    }
    if (step === "stream") return { step: "stream", id: String(d.stream.testId || (first ? first.id : "")), query: String(d.search.testQuery || "") }
    if (step === "check" || step === "signin") return { step: "check" }
    const song = first ? { title: first.title, artists: first.artists, album: first.album, duration: first.duration }
                       : { title: "Blue Moon", artists: ["Chiemi Eri"], album: "Chiemi Eri Best", duration: 176 }
    return { step: step, song: song, also: SPARSE_SONGS }
}

var MAX_SHOWN = 600
function flatten(tree, open) {
    const out = []
    if (!tree) return out
    const isOpen = (n, depth, index, inList) => {
        if (Object.prototype.hasOwnProperty.call(open || {}, n.p)) return !!open[n.p]
        if (inList) return index === 0 && depth < 5
        return depth < 2 || (index === 0 && depth < 5)
    }
    const walk = (n, depth, index, inList) => {
        if (out.length >= MAX_SHOWN) return
        const kids = arr(n.c)
        const o = kids.length > 0 && isOpen(n, depth, index, inList)
        out.push({ depth: depth, key: n.k, value: n.v === undefined ? (n.t === "list" ? "[" + n.n + "]" : "") : n.v,
                   path: n.p, type: n.t, canOpen: kids.length > 0, open: o, more: 0 })
        if (!o) return
        for (let i = 0; i < kids.length; i++) walk(kids[i], depth + 1, i, n.t === "list")
        if (n.more) out.push({ depth: depth + 1, key: "", value: n.more + " more", path: n.p + "#more", type: "more",
                               canOpen: false, open: false, more: n.more })
    }
    for (let i = 0; i < arr(tree.c).length; i++) walk(tree.c[i], 0, i, tree.t === "list")
    if (tree.more) out.push({ depth: 0, key: "", value: tree.more + " more", path: "#more", type: "more", canOpen: false, open: false, more: tree.more })
    return out
}
function toggled(open, row) {
    const out = Object.assign({}, open)
    out[row.path] = !row.open
    return out
}

function fieldsFor(step, row, kind, d) {
    if (!row || row.type === "more") return []
    const container = row.type === "list" || row.type === "object" || (kind !== "json" && row.canOpen)
    const address = !container && kind !== "html" && URLISH.test(String(row.value || "")) && !!d && byRequest(d, "stream")
    if (LISTS[step]) {
        const entry = /\[\d+\]$|:nth-of-type\(\d+\)$/.test(row.path) || (kind === "xml" && /\]$/.test(row.path))
        if (row.type === "list" || entry || (kind !== "json" && row.type === "element")) {
            const rest = row.type === "element" && row.value ? ROW_FIELDS.slice(1) : []
            return [["each", "Rows"]].concat(rest)
        }
        return container ? [] : ROW_FIELDS.slice(1).concat(address && step === "search" ? [["stream", "Stream address"]] : [])
    }
    if (step === "stream") return container ? [["pick", "Pick"]]
                                            : (address ? [["streamUrl", "Stream address"]] : []).concat([["duration", "Length"], ["codec", "Codec"]])
    if (step === "check") return container ? [] : row.type === "bool" ? CHECK_FIELDS : CHECK_FIELDS.slice(1)
    if (step === "signin") return container ? [] : [["loginToken", "Token"]]
    return []
}

function relative(each, path, kind) {
    const base = String(each || "").replace(/\[\]$/, "")
    if (!base && String(each || "") !== "[]") return path
    if (kind === "xml") {
        if (path === base) return "."
        const m = new RegExp("^" + esc(base) + "(\\[\\d+\\])?/(.*)$").exec(path)
        return m ? m[2] : ""
    }
    if (kind === "html") {
        const m = new RegExp("^" + esc(base) + "(:nth-of-type\\(\\d+\\))?(.*)$").exec(path)
        if (!m) return ""
        const rest = m[2].trim()
        return rest ? (rest.charAt(0) === "@" ? rest : rest) : "."
    }
    const m = new RegExp("^" + esc(base) + "\\[\\d+\\](?:\\.(.*)|(\\[.*))?$").exec(path)
    if (!m) return ""
    return m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : ""
}
function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }
function rowsPath(path, kind) {
    if (kind === "xml") return path.replace(/\[\d+\]$/, "")
    if (kind === "html") return path.replace(/:nth-of-type\(\d+\)$/, "")
    return path.replace(/\[\d+\]$/, "") + "[]"
}

function pick(d, step, field, path, kind) {
    if (LISTS[step]) {
        const k = LISTS[step].key
        if (field === "each") return setAt(d, k + ".rows", { each: rowsPath(path, kind) })
        if (field === "stream") {
            const rel = relative(d[k].rows.each, path, kind) || path
            return setAt(setAt(d, "code", { stream: "request" }), "stream", { form: "address", url: "{row." + rel + "}" })
        }
        if (step === "suggest" && sharesFields(d)) d = ownFields(d, true)
        let rel = relative(d[k].rows.each, path, kind)
        if (!rel) rel = path
        if (field === "artists" && kind === "json") rel = rel.replace(/\[\d+\]/g, "[]")
        return setAt(d, k + ".rows", one(field, rel))
    }
    if (step === "stream") {
        if (field === "pick") return setAt(d, "stream", { pick: path })
        if (field === "streamUrl") {
            let pk = String(d.stream.pick || "")
            if (!pk || (path.indexOf(pk + ".") !== 0 && path.indexOf(pk + "/") !== 0)) {
                const cut = kind === "xml" ? path.lastIndexOf("/") : Math.max(path.lastIndexOf("."), path.lastIndexOf("["))
                pk = cut > 0 ? path.slice(0, cut) : ""
            }
            const rel = pk ? path.slice(pk.length + 1) : path
            return setAt(d, "stream", { form: "request", pick: pk, url: "{pick." + rel + "}" })
        }
        const p = d.stream.pick ? relative(String(d.stream.pick).replace(/\[\d+\]$/, "") + "[]", path, kind) : ""
        const v = p && d.stream.pick && /\[\d+\]$/.test(d.stream.pick) && path.indexOf(String(d.stream.pick)) === 0 ? "pick." + p : path
        return setAt(d, "stream", one(field, v))
    }
    if (step === "check") return setAt(d, "check", one(field, path.replace(/\[\d+\]/g, "[0]")))
    if (step === "signin") return edit(d, { loginToken: path })
    return d
}

function readTree(tree, path) {
    const p = String(path || "").trim()
    if (!p || !tree) return ""
    for (const alt of p.split("|")) {
        const v = readOne(tree, alt.trim())
        if (v !== undefined) return v
    }
    return null
}
function readOne(node, path) {
    const n = readNode(node, path)
    if (!n) return undefined
    return n.t === "list" ? "[" + n.n + "]" : n.v
}
function readNode(node, path) {
    if (/\{/.test(path)) return undefined
    const steps = []
    const re = /([^.\[\]]+)|\[([^\]]*)\]/g
    let m
    while ((m = re.exec(path)) !== null) steps.push(m[1] !== undefined ? { name: m[1] } : { sel: m[2] })
    let cur = [node]
    for (const s of steps) {
        const next = []
        for (const n of cur) {
            if (s.name !== undefined) { const c = arr(n.c).find((x) => x.k === s.name); if (c) next.push(c) }
            else if (s.sel === "") next.push.apply(next, arr(n.c))
            else if (/^\d+$/.test(s.sel)) { const c = arr(n.c).find((x) => x.k === s.sel); if (c) next.push(c) }
            else {
                const eq = s.sel.indexOf("=")
                const k = s.sel.slice(0, eq), v = s.sel.slice(eq + 1)
                for (const c of arr(n.c)) { const f = arr(c.c).find((x) => x.k === k); if (f && f.v === v) next.push(c) }
            }
        }
        cur = next
        if (!cur.length) return undefined
    }
    const leaf = cur.find((n) => n.v !== undefined && n.t !== "list" && n.t !== "object")
    if (leaf) return leaf
    return cur.length && cur[0].t === "list" ? cur[0] : undefined
}
function firstValue(tree, each, path, kind) {
    if (!tree || !path) return ""
    if (/\{row\./.test(path)) {
        let miss = false
        const out = String(path).replace(/\{row\.([^}]+)\}/g, (m, p) => {
            const v = firstValue(tree, each, p, kind)
            if (v === null || v === "") { miss = true; return "" }
            return String(v)
        })
        return miss ? null : out
    }
    if (kind === "xml") return xmlFirst(tree, each, path)
    if (kind === "html") return ""
    return readTree(tree, firstPaths(each, path))
}
function firstPaths(each, path) {
    const all = String(each || "")
    const base = all.replace(/\[\]$/, "")
    if (!base && all !== "[]") return path
    return String(path).split("|").map((a) => base + "[0]." + a.trim()).join(" | ")
}
function readsNull(tree, each, path, kind) {
    if (!tree || !path || (kind && kind !== "json") || /\{/.test(path)) return false
    for (const alt of firstPaths(each, path).split("|")) {
        const n = readNode(tree, alt.trim())
        if (n) return n.t === "null"
    }
    return false
}
function nodeAt(tree, p) {
    let hit = null
    const walk = (n) => { if (hit || !n) return; if (n.p === p) { hit = n; return } for (const c of arr(n.c)) walk(c) }
    walk(tree)
    return hit
}
function xmlEntry(tree, each) {
    const base = String(each || "")
    return base ? nodeAt(tree, base + "[1]") || nodeAt(tree, base) : null
}
function xmlFirst(tree, each, path) {
    const e = xmlEntry(tree, each)
    if (!e) return ""
    let known = false
    for (const raw of String(path).split("|")) {
        const alt = raw.trim()
        if (alt === ".") return e.v === undefined ? "" : e.v
        const n = nodeAt(tree, e.p + "/" + alt)
        if (n) return n.v === undefined ? "" : n.v
        const first = alt.split("/")[0].replace(/\[.*$/, "")
        if (/^[@\w:.-]+$/.test(first) && arr(e.c).some((c) => String(c.p).split("/").pop().replace(/\[.*$/, "") === first)) known = true
        else if (!/^[@\w:.-]+$/.test(first)) known = true
    }
    return known ? "" : null
}

function fromDefinition(manifest, def, plugins) {
    const m = manifest || {}
    const d = start("", "")
    d.editing = true
    d.step = "connect"
    d.name = String(m.name || "")
    d.id = String(m.id || "")
    d.folder = ""
    d.folderPicked = true
    d.original = copy(def)
    const rolesOf = arr(m.source && m.source.roles)
    const asked = []
    for (const r of rolesOf) {
        if (r === "recommender") asked.push("suggestions")
        else if (ROLES.some((x) => x[0] === r)) asked.push(r)
    }
    d.roles = ROLES.map((r) => r[0]).filter((r) => asked.indexOf(r) >= 0)
    const server = m.permissions && typeof m.permissions.server === "string"
    d.network = server ? "server" : arr(m.permissions && m.permissions.network).length ? "hosts" : "none"
    d.hosts = arr(m.permissions && m.permissions.network).join(" ")
    const row = arr(m.settings).find((r) => r && r.key === "server")
    d.address = row && row.default ? String(row.default) : ""
    d.mayBeLocal = !!m.sources && m.sources.mayBeLocal === true
    const a = def && def.auth
    d.authPicked = true
    d.auth = !a || a.type === "none" ? "none" : a.type === "basic" ? "password" : a.type === "subsonic" ? "subsonic"
           : a.type === "browser" ? "browser"
           : a.type === "login" ? "login" : /setting\.apiKey/.test(String(a.value)) ? "key" : "token"
    if (a && (a.type === "query" || a.type === "header")) { d.sendAs = a.type; d.authName = a.name; d.authValue = a.value }
    if (a && a.type === "browser") {
        d.browserSite = String(a.site || ""); d.browserKey = String(a.key || ""); d.browserKind = a.kind === "storage" ? "storage" : "cookie"
        const send = a.send || {}
        d.browserSend = send.type === "header" ? "header" : "cookie"
        if (send.type === "header") { d.browserHeader = String(send.name || ""); d.browserPrefix = String(send.prefix || "") }
    }
    if (a && a.type === "login") {
        d.login = requestDraft(a.request, "POST"); d.loginToken = String(a.token || "")
        d.sendAs = a.send.type; d.authName = a.send.name; d.authValue = a.send.value
    }
    const code = Object.assign({}, d.code)
    for (const r of d.roles) code[r] = "code"
    for (const step in LISTS) {
        const l = LISTS[step], b = def && def[l.key]
        if (!b) continue
        code[l.role] = "request"
        const t = d[l.key]
        t.request = requestDraft(b.request)
        const rows = b.rows || {}
        for (const f of ROW_FIELDS) {
            const v = rows[f[0]]
            t.rows[f[0]] = obj(v) ? String(v.path) : v === undefined || v === null ? "" : String(v)
        }
        if (obj(rows.duration)) t.unit = rows.duration.unit || "s"
        t.pages = b.pages ? b.pages.type : "none"
        t.limit = b.pages && b.pages.limit ? b.pages.limit : 50
        t.next = b.pages && b.pages.next ? String(b.pages.next) : ""
        t.total = b.pages && b.pages.total ? String(b.pages.total) : ""
        t.pagesPicked = !!b.pages
    }
    if (def && def.search && def.related) {
        const same = ROW_FIELDS.every((f) => f[0] === "each" || d.search.rows[f[0]] === d.related.rows[f[0]])
        d.related.ownFields = !same || (!!d.search.rows.duration && d.search.unit !== d.related.unit)
    } else d.related.ownFields = !!(def && def.related)
    if (def && def.search && def.match) code.matcher = "request"
    if (def && def.stream) {
        code.stream = "request"
        const s = def.stream
        d.stream.form = s.request ? "request" : "address"
        d.stream.url = String(s.url || "")
        if (s.request) d.stream.request = requestDraft(s.request)
        d.stream.pick = String(s.pick || "")
        d.stream.duration = obj(s.duration) ? String(s.duration.path) : String(s.duration || "")
        const codec = s.quality && s.quality.codec
        d.stream.codec = obj(codec) ? String(codec.path) : String(codec || "")
        d.stream.live = s.live === true ? "on" : "off"
        d.stream.livePicked = s.live !== undefined
    }
    if (def && def.played) {
        code.scrobbler = "request"
        d.played = requestDraft(def.played.request, "POST")
        if (def.liked) d.liked = requestDraft(def.liked.request, "POST")
        d.playing = def.playing ? requestDraft(def.playing.request, "POST") : newRequest("POST", "")
        d.many = def.playedMany ? "on" : "off"
    }
    if (def && def.check) {
        d.check.request = requestDraft(def.check.request)
        d.check.account = obj(def.check.account) ? String(def.check.account.path) : String(def.check.account || "")
        d.check.server = obj(def.check.server) ? String(def.check.server.path) : String(def.check.server || "")
        const valid = arr(def.check.errors).find((e) => e && e.signedOut === true && e.when && e.when.is === false && typeof e.when.path === "string")
        d.check.valid = valid ? valid.when.path : ""
    }
    d.code = code
    return timeoutsIn(d, m)
}

function instanceSettings(d) {
    const t = trySettings(d), out = {}
    for (const k in t) if (String(t[k]).trim()) out[k] = t[k]
    return out
}
function adoptGrants(d) {
    const scrobbles = has(d, "scrobbler"), provides = arr(d.roles).some((r) => r !== "scrobbler")
    return scrobbles ? (provides ? { scrobbling: true, source: true } : { scrobbling: true }) : null
}

function streamStatus(r) {
    const p = r && r.probe
    if (!p || p.status === undefined) return ""
    const out = [String(p.status)]
    if (p.type) out.push(String(p.type).split(";")[0].trim())
    if (p.bytes > 0) out.push(p.bytes >= 1048576 ? (p.bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(p.bytes / 1024)) + " KB")
    const s = r.stream && Number(r.stream.duration)
    if (s > 0) out.push(clock(s))
    return out.join(" · ")
}

function clock(s) {
    const n = Number(s)
    if (!(n > 0)) return ""
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = Math.floor(n % 60)
    const ss = (sec < 10 ? "0" : "") + sec
    return h > 0 ? h + ":" + (m < 10 ? "0" : "") + m + ":" + ss : m + ":" + ss
}

function encPart(v) {
    return encodeURIComponent(String(v)).replace(/%20/g, " ").replace(/%7B/gi, "{").replace(/%7D/gi, "}").replace(/%2C/gi, ",")
        .replace(/%3A/gi, ":").replace(/%2F/gi, "/").replace(/%40/gi, "@").replace(/%7C/gi, "|").replace(/%5B/gi, "[").replace(/%5D/gi, "]")
}
function decPart(v) {
    const s = String(v).replace(/\+/g, " ")
    try { return decodeURIComponent(s) } catch (e) { return s }
}
function addressText(req) {
    if (!req) return ""
    if (typeof req.address === "string") return req.address
    const q = arr(req.query).filter((p) => String(p.name || "").length)
                            .map((p) => encPart(p.name) + (String(p.value) !== "" ? "=" + encPart(p.value) : "")).join("&")
    return String(req.url || "") + (q ? "?" + q : "")
}
function splitAddress(text) {
    const s = String(text || "").trim().replace(/#.*$/, "")
    const i = s.indexOf("?")
    const url = i < 0 ? s : s.slice(0, i)
    const query = i < 0 ? [] : s.slice(i + 1).split("&").filter((p) => p.length).map((p) => {
        const eq = p.indexOf("=")
        return eq < 0 ? { name: decPart(p), value: "" } : { name: decPart(p.slice(0, eq)), value: decPart(p.slice(eq + 1)) }
    })
    return { url: url, query: query }
}
function typedAddress(d, at, text) {
    const parts = splitAddress(text)
    return setAt(d, at, { address: String(text), url: parts.url, query: parts.query })
}

var SALTED_NAMES = ["u", "t", "s", "p", "v", "c", "f", "apiKey"]
function signInNames(d) {
    if (d.auth === "subsonic") return SALTED_NAMES
    if ((d.auth === "key" || d.auth === "token" || d.auth === "login") && d.sendAs === "query" && d.authName) return [String(d.authName)]
    return []
}
function saltSigned(query) {
    const has = (n) => query.some((p) => p.name === n)
    return (has("u") && (has("p") || (has("t") && has("s")))) || (has("apiKey") && has("v") && has("c"))
}
function plainPassword(p) {
    const s = String(p || "")
    if (!/^enc:/.test(s)) return s
    let out = ""
    for (let i = 4; i + 1 < s.length; i += 2) out += String.fromCharCode(parseInt(s.substr(i, 2), 16))
    try { return decodeURIComponent(escape(out)) } catch (e) { return out }
}
function serverBases(d) {
    const out = []
    for (const v of [(d.trial || {}).server, d.address]) {
        const s = String(v || "").trim().replace(/\/+$/, "")
        if (s && out.indexOf(s.toLowerCase()) < 0) out.push(s.toLowerCase())
    }
    return out
}
function withServer(d, url) {
    if (d.network !== "server") return url
    for (const b of serverBases(d)) {
        const lower = url.toLowerCase()
        if (lower === b || lower.indexOf(b + "/") === 0) return "{server}" + url.slice(b.length)
    }
    return url
}
var SEARCH_SEGMENTS = ["search", "byname", "bytag", "find", "query", "q", "lookup"]
var QUERY_NAMES = ["query", "q", "search", "searchterm", "searchquery", "term", "keyword", "keywords", "text", "s"]
function pastedAddress(d, at, text, ids) {
    let out = d
    let parts = splitAddress(text)
    if (saltSigned(parts.query)) {
        const get = (n) => { const p = parts.query.find((x) => x.name === n); return p ? p.value : "" }
        const trial = Object.assign({}, out.trial)
        if (get("u") && !trial.user) trial.user = get("u")
        if (get("p") && !trial.password) trial.password = plainPassword(get("p"))
        if (get("apiKey") && !trial.apiKey) trial.apiKey = get("apiKey")
        if (out.auth !== "subsonic") out = edit(out, { auth: "subsonic" })
        out = Object.assign({}, out, { trial: trial })
    }
    const drop = signInNames(out)
    let query = parts.query.filter((p) => drop.indexOf(p.name) < 0)
    let url = withServer(out, parts.url)
    const idName = at === "related.request" ? "{copy.id}" : at === "stream.request" || at === "stream.url" ? "{id}" : ""
    const testIds = at === "related.request" ? [(d.related || {}).testId] : [(d.stream || {}).testId]
    const known = testIds.concat(arr(ids)).map((x) => String(x || "")).filter((x) => x.length >= 3)
    if (idName && known.length) {
        const swap = (t) => {
            const v = String(t)
            const hit = known.filter((x) => v.indexOf(x) >= 0).sort((a, b) => b.length - a.length)[0]
            return hit ? v.split(hit).join(idName) : v
        }
        const head = /^https?:\/\//i.test(url) ? 3 : 1
        url = url.split("/").map((seg, i) => { if (i < head) return seg; const v = decPart(seg), w = swap(v); return w === v ? seg : encPart(w) }).join("/")
        query = query.map((p) => ({ name: p.name, value: swap(p.value) }))
    }
    if (at === "search.request" && !query.some((p) => /\{query\}/.test(p.value)) && !/\{query\}/.test(url)) {
        const words = String(out.search.testQuery || "").trim().toLowerCase()
        let i = -1
        for (const n of QUERY_NAMES) {
            i = query.findIndex((p) => p.name.toLowerCase() === n && p.value && !/\{/.test(p.value))
            if (i >= 0) break
        }
        if (i >= 0) out = setAt(out, "search", { testQuery: query[i].value })
        else if (words) i = query.findIndex((p) => p.value.trim().toLowerCase() === words)
        if (i >= 0) query = query.map((p, k) => k === i ? { name: p.name, value: "{query}" } : p)
        else {
            const segs = url.split("/")
            const head = /^https?:\/\//i.test(url) ? 3 : 1
            let j = words ? segs.findIndex((seg, k) => k >= head && decPart(seg).trim().toLowerCase() === words) : -1
            if (j < 0) j = segs.findIndex((seg, k) => k >= head && k + 1 < segs.length && SEARCH_SEGMENTS.indexOf(seg.toLowerCase()) >= 0
                                                             && segs[k + 1] !== "" && !/\{/.test(segs[k + 1])) + 1
            if (j > 0) {
                if (!words) out = setAt(out, "search", { testQuery: decPart(segs[j]) })
                segs[j] = "{query}"
                url = segs.join("/")
            }
        }
    }
    if (at === "stream.url") {
        const q = query.map((p) => encPart(p.name) + (p.value !== "" ? "=" + encPart(p.value) : "")).join("&")
        return setAt(out, "stream", { url: url + (q ? "?" + q : "") })
    }
    const req = { url: url, query: query }
    req.address = addressText(req)
    return setAt(out, at, req)
}

function headersText(req) {
    if (!req) return ""
    if (typeof req.headersText === "string") return req.headersText
    return arr(req.headers).filter((h) => String(h.name || "").length).map((h) => h.name + ": " + h.value).join("\n")
}
function typedHeaders(d, at, text) {
    const headers = String(text).split(/\r?\n/).filter((l) => l.trim().length).map((l) => {
        const i = l.indexOf(":")
        return i < 0 ? { name: l.trim(), value: "" } : { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() }
    })
    return setAt(d, at, { headersText: String(text), headers: headers })
}

function trialProblem(d, step) {
    const t = d.trial || {}
    const set = (k) => String(t[k] === undefined ? "" : t[k]).trim().length > 0
    if (d.network === "server" && !testServer(d)) return "No test server set."
    if (step === "signin") return ""
    if (d.auth === "subsonic") {
        if (set("apiKey")) return ""
        if (!set("user")) return "No test user set."
        return set("password") ? "" : "No test password set."
    }
    if (d.auth === "password" || d.auth === "login") return set("user") ? "" : "No test user set."
    if (d.auth === "key") return set("apiKey") ? "" : "No test API key set."
    if (d.auth === "token") return set("token") ? "" : "No test token set."
    if (d.auth === "browser") return d.browserKey ? "" : "No browser value picked."
    return ""
}

const ID_NAMES = ["id", "trackid", "songid", "videoid", "ratingkey", "identifier", "stationuuid", "uuid", "guid"]
const TITLE_NAMES = ["title", "name", "trackname", "songname", "track_name", "song"]
const ARTIST_NAMES = ["artists", "artist", "artistname", "artist_name", "displayartist", "grandparenttitle", "performer", "creator", "author"]
const OWNER_NAMES = ["user", "uploader", "owner", "channel"]
const ALBUM_NAMES = ["album", "albumname", "albumtitle", "album_name", "parenttitle", "collection"]
const LENGTH_NAMES = ["duration", "length", "runtimeticks", "durationms", "duration_ms", "lengthms", "length_ms", "seconds", "time"]
const PICTURE_NAMES = ["thumbnail", "thumb", "image", "imageurl", "picture", "cover", "coverurl", "artwork", "artworkurl", "artwork_url",
                       "artworkurl100", "albumart", "art", "favicon", "thumbnail_url"]
const PICTURE_SIZES = ["480x480", "large", "medium", "url", "1000x1000", "150x150", "small"]
const LINK_NAMES = ["foreign_landing_url", "permalink_url", "permalink", "pageurl", "weburl", "homepage", "link", "href", "url"]
const AUDIO_URL = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav|webm|m3u8?|pls)(\?|$)/i

function isLeaf(k) { return !!k && k.v !== undefined && k.t !== "list" && k.t !== "object" && k.t !== "element" }
function filled(k) { return isLeaf(k) && k.t !== "null" && String(k.v).trim() !== "" }
function kidNamed(node, names, ok) {
    const kids = arr(node && node.c)
    for (const n of names) {
        const k = kids.find((c) => String(c.k).toLowerCase() === n && (!ok || ok(c)))
        if (k) return k
    }
    return null
}
function rowScore(entry) {
    return [ID_NAMES, TITLE_NAMES, ARTIST_NAMES, ALBUM_NAMES, LENGTH_NAMES].filter((l) => kidNamed(entry, l)).length
}
function objectLists(tree) {
    const out = []
    const walk = (n) => {
        if (!n) return
        const first = arr(n.c)[0]
        if (n.t === "list" && first && first.t === "object") out.push({ path: rowsPath(n.p, "json"), node: n, entry: first })
        for (const c of arr(n.c)) walk(c)
    }
    walk(tree)
    return out
}
function stepName(p) { return String(p).split("/").pop().replace(/\[.*$/, "") }
function xmlLists(tree) {
    const out = []
    const walk = (n) => {
        if (!n) return
        const kids = arr(n.c).filter((c) => c.t === "element")
        const groups = {}
        for (const c of kids) if (/\[\d+\]$/.test(c.p)) (groups[stepName(c.p)] = groups[stepName(c.p)] || []).push(c)
        for (const g in groups) if (groups[g].length > 1) {
            const first = groups[g][0], each = rowsPath(first.p, "xml")
            const fields = []
            for (const c of [].concat.apply([], groups[g].map((x) => arr(x.c)))) {
                const rel = relative(each, c.p, "xml")
                if (!rel) continue
                let name = stepName(c.p), at = rel, v = c.v, t = c.t
                if (name.charAt(0) === "@") name = name.slice(1)
                const keyed = /\[@[\w:.-]+='([^']*)'\]$/.exec(String(c.p))
                if (keyed) name = keyed[1]
                else if (/\[\d+\]$/.test(c.p)) continue
                const inner = arr(c.c).filter((x) => x.t === "element")
                if (v === undefined && inner.length) { at = rel + "/" + stepName(inner[0].p).replace(/\[.*$/, ""); v = inner[0].v; t = "list" }
                if (!fields.some((f) => f.p === at)) fields.push({ k: name, v: v === undefined ? "" : v, t: t === "list" ? "list" : "string", p: at })
            }
            out.push({ path: each, node: { n: groups[g].length + (groups[g][groups[g].length - 1].more || 0), c: groups[g] }, entry: { c: fields } })
        }
        for (const c of kids) walk(c)
    }
    walk(tree)
    return out
}
function bestList(lists) {
    let best = null
    for (const l of lists) {
        const s = rowScore(l.entry) * 1e6 + (l.node.n || 0)
        if (!best || s > best.s) best = { s: s, l: l }
    }
    return best ? best.l : null
}
function pictureOf(e) {
    for (const n of PICTURE_NAMES) {
        const k = kidNamed(e, [n])
        if (!k) continue
        if (filled(k) && URLISH.test(k.v)) return k.k
        if (k.t === "object") {
            const sized = kidNamed(k, PICTURE_SIZES, (c) => filled(c) && URLISH.test(c.v)) || arr(k.c).find((c) => filled(c) && URLISH.test(c.v))
            if (sized) return k.k + "." + sized.k
        }
    }
    return ""
}
function unitOf(name, values) {
    const n = String(name).toLowerCase()
    if (/ticks/.test(n)) return "ticks"
    if (/ms$|millis/.test(n)) return "ms"
    return values.some((v) => Number(v) >= 20000) ? "ms" : "s"
}
function autoMap(d, step, tree, kind) {
    const list = LISTS[step]
    if (!list || !tree) return null
    const xml = kind === "xml"
    const own = d[list.key].rows
    const lists = xml ? xmlLists(tree) : objectLists(tree)
    const l = own.each ? lists.find((x) => x.path === own.each) || null : bestList(lists)
    if (!l || !rowScore(l.entry)) return null
    const e = l.entry
    const rows = {}
    let unit = null
    if (!own.each) rows.each = l.path
    const at = (k) => xml ? k.p : k.k
    const id = kidNamed(e, ID_NAMES, filled), title = kidNamed(e, TITLE_NAMES, filled), album = kidNamed(e, ALBUM_NAMES, filled)
    if (!own.id && id) rows.id = at(id)
    if (!own.title && title) rows.title = at(title)
    if (!own.album && album) rows.album = at(album)
    if (!own.artists) {
        const alts = []
        for (const n of ARTIST_NAMES) {
            const k = kidNamed(e, [n])
            if (!k || k.t === "null") continue
            if (alts.length && !isLeaf(k)) continue
            if (xml) { if (String(k.v).trim()) alts.push(k.p) }
            else if (k.t === "list" && arr(k.c)[0]) {
                const f = arr(k.c)[0]
                if (f.t === "object") { const nm = kidNamed(f, ["name", "title"], filled); if (nm) alts.push(k.k + "[]." + nm.k) }
                else if (filled(f)) alts.push(k.k + "[]")
            } else if (filled(k)) alts.push(k.k)
            if (alts.length >= 2) break
        }
        if (!alts.length && !xml) {
            const o = kidNamed(e, OWNER_NAMES, (c) => c.t === "object")
            const nm = o ? kidNamed(o, ["name", "username", "title", "display_name"], filled) : null
            if (nm) alts.push(o.k + "." + nm.k)
        }
        if (alts.length) rows.artists = alts.join(" | ")
    }
    if (!own.duration) {
        const k = kidNamed(e, LENGTH_NAMES, (c) => filled(c) && Number(c.v) > 0)
        if (k) {
            rows.duration = at(k)
            const values = xml ? [k.v] : arr(l.node.c).map((x) => { const f = kidNamed(x, [String(k.k).toLowerCase()]); return f ? f.v : 0 })
            unit = unitOf(k.k, values)
        }
    }
    if (!own.thumbnail && !xml) { const p = pictureOf(e); if (p) rows.thumbnail = p }
    if (!own.pageUrl) {
        const k = kidNamed(e, LINK_NAMES, (c) => filled(c) && URLISH.test(c.v) && !AUDIO_URL.test(c.v))
        if (k) rows.pageUrl = at(k)
    }
    return Object.keys(rows).length || unit ? { rows: rows, unit: unit } : null
}
function mapped(d, step, tree, kind) {
    let m = autoMap(step === "suggest" && sharesFields(d) ? Object.assign({}, d, { related: listOf(d, "related") }) : d, step, tree, kind)
    if (m && step === "suggest" && sharesFields(d)) m = m.rows.each ? { rows: { each: m.rows.each }, unit: null } : null
    if (!m) return d
    let out = setAt(d, LISTS[step].key + ".rows", m.rows)
    if (m.unit) out = setAt(out, LISTS[step].key, { unit: m.unit })
    return out
}
function fieldChoices(tree, each, field, current) {
    const out = [{ label: "None", value: "" }]
    const add = (v) => { if (v && !out.some((o) => o.value === v)) out.push({ label: v, value: v }) }
    if (field === "each") for (const l of objectLists(tree)) add(l.path)
    else {
        const l = objectLists(tree).find((x) => x.path === each)
        for (const k of arr(l && l.entry.c)) {
            if (k.t === "list" && arr(k.c)[0]) {
                const f = arr(k.c)[0]
                if (f.t === "object") for (const g of arr(f.c)) { if (g.v !== undefined && g.t !== "object" && g.t !== "list") add(k.k + "[]." + g.k) }
                else add(k.k + "[]")
            } else if (k.t === "object") { for (const g of arr(k.c)) if (g.v !== undefined && g.t !== "object" && g.t !== "list") add(k.k + "." + g.k) }
            else add(k.k)
        }
    }
    add(String(current || ""))
    return out
}

function treePaths(tree) {
    const out = [{ label: "None", value: "" }]
    const walk = (n, path) => {
        if (out.length > 300 || !n) return
        if (n.t === "list") { const f = arr(n.c)[0]; if (f) walk(f, path + "[0]"); return }
        if (n.t === "object") { for (const c of arr(n.c)) walk(c, path ? path + "." + c.k : String(c.k)); return }
        if (path && n.v !== undefined) out.push({ label: path, value: path })
    }
    walk(tree, "")
    return out
}

function requestOf(d, step) {
    if (step === "search") return "search.request"
    if (step === "suggest") return "related.request"
    if (step === "stream") return d.stream.form === "request" ? "stream.request" : ""
    if (step === "check") return "check.request"
    if (step === "scrobble") return "played"
    if (step === "signin") return "login"
    return ""
}
var ROLE_OF = { search: "catalogue", suggest: "suggestions", stream: "stream", scrobble: "scrobbler" }
function tryReady(d, step) {
    if (step === "signin" || (ROLE_OF[step] && !byRequest(d, ROLE_OF[step]))) return false
    const at = requestOf(d, step)
    if (step === "stream" && !at) return !!String(d.stream.url || "").trim() && !urlProblem(d, d.stream.url, "stream.url") && !trialProblem(d, step)
    const r = at ? requestAt(d, at) : null
    if (!r || !String(r.url || "").trim() || urlProblem(d, r.url, at)) return false
    if (step === "search" && !String(d.search.testQuery || "").trim()) return false
    const p = rowProblems(Object.assign({}, d, { step: step }), [])
    for (const k in p) if (p[k] && (k.indexOf("query:" + at + ":") === 0 || k.indexOf("header:" + at + ":") === 0 || k === "body:" + at)) return false
    return !trialProblem(d, step)
}
function kindLabel(kind) { return kind === "json" ? "JSON" : String(kind || "").toUpperCase() }

function askProblem(d, step, rows) {
    const none = !arr(rows).length
    if (step === "stream" && !String(d.stream.testId || "").trim() && none) return "Search found no songs; enter a Test ID."
    if (step === "suggest" && !String(d.related.testId || "").trim() && none) return "Search found no songs; enter a Test ID."
    return ""
}

function sharesFields(d) { return byRequest(d, "catalogue") && !d.related.ownFields }
function listOf(d, key) {
    if (key !== "related" || !sharesFields(d)) return d[key]
    return Object.assign({}, d.related, { rows: Object.assign({}, d.search.rows, { each: d.related.rows.each }), unit: d.search.unit })
}
function ownFields(d, on) {
    if (!on) return setAt(d, "related", { ownFields: false })
    const shared = listOf(d, "related")
    return setAt(d, "related", { ownFields: true, rows: Object.assign({}, shared.rows), unit: shared.unit })
}

var VALID_NAMES = ["valid", "authenticated", "ok", "success", "loggedin", "logged_in"]
var ACCOUNT_NAMES = ["user_name", "username", "user", "login", "account", "email"]
var ACCOUNT_OBJECTS = ["user", "me", "account", "whoami", "profile"]
var ACCOUNT_NAMED = ACCOUNT_NAMES.concat(["name", "display_name", "displayname"])
function checkMapped(d, tree) {
    if (!tree || tree.t !== "object" || checkIsSearch(d)) return d
    const patch = {}
    if (!String(d.check.valid || "").trim()) {
        const v = fieldNamed(tree, VALID_NAMES)
        if (v && v.t === "bool") patch.valid = v.p
    }
    if (!String(d.check.account || "").trim()) {
        const a = accountField(tree, checkNamesOwner(d))
        if (a) patch.account = a.p
    }
    return Object.keys(patch).length ? setAt(d, "check", patch) : d
}
function accountField(tree, owner) {
    const hit = (n, names) => n && n.t === "string" && String(n.v).trim() && names.indexOf(String(n.k).toLowerCase()) >= 0
    const kids = arr(tree.c)
    for (const n of kids) if (hit(n, owner ? ACCOUNT_NAMED : ACCOUNT_NAMES)) return n
    for (const o of kids) if (o.t === "object" && ACCOUNT_OBJECTS.indexOf(String(o.k).toLowerCase()) >= 0)
        for (const n of arr(o.c)) if (hit(n, ACCOUNT_NAMED)) return n
    return null
}
function checkNamesOwner(d) {
    const segs = String(d.check.request.url || "").replace(/[?#].*$/, "").split("/").filter((s) => s.length)
    return segs.length > 1 && ACCOUNT_OBJECTS.indexOf(decPart(segs[segs.length - 1]).toLowerCase()) >= 0
}
function checkIsSearch(d) {
    const c = d.check.request, s = d.search && d.search.request
    if (!s || !String(s.url || "").trim()) return false
    const words = String(d.search.testQuery || "")
    const fill = (v) => decPart(String(v).split("{query}").join(words))
    const pairs = (r) => arr(r.query).map((p) => p.name + "=" + fill(p.value)).sort().join("&")
    return fill(s.url) === fill(c.url) && pairs(s) === pairs(c)
}
function checkFix(r) {
    if (!r || !r.error) return ""
    if ((r.setting && r.setting !== "server") || /sign-in|refused|unauthori[sz]ed|forbidden|password|user|token|api key|wrong/i.test(r.error)) return "signin"
    return "address"
}

function summary(d) {
    const label = (list, v) => (list.find((o) => o.value === v) || { label: String(v || "") }).label
    const out = [["Name", String(d.name || "").trim()]]
    out.push(["Roles", ROLES.filter((r) => has(d, r[0])).map((r) => r[1]).join(", ")])
    out.push(["Network", d.network === "server" ? (String(d.address || "").trim() || "Server") : d.network === "hosts" ? (hostList(d.hosts).join(", ") || "Hosts") : "None"])
    out.push(["Sign-in", label(AUTHS, d.auth)])
    if (d.id) out.push(["ID", d.id])
    return out
}

function probeAddress(d) {
    const a = String(d && d.network === "server" ? d.address || "" : "").trim()
    return a && !addressProblem(a) ? a : ""
}
function probeOptions(d) {
    const o = options(d)
    delete o.timeouts
    if (!o.id) o.id = "draft"
    if (!o.name) o.name = "Draft"
    return o
}
function probed(d, r) {
    if (!r || !r.signIn || d.authPicked) return d
    return edit(d, { auth: r.signIn, authPicked: false, probedAuth: r.signIn })
}
function signInAsked(r) {
    const a = r && r.signIn ? AUTHS.find((x) => x.value === r.signIn) : null
    return a ? a.label : ""
}
function foundOnServer(r, step) {
    const ops = r ? (step === "search" ? r.search : step === "stream" ? r.stream : null) : null
    return arr(ops).map((o) => ({ label: o.label, value: o.url }))
}
function foundChoices(found) { return [{ label: "Other", value: "" }].concat(arr(found)) }
function foundValue(found, address) {
    const a = String(address || "")
    return arr(found).some((o) => o.value === a) ? a : ""
}
const AUDIO_NAMES = ["url_resolved", "stream", "stream_url", "streamurl", "streamuri", "file", "file_url", "audio", "audio_url",
                     "listen_url", "mp3", "media", "media_url", "download", "download_url", "src", "source"]
function answerAddresses(d, tree, heard) {
    const lists = objectLists(tree)
    const each = String(((d.search || {}).rows || {}).each || "")
    const l = lists.find((x) => x.path === each) || lists[0]
    if (!l) return []
    const found = []
    const add = (path, v, name) => {
        if (!URLISH.test(String(v)) || found.some((f) => f.path === path)) return
        const score = !!heard && String(v) === heard ? 3 : AUDIO_NAMES.indexOf(String(name).toLowerCase()) >= 0 ? 2 : AUDIO_URL.test(String(v)) ? 1 : 0
        found.push({ path: path, v: String(v), score: score })
    }
    for (const k of arr(l.entry.c)) {
        if (k.t === "object") { for (const g of arr(k.c)) if (filled(g)) add(k.k + "." + g.k, g.v, g.k) }
        else if (filled(k)) add(String(k.k), k.v, k.k)
    }
    return found.map((f, i) => ({ f: f, i: i })).sort((a, b) => b.f.score - a.f.score || a.i - b.i).map((x) => x.f)
                .map((f) => ({ label: f.path + "  " + f.v, value: "{row." + f.path + "}" }))
}
function heardAddress(r) { return r && r.stream && r.probe && !r.probe.error ? String(r.stream.url || "") : "" }

function apiAt(d, step) { return step === "search" ? "search.request" : d.stream.form === "request" ? "stream.request" : "stream.url" }
function apiPicked(d, step, url) {
    const at = apiAt(d, step)
    return at === "stream.url" ? setAt(d, "stream", { url: url }) : typedAddress(d, at, url)
}

const NEXT_NAMES = ["next", "nextpagetoken", "next_page_token", "nextcursor", "next_cursor", "cursor", "nextpage", "next_page", "nextlink", "next_href"]
const OFFSET_NAMES = ["offset", "startindex", "start", "skip"]
const PAGE_NAMES_ANSWER = ["page", "currentpage", "page_number", "pagenumber"]
const TOTAL_NAMES = ["total", "totalcount", "total_count", "totalrecordcount", "totalresults", "total_results", "result_count", "numfound"]
const LIMIT_PARAMS = ["limit", "count", "size", "per_page", "pagesize", "page_size", "songcount", "max", "maxresults", "rows"]

function fieldNamed(tree, names) {
    const leaf = (n) => n && n.v !== undefined && n.t !== "list" && n.t !== "object"
    for (const n of arr(tree && tree.c)) if (names.indexOf(String(n.k).toLowerCase()) >= 0 && leaf(n)) return n
    for (const o of arr(tree && tree.c)) if (o.t === "object")
        for (const n of arr(o.c)) if (names.indexOf(String(n.k).toLowerCase()) >= 0 && leaf(n)) return n
    return null
}
function pagingOf(tree) {
    if (!tree) return null
    const next = fieldNamed(tree, NEXT_NAMES)
    if (next && String(next.v).length && next.v !== "null")
        return { type: /^(https?:\/\/|\/)/i.test(String(next.v)) ? "link" : "cursor", next: next.p, total: "", param: "" }
    const total = fieldNamed(tree, TOTAL_NAMES)
    const off = fieldNamed(tree, OFFSET_NAMES)
    if (off && /^\d+$/.test(String(off.v))) return { type: "offset", next: "", total: total ? total.p : "", param: String(off.k) }
    const page = fieldNamed(tree, PAGE_NAMES_ANSWER)
    if (page && /^\d+$/.test(String(page.v))) return { type: "page", next: "", total: total ? total.p : "", param: String(page.k), first: Number(page.v) <= 1 ? Number(page.v) : 1 }
    return null
}
function withPaging(d, step, tree) {
    const list = LISTS[step]
    if (!list || step !== "search" && step !== "suggest") return d
    const l = d[list.key]
    if (l.pagesPicked || l.pages !== "none") return d
    let p = pagingOf(tree)
    if (!p) return d
    const asked = arr(requestAt(d, list.key + ".request").query).find((q) => ["page", "p"].indexOf(String(q.name).toLowerCase()) >= 0 && /^\d+$/.test(String(q.value)))
    if (p.type === "offset" && asked) p = { type: "page", next: "", total: p.total, param: String(asked.name) }
    let out = setAt(d, list.key, { pages: p.type, next: p.next, total: p.total })
    const at = list.key + ".request"
    const r = requestAt(out, at)
    let query = arr(r.query).map((q) => ({ name: q.name, value: q.value }))
    const own = (names) => query.findIndex((q) => names.indexOf(String(q.name).toLowerCase()) >= 0)
    const put = (names, fallback, value) => {
        const i = own(names)
        if (i >= 0) query[i] = { name: query[i].name, value: value }
        else if (fallback) query.push({ name: fallback, value: value })
    }
    if (p.type === "offset") put(OFFSET_NAMES, p.param || "offset", "{offset}")
    if (p.type === "page") put(["page", "p", "pagenumber", "page_number"], p.param || "page", "{page}")
    if (p.type === "cursor") put(["cursor", "pagetoken", "page_token", "after", "next"], "cursor", "{cursor}")
    if (p.type === "offset" || p.type === "page") put(LIMIT_PARAMS, "", "{limit}")
    const req = { query: query }
    req.address = addressText({ url: r.url, query: query })
    return setAt(out, at, req)
}

function liveFromTry(d, r) {
    if (!d || !r || !r.probe || r.probe.live !== true || d.stream.livePicked || d.stream.live === "on") return null
    return { live: "on" }
}
