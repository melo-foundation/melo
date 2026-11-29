import QtQuick
import ".."

// The window's background drawn over a structural surface's fill and under
// what sits on it: Theme.bgOver's layer, sampled at the window point under
// each pixel (bgover.vert), so it lines up with the background on the ground.
ShaderEffect {
    id: over
    property var host: null
    readonly property var bg: Theme.bgOver
    property variant src: bg
    readonly property size size: Qt.size(width, height)
    readonly property bool cutTop: host !== null && host.overBackgroundTop > 0
    readonly property vector4d radii: host ? Qt.vector4d(
        cutTop ? 0 : host.topLeftRadius >= 0 ? host.topLeftRadius : host.radius,
        cutTop ? 0 : host.topRightRadius >= 0 ? host.topRightRadius : host.radius,
        host.bottomRightRadius >= 0 ? host.bottomRightRadius : host.radius,
        host.bottomLeftRadius >= 0 ? host.bottomLeftRadius : host.radius) : Qt.vector4d(0, 0, 0, 0)
    readonly property size winSize: bg ? Qt.size(bg.width, bg.height) : Qt.size(1, 1)
    readonly property size winRadii: bg ? Qt.size(bg.cornerTop, bg.cornerBottom) : Qt.size(0, 0)
    vertexShader: Qt.resolvedUrl("bgover.vert.qsb")
    fragmentShader: Qt.resolvedUrl("bgover.frag.qsb")
}
