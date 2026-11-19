import QtQuick
import ".."

// Surface's border, built by Surface only while it has one. It reads the host and
// writes nothing back.
Item {
    id: sb
    required property Surface host
    anchors.fill: parent
    Loader {
        anchors.fill: parent
        active: sb.host.borderStyled
        sourceComponent: Item {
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
                    border.width: sb.host.borderWidth
                }
            }
            StyledFill {
                anchors.fill: parent
                visible: Theme.layered(sb.host.borderR)
                mask: ring
                kind: sb.host.borderR.source
                params: sb.host.borderR.params
                colourA: sb.host.borderR.colour
                layers: sb.host.borderR.layers
                backdrop: sb.host.backdrop
                opacity: sb.host.borderR.opacity
            }
            HueLum {
                anchors.fill: parent
                visible: sb.host.borderR.source === "adaptive"
                backdrop: visible ? sb.host.backdrop : null
                mask: ring
                hue: sb.host.borderR.amounts.x; lum: sb.host.borderR.amounts.y; sat: sb.host.borderR.amounts.z
                opacity: sb.host.borderR.amounts.w * sb.host.borderR.opacity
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
        border.width: sb.host.borderWidth
    }
}
