.pragma library

function seq(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}

function runningSources(plugins) {
    const out = []
    const ps = seq(plugins)
    for (let i = 0; i < ps.length; i++)
        if (ps[i] && ps[i].state === "running") seq(ps[i].sources).forEach((s) => { if (s) out.push(s) })
    return out
}

function isList(stored) {
    return !!stored && typeof stored !== "string" && typeof stored.length === "number"
}

function shown(stored, ch) {
    const ids = isList(stored) ? seq(stored).map(String) : null
    return ch.filter((c) => ids === null || ids.indexOf(c.id) >= 0).map((c) => c.id)
}

function youtubeName(home) { return home === "ytmusic" ? "YouTube Music" : "YouTube" }

function orderChoices(plugins, home) {
    const out = [{ id: "downloaded", name: "Downloaded" }, { id: "youtube", name: youtubeName(home) }]
    const ps = seq(plugins)
    for (let i = 0; i < ps.length; i++) {
        const p = ps[i]
        if (!p || p.state !== "running") continue
        const ss = seq(p.sources)
        for (let j = 0; j < ss.length; j++) {
            const rs = seq(ss[j] && ss[j].roles)
            if (ss[j] && (rs.length === 0 || rs.indexOf("stream") >= 0))
                out.push({ id: String(ss[j].id), name: String(ss[j].name || ss[j].id) })
        }
    }
    return out
}

function playOrder(stored, ch) {
    const out = []
    const add = (id) => { if (out.indexOf(id) < 0) out.push(id) }
    const ids = isList(stored) ? seq(stored) : []
    if (ids.every((id) => typeof id === "string" && id.length > 0)) ids.forEach(add)
    ch.forEach((c) => add(c.id))
    return out
}

function orderShown(stored, ch) {
    const ids = ch.map((c) => c.id)
    return playOrder(stored, ch).filter((id) => ids.indexOf(id) >= 0)
}

function reordered(stored, ch, from, to) {
    const all = playOrder(stored, ch)
    const shownIds = orderShown(stored, ch)
    const moved = shownIds.slice()
    moved.splice(to, 0, moved.splice(from, 1)[0])
    let k = 0
    return all.map((id) => shownIds.indexOf(id) >= 0 ? moved[k++] : id)
}

function videoChoices(plugins, home) {
    const out = [{ id: "downloaded", name: "Downloaded" }, { id: "youtube", name: youtubeName(home) }]
    const ps = seq(plugins)
    for (let i = 0; i < ps.length; i++) {
        const p = ps[i]
        if (!p || p.state !== "running") continue
        const ss = seq(p.sources)
        for (let j = 0; j < ss.length; j++) {
            const rs = seq(ss[j] && ss[j].roles)
            if (ss[j] && ss[j].video === true && (rs.length === 0 || rs.indexOf("stream") >= 0))
                out.push({ id: String(ss[j].id), name: String(ss[j].name || ss[j].id) })
        }
    }
    return out
}

function videoOrder(stored, ch) { return playOrder(stored, ch) }

const SOURCE_NAMES = { musicbrainz: "MusicBrainz", ytmusic: "YouTube Music", deezer: "Deezer", acoustid: "AcoustID",
                       youtube: "YouTube", file: "Files" }
const DETAILS = { builtIn: ["musicbrainz", "ytmusic", "deezer", "acoustid", "youtube", "file"],
                  group: { musicbrainz: 0, vocadb: 1, ytmusic: 2, deezer: 3, acoustid: 4, lastfm: 5, youtube: 7, file: 8 },
                  identifier: 6, other: 9 }
const ART_SOURCES = { builtIn: ["file", "youtube", "deezer", "ytmusic", "musicbrainz", "acoustid"],
                      group: { file: 0, youtube: 1, deezer: 2, ytmusic: 3, musicbrainz: 4, vocadb: 5, acoustid: 6, lastfm: 7,
                               soundcloud: 10, web: 11 },
                      identifier: 8, other: 9 }
const DETAILS_ROLES = ["identifier", "stream", "catalogue", "library"]

function sourceChoices(list, plugins) {
    const out = list.builtIn.map((id) => ({ id: id, name: SOURCE_NAMES[id], group: list.group[id] }))
    const ps = seq(plugins)
    for (let i = 0; i < ps.length; i++) {
        const p = ps[i]
        if (!p || p.state !== "running") continue
        const ss = seq(p.sources)
        for (let j = 0; j < ss.length; j++) {
            const s = ss[j]
            if (!s || out.some((c) => c.id === String(s.id))) continue
            const id = String(s.id), rs = seq(s.roles)
            if (rs.length && !rs.some((r) => DETAILS_ROLES.indexOf(r) >= 0)) continue
            const group = list.group[id] !== undefined ? list.group[id] : rs.indexOf("identifier") >= 0 ? list.identifier : list.other
            out.push({ id: id, name: String(s.name || s.id), group: group })
        }
    }
    return out
}

function sourceGroup(list, id, ch) {
    const c = ch.find((x) => x.id === id)
    return c ? c.group : list.group[id] !== undefined ? list.group[id] : list.other
}

function sourceOrder(list, stored, ch) {
    const out = []
    for (const x of isList(stored) ? seq(stored) : []) if (typeof x === "string" && x !== "" && out.indexOf(x) < 0) out.push(x)
    const ids = ch.map((c) => c.id), missing = ids.filter((id) => out.indexOf(id) < 0)
    missing.sort((a, b) => sourceGroup(list, a, ch) - sourceGroup(list, b, ch) || ids.indexOf(a) - ids.indexOf(b))
    for (const id of missing) {
        const g = sourceGroup(list, id, ch)
        let at = 0
        for (let i = out.length - 1; i >= 0; i--) if (sourceGroup(list, out[i], ch) <= g) { at = i + 1; break }
        out.splice(at, 0, id)
    }
    return out
}

function sourceShown(list, stored, ch) {
    const ids = ch.map((c) => c.id)
    return sourceOrder(list, stored, ch).filter((id) => ids.indexOf(id) >= 0)
}

function sourceReordered(list, stored, ch, from, to) {
    const all = sourceOrder(list, stored, ch), shownIds = sourceShown(list, stored, ch)
    const moved = shownIds.slice()
    moved.splice(to, 0, moved.splice(from, 1)[0])
    let k = 0
    return all.map((id) => shownIds.indexOf(id) >= 0 ? moved[k++] : id)
}

function detailsChoices(plugins) { return sourceChoices(DETAILS, plugins) }
function detailsOrder(stored, ch) { return sourceOrder(DETAILS, stored, ch) }
function detailsShown(stored, ch) { return sourceShown(DETAILS, stored, ch) }
function detailsReordered(stored, ch, from, to) { return sourceReordered(DETAILS, stored, ch, from, to) }

function artSourceChoices(plugins) { return sourceChoices(ART_SOURCES, plugins) }
function artSourcesOrder(stored, ch) { return sourceOrder(ART_SOURCES, stored, ch) }
function artSourcesShown(stored, ch) { return sourceShown(ART_SOURCES, stored, ch) }
function artSourcesReordered(stored, ch, from, to) { return sourceReordered(ART_SOURCES, stored, ch, from, to) }
