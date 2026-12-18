.pragma library

const STEP = 50
const MAX = 600000

function clamp(ms) { return Math.max(-MAX, Math.min(MAX, Math.round(ms))) }

function format(ms) {
    const v = clamp(Number(ms) || 0)
    return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + " ms"
}

function parse(text) {
    const m = /^\s*([+\-−]?)\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(ms|s)?\s*$/i.exec(String(text || ""))
    if (!m) return null
    const n = parseFloat(m[2].replace(",", ".")) * ((m[3] || "ms").toLowerCase() === "s" ? 1000 : 1)
    return clamp(m[1] === "" || m[1] === "+" ? n : -n)
}
