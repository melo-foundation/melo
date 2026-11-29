import QtQuick
import ".."
import "../.."

// A tint's own shift, added to every place that follows it: lightness,
// chroma ×, and hue, turned by degrees (Shift) or one hue for all (Set). With
// `all`, the theme's All colours shift over every colour, shown live while a
// slider is dragged.
Column {
    id: tsr
    property var tint: ({})
    property bool all: false
    readonly property string name: tsr.all ? "All colours" : String(tsr.tint ? tsr.tint.name : "")
    readonly property var shift: tsr.all ? ThemeBackend.allShift : tsr.tint && tsr.tint.shift ? tsr.tint.shift : ({})
    readonly property real l: Number(shift.l || 0)
    readonly property real c: shift.c === undefined ? 1 : Number(shift.c)
    readonly property real h: Number(shift.h || 0)
    readonly property string mode: shift.hmode === "set" ? "set" : "shift"
    width: parent ? parent.width : 300
    property real controlWidth: Theme.sp(170)
    property var menu: null
    // the settings row's face: its margins from each row's edge, null for none
    property var card: null
    // in a tint's picker: the shift goes to the picker's edit, written on its OK
    property var write: null
    function put(l, c, h, mode) {
        look.stop()
        const m = mode === undefined ? tsr.mode : mode
        if (tsr.write) {
            const sh = ({ l: l, c: c, h: h })
            if (m === "set") sh.hmode = "set"
            tsr.write(sh)
            return
        }
        if (tsr.all) ThemeBackend.setAllShift(l, c, h, m)
        else ThemeBackend.setTintShift(String(tsr.tint.id), l, c, h, m)
    }
    // Set starts at the tint's own hue as drawn, so nothing jumps; Shift starts at no turn
    function setMode(m) {
        if (m === tsr.mode) return
        const h = m === "set" && !tsr.all && tsr.tint && tsr.tint.id ? Math.round(ThemeBackend.tintHue(String(tsr.tint.id))) : 0
        tsr.put(tsr.l, tsr.c, h, m)
    }
    // a drag shows its steps, each after as long free as the last one took
    // (a whole-palette write is 75-350 ms of bindings), so the knob keeps
    // moving between them; the release writes
    property var pending: null
    property real lastCost: 0
    function preview(l, c, h) {
        if (!tsr.all) return
        tsr.pending = [l, c, h]
        if (!look.running) look.start()
    }
    Timer {
        id: look
        interval: Math.max(16, tsr.lastCost)
        onTriggered: {
            if (!tsr.pending) return
            const t0 = Date.now()
            ThemeBackend.previewAllShift(tsr.pending[0], tsr.pending[1], tsr.pending[2], tsr.mode)
            tsr.lastCost = Date.now() - t0
        }
    }
    ARow {
        objectName: "tintShiftL:" + tsr.name
        label: "Lightness"
        value: (lS.live >= 0 ? "+" : "") + lS.live.toFixed(2)
        controlWidth: tsr.controlWidth
        card: tsr.card
        MSlider { id: lS; anchors.fill: parent; from: -0.5; to: 0.5; step: 0.01; value: tsr.l
                  onLiveChanged: if (dragging) tsr.preview(live, tsr.c, tsr.h)
                  onCommitted: (x) => tsr.put(x, tsr.c, tsr.h) }
    }
    ARow {
        objectName: "tintShiftC:" + tsr.name
        label: "Saturation"
        value: "×" + cS.live.toFixed(2)
        controlWidth: tsr.controlWidth
        card: tsr.card
        MSlider { id: cS; anchors.fill: parent; from: 0; to: 3; step: 0.02; rest: 1; value: tsr.c
                  onLiveChanged: if (dragging) tsr.preview(tsr.l, live, tsr.h)
                  onCommitted: (x) => tsr.put(tsr.l, x, tsr.h) }
    }
    ARow {
        objectName: "tintShiftH:" + tsr.name
        label: "Hue"
        value: tsr.mode === "set" ? Math.round(hS.live) + "°" : (hS.live >= 0 ? "+" : "") + Math.round(hS.live) + "°"
        controlWidth: tsr.controlWidth + Theme.sp(62)
        card: tsr.card
        Row {
            anchors.fill: parent
            spacing: Theme.gap(4)
            SelectHead {
                id: modeSel
                objectName: "tintHueMode:" + tsr.name
                width: Theme.sp(58); height: parent.height
                label: tsr.mode === "set" ? "Set" : "Shift"
                menu: tsr.menu
                onClicked: {
                    if (!tsr.menu) return
                    const p = modeSel.mapToItem(null, 0, modeSel.height + 2)
                    tsr.menu.openAt(modeSel.Window.window, p.x, p.y,
                        [{ label: "Shift", check: tsr.mode === "shift", act: () => tsr.setMode("shift") },
                         { label: "Set", check: tsr.mode === "set", act: () => tsr.setMode("set") }], modeSel)
                }
            }
            Item {
                width: parent.width - modeSel.width - parent.spacing; height: parent.height
                // Set: the hues, a strip under the track
                Rectangle {
                    visible: tsr.mode === "set"
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.verticalCenterOffset: Theme.sp(7)
                    x: Theme.sp(6); width: parent.width - 2 * x; height: Math.max(2, Math.round(Theme.sp(3)))
                    radius: height / 2
                    gradient: Gradient {
                        orientation: Gradient.Horizontal
                        GradientStop { position: 0.0; color: ThemeBackend.hueColour(0) }
                        GradientStop { position: 0.17; color: ThemeBackend.hueColour(60) }
                        GradientStop { position: 0.33; color: ThemeBackend.hueColour(120) }
                        GradientStop { position: 0.5; color: ThemeBackend.hueColour(180) }
                        GradientStop { position: 0.67; color: ThemeBackend.hueColour(240) }
                        GradientStop { position: 0.83; color: ThemeBackend.hueColour(300) }
                        GradientStop { position: 1.0; color: ThemeBackend.hueColour(360) }
                    }
                }
                MSlider { id: hS; anchors.fill: parent; step: 1; value: tsr.h
                          from: tsr.mode === "set" ? 0 : -180; to: tsr.mode === "set" ? 360 : 180
                          onLiveChanged: if (dragging) tsr.preview(tsr.l, tsr.c, live)
                          onCommitted: (x) => tsr.put(tsr.l, tsr.c, x) }
            }
        }
    }
}
