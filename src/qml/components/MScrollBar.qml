import QtQuick
import QtQuick.Controls as QQC
import ".."

QQC.ScrollBar {
    id: sb
    property Flickable scroller: null
    property Item edge: parent
    x: {
        if (!edge) return 0
        const left = edge === parent ? 0 : edge.x
        return mirrored ? left : left + edge.width - width
    }
    y: scroller ? scroller.y : 0
    height: scroller ? scroller.height : implicitHeight
    visible: (!scroller || scroller.visible) && policy !== QQC.ScrollBar.AlwaysOff
             && (policy === QQC.ScrollBar.AlwaysOn || (block && mainWindow) || size < 1)
    readonly property bool block: Theme.scrollbars === "block"
    readonly property bool slider: Theme.scrollbars === "slider" || block
    readonly property real own: Theme.ctl(block && !(Theme.scrollbarWidth > 0) ? 6 : Theme.scrollbarWidth)
    readonly property real rail: own > 0 ? own : slider ? Theme.ctl(Theme.sliderTrackHeight) : Theme.ctl(4)
    readonly property real knob: own > 0 ? own : slider ? Theme.ctl(Theme.sliderKnobSize) : Theme.ctl(4)
    readonly property real thick: Math.max(rail, knob)
    policy: QQC.ScrollBar.AsNeeded
    minimumSize: 0.08
    readonly property bool scrolling: !!scroller && (scroller.moving || pressed)
    onScrollingChanged: if (typeof sidecar !== "undefined" && sidecar && sidecar.ready)
                            sidecar.rpc("ui/scrolling", { id: String(sb), on: scrolling }, () => {})
    property bool mainWindow: false
    function ins(side) { return mainWindow ? Theme.mainInset("scrollbar", side) : Theme.inset("scrollbar", side) }
    leftPadding: ins("left"); rightPadding: ins("right")
    topPadding: ins("top"); bottomPadding: ins("bottom")
    implicitWidth: thick + leftPadding + rightPadding
    implicitHeight: thick + topPadding + bottomPadding
    background: Surface {
        objectName: "scrollRail"
        visible: sb.slider
        x: sb.leftPadding + (sb.vertical ? (sb.availableWidth - sb.rail) / 2 : 0)
        y: sb.topPadding + (sb.vertical ? 0 : (sb.availableHeight - sb.rail) / 2)
        width: sb.vertical ? sb.rail : sb.availableWidth
        height: sb.vertical ? sb.availableHeight : sb.rail
        radius: sb.block ? 0 : Theme.trackRadius(Theme.sliderTrackShape, Math.min(width, height))
        role: "scrollbarTrack"
    }
    WheelScroll { parent: sb; target: sb.scroller; enabled: sb.scroller !== null }
    contentItem: Item {
        implicitWidth: sb.thick
        implicitHeight: sb.thick
        Surface {
            objectName: "scrollThumb"
            visible: !sb.block || sb.size < 1
            x: sb.vertical ? (parent.width - width) / 2 : 0
            y: sb.vertical ? 0 : (parent.height - height) / 2
            width: sb.vertical ? sb.knob : parent.width
            height: sb.vertical ? parent.height : sb.knob
            radius: sb.block ? 0 : sb.slider ? Theme.knobRadius(Theme.sliderKnobShape, Math.min(width, height)) : Theme.pill(Math.min(width, height) / 2)
            role: sb.slider ? "scrollbarThumb" : (sb.pressed ? "accent" : "scrollbar")
            opacity: sb.slider || sb.active || sb.hovered ? 1 : 0.35
            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 160 } }
            Column {
                anchors.centerIn: parent
                spacing: Math.max(1, Math.round(Theme.ctl(2)))
                visible: Theme.scrollbarGrip === "lines"
                         && (sb.vertical ? parent.height : parent.width) > Theme.ctl(24)
                Repeater {
                    model: 3
                    Rectangle {
                        width: sb.vertical ? Math.round(parent.parent.width * 0.5) : 1
                        height: sb.vertical ? 1 : Math.round(parent.parent.height * 0.5)
                        color: Theme.control
                        opacity: 0.55
                    }
                }
            }
        }
    }
}
