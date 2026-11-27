import QtQuick
import ".."

// The track and the travelling segmentActive pill behind a strip of segment-style
// SelectTabs, which draw only their words, and the separators between a strip's
// tabs. Shown only when the strip's kind is segment or it has separators, so a
// site places it once.
Item {
    id: seg
    property Item strip          // the Row of SelectTabs
    property string style: "filled"
    property real pad: Theme.tabTrackPad   // the track around the strip
    property real inset: 2       // the pill inside a tab, sideways
    // the mark between two tabs: none | "|" | "/" (Theme.tabSeparator, chipSeparator)
    property string separator: "none"
    readonly property bool segment: style === "segment"
    visible: (segment || separator !== "none") && strip !== null
    x: strip ? strip.x - pad : 0
    y: strip ? strip.y - pad : 0
    width: strip ? strip.width + pad * 2 : 0
    height: strip ? strip.height + pad * 2 : 0
    // the active tab: reading each child's active registers it, so a
    // change of selection moves the pill
    readonly property Item active: {
        if (!strip) return null
        const cs = strip.children
        for (let i = 0; i < cs.length; ++i)
            if (cs[i].visible && cs[i].active === true) return cs[i]
        return null
    }
    Surface {
        anchors.fill: parent
        visible: seg.segment
        radius: Theme.pill(height / 2)
        role: "button"
        borderRole: "border"
        borderWidth: 1
    }
    // The pill animates only when the selection changes, never on a relayout
    // (back from the mini player, a resize). It follows `shown`, which only
    // settle() sets, after `travelling` is on; following `active` directly
    // would race the handler. settle() waits a tick because choosing a tab to
    // the right turns the old one off first, so `active` passes through null.
    property Item shown: null
    property bool travelling: false
    onActiveChanged: Qt.callLater(settle)
    function settle() {
        if (active === shown) return
        travelling = shown !== null && active !== null
        if (travelling) travelEnd.restart()
        shown = active
    }
    Component.onCompleted: shown = active
    Timer { id: travelEnd; interval: Theme.motionMove + 50; onTriggered: seg.travelling = false }
    Surface {
        visible: seg.segment && seg.shown !== null
        x: seg.pad + (seg.shown ? seg.shown.x : 0) + seg.inset
        y: seg.pad + (seg.shown ? seg.shown.y : 0)
        width: seg.shown ? seg.shown.width - seg.inset * 2 : 0
        height: seg.shown ? seg.shown.height : 0
        radius: Theme.pill(height / 2)
        role: "segmentActive"
        Behavior on x { enabled: seg.travelling; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
        Behavior on width { enabled: seg.travelling; NumberAnimation { duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier } }
    }
    // the strip's tabs, in order; a count, so a relayout moves the marks and builds none
    readonly property var tabs: {
        if (separator === "none" || !strip) return []
        const cs = strip.children, out = []
        for (let i = 0; i < cs.length; ++i) if (cs[i].label !== undefined) out.push(cs[i])
        return out
    }
    Repeater {
        model: Math.max(0, seg.tabs.length - 1)
        InkText {
            required property int index
            // the shown tab before this gap and the next shown one; a hidden one is skipped
            readonly property Item before: {
                for (let i = index; i >= 0; --i) { const t = seg.tabs[i]; if (t.visible && t.width > 0) return t }
                return null
            }
            readonly property Item after: {
                for (let i = index + 1; i < seg.tabs.length; ++i) { const t = seg.tabs[i]; if (t.visible && t.width > 0) return t }
                return null
            }
            readonly property Item next: seg.tabs[index + 1]
            objectName: "stripSeparator"
            visible: before !== null && after === next && next.visible && next.width > 0
            // midway between the neighbours' drawn words, so the air is even on both sides at any squeeze
            x: before && after ? seg.pad + (before.x + (before instanceof SelectTab ? (before as SelectTab).inkRight : before.width)
                                            + after.x + (after instanceof SelectTab ? (after as SelectTab).inkLeft : 0)) / 2 - width / 2 : 0
            y: before ? seg.pad + before.y + before.height / 2 - height / 2 : 0
            text: seg.separator
            ink: "textDim"
            font { pixelSize: Theme.fs(before instanceof SelectTab ? (before as SelectTab).fontSize : 12, "label")
                   family: Theme.fontFamily; weight: Theme.weightBase }
        }
    }
}
