.pragma library

// The arranger's geometry, apart from the items: where a drop lands, which
// row a pointer means, what a row's knobs read and write. Rects are
// { x, y, width, height } in one space; a missing or zero-width rect is a
// cell not on screen.

// A row's target band: down to its tall cells, across its rect (an edge
// row, which overlaps others: across its cells less end flex spacers). An
// edge row with no tall cell is a band at its pads; a screen is no target.
// `s` is the bar's scale (Theme.bar(1)).
function rowBand(row, rowRect, cellRects, s) {
    if (!rowRect) return null
    const k = s || 1
    const cells = row.cells || []
    const edge = row.at === "bottom"
    // a screen (a row of fill panels with nothing in them) is no target
    if (cells.length > 0 && cells.every(c => c.type === "panel" && c.h === "fill" && !(c.rows || []).some(r => (r.cells || []).length > 0)))
        return null
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity
    const rs = cellRects || []
    let first = 0, last = rs.length - 1
    const pusher = (i) => cells[i] && (cells[i].type || "spacer") === "spacer" && cells[i].flex
    while (first <= last && (!rs[first] || pusher(first))) first++
    while (last >= first && (!rs[last] || pusher(last))) last--
    for (let i = 0; i < rs.length; ++i) {
        const r = rs[i]
        if (!r || r.width <= 0) continue
        if (i >= first && i <= last) { x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.width) }
        if (r.height < 1) continue
        y0 = Math.min(y0, r.y); y1 = Math.max(y1, r.y + r.height)
    }
    if (y0 === Infinity) {
        if (!edge) return { x: rowRect.x, y: rowRect.y, width: rowRect.width, height: rowRect.height }
        // where BarRow centres a cell: padTop + (height - padTop - padBottom) / 2 down the row's own height
        const h = (row.height || 24) * k, t = (Number(row.padTop) > 0 ? Number(row.padTop) : 0) * k
        const b = (Number(row.padBottom) > 0 ? Number(row.padBottom) : 0) * k
        const mid = rowRect.y + rowRect.height - h + t + (h - t - b) / 2, band = h - t - b > 0 ? h - t - b : 24 * k
        // across its pads (rowRect is BarRow's: padLeft to width - padRight); a cell band within 12 px wins
        return { x: rowRect.x, y: mid - band / 2, width: rowRect.width, height: band, bias: 12 * k }
    }
    if (!edge || x0 === Infinity) { x0 = rowRect.x; x1 = rowRect.x + rowRect.width }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

// ---- places: { p: [[r, c], ...], r, c }, as BarLayout's ----

// the rows inside the panel at p (the document's at []), or null
function rowsAt(rows, p) {
    let cur = rows
    for (const s of p || []) {
        const row = cur ? cur[s[0]] : undefined, c = row ? (row.cells || [])[s[1]] : undefined
        if (!c || c.type !== "panel") return null
        cur = c.rows || []
    }
    return cur
}
function cellAt(rows, place) {
    const rs = rowsAt(rows, place.p), row = rs ? rs[place.r] : undefined
    return row ? ((row.cells || [])[place.c] || null) : null
}
// every row, depth first: a panel's rows right after the row holding it
function flatRows(rows, p) {
    const out = [], at = p || []
    ;(rows || []).forEach((row, r) => {
        out.push({ p: at, r: r, row: row })
        ;(row.cells || []).forEach((c, i) => {
            if (c.type === "panel") for (const e of flatRows(c.rows, at.concat([[r, i]]))) out.push(e)
        })
    })
    return out
}
// every row and cell, depth first: a row, then its cells, a panel's rows right
// after the panel. A row is { p, r }, a cell { p, r, c }.
function docOrder(rows, p) {
    const out = [], at = p || []
    ;(rows || []).forEach((row, r) => {
        out.push({ p: at, r: r })
        ;(row.cells || []).forEach((c, i) => {
            out.push({ p: at, r: r, c: i })
            if (c.type === "panel") for (const e of docOrder(c.rows, at.concat([[r, i]]))) out.push(e)
        })
    })
    return out
}
// The elements of `els` (docOrder's, each with its `rect` or null) under a
// point, innermost first: the smaller, then the deeper (a row before the panel
// it fills), then in document order. Indexes into els.
function stackAt(els, px, py) {
    const level = (e) => 2 * (e.p || []).length + (e.c !== undefined ? 1 : 0)
    const area = (e) => Math.round(e.rect.width * e.rect.height)
    const under = []
    els.forEach((e, i) => { if (e.rect && contains(e.rect, px, py)) under.push(i) })
    return under.sort((a, b) => area(els[a]) - area(els[b]) || level(els[b]) - level(els[a]) || a - b)
}
// flatRows, and each panel without rows as the row a drop makes in it: `open` its place
function dragRows(rows, p) {
    const out = [], at = p || []
    ;(rows || []).forEach((row, r) => {
        out.push({ p: at, r: r, row: row })
        ;(row.cells || []).forEach((c, i) => {
            if (c.type !== "panel") return
            const q = at.concat([[r, i]])
            if ((c.rows || []).length === 0) out.push({ p: q, r: 0, row: firstRow(), open: { p: at, r: r, c: i } })
            else for (const e of dragRows(c.rows, q)) out.push(e)
        })
    })
    return out
}
function firstRow() { return { height: 24, gap: 8, cells: [] } }
function samePath(a, b) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; ++i) if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false
    return true
}
// p passes through the cell at place: a row inside it, at any depth
function within(p, place) {
    const q = place.p || [], n = q.length
    return p.length > n && samePath(p.slice(0, n), q) && p[n][0] === place.r && p[n][1] === place.c
}

// A drag's targets, taken once as it begins, indexed as `flat` (flatRows):
// per row its band, with the dragged cell in it, and its gaps, without. The
// rows inside the dragged cell are no target.
function dragTargets(flat, rowRects, cellRects, from, s) {
    const bands = [], gaps = []
    const fp = from ? from.p || [] : null
    for (let k = 0; k < flat.length; ++k) {
        const e = flat[k]
        const b = from && within(e.p, from) ? null : rowBand(e.row, rowRects[k], cellRects[k], s)
        if (b) b.depth = e.p.length
        bands.push(b)
        const own = from && from.r === e.r && samePath(e.p, fp)
        gaps.push(dropGaps(rowRects[k], cellRects[k] || [], own ? from.c : -1))
    }
    return { bands: bands, gaps: gaps }
}

// An edge row's Position: its band's middle below the top of the document's
// height, in document units. The bar may be taller than the document scaled.
function edgePosition(band, barH, D, s) {
    if (!band) return Math.round(D / 2)
    return Math.round((band.y + band.height / 2 - (barH - D * s)) / s)
}

// What a commit does: back to the layout clears an override (or does
// nothing without one); anything else is written.
function commitAction(after, base, hasOverride) {
    if (sameDoc(after, base)) return hasOverride ? "clear" : "none"
    return "set"
}

// Take the cell at `from` ({p, r, c}) out of its row and put `cell` at `at`
// ({p, r, i}; null: nowhere). The target row is found before the removal, so
// `at` addresses the rows as they were. A cell never lands inside itself.
// A centred cell keeps the centre within its row; leaving it, the neighbour takes it.
function moveCell(rows, from, at, cell, mark) {
    if (from && at && within(at.p || [], from)) return
    const c = JSON.parse(JSON.stringify(cell))
    // a panel without rows takes the drop in a first row made for it
    const ps = at && (at.p || []).length && at.r === 0 ? rowsAt(rows, at.p) : null
    if (ps && ps.length === 0 && (!from || cellAt(rows, from))) {
        const last = at.p[at.p.length - 1]
        cellAt(rows, { p: at.p.slice(0, -1), r: last[0], c: last[1] }).rows = [firstRow()]
    }
    const ts = at ? rowsAt(rows, at.p) : null, target = ts && ts[at.r] ? ts[at.r].cells || (ts[at.r].cells = []) : null
    const fs = from ? rowsAt(rows, from.p) : null
    // a place that leads nowhere moves nothing
    if ((at && !target) || (from && !(fs && fs[from.r] && fs[from.r].cells))) return
    if (from) {
        const cells = fs[from.r].cells
        const was = cells[from.c] && cells[from.c].centre === true
        cells.splice(from.c, 1)
        if (was && cells === target) c.centre = true
        else if (was && cells.length) cells[Math.min(from.c, cells.length - 1)].centre = true
    }
    if (target) { if (mark) c._drag = true; target.splice(at.i, 0, c) }
}

// A flex cell put in panels at path p: each panel round it sized by its rows
// (no w, no flex) takes its flex, else the cell would be 0 wide.
function flexUp(rows, p, cell) {
    if (!cell || !(cell.flex > 0)) return
    for (let n = 1; n <= p.length; ++n) {
        const s = p[n - 1], c = cellAt(rows, { p: p.slice(0, n - 1), r: s[0], c: s[1] })
        if (c && c.type === "panel" && !(c.w > 0) && !(c.flex > 0)) c.flex = cell.flex
    }
}

// The cell in flight: a copy, its centre left to the row it came from.
function lift(cell) {
    const c = JSON.parse(JSON.stringify(cell))
    delete c.centre
    return c
}

function distance(b, px, py) {
    const dx = Math.max(b.x - px, 0, px - (b.x + b.width))
    const dy = Math.max(b.y - py, 0, py - (b.y + b.height))
    return Math.hypot(dx, dy)
}

// The row a pointer means: the nearest band; between bands that both hold
// it, the shorter, then at one height the deeper (a panel's row over the row
// holding the panel). -1 with no band at all.
function targetRow(bands, px, py) {
    let best = -1, bestD = Infinity, bestH = Infinity, bestDepth = -1
    for (let r = 0; r < bands.length; ++r) {
        const b = bands[r]
        if (!b) continue
        const d = distance(b, px, py) + (b.bias || 0), depth = b.depth || 0
        const tie = Math.abs(d - bestD) <= 0.5, sameH = Math.abs(b.height - bestH) <= 0.5
        if (d < bestD - 0.5 || (tie && ((!sameH && b.height < bestH) || (sameH && depth > bestDepth)))) {
            best = r; bestD = d; bestH = b.height; bestDepth = depth
        }
    }
    return best
}

// Where a cell may land in a row: the gaps between the cells on screen and
// the two ends. `skip` is the index of the cell in flight, which the gaps
// leave out; `i` indexes the row without it.
function dropGaps(rowRect, cellRects, skip) {
    const shown = []
    let k = 0
    for (let c = 0; c < cellRects.length; ++c) {
        if (c === skip) continue
        const r = cellRects[c]
        if (r && r.width > 0) shown.push({ i: k, r: r })
        k++
    }
    const n = k
    if (shown.length === 0)
        return [{ i: n, x: rowRect ? rowRect.x + Math.min(rowRect.width, 24) / 2 : 0 }]
    const gaps = [{ i: shown[0].i, x: Math.max(rowRect ? rowRect.x : -Infinity, shown[0].r.x - 4) }]
    for (let s = 1; s < shown.length; ++s) {
        const a = shown[s - 1].r, b = shown[s].r
        gaps.push({ i: shown[s].i, x: (a.x + a.width + b.x) / 2 })
    }
    const last = shown[shown.length - 1].r
    gaps.push({ i: shown[shown.length - 1].i + 1,
                x: Math.min(rowRect ? rowRect.x + rowRect.width : Infinity, last.x + last.width + 4) })
    return gaps
}

// the gap nearest x: inside a wide cell, its nearer edge
function nearestGap(gaps, x) {
    let best = null
    for (const g of gaps) if (!best || Math.abs(g.x - x) < Math.abs(best.x - x)) best = g
    return best
}

function contains(rect, px, py) {
    return rect !== null && rect !== undefined
        && px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height
}

// What a release does. Over the panel: a cell from the bar comes off, one
// from the shelf goes back. Anywhere else it lands at the last gap shown.
function releaseAction(overPanel, fromBar, at) {
    if (overPanel) return fromBar ? "remove" : "cancel"
    return at ? "place" : "cancel"
}

// Numbers that compare as numbers, objects as their keys: the arranger's
// document against the layout's, to tell an edit from none.
function sameDoc(a, b) {
    if (typeof a === "number" && typeof b === "number") return a === b
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b
    if (Array.isArray(a) !== Array.isArray(b)) return false
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false
        for (let i = 0; i < a.length; ++i) if (!sameDoc(a[i], b[i])) return false
        return true
    }
    const ka = Object.keys(a).filter(k => a[k] !== undefined), kb = Object.keys(b).filter(k => b[k] !== undefined)
    if (ka.length !== kb.length) return false
    for (const k of ka) if (!sameDoc(a[k], b[k])) return false
    return true
}

// A slider's range: the knob's own, widened to hold what the document says.
function range(lo, hi, v) {
    const n = Number(v)
    return isFinite(n) ? { from: Math.min(lo, n), to: Math.max(hi, n) } : { from: lo, to: hi }
}

// A stacked row's height, the bar growing or shrinking with it. An edge row
// is the bar's height whatever it says, so the bar stays.
function withRowHeight(d, v, r, h) {
    const row = v.rows[r]
    if (!row) return
    if (row.at !== "bottom") v.height = (v.height || d.height || 77) + (h - (row.height || 24))
    row.height = h
}

// The bar `H` tall (24 at least). Stacked rows keep their heights; each edge
// row becomes the new bar's height, its cells as far above the bar's bottom as
// before: from `at[r]`, the Position shown, else from its own pads.
function withBarHeight(d, v, H, at) {
    const D = v.height || d.height || 77, N = Math.max(24, Math.round(H))
    v.rows.forEach((row, r) => {
        if (row.at !== "bottom") return
        const h = row.height || 24, t = Number(row.padTop) > 0 ? Number(row.padTop) : 0
        const b = Number(row.padBottom) > 0 ? Number(row.padBottom) : 0
        const c = at && at[r] !== undefined ? at[r] : D - (h - t + b) / 2
        placeEdgeRow(row, N, N - (D - c))
    })
    v.height = N
}

// An edge row's cells centred `c` px below the top of a bar `D` tall: the
// row as tall as the bar, its pads splitting it at `c`.
function placeEdgeRow(row, D, c) {
    const y = Math.max(0, Math.min(D, Math.round(c)))
    row.height = D
    row.padTop = y
    row.padBottom = D - y
}

// The palette key a key's unset face, hover, press or glyph is drawn with;
// `face` is the key's face role ("accent" unset), `resolves(k)` whether the
// theme has k.
function drawnKey(knob, cell, face, resolves) {
    const c = cell || {}
    const has = k => resolves(k) ? k : ""
    switch (knob) {
    case "face": return face
    case "faceHover": return face === "accent" ? (has("accentHover") || face) : face
    case "facePress": return face === "accent" ? (has("accentPress") || has("accentHover") || face) : face
    case "glyphInk": return c.disc === true || c.type === "playdisc" ? "textOnAccent" : "control"
    }
    return ""
}
