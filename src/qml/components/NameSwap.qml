import QtQuick
import ".."

QtObject {
    id: sw
    required property Item label
    property string text
    property string shown: text
    readonly property bool running: copy !== null
    readonly property ScrollText scroller: label ? ((label as SkeletonText)?.scroller ?? (label as ScrollText)) : null

    property var isSwap: () => typeof PlayerState !== "undefined" && PlayerState.namesSwapping()

    property ScrollText copy: null
    property real base: 1
    property bool waiting: false

    onTextChanged: {
        if (sw.text === shown) { waiting = false; return }
        const swap = isSwap()
        if (!swap || !shown.length || !sw.text.length || !Theme.fades || Theme.motionSwap <= 0 || !scroller
                || !label.visible || (label as SkeletonText)?.loading === true) {
            waiting = false
            settle()
            shown = sw.text
            return
        }
        if (scroller.scrolling) { waiting = true; watchMarquee(); return }
        go()
    }

    readonly property Connections scrollWatch: Connections {
        target: sw.waiting ? sw.scroller : null
        function onScrollingChanged() { if (!sw.scroller.scrolling) sw.go() }
    }
    function watchMarquee() {
        const m = scroller.marquee as Marquee
        if (m) m.looped.connect(sw.atLoop)
    }
    function atLoop() {
        const m = scroller.marquee as Marquee
        if (m) m.looped.disconnect(sw.atLoop)
        if (!waiting) return
        go()
        Qt.callLater(() => { if (sw.scroller && sw.scroller.marquee && sw.scroller.scrolling) sw.scroller.marquee.restart() })
    }

    function go() {
        waiting = false
        if (text === shown) return
        settle()
        const s = scroller
        base = s.opacity
        let host = s.parent
        while (host.parent && "populate" in host) host = host.parent
        const at = s.mapToItem(host, 0, 0)
        copy = Parts.make("ScrollText.qml", host, {
            x: at.x, y: at.y, width: s.width, height: s.height, z: host === s.parent ? s.z : 1,
            text: shown, ink: s.ink.length ? Theme.scoped(s.ink, s) : "", step: s.step, font: s.font, color: s.color,
            horizontalAlignment: s.horizontalAlignment, maxLines: s.maxLines, lineHeight: s.lineHeight,
            renderType: s.renderType, keepTwin: true, opacity: base })
        if (copy && s.ink.length && s.backdrop) copy.backdrop = s.backdrop
        if (copy) copy.width = Qt.binding(() => s.width)
        s.opacity = 0
        shown = text
        fade.restart()
    }
    function settle() {
        if (!copy) return
        fade.stop()
        scroller.opacity = base
        copy.visible = false
        copy.destroy()
        copy = null
    }

    readonly property ParallelAnimation fade: ParallelAnimation {
        NumberAnimation { target: sw.scroller; property: "opacity"; from: 0; to: sw.base
                          duration: Theme.motionSwap; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
        NumberAnimation { target: sw.copy; property: "opacity"; to: 0
                          duration: Theme.motionSwap; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
        onFinished: sw.settle()
    }
}
