import QtQuick
import ".."

// A Text whose colour is an ink ROLE, and which adapts per pixel when the
// theme asks for it. Everything a Text can do still works; `ink` replaces
// `color`.
Text {
    id: root
    property string ink: "text"
    font.family: Theme.fontFamily
    // titles and names are data: AutoText would render a "<i>" in one, or fetch an <img src>
    textFormat: Text.PlainText
    readonly property var inkRole: Theme.inkRole(Theme.scoped(ink, root))
    readonly property bool adaptive: inkRole.source === "adaptive"
    readonly property bool styled: Theme.layered(inkRole)
    readonly property bool twin: adaptive || styled || inkRole.blend.length > 0
    readonly property var effect: inkRole.effect
    readonly property bool haloOn: effect !== null && effect.kind !== "off"
    property bool keepTwin: false   // built while hidden: for a label that fades into view (see ScrollText)
    // what an adaptive ink reads; a reader in another window inverts instead
    property Item backdrop: Theme.backdrop
    // what InkTwin asks a host for
    readonly property int labelWrap: wrapMode
    readonly property int labelElide: elide
    readonly property int maxLines: maximumLineCount

    // With a twin the paint stands down but the layout stays (opacity would take the
    // twin with it). A theme's own ink key, named from a bar row, has no Theme
    // property and is resolved through Theme.inkColour.
    readonly property color resolved: {
        const k = Theme.scoped(ink, root)
        return k === ink && Theme[ink] !== undefined ? Theme[ink] : Theme.inkColour(k)
    }
    color: twin ? "transparent" : resolved
    // Qt's 1px style would draw in styleColor regardless of a transparent
    // fill, and would stack under a real halo
    Binding { target: root; property: "style"; value: Text.Normal; when: root.twin || root.haloOn }

    // Nothing is built for a hidden label (`visible` reads through the parent chain).
    // The plain Text is transparent whenever there is a twin, so a label coming back
    // into view never flashes its plain colour.
    // Built while wanted (the change handlers also run on the first evaluation), beneath
    // the caller's children by z: the halo -1, the twin -0.5 (this Text paints nothing
    // while there is a twin).
    property Item halo: null
    property Item twinPart: null
    readonly property bool haloWanted: haloOn && (visible || keepTwin)
    readonly property bool twinWanted: twin && (visible || keepTwin)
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
            const t = Parts.make("InkTwin.qml", root, { host: root, z: -0.5 })
            if (!t) return
            t.anchors.fill = root
            twinPart = t
        } else if (!twinWanted && twinPart) {
            twinPart.visible = false
            twinPart.destroy()
            twinPart = null
        }
    }
}
