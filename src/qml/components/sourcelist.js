.pragma library

function arr(s) {
    if (!s || typeof s === "string" || typeof s.length !== "number") return []
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s[i])
    return out
}
function items(f) { return arr(f && f.items) }
function titleKey(f) { const i = items(f); return i.length ? i[0].key : "" }

function picksFolder(f) { const i = items(f); return i.length === 1 && i[0].pick === "folder" }

function rows(f, list, states, checking) {
    const k = titleKey(f)
    return arr(list).map((e) => {
        const st = (states || {})[e.key]
        return { key: e.key, title: String(e[k] || ""),
                 value: st ? String(st.value || "") : checking ? "Reading…" : "",
                 error: st ? String(st.error || "") : "" }
    })
}

function entryRows(f) { return items(f).slice(1) }

function removed(list, key) { return arr(list).filter((e) => e.key !== key) }
function added(list, entry) {
    const k = Object.keys(entry)[0]
    if (arr(list).some((e) => e[k] === entry[k])) return arr(list)
    return arr(list).concat([entry])
}
function edited(list, key, item, value) {
    return arr(list).map((e) => {
        if (e.key !== key) return e
        const out = Object.assign({}, e)
        out[item] = value
        return out
    })
}

function pageRows(p, from) {
    if (!p) return { about: false, author: false, uninstall: false, name: false, settings: false, quality: false, library: false,
                     copies: false }
    const plugin = from !== "sources" && p.builtin !== true, multi = p.multiInstance === true
    const own = from === "sources" || !multi
    return {
        about: plugin,
        author: plugin && !!p.author && p.author !== "melo",
        uninstall: plugin && p.bundled !== true,
        name: from === "sources" && multi,
        settings: own,
        quality: own && p.builtin !== true && p.listsQuality !== true && arr(p.sourceRoles).indexOf("stream") >= 0,
        library: from === "sources" && arr(p.sourceRoles).indexOf("library") >= 0,
        copies: plugin && multi,
    }
}

function gapBefore(index) { return index > 0 }
