.pragma library
// A part built on `host` from `file` while `on`, found again by `name`; none otherwise,
// so a theme that does not set the part pays no object for it
const comps = ({})
function sync(host, on, file, name) {
    let had = null
    for (let i = 0; i < host.children.length; ++i)
        if (host.children[i].objectName === name) { had = host.children[i]; break }
    if (on && !had) {
        if (comps[file] === undefined) comps[file] = Qt.createComponent(file)
        comps[file].createObject(host)
    } else if (!on && had) {
        // unnamed and hidden at once: destroy() waits for the event loop
        had.objectName = ""; had.visible = false; had.destroy()
    }
}
// A card's edge and its picture's frame for `f`, card kind + 4 x picture kind (Theme.edgeKind):
// kind 1 a bare ring, 2 the full Surface.
// Builds only what changed from `was`; returns what is built.
function frames(host, was, f) {
    const card = (was & 3) !== (f & 3)
    if (card) {
        sync(host, false, "", "cardEdge")
        const k = f & 3
        if (k) sync(host, true, k === 1 ? "CardRing.qml" : "CardEdge.qml", "cardEdge")
    }
    // the picture's frame stays above the card's edge
    if ((was >> 2) !== (f >> 2) || (card && (f >> 2))) {
        sync(host, false, "", "cardArtEdge")
        if (f >> 2) sync(host, true, (f >> 2) === 1 ? "CardArtRing.qml" : "CardArtEdge.qml", "cardArtEdge")
    }
    return f
}
