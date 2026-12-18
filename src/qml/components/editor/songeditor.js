.pragma library
.import "../names.js" as Names

const ORIGINS = { user: "You", file: "File", heuristic: "YouTube", source: "YouTube", youtube: "YouTube", ytmusic: "YouTube Music",
                  ytm: "YouTube Music", musicbrainz: "MusicBrainz", mb: "MusicBrainz", deezer: "Deezer", acoustid: "AcoustID",
                  lastfm: "Last.fm", generated: "Generated", split: "YouTube", names: "Names order", nullbeat: "Tidal",
                  soundcloud: "SoundCloud", jellyfin: "Jellyfin", opensubsonic: "Subsonic", plex: "Plex", source: "YouTube",
                  vocadb: "VocaDB" }
function originName(origin, sourceName) {
    if (ORIGINS[origin]) return ORIGINS[origin]
    const n = sourceName ? sourceName(origin) : ""
    return n || origin
}

const LABELS = { title: "Title", artist: "Artist", album: "Album", album_artist: "Album artist", track: "Track", disc: "Disc",
                 year: "Year", genre: "Genre", art: "Art", length: "Length" }
function label(field) { return LABELS[field] || field }

function factsOf(facts, field) {
    return (facts && facts.fields || []).find((f) => f.field === field) || null
}

function shown(facts, draft, field) {
    const d = draft[field], f = factsOf(facts, field)
    if (d && d.custom !== undefined) return d.custom.length ? { value: d.custom, origin: "user" } : null
    if (d && d.pick !== undefined) {
        if (d.pick === null) return automatic(f)
        for (const s of (f ? f.sources : [])) for (const v of s.values) if (v.id === d.pick) return { value: v.value, origin: s.origin }
    }
    if (d && d.clear) return automatic(f)
    return f && f.shown ? f.shown : null
}
function automatic(f) {
    if (!f) return null
    if (f.auto !== undefined) return f.auto
    return f.shown && !f.chosen ? f.shown : null
}

function options(facts, field, sourceName) {
    const f = factsOf(facts, field), out = []
    for (const s of (f ? f.sources : [])) for (const v of s.values)
        out.push({ label: v.value, detail: originName(s.origin, sourceName), pick: v.id })
    out.push({ label: "Custom…", detail: "", custom: true })
    if (f && (f.chosen || f.custom)) out.push({ label: "Automatic", detail: "", pick: null })
    return out
}

function text(facts, draft, field) {
    const d = draft[field]
    if (d && d.custom !== undefined) return d.custom
    const s = shown(facts, draft, field)
    return s ? String(s.value) : ""
}
function fromLabel(facts, draft, field, sourceName) {
    const d = draft[field]
    if (d && d.custom !== undefined) return "Custom"
    const s = shown(facts, draft, field)
    if (!s) return "None"
    if (s.origin === "user") return "Custom"
    return originName(s.origin, sourceName)
}
function isSet(facts, draft, field) {
    const d = draft[field], f = factsOf(facts, field)
    if (d) return d.custom !== undefined || (d.pick !== undefined && d.pick !== null)
    return !!(f && (f.chosen || f.custom))
}
function autoFrom(a, sourceName) {
    const from = originName(a.origin, sourceName)
    return a.kind ? from + "  ·  " + Names.entryLabel(a.kind) : from
}
function menuRows(facts, draft, field, sourceName) {
    const f = factsOf(facts, field), s = shown(facts, draft, field), d = draft[field], set = isSet(facts, draft, field), out = []
    for (const src of (f ? f.sources : [])) {
        const name = originName(src.origin, sourceName)
        out.push({ label: name, heading: true })
        src.values.forEach((v, i) => out.push({ label: field === "art" ? (src.values.length > 1 ? name + " " + (i + 1) : name) : v.value,
                                                 check: set && !!s && s.origin === src.origin && String(s.value) === v.value && !(d && d.custom !== undefined),
                                                 pick: v.id }))
    }
    const a = automatic(f)
    if (out.length || a) out.push({ label: a ? "Automatic  ·  " + autoFrom(a, sourceName) : "Automatic", rule: out.length > 0,
                                     check: !set, pick: null })
    return out
}

function picked(draft, field, pick) { const d = Object.assign({}, draft); d[field] = { pick: pick }; return d }
function customised(draft, field, value) { const d = Object.assign({}, draft); d[field] = { custom: String(value) }; return d }
function unset(draft, field) { const d = Object.assign({}, draft); delete d[field]; return d }
function dropKey(draft, kind, value) {
    const d = Object.assign({}, draft)
    d.$keys = (d.$keys || []).concat([{ kind: kind, value: value }])
    return d
}
function keyDropped(draft, k) { return (draft.$keys || []).some((x) => x.kind === k.kind && x.value === k.value) }
function cleared(facts) {
    const d = {}
    for (const f of (facts && facts.fields || [])) if (f.custom || f.chosen) d[f.field] = { clear: true }
    return d
}

function calls(trackId, facts, draft) {
    const out = []
    for (const field in draft) {
        if (field === "$keys") continue
        const d = draft[field], f = factsOf(facts, field)
        if (d.custom !== undefined) {
            if (d.custom.length && !(f && f.custom && f.custom.value === d.custom)) out.push(["song/claim", { trackId: trackId, field: field, value: d.custom }])
            else if (!d.custom.length && f && f.custom) out.push(["song/unclaim", { trackId: trackId, field: field }])
        } else if (d.clear) {
            if (f && f.custom) out.push(["song/unclaim", { trackId: trackId, field: field }])
            else if (f && f.chosen) out.push(["song/choose", { trackId: trackId, field: field, claim: null }])
        } else if (d.pick !== undefined && !(f && f.chosen === d.pick && !f.custom)) {
            if (f && f.custom) out.push(["song/unclaim", { trackId: trackId, field: field }])
            if (d.pick !== null || (f && f.chosen && !f.custom)) out.push(["song/choose", { trackId: trackId, field: field, claim: d.pick }])
        }
    }
    for (const k of (draft.$keys || [])) out.push(["song/dropKey", { trackId: trackId, kind: k.kind, value: k.value }])
    return out
}

function nameRows(facts, field, languageName) {
    const nameOf = (n) => n.langName || (languageName ? languageName(n.lang) : n.lang)
    const names = facts && facts.names ? facts.names[field] || [] : []
    const groups = [], at = {}
    const put = (key, lbl, n) => {
        if (at[key] === undefined) { at[key] = groups.length; groups.push({ key: key, label: lbl, names: [] }) }
        groups[at[key]].names.push(n)
    }
    for (const n of names) if (n.kind === "original") put("original", "Original", n)
    for (const n of names) if (n.kind === "romanization") put("latin", "Latin", n)
    for (const n of names) if (n.kind === "translation") put("t:" + nameOf(n), nameOf(n) || "Other", n)
    for (const n of names) if (!n.kind) put("other", "Other", n)
    return groups
}

const KEYS = { isrc: "ISRC", mbid: "MusicBrainz", acoustid: "AcoustID" }
function keyLabel(kind) { return KEYS[kind] || kind }
function keyPage(kind, value) { return kind === "mbid" && value ? "https://musicbrainz.org/recording/" + value : "" }
function pageRows(facts, draft, sourceName) {
    const keys = facts && facts.keys ? facts.keys.filter((k) => !keyDropped(draft, k)) : []
    const shown = keys.map((k) => keyPage(k.kind, k.value).toLowerCase()).filter((u) => u)
    const pages = facts && facts.pages ? facts.pages : []
    return pages.filter((p) => p && /^https?:\/\//.test(p.url) && shown.indexOf(String(p.url).toLowerCase()) < 0)
        .map((p) => ({ label: originName(p.origin, sourceName), url: p.url }))
}
const LINKS = { own: "", stream: "", key: "Exact", sound: "Exact", exact: "Exact", likely: "Likely", user: "Linked" }
function linkLabel(kind) { return LINKS[kind] !== undefined ? LINKS[kind] : kind }
function soundLabel(sound) { return sound === "different" ? "Different sound" : "" }
