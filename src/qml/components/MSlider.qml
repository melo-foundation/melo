import QtQuick
import ".."
import "focusring.js" as FocusRings

Item {
    id: sld

    property real from: 0
    property real to: 1
    property real step: 0
    property real value: 0
    property Flickable holdFlick: null
    signal committed(real v)
    property real rest: from < 0 && to > 0 ? 0 : NaN
    readonly property bool dragging: dragMa.pressed
    property string parts: "slider"
    readonly property string trackRole: parts + "Track"
    readonly property string fillRole: parts + "Fill"
    readonly property string knobRole: parts + "Knob"
    readonly property real partTrackH: parts === "volume" ? Theme.volumeTrackHeight : Theme.sliderTrackHeight
    readonly property real partKnobSize: parts === "volume" ? Theme.volumeKnobSize : Theme.sliderKnobSize
    readonly property real partKnobAspect: parts === "volume" ? Theme.volumeKnobAspect : Theme.sliderKnobAspect
    readonly property string partKnobShape: parts === "volume" ? Theme.volumeKnobShape : Theme.sliderKnobShape
    readonly property string partTrackShape: parts === "volume" ? Theme.volumeTrackShape : Theme.sliderTrackShape
    readonly property real partKnobInset: parts === "volume" ? Theme.volumeKnobInset : Theme.sliderKnobInset

    width: Theme.sp(150); height: Theme.sp(24)

    activeFocusOnTab: true
    readonly property real _inc: step > 0 ? step : (to - from) / 20
    function _nudge(dir) {
        let v = Math.max(from, Math.min(to, live + dir * _inc))
        if (step > 0) v = Math.round(v / step) * step
        live = v; committed(v)
    }
    Keys.onLeftPressed: _nudge(-1)
    Keys.onDownPressed: _nudge(-1)
    Keys.onRightPressed: _nudge(1)
    Keys.onUpPressed: _nudge(1)

    property real live: value
    onValueChanged: if (!dragMa.pressed) live = value
    property real shown: live
    readonly property real frac: to > from
        ? Math.max(0, Math.min(1, (shown - from) / (to - from))) : 0
    readonly property real inset: Theme.ctl(sld.partKnobInset)
    readonly property real run: Math.max(1, width - 2 * inset)
    readonly property real knobAt: inset + run * frac
    property var meter: null
    function valAt(x) {
        const c = Theme.cellsAt(sld.meter, x)
        if (c >= 0) return from + (to - from) * c
        let v = from + (to - from) * Math.max(0, Math.min(1, (x - inset) / run))
        if (!isNaN(rest) && Math.abs(v - rest) <= (to - from) * 0.02) return rest
        if (step > 0) v = Math.round(v / step) * step
        return Math.max(from, Math.min(to, v))
    }

    readonly property real trackH: GridUi.snap(Theme.ctl(sld.partTrackH))
    readonly property real pictureScale: Theme.uiScale * Theme.controlScale
    readonly property real knobSize: GridUi.knobOn(Theme.ctl(sld.partKnobSize), Theme.ctl(sld.partTrackH))
    readonly property real trackY: GridUi.centreIn(height, trackH)
    readonly property string trackEdge: Theme.edgeKey(trackRole, sld)
    readonly property string knobEdge: Theme.edgeKey(knobRole, sld)

    Surface {
        id: trackFace
        y: sld.trackY
        width: parent.width; height: sld.trackH; radius: Theme.trackRadius(sld.partTrackShape, height)
        objectName: "sliderTrack"
        role: sld.trackRole
        pictureScale: sld.pictureScale
        borderRole: sld.trackEdge
        borderWidth: sld.trackEdge.length > 0 ? 1 : 0
    }
    Item {
        y: sld.trackY
        width: sld.parts === "volume" && Theme.drivenBy(fillFace.r, "volume") ? parent.width
             : Math.max(0, Math.min(parent.width, sld.knobAt))
        height: sld.trackH
        clip: true
        objectName: "sliderFill"
        readonly property alias role: fillFace.role
        readonly property alias radius: fillFace.radius
        readonly property alias face: fillFace
        Surface {
            id: fillFace
            width: sld.width; height: parent.height
            radius: Theme.trackRadius(sld.partTrackShape, height)
            role: sld.fillRole
            pictureScale: sld.pictureScale
            borderRole: sld.trackEdge
            borderWidth: sld.trackEdge.length > 0 ? 1 : 0
        }
    }
    onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(knob, () => sld.activeFocus, () => knob.radius)
    Surface {
        id: knob
        y: sld.trackY + (sld.trackH - height) / 2
        x: GridUi.onGrid(sld.knobAt - width / 2)
        width: GridUi.snap(sld.knobSize * sld.partKnobAspect); height: sld.knobSize
        radius: Theme.knobRadius(sld.partKnobShape, Math.min(width, height))
        objectName: "sliderKnob"
        role: sld.knobRole
        pictureScale: sld.pictureScale
        borderRole: sld.knobEdge
        borderWidth: sld.knobEdge.length > 0 ? 1 : 0
        Surface {
            anchors.centerIn: parent
            width: parent.width + 6; height: parent.height + 6
            radius: Theme.knobRadius(sld.partKnobShape, Math.min(width, height))
            visible: sld.activeFocus && !Theme.focusRingOn
            role: ""
            borderRole: sld.fillRole
            borderWidth: 1
        }
    }
    MouseArea {
        id: dragMa
        anchors.fill: parent
        anchors.topMargin: -4; anchors.bottomMargin: -4
        preventStealing: true
        onPressed: (m) => {
            const cy = sld.holdFlick ? sld.holdFlick.contentY : 0
            sld.forceActiveFocus()
            if (sld.holdFlick) sld.holdFlick.contentY = cy
            sld.meter = Theme.cellsLayer(trackFace)
            sld.live = sld.valAt(m.x)
        }
        onPositionChanged: (m) => { if (pressed) sld.live = sld.valAt(m.x) }
        onReleased: sld.committed(sld.live)
        onDoubleClicked: if (!isNaN(sld.rest)) { sld.live = sld.rest; sld.committed(sld.rest) }
    }
}
