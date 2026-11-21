.pragma library

// The arranger's model: a place is a path of item indexes from the root
// container ([] the root itself). Pure functions on stack documents; rects
// are { x, y, width, height } in one space, null for an item not on screen.

function isBox(item, path) { return path.length === 0 || (!!item && item.type === "panel") }

// the item at path, or null
function itemAt(root, path) {
    let cur = root
    for (const i of path || []) {
        const items = cur && cur.items
        if (!Array.isArray(items) || i < 0 || i >= items.length) return null
        cur = items[i]
    }
    return cur || null
}
// the container at path, or null
function boxAt(root, path) {
    const it = itemAt(root, path)
    return it && isBox(it, path || []) ? it : null
}
// path is ancestor or below it
function within(path, ancestor) {
    const p = path || [], a = ancestor || []
    if (p.length < a.length) return false
    for (let i = 0; i < a.length; ++i) if (p[i] !== a[i]) return false
    return true
}

// every item depth first, a container before its children, the root first
function flatItems(root, path) {
    const at = path || [], out = [{ path: at, item: root, isBox: isBox(root, at) }]
    if (out[0].isBox)
        (root.items || []).forEach((c, i) => { for (const e of flatItems(c, at.concat([i]))) out.push(e) })
    return out
}

// what an edit changes: the narrow arrangement under a narrow window, if there is one
function editRoot(doc, narrow) {
    return narrow && doc.variants && doc.variants[0] ? doc.variants[0] : doc
}

// The item in flight: a copy, its centre left to the container it came from.
function lift(item) {
    const c = JSON.parse(JSON.stringify(item))
    delete c.centre
    return c
}

// Take the item at `from` (a path; null: from the shelf) out and put `item`
// at `to` ({ path, i }; null: nowhere). `to.path` addresses the tree before
// the removal, `to.i` the container without the item. A container never
// lands inside itself. A centred item keeps the centre within its container;
// leaving it, the neighbour takes it. Returns the item's path after the move,
// null when nothing was put.
function moveItem(root, from, to, item, mark) {
    if (from && to && within(to.path, from)) return null
    const target = to ? boxAt(root, to.path) : null
    const fromBox = from && from.length ? boxAt(root, from.slice(0, -1)) : null
    const fi = from && from.length ? from[from.length - 1] : -1
    // a place that leads nowhere moves nothing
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
    // the target's path after the removal: a later sibling of the removed item moved up one
    const tp = to.path.slice(), d = from ? from.length - 1 : -1
    if (from && tp.length > d && within(tp, from.slice(0, -1)) && tp[d] > fi) tp[d]--
    return tp.concat([i])
}

// A fill item put in the container at path: up from it, each container
// whose child fills along its dir, and that is fit along its own parent's
// dir on that axis, fills there too, else the child would be 0 long.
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

// An item's width or height set to `v` (undefined: fit); a fill widens the
// containers round it as a drop does.
function setLength(root, path, key, v) {
    const it = itemAt(root, path)
    if (!it) return
    if (v === undefined) delete it[key]; else it[key] = v
    if (v === "fill" && path.length) fillUp(root, path.slice(0, -1), it)
}
// A container turned to `dir`: each child filling along it fills the containers round it.
function setDir(root, path, dir) {
    const b = boxAt(root, path)
    if (!b) return
    b.dir = dir
    for (const c of b.items || []) fillUp(root, path, c)
}

// half-open: an edge shared by two rects belongs to the right or lower one
function contains(rect, px, py) {
    return rect !== null && rect !== undefined
        && px >= rect.x && px < rect.x + rect.width && py >= rect.y && py < rect.y + rect.height
}
function area(r) { return Math.round(r.width * r.height) }

// The drop boxes from flatItems' entries: `rectOf(path)` a rect or null,
// `padOf(path)` the box's { left, top, right, bottom } in px. `edges[c]`:
// child c is laid out of the flow over the bottom edge (`reach: edges`).
function boxesOf(flat, rectOf, padOf) {
    const out = []
    for (const e of flat) {
        const r = e.isBox ? rectOf(e.path) : null
        if (!r) continue
        const items = e.item.items || []
        out.push({ path: e.path, dir: e.item.dir === "down" ? "down" : "across", rect: r,
                   kids: items.map((c, i) => rectOf(e.path.concat([i])) || null),
                   edges: items.map(c => !!c && c.reach === "edges"), pad: padOf(e.path) || {} })
    }
    return out
}

function innerOf(b) {
    const p = b.pad || {}, r = b.rect
    return { x: r.x + (p.left || 0), y: r.y + (p.top || 0),
             width: Math.max(0, r.width - (p.left || 0) - (p.right || 0)),
             height: Math.max(0, r.height - (p.top || 0) - (p.bottom || 0)) }
}
// the index of the item in flight among b's children, -1 when it is not one
function ownIn(b, from) {
    return from && from.length === b.path.length + 1 && within(from, b.path) ? from[from.length - 1] : -1
}
// A box whose inner rect an edges child covers takes no drop: anything laid
// in its flow would sit under that child. The edges child in flight covers nothing.
function shut(b, from) {
    const own = ownIn(b, from), n = innerOf(b)
    return (b.edges || []).some((e, c) => {
        const k = e && c !== own ? b.kids[c] : null
        return !!k && k.x <= n.x && k.y <= n.y && k.x + k.width >= n.x + n.width && k.y + k.height >= n.y + n.height
    })
}
// every place a drop may land: each gap of each open box, counted without the item in flight
function dropPlaces(boxes, from) {
    const out = []
    for (const b of boxes || []) {
        if (!b.rect || (from && within(b.path, from)) || shut(b, from)) continue
        const n = (b.kids || []).length - (ownIn(b, from) >= 0 ? 1 : 0)
        for (let i = 0; i <= n; ++i) out.push({ path: b.path, i: i })
    }
    return out
}

// A box's gaps along its dir: before each shown child, after the last; a
// child's start 4 px back, kept inside. `i` counts without the item in flight.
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
// the place at gap g of a box: a 2 px line across the box's inner extent
function placeAt(box, info, i, at) {
    const v = Math.max(info.s0, Math.min(at - 1, info.s1 - 2)), n = info.inner
    const line = info.across ? { x: v, y: n.y, width: 2, height: n.height }
                             : { x: n.x, y: v, width: n.width, height: 2 }
    return { path: box.path, i: i, line: line, rect: box.rect }
}

// Within `zone` px of a box's edge along its container's dir, the drop goes
// into that container, beside the box. Boxes sharing that edge split the zone
// into bands, the outermost band reaching the outermost container. A zone is
// at most a quarter of its box, so a small box keeps its middle.
function stepOut(ok, box, px, py, from, zone) {
    const byPath = {}
    for (const b of ok) byPath[JSON.stringify(b.path)] = b
    const cands = []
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
    if (!cands.length) return null
    // edges that coincide make one group; the nearest group's bands split its zone
    const dmin = Math.min.apply(null, cands.map(c => c.d))
    const group = cands.filter(c => c.d - dmin <= 0.5)
    const n = group.length, w = Math.min.apply(null, group.map(c => c.cap)) / n
    const c = group[n - 1 - Math.min(n - 1, Math.floor(dmin / w))]
    const info = gapsOf(c.box, from)
    const idx = c.kid.path[c.kid.path.length - 1], own = ownIn(c.box, from)
    const ib = idx - (own >= 0 && own < idx ? 1 : 0)
    const gi = info.gaps.findIndex(g => g.i === ib)
    if (gi < 0) return null
    if (!c.after) return placeAt(c.box, info, ib, info.gaps[gi].at)
    const next = info.gaps[gi + 1]
    return next ? placeAt(c.box, info, ib + 1, next.at) : null
}

// Where a drop lands. `boxes`: boxesOf's. The innermost open box holding the
// point, the smaller then the deeper, never the item in flight or inside it;
// outside every box the root, if it is open. `zone` (px, 0 none): stepOut.
// `i` is the nearest gap along the box's dir, counted without the item in
// flight; `line` a 2 px rect across the box's inner extent at that gap;
// `rect` the box's.
function dropTarget(boxes, px, py, from, zone) {
    const ok = (boxes || []).filter(b => b.rect && !(from && within(b.path, from)))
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

// One place along for the item at `path`: `step` 1 or -1 within its
// container; past either end, out into the container's own container beside
// it, unless `isShut(path)` says that one takes no drop. Returns where it
// lands, as moveItem's `to`, or null.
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
// stepPlace's move, with a drop's rules: the centre as moveItem keeps it, a
// fill item filling its new containers. Returns the item's new path or null.
function stepItem(root, path, step, isShut) {
    const to = stepPlace(root, path, step, isShut)
    const it = to ? itemAt(root, path) : null
    if (!it) return null
    const put = moveItem(root, path, to, lift(it))
    if (put) fillUp(root, put.slice(0, -1), itemAt(root, put))
    return put
}

// The elements of `els` (flatItems', each with its `rect` or null) under a
// point, innermost first: the smaller, then the deeper, then in document
// order. Indexes into els.
function stackAt(els, px, py) {
    const depth = (e) => (e.path || []).length
    const under = []
    els.forEach((e, i) => { if (e.rect && contains(e.rect, px, py)) under.push(i) })
    return under.sort((a, b) => area(els[a].rect) - area(els[b].rect) || depth(els[b]) - depth(els[a]) || a - b)
}
