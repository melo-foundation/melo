.pragma library

// The creator entries every track, card, queue row and Now Playing menu ends
// with: Go to channel, and Subscribe or Unsubscribe as the current identity
// stands. One helper, so the menus cannot drift apart. Nothing shows until a
// channel id is known (the library backfill fills old entries in).
//
// store: Subscriptions (stateOf(id, otherIds), subscribe(ch), unsubscribe(ch))
// nav:   CreatorNav (available, openCreator(ref))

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

// the creator one press acts on: a track with several artists means its first
function firstCreator(t) {
    const cs = creatorsOf(t)
    return cs.length ? cs[0] : null
}

function isSubscribed(store, c) {
    const st = store && c ? store.stateOf(c.id, []) : null
    return !!(st && st.subscribed)
}

// subscribe or unsubscribe as the identity stands; the store follows the Subscribe setting
function toggleSubscription(store, c) {
    if (!store || !c) return
    if (isSubscribed(store, c)) store.unsubscribe(c)
    else store.subscribe(c)
}

function creatorActs(t, store, nav) {
    const cs = creatorsOf(t)
    if (!cs.length) return []
    const acts = []
    if (nav && nav.available) {
        if (cs.length === 1)
            acts.push({ label: "Go to channel", act: () => nav.openCreator(cs[0]) })
        else
            for (const c of cs) acts.push({ label: "Go to " + c.name, act: () => nav.openCreator(c) })
    }
    if (store) {
        const c = cs[0]
        const named = cs.length > 1
        if (isSubscribed(store, c))
            acts.push({ label: named ? "Unsubscribe from " + c.name : "Unsubscribe", act: () => store.unsubscribe(c) })
        else
            acts.push({ label: named ? "Subscribe to " + c.name : "Subscribe", act: () => store.subscribe(c) })
    }
    if (acts.length) acts[0] = Object.assign({ rule: true }, acts[0])
    return acts
}
