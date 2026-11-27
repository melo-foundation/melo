import QtQuick
import "../barstyles"
import "../.."

TransportButton {
    required property var host
    which: host.type === "playdisc" ? "play" : host.type
    // Any of the three may ask for a disc, since some players draw the whole
    // transport as discs; `playdisc` is a play that carries one without
    // saying.
    disc: host.type === "playdisc" || host.doc.disc === true
    role: Theme.lookRole(host.doc.face) || "accent"
    // a face without faceHover hovers as hoverOf says; an inline one presses on its hover
    readonly property bool inlineFace: role.charAt(0) === "~"
    hoverRole: host.doc.faceHover ? Theme.lookRole(host.doc.faceHover) : hoverOf(role)
    pressRole: host.doc.facePress ? Theme.lookRole(host.doc.facePress) : inlineFace ? hoverRole : pressOf(role)
    glyphInk: Theme.lookRole(host.doc.glyphInk)
    // px or a size step
    readonly property real ownSize: Theme.sizePx(host.doc.size) || 28
    size: Theme.ctl(ownSize)
    glyphSize: Theme.ctl(host.doc.glyph || ownSize * 0.62)
    // a pill, when the document gives it a width and a height of its own
    // a pill disc, or a key wider than it is high
    pillW: host.doc.discW > 0 ? Theme.ctl(host.doc.discW) : 0
    pillH: host.doc.discH > 0 ? Theme.ctl(host.doc.discH) : 0
}
