import QtQuick
import ".."

Item {
    id: seg
    property Item strip
    property string style: "filled"
    property real pad: Theme.tabTrackPad
    property real inset: 2
    property string separator: "none"
    readonly property bool segment: style === "segment"
    visible: (segment || separator !== "none") && strip !== null
    x: strip ? strip.x - pad : 0
    y: strip ? strip.y - pad : 0
    width: strip ? strip.width + pad * 2 : 0
    height: strip ? strip.height + pad * 2 : 0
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
