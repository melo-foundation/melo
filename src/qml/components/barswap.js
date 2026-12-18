.pragma library

function backingAction(swap, quiet, swapPending) {
    if (swap === "none" || quiet === true) return "snap"
    return swapPending === true ? "hold" : "play"
}

function groundProgress(swapping, morphIn, backT) {
    return swapping === true ? morphIn : backT
}

function barHeight(swapping, fromH, morphIn, settled) {
    return swapping === true && morphIn <= 0 && fromH > 0 ? fromH : settled
}
