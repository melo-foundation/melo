.pragma library

// The Layers tree: rows from layout documents, one root per document. Reads
// documents only, never the item tree, so a page joins by adding a root.

// a row's key: its root and its path there
function rowKey(rootId, path) { return rootId + ":" + JSON.stringify(path) }

function isStack(item) { return !!item && (item.type === "panel" || Array.isArray(item.items)) }

// a stack's name: its own, else what it runs as
function stackName(item) {
    const n = item && typeof item.name === "string" ? item.name : ""
    return n.length ? n : item && item.dir === "down" ? "Column" : "Row"
}

// The glyphs a bar item draws, by Theme.glyphNames name: a key's states, a button's id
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
// a glyph row's key: its item's, then the glyph
function glyphKey(itemKey, name) { return itemKey + "/" + name }
// "layoutList" -> "Layout list glyph"
function glyphLabel(name) {
    const s = String(name).replace(/([A-Z])/g, " $1").toLowerCase()
    return s.charAt(0).toUpperCase() + s.slice(1) + " glyph"
}

// Every shown row, depth first: a root is open unless open[key] is false, a
// stack only when open[key] is true; an item hidden greys all under it.
// `glyphsOf(item)`: an item's glyphs, its children while it is open; none without it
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

// `open` with the root and every stack above `path` open: the row at `path`
// shows; `self`: its own children too. `open` itself when they all are
function reveal(open, rootId, path, self) {
    const was = open || {}, keys = [rowKey(rootId, [])]
    const n = (path || []).length + (self === true ? 1 : 0)
    for (let i = 1; i < n; ++i) keys.push(rowKey(rootId, path.slice(0, i)))
    // a root is open unless marked false, a stack only when marked true
    const shut = keys.filter((k, i) => i === 0 ? was[k] === false : was[k] !== true)
    if (!shut.length) return open
    const o = Object.assign({}, was)
    for (const k of shut) o[k] = true
    return o
}

// a row's fields a ListModel holds; its key and path are read from the list
const ROW_ROLES = ["root", "depth", "label", "box", "kids", "open", "hidden", "hides", "glyph"]
function rowEntry(r) {
    const e = { key: r.key }
    for (const n of ROW_ROLES) e[n] = r[n]
    return e
}
// `model` (a ListModel) made `list` (rows) by key: a kept row is moved and
// its changed fields set, never rebuilt; only new rows are inserted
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

// Where a pointer `y` down a row `h` tall drops: the top and bottom fifths
// beside it, a stack's middle inside it, anything else's halves beside it (Penpot's tree)
function zone(y, h, box) {
    if (y < 0.2 * h) return "above"
    if (y >= 0.8 * h) return "below"
    return box ? "inside" : y < h / 2 ? "above" : "below"
}

function under(p, q) { return p.length >= q.length && q.every((v, i) => v === p[i]) }

// The place a row dragged from `from` takes at `zone` of row `to`, as
// stackedit.js moveItem reads it ({ path, i }), or null: never another root,
// never into itself or onto a glyph, a root only inside. `kids`: `to`'s children. `from.path`
// null: from the shelf.
function dropAt(from, to, zone, kids) {
    if (!from || !to || from.root !== to.root || to.glyph) return null
    const fp = from.path, tp = to.path || []
    if (fp && under(tp, fp)) return null
    if (zone === "inside") return to.box === false ? null : { path: tp, i: kids }
    if (!tp.length) return null
    const parent = tp.slice(0, -1)
    let i = tp[tp.length - 1] + (zone === "below" ? 1 : 0)
    // in its own container, the places past it count without it
    if (fp && fp.length && JSON.stringify(fp.slice(0, -1)) === JSON.stringify(parent) && fp[fp.length - 1] < i) --i
    return { path: parent, i: i }
}

// Every stack in a document by its object, with its path: taken before an
// edit that moves items in place, read again after it (pathsMoved)
function stackPaths(root) {
    const m = new Map()
    const go = (it, p) => { if (!it || typeof it !== "object") return; if (p.length && isStack(it)) m.set(it, p); (it.items || []).forEach((c, i) => go(c, p.concat([i]))) }
    go(root, [])
    return m
}

// { old path key: new path } of each stack in `before` (stackPaths) still in `root`
function pathsMoved(before, root) {
    const now = stackPaths(root), out = {}
    for (const [it, p] of before) if (now.has(it)) out[JSON.stringify(p)] = now.get(it)
    return out
}

// `open` with `rootId`'s marks following an edit: the moved item's from `from`
// to `put`, every other stack by `moved` (pathsMoved); a stack gone takes its mark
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

// The marks and the pick kept by document in `memo` (a Map): remembered at each
// undo step, recalled after an Undo or Redo; the newest 200 documents are kept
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
// `pick`: the pick key under the root `slot`
function remember(memo, roots, open, slot, pick) {
    for (const r of roots || []) {
        const k = memoKey(r)
        memo.delete(k)
        memo.set(k, { marks: marksOf(open, r.id), pick: r.id === slot ? pick || "" : null })
    }
    while (memo.size > 200) memo.delete(memo.keys().next().value)
}
// `open` with each root's marks as remembered for its document; `open` itself when that changes nothing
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
// the pick remembered under `slot` for its document; null for none remembered
function recallPick(memo, roots, slot) {
    const r = (roots || []).find(x => x.id === slot), m = r ? memo.get(memoKey(r)) : null
    return m && typeof m.pick === "string" ? m.pick : null
}

// Where Add puts an element for a row, as dropAt gives it: inside a stack or a
// root at its end, after an item in its own stack
function addAt(row) {
    if (!row) return null
    const p = row.path || []
    if (!p.length || row.box) return { path: p, i: row.kids }
    return { path: p.slice(0, -1), i: p[p.length - 1] + 1 }
}

// A row's menu, by entry: what makes no sense for it is left out. `rows`: the
// bar takes a new row (stackedit.js rowAfter not null); `own`: a glyph row's
// glyph is the theme's own, as the Glyphs panel's cell menu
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
// the menu's groups, a hairline between each
var MENU_GROUPS = { import: 0, builtin: 0, rename: 1, hide: 1, show: 1, add: 2, row: 2, remove: 3 }
