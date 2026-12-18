.pragma library

function arr(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}

function get(draft, k, stored) { return draft && k in draft ? draft[k] : stored }
function set(draft, k, v) { return Object.assign({}, draft || {}, { [k]: v }) }
function held(v) { return typeof v === "string" && v.length > 0 }
function typed(draft, k, v, keeps) {
    if (!(keeps && v === "")) return set(draft, k, v)
    const out = Object.assign({}, draft || {})
    delete out[k]
    return out
}
function entryKey(list, entry, item) { return "e:" + list + "\n" + entry + "\n" + item }
function barKey(plugin, id) { return "bar:" + plugin + "\n" + id }

function listShown(draft, key, list) {
    const pre = "e:" + key + "\n"
    const edits = Object.keys(draft || {}).filter((k) => k.indexOf(pre) === 0)
    if (!edits.length) return arr(list)
    return arr(list).map((e) => {
        const out = Object.assign({}, e)
        for (const k of edits) {
            const [entry, item] = k.slice(pre.length).split("\n")
            if (String(e.key) === entry) out[item] = draft[k]
        }
        return out
    })
}

function values(draft, stored, schema) {
    const out = Object.assign({}, stored || {})
    for (const f of arr(schema)) {
        if (f.type === "list") { if (f.key in out) out[f.key] = listShown(draft, f.key, out[f.key]); continue }
        if (draft && ("s:" + f.key) in draft) out[f.key] = draft["s:" + f.key]
    }
    return out
}

const trim = (v, f) => typeof v === "string" && !(f && f.type === "secret") ? v.trim() : v
const field = (rows, key) => arr(rows).find((x) => x.key === key)
const same = (a, b) => JSON.stringify(a === undefined ? "" : a) === JSON.stringify(b === undefined ? "" : b)

function writes(draft, stored, schema) {
    const out = []
    const s = stored || {}
    for (const f of arr(schema)) {
        if (f.type === "list") {
            const l = listShown(draft, f.key, s[f.key]).map((e) => {
                const o = {}
                for (const k in e) o[k] = trim(e[k], field(f.items, k))
                return o
            })
            if (!same(l, arr(s[f.key]))) out.push({ key: f.key, value: l })
            continue
        }
        if (!draft || !(("s:" + f.key) in draft)) continue
        const v = trim(draft["s:" + f.key], f)
        if (!same(v, s[f.key])) out.push({ key: f.key, value: v })
    }
    return out
}

function restore(list, stored, schema) {
    const s = stored || {}
    return arr(list).map((w) => {
        const f = arr(schema).find((x) => x.key === w.key)
        return { key: w.key, value: s[w.key] !== undefined ? s[w.key] : f && f.type === "list" ? [] : "" }
    })
}

function connectWrites(list, connect) { return arr(list).filter((w) => arr(connect).indexOf(w.key) >= 0) }

function quality(draft, picked) {
    const out = Object.assign({}, picked || {})
    for (const k in draft || {}) {
        if (k.indexOf("q:") !== 0) continue
        const f = k.slice(2)
        if (draft[k] === "") delete out[f]; else out[f] = draft[k]
    }
    return out
}

function bars(draft) {
    return Object.keys(draft || {}).filter((k) => k.indexOf("bar:") === 0).map((k) => {
        const [plugin, id] = k.slice(4).split("\n")
        return { plugin: plugin, id: id, on: draft[k] === true }
    })
}

function entryFailed(result, draft) {
    const touched = {}
    for (const k in draft || {}) if (k.indexOf("e:") === 0) touched[k.split("\n")[1]] = true
    return arr(result && result.entries).some((e) => touched[String(e.key)] && !!e.error)
}

function drafts(from, rows, schema, titleButtons, scrobbles) {
    if (from === "sources") return true
    const r = rows || {}
    return !!(r.name || r.quality || titleButtons > 0
              || (r.settings && (scrobbles || arr(schema).some((f) => f.type !== "action"))))
}
