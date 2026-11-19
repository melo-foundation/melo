import QtQuick

// A style's picture until its bake lands: the part StyleDetail draws, as
// plain rectangles in the variant's colours and corners. No text, no shader.
ThemeSketch {
    id: ss
    objectName: "styleSketch"
    property string kind: ""
    readonly property real u: height / 84
    readonly property real r: squared ? 0 : 6 * u
    readonly property color text: colourOf("text", "#e0e0e0")
    readonly property color soft: colourOf("textDim", "#a0a0a0")
    readonly property color accent: colourOf("accent", "#3d8fd6")
    readonly property var bgColours: {
        const b = st.background
        const c = b && Array.isArray(b.colours) ? b.colours : []
        return c.length ? c : [colourOf("accent", "#3d8fd6"), window]
    }
    // the whole-window sketch stays under the kinds this one does not cover
    readonly property bool own: kind.length > 0
    Rectangle {
        anchors.fill: parent
        visible: ss.own
        gradient: Gradient {
            GradientStop { position: 0; color: ss.kind === "background" ? ss.bgColours[0] : "#4a5361" }
            GradientStop { position: 1; color: ss.kind === "background" ? ss.bgColours[ss.bgColours.length - 1] : "#2d323b" }
        }
        // the bar, the text, the card and panel, the controls
        Rectangle {
            visible: ss.kind === "player" || ss.kind === "layout"
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width; height: Math.min(parent.height, parent.width * 72 / 720)
            color: ss.st.backMain === "none" ? "transparent" : ss.colourOf("player", ss.chrome)
            Rectangle { x: parent.width * 0.4; y: parent.height * 0.3; width: parent.height * 0.4; height: width; radius: width / 2; color: ss.text }
            Rectangle { x: parent.width * 0.05; y: parent.height * 0.75; width: parent.width * 0.9; height: 2; color: ss.colourOf("scrubberTrack", "#444444") }
            Rectangle { x: parent.width * 0.05; y: parent.height * 0.75; width: parent.width * 0.3; height: 2; color: ss.colourOf("scrubber", ss.accent) }
        }
        Rectangle {
            visible: ss.kind === "type" || ss.kind === "controls" || ss.kind === "size"
            anchors.fill: parent
            color: ss.colourOf("page", ss.window)
            Rectangle { x: 12 * ss.u; y: parent.height * 0.3; width: parent.width * 0.45; height: 10 * ss.u; radius: 2; color: ss.text
                        opacity: ss.kind === "type" ? Math.min(1, 0.4 + Number(ss.st.fontWeight || 400) / 900) : 1 }
            Rectangle { x: 12 * ss.u; y: parent.height * 0.58; width: parent.width * 0.65; height: 7 * ss.u; radius: 2; color: ss.soft
                        visible: ss.kind === "type" }
            Rectangle { x: 12 * ss.u; y: parent.height * 0.6; width: 50 * ss.u; height: 18 * ss.u; radius: ss.r; color: ss.colourOf("button", "#333333")
                        visible: ss.kind !== "type" }
            Rectangle { x: 70 * ss.u; y: parent.height * 0.6; width: 30 * ss.u; height: 16 * ss.u; radius: height / 2; color: ss.accent
                        visible: ss.kind !== "type" }
        }
        Rectangle {
            visible: ss.kind === "window"
            x: 10 * ss.u; y: 10 * ss.u; width: parent.width * 1.5; height: parent.height * 1.5
            radius: ss.winR * 2; color: ss.window
            border.width: ss.st.windowBorder === true ? Math.max(1, Number(ss.st.windowBorderWidth || 1)) : 0
            border.color: ss.colourOf("windowBorder", ss.colourOf("borderStrong", "#555555"))
            Rectangle { width: parent.width; height: 22 * ss.u; topLeftRadius: parent.radius; topRightRadius: parent.radius
                        color: ss.colourOf("title", ss.chrome) }
        }
        Repeater {
            model: ss.kind === "surfaces" || ss.kind === "transparency" || ss.kind === "behaviour" ? 2 : 0
            Rectangle {
                required property int index
                x: index === 0 ? 10 * ss.u : ss.width * 0.52
                y: (index === 0 ? 10 : 20) * ss.u
                width: index === 0 ? ss.width * 0.6 : ss.width * 0.46; height: ss.height - y - 10 * ss.u
                radius: ss.r
                color: index === 0 ? ss.window : ss.colourOf("panel", ss.chrome)
                opacity: ss.kind === "behaviour" && index === 1 && ss.st.fadeMode !== "off" ? Number(ss.st.hoverOpacity || 0.3)
                       : ss.kind === "surfaces" && ss.st.opacity ? Number(ss.st.opacity[index === 0 ? "window" : "panel"] ?? 1)
                       : 1
            }
        }
    }
}
