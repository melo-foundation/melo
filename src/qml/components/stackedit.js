.pragma library

function isBox(item, path) { return path.length === 0 || (!!item && item.type === "panel") }

function itemAt(root, path) {
    let cur = root
    for (const i of path || []) {
        const items = cur && cur.items
        if (!Array.isArray(items) || i < 0 || i >= items.length) return null
        cur = items[i]
    }
    return cur || null
}
function boxAt(root, path) {
    const it = itemAt(root, path)
    return it && isBox(it, path || []) ? it : null
}
function within(path, ancestor) {
    const p = path || [], a = ancestor || []
    if (p.length < a.length) return false
    for (let i = 0; i < a.length; ++i) if (p[i] !== a[i]) return false
    return true
}

function flatItems(root, path) {
    const at = path || [], out = [{ path: at, item: root, isBox: isBox(root, at) }]
    if (out[0].isBox)
        (root.items || []).forEach((c, i) => { for (const e of flatItems(c, at.concat([i]))) out.push(e) })
    return out
}

function editRoot(doc, narrow) {
    return narrow && doc.variants && doc.variants[0] ? doc.variants[0] : doc
}

function lift(item) {
    const c = JSON.parse(JSON.stringify(item))
    delete c.centre
    return c
}

function moveItem(root, from, to, item, mark) {
    if (from && to && within(to.path, from)) return null
    const target = to ? boxAt(root, to.path) : null
    const fromBox = from && from.length ? boxAt(root, from.slice(0, -1)) : null
    const fi = from && from.length ? from[from.length - 1] : -1
    if ((to && !target) || (from && !(fromBox && fromBox.items && fi >= 0 && fi < fromBox.items.length))) return null
    const c = JSON.parse(JSON.stringify(item))
    if (from && fromBox !== target) delete c.centre
    if (from) {
        const items = fromBox.items
        const was = items[fi].centre === true
        items.splice(fi, 1)
        if (was && fromBox === target) c.centre = true
        else if (was && items.length) items[Math.min(fi, items.length - 1)].centre = true
    }
    if (!target) return null
    if (!Array.isArray(target.items)) target.items = []
    if (mark) c._drag = true
    const i = Math.max(0, Math.min(to.i, target.items.length))
    target.items.splice(i, 0, c)
    const tp = to.path.slice(), d = from ? from.length - 1 : -1
    if (from && tp.length > d && within(tp, from.slice(0, -1)) && tp[d] > fi) tp[d]--
    return tp.concat([i])
}

function fillUp(root, path, item) {
    let child = item
    for (let n = (path || []).length; n >= 1 && child; --n) {
        const b = boxAt(root, path.slice(0, n)), parent = boxAt(root, path.slice(0, n - 1))
        if (!b || !parent) return
        const axis = b.dir === "down" ? "height" : "width"
        if (child[axis] !== "fill") return
        if ((parent.dir === "down" ? "height" : "width") !== axis) return
        if (b[axis] !== "fill") {
            if (b[axis] !== undefined && b[axis] !== "fit") return
            b[axis] = "fill"
            if (child.weight > 0) b.weight = child.weight
        }
        child = b
    }
}

function setLength(root, path, key, v) {
    const it = itemAt(root, path)
    if (!it) return
    if (v === undefined) delete it[key]; else it[key] = v
    if (v === "fill" && path.length) fillUp(root, path.slice(0, -1), it)
}
function setDir(root, path, dir) {
    const b = boxAt(root, path)
    if (!b) return
    b.dir = dir
    for (const c of b.items || []) fillUp(root, path, c)
}

function otherDir(dir) { return dir === "down" ? "across" : "down" }
var PLACE_KEYS = ["gapBefore", "gapAfter", "centre", "hideUnder", "dropOrder", "replaces", "reach", "dy", "weight"]
var BOX_KEYS = ["gap", "align", "justify", "offset"]

function shelfStack(item, box) {
    if (!item || item.type !== "panel" || (item.items || []).length || !box) return item
    const c = JSON.parse(JSON.stringify(item))
    c.dir = otherDir(box.dir)
    return c
}

function wrapItem(root, path) {
    if (!path || !root) return null
    if (!path.length) {
        const dir = root.dir === "down" ? "down" : "across"
        const all = root.items || []
        const s = { type: "panel", dir: dir, items: all.filter(c => !(c && c.reach)) }
        for (const k of BOX_KEYS) if (root[k] !== undefined) { s[k] = root[k]; delete root[k] }
        root.dir = otherDir(dir)
        if (root.dir === "across") s.width = "fill"
        else root.justify = "centre"
        root.items = [s].concat(all.filter(c => c && c.reach))
        return [0]
    }
    const p = boxAt(root, path.slice(0, -1)), j = path[path.length - 1]
    if (!p || !Array.isArray(p.items) || j < 0 || j >= p.items.length) return null
    const it = p.items[j]
    const s = { type: "panel", dir: otherDir(p.dir), items: [it] }
    for (const k of PLACE_KEYS) if (it[k] !== undefined) { s[k] = it[k]; delete it[k] }
    for (const k of ["width", "height"]) if (it[k] === "fill") s[k] = "fill"
    p.items[j] = s
    return path.slice()
}

function unwrapItem(root, path) {
    if (!path || !path.length || !root) return null
    const pp = path.slice(0, -1), p = boxAt(root, pp), j = path[path.length - 1]
    const s = p && Array.isArray(p.items) ? p.items[j] : null
    if (!s || !isBox(s, path)) return null
    const kids = (s.items || []).slice()
    if (p.items.length === 1) {
        p.dir = s.dir === "down" ? "down" : "across"
        for (const k of BOX_KEYS) if (s[k] !== undefined) p[k] = s[k]; else delete p[k]
    } else if (kids.length) {
        if (s.gapBefore !== undefined && kids[0].gapBefore === undefined) kids[0].gapBefore = s.gapBefore
        if (s.gapAfter !== undefined && kids[kids.length - 1].gapAfter === undefined) kids[kids.length - 1].gapAfter = s.gapAfter
    }
    p.items.splice.apply(p.items, [j, 1].concat(kids))
    kids.forEach((c, k) => {
        fillUp(root, pp, c)
        for (const g of isBox(c, [0]) ? c.items || [] : []) fillUp(root, pp.concat([j + k]), g)
    })
    return kids.length ? pp.concat([j]) : null
}

function rowHost(root) {
    const items = (root && root.items) || []
    const edges = items.filter(c => c && c.reach === "bottom")
    if (items.length === edges.length && edges.length === 1) {
        const e = edges[0]
        return e.type === "panel" && e.height !== "fill" ? items.indexOf(e) : null
    }
    return -1
}
function rowAfter(root, path) {
    const k = rowHost(root)
    if (k === null) return null
    const hp = k >= 0 ? [k] : [], col = itemAt(root, hp), p = path || []
    if (!col || col.dir !== "down") return 1
    const n = (col.items || []).length
    return p.length > hp.length && within(p, hp) ? Math.min(p[hp.length] + 1, n) : n
}
function edgeColumn(it) { return { type: "panel", dir: "down", reach: "bottom", items: [it] } }
function isEdgeColumn(w) {
    return !!w && same(Object.keys(w).filter(k => k !== "_left" && w[k] !== undefined).sort(), ["dir", "items", "reach", "type"])
        && w.type === "panel" && w.dir === "down" && w.reach === "bottom"
        && (w.items || []).length === 1 && !!w.items[0] && w.items[0].reach === "bottom"
}

function dropItem(root, from, to, item, mark) {
    if (to && to.wrap !== undefined) {
        if (from && (!itemAt(root, from) || within(to.path, from))) return null
        const tp = to.path.slice(), d = from ? from.length - 1 : -1
        if (from && tp.length > d && within(tp, from.slice(0, -1)) && tp[d] > from[d]) tp[d]--
        if (from) moveItem(root, from, null, item)
        const b = boxAt(root, tp)
        if (!b || !Array.isArray(b.items) || to.i < 0 || to.i >= b.items.length) return null
        const s = wrapItem(root, tp.concat([to.i]))
        const c = JSON.parse(JSON.stringify(item))
        delete c.centre
        if (mark) c._drag = true
        const j = to.wrap ? 1 : 0
        itemAt(root, s).items.splice(j, 0, c)
        return s.concat([j])
    }
    const bare = !!item && item.type !== "panel" && (item.type || "spacer") !== "spacer"
    if (to && to.row) {
        if (from && !itemAt(root, from)) return null
        if (from) moveItem(root, from, null, item)
        const k = rowHost(root)
        if (k === null) return null
        let hp = []
        if (k >= 0) {
            hp = [k]
            if (root.items[k].dir !== "down") root.items[k] = edgeColumn(root.items[k])
        } else if (root.dir !== "down") {
            const flow = (root.items || []).filter(c => !(c && c.reach))
            if (!flow.length) return moveItem(root, null, { path: [], i: 0 }, item, mark)
            wrapItem(root, [])
        }
        const host = itemAt(root, hp)
        const c = JSON.parse(JSON.stringify(item))
        delete c.centre
        if (mark) c._drag = true
        let i = to.rowAt !== undefined ? Math.max(0, Math.min(to.rowAt, host.items.length)) : to.i > 0 ? host.items.length : 0
        while (i > 0 && !hp.length && host.items[i - 1] && host.items[i - 1].reach === "bottom") i--
        host.items.splice(i, 0, bare ? { type: "panel", dir: "across", items: [c] } : c)
        return hp.concat(bare ? [i, 0] : [i])
    }
    const hk = rowHost(root), hp = hk !== null && hk >= 0 ? [hk] : [], col = boxAt(root, hp)
    if (to && JSON.stringify(to.path) === JSON.stringify(hp) && col && col.dir === "down" && bare
            && !(from && from.length === hp.length + 1 && within(from, hp))) {
        const c = JSON.parse(JSON.stringify(item))
        delete c.centre
        if (mark) c._drag = true
        const put = moveItem(root, from, to, { type: "panel", dir: "across", items: [c] })
        return put ? put.concat([0]) : null
    }
    return moveItem(root, from, to, item, mark)
}

function same(a, b) {
    if (a === b) return true
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false
    const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined)
    return ka.length === kb.length && ka.every(k => same(a[k], b[k]))
}
function plainRow(c) { return !!c && c.type === "panel" && c.dir !== "down" && !c.look }
function dropEmptyRows(root, path) {
    const unmark = (it) => { if (!it || typeof it !== "object") return; delete it._left; for (const c of it.items || []) unmark(c) }
    let p = path ? path.slice() : path, gone = false
    const hk = rowHost(root), colPath = hk === null ? null : hk >= 0 ? [hk] : []
    const colOf = () => { const c = colPath ? boxAt(root, colPath) : null; return c && c.dir === "down" ? c : null }
    const lone = (it, at) => {
        ;(it.items || []).forEach((c, i) => { if (c && c.type === "panel") lone(c, at.concat([i])) })
        ;(it.items || []).forEach((s, i) => {
            if (!(s && s._left && s.type === "panel" && (s.items || []).length === 1)) return
            if (it === colOf() && plainRow(s)) return
            const c = JSON.parse(JSON.stringify(s.items[0]))
            for (const k of PLACE_KEYS) if (s[k] !== undefined) c[k] = s[k]
            const again = { dir: it.dir, items: [JSON.parse(JSON.stringify(c))] }
            wrapItem(again, [0])
            const was = JSON.parse(JSON.stringify(s))
            delete was._left
            if (!same(again.items[0], was)) return
            it.items[i] = c
            const q = at.concat([i])
            if (p && p.length > q.length && within(p, q)) p = q.concat(p.slice(q.length + 1))
        })
    }
    lone(root, [])
    const col = colOf()
    if (col && Array.isArray(col.items)) {
        const n = colPath.length
        for (let i = col.items.length - 1; i >= 0; --i) {
            const c = col.items[i]
            if (!(c && c._left && plainRow(c) && !(c.items || []).length)) continue
            col.items.splice(i, 1)
            gone = true
            if (p && p.length > n && within(p, colPath)) { if (p[n] === i) p = null; else if (p[n] > i) p[n]-- }
        }
    }
    unmark(root)
    if (colPath && colPath.length) {
        if (isEdgeColumn(root.items[hk])) {
            root.items[hk] = root.items[hk].items[0]
            if (p && p.length > 1 && p[0] === hk) p = [hk].concat(p.slice(2))
        }
        return p
    }
    if (!gone) return p
    const flow = root.items.filter(c => !(c && c.reach))
    if (flow.length !== 1 || root.items[0] !== flow[0] || !plainRow(flow[0])) return p
    const bar = JSON.parse(JSON.stringify(root)), s = bar.items[0], n = (s.items || []).length
    bar.dir = s.dir === "down" ? "down" : "across"
    for (const k of BOX_KEYS) if (s[k] !== undefined) bar[k] = s[k]; else delete bar[k]
    bar.items = (s.items || []).concat(bar.items.slice(1))
    const again = JSON.parse(JSON.stringify(bar))
    wrapItem(again, [])
    if (!same(again, root)) return p
    for (const k of Object.keys(root)) delete root[k]
    Object.assign(root, bar)
    if (p && p.length) p = p[0] === 0 ? p.slice(1) : [p[0] - 1 + n].concat(p.slice(1))
    return p
}

function contains(rect, px, py) {
    return rect !== null && rect !== undefined
        && px >= rect.x && px < rect.x + rect.width && py >= rect.y && py < rect.y + rect.height
}
function area(r) { return Math.round(r.width * r.height) }

function boxesOf(flat, rectOf, padOf) {
    const out = []
    for (const e of flat) {
        const r = e.isBox ? rectOf(e.path) : null
        if (!r) continue
        const items = e.item.items || []
        out.push({ path: e.path, dir: e.item.dir === "down" ? "down" : "across", rect: r,
                   kids: items.map((c, i) => rectOf(e.path.concat([i])) || null),
                   edges: items.map(c => !e.path.length && !!c && c.reach === "bottom"), pad: padOf(e.path) || {},
                   host: e.path.length ? undefined : rowHost(e.item) })
    }
    return out
}

function innerOf(b) {
    const p = b.pad || {}, r = b.rect
    return { x: r.x + (p.left || 0), y: r.y + (p.top || 0),
             width: Math.max(0, r.width - (p.left || 0) - (p.right || 0)),
             height: Math.max(0, r.height - (p.top || 0) - (p.bottom || 0)) }
}
function ownIn(b, from) {
    return from && from.length === b.path.length + 1 && within(from, b.path) ? from[from.length - 1] : -1
}
function shut(b, from) {
    const own = ownIn(b, from), n = innerOf(b)
    return (b.edges || []).some((e, c) => {
        const k = e && c !== own ? b.kids[c] : null
        return !!k && k.x <= n.x && k.y <= n.y && k.x + k.width >= n.x + n.width && k.y + k.height >= n.y + n.height
    })
}
function dropPlaces(boxes, from) {
    const out = []
    for (const b of boxes || []) {
        if (!b.rect || (from && within(b.path, from)) || shut(b, from)) continue
        const n = (b.kids || []).length - (ownIn(b, from) >= 0 ? 1 : 0)
        for (let i = 0; i <= n; ++i) out.push({ path: b.path, i: i })
    }
    return out
}

function gapsOf(box, from) {
    const across = box.dir !== "down", inner = innerOf(box)
    const s0 = across ? inner.x : inner.y, s1 = s0 + (across ? inner.width : inner.height)
    const own = ownIn(box, from)
    const gaps = []
    let k = 0, prevEnd = null
    ;(box.kids || []).forEach((kr, c) => {
        if (c === own) return
        const shown = kr && (across ? kr.width : kr.height) > 0
        if (shown) {
            const a = across ? kr.x : kr.y, e = a + (across ? kr.width : kr.height)
            gaps.push({ i: k, at: prevEnd === null ? Math.max(s0, a - 4) : (prevEnd + a) / 2 })
            prevEnd = e
        }
        k++
    })
    gaps.push({ i: k, at: prevEnd === null ? s0 : Math.min(s1, prevEnd + 4) })
    if (prevEnd === null) gaps[0].i = 0
    return { gaps: gaps, across: across, inner: inner, s0: s0, s1: s1 }
}
function placeAt(box, info, i, at) {
    const v = Math.max(info.s0, Math.min(at - 1, info.s1 - 2)), n = info.inner
    const line = info.across ? { x: v, y: n.y, width: 2, height: n.height }
                             : { x: n.x, y: v, width: n.width, height: 2 }
    return { path: box.path, i: i, line: line, rect: box.rect }
}

function stepOut(ok, box, px, py, from, zone) {
    const byPath = {}
    for (const b of ok) byPath[JSON.stringify(b.path)] = b
    const cands = []
    const along = box.dir !== "down", mine = ownIn(box, from)
    ;(box.kids || []).forEach((k, c) => {
        const kb = byPath[JSON.stringify(box.path.concat([c]))]
        if (!k || c === mine || (box.edges && box.edges[c]) || (kb && (kb.dir === box.dir || shut(kb, from)))) return
        const a = along ? px - k.x : py - k.y, len = along ? k.width : k.height
        const lead = along ? py - k.y : px - k.x, size = along ? k.height : k.width
        if (len <= 0 || size <= 0 || a < 0 || a >= len) return
        const trail = size - lead, r = box.rect
        if (lead >= 0 && trail > 0) {
            if (kb) return
            const d = Math.min(lead, trail), cap = Math.min(zone, size / 4)
            if (d < cap) cands.push({ wrap: true, box: box, c: c, k: k, d: d, cap: cap, after: trail < lead })
        } else {
            const after = lead >= size, d = after ? -trail : -lead
            const cap = along ? (after ? r.y + r.height - k.y - k.height : k.y - r.y)
                               : (after ? r.x + r.width - k.x - k.width : k.x - r.x)
            if (d < cap) cands.push(kb ? { into: kb, d: d, cap: cap, after: after } : { wrap: true, box: box, c: c, k: k, d: d, cap: cap, after: after })
        }
    })
    for (let b = box; b && b.path.length; ) {
        const p = byPath[JSON.stringify(b.path.slice(0, -1))]
        if (!p) break
        if (!shut(p, from)) {
            const across = p.dir !== "down", r = b.rect
            const cap = Math.min(zone, (across ? r.width : r.height) / 4)
            const lead = across ? px - r.x : py - r.y, trail = across ? r.x + r.width - px : r.y + r.height - py
            const d = Math.min(lead, trail)
            if (d < cap) cands.push({ box: p, kid: b, d: d, cap: cap, after: trail < lead })
        }
        b = p
    }
    const top = byPath["[]"]
    if (takesRows(top, from)) {
        const r = top.rect, cap = Math.min(zone, r.height / 4)
        const lead = py - r.y, trail = r.y + r.height - py, d = Math.min(lead, trail)
        if (d < cap) cands.push({ row: true, box: top, d: d, cap: cap, after: trail < lead })
    }
    if (!cands.length) return null
    const dmin = Math.min.apply(null, cands.map(c => c.d))
    const group = cands.filter(c => c.d - dmin <= 0.5)
    const n = group.length, w = Math.min.apply(null, group.map(c => c.cap)) / n
    const c = group[n - 1 - Math.min(n - 1, Math.floor(dmin / w))]
    if (c.row) return rowPlace(c.box, c.after ? 1 : 0)
    if (c.into) {
        const g = gapsOf(c.into, from), e = g.gaps[c.after ? g.gaps.length - 1 : 0]
        return placeAt(c.into, g, e.i, e.at)
    }
    if (c.wrap) return wrapPlace(c.box, c.c - (mine >= 0 && mine < c.c ? 1 : 0), c.k, c.after)
    const info = gapsOf(c.box, from)
    const idx = c.kid.path[c.kid.path.length - 1], own = ownIn(c.box, from)
    const ib = idx - (own >= 0 && own < idx ? 1 : 0)
    const gi = info.gaps.findIndex(g => g.i === ib)
    if (gi < 0) return null
    if (!c.after) return placeAt(c.box, info, ib, info.gaps[gi].at)
    const next = info.gaps[gi + 1]
    return next ? placeAt(c.box, info, ib + 1, next.at) : null
}

function takesRows(b, from) {
    if (!b || b.path.length || b.dir === "down" || shut(b, from)) return false
    const own = ownIn(b, from)
    return !(own >= 0 && b.edges && b.edges[own])
}
function rowBox(ok, top, from) {
    const k = !top ? null : top.host === undefined ? -1 : top.host
    if (k === null) return null
    if (k >= 0) return ok.find(b => b.path.length === 1 && b.path[0] === k) || null
    if (shut(top, from)) return null
    const own = ownIn(top, from)
    return own >= 0 && top.edges && top.edges[own] ? null : top
}
function wrapPlace(b, i, k, after) {
    const line = b.dir !== "down" ? { x: k.x, y: after ? k.y + k.height - 2 : k.y, width: k.width, height: 2 }
                                  : { x: after ? k.x + k.width - 2 : k.x, y: k.y, width: 2, height: k.height }
    return { path: b.path, i: i, wrap: after ? 1 : 0, rect: k, line: line }
}
function rowPlace(b, i) {
    const n = innerOf(b), r = b.rect
    return { path: [], i: i, row: true, rect: r,
             line: { x: n.x, y: i ? r.y + r.height - 2 : r.y, width: n.width, height: 2 } }
}

function dropTarget(boxes, px, py, from, zone) {
    const own = from && from.length ? (boxes || []).find(b => b.rect && b.path.length === from.length && within(b.path, from)) : null
    if (own && contains(own.rect, px, py))
        return { path: from.slice(0, -1), i: from[from.length - 1], line: null, rect: null, home: true }
    const ok = (boxes || []).filter(b => b.rect && !(from && within(b.path, from)))
    const top = ok.find(b => !b.path.length)
    const rb = zone > 0 && top && (py < top.rect.y || py >= top.rect.y + top.rect.height) ? rowBox(ok, top, from) : null
    if (rb) return rowPlace(rb, py < top.rect.y ? 0 : 1)
    const under = ok.filter(b => contains(b.rect, px, py) && !shut(b, from))
    under.sort((a, b) => area(a.rect) - area(b.rect) || b.path.length - a.path.length)
    const box = under.length ? under[0] : ok.find(b => b.path.length === 0 && !shut(b, from))
    if (!box) return null
    const z = zone > 0 && under.length ? stepOut(ok, box, px, py, from, zone) : null
    if (z) return z
    const info = gapsOf(box, from)
    const v = info.across ? px : py
    let g = info.gaps[0]
    for (const h of info.gaps) if (Math.abs(h.at - v) < Math.abs(g.at - v)) g = h
    return placeAt(box, info, g.i, g.at)
}

function stepPlace(root, path, step, isShut) {
    if (!path || !path.length) return null
    const pp = path.slice(0, -1), p = boxAt(root, pp), j = path[path.length - 1]
    if (!p || !Array.isArray(p.items) || j < 0 || j >= p.items.length) return null
    const i = j + (step < 0 ? -1 : 1)
    if (i >= 0 && i < p.items.length) return { path: pp, i: i }
    if (!pp.length) return null
    const gp = pp.slice(0, -1)
    if (isShut && isShut(gp)) return null
    return { path: gp, i: pp[pp.length - 1] + (step < 0 ? 0 : 1) }
}
function stepItem(root, path, step, isShut) {
    const to = stepPlace(root, path, step, isShut)
    const it = to ? itemAt(root, path) : null
    if (!it) return null
    const put = moveItem(root, path, to, lift(it))
    if (put) fillUp(root, put.slice(0, -1), itemAt(root, put))
    return put
}

function stackAt(els, px, py) {
    const depth = (e) => (e.path || []).length
    const under = []
    els.forEach((e, i) => { if (e.rect && contains(e.rect, px, py)) under.push(i) })
    return under.sort((a, b) => area(els[a].rect) - area(els[b].rect) || depth(els[b]) - depth(els[a]) || a - b)
}
