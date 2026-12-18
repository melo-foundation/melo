.pragma library
.import "names.js" as Names
.import "count.js" as Count

function shown(signedIn, reply, activeKey) {
    if (!signedIn || !reply || !activeKey || reply.signedIn !== true || reply.identity !== activeKey) return []
    return reply.playlists || []
}

function kindOf(p) {
    const id = String(p && p.playlistId || "")
    if (p && p.editable === false) return "history"
    if (id === "LL" || id === "LM") return "liked"
    if (id === "WL") return "watchLater"
    return p && p.saved === true ? "saved" : "own"
}

function localCard(p) {
    return { playlistId: String(p.playlistId || ""), title: String(p.title || ""), thumbnail: String(p.thumbnail || ""),
             meta: Count.of(p.trackCount || 0, "track"), account: false, editable: true, kind: "local", empty: !(p.trackCount > 0),
             link: "https://www.youtube.com/playlist?list=" + String(p.playlistId || "") }
}

function accountCard(p) {
    const n = Number(p.count)
    const id = String(p.playlistId || "")
    return { playlistId: id, title: id === "FEhistory" ? "YouTube history" : String(p.title || ""), thumbnail: String(p.thumbnail || ""),
             meta: n >= 0 ? Count.of(n, "track") : String(p.subtitle || ""), account: true, editable: p.editable !== false,
             kind: kindOf(p), empty: n === 0,
             link: id === "FEhistory" ? "https://www.youtube.com/feed/history" : "https://www.youtube.com/playlist?list=" + id }
}

function titleHas(title, needle) {
    if (!needle.length) return true
    const t = Names.fold(title)
    return t.indexOf(needle) >= 0 || t.replace(/ /g, "").indexOf(needle.replace(/ /g, "")) >= 0
}

function merged(local, account, filter, history) {
    const needle = Names.fold(filter)
    const out = (history && titleHas(history.title, needle) ? [history] : []).concat((local || []).map(localCard))
    const have = {}
    for (const p of account || []) {
        const c = accountCard(p)
        if (!c.playlistId || have[c.playlistId]) continue
        if (!titleHas(c.title, needle)) continue
        have[c.playlistId] = true
        out.push(c)
    }
    return out
}

function cardActions(c, signedIn) {
    if (c.kind === "history" && !c.account) return []
    const acts = ["play", "shuffle"]
    if (!c.account) {
        acts.push("download", "rename", "deleteLocal")
        if (signedIn && !c.empty) acts.push("copyToYouTube")
        if (!c.empty) acts.push("fromPlaylist")
        return acts
    }
    if (!c.empty) acts.push("copyToMelo", "copyToMeloDownload", "fromPlaylist")
    if (c.kind === "own") acts.push("rename", "delete")
    if (c.kind === "saved") acts.push("unsave")
    acts.push("copy")
    return acts
}

function targets(local, account, signedIn, filter) {
    const needle = Names.fold(filter)
    const hit = (t) => !needle.length || Names.fold(t).indexOf(needle) >= 0
    const mine = []
    for (const p of account || []) {
        const k = kindOf(p)
        if ((k === "own" || k === "watchLater") && hit(String(p.title || "")))
            mine.push({ id: String(p.playlistId), title: String(p.title || ""), count: Number(p.count) >= 0 ? String(p.count) : "",
                        account: true })
    }
    const out = []
    const shown = signedIn ? mine : []
    for (const p of local || [])
        if (hit(String(p.title || "")))
            out.push({ id: String(p.playlistId), title: String(p.title || ""), count: String(p.trackCount || 0), account: false })
    if (shown.length) out.push({ header: true, id: "", title: "YouTube", count: "", account: true })
    return out.concat(shown)
}

function removal(entry, inLibrary) {
    const k = entry ? kindOf(entry) : ""
    if (k === "own" || k === "watchLater") return "youtube"
    if (k === "liked") return "unlike"
    return inLibrary ? "library" : "hide"
}

function videoIdOf(t) {
    if (!t) return ""
    const src = t.source ? String(t.source) : ""
    const id = String(t.id || "")
    if (!(src.length && src !== "youtube") && id.length && id.lastIndexOf("local-", 0) !== 0) return id
    return String((!src.length || src === "youtube" ? t.youtubeId : "") || t.songVideoId || "")
}

function withPlaylists(reply, list) {
    return Object.assign({}, reply, { playlists: list })
}

function edited(reply, req) {
    if (!reply || !reply.playlists) return null
    const id = req.playlistId
    const list = reply.playlists
    if (req.action === "rename")
        return withPlaylists(reply, list.map((p) => p.playlistId === id ? Object.assign({}, p, { title: req.title }) : p))
    if (req.action === "delete" || req.action === "unsave")
        return withPlaylists(reply, list.filter((p) => p.playlistId !== id))
    if (req.action === "add" || req.action === "remove") {
        const d = req.action === "add" ? 1 : -1
        return withPlaylists(reply, list.map((p) => p.playlistId === id && Number(p.count) >= 0
                                             ? Object.assign({}, p, { count: Math.max(0, p.count + d) }) : p))
    }
    return null
}

function created(reply, entry) {
    const list = (reply.playlists || []).slice()
    let at = 0
    while (at < list.length && (list[at].playlistId === "WL" || list[at].playlistId === "LL" || list[at].playlistId === "FEhistory")) at++
    list.splice(at, 0, entry)
    return withPlaylists(reply, list)
}

function same(a, b) {
    for (const k in b) if (a[k] !== b[k]) return false
    return true
}

function sync(model, rows) {
    const n = Math.min(model.count, rows.length)
    for (let i = 0; i < n; i++)
        if (!same(model.get(i), rows[i])) model.set(i, rows[i])
    if (model.count > rows.length) model.remove(rows.length, model.count - rows.length)
    for (let i = model.count; i < rows.length; i++) model.append(rows[i])
}
