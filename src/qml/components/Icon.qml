import QtQuick
import ".."

Item {
    id: root
    property string name
    property string ink: ""
    readonly property var inkRole: ink.length > 0 ? Theme.inkRole(Theme.scoped(ink, root)) : null
    readonly property bool adaptive: inkRole !== null && inkRole.source === "adaptive"
    property Item backdrop: adaptive ? (root.parent, Theme.inkBackdrop(ink, root)) : Theme.backdrop
    readonly property bool sampled: adaptive && Theme.readable(backdrop, root.Window.window)
    readonly property var own: Theme.glyphTable[name]
    readonly property bool ownColours: own !== undefined && typeof own.image === "string" && own.tint !== true
    readonly property bool twin: inkRole !== null && !ownColours
                                 && (Theme.layered(inkRole) || inkRole.source === "adaptive"
                                     || inkRole.opacity < 0.999 || inkRole.colour.a < 0.999)
    property color color: {
        if (ink.length === 0) return "#aaaaaa"
        const k = Theme.scoped(ink, root)
        return k === ink ? Theme[ink] : Theme.inkColour(k)
    }
    property real size: Theme.glyph(14)
    property real strokeWidth: 2
    property real strokePx: 0
    property string textAs: ""
    property bool underline: false

    width: size
    height: size

    readonly property var glyphs: Theme.glyphTable


    Glyph {
        id: plainGlyph
        anchors.fill: parent
        visible: !root.twin
        name: root.name; color: root.color; size: root.size; strokeWidth: root.strokeWidth; strokePx: root.strokePx; textAs: root.textAs
        underline: root.underline; glyphs: root.glyphs
    }
    readonly property real contentWidth: plainGlyph.contentWidth
    readonly property real contentHeight: plainGlyph.contentHeight
    Loader {
        anchors.fill: parent
        active: root.twin && root.visible
        sourceComponent: Item {
            Item {
                width: 0; height: 0; clip: true
                Item {
                    id: coverage
                    width: root.width; height: root.height
                    layer.enabled: true; layer.smooth: true
                    Glyph {
                        anchors.fill: parent
                        name: root.name; color: "#ffffff"; size: root.size; strokeWidth: root.strokeWidth; strokePx: root.strokePx; textAs: root.textAs
                        underline: root.underline; glyphs: root.glyphs
                    }
                }
            }
            StyledFill {
                anchors.fill: parent
                visible: root.inkRole.source !== "adaptive"
                mask: coverage
                kind: root.inkRole.source
                params: root.inkRole.params
                colourA: root.inkRole.colour
                layers: root.inkRole.layers
                opacity: root.inkRole.opacity
                lineHeightPx: root.size
            }
            HueLum {
                anchors.fill: parent
                visible: root.sampled
                backdrop: visible ? root.backdrop : null
                mask: coverage
                hue: root.inkRole.amounts.x
                lum: root.inkRole.amounts.y
                sat: root.inkRole.amounts.z
                opacity: root.inkRole.amounts.w * root.inkRole.opacity
            }
            Loader {
                anchors.fill: parent
                active: root.adaptive && !root.sampled
                source: "InvertMask.qml"
                onLoaded: {
                    const m = item as InvertMask
                    m.source = Qt.binding(() => coverage)
                    m.opacity = Qt.binding(() => root.inkRole.opacity)
                }
            }
        }
    }
    readonly property bool haloOn: inkRole !== null && inkRole.effect.kind !== "off" && inkRole.effect.kind !== "underline" && inkRole.effect.size > 0
    Loader {
        z: -1
        active: root.haloOn && root.visible
        source: "Halo.qml"
        onLoaded: {
            item.width = Qt.binding(() => root.width)
            item.height = Qt.binding(() => root.height)
            item.unit = Qt.binding(() => root.size * 0.06)
            item.shape = glyphShape
            item.effect = Qt.binding(() => root.inkRole.effect)
            item.colour = Qt.binding(() => Theme.inkEffectColour(Theme.scoped(root.ink, root)))
            item.backdrop = Qt.binding(() => Theme.backdrop)
        }
    }
    Component {
        id: glyphShape
        Glyph { name: root.name; size: root.size; strokeWidth: root.strokeWidth; strokePx: root.strokePx; glyphs: root.glyphs
                color: parent.tint }
    }
}
