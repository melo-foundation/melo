import QtQuick
import ".."

// A Text whose colour is an ink ROLE, and which adapts per pixel when the
// theme asks for it. Everything a Text can do still works; `ink` replaces
// `color`.
Text {
    id: root
    property string ink: "text"
    // an element step of the theme's typeRamp: its case, tracking and line height
    property string step: ""
    onStepChanged: Theme.applyStep(root, step, () => 1.0, undefined, root)
    property real stepPx: 0   // the font size, for the step's tracking
    // textCase: a label's case unless a step sets one; a content site binds Theme.contentCaps, a
    // value (a number with its unit) Font.MixedCase
    font.capitalization: Theme.caseOn && !step.length ? Theme.labelCapsOf(root) : Font.MixedCase
    font.family: Theme.fontFamily
    // titles and names are data: AutoText would render a "<i>" in one, or fetch an <img src>
    textFormat: Text.PlainText
    readonly property var inkRole: Theme.inkRole(Theme.scoped(ink, root))
    readonly property bool adaptive: inkRole.source === "adaptive"
    readonly property bool styled: Theme.layered(inkRole)
    // the layout only, its words drawn elsewhere (TitleWords' letters): no twin, no halo
    property bool layoutOnly: false
    readonly property bool twin: !layoutOnly && (adaptive || styled || inkRole.blend.length > 0)
    readonly property var effect: inkRole.effect
    readonly property bool haloOn: effect !== null && effect.kind !== "off" && effect.kind !== "underline"
    // `underline`: a line under the words, the Text's own; no halo. The font is written
    // only when an underline comes or goes, so a site's own underline stays its own
    property bool lined: false
    onEffectChanged: {
        const u = effect !== null && effect.kind === "underline"
        if (u === lined) return
        lined = u
        font.underline = u
    }
    property bool keepTwin: false   // built while hidden: for a label that fades into view (see ScrollText)
    // what an adaptive ink reads; a reader in another window inverts instead
    property Item backdrop: adaptive ? (root.parent, Theme.inkBackdrop(ink, root)) : Theme.backdrop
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
    // Optional explicit colour override (e.g. PushButton's danger/labelColor) and the
    // WordPlate attached to this word. Kept inside InkText's own bindings so `color`
    // is never hijacked by an external Binding that can fail to restore or collide.
    property color colorOverride: "transparent"
    readonly property color baseColor: colorOverride.a > 0 ? colorOverride : resolved
    property var plate: null
    readonly property bool plateOn: plate !== null && plate !== undefined && plate.active === true
    color: plateOn ? plate.wordColor : (twin && colorOverride.a === 0 ? "transparent" : baseColor)
    // No InkText sets `style`: Qt's 1px style would draw in styleColor regardless of a
    // transparent fill, and would stack under a real halo.

    // Nothing is built for a hidden label (`visible` reads through the parent chain).
    // The plain Text is transparent whenever there is a twin, so a label coming back
    // into view never flashes its plain colour.
    // Built while wanted (the change handlers also run on the first evaluation): the halo
    // beneath this Text's paint (z -1), the twin over it (z 0).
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
