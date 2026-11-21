.pragma library

// A linked video's audio delay, as VLC and mpv give it: ms, positive plays the
// audio later than the picture; nudges are VLC's 50 ms.
const STEP = 50
const MAX = 600000

function clamp(ms) { return Math.max(-MAX, Math.min(MAX, Math.round(ms))) }

function format(ms) {
    const v = clamp(Number(ms) || 0)
    return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + " ms"
}

// "120", "+120 ms", "-1.5 s", "−80": whole ms, or null for anything else
function parse(text) {
    const m = /^\s*([+\-−]?)\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(ms|s)?\s*$/i.exec(String(text || ""))
    if (!m) return null
    const n = parseFloat(m[2].replace(",", ".")) * ((m[3] || "ms").toLowerCase() === "s" ? 1000 : 1)
    return clamp(m[1] === "" || m[1] === "+" ? n : -n)
}
