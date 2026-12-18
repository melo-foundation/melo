.pragma library

function emerge(p, q) {
    return Math.max(0, (p - 0.5) / 0.5) * Math.max(0, 1 - q / 0.3)
}

function cover(p, videoIn) {
    return 1 - videoIn * (1 - Math.min(1, p * 2))
}
