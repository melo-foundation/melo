import QtQuick
import ".."

// A control face's colour change, `motion.face` long: on a state change of a shown face,
// never on an apply (Theme.picking). An empty end fades in the other end's colour, not black
Behavior {
    id: fade
    readonly property Item face: fade.targetProperty.object as Item
    enabled: Theme.motionFace > 0 && !Theme.picking && fade.face !== null && fade.face.visible
    onTargetValueChanged: {
        if (!enabled) return
        const cur = fade.targetProperty.object[fade.targetProperty.name], t = fade.targetValue
        anim.from = cur.a === 0 ? Qt.rgba(t.r, t.g, t.b, 0) : cur
        anim.to = t.a === 0 ? Qt.rgba(cur.r, cur.g, cur.b, 0) : t
    }
    ColorAnimation {
        id: anim
        duration: Theme.motionFace
        easing.type: Theme.motionFaceEase
        easing.bezierCurve: Theme.motionFaceBezier
    }
}
