.pragma library

// Auto layout: a box lays its children one after another across or down,
// with a gap between them and padding inside it, and aligns them on the
// other axis. Pure maths on documents and measured sizes; every length in a
// document goes through the surface's `scale`.

function num(v, d) {
    if (v === undefined || v === null || v === "" || typeof v === "boolean") return d
    const n = Number(v)
    return isFinite(n) ? n : d
}
// "fit", "fill" or scaled px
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
             // down with no align of its own: containers stretch, elements keep their width at the start (Figma's hug)
             hug: !own && dir === "down",
             justify: d.justify === "centre" || d.justify === "end" ? d.justify : "start",
             offset: scale(num(d.offset, 0)),
             // padding the surface keeps clear that does not move a centre
             keepTop: 0, keepRight: 0, keepBottom: 0, keepLeft: 0 }
}

// boxScale, when given, scales the child's own width and height; scale every other length
function spec(doc, scale, boxScale) {
    const d = doc || {}
    const w = num(d.weight, 1)
    const box = boxScale || scale
    return { width: size(d.width, box), height: size(d.height, box), weight: w > 0 ? w : 1,
             maxW: num(d.maxW, 0) > 0 ? scale(Number(d.maxW)) : Infinity,
             maxH: num(d.maxH, 0) > 0 ? scale(Number(d.maxH)) : Infinity,
             // null: the parent's gap; either may be negative, an overlap
             gapBefore: num(d.gapBefore, null) === null ? null : scale(Number(d.gapBefore)),
             gapAfter: scale(num(d.gapAfter, 0)),
             centre: d.centre === true, dy: scale(num(d.dy, 0)),
             reach: d.reach === "sides" || d.reach === "bottom" ? d.reach : "" }
}

// identity keys in order, copies of one key numbered apart
function keys(items, keyOf) {
    const seen = {}
    return (items || []).map(function (c) {
        const k = keyOf(c)
        const n = seen[k] = (seen[k] || 0) + 1
        return n > 1 ? k + "#" + n : k
    })
}

// Which old container becomes which new one: olds and news are [{ json, kids, subs }] in
// document order, kids their children's keys, subs each child container's kids. A
// document unchanged pairs first, then the pair sharing the most children; a tie goes
// to the nearer place. One that shares more with a container inside the other went
// into it or came out of it (a wrap): those two never pair.
// Returns, per old, the index of its new container or -1.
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
        ? { len: "width", cross: "height", max: "maxW", maxX: "maxH", fit: "fitW", fitX: "fitH",
            lead: b.padLeft, trail: b.padRight, xLead: b.padTop, xTrail: b.padBottom,
            kLead: b.keepLeft, kTrail: b.keepRight, kxLead: b.keepTop, kxTrail: b.keepBottom }
        : { len: "height", cross: "width", max: "maxH", maxX: "maxW", fit: "fitH", fitX: "fitW",
            lead: b.padTop, trail: b.padBottom, xLead: b.padLeft, xTrail: b.padRight,
            kLead: b.keepTop, kTrail: b.keepBottom, kxLead: b.keepLeft, kxTrail: b.keepRight }
}
// along dir, ignoring fill
function natural(k, ax) {
    if (k.leaving) return 0
    const s = k.spec[ax.len]
    return Math.min(s === "fit" || s === "fill" ? k[ax.fit] : s, k.spec[ax.max])
}
function fills(k, ax) { return !k.leaving && k.spec[ax.len] === "fill" }
// laid by the run: shown, in the flow, with a length or a share of one
function inRun(k, ax) {
    return k.shown && k.spec.reach !== "bottom" && (k.leaving || fills(k, ax) || natural(k, ax) > 0)
}
function holds(b, kids) { const ax = axes(b); return kids.some(k => inRun(k, ax)) }

function before(k, b) { return k.leaving ? 0 : k.spec.gapBefore !== null ? k.spec.gapBefore : b.gap }
// at the start of a run the box's gap does not apply; a child's own does, as an inset
function edge(k) { return k.leaving ? 0 : k.spec.gapBefore !== null ? k.spec.gapBefore : 0 }
function after(k) { return k.leaving ? 0 : k.spec.gapAfter }

function total(b, run, ax, noEdge) {
    let t = 0
    run.forEach((k, i) => { t += (fills(k, ax) ? 0 : natural(k, ax)) + after(k)
                                 + (i > 0 ? before(k, b) : (noEdge ? 0 : edge(k))) })
    return t
}
// lay a run from p0 into avail, fill children sharing the leftover by weight;
// one over its max takes the max and the rest is shared again
function layRun(b, run, ax, p0, avail, noEdge, at) {
    let fixed = 0, weights = 0
    run.forEach(k => { if (fills(k, ax)) weights += k.spec.weight; else fixed += natural(k, ax) })
    let room = Math.max(0, avail - fixed - (total(b, run, ax, noEdge) - fixed))
    const share = new Map()
    let open = run.filter(k => fills(k, ax))
    while (open.length) {
        const sum = open.reduce((a, k) => a + k.spec.weight, 0)
        const over = open.filter(k => room * k.spec.weight / sum > k.spec[ax.max])
        if (!over.length) { open.forEach(k => share.set(k, room * k.spec.weight / sum)); break }
        over.forEach(k => { share.set(k, k.spec[ax.max]); room -= k.spec[ax.max] })
        open = open.filter(k => over.indexOf(k) < 0)
    }
    let p = p0
    run.forEach((k, i) => {
        p += i > 0 ? before(k, b) : (noEdge ? 0 : edge(k))
        const l = fills(k, ax) ? share.get(k) : natural(k, ax)
        at.set(k, { pos: p, len: l })
        p += l + after(k)
    })
}

// kids[i] = { spec, fitW, fitH, shown, leaving, box } -> [{ x, y, w, h, out }];
// `out`: not laid, drawn nowhere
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
            // centred as if the kept room were not there, then kept clear of it;
            // an end run longer than the room overhangs the start, so a band taller than the bar keeps its line
            p0 = b.justify === "end" ? inner - t
               : Math.max(0, Math.min((inner + ax.kLead + ax.kTrail - t) / 2 - ax.kLead + b.offset, inner - t))
        }
        layRun(b, run, ax, p0, inner - p0, false, at)
    } else {
        // the centred child sits at the middle; a side with a fill child fills its half,
        // a side without hugs the centre and stops at the box's edge
        // centred as if the kept room were not there, then kept clear of it; one wider than the room overhangs both sides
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
            // the first after the centre keeps its gap as the gap from the centre
            const start = cp + cl + after(c) + before(right[0], b)
            const p0 = right.some(k => fills(k, ax)) ? start : Math.min(start, inner - total(b, right, ax, true))
            layRun(b, right, ax, p0, inner - start, true, at)
        }
    }
    // an edges child on its way out with another in its place: the new one stands for it
    const edgeIn = kids.some(k => k.shown && !k.leaving && k.spec.reach === "bottom")
    return kids.map(k => {
        if (k.shown && k.leaving && edgeIn && k.spec.reach === "bottom") return { x: 0, y: 0, w: 0, h: 0, out: true }
        if (k.shown && k.spec.reach === "bottom") {
            // out of the flow: the whole width, on the bottom edge, its own height
            const s = k.spec.height
            const h = Math.min(s === "fill" ? H : s === "fit" ? k.fitH : s, k.spec.maxH)
            return { x: 0, y: H - h + k.spec.dy, w: W, h: h, out: false }
        }
        const m = at.get(k)
        if (!m) return { x: 0, y: 0, w: 0, h: 0, out: true }
        // across dir: a child's own px, fill, or its fit (the room under stretch)
        const sides = !across && k.spec.reach === "sides"
        const lead = sides ? 0 : ax.xLead, room = sides ? X : X - ax.xLead - ax.xTrail
        const s = k.spec[ax.cross]
        const align = b.align === "stretch" && b.hug && !k.box && !sides ? "start" : b.align
        let c = s === "fill" || (s === "fit" && align === "stretch") ? room : s === "fit" ? k[ax.fitX] : s
        c = Math.max(0, Math.min(c, k.spec[ax.maxX]))
        // one bigger than the room is centred over it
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

// An `edges` child with a `fit` height holds the bar to that height: the most of them, 0 for none
function edgeFit(kids) {
    let h = 0
    for (const k of kids)
        if (k.shown && !k.leaving && k.spec.reach === "bottom" && k.spec.height === "fit") h = Math.max(h, Math.min(k.fitH, k.spec.maxH))
    return h
}

// content plus padding; fill children count 0 along dir and their fit across it.
// An axis whose children measure 0 and that has a cap is the cap; then capped.
function fit(b, kids, caps) {
    const ax = axes(b), across = b.dir === "across"
    const run = kids.filter(k => inRun(k, ax))
    let measured = 0, cross = 0
    run.forEach(k => {
        if (k.leaving) return
        measured += fills(k, ax) ? 0 : natural(k, ax)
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
