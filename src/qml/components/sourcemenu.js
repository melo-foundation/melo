.pragma library
.import "sourcelists.js" as SL
.import "discography.js" as Disco

const DEFAULT_ROLES = ["stream", "catalogue"]

function isPlugin(t) {
    const s = t && t.source ? String(t.source) : ""
    return s.length > 0 && s !== "youtube"
}

function isLocal(t) {
    return !!(t && t.id && String(t.id).startsWith("local-"))
}

function hasRole(info, role) {
    if (!info) return false
    let rs = info.roles
    if (!rs || typeof rs === "string" || typeof rs.length !== "number") rs = DEFAULT_ROLES
    for (let i = 0; i < rs.length; i++) if (rs[i] === role) return true
    return false
}

function catalogues(sources) {
    return SL.seq(sources).filter((s) => hasRole(s, "catalogue"))
}

function searchSources(sources, mergeOn) {
    return catalogues(sources).filter((s) => mergeOn || hasRole(s, "stream"))
}

function searchChoices(sources, mergeOn, home) {
    return [youtubeChoice(home)]
        .concat(searchSources(sources, mergeOn).map((s) => ({ id: String(s.id), name: String(s.name || s.id) })))
}

function youtubeChoice(home) {
    return { id: "youtube", name: home === "ytmusic" ? "YouTube Music" : "YouTube" }
}

function listChoices(list, sources, mergeOn, home) {
    if (list === "search") return searchChoices(sources, mergeOn, home)
    const fits = list === "home" ? (s) => s.home === true : (s) => hasRole(s, "recommender")
    return [youtubeChoice(home)].concat(SL.seq(sources).filter((s) => s && fits(s))
        .map((s) => ({ id: String(s.id), name: String(s.name || s.id) })))
}

function homeChoices(sources, home) {
    return [{ value: "youtube", label: youtubeChoice(home).name }]
        .concat(SL.seq(sources).filter((s) => s && s.home === true).map((s) => ({ value: String(s.id), label: String(s.name || s.id) })))
        .concat([{ value: "unified", label: "Unified" }])
}

function searchStored(stored, ch) {
    if (!SL.isList(stored)) return ["youtube"].concat(ch.map((c) => c.id).filter((id) => id !== "youtube"))
    const out = []
    for (const id of SL.seq(stored).map(String)) {
        const k = id === "ytmusic" ? "youtube" : id
        if (out.indexOf(k) < 0) out.push(k)
    }
    return out
}

function searchOn(stored, ch) {
    const ids = ch.map((c) => c.id)
    return searchStored(stored, ch).filter((id) => ids.indexOf(id) >= 0)
}

function searchChips(stored, ch) {
    const on = searchOn(stored, ch)
    return on.concat(ch.map((c) => c.id).filter((id) => on.indexOf(id) < 0))
}

function searchToggled(stored, ch, id) {
    const all = searchStored(stored, ch)
    const on = searchOn(stored, ch)
    if (on.indexOf(id) < 0) return all.filter((x) => x !== id).concat([id])
    if (on.length === 1) return null
    return all.filter((x) => x !== id)
}

function searchMoved(stored, ch, from, to) {
    const all = searchStored(stored, ch)
    const on = searchOn(stored, ch)
    if (from >= on.length || to >= on.length) return all
    const moved = on.slice()
    moved.splice(to, 0, moved.splice(from, 1)[0])
    let k = 0
    return all.map((id) => on.indexOf(id) >= 0 ? moved[k++] : id)
}

function listOn(stored, ch) { return searchOn(stored, ch) }
function listChips(stored, ch) { return searchChips(stored, ch) }
function listToggled(stored, ch, id) { return searchToggled(stored, ch, id) }
function listMoved(stored, ch, from, to) { return searchMoved(stored, ch, from, to) }

const LISTS = ["search", "suggestions", "stations", "home"]
function listFits(sources) {
    const out = {}
    for (const list of LISTS) {
        const fits = list === "search" ? (s) => hasRole(s, "catalogue") : list === "home" ? (s) => s.home === true
                   : (s) => hasRole(s, "recommender")
        out[list] = SL.seq(sources).filter((s) => s && fits(s)).map((s) => String(s.id))
    }
    return out
}

function joinedLists(storedOf, before, now) {
    const out = {}
    for (const list of LISTS) {
        const stored = storedOf(list)
        if (!SL.isList(stored)) continue
        const had = SL.seq(stored).map(String)
        const add = SL.seq(now[list]).filter((id) => SL.seq(before[list]).indexOf(id) < 0 && had.indexOf(id) < 0)
        if (add.length) out[list] = had.concat(add)
    }
    return out
}

function searchList(sources, mergeOn, stored, home) {
    const ch = searchChoices(sources, mergeOn, home)
    const unset = SL.seq(sources).filter((s) => s.unset === true).map((s) => String(s.id))
    const on = searchOn(stored, ch).filter((id) => unset.indexOf(id) < 0)
    return (on.length ? on : ["youtube"]).map((id) => ch.find((c) => c.id === id))
}

function streamIds(sources, starting) {
    const ids = SL.seq(sources).filter((s) => hasRole(s, "stream")).map((s) => String(s.id))
    for (const id of SL.seq(starting)) if (ids.indexOf(String(id)) < 0) ids.push(String(id))
    return ids
}

function pageOf(sources, sourceId) {
    const s = SL.seq(sources).find((x) => x.id === sourceId)
    return s && s.pluginId ? String(s.pluginId) : String(sourceId || "")
}

function playable(t) {
    return !!t && t.playable !== false && String(t.id || "").indexOf("nocopy:") !== 0
}

function copyCount(t, fileThere) {
    if (!playable(t) || !t.id) return 0
    const others = typeof t.copyCount === "number" ? t.copyCount : (!isLocal(t) || t.youtubeId ? 1 : 0)
    return (fileThere ? 1 : 0) + others
}

function versionsShown(t, count, merge) {
    return playable(t) && !!t.id && (count >= 2 || (count >= 1 && merge !== "off"))
}

function linkLabel(link) {
    return link === "exact" ? "Exact" : link === "likely" ? "Likely" : link === "user" ? "Linked" : ""
}

function copyLinkWord(c) {
    const w = linkLabel(c ? c.link : "")
    return c && c.sound === "different" && w.length ? w + "  ·  Different sound" : w
}

function pictureOptions(pictures, copyName, videoLabel) {
    const out = [{ key: "", label: "Auto", on: !(pictures || []).some((p) => p.kept === true) }]
    const seen = {}
    for (const p of pictures || []) {
        const name = copyName ? copyName(p.key) : ""
        let label = p.artwork === true ? "Artwork" : p.kind === "link" ? videoLabel
                  : p.key.indexOf("downloaded:") === 0 ? "Download" : p.kind === "file" ? "File" : name || p.source
        seen[label] = (seen[label] || 0) + 1
        if (seen[label] > 1) label += " " + seen[label]
        out.push({ key: p.key, label: label, on: p.kept === true })
    }
    return out
}

function linkQuery(t) {
    if (!t) return ""
    const artist = (t.artists && t.artists.length ? t.artists[0] : "") || t.artist || t.channel || ""
    return [String(artist).trim(), String(t.title || "").trim()].filter((s) => s.length > 0).join(" ")
}

const WHOLE = { opus: "Opus", aac: "AAC", vorbis: "Vorbis", mp3: "MP3", flac: "FLAC", alac: "ALAC", wav: "WAV",
                pcm: "PCM", aiff: "PCM", w64: "PCM" }
const CODECS = [[/opus/, "Opus"], [/aac|mp4a|m4a|mpeg4-generic/, "AAC"], [/vorbis/, "Vorbis"], [/mp3|mpeg/, "MP3"],
                [/flac/, "FLAC"], [/alac/, "ALAC"], [/pcm|wav/, "WAV"]]
const LOSSLESS = ["FLAC", "ALAC", "WAV", "PCM"]

function codecName(c) {
    if (Object.prototype.hasOwnProperty.call(WHOLE, c)) return WHOLE[c]
    if (c.indexOf("adpcm") >= 0) return ""
    for (const [re, n] of CODECS) if (re.test(c)) return n
    return ""
}

function qualityLabel(q) {
    if (!q) return ""
    let name = codecName(String(q.codec || "").toLowerCase())
    const est = q.estimated ? "~" : ""
    const lossless = q.lossless === undefined ? LOSSLESS.indexOf(name) >= 0 : q.lossless === true
    if (!name && lossless) name = "Lossless"
    const rate = q.sampleRate > 0 ? est + Math.round(q.sampleRate / 100) / 10 + " kHz" : ""
    const figure = lossless || !(q.bitrate > 0) ? rate : est + Math.round(q.bitrate) + " kbps"
    const parts = [figure || !name ? name : est + name]
    if (lossless) parts.push(q.bitDepth > 0 ? q.bitDepth + "-bit" : "")
    parts.push(figure)
    parts.push(q.channels === 1 ? "mono" : q.channels > 2 ? q.channels + " ch" : "")
    return parts.filter((s) => s.length > 0).join(" ")
}

function sourceInfo(sourceId, sources) {
    if (!sourceId || !sources) return null
    for (let i = 0; i < sources.length; i++) {
        if (sources[i] && sources[i].id === sourceId) return sources[i]
    }
    return null
}

function caps(t, sources, stations, mode) {
    const others = mode === "order" || mode === "unified"
    if (!t || !t.id || !playable(t))
        return { plugin: isPlugin(t), active: false, download: false, video: false, radio: false, station: false, like: false }
    if (t.live === true)
        return { plugin: isPlugin(t), active: true, download: false, video: false, radio: false, station: false, like: false }
    if (isLocal(t))
        return { plugin: false, active: true, download: false, video: false, radio: false, station: others, like: !!t.youtubeId }
    if (!isPlugin(t))
        return { plugin: false, active: true, download: true, video: true, radio: true, station: false, like: true }
    const info = sourceInfo(String(t.source), sources)
    if (!info)
        return { plugin: true, active: false, download: false, video: false, radio: false, station: false, like: false }
    const plays = hasRole(info, "stream")
    const canDl = plays && info.download !== false
    const canVid = canDl && info.video === true
    const station = (others && plays) || hasRole(info, "recommender")
                    && SL.shown(stations, [{ id: String(info.id) }]).length > 0
    return { plugin: true, active: plays, download: canDl, video: canVid, radio: false, station: station, like: false }
}

function downloadsFrom(source, sources) {
    return caps({ id: "_", source: source }, sources).download
}

function downloadEntry(streams, sources, own, download, open) {
    let n = 0
    for (const s of streams || []) if (downloadsFrom(s, sources)) n++
    if (!own && n === 0) return null
    const click = () => download(own ? "" : "best")
    if (n > 1) return { label: "Download", sub: true, click: click, act: (gx, gy) => open(gx, gy, n) }
    return { label: "Download", act: click }
}

function downloadRows(res) {
    const copies = res && res.copies ? Array.from(res.copies) : []
    const dl = copies.filter((c) => c.download === true)
    const reads = (c) => c.name + "\n" + qualityLabel(c.quality)
    const titled = (c) => dl.some((o) => o !== c && reads(o) === reads(c))
    const timed = (c) => titled(c) && dl.some((o) => o !== c && reads(o) === reads(c) && (o.title || "") === (c.title || ""))
    return dl.map((c) => {
        const title = titled(c) ? c.title || "" : ""
        const quality = [qualityLabel(c.quality), timed(c) ? Disco.fmtDur(c.duration) : ""].filter((s) => s.length > 0).join(" · ")
        return { label: c.name, copy: c.key, title: title, quality: quality,
                 value: [title, quality].filter((s) => s.length > 0).join(" · ") }
    })
}

function radioEntry(t, sources, player, stations, mode) {
    const c = caps(t, sources, stations, mode)
    if (c.radio) return { label: "Start Song Radio", act: () => player.startRadio(t.id, t) }
    if (c.station) return { label: "Start Song Radio", act: () => player.startStation(t) }
    return null
}

function linkFor(t) {
    if (!t || !t.id || isLocal(t)) return ""
    if (isPlugin(t)) {
        const u = t.pageUrl ? String(t.pageUrl) : ""
        return /^https?:\/\//i.test(u) ? u : ""
    }
    return youtubeWatchUrl(t.id)
}

function youtubeWatchUrl(id) {
    const s = typeof id === "string" ? id : ""
    return /^[A-Za-z0-9_-]{11}$/.test(s) ? "https://www.youtube.com/watch?v=" + s : ""
}
