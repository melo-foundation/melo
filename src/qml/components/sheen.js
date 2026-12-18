.pragma library

const HALF = 0.25

function pos(c, k) { return Math.max(0, Math.min(1, c + k * HALF)) }

function weight(c, k) { return Math.max(0, 1 - Math.abs(pos(c, k) - c) / HALF) }

function mix(a, b, t) {
    return Qt.rgba(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t, a.a + (b.a - a.a) * t)
}
