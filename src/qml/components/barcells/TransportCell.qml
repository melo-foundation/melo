import QtQuick
import "../barstyles"
import "../.."

TransportButton {
    required property var host
    which: host.type === "playdisc" ? "play" : host.type
    disc: host.type === "playdisc" || host.doc.disc === true
    role: Theme.lookRole(host.doc.face) || "accent"
    readonly property bool inlineFace: role.charAt(0) === "~"
    hoverRole: host.doc.faceHover ? Theme.lookRole(host.doc.faceHover) : hoverOf(role)
    pressRole: host.doc.facePress ? Theme.lookRole(host.doc.facePress) : inlineFace ? hoverRole : pressOf(role)
    glyphInk: Theme.lookRole(host.doc.glyphInk)
    readonly property real ownSize: Theme.sizePx(host.doc.size) || 28
    size: Theme.ctl(ownSize)
    glyphSize: Theme.ctl(host.doc.glyph || ownSize * 0.62)
    pillW: host.doc.discW > 0 ? Theme.ctl(host.doc.discW) : 0
    pillH: host.doc.discH > 0 ? Theme.ctl(host.doc.discH) : 0
}
