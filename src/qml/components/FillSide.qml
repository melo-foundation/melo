import QtQuick
import ".."

Item {
    id: side
    property StyledFill fill: null
    anchors.fill: parent
    Repeater {
        model: side.fill && side.fill.hasBlend && !side.fill.chained ? side.fill.stack.length : 0
        Loader {
            id: bLoad
            required property int index
            readonly property var modelData: side.fill.stack[index]
            anchors.fill: parent
            z: index
            active: index > 0 && index >= side.fill.firstDrawn
                    && String(modelData.blend || "").length > 0
            source: "BlendLayer.qml"
            Binding {
                target: bLoad.item; property: "host"; value: side.fill; when: bLoad.item !== null
            }
            Binding {
                target: bLoad.item; property: "entry"; value: bLoad.modelData; when: bLoad.item !== null
            }
            Binding {
                target: bLoad.item; property: "picture"; when: bLoad.item !== null
                value: side.fill.pics.built >= 0 && side.fill.pics.count > bLoad.index ? side.fill.pics.itemAt(bLoad.index) : null
            }
            Binding {
                target: bLoad.item; property: "mode"; when: bLoad.item !== null
                value: String(bLoad.modelData.blend || "normal")
            }
        }
    }
    Repeater {
        model: side.fill && side.fill.hasAdaptive ? side.fill.stack.length : 0
        HueLum {
            required property int index
            readonly property var modelData: side.fill.stack[index]
            anchors.fill: parent
            z: index
            visible: index >= side.fill.firstDrawn && Theme.sourceOf(modelData) === "adaptive"
            backdrop: visible ? side.fill.backdrop : null
            mask: side.fill.mask
            readonly property vector4d amt: Theme.adaptiveOf(modelData)
            hue: amt.x; lum: amt.y; sat: amt.z
            opacity: amt.w * (modelData.opacity !== undefined ? modelData.opacity : 1)
                     * Theme.colorOf(modelData, "#ffffff").a
        }
    }
}
