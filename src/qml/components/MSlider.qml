import QtQuick
import ".."
import "focusring.js" as FocusRings

// The app's slider.
Item {
    id: sld

    property real from: 0
    property real to: 1
    property real step: 0
    property real value: 0
    // The Flickable to hold still while this takes focus, if any: focusing a
    // row makes an enclosing Flickable scroll it into view, which yanks the
    // track out from under the cursor mid-drag.
    property Flickable holdFlick: null
    signal committed(real v)
    // the value a double-click returns to, and a drag catches within 2% of the run: 0 when the
    // range spans it; NaN for none
    property real rest: from < 0 && to > 0 ? 0 : NaN
    // the pointer is down on it: `live` moves, nothing has been committed yet
    readonly property bool dragging: dragMa.pressed
    // The role and size family this slider draws with. The volume cell asks
    // for "volume", so a theme can shape the volume rail and thumb without
    // changing every slider in Settings.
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

    // keyboard: Tab to focus, arrows to nudge by step (or 1/20th of the range
    // when step is 0). Each press commits.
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

    // `live` is the working/displayed value. It follows `value` ONLY when not
    // dragging, so a release never snaps back to the old bound value if the
    // committed write doesn't re-notify the binding.
    property real live: value
    onValueChanged: if (!dragMa.pressed) live = value
    property real shown: live
    // fill/handle position clamped: a stored value outside the range (option
    // shared across bg types with different ranges) must not draw past the track
    readonly property real frac: to > from
        ? Math.max(0, Math.min(1, (shown - from) / (to - from))) : 0
    // the knob's centre travels from `inset` to `width - inset`; the fill
    // ends under it, and a press maps back along the same run
    readonly property real inset: Theme.ctl(sld.partKnobInset)
    readonly property real run: Math.max(1, width - 2 * inset)
    readonly property real knobAt: inset + run * frac
    // a `cells` meter on the track maps the pointer to its own cells (Theme.cellsAt); found on press
    property var meter: null
    function valAt(x) {
        const c = Theme.cellsAt(sld.meter, x)
        if (c >= 0) return from + (to - from) * c
        let v = from + (to - from) * Math.max(0, Math.min(1, (x - inset) / run))
        if (!isNaN(rest) && Math.abs(v - rest) <= (to - from) * 0.02) return rest
        if (step > 0) v = Math.round(v / step) * step
        return Math.max(from, Math.min(to, v))
    }

    // on whole device pixels, the knob the track's parity — see GridUi.knobOn
    readonly property real trackH: GridUi.snap(Theme.ctl(sld.partTrackH))
    // its pictures follow the control scale, as its track and knob do
    readonly property real pictureScale: Theme.uiScale * Theme.controlScale
    readonly property real knobSize: GridUi.knobOn(Theme.ctl(sld.partKnobSize), Theme.ctl(sld.partTrackH))
    readonly property real trackY: GridUi.centreIn(height, trackH)
    // each part's own ::edge only (ThemeTree stops these at the part); the fill wears the track's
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
    // the fill is laid out at the track's width and clipped to the value, so a
    // fill that changes along the track is revealed rather than squeezed; a volume
    // fill with a picture driven by the volume is drawn whole, and draws the value itself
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
        x: GridUi.onGrid(sld.knobAt - width / 2)   // see NpBarScrub's knob
        width: GridUi.snap(sld.knobSize * sld.partKnobAspect); height: sld.knobSize
        radius: Theme.knobRadius(sld.partKnobShape, Math.min(width, height))
        objectName: "sliderKnob"
        role: sld.knobRole
        pictureScale: sld.pictureScale
        borderRole: sld.knobEdge
        borderWidth: sld.knobEdge.length > 0 ? 1 : 0
        // the focus ring sits OUTSIDE the knob, in the slider's own fill: a
        // border on the knob itself read as the knob changing colour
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
        // keep the drag even when the cursor leaves the slider — else the
        // parent Flickable steals it (drag stops + list scrolls)
        preventStealing: true
        onPressed: (m) => {
            // focus for arrow-key support, but a Flickable would scroll the
            // newly-focused row into view — hold contentY
            const cy = sld.holdFlick ? sld.holdFlick.contentY : 0
            sld.forceActiveFocus()
            if (sld.holdFlick) sld.holdFlick.contentY = cy
            sld.meter = Theme.cellsLayer(trackFace)
            sld.live = sld.valAt(m.x)
        }
        onPositionChanged: (m) => { if (pressed) sld.live = sld.valAt(m.x) }
        onReleased: sld.committed(sld.live)   // live already holds it; no snap-back
        onDoubleClicked: if (!isNaN(sld.rest)) { sld.live = sld.rest; sld.committed(sld.rest) }
    }
}
