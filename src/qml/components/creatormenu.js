.pragma library

function list(v) {
    if (!v) return []
    if (typeof v === "string") return v.length ? v.split("\n") : []
    const out = []
    for (let i = 0; i < v.length; i++) out.push(String(v[i]))
    return out
}

function creatorsOf(t) {
    if (!t) return []
    const ids = list(t.artistIds), names = list(t.artists)
    const out = []
    if (ids.length && ids.length === names.length) {
        for (let i = 0; i < ids.length; i++)
            if (/^UC[\w-]{22}$/.test(ids[i]) && !out.some((c) => c.id === ids[i])) out.push({ id: ids[i], name: names[i] })
        if (out.length) return out
    }
    const id = t.channelId || ""
    if (/^UC[\w-]{22}$/.test(id)) out.push({ id: id, name: t.channelName || t.channel || "" })
    return out
}

function unresolvedOf(t) {
    if (!t || creatorsOf(t).length) return null
    const src = String(t.source || "youtube"), id = String(t.id || "")
    if (src !== "youtube" || !/^[\w-]{11}$/.test(id)) return null
    return { id: "", videoId: id, name: t.channelName || t.channel || list(t.artists)[0] || t.artist || "" }
}

function outsideYoutube(t) {
    const src = String(t.source || "youtube")
    return src !== "youtube" || String(t.id || "").startsWith("local-")
}

function artistsOf(t) {
    if (!t || !outsideYoutube(t) || creatorsOf(t).length) return []
    const names = list(t.artists), ids = list(t.artistIds)
    const out = []
    for (let i = 0; i < names.length; i++) {
        const id = ids.length === names.length ? ids[i] : ""
        const owner = /^artist:[^:]+:./.test(id) ? id : ""
        if (names[i] && !out.some((a) => a.name === names[i] && a.owner === owner))
            out.push({ artist: true, id: "", owner: owner, name: names[i] })
    }
    if (out.length) return out
    const name = t.channelName || t.channel || t.artist || ""
    return name ? [{ artist: true, id: "", owner: "", name: name }] : []
}

function firstCreator(t) {
    const cs = creatorsOf(t)
    return cs.length ? cs[0] : null
}

function isSubscribed(store, c) {
    const st = store && c ? store.stateOf(c.id, []) : null
    if (st && !st.subscribed && !st.hidden && typeof store.learn === "function") store.learn([c.id])
    return !!(st && st.subscribed)
}

function toggleSubscription(store, c) {
    if (!store || !c) return
    if (isSubscribed(store, c)) store.unsubscribe(c)
    else store.subscribe(c)
}

function creatorActs(t, store, nav, panel) {
    const cs = creatorsOf(t)
    if (!cs.length) {
        const u = unresolvedOf(t)
        if (u) return nav ? [{ label: "Go to channel", rule: true, act: () => nav.openCreator(u) }] : []
        const as = artistsOf(t)
        if (!as.length || !nav) return []
        if (as.length === 1) return [{ label: "Go to artist", rule: true, act: () => nav.openCreator(as[0]) }]
        return panel ? [{ label: "Go to artist", sub: true, rule: true, act: (gx, gy) => panel(gx, gy, as) }] : []
    }
    const acts = []
    if (cs.length > 1) {
        if (panel && nav)
            acts.push({ label: "Go to channel", sub: true, act: (gx, gy) => panel(gx, gy, cs) })
    } else {
        const c = cs[0]
        if (nav) acts.push({ label: "Go to channel", act: () => nav.openCreator(c) })
        if (store) {
            if (isSubscribed(store, c)) acts.push({ label: "Unsubscribe", act: () => store.unsubscribe(c) })
            else acts.push({ label: "Subscribe", act: () => store.subscribe(c) })
        }
    }
    if (acts.length) acts[0] = Object.assign({ rule: true }, acts[0])
    return acts
}
