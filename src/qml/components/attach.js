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
    } else if (!on && had) had.destroy()
}
