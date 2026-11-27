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
    readonly property real lineW: Theme.edgeWidthsOn ? Theme.edgeWidth(edge, Theme.rowEdgeWidth) : Theme.rowEdgeWidth
    readonly property string edge: Theme.rowEdgeSet ? Theme.edgeKey(odd ? "rowAlt" : "row", face) : ""
    readonly property bool box: sides === "box" && edge.length > 0

    Repeater {
        model: Theme.rowFaceSet || face.box ? 1 : 0
        Surface {
            objectName: "rowFaceGround"
            anchors.fill: parent
            role: Theme.rowFaceSet ? (face.odd ? "rowAlt" : "row") : ""
            radius: face.host ? face.host.radius : 0
            borderRole: face.box ? face.edge : ""
            borderWidth: face.box ? face.lineW : 0
        }
    }
    // the lines on the sides `rowEdge` names: a plain colour bare, a fill or blend a Surface
    readonly property var lines: edge.length === 0 ? [] : sides === "both" ? ["top", "bottom"]
         : sides === "top" || sides === "bottom" ? [sides] : []
    readonly property bool lineFill: edge.length > 0 && (Theme.layered(Theme.role(edge)) || Theme.role(edge).source === "adaptive"
                                                         || Theme.role(edge).blend.length > 0)
    Repeater {
        model: face.lineFill ? [] : face.lines
        Rectangle {
            required property string modelData
            objectName: "rowEdge_" + modelData
            width: face.width
            height: face.lineW
            y: modelData === "top" ? 0 : face.height - face.lineW
            color: Theme.roleColour(face.edge)
        }
    }
    Repeater {
        model: face.lineFill ? face.lines : []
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
