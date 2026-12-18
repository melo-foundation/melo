.pragma library

function rowKey(rootId, path) { return rootId + ":" + JSON.stringify(path) }

function isStack(item) { return !!item && (item.type === "panel" || Array.isArray(item.items)) }

function stackName(item) {
    const n = item && typeof item.name === "string" ? item.name : ""
    return n.length ? n : item && item.dir === "down" ? "Column" : "Row"
}

var KEY_GLYPHS = { play: ["play", "pause"], playdisc: ["play", "pause"], prev: ["prev"], next: ["next"] }
function glyphsOf(item, names) {
    if (!item || isStack(item)) return []
    let g = KEY_GLYPHS[item.type]
    if (!g && item.type === "button") {
        const id = String(item.id || "").split("#")[0]
        g = id === "library" ? ["plus", "check"] : id === "repeat" ? ["repeat", "repeatOne"] : [id]
    }
    return (g || []).filter(n => (names || []).indexOf(n) >= 0)
}
function glyphKey(itemKey, name) { return itemKey + "/" + name }
function glyphLabel(name) {
    const s = String(name).replace(/([A-Z])/g, " $1").toLowerCase()
    return s.charAt(0).toUpperCase() + s.slice(1) + " glyph"
}

function rows(roots, open, labelOf, glyphsOf) {
    const out = [], o = open || {}
    const visit = (rootId, item, path, depth, hidden) => {
        const key = rowKey(rootId, path), box = isStack(item), kids = box ? (item.items || []) : []
        const glyphs = !box && glyphsOf ? glyphsOf(item) : []
        const n = box ? kids.length : glyphs.length
        const isOpen = n > 0 && o[key] === true
        const hid = hidden || item.hidden === true
        out.push({ key: key, root: rootId, path: path, depth: depth, label: box ? stackName(item) : String(labelOf(item)),
                   box: box, kids: n, open: isOpen, hidden: hid, hides: item.hidden === true, glyph: "" })
        if (isOpen && box) for (let i = 0; i < kids.length; ++i) if (kids[i]) visit(rootId, kids[i], path.concat([i]), depth + 1, hid)
        if (isOpen && !box) for (const g of glyphs)
            out.push({ key: glyphKey(key, g), root: rootId, path: path, depth: depth + 1, label: glyphLabel(g),
                       box: false, kids: 0, open: false, hidden: hid, hides: false, glyph: g })
    }
    for (const r of roots || []) {
        if (!r || !r.doc) continue
        const key = rowKey(r.id, []), kids = r.doc.items || []
        const isOpen = o[key] !== false
        out.push({ key: key, root: r.id, path: [], depth: 0, label: String(r.label), box: true, kids: kids.length,
                   open: isOpen, hidden: false, hides: false, glyph: "" })
        if (isOpen) for (let i = 0; i < kids.length; ++i) if (kids[i]) visit(r.id, kids[i], [i], 1, false)
    }
    return out
}

function reveal(open, rootId, path, self) {
    const was = open || {}, keys = [rowKey(rootId, [])]
    const n = (path || []).length + (self === true ? 1 : 0)
    for (let i = 1; i < n; ++i) keys.push(rowKey(rootId, path.slice(0, i)))
    const shut = keys.filter((k, i) => i === 0 ? was[k] === false : was[k] !== true)
    if (!shut.length) return open
    const o = Object.assign({}, was)
    for (const k of shut) o[k] = true
    return o
}

const ROW_ROLES = ["root", "depth", "label", "box", "kids", "open", "hidden", "hides", "glyph"]
function rowEntry(r) {
    const e = { key: r.key }
    for (const n of ROW_ROLES) e[n] = r[n]
    return e
}
function syncRows(model, list) {
    for (let i = 0; i < list.length; ++i) {
        const r = list[i]
        let j = -1
        for (let m = i; m < model.count; ++m) if (model.get(m).key === r.key) { j = m; break }
        if (j < 0) { model.insert(i, rowEntry(r)); continue }
        if (j > i) model.move(j, i, 1)
        const cur = model.get(i)
        for (const n of ROW_ROLES) if (cur[n] !== r[n]) model.setProperty(i, n, r[n])
    }
    if (model.count > list.length) model.remove(list.length, model.count - list.length)
}

function zone(y, h, box) {
    if (y < 0.2 * h) return "above"
    if (y >= 0.8 * h) return "below"
    return box ? "inside" : y < h / 2 ? "above" : "below"
}

function under(p, q) { return p.length >= q.length && q.every((v, i) => v === p[i]) }

function dropAt(from, to, zone, kids) {
    if (!from || !to || from.root !== to.root || to.glyph) return null
    const fp = from.path, tp = to.path || []
    if (fp && under(tp, fp)) return null
    if (zone === "inside") return to.box === false ? null : { path: tp, i: kids }
    if (!tp.length) return null
    const parent = tp.slice(0, -1)
    let i = tp[tp.length - 1] + (zone === "below" ? 1 : 0)
    if (fp && fp.length && JSON.stringify(fp.slice(0, -1)) === JSON.stringify(parent) && fp[fp.length - 1] < i) --i
    return { path: parent, i: i }
}

function stackPaths(root) {
    const m = new Map()
    const go = (it, p) => { if (!it || typeof it !== "object") return; if (p.length && isStack(it)) m.set(it, p); (it.items || []).forEach((c, i) => go(c, p.concat([i]))) }
    go(root, [])
    return m
}

function pathsMoved(before, root) {
    const now = stackPaths(root), out = {}
    for (const [it, p] of before) if (now.has(it)) out[JSON.stringify(p)] = now.get(it)
    return out
}

function remapOpen(open, rootId, from, put, moved) {
    const o = open || {}, out = {}, pre = rootId + ":"
    for (const k in o) {
        if (k.indexOf(pre) !== 0) { out[k] = o[k]; continue }
        const q = JSON.parse(k.slice(pre.length))
        const to = !q.length ? q : from && put && under(q, from) ? put.concat(q.slice(from.length)) : (moved || {})[JSON.stringify(q)]
        if (to) out[rowKey(rootId, to)] = o[k]
    }
    return out
}

function canon(v) {
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]"
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}"
    return JSON.stringify(v === undefined ? null : v)
}
function memoKey(root) { return root.id + "|" + canon(root.doc) }
function marksOf(open, rootId) {
    const o = open || {}, out = {}, pre = rootId + ":"
    for (const k in o) if (k.indexOf(pre) === 0) out[k] = o[k]
    return out
}
function remember(memo, roots, open, slot, pick) {
    for (const r of roots || []) {
        const k = memoKey(r)
        memo.delete(k)
        memo.set(k, { marks: marksOf(open, r.id), pick: r.id === slot ? pick || "" : null })
    }
    while (memo.size > 200) memo.delete(memo.keys().next().value)
}
function recall(memo, roots, open) {
    const o = open || {}
    let out = null
    for (const r of roots || []) {
        const m = memo.get(memoKey(r))
        if (!m) continue
        if (!out) out = Object.assign({}, o)
        for (const k in out) if (k.indexOf(r.id + ":") === 0) delete out[k]
        Object.assign(out, m.marks)
    }
    return out && canon(out) !== canon(o) ? out : open
}
function recallPick(memo, roots, slot) {
    const r = (roots || []).find(x => x.id === slot), m = r ? memo.get(memoKey(r)) : null
    return m && typeof m.pick === "string" ? m.pick : null
}

function addAt(row) {
    if (!row) return null
    const p = row.path || []
    if (!p.length || row.box) return { path: p, i: row.kids }
    return { path: p.slice(0, -1), i: p[p.length - 1] + 1 }
}

function menuFor(row, rows, own) {
    if (!row) return []
    if (row.glyph) return own ? ["import", "builtin"] : ["import"]
    const isRoot = !(row.path || []).length, out = []
    if (!isRoot && row.box) out.push("rename")
    if (!isRoot) out.push(row.hides ? "show" : "hide")
    out.push("add")
    if (rows) out.push("row")
    if (!isRoot) out.push("remove")
    return out
}
var MENU_GROUPS = { import: 0, builtin: 0, rename: 1, hide: 1, show: 1, add: 2, row: 2, remove: 3 }
