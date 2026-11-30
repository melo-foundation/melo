import QtQuick
import ".."

// Marquee-on-hover text: if the text overflows its box,
// hovering scrolls it to the end and back, looping while hovered.
// Spec: dist = overflow+8px, duration max(4, overflow/30)s, keyframes pause at
// the ends (0-15% start, 45-55% end, 85-100% back), ease-in-out.
Item {
    id: root
    property alias text: label.text
    property alias color: label.color
    property alias font: label.font
    // meaningful only when the text fits: a marquee is left-anchored while it
    // scrolls, and the label is exactly as wide as the box when it does not
    property alias horizontalAlignment: label.horizontalAlignment
    implicitHeight: label.implicitHeight
    // the line's fallback drop (Theme.lineDrop), lifted off the ink; anchors.baseline reads the lifted line
    readonly property real drop: Theme.lineDrop(label)
    baselineOffset: label.baselineOffset - drop
    implicitWidth: label.implicitWidth
    // Clipped only while the marquee runs. Otherwise the label is exactly the
    // box, and a halo, which reaches past the box by its size, would be cut
    // off on every side.
    clip: scrolling

    // A hover-enabled MouseArea BLOCKS hover from reaching items beneath it,
    // so inside list rows the internal HoverHandler never fires. Rows pass
    // their MouseArea here instead; we check its cursor against our bounds.
    property MouseArea hoverSource: null

    // tip: truncated text shows a full-text popup instead of the marquee
    // (grid tiles — a marquee there scrolls the title out of its own card).
    // Hovering ANYWHERE on the hoverSource (the whole tile) counts.
    property bool tip: false

    // maxLines > 1: clamped wrapping — marquee is single-line-only and stays off
    property int maxLines: 1
    // CJK line boxes run tall; grid titles tighten this a touch
    property real lineHeight: 1.0
    // an element step of the theme's typeRamp: its case, tracking and line height
    property string step: ""
    onStepChanged: Theme.applyStep(label, step, () => root.linePx > 0 ? root.linePx : root.lineHeight,
                                   () => root.linePx > 0 ? Text.FixedHeight : Text.ProportionalHeight, root)
    property real stepPx: 0   // the label's font size, for the step's tracking
    // a line is the font's own line: a taller fallback (emoji, CJK) cannot stretch it
    readonly property real linePx: Theme.linePx(label.font, lineHeight)

    // Painted width, for callers centring the text themselves. Clamped
    // implicitWidth is also right for a wrapping title.
    readonly property real contentW: Math.min(label.implicitWidth, width)
    readonly property real overflow: label.implicitWidth - width
    // "doesn't fit": width overflow for single-line, elision for clamped
    readonly property bool clippedText: maxLines > 1 ? label.truncated : overflow > 1
    readonly property bool extHover: hoverSource !== null && hoverSource.containsMouse
        && contains(mapFromItem(hoverSource, hoverSource.mouseX, hoverSource.mouseY))
    readonly property bool hoverNow: hoverSource ? extHover : hoverPart !== null && hoverPart.hovered
    readonly property bool scrolling: !tip && maxLines === 1 && hoverNow && hoverOverflow > 1
    // The marquee's overflow, read as the hover starts and a turn after it moves: an elide switched
    // from inside the label's own layout re-lays it there (Qt 6.12 crashes in positionInlineImages)
    property real hoverOverflow: 0
    property bool overflowWatched: false
    onHoverNowChanged: syncOverflow()
    function syncOverflow() {
        hoverOverflow = hoverNow ? overflow : 0
        if (hoverNow !== overflowWatched) {
            if (hoverNow) overflowChanged.connect(overflowLater)
            else overflowChanged.disconnect(overflowLater)
            overflowWatched = hoverNow
        }
    }
    function overflowLater() { Qt.callLater(syncOverflow) }

    readonly property bool tipHover: hoverSource ? hoverSource.containsMouse : hoverPart !== null && hoverPart.hovered
    onTipHoverChanged: {
        if (!tip) return
        if (tipHover && clippedText) Tip.later(root, tipNow)
        else { Tip.cancel(root); Tip.hide(root) }
    }
    function tipNow() { if (tipHover && clippedText) Tip.show(label.text, root) }
    onVisibleChanged: if (!visible && tip) { Tip.cancel(root); Tip.hide(root) }
    Component.onDestruction: if (tip) Tip.hide(root)
    // Held at zero while the label is still. `overflow` changes with the
    // window, so otherwise every label in the app pushes a new duration into
    // the four animations below on every step of a drag: 69,000 evaluations
    // in four seconds, none of them for a running animation.
    readonly property int ms: scrolling ? Math.max(4, (overflow + 8) / 30) * 1000 : 0
    readonly property real scrollX: label.x   // test hook

    // Only a label with no hoverSource has a hover of its own (an eighth of them)
    property HoverHandler hoverPart: null
    onHoverSourceChanged: syncHover()
    function syncHover() {
        if (!hoverSource && !hoverPart) hoverPart = Parts.make("LabelHover.qml", root)
        else if (hoverPart) hoverPart.enabled = !hoverSource
    }

    // Overridable. The over-artwork ink carries the halo by default. With an ink
    // named, the halo below draws that ink's effect (Qt's style would draw the text
    // ink's on every ink), so only a plain caller with a colour uses Qt's style.
    property int textStyle: ink.length > 0 ? Text.Normal : Theme.textStyle
    property color textStyleColor: ink === "textOverArt" ? Theme.overArtStyleColor
                                                         : Theme.textStyleColor
    // With an ink named, its halo is drawn beneath the words by TextHalo from the
    // coverage of whatever draws (label or twin), and Qt's 1px style stands down so
    // the two do not stack. One layer while an effect is on, none otherwise.
    readonly property var effect: inkRole !== null ? inkRole.effect : null
    readonly property bool haloOn: effect !== null && effect.kind !== "off" && effect.kind !== "underline"
    // `underline`: a line under the words, the label's own; no halo. Written only when
    // an underline comes or goes
    property bool lined: false
    onEffectChanged: {
        const u = effect !== null && effect.kind === "underline"
        if (u === lined) return
        lined = u
        label.font.underline = u
    }
    // The ink role. Set it and the colour comes from the theme's ink entry,
    // and if that entry blends or adapts, the words are drawn through a
    // texture twin that can. Unset, this is a plain label whose caller sets
    // `color`.
    property string ink: ""
    readonly property var inkRole: ink.length > 0 ? Theme.inkRole(Theme.scoped(ink, root)) : null
    readonly property bool adaptive: inkRole !== null && inkRole.source === "adaptive"
    // the block whose one pass fills these words while it has a `blockStack` (TextBlockFill):
    // then they draw in their flat colour
    property var blockHost: null
    readonly property bool styled: inkRole !== null && Theme.layered(inkRole)
                                   && !(blockHost !== null && blockHost.blockStack !== null)
    readonly property bool twin: inkRole !== null && (adaptive || styled || inkRole.blend.length > 0)
    // what an adaptive ink reads: the scene's ground unless a caller hands
    // over something closer (the poster passes its artwork). Without one the
    // ink inverts instead.
    property Item backdrop: adaptive ? (root.parent, Theme.inkBackdrop(ink, root)) : Theme.backdrop
    readonly property int labelWrap: label.wrapMode
    readonly property int labelElide: label.elide
    // what InkTwin draws the twin's lines at: a type step can set them
    readonly property alias labelLineHeight: label.lineHeight
    readonly property alias labelLineMode: label.lineHeightMode
    // Theme has a property for every ink melo names, but a theme may name its
    // own (a deck's readout says `displayInk`), and `Theme[name]` is undefined
    // for those: it reaches the label as an invalid colour and draws black.
    // Theme.inkColour() resolves them.
    Binding {
        target: label; property: "color"
        value: {
            const k = Theme.scoped(root.ink, root)
            return k === root.ink && Theme[root.ink] !== undefined ? Theme[root.ink] : Theme.inkColour(k)
        }
        when: root.ink.length > 0
    }
    // Not Text.CurveRendering in a scrolling view: curve glyphs are geometry
    // that never shares a batch, so every batch rebuild uploads all of it
    // again. A fullscreen card grid was 17 MB a rebuild and 11% of scroll
    // frames late, against 1.7% with this default.
    property int renderType: Text.QtRendering

    Component.onCompleted: {
        syncHover()
        if (hoverNow) syncOverflow()
        // MELO_INK_DEBUG: what an ink-bearing label decided, once it settled
        if (ink.length > 0 && typeof MELO_INK_DEBUG !== "undefined" && MELO_INK_DEBUG)
            (Qt.createQmlObject("import QtQml; Timer { interval: 1500; running: true }", root) as Timer).triggered.connect(inkDebug)
    }
    function inkDebug() {
        console.warn("[ink]", ink, "text=" + text.substring(0, 24),
                     "source=" + (inkRole ? inkRole.source : "-"),
                     "twin=" + twin, "backdrop=" + (backdrop ? backdrop : "null"),
                     "sameWindow=" + (backdrop && root.Window.window
                                      ? (backdrop.Window.window === root.Window.window) : "?"),
                     "haloOn=" + haloOn, "colour=" + label.color)
    }
    // The twin, loaded by source: ScrollText is in every row and tile, so nothing is
    // built and the Melo module is not needed unless the ink blends. It shares
    // `label`'s geometry and x, following the scroll animation rather than its own.
    // Nothing is built for a hidden label; the plain Text is transparent whenever
    // there is a twin, so a label coming back into view never flashes its colour.
    // keepTwin: a label about to fade in builds its twin while hidden, or its words
    // stay transparent until the layer lands and its blend joins the fade late.
    property bool keepTwin: false
    // Built while wanted (the change handlers also run on the first evaluation), beneath
    // the label by z: the halo -1, the twin -0.5.
    property Item twinPart: null
    property Item haloPart: null
    readonly property bool twinWanted: twin && (visible || keepTwin)
    readonly property bool haloWanted: haloOn && (visible || keepTwin)
    onTwinWantedChanged: {
        if (twinWanted && !twinPart) {
            const t = Parts.make("InkTwin.qml", root, { host: root, z: -0.5 })
            if (!t) return
            // the label's drop is a transform, which label.y leaves out
            t.x = Qt.binding(() => label.x); t.y = Qt.binding(() => label.y - root.drop)
            t.width = Qt.binding(() => label.width); t.height = Qt.binding(() => label.height)
            twinPart = t
        } else if (!twinWanted && twinPart) {
            twinPart.visible = false
            twinPart.destroy()
            twinPart = null
        }
    }
    // Beneath the twin: with z: -1, or a styled halo draws on top of styled words.
    onHaloWantedChanged: {
        if (haloWanted && !haloPart) {
            const h = Parts.make("TextHalo.qml", root, { z: -1, label: label })
            if (!h) return
            h.effect = Qt.binding(() => root.effect)
            h.colour = Qt.binding(() => Theme.inkEffectColour(Theme.scoped(root.ink, root)))
            h.backdrop = Qt.binding(() => root.backdrop)
            haloPart = h
        } else if (!haloWanted && haloPart) {
            haloPart.visible = false
            haloPart.destroy()
            haloPart = null
        }
    }

    Text {
        id: label
        renderType: root.renderType
        textFormat: Text.PlainText
        // still laid out when adaptive: it is what the twin above is measured
        // and positioned against, and what the scroll animation moves
        opacity: root.twin ? 0 : 1
        // re-elided in every frame of a resize: about 5 labels a frame, 0.2 ms
        width: root.scrolling ? implicitWidth : root.width
        elide: root.scrolling ? Text.ElideNone : Text.ElideRight
        maximumLineCount: root.maxLines
        wrapMode: root.maxLines > 1 ? Text.Wrap : Text.NoWrap
        lineHeight: root.linePx > 0 ? root.linePx : root.lineHeight
        lineHeightMode: root.linePx > 0 ? Text.FixedHeight : Text.ProportionalHeight
        // Qt's 1px style is the plain-label fallback; with a real halo on it
        // would stack, so it stands down
        style: root.haloOn ? Text.Normal : root.textStyle
        styleColor: root.textStyleColor
        transform: Translate { y: -root.drop }
    }

    // the marquee, built on the first hover that scrolls and kept
    property Animation marquee: null
    onScrollingChanged: if (scrolling && !marquee) marquee = Parts.make("Marquee.qml", root, { host: root, label: label })
}
