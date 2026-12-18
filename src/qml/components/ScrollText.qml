import QtQuick
import ".."

Item {
    id: root
    property alias text: label.text
    property alias color: label.color
    property alias font: label.font
    property alias horizontalAlignment: label.horizontalAlignment
    implicitHeight: label.implicitHeight
    readonly property real drop: Theme.lineDrop(label)
    baselineOffset: label.baselineOffset - drop
    implicitWidth: label.implicitWidth
    clip: scrolling

    property MouseArea hoverSource: null

    property bool tip: false

    property int maxLines: 1
    property real lineHeight: 1.0
    property string step: ""
    onStepChanged: Theme.applyStep(label, step, () => root.linePx > 0 ? root.linePx : root.lineHeight,
                                   () => root.linePx > 0 ? Text.FixedHeight : Text.ProportionalHeight, root)
    property real stepPx: 0
    readonly property real linePx: Theme.linePx(label.font, lineHeight)

    readonly property real contentW: Math.min(label.implicitWidth, width)
    readonly property real overflow: label.implicitWidth - width
    readonly property bool clippedText: maxLines > 1 ? label.truncated : overflow > 1
    readonly property bool extHover: hoverSource !== null && hoverSource.containsMouse
        && contains(mapFromItem(hoverSource, hoverSource.mouseX, hoverSource.mouseY))
    readonly property bool hoverNow: hoverSource ? extHover : hoverPart !== null && hoverPart.hovered
    readonly property bool scrolling: !tip && maxLines === 1 && hoverNow && hoverOverflow > 1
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
    readonly property int ms: scrolling ? Math.max(4, (overflow + 8) / 30) * 1000 : 0
    readonly property real scrollX: label.x

    property HoverHandler hoverPart: null
    onHoverSourceChanged: syncHover()
    function syncHover() {
        if (!hoverSource && !hoverPart) hoverPart = Parts.make("LabelHover.qml", root)
        else if (hoverPart) hoverPart.enabled = !hoverSource
    }

    property int textStyle: ink.length > 0 ? Text.Normal : Theme.textStyle
    property color textStyleColor: ink === "textOverArt" ? Theme.overArtStyleColor
                                                         : Theme.textStyleColor
    readonly property var effect: inkRole !== null ? inkRole.effect : null
    readonly property bool haloOn: effect !== null && effect.kind !== "off" && effect.kind !== "underline"
    property bool lined: false
    onEffectChanged: {
        const u = effect !== null && effect.kind === "underline"
        if (u === lined) return
        lined = u
        label.font.underline = u
    }
    property string ink: ""
    readonly property var inkRole: ink.length > 0 ? Theme.inkRole(Theme.scoped(ink, root)) : null
    readonly property bool adaptive: inkRole !== null && inkRole.source === "adaptive"
    property var blockHost: null
    readonly property bool styled: inkRole !== null && Theme.layered(inkRole)
                                   && !(blockHost !== null && blockHost.blockStack !== null)
    readonly property bool twin: inkRole !== null && (adaptive || styled || inkRole.blend.length > 0)
    property Item backdrop: adaptive ? (root.parent, Theme.inkBackdrop(ink, root)) : Theme.backdrop
    readonly property int labelWrap: label.wrapMode
    readonly property int labelElide: label.elide
    readonly property alias labelLineHeight: label.lineHeight
    readonly property alias labelLineMode: label.lineHeightMode
    Binding {
        target: label; property: "color"
        value: {
            const k = Theme.scoped(root.ink, root)
            return k === root.ink && Theme[root.ink] !== undefined ? Theme[root.ink] : Theme.inkColour(k)
        }
        when: root.ink.length > 0
    }
    property int renderType: Text.QtRendering

    Component.onCompleted: {
        syncHover()
        if (hoverNow) syncOverflow()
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
    property bool keepTwin: false
    property Item twinPart: null
    property Item haloPart: null
    readonly property bool twinWanted: twin && (visible || keepTwin)
    readonly property bool haloWanted: haloOn && (visible || keepTwin)
    onTwinWantedChanged: {
        if (twinWanted && !twinPart) {
            const t = Parts.make("InkTwin.qml", root, { host: root, z: -0.5 })
            if (!t) return
            t.x = Qt.binding(() => label.x); t.y = Qt.binding(() => label.y - root.drop)
            t.width = Qt.binding(() => label.width); t.height = Qt.binding(() => label.height)
            twinPart = t
        } else if (!twinWanted && twinPart) {
            twinPart.visible = false
            twinPart.destroy()
            twinPart = null
        }
    }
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
        opacity: root.twin ? 0 : 1
        width: root.scrolling ? implicitWidth : root.width
        elide: root.scrolling ? Text.ElideNone : Text.ElideRight
        maximumLineCount: root.maxLines
        wrapMode: root.maxLines > 1 ? Text.Wrap : Text.NoWrap
        lineHeight: root.linePx > 0 ? root.linePx : root.lineHeight
        lineHeightMode: root.linePx > 0 ? Text.FixedHeight : Text.ProportionalHeight
        style: root.haloOn ? Text.Normal : root.textStyle
        styleColor: root.textStyleColor
        transform: Translate { y: -root.drop }
    }

    property Animation marquee: null
    onScrollingChanged: if (scrolling && !marquee) marquee = Parts.make("Marquee.qml", root, { host: root, label: label })
}
