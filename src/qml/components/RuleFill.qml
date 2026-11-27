import QtQuick
import ".."

// A Rule's stack, when its role draws one
StyledFill {
    id: rf
    objectName: "ruleFill"
    readonly property var rule: parent
    anchors.fill: parent
    layers: rf.rule ? rf.rule.r.layers : null
    opacity: rf.rule ? rf.rule.r.opacity : 1
}
