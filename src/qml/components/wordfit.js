.pragma library

function fit(tabs, natural, room, keep) {
    const over = natural - room
    if (room <= 0 || over <= 0 || !tabs.length) return { squeeze: 0, cap: -1 }
    const n = tabs.length
    let side = 1e9
    for (const t of tabs) side = Math.min(side, t.padL - keep, t.padR - keep)
    const squeeze = Math.max(0, Math.min(side, over / (2 * n)))
    const rest = over - 2 * n * squeeze
    if (rest <= 0) return { squeeze: squeeze, cap: -1 }
    const ws = tabs.filter(t => !t.active).map(t => t.implicitWidth - 2 * squeeze)
    if (!ws.length) return { squeeze: squeeze, cap: -1 }
    const want = ws.reduce((a, b) => a + b, 0) - rest
    let lo = 0, hi = Math.max.apply(null, ws)
    for (let i = 0; i < 30; ++i) {
        const c = (lo + hi) / 2
        if (ws.reduce((a, w) => a + Math.min(w, c), 0) > want) hi = c; else lo = c
    }
    return { squeeze: squeeze, cap: Math.floor(lo) }
}
function widthOf(t, f) {
    return f.cap >= 0 && !t.active ? Math.min(t.implicitWidth - 2 * f.squeeze, f.cap) : t.implicitWidth - 2 * f.squeeze
}
function roomOf(t, f) {
    const w = widthOf(t, f)
    return f.cap >= 0 && w < t.implicitWidth - 2 * f.squeeze ? Math.max(0, w - t.padL - t.padR + 2 * f.squeeze) : -1
}
