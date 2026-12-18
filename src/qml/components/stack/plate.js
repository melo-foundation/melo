.pragma library

function fillet(a, b, R) {
    const d = b.x - a.x
    if (d <= 0) return null
    const ra = a.r + R, rb = b.r + R
    const ax = (ra * ra - rb * rb + d * d) / (2 * d)
    const h2 = ra * ra - ax * ax
    if (h2 <= 0.01) return null
    const h = Math.sqrt(h2)
    const fx = a.x + ax, fy = a.y - h
    const la = Math.hypot(fx - a.x, fy - a.y), lb = Math.hypot(fx - b.x, fy - b.y)
    return ({ R: R,
              ax: a.x + a.r * (fx - a.x) / la, ay: a.y + a.r * (fy - a.y) / la,
              bx: b.x + b.r * (fx - b.x) / lb, by: b.y + b.r * (fy - b.y) / lb })
}

function path(parts, o) {
    const pad = Number(o.pad) || 0, neck = Number(o.neck) || 0
    const cs = (parts || []).map(p => ({ x: p.x + p.w / 2, y: p.y + p.h / 2,
                                         r: Math.min(p.w, p.h) / 2 + pad }))
    if (cs.length === 0) return ""
    const necks = []
    for (let i = 0; i < cs.length - 1; ++i)
        necks.push(fillet(cs[i], cs[i + 1], neck > 0 ? neck : Math.max(cs[i].r, cs[i + 1].r) * 1.5))
    const A = (r, x, y, sweep) => " A" + r.toFixed(2) + " " + r.toFixed(2) + " 0 0 " + sweep
                                + " " + x.toFixed(2) + " " + y.toFixed(2)
    const drop = Number(o.drop) || 0
    const mirror = (c, y) => 2 * (c.y + drop) - y
    const tail = o.tail > 0 ? Number(o.tail) : 0
    const last = cs[cs.length - 1]
    const P = (x, y) => " " + x.toFixed(2) + " " + y.toFixed(2)
    let d = "M" + (cs[0].x - cs[0].r).toFixed(2) + " " + cs[0].y.toFixed(2)
    for (let i = 0; i < cs.length; ++i) {
        const n = necks[i]
        if (i < cs.length - 1 && n) {
            d += A(cs[i].r, n.ax, n.ay, 1) + A(n.R, n.bx, n.by, 0)
        } else if (i === cs.length - 1 && tail > 0) {
            const c = cs[i]
            const topY = c.y - c.r * 0.7
            const ax = c.x + c.r * 0.7141, ay = topY
            const tipX = c.x + c.r + tail
            const botY = c.y + drop + c.r
            const ry = botY - topY, rx = Math.min(ry * 2, tipX - c.x)
            d += A(c.r, ax, ay, 1)
            d += " L" + P(tipX, topY)
            d += " A" + rx.toFixed(2) + " " + ry.toFixed(2) + " 0 0 1" + P(tipX - rx, botY)
            d += " L" + P(c.x, botY)
        } else {
            d += A(cs[i].r, cs[i].x + cs[i].r, cs[i].y, 1)
            if (i < cs.length - 1)
                d += " L" + (cs[i + 1].x - cs[i + 1].r).toFixed(2) + " " + cs[i + 1].y.toFixed(2)
        }
    }
    if (drop !== 0 && tail <= 0) d += " L" + (last.x + last.r).toFixed(2) + " " + (last.y + drop).toFixed(2)
    for (let i = cs.length - 1; i >= 0; --i) {
        const n = necks[i - 1]
        if (i > 0 && n) {
            d += A(cs[i].r, n.bx, mirror(cs[i], n.by), 1) + A(n.R, n.ax, mirror(cs[i - 1], n.ay), 0)
        } else {
            d += A(cs[i].r, cs[i].x - cs[i].r, (cs[i].y + drop), 1)
            if (i > 0) d += " L" + (cs[i - 1].x + cs[i - 1].r).toFixed(2) + " " + (cs[i - 1].y + drop).toFixed(2)
        }
    }
    return d + " Z"
}
