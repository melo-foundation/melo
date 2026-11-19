import QtQuick
import ".."

// A list row's resting face and its ::edge, under the row's hover and selected
// faces; rowAlt on odd rows. Each part is built only while the palette sets it.
Item {
    id: face
    objectName: "rowFace"
    anchors.fill: parent
    z: -1
    readonly property var host: parent
    readonly property bool odd: host && host.index !== undefined && host.index % 2 === 1
    readonly property string sides: Theme.rowEdge
    readonly property real lineW: Theme.rowEdgeWidth
    readonly property string edge: Theme.rowKeys.edge ? Theme.edgeKey(odd ? "rowAlt" : "row", face) : ""
    readonly property bool box: sides === "box" && edge.length > 0

    Repeater {
        model: Theme.rowKeys.face || face.box ? 1 : 0
        Surface {
            objectName: "rowFaceGround"
            anchors.fill: parent
            role: Theme.rowKeys.face ? (face.odd ? "rowAlt" : "row") : ""
            radius: face.host ? face.host.radius : 0
            borderRole: face.box ? face.edge : ""
            borderWidth: face.box ? face.lineW : 0
        }
    }
    Repeater {
        model: face.edge.length === 0 ? [] : face.sides === "both" ? ["top", "bottom"]
             : face.sides === "top" || face.sides === "bottom" ? [face.sides] : []
        Surface {
            required property string modelData
            objectName: "rowEdge_" + modelData
            width: face.width
            height: face.lineW
            y: modelData === "top" ? 0 : face.height - face.lineW
            role: face.edge
        }
    }
}
