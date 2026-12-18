import QtQuick
import ".."

Item {
    id: scene
    width: 560; height: 200
    property var look: ({ cut: true, parts: {} })
    property bool hold: true
    readonly property var parts: look.parts
    readonly property string cut: look.cut ? "-cut" : ""
    readonly property var masks: look.masks && typeof look.masks === "object" && Object.keys(look.masks).length ? look.masks : null
    function maskOf(part) { const m = scene.masks ? scene.masks[part] : null; return m && typeof m.image === "string" ? m.image : "" }

    Binding { target: Theme; property: "held"; value: scene.hold }
    Component.onCompleted: Theme.previewing += 1

    Repeater {
        model: scene.masks ? ["tile", "glyph", "wordmark", "top"] : []
        LogoLayer {
            required property string modelData
            anchors.fill: parent
            visible: art.toString().length > 0
            fit: true
            art: scene.maskOf(modelData)
            entry: scene.parts[modelData] || "#ffffff"
        }
    }
    Item {
        visible: !scene.masks
        readonly property real k: Math.min(scene.width * 0.9 / 246, scene.height * 0.9 / 84)
        anchors.centerIn: parent
        width: 246 * k; height: 84 * k
        LogoLayer { anchors.fill: parent; art: "art/lockup-tile" + scene.cut + ".png"; entry: scene.parts.tile || "#ffffff" }
        LogoLayer { anchors.fill: parent; visible: !scene.look.cut; art: "art/lockup-glyph.png"; entry: scene.parts.glyph || "#ffffff" }
        LogoLayer { anchors.fill: parent; art: "art/lockup-wordmark.png"; entry: scene.parts.wordmark || "#ffffff" }
        LogoLayer { anchors.fill: parent; art: "art/lockup-top" + (scene.look.cut ? "-cut" : "-solid") + ".png"; entry: scene.parts.top || "#00000000" }
    }
}
