.pragma library

const KINDS = [["notInterested", "Not interested"], ["dontRecommend", "Don't recommend channel"]]

function encode(fb) {
    return fb && (fb.notInterested || fb.dontRecommend) ? JSON.stringify(fb) : ""
}

function decode(v) {
    if (!v) return null
    if (typeof v !== "string") return v
    try { return JSON.parse(v) } catch (e) { return null }
}

function entries(v) {
    const fb = decode(v)
    const out = []
    if (!fb) return out
    for (const [kind, label] of KINDS) {
        const a = fb[kind]
        if (a && a.token) out.push({ kind: kind, label: label, token: a.token,
                                     undo: a.undo || "", notice: a.notice || "Video removed" })
    }
    return out
}

function menuActs(v, send) {
    return entries(v).map((e, i) => ({ label: e.label, rule: i === 0, act: () => send(e) }))
}

function withNotice(map, key, notice, undo) {
    const next = Object.assign({}, map)
    if (notice) next[key] = { notice: notice, undo: undo || "" }
    else delete next[key]
    return next
}
