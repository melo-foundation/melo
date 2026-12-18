import QtQuick
import ".."

Text {
    id: root
    property string ink: "text"
    property string step: ""
    onStepChanged: Theme.applyStep(root, step, () => 1.0, undefined, root)
    property real stepPx: 0
    font.capitalization: Theme.caseOn && !step.length ? Theme.labelCapsOf(root) : Font.MixedCase
    font.family: Theme.fontFamily
    textFormat: Text.PlainText
    readonly property var inkRole: Theme.inkRole(Theme.scoped(ink, root))
    readonly property bool adaptive: inkRole.source === "adaptive"
    readonly property bool styled: Theme.layered(inkRole)
    property bool layoutOnly: false
    readonly property bool twin: !layoutOnly && (adaptive || styled || inkRole.blend.length > 0)
    readonly property var effect: inkRole.effect
    readonly property bool haloOn: effect !== null && effect.kind !== "off" && effect.kind !== "underline"
    property bool lined: false
    onEffectChanged: {
        const u = effect !== null && effect.kind === "underline"
        if (u === lined) return
        lined = u
        font.underline = u
    }
    property bool keepTwin: false
    property Item backdrop: adaptive ? (root.parent, Theme.inkBackdrop(ink, root)) : Theme.backdrop
    readonly property int labelWrap: wrapMode
    readonly property int labelElide: elide
    readonly property int maxLines: maximumLineCount

    readonly property color resolved: {
        const k = Theme.scoped(ink, root)
        return k === ink && Theme[ink] !== undefined ? Theme[ink] : Theme.inkColour(k)
    }
    property color colorOverride: "transparent"
    readonly property color baseColor: colorOverride.a > 0 ? colorOverride : resolved
    property var plate: null
    readonly property bool plateOn: plate !== null && plate !== undefined && plate.active === true
    color: plateOn ? plate.wordColor : (twin && colorOverride.a === 0 ? "transparent" : baseColor)

    property Item halo: null
    property Item twinPart: null
    readonly property bool haloWanted: haloOn && !layoutOnly && (visible || keepTwin)
    readonly property bool twinWanted: twin && colorOverride.a === 0 && (visible || keepTwin)
    onHaloWantedChanged: {
        if (haloWanted && !halo) {
            const h = Parts.make("TextHalo.qml", root, { z: -1, label: root, inside: true })
            if (!h) return
            h.effect = Qt.binding(() => root.effect)
            h.colour = Qt.binding(() => Theme.inkEffectColour(Theme.scoped(root.ink, root)))
            h.backdrop = Qt.binding(() => root.backdrop)
            halo = h
        } else if (!haloWanted && halo) {
            halo.visible = false
            halo.destroy()
            halo = null
        }
    }
    onTwinWantedChanged: {
        if (twinWanted && !twinPart) {
            const t = Parts.make("InkTwin.qml", root, { host: root, z: 0 })
            if (!t) return
            t.anchors.fill = root
            t.visible = Qt.binding(() => !root.plateOn)
            twinPart = t
        } else if (!twinWanted && twinPart) {
            twinPart.visible = false
            twinPart.destroy()
            twinPart = null
        }
    }
}
