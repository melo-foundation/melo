.pragma library

const WAITING = 2

function plan(sources, answers, layout, melo) {
    const lists = sources.map((s) => {
        const a = answers[s]
        if (a === undefined || a === null)
            return Array.from({ length: WAITING }, (_, i) => ({ key: s + "#" + i, source: s, kind: "skeleton" }))
        if (a.error !== undefined) return [{ key: s + "#0", source: s, kind: "error", error: String(a.error) }]
        return (a.shelves || []).map((sh, i) => ({ key: s + "#" + i, source: s, kind: "shelf", shelf: sh }))
    })
    let body = []
    if (layout === "grouped") lists.forEach((l) => { body = body.concat(l) })
    else for (let i = 0; lists.some((l) => i < l.length); i++)
        lists.forEach((l) => { if (i < l.length) body.push(l[i]) })
    const own = (list, at) => (list || []).map((sh, i) => ({ key: "melo:" + at + i, source: "melo", kind: "shelf", shelf: sh }))
    return own(melo && melo.lead, "lead").concat(body).concat(own(melo && melo.tail, "tail"))
}

function apply(model, slots, changed) {
    const want = {}
    slots.forEach((s) => { want[s.key] = true })
    let j = 0
    for (let i = 0; i < slots.length; i++) {
        const k = slots[i].key
        while (j < model.count && model.get(j).key !== k && !want[model.get(j).key]) model.remove(j)
        if (j < model.count && model.get(j).key === k) {
            if (changed(k)) model.setProperty(j, "rev", model.get(j).rev + 1)
        } else model.insert(j, { key: k, rev: 0 })
        j++
    }
    while (model.count > j) model.remove(j)
}

function skeleton(cards) {
    const items = []
    for (let i = 0; i < cards; i++)
        items.push({ kind: "playlist", playlistId: "", videoId: "", title: "", description: "", channel: "", thumbnail: "", placeholder: true })
    return { title: "", placeholder: true, items: items }
}

function strapline(shelf, sourceName, unified) {
    const own = shelf.strapline || ""
    if (!unified || !sourceName) return own
    return own ? sourceName + " · " + own : sourceName
}

function errorLine(name, error) {
    const e = String(error || "")
    return !name || e.indexOf(name) >= 0 ? e : name + ": " + e
}
