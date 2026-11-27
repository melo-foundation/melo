import QtQuick
import ".."
import "shadows.js" as Shadows

// A surface's ::shadow, every layer in one pass (shadow.frag), sized for its widest state:
// a state change moves uniforms only. shadows.js builds it: under the surface, beside a
// clipping parent that would cut it off, or round a box (a raised bar over the page).
ShaderEffect {
    id: sh
    objectName: "surfaceShadow"
    property Surface surface: null
    // the item it sits under: the surface, or the clipping parent the surface fills
    property Item face: null
    // the face role at rest
    property string rest: ""
    // the item whose scopes it reads
    property Item scopeItem: surface
    // a box in the parent's coordinates in place of a face
    property bool boxed: false
    property real bx: 0
    property real by: 0
    property real bw: 0
    property real bh: 0
    // a cell wrapper or positioner between the face and this, whose offset it takes
    property Item via: null
    property bool hadFace: false
    onFaceChanged: if (face) hadFace = true; else if (hadFace) destroy()
    // an item view's pooled delegate is only culled, still visible: hidden with it
    property bool pooled: false
    property var poolAt: null
    function onPool() { pooled = true }
    function onReuse() { pooled = false }
    Component.onDestruction: {
        Shadows.forget(sh)
        if (poolAt && poolAt.pooled) { poolAt.pooled.disconnect(onPool); poolAt.reused.disconnect(onReuse) }
    }

    readonly property bool beside: !boxed && face !== null && face !== surface
    // the surface's role, or the face's own hover or playing while that role stays at rest
    readonly property string now: !surface || !face ? rest
        : surface.role.length > 0 && surface.role !== rest ? surface.role
        : Shadows.is(face, "selected") ? Theme.stateRole(rest, "playing")
        : Shadows.is(face, "hovered") ? Theme.stateRole(rest, "hover") : rest
    readonly property var ls: Theme.shadowLayers(now, scopeItem)
    readonly property real reach: Theme.shadowReach(rest, scopeItem)
    readonly property real fw: boxed ? bw : face ? face.width : 0
    readonly property real fh: boxed ? bh : face ? face.height : 0

    x: (boxed ? bx : beside && face ? face.x + (via ? via.x : 0) : 0) - reach
    y: (boxed ? by : beside && face ? face.y + (via ? via.y : 0) : 0) - reach
    width: fw + 2 * reach
    height: fh + 2 * reach
    visible: count > 0 && !pooled
             && (boxed ? bh > 0 : face !== null && (!beside || face.visible && (!via || via.visible)))
             && (!surface || surface.role.length > 0)
    opacity: beside && face ? face.opacity * (via ? via.opacity : 1) : 1
    Component.onCompleted: {
        if (beside) transform = face.transform
        const d = beside ? (via || face) : null, kind = Shadows.viewOf(d)
        poolAt = kind === "grid" ? d.GridView : kind === "list" ? d.ListView : null
        if (poolAt) { poolAt.pooled.connect(onPool); poolAt.reused.connect(onReuse) }
        if (count !== ls.length) apply()
    }

    function geo(l) { return l ? Qt.vector4d(l.dx, l.dy, l.blur, l.spread) : Qt.vector4d(0, 0, 0, 0) }
    function ink(l) {
        if (!l) return Qt.vector4d(0, 0, 0, 0)
        const k = Theme.colorOf(l.colour, "#00000000")
        return Qt.vector4d(k.r * k.a, k.g * k.a, k.b * k.a, k.a)
    }
    function corner(r) { return surface && r >= 0 ? r : surface ? surface.radius : 0 }
    property vector2d size: Qt.vector2d(width, height)
    property vector2d inner: Qt.vector2d(fw, fh)
    property vector4d radii: surface ? Qt.vector4d(corner(surface.topLeftRadius), corner(surface.topRightRadius),
                                                   corner(surface.bottomRightRadius), corner(surface.bottomLeftRadius))
                                     : Qt.vector4d(0, 0, 0, 0)
    // set in one pass when the layers change
    property real count: 0
    property vector4d g0
    property vector4d g1
    property vector4d g2
    property vector4d g3
    property vector4d c0
    property vector4d c1
    property vector4d c2
    property vector4d c3
    function apply() {
        const l = ls
        g0 = geo(l[0]); g1 = geo(l[1]); g2 = geo(l[2]); g3 = geo(l[3])
        c0 = ink(l[0]); c1 = ink(l[1]); c2 = ink(l[2]); c3 = ink(l[3])
        count = l.length
    }
    onLsChanged: apply()
    fragmentShader: "shadow.frag.qsb"
}
