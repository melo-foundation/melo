.pragma library

const DEFAULT = { sort: "relevance", type: "any", uploadDate: "any", duration: "any" }

const common = [
    { key: "sort", label: "Sort", options: [{ value: "relevance", label: "Relevance" }, { value: "views", label: "View count" }] },
    { key: "type", label: "Type", options: [{ value: "any", label: "Any" }, { value: "song", label: "Songs" },
                                            { value: "video", label: "Videos" }, { value: "album", label: "Albums" },
                                            { value: "artist", label: "Artists" }, { value: "playlist", label: "Playlists" },
                                            { value: "channel", label: "Channels" }, { value: "movie", label: "Movies" }] },
    { key: "uploadDate", label: "Upload date", options: [{ value: "any", label: "Any time" }, { value: "today", label: "Today" },
                                                         { value: "week", label: "This week" }, { value: "month", label: "This month" },
                                                         { value: "year", label: "This year" }] },
    { key: "duration", label: "Duration", options: [{ value: "any", label: "Any" }, { value: "short", label: "Under 3 min" },
                                                    { value: "medium", label: "3-20 min" }, { value: "long", label: "Over 20 min" }] },
]

function builtin(ytmusic) {
    return ytmusic ? { common: { type: ["song", "video", "album", "playlist"] }, custom: [] }
                   : { common: { sort: ["views"], type: ["video", "playlist", "channel", "movie"],
                                 uploadDate: ["today", "week", "month", "year"], duration: ["short", "medium", "long"] },
                       custom: [] }
}

function sourceOf(s, ytmusic) {
    if (s.id === "youtube") return { id: s.id, name: s.name, decl: builtin(ytmusic), tracks: false }
    const d = s.search || {}
    return { id: s.id, name: s.name, decl: { common: d.common || {}, custom: d.custom || [] }, tracks: true }
}

function declares(decl, key, value) {
    const c = decl.common[key]
    if (c) return c.indexOf(value) >= 0
    for (const f of decl.custom) if (f.key === key) return f.options.some((o) => o.value === value)
    return false
}

function local(src, key, value) {
    if (key === "duration") return true
    if (key === "uploadDate") return true
    return key === "type" && src.tracks && (value === "song" || value === "video")
}
function offered(src, key, value) {
    return key === "duration" || (key === "type" && src.tracks && (value === "song" || value === "video"))
}

function rows(sources) {
    const out = []
    for (const f of common) {
        const opts = f.options.filter((o, i) => i === 0 || sources.some((s) => declares(s.decl, f.key, o.value) || offered(s, f.key, o.value)))
        if (opts.length > 1) out.push({ key: f.key, label: f.label, options: opts })
    }
    for (const s of sources)
        for (const f of s.decl.custom) {
            let row = out.find((r) => r.key === f.key)
            if (!row) { row = { key: f.key, label: f.label, options: [{ value: "", label: "Any" }], own: true }; out.push(row) }
            if (!row.own) continue
            for (const o of f.options) if (!row.options.some((x) => x.value === o.value)) row.options.push(o)
        }
    return out
}

function defaultOf(key) { return DEFAULT[key] !== undefined ? DEFAULT[key] : "" }

function chosen(choice, shownRows) {
    const out = {}
    for (const k in choice) {
        const v = choice[k]
        if (v === defaultOf(k)) continue
        const r = shownRows.find((x) => x.key === k)
        if (r && r.options.some((o) => o.value === v)) out[k] = v
    }
    return out
}

function undated(choice) {
    return ["playlist", "channel", "artist", "album"].indexOf(choice.type) >= 0
}

function labelOf(shownRows, key) {
    const r = shownRows.find((x) => x.key === key)
    return r ? r.label : key
}

function plan(src, filters, shownRows) {
    const send = {}, keep = {}
    for (const k in filters) {
        const v = filters[k]
        if (declares(src.decl, k, v)) send[k] = v
        else if (local(src, k, v)) keep[k] = v
        else return { send: {}, keep: {}, skip: k === "sort" ? "Can't sort by " + optionLabel(shownRows, k, v) + "."
                                                             : "Can't filter by " + labelOf(shownRows, k) + "." }
    }
    return { send: send, keep: keep, skip: "" }
}

function optionLabel(shownRows, key, value) {
    const r = shownRows.find((x) => x.key === key)
    const o = r ? r.options.find((x) => x.value === value) : null
    return o ? o.label : value
}

const DAY = 24 * 3600 * 1000
const AGES = { today: DAY, week: 7 * DAY, month: 31 * DAY, year: 366 * DAY }
function inDuration(d, v) {
    if (!(d > 0)) return false
    return v === "short" ? d < 180 : v === "medium" ? d >= 180 && d <= 1200 : v === "long" ? d > 1200 : true
}

function keep(rows, filters, now) {
    if (!filters || !Object.keys(filters).length) return { rows: rows, undated: false }
    const t = now || Date.now()
    let dated = 0
    const out = rows.filter((r) => {
        const track = r.isPlaylist !== true
        if (filters.duration && !(track && inDuration(r.duration, filters.duration))) return false
        if (filters.type === "song" && (!track || r.video === true)) return false
        if (filters.type === "video" && (!track || r.video !== true)) return false
        if (filters.uploadDate) {
            const at = Date.parse(r.uploaded || "")
            if (!isFinite(at)) return false
            dated++
            if (t - at > AGES[filters.uploadDate]) return false
        }
        return true
    })
    return { rows: out, undated: !!filters.uploadDate && rows.length > 0 && dated === 0 }
}

function skipLine(skipped) {
    const by = {}
    const order = []
    for (const s of skipped) {
        if (!by[s.text]) { by[s.text] = []; order.push(s.text) }
        by[s.text].push(s.name)
    }
    return order.map((t) => {
        const n = by[t]
        const names = n.length === 1 ? n[0] : n.slice(0, -1).join(", ") + " and " + n[n.length - 1]
        return names + " c" + t.slice(1)
    }).join(" ")
}

function scopeOf(key) {
    return { sort: "search.sort", type: "search.type", uploadDate: "search.date", duration: "search.duration" }[key] || "search.filter"
}
