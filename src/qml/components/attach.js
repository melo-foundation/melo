.pragma library
const comps = ({})
function sync(host, on, file, name) {
    let had = null
    for (let i = 0; i < host.children.length; ++i)
        if (host.children[i].objectName === name) { had = host.children[i]; break }
    if (on && !had) {
        if (comps[file] === undefined) comps[file] = Qt.createComponent(file)
        comps[file].createObject(host)
    } else if (!on && had) {
        had.objectName = ""; had.visible = false; had.destroy()
    }
}
function frames(host, was, f) {
    const card = (was & 3) !== (f & 3)
    if (card) {
        sync(host, false, "", "cardEdge")
        const k = f & 3
        if (k) sync(host, true, k === 1 ? "CardRing.qml" : "CardEdge.qml", "cardEdge")
    }
    if ((was >> 2) !== (f >> 2) || (card && (f >> 2))) {
        sync(host, false, "", "cardArtEdge")
        if (f >> 2) sync(host, true, (f >> 2) === 1 ? "CardArtRing.qml" : "CardArtEdge.qml", "cardArtEdge")
    }
    return f
}
