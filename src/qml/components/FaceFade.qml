import QtQuick
import ".."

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
