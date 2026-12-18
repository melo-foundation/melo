.pragma library

function num(v, d) {
    if (v === undefined || v === null || v === "" || typeof v === "boolean") return d
    const n = Number(v)
    return isFinite(n) ? n : d
}
function size(v, scale) {
    if (v === "fill") return "fill"
    const n = num(v, NaN)
    return isFinite(n) ? Math.max(0, scale(n)) : "fit"
}
var ALIGNS = ["start", "centre", "end", "stretch"]

function box(doc, scale) {
    const d = doc || {}
    const dir = d.dir === "down" ? "down" : "across"
    const pad = num(d.pad, 0)
    const side = k => scale(num(d[k], pad))
    const own = ALIGNS.indexOf(d.align) >= 0
    return { dir: dir, gap: scale(num(d.gap, 0)),
             padTop: side("padTop"), padRight: side("padRight"), padBottom: side("padBottom"), padLeft: side("padLeft"),
             align: own ? d.align : (dir === "down" ? "stretch" : "centre"),
             hug: !own && dir === "down",
             justify: d.justify === "centre" || d.justify === "end" ? d.justify : "start",
             offset: scale(num(d.offset, 0)),
             keepTop: 0, keepRight: 0, keepBottom: 0, keepLeft: 0 }
}

function spec(doc, scale, boxScale) {
    const d = doc || {}
    const w = num(d.weight, 1)
    const box = boxScale || scale
    return { width: size(d.width, box), height: size(d.height, box), weight: w > 0 ? w : 1,
             maxW: num(d.maxW, 0) > 0 ? scale(Number(d.maxW)) : Infinity,
             maxH: num(d.maxH, 0) > 0 ? scale(Number(d.maxH)) : Infinity,
             minW: num(d.minW, 0) > 0 ? scale(Number(d.minW)) : 0,
             minH: num(d.minH, 0) > 0 ? scale(Number(d.minH)) : 0,
             dropOrder: num(d.dropOrder, 0) > 0 ? Number(d.dropOrder) : 0,
             shrinkOrder: num(d.shrinkOrder, 0) > 0 ? Number(d.shrinkOrder) : 0,
             replaces: num(d.replaces, 0) > 0 ? Number(d.replaces) : 0,
             gapBefore: num(d.gapBefore, null) === null ? null : scale(Number(d.gapBefore)),
             gapAfter: scale(num(d.gapAfter, 0)),
             centre: d.centre === true, dy: scale(num(d.dy, 0)), shrink: d.shrink === true,
             reach: d.reach === "sides" || d.reach === "bottom" ? d.reach : "" }
}

function keys(items, keyOf) {
    const seen = {}
    return (items || []).map(function (c) {
        const k = keyOf(c)
        const n = seen[k] = (seen[k] || 0) + 1
        return n > 1 ? k + "#" + n : k
    })
}

function pairBoxes(olds, news) {
    const to = olds.map(() => -1), taken = news.map(() => false)
    const shared = (a, b) => { const left = b.slice(); let n = 0; for (const k of a) { const i = left.indexOf(k); if (i >= 0) { left.splice(i, 1); ++n } } return n }
    for (const exact of [true, false]) {
        for (;;) {
            let best = null
            olds.forEach((o, oi) => {
                if (to[oi] >= 0) return
                news.forEach((n, ni) => {
                    if (taken[ni] || (exact && o.json !== n.json)) return
                    const s = exact ? 0 : shared(o.kids, n.kids), d = Math.abs(oi - ni)
                    if (!exact && ((n.subs || []).some(k => shared(o.kids, k) > s) || (o.subs || []).some(k => shared(k, n.kids) > s))) return
                    if (!best || s > best.s || (s === best.s && d < best.d)) best = { oi: oi, ni: ni, s: s, d: d }
                })
            })
            if (!best) break
            to[best.oi] = best.ni; taken[best.ni] = true
        }
    }
    return to
}

function axes(b) {
    return b.dir === "across"
        ? { len: "width", cross: "height", max: "maxW", min: "minW", maxX: "maxH", fit: "fitW", fitX: "fitH",
            lead: b.padLeft, trail: b.padRight, xLead: b.padTop, xTrail: b.padBottom,
            kLead: b.keepLeft, kTrail: b.keepRight, kxLead: b.keepTop, kxTrail: b.keepBottom }
        : { len: "height", cross: "width", max: "maxH", min: "minH", maxX: "maxW", fit: "fitH", fitX: "fitW",
            lead: b.padTop, trail: b.padBottom, xLead: b.padLeft, xTrail: b.padRight,
            kLead: b.keepTop, kTrail: b.keepBottom, kxLead: b.keepLeft, kxTrail: b.keepRight }
}
function natural(k, ax) {
    if (k.leaving) return 0
    const s = k.spec[ax.len]
    const base = s === "fit" ? (!k.spec.shrink && k.spec[ax.min] > 0 ? Math.max(k[ax.fit], k.spec[ax.min]) : k[ax.fit])
               : s === "fill" ? k[ax.fit] : s
    return Math.min(base, k.spec[ax.max])
}
function fills(k, ax) { return !k.leaving && k.spec[ax.len] === "fill" }
function shrinkFloor(k, ax) {
    const n = natural(k, ax)
    return k.spec[ax.min] > 0 ? Math.min(n, k.spec[ax.min]) : 0
}
function counted(k, ax, shrinkAt) {
    if (fills(k, ax)) return Math.min(k.spec[ax.min], k.spec[ax.max])
    if (shrinkAt > 0 && k.spec.shrink && k.spec.shrinkOrder > 0 && k.spec.shrinkOrder <= shrinkAt)
        return shrinkFloor(k, ax)
    return natural(k, ax)
}
function inRun(k, ax) {
    return k.shown && k.spec.reach !== "bottom" && (k.leaving || fills(k, ax) || natural(k, ax) > 0)
}
function holds(b, kids) { const ax = axes(b); return kids.some(k => inRun(k, ax)) }

function before(k, b) { return k.leaving ? 0 : k.spec.gapBefore !== null ? k.spec.gapBefore : b.gap }
function edge(k) { return k.leaving ? 0 : k.spec.gapBefore !== null ? k.spec.gapBefore : 0 }
function after(k) { return k.leaving ? 0 : k.spec.gapAfter }

function total(b, run, ax, noEdge, shrinkAt) {
    let t = 0
    run.forEach((k, i) => { t += counted(k, ax, shrinkAt) + after(k)
                                 + (i > 0 ? before(k, b) : (noEdge ? 0 : edge(k))) })
    return t
}
function layRun(b, run, ax, p0, avail, noEdge, at) {
    let open = run.filter(k => fills(k, ax))
    let room = Math.max(0, avail - total(b, run, ax, noEdge) + open.reduce((a, k) => a + counted(k, ax), 0))
    const share = new Map()
    while (open.length) {
        const sum = open.reduce((a, k) => a + k.spec.weight, 0)
        const under = open.filter(k => room * k.spec.weight / sum < counted(k, ax))
        const over = under.length ? under : open.filter(k => room * k.spec.weight / sum > k.spec[ax.max])
        if (!over.length) { open.forEach(k => share.set(k, room * k.spec.weight / sum)); break }
        over.forEach(k => { const l = under.length ? counted(k, ax) : k.spec[ax.max]; share.set(k, l); room = Math.max(0, room - l) })
        open = open.filter(k => over.indexOf(k) < 0)
    }
    const over = total(b, run, ax, noEdge) - avail
    const shrinks = over > 0 ? run.filter(k => k.spec.shrink && !fills(k, ax)) : []
    const shrunk = new Map()
    if (shrinks.length) {
        let rem = over
        const slackSum = shrinks.reduce((a, k) => a + (natural(k, ax) - shrinkFloor(k, ax)), 0)
        if (slackSum > 0) {
            const take = Math.min(rem, slackSum)
            shrinks.forEach(k => {
                const n = natural(k, ax), sl = n - shrinkFloor(k, ax)
                shrunk.set(k, n - take * sl / slackSum)
            })
            rem -= take
        } else {
            shrinks.forEach(k => shrunk.set(k, natural(k, ax)))
        }
        if (rem > 0) {
            const floorSum = shrinks.reduce((a, k) => a + shrunk.get(k), 0)
            if (floorSum > 0) shrinks.forEach(k => { const cur = shrunk.get(k); shrunk.set(k, Math.max(0, cur - rem * cur / floorSum)) })
        }
    }
    let p = p0
    run.forEach((k, i) => {
        p += i > 0 ? before(k, b) : (noEdge ? 0 : edge(k))
        const n = natural(k, ax)
        const l = fills(k, ax) ? share.get(k) : shrunk.has(k) ? shrunk.get(k) : n
        at.set(k, { pos: p, len: l })
        p += l + after(k)
    })
}

function overflow(b, run, ax, inner, shrinkAt) {
    const ci = b.dir === "across" ? run.findIndex(k => k.spec.centre && !k.leaving) : -1
    if (ci < 0) return total(b, run, ax, false, shrinkAt) - inner
    const c = run[ci], cl = natural(c, ax)
    const cp = cl > inner ? (inner - cl) / 2
             : Math.max(0, Math.min((inner + ax.kLead + ax.kTrail - cl) / 2 - ax.kLead, inner - cl))
    const left = run.slice(0, ci), right = run.slice(ci + 1)
    let o = cl - inner
    if (left.length) o = Math.max(o, total(b, left, ax, false, shrinkAt) - (cp - before(c, b)))
    if (right.length) o = Math.max(o, total(b, right, ax, true, shrinkAt) - (inner - (cp + cl + after(c) + before(right[0], b))))
    return o
}

function drops(b, kids, W, H) {
    const ax = axes(b)
    const inner = Math.max(0, (b.dir === "across" ? W : H) - ax.lead - ax.trail)
    const out = kids.map(() => false)
    const can = k => k.shown && !k.leaving && k.spec.dropOrder > 0 && k.spec.reach !== "bottom"
    const orders = kids.filter(can).map(k => k.spec.dropOrder).filter((o, i, a) => a.indexOf(o) === i).sort((x, y) => x - y)
    kids.forEach((k, i) => { if (k.spec.replaces > 0) out[i] = true })
    for (const o of orders) {
        if (overflow(b, kids.filter((k, i) => !out[i] && inRun(k, ax)), ax, inner, o) <= 0.5) break
        kids.forEach((k, i) => {
            if (can(k) && k.spec.dropOrder === o) out[i] = true
            else if (k.spec.replaces === o && !(k.spec.dropOrder > 0 && k.spec.dropOrder <= o)) out[i] = false
        })
    }
    return out
}

function lay(b, kids, W, H) {
    const ax = axes(b), across = b.dir === "across"
    const L = across ? W : H, X = across ? H : W
    const inner = Math.max(0, L - ax.lead - ax.trail)
    const run = kids.filter(k => inRun(k, ax))
    const at = new Map()
    const ci = across ? run.findIndex(k => k.spec.centre && !k.leaving) : -1
    if (ci < 0) {
        let p0 = 0
        if (b.justify !== "start" && !run.some(k => fills(k, ax))) {
            const t = total(b, run, ax)
            p0 = b.justify === "end" ? inner - t
               : Math.max(0, Math.min((inner + ax.kLead + ax.kTrail - t) / 2 - ax.kLead + b.offset, inner - t))
        }
        layRun(b, run, ax, p0, inner - p0, false, at)
    } else {
        const c = run[ci], cl = natural(c, ax)
        const cp = cl > inner ? (inner - cl) / 2
                 : Math.max(0, Math.min((inner + ax.kLead + ax.kTrail - cl) / 2 - ax.kLead, inner - cl))
        at.set(c, { pos: cp, len: cl })
        const left = run.slice(0, ci), right = run.slice(ci + 1)
        if (left.length) {
            const avail = cp - before(c, b)
            const p0 = left.some(k => fills(k, ax)) ? 0 : Math.max(0, avail - total(b, left, ax))
            layRun(b, left, ax, p0, avail - p0, false, at)
        }
        if (right.length) {
            const start = cp + cl + after(c) + before(right[0], b)
            const p0 = right.some(k => fills(k, ax)) ? start : Math.min(start, inner - total(b, right, ax, true))
            layRun(b, right, ax, p0, inner - start, true, at)
        }
    }
    const edgeIn = kids.some(k => k.shown && !k.leaving && k.spec.reach === "bottom")
    return kids.map(k => {
        if (k.shown && k.leaving && edgeIn && k.spec.reach === "bottom") return { x: 0, y: 0, w: 0, h: 0, out: true }
        if (k.shown && k.spec.reach === "bottom") {
            const s = k.spec.height
            const h = Math.min(s === "fill" ? H : s === "fit" ? k.fitH : s, k.spec.maxH)
            return { x: 0, y: H - h + k.spec.dy, w: W, h: h, out: false }
        }
        const m = at.get(k)
        if (!m) return { x: 0, y: 0, w: 0, h: 0, out: true }
        const sides = !across && k.spec.reach === "sides"
        const lead = sides ? 0 : ax.xLead, room = sides ? X : X - ax.xLead - ax.xTrail
        const s = k.spec[ax.cross]
        const align = b.align === "stretch" && b.hug && !k.box && !sides ? "start" : b.align
        let c = s === "fill" || (s === "fit" && align === "stretch") ? room : s === "fit" ? k[ax.fitX] : s
        c = Math.max(0, Math.min(c, k.spec[ax.maxX]))
        const kx = sides ? 0 : ax.kxLead, kxt = sides ? 0 : ax.kxTrail
        const cp = c > room ? lead + (room - c) / 2
                 : align === "centre" || align === "stretch"
                   ? Math.max(lead, Math.min(lead + (room + kx + kxt - c) / 2 - kx, lead + room - c))
                 : align === "end" ? lead + room - c : lead
        const r = across ? { x: ax.lead + m.pos, y: cp, w: m.len, h: c } : { x: cp, y: ax.lead + m.pos, w: c, h: m.len }
        r.y += k.spec.dy
        r.out = false
        return r
    })
}

function edgeFit(kids) {
    let h = 0
    for (const k of kids)
        if (k.shown && !k.leaving && k.spec.reach === "bottom" && k.spec.height === "fit") h = Math.max(h, Math.min(k.fitH, k.spec.maxH))
    return h
}

function fit(b, kids, caps) {
    const ax = axes(b), across = b.dir === "across"
    const run = kids.filter(k => inRun(k, ax))
    let measured = 0, cross = 0
    run.forEach(k => {
        if (k.leaving) return
        measured += counted(k, ax)
        const s = k.spec[ax.cross]
        cross = Math.max(cross, Math.min(s === "fit" || s === "fill" ? k[ax.fitX] : s, k.spec[ax.maxX]))
    })
    const main = total(b, run, ax)
    const one = (content, size, pads, cap) => size === 0 && cap < Infinity ? cap : Math.min(pads + content, cap)
    const capL = across ? caps.maxW : caps.maxH, capX = across ? caps.maxH : caps.maxW
    const l = one(main, measured, ax.lead + ax.trail, capL)
    const x = one(cross, cross, ax.xLead + ax.xTrail, capX)
    return across ? { w: l, h: x } : { w: x, h: l }
}
