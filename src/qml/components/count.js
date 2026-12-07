.pragma library

// "1 track", "2 tracks": a count and its noun, singular for one
function of(n, noun) {
    return n + " " + (Number(n) === 1 ? noun : noun + "s")
}
