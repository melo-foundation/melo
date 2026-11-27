.pragma library

// The creator entries every track, card, queue row and Now Playing menu ends
// with: Go to channel, and Subscribe or Unsubscribe as the current identity
// stands; several channels share one Go to channel row and its panel. One
// helper, so the menus cannot drift apart. Subscribe needs a channel id; a
// YouTube video without one has Go to channel alone, and the page finds it.
//
// store: Subscriptions (stateOf(id, otherIds), subscribe(ch), unsubscribe(ch))
// nav:   CreatorNav (openCreator(ref))

function list(v) {
    if (!v) return []
    if (typeof v === "string") return v.length ? v.split("\n") : []
    const out = []
    for (let i = 0; i < v.length; i++) out.push(String(v[i]))
    return out
}

// [{ id, name }]: one per linked artist, else the uploader's channel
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

// a YouTube video with no channel id yet: { videoId, name }, its channel found when opened
function unresolvedOf(t) {
    if (!t || creatorsOf(t).length) return null
    const src = String(t.source || "youtube"), id = String(t.id || "")
    if (src !== "youtube" || !/^[\w-]{11}$/.test(id)) return null
    return { id: "", videoId: id, name: t.channelName || t.channel || list(t.artists)[0] || t.artist || "" }
}

// the creator one press acts on: a track with several artists means its first
function firstCreator(t) {
    const cs = creatorsOf(t)
    return cs.length ? cs[0] : null
}

// a creator no row names is looked up once, so the next open reads right
function isSubscribed(store, c) {
    const st = store && c ? store.stateOf(c.id, []) : null
    if (st && !st.subscribed && !st.hidden && typeof store.learn === "function") store.learn([c.id])
    return !!(st && st.subscribed)
}

// subscribe or unsubscribe as the identity stands; the store follows the Subscribe setting
function toggleSubscription(store, c) {
    if (!store || !c) return
    if (isSubscribed(store, c)) store.unsubscribe(c)
    else store.subscribe(c)
}

// panel: (gx, gy, creators) opens the channel list beside the menu (ChannelFlyout)
function creatorActs(t, store, nav, panel) {
    const cs = creatorsOf(t)
    if (!cs.length) {
        const u = unresolvedOf(t)
        return u && nav ? [{ label: "Go to channel", rule: true, act: () => nav.openCreator(u) }] : []
    }
    const acts = []
    if (cs.length > 1) {
        // several channels: one row to a list of them, each with its own subscribe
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
