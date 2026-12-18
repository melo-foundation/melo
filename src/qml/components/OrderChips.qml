import QtQuick
import ".."
import "focusring.js" as FocusRings

Item {
    id: oc
    property var ids: []
    property var names: []
    property var ticks: []
    property real maxWidth: Infinity
    property string marked: ""
    signal moved(int from, int to)
    signal toggled(int index)

    readonly property bool ticking: ticks.length > 0
    function isOn(i) { return !ticking || ticks[i] === true }
    readonly property int movable: {
        if (!ticking) return ids.length
        let n = 0
        while (n < ids.length && ticks[n] === true) n++
        return n
    }
    property bool dragged: false

    readonly property real spacing: Theme.gap(6)
    readonly property real lineH: Theme.btnH
    property var widths: ({})
    property int held: -1
    property int heldAt: -1
    property point grab
    property point pointer
    property real pressWidth: 0
    property string refocus: ""
    onIdsChanged: if (refocus.length > 0) Qt.callLater(() => oc.refocus = "")

    function widthOf(i) { return widths[ids[i]] || 0 }
    function orderWith(k) {
        const out = []
        for (let i = 0; i < ids.length; i++) if (i !== held) out.push(i)
        if (held >= 0) out.splice(k, 0, held)
        return out
    }
    function spotsOf(order) {
        const at = []
        let x = 0, y = 0, w = 0
        for (const i of order) {
            const cw = widthOf(i)
            if (x > 0 && x + cw > limit) { x = 0; y += lineH + spacing }
            at[i] = Qt.point(x, y)
            w = Math.max(w, x + cw)
            x += cw + spacing
        }
        return { at: at, height: y + lineH, width: w }
    }
    readonly property var spots: spotsOf(orderWith(heldAt))
    function heldSpot() {
        return Qt.point(Math.max(0, Math.min(width - widthOf(held), pointer.x - grab.x)),
                        Math.max(0, Math.min(height - lineH, pointer.y - grab.y)))
    }
    function evaluate() {
        const p = heldSpot()
        let best = heldAt, bestD = Infinity
        for (let k = 0; k < movable; k++) {
            const q = spotsOf(orderWith(k)).at[held]
            const d = (q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y)
            if (d < bestD) { bestD = d; best = k }
        }
        heldAt = best
    }

    readonly property real oneLine: {
        let x = 0
        for (let i = 0; i < ids.length; i++) x += widthOf(i)
        return x + Math.max(0, ids.length - 1) * spacing
    }
    readonly property real widest: {
        let w = 0
        for (let i = 0; i < ids.length; i++) w = Math.max(w, widthOf(i))
        return w
    }
    readonly property real limit: held >= 0 ? pressWidth : Math.min(oneLine, Math.max(maxWidth, widest))
    width: held >= 0 ? pressWidth : spots.width
    height: spots.height

    Repeater {
        model: oc.ids
        Surface {
            id: chip
            required property int index
            required property string modelData
            readonly property bool isHeld: oc.held === index
            readonly property bool on: oc.isOn(index)
            readonly property bool hovered: ma.containsMouse
            readonly property point spot: isHeld ? oc.heldSpot() : (oc.spots.at[index] || Qt.point(0, 0))
            objectName: "orderChip:" + modelData
            x: spot.x
            y: spot.y
            z: isHeld ? 1 : 0
            implicitWidth: lbl.implicitWidth + Theme.inset("input", "left") + Theme.inset("input", "right")
            width: implicitWidth
            height: oc.lineH
            radius: Theme.radii.button < 0 ? height / 2 : Theme.radii.button
            role: Theme.faceOf("button", hovered || isHeld, isHeld, false, !on && !hovered, activeFocus)
            borderWidth: modelData === oc.marked ? 2 : 1
            borderRole: hovered || isHeld || modelData === oc.marked ? "borderStrong" : "border"
            activeFocusOnTab: true
            Accessible.role: oc.ticking ? Accessible.CheckBox : Accessible.Button
            Accessible.name: lbl.text
            Accessible.checkable: oc.ticking
            Accessible.checked: oc.ticking && on
            onActiveFocusChanged: if (activeFocus && Theme.focusRingOn && FocusRings.byKeys(typeof UiActivity !== "undefined" ? UiActivity : null)) FocusRings.sync(chip, () => chip.activeFocus, () => chip.radius)
            Keys.onPressed: (e) => {
                if (oc.ticking && e.key === Qt.Key_Space && !(e.modifiers & Qt.AltModifier)) {
                    e.accepted = true
                    oc.refocus = modelData
                    oc.toggled(index)
                    return
                }
                if (!(e.modifiers & Qt.AltModifier)) return
                const step = e.key === Qt.Key_Left || e.key === Qt.Key_Up ? -1
                           : e.key === Qt.Key_Right || e.key === Qt.Key_Down ? 1 : 0
                if (step === 0) return
                e.accepted = true
                const to = index + step
                if (index >= oc.movable || to < 0 || to >= oc.movable) return
                oc.refocus = modelData
                oc.moved(index, to)
            }
            function measured() { oc.widths = Object.assign({}, oc.widths, { [modelData]: implicitWidth }) }
            onImplicitWidthChanged: measured()
            Component.onCompleted: { measured(); if (modelData === oc.refocus) forceActiveFocus() }
            InkText {
                id: lbl
                anchors.centerIn: parent
                text: oc.names[chip.index] || chip.modelData
                ink: chip.on ? "textOnButton" : "textFaint"
                step: Theme.typeOn ? "label@11" : ""
                font { pixelSize: Theme.fs(11, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@11") }
            }
            MouseArea {
                id: ma
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: chip.index < oc.movable ? Qt.SizeAllCursor : Qt.ArrowCursor
                preventStealing: true
                onPressed: (m) => {
                    oc.dragged = false
                    oc.grab = Qt.point(m.x, m.y)
                    if (chip.index >= oc.movable) return
                    oc.pointer = mapToItem(oc, m.x, m.y)
                    oc.pressWidth = oc.width
                    oc.heldAt = chip.index
                    oc.held = chip.index
                }
                onPositionChanged: (m) => {
                    if (oc.held !== chip.index) return
                    oc.pointer = mapToItem(oc, m.x, m.y)
                    if (Math.abs(m.x - oc.grab.x) + Math.abs(m.y - oc.grab.y) >= Application.styleHints.startDragDistance) oc.dragged = true
                    oc.evaluate()
                }
                onReleased: {
                    const from = oc.held, to = oc.heldAt
                    oc.held = -1; oc.heldAt = -1
                    if (from >= 0 && from !== to) oc.moved(from, to)
                    else if (oc.ticking && !oc.dragged && ma.containsMouse) oc.toggled(chip.index)
                }
                onCanceled: { oc.held = -1; oc.heldAt = -1 }
            }
        }
    }
}
