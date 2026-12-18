.pragma library

function arr(v) {
    if (!v || typeof v === "string" || typeof v.length !== "number") return []
    return Array.prototype.slice.call(v)
}

function norm(c) {
    return { artists: arr(c && c.artists), albums: arr(c && c.albums), songs: arr(c && c.songs) }
}

function count(c) {
    const n = norm(c)
    return n.artists.length + n.albums.length + n.songs.length
}

const has = (list, id) => arr(list).some((x) => x.id === id)
const loadedOf = (m, id) => m && Array.isArray(m[id]) ? m[id] : []

function artistState(n, id) {
    if (has(n.artists, id)) return "on"
    return n.albums.some((x) => x.artist === id) || n.songs.some((x) => x.artist === id) ? "part" : "off"
}
function albumState(n, id, artist) {
    if (has(n.artists, artist) || has(n.albums, id)) return "on"
    return n.songs.some((x) => x.album === id) ? "part" : "off"
}
function songState(n, id, album, artist) {
    return has(n.artists, artist) || has(n.albums, album) || has(n.songs, id) ? "on" : "off"
}

const without = (list, f) => list.filter((x) => !f(x))

function addAlbum(n, al, albumsOf) {
    const out = { artists: n.artists, albums: without(n.albums, (x) => x.id === al.id).concat([al]),
                  songs: without(n.songs, (x) => x.album === al.id) }
    const all = loadedOf(albumsOf, al.artist)
    if (all.length && all.every((x) => has(out.albums, x.id)))
        return addArtist(out, { id: al.artist, title: al.artistTitle || "" })
    return out
}
function addArtist(n, a) {
    return { artists: without(n.artists, (x) => x.id === a.id).concat([{ id: a.id, title: a.title }]),
             albums: without(n.albums, (x) => x.artist === a.id), songs: without(n.songs, (x) => x.artist === a.id) }
}

function toggle(c, row, albumsOf, songsOf) {
    const n = norm(c)
    if (row.kind === "artist") {
        if (artistState(n, row.id) !== "on") return addArtist(n, row)
        return { artists: without(n.artists, (x) => x.id === row.id), albums: without(n.albums, (x) => x.artist === row.id),
                 songs: without(n.songs, (x) => x.artist === row.id) }
    }
    if (row.kind === "album") {
        const st = albumState(n, row.id, row.artist)
        if (st !== "on") return addAlbum(n, { id: row.id, title: row.title, artist: row.artist, artistTitle: row.artistTitle }, albumsOf)
        if (has(n.artists, row.artist)) {
            const rest = loadedOf(albumsOf, row.artist).filter((x) => x.id !== row.id)
                .map((x) => ({ id: x.id, title: x.title, artist: row.artist }))
            return { artists: without(n.artists, (x) => x.id === row.artist), albums: n.albums.concat(rest), songs: n.songs }
        }
        return { artists: n.artists, albums: without(n.albums, (x) => x.id === row.id), songs: n.songs }
    }
    const song = { id: row.id, title: row.title, album: row.album, artist: row.artist }
    if (songState(n, row.id, row.album, row.artist) !== "on") {
        const out = { artists: n.artists, albums: n.albums, songs: n.songs.concat([song]) }
        const all = loadedOf(songsOf, row.album)
        if (all.length && all.every((x) => has(out.songs, x.id)))
            return addAlbum(out, { id: row.album, title: row.albumTitle || "", artist: row.artist, artistTitle: row.artistTitle }, albumsOf)
        return out
    }
    let m = n
    if (has(m.artists, row.artist)) {
        const rest = loadedOf(albumsOf, row.artist).filter((x) => x.id !== row.album)
            .map((x) => ({ id: x.id, title: x.title, artist: row.artist }))
        m = { artists: without(m.artists, (x) => x.id === row.artist), albums: m.albums.concat(rest), songs: m.songs }
        m = { artists: m.artists, albums: m.albums.concat([{ id: row.album, title: row.albumTitle || "", artist: row.artist }]), songs: m.songs }
    }
    if (has(m.albums, row.album)) {
        const rest = loadedOf(songsOf, row.album).filter((x) => x.id !== row.id)
            .map((x) => ({ id: x.id, title: x.title, album: row.album, artist: row.artist }))
        return { artists: m.artists, albums: without(m.albums, (x) => x.id === row.album), songs: m.songs.concat(rest) }
    }
    return { artists: m.artists, albums: m.albums, songs: without(m.songs, (x) => x.id === row.id) }
}

function rows(artists, albumsOf, songsOf, open, query, c, whole) {
    const n = whole ? { artists: arr(artists).map((a) => ({ id: a.id })), albums: [], songs: [] } : norm(c)
    const q = String(query || "").trim().toLowerCase()
    const hit = (t) => !q || String(t).toLowerCase().indexOf(q) >= 0
    const isOpen = (k) => !!(open && open[k])
    const out = []
    for (const a of arr(artists)) {
        const albums = albumsOf ? albumsOf[a.id] : undefined
        const own = hit(a.title)
        const shownAlbums = []
        for (const al of loadedOf(albumsOf, a.id)) {
            const songs = songsOf ? songsOf[al.id] : undefined
            const alOwn = own || hit(al.title)
            const matching = alOwn ? loadedOf(songsOf, al.id) : loadedOf(songsOf, al.id).filter((s) => hit(s.title))
            if (!alOwn && !matching.length) continue
            shownAlbums.push({ al: al, songs: songs, matching: matching, forced: !alOwn })
        }
        if (!own && !shownAlbums.length) continue
        const shown = isOpen("artist:" + a.id) || (!own && shownAlbums.length > 0)
        out.push({ kind: "artist", id: a.id, title: a.title, depth: 0, state: artistState(n, a.id), open: shown,
                   loading: shown && albums === "loading" })
        if (!shown) continue
        for (const s of shownAlbums) {
            const al = s.al
            const alShown = isOpen("album:" + al.id) || s.forced
            out.push({ kind: "album", id: al.id, title: al.title, artist: a.id, artistTitle: a.title, depth: 1,
                       state: albumState(n, al.id, a.id), open: alShown, loading: alShown && s.songs === "loading" })
            if (alShown) for (const so of s.matching)
                out.push({ kind: "song", id: so.id, title: so.title, album: al.id, albumTitle: al.title, artist: a.id,
                           artistTitle: a.title, depth: 2, state: songState(n, so.id, al.id, a.id) })
        }
    }
    return out
}

function flat(r) {
    return { key: r.kind + ":" + r.id, kind: r.kind, rid: r.id, title: r.title, artist: r.artist || "",
             artistTitle: r.artistTitle || "", album: r.album || "", albumTitle: r.albumTitle || "", depth: r.depth || 0,
             state: r.state || "off", open: r.open === true, loading: r.loading === true }
}

function sync(model, rows) {
    const next = arr(rows).map(flat)
    const want = {}
    for (const r of next) want[r.key] = true
    for (let i = model.count - 1; i >= 0; i--) if (!want[model.get(i).key]) model.remove(i)
    for (let i = 0; i < next.length; i++) {
        const r = next[i]
        if (i >= model.count || model.get(i).key !== r.key) {
            let j = -1
            for (let x = i + 1; x < model.count; x++) if (model.get(x).key === r.key) { j = x; break }
            if (j < 0) { model.insert(i, r); continue }
            model.move(j, i, 1)
        }
        const had = model.get(i)
        for (const k of ["title", "state", "open", "loading"]) if (had[k] !== r[k]) model.setProperty(i, k, r[k])
    }
}

function modeOf(stored, chosen, addNew, held) {
    if (stored === "all" || stored === "chosen" || stored === "none") return stored
    if (count(chosen) > 0) return "chosen"
    return addNew || Number(held) > 0 ? "all" : "none"
}

function allOn(mode) { return mode === "all" }
function modeFor(on) { return on ? "all" : "chosen" }

function applied(stored, draft) {
    const st = stored || {}, d = draft || {}
    const was = { mode: st.mode || "none", chosen: count(st.chosen) ? norm(st.chosen) : null,
                  libraries: st.libraries === undefined ? null : st.libraries }
    const chosen = "chosen" in d ? (count(d.chosen) ? norm(d.chosen) : null) : was.chosen
    const picked = "libMode" in d ? d.libMode : was.mode
    const mode = picked === "chosen" && !count(chosen) ? "none" : picked
    const libraries = "libraries" in d ? d.libraries : was.libraries
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const changed = { mode: mode !== was.mode, chosen: !same(chosen, was.chosen), libraries: !same(libraries, was.libraries) }
    const run = mode !== "none" && (changed.mode || changed.libraries || (mode === "chosen" && changed.chosen))
    return { mode: mode, chosen: chosen, libraries: libraries, changed: changed, run: run }
}

function libraryRows(all, picked) {
    const list = arr(all), ids = picked === null || picked === undefined ? null : arr(picked).map((x) => x.id)
    const on = list.filter((l) => !ids || ids.indexOf(l.id) >= 0)
    return list.map((l) => {
        const checked = !ids || ids.indexOf(l.id) >= 0
        return { id: l.id, title: l.title, checked: checked, last: checked && on.length === 1 }
    })
}

function toggleLibrary(all, picked, id) {
    const rows = libraryRows(all, picked)
    const next = rows.filter((r) => r.id === id ? !r.checked || r.last : r.checked)
    if (next.length === rows.length) return null
    return next.map((r) => ({ id: r.id, title: r.title }))
}

function libraryIds(picked) {
    return picked === null || picked === undefined ? null : arr(picked).map((x) => x.id)
}
