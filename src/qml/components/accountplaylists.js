.pragma library
.import "count.js" as Count

// Library's playlist cards: melo's own, then the signed-in account's from
// account/playlists. A card's `account` says where an edit goes; `editable`
// false (History) takes none.

// the account's list as the identity in use has it; none signed out or for another identity
function shown(signedIn, reply, activeKey) {
    if (!signedIn || !reply || !activeKey || reply.signedIn !== true || reply.identity !== activeKey) return []
    return reply.playlists || []
}

// what an account playlist takes: History nothing, Liked a like, a saved one
// only its removal from the library, Watch later and the account's own tracks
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

// YouTube's count when its line has one, else its line
function accountCard(p) {
    const n = Number(p.count)
    const id = String(p.playlistId || "")
    return { playlistId: id, title: String(p.title || ""), thumbnail: String(p.thumbnail || ""),
             meta: n >= 0 ? Count.of(n, "track") : String(p.subtitle || ""), account: true, editable: p.editable !== false,
             kind: kindOf(p), empty: n === 0,
             link: id === "FEhistory" ? "https://www.youtube.com/feed/history" : "https://www.youtube.com/playlist?list=" + id }
}

// melo's own first, then the account's; a copy is a card of its own on each side
function merged(local, account, filter) {
    const needle = String(filter || "").toLowerCase()
    const out = (local || []).map(localCard)
    const have = {}
    for (const p of account || []) {
        const c = accountCard(p)
        if (!c.playlistId || have[c.playlistId]) continue
        if (needle.length && c.title.toLowerCase().indexOf(needle) < 0) continue
        have[c.playlistId] = true
        out.push(c)
    }
    return out
}

// the card's menu, as action ids; a copy or a profile needs tracks to take
function cardActions(c, signedIn) {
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

// Add to playlist's rows: melo's, then the account's Watch later and own ones; a header row parts them
function targets(local, account, signedIn, filter) {
    const needle = String(filter || "").toLowerCase()
    const hit = (t) => !needle.length || t.toLowerCase().indexOf(needle) >= 0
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

// what the X on a row of this open list does: on YouTube, as an unlike, or melo's own
function removal(entry, inLibrary) {
    const k = entry ? kindOf(entry) : ""
    if (k === "own" || k === "watchLater") return "youtube"
    if (k === "liked") return "unlike"
    return inLibrary ? "library" : "hide"
}

// a track's YouTube video: its id, or an imported file's linked video; "" for a file with none
function videoIdOf(t) {
    const id = String(t && t.id || "")
    if (id.length && id.lastIndexOf("local-", 0) !== 0) return id
    return String(t && t.youtubeId || "")
}

// ---- the list as an edit leaves it, shown before YouTube answers ----

function withPlaylists(reply, list) {
    return Object.assign({}, reply, { playlists: list })
}

// the reply after req, or null when nothing shown changes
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

// a playlist YouTube just made, where YouTube lists it: after Watch later, Liked videos and History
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

// rows into a ListModel in place: changed rows set, the tail added or cut, never a reset
function sync(model, rows) {
    const n = Math.min(model.count, rows.length)
    for (let i = 0; i < n; i++)
        if (!same(model.get(i), rows[i])) model.set(i, rows[i])
    if (model.count > rows.length) model.remove(rows.length, model.count - rows.length)
    for (let i = model.count; i < rows.length; i++) model.append(rows[i])
}
