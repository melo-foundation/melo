import QtQuick
import QtQuick.Shapes
import ".."
import "../.."
import "plate.js" as Plate

// A container's look: a surface inside its insets, or with `shape: "circles"`
// a plate round its laid children. No look builds no look item. The box gives
// doc, layGen, scaled(px) and laidParts().
Loader {
    id: lk
    required property Item box
    readonly property var doc: box.doc || ({})
    readonly property string lookKey: Theme.lookRole(doc.look)
    function px(k, d) { return doc[k] !== undefined ? box.scaled(Number(doc[k])) : d }
    readonly property real inset: px("inset", 0)
    readonly property real insetTop: px("insetTop", inset)
    readonly property real insetRight: px("insetRight", inset)
    readonly property real insetBottom: px("insetBottom", inset)
    readonly property real insetLeft: px("insetLeft", inset)
    readonly property string shape: ["round", "stadium", "circles"].indexOf(doc.shape) >= 0 ? doc.shape : "rect"
    z: -1
    active: lookKey !== ""
    sourceComponent: shape === "circles" ? plateC : boxC

    Component {
        id: boxC
        Surface {
            objectName: "stackLook"
            x: lk.insetLeft
            y: lk.insetTop
            width: lk.box.width - lk.insetLeft - lk.insetRight
            height: lk.box.height - lk.insetTop - lk.insetBottom
            role: lk.lookKey
            radius: lk.shape === "rect" ? 0
                  : lk.shape === "stadium" ? Math.min(width, height) / 2
                  : lk.doc.corners !== undefined ? Math.max(0, lk.box.scaled(Number(lk.doc.corners))) : Theme.radii.medium
        }
    }
    // circles: one round each laid child, `inset` negative grows them
    Component {
        id: plateC
        Shape {
            id: plate
            objectName: "stackPlate"
            width: lk.box.width
            height: lk.box.height
            preferredRendererType: Shape.CurveRenderer
            readonly property var parts: { const dep = lk.box.layGen; return lk.box.laidParts() }
            readonly property real grow: -lk.inset
            readonly property string outline: Plate.path(parts, { pad: grow, neck: lk.px("neck", 0),
                                                                 drop: lk.px("drop", 0), tail: lk.px("tail", 0) })
            readonly property real rampTop: parts.reduce((a, p) => Math.min(a, p.y), Infinity) - grow
            readonly property real rampBottom: parts.reduce((a, p) => Math.max(a, p.y + p.h), -Infinity) + grow
            readonly property var roleR: Theme.role(lk.lookKey)
            readonly property var stops: (roleR && roleR.source === "gradient" && roleR.params
                                          && roleR.params.colours) ? roleR.params.colours : []
            readonly property color flat: roleR ? Qt.rgba(roleR.colour.r, roleR.colour.g, roleR.colour.b,
                                                          roleR.colour.a * roleR.opacity)
                                                : "transparent"
            ShapePath {
                strokeWidth: 0
                strokeColor: "transparent"
                fillColor: plate.stops.length === 0 ? plate.flat : "white"
                fillGradient: plate.stops.length === 0 ? null : plateRamp
                PathSvg { path: plate.outline }
            }
            // every stop the role has, where the role puts it
            readonly property var ramp: {
                const cols = [plate.flat].concat(plate.stops)
                const prm = plate.roleR && plate.roleR.params ? plate.roleR.params : ({})
                const n = plate.stops.length
                const out = []
                let was = 0
                for (let i = 0; i < cols.length; ++i) {
                    let at = 0
                    if (i > 0) {
                        const key = Number(prm["stop" + i])
                        at = Math.max(key > 0 ? key : i / n, was)
                    }
                    was = at
                    out.push({ at: at, c: cols[i] })
                }
                return out
            }
            function rampAt(i) { return ramp[Math.min(i, ramp.length - 1)] }
            LinearGradient {
                id: plateRamp
                x1: 0; y1: isFinite(plate.rampTop) ? plate.rampTop : 0
                x2: 0; y2: isFinite(plate.rampBottom) ? plate.rampBottom : 0
                GradientStop { position: plate.rampAt(0).at; color: plate.rampAt(0).c }
                GradientStop { position: plate.rampAt(1).at; color: plate.rampAt(1).c }
                GradientStop { position: plate.rampAt(2).at; color: plate.rampAt(2).c }
                GradientStop { position: plate.rampAt(3).at; color: plate.rampAt(3).c }
                GradientStop { position: plate.rampAt(4).at; color: plate.rampAt(4).c }
                GradientStop { position: plate.rampAt(5).at; color: plate.rampAt(5).c }
                GradientStop { position: plate.rampAt(6).at; color: plate.rampAt(6).c }
            }
        }
    }
}
