.pragma library

// The loading sheen: a band HALF of the item wide each side of `c` (SkeletonClock.sheen,
// -0.3..1.3). A stop past an edge sits on the edge with the colour the band has there, so the
// band slides off whole instead of pinning there at full colour (61% of every sweep).
const HALF = 0.25

function pos(c, k) { return Math.max(0, Math.min(1, c + k * HALF)) }

// how much of the band's peak colour stop k carries where it sits
function weight(c, k) { return Math.max(0, 1 - Math.abs(pos(c, k) - c) / HALF) }

function mix(a, b, t) {
    return Qt.rgba(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t, a.a + (b.a - a.a) * t)
}
