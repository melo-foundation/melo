import QtQuick

// A theme at a glance until its bake lands: its window, title bar, header,
// page, two cards, an accent and its player bar as plain rectangles in the
// theme's own colours and corners. Nothing here shapes text or runs a shader,
// so a grid of them costs next to nothing to build.
Item {
    id: sk
    objectName: "themeSketch"
    property var resolved: ({ palette: ({}), settings: ({}) })
    readonly property var pal: resolved && resolved.palette ? resolved.palette : ({})
    readonly property var st: resolved && resolved.settings ? resolved.settings : ({})
    // an entry's colour: a colour, a fill's base, or a stack's bottom layer
    function colourOf(name, fallback) {
        let e = sk.pal[name]
        if (e && typeof e === "object" && e.layers && e.layers.length) e = e.layers[0]
        if (e && typeof e === "object") e = e.colour
        return typeof e === "string" && e.length ? e : fallback
    }
    readonly property bool squared: st.cornerStyle === "squared"
    readonly property real k: width / 240
    readonly property real winR: squared ? 0 : (st.windowRadius !== undefined ? Number(st.windowRadius) : 8) * k / 2
    readonly property real cardR: squared ? 0 : 4 * k
    readonly property color window: colourOf("window", "#1b1b1b")
    readonly property color chrome: colourOf("chrome", window)

    Rectangle {
        anchors.fill: parent
        color: "#3a3f47"
    }
    Rectangle {
        anchors.fill: parent
        radius: sk.winR
        color: sk.window
        clip: true
        Rectangle { width: parent.width; height: 13 * sk.k; color: sk.colourOf("title", sk.chrome) }
        Rectangle {
            y: 13 * sk.k; width: parent.width; height: 31 * sk.k
            color: sk.chrome
            Rectangle { x: 6 * sk.k; y: 4 * sk.k; width: parent.width - 12 * sk.k; height: 11 * sk.k; radius: sk.cardR
                        color: sk.colourOf("input", sk.colourOf("button", "#2a2a2a")) }
            Rectangle { x: 6 * sk.k; y: 18 * sk.k; width: 30 * sk.k; height: 10 * sk.k; radius: sk.squared ? 0 : 5 * sk.k
                        color: sk.colourOf("buttonActive", sk.colourOf("selected", "#333333")) }
        }
        Rectangle {
            y: 44 * sk.k; width: parent.width; height: parent.height - y - 38 * sk.k
            color: sk.colourOf("page", "transparent")
            Row {
                x: 7 * sk.k; y: 12 * sk.k
                spacing: 5 * sk.k
                Repeater {
                    model: ["card", "cardSelected"]
                    Rectangle {
                        required property string modelData
                        width: 58 * sk.k; height: 46 * sk.k; radius: sk.cardR
                        color: sk.colourOf(modelData, sk.colourOf("card", "#222222"))
                        Rectangle { width: parent.width; height: 30 * sk.k; radius: sk.cardR; color: "#6c7a96" }
                    }
                }
                Rectangle { width: 50 * sk.k; height: 11 * sk.k; radius: sk.cardR; color: sk.colourOf("accent", "#3d8fd6") }
            }
        }
        Rectangle {
            anchors.bottom: parent.bottom
            width: parent.width; height: 38 * sk.k
            color: sk.st.backMain === "none" ? "transparent" : sk.colourOf("player", sk.chrome)
            Rectangle { x: 12 * sk.k; y: parent.height * 0.62; width: parent.width - 24 * sk.k; height: Math.max(1, 2 * sk.k)
                        color: sk.colourOf("scrubberTrack", sk.colourOf("button", "#444444")) }
            Rectangle { x: 12 * sk.k; y: parent.height * 0.62; width: (parent.width - 24 * sk.k) * 0.35; height: Math.max(1, 2 * sk.k)
                        color: sk.colourOf("scrubber", sk.colourOf("accent", "#3d8fd6")) }
        }
    }
}
