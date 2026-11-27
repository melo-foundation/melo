import QtQuick
import ".."

// Surface's border, built by Surface only while it has one. It reads the host and
// writes nothing back.
Item {
    id: sb
    objectName: "surfaceRings"
    required property Surface host
    anchors.fill: parent
    // an ::edge entry's own width, else the caller's; under headerGrid a control's 1 px frame is the grid's rule
    readonly property real own: Theme.edgeWidthsOn && sb.host.borderRole.length > 0
        ? Theme.edgeWidth(Theme.edgeOf(sb.host.role, sb.host, sb.host.borderRole), sb.host.borderWidth) : sb.host.borderWidth
    readonly property real w: Theme.lineW(own)
    Loader {
        anchors.fill: parent
        active: sb.host.borderStyled || sb.host.borderKept
        sourceComponent: Item {
            id: kept
            visible: sb.host.borderStyled
            // at rest a kept ring holds its fill edge, so a hover only shows it
            readonly property var e: sb.host.borderStyled || !sb.host.borderKept ? sb.host.borderR
                : Theme.role(sb.host.keptEdge.length > 0 ? sb.host.keptEdge : Theme.stateFillOf(sb.host))
            Item {
                width: 0; height: 0; clip: true
                Rectangle {
                    id: ring
                    width: sb.host.width; height: sb.host.height
                    layer.enabled: true
                    color: "transparent"
                    radius: sb.host.radius
                    topLeftRadius: sb.host.topLeftRadius >= 0 ? sb.host.topLeftRadius : sb.host.radius
                    topRightRadius: sb.host.topRightRadius >= 0 ? sb.host.topRightRadius : sb.host.radius
                    bottomLeftRadius: sb.host.bottomLeftRadius >= 0 ? sb.host.bottomLeftRadius : sb.host.radius
                    bottomRightRadius: sb.host.bottomRightRadius >= 0 ? sb.host.bottomRightRadius : sb.host.radius
                    border.color: "#ffffff"
                    border.width: sb.w
                }
            }
            StyledFill {
                anchors.fill: parent
                visible: kept.e !== null && Theme.layered(kept.e)
                mask: ring
                kind: kept.e ? kept.e.source : "colour"
                params: kept.e ? kept.e.params : Theme.styledOf(null)
                colourA: kept.e ? kept.e.colour : "transparent"
                layers: kept.e ? kept.e.layers : null
                backdrop: sb.host.backdrop
                opacity: kept.e ? kept.e.opacity : 0
            }
            HueLum {
                anchors.fill: parent
                visible: kept.e !== null && kept.e.source === "adaptive"
                backdrop: visible ? sb.host.backdrop : null
                mask: ring
                hue: kept.e ? kept.e.amounts.x : 0
                lum: kept.e ? kept.e.amounts.y : 0
                sat: kept.e ? kept.e.amounts.z : 0
                opacity: kept.e ? kept.e.amounts.w * kept.e.opacity : 0
            }
        }
    }
    Rectangle {
        anchors.fill: parent
        visible: sb.host.borderColor.a > 0 && !sb.host.borderStyled
        color: "transparent"
        radius: sb.host.radius
        topLeftRadius: sb.host.topLeftRadius >= 0 ? sb.host.topLeftRadius : sb.host.radius
        topRightRadius: sb.host.topRightRadius >= 0 ? sb.host.topRightRadius : sb.host.radius
        bottomLeftRadius: sb.host.bottomLeftRadius >= 0 ? sb.host.bottomLeftRadius : sb.host.radius
        bottomRightRadius: sb.host.bottomRightRadius >= 0 ? sb.host.bottomRightRadius : sb.host.radius
        border.color: sb.host.borderColor
        border.width: sb.w
    }
}
