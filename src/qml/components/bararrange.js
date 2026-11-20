.pragma library

// The arranger's geometry, apart from the items: where a drop lands, which
// row a pointer means, what a row's knobs read and write. Rects are
// { x, y, width, height } in one space; a missing or zero-width rect is a
// cell not on screen.

// A row's target band: down to its tall cells, across its rect (an edge
// row, which overlaps others: across its cells less end flex spacers). An
// edge row with no tall cell is a band at its pads; a plate is no target.
// `s` is the bar's scale (Theme.bar(1)).
function rowBand(row, rowRect, cellRects, s) {
    if (!rowRect) return null
    const k = s || 1
    const cells = row.cells || []
    const edge = row.at === "bottom"
    if (cells.length === 0 && row.role !== undefined) return null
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

// A drag's targets, taken once as it begins: per row its band, with the
// dragged cell in it, and its gaps, without.
function dragTargets(rows, rowRects, cellRects, from, s) {
    const bands = [], gaps = []
    for (let r = 0; r < rows.length; ++r) {
        bands.push(rowBand(rows[r], rowRects[r], cellRects[r], s))
        gaps.push(dropGaps(rowRects[r], cellRects[r] || [], from && from.r === r ? from.c : -1))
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

// Take the cell at `from` out of its row and put `cell` at `at` (null: nowhere).
// A centred cell keeps the centre within its row; leaving it, the neighbour takes it.
function moveCell(rows, from, at, cell, mark) {
    const c = JSON.parse(JSON.stringify(cell))
    if (from) {
        const cells = rows[from.r].cells
        const was = cells[from.c] && cells[from.c].centre === true
        cells.splice(from.c, 1)
        if (was && at && at.r === from.r) c.centre = true
        else if (was && cells.length) cells[Math.min(from.c, cells.length - 1)].centre = true
    }
    if (at) { if (mark) c._drag = true; rows[at.r].cells.splice(at.i, 0, c) }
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
// it, the shorter. -1 with no band at all.
function targetRow(bands, px, py) {
    let best = -1, bestD = Infinity, bestH = Infinity
    for (let r = 0; r < bands.length; ++r) {
        const b = bands[r]
        if (!b) continue
        const d = distance(b, px, py) + (b.bias || 0)
        if (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && b.height < bestH)) { best = r; bestD = d; bestH = b.height }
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
